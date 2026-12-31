#pragma once

/** A post-process pass's viewport, blend and uniforms. */

#include <bblite/runtime.hpp>

#include <cstdint>

namespace bbl::upstream {

/**
 * The rectangle a normalized post-process viewport covers. The type is the
 * frame graph's own; only the rounding differs from a copy task's, and that
 * difference is the pin's — the far edges round up here and down there.
 */
PixelViewport resolve_post_process_viewport(const NormalizedViewport& viewport,
                                            std::uint32_t target_width,
                                            std::uint32_t target_height);

/** The blend an alpha mode selects, in the runtime's own factor vocabulary. */
struct PostProcessBlend {
    bool enabled = false;
    BlendFactors factors{};
};

PostProcessBlend post_process_blend(std::uint32_t alpha_mode);

/** The bytes a pass uploads, written by the effect's own pinned writer. */
void write_post_process_uniforms(const Engine& engine, PostProcessPassOptions& task,
                                 std::uint32_t output_width, std::uint32_t output_height,
                                 std::uint32_t source_width, std::uint32_t source_height,
                                 float* data);

/**
 * The pin's refusals of a colourless or multisampled source, run where a
 * backend builds a pass's GPU state.
 */
void require_post_process_source(const Engine& engine, const PostProcessPassOptions& pass);

} // namespace bbl::upstream
