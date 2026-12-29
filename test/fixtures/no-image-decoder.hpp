#pragma once
#include <bblite/pal_image.hpp>
#include <cstdlib>

// The fixture reaches no encoded image.
namespace bbl::pal {
DecodedImage decode_image(std::span<const std::uint8_t>) { std::abort(); }
} // namespace bbl::pal
