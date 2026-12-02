#pragma once
// Object URLs for IR programs in a window application: a Blob's URL, the
// string `js::object_url_string` writes over the Window document engine's
// registry (`js_file.hpp`, browser:file), which a revocation and a texture
// load of the URL read back. Emission includes it where a program reaches one.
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

/** A texture load in the window application as a promise of the texture, boxed. */
[[nodiscard]] inline Value texture_promise(const js::Promise<StoredTexture>& load) {
    js::Promise<Value> promise;
    load.observe([promise](const StoredTexture& texture) { promise.resolve(box_engine(texture)); },
                 [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}

} // namespace bbl::ir
