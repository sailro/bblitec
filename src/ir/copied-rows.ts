/**
 * Loops that copy an object's properties one by one into an empty record
 * read as the object's own type (`for (const [key, value] of
 * Object.entries(row)) out[key] = Array.isArray(value) ? [...value] : value;
 * return out as T`), written as the copy they make: a literal spreading the
 * object, then each field its type names stored as the loop's expression
 * makes a value of that field's type. Storage then holds the copy as it
 * holds the object, instead of a record only the run time knows. The type
 * is the one a call gives (`specializeGenerics` runs first).
 */
import ts from "typescript";
import { addLiteralLayout, typeFields } from "./literals.js";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { unview } from "./model.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import {
    isOpenType,
    presentMembers,
    unionMembers,
    tellsNothing,
    valueKindOf,
} from "../compiler/type-facts.js";
import { nodeOfType } from "./specialize.js";
import { rewriteFunction, walker, walkFunction } from "./walk.js";

/** A loop storing an expression of each value of `source` under its key in `record`. */
interface CopyLoop {
    readonly record: IrLocal;
    readonly source: IrExpression;
    readonly value: IrLocal;
    readonly stored: IrExpression;
    /** What the loop alone uses. */
    readonly locals: readonly IrLocal[];
}

const isLocal = (value: IrExpression, local: IrLocal): boolean => {
    const read = unview(value);
    return read.kind === "local" && read.local === local;
};

/** How often `local` is read in what `walk` visits. */
function reads(
    local: IrLocal,
    walk: (visit: (value: IrExpression) => void) => void,
): number {
    let count = 0;
    walk((value) => {
        if (value.kind === "local" && value.local === local) count++;
    });
    return count;
}

function copyLoop(statement: IrStatement): CopyLoop | undefined {
    if (statement.kind !== "for-of" || statement.await || statement.label)
        return undefined;
    const entries = unview(statement.iterable);
    const [source, ...others] =
        entries.kind === "call" &&
        entries.callee.kind === "intrinsic" &&
        entries.callee.name === "Object.entries"
            ? entries.arguments
            : [];
    const [entry, key, value, store, ...rest] = statement.body.statements;
    if (
        !source ||
        source.spread ||
        others.length > 0 ||
        entry?.kind !== "declare" ||
        !entry.initializer ||
        !isLocal(entry.initializer, statement.local) ||
        key?.kind !== "declare" ||
        value?.kind !== "declare" ||
        store?.kind !== "expression" ||
        rest.length > 0
    )
        return undefined;
    const part = (declared: typeof key, index: number): boolean => {
        const read = declared.initializer && unview(declared.initializer);
        return (
            read?.kind === "element" &&
            isLocal(read.object, entry.local) &&
            read.index.kind === "constant" &&
            read.index.value === index &&
            !declared.local.captured &&
            !declared.local.reassigned
        );
    };
    const assign = store.value;
    if (
        !part(key, 0) ||
        !part(value, 1) ||
        assign.kind !== "assign" ||
        assign.operator !== undefined ||
        assign.target.kind !== "element" ||
        !isLocal(assign.target.index, key.local)
    )
        return undefined;
    const record = unview(assign.target.object);
    if (record.kind !== "local" || record.local.captured) return undefined;
    return {
        record: record.local,
        source: source.value,
        value: value.local,
        stored: assign.value,
        locals: [statement.local, entry.local, key.local, value.local],
    };
}

/** The expression `stored` comes to for a value of type `member`; undefined where its type does not tell. */
function storedOf(
    checker: ts.TypeChecker,
    stored: IrExpression,
    value: IrLocal,
    member: ts.Type,
): IrExpression | undefined {
    const kind = valueKindOf(member);
    const absent = kind === "null" || kind === "undefined";
    const typeName = (): string | undefined => {
        if (absent) return kind === "null" ? "object" : kind;
        if (kind === "unknown" || tellsNothing(checker, member))
            return undefined;
        return kind === "object" && member.getCallSignatures().length > 0
            ? "function"
            : kind;
    };
    const decide = (test: IrExpression): boolean | undefined => {
        const read = unview(test);
        switch (read.kind) {
            case "logical": {
                if (read.operator === "??") return undefined;
                const left = decide(read.left);
                return left === (read.operator === "||")
                    ? left
                    : left === undefined
                      ? undefined
                      : decide(read.right);
            }
            case "unary": {
                const operand =
                    read.operator === "!" ? decide(read.operand) : undefined;
                return operand === undefined ? undefined : !operand;
            }
            case "call": {
                const [only, ...others] = read.arguments;
                return read.callee.kind === "intrinsic" &&
                    read.callee.name === "Array.isArray" &&
                    only &&
                    others.length === 0 &&
                    isLocal(only.value, value) &&
                    typeName() !== undefined
                    ? checker.isArrayType(member) || checker.isTupleType(member)
                    : undefined;
            }
            case "binary": {
                const equals =
                    read.operator === "===" || read.operator === "=="
                        ? true
                        : read.operator === "!==" || read.operator === "!="
                          ? false
                          : undefined;
                if (equals === undefined || read.right.kind !== "constant")
                    return undefined;
                const left = unview(read.left);
                const name = typeName();
                if (name === undefined) return undefined;
                if (
                    isLocal(left, value) &&
                    (read.right.value === null ||
                        read.right.value === undefined)
                ) {
                    const loose =
                        read.operator === "==" || read.operator === "!=";
                    const same =
                        absent && (loose || kind === String(read.right.value));
                    return same === equals;
                }
                return left.kind === "unary" &&
                    left.operator === "typeof" &&
                    isLocal(left.operand, value)
                    ? (read.right.value === name) === equals
                    : undefined;
            }
            default:
                return undefined;
        }
    };
    const read = unview(stored);
    if (read.kind !== "conditional") return read;
    const test = decide(read.test);
    return test === undefined
        ? undefined
        : storedOf(checker, test ? read.then : read.otherwise, value, member);
}

/** Whether `made` is a list or an object of all `value` holds, and nothing else (`[...value]`, `{ ...value }`). */
function copiesOnly(made: IrExpression, value: IrLocal): boolean {
    if (made.kind === "array") {
        const [only, ...others] = made.elements;
        return (
            !!only?.spread && others.length === 0 && isLocal(only.value, value)
        );
    }
    if (made.kind !== "object-members") return false;
    const [only, ...others] = made.members;
    return (
        only?.kind === "spread" &&
        others.length === 0 &&
        isLocal(only.value, value)
    );
}

/** A field, of type `held`, a copy stores the value `made` makes in. */
interface RemadeField {
    readonly name: string;
    readonly held: ts.Type;
    readonly made: IrExpression;
}

/** Writes each loop copying an object into a record as the copy it makes. */
export function copyRows(program: IrProgram, checker: ts.TypeChecker): void {
    const created = new CreatedFunctions(program);
    /** `{ ...source }`, an object of type `type`. */
    const copyOf = (
        node: ts.Node,
        type: ts.Type,
        source: IrExpression,
    ): IrExpression => {
        const site = nodeOfType(node, type);
        const layout = addLiteralLayout(
            program.layouts,
            site,
            typeFields(checker, type),
        );
        return {
            node: site,
            type,
            kind: "object-members",
            layout,
            members: [{ kind: "spread", value: source }],
        };
    };
    /**
     * The fields of `type` the loop stores another value in than it reads,
     * each with what makes it; undefined where the type does not tell.
     */
    const remadeFields = (
        type: ts.Type,
        { stored, value }: CopyLoop,
    ): RemadeField[] | undefined => {
        if (
            presentMembers(type).length !== 1 ||
            type.isUnion() ||
            valueKindOf(type) !== "object" ||
            tellsNothing(checker, type) ||
            checker.isArrayLikeType(type) ||
            type.getCallSignatures().length > 0 ||
            checker.getIndexInfosOfType(type).length > 0
        )
            return undefined;
        const remade: RemadeField[] = [];
        for (const property of checker.getPropertiesOfType(type)) {
            const held = checker.getTypeOfSymbol(property);
            const present = presentMembers(held);
            const storedFor = (each: ts.Type): IrExpression | undefined =>
                storedOf(checker, stored, value, each);
            // The copy leaves an absent value as it is.
            const absent = unionMembers(held).filter(
                (each) => !present.includes(each),
            );
            if (
                absent
                    .map(storedFor)
                    .some((each) => !each || !isLocal(each, value))
            )
                return undefined;
            const made = new Set(present.map(storedFor));
            const [only] = made;
            if (made.size === 0) continue;
            if (made.size > 1 || !only) return undefined;
            if (isLocal(only, value)) continue;
            if (!copiesOnly(only, value)) return undefined;
            remade.push({ name: property.getName(), held, made: only });
        }
        return remade;
    };
    /** Stores in the field `name` of `row`, where it is set, the copy `made` makes of what it holds. */
    const storeCopy = (
        row: IrLocal,
        { name, held, made }: RemadeField,
    ): IrStatement => {
        const { node } = made;
        const type = checker.getNonNullableType(held);
        const read = (of: ts.Type): IrExpression => ({
            node,
            type: of,
            kind: "property",
            object: readLocal(node, row),
            name,
            optional: false,
        });
        const value: IrExpression =
            made.kind === "array"
                ? {
                      node: nodeOfType(node, type),
                      type,
                      kind: "array",
                      elements: [{ value: read(type), spread: true }],
                  }
                : copyOf(node, type, read(type));
        const store: IrStatement = {
            kind: "expression",
            value: {
                node,
                type,
                kind: "assign",
                target: {
                    kind: "property",
                    object: readLocal(node, row),
                    name,
                },
                value,
            },
        };
        return type === held
            ? store
            : { kind: "if", test: read(held), then: { statements: [store] } };
    };
    /** Rewrites the first loop of `block` that copies a row; whether it had one. */
    const copyIn = (fn: IrFunction, block: IrBlock): boolean => {
        for (const [at, statement] of block.statements.entries()) {
            const loop = copyLoop(statement);
            if (!loop) continue;
            const { record, source } = loop;
            const declaredAt = block.statements.findIndex(
                (each) => each.kind === "declare" && each.local === record,
            );
            const declared = block.statements[declaredAt];
            const empty =
                declared?.kind === "declare" &&
                declared.initializer &&
                unview(declared.initializer);
            if (
                !empty ||
                empty.kind !== "object" ||
                empty.layout.fields.length > 0 ||
                record.reassigned ||
                declaredAt > at
            )
                continue;
            const { type } = source;
            // Every other read of the record is one as an object of the type.
            const asRow = (value: IrExpression): boolean =>
                value.kind === "view" &&
                !isOpenType(checker, value.type) &&
                checker.isTypeAssignableTo(type, value.type) &&
                isLocal(value, record);
            let rows = 0;
            const all = reads(record, (visit) =>
                walkFunction(fn, (value) => {
                    visit(value);
                    if (value.kind === "view" && value.value.kind === "local")
                        rows += asRow(value) ? 1 : 0;
                }),
            );
            const between = reads(record, (visit) => {
                const { block: visitBlock } = walker(visit);
                visitBlock({
                    statements: block.statements.slice(declaredAt + 1, at),
                });
            });
            const remade = remadeFields(type, loop);
            if (all !== rows + 1 || between > 0 || !remade) continue;
            const row = created.local(fn, record.name, type);
            block.statements.splice(
                at,
                1,
                {
                    kind: "declare",
                    local: row,
                    initializer: copyOf(empty.node, type, source),
                },
                ...remade.map((field) => storeCopy(row, field)),
            );
            block.statements.splice(declaredAt, 1);
            const unused = new Set([record, ...loop.locals]);
            const kept = fn.locals.filter((each) => !unused.has(each));
            fn.locals.splice(0, fn.locals.length, ...kept);
            rewriteFunction(fn, (value) =>
                asRow(value) ? readLocal(value.node, row) : undefined,
            );
            return true;
        }
        return false;
    };
    for (const fn of program.functions) while (copyIn(fn, fn.body));
}
