/** The typed array classes, each with its element type in `bbl::js::TypedArray`. */
export const IR_TYPED_ARRAYS: ReadonlyMap<string, string> = new Map([
    ["Int8Array", "std::int8_t"],
    ["Uint8Array", "std::uint8_t"],
    ["Uint8ClampedArray", "bbl::js::ClampedByte"],
    ["Int16Array", "std::int16_t"],
    ["Uint16Array", "std::uint16_t"],
    ["Int32Array", "std::int32_t"],
    ["Uint32Array", "std::uint32_t"],
    ["Float32Array", "float"],
    ["Float64Array", "double"],
]);

/** The C++ element type of the typed array class `name` (`Float32Array`'s `float`); undefined for another. */
export function typedArrayElement(name: string): string | undefined {
    return IR_TYPED_ARRAYS.get(name);
}
