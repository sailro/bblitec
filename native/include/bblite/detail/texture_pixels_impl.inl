/** A pixels texture's update. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <cstddef>
#include <stdexcept>

namespace bbl {

// A whole-texture queue write: every copy and binding shares the texels.
void update_pixels_texture(
    [[maybe_unused]] Engine& engine,
    PixelsTexture& texture,
    const js::U8Array& pixels) {
    const std::size_t expected =
        static_cast<std::size_t>(texture.width) *
        static_cast<std::size_t>(texture.height) * 4u;
    if (pixels.size() < expected) {
        throw std::runtime_error(
            "update pixels texture: data too short");
    }
    texture.rgba = pixels.to_vector();
}

} // namespace bbl
