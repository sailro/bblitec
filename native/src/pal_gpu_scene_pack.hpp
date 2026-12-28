// The scene block's writer: a scene and a pass camera, over the pin's own
// packer and the contributors its features register.
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_scene_pack.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <array>
#include <cstddef>
#include <optional>
#include <span>

namespace bbl::pal {

/**
 * `_packSceneUniforms` and the contributors of `scene`'s fog, clip plane and
 * environment, over the view-projection the pass draws through.
 */
inline void pack_scene_block(std::span<float> block, const Scene& scene, const CameraRecord& camera,
                             const std::array<float, 16>& view_projection, double canvas_width,
                             double canvas_height) {
    const struct {
        bool use_floating_origin;
        double width, height;
    } engine{BBLITE_FLOATING_ORIGIN != 0, canvas_width, canvas_height};
    struct Fog {
        double mode, start, end, density;
        std::array<double, 3> color;
    };
    struct Environment {
        double lod_generation_scale{};
        bool has_harmonics{};
        std::array<float, 36> harmonics{};
    };
    struct {
        double exposure{}, contrast{};
        bool tone_mapping_enabled{};
        std::optional<Fog> fog{};
        std::optional<std::array<double, 4>> clip_plane{};
        std::optional<Environment> environment{};
        std::optional<double> environment_rotation{};
    } source{scene.environment.exposure, scene.environment.contrast,
             scene.environment.tone_mapping_enabled};
    if (scene.state->fog_identity)
        source.fog = Fog{scene.fog_mode,
                         scene.fog_start,
                         scene.fog_end,
                         scene.fog_density,
                         {scene.fog_color.r, scene.fog_color.g, scene.fog_color.b}};
    // An absent clip plane is the zero vector: its four lanes over the
    // packer's zero fill are the same block.
    source.clip_plane = {scene.clip_plane.x, scene.clip_plane.y, scene.clip_plane.z,
                         scene.clip_plane.w};
    if (scene.state->environment_identity) {
        source.environment =
            Environment{scene.environment.lod_generation_scale, scene.environment.has_irradiance};
        source.environment_rotation = scene.environment.rotation_y;
        for (std::size_t band = 0; band < scene.environment.spherical_harmonics.size(); ++band) {
            const Color3& color = scene.environment.spherical_harmonics[band];
            const std::span lanes = std::span{source.environment->harmonics}.subspan(band * 4, 3);
            lanes[0] = color.r;
            lanes[1] = color.g;
            lanes[2] = color.b;
        }
    }
    upstream::pack_scene_uniforms(
        [&](const CameraRecord&, double) -> const auto& { return view_projection; },
        [](const CameraRecord& value) { return upstream::build_camera_view_matrix(value); },
        [](const CameraRecord& value) { return upstream::camera_world_matrix(value); }, block,
        engine, source, camera, 0.0);
    upstream::write_fog_scene_uniforms(block, source);
    upstream::write_clip_scene_uniforms(block, source);
    if (source.environment)
        upstream::write_environment_scene_uniforms(block, source);
}

} // namespace bbl::pal
