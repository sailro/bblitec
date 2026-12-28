// The volumetric fog's frame, once for both backends: the grid, the packed
// blocks, the temporal and self-shadow state, and the plan of the compute
// passes. It follows the pin's `src/volumetric-fog/*.ts`; the volume functions
// are the generated ones (`fog_volume.hpp`).
#pragma once

#include <bblite/features/light_cookies.hpp>
#include <bblite/gpu.hpp>
#include <bblite/js_error.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/fog_volume.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#if BBLITE_LIGHT_COOKIES
#include "pal_gpu_light_cookie.hpp"
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl::pal {

struct VolumetricFogGrid {
    std::uint32_t target_width = 1;
    std::uint32_t target_height = 1;
    std::uint32_t tile_size = 16;
    std::uint32_t width = 1;
    std::uint32_t height = 1;
    std::uint32_t depth = 64;
    double near_depth = 0.1;
    double far_depth = 100.0;
    VolumetricFogDepthMappingKind depth_mapping_kind = VolumetricFogDepthMappingKind::power;
    double depth_mapping_offset = 0.0;
    double depth_mapping_exponent = 2.0;
    [[nodiscard]] bool operator==(const VolumetricFogGrid&) const = default;
};

/** The pin's `scene._lightCookies?._lightIndex(light) ?? 0`. */
[[nodiscard]] inline float fog_light_cookie_index([[maybe_unused]] const Engine& engine,
                                                  [[maybe_unused]] const Scene& scene,
                                                  [[maybe_unused]] LightHandle light) {
#if BBLITE_LIGHT_COOKIES
    if (scene.state->light_cookies_enabled)
        return static_cast<float>(
            packed_light_index(engine, scene, light).value_or(upstream::light_cookie_max_lights));
#endif
    return 0.0f;
}

/** The pin's `getViewProjectionMatrix` for the fog's own target. */
[[nodiscard]] inline std::array<float, 16> fog_view_projection(const CameraRecord& camera,
                                                               const VolumetricFogGrid& grid) {
    const double aspect = upstream::effective_aspect_ratio(
        camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height));
    return upstream::matrix_product(upstream::build_scene_projection(camera, aspect),
                                    upstream::build_camera_view_matrix(camera));
}

[[nodiscard]] inline double volumetric_fog_far_depth(const VolumetricFogRecord& fog,
                                                     const CameraRecord& camera,
                                                     std::uint32_t target_width,
                                                     std::uint32_t target_height) {
    const double far_plane = camera.far_plane;
    if (!fog.ray_distance_sampling || camera.orthographic) {
        return (std::min)(fog.max_distance, far_plane);
    }
    const double aspect = upstream::effective_aspect_ratio(
        camera, static_cast<double>(target_width), static_cast<double>(target_height));
    const std::array<float, 16> proj = upstream::build_scene_projection(camera, aspect);
    const double inv0 = 1.0 / static_cast<double>(proj[0]);
    const double inv5 = 1.0 / static_cast<double>(proj[5]);
    const double diag = std::sqrt(1.0 + inv0 * inv0 + inv5 * inv5);
    return (std::min)(fog.max_distance, far_plane * diag);
}

/** The composite's blend: the scattered light over the scene dimmed by the transmittance. */
inline constexpr BlendFactors fog_composite_blend{BlendFactor::one, BlendFactor::src_alpha,
                                                  BlendFactor::zero, BlendFactor::one};

/** The froxels a fog divides its target into: all of the grid that sizes its volumes. */
[[nodiscard]] inline VolumetricFogGrid volumetric_fog_grid_extent(const VolumetricFogRecord& fog,
                                                                  std::uint32_t target_width,
                                                                  std::uint32_t target_height) {
    VolumetricFogGrid grid{};
    grid.target_width = (std::max)(1u, target_width);
    grid.target_height = (std::max)(1u, target_height);
    grid.tile_size = (std::max)(1u, static_cast<std::uint32_t>(std::round(fog.tile_size)));
    grid.width = (grid.target_width + grid.tile_size - 1u) / grid.tile_size;
    grid.height = (grid.target_height + grid.tile_size - 1u) / grid.tile_size;
    grid.depth = (std::max)(1u, static_cast<std::uint32_t>(std::round(fog.depth_slices)));
    return grid;
}

[[nodiscard]] inline VolumetricFogGrid make_volumetric_fog_grid(const VolumetricFogRecord& fog,
                                                                const CameraRecord& camera,
                                                                std::uint32_t target_width,
                                                                std::uint32_t target_height) {
    VolumetricFogGrid grid = volumetric_fog_grid_extent(fog, target_width, target_height);
    grid.near_depth = camera.near_plane;
    grid.far_depth = volumetric_fog_far_depth(fog, camera, grid.target_width, grid.target_height);
    grid.depth_mapping_kind = fog.depth_mapping_kind;
    grid.depth_mapping_offset = fog.depth_mapping_offset;
    grid.depth_mapping_exponent = fog.depth_mapping_exponent;
    return grid;
}

[[nodiscard]] inline double volumetric_fog_phase_maximum(double anisotropy) {
    constexpr double kPi = 3.14159265358979323846;
    const double g = std::abs(anisotropy);
    const double denom = 4.0 * kPi * (1.0 - g) * (1.0 - g);
    return ((1.0 + g) / denom) * (g == 0.0 ? 1.0 : 3.0 / (2.0 + g * g));
}

[[nodiscard]] inline double fog_env_phase_band1(double g, double g2) {
    return 0.6 * g * (4.0 + g2) / (2.0 + g2);
}

[[nodiscard]] inline double fog_env_phase_band2(double g2) {
    return g2 == 0.0 ? 0.0 : (7.0 + 80.0 * g2 + 18.0 * g2 * g2) / (35.0 * (2.0 + g2));
}

[[nodiscard]] inline double compute_volumetric_fog_radiance_scale(const VolumetricFogRecord& fog,
                                                                  const Engine& engine,
                                                                  const Scene& scene,
                                                                  const VolumetricFogGrid& grid) {
    const double range = (std::max)(0.0, grid.far_depth - grid.near_depth);
    const double optical_depth = fog.max_density * range;
    const double phase = volumetric_fog_phase_maximum(fog.anisotropy);
    const bool phase_free = fog.phase_free();

    std::array<double, 3> ambient_bound{
        static_cast<double>(fog.ambient_radiance.r),
        static_cast<double>(fog.ambient_radiance.g),
        static_cast<double>(fog.ambient_radiance.b),
    };
    std::array<double, 3> integrated_ambient = ambient_bound;
    if (fog.environment_ambient_enabled && scene.environment.has_irradiance &&
        fog.environment_ambient_intensity > 0.0) {
        const double g = fog.anisotropy;
        const double g2 = g * g;
        const double k1 = 1.5 * std::abs(fog_env_phase_band1(g, g2));
        const double k2 = 4.0 * fog_env_phase_band2(g2);
        const auto& sh = scene.environment.spherical_harmonics;
        const auto band_c = [&](std::size_t idx, std::size_t ch) -> double {
            return ch == 0   ? static_cast<double>(sh[idx].r)
                   : ch == 1 ? static_cast<double>(sh[idx].g)
                             : static_cast<double>(sh[idx].b);
        };
        for (std::size_t ch = 0; ch < 3; ++ch) {
            integrated_ambient[ch] +=
                fog.environment_ambient_intensity *
                (std::abs(band_c(0, ch)) +
                 k1 *
                     (std::abs(band_c(1, ch)) + std::abs(band_c(2, ch)) + std::abs(band_c(3, ch))) +
                 k2 * (0.5 * (std::abs(band_c(4, ch)) + std::abs(band_c(5, ch)) +
                              std::abs(band_c(7, ch))) +
                       2.0 * std::abs(band_c(6, ch)) + std::abs(band_c(8, ch))));
        }
    }

    const auto cookie_gain = [&](LightHandle light) -> std::array<double, 3> {
        std::array<double, 3> gain{1.0, 1.0, 1.0};
        if (scene.state) {
            for (const LightCookieHandle ch : scene.state->light_cookies) {
                const LightCookieRecord& c = handle_at(engine.light_cookies, ch);
                if (c.light != light)
                    continue;
                gain[0] *= (std::max)(1.0, c.color.x);
                gain[1] *= (std::max)(1.0, c.color.y);
                gain[2] *= (std::max)(1.0, c.color.z);
            }
        }
        return gain;
    };

    std::array<double, 3> direct_bound{0.0, 0.0, 0.0};
    if (fog.selected_lights_enabled) {
        for (const auto& entry : fog.selected_lights) {
            if (entry.light.value >= engine.lights.size())
                continue;
            const LightRecord& light = engine.lights[entry.light.value];
            const auto gain = cookie_gain(entry.light);
            const double intensity = light.intensity * entry.radiance_scale;
            const double atten_bound =
                (entry.falloff_physical && light.kind != LightKind::directional) ? 1.0e7 : 1.0;
            for (std::size_t ch = 0; ch < 3; ++ch) {
                const double c = ch == 0   ? static_cast<double>(light.diffuse_color.r)
                                 : ch == 1 ? static_cast<double>(light.diffuse_color.g)
                                           : static_cast<double>(light.diffuse_color.b);
                if (light.kind == LightKind::hemispheric) {
                    const double g = ch == 0   ? static_cast<double>(light.ground_color.r)
                                     : ch == 1 ? static_cast<double>(light.ground_color.g)
                                               : static_cast<double>(light.ground_color.b);
                    const double m = (std::max)(c * intensity, g * intensity);
                    ambient_bound[ch] += m;
                    integrated_ambient[ch] += m;
                } else {
                    direct_bound[ch] += c * intensity * atten_bound * gain[ch];
                }
            }
        }
    } else if (fog.sun && fog.sun->value < engine.lights.size()) {
        const LightRecord& sun = engine.lights[fog.sun->value];
        const auto gain = cookie_gain(*fog.sun);
        const double intensity = sun.intensity * fog.sun_radiance_scale;
        direct_bound[0] = sun.diffuse_color.r * intensity * gain[0];
        direct_bound[1] = sun.diffuse_color.g * intensity * gain[1];
        direct_bound[2] = sun.diffuse_color.b * intensity * gain[2];
    }

    if (fog.clustered_lights_enabled &&
        scene.clustered_lights.value < engine.clustered_light_containers.size()) {
        const auto& container = engine.clustered_light_containers[scene.clustered_lights.value];
        const double falloff_scale = fog.clustered_falloff_standard ? 1.0 : 1.0e7;
        const double mult = fog.clustered_radiance_scale * falloff_scale;
        for (const auto& pt : container.point_lights) {
            if (pt.range <= 0.0 || pt.intensity <= 0.0)
                continue;
            direct_bound[0] += pt.diffuse[0] * pt.intensity * mult;
            direct_bound[1] += pt.diffuse[1] * pt.intensity * mult;
            direct_bound[2] += pt.diffuse[2] * pt.intensity * mult;
        }
        for (const auto& sp : container.spot_lights) {
            if (sp.range <= 0.0 || sp.intensity <= 0.0)
                continue;
            direct_bound[0] += sp.diffuse[0] * sp.intensity * mult;
            direct_bound[1] += sp.diffuse[1] * sp.intensity * mult;
            direct_bound[2] += sp.diffuse[2] * sp.intensity * mult;
        }
    }

    const std::array<double, 3> albedo{
        static_cast<double>(fog.albedo.r),
        static_cast<double>(fog.albedo.g),
        static_cast<double>(fog.albedo.b),
    };
    double maximum = 0.0;
    for (std::size_t ch = 0; ch < 3; ++ch) {
        const double directional = direct_bound[ch];
        const double phased = directional * phase;
        const double injection =
            albedo[ch] * fog.max_density * (phase_free ? directional : ambient_bound[ch] + phased);
        const double integrated = albedo[ch] * (integrated_ambient[ch] + phased) *
                                  (fog.ray_distance_sampling ? optical_depth : 1.0);
        maximum = (std::max)({maximum, injection, integrated});
    }
    return maximum > 65504.0 ? std::pow(2.0, std::floor(std::log2(65504.0 / maximum))) : 1.0;
}

inline void write_world_light_direction(float* dst, const LightRecord& light) {
    const std::array<float, 16> world = upstream::light_world_matrix(light);
    const double dx = static_cast<double>(light.direction.x);
    const double dy = static_cast<double>(light.direction.y);
    const double dz = static_cast<double>(light.direction.z);
    const double wx = static_cast<double>(world[0]) * dx + static_cast<double>(world[4]) * dy +
                      static_cast<double>(world[8]) * dz;
    const double wy = static_cast<double>(world[1]) * dx + static_cast<double>(world[5]) * dy +
                      static_cast<double>(world[9]) * dz;
    const double wz = static_cast<double>(world[2]) * dx + static_cast<double>(world[6]) * dy +
                      static_cast<double>(world[10]) * dz;
    const double len = std::sqrt(wx * wx + wy * wy + wz * wz);
    if (len > 1e-8) {
        dst[0] = static_cast<float>(wx / len);
        dst[1] = static_cast<float>(wy / len);
        dst[2] = static_cast<float>(wz / len);
    } else {
        dst[0] = 0.0f;
        dst[1] = -1.0f;
        dst[2] = 0.0f;
    }
}

inline void pack_fog_camera_world(std::array<float, 68>& data, const CameraRecord& camera) {
    const auto world = upstream::camera_world_matrix(camera);
    const auto view = upstream::build_camera_view_matrix(camera);
    for (std::size_t i = 0; i < 16; ++i) {
        data[i] = static_cast<float>(world[i]);
    }
    const double z_dot = static_cast<double>(view[2]) * static_cast<double>(world[8]) +
                         static_cast<double>(view[6]) * static_cast<double>(world[9]) +
                         static_cast<double>(view[10]) * static_cast<double>(world[10]);
    if (z_dot < 0.0) {
        data[8] = -data[8];
        data[9] = -data[9];
        data[10] = -data[10];
    }
}

struct FogTemporalSnapshot {
    std::array<float, 16> view_projection{};
    double near_depth = 0.0;
    double far_depth = 0.0;
    double camera_far = 0.0;
    float orthographic = 0.0f;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    double camera_x = 0.0;
    double camera_y = 0.0;
    double camera_z = 0.0;
};

struct VolumetricFogTemporalCpuState {
    FogTemporalSnapshot previous{};
    FogTemporalSnapshot next{};
    std::uint32_t read_index = 0;
    bool initialized = false;
    bool history_valid = false;
    std::uint32_t frame_index = 0;
    bool previous_shadows_enabled = true;
    std::uint32_t phase_count = 8;
    const CameraRecord* previous_camera = nullptr;

    void reset() {
        read_index = 0;
        history_valid = false;
        frame_index = 0;
    }
};

/** What the pin's light set (`volumetric-fog-lights.ts`) and its clustered addition last lit with. */
struct VolumetricFogLightHistory {
    std::vector<double> sources;
    std::vector<double> raw;
    std::vector<std::uint64_t> shadow_revisions;
    std::optional<std::array<double, 10>> medium{};
    std::optional<std::array<double, 3>> camera{};
    std::optional<std::array<double, 3>> orthographic_forward{};
    std::uint64_t cookie_data = 0;
    std::uint64_t cookie_structure = 0;
    std::optional<double> cluster_version{};
    std::optional<double> cluster_scale{};
    std::vector<double> clusters;
};

/** What the pin's volume records hold of one volume between frames. */
struct FogVolumeHistory {
    upstream::FogVolumeSpatial spatial{};
    std::array<double, 11> physical = nan_lanes<11>();
    std::array<double, 6> mask = nan_lanes<6>();
    std::vector<float> uniforms;
    bool active = false;

    template <std::size_t Size> static constexpr std::array<double, Size> nan_lanes() {
        std::array<double, Size> lanes{};
        lanes.fill(std::numeric_limits<double>::quiet_NaN());
        return lanes;
    }
};

/** The volumes of one fog between frames, and how many the last packing found in view. */
struct FogVolumesCpuState {
    std::vector<FogVolumeHistory> volumes;
    upstream::FogVolumeCamera camera{};
    std::uint32_t relevant = 0;
    std::optional<VolumetricFogGrid> grid{};
    /** `volumes_data` holds this frame's volumes, packed ahead of the opaque draws. */
    bool packed_ahead = false;
};

struct VolumetricFogCpuState {
    std::array<float, 68> params_data{};
    std::array<float, 68> uploaded_params{};
    bool params_initialized = false;
    VolumetricFogLightHistory lights{};
    std::vector<float> selected_lights_data;
    std::vector<float> uploaded_selected_lights;
    bool selected_lights_initialized = false;
    std::array<float, 20> cluster_control_data{};
    std::array<float, 20> uploaded_cluster_control{};
    bool cluster_control_initialized = false;
    std::vector<float> density_uniforms_data;
    std::vector<float> uploaded_density_uniforms;
    bool density_uniforms_initialized = false;
    std::array<float, 36> env_sh_data{};
    std::array<float, 36> uploaded_env_sh{};
    bool env_sh_initialized = false;
    std::array<float, 8> shadow_controls_data{};
    std::array<float, 8> uploaded_shadow_controls{};
    bool shadow_controls_initialized = false;
    std::vector<float> color_field_data;
    std::vector<float> uploaded_color_field;
    bool color_field_initialized = false;
    std::vector<float> emission_field_data;
    std::vector<float> uploaded_emission_field;
    bool emission_field_initialized = false;
    std::array<float, 16> self_shadow_space{};
    std::array<float, 16> uploaded_self_shadow_space{};
    bool self_shadow_initialized = false;
    bool self_shadow_surface_ready = false;
    float self_shadow_surface_strength = -1.0f;
    double radiance_scale = 1.0;
    /** What the last frame read of the sun's map and of the medium's own attenuation. */
    std::uint64_t shadow_revision = 0;
    std::optional<std::uint64_t> shadow_controls_revision{};
    std::optional<double> self_shadow_strength{};
    bool temporal_reset = true;
    std::uint32_t stable_frames = 0;
    /** The last frame composited an integrated volume, which dust reads. */
    bool transfers = false;
    VolumetricFogTemporalCpuState temporal{};
    std::array<float, 32> temporal_params{};
    FogVolumesCpuState volumes{};
    std::vector<float> volumes_data;
    std::vector<float> uploaded_volumes;
    bool volumes_initialized = false;
    std::vector<std::uint64_t> uploaded_volume_mask_ids;
};

/** The pin's `FogTransferMode`: what the integrated volume holds beside the analytic far field. */
enum class FogTransferMode : std::uint8_t { medium = 0, none = 1, emission = 2 };

inline void pack_fog_params(std::array<float, 68>& data, const VolumetricFogRecord& fog,
                            const Engine& engine, const Scene& scene, const CameraRecord& camera,
                            const VolumetricFogGrid& grid, double radiance_scale,
                            double previous_radiance_scale, bool has_direct_shadow,
                            FogTransferMode transfer_mode) {
    const double aspect = upstream::effective_aspect_ratio(
        camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height));
    const std::array<float, 16> proj = upstream::build_scene_projection(camera, aspect);
    pack_fog_camera_world(data, camera);
    data[16] = static_cast<float>(grid.width);
    data[17] = static_cast<float>(grid.height);
    data[18] = static_cast<float>(grid.depth);
    data[19] = static_cast<float>(grid.tile_size);
    data[20] = static_cast<float>(grid.near_depth);
    data[21] = static_cast<float>(grid.far_depth);
    data[22] = proj[0];
    data[23] = proj[5];
    data[24] = static_cast<float>(fog.density);
    data[25] = static_cast<float>(fog.height);
    data[26] = static_cast<float>(fog.height_falloff);
    data[27] = static_cast<float>(fog.max_density);
    data[28] = fog.albedo.r;
    data[29] = fog.albedo.g;
    data[30] = fog.albedo.b;
    data[31] = static_cast<float>(fog.anisotropy);
    data[32] = static_cast<float>(static_cast<double>(fog.ambient_radiance.r) * radiance_scale);
    data[33] = static_cast<float>(static_cast<double>(fog.ambient_radiance.g) * radiance_scale);
    data[34] = static_cast<float>(static_cast<double>(fog.ambient_radiance.b) * radiance_scale);
    // data[35] holds temporal phase, preserved across params packing and set by temporal beginFrame.

    const bool uses_lighting_ext = fog.uses_selected_lights();
    const LightRecord* sun = (fog.sun && fog.sun->value < engine.lights.size())
                                 ? &engine.lights[fog.sun->value]
                                 : nullptr;
    // Phase-weighted lights carry the sun themselves.
    if (sun && (!uses_lighting_ext || fog.phase_free())) {
        write_world_light_direction(&data[36], *sun);
        data[39] =
            uses_lighting_ext
                ? 0.0f
                : static_cast<float>(sun->intensity * fog.sun_radiance_scale * radiance_scale);
        data[40] = uses_lighting_ext ? 0.0f : static_cast<float>(sun->diffuse_color.r);
        data[41] = uses_lighting_ext ? 0.0f : static_cast<float>(sun->diffuse_color.g);
        data[42] = uses_lighting_ext ? 0.0f : static_cast<float>(sun->diffuse_color.b);
    } else {
        data[36] = 0.0f;
        data[37] = -1.0f;
        data[38] = 0.0f;
        data[39] = data[40] = data[41] = data[42] = 0.0f;
    }
    data[43] = (transfer_mode == FogTransferMode::medium && !uses_lighting_ext &&
                has_direct_shadow && fog.shadows_enabled && data[39] > 0.0f &&
                (data[40] > 0.0f || data[41] > 0.0f || data[42] > 0.0f))
                   ? 1.0f
                   : 0.0f;
    data[44] = static_cast<float>(grid.target_width);
    data[45] = static_cast<float>(grid.target_height);
    data[46] = static_cast<float>(camera.far_plane);
    data[47] = camera.orthographic ? 1.0f : 0.0f;
    data[48] = proj[12];
    data[49] = proj[13];
    data[50] = 0.0f;
    data[51] = 0.0f;
    data[52] = static_cast<float>(1.0 / radiance_scale);
    data[53] = static_cast<float>(radiance_scale / previous_radiance_scale);
    data[54] = static_cast<float>(transfer_mode);
    data[55] = 0.0f;

    if (fog.far_field_enabled) {
        for (std::size_t ch = 0; ch < 3; ++ch) {
            double ambient = ch == 0   ? static_cast<double>(fog.ambient_radiance.r)
                             : ch == 1 ? static_cast<double>(fog.ambient_radiance.g)
                                       : static_cast<double>(fog.ambient_radiance.b);
            if (fog.environment_ambient_enabled && scene.environment.has_irradiance) {
                const Color3& sh0 = scene.environment.spherical_harmonics[0];
                const double sh_c = ch == 0   ? static_cast<double>(sh0.r)
                                    : ch == 1 ? static_cast<double>(sh0.g)
                                              : static_cast<double>(sh0.b);
                ambient += sh_c * fog.environment_ambient_intensity;
            }
            data[56 + ch] = static_cast<float>(ambient);
        }
        data[59] = static_cast<float>(fog.far_field_max_opacity);
        const double radiance = sun ? sun->intensity * fog.sun_radiance_scale : 0.0;
        data[60] = sun ? static_cast<float>(sun->diffuse_color.r * radiance) : 0.0f;
        data[61] = sun ? static_cast<float>(sun->diffuse_color.g * radiance) : 0.0f;
        data[62] = sun ? static_cast<float>(sun->diffuse_color.b * radiance) : 0.0f;
        constexpr double kMaxFarSky = 1.0e20;
        data[63] = static_cast<float>((std::min)(fog.far_field_sky_distance, kMaxFarSky));
        if (sun) {
            write_world_light_direction(&data[64], *sun);
        } else {
            data[64] = 0.0f;
            data[65] = -1.0f;
            data[66] = 0.0f;
        }
        data[67] = 0.0f;
    } else {
        for (std::size_t i = 56; i < 68; ++i)
            data[i] = 0.0f;
    }
}

/** The ordinary lights the injection reads: the selected ones, or the fog's sun. */
[[nodiscard]] inline std::vector<VolumetricFogLightEntry>
fog_light_sources(const VolumetricFogRecord& fog, const Engine& engine) {
    if (fog.selected_lights_enabled)
        return fog.selected_lights;
    const LightRecord* const sun = fog.sun ? handle_find(engine.lights, *fog.sun) : nullptr;
    if (!sun)
        return {};
    VolumetricFogLightEntry entry{};
    entry.light = *fog.sun;
    entry.radiance_scale = fog.sun_radiance_scale;
    // Shadow controls sample the sun's map themselves over unshadowed lighting.
    entry.shadows = !fog.shadow_controls_enabled && sun->shadow_generator.value != invalid_handle;
    return {entry};
}

/** Sixteen lanes a source, before the radiance scale of the stored volume. */
inline void pack_fog_light_sources(std::vector<double>& raw,
                                   const std::vector<VolumetricFogLightEntry>& sources,
                                   const Engine& engine, const Scene& scene) {
    raw.assign(sources.size() * 16u, 0.0);
    for (std::size_t idx = 0; idx < sources.size(); ++idx) {
        const VolumetricFogLightEntry& entry = sources[idx];
        const LightRecord* const light = handle_find(engine.lights, entry.light);
        if (!light)
            continue;
        double* const lanes = &raw[idx * 16u];
        lanes[3] = fog_light_cookie_index(engine, scene, entry.light);
        const double intensity = light->intensity * entry.radiance_scale;
        const std::array<float, 16> world = upstream::light_world_matrix(*light);
        if (light->kind == LightKind::point || light->kind == LightKind::spot) {
            lanes[0] = world[12];
            lanes[1] = world[13];
            lanes[2] = world[14];
            lanes[7] = (!entry.falloff_physical && light->range > 0.0) ? 1.0 / light->range : 0.0;
        }
        lanes[4] = static_cast<double>(light->diffuse_color.r) * intensity;
        lanes[5] = static_cast<double>(light->diffuse_color.g) * intensity;
        lanes[6] = static_cast<double>(light->diffuse_color.b) * intensity;
        if (light->kind == LightKind::hemispheric) {
            lanes[12] = static_cast<double>(light->ground_color.r) * intensity;
            lanes[13] = static_cast<double>(light->ground_color.g) * intensity;
            lanes[14] = static_cast<double>(light->ground_color.b) * intensity;
        }
        if (light->kind != LightKind::point) {
            std::array<float, 3> direction{};
            write_world_light_direction(direction.data(), *light);
            std::copy(direction.begin(), direction.end(), lanes + 8);
            if (light->kind == LightKind::spot) {
                lanes[11] = std::cos(light->angle * 0.5);
                lanes[15] = entry.falloff_physical
                                ? 6.64385618977 / (std::max)(1.0 - lanes[11], 1e-4)
                                : light->exponent;
            }
        }
        if (lanes[4] == 0.0 && lanes[5] == 0.0 && lanes[6] == 0.0 && lanes[12] == 0.0 &&
            lanes[13] == 0.0 && lanes[14] == 0.0)
            std::fill(lanes, lanes + 16, 0.0);
    }
}

/** Whether a lane of a light source holds a radiance, which the stored volume scales. */
[[nodiscard]] constexpr bool fog_light_radiance_lane(std::size_t lane) noexcept {
    return (lane >= 4 && lane <= 6) || (lane >= 12 && lane <= 14);
}

inline void pack_fog_shadow_controls(std::array<float, 8>& data, const VolumetricFogRecord& fog,
                                     const Engine& engine, const Scene& scene,
                                     double radiance_scale) {
    data.fill(0.0f);
    const LightRecord* sun = (fog.sun && fog.sun->value < engine.lights.size())
                                 ? &engine.lights[fog.sun->value]
                                 : nullptr;
    const bool active =
        sun != nullptr && fog.shadows_enabled && sun->intensity > 0.0 &&
        fog.sun_radiance_scale > 0.0 &&
        (sun->diffuse_color.r > 0.0 || sun->diffuse_color.g > 0.0 || sun->diffuse_color.b > 0.0);
    data[0] = static_cast<float>(fog.shadow_darkening);
    data[1] = static_cast<float>(fog.shadow_hardness);
    data[2] = active ? 1.0f : 0.0f;
    data[3] = static_cast<float>(fog.shadowed_ray_intensity);
    const double sun_scale = sun ? sun->intensity * fog.sun_radiance_scale * radiance_scale : 0.0;
    data[4] = sun ? static_cast<float>(sun->diffuse_color.r * sun_scale) : 0.0f;
    data[5] = sun ? static_cast<float>(sun->diffuse_color.g * sun_scale) : 0.0f;
    data[6] = sun ? static_cast<float>(sun->diffuse_color.b * sun_scale) : 0.0f;
    data[7] = fog.sun ? fog_light_cookie_index(engine, scene, *fog.sun) : 0.0f;
}

inline void pack_fog_cluster_control(std::array<float, 20>& data, const VolumetricFogRecord& fog,
                                     const CameraRecord& camera, double radiance_scale) {
    data.fill(0.0f);
    const std::array<float, 16> view = upstream::build_camera_view_matrix(camera);
    for (std::size_t i = 0; i < 16; ++i)
        data[i] = view[i];
    data[16] = static_cast<float>(fog.clustered_radiance_scale * radiance_scale);
}

inline void pack_fog_environment_sh(std::array<float, 36>& data, const VolumetricFogRecord& fog,
                                    const Scene& scene) {
    data.fill(0.0f);
    const double g = fog.anisotropy;
    const double g2 = g * g;
    const double k1 = fog_env_phase_band1(g, g2);
    const double k2 = fog_env_phase_band2(g2);
    if (scene.environment.has_irradiance) {
        const auto& sh = scene.environment.spherical_harmonics;
        for (std::size_t index = 0; index < 9; ++index) {
            const double scale = fog.environment_ambient_intensity * (index == 0  ? 1.0
                                                                      : index < 4 ? 1.5 * k1
                                                                                  : 4.0 * k2);
            data[index * 4 + 0] = static_cast<float>(static_cast<double>(sh[index].r) * scale);
            data[index * 4 + 1] = static_cast<float>(static_cast<double>(sh[index].g) * scale);
            data[index * 4 + 2] = static_cast<float>(static_cast<double>(sh[index].b) * scale);
            data[index * 4 + 3] = 0.0f;
        }
    }
    const double rotation = static_cast<double>(scene.environment.rotation_y);
    data[3] = static_cast<float>(std::cos(rotation));
    data[7] = static_cast<float>(std::sin(rotation));
}

inline bool pack_fog_self_shadow_space(std::array<float, 16>& space, const VolumetricFogRecord& fog,
                                       const Engine& engine, const CameraRecord& camera) {
    if (!fog.self_shadow_enabled || !fog.sun || fog.sun->value >= engine.lights.size()) {
        space.fill(0.0f);
        return false;
    }
    if (fog.self_shadow_strength <= 0.0) {
        space[15] = 0.0f;
        return false;
    }
    const LightRecord& sun = engine.lights[fog.sun->value];
    std::array<float, 3> dir{};
    write_world_light_direction(dir.data(), sun);
    const double fx = static_cast<double>(dir[0]);
    const double fy = static_cast<double>(dir[1]);
    const double fz = static_cast<double>(dir[2]);
    double rx = -fz;
    double rz = fx;
    double len = std::hypot(rx, rz);
    if (len < 1e-4) {
        rx = 1.0;
        rz = 0.0;
        len = 1.0;
    }
    rx /= len;
    rz /= len;
    const double ux = -rz * fy;
    const double uy = rz * fx - rx * fz;
    const double uz = rx * fy;

    const double width = 2.0 * fog.self_shadow_extent;
    const double cell = width / static_cast<double>((std::max)(8u, fog.self_shadow_resolution));
    const auto cam_world = upstream::camera_world_matrix(camera);
    const double x = static_cast<double>(cam_world[12]);
    const double y = static_cast<double>(cam_world[13]);
    const double z = static_cast<double>(cam_world[14]);
    const double a = std::round((x * rx + z * rz) / cell) * cell;
    const double b = std::round((x * ux + y * uy + z * uz) / cell) * cell;
    const double c = std::round((x * fx + y * fy + z * fz) / cell) * cell;

    space.fill(0.0f);
    space[0] = static_cast<float>(rx);
    space[2] = static_cast<float>(rz);
    space[3] = static_cast<float>(1.0 / width);
    space[4] = static_cast<float>(ux);
    space[5] = static_cast<float>(uy);
    space[6] = static_cast<float>(uz);
    space[8] = static_cast<float>(fx);
    space[9] = static_cast<float>(fy);
    space[10] = static_cast<float>(fz);
    space[12] = static_cast<float>(a * rx + b * ux + c * fx);
    space[13] = static_cast<float>(b * uy + c * fy);
    space[14] = static_cast<float>(a * rz + b * uz + c * fz);
    space[15] = static_cast<float>(fog.self_shadow_strength);
    return true;
}

inline std::uint32_t pack_fog_temporal_params(std::array<float, 32>& out,
                                              VolumetricFogTemporalCpuState& t,
                                              const VolumetricFogRecord& fog,
                                              const CameraRecord& camera,
                                              const VolumetricFogGrid& grid, bool reset) {
    const auto cam_world = upstream::camera_world_matrix(camera);
    const double cam_x = static_cast<double>(cam_world[12]);
    const double cam_y = static_cast<double>(cam_world[13]);
    const double cam_z = static_cast<double>(cam_world[14]);
    const double dx = cam_x - t.previous.camera_x;
    const double dy = cam_y - t.previous.camera_y;
    const double dz = cam_z - t.previous.camera_z;
    const bool camera_jump = t.history_valid && std::sqrt(dx * dx + dy * dy + dz * dz) >
                                                    (std::max)(1.0, grid.far_depth * 0.5);
    const bool source_changed =
        t.history_valid &&
        (t.previous_camera != &camera || t.previous_shadows_enabled != fog.shadows_enabled);
    if (!t.initialized) {
        t.initialized = true;
        t.history_valid = false;
        t.frame_index = fog.pre_render_frames;
    } else if (reset || camera_jump || source_changed) {
        t.history_valid = false;
        t.frame_index = 0;
    }
    t.previous_shadows_enabled = fog.shadows_enabled;
    t.previous_camera = &camera;

    out.fill(0.0f);
    for (std::size_t i = 0; i < 16; ++i)
        out[i] = t.previous.view_projection[i];
    out[16] = static_cast<float>(t.previous.near_depth);
    out[17] = static_cast<float>(t.previous.far_depth);
    out[18] = static_cast<float>(t.previous.camera_far);
    out[19] = t.previous.orthographic;
    out[20] = static_cast<float>(t.previous.width);
    out[21] = static_cast<float>(t.previous.height);
    out[22] = 0.0f;
    out[23] = 0.0f;
    out[24] = 0.0f;
    const double ramp =
        static_cast<double>(t.frame_index) / static_cast<double>(t.frame_index + 1u);
    out[25] = static_cast<float>((std::min)(fog.temporal_history_weight, ramp));
    out[26] = t.history_valid ? 1.0f : 0.0f;
    out[27] = 0.0f;
    if (fog.ray_distance_sampling) {
        out[28] = static_cast<float>(t.previous.camera_x);
        out[29] = static_cast<float>(t.previous.camera_y);
        out[30] = static_cast<float>(t.previous.camera_z);
        out[31] = 0.0f;
    }

    t.next = FogTemporalSnapshot{
        fog_view_projection(camera, grid),
        grid.near_depth,
        grid.far_depth,
        camera.far_plane,
        camera.orthographic ? 1.0f : 0.0f,
        grid.target_width,
        grid.target_height,
        cam_x,
        cam_y,
        cam_z,
    };

    t.phase_count = fog.ray_distance_sampling ? 7u : 8u;
    return t.frame_index % t.phase_count;
}

inline void advance_fog_temporal_state(VolumetricFogTemporalCpuState& t) {
    t.read_index = 1u - t.read_index;
    t.previous = t.next;
    t.history_valid = true;
    ++t.frame_index;
}

[[nodiscard]] inline std::uint32_t fog_reuse_frames(const VolumetricFogRecord& fog,
                                                    std::uint32_t phase_count) {
    if (!fog.temporal_reprojection)
        return 1u;
    const double weight = fog.temporal_history_weight;
    if (weight <= 0.0)
        return (std::numeric_limits<std::uint32_t>::max)();
    const double decay = std::ceil(std::log(1.0 / 256.0) / std::log(weight));
    const std::uint32_t decay_u = decay > 0.0 ? static_cast<std::uint32_t>(decay) : 1u;
    return (std::max)(phase_count, decay_u);
}

[[nodiscard]] inline int fog_volume_blend_mode_index(const std::string& mode) {
    if (mode == "multiply")
        return 1;
    if (mode == "overwrite")
        return 2;
    if (mode == "min")
        return 3;
    if (mode == "max")
        return 4;
    return 0; // additive
}

/** The camera as the volumes' bodies read it, its version advanced when its world matrix changed. */
inline bool advance_fog_volume_camera(upstream::FogVolumeCamera& held, const CameraRecord& camera,
                                      const VolumetricFogGrid& grid) {
    std::array<float, 16> world{};
    std::ranges::transform(upstream::camera_world_matrix(camera), world.begin(),
                           [](auto lane) { return static_cast<float>(lane); });
    const bool moved = held.identity != &camera || held.world != world;
    if (moved)
        ++held.world_version;
    held.identity = &camera;
    held.world = world;
    held.orthographic = camera.orthographic;
    held.view = upstream::build_camera_view_matrix(camera);
    held.view_projection = fog_view_projection(camera, grid);
    return moved;
}

/**
 * The `refresh` of the pin's `enableVolumetricFogVolumes`: packs the volumes in
 * view and answers whether the fog's history no longer holds.
 */
[[nodiscard]] inline bool pack_fog_volumes(FogVolumesCpuState& state, std::vector<float>& packed,
                                           const VolumetricFogRecord& fog, const Engine& engine,
                                           const CameraRecord& camera,
                                           const VolumetricFogGrid& grid) {
    constexpr std::uint32_t kVectorsPerVolume = 12;
    if (fog.density != 0.0 || fog.albedo.r != 1.0f || fog.albedo.g != 1.0f || fog.albedo.b != 1.0f)
        throw std::runtime_error("Fog volume mode requires legacy density zero and neutral albedo; "
                                 "set optical properties on FogVolume.");
    if (!std::isfinite(fog.max_density) || fog.max_density <= 0.0)
        throw js::NamedError("RangeError",
                             "Fog volume integration requires a positive finite maxDensity.");
    packed.assign(static_cast<std::size_t>(fog.volume_uniform_vectors) * 4u, 0.0f);
    bool reset = state.volumes.size() != fog.volumes.size();
    state.volumes.resize(fog.volumes.size());
    const bool camera_moved = advance_fog_volume_camera(state.camera, camera, grid);
    state.grid = grid;
    state.relevant = 0;
    double total_maximum = 0.0;
    std::optional<std::array<double, 3>> albedo;
    bool different_albedos = false;
    bool uniforms_changed = false;
    for (std::size_t index = 0; index < fog.volumes.size(); ++index) {
        const FogVolumeRecord& v = handle_at(engine.fog_volumes, fog.volumes[index]);
        FogVolumeHistory& held = state.volumes[index];
        const upstream::FogVolumeView view{v};
        upstream::validate_fog_volume(view);
        upstream::update_fog_volume_spatial(view, state.camera, held.spatial);
        const int blend = fog_volume_blend_mode_index(v.blend_mode);
        const std::array<double, 11> physical{
            v.density,
            v.max_density,
            v.edge_fade,
            v.height,
            v.height_falloff,
            view.albedo[0],
            view.albedo[1],
            view.albedo[2],
            static_cast<double>(blend),
            v.has_distance_fade ? v.distance_fade[0] : -1.0,
            v.has_distance_fade ? v.distance_fade[1] : -1.0,
        };
        const bool physical_changed = held.spatial.changed || held.physical != physical;
        held.physical = physical;
        // Additive media without density add nothing; other blend modes still act at zero.
        const bool enabled =
            v.enabled && v.visible && (blend != 0 || (v.density > 0.0 && v.max_density > 0.0));
        if (enabled) {
            total_maximum += v.max_density;
            different_albedos = different_albedos || (albedo && *albedo != view.albedo);
            if (!albedo)
                albedo = view.albedo;
        }
        const bool global = v.shape == "global";
        const bool active =
            enabled &&
            (global || upstream::project_fog_volume(held.spatial, state.camera, grid,
                                                    fog.ray_distance_sampling, fog.max_distance));
        reset = reset || physical_changed || active != held.active ||
                (active && camera_moved && (v.space == "camera" || fog.anisotropy != 0.0));
        held.active = active;
        if (!active)
            continue;

        const std::span<float> block{
            packed.data() +
                static_cast<std::size_t>(1u + state.relevant++ * kVectorsPerVolume) * 4u,
            kVectorsPerVolume * 4u};
        const upstream::FogVolumeSpatial& spatial = held.spatial;
        for (std::size_t row = 0; row < 3; ++row)
            for (std::size_t col = 0; col < 4; ++col)
                block[row * 4 + col] = spatial.inverse[col * 4 + row];
        block[12] = static_cast<float>(v.density);
        block[13] = static_cast<float>(v.max_density);
        block[14] = static_cast<float>(v.edge_fade);
        block[15] = v.shape == "box"         ? 0.0f
                    : v.shape == "ellipsoid" ? 1.0f
                    : v.shape == "custom"    ? 2.0f
                                             : 3.0f;
        for (std::size_t i = 0; i < 3; ++i) {
            block[16 + i] = static_cast<float>(view.albedo[i]);
            block[20 + i] = static_cast<float>((spatial.local[i] + spatial.local[i + 3]) / 2.0);
            block[24 + i] = static_cast<float>((spatial.local[i + 3] - spatial.local[i]) / 2.0);
        }
        block[19] = static_cast<float>(v.height);
        block[23] = static_cast<float>(v.height_falloff);
        block[27] = static_cast<float>(v.density_source_id);
        block[28] = static_cast<float>(global ? 0.0 : spatial.min_x);
        block[29] = static_cast<float>(global ? 0.0 : spatial.min_y);
        block[30] = static_cast<float>(global ? grid.width : spatial.max_x);
        block[31] = static_cast<float>(global ? grid.height : spatial.max_y);
        block[32] = static_cast<float>(v.density_uniform_offset);
        block[33] = static_cast<float>(global ? 0.0 : spatial.min_z);
        block[34] = static_cast<float>(global ? grid.depth : spatial.max_z);
        if (v.mask_slot > 0) {
            // Mask tiling and offset scroll like density-source uniforms: history blends.
            for (std::size_t i = 0; i < 3; ++i) {
                uniforms_changed = uniforms_changed || held.mask[i] != view.mask_tiling[i] ||
                                   held.mask[i + 3] != view.mask_offset[i];
                held.mask[i] = view.mask_tiling[i];
                held.mask[i + 3] = view.mask_offset[i];
                block[36 + i] = static_cast<float>(view.mask_tiling[i]);
                block[40 + i] = static_cast<float>(view.mask_offset[i]);
            }
            block[39] = static_cast<float>(v.mask_slot);
        }
        if (v.has_distance_fade) {
            block[44] = static_cast<float>(v.distance_fade[0]);
            block[45] = static_cast<float>(v.distance_fade[1]);
            block[46] = 1.0f;
        }
        block[47] = static_cast<float>(blend);
        if (v.density_uniform_float_count > 0 && v.density_write_uniforms) {
            std::vector<float> uniforms(v.density_uniform_float_count,
                                        std::numeric_limits<float>::quiet_NaN());
            v.density_write_uniforms(uniforms.data(), uniforms.size());
            if (!std::ranges::all_of(uniforms, [](float value) { return std::isfinite(value); }))
                throw js::NamedError(
                    "RangeError",
                    "Fog volume density uniforms must be completely filled with finite values.");
            uniforms_changed = uniforms_changed || held.uniforms != uniforms;
            std::ranges::copy(uniforms, packed.begin() + v.density_uniform_offset * 4);
            held.uniforms = std::move(uniforms);
        }
    }
    if (!std::isfinite(total_maximum) || total_maximum > fog.max_density * (1.0 + 1e-12))
        throw js::NamedError("RangeError",
                             "Enabled fog volume maxima exceed fog.maxDensity; increase the "
                             "integration's explicit safety ceiling.");
    packed[0] = static_cast<float>(state.relevant);
    // Distance fades measure from the integration camera.
    std::copy_n(state.camera.world.begin() + 12, 3, packed.begin() + 1);
    return reset || (uniforms_changed && different_albedos);
}

/** This frame's volumes, packed once a frame, and what the fog then has to integrate. */
[[nodiscard]] inline FogTransferMode advance_fog_volumes(VolumetricFogCpuState& cpu,
                                                         const VolumetricFogRecord& fog,
                                                         const Engine& engine,
                                                         const CameraRecord& camera,
                                                         const VolumetricFogGrid& grid) {
    if (!fog.volumes_enabled)
        return FogTransferMode::medium;
    const bool ready = std::exchange(cpu.volumes.packed_ahead, false) &&
                       cpu.volumes.camera.identity == &camera && cpu.volumes.grid == grid;
    if (!ready && pack_fog_volumes(cpu.volumes, cpu.volumes_data, fog, engine, camera, grid))
        cpu.temporal_reset = true;
    return cpu.volumes.relevant > 0     ? FogTransferMode::medium
           : fog.emission_field_enabled ? FogTransferMode::emission
                                        : FogTransferMode::none;
}

/** The strength opaque surfaces attenuate the sun by this frame: none before a map, or without a medium. */
[[nodiscard]] inline float fog_self_shadow_surface_strength(VolumetricFogCpuState& cpu,
                                                            const VolumetricFogRecord& fog,
                                                            const Engine& engine) {
    if (!cpu.self_shadow_surface_ready || !fog.enabled || fog.disposed ||
        fog.self_shadow_strength == 0.0)
        return 0.0f;
    if (fog.volumes_enabled && cpu.volumes.grid) {
        // The frame that marched the map packed the volumes through this camera and target.
        const auto& camera = *static_cast<const CameraRecord*>(cpu.volumes.camera.identity);
        const VolumetricFogGrid grid = make_volumetric_fog_grid(
            fog, camera, cpu.volumes.grid->target_width, cpu.volumes.grid->target_height);
        const FogTransferMode mode = advance_fog_volumes(cpu, fog, engine, camera, grid);
        cpu.volumes.packed_ahead = true;
        if (mode != FogTransferMode::medium)
            return 0.0f;
    }
    return static_cast<float>(fog.self_shadow_strength);
}

/** A frame the fog composites nothing: its history is dropped and dust has no volume to read. */
inline void interrupt_volumetric_fog(VolumetricFogCpuState& cpu) {
    cpu.temporal_reset = true;
    cpu.transfers = false;
}

/** What the volume holds that no uniform of it shows: the redraws of each shadow map, by generator, and the cookies' versions. */
struct VolumetricFogFrameInputs {
    std::span<const std::uint64_t> shadow_revisions{};
    std::uint64_t cookie_data = 0;
    std::uint64_t cookie_structure = 0;
};

struct VolumetricFogFramePrep {
    FogTransferMode transfer_mode = FogTransferMode::medium;
    /** The fog composites this frame. */
    bool composites = true;
    /** The medium is injected, before the volume is integrated. */
    [[nodiscard]] bool injects() const noexcept { return transfer_mode == FogTransferMode::medium; }
    std::optional<ShadowGeneratorHandle> sun_shadow{};
    bool reset = false;
    /** The selected lights' block differs from the one uploaded. */
    bool lights_upload = false;
    bool params_changed = false;
    bool lighting_changed = false;
    bool clustered_changed = false;
    bool density_uniforms_changed = false;
    bool env_sh_changed = false;
    bool shadow_controls_changed = false;
    bool color_field_changed = false;
    bool emission_field_changed = false;
    bool volumes_changed = false;
    bool run_volume = false;
};

template <class UploadMask>
inline bool sync_volumetric_fog_volume_masks(VolumetricFogCpuState& cpu,
                                             const VolumetricFogRecord& fog, const Engine& engine,
                                             UploadMask&& upload_mask) {
    if (!fog.volumes_enabled || fog.volume_mask_count == 0)
        return false;
    if (cpu.uploaded_volume_mask_ids.size() < fog.volume_mask_count) {
        cpu.uploaded_volume_mask_ids.resize(fog.volume_mask_count, 0);
    }
    bool uploaded_any = false;
    for (const FogVolumeHandle vh : fog.volumes) {
        if (vh.value >= engine.fog_volumes.size())
            continue;
        const FogVolumeRecord& vr = engine.fog_volumes[vh.value];
        if (vr.mask_slot == 0 || vr.mask_slot > fog.volume_mask_count || !vr.density_mask_texture) {
            continue;
        }
        const std::size_t idx = vr.mask_slot - 1u;
        if (cpu.uploaded_volume_mask_ids[idx] != vr.density_mask_texture->identity) {
            upload_mask(idx, *vr.density_mask_texture);
            cpu.uploaded_volume_mask_ids[idx] = vr.density_mask_texture->identity;
            uploaded_any = true;
        }
    }
    return uploaded_any;
}

/** Whether the scene's clustered lights, or the scale the fog reads them at, moved since the last frame. */
[[nodiscard]] inline bool advance_fog_clustered_lights(VolumetricFogLightHistory& history,
                                                       const VolumetricFogRecord& fog,
                                                       const Engine& engine, const Scene& scene) {
    const auto* const container =
        handle_find(engine.clustered_light_containers, scene.clustered_lights);
    if (!container)
        return false;
    const double scale = fog.clustered_radiance_scale;
    bool changed = false;
    if (history.cluster_version != container->version) {
        std::vector<double> clusters;
        clusters.reserve((container->point_lights.size() + container->spot_lights.size()) * 12u);
        const auto append = [&](const ClusteredLight& light) {
            // A light that adds nothing holds nothing.
            const double on = light.range > 0.0 && light.intensity > 0.0 ? 1.0 : 0.0;
            for (std::size_t lane = 0; lane < 3; ++lane)
                clusters.push_back(on * light.position[lane]);
            clusters.push_back(on * light.range);
            for (std::size_t lane = 0; lane < 3; ++lane)
                clusters.push_back(on * light.diffuse[lane]);
            clusters.push_back(on * light.intensity);
            for (std::size_t lane = 0; lane < 3; ++lane)
                clusters.push_back(on * light.direction[lane]);
            clusters.push_back(on * light.angle);
        };
        std::for_each(container->point_lights.begin(), container->point_lights.end(), append);
        std::for_each(container->spot_lights.begin(), container->spot_lights.end(), append);
        changed = scale > 0.0 && clusters != history.clusters;
        history.clusters = std::move(clusters);
        history.cluster_version = container->version;
    }
    changed = changed || history.cluster_scale != scale;
    history.cluster_scale = scale;
    return changed;
}

struct VolumetricFogLightChange {
    /** The volume has to be injected again. */
    bool changed = false;
    /** Its history was lit otherwise, and is dropped. */
    bool restart = false;
};

/** The pin's `beginFrame` of the fog's light set, packing the block the injection reads. */
[[nodiscard]] inline VolumetricFogLightChange
advance_fog_lights(VolumetricFogLightHistory& history, std::vector<float>& data,
                   const VolumetricFogRecord& fog, const Engine& engine, const Scene& scene,
                   const CameraRecord& camera, double radiance_scale,
                   const VolumetricFogFrameInputs& inputs) {
    const std::vector<VolumetricFogLightEntry> sources = fog_light_sources(fog, engine);
    pack_fog_light_sources(history.sources, sources, engine, scene);
    const std::vector<double>& raw = history.sources;
    const bool phase_free = fog.phase_free();
    bool restart =
        fog.clustered_lights_enabled && advance_fog_clustered_lights(history, fog, engine, scene);

    // Moving or recoloured cookies inject again but keep the history; added,
    // removed or copied ones restart it.
    const bool cookies_moved = history.cookie_data != inputs.cookie_data;
    restart = restart || history.cookie_structure != inputs.cookie_structure;
    history.cookie_data = inputs.cookie_data;
    history.cookie_structure = inputs.cookie_structure;

    data.assign(4u + (std::max)(std::size_t{16}, raw.size()), 0.0f);
    data[0] = fog.shadows_enabled ? 1.0f : 0.0f;
    for (std::size_t i = 0; i < raw.size(); ++i) {
        const std::size_t lane = i % 16u;
        // Phase-free history holds no direction: the phase is applied at integration.
        const bool blends = phase_free && lane >= 8 && lane <= 10;
        restart =
            restart || (!blends && (history.raw.size() != raw.size() || history.raw[i] != raw[i]));
        data[i + 4u] =
            static_cast<float>(raw[i] * (fog_light_radiance_lane(lane) ? radiance_scale : 1.0));
    }
    history.raw = raw;

    const std::array<double, 10> medium{
        fog.anisotropy,         fog.density,           fog.height,   fog.height_falloff,
        fog.albedo.r,           fog.albedo.g,          fog.albedo.b, fog.ambient_radiance.r,
        fog.ambient_radiance.g, fog.ambient_radiance.b};
    restart = restart || history.medium != medium;
    history.medium = medium;

    std::vector<std::uint64_t> revisions(sources.size(), 0u);
    for (std::size_t i = 0; i < sources.size(); ++i) {
        const LightRecord* const light = handle_find(engine.lights, sources[i].light);
        const bool lit =
            raw[i * 16u + 4u] > 0.0 || raw[i * 16u + 5u] > 0.0 || raw[i * 16u + 6u] > 0.0;
        if (light && lit && sources[i].shadows && fog.shadows_enabled &&
            light->shadow_generator.value < inputs.shadow_revisions.size())
            revisions[i] = inputs.shadow_revisions[light->shadow_generator.value];
    }
    restart = restart || history.shadow_revisions != revisions;
    history.shadow_revisions = std::move(revisions);

    const auto world = upstream::camera_world_matrix(camera);
    const std::array<double, 3> position{world[12], world[13], world[14]};
    if (!phase_free && fog.anisotropy != 0.0) {
        const std::optional<std::array<double, 3>> forward =
            camera.orthographic
                ? std::optional{std::array<double, 3>{world[8], world[9], world[10]}}
                : std::nullopt;
        restart = restart || history.orthographic_forward != forward || history.camera != position;
        history.orthographic_forward = forward;
    }
    history.camera = position;
    return {restart || cookies_moved, restart};
}

template <class UploadMask>
[[nodiscard]] inline VolumetricFogFramePrep
prepare_volumetric_fog_frame(VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog,
                             const Engine& engine, const Scene& scene, const CameraRecord& camera,
                             const VolumetricFogGrid& grid, const VolumetricFogFrameInputs& inputs,
                             UploadMask&& upload_mask) {
    VolumetricFogFramePrep prep{};
    prep.transfer_mode = advance_fog_volumes(cpu, fog, engine, camera, grid);
    if (prep.transfer_mode == FogTransferMode::none && !fog.far_field_enabled) {
        prep.composites = false;
        interrupt_volumetric_fog(cpu);
        return prep;
    }
    cpu.transfers = prep.transfer_mode != FogTransferMode::none;
    const double radiance_scale = compute_volumetric_fog_radiance_scale(fog, engine, scene, grid);
    if (fog.temporal_reprojection && radiance_scale > cpu.radiance_scale) {
        cpu.temporal_reset = true;
    }
    if (prep.injects() && fog.uses_selected_lights()) {
        const VolumetricFogLightChange lights =
            advance_fog_lights(cpu.lights, cpu.selected_lights_data, fog, engine, scene, camera,
                               radiance_scale, inputs);
        prep.lighting_changed = lights.changed;
        cpu.temporal_reset = cpu.temporal_reset || lights.restart;
    }
    prep.reset = prep.injects() && cpu.temporal_reset;
    cpu.temporal_reset = !prep.injects();

    if (fog.sun && fog.sun->value < engine.lights.size()) {
        const LightRecord& sun = engine.lights[fog.sun->value];
        if (sun.shadow_generator.value != invalid_handle &&
            sun.shadow_generator.value < engine.shadow_generators.size()) {
            prep.sun_shadow = sun.shadow_generator;
        }
    }

    const bool first_frame = !cpu.params_initialized;
    const double previous_radiance_scale =
        (first_frame && fog.pre_render_frames > 0u) ? radiance_scale : cpu.radiance_scale;
    pack_fog_params(cpu.params_data, fog, engine, scene, camera, grid, radiance_scale,
                    previous_radiance_scale, prep.sun_shadow.has_value(), prep.transfer_mode);
    cpu.radiance_scale = radiance_scale;

    prep.params_changed = !cpu.params_initialized;
    if (!prep.params_changed) {
        for (std::size_t i = 0; i < 56; ++i) {
            if (cpu.params_data[i] != cpu.uploaded_params[i]) {
                prep.params_changed = true;
                break;
            }
        }
    }

    const auto commit_block = [](const auto& data, auto& uploaded, bool& initialized) -> bool {
        if (!initialized || data != uploaded) {
            uploaded = data;
            initialized = true;
            return true;
        }
        return false;
    };

    const auto shadow_revision = [&](bool sampled) -> std::uint64_t {
        return sampled && prep.sun_shadow && prep.sun_shadow->value < inputs.shadow_revisions.size()
                   ? inputs.shadow_revisions[prep.sun_shadow->value]
                   : 0u;
    };
    const std::uint64_t sun_revision = shadow_revision(cpu.params_data[43] != 0.0f);
    const bool sun_shadow_changed = cpu.shadow_revision != sun_revision;
    cpu.shadow_revision = sun_revision;
    // The strength is applied at injection.
    const bool transport_changed = prep.injects() && fog.self_shadow_enabled &&
                                   cpu.self_shadow_strength != fog.self_shadow_strength;
    if (prep.injects() && fog.self_shadow_enabled)
        cpu.self_shadow_strength = fog.self_shadow_strength;

    if (prep.injects() && fog.uses_selected_lights()) {
        prep.lights_upload = commit_block(cpu.selected_lights_data, cpu.uploaded_selected_lights,
                                          cpu.selected_lights_initialized);
        prep.lighting_changed = prep.lighting_changed || prep.lights_upload;
    }
    if (fog.clustered_lights_enabled) {
        pack_fog_cluster_control(cpu.cluster_control_data, fog, camera, radiance_scale);
        prep.clustered_changed =
            commit_block(cpu.cluster_control_data, cpu.uploaded_cluster_control,
                         cpu.cluster_control_initialized);
    }
    if (!fog.volumes_enabled && fog.density_uniform_float_count > 0) {
        cpu.density_uniforms_data.assign(fog.density_uniform_float_count,
                                         std::numeric_limits<float>::quiet_NaN());
        if (fog.density_write_uniforms) {
            fog.density_write_uniforms(cpu.density_uniforms_data.data(),
                                       fog.density_uniform_float_count);
        }
        for (std::size_t i = 0; i < cpu.density_uniforms_data.size(); ++i)
            if (!std::isfinite(cpu.density_uniforms_data[i]))
                throw js::NamedError("RangeError", "Volumetric fog: densitySource uniform[" +
                                                       std::to_string(i) + "] must be finite.");
        prep.density_uniforms_changed =
            commit_block(cpu.density_uniforms_data, cpu.uploaded_density_uniforms,
                         cpu.density_uniforms_initialized);
    }
    if (fog.environment_ambient_enabled) {
        pack_fog_environment_sh(cpu.env_sh_data, fog, scene);
        prep.env_sh_changed =
            commit_block(cpu.env_sh_data, cpu.uploaded_env_sh, cpu.env_sh_initialized);
    }
    if (fog.shadow_controls_enabled) {
        pack_fog_shadow_controls(cpu.shadow_controls_data, fog, engine, scene, radiance_scale);
        bool dirty = !cpu.shadow_controls_initialized;
        bool history_changed = false;
        const bool phase_free = fog.phase_free();
        for (std::size_t i = 0; i < cpu.shadow_controls_data.size(); ++i) {
            if (!cpu.shadow_controls_initialized ||
                cpu.shadow_controls_data[i] != cpu.uploaded_shadow_controls[i]) {
                dirty = true;
                if (i == 1u || i == 2u || (i == 0u && !phase_free)) {
                    history_changed = true;
                }
            }
        }
        if (dirty) {
            cpu.uploaded_shadow_controls = cpu.shadow_controls_data;
            cpu.shadow_controls_initialized = true;
            prep.shadow_controls_changed = true;
        }
        const std::uint64_t revision = shadow_revision(cpu.shadow_controls_data[2] != 0.0f);
        if (cpu.shadow_controls_revision != revision) {
            cpu.shadow_controls_revision = revision;
            prep.lighting_changed = true;
            // Phase-free history blends the map's refreshes through reprojection.
            history_changed = history_changed || !phase_free;
        }
        prep.reset = prep.reset || (prep.injects() && history_changed);
    }
    if (fog.color_field_enabled && fog.color_field_uniform_float_count > 0) {
        cpu.color_field_data.assign(fog.color_field_uniform_float_count, 0.0f);
        if (fog.color_field_write_uniforms) {
            fog.color_field_write_uniforms(cpu.color_field_data.data(),
                                           fog.color_field_uniform_float_count);
        }
        prep.color_field_changed = commit_block(cpu.color_field_data, cpu.uploaded_color_field,
                                                cpu.color_field_initialized);
    }
    if (fog.emission_field_enabled && fog.emission_field_uniform_float_count > 0) {
        cpu.emission_field_data.assign(fog.emission_field_uniform_float_count, 0.0f);
        if (fog.emission_field_write_uniforms) {
            fog.emission_field_write_uniforms(cpu.emission_field_data.data(),
                                              fog.emission_field_uniform_float_count);
        }
        prep.emission_field_changed = commit_block(
            cpu.emission_field_data, cpu.uploaded_emission_field, cpu.emission_field_initialized);
    }
    if (prep.injects() && fog.volumes_enabled) {
        prep.volumes_changed =
            commit_block(cpu.volumes_data, cpu.uploaded_volumes, cpu.volumes_initialized);
        if (sync_volumetric_fog_volume_masks(cpu, fog, engine, upload_mask)) {
            prep.volumes_changed = true;
        }
    }

    // Without a medium the volume holds the emission alone.
    const bool medium_changed =
        prep.injects() &&
        (prep.lighting_changed || prep.clustered_changed || prep.density_uniforms_changed ||
         prep.env_sh_changed || prep.shadow_controls_changed || prep.color_field_changed ||
         prep.volumes_changed || prep.reset || transport_changed);
    const bool changed =
        prep.params_changed || prep.emission_field_changed || medium_changed || sun_shadow_changed;
    cpu.stable_frames = first_frame ? (radiance_scale != 1.0 ? 0u : fog.pre_render_frames)
                                    : (changed ? 0u : cpu.stable_frames + 1u);
    const std::uint32_t phase_count = fog.ray_distance_sampling ? 7u : 8u;
    prep.run_volume =
        prep.transfer_mode != FogTransferMode::none &&
        (changed || (prep.injects() && cpu.stable_frames < fog_reuse_frames(fog, phase_count)));
    return prep;
}

/**
 * The parameters a frame that keeps the volume uploads, from this float on: the
 * analytic suffix alone, or all of them where nothing local is integrated.
 */
[[nodiscard]] inline std::optional<std::size_t>
fog_kept_volume_upload(VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog,
                       const VolumetricFogFramePrep& prep) {
    if (!fog.far_field_enabled)
        return std::nullopt;
    const bool local = prep.transfer_mode != FogTransferMode::none;
    const std::size_t begin = !local && prep.params_changed ? 0u : 56u;
    const auto packed = std::span{cpu.params_data}.subspan(begin);
    const auto uploaded = std::span{cpu.uploaded_params}.subspan(begin);
    if (cpu.params_initialized && std::ranges::equal(packed, uploaded))
        return std::nullopt;
    std::ranges::copy(packed, uploaded.begin());
    cpu.params_initialized = true;
    return begin;
}

struct VolumetricFogSelfShadowPrep {
    bool active = false;
    bool mapping_changed = false;
    bool buffer_changed = false;
};

[[nodiscard]] inline VolumetricFogSelfShadowPrep
prepare_volumetric_fog_self_shadow(VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog,
                                   const Engine& engine, const CameraRecord& camera) {
    VolumetricFogSelfShadowPrep prep{};
    prep.active = pack_fog_self_shadow_space(cpu.self_shadow_space, fog, engine, camera);
    prep.mapping_changed = !cpu.self_shadow_initialized;
    if (!prep.mapping_changed) {
        for (std::size_t i = 0; i < 15; ++i) {
            if (cpu.self_shadow_space[i] != cpu.uploaded_self_shadow_space[i]) {
                prep.mapping_changed = true;
                break;
            }
        }
    }
    prep.buffer_changed =
        prep.mapping_changed || (cpu.self_shadow_space[15] != cpu.uploaded_self_shadow_space[15]);
    if (prep.buffer_changed) {
        cpu.uploaded_self_shadow_space = cpu.self_shadow_space;
        cpu.self_shadow_initialized = true;
    }
    return prep;
}

/** The fog `scene` composites; one switched off interrupts what its instance accumulated. */
template <class Instances>
[[nodiscard]] const VolumetricFogRecord*
composited_scene_fog(const Engine& engine, const Scene& scene, Instances& instances) {
    const VolumetricFogRecord* const fog =
        scene.volumetric_fog ? handle_find(engine.volumetric_fogs, *scene.volumetric_fog) : nullptr;
    if (!fog || (fog->enabled && !fog->disposed))
        return fog;
    if (scene.volumetric_fog->value < instances.size())
        interrupt_volumetric_fog(instances[scene.volumetric_fog->value].cpu);
    return nullptr;
}

/** Sizes a fog's volumes to `grid`, each made by `make(label)`: a new one holds no history. */
template <class Instance, class Make>
void size_fog_volumes(Instance& instance, const VolumetricFogRecord& fog,
                      const VolumetricFogGrid& grid, Make&& make) {
    if (fog.volumes_enabled && instance.volume_masks.size() < fog.volume_mask_count)
        instance.volume_masks.resize(fog.volume_mask_count);
    if (instance.injected.width == grid.width && instance.injected.height == grid.height &&
        instance.injected.depth == grid.depth)
        return;
    instance.injected = make("fog-injection");
    instance.integrated = make("fog-integrated");
    if (fog.temporal_reprojection) {
        instance.history_a = make("fog-temporal-a");
        instance.history_b = make("fog-temporal-b");
        instance.cpu.temporal.reset();
    }
    instance.cpu.temporal_reset = true;
    instance.cpu.params_initialized = false;
}

/** What a fog pass binds. The blocks this file packs come first (`fog_block`). */
enum class FogResource : std::uint8_t {
    params,
    volumes,
    density_uniforms,
    selected_lights,
    shadow_controls,
    cluster_control,
    self_shadow_space,
    temporal_params,
    color_field,
    environment_sh,
    emission_field,
    injected,
    integrated,
    /** `index` 0 or 1. */
    history,
    self_shadow_volume,
    volume_mask,
    volume_mask_sampler,
    linear_sampler,
    /** `index` is the generator's, for the three. */
    shadow_map,
    shadow_sampler,
    shadow_block,
    cluster_params,
    cluster_lights,
    cluster_cells,
    cluster_indices,
    cookie_block,
    cookie_atlas,
    cookie_sampler,
};

struct FogBinding {
    std::uint32_t group;
    std::uint32_t binding;
    FogResource resource;
    std::uint32_t index = 0;
    /** The pass writes the texture. */
    bool written = false;
};

/** The floats of a block this file packs; empty for any other resource. */
[[nodiscard]] inline std::span<const float>
fog_block(const VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog, FogResource resource) {
    switch (resource) {
    case FogResource::params:
        return cpu.params_data;
    case FogResource::volumes:
        return cpu.volumes_data;
    case FogResource::density_uniforms:
        return cpu.density_uniforms_data;
    case FogResource::selected_lights:
        return cpu.selected_lights_data;
    case FogResource::shadow_controls:
        return cpu.shadow_controls_data;
    case FogResource::cluster_control:
        return cpu.cluster_control_data;
    case FogResource::self_shadow_space:
        return cpu.self_shadow_space;
    case FogResource::temporal_params:
        return std::span{cpu.temporal_params}.first(fog.ray_distance_sampling ? 32u : 28u);
    case FogResource::color_field:
        return cpu.color_field_data;
    case FogResource::environment_sh:
        return cpu.env_sh_data;
    case FogResource::emission_field:
        return cpu.emission_field_data;
    default:
        return {};
    }
}

enum class FogPassKind : std::uint8_t { self_shadow, inject, temporal, integrate };

struct FogPass {
    FogPassKind kind;
    std::array<std::uint32_t, 3> workgroups;
    std::vector<FogBinding> bindings;
};

/** What the backend has of the optional resources the passes may read. */
struct FogPassResources {
    bool clustered = false;
    bool inject_cookies = false;
    bool integrate_cookies = false;
    std::uint32_t self_shadow_resolution = 0;
};

struct FogPassPlan {
    std::vector<FogPass> passes;
    bool self_shadow_space_changed = false;
    /** The surfaces' copy of the self-shadow space is stale once the passes ran. */
    bool self_shadow_surface_changed = false;
};

/** The density a pass evaluates: the volumes and their masks, or the source's own uniforms. */
inline void bind_fog_density(std::vector<FogBinding>& bindings, const VolumetricFogCpuState& cpu,
                             const VolumetricFogRecord& fog) {
    if (!fog.volumes_enabled) {
        if (!cpu.density_uniforms_data.empty())
            bindings.push_back({0, 2, FogResource::density_uniforms});
        return;
    }
    if (cpu.volumes_data.empty())
        return;
    bindings.push_back({0, 2, FogResource::volumes});
    if (fog.volume_mask_count > 0)
        bindings.push_back({0, 64, FogResource::volume_mask_sampler});
    for (std::uint32_t mask = 0; mask < fog.volume_mask_count; ++mask)
        bindings.push_back({0, 65u + mask, FogResource::volume_mask, mask});
}

/** A generator's map, sampler and block, at three consecutive bindings. */
inline void bind_fog_shadow(std::vector<FogBinding>& bindings, std::uint32_t group,
                            std::uint32_t first, ShadowGeneratorHandle generator) {
    bindings.push_back({group, first, FogResource::shadow_map, generator.value});
    bindings.push_back({group, first + 1u, FogResource::shadow_sampler, generator.value});
    bindings.push_back({group, first + 2u, FogResource::shadow_block, generator.value});
}

inline void bind_fog_self_shadow(std::vector<FogBinding>& bindings, std::uint32_t group) {
    bindings.push_back({group, 72, FogResource::self_shadow_volume});
    bindings.push_back({group, 73, FogResource::linear_sampler});
    bindings.push_back({group, 74, FogResource::self_shadow_space});
}

inline void bind_fog_cookies(std::vector<FogBinding>& bindings, std::uint32_t group) {
    bindings.push_back({group, 80, FogResource::cookie_block});
    bindings.push_back({group, 81, FogResource::cookie_atlas});
    bindings.push_back({group, 82, FogResource::cookie_sampler});
}

[[nodiscard]] inline std::vector<FogBinding>
fog_injection_bindings(const VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog,
                       [[maybe_unused]] const Engine& engine,
                       [[maybe_unused]] const VolumetricFogFramePrep& prep,
                       const FogPassResources& resources) {
    std::vector<FogBinding> bindings{{0, 0, FogResource::params},
                                     {0, 1, FogResource::injected, 0, true}};
    bind_fog_density(bindings, cpu, fog);
    std::uint32_t next = 3;
    if (fog.uses_selected_lights())
        bindings.push_back({0, next++, FogResource::selected_lights});
    if (fog.shadow_controls_enabled) {
        bindings.push_back({0, 4, FogResource::shadow_controls});
        next = 5;
    }
#if BBLITE_SHADOW_RECEIVERS
    if (fog.selected_lights_enabled) {
        for (const auto& entry : fog.selected_lights) {
            const LightRecord* const light =
                entry.shadows ? handle_find(engine.lights, entry.light) : nullptr;
            if (!light || !handle_find(engine.shadow_generators, light->shadow_generator))
                continue;
            bind_fog_shadow(bindings, 0, next, light->shadow_generator);
            next += 3u;
        }
    } else if (prep.sun_shadow) {
        bind_fog_shadow(bindings, 0, next, *prep.sun_shadow);
        next += 3u;
    }
#endif
    if (fog.clustered_lights_enabled && resources.clustered) {
        for (const FogResource resource :
             {FogResource::cluster_params, FogResource::cluster_lights, FogResource::cluster_cells,
              FogResource::cluster_indices, FogResource::cluster_control})
            bindings.push_back({0, next++, resource});
    }
    if (fog.self_shadow_enabled)
        bind_fog_self_shadow(bindings, 0);
    if (resources.inject_cookies)
        bind_fog_cookies(bindings, 0);
    return bindings;
}

[[nodiscard]] inline std::vector<FogBinding>
fog_integration_bindings(const VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog,
                         [[maybe_unused]] const VolumetricFogFramePrep& prep,
                         const FogPassResources& resources, const FogBinding& input) {
    std::vector<FogBinding> bindings{
        {0, 0, FogResource::params}, input, {0, 2, FogResource::integrated, 0, true}};
    std::uint32_t medium_group = 1;
    if (fog.shadow_controls_enabled) {
        medium_group = 2;
        bindings.push_back({1, 0, FogResource::shadow_controls});
#if BBLITE_SHADOW_RECEIVERS
        if (!fog.phase_free() && prep.sun_shadow)
            bind_fog_shadow(bindings, 1, 1, *prep.sun_shadow);
#endif
        if (fog.phase_free() && fog.self_shadow_enabled)
            bind_fog_self_shadow(bindings, 1);
        if (fog.phase_free() && resources.integrate_cookies)
            bind_fog_cookies(bindings, 1);
    }
    std::uint32_t next = 0;
    for (const VolumetricFogMediumTermKind term : fog.medium_term_order) {
        const FogResource resource =
            term == VolumetricFogMediumTermKind::color_field      ? FogResource::color_field
            : term == VolumetricFogMediumTermKind::emission_field ? FogResource::emission_field
                                                                  : FogResource::environment_sh;
        if (!fog_block(cpu, fog, resource).empty())
            bindings.push_back({medium_group, next++, resource});
    }
    return bindings;
}

/**
 * The compute passes that rebuild the volume this frame, in their order, with the blocks they
 * read packed. The backend uploads the blocks and encodes the passes.
 */
[[nodiscard]] inline FogPassPlan
plan_volumetric_fog_passes(VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog,
                           const Engine& engine, const CameraRecord& camera,
                           const VolumetricFogGrid& grid, const VolumetricFogFramePrep& prep,
                           const FogPassResources& resources) {
    FogPassPlan plan;
    const std::uint32_t columns = (grid.width + 7u) / 8u;
    const std::uint32_t rows = (grid.height + 7u) / 8u;
    FogBinding input{0, 1, FogResource::injected};
    if (prep.injects()) {
        if (fog.temporal_reprojection)
            cpu.params_data[35] = static_cast<float>(pack_fog_temporal_params(
                cpu.temporal_params, cpu.temporal, fog, camera, grid, prep.reset));
        if (fog.self_shadow_enabled) {
            const VolumetricFogSelfShadowPrep shadow =
                prepare_volumetric_fog_self_shadow(cpu, fog, engine, camera);
            plan.self_shadow_space_changed = shadow.buffer_changed;
            if (shadow.active) {
                const std::uint32_t side = (resources.self_shadow_resolution + 7u) / 8u;
                FogPass march{FogPassKind::self_shadow, {side, side, 1u}, {}};
                march.bindings.push_back({0, 0, FogResource::params});
                bind_fog_density(march.bindings, cpu, fog);
                march.bindings.push_back({0, 73, FogResource::self_shadow_volume, 0, true});
                march.bindings.push_back({0, 74, FogResource::self_shadow_space});
                plan.passes.push_back(std::move(march));
                plan.self_shadow_surface_changed =
                    fog.self_shadow_surfaces && shadow.mapping_changed;
            }
        }
        plan.passes.push_back({FogPassKind::inject,
                               {columns, rows, grid.depth},
                               fog_injection_bindings(cpu, fog, engine, prep, resources)});
        if (fog.temporal_reprojection) {
            const std::uint32_t read = cpu.temporal.read_index;
            const std::uint32_t write = 1u - read;
            plan.passes.push_back({FogPassKind::temporal,
                                   {columns, rows, grid.depth},
                                   {{0, 0, FogResource::params},
                                    {0, 1, FogResource::injected},
                                    {0, 2, FogResource::history, read},
                                    {0, 3, FogResource::history, write, true},
                                    {0, 4, FogResource::linear_sampler},
                                    {0, 5, FogResource::temporal_params}}});
            advance_fog_temporal_state(cpu.temporal);
            input = {0, 1, FogResource::history, write};
        }
    }
    plan.passes.push_back({FogPassKind::integrate,
                           {columns, rows, 1u},
                           fog_integration_bindings(cpu, fog, prep, resources, input)});
    cpu.uploaded_params = cpu.params_data;
    cpu.params_initialized = true;
    return plan;
}

/**
 * How many floats of the self-shadow space the surfaces' copy takes: all of it once, then all
 * but the strength, which eases on its own (`fog_self_shadow_surface_strength`).
 */
[[nodiscard]] inline std::size_t publish_fog_self_shadow_surface(VolumetricFogCpuState& cpu) {
    if (std::exchange(cpu.self_shadow_surface_ready, true))
        return 15;
    cpu.self_shadow_surface_strength = cpu.self_shadow_space[15];
    return 16;
}

inline constexpr std::uint32_t kFogDustMaxMotes = 16777216u;
inline constexpr std::uint32_t kFogDustRow = 65536u;
inline constexpr std::uint32_t kFogDustCapacityStep = 65536u;

/** The motes the visible buffer holds for `count`: whole steps, up to what one storage binding reaches. */
[[nodiscard]] inline std::uint32_t fog_dust_capacity(std::uint32_t count, const Engine& engine) {
    constexpr double kBytesPerMote = 16.0;
    const GpuSupportedLimits limits = gpu_required_limits(engine.options.required_limits);
    const double limit = std::floor(
        (std::min)(limits.max_storage_buffer_binding_size, limits.max_buffer_size) / kBytesPerMote);
    const double steps = std::ceil(static_cast<double>(count) / kFogDustCapacityStep);
    return static_cast<std::uint32_t>((std::min)(steps * kFogDustCapacityStep, limit));
}

/** Drops what the backend holds of the disposed fogs, and of the dust that is retired or reads one. */
template <class Instances, class DustInstances>
inline void release_disposed_volumetric_fogs(Instances& instances, DustInstances& dust_instances,
                                             const Engine& engine) {
    const auto live = [&](VolumetricFogHandle handle) {
        const VolumetricFogRecord* const fog = handle_find(engine.volumetric_fogs, handle);
        return fog && !fog->disposed;
    };
    for (std::size_t index = 0; index < instances.size(); ++index) {
        auto& instance = instances[index];
        if (instance.program_id != invalid_handle &&
            !live(VolumetricFogHandle{static_cast<std::uint32_t>(index)}))
            instance = {};
    }
    std::erase_if(dust_instances, [&](const auto& entry) {
        const FrameTaskRecord* const task =
            handle_find(engine.frame_tasks, TaskHandle{entry.first});
        return !task || task->disposed || task->slot_retired ||
               task->kind != FrameTaskKind::volumetric_fog_dust ||
               !live(task->volumetric_fog_dust.fog);
    });
}

struct VolumetricFogDustCpuState {
    std::array<double, 3> drift_offset{0.0, 0.0, 0.0};
    std::array<float, 16> uniforms{};
};

struct VolumetricFogDustPrep {
    bool active = false;
    std::uint32_t count = 0;
    std::uint32_t groups_x = 0;
    std::uint32_t groups_y = 0;
};

[[nodiscard]] inline VolumetricFogDustPrep
prepare_volumetric_fog_dust(VolumetricFogDustCpuState& cpu, VolumetricFogDustTaskOptions& dust,
                            double delta_ms, std::uint32_t target_width,
                            std::uint32_t target_height) {
    VolumetricFogDustPrep prep{};
    const double dt = (std::min)((std::max)(delta_ms, 0.0), 100.0) * 0.001 * dust.time_scale;
    const double box = 2.0 * dust.radius;
    dust.time += dt;
    if (box > 0.0) {
        const std::array<double, 3> drift{dust.drift.x, dust.drift.y, dust.drift.z};
        for (std::size_t axis = 0; axis < 3; ++axis) {
            double offset = std::fmod(cpu.drift_offset[axis] + drift[axis] * dt, box);
            if (offset < 0.0)
                offset += box;
            cpu.drift_offset[axis] = offset;
        }
    }
    const std::uint32_t count =
        dust.count > 0.0
            ? (std::min)(kFogDustMaxMotes, static_cast<std::uint32_t>(std::floor(dust.count)))
            : 0u;
    if (count == 0u || dust.intensity <= 0.0 || target_width == 0u || target_height == 0u) {
        return prep;
    }
    cpu.uniforms.fill(0.0f);
    cpu.uniforms[0] = static_cast<float>(cpu.drift_offset[0]);
    cpu.uniforms[1] = static_cast<float>(cpu.drift_offset[1]);
    cpu.uniforms[2] = static_cast<float>(cpu.drift_offset[2]);
    cpu.uniforms[3] = static_cast<float>(dust.time);
    cpu.uniforms[4] = static_cast<float>(dust.radius);
    cpu.uniforms[5] = static_cast<float>(dust.size);
    cpu.uniforms[6] = static_cast<float>(dust.intensity);
    cpu.uniforms[7] = static_cast<float>(dust.twinkle);
    cpu.uniforms[8] = static_cast<float>(dust.turbulence);
    std::memcpy(&cpu.uniforms[12], &count, sizeof(std::uint32_t));
    cpu.uniforms[14] = 1.0f / static_cast<float>(target_width);
    cpu.uniforms[15] = 1.0f / static_cast<float>(target_height);

    const std::uint32_t groups = (count + 63u) / 64u;
    const std::uint32_t row_groups = kFogDustRow / 64u;
    prep.active = true;
    prep.count = count;
    prep.groups_x = (std::min)(groups, row_groups);
    prep.groups_y = (groups + row_groups - 1u) / row_groups;
    return prep;
}

} // namespace bbl::pal
