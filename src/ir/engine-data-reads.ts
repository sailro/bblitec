import { helperDataRead } from "../compiler/properties.js";

/**
 * A helper rule's data read of an engine object (`helperDataRead`) as the
 * program's value, over the owner held as `ownerCpp` in the engine
 * `engineCpp`: a buffer, a tuple's lanes, null for a tuple or an engine
 * object the helper may not have, undefined for a list of numbers it may
 * not have (a loaded material's `baseColorFactor`); undefined where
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
    if (type.kind !== "optional") return undefined;
    if (type.inner.kind === "tuple")
        return `bbl::ir::nullable_tuple(${data.cpp})`;
    if (type.inner.kind === "handle")
        return `bbl::ir::nullable_engine(${data.cpp})`;
    if (
        type.inner.kind === "vector" &&
        type.inner.element.kind === "number"
    )
        return `bbl::ir::optional_number_array(${data.cpp})`;
    return undefined;
}
