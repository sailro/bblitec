import { EmissionMap } from "./emission-transaction.js";
import ts from "typescript";
import { typedArrayClassBytesPerElement } from "./data-types/typed-arrays.js";
import type { LibraryGlobal } from "./symbols.js";

const constants: ReadonlyMap<string, number> = new EmissionMap([
    ["MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER],
    ["MIN_SAFE_INTEGER", Number.MIN_SAFE_INTEGER],
    ["EPSILON", Number.EPSILON],
    ["MAX_VALUE", Number.MAX_VALUE],
    ["MIN_VALUE", Number.MIN_VALUE],
    ["POSITIVE_INFINITY", Infinity],
    ["NEGATIVE_INFINITY", -Infinity],
    ["NaN", NaN],
]);

/** A library class's numeric constant: `Number.EPSILON`, `Float32Array.BYTES_PER_ELEMENT`. */
export function numberConstant(
    expression: ts.Expression,
    libraryGlobal: LibraryGlobal,
): number | undefined {
    if (!ts.isPropertyAccessExpression(expression)) return undefined;
    const owner = libraryGlobal(expression.expression);
    if (owner === "Number") return constants.get(expression.name.text);
    return owner !== undefined && expression.name.text === "BYTES_PER_ELEMENT"
        ? typedArrayClassBytesPerElement(owner)
        : undefined;
}

const predicates: ReadonlyMap<
    string,
    { cpp: string; fold: (value: number) => boolean }
> = new EmissionMap([
    ["isFinite", { cpp: "std::isfinite", fold: Number.isFinite }],
    ["isNaN", { cpp: "std::isnan", fold: Number.isNaN }],
    [
        "isInteger",
        { cpp: "bbl::js::number_is_integer", fold: Number.isInteger },
    ],
    [
        "isSafeInteger",
        { cpp: "bbl::js::number_is_safe_integer", fold: Number.isSafeInteger },
    ],
]);

/** The native function of one of `Number`'s predicates over a double (`isFinite`, ...). */
export function numberPredicateCpp(name: string): string | undefined {
    return predicates.get(name)?.cpp;
}


/** A Number formatting method a generation-time string folds. */
export type NumberFormat = "toFixed" | "toPrecision" | "toExponential";

/** The integer digit counts each format accepts (JavaScript throws a RangeError outside). */
const NUMBER_FORMAT_DIGITS: ReadonlyMap<
    NumberFormat,
    readonly [number, number]
> = new EmissionMap<NumberFormat, readonly [number, number]>([
    ["toFixed", [0, 100]],
    ["toPrecision", [1, 100]],
    ["toExponential", [0, 100]],
]);

/** The format a method name is, or undefined. */
export function numberFormatOf(name: string): NumberFormat | undefined {
    return [...NUMBER_FORMAT_DIGITS.keys()].find((format) => format === name);
}

/**
 * `value.<format>(digits)` folded with the engine's own formatting, or
 * undefined when `digits` is no integer in the format's range.
 */
export function foldNumberFormat(
    format: NumberFormat,
    value: number,
    digits: number | undefined,
): string | undefined {
    if (digits === undefined) return value[format]();
    const [low, high] = NUMBER_FORMAT_DIGITS.get(format)!;
    return Number.isInteger(digits) && digits >= low && digits <= high
        ? value[format](digits)
        : undefined;
}

