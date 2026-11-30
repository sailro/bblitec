/**
 * What evaluating IR may do besides yielding its value: the one predicate
 * emission (operand order) and the engine stage (generation-time folds)
 * decide with.
 */
import type { IrExpression, IrProgram } from "./model.js";
import { walker, walkFunction } from "./walk.js";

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

/**
 * Whether evaluating the expression may write state: a call, an
 * assignment, a construction; and, where `reads` (the program defines
 * accessors, `definesAccessors`), a property or element read.
 */
export function hasEffects(expression: IrExpression, reads: boolean): boolean {
    let effects = false;
    walker((value) => {
        if (
            [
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
            ].includes(value.kind) ||
            (reads &&
                ["property", "element", "super-property"].includes(value.kind))
        )
            effects = true;
    }).expression(expression);
    return effects;
}
