#pragma once

// A Blob's asynchronous reads (js_blob.hpp holds the value).

#include <bblite/js_blob.hpp>
#include <bblite/js_encoding.hpp>
#include <bblite/js_promise.hpp>

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace bbl::js {

/** `blob.text()`: UTF-8 decoding with replacement, without a leading BOM. */
[[nodiscard]] inline Promise<std::string> blob_text(const Blob& blob) {
    return Promise<std::string>::resolved(decode_utf8_removing_bom(
        std::string_view(reinterpret_cast<const char*>(blob.bytes().data()), blob.size())));
}

/** `blob.arrayBuffer()`: a fresh buffer over a copy of the bytes. */
[[nodiscard]] inline Promise<ArrayBuffer> blob_array_buffer(const Blob& blob) {
    return Promise<ArrayBuffer>::resolved(ArrayBuffer(std::vector<std::uint8_t>(blob.bytes())));
}

} // namespace bbl::js
