#pragma once

/** The texture a node material binds. */

#include <bblite/runtime.hpp>

#include <stdexcept>
#include <type_traits>
#include <variant>

namespace bbl {
namespace {

[[maybe_unused]] FileTexture bound_node_texture(const StoredTexture& texture) {
    return std::visit(
        [](const auto& stored) -> FileTexture {
            using T = std::decay_t<decltype(stored)>;
            if constexpr (std::is_same_v<T, FileTexture>) {
                return stored;
            } else if constexpr (std::is_same_v<T, PixelsTexture>) {
                FileTexture normalized;
                normalized.data = pixels_texture_data(stored);
                normalized.width = stored.width;
                normalized.height = stored.height;
                normalized.identity = stored.identity;
                return normalized;
            } else if constexpr (std::is_same_v<T, SolidTexture>) {
                return solid_file_texture(stored);
            } else if constexpr (std::is_same_v<T, RenderTexture>) {
                FileTexture normalized;
                normalized.data = render_texture_data(stored);
                normalized.width = stored.width;
                normalized.height = stored.height;
                normalized.identity = stored.identity;
                return normalized;
            } else {
                throw std::runtime_error(
                    "Sprite render textures bind to sprite atlases and renderers, not node material slots.");
            }
        },
        texture);
}

} // namespace
} // namespace bbl
