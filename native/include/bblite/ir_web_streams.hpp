#pragma once
// The web platform's byte streams for IR programs in an application realm,
// each the native value an object holds (`HostObject`): a Blob (`js::Blob`),
// its stream (`pal::BodyStream`), piped through a transform
// (`pal::ByteTransformStream`, `ir_web_compression.hpp`), a program's own
// pull stream (`pal::make_pull_stream`) and its controller, a stream's reader
// (`pal::BodyReader`) and a Response over a stream (`pal::HttpResponse`),
// whose arrayBuffer(), text() and json() read it. Emission includes it where
// a program reaches one.
#include <bblite/ir_web.hpp>
#include <bblite/js_blob_reading.hpp>
#include <bblite/js_encoding.hpp>
#include <bblite/pal_fetch_response.hpp>
#include <bblite/pal_packaged_fetch.hpp>
#include <bblite/web_platform.hpp>

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bbl::ir {

namespace detail {
[[nodiscard]] inline Value construct_blob(Args arguments);
[[nodiscard]] inline Value blob_stream_method(const Value& self, Args arguments);
[[nodiscard]] inline Value blob_size(const Value& self, Args arguments);
[[nodiscard]] inline Value blob_type(const Value& self, Args arguments);
[[nodiscard]] inline Value blob_text_method(const Value& self, Args arguments);
[[nodiscard]] inline Value blob_array_buffer_method(const Value& self, Args arguments);
[[nodiscard]] inline Value file_name(const Value& self, Args arguments);
[[nodiscard]] inline Value file_last_modified(const Value& self, Args arguments);
[[nodiscard]] inline Value stream_pipe_through_method(const Value& self, Args arguments);
[[nodiscard]] inline Value stream_locked(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_response(Args arguments);
[[nodiscard]] inline Value response_array_buffer_method(const Value& self, Args arguments);
[[nodiscard]] inline Value response_text_method(const Value& self, Args arguments);
[[nodiscard]] inline Value response_json_method(const Value& self, Args arguments);
[[nodiscard]] inline Value response_ok(const Value& self, Args arguments);
[[nodiscard]] inline Value response_status(const Value& self, Args arguments);
[[nodiscard]] inline Value response_status_text(const Value& self, Args arguments);
[[nodiscard]] inline Value response_headers(const Value& self, Args arguments);
[[nodiscard]] inline Value response_body(const Value& self, Args arguments);
[[nodiscard]] inline Value stream_get_reader_method(const Value& self, Args arguments);
[[nodiscard]] inline Value stream_cancel_method(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_readable_stream(Args arguments);
[[nodiscard]] inline Value reader_read_method(const Value& self, Args arguments);
[[nodiscard]] inline Value reader_cancel_method(const Value& self, Args arguments);
[[nodiscard]] inline Value reader_release_lock_method(const Value& self, Args arguments);
[[nodiscard]] inline Value controller_enqueue_method(const Value& self, Args arguments);
[[nodiscard]] inline Value controller_close_method(const Value& self, Args arguments);
[[nodiscard]] inline Value controller_error_method(const Value& self, Args arguments);
[[nodiscard]] inline Value request_init_signal(const Value& self, Args arguments);
[[nodiscard]] inline Value request_init_headers(const Value& self, Args arguments);
[[nodiscard]] inline Value request_init_method(const Value& self, Args arguments);
[[nodiscard]] inline Value request_init_body(const Value& self, Args arguments);
[[nodiscard]] inline Value request_init_keepalive(const Value& self, Args arguments);
[[nodiscard]] inline Value request_init_credentials(const Value& self, Args arguments);

/** Append one Blob/BodyInit part's bytes (ArrayBuffer, TypedArray, DataView, Blob, or ToString). */
inline void append_body_bytes(std::string& out, const Value& part, std::size_t max_bytes,
                              const char* bound_message) {
    const auto append = [&](const std::uint8_t* data, std::size_t size) {
        if (size > max_bytes - out.size())
            throw std::runtime_error(bound_message);
        if (size > 0)
            out.append(reinterpret_cast<const char*>(data), size);
    };
    if (const auto* buffer = internal_of<js::ArrayBuffer>(part)) {
        append(buffer->data(), buffer->byte_length());
        return;
    }
    if (const auto* numbers = typed_values(part)) {
        std::visit(
            [&](const auto& values) {
                const js::ArrayBuffer buffer = values.buffer();
                append(buffer.data() + values.byte_offset(), values.byte_length());
            },
            *numbers);
        return;
    }
    if (const auto* host = internal_of<HostObject>(part)) {
        if (const auto* blob = host->get_if<js::Blob>()) {
            append(blob->bytes().data(), blob->bytes().size());
            return;
        }
        if (const auto* view = host->get_if<DataViewState>()) {
            const js::ArrayBuffer buffer = view->view.buffer();
            append(buffer.data() + view->view.byte_offset(), view->view.byte_length());
            return;
        }
    }
    const std::string text = to_string(part);
    append(reinterpret_cast<const std::uint8_t*>(text.data()), text.size());
}

/** `HeadersInit` (a Headers object, a sequence of `[name, value]` pairs, or a record). */
[[nodiscard]] inline pal::HttpHeaders headers_of(const Value& value, std::string_view what) {
    if (const auto* host = internal_of<HostObject>(value))
        if (const auto* held = host->get_if<pal::HttpHeaders>())
            return held->copy();
    auto headers = pal::HttpHeaders::mutable_list();
    if (is_array(value)) {
        for (const Value& entry : array_of(value)) {
            const Array<Value> pair = is_array(entry) ? array_of(entry) : Array<Value>{};
            if (pair.size() != 2)
                throw js::NamedError("TypeError",
                                     std::string(what) + ": invalid Headers sequence entry.");
            headers.append(to_string(pair[0]), to_string(pair[1]));
        }
        return headers;
    }
    if (is_program_object(value)) {
        const Value entries = object_entries(value, false);
        if (const auto* list = entries.get_if<Array<Value>>()) {
            for (const Value& entry : *list) {
                if (const auto* pair = entry.get_if<Array<Value>>(); pair && pair->size() == 2)
                    headers.append(to_string((*pair)[0]), to_string((*pair)[1]));
            }
        }
        return headers;
    }
    throw js::NamedError("TypeError", std::string(what) + " called with an invalid HeadersInit.");
}
} // namespace detail

inline const Class blob_class{
    "Blob",
    nullptr,
    {{"stream", &detail::blob_stream_method},
     {"text", &detail::blob_text_method},
     {"arrayBuffer", &detail::blob_array_buffer_method}},
    {{"size", &detail::blob_size, nullptr}, {"type", &detail::blob_type, nullptr}},
    &detail::construct_blob,
    {},
    {"bytes", "slice"}};
inline const Class file_class{
    "File",
    &blob_class,
    {},
    {{"name", &detail::file_name, nullptr}, {"lastModified", &detail::file_last_modified, nullptr}},
    nullptr,
    {},
    {"webkitRelativePath"}};

[[nodiscard]] inline Value blob_value(js::Blob blob) {
    const auto& cls = blob.file() ? file_class : blob_class;
    return detail::make_builtin(cls, HostObject(std::move(blob)));
}

/** `blob.text()` (a File's too): a promise of its bytes as UTF-8, a byte order mark removed. */
[[nodiscard]] inline Value blob_text(const Value& blob) {
    return promise_boxed(js::blob_text(detail::host_of<js::Blob>(blob, "Blob.prototype.text")));
}

/** A Blob or selected File returns a fresh buffer without a text conversion. */
[[nodiscard]] inline Value blob_array_buffer(const Value& blob) {
    return promise_value(
        js::blob_array_buffer(detail::host_of<js::Blob>(blob, "Blob.prototype.arrayBuffer")),
        [](const js::ArrayBuffer& buffer) { return array_buffer_value(buffer); });
}

inline const Class readable_stream_class{"ReadableStream",
                                         nullptr,
                                         {{"pipeThrough", &detail::stream_pipe_through_method},
                                          {"getReader", &detail::stream_get_reader_method},
                                          {"cancel", &detail::stream_cancel_method}},
                                         {{"locked", &detail::stream_locked, nullptr}},
                                         &detail::construct_readable_stream,
                                         {},
                                         {"pipeTo", "tee", "values"}};
inline const Class readable_stream_reader_class{
    "ReadableStreamDefaultReader",
    nullptr,
    {{"read", &detail::reader_read_method},
     {"cancel", &detail::reader_cancel_method},
     {"releaseLock", &detail::reader_release_lock_method}},
    {},
    nullptr,
    {},
    {"closed"}};
inline const Class readable_stream_controller_class{
    "ReadableStreamDefaultController",
    nullptr,
    {{"enqueue", &detail::controller_enqueue_method},
     {"close", &detail::controller_close_method},
     {"error", &detail::controller_error_method}},
    {},
    nullptr,
    {},
    {"desiredSize"}};
/** A response's Headers, which a Response init copies. */
inline const Class headers_class{"Headers",
                                 nullptr,
                                 {},
                                 {},
                                 nullptr,
                                 {},
                                 {"append", "delete", "entries", "forEach", "get", "getSetCookie",
                                  "has", "keys", "set", "values"}};
/** A library's request init (`web_platform::RequestInit`), handed to a program's fetch. */
inline const Class request_init_class{"RequestInit",
                                      nullptr,
                                      {},
                                      {{"signal", &detail::request_init_signal, nullptr},
                                       {"headers", &detail::request_init_headers, nullptr},
                                       {"method", &detail::request_init_method, nullptr},
                                       {"body", &detail::request_init_body, nullptr},
                                       {"keepalive", &detail::request_init_keepalive, nullptr},
                                       {"credentials", &detail::request_init_credentials, nullptr}},
                                      nullptr,
                                      {}};
inline const Class response_class{
    "Response",
    nullptr,
    {{"arrayBuffer", &detail::response_array_buffer_method},
     {"text", &detail::response_text_method},
     {"json", &detail::response_json_method}},
    {{"ok", &detail::response_ok, nullptr},
     {"status", &detail::response_status, nullptr},
     {"statusText", &detail::response_status_text, nullptr},
     {"headers", &detail::response_headers, nullptr},
     {"body", &detail::response_body, nullptr}},
    &detail::construct_response,
    {},
    {"blob", "bodyUsed", "bytes", "clone", "formData", "redirected", "type", "url"}};

/**
 * `new Blob(parts, { type })`: its parts' bytes in order (an ArrayBuffer's, a
 * view's, a Blob's, any other value's string as UTF-8); a type with a
 * character outside U+0020-U+007E is the empty string, another lowercased.
 */
[[nodiscard]] inline Value make_blob(const Value& parts, const Value& options) {
    std::string bytes;
    if (!parts.is<Undefined>()) {
        if (is_nullish(parts) || parts.is<bool>() || parts.is<double>() || parts.is<std::string>())
            throw js::NamedError("TypeError", "Failed to construct 'Blob': The provided value "
                                              "cannot be converted to a sequence.");
        for (const Value& part : collect(parts))
            detail::append_body_bytes(bytes, part, js::maximum_blob_bytes,
                                      "Blob exceeds the native 64 MiB payload bound.");
    }
    std::string type;
    if (!is_nullish(options)) {
        PropertyCache cache;
        const Value given = get(options, "type", cache);
        if (!given.is<Undefined>())
            type = to_string(given);
    }
    const std::vector<std::string> whole{std::move(bytes)};
    return blob_value(js::Blob::from_parts(whole, type));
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

/**
 * `new Response(stream, init)`: a response whose body is the stream itself,
 * of the init's `status` (200), `statusText` and a copy of its `headers`
 * (a response's Headers).
 */
[[nodiscard]] inline Value make_response(const Value& body, const Value& options = Value()) {
    const auto& stream = detail::host_of<pal::BodyStream>(body, "Response");
    pal::HttpResponseInit init;
    if (!is_nullish(options)) {
        if (const Value status = get(options, "status"); !status.is<Undefined>())
            init.status = to_number(status);
        if (const Value text = get(options, "statusText"); !text.is<Undefined>())
            init.status_text = to_string(text);
        if (const Value headers = get(options, "headers"); !is_nullish(headers))
            init.headers = detail::headers_of(headers, "Response");
    }
    return detail::make_builtin(response_class,
                                HostObject(pal::make_stream_response(stream, std::move(init))));
}

/** `new ReadableStream({ pull, cancel })` over byte chunks: the program's source (`pal::make_pull_stream`). */
[[nodiscard]] inline Value make_readable_stream(const Value& source) {
    if (!is_nullish(source))
        for (const std::string_view member : {"start", "type", "autoAllocateChunkSize"})
            if (!get(source, member).is<Undefined>())
                throw Unsupported("A ReadableStream source's " + std::string(member) +
                                  " is not run; its pull and cancel are.");
    const Value pull = is_nullish(source) ? Value() : get(source, "pull");
    const Value cancel = is_nullish(source) ? Value() : get(source, "cancel");
    // What a source member returns, settled as the promise the stream waits on.
    const auto settled = [](const Value& returned) {
        js::Promise<js::PromiseVoid> done;
        detail::promise_of(returned).observe(
            [done](const Value&) { done.resolve(js::PromiseVoid{}); },
            [done](std::exception_ptr error) { done.reject(error); });
        return done;
    };
    return detail::make_builtin(
        readable_stream_class,
        HostObject(pal::make_pull_stream(
            [pull, settled](pal::BodyStreamController controller) {
                if (pull.is<Undefined>())
                    return js::Promise<js::PromiseVoid>::resolved(js::PromiseVoid{});
                return settled(call(pull, Value(),
                                    Args{detail::make_builtin(readable_stream_controller_class,
                                                              HostObject(std::move(controller)))}));
            },
            [cancel, settled](js::Nullable<js::Error> reason) {
                if (cancel.is<Undefined>())
                    return js::Promise<js::PromiseVoid>::resolved(js::PromiseVoid{});
                return settled(call(cancel, Value(), Args{nullable_error(reason)}));
            })));
}

/** A stream's or a reader's `cancel(reason)`: a promise of undefined. */
[[nodiscard]] inline Value cancelled(const js::Promise<js::PromiseVoid>& cancel) {
    return promise_void(cancel);
}

/** A reason a program passes on (`cancel(reason)`, `controller.error(reason)`), as the native error. */
[[nodiscard]] inline js::Error native_reason(const Value& reason) {
    return js::Error(detail::rejection(reason));
}

/**
 * A fetch's response (`bbl::pal::fetch_packaged`) as a promise of the
 * Response object holding it, rejected as the fetch is.
 */
[[nodiscard]] inline Value fetch_response(const js::Promise<pal::HttpResponse>& fetched) {
    return promise_value(fetched, [](const pal::HttpResponse& response) {
        return detail::make_builtin(response_class, HostObject(response));
    });
}

/** A fetch's input as its URL: a string, or a URL object's `href`. */
[[nodiscard]] inline std::string request_url(const Value& input) { return to_string(input); }

/**
 * A fetch's init as the native one: a library's (`request_init_class`), or
 * a record of `method`, `headers`, `body`, `keepalive`, `credentials` and
 * `signal`; another member is not represented.
 */
[[nodiscard]] inline js::Nullable<web_platform::RequestInit> request_init(const Value& init) {
    if (is_nullish(init))
        return std::nullopt;
    if (const auto* host = detail::internal_of<HostObject>(init))
        if (const auto* held = host->get_if<web_platform::RequestInit>())
            return *held;
    web_platform::RequestInit native;
    for (const char* member : {"mode", "cache", "redirect"})
        if (!get(init, member).is<Undefined>())
            throw Unsupported("A fetch init's " + std::string(member) + " is not represented.");
    if (const Value method = get(init, "method"); !method.is<Undefined>())
        native.method = to_string(method);
    if (const Value body = get(init, "body"); !is_nullish(body)) {
        std::string payload;
        detail::append_body_bytes(payload, body, js::maximum_blob_bytes,
                                  "Fetch body exceeds the native 64 MiB payload bound.");
        native.body = std::move(payload);
    }
    if (const Value keepalive = get(init, "keepalive"); !keepalive.is<Undefined>())
        native.keepalive = truthy(keepalive);
    if (const Value credentials = get(init, "credentials"); !credentials.is<Undefined>())
        native.credentials = to_string(credentials);
    if (const Value signal = get(init, "signal"); !is_nullish(signal))
        native.signal = detail::host_of<js::AbortSignal>(signal, "fetch");
    if (const Value headers = get(init, "headers"); !is_nullish(headers))
        native.headers = detail::headers_of(headers, "fetch");
    return native;
}

/**
 * `fetch` read as a value: a function fetching its input's URL with its
 * init (`web_platform::fetch_response`), a packaged file where the program
 * packaged one.
 */
[[nodiscard]] inline Value fetch_function_value() {
    return Value(
        Function(js::make_closure(std::tuple<>{}, [](auto&, Value, Args arguments) -> Value {
            return fetch_response(web_platform::fetch_response(
                request_url(argument(arguments, 0)), request_init(argument(arguments, 1))));
        })));
}

/**
 * A program's function of `typeof fetch`'s signature as a library's fetch
 * (`web_platform::ApplicationFetch`): called with the URL and the library's
 * init, its result the Response it settles with.
 */
struct ProgramFetch {
    Value fetch;
    js::Promise<pal::HttpResponse> operator()(std::string url,
                                              js::Nullable<web_platform::RequestInit> init) const {
        js::Promise<pal::HttpResponse> response;
        try {
            const Value result =
                call(fetch, Value(),
                     Array<Value>{Value(std::move(url)),
                                  init ? detail::make_builtin(request_init_class, HostObject(*init))
                                       : Value()});
            detail::promise_of(result).observe(
                [response](const Value& settled) {
                    try {
                        response.resolve(detail::host_of<pal::HttpResponse>(settled, "fetch"));
                    } catch (...) {
                        response.reject(std::current_exception());
                    }
                },
                [response](std::exception_ptr error) { response.reject(error); });
        } catch (...) {
            response.reject(std::current_exception());
        }
        return response;
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(fetch); }
};

/** A program's fetch function as a library's (`web_platform::fetch_function`). */
[[nodiscard]] inline auto library_fetch(Value fetch) {
    return web_platform::fetch_function(
        web_platform::ApplicationFetch(ProgramFetch{std::move(fetch)}));
}

/** `response.arrayBuffer()`: a promise of its body's bytes as an ArrayBuffer object. */
[[nodiscard]] inline Value response_array_buffer(const Value& response) {
    return promise_value(pal::http_response_buffer(detail::host_of<pal::HttpResponse>(
                             response, "Body.prototype.arrayBuffer")),
                         [](const js::ArrayBuffer& buffer) { return array_buffer_value(buffer); });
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
    pal::http_response_text(held).observe(
        [promise, read](const std::string& text) {
            try {
                promise.resolve(read(text));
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

/** `stream.getReader()`: its reader, the stream locked. */
[[nodiscard]] inline Value stream_get_reader(const Value& stream) {
    return detail::make_builtin(
        readable_stream_reader_class,
        HostObject(detail::host_of<pal::BodyStream>(stream, "ReadableStream.prototype.getReader")
                       .get_reader()));
}
/** `stream.cancel(reason)`. */
[[nodiscard]] inline Value stream_cancel(const Value& stream, const Value& reason = Value()) {
    return cancelled(detail::host_of<pal::BodyStream>(stream, "ReadableStream.prototype.cancel")
                         .cancel(native_reason(reason)));
}
/** `reader.read()`: a promise of `{ done, value }`, the chunk a Uint8Array. */
[[nodiscard]] inline Value reader_read(const Value& reader) {
    return promise_value(
        detail::host_of<pal::BodyReader>(reader, "ReadableStreamDefaultReader.prototype.read")
            .read(),
        [](const pal::BodyReadResult& result) {
            static const Shape& shape = Shape::literal({"done", "value"});
            return make_object(
                shape, {Value(result.done), result.done ? Value() : u8_value(result.value)});
        });
}
/** `reader.cancel(reason)`. */
[[nodiscard]] inline Value reader_cancel(const Value& reader, const Value& reason = Value()) {
    return cancelled(
        detail::host_of<pal::BodyReader>(reader, "ReadableStreamDefaultReader.prototype.cancel")
            .cancel(native_reason(reason)));
}
/** `reader.releaseLock()`. */
inline Value reader_release_lock(const Value& reader) {
    detail::host_of<pal::BodyReader>(reader, "ReadableStreamDefaultReader.prototype.releaseLock")
        .release_lock();
    return Value();
}
/** `controller.enqueue(chunk)`: a Uint8Array. */
inline Value controller_enqueue(const Value& controller, const Value& chunk) {
    detail::host_of<pal::BodyStreamController>(controller,
                                               "ReadableStreamDefaultController.prototype.enqueue")
        .enqueue(u8_array(chunk, "ReadableStreamDefaultController.prototype.enqueue"));
    return Value();
}
/** `controller.close()`. */
inline Value controller_close(const Value& controller) {
    detail::host_of<pal::BodyStreamController>(controller,
                                               "ReadableStreamDefaultController.prototype.close")
        .close();
    return Value();
}
/** `controller.error(reason)`. */
inline Value controller_error(const Value& controller, const Value& reason = Value()) {
    detail::host_of<pal::BodyStreamController>(controller,
                                               "ReadableStreamDefaultController.prototype.error")
        .error(native_reason(reason));
    return Value();
}

namespace detail {
inline Value construct_blob(Args arguments) {
    return make_blob(argument(arguments, 0), argument(arguments, 1));
}
inline Value blob_stream_method(const Value& self, Args) { return blob_stream(self); }
inline Value blob_size(const Value& self, Args) {
    return Value(static_cast<double>(host_of<js::Blob>(self, "Blob.prototype.size").size()));
}
inline Value blob_type(const Value& self, Args) {
    return Value(host_of<js::Blob>(self, "Blob.prototype.type").type());
}
[[nodiscard]] inline const pal::FileIdentity& file_identity(const Value& self,
                                                            std::string_view what) {
    const auto& file = host_of<js::Blob>(self, what).file();
    if (!file)
        throw js::NamedError("TypeError",
                             std::string(what) + " called on an incompatible receiver.");
    return *file;
}
inline Value file_name(const Value& self, Args) {
    return Value(file_identity(self, "File.prototype.name").name);
}
inline Value file_last_modified(const Value& self, Args) {
    return Value(file_identity(self, "File.prototype.lastModified").last_modified);
}
inline Value blob_text_method(const Value& self, Args) { return blob_text(self); }
inline Value blob_array_buffer_method(const Value& self, Args) { return blob_array_buffer(self); }
inline Value stream_pipe_through_method(const Value& self, Args arguments) {
    return stream_pipe_through(self, argument(arguments, 0));
}
inline Value stream_locked(const Value& self, Args) {
    return Value(host_of<pal::BodyStream>(self, "ReadableStream.prototype.locked").locked());
}
inline Value construct_response(Args arguments) {
    return make_response(argument(arguments, 0), argument(arguments, 1));
}
inline Value request_init_signal(const Value& self, Args) {
    const auto& init = host_of<web_platform::RequestInit>(self, "RequestInit.signal");
    return init.signal ? make_builtin(abort_signal_class, HostObject(init.signal)) : Value();
}
inline Value request_init_headers(const Value& self, Args) {
    const auto& init = host_of<web_platform::RequestInit>(self, "RequestInit.headers");
    return init.headers ? make_builtin(headers_class, HostObject(*init.headers)) : Value();
}
inline Value request_init_method(const Value& self, Args) {
    const auto& init = host_of<web_platform::RequestInit>(self, "RequestInit.method");
    return init.method ? Value(*init.method) : Value();
}
inline Value request_init_body(const Value& self, Args) {
    const auto& init = host_of<web_platform::RequestInit>(self, "RequestInit.body");
    return init.body ? Value(*init.body) : Value();
}
inline Value request_init_keepalive(const Value& self, Args) {
    const auto& init = host_of<web_platform::RequestInit>(self, "RequestInit.keepalive");
    return Value(init.keepalive);
}
inline Value request_init_credentials(const Value& self, Args) {
    const auto& init = host_of<web_platform::RequestInit>(self, "RequestInit.credentials");
    return init.credentials ? Value(*init.credentials) : Value();
}
inline Value construct_readable_stream(Args arguments) {
    return make_readable_stream(argument(arguments, 0));
}
inline Value response_status_text(const Value& self, Args) {
    return Value(host_of<pal::HttpResponse>(self, "Response.prototype.statusText")->status_text);
}
inline Value response_headers(const Value& self, Args) {
    return make_builtin(
        headers_class,
        HostObject(host_of<pal::HttpResponse>(self, "Response.prototype.headers")->headers));
}
/** `response.body`: its stream, null for a response of none. */
inline Value response_body(const Value& self, Args) {
    const auto& body = host_of<pal::HttpResponse>(self, "Response.prototype.body")->body;
    return body ? make_builtin(readable_stream_class, HostObject(*body)) : Value(Null{});
}
inline Value stream_get_reader_method(const Value& self, Args) { return stream_get_reader(self); }
inline Value stream_cancel_method(const Value& self, Args arguments) {
    return stream_cancel(self, argument(arguments, 0));
}
inline Value reader_read_method(const Value& self, Args) { return reader_read(self); }
inline Value reader_cancel_method(const Value& self, Args arguments) {
    return reader_cancel(self, argument(arguments, 0));
}
inline Value reader_release_lock_method(const Value& self, Args) {
    return reader_release_lock(self);
}
inline Value controller_enqueue_method(const Value& self, Args arguments) {
    return controller_enqueue(self, argument(arguments, 0));
}
inline Value controller_close_method(const Value& self, Args) { return controller_close(self); }
inline Value controller_error_method(const Value& self, Args arguments) {
    return controller_error(self, argument(arguments, 0));
}
inline Value response_array_buffer_method(const Value& self, Args) {
    return response_array_buffer(self);
}
inline Value response_text_method(const Value& self, Args) { return response_text(self); }
inline Value response_json_method(const Value& self, Args) { return response_json(self); }
/** `response.status`, and `ok`: whether it is in 200-299. */
inline Value response_status(const Value& self, Args) {
    return Value(host_of<pal::HttpResponse>(self, "Response.prototype.status")->status);
}
inline Value response_ok(const Value& self, Args) {
    const double status = host_of<pal::HttpResponse>(self, "Response.prototype.ok")->status;
    return Value(status >= 200 && status <= 299);
}
} // namespace detail

/** Wraps raw bytes as a JS `Blob` (`exportSceneAsGlb`). */
[[nodiscard]] inline Value make_blob_bytes(std::vector<std::uint8_t> bytes, std::string type) {
    return blob_value(js::Blob::from_bytes(std::move(bytes), std::move(type)));
}

/** Extracts raw GLB/glTF bytes from a JS `Blob`, `ArrayBuffer`, or typed array view. */
[[nodiscard]] inline std::vector<std::uint8_t> gltf_source_bytes(const Value& source) {
    if (const auto* host = detail::internal_of<HostObject>(source)) {
        if (const auto* blob = host->get_if<js::Blob>())
            return blob->bytes();
    }
    if (const auto* buffer = detail::internal_of<js::ArrayBuffer>(source))
        return std::vector<std::uint8_t>(buffer->data(), buffer->data() + buffer->byte_length());
    if (const auto* numbers = detail::typed_values(source)) {
        std::vector<std::uint8_t> out;
        std::visit(
            [&](const auto& values) {
                const js::ArrayBuffer buffer = values.buffer();
                const auto* begin = buffer.data() + values.byte_offset();
                out.assign(begin, begin + values.byte_length());
            },
            *numbers);
        return out;
    }
    throw js::NamedError("TypeError", "loadGltf expects a Blob, ArrayBuffer, or typed array here.");
}

} // namespace bbl::ir