import {
    TYPED_ARRAY_CLASSES,
    type TypedArrayKind,
} from "../../typed-array-classes.js";

/** The C++ type of one element of each typed array kind. */
const ELEMENT_CPP_TYPES: Readonly<Record<TypedArrayKind, string>> = {
    i8array: "std::int8_t",
    u8array: "std::uint8_t",
    f64array: "double",
    f32array: "float",
    u16array: "std::uint16_t",
    i16array: "std::int16_t",
    u32array: "std::uint32_t",
    u8clampedarray: "bbl::js::ClampedByte",
    i32array: "std::int32_t",
};

export const TYPED_ARRAY_KINDS: ReadonlyMap<string, TypedArrayKind> = new Map(
    (
        Object.entries(TYPED_ARRAY_CLASSES) as [
            TypedArrayKind,
            (typeof TYPED_ARRAY_CLASSES)[TypedArrayKind],
        ][]
    ).map(([kind, type]) => [type.name, kind]),
);

/** BigInt64Array and BigUint64Array, by constructor name. */
export const BIGINT_ARRAY_KINDS: ReadonlyMap<string, "i64array" | "u64array"> =
    new Map([
        ["BigInt64Array", "i64array"],
        ["BigUint64Array", "u64array"],
    ]);

/** `BYTES_PER_ELEMENT` of a typed-array kind, the BigInt kinds included. */
function typedArrayBytesPerElement(
    kind: TypedArrayKind | "i64array" | "u64array",
): number {
    return kind === "i64array" || kind === "u64array"
        ? 8
        : TYPED_ARRAY_CLASSES[kind].BYTES_PER_ELEMENT;
}

/**
 * `BYTES_PER_ELEMENT` of the typed-array class a library global names
 * (`Float32Array`), or undefined for any other global.
 */
export function typedArrayClassBytesPerElement(
    name: string,
): number | undefined {
    const kind = TYPED_ARRAY_KINDS.get(name) ?? BIGINT_ARRAY_KINDS.get(name);
    return kind === undefined ? undefined : typedArrayBytesPerElement(kind);
}

export const BUFFER_VIEW_KINDS: ReadonlyMap<
    string,
    "arraybuffer" | "dataview"
> = new Map([
    ["ArrayBuffer", "arraybuffer"],
    ["DataView", "dataview"],
]);

/** The C++ element type of the typed array class `name` (`Float32Array`'s `float`); undefined for another. */
export function typedArrayClassElementCpp(name: string): string | undefined {
    const kind = TYPED_ARRAY_KINDS.get(name);
    return kind && ELEMENT_CPP_TYPES[kind];
}

/** The C++ element type of a typed array kind. */
export function typedArrayElementCpp(kind: TypedArrayKind): string {
    return ELEMENT_CPP_TYPES[kind];
}
