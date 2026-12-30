#pragma once
// Backend-neutral helpers for depth pyramids, prefiltered cube textures,
// screen-space reflections (trace, roughness resolve/filter, reduced-resolution
// upsample, PBR composite), and tent mipmap generation.
// SDL_GPU's encoder is pal_sdl_gpu_scene_ssr.cpp, Dawn's pal_dawn_scene_ssr.cpp.

#include <bblite/features/has_depth_pyramid.hpp>
#include <bblite/features/has_prefilter_cube.hpp>
#include <bblite/features/has_ssr.hpp>

#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
#include <bblite/pal.hpp>
#include <bblite/pal_image.hpp>
#include <bblite/runtime.hpp>
#include "pal_gpu_common.hpp"
#include "pal_gpu_targets.hpp"
#include "pal_gpu_textures.hpp"

#if BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
#include <bblite/upstream/prefilter_cube_params.hpp>
#endif
#if BBLITE_HAS_SSR
#include <bblite/upstream/renderer_plan.hpp>
#include <bblite/upstream/ssr_uniforms.hpp>
#include <bblite/upstream/ssr_validation.hpp>
#endif

#include <algorithm>
#include <array>
#include <cstdint>
#include <optional>
#include <string>

namespace bbl::pal {

inline std::uint32_t ssr_mip_level_count(std::uint32_t width, std::uint32_t height) {
    return render_target_mip_level_count(width, height);
}

inline std::uint32_t depth_pyramid_level_size(std::uint32_t size, DepthPyramidReduce reduce) {
    if (reduce == DepthPyramidReduce::nearest_farthest)
        return (std::max)(1u, size >> 1u);
    return (std::max)(1u, size);
}

#if BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
/** Read the six cube faces of a `loadCubeTexture` record from packaged assets. */
inline std::array<TextureData, 6>
load_cube_texture_faces(const std::array<std::string, 6>& face_paths, std::uint32_t& out_size) {
    std::array<TextureData, 6> faces{};
    for (std::size_t i = 0; i < 6; ++i) {
        if (!face_paths[i].empty())
            faces[i].bytes = read_binary_file(face_paths[i]);
    }
    if (!faces[0].bytes.empty()) {
        const DecodedImage first = decode_image(js::ArrayBuffer(faces[0].bytes));
        out_size = static_cast<std::uint32_t>((std::max)(1, first.width));
    } else {
        out_size = 1u;
    }
    return faces;
}

/** Uniform block for `PREFILTER_WGSL` (`prefilter-cube-texture.ts`), padded to 32 bytes.
 *  Lane 6 carries `face` for SDL_GPU's single-layer storage-texture projection. */
inline std::array<float, 8> pack_prefilter_cube_params(std::uint32_t size,
                                                       std::uint32_t source_mips, std::uint32_t mip,
                                                       bool gamma_space, std::uint32_t face = 0u) {
    const auto lanes = upstream::prefilter_cube_params(size, source_mips, mip, gamma_space);
    std::array<float, 8> params{};
    std::copy(lanes.begin(), lanes.end(), params.begin());
    params[6] = static_cast<float>(face);
    return params;
}
#endif

#if BBLITE_HAS_SSR
/** Traced width/height for an SSR task, applying its reduced resolution's scale. */
inline std::pair<std::uint32_t, std::uint32_t>
ssr_traced_extent(const SsrTaskOptions& opts, std::uint32_t width, std::uint32_t height) {
    const auto edge = [scale = upstream::ssr_resolution_scale(opts)](std::uint32_t size) {
        return (std::max)(1u, static_cast<std::uint32_t>(upstream::ssr_traced_edge(size, scale)));
    };
    return {edge(width), edge(height)};
}

/** The output a disabled SSR task last cleared: the pin's `disabledCleared`. */
struct SsrDisabledClear {
    /** The cleared target's `allocation`; none after a traced frame. */
    std::optional<std::uint32_t> cleared{};

    /** Whether this disabled frame clears the output, which a rebuild leaves undefined. */
    bool takes(std::uint32_t allocation) {
        if (cleared == allocation)
            return false;
        cleared = allocation;
        return true;
    }
};

/** Whether a task resolves and filters its trace by roughness. */
inline bool ssr_blurs(const SsrTaskOptions& opts) {
    return opts.roughness_blur > 0.0 && opts.max_roughness > 0.0;
}

/** The environment a task reads where it finds no hit. */
enum class SsrEnvironment : std::uint8_t { none, cube, scene };

inline SsrEnvironment ssr_environment(const FrameTaskRecord& task) {
    if (task.ssr.environment_cube.value != invalid_handle)
        return SsrEnvironment::cube;
    return task.ssr.use_scene_environment &&
                   environment_cube_present(task.source_scene->environment)
               ? SsrEnvironment::scene
               : SsrEnvironment::none;
}

/** What `task`, an SSR task, reads this frame of a `width` x `height` source. */
inline upstream::SsrFrame ssr_frame(const Engine& engine, const FrameTaskRecord& task,
                                    std::uint32_t width, std::uint32_t height,
                                    std::uint32_t color_mips, SsrEnvironment environment) {
    const auto [traced_width, traced_height] = ssr_traced_extent(task.ssr, width, height);
    double environment_scale = 0.0;
    if (environment == SsrEnvironment::cube)
        environment_scale = upstream::prefilter_lod_generation_scale;
    else if (environment == SsrEnvironment::scene)
        environment_scale = task.source_scene->environment.lod_generation_scale;
    return {.camera = handle_at(engine.cameras, task.ssr.camera),
            .width = width,
            .height = height,
            .traced_width = traced_width,
            .traced_height = traced_height,
            .color_mips = color_mips,
            .environment_scale = environment_scale,
            .has_environment = environment != SsrEnvironment::none};
}

/** The uniform block of `screen-space-reflection-wgsl.ts`. */
inline std::array<float, upstream::ssr_uniform_floats>
pack_ssr_uniforms(const SsrTaskOptions& task, const upstream::SsrFrame& frame) {
    std::array<float, upstream::ssr_uniform_floats> data{};
    upstream::write_ssr_uniforms(task, frame, data);
    return data;
}

/** The uniform block of `screen-space-reflection-composite.ts`. */
inline std::array<float, 20> pack_ssr_composite_uniforms(const SsrCompositeTaskOptions& task,
                                                         const SsrTaskOptions& reflections,
                                                         const upstream::SsrFrame& frame) {
    std::array<float, 16> projection{};
    std::array<float, 20> data{};
    upstream::write_ssr_composite_uniforms(task, reflections, frame, projection, data);
    return data;
}
#endif

} // namespace bbl::pal
#endif
