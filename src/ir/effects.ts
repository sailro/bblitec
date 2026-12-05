/**
 * What evaluating IR may do besides yielding its value: the one predicate
 * emission (operand order) and the engine stage (generation-time folds)
 * decide with.
 */
import ts from "typescript";
import { unionMembers, valueKindOf } from "../compiler/type-facts.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrProgram,
    IrStatement,
} from "./model.js";
import { PURE_STRING_METHODS } from "./string-methods.js";
import { walker, walkFunction } from "./walk.js";

/** Whether a value is a primitive: no conversion of it runs program code. */
function primitive(value: IrExpression): boolean {
    return unionMembers(value.type).every((member) =>
        ["number", "string", "boolean", "null", "undefined"].includes(
            valueKindOf(member),
        ),
    );
}

/** A call of a pure string method (`PURE_STRING_METHODS`) on a primitive string, its arguments primitives. */
function pureStringCall(value: IrExpression): boolean {
    return (
        value.kind === "call" &&
        value.callee.kind === "intrinsic" &&
        value.callee.name.startsWith("String.prototype.") &&
        PURE_STRING_METHODS.has(
            value.callee.name.slice("String.prototype.".length),
        ) &&
        value.callee.receiver !== undefined &&
        unionMembers(value.callee.receiver.type).every(
            (member) => valueKindOf(member) === "string",
        ) &&
        value.arguments.every(
            (argument) => !argument.spread && primitive(argument.value),
        )
    );
}

/** The library functions of numbers that read nothing but their arguments; every `Math` member but `random` too. */
const PURE_NUMBER_FUNCTIONS: ReadonlySet<string> = new Set([
    "Number",
    "Number.isFinite",
    "Number.isNaN",
    "Number.isInteger",
    "parseFloat",
    "parseInt",
]);

/** A call of a pure number function (`PURE_NUMBER_FUNCTIONS`), its arguments primitives, whose conversions run no code. */
function pureNumberCall(value: IrExpression): boolean {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        value.callee.receiver !== undefined
    )
        return false;
    const name = value.callee.name;
    return (
        (PURE_NUMBER_FUNCTIONS.has(name) ||
            (name.startsWith("Math.") && name !== "Math.random")) &&
        value.arguments.every(
            (argument) => !argument.spread && primitive(argument.value),
        )
    );
}

/**
 * Whether the program defines accessors (an object literal's or a
 * class's): where it does, a property read may run a getter's code.
 */
export function definesAccessors(program: IrProgram): boolean {
    let literalAccessors = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "object-members" &&
                expression.members.some((member) => member.kind === "accessor")
            )
                literalAccessors = true;
        });
    return (
        literalAccessors ||
        program.classes.some((cls) => cls.accessors.size > 0)
    );
}

/** The names the program's accessors run for: its classes' and its object literals'. */
export function accessorNames(program: IrProgram): ReadonlySet<string> {
    const names = new Set<string>();
    for (const cls of program.classes)
        for (const name of cls.accessors.keys()) names.add(name);
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "object-members")
                for (const member of expression.members)
                    if (member.kind === "accessor")
                        names.add(expression.layout.fields[member.field]!.name);
        });
    return names;
}

/**
 * Whether evaluating the expression may run an accessor: a read of a name
 * one of `accessors` (`accessorNames`) runs for, or by a key other than
 * a constant none runs for.
 */
export function readsRunAccessor(
    expression: IrExpression,
    accessors: ReadonlySet<string>,
): boolean {
    let runs = false;
    walker((value) => {
        if (
            (value.kind === "property" && accessors.has(value.name)) ||
            value.kind === "super-property" ||
            (value.kind === "element" &&
                !(
                    value.index.kind === "constant" &&
                    (typeof value.index.value === "number" ||
                        typeof value.index.value === "string") &&
                    !accessors.has(String(value.index.value))
                ))
        )
            runs = true;
    }).expression(expression);
    return runs;
}

/** The expression kinds whose evaluation may write state or run program code. */
const EFFECT_KINDS: ReadonlySet<string> = new Set([
    "call",
    "new",
    "new-intrinsic",
    "construct",
    "assign",
    "update",
    "delete",
    "await",
    "yield",
    "tagged-template",
    // A module's evaluation runs its top level.
    "dynamic-import",
]);

/** The expression kinds that read only their operands. */
const OPERATOR_KINDS: ReadonlySet<string> = new Set([
    "constant",
    "closure",
    "binary",
    "unary",
    "logical",
    "conditional",
    "view",
    "sequence",
    "template",
]);

/**
 * Whether one expression, its operands aside, reads no state a write
 * could change: an operator, a read of a local nothing reassigns (or of
 * `own`'s own local), a pure library call, a call of a function that
 * reads none (`statelessFunction`), or a store into `own`'s own local.
 */
function stateless(value: IrExpression, own?: IrFunction): boolean {
    if (OPERATOR_KINDS.has(value.kind)) return true;
    if (value.kind === "local")
        return !value.local.reassigned || value.local.function === own;
    if (pureStringCall(value) || pureNumberCall(value)) return true;
    if (value.kind === "call")
        return (
            value.callee.kind === "function" &&
            !value.optional &&
            value.callee.receiver === undefined &&
            statelessFunction(value.callee.function)
        );
    return (
        own !== undefined &&
        (value.kind === "assign" || value.kind === "update") &&
        value.target.kind === "local" &&
        value.target.local.function === own &&
        !value.target.local.captured
    );
}

/**
 * Whether a program function computes its result from its arguments and
 * from locals nothing reassigns alone (`stateless` throughout), throwing
 * nothing. A function in the middle of its own question is not.
 */
const statelessFunctions = new WeakMap<IrFunction, boolean>();
export function statelessFunction(fn: IrFunction): boolean {
    const answer = statelessFunctions.get(fn);
    if (answer !== undefined) return answer;
    statelessFunctions.set(fn, false);
    let result = !fn.async && !fn.generator;
    if (result)
        walkFunction(
            fn,
            (value) => {
                if (result && !stateless(value, fn)) result = false;
            },
            (statement) => {
                if (statement.kind === "throw" || statement.kind === "try")
                    result = false;
            },
        );
    statelessFunctions.set(fn, result);
    return result;
}

/**
 * Whether evaluating the expression reads nothing a write could change
 * (`stateless` throughout): its value is the same before and after any
 * other operand runs.
 */
export function readsNoState(expression: IrExpression): boolean {
    let result = true;
    walker((value) => {
        if (result && !stateless(value)) result = false;
    }).expression(expression);
    return result;
}

/**
 * Whether evaluating the expression may write state: a call, an
 * assignment, a construction; and, where `reads` (the program defines
 * accessors, `definesAccessors`), a property or element read.
 */
export function hasEffects(expression: IrExpression, reads: boolean): boolean {
    let effects = false;
    walker((value) => {
        if (
            (EFFECT_KINDS.has(value.kind) &&
                !pureStringCall(value) &&
                !pureNumberCall(value)) ||
            (reads &&
                ["property", "element", "super-property"].includes(value.kind))
        )
            effects = true;
    }).expression(expression);
    return effects;
}

/**
 * Whether evaluating `block` may reach the instance a constructor makes:
 * it reads `this` or `super`, or makes an arrow function that does.
 */
function reachesThis(block: IrBlock): boolean {
    let found = false;
    const visit = (value: IrExpression): void => {
        if (
            value.kind === "this" ||
            value.kind === "super-property" ||
            (value.kind === "call" &&
                (value.callee.kind === "super" ||
                    value.callee.kind === "super-method" ||
                    value.callee.kind === "super-library")) ||
            (value.kind === "closure" &&
                ts.isArrowFunction(value.function.declaration) &&
                reachesThis(value.function.body))
        )
            found = true;
    };
    walker(visit).block(block);
    return found;
}

/**
 * The field declarations' first, undefined values a constructor's
 * `statements` store over before code that could read the field runs
 * (`overwritten`): until then no statement reaches the instance
 * (`reachesThis`) but to store a value into a field of `this`.
 */
export function overwrittenDefinitions(
    statements: readonly IrStatement[],
): ReadonlySet<IrExpression & { kind: "assign" }> {
    const pending: (IrExpression & { kind: "assign" })[] = [];
    const overwritten = new Set<IrExpression & { kind: "assign" }>();
    for (const statement of statements) {
        const store =
            statement.kind === "expression" &&
            statement.value.kind === "assign" &&
            statement.value.operator === undefined &&
            statement.value.target.kind === "property" &&
            statement.value.target.object.kind === "this" &&
            !reachesThis({
                statements: [
                    { kind: "expression", value: statement.value.value },
                ],
            })
                ? statement.value
                : undefined;
        if (!store) {
            if (reachesThis({ statements: [statement] })) break;
            continue;
        }
        const name = store.target.kind === "property" ? store.target.name : "";
        if (ts.isPropertyDeclaration(store.node) && !store.node.initializer)
            pending.push(store);
        else
            for (const definition of pending)
                if (
                    definition.target.kind === "property" &&
                    definition.target.name === name
                )
                    overwritten.add(definition);
    }
    return overwritten;
}
