/**
 * `element.innerHTML === ""` (or `!==`): whether the element holds anything,
 * which its retained tree answers without the markup it would serialize.
 */
import type ts from "typescript";
import { declaredInDomLibrary } from "../compiler/symbols.js";
import {
    EQUALITY_OPERATORS,
    unview,
    type IrExpression,
    type IrProgram,
} from "./model.js";
import { MARKUP_EMPTY } from "./synthetic-intrinsics.js";
import { rewriteFunction } from "./walk.js";

/** The element whose `innerHTML` an expression reads. */
function markupOwner(
    expression: IrExpression,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    const read = unview(expression);
    return read.kind === "property" &&
        read.name === "innerHTML" &&
        !read.optional &&
        declaredInDomLibrary(
            checker.getPropertyOfType(
                checker.getNonNullableType(read.object.type),
                read.name,
            ),
        )
        ? read.object
        : undefined;
}

function isEmptyText(expression: IrExpression): boolean {
    const read = unview(expression);
    return read.kind === "constant" && read.value === "";
}

/** Reads each comparison of an element's `innerHTML` to the empty string as `MARKUP_EMPTY`. */
export function spellEmptyMarkupTests(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "binary" ||
                !EQUALITY_OPERATORS.has(expression.operator)
            )
                return undefined;
            const { node, type, left, right } = expression;
            const object = isEmptyText(right)
                ? markupOwner(left, checker)
                : isEmptyText(left)
                  ? markupOwner(right, checker)
                  : undefined;
            if (!object) return undefined;
            const empty: IrExpression = {
                kind: "property",
                object,
                name: MARKUP_EMPTY,
                optional: false,
                node,
                type,
            };
            return expression.operator.startsWith("!")
                ? { kind: "unary", operator: "!", operand: empty, node, type }
                : empty;
        });
}
