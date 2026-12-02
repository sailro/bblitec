#pragma once
// The web platform's data objects for IR programs, each the native value an
// object holds (`HostObject`): DataView (`js::DataView`), TextDecoder
// (`js::TextDecoder`) and DOMRect. Emission includes it where a program
// reaches one.
#include <bblite/features/web_objects.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/js_text_codec.hpp>

#if !BBLITE_WEB_OBJECTS
#error                                                                                             \
    "ir_web.hpp holds platform objects in the IR runtime's HostObject slot: BBLITE_WEB_OBJECTS (platform:web-objects)."
#endif

#include <algorithm>
#include <cmath>
#include <limits>
#include <string>
#include <string_view>

namespace bbl::ir {

/** A DataView: the native view, and the ArrayBuffer object it views, which `buffer` reads. */
struct DataViewState {
    js::DataView view;
    Value buffer;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(buffer); }
};

/** A DOMRect: its origin and its size, which its edges derive. */
struct DomRectState {
    double x = 0.0;
    double y = 0.0;
    double width = 0.0;
    double height = 0.0;
};

/** The lanes a DataView reads: their width in bytes and native read. */
enum class DataViewLane { uint8, int8, uint16, int16, uint32, int32, float32, float64 };

namespace detail {
[[nodiscard]] inline Value construct_data_view(Array<Value> arguments);
template <DataViewLane Lane>
[[nodiscard]] Value data_view_get_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value data_view_byte_length(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value data_view_byte_offset(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value data_view_buffer(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value construct_text_decoder(Array<Value> arguments);
[[nodiscard]] inline Value text_decoder_decode_method(const Value& self, Array<Value> arguments);
template <double DomRectState::* Member>
[[nodiscard]] Value dom_rect_get(const Value& self, Array<Value> arguments);
template <double DomRectState::* Member>
[[nodiscard]] Value dom_rect_set(const Value& self, Array<Value> arguments);
template <bool Horizontal, bool Far>
[[nodiscard]] Value dom_rect_edge(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value dom_rect_to_json(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value construct_dom_rect(Array<Value> arguments);
} // namespace detail

inline const Class data_view_class{
    "DataView",
    nullptr,
    {{"getUint8", &detail::data_view_get_method<DataViewLane::uint8>},
     {"getInt8", &detail::data_view_get_method<DataViewLane::int8>},
     {"getUint16", &detail::data_view_get_method<DataViewLane::uint16>},
     {"getInt16", &detail::data_view_get_method<DataViewLane::int16>},
     {"getUint32", &detail::data_view_get_method<DataViewLane::uint32>},
     {"getInt32", &detail::data_view_get_method<DataViewLane::int32>},
     {"getFloat32", &detail::data_view_get_method<DataViewLane::float32>},
     {"getFloat64", &detail::data_view_get_method<DataViewLane::float64>}},
    {{"byteLength", &detail::data_view_byte_length, nullptr},
     {"byteOffset", &detail::data_view_byte_offset, nullptr},
     {"buffer", &detail::data_view_buffer, nullptr}},
    &detail::construct_data_view,
    {}};

inline const Class text_decoder_class{"TextDecoder",
                                      nullptr,
                                      {{"decode", &detail::text_decoder_decode_method}},
                                      {},
                                      &detail::construct_text_decoder,
                                      {}};

/** DOMRectReadOnly.prototype: the origin, the size and the edges read, and `toJSON`. */
inline const Class dom_rect_read_only_class{
    "DOMRectReadOnly",
    nullptr,
    {{"toJSON", &detail::dom_rect_to_json}},
    {{"x", &detail::dom_rect_get<&DomRectState::x>, nullptr},
     {"y", &detail::dom_rect_get<&DomRectState::y>, nullptr},
     {"width", &detail::dom_rect_get<&DomRectState::width>, nullptr},
     {"height", &detail::dom_rect_get<&DomRectState::height>, nullptr},
     {"top", &detail::dom_rect_edge<false, false>, nullptr},
     {"right", &detail::dom_rect_edge<true, true>, nullptr},
     {"bottom", &detail::dom_rect_edge<false, true>, nullptr},
     {"left", &detail::dom_rect_edge<true, false>, nullptr}},
    nullptr,
    {}};

/** DOMRect.prototype: the origin and the size, each also written. */
inline const Class dom_rect_class{
    "DOMRect",
    &dom_rect_read_only_class,
    {},
    {{"x", &detail::dom_rect_get<&DomRectState::x>, &detail::dom_rect_set<&DomRectState::x>},
     {"y", &detail::dom_rect_get<&DomRectState::y>, &detail::dom_rect_set<&DomRectState::y>},
     {"width", &detail::dom_rect_get<&DomRectState::width>,
      &detail::dom_rect_set<&DomRectState::width>},
     {"height", &detail::dom_rect_get<&DomRectState::height>,
      &detail::dom_rect_set<&DomRectState::height>}},
    &detail::construct_dom_rect,
    {}};

/** A DOMRect of an origin and a size (an element's measured box). */
[[nodiscard]] inline Value make_dom_rect(double x, double y, double width, double height) {
    return detail::make_builtin(dom_rect_class, HostObject(DomRectState{x, y, width, height}));
}

/** `new DOMRect(x, y, width, height)`: each ToNumber, an omitted one 0. */
[[nodiscard]] inline Value dom_rect_of(const Value& x, const Value& y, const Value& width,
                                       const Value& height) {
    const auto lane = [](const Value& value) {
        return value.is<Undefined>() ? 0.0 : to_number(value);
    };
    return make_dom_rect(lane(x), lane(y), lane(width), lane(height));
}

/**
 * `new DataView(buffer, byteOffset, byteLength)`: a view of an ArrayBuffer
 * object, its offset and length each ToIndex; a TypeError for another
 * value, a RangeError past the buffer's end.
 */
[[nodiscard]] inline Value make_data_view(const Value& buffer, const Value& offset,
                                          const Value& length) {
    const auto* bytes = detail::internal_of<js::ArrayBuffer>(buffer);
    if (!bytes)
        throw js::NamedError("TypeError",
                             "First argument to DataView constructor must be an ArrayBuffer");
    const auto start = js::to_index(to_number(offset));
    if (!start || *start > bytes->byte_length())
        throw js::NamedError("RangeError", "Start offset is outside the bounds of the buffer");
    std::size_t size = bytes->byte_length() - *start;
    if (!length.is<Undefined>()) {
        const auto view = js::to_index(to_number(length));
        if (!view || *view > size)
            throw js::NamedError("RangeError", "Invalid DataView length");
        size = *view;
    }
    return detail::make_builtin(
        data_view_class, HostObject(DataViewState{js::DataView(*bytes, *start, size), buffer}));
}

/**
 * `view.get<Lane>(byteOffset, littleEndian)`: the lane at a byte offset
 * (ToIndex), big-endian unless `littleEndian` is truthy; a RangeError past
 * the view's end.
 */
template <DataViewLane Lane>
[[nodiscard]] double data_view_get(const Value& view, const Value& offset, const Value& little) {
    const auto& data = detail::host_of<DataViewState>(view, "DataView.prototype.get").view;
    constexpr std::size_t width = Lane == DataViewLane::uint8 || Lane == DataViewLane::int8     ? 1
                                  : Lane == DataViewLane::uint16 || Lane == DataViewLane::int16 ? 2
                                  : Lane == DataViewLane::float64                               ? 8
                                                                                                : 4;
    const auto index = js::to_index(to_number(offset));
    if (!index || *index > data.byte_length() || width > data.byte_length() - *index)
        throw js::NamedError("RangeError", "Offset is outside the bounds of the DataView");
    const bool endian = truthy(little);
    if constexpr (Lane == DataViewLane::uint8)
        return data.get_uint8(*index);
    else if constexpr (Lane == DataViewLane::int8)
        return data.get_int8(*index);
    else if constexpr (Lane == DataViewLane::uint16)
        return data.get_uint16(*index, endian);
    else if constexpr (Lane == DataViewLane::int16)
        return data.get_int16(*index, endian);
    else if constexpr (Lane == DataViewLane::uint32)
        return data.get_uint32(*index, endian);
    else if constexpr (Lane == DataViewLane::int32)
        return data.get_int32(*index, endian);
    else if constexpr (Lane == DataViewLane::float32)
        return data.get_float32(*index, endian);
    else
        return data.get_float64(*index, endian);
}

/**
 * `new TextDecoder(label, { fatal, ignoreBOM })`: a UTF-8 decoder, the only
 * encoding the native one decodes; a RangeError for another label.
 */
[[nodiscard]] inline Value make_text_decoder(const Value& label, const Value& options) {
    if (!label.is<Undefined>()) {
        std::string name = to_string(label);
        const auto first = name.find_first_not_of(" \t\n\f\r");
        const auto last = name.find_last_not_of(" \t\n\f\r");
        name = first == std::string::npos ? std::string() : name.substr(first, last - first + 1);
        for (auto& character : name)
            if (character >= 'A' && character <= 'Z')
                character = static_cast<char>(character - 'A' + 'a');
        if (name != "utf-8" && name != "utf8" && name != "unicode-1-1-utf-8")
            throw js::NamedError("RangeError", "The encoding label provided ('" + to_string(label) +
                                                   "') is invalid.");
    }
    bool fatal = false;
    bool ignore_bom = false;
    if (!is_nullish(options)) {
        PropertyCache cache;
        fatal = truthy(get(options, "fatal", cache));
        PropertyCache bom;
        ignore_bom = truthy(get(options, "ignoreBOM", bom));
    }
    return detail::make_builtin(text_decoder_class,
                                HostObject(js::make_text_decoder(fatal, ignore_bom)));
}

/**
 * `decoder.decode(input, { stream })`: the text of an ArrayBuffer's, a
 * typed array's or a DataView's bytes; with no input, the end of a stream.
 */
[[nodiscard]] inline std::string text_decoder_decode(const Value& decoder, const Value& input,
                                                     const Value& options) {
    const auto& state = detail::host_of<js::TextDecoder>(decoder, "TextDecoder.prototype.decode");
    bool stream = false;
    if (!is_nullish(options)) {
        PropertyCache cache;
        stream = truthy(get(options, "stream", cache));
    }
    if (input.is<Undefined>())
        return js::text_codec_detail::decode(*state, {}, stream);
    if (const auto* buffer = detail::internal_of<js::ArrayBuffer>(input))
        return js::text_decode(state, *buffer, stream);
    if (const auto* numbers = detail::typed_values(input))
        return std::visit(
            [&](const auto& values) { return js::text_decode(state, values, stream); }, *numbers);
    if (const auto* host = detail::internal_of<HostObject>(input))
        if (const auto* view = host->get_if<DataViewState>())
            return js::text_decode(state, view->view, stream);
    throw js::NamedError("TypeError", "The provided value is not of type '(ArrayBuffer or "
                                      "ArrayBufferView)'");
}

namespace detail {
inline Value construct_data_view(Array<Value> arguments) {
    return make_data_view(argument(arguments, 0), argument(arguments, 1), argument(arguments, 2));
}
template <DataViewLane Lane> Value data_view_get_method(const Value& self, Array<Value> arguments) {
    return Value(data_view_get<Lane>(self, argument(arguments, 0), argument(arguments, 1)));
}
inline Value data_view_byte_length(const Value& self, Array<Value>) {
    return Value(static_cast<double>(
        host_of<DataViewState>(self, "DataView.prototype.byteLength").view.byte_length()));
}
inline Value data_view_byte_offset(const Value& self, Array<Value>) {
    return Value(static_cast<double>(
        host_of<DataViewState>(self, "DataView.prototype.byteOffset").view.byte_offset()));
}
inline Value data_view_buffer(const Value& self, Array<Value>) {
    return host_of<DataViewState>(self, "DataView.prototype.buffer").buffer;
}
inline Value construct_text_decoder(Array<Value> arguments) {
    return make_text_decoder(argument(arguments, 0), argument(arguments, 1));
}
inline Value text_decoder_decode_method(const Value& self, Array<Value> arguments) {
    return Value(text_decoder_decode(self, argument(arguments, 0), argument(arguments, 1)));
}
template <double DomRectState::* Member> Value dom_rect_get(const Value& self, Array<Value>) {
    return Value(host_of<DomRectState>(self, "DOMRectReadOnly.prototype").*Member);
}
template <double DomRectState::* Member>
Value dom_rect_set(const Value& self, Array<Value> arguments) {
    host_of<DomRectState>(self, "DOMRect.prototype").*Member = to_number(argument(arguments, 0));
    return Value();
}
/** An edge: the lesser (near) or the greater (far) of the origin and the origin plus the size, NaN propagating. */
template <bool Horizontal, bool Far> Value dom_rect_edge(const Value& self, Array<Value>) {
    const auto& rect = host_of<DomRectState>(self, "DOMRectReadOnly.prototype");
    const double origin = Horizontal ? rect.x : rect.y;
    const double end = origin + (Horizontal ? rect.width : rect.height);
    if (std::isnan(origin) || std::isnan(end))
        return Value(std::numeric_limits<double>::quiet_NaN());
    return Value(Far ? std::max(origin, end) : std::min(origin, end));
}
inline Value dom_rect_to_json(const Value& self, Array<Value>) {
    static const Shape& shape =
        Shape::literal({"x", "y", "width", "height", "top", "right", "bottom", "left"});
    return make_object(
        shape, {dom_rect_get<&DomRectState::x>(self, {}), dom_rect_get<&DomRectState::y>(self, {}),
                dom_rect_get<&DomRectState::width>(self, {}),
                dom_rect_get<&DomRectState::height>(self, {}),
                dom_rect_edge<false, false>(self, {}), dom_rect_edge<true, true>(self, {}),
                dom_rect_edge<false, true>(self, {}), dom_rect_edge<true, false>(self, {})});
}
inline Value construct_dom_rect(Array<Value> arguments) {
    return dom_rect_of(argument(arguments, 0), argument(arguments, 1), argument(arguments, 2),
                       argument(arguments, 3));
}
} // namespace detail

} // namespace bbl::ir
