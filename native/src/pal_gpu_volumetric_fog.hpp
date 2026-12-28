// Backend-neutral volumetric fog grid, radiance scaling, uniform packing,
// temporal reprojection state, self-shadow space snapping, and environment SH
// convolution — mirrored directly from Babylon Lite's `src/volumetric-fog/*.ts`.
#pragma once

#include <bblite/features/light_cookies.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#if BBLITE_LIGHT_COOKIES
#include "pal_gpu_light_cookie.hpp"
#endif

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <optional>
#include <span>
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

[[nodiscard]] inline std::array<float, 16> multiply_fog_mat4(const std::array<float, 16>& a,
                                                             const std::array<float, 16>& b) {
    std::array<float, 16> out{};
    for (std::size_t col = 0; col < 4; ++col) {
        for (std::size_t row = 0; row < 4; ++row) {
            out[col * 4 + row] = a[0 * 4 + row] * b[col * 4 + 0] + a[1 * 4 + row] * b[col * 4 + 1] +
                                 a[2 * 4 + row] * b[col * 4 + 2] + a[3 * 4 + row] * b[col * 4 + 3];
        }
    }
    return out;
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

[[nodiscard]] inline VolumetricFogGrid make_volumetric_fog_grid(const VolumetricFogRecord& fog,
                                                                const CameraRecord& camera,
                                                                std::uint32_t target_width,
                                                                std::uint32_t target_height) {
    VolumetricFogGrid grid{};
    grid.target_width = (std::max)(1u, target_width);
    grid.target_height = (std::max)(1u, target_height);
    grid.tile_size = (std::max)(1u, static_cast<std::uint32_t>(std::round(fog.tile_size)));
    grid.width = (grid.target_width + grid.tile_size - 1u) / grid.tile_size;
    grid.height = (grid.target_height + grid.tile_size - 1u) / grid.tile_size;
    grid.depth = (std::max)(1u, static_cast<std::uint32_t>(std::round(fog.depth_slices)));
    grid.near_depth = camera.near_plane;
    grid.far_depth = volumetric_fog_far_depth(fog, camera, grid.target_width, grid.target_height);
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
    VolumetricFogTemporalCpuState temporal{};
    std::vector<float> volumes_data;
    std::vector<float> uploaded_volumes;
    bool volumes_initialized = false;
    std::vector<std::uint64_t> uploaded_volume_mask_ids;
};

inline void pack_fog_params(std::array<float, 68>& data, const VolumetricFogRecord& fog,
                            const Engine& engine, const Scene& scene, const CameraRecord& camera,
                            const VolumetricFogGrid& grid, double radiance_scale,
                            double previous_radiance_scale, bool has_direct_shadow) {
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
    data[43] = (!uses_lighting_ext && has_direct_shadow && fog.shadows_enabled && data[39] > 0.0f &&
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
    data[54] = 0.0f; // transferMode = 0 (active local transfer)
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
    entry.shadows =
        !fog.shadow_controls_enabled && sun->shadow_generator.value != invalid_handle;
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
        t.history_valid && (t.previous_shadows_enabled != fog.shadows_enabled);
    if (!t.initialized) {
        t.initialized = true;
        t.history_valid = false;
        t.frame_index = fog.pre_render_frames;
    } else if (reset || camera_jump || source_changed) {
        t.history_valid = false;
        t.frame_index = 0;
    }
    t.previous_shadows_enabled = fog.shadows_enabled;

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

    const double aspect = upstream::effective_aspect_ratio(
        camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height));
    const std::array<float, 16> proj = upstream::build_scene_projection(camera, aspect);
    const std::array<float, 16> view = upstream::build_camera_view_matrix(camera);
    t.next = FogTemporalSnapshot{
        multiply_fog_mat4(proj, view),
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

[[nodiscard]] inline double view_depth_to_volume_slice(const VolumetricFogRecord& fog,
                                                       const VolumetricFogGrid& grid,
                                                       double view_depth) {
    const double clamped = (std::min)(grid.far_depth, (std::max)(grid.near_depth, view_depth));
    const double norm = (clamped - grid.near_depth) / (grid.far_depth - grid.near_depth);
    switch (fog.depth_mapping_kind) {
    case VolumetricFogDepthMappingKind::linear:
        return norm * static_cast<double>(grid.depth);
    case VolumetricFogDepthMappingKind::log:
        if (fog.depth_mapping_offset > 0.0) {
            const double base = grid.near_depth + fog.depth_mapping_offset;
            return (std::log1p((clamped - grid.near_depth) / base) /
                    std::log1p((grid.far_depth - grid.near_depth) / base)) *
                   static_cast<double>(grid.depth);
        }
        return (std::log(clamped / grid.near_depth) / std::log(grid.far_depth / grid.near_depth)) *
               static_cast<double>(grid.depth);
    case VolumetricFogDepthMappingKind::power:
    default:
        return std::pow(norm, 1.0 / fog.depth_mapping_exponent) * static_cast<double>(grid.depth);
    }
}

[[nodiscard]] inline bool invert_affine_mat4(const std::array<float, 16>& m,
                                             std::array<float, 16>& inv) {
    const double a00 = m[0], a01 = m[4], a02 = m[8];
    const double a10 = m[1], a11 = m[5], a12 = m[9];
    const double a20 = m[2], a21 = m[6], a22 = m[10];
    const double c00 = a11 * a22 - a12 * a21;
    const double c01 = -(a10 * a22 - a12 * a20);
    const double c02 = a10 * a21 - a11 * a20;
    const double det = a00 * c00 + a01 * c01 + a02 * c02;
    if (std::abs(det) < 1e-10)
        return false;
    const double idet = 1.0 / det;
    const double i00 = c00 * idet;
    const double i01 = -(a01 * a22 - a02 * a21) * idet;
    const double i02 = (a01 * a12 - a02 * a11) * idet;
    const double i10 = c01 * idet;
    const double i11 = (a00 * a22 - a02 * a20) * idet;
    const double i12 = -(a00 * a12 - a02 * a10) * idet;
    const double i20 = c02 * idet;
    const double i21 = -(a00 * a21 - a01 * a20) * idet;
    const double i22 = (a00 * a11 - a01 * a10) * idet;
    const double tx = m[12], ty = m[13], tz = m[14];
    inv[0] = static_cast<float>(i00);
    inv[1] = static_cast<float>(i10);
    inv[2] = static_cast<float>(i20);
    inv[3] = 0.0f;
    inv[4] = static_cast<float>(i01);
    inv[5] = static_cast<float>(i11);
    inv[6] = static_cast<float>(i21);
    inv[7] = 0.0f;
    inv[8] = static_cast<float>(i02);
    inv[9] = static_cast<float>(i12);
    inv[10] = static_cast<float>(i22);
    inv[11] = 0.0f;
    inv[12] = static_cast<float>(-(i00 * tx + i01 * ty + i02 * tz));
    inv[13] = static_cast<float>(-(i10 * tx + i11 * ty + i12 * tz));
    inv[14] = static_cast<float>(-(i20 * tx + i21 * ty + i22 * tz));
    inv[15] = 1.0f;
    return true;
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

inline void pack_fog_volumes(std::vector<float>& packed, const VolumetricFogRecord& fog,
                             const Engine& engine, const CameraRecord& camera,
                             const VolumetricFogGrid& grid) {
    constexpr std::uint32_t kVectorsPerVolume = 12;
    const std::uint32_t vectors =
        (std::max)(fog.volume_uniform_vectors,
                   1u + static_cast<std::uint32_t>(fog.volumes.size()) * kVectorsPerVolume);
    packed.assign(static_cast<std::size_t>(vectors) * 4u, 0.0f);

    const auto cam_world_d = upstream::camera_world_matrix(camera);
    std::array<float, 16> cam_world{};
    for (std::size_t i = 0; i < 16; ++i)
        cam_world[i] = static_cast<float>(cam_world_d[i]);
    const double aspect = upstream::effective_aspect_ratio(
        camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height));
    const std::array<float, 16> proj = upstream::build_scene_projection(camera, aspect);
    const std::array<float, 16> view = upstream::build_camera_view_matrix(camera);
    const std::array<float, 16> vp = multiply_fog_mat4(proj, view);

    std::uint32_t relevant = 0;
    for (const FogVolumeHandle vh : fog.volumes) {
        if (vh.value >= engine.fog_volumes.size())
            continue;
        const FogVolumeRecord& v = engine.fog_volumes[vh.value];
        const int blend_idx = fog_volume_blend_mode_index(v.blend_mode);
        const bool enabled =
            v.enabled && v.visible && (blend_idx != 0 || (v.density > 0.0 && v.max_density > 0.0));
        if (!enabled)
            continue;

        std::array<double, 6> local{};
        if (v.shape == "custom" && v.has_bounds) {
            local = {v.bounds_min.x, v.bounds_min.y, v.bounds_min.z,
                     v.bounds_max.x, v.bounds_max.y, v.bounds_max.z};
        } else {
            local = {-0.5 * v.size.x, -0.5 * v.size.y, -0.5 * v.size.z,
                     0.5 * v.size.x,  0.5 * v.size.y,  0.5 * v.size.z};
        }

        const std::array<float, 16> vol_local = upstream::trs_matrix(v);
        std::array<float, 16> world =
            (v.space == "camera") ? multiply_fog_mat4(cam_world, vol_local) : vol_local;
        std::array<float, 16> inv{};
        if (!invert_affine_mat4(world, inv))
            continue;

        std::array<double, 6> bounds{};
        for (int row = 0; row < 3; ++row) {
            double center = world[12 + row];
            double extent = 0.0;
            for (int col = 0; col < 3; ++col) {
                const double m = world[col * 4 + row];
                center += m * (local[col] + local[col + 3]) * 0.5;
                extent += std::abs(m) * (local[col + 3] - local[col]) * 0.5;
            }
            bounds[row] = center - extent;
            bounds[row + 3] = center + extent;
        }

        const bool is_global = (v.shape == "global");
        std::uint32_t min_x = 0, min_y = 0, max_x = grid.width, max_y = grid.height;
        std::uint32_t min_z = 0, max_z = grid.depth;
        if (!is_global) {
            int planes = 63;
            double ndc_min_x = std::numeric_limits<double>::infinity();
            double ndc_min_y = std::numeric_limits<double>::infinity();
            double ndc_max_x = -std::numeric_limits<double>::infinity();
            double ndc_max_y = -std::numeric_limits<double>::infinity();
            double near_d = std::numeric_limits<double>::infinity();
            double far_d = -std::numeric_limits<double>::infinity();
            bool full_screen = false;
            const bool radial = fog.ray_distance_sampling && !camera.orthographic;
            for (int corner = 0; corner < 8; ++corner) {
                const double x = bounds[(corner & 1) ? 3 : 0];
                const double y = bounds[(corner & 2) ? 4 : 1];
                const double z = bounds[(corner & 4) ? 5 : 2];
                const double cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
                const double cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
                const double cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
                const double cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
                const double eps = 1e-5 * (std::max)(1.0, std::abs(cw));
                if (cx >= -cw - eps)
                    planes &= ~1;
                if (cx <= cw + eps)
                    planes &= ~2;
                if (cy >= -cw - eps)
                    planes &= ~4;
                if (cy <= cw + eps)
                    planes &= ~8;
                if (cz >= -eps)
                    planes &= ~16;
                if (cz <= cw + eps)
                    planes &= ~32;
                if (cw <= 1e-5) {
                    full_screen = true;
                } else {
                    ndc_min_x = (std::min)(ndc_min_x, cx / cw);
                    ndc_max_x = (std::max)(ndc_max_x, cx / cw);
                    ndc_min_y = (std::min)(ndc_min_y, cy / cw);
                    ndc_max_y = (std::max)(ndc_max_y, cy / cw);
                }
                const double depth =
                    radial ? std::hypot(x - cam_world[12], y - cam_world[13], z - cam_world[14])
                           : view[2] * x + view[6] * y + view[10] * z + view[14];
                near_d = (std::min)(near_d, depth);
                far_d = (std::max)(far_d, depth);
            }
            if (planes != 0)
                continue;
            if (radial) {
                double d2 = 0.0;
                for (int i = 0; i < 3; ++i) {
                    const double d = (std::max)({bounds[i] - cam_world[12 + i], 0.0,
                                                 cam_world[12 + i] - bounds[i + 3]});
                    d2 += d * d;
                }
                near_d = std::sqrt(d2);
            }
            if (near_d > grid.far_depth + 1e-5 || far_d < grid.near_depth - 1e-5 ||
                near_d > fog.max_distance + 1e-5) {
                continue;
            }
            const auto clamp_u = [](double val, std::uint32_t hi) -> std::uint32_t {
                if (val <= 0.0)
                    return 0u;
                const auto u = static_cast<std::uint32_t>(val);
                return (std::min)(u, hi);
            };
            min_x = full_screen ? 0u
                                : clamp_u(std::floor((ndc_min_x + 1.0) * 0.5 * grid.target_width /
                                                     grid.tile_size) -
                                              1.0,
                                          grid.width);
            max_x = full_screen ? grid.width
                                : clamp_u(std::ceil((ndc_max_x + 1.0) * 0.5 * grid.target_width /
                                                    grid.tile_size) +
                                              1.0,
                                          grid.width);
            min_y = full_screen ? 0u
                                : clamp_u(std::floor((1.0 - ndc_max_y) * 0.5 * grid.target_height /
                                                     grid.tile_size) -
                                              1.0,
                                          grid.height);
            max_y = full_screen ? grid.height
                                : clamp_u(std::ceil((1.0 - ndc_min_y) * 0.5 * grid.target_height /
                                                    grid.tile_size) +
                                              1.0,
                                          grid.height);
            min_z = clamp_u(std::floor(view_depth_to_volume_slice(fog, grid, near_d)) - 1.0,
                            grid.depth);
            max_z =
                clamp_u(std::ceil(view_depth_to_volume_slice(fog, grid, far_d)) + 1.0, grid.depth);
        }

        const std::size_t start =
            static_cast<std::size_t>(1u + relevant++ * kVectorsPerVolume) * 4u;
        for (int row = 0; row < 3; ++row) {
            for (int col = 0; col < 4; ++col) {
                packed[start + row * 4 + col] = inv[col * 4 + row];
            }
        }
        packed[start + 12] = static_cast<float>(v.density);
        packed[start + 13] = static_cast<float>(v.max_density);
        packed[start + 14] = static_cast<float>(v.edge_fade);
        packed[start + 15] = v.shape == "box"         ? 0.0f
                             : v.shape == "ellipsoid" ? 1.0f
                             : v.shape == "custom"    ? 2.0f
                                                      : 3.0f;
        packed[start + 16] = v.albedo.r;
        packed[start + 17] = v.albedo.g;
        packed[start + 18] = v.albedo.b;
        packed[start + 19] = static_cast<float>(v.height);
        for (int i = 0; i < 3; ++i) {
            packed[start + 20 + i] = static_cast<float>((local[i] + local[i + 3]) * 0.5);
            packed[start + 24 + i] = static_cast<float>((local[i + 3] - local[i]) * 0.5);
        }
        packed[start + 23] = static_cast<float>(v.height_falloff);
        packed[start + 27] = static_cast<float>(v.density_source_id);
        packed[start + 28] = static_cast<float>(min_x);
        packed[start + 29] = static_cast<float>(min_y);
        packed[start + 30] = static_cast<float>(max_x);
        packed[start + 31] = static_cast<float>(max_y);
        packed[start + 32] = static_cast<float>(v.density_uniform_offset);
        packed[start + 33] = static_cast<float>(min_z);
        packed[start + 34] = static_cast<float>(max_z);
        if (v.mask_slot > 0) {
            packed[start + 36] = v.density_mask_tiling.x;
            packed[start + 37] = v.density_mask_tiling.y;
            packed[start + 38] = v.density_mask_tiling.z;
            packed[start + 39] = static_cast<float>(v.mask_slot);
            packed[start + 40] = v.density_mask_offset.x;
            packed[start + 41] = v.density_mask_offset.y;
            packed[start + 42] = v.density_mask_offset.z;
        }
        packed[start + 44] = v.has_distance_fade ? static_cast<float>(v.distance_fade[0]) : 0.0f;
        packed[start + 45] = v.has_distance_fade ? static_cast<float>(v.distance_fade[1]) : 0.0f;
        packed[start + 46] = v.has_distance_fade ? 1.0f : 0.0f;
        packed[start + 47] = static_cast<float>(blend_idx);
        if (v.density_uniform_float_count > 0 && v.density_write_uniforms) {
            const std::size_t base = static_cast<std::size_t>(v.density_uniform_offset) * 4u;
            if (base + v.density_uniform_float_count <= packed.size()) {
                v.density_write_uniforms(&packed[base], v.density_uniform_float_count);
            }
        }
    }

    packed[0] = static_cast<float>(relevant);
    packed[1] = cam_world[12];
    packed[2] = cam_world[13];
    packed[3] = cam_world[14];
}

/** What the volume holds that no uniform of it shows: the redraws of each shadow map, by generator, and the cookies' versions. */
struct VolumetricFogFrameInputs {
    std::span<const std::uint64_t> shadow_revisions{};
    std::uint64_t cookie_data = 0;
    std::uint64_t cookie_structure = 0;
};

struct VolumetricFogFramePrep {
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
    bool restart = fog.clustered_lights_enabled &&
                   advance_fog_clustered_lights(history, fog, engine, scene);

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
        restart = restart ||
                  (!blends && (history.raw.size() != raw.size() || history.raw[i] != raw[i]));
        data[i + 4u] =
            static_cast<float>(raw[i] * (fog_light_radiance_lane(lane) ? radiance_scale : 1.0));
    }
    history.raw = raw;

    const std::array<double, 10> medium{
        fog.anisotropy,         fog.density,  fog.height,
        fog.height_falloff,     fog.albedo.r, fog.albedo.g,
        fog.albedo.b,           fog.ambient_radiance.r,
        fog.ambient_radiance.g, fog.ambient_radiance.b};
    restart = restart || history.medium != medium;
    history.medium = medium;

    std::vector<std::uint64_t> revisions(sources.size(), 0u);
    for (std::size_t i = 0; i < sources.size(); ++i) {
        const LightRecord* const light = handle_find(engine.lights, sources[i].light);
        const bool lit = raw[i * 16u + 4u] > 0.0 || raw[i * 16u + 5u] > 0.0 ||
                         raw[i * 16u + 6u] > 0.0;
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
    const double radiance_scale = compute_volumetric_fog_radiance_scale(fog, engine, scene, grid);
    if (fog.temporal_reprojection && radiance_scale > cpu.radiance_scale) {
        cpu.temporal_reset = true;
    }
    if (fog.uses_selected_lights()) {
        const VolumetricFogLightChange lights =
            advance_fog_lights(cpu.lights, cpu.selected_lights_data, fog, engine, scene, camera,
                               radiance_scale, inputs);
        prep.lighting_changed = lights.changed;
        cpu.temporal_reset = cpu.temporal_reset || lights.restart;
    }
    prep.reset = cpu.temporal_reset;
    cpu.temporal_reset = false;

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
                    previous_radiance_scale, prep.sun_shadow.has_value());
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
    const bool transport_changed =
        fog.self_shadow_enabled && cpu.self_shadow_strength != fog.self_shadow_strength;
    if (fog.self_shadow_enabled)
        cpu.self_shadow_strength = fog.self_shadow_strength;

    if (fog.uses_selected_lights()) {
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
        cpu.density_uniforms_data.assign(fog.density_uniform_float_count, 0.0f);
        if (fog.density_write_uniforms) {
            fog.density_write_uniforms(cpu.density_uniforms_data.data(),
                                       fog.density_uniform_float_count);
        }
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
        prep.reset = prep.reset || history_changed;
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
    if (fog.volumes_enabled) {
        pack_fog_volumes(cpu.volumes_data, fog, engine, camera, grid);
        prep.volumes_changed =
            commit_block(cpu.volumes_data, cpu.uploaded_volumes, cpu.volumes_initialized);
        if (sync_volumetric_fog_volume_masks(cpu, fog, engine, upload_mask)) {
            prep.volumes_changed = true;
        }
    }

    const bool changed = prep.params_changed || prep.lighting_changed || prep.clustered_changed ||
                         prep.density_uniforms_changed || prep.env_sh_changed ||
                         prep.shadow_controls_changed || prep.color_field_changed ||
                         prep.emission_field_changed || prep.volumes_changed || prep.reset ||
                         sun_shadow_changed || transport_changed;
    cpu.stable_frames = first_frame ? (radiance_scale != 1.0 ? 0u : fog.pre_render_frames)
                                    : (changed ? 0u : cpu.stable_frames + 1u);
    const std::uint32_t phase_count = fog.ray_distance_sampling ? 7u : 8u;
    prep.run_volume = changed || cpu.stable_frames < fog_reuse_frames(fog, phase_count);
    return prep;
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

inline constexpr std::uint32_t kFogDustMaxMotes = 16777216u;
inline constexpr std::uint32_t kFogDustRow = 65536u;
inline constexpr std::uint32_t kFogDustCapacityStep = 65536u;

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
