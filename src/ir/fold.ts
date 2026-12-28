/**
 * What JavaScript computes of values generation knows: the operators, the
 * template literals, the number and string methods and the library functions
 * every evaluator of the IR folds (`generationValue`,
 * `closedGenerationValue`, emission's top-level constants). Each answers for
 * values alone; reading them from expressions is its caller's.
 */
import { foldMathCall } from "../compiler/math-intrinsics.js";
import {
    foldNumberFormat,
    numberFormatOf,
} from "../compiler/number-intrinsics.js";
import type { IrExpression } from "./model.js";
import { PURE_STRING_METHODS } from "./string-methods.js";

/** A value generation knows: a constant, or an array or object literal of known values. */
export type GenerationValue =
    | number
    | string
    | boolean
    | bigint
    | null
    | undefined
    | readonly GenerationValue[]
    | { readonly [key: string]: GenerationValue };

/** What `generationValue` answers for a value only the run time knows. */
export const UNKNOWN_AT_GENERATION = Symbol("unknown at generation");

type Folded = GenerationValue | typeof UNKNOWN_AT_GENERATION;

/** Whether a value generation knows is truthy, as JavaScript's `Boolean` reads it. */
export function generationTruthy(value: GenerationValue): boolean {
    return (typeof value === "object" && value !== null) || Boolean(value);
}

/** Whether `String` of a value joins a text: a string, a number or a boolean. */
function joins(value: Folded): value is string | number | boolean {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
}

/** A unary operator over a value generation knows. */
export function foldUnary(
    operator: (IrExpression & { kind: "unary" })["operator"],
    operand: Folded,
): Folded {
    if (operand === UNKNOWN_AT_GENERATION) return operand;
    if (operator === "typeof") return typeof operand;
    if (operator === "!") return !generationTruthy(operand);
    if (typeof operand !== "number") return UNKNOWN_AT_GENERATION;
    switch (operator) {
        case "-":
            return -operand;
        case "+":
            return operand;
        case "~":
            return ~operand;
        default:
            return UNKNOWN_AT_GENERATION;
    }
}

/**
 * A binary operator over two values generation knows: a concatenation with a
 * string, a strict comparison of primitives, a loose one of two of one type
 * or with `null` or `undefined`, and the arithmetic, bitwise and relational
 * operators of numbers.
 */
export function foldBinary(
    operator: (IrExpression & { kind: "binary" })["operator"],
    left: Folded,
    right: Folded,
): Folded {
    if (left === UNKNOWN_AT_GENERATION || right === UNKNOWN_AT_GENERATION)
        return UNKNOWN_AT_GENERATION;
    if (
        operator === "+" &&
        (typeof left === "string" || typeof right === "string")
    )
        return joins(left) && joins(right)
            ? String(left) + String(right)
            : UNKNOWN_AT_GENERATION;
    const nullish = (value: GenerationValue): boolean =>
        value === null || value === undefined;
    switch (operator) {
        case "===":
        case "!==":
            // Two objects are equal where they are one, which no value says.
            return typeof left === "object" &&
                left !== null &&
                typeof right === "object" &&
                right !== null
                ? UNKNOWN_AT_GENERATION
                : (left === right) === (operator === "===");
        case "==":
        case "!=":
            if (nullish(left) || nullish(right))
                return (
                    (nullish(left) && nullish(right)) === (operator === "==")
                );
            return typeof left === typeof right && typeof left !== "object"
                ? (left === right) === (operator === "==")
                : UNKNOWN_AT_GENERATION;
    }
    if (typeof left !== "number" || typeof right !== "number")
        return UNKNOWN_AT_GENERATION;
    switch (operator) {
        case "+":
            return left + right;
        case "-":
            return left - right;
        case "*":
            return left * right;
        case "/":
            return left / right;
        case "%":
            return left % right;
        case "**":
            return left ** right;
        case "<<":
            return left << right;
        case ">>":
            return left >> right;
        case ">>>":
            return left >>> right;
        case "&":
            return left & right;
        case "|":
            return left | right;
        case "^":
            return left ^ right;
        case "<":
            return left < right;
        case "<=":
            return left <= right;
        case ">":
            return left > right;
        case ">=":
            return left >= right;
        default:
            return UNKNOWN_AT_GENERATION;
    }
}

/**
 * Cooked template strings joined with `String` of each value, where
 * generation knows each as a primitive `String` writes as JavaScript does.
 */
export function foldTemplate(
    strings: readonly string[],
    values: readonly IrExpression[],
    evaluate: (value: IrExpression) => Folded,
): Folded {
    let joined = strings[0] ?? "";
    for (const [index, part] of values.entries()) {
        const value = evaluate(part);
        if (!joins(value)) return UNKNOWN_AT_GENERATION;
        joined += String(value) + (strings[index + 1] ?? "");
    }
    return joined;
}

/**
 * A library function of values generation knows: a `Math` member
 * (`foldMathCall`; `formatted` where the result goes into a text), `String`,
 * `Number`, `parseFloat` and the predicates of `Number`.
 */
export function foldLibraryCall(
    name: string,
    values: readonly Folded[],
    formatted: boolean,
): Folded {
    if (name.startsWith("Math.")) {
        const numbers = values.filter((value) => typeof value === "number");
        return numbers.length === values.length
            ? (foldMathCall(name.slice("Math.".length), numbers, formatted) ??
                  UNKNOWN_AT_GENERATION)
            : UNKNOWN_AT_GENERATION;
    }
    if (values.length === 0)
        return name === "Number" ? 0 : UNKNOWN_AT_GENERATION;
    const [value] = values;
    if (values.length !== 1 || value === UNKNOWN_AT_GENERATION)
        return UNKNOWN_AT_GENERATION;
    switch (name) {
        case "String":
            return joins(value) || value === null || value === undefined
                ? String(value)
                : UNKNOWN_AT_GENERATION;
        // ToNumber of a primitive.
        case "Number":
            return joins(value) || value === null || value === undefined
                ? Number(value)
                : UNKNOWN_AT_GENERATION;
        case "parseFloat":
            return typeof value === "string"
                ? parseFloat(value)
                : UNKNOWN_AT_GENERATION;
        case "Number.isFinite":
            return Number.isFinite(value);
        case "Number.isInteger":
            return Number.isInteger(value);
        case "Number.isNaN":
            return Number.isNaN(value);
        default:
            return UNKNOWN_AT_GENERATION;
    }
}

/**
 * A method of a number or a string generation knows, called with values it
 * knows, as JavaScript answers it: a number's `toFixed`, `toExponential` or
 * `toPrecision` (`${x.toFixed(1)}` in a shader source) or `toString`, a string's
 * `replace` or `replaceAll` of a string by a string. A call JavaScript
 * throws for (a digit count out of range) is unknown.
 */
export function knownMethodCall(
    receiver: Folded,
    name: string,
    values: readonly Folded[],
    pattern?: RegExp,
): Folded {
    const [first, second] = values;
    try {
        if (
            typeof receiver === "string" &&
            pattern &&
            values.length === 2 &&
            typeof second === "string"
        ) {
            if (name === "replace") return receiver.replace(pattern, second);
            if (name === "replaceAll")
                return receiver.replaceAll(pattern, second);
        }
        if (
            typeof receiver === "number" &&
            values.length <= 1 &&
            (first === undefined || typeof first === "number")
        ) {
            if (name === "toString") return receiver.toString(first);
            const format = numberFormatOf(name);
            if (format) {
                const formatted = foldNumberFormat(format, receiver, first);
                return formatted ?? UNKNOWN_AT_GENERATION;
            }
        }
        const pure = PURE_STRING_METHODS.get(name);
        if (typeof receiver === "string" && pure) {
            const primitives = values.filter(
                (value) =>
                    typeof value === "string" ||
                    typeof value === "number" ||
                    typeof value === "boolean",
            );
            return primitives.length === values.length
                ? pure(receiver, primitives)
                : UNKNOWN_AT_GENERATION;
        }
        if (
            typeof receiver === "string" &&
            values.length === 2 &&
            typeof first === "string" &&
            typeof second === "string"
        ) {
            if (name === "replace") return receiver.replace(first, second);
            if (name === "replaceAll")
                return receiver.replaceAll(first, second);
        }
    } catch {
        return UNKNOWN_AT_GENERATION;
    }
    return UNKNOWN_AT_GENERATION;
}
