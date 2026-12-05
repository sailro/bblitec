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
template <std::string (js::Url::*Member)() const>
[[nodiscard]] Value url_get(const Value& self, Array<Value> arguments);
template <void (js::Url::*Member)(std::string_view) const>
[[nodiscard]] Value url_set(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value url_search_params(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value construct_url(Array<Value> arguments);
[[nodiscard]] inline Value form_data_get_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value form_data_get_all_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value form_data_has_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value form_data_set_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value form_data_append_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value form_data_delete_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value construct_form_data(Array<Value> arguments);
[[nodiscard]] inline Value abort_controller_signal(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value abort_controller_abort_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value abort_signal_aborted(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value abort_signal_reason(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value abort_signal_throw_if_aborted_method(const Value& self,
                                                                Array<Value> arguments);
[[nodiscard]] inline Value construct_abort_controller(Array<Value> arguments);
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
                                   {}};

/** AbortSignal.prototype: its state read, and `throwIfAborted`. */
inline const Class abort_signal_class{
    "AbortSignal",
    nullptr,
    {{"throwIfAborted", &detail::abort_signal_throw_if_aborted_method}},
    {{"aborted", &detail::abort_signal_aborted, nullptr},
     {"reason", &detail::abort_signal_reason, nullptr}},
    nullptr,
    {}};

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
[[nodiscard]] double data_view_get(const js::DataView& data, double offset, bool endian) {
    constexpr std::size_t width = Lane == DataViewLane::uint8 || Lane == DataViewLane::int8     ? 1
                                  : Lane == DataViewLane::uint16 || Lane == DataViewLane::int16 ? 2
                                  : Lane == DataViewLane::float64                               ? 8
                                                                                                : 4;
    const auto index = js::to_index(offset);
    if (!index || *index > data.byte_length() || width > data.byte_length() - *index)
        throw js::NamedError("RangeError", "Offset is outside the bounds of the DataView");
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

/**
 * `new DataView(buffer, byteOffset, byteLength)` held natively: a view of the
 * bytes, its offset and length each ToIndex; a RangeError past the buffer's end.
 */
[[nodiscard]] inline js::DataView native_data_view(const js::ArrayBuffer& bytes,
                                                   double offset = 0.0,
                                                   std::optional<double> length = std::nullopt) {
    const auto start = js::to_index(offset);
    if (!start || *start > bytes.byte_length())
        throw js::NamedError("RangeError", "Start offset is outside the bounds of the buffer");
    std::size_t size = bytes.byte_length() - *start;
    if (length) {
        const auto view = js::to_index(*length);
        if (!view || *view > size)
            throw js::NamedError("RangeError", "Invalid DataView length");
        size = *view;
    }
    return js::DataView(bytes, *start, size);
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
template <std::string (js::Url::*Member)() const> Value url_get(const Value& self, Array<Value>) {
    return Value((host_of<UrlState>(self, "URL.prototype").url.*Member)());
}
template <void (js::Url::*Member)(std::string_view) const>
Value url_set(const Value& self, Array<Value> arguments) {
    (host_of<UrlState>(self, "URL.prototype").url.*Member)(to_string(argument(arguments, 0)));
    return Value();
}
/** `url.searchParams`: one URLSearchParams object, which shares the URL's query. */
inline Value url_search_params(const Value& self, Array<Value>) {
    auto& state = host_of<UrlState>(self, "URL.prototype.searchParams");
    if (state.search_params.is<Undefined>())
        state.search_params =
            make_builtin(search_params_class, SearchParamsState{state.url.search_params()});
    return state.search_params;
}
inline Value construct_url(Array<Value> arguments) {
    return url_of(argument(arguments, 0), argument(arguments, 1));
}
inline auto& form_data_entries(const Value& self, const char* method) {
    return host_of<FormDataState>(self, method).entries;
}
inline Value form_data_get_method(const Value& self, Array<Value> arguments) {
    return form_data_get(self, to_string(argument(arguments, 0)));
}
inline Value form_data_get_all_method(const Value& self, Array<Value> arguments) {
    const std::string name = to_string(argument(arguments, 0));
    Array<Value> values;
    for (const auto& [key, value] : form_data_entries(self, "FormData.prototype.getAll"))
        if (key == name)
            values.push_back(Value(value));
    return Value(std::move(values));
}
inline Value form_data_has_method(const Value& self, Array<Value> arguments) {
    const std::string name = to_string(argument(arguments, 0));
    const auto& entries = form_data_entries(self, "FormData.prototype.has");
    return Value(std::any_of(entries.begin(), entries.end(),
                             [&](const auto& entry) { return entry[0] == name; }));
}
/** `data.set(name, value)`: the first entry of the name takes the value, the others go; else appended. */
inline Value form_data_set_method(const Value& self, Array<Value> arguments) {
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
inline Value form_data_append_method(const Value& self, Array<Value> arguments) {
    form_data_entries(self, "FormData.prototype.append")
        .push_back({to_string(argument(arguments, 0)), to_string(argument(arguments, 1))});
    return Value();
}
inline Value form_data_delete_method(const Value& self, Array<Value> arguments) {
    const std::string name = to_string(argument(arguments, 0));
    std::erase_if(form_data_entries(self, "FormData.prototype.delete"),
                  [&](const auto& entry) { return entry[0] == name; });
    return Value();
}
/** `new FormData()`: no entries (a form's are `make_form_data`'s, which emission reads). */
inline Value construct_form_data(Array<Value> arguments) {
    if (!argument(arguments, 0).is<Undefined>())
        throw js::NamedError("TypeError", "FormData's form is not an HTMLFormElement.");
    return make_form_data();
}
inline Value construct_dom_rect(Array<Value> arguments) {
    return dom_rect_of(argument(arguments, 0), argument(arguments, 1), argument(arguments, 2),
                       argument(arguments, 3));
}
inline Value abort_controller_signal(const Value& self, Array<Value>) {
    return host_of<AbortControllerState>(self, "AbortController.prototype.signal").signal;
}
/** `controller.abort()`: a reason other than undefined is no native error yet. */
inline Value abort_controller_abort_method(const Value& self, Array<Value> arguments) {
    const auto& state = host_of<AbortControllerState>(self, "AbortController.prototype.abort");
    if (!argument(arguments, 0).is<Undefined>())
        throw Unsupported("An AbortController's abort with a reason is not represented natively.");
    state.controller.abort();
    return Value();
}
inline Value abort_signal_aborted(const Value& self, Array<Value>) {
    return Value(host_of<js::AbortSignal>(self, "AbortSignal.prototype.aborted").aborted());
}
/** `signal.reason`: undefined until aborted, then the error as a `catch` binds it. */
inline Value abort_signal_reason(const Value& self, Array<Value>) {
    const auto reason = host_of<js::AbortSignal>(self, "AbortSignal.prototype.reason").reason();
    return reason.has_value() ? caught(*reason) : Value();
}
inline Value abort_signal_throw_if_aborted_method(const Value& self, Array<Value>) {
    host_of<js::AbortSignal>(self, "AbortSignal.prototype.throwIfAborted").throw_if_aborted();
    return Value();
}
inline Value construct_abort_controller(Array<Value>) { return make_abort_controller(); }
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
    held.add_abort_listener(listener_identity(listener), void_callback(listener), once, capture);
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

} // namespace bbl::ir
