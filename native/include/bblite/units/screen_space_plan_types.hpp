#pragma once

/** The records a screen-space plan is made of. */

#include <bblite/pinned_layout.hpp>
#include <bblite/runtime.hpp>

#include <cstddef>
#include <cstdint>
#include <span>

namespace bbl::upstream {

/** Which frame-graph texture a pass binds or draws into. */
enum class ScreenSpaceTextureRole {
    none,
    depth,
    source_color,
    /** One of the targets the factory owns between its passes. */
    intermediate,
    history,
    stable,
};

struct ScreenSpaceTextureRef {
    ScreenSpaceTextureRole role;
    /** For an intermediate, its index in `ScreenSpaceTaskOptions::intermediates`. */
    std::uint32_t index;
};

/** One deployed dedicated stage: a producer, a blur, the resolve. */
struct ScreenSpaceShaderInfo {
    const char* stem{};
    const char* vertex_entry{};
    const char* fragment_entry{};
    std::uint32_t uniform_bytes{};
    TextureFormatClass target_format{};
    /** The pin's own group-0 layout, each entry under the identifier the SDL_GPU sidecar names. */
    std::span<const PinnedLayoutEntry> bindings;
};

/** One dedicated pass of a task's frame, in the pin's encoding order. */
struct ScreenSpacePassInfo {
    /** Its row in `screen_space_shader_infos`. */
    std::uint32_t stage;
    /** What it clears and draws into: an intermediate or the stable target. */
    ScreenSpaceTextureRef target;
    /** What each of the stage's bindings reads, in its binding order. */
    const ScreenSpaceTextureRef* textures;
};

/** One task's frame: its dedicated passes, the resolve last. */
struct ScreenSpacePlanInfo {
    const ScreenSpacePassInfo* passes;
    std::size_t pass_count;
    std::size_t intermediate_count;
};

} // namespace bbl::upstream
