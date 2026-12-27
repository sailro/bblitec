/**
 * Object literals that copy others into a dictionary (`const all:
 * Record<string, number> = { ...counts, [name]: 1 }`, the rest of a
 * destructured one), filled one member after the other as a program's own
 * loop fills an empty dictionary. Storage then holds each as it holds
 * those: a literal of fields would name none of the keys it copies.
 */
import ts from "typescript";
import { addLiteralLayout } from "./literals.js";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { unview } from "./model.js";
import type {
    IrExpression,
    IrFunction,
    IrLayout,
    IrObjectMember,
    IrProgram,
    IrStatement,
} from "./model.js";
import { presentMembers, tellsNothing } from "../compiler/type-facts.js";
import { primitiveType } from "./effects.js";
import { dictionaryValueType } from "./storage-types.js";
import { rewriteFunction, rewriter, walker } from "./walk.js";

/** Fills the dictionaries literals make by copying others. */
export function fillDictionaries(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const created = new CreatedFunctions(program);
    const stringType = checker.getStringType();
    /** `dictionary[key] = value`. */
    const store = (
        dictionary: IrExpression,
        key: IrExpression,
        value: IrExpression,
    ): IrExpression => ({
        node: value.node,
        type: value.type,
        kind: "assign",
        target: { kind: "element", object: dictionary, index: key },
        value,
    });
    const name = (node: ts.Node, value: string): IrExpression => ({
        node,
        type: stringType,
        kind: "constant",
        value,
    });
    const nothing = (node: ts.Node): IrExpression => ({
        node,
        type: checker.getUndefinedType(),
        kind: "constant",
        value: undefined,
    });
    /** Whether a spread's object is known by its type: one whose keys a loop reads, or none. */
    const copies = (type: ts.Type): boolean =>
        !tellsNothing(checker, type) &&
        presentMembers(type).every(
            (member) =>
                primitiveType(member) ||
                (!tellsNothing(checker, member) &&
                    !checker.isArrayLikeType(member) &&
                    member.getCallSignatures().length === 0 &&
                    !(member.flags & ts.TypeFlags.Instantiable)),
        );
    /** `copy(dictionary, source)`: stores each property of `source` but those `excluded`. */
    const copyInto = (
        dictionary: IrExpression,
        source: IrExpression,
        value: ts.Type,
        excluded: readonly string[],
    ): IrExpression => {
        const { node } = source;
        const fn = created.create("copy", node, checker.getVoidType());
        const into = created.parameter(fn, "into", dictionary.type);
        const from = created.parameter(fn, "source", source.type);
        const key = created.local(fn, "key", stringType);
        const present = checker.getNonNullableType(source.type);
        const read = (): IrExpression => ({
            ...readLocal(node, from),
            type: present,
        });
        const each = store(readLocal(node, into), readLocal(node, key), {
            node,
            type: value,
            kind: "element",
            object: read(),
            index: readLocal(node, key),
            optional: false,
        });
        const kept = excluded.map((left): IrExpression => ({
            node,
            type: checker.getBooleanType(),
            kind: "binary",
            operator: "!==",
            left: readLocal(node, key),
            right: name(node, left),
        }));
        const stored: IrStatement = { kind: "expression", value: each };
        const loop: IrStatement = {
            kind: "for-in",
            local: key,
            object: read(),
            body: {
                statements: [
                    kept.length > 0
                        ? {
                              kind: "if",
                              test: kept.reduce((left, right) => ({
                                  node,
                                  type: right.type,
                                  kind: "logical",
                                  operator: "&&",
                                  left,
                                  right,
                              })),
                              then: { statements: [stored] },
                          }
                        : stored,
                ],
            },
        };
        fn.body.statements.push(
            present === source.type
                ? loop
                : {
                      kind: "if",
                      test: readLocal(node, from),
                      then: { statements: [loop] },
                  },
        );
        return {
            node,
            type: fn.returnType,
            kind: "call",
            callee: { kind: "function", function: fn },
            arguments: [
                { value: dictionary, spread: false },
                { value: source, spread: false },
            ],
            optional: false,
        };
    };
    /** What storing the properties of `source` runs; undefined where its type does not tell them. */
    const spread = (
        dictionary: () => IrExpression,
        source: IrExpression,
        value: ts.Type,
        excluded: readonly string[] = [],
    ): IrExpression | undefined => {
        const made = unview(source);
        const { node } = source;
        if (made.kind === "object" && excluded.length === 0)
            return {
                node,
                type: source.type,
                kind: "sequence",
                expressions: [
                    ...made.layout.fields.map((field, index) =>
                        store(
                            dictionary(),
                            name(node, field.name),
                            rewrite(made.fields[index]!),
                        ),
                    ),
                    nothing(node),
                ],
            };
        if (made.kind === "conditional") {
            const then = spread(dictionary, made.then, value, excluded);
            const otherwise =
                then && spread(dictionary, made.otherwise, value, excluded);
            return (
                otherwise && {
                    node,
                    type: checker.getUndefinedType(),
                    kind: "conditional",
                    test: rewrite(made.test),
                    then,
                    otherwise,
                }
            );
        }
        if (made.kind === "constant") return nothing(node);
        return copies(source.type)
            ? copyInto(dictionary(), rewrite(source), value, excluded)
            : undefined;
    };
    const member = (
        dictionary: () => IrExpression,
        layout: IrLayout,
        each: IrObjectMember,
        value: ts.Type,
    ): IrExpression | undefined => {
        switch (each.kind) {
            case "field":
                return store(
                    dictionary(),
                    name(each.value.node, layout.fields[each.field]!.name),
                    rewrite(each.value),
                );
            case "keyed":
                return presentMembers(each.key.type).every(
                    (type) =>
                        (type.flags &
                            (ts.TypeFlags.StringLike |
                                ts.TypeFlags.NumberLike)) !==
                        0,
                )
                    ? store(
                          dictionary(),
                          rewrite(each.key),
                          rewrite(each.value),
                      )
                    : undefined;
            case "spread":
                return spread(dictionary, each.value, value);
            case "rest":
                return spread(dictionary, each.value, value, each.excluded);
            case "accessor":
                return undefined;
        }
    };
    let current: IrFunction = program.entry;
    /** The declarations of the dictionaries `current` fills. */
    let declared: IrStatement[] = [];
    // A parameter's default runs before the body that would declare what it fills.
    const defaults = new Set<IrExpression>();
    const inDefault = walker((value) => defaults.add(value));
    const replace = (at: IrExpression): IrExpression | undefined => {
        if (at.kind !== "object-members" || defaults.has(at)) return undefined;
        const value = dictionaryValueType(checker, { node: at.node });
        if (!value || tellsNothing(checker, value)) return undefined;
        const made = created.local(current, "made", at.type, true);
        const dictionary = (): IrExpression => readLocal(at.node, made);
        const members: IrExpression[] = [];
        for (const each of at.members) {
            const stored = member(dictionary, at.layout, each, value);
            if (!stored) {
                current.locals.pop();
                return undefined;
            }
            members.push(stored);
        }
        declared.push({ kind: "declare", local: made });
        const layout = addLiteralLayout(program.layouts, at.node, []);
        return {
            node: at.node,
            type: at.type,
            kind: "sequence",
            expressions: [
                {
                    node: at.node,
                    type: at.type,
                    kind: "assign",
                    target: { kind: "local", local: made },
                    value: {
                        node: at.node,
                        type: at.type,
                        kind: "object",
                        layout,
                        fields: [],
                    },
                },
                ...members,
                dictionary(),
            ],
        };
    };
    const { expression: rewrite } = rewriter(replace);
    for (const fn of program.functions) {
        current = fn;
        declared = [];
        for (const { initializer } of fn.parameters)
            if (initializer) inDefault.expression(initializer);
        rewriteFunction(fn, replace);
        fn.body.statements.unshift(...declared);
    }
    created.add();
}
