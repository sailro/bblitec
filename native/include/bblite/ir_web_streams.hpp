#pragma once
// The web platform's byte streams for IR programs in an application realm,
// each the native value an object holds (`HostObject`): a Blob (`js::Blob`),
// its stream (`pal::BodyStream`), piped through a transform
// (`pal::ByteTransformStream`, `ir_web_compression.hpp`) and a Response over
// a stream (`pal::HttpResponse`), whose arrayBuffer(), text() and json()
// read it. Emission includes it where a program reaches one.
#include <bblite/ir_web.hpp>
#include <bblite/js_blob.hpp>
#include <bblite/js_encoding.hpp>
#include <bblite/pal_fetch_response.hpp>
#include <bblite/pal_packaged_fetch.hpp>

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bbl::ir {

namespace detail {
[[nodiscard]] inline Value construct_blob(Array<Value> arguments);
[[nodiscard]] inline Value blob_stream_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value blob_size(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value blob_type(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value stream_pipe_through_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value stream_locked(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value construct_response(Array<Value> arguments);
[[nodiscard]] inline Value response_array_buffer_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value response_text_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value response_json_method(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value response_ok(const Value& self, Array<Value> arguments);
[[nodiscard]] inline Value response_status(const Value& self, Array<Value> arguments);
} // namespace detail

inline const Class blob_class{
    "Blob",
    nullptr,
    {{"stream", &detail::blob_stream_method}},
    {{"size", &detail::blob_size, nullptr}, {"type", &detail::blob_type, nullptr}},
    &detail::construct_blob,
    {}};
inline const Class readable_stream_class{"ReadableStream",
                                         nullptr,
                                         {{"pipeThrough", &detail::stream_pipe_through_method}},
                                         {{"locked", &detail::stream_locked, nullptr}},
                                         nullptr,
                                         {}};
inline const Class response_class{
    "Response",
    nullptr,
    {{"arrayBuffer", &detail::response_array_buffer_method},
     {"text", &detail::response_text_method},
     {"json", &detail::response_json_method}},
    {{"ok", &detail::response_ok, nullptr}, {"status", &detail::response_status, nullptr}},
    &detail::construct_response,
    {}};

/**
 * `new Blob(parts, { type })`: its parts' bytes in order (an ArrayBuffer's, a
 * view's, a Blob's, any other value's string as UTF-8); a type with a
 * character outside U+0020-U+007E is the empty string, another lowercased.
 */
[[nodiscard]] inline Value make_blob(const Value& parts, const Value& options) {
    std::vector<std::uint8_t> bytes;
    const auto append = [&](const std::uint8_t* data, std::size_t size) {
        if (size > js::maximum_blob_bytes - bytes.size())
            throw std::runtime_error("Blob exceeds the native 64 MiB payload bound.");
        bytes.insert(bytes.end(), data, data + size);
    };
    if (!parts.is<Undefined>()) {
        const auto* list = parts.get_if<Array<Value>>();
        if (!list)
            throw js::NamedError("TypeError", "Failed to construct 'Blob': The provided value "
                                              "cannot be converted to a sequence.");
        for (std::size_t index = 0; index < list->size(); ++index) {
            const Value& part = (*list)[index];
            if (const auto* buffer = detail::internal_of<js::ArrayBuffer>(part)) {
                append(buffer->data(), buffer->byte_length());
                continue;
            }
            if (const auto* numbers = detail::typed_values(part)) {
                std::visit(
                    [&](const auto& values) {
                        const js::ArrayBuffer buffer = values.buffer();
                        append(buffer.data() + values.byte_offset(), values.byte_length());
                    },
                    *numbers);
                continue;
            }
            if (const auto* host = detail::internal_of<HostObject>(part)) {
                if (const auto* blob = host->get_if<js::Blob>()) {
                    append(blob->bytes().data(), blob->bytes().size());
                    continue;
                }
                if (const auto* view = host->get_if<DataViewState>()) {
                    const js::ArrayBuffer buffer = view->view.buffer();
                    append(buffer.data() + view->view.byte_offset(), view->view.byte_length());
                    continue;
                }
            }
            const std::string text = to_string(part);
            append(reinterpret_cast<const std::uint8_t*>(text.data()), text.size());
        }
    }
    std::string type;
    if (!is_nullish(options)) {
        PropertyCache cache;
        const Value given = get(options, "type", cache);
        if (!given.is<Undefined>())
            type = to_string(given);
    }
    const std::vector<std::string> whole{std::string(bytes.begin(), bytes.end())};
    return detail::make_builtin(blob_class, HostObject(js::Blob::from_parts(whole, type)));
}

/** `blob.stream()`: its bytes as one chunk, then the stream's end. */
[[nodiscard]] inline Value blob_stream(const Value& blob) {
    const auto& held = detail::host_of<js::Blob>(blob, "Blob.prototype.stream");
    return detail::make_builtin(readable_stream_class,
                                HostObject(pal::whole_body_stream(held.bytes())));
}

/** `stream.pipeThrough(transform)`: the transform's readable side, fed from the stream. */
[[nodiscard]] inline Value stream_pipe_through(const Value& stream, const Value& transform) {
    const auto& source =
        detail::host_of<pal::BodyStream>(stream, "ReadableStream.prototype.pipeThrough");
    const auto& through = detail::host_of<pal::ByteTransformStream>(
        transform, "ReadableStream.prototype.pipeThrough");
    return detail::make_builtin(readable_stream_class, HostObject(source.pipe_through(through)));
}

/** `new Response(stream)`: a 200 response whose body is the stream itself. */
[[nodiscard]] inline Value make_response(const Value& body) {
    const auto& stream = detail::host_of<pal::BodyStream>(body, "Response");
    return detail::make_builtin(response_class, HostObject(pal::make_stream_response(stream)));
}

/**
 * A fetch's response (`bbl::pal::fetch_packaged`) as a promise of the
 * Response object holding it, rejected as the fetch is.
 */
[[nodiscard]] inline Value fetch_response(const js::Promise<pal::HttpResponse>& fetched) {
    js::Promise<Value> promise;
    fetched.observe(
        [promise](const pal::HttpResponse& response) {
            promise.resolve(detail::make_builtin(response_class, HostObject(response)));
        },
        [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}

/** `response.arrayBuffer()`: a promise of its body's bytes as an ArrayBuffer object. */
[[nodiscard]] inline Value response_array_buffer(const Value& response) {
    const auto& held = detail::host_of<pal::HttpResponse>(response, "Body.prototype.arrayBuffer");
    js::Promise<Value> promise;
    pal::http_response_buffer(held).observe(
        [promise](const js::ArrayBuffer& buffer) { promise.resolve(array_buffer_value(buffer)); },
        [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}

namespace detail {
/**
 * A promise of what `read` makes of a response's body decoded as UTF-8, a
 * leading BOM removed (`Body`'s text), rejected as the read or `read` throws.
 */
template <typename Read>
[[nodiscard]] Value response_body_text(const Value& response, const char* operation, Read read) {
    const auto& held = host_of<pal::HttpResponse>(response, operation);
    js::Promise<Value> promise;
    pal::http_response_buffer(held).observe(
        [promise, read](const js::ArrayBuffer& buffer) {
            try {
                promise.resolve(read(js::decode_utf8_removing_bom(std::string_view(
                    reinterpret_cast<const char*>(buffer.data()), buffer.byte_length()))));
            } catch (...) {
                promise.reject(std::current_exception());
            }
        },
        [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}
} // namespace detail

/** `response.text()`: a promise of its body's text. */
[[nodiscard]] inline Value response_text(const Value& response) {
    return detail::response_body_text(response, "Body.prototype.text",
                                      [](std::string text) { return Value(std::move(text)); });
}

/** `response.json()`: a promise of its body's text parsed as JSON, rejected as the parse throws. */
[[nodiscard]] inline Value response_json(const Value& response) {
    return detail::response_body_text(response, "Body.prototype.json",
                                      [](const std::string& text) { return json_parse(text); });
}

namespace detail {
inline Value construct_blob(Array<Value> arguments) {
    return make_blob(argument(arguments, 0), argument(arguments, 1));
}
inline Value blob_stream_method(const Value& self, Array<Value>) { return blob_stream(self); }
inline Value blob_size(const Value& self, Array<Value>) {
    return Value(static_cast<double>(host_of<js::Blob>(self, "Blob.prototype.size").size()));
}
inline Value blob_type(const Value& self, Array<Value>) {
    return Value(host_of<js::Blob>(self, "Blob.prototype.type").type());
}
inline Value stream_pipe_through_method(const Value& self, Array<Value> arguments) {
    return stream_pipe_through(self, argument(arguments, 0));
}
inline Value stream_locked(const Value& self, Array<Value>) {
    return Value(host_of<pal::BodyStream>(self, "ReadableStream.prototype.locked").locked());
}
inline Value construct_response(Array<Value> arguments) {
    if (!argument(arguments, 1).is<Undefined>())
        throw Unsupported("A Response init is not spelled yet.");
    return make_response(argument(arguments, 0));
}
inline Value response_array_buffer_method(const Value& self, Array<Value>) {
    return response_array_buffer(self);
}
inline Value response_text_method(const Value& self, Array<Value>) { return response_text(self); }
inline Value response_json_method(const Value& self, Array<Value>) { return response_json(self); }
/** `response.status`, and `ok`: whether it is in 200-299. */
inline Value response_status(const Value& self, Array<Value>) {
    return Value(host_of<pal::HttpResponse>(self, "Response.prototype.status")->status);
}
inline Value response_ok(const Value& self, Array<Value>) {
    const double status = host_of<pal::HttpResponse>(self, "Response.prototype.ok")->status;
    return Value(status >= 200 && status <= 299);
}
} // namespace detail

} // namespace bbl::ir
