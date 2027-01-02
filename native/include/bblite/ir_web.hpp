#pragma once
// The web platform's data objects for IR programs, each the native value an
// object holds (`HostObject`): DataView (`js::DataView`), TextDecoder
// (`js::TextDecoder`), DOMRect, URL (`js::Url`), FormData, and an
// AbortController and its AbortSignal (`js::AbortController`). Emission
// includes it where a program reaches one.
#include <bblite/features/web_objects.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/js_abort.hpp>
#include <bblite/js_text_codec.hpp>
#include <bblite/js_url.hpp>

#if !BBLITE_WEB_OBJECTS
#error                                                                                             \
    "ir_web.hpp holds platform objects in the IR runtime's HostObject slot: BBLITE_WEB_OBJECTS (platform:web-objects)."
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <utility>
#include <vector>
#include <limits>
#include <string>
#include <string_view>

namespace bbl::ir {

/** A DOMRect: its origin and its size, which its edges derive. */
struct DomRectState {
    double x = 0.0;
    double y = 0.0;
    double width = 0.0;
    double height = 0.0;
};

/** A URL: its record (`js::Url`), and its URLSearchParams object, made at its first read. */
struct UrlState {
    js::Url url;
    Value search_params;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(search_params); }
};

/** A FormData: its entry list, name/value pairs in order. */
struct FormDataState {
    std::vector<std::array<std::string, 2>> entries;
};

/** An AbortController: its native controller, and its AbortSignal object, the same on every read. */
struct AbortControllerState {
    js::AbortController controller;
    Value signal;
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(controller);
        visitor(signal);
    }
};

/** The lanes a DataView reads: their width in bytes and native read. */
enum class DataViewLane { uint8, int8, uint16, int16, uint32, int32, float32, float64 };

namespace detail {
[[nodiscard]] inline Value construct_data_view(Args arguments);
template <DataViewLane Lane>
[[nodiscard]] Value data_view_get_method(const Value& self, Args arguments);
template <DataViewLane Lane>
[[nodiscard]] Value data_view_set_method(const Value& self, Args arguments);
[[nodiscard]] inline Value data_view_byte_length(const Value& self, Args arguments);
[[nodiscard]] inline Value data_view_byte_offset(const Value& self, Args arguments);
[[nodiscard]] inline Value data_view_buffer(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_text_decoder(Args arguments);
[[nodiscard]] inline Value text_decoder_decode_method(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_text_encoder(Args arguments);
[[nodiscard]] inline Value text_encoder_encode_method(const Value& self, Args arguments);
template <double DomRectState::* Member>
[[nodiscard]] Value dom_rect_get(const Value& self, Args arguments);
template <double DomRectState::* Member>
[[nodiscard]] Value dom_rect_set(const Value& self, Args arguments);
template <bool Horizontal, bool Far>
[[nodiscard]] Value dom_rect_edge(const Value& self, Args arguments);
[[nodiscard]] inline Value dom_rect_to_json(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_dom_rect(Args arguments);
template <std::string (js::Url::*Member)() const>
[[nodiscard]] Value url_get(const Value& self, Args arguments);
template <void (js::Url::*Member)(std::string_view) const>
[[nodiscard]] Value url_set(const Value& self, Args arguments);
[[nodiscard]] inline Value url_search_params(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_url(Args arguments);
[[nodiscard]] inline Value form_data_get_method(const Value& self, Args arguments);
[[nodiscard]] inline Value form_data_get_all_method(const Value& self, Args arguments);
[[nodiscard]] inline Value form_data_has_method(const Value& self, Args arguments);
[[nodiscard]] inline Value form_data_set_method(const Value& self, Args arguments);
[[nodiscard]] inline Value form_data_append_method(const Value& self, Args arguments);
[[nodiscard]] inline Value form_data_delete_method(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_form_data(Args arguments);
[[nodiscard]] inline Value abort_controller_signal(const Value& self, Args arguments);
[[nodiscard]] inline Value abort_controller_abort_method(const Value& self, Args arguments);
[[nodiscard]] inline Value abort_signal_aborted(const Value& self, Args arguments);
[[nodiscard]] inline Value abort_signal_reason(const Value& self, Args arguments);
[[nodiscard]] inline Value abort_signal_throw_if_aborted_method(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_abort_controller(Args arguments);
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
     {"getFloat64", &detail::data_view_get_method<DataViewLane::float64>},
     {"setUint8", &detail::data_view_set_method<DataViewLane::uint8>},
     {"setInt8", &detail::data_view_set_method<DataViewLane::int8>},
     {"setUint16", &detail::data_view_set_method<DataViewLane::uint16>},
     {"setInt16", &detail::data_view_set_method<DataViewLane::int16>},
     {"setUint32", &detail::data_view_set_method<DataViewLane::uint32>},
     {"setInt32", &detail::data_view_set_method<DataViewLane::int32>},
     {"setFloat32", &detail::data_view_set_method<DataViewLane::float32>},
     {"setFloat64", &detail::data_view_set_method<DataViewLane::float64>}},
    {{"byteLength", &detail::data_view_byte_length, nullptr},
     {"byteOffset", &detail::data_view_byte_offset, nullptr},
     {"buffer", &detail::data_view_buffer, nullptr}},
    &detail::construct_data_view,
    {},
    {"getBigInt64", "getBigUint64", "getFloat16", "setBigInt64", "setBigUint64", "setFloat16"}};

inline const Class text_decoder_class{"TextDecoder",
                                      nullptr,
                                      {{"decode", &detail::text_decoder_decode_method}},
                                      {},
                                      &detail::construct_text_decoder,
                                      {},
                                      {"encoding", "fatal", "ignoreBOM"}};

inline const Class text_encoder_class{"TextEncoder",
                                      nullptr,
                                      {{"encode", &detail::text_encoder_encode_method}},
                                      {},
                                      &detail::construct_text_encoder,
                                      {},
                                      {"encoding", "encodeInto"}};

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

/** URL.prototype: its components read, the settable ones written, and its query object. */
inline const Class url_class{
    "URL",
    nullptr,
    {{"toString", &detail::url_get<&js::Url::href>}, {"toJSON", &detail::url_get<&js::Url::href>}},
    {{"href", &detail::url_get<&js::Url::href>, &detail::url_set<&js::Url::set_href>},
     {"origin", &detail::url_get<&js::Url::origin>, nullptr},
     {"protocol", &detail::url_get<&js::Url::protocol>, nullptr},
     {"username", &detail::url_get<&js::Url::username>, nullptr},
     {"password", &detail::url_get<&js::Url::password>, nullptr},
     {"host", &detail::url_get<&js::Url::host>, nullptr},
     {"hostname", &detail::url_get<&js::Url::hostname>, nullptr},
     {"port", &detail::url_get<&js::Url::port>, nullptr},
     {"pathname", &detail::url_get<&js::Url::pathname>, &detail::url_set<&js::Url::set_pathname>},
     {"search", &detail::url_get<&js::Url::search>, &detail::url_set<&js::Url::set_search>},
     {"hash", &detail::url_get<&js::Url::hash>, &detail::url_set<&js::Url::set_hash>},
     {"searchParams", &detail::url_search_params, nullptr}},
    &detail::construct_url,
    {}};

/** FormData.prototype: its entries read and changed by name. */
inline const Class form_data_class{"FormData",
                                   nullptr,
                                   {{"get", &detail::form_data_get_method},
                                    {"getAll", &detail::form_data_get_all_method},
                                    {"has", &detail::form_data_has_method},
                                    {"set", &detail::form_data_set_method},
                                    {"append", &detail::form_data_append_method},
                                    {"delete", &detail::form_data_delete_method}},
                                   {},
                                   &detail::construct_form_data,
                                   {},
                                   {"entries", "forEach", "keys", "values"}};

/** AbortSignal.prototype: its state read, and `throwIfAborted`. */
inline const Class abort_signal_class{
    "AbortSignal",
    nullptr,
    {{"throwIfAborted", &detail::abort_signal_throw_if_aborted_method}},
    {{"aborted", &detail::abort_signal_aborted, nullptr},
     {"reason", &detail::abort_signal_reason, nullptr}},
    nullptr,
    {},
    {"addEventListener", "removeEventListener", "dispatchEvent", "onabort"}};

/** AbortController.prototype: its signal, and `abort`. */
inline const Class abort_controller_class{"AbortController",
                                          nullptr,
                                          {{"abort", &detail::abort_controller_abort_method}},
                                          {{"signal", &detail::abort_controller_signal, nullptr}},
                                          &detail::construct_abort_controller,
                                          {}};

/** `new AbortController()`: a controller and its signal object. */
[[nodiscard]] inline Value make_abort_controller() {
    const auto controller = js::AbortController::create();
    return detail::make_builtin(
        abort_controller_class,
        HostObject(AbortControllerState{
            controller,
            detail::make_builtin(abort_signal_class, HostObject(controller.signal()))}));
}

/** The native signal an AbortSignal object is, which a native call takes; none for undefined. */
[[nodiscard]] inline js::AbortSignal abort_signal_of(const Value& signal) {
    return signal.is<Undefined>() ? js::AbortSignal{}
                                  : detail::host_of<js::AbortSignal>(signal, "AbortSignal");
}

/** `new URL(input, base)`: the parsed URL; a TypeError where it does not parse. */
[[nodiscard]] inline Value url_of(const Value& input, const Value& base) {
    const std::string text = to_string(input);
    return detail::make_builtin(
        url_class,
        HostObject(UrlState{base.is<Undefined>() ? js::Url(text) : js::Url(text, to_string(base)),
                            Value()}));
}

/** A FormData of a form's entries (`ui_form_entries`), or of none. */
[[nodiscard]] inline Value make_form_data(std::vector<std::array<std::string, 2>> entries = {}) {
    return detail::make_builtin(form_data_class, HostObject(FormDataState{std::move(entries)}));
}

/** `data.get(name)`: its first entry's value, null where none has the name. */
[[nodiscard]] inline Value form_data_get(const Value& data, const std::string& name) {
    for (const auto& [key, value] :
         detail::host_of<FormDataState>(data, "FormData.prototype.get").entries)
        if (key == name)
            return Value(value);
    return Value(Null{});
}

/** A DOMRect of an origin and a size (an element's measured box). */
[[nodiscard]] inline Value make_dom_rect(double x, double y, double width, double height) {
    return detail::make_builtin(dom_rect_class, HostObject(DomRectState{x, y, width, height}));
}

/** The DOMRect of an element's laid-out border box (`UiClientRect`). */
template <typename Box> [[nodiscard]] Value dom_rect_of_box(const Box& box) {
    return make_dom_rect(box.left, box.top, box.bounding_width, box.bounding_height);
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
 * `new DataView(buffer, byteOffset, byteLength)` held natively: a view of the
 * bytes, its offset and length each ToIndex; a RangeError past the buffer's end.
 */
[[nodiscard]] inline js::DataView native_data_view(const js::ArrayBuffer& bytes,
                                                   double offset = 0.0,
                                                   std::optional<double> length = std::nullopt) {
    const auto start = js::to_index(offset);
    if (start)
        bytes.require_attached();
    if (!start || *start > bytes.byte_length())
        js::throw_view_start(js::to_integer_or_infinity(offset));
    std::size_t size = bytes.byte_length() - *start;
    if (length) {
        const auto view = js::to_index(*length);
        if (!view || *view > size)
            throw js::NamedError("RangeError",
                                 "Invalid DataView length " +
                                     js::number_to_string(js::to_integer_or_infinity(*length)));
        size = *view;
    }
    return js::DataView(bytes, *start, size);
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
    return detail::make_builtin(
        data_view_class,
        HostObject(DataViewState{native_data_view(*bytes, to_number(offset),
                                                  length.is<Undefined>()
                                                      ? std::nullopt
                                                      : std::optional<double>(to_number(length))),
                                 buffer}));
}

namespace detail {
template <DataViewLane Lane>
[[nodiscard]] std::size_t data_view_lane_index(const js::DataView& data, double offset) {
    constexpr std::size_t width = Lane == DataViewLane::uint8 || Lane == DataViewLane::int8     ? 1
                                  : Lane == DataViewLane::uint16 || Lane == DataViewLane::int16 ? 2
                                  : Lane == DataViewLane::float64                               ? 8
                                                                                                : 4;
    const auto index = js::to_index(offset);
    if (!index || *index > data.byte_length() || width > data.byte_length() - *index)
        throw js::NamedError("RangeError", "Offset is outside the bounds of the DataView");
    return *index;
}
} // namespace detail

/**
 * `view.get<Lane>(byteOffset, littleEndian)`: the lane at a byte offset
 * (ToIndex), big-endian unless `littleEndian` is truthy; a RangeError past
 * the view's end.
 */
template <DataViewLane Lane>
[[nodiscard]] double data_view_get(const js::DataView& data, double offset, bool endian) {
    const std::size_t index = detail::data_view_lane_index<Lane>(data, offset);
    if constexpr (Lane == DataViewLane::uint8)
        return data.get_uint8(index);
    else if constexpr (Lane == DataViewLane::int8)
        return data.get_int8(index);
    else if constexpr (Lane == DataViewLane::uint16)
        return data.get_uint16(index, endian);
    else if constexpr (Lane == DataViewLane::int16)
        return data.get_int16(index, endian);
    else if constexpr (Lane == DataViewLane::uint32)
        return data.get_uint32(index, endian);
    else if constexpr (Lane == DataViewLane::int32)
        return data.get_int32(index, endian);
    else if constexpr (Lane == DataViewLane::float32)
        return data.get_float32(index, endian);
    else
        return data.get_float64(index, endian);
}

/** The same of a DataView object. */
template <DataViewLane Lane>
[[nodiscard]] double data_view_get(const Value& view, double offset, bool endian) {
    return data_view_get<Lane>(detail::host_of<DataViewState>(view, "DataView.prototype.get").view,
                               offset, endian);
}

/** The same with dynamic arguments: the offset ToNumber, the endianness its truthiness. */
template <DataViewLane Lane>
[[nodiscard]] double data_view_get(const Value& view, const Value& offset, const Value& little) {
    return data_view_get<Lane>(view, to_number(offset), truthy(little));
}

/** `DataView.prototype.set<Lane>(byteOffset, value, littleEndian)`: bounds-checked write. */
template <DataViewLane Lane>
void data_view_set(js::DataView data, double offset, double value, bool endian) {
    const std::size_t index = detail::data_view_lane_index<Lane>(data, offset);
    if constexpr (Lane == DataViewLane::uint8)
        data.set_uint8(index, value);
    else if constexpr (Lane == DataViewLane::int8)
        data.set_int8(index, value);
    else if constexpr (Lane == DataViewLane::uint16)
        data.set_uint16(index, value, endian);
    else if constexpr (Lane == DataViewLane::int16)
        data.set_int16(index, value, endian);
    else if constexpr (Lane == DataViewLane::uint32)
        data.set_uint32(index, value, endian);
    else if constexpr (Lane == DataViewLane::int32)
        data.set_int32(index, value, endian);
    else if constexpr (Lane == DataViewLane::float32)
        data.set_float32(index, value, endian);
    else
        data.set_float64(index, value, endian);
}

/** The same of a DataView object. */
template <DataViewLane Lane>
void data_view_set(const Value& view, double offset, double value, bool endian) {
    data_view_set<Lane>(detail::host_of<DataViewState>(view, "DataView.prototype.set").view, offset,
                        value, endian);
}

/** The same with dynamic arguments. */
template <DataViewLane Lane>
void data_view_set(const Value& view, const Value& offset, const Value& value,
                   const Value& little) {
    data_view_set<Lane>(view, to_number(offset), to_number(value), truthy(little));
}

struct TextEncoderState {};

/** `new TextEncoder()`: UTF-8 encoder. */
[[nodiscard]] inline Value make_text_encoder() {
    return detail::make_builtin(text_encoder_class, HostObject(TextEncoderState{}));
}

/** `encoder.encode(input)`: UTF-8 bytes of `input` as a fresh `Uint8Array`. */
[[nodiscard]] inline js::U8Array text_encoder_encode(const Value& encoder,
                                                     const std::string& input) {
    static_cast<void>(detail::host_of<TextEncoderState>(encoder, "TextEncoder.prototype.encode"));
    js::U8Array out(input.size());
    for (std::size_t i = 0; i < input.size(); ++i)
        out[i] = static_cast<std::uint8_t>(input[i]);
    return out;
}

/**
 * `new TextDecoder(label, { fatal, ignoreBOM })`: a UTF-8 decoder, the only
 * encoding the native one decodes; a RangeError for another label.
 */
[[nodiscard]] inline Value make_text_decoder(const Value& label, const Value& options) {
    if (!label.is<Undefined>() && !js::is_utf8_label(to_string(label)))
        throw js::NamedError("RangeError", "The encoding label provided ('" + to_string(label) +
                                               "') is invalid.");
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
inline Value construct_data_view(Args arguments) {
    return make_data_view(argument(arguments, 0), argument(arguments, 1), argument(arguments, 2));
}
template <DataViewLane Lane> Value data_view_get_method(const Value& self, Args arguments) {
    return Value(data_view_get<Lane>(self, argument(arguments, 0), argument(arguments, 1)));
}
template <DataViewLane Lane> Value data_view_set_method(const Value& self, Args arguments) {
    data_view_set<Lane>(self, argument(arguments, 0), argument(arguments, 1),
                        argument(arguments, 2));
    return Value();
}
inline Value data_view_byte_length(const Value& self, Args) {
    return Value(static_cast<double>(
        host_of<DataViewState>(self, "DataView.prototype.byteLength").view.byte_length()));
}
inline Value data_view_byte_offset(const Value& self, Args) {
    return Value(static_cast<double>(
        host_of<DataViewState>(self, "DataView.prototype.byteOffset").view.byte_offset()));
}
inline Value data_view_buffer(const Value& self, Args) {
    return host_of<DataViewState>(self, "DataView.prototype.buffer").buffer;
}
inline Value construct_text_decoder(Args arguments) {
    return make_text_decoder(argument(arguments, 0), argument(arguments, 1));
}
inline Value text_decoder_decode_method(const Value& self, Args arguments) {
    return Value(text_decoder_decode(self, argument(arguments, 0), argument(arguments, 1)));
}
inline Value construct_text_encoder(Args) { return make_text_encoder(); }
inline Value text_encoder_encode_method(const Value& self, Args arguments) {
    const auto arg = argument(arguments, 0);
    return u8_value(
        text_encoder_encode(self, arg.is<Undefined>() ? std::string{} : to_string(arg)));
}
template <double DomRectState::* Member> Value dom_rect_get(const Value& self, Args) {
    return Value(host_of<DomRectState>(self, "DOMRectReadOnly.prototype").*Member);
}
template <double DomRectState::* Member> Value dom_rect_set(const Value& self, Args arguments) {
    host_of<DomRectState>(self, "DOMRect.prototype").*Member = to_number(argument(arguments, 0));
    return Value();
}
/** An edge: the lesser (near) or the greater (far) of the origin and the origin plus the size, NaN propagating. */
template <bool Horizontal, bool Far> Value dom_rect_edge(const Value& self, Args) {
    const auto& rect = host_of<DomRectState>(self, "DOMRectReadOnly.prototype");
    const double origin = Horizontal ? rect.x : rect.y;
    const double end = origin + (Horizontal ? rect.width : rect.height);
    if (std::isnan(origin) || std::isnan(end))
        return Value(std::numeric_limits<double>::quiet_NaN());
    return Value(Far ? std::max(origin, end) : std::min(origin, end));
}
inline Value dom_rect_to_json(const Value& self, Args) {
    static const Shape& shape =
        Shape::literal({"x", "y", "width", "height", "top", "right", "bottom", "left"});
    return make_object(
        shape, {dom_rect_get<&DomRectState::x>(self, {}), dom_rect_get<&DomRectState::y>(self, {}),
                dom_rect_get<&DomRectState::width>(self, {}),
                dom_rect_get<&DomRectState::height>(self, {}),
                dom_rect_edge<false, false>(self, {}), dom_rect_edge<true, true>(self, {}),
                dom_rect_edge<false, true>(self, {}), dom_rect_edge<true, false>(self, {})});
}
template <std::string (js::Url::*Member)() const> Value url_get(const Value& self, Args) {
    return Value((host_of<UrlState>(self, "URL.prototype").url.*Member)());
}
template <void (js::Url::*Member)(std::string_view) const>
Value url_set(const Value& self, Args arguments) {
    (host_of<UrlState>(self, "URL.prototype").url.*Member)(to_string(argument(arguments, 0)));
    return Value();
}
/** `url.searchParams`: one URLSearchParams object, which shares the URL's query. */
inline Value url_search_params(const Value& self, Args) {
    auto& state = host_of<UrlState>(self, "URL.prototype.searchParams");
    if (state.search_params.is<Undefined>())
        state.search_params =
            make_builtin(search_params_class, SearchParamsState{state.url.search_params()});
    return state.search_params;
}
inline Value construct_url(Args arguments) {
    return url_of(argument(arguments, 0), argument(arguments, 1));
}
inline auto& form_data_entries(const Value& self, const char* method) {
    return host_of<FormDataState>(self, method).entries;
}
inline Value form_data_get_method(const Value& self, Args arguments) {
    return form_data_get(self, to_string(argument(arguments, 0)));
}
inline Value form_data_get_all_method(const Value& self, Args arguments) {
    const std::string name = to_string(argument(arguments, 0));
    Array<Value> values;
    for (const auto& [key, value] : form_data_entries(self, "FormData.prototype.getAll"))
        if (key == name)
            values.push_back(Value(value));
    return Value(std::move(values));
}
inline Value form_data_has_method(const Value& self, Args arguments) {
    const std::string name = to_string(argument(arguments, 0));
    const auto& entries = form_data_entries(self, "FormData.prototype.has");
    return Value(std::any_of(entries.begin(), entries.end(),
                             [&](const auto& entry) { return entry[0] == name; }));
}
/** `data.set(name, value)`: the first entry of the name takes the value, the others go; else appended. */
inline Value form_data_set_method(const Value& self, Args arguments) {
    const std::string name = to_string(argument(arguments, 0));
    std::string value = to_string(argument(arguments, 1));
    auto& entries = form_data_entries(self, "FormData.prototype.set");
    bool found = false;
    std::erase_if(entries, [&](auto& entry) {
        if (entry[0] != name)
            return false;
        if (found)
            return true;
        found = true;
        entry[1] = value;
        return false;
    });
    if (!found)
        entries.push_back({name, std::move(value)});
    return Value();
}
inline Value form_data_append_method(const Value& self, Args arguments) {
    form_data_entries(self, "FormData.prototype.append")
        .push_back({to_string(argument(arguments, 0)), to_string(argument(arguments, 1))});
    return Value();
}
inline Value form_data_delete_method(const Value& self, Args arguments) {
    const std::string name = to_string(argument(arguments, 0));
    std::erase_if(form_data_entries(self, "FormData.prototype.delete"),
                  [&](const auto& entry) { return entry[0] == name; });
    return Value();
}
/** `new FormData()`: no entries (a form's are `make_form_data`'s, which emission reads). */
inline Value construct_form_data(Args arguments) {
    if (!argument(arguments, 0).is<Undefined>())
        throw js::NamedError("TypeError", "FormData's form is not an HTMLFormElement.");
    return make_form_data();
}
inline Value construct_dom_rect(Args arguments) {
    return dom_rect_of(argument(arguments, 0), argument(arguments, 1), argument(arguments, 2),
                       argument(arguments, 3));
}
inline Value abort_controller_signal(const Value& self, Args) {
    return host_of<AbortControllerState>(self, "AbortController.prototype.signal").signal;
}
/** `controller.abort()`: a reason other than undefined is no native error yet. */
inline Value abort_controller_abort_method(const Value& self, Args arguments) {
    const auto& state = host_of<AbortControllerState>(self, "AbortController.prototype.abort");
    if (!argument(arguments, 0).is<Undefined>())
        throw Unsupported("An AbortController's abort with a reason is not represented natively.");
    state.controller.abort();
    return Value();
}
inline Value abort_signal_aborted(const Value& self, Args) {
    return Value(host_of<js::AbortSignal>(self, "AbortSignal.prototype.aborted").aborted());
}
/** `signal.reason`: undefined until aborted, then the error as a `catch` binds it. */
inline Value abort_signal_reason(const Value& self, Args) {
    const auto reason = host_of<js::AbortSignal>(self, "AbortSignal.prototype.reason").reason();
    return reason.has_value() ? caught(*reason) : Value();
}
inline Value abort_signal_throw_if_aborted_method(const Value& self, Args) {
    host_of<js::AbortSignal>(self, "AbortSignal.prototype.throwIfAborted").throw_if_aborted();
    return Value();
}
inline Value construct_abort_controller(Args) { return make_abort_controller(); }
} // namespace detail

namespace detail {
/** An event listener's options: `{ once, capture }`, or a capture flag. */
[[nodiscard]] inline std::pair<bool, bool> listener_once_capture(const Value& options) {
    if (const auto* capture = options.get_if<bool>())
        return {false, *capture};
    if (is_nullish(options))
        return {false, false};
    return {truthy(get(options, "once")), truthy(get(options, "capture"))};
}
} // namespace detail

namespace detail {
/** An `abort` listener of the program: called with the event its signal fires. */
struct AbortListener {
    Value function;
    Value signal;

    void operator()() const {
        const EventDispatchScope scope;
        static const Shape& shape = event_shape({"type", "target"});
        const auto& held = host_of<js::AbortSignal>(signal, "AbortSignal");
        static_cast<void>(call(
            function, Value(),
            Args{event_object(shape, held.abort_event(), Value(std::string("abort")), signal)}));
    }
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(function);
        visitor(signal);
    }
};
} // namespace detail

/**
 * `signal.addEventListener(type, listener, options)`: an "abort" listener,
 * called once the signal aborts; a listener of another type, an event no
 * AbortSignal fires, is never called.
 */
inline Value abort_signal_add_listener(const Value& signal, const Value& type,
                                       const Value& listener, const Value& options = Value()) {
    const auto& held =
        detail::host_of<js::AbortSignal>(signal, "AbortSignal.prototype.addEventListener");
    if (to_string(type) != "abort")
        return Value();
    const auto [once, capture] = detail::listener_once_capture(options);
    held.add_abort_listener(listener_identity(listener),
                            js::Callback<void()>(detail::AbortListener{listener, signal}), once,
                            capture);
    return Value();
}

/** `signal.removeEventListener(type, listener, options)`. */
inline Value abort_signal_remove_listener(const Value& signal, const Value& type,
                                          const Value& listener, const Value& options = Value()) {
    const auto& held =
        detail::host_of<js::AbortSignal>(signal, "AbortSignal.prototype.removeEventListener");
    if (to_string(type) == "abort")
        held.remove_abort_listener(listener_identity(listener),
                                   detail::listener_once_capture(options).second);
    return Value();
}

/**
 * DOM `addEventListener(..., { signal })`: skips if already aborted; otherwise runs `add()`
 * and registers an abort algorithm that runs `remove()` when the signal aborts.
 */
template <typename Add, typename Remove>
inline void with_abort_signal(const Value& options, Add&& add, Remove&& remove) {
    const Value sig = is_nullish(options) ? Value() : get(options, "signal");
    if (is_nullish(sig)) {
        add();
        return;
    }
    const auto& held = detail::host_of<js::AbortSignal>(sig, "addEventListener signal");
    if (held.aborted())
        return;
    add();
    static_cast<void>(
        held.add_algorithm([rem = std::forward<Remove>(remove)](const js::Error&) { rem(); }));
}

namespace detail {
inline bool install_abort_signal_handler(const Value& sig, std::function<void()> on_abort) {
    const auto& held = host_of<js::AbortSignal>(sig, "addEventListener signal");
    if (held.aborted())
        return false;
    static_cast<void>(held.add_algorithm([rem = std::move(on_abort)](const js::Error&) { rem(); }));
    return true;
}

inline const bool abort_signal_hook_installed =
    (abort_signal_hook = &install_abort_signal_handler, true);
} // namespace detail

/** `crypto.subtle.digest(algorithm, data)`: FIPS 180-4 SHA-256 returning a Promise<ArrayBuffer>. */
inline Value subtle_digest(const Value& algorithm, const Value& data) {
    const std::string name =
        algorithm.is<std::string>() ? to_string(algorithm) : to_string(get(algorithm, "name"));
    std::string upper = name;
    for (char& c : upper) {
        if (c >= 'a' && c <= 'z')
            c = static_cast<char>(c - 'a' + 'A');
    }
    if (upper != "SHA-256") {
        throw js::make_dom_exception("subtle.digest only supports SHA-256 natively, got " + name,
                                     "NotSupportedError");
    }
    const std::uint8_t* ptr = nullptr;
    std::size_t len = 0;
    if (const auto* buf = detail::internal_of<js::ArrayBuffer>(data)) {
        ptr = buf->data();
        len = buf->byte_length();
    } else if (const auto* typed = detail::internal_of<TypedArrayState>(data)) {
        std::visit(
            [&](const auto& arr) {
                ptr = reinterpret_cast<const std::uint8_t*>(arr.data());
                len = arr.size() * sizeof(typename std::decay_t<decltype(arr)>::value_type);
            },
            typed->numbers);
    } else {
        throw js::NamedError("TypeError", "subtle.digest requires an ArrayBuffer or BufferSource");
    }

    static constexpr std::array<std::uint32_t, 64> k = {
        0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u,
        0xab1c5ed5u, 0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu,
        0x9bdc06a7u, 0xc19bf174u, 0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu,
        0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau, 0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u,
        0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u, 0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu,
        0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u, 0xa2bfe8a1u, 0xa81a664bu,
        0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u, 0x19a4c116u,
        0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
        0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u,
        0xc67178f2u};
    std::array<std::uint32_t, 8> h = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
                                      0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
    const auto rotr = [](std::uint32_t x, std::uint32_t n) -> std::uint32_t {
        return (x >> n) | (x << (32u - n));
    };
    const auto process_block = [&](const std::uint8_t* block) {
        std::array<std::uint32_t, 64> w{};
        for (std::size_t i = 0; i < 16; ++i) {
            w[i] = (static_cast<std::uint32_t>(block[i * 4]) << 24u) |
                   (static_cast<std::uint32_t>(block[i * 4 + 1]) << 16u) |
                   (static_cast<std::uint32_t>(block[i * 4 + 2]) << 8u) |
                   static_cast<std::uint32_t>(block[i * 4 + 3]);
        }
        for (std::size_t i = 16; i < 64; ++i) {
            const std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
        std::uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
        for (std::size_t i = 0; i < 64; ++i) {
            const std::uint32_t s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const std::uint32_t ch = (e & f) ^ ((~e) & g);
            const std::uint32_t t1 = hh + s1 + ch + k[i] + w[i];
            const std::uint32_t s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const std::uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            const std::uint32_t t2 = s0 + maj;
            hh = g;
            g = f;
            f = e;
            e = d + t1;
            d = c;
            c = b;
            b = a;
            a = t1 + t2;
        }
        h[0] += a;
        h[1] += b;
        h[2] += c;
        h[3] += d;
        h[4] += e;
        h[5] += f;
        h[6] += g;
        h[7] += hh;
    };

    std::size_t offset = 0;
    while (offset + 64 <= len) {
        process_block(ptr + offset);
        offset += 64;
    }
    std::array<std::uint8_t, 128> tail{};
    const std::size_t rem = len - offset;
    if (rem > 0 && ptr)
        std::memcpy(tail.data(), ptr + offset, rem);
    tail[rem] = 0x80u;
    const std::size_t pad_len = (rem < 56) ? 64u : 128u;
    const std::uint64_t bit_len = static_cast<std::uint64_t>(len) * 8u;
    for (std::size_t i = 0; i < 8; ++i) {
        tail[pad_len - 8u + i] = static_cast<std::uint8_t>((bit_len >> ((7u - i) * 8u)) & 0xffu);
    }
    process_block(tail.data());
    if (pad_len == 128u)
        process_block(tail.data() + 64u);

    std::vector<std::uint8_t> out(32);
    std::uint8_t* dst = out.data();
    for (std::size_t i = 0; i < 8; ++i) {
        dst[i * 4] = static_cast<std::uint8_t>((h[i] >> 24u) & 0xffu);
        dst[i * 4 + 1] = static_cast<std::uint8_t>((h[i] >> 16u) & 0xffu);
        dst[i * 4 + 2] = static_cast<std::uint8_t>((h[i] >> 8u) & 0xffu);
        dst[i * 4 + 3] = static_cast<std::uint8_t>(h[i] & 0xffu);
    }
    return promise_resolve(array_buffer_value(js::ArrayBuffer(std::move(out))));
}

} // namespace bbl::ir
