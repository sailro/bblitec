/**
 * Properties a function defines on the literal it just made
 * (`const view = { ...save }; Object.defineProperties(view, { x: { get } })`),
 * written as the literal's own (`{ ...save, get x() {} }`): the object is
 * the same one, and what holds literals then holds it. A property defined
 * read-only is the literal's where nothing in the program writes it.
 */
import {
    definedProperties,
    fieldSlot,
    isReadOf,
    literalMembers,
    namedFields,
    usedLocals,
} from "./literals.js";
import type { ProgramFlow } from "./storage-flow.js";
import { readsThis, walkFunction } from "./walk.js";
import { frozenArgument, unview } from "./model.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrObjectMember,
    IrProgram,
    IrStatement,
} from "./model.js";

const isConstant = (
    value: IrExpression | undefined,
    expected: boolean,
): boolean => {
    const read = value && unview(value);
    return read?.kind === "constant" && read.value === expected;
};

/** The literal a statement gives its local. */
const madeLiteral = (
    statement: IrStatement | undefined,
    local: IrLocal,
): ReturnType<typeof literalMembers> =>
    statement?.kind === "declare" &&
    statement.local === local &&
    statement.initializer
        ? literalMembers(statement.initializer)
        : undefined;

/** What a descriptor gives its property, where a literal could name it: its getter, or its value, `fixed` where only a write tells it from one. */
type Definition =
    | { readonly get: IrFunction; readonly fixed: boolean }
    | { readonly value: IrExpression; readonly fixed: boolean };

function definition(
    descriptor: IrExpression,
    local: IrLocal,
): Definition | undefined {
    const named = namedFields(descriptor);
    if (!named || !isConstant(named.get("enumerable"), true)) return undefined;
    const known = (...names: string[]): boolean =>
        [...named.keys()].every((name) =>
            ["enumerable", "configurable", ...names].includes(name),
        );
    // A flag the program computes is evaluated by the call.
    if (
        ["configurable", "writable"].some((name) => {
            const flag = named.get(name);
            return flag && unview(flag).kind !== "constant";
        })
    )
        return undefined;
    const redefinable = isConstant(named.get("configurable"), true);
    const value = named.get("value");
    if (value)
        return known("value", "writable") && !usedLocals(value).has(local)
            ? {
                  value,
                  fixed:
                      !redefinable || !isConstant(named.get("writable"), true),
              }
            : undefined;
    const get = named.get("get");
    const closure = get && unview(get);
    return known("get") &&
        closure?.kind === "closure" &&
        !closure.function.captures.includes(local) &&
        !readsThis(closure.function)
        ? { get: closure.function, fixed: !redefinable }
        : undefined;
}

/** The library functions that tell or change how an object's properties are defined. */
const DEFINITION_CALLS =
    /^(?:Object|Reflect)\.(?:assign|set|deleteProperty|define\w+|getOwnPropertyDescriptors?|isFrozen|isSealed)$/;

/**
 * Whether the program may write property `name` of a literal's objects, or
 * ask how it is defined, but by the call `definedBy`. A rewrite that adds no
 * write leaves the answers as they are, each write known by its source.
 */
export type PropertyWrites = (
    layout: IrLayout,
    name: string,
    definedBy: IrExpression,
) => boolean;

/** The property writes of the program as it is, whose flow `flow` is. */
export function propertyWrites(
    program: IrProgram,
    flow: ProgramFlow,
): PropertyWrites {
    const writes: {
        readonly by: IrExpression;
        readonly object: IrExpression;
        readonly name?: string;
    }[] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "assign" ||
                value.kind === "update" ||
                value.kind === "delete"
            ) {
                const { target } = value;
                if (target.kind === "property")
                    writes.push({
                        by: value,
                        object: target.object,
                        name: target.name,
                    });
                else if (target.kind === "element")
                    writes.push({ by: value, object: target.object });
            } else if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                DEFINITION_CALLS.test(value.callee.name) &&
                value.arguments[0]
            )
                writes.push({ by: value, object: value.arguments[0].value });
        });
    return (layout, name, definedBy) =>
        writes.some(
            (write) =>
                write.by.node !== definedBy.node &&
                (write.name === undefined || write.name === name) &&
                flow().nodes.get(write.object)?.values.includes(layout),
        );
}

/** The member giving a literal a defined property. */
function definedMember(
    layout: IrLayout,
    name: string,
    given: Definition,
): IrObjectMember {
    const field = fieldSlot(
        layout,
        name,
        "get" in given ? given.get.returnType : given.value.type,
    );
    return "get" in given
        ? { kind: "accessor", field, get: given.get }
        : { kind: "field", field, value: given.value };
}

/** Writes the properties each function defines on a literal of its own as the literal's; whether it changed the program. */
export function mergeDefinedProperties(
    program: IrProgram,
    written: PropertyWrites,
): boolean {
    let changed = false;
    const mergeInto = ({ statements }: IrBlock): void => {
        for (let at = 1; at < statements.length; at++) {
            const statement = statements[at]!;
            if (statement.kind !== "expression") continue;
            const defined = definedProperties(statement.value);
            const target = defined && unview(defined.object);
            if (target?.kind !== "local") continue;
            const { local } = target;
            // Between them, only closures that do not read the object.
            let from = at - 1;
            for (; from >= 0; from--) {
                const between = statements[from]!;
                const made =
                    between.kind === "declare" &&
                    between.local !== local &&
                    between.initializer &&
                    unview(between.initializer);
                if (
                    !made ||
                    made.kind !== "closure" ||
                    made.function.captures.includes(local)
                )
                    break;
            }
            const literal = madeLiteral(statements[from], local);
            if (!literal) continue;
            const { layout } = literal;
            const next = statements[at + 1];
            const frozen =
                next?.kind === "return" &&
                next.value !== undefined &&
                isReadOf(frozenArgument(next.value), local);
            const members = [...defined!.descriptors].map(
                ([name, descriptor]) => {
                    const given = definition(descriptor, local);
                    return given &&
                        (!given.fixed ||
                            frozen ||
                            !written(layout, name, unview(statement.value)))
                        ? ([name, given] as const)
                        : undefined;
                },
            );
            if (!members.every((each) => each !== undefined)) continue;
            changed = true;
            const merged = [
                ...literal.members,
                ...members.map(([name, given]) =>
                    definedMember(layout, name, given),
                ),
            ];
            const [declared] = statements.splice(from, 1);
            const initializer = (value: IrExpression): IrExpression =>
                value.kind === "view"
                    ? { ...value, value: initializer(value.value) }
                    : {
                          node: value.node,
                          type: value.type,
                          kind: "object-members",
                          layout,
                          members: merged,
                      };
            // The call is where the object is then made.
            if (declared?.kind === "declare" && declared.initializer)
                statements[at - 1] = {
                    ...declared,
                    initializer: initializer(declared.initializer),
                };
            at--;
        }
    };
    for (const fn of program.functions) mergeInto(fn.body);
    return changed;
}
