#pragma once
// Object URLs for IR programs in a window application: a Blob's URL, the
// string `js::object_url_string` writes over the Window document engine's
// registry (`js_file.hpp`, browser:file), which a revocation and a texture
// load of the URL read back. Emission includes it where a program reaches one.
#include <bblite/features/has_ui.hpp>
#include <bblite/ir_web_streams.hpp>
#include <bblite/js_file.hpp>
#include <bblite/pal_async_engine.hpp>
#include <bblite/pal_window_realm.hpp>

#include <string>

namespace bbl::ir {

/** `URL.createObjectURL(blob)`: a new `blob:` URL naming the Blob's bytes. */
[[nodiscard]] inline std::string create_object_url(const Value& blob) {
    return js::object_url_string(js::create_object_url(
        pal::window_document_engine(), detail::host_of<js::Blob>(blob, "URL.createObjectURL")));
}

/** `URL.revokeObjectURL(url)`: the URL it names revoked; any other string ignored. */
inline void revoke_object_url(const Value& url) {
    js::revoke_object_url(pal::window_document_engine(), to_string(url));
}

/**
 * The object URL a loader's URL names; a load of another string, or of a
 * revoked URL, fails as the browser's fetch of it does.
 */
[[nodiscard]] inline ObjectUrlHandle object_url_handle(const std::string& url) {
    if (const auto handle = js::object_url_of(url))
        return *handle;
    throw std::runtime_error("Native object URL is unknown or has been revoked.");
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

#if BBLITE_HAS_UI
/**
 * A selected File snapshots the display name and bytes, not a path or a live picker handle.
 */
[[nodiscard]] inline Value input_files_value(Engine& engine, UiElementHandle input) {
    const js::FileList files = js::input_files(engine, input);
    Array<Value> list;
    if (files.length() > 0) {
        const auto& file = js::browser_file_record(engine, files.first);
        list.push_back(blob_value(js::Blob::from_bytes(file.bytes, "", file.display_name)));
    }
    return Value(std::move(list));
}
#endif

namespace detail {
[[nodiscard]] inline Value construct_file_reader(Array<Value> arguments);
[[nodiscard]] inline Value file_reader_read_as_text(const Value& self, Array<Value> arguments);
} // namespace detail

/**
 * `FileReader`, reading a Blob (a selected File's too) as text: its
 * `result`, `onload` and `onerror` own properties, null until set. The
 * read completes inside `readAsText`, as `js::FileReader`'s does: the bytes decoded as UTF-8 without a label,
 * then `onload` called on the reader.
 */
inline const Class file_reader_class{"FileReader",
                                     nullptr,
                                     {{"readAsText", &detail::file_reader_read_as_text}},
                                     {},
                                     &detail::construct_file_reader,
                                     {}};

namespace detail {
inline Value construct_file_reader(Array<Value>) {
    Value reader = make_builtin(file_reader_class, Internal{});
    for (const std::string_view name : {"result", "onload", "onerror"}) {
        PropertyCache cache;
        set(reader, name, Value(Null{}), cache);
    }
    return reader;
}
inline Value file_reader_read_as_text(const Value& self, Array<Value> arguments) {
    const auto& bytes =
        host_of<js::Blob>(argument(arguments, 0), "FileReader.prototype.readAsText").bytes();
    PropertyCache result;
    set(self, "result",
        Value(js::decode_utf8_removing_bom(
            std::string_view(reinterpret_cast<const char*>(bytes.data()), bytes.size()))),
        result);
    PropertyCache load;
    const Value onload = get(self, "onload", load);
    if (onload.is<Function>())
        static_cast<void>(call(onload, self, Array<Value>{}));
    return Value();
}
} // namespace detail

/** `new FileReader()`. */
[[nodiscard]] inline Value make_file_reader() { return detail::construct_file_reader({}); }

/** `reader.readAsText(blob)`. */
inline Value file_reader_read_as_text(const Value& reader, const Value& blob) {
    return detail::file_reader_read_as_text(reader, Array<Value>{blob});
}

} // namespace bbl::ir
