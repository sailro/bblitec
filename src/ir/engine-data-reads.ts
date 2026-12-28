import { helperDataRead } from "../compiler/properties.js";
import { typedArrayElementCpp } from "../engine-operations.js";

/**
 * A helper rule's data read of an engine object (`helperDataRead`) as the
 * program's value, over the owner held as `ownerCpp` in the engine
 * `engineCpp`: a buffer, a tuple's lanes, null for a tuple or an engine
 * object the helper may not have, undefined for a list of numbers or a
 * typed array it may not have (a loaded material's `baseColorFactor`, a
 * mesh's `_cpuPositions`, which shares the engine's array); a list of
 * numbers as a fresh array, or as a fresh typed array where the pin holds
 * one (`pinnedTypedArray`: a mesh's `worldMatrix`); a function of no
 * argument, the native callback as it is read; undefined where
 * emission spells none. Engine emission reads through it, and the engine
 * stage inlines a view whose reads it answers.
 */
export function helperDataValue(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
): string | undefined {
    const data = helperDataRead(owner, property, ownerCpp, engineCpp);
    const type = data?.dataType;
    if (!data || !type) return undefined;
    if (type.kind === "arraybuffer")
        return `bbl::ir::array_buffer_value(${data.cpp})`;
    if (type.kind === "tuple") return `bbl::ir::tuple_value(${data.cpp})`;
    // The engine's own Float32Array (a transform node's `worldMatrix`).
    if (type.kind === "f32array") return `bbl::ir::typed_value(${data.cpp})`;
    // A scene node's `worldMatrix`, whichever node it is: a fresh
    // Float32Array of its lanes, as a mesh's is (`pinnedTypedArray`).
    if (type.kind === "numberindex")
        return `[](const bbl::js::NumericArrayView& lanes) { const std::size_t count = lanes.size(); bbl::js::F32Array values(count); float* dst = values.data(); for (std::size_t index = 0; index < count; ++index) dst[index] = static_cast<float>(lanes.load(index)); return bbl::ir::typed_value(std::move(values)); }(${data.cpp})`;
    // A native callback (a compute task's `dispose`), as it is when read.
    if (type.kind === "function") return `bbl::ir::callback_value(${data.cpp})`;
    if (type.kind === "vector" && type.element.kind === "number")
        return data.pinnedTypedArray
            ? `bbl::ir::typed_copy_as<${typedArrayElementCpp(data.pinnedTypedArray)}>(${data.cpp})`
            : `bbl::ir::optional_number_array(${data.cpp})`;
    if (type.kind !== "optional") return undefined;
    if (type.inner.kind === "tuple")
        return `bbl::ir::nullable_tuple(${data.cpp})`;
    if (type.inner.kind === "handle")
        return `bbl::ir::nullable_engine(${data.cpp})`;
    if (["boolean", "number", "string"].includes(type.inner.kind))
        return `bbl::ir::optional_scalar(${data.cpp})`;
    if (type.inner.kind === "vector" && type.inner.element.kind === "number")
        return `bbl::ir::optional_number_array(${data.cpp})`;
    if (type.inner.kind === "f32array" || type.inner.kind === "u32array")
        return `[](const auto& stream) { return stream.has_value() ? bbl::ir::typed_value(*stream) : bbl::ir::Value(); }(${data.cpp})`;
    return undefined;
}
