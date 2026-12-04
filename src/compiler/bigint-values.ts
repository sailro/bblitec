// ECMAScript BigInt values (`bbl::js::BigInt`, an exact arbitrary-precision
// integer): literals, arithmetic and bitwise operators, `BigInt(...)`,
// `BigInt.asIntN`/`asUintN` and the `toString`/`valueOf` methods. Mixing a
// BigInt with a Number in arithmetic is JavaScript's TypeError, which the
// checker already rejects; it refuses here too.
import ts from "typescript";
import type { DataLowerer } from "./data-lowering.js";
import { BIGINT_ARRAY_KINDS } from "./data-types/typed-arrays.js";
import { type Value } from "./types.js";
import { valueKinds } from "./type-facts.js";

const bigintType = { kind: "bigint" } as const;

/** Whether an expression's value is a BigInt (and only a BigInt). */
export function isBigIntTyped(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    const kinds = valueKinds(checker.getTypeAtLocation(expression));
    return kinds.size === 1 && kinds.has("bigint");
}

/** `BigInt(number)`: the integer, a RangeError for any other number. */
export function bigintFromNumberCpp(number: string): string {
    return `bbl::js::BigInt::from_number(${number})`;
}

function bigintArrayElement(kind: "i64array" | "u64array"): string {
    return kind === "i64array" ? "std::int64_t" : "std::uint64_t";
}

/**
 * `new BigInt64Array(...)`: a length, an array of BigInts, another BigInt
 * typed array (copied), or a view of an ArrayBuffer.
 */
export function compileBigIntArrayNew(
    lowerer: DataLowerer,
    expression: ts.NewExpression,
): Value | undefined {
    const context = lowerer.context;
    const constructor = context.libraryGlobal(expression.expression);
    const kind = constructor ? BIGINT_ARRAY_KINDS.get(constructor) : undefined;
    if (!kind) return undefined;
    context.reachJsData();
    context.reachFeature("data:bigint", expression);
    const type = { kind } as const;
    const cppType = context.dataTypes.cppType(type);
    const element = bigintArrayElement(kind);
    const arguments_ = expression.arguments ?? [];
    if (arguments_.some(ts.isSpreadElement) || arguments_.length > 3)
        return context.fail(
            expression,
            `${constructor} takes a length, an array, a typed array or a buffer view.`,
        );
    const [source, ...view] = arguments_;
    const fresh = (cpp: string): Value => ({
        ...lowerer.leafValue(cpp, type),
        freshData: true,
    });
    if (!source) return fresh(`${cppType}()`);
    const sourceType = lowerer.dataTypeAt(source);
    if (sourceType?.kind === "arraybuffer") {
        const buffer = lowerer.compileForSink(source, sourceType);
        const offset = view[0]
            ? lowerer.compileForSink(view[0], { kind: "number" })
            : "0.0";
        const length = view[1]
            ? `std::optional<double>(${lowerer.compileForSink(view[1], { kind: "number" })})`
            : "std::nullopt";
        return fresh(`${cppType}(${buffer}, ${offset}, ${length})`);
    }
    if (view.length > 0)
        return context.fail(
            expression,
            `${constructor} takes a byte offset and length only over an ArrayBuffer.`,
        );
    if (sourceType?.kind === "number")
        return fresh(
            `${cppType}(bbl::js::buffer_view_index(${lowerer.compileForSink(source, sourceType)}))`,
        );
    if (sourceType?.kind === "i64array" || sourceType?.kind === "u64array") {
        const copied = lowerer.compileForSink(source, sourceType);
        return fresh(
            `[](const auto& source) { ${cppType} copy(source.size()); for (std::size_t index = 0; index < source.size(); ++index) copy.store(index, static_cast<${element}>(source.load(index))); return copy; }(${copied})`,
        );
    }
    const elements = lowerer.compileForSink(source, {
        kind: "vector",
        element: bigintType,
    });
    return fresh(`bbl::js::bigint_array_from<${element}>(${elements})`);
}

/**
 * `array[index]` of a BigInt typed array: a BigInt read or a store place.
 * An index outside the array refuses at run time, as for the other typed
 * arrays.
 */
export function bigintArrayElementAccess(
    lowerer: DataLowerer,
    owner: Value,
    index: string,
    mode: "read" | "write",
    site: string,
): Value {
    return lowerer.leafValue(
        `bbl::js::bigint_array_${mode === "write" ? "slot" : "load"}(${owner.cpp}, ${index}, ${site})`,
        bigintType,
    );
}

/** `bigint.toString(radix)`, `bigint.valueOf()`. */
export function compileBigIntMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value {
    if (method === "valueOf" && call.arguments.length === 0) return owner;
    if (method === "toString" && call.arguments.length <= 1) {
        const radix = call.arguments[0]
            ? lowerer.compileForSink(call.arguments[0], { kind: "number" })
            : "10";
        return lowerer.leafValue(`(${owner.cpp}).to_string(${radix})`, {
            kind: "string",
        });
    }
    return lowerer.context.fail(
        call.expression,
        `BigInt method '${method}' has no native implementation.`,
    );
}
