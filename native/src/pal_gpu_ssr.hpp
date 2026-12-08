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

#if BBLITE_HAS_SSR
#include <bblite/upstream/pinned_mat4_invert.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <stdexcept>
#include <string>

namespace bbl::pal {

inline constexpr float kPrefilterLodGenerationScale = 0.8f;
inline constexpr std::uint32_t kSsrMaxColorLod = 8u;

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
inline std::array<float, 8> pack_prefilter_cube_params(std::uint32_t mip_size, std::uint32_t size,
                                                       std::uint32_t source_mips, std::uint32_t mip,
                                                       bool gamma_space, std::uint32_t face = 0u) {
    const double alpha =
        mip == 0u
            ? 0.0
            : (std::min)(std::pow(2.0, static_cast<double>(mip) /
                                           static_cast<double>(kPrefilterLodGenerationScale)) /
                             static_cast<double>(size),
                         1.0);
    return {
        static_cast<float>(mip_size),
        static_cast<float>(size),
        static_cast<float>(source_mips > 0u ? source_mips - 1u : 0u),
        static_cast<float>(alpha),
        gamma_space ? 2.2f : 1.0f,
        source_mips > 1u ? 512.0f : 1024.0f,
        static_cast<float>(face),
        0.0f,
    };
}
#endif

#if BBLITE_HAS_SSR
/** 72-float (288-byte) uniform block for `screen-space-reflection-wgsl.ts`. */
inline std::array<float, 72> pack_ssr_uniforms(const Engine& engine, const SsrTaskOptions& task,
                                               std::uint32_t width, std::uint32_t height,
                                               std::uint32_t traced_width,
                                               std::uint32_t traced_height, bool mipmapped,
                                               std::uint32_t color_mips, float env_scale,
                                               float env_offset, bool has_env) {
    const CameraRecord& camera = handle_at(engine.cameras, task.camera);
    const double aspect = upstream::effective_aspect_ratio(camera, static_cast<double>(width),
                                                           static_cast<double>(height));
    const std::array<float, 16> projection = upstream::build_scene_projection(camera, aspect);
    const auto inverse = upstream::mat4_invert_storage(projection);
    if (!inverse)
        throw std::runtime_error("SSR camera projection matrix is singular.");
    const std::array<float, 16> view = upstream::build_camera_view_matrix(camera);
    std::array<float, 72> data{};
    for (std::size_t i = 0; i < 16; ++i) {
        data[i] = projection[i];
        data[16 + i] = (*inverse)[i];
        data[32 + i] = view[i];
    }
    data[48] = static_cast<float>(width);
    data[49] = static_cast<float>(height);
    data[50] = static_cast<float>(traced_width);
    data[51] = static_cast<float>(traced_height);
    data[52] = static_cast<float>(task.max_distance);
    data[53] = static_cast<float>(task.max_steps);
    data[54] = static_cast<float>(task.thickness);
    data[55] = static_cast<float>(task.bias);
    data[56] = static_cast<float>(task.edge_fade);
    data[57] = static_cast<float>(task.max_roughness);
    data[58] = static_cast<float>(task.roughness_fade_start);
    data[59] = camera.orthographic ? 1.0f : 0.0f;
    data[60] = static_cast<float>(task.roughness_blur);
    data[61] = mipmapped ? static_cast<float>(
                               (std::min)(color_mips > 0u ? color_mips - 1u : 0u, kSsrMaxColorLod))
                         : 0.0f;
    data[62] = static_cast<float>(traced_height) * 0.5f;
    data[63] = static_cast<float>(ssr_mip_level_count(traced_width, traced_height) - 1u);
    data[64] = env_scale;
    data[65] = env_offset;
    data[66] = has_env ? static_cast<float>(task.environment_intensity) : 0.0f;
    data[67] = static_cast<float>(task.environment_rotation_y);
    data[68] = static_cast<float>(task.min_reflectance);
    return data;
}

/** Traced width/height for an SSR task, applying `reduced_scale` when enabled. */
inline std::pair<std::uint32_t, std::uint32_t>
ssr_traced_extent(const SsrTaskOptions& opts, std::uint32_t width, std::uint32_t height) noexcept {
    const double scale = opts.reduced_enabled ? opts.reduced_scale : 1.0;
    return {
        (std::max)(1u, static_cast<std::uint32_t>(std::ceil(static_cast<double>(width) * scale))),
        (std::max)(1u, static_cast<std::uint32_t>(std::ceil(static_cast<double>(height) * scale))),
    };
}

/** 20-float (80-byte) uniform block for `screen-space-reflection-composite.ts`. */
inline std::array<float, 20> pack_ssr_composite_uniforms(const Engine& engine,
                                                         const SsrCompositeTaskOptions& task,
                                                         const SsrTaskOptions& ssr,
                                                         std::uint32_t width, std::uint32_t height,
                                                         bool has_env) {
    const CameraRecord& camera = handle_at(engine.cameras, ssr.camera);
    const double aspect = upstream::effective_aspect_ratio(camera, static_cast<double>(width),
                                                           static_cast<double>(height));
    const std::array<float, 16> projection = upstream::build_scene_projection(camera, aspect);
    const auto inverse = upstream::mat4_invert_storage(projection);
    if (!inverse)
        throw std::runtime_error("SSR composite camera projection matrix is singular.");
    std::array<float, 20> data{};
    for (std::size_t i = 0; i < 16; ++i)
        data[i] = (*inverse)[i];
    data[16] = camera.orthographic ? 1.0f : 0.0f;
    data[17] = has_env ? 1.0f : 0.0f;
    data[18] = static_cast<float>(task.strength);
    data[19] = 0.0f;
    return data;
}
#endif

} // namespace bbl::pal
#endif
