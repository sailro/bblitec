#pragma once

/** A splat mesh's harmonics textures. */

#include <bblite/upstream/render_capabilities.hpp>

#include <cstddef>
#include <cstdint>
#include <vector>

namespace bbl::upstream {

/**
 * The rgba32uint payloads that degree binds, from the pin's own
 * `SH_TEXTURE_COUNT` table by way of the generated capability define. The
 * packer below folds the pin's OTHER statement of the same quantity
 * (`Math.ceil(shCoefficientCount / 16)`) and refuses if the two disagree,
 * which is the only way this port can tell that one of them moved.
 */
inline constexpr std::size_t splat_sh_texture_count =
    static_cast<std::size_t>(BBLITE_SPLAT_SH_TEXTURES);

/**
 * One cloud's packed SH payloads, one per texture, in binding order.
 *
 * Each is width * height * 16 bytes, zero where the grid runs past the
 * splats, which is what the pin's own zero-initialized `new U8` gives it.
 */
std::vector<std::vector<std::uint8_t>>
build_splat_sh_textures(const std::vector<std::uint8_t>& sh_flat, double texture_width,
                        double texture_height, double splat_count);

} // namespace bbl::upstream
