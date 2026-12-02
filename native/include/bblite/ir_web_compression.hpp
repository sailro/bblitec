#pragma once
// The Compression Streams for IR programs: a CompressionStream or a
// DecompressionStream, the native transform an object holds (`HostObject`,
// `pal::ByteTransformStream`) over zlib (`pal_compression.cpp`, linked with
// platform:compression). Emission includes it where a program constructs one.
#include <bblite/ir_web_streams.hpp>
#include <bblite/pal_compression.hpp>

#include <string>

namespace bbl::ir {

namespace detail {
template <bool Decompress> [[nodiscard]] Value construct_byte_transform(Array<Value> arguments);
} // namespace detail

inline const Class compression_stream_class{
    "CompressionStream", nullptr, {}, {}, &detail::construct_byte_transform<false>, {}};
inline const Class decompression_stream_class{
    "DecompressionStream", nullptr, {}, {}, &detail::construct_byte_transform<true>, {}};

/** `new CompressionStream(format)`, `new DecompressionStream(format)`; another format a TypeError. */
[[nodiscard]] inline Value make_byte_transform(bool decompress, const Value& format) {
    const std::string name = to_string(format);
    return detail::make_builtin(
        decompress ? decompression_stream_class : compression_stream_class,
        HostObject(decompress ? pal::decompression_stream(name) : pal::compression_stream(name)));
}

namespace detail {
template <bool Decompress> Value construct_byte_transform(Array<Value> arguments) {
    return make_byte_transform(Decompress, argument(arguments, 0));
}
} // namespace detail

} // namespace bbl::ir
