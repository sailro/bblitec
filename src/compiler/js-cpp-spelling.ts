/**
 * Single-owner C++ spelling builders for `bbl::js::` runtime helper calls
 * emitted across the pinned lowerers.
 */

export function jsSameValue(left: string, right: string): string {
    return `bbl::js::same_value(${left}, ${right})`;
}

export function jsStringLength(value: string): string {
    return `bbl::js::string_length(${value})`;
}

export function jsNumberToString(value: string): string {
    return `bbl::js::number_to_string(${value})`;
}

export function jsNumberAt(collection: string, index: string): string {
    return `bbl::js::number_at(${collection}, ${index})`;
}

export function jsTypedArraySet(
    receiver: string,
    source: string,
    offset: string,
): string {
    return `bbl::js::typed_array_set(${receiver}, ${source}, ${offset})`;
}

export function jsArrayFromIterable(
    elementType: string,
    iterable: string,
    projector?: string,
): string {
    return projector
        ? `bbl::js::array_from_iterable<${elementType}>(${iterable}, ${projector})`
        : `bbl::js::array_from_iterable<${elementType}>(${iterable})`;
}

export function jsArrayJoin(
    values: string,
    separator: string,
    formatter?: string,
): string {
    return formatter
        ? `bbl::js::array_join(${values}, ${separator}, ${formatter})`
        : `bbl::js::array_join(${values}, ${separator})`;
}

export function jsStringPositionSearch(
    helper: string,
    receiver: string,
    needle: string,
    position?: string,
): string {
    return position
        ? `bbl::js::${helper}(${receiver}, ${needle}, ${position})`
        : `bbl::js::${helper}(${receiver}, ${needle})`;
}

export function jsNumberTruthy(value: string): string {
    return `bbl::js::number_truthy(${value})`;
}

export function jsStringArraySort(values: string): string {
    return `bbl::js::string_array_sort(${values})`;
}

export function jsToUint8(value: string): string {
    return `bbl::js::to_uint8(${value})`;
}

export function jsPresentPointee(value: string): string {
    return `bbl::js::present_pointee(${value})`;
}

export function jsNamedError(nameLiteral: string, message: string): string {
    return `bbl::js::NamedError(${nameLiteral}, ${message})`;
}

export function jsConcat(parts: readonly string[]): string {
    return `bbl::js::concat(${parts.join(", ")})`;
}

export function jsNumberPart(value: string): string {
    return `bbl::js::NumberPart(${value})`;
}

/** A concatenation's operand that may be absent, which then joins as `absent`. */
export function jsOptionalPart(
    value: string,
    kind: "number" | "text",
    absent: "null" | "undefined",
): string {
    return kind === "number"
        ? `bbl::js::OptionalNumberPart(${value}, "${absent}")`
        : `bbl::js::text_or(${value}, "${absent}")`;
}

export function jsBufferViewIndex(value: string): string {
    return `bbl::js::buffer_view_index(${value})`;
}

export function jsMakeGcShared(cppType: string): string {
    return `bbl::js::make_gc_shared<${cppType}>()`;
}

export function jsRegExp(
    pattern: string,
    global: boolean,
    ignoreCase: boolean,
): string {
    return `bbl::js::RegExp(${pattern}, ${global}, ${ignoreCase})`;
}
