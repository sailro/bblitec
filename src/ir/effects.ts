/**
 * What evaluating IR may do besides yielding its value: the one predicate
 * emission (operand order) and the engine stage (generation-time folds)
 * decide with.
 */
import { unionMembers, valueKindOf } from "../compiler/type-facts.js";
import type { IrExpression, IrProgram } from "./model.js";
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

/**
 * Whether evaluating the expression may write state: a call, an
 * assignment, a construction; and, where `reads` (the program defines
 * accessors, `definesAccessors`), a property or element read.
 */
export function hasEffects(expression: IrExpression, reads: boolean): boolean {
    let effects = false;
    walker((value) => {
        if (
            ([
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
            ].includes(value.kind) &&
                !pureStringCall(value) &&
                !pureNumberCall(value)) ||
            (reads &&
                ["property", "element", "super-property"].includes(value.kind))
        )
            effects = true;
    }).expression(expression);
    return effects;
}
