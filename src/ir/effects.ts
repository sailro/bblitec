/**
 * What evaluating IR may do besides yielding its value: the one predicate
 * emission (operand order) and the engine stage (generation-time folds)
 * decide with.
 */
import ts from "typescript";
import { absentOf, unionMembers, valueKindOf } from "../compiler/type-facts.js";
import {
    isNullishConstant,
    unview,
    type IrBlock,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrProgram,
    type IrStatement,
} from "./model.js";
import { PURE_STRING_METHODS } from "./string-methods.js";
import { runsUnwritten, type UnwrittenCalls } from "./unwritten-calls.js";
import { containsReturn, walker, walkFunction } from "./walk.js";

/** Whether a type holds primitives only: no conversion of its values runs program code. */
export function primitiveType(type: ts.Type): boolean {
    return unionMembers(type).every((member) =>
        ["number", "string", "boolean", "null", "undefined"].includes(
            valueKindOf(member),
        ),
    );
}

/** Whether a value is a primitive (`primitiveType`). */
export function primitiveValue(value: IrExpression): boolean {
    return primitiveType(value.type);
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
            (argument) => !argument.spread && primitiveValue(argument.value),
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

/** The digits each text of a number may ask for: outside, it throws a RangeError. */
const NUMBER_TEXT_DIGITS: ReadonlyMap<string, readonly [number, number]> =
    new Map([
        ["Number.prototype.toFixed", [0, 100]],
        ["Number.prototype.toExponential", [0, 100]],
        ["Number.prototype.toPrecision", [1, 100]],
        ["Number.prototype.toString", [2, 36]],
    ]);

/** The text of a primitive number (`NUMBER_TEXT_DIGITS`), its digits none or a constant it takes. */
function pureNumberText(value: IrExpression): boolean {
    if (value.kind !== "call" || value.callee.kind !== "intrinsic")
        return false;
    const digits = NUMBER_TEXT_DIGITS.get(value.callee.name);
    const { receiver } = value.callee;
    if (
        !digits ||
        !receiver ||
        !unionMembers(receiver.type).every(
            (member) => valueKindOf(member) === "number",
        )
    )
        return false;
    const [given, ...others] = value.arguments;
    if (!given) return true;
    const asked = !given.spread && unview(given.value);
    return (
        others.length === 0 &&
        asked !== false &&
        asked.kind === "constant" &&
        typeof asked.value === "number" &&
        asked.value >= digits[0] &&
        asked.value <= digits[1]
    );
}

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
            (argument) => !argument.spread && primitiveValue(argument.value),
        )
    );
}

/** The library operations that read a query (`URLSearchParams`) and write nothing. */
const QUERY_READS: ReadonlySet<string> = new Set([
    "URLSearchParams.prototype.get",
    "URLSearchParams.prototype.getAll",
    "URLSearchParams.prototype.has",
]);

/** A query built from a primitive, or a read of one (`QUERY_READS`), its arguments primitives. */
function pureQueryOperation(value: IrExpression): boolean {
    return (
        ((value.kind === "new-intrinsic" && value.name === "URLSearchParams") ||
            (value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                QUERY_READS.has(value.callee.name))) &&
        value.arguments.every(
            (argument) => !argument.spread && primitiveValue(argument.value),
        )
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
 * Whether an element's key may name an accessor: any key but a constant
 * number or string none of `accessors` (`accessorNames`) runs for.
 */
export function keyMayRunAccessor(
    index: IrExpression,
    accessors: ReadonlySet<string>,
): boolean {
    return !(
        index.kind === "constant" &&
        (typeof index.value === "number" || typeof index.value === "string") &&
        !accessors.has(String(index.value))
    );
}

/**
 * Whether evaluating the expression may run an accessor: a read of a name
 * one of `accessors` (`accessorNames`) runs for, or by a key that may name
 * one (`keyMayRunAccessor`).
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
                keyMayRunAccessor(value.index, accessors))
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
 * The operands an operator makes a primitive of, each by its own
 * `toString` or `valueOf` where it is an object: a template's values, a
 * number's or a comparison's operands, a computed key.
 */
export function convertedOperands(
    value: IrExpression,
): readonly IrExpression[] {
    switch (value.kind) {
        case "template":
            return value.values;
        case "unary":
            return ["+", "-", "~"].includes(value.operator)
                ? [value.operand]
                : [];
        case "binary": {
            const { operator, left, right } = value;
            if (operator === "in") return [left];
            if (["===", "!==", "instanceof"].includes(operator)) return [];
            // An object loosely equals none by what it is, not by what it holds.
            if (
                (operator === "==" || operator === "!=") &&
                (isNullishConstant(left) || isNullishConstant(right))
            )
                return [];
            return [left, right];
        }
        case "element":
            return [value.index];
        default:
            return [];
    }
}

/** Whether an operator reads what an object it is given holds: its keys (`in`), or its text or number (`${list}`, `+list`). */
const readsObject = (value: IrExpression): boolean =>
    (value.kind === "binary" && value.operator === "in") ||
    convertedOperands(value).some((operand) => !primitiveValue(operand));

/**
 * Whether one expression, its operands aside, reads no state a write
 * could change: an operator on what it is given, a read of a local nothing reassigns (or of
 * `own`'s own local), a pure library call, a call of a function that
 * reads none (`statelessFunction`), or a store into `own`'s own local.
 */
function stateless(value: IrExpression, own?: IrFunction): boolean {
    if (OPERATOR_KINDS.has(value.kind)) return !readsObject(value);
    if (value.kind === "local")
        return !value.local.reassigned || value.local.function === own;
    if (pureStringCall(value) || pureNumberCall(value) || pureNumberText(value))
        return true;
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
function readsNoState(expression: IrExpression): boolean {
    let result = true;
    walker((value) => {
        if (result && !stateless(value)) result = false;
    }).expression(expression);
    return result;
}

/**
 * Whether evaluating the expression before or after any other operand is the
 * same: it reads no state (`readsNoState`), or makes a new object, array or
 * regular expression of such values.
 */
export function givesTheSameAnytime(expression: IrExpression): boolean {
    const value = unview(expression);
    switch (value.kind) {
        case "regexp":
            return true;
        case "object":
            return value.fields.every(givesTheSameAnytime);
        case "array":
            return value.elements.every(
                (element) =>
                    !element.spread && givesTheSameAnytime(element.value),
            );
        default:
            return readsNoState(value);
    }
}

/** The lookups of a collection, which compare what it holds and run nothing. */
const LOOKUPS: ReadonlySet<string> = new Set([
    "Array.prototype.includes",
    "Array.prototype.indexOf",
    "Map.prototype.get",
    "Map.prototype.has",
    "Set.prototype.has",
]);

/** Whether an expression, its operands aside, is one known to run no function: none of the program's, and none that changes what the program holds. */
function runsNothing(
    value: IrExpression,
    accessors: ReadonlySet<string>,
): boolean {
    if (OPERATOR_KINDS.has(value.kind))
        return (
            !readsObject(value) &&
            !(value.kind === "binary" && value.operator === "instanceof")
        );
    switch (value.kind) {
        case "local":
        case "this":
        case "optional-chain":
            return true;
        case "property":
            return !accessors.has(value.name);
        case "private":
            return value.name.member.kind === "field";
        case "element":
            return (
                primitiveValue(value.index) &&
                (accessors.size === 0 ||
                    (value.index.type.flags & ts.TypeFlags.NumberLike) !== 0)
            );
        case "call":
            return (
                pureStringCall(value) ||
                pureNumberCall(value) ||
                pureNumberText(value) ||
                (value.callee.kind === "intrinsic" &&
                    LOOKUPS.has(value.callee.name))
            );
        default:
            return false;
    }
}

/**
 * Whether a call of `fn` runs no code but its own and that of the functions
 * it names, all made of what is known to run none (`runsNothing`): what is
 * not known to counts as code that may do anything.
 */
export function runsOnlyItself(
    fn: IrFunction,
    accessors: ReadonlySet<string>,
): boolean {
    const functions = new Set([fn]);
    let only = true;
    for (const each of functions) {
        only &&= !each.async && !each.generator;
        if (!only) return false;
        walkFunction(
            each,
            (value) => {
                if (value.kind === "call" && value.callee.kind === "function")
                    functions.add(value.callee.function);
                else only &&= runsNothing(value, accessors);
            },
            (statement) => {
                only &&=
                    statement.kind !== "for-of" && statement.kind !== "for-in";
            },
        );
    }
    return only;
}

/**
 * Which property and element reads may run a getter: `false` (none), `true`
 * (any), or those of the accessors a program defines (`unwrittenCalls`).
 */
export type AccessorReads = boolean | UnwrittenCalls;

/** Whether an object is known to run no getter where its property `name` is read, or any where it has none. */
export type PlainObject = (
    object: IrExpression,
    name: string | undefined,
) => boolean;

const readName = (
    read: IrExpression & { kind: "property" | "element" },
): string | undefined => (read.kind === "property" ? read.name : undefined);

/** What an expression may run where nothing tells what its program defines, the accessors aside. */
const ANY_UNWRITTEN: UnwrittenCalls = {
    accessors: new Set(),
    getters: false,
    conversions: true,
    iterators: true,
};

/**
 * Whether evaluating the expression may write state: a call, an
 * assignment, a construction, a conversion or an iteration that runs code of
 * the program (`runsUnwritten`); and, where `reads` names accessors, a
 * property or element read that may invoke one (unless `isPlain` certifies
 * the receiver is a plain data object with no getters).
 */
export function hasEffects(
    expression: IrExpression,
    reads: AccessorReads,
    isPlain?: PlainObject,
): boolean {
    let effects = false;
    walker((value) => {
        effects ||= hasOwnEffect(value, reads, isPlain);
    }).expression(expression);
    return effects;
}

/** Whether evaluating the expression itself, once its operands are, may write state (`hasEffects`). */
export function hasOwnEffect(
    value: IrExpression,
    reads: AccessorReads,
    isPlain?: PlainObject,
): boolean {
    if (EFFECT_KINDS.has(value.kind))
        return !(
            pureStringCall(value) ||
            pureNumberCall(value) ||
            pureNumberText(value) ||
            pureQueryOperation(value)
        );
    if (
        runsUnwritten(
            value,
            typeof reads === "boolean" ? ANY_UNWRITTEN : reads,
            isPlain,
        )
    )
        return true;
    if (reads === false) return false;
    if (reads === true)
        return (
            value.kind === "super-property" ||
            ((value.kind === "element" || value.kind === "property") &&
                !isPlain?.(value.object, readName(value)))
        );
    const { accessors } = reads;
    if (accessors.size === 0) return false;
    return (
        (value.kind === "property" &&
            accessors.has(value.name) &&
            !isPlain?.(value.object, readName(value))) ||
        value.kind === "super-property" ||
        (value.kind === "element" &&
            keyMayRunAccessor(value.index, accessors) &&
            !isPlain?.(value.object, readName(value)))
    );
}

/** Whether a value may be absent where a member of it is read: its type admits it, an assertion denies it, an array's end is before it, or a dictionary lacks it. */
export function mayBeAbsent(value: IrExpression): boolean {
    const read = unview(value);
    return (
        read.kind === "element" ||
        absentOf(read.type) !== "none" ||
        (read.kind === "property" &&
            !read.object.type.getNonNullableType().getProperty(read.name))
    );
}

/** Whether evaluating the expression, or reading a member of it where `object`, may read one of an absent value: JavaScript's TypeError. */
export function mayReadAbsent(
    expression: IrExpression,
    object = false,
): boolean {
    let reads = object && mayBeAbsent(expression);
    walker((value) => {
        const from =
            value.kind === "property" || value.kind === "element"
                ? value.object
                : value.kind === "call" && value.callee.kind === "intrinsic"
                  ? value.callee.receiver
                  : undefined;
        reads ||= from !== undefined && mayBeAbsent(from);
    }).expression(expression);
    return reads;
}

/**
 * Whether evaluating `block` reaches the instance a constructor of `owner`
 * makes only to read its fields `settled` names, to store into its fields,
 * and to call its methods that do no more (`visiting` the ones being
 * checked): no `super`, no accessor, no arrow function reading `this`,
 * and `this` never given as a value.
 */
function settledReads(
    block: IrBlock,
    owner: IrClass,
    settled: ReadonlySet<string>,
    visiting: Set<IrFunction>,
): boolean {
    const allowed = new Set<IrExpression>();
    let safe = true;
    const method = (name: string): IrFunction | undefined =>
        owner.accessors.has(name) ? undefined : owner.methods.get(name);
    walker((value) => {
        if (!safe) return;
        if (value.kind === "this") {
            if (!allowed.has(value)) safe = false;
            return;
        }
        if (
            value.kind === "super-property" ||
            (value.kind === "closure" &&
                ts.isArrowFunction(value.function.declaration) &&
                !settledReads(value.function.body, owner, new Set(), visiting))
        ) {
            safe = false;
            return;
        }
        if (value.kind === "property" && value.object.kind === "this") {
            if (owner.accessors.has(value.name) || !settled.has(value.name))
                safe = false;
            else allowed.add(value.object);
        } else if (
            value.kind === "assign" &&
            value.target.kind === "property" &&
            value.target.object.kind === "this" &&
            !owner.accessors.has(value.target.name)
        )
            allowed.add(value.target.object);
        else if (value.kind === "call") {
            const callee = value.callee;
            if (
                callee.kind === "super" ||
                callee.kind === "super-method" ||
                callee.kind === "super-library"
            )
                safe = false;
            else if (
                callee.kind === "method" &&
                callee.receiver.kind === "this"
            ) {
                const called = method(callee.name);
                if (
                    !called ||
                    (!visiting.has(called) &&
                        !settledReads(
                            called.body,
                            owner,
                            settled,
                            visiting.add(called),
                        ))
                )
                    safe = false;
                else allowed.add(callee.receiver);
            }
        }
    }).block(block);
    return safe;
}

/**
 * The field declarations' first, undefined values a constructor of `owner`
 * stores over in its top-level `statements` before code that could read
 * the field runs (`overwritten`): until then each statement reaches the
 * instance only to read the fields stored so far, store fields and call its
 * methods that do no more (`settledReads`), and none ends the constructor
 * but by throwing, which leaves the instance to no one.
 */
export function overwrittenDefinitions(
    statements: readonly IrStatement[],
    owner: IrClass,
): ReadonlySet<IrExpression & { kind: "assign" }> {
    const pending: (IrExpression & { kind: "assign" })[] = [];
    const settled = new Set<string>();
    const overwritten = new Set<IrExpression & { kind: "assign" }>();
    for (const statement of statements) {
        const block = { statements: [statement] };
        if (
            block.statements.some(containsReturn) ||
            !settledReads(block, owner, settled, new Set())
        )
            break;
        const store =
            statement.kind === "expression" &&
            statement.value.kind === "assign" &&
            statement.value.operator === undefined &&
            statement.value.target.kind === "property" &&
            statement.value.target.object.kind === "this"
                ? statement.value
                : undefined;
        if (!store || store.target.kind !== "property") continue;
        const name = store.target.name;
        if (ts.isPropertyDeclaration(store.node) && !store.node.initializer) {
            pending.push(store);
            continue;
        }
        settled.add(name);
        for (const definition of pending)
            if (
                definition.target.kind === "property" &&
                definition.target.name === name
            )
                overwritten.add(definition);
    }
    return overwritten;
}
