/**
 * What JavaScript computes of values generation knows: the operators, the
 * template literals, the number and string methods and the library functions
 * every evaluator of the IR folds (`generationValue`,
 * `closedGenerationValue`, emission's top-level constants). Each answers for
 * values alone; reading them from expressions is its caller's.
 */
import ts from "typescript";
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

/** The literal of the source that makes each array or object generation knows. */
const makers = new WeakMap<object, ts.Node>();

/** An array or object generation knows, the literal `node` making it. */
export function madeBy<T extends object>(node: ts.Node, value: T): T {
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node))
        makers.set(value, node);
    return value;
}

/** The literal of the source making an array or object generation knows, where one does. */
export const makerOf = (value: object): ts.Node | undefined =>
    makers.get(value);

/** What generation knows of the array or object `value` said otherwise: the literal making it is the same. */
export function madeAs<T extends object>(value: object, part: T): T {
    const maker = makers.get(value);
    if (maker) makers.set(part, maker);
    return part;
}

/**
 * Whether two arrays or objects generation knows are one: two literals never
 * make the same, and one makes a single object where the program runs it once.
 * Undefined where no value says.
 */
function sameObject(left: object, right: object): boolean | undefined {
    const maker = makers.get(left);
    const other = makers.get(right);
    if (!maker || !other) return undefined;
    if (maker !== other) return false;
    const repeated = ts.findAncestor(
        maker,
        (node) =>
            ts.isFunctionLike(node) ||
            ts.isClassLike(node) ||
            ts.isIterationStatement(node, false),
    );
    return repeated ? undefined : true;
}

/** Whether a value generation knows is truthy, as JavaScript's `Boolean` reads it. */
export function generationTruthy(value: GenerationValue): boolean {
    return (typeof value === "object" && value !== null) || Boolean(value);
}

/** Whether a value is a string, a number or a boolean, which `String` joins to a text as it is. */
export function isGenerationScalar(
    value: unknown,
): value is string | number | boolean {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
}

/** Whether a logical operator gives its right operand after a left one generation knows. */
export function takesRight(
    operator: "&&" | "||" | "??",
    left: GenerationValue,
): boolean {
    return operator === "??"
        ? left === null || left === undefined
        : Boolean(left) === (operator === "&&");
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
 * string, a strict comparison (`sameObject` for two objects), a loose one of
 * two primitives of one type or with `null` or `undefined`, and the
 * arithmetic, bitwise and relational operators of numbers.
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
        return isGenerationScalar(left) && isGenerationScalar(right)
            ? String(left) + String(right)
            : UNKNOWN_AT_GENERATION;
    const nullish = (value: GenerationValue): boolean =>
        value === null || value === undefined;
    switch (operator) {
        case "===":
        case "!==":
            if (
                typeof left === "object" &&
                left !== null &&
                typeof right === "object" &&
                right !== null
            ) {
                const same = sameObject(left, right);
                return same === undefined
                    ? UNKNOWN_AT_GENERATION
                    : same === (operator === "===");
            }
            return (left === right) === (operator === "===");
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
        if (!isGenerationScalar(value)) return UNKNOWN_AT_GENERATION;
        joined += String(value) + (strings[index + 1] ?? "");
    }
    return joined;
}

/** `convert` of a primitive, but for a bigint. */
const ofPrimitive =
    (convert: (value: GenerationValue) => Folded) =>
    (value: GenerationValue): Folded =>
        isGenerationScalar(value) || value === null || value === undefined
            ? convert(value)
            : UNKNOWN_AT_GENERATION;

/** The library functions of one value `foldLibraryCall` answers. */
const FOLDED_FUNCTIONS: ReadonlyMap<
    string,
    (value: GenerationValue) => Folded
> = new Map<string, (value: GenerationValue) => Folded>([
    ["String", ofPrimitive(String)],
    ["Number", ofPrimitive(Number)],
    [
        "parseFloat",
        (value) =>
            typeof value === "string"
                ? parseFloat(value)
                : UNKNOWN_AT_GENERATION,
    ],
    ["Number.isFinite", Number.isFinite],
    ["Number.isInteger", Number.isInteger],
    ["Number.isNaN", Number.isNaN],
]);

/**
 * A library function of values generation knows: a `Math` member
 * (`foldMathCall`; `formatted` where the result goes into a text) or one of
 * `FOLDED_FUNCTIONS`. The arguments of another are not evaluated.
 */
export function foldLibraryCall(
    name: string,
    values: readonly IrExpression[],
    evaluate: (value: IrExpression) => Folded,
    formatted: boolean,
): Folded {
    if (name.startsWith("Math.")) {
        const numbers: number[] = [];
        for (const each of values) {
            const value = evaluate(each);
            if (typeof value !== "number") return UNKNOWN_AT_GENERATION;
            numbers.push(value);
        }
        return (
            foldMathCall(name.slice("Math.".length), numbers, formatted) ??
            UNKNOWN_AT_GENERATION
        );
    }
    const fold = FOLDED_FUNCTIONS.get(name);
    if (!fold || values.length > 1) return UNKNOWN_AT_GENERATION;
    const [given] = values;
    if (!given) return name === "Number" ? 0 : UNKNOWN_AT_GENERATION;
    const value = evaluate(given);
    return value === UNKNOWN_AT_GENERATION ? value : fold(value);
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
            const primitives = values.filter(isGenerationScalar);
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
