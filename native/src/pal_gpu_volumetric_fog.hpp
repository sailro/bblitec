// The volumetric fog's frame, once for both backends: the grid, the volumes and
// the plan of the compute passes. What a frame checks and the blocks it packs
// are the pin's own bodies (`fog_frame.hpp`, `fog_volume.hpp`), called in the
// order of its `executeFogPhase`.
#pragma once

#include <bblite/features/light_cookies.hpp>
#include <bblite/gpu.hpp>
#include <bblite/js_error.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/fog_frame.hpp>
#include <bblite/upstream/fog_volume.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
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
#include <iostream>
#include <limits>
#include <memory>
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
    double tile_size = 16.0;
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

/** The pin's `getViewProjectionMatrix` for the fog's own target, from the camera's view matrix. */
[[nodiscard]] inline std::array<float, 16> fog_view_projection(const CameraRecord& camera,
                                                               const std::array<float, 16>& view,
                                                               const VolumetricFogGrid& grid) {
    const double aspect = upstream::effective_aspect_ratio(
        camera, static_cast<double>(grid.target_width), static_cast<double>(grid.target_height));
    return upstream::matrix_product(upstream::build_scene_projection(camera, aspect), view);
}

/** The composite's blend: the scattered light over the scene dimmed by the transmittance. */
inline constexpr BlendFactors fog_composite_blend{BlendFactor::one, BlendFactor::src_alpha,
                                                  BlendFactor::zero, BlendFactor::one};

/** The froxels `tile_size` and `depth_slices` divide a target into, before a camera slices them. */
[[nodiscard]] inline VolumetricFogGrid
volumetric_fog_grid_extent(const VolumetricFogRecord& fog, double tile_size, double depth_slices,
                           std::uint32_t target_width, std::uint32_t target_height) {
    upstream::validate_fog_grid(tile_size, depth_slices);
    VolumetricFogGrid grid{};
    grid.target_width = (std::max)(1u, target_width);
    grid.target_height = (std::max)(1u, target_height);
    grid.tile_size = tile_size;
    grid.width = static_cast<std::uint32_t>(std::ceil(grid.target_width / tile_size));
    grid.height = static_cast<std::uint32_t>(std::ceil(grid.target_height / tile_size));
    constexpr double kMostSlices = (std::numeric_limits<std::uint32_t>::max)();
    grid.depth = static_cast<std::uint32_t>((std::min)(depth_slices, kMostSlices));
    grid.depth_mapping_kind = fog.depth_mapping_kind;
    grid.depth_mapping_offset = fog.depth_mapping_offset;
    grid.depth_mapping_exponent = fog.depth_mapping_exponent;
    return grid;
}

/** The grid a fog's volumes are made for, refused where the pin refuses its size. */
[[nodiscard]] inline VolumetricFogGrid
make_volumetric_fog_grid(const Engine& engine, const VolumetricFogRecord& fog, double tile_size,
                         double depth_slices, std::uint32_t target_width,
                         std::uint32_t target_height) {
    const VolumetricFogGrid grid =
        volumetric_fog_grid_extent(fog, tile_size, depth_slices, target_width, target_height);
    const GpuSupportedLimits limits = gpu_required_limits(engine.options.required_limits);
    upstream::validate_fog_grid_size(fog, grid, limits.max_buffer_size,
                                     limits.max_compute_workgroups_per_dimension);
    return grid;
}

/** The grid to make a fog's volumes for ahead of its first frame, none where that frame refuses it. */
[[nodiscard]] inline std::optional<VolumetricFogGrid>
expected_volumetric_fog_grid(const Engine& engine, const VolumetricFogRecord& fog,
                             std::uint32_t target_width, std::uint32_t target_height) {
    try {
        return make_volumetric_fog_grid(engine, fog, fog.tile_size, fog.depth_slices, target_width,
                                        target_height);
    } catch (const js::NamedError&) {
        return std::nullopt;
    }
}

/** `grid` over the depths the frame's camera and fog give it. */
[[nodiscard]] inline VolumetricFogGrid fog_view_grid(const upstream::FogFrame& frame,
                                                     VolumetricFogGrid grid) {
    grid.near_depth = frame.camera.near_plane;
    grid.far_depth = upstream::fog_far_depth(frame);
    return grid;
}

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
    /** What the generated bodies hold between frames. */
    upstream::FogFrameState frame{};
    upstream::FogParams params{};
    upstream::FogTemporal temporal{};
    FogVolumesCpuState volumes{};
    std::vector<float> volumes_data;
    std::vector<std::uint64_t> uploaded_volume_mask_ids;
    /** The grid the volumes are made for, none before the first frame. */
    std::optional<VolumetricFogGrid> grid{};
    /** A `tileSize` and `depthSlices` whose volumes could not be made. */
    std::optional<std::array<double, 2>> refused_grid{};
    /** The sun's map the injection samples by itself, as the first frame found it. */
    ShadowGeneratorHandle prepared_shadow{};
    double shadow_revision = 0.0;
    double stable_frames = 0.0;
    /** The last frame composited an integrated volume, which dust reads. */
    bool transfers = false;
    bool self_shadow_surface_ready = false;
    float self_shadow_surface_strength = -1.0f;
};

/** The pin's `FogTransferMode`: what the integrated volume holds beside the analytic far field. */
enum class FogTransferMode : std::uint8_t { medium = 0, none = 1, emission = 2 };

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
    held.view_projection = fog_view_projection(camera, held.view, grid);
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
    if (fog.density != 0.0 || fog.albedo.r != 1.0 || fog.albedo.g != 1.0 || fog.albedo.b != 1.0)
        throw std::runtime_error("#1195");
    if (!std::isfinite(fog.max_density) || fog.max_density <= 0.0)
        throw js::NamedError("RangeError",
                             "Fog volume integration requires a positive finite maxDensity.");
    upstream::validate_fog_grid_depths(grid.near_depth, grid.far_depth);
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
        if (v.density_callbacks.validate)
            v.density_callbacks.validate();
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
        if (v.density_uniform_float_count > 0 && v.density_callbacks.write_uniforms) {
            const std::span<float> uniforms = std::span{packed}.subspan(
                v.density_uniform_offset * std::size_t{4}, v.density_uniform_float_count);
            std::ranges::fill(uniforms, std::numeric_limits<float>::quiet_NaN());
            v.density_callbacks.write_uniforms(uniforms.data(), uniforms.size());
            if (!std::ranges::all_of(uniforms, [](float value) { return std::isfinite(value); }))
                throw js::NamedError(
                    "RangeError",
                    "Fog volume density uniforms must be completely filled with finite values.");
            uniforms_changed = uniforms_changed || !std::ranges::equal(held.uniforms, uniforms);
            held.uniforms.assign(uniforms.begin(), uniforms.end());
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

/** What the fog integrates this frame: its volumes, packed once a frame, or its density source, may hold nothing. */
[[nodiscard]] inline FogTransferMode fog_transfer_mode(VolumetricFogCpuState& cpu,
                                                       const upstream::FogFrame& frame,
                                                       const VolumetricFogGrid& grid) {
    const VolumetricFogRecord& fog = frame.fog;
    bool empty = false;
    if (fog.volumes_enabled) {
        const bool ready = std::exchange(cpu.volumes.packed_ahead, false) &&
                           cpu.volumes.camera.identity == &frame.camera && cpu.volumes.grid == grid;
        if (!ready &&
            pack_fog_volumes(cpu.volumes, cpu.volumes_data, fog, frame.engine, frame.camera, grid))
            cpu.frame.temporal_reset = true;
        empty = cpu.volumes.relevant == 0;
    } else if (fog.density_callbacks.is_empty) {
        empty = fog.density_callbacks.is_empty();
    }
    return !empty                       ? FogTransferMode::medium
           : fog.emission_field_enabled ? FogTransferMode::emission
                                        : FogTransferMode::none;
}

/** The strength opaque surfaces attenuate the sun by this frame: none before a map, or without a medium. */
[[nodiscard]] inline float fog_self_shadow_surface_strength(VolumetricFogCpuState& cpu,
                                                            const VolumetricFogRecord& fog,
                                                            const Engine& engine,
                                                            const Scene& scene) {
    if (!cpu.self_shadow_surface_ready || !fog.enabled || fog.disposed ||
        fog.self_shadow_strength == 0.0)
        return 0.0f;
    if (fog.volumes_enabled && cpu.volumes.grid) {
        // The frame that marched the map packed the volumes through this camera and target.
        const auto& camera = *static_cast<const CameraRecord*>(cpu.volumes.camera.identity);
        upstream::FogFrame frame(engine, *scene.state, fog, camera, cpu.volumes.grid->target_width,
                                 cpu.volumes.grid->target_height);
        frame.prepared = true;
        const FogTransferMode mode =
            fog_transfer_mode(cpu, frame, fog_view_grid(frame, *cpu.volumes.grid));
        cpu.volumes.packed_ahead = true;
        if (mode != FogTransferMode::medium)
            return 0.0f;
    } else if (fog.density_callbacks.is_empty && fog.density_callbacks.is_empty()) {
        return 0.0f;
    }
    return static_cast<float>(fog.self_shadow_strength);
}

/** A frame the fog composites nothing: its history is dropped and dust has no volume to read. */
inline void interrupt_volumetric_fog(VolumetricFogCpuState& cpu) {
    cpu.frame.temporal_reset = true;
    cpu.transfers = false;
}

/** What the volume holds that no uniform of it shows: the redraws of each shadow map, by generator, and the cookies' versions. */
struct VolumetricFogFrameInputs {
    std::span<const std::uint64_t> shadow_revisions{};
    std::uint64_t cookie_data = 0;
    std::uint64_t cookie_structure = 0;
};

/** What the backend holding `state` lights the fog of `scene` with. */
template <class State>
[[nodiscard]] VolumetricFogFrameInputs volumetric_fog_frame_inputs(State& state,
                                                                   const Scene& scene) {
    VolumetricFogFrameInputs inputs{state.shadow_refresh.revisions};
#if BBLITE_LIGHT_COOKIES
    const LightCookieVersions cookies = light_cookie_versions(state, scene);
    inputs.cookie_data = cookies.data;
    inputs.cookie_structure = cookies.structure;
#else
    static_cast<void>(scene);
#endif
    return inputs;
}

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

/** The fog `scene` composites; one switched off interrupts what its instance accumulated. */
template <class Instances>
[[nodiscard]] const VolumetricFogRecord*
composited_scene_fog(const Engine& engine, const Scene& scene, Instances& instances) {
    const auto handle = scene.volumetric_fog;
    if (!handle)
        return nullptr;
    const VolumetricFogRecord* const fog = handle_find(engine.volumetric_fogs, *handle);
    if (!fog || (fog->enabled && !fog->disposed))
        return fog;
    if (handle->value < instances.size())
        interrupt_volumetric_fog(instances[handle->value].cpu);
    return nullptr;
}

/** Makes a fog's volumes for `grid`, each by `make(label)`; the instance keeps its own where one fails. */
template <class Instance, class Make>
void size_fog_volumes(Instance& instance, const VolumetricFogRecord& fog,
                      const VolumetricFogGrid& grid, Make&& make) {
    if (fog.volumes_enabled && instance.volume_masks.size() < fog.volume_mask_count)
        instance.volume_masks.resize(fog.volume_mask_count);
    if (instance.injected.width == grid.width && instance.injected.height == grid.height &&
        instance.injected.depth == grid.depth)
        return;
    auto injected = make("fog-injection");
    auto integrated = make("fog-integrated");
    if (fog.temporal_reprojection) {
        auto history = make("fog-temporal-a");
        instance.history_b = make("fog-temporal-b");
        instance.history_a = std::move(history);
    }
    instance.injected = std::move(injected);
    instance.integrated = std::move(integrated);
}

/** What a fog pass binds. The packed blocks come first (`fog_block`). */
enum class FogResource : std::uint8_t {
    params,
    /** The volumes of a fog that has some, else the uniforms of its density source. */
    density,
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

/** The floats of a packed block; empty for any other resource. */
[[nodiscard]] inline std::span<const float>
fog_block(const VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog, FogResource resource) {
    switch (resource) {
    case FogResource::params:
        return cpu.params.data;
    case FogResource::density:
        return cpu.frame.density.data;
    case FogResource::selected_lights:
        return cpu.frame.lights.data;
    case FogResource::shadow_controls:
        return fog.shadow_controls_enabled ? std::span<const float>{cpu.frame.shadow_controls.data}
                                           : std::span<const float>{};
    case FogResource::cluster_control:
        return fog.clustered_lights_enabled ? std::span<const float>{cpu.frame.clusters.data}
                                            : std::span<const float>{};
    case FogResource::self_shadow_space:
        return cpu.frame.self_shadow.space;
    case FogResource::temporal_params:
        return std::span{cpu.temporal.data}.first(fog.ray_distance_sampling ? 32u : 28u);
    case FogResource::color_field:
        return cpu.frame.color_field.data;
    case FogResource::environment_sh:
        return cpu.frame.environment.data;
    case FogResource::emission_field:
        return cpu.frame.emission_field.data;
    default:
        return {};
    }
}

/** A block uploaded where a frame packed another content in it. */
struct FogUploadedBlock {
    FogResource resource;
    bool dirty;
};
[[nodiscard]] inline std::array<FogUploadedBlock, 7>
fog_uploaded_blocks(const upstream::FogFrameState& state) {
    return {{{FogResource::density, state.density.dirty},
             {FogResource::selected_lights, state.lights.dirty},
             {FogResource::shadow_controls, state.shadow_controls.dirty},
             {FogResource::cluster_control, state.clusters.dirty},
             {FogResource::color_field, state.color_field.dirty},
             {FogResource::environment_sh, state.environment.dirty},
             {FogResource::emission_field, state.emission_field.dirty}}};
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

struct VolumetricFogFramePrep {
    FogTransferMode transfer_mode = FogTransferMode::medium;
    /** The fog composites this frame. */
    bool composites = true;
    /** The medium is injected, before the volume is integrated. */
    [[nodiscard]] bool injects() const noexcept { return transfer_mode == FogTransferMode::medium; }
    /** The history is dropped. */
    bool reset = false;
    bool lighting_changed = false;
    /** The compute passes that rebuild the volume, in their order: none keep it. */
    std::vector<FogPass> passes;
    /** The first float of the parameters a frame that keeps the volume uploads, if any changed. */
    std::optional<std::size_t> params_upload{};
    /** The surfaces' copy of the self-shadow space is stale once the passes ran. */
    bool self_shadow_surface_changed = false;
};

/** The density a pass evaluates, and the masks of the volumes. */
inline void bind_fog_density(std::vector<FogBinding>& bindings, const VolumetricFogCpuState& cpu,
                             const VolumetricFogRecord& fog) {
    if (!cpu.frame.density.data.empty())
        bindings.push_back({0, 2, FogResource::density});
    if (!fog.volumes_enabled)
        return;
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
                       const FogPassResources& resources) {
    std::vector<FogBinding> bindings{{0, 0, FogResource::params},
                                     {0, 1, FogResource::injected, 0, true}};
    bind_fog_density(bindings, cpu, fog);
    std::uint32_t next = 3;
    if (fog.lighting_installed)
        bindings.push_back({0, next++, FogResource::selected_lights});
    if (fog.shadow_controls_enabled)
        bindings.push_back({0, next++, FogResource::shadow_controls});
#if BBLITE_SHADOW_RECEIVERS
    const auto shadow = [&](ShadowGeneratorHandle generator) {
        bind_fog_shadow(bindings, 0, next, generator);
        next += 3u;
    };
    for (const VolumetricFogLightEntry& entry : fog.selected_lights)
        if (entry.shadows)
            shadow(entry.shadow);
    if (fog.shadow_controls_enabled)
        shadow(fog.shadow_controls_generator);
    else if (cpu.prepared_shadow.value != invalid_handle)
        shadow(cpu.prepared_shadow);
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
                         const FogPassResources& resources, const FogBinding& input) {
    std::vector<FogBinding> bindings{
        {0, 0, FogResource::params}, input, {0, 2, FogResource::integrated, 0, true}};
    std::uint32_t medium_group = 1;
    if (fog.shadow_controls_enabled) {
        medium_group = 2;
        bindings.push_back({1, 0, FogResource::shadow_controls});
#if BBLITE_SHADOW_RECEIVERS
        if (!fog.phase_free())
            bind_fog_shadow(bindings, 1, 1, fog.shadow_controls_generator);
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

/** The passes that rebuild the volume, with the blocks they read packed. */
inline void plan_volumetric_fog_passes(VolumetricFogCpuState& cpu, const upstream::FogFrame& frame,
                                       const VolumetricFogGrid& grid, VolumetricFogFramePrep& prep,
                                       bool reset_history, const FogPassResources& resources) {
    const VolumetricFogRecord& fog = frame.fog;
    const std::uint32_t columns = (grid.width + 7u) / 8u;
    const std::uint32_t rows = (grid.height + 7u) / 8u;
    FogBinding input{0, 1, FogResource::injected};
    if (prep.injects() && fog.temporal_reprojection)
        cpu.params.data[35] = static_cast<float>(
            upstream::begin_fog_temporal(frame, grid, reset_history, cpu.temporal));
    cpu.params.uploaded = cpu.params.data;
    if (prep.injects()) {
        if (fog.self_shadow_enabled) {
            upstream::FogSelfShadow& shadow = cpu.frame.self_shadow;
            upstream::pack_fog_self_shadow(frame, shadow);
            if (shadow.marched) {
                const std::uint32_t side = (resources.self_shadow_resolution + 7u) / 8u;
                FogPass march{FogPassKind::self_shadow, {side, side, 1u}, {}};
                march.bindings.push_back({0, 0, FogResource::params});
                bind_fog_density(march.bindings, cpu, fog);
                march.bindings.push_back({0, 73, FogResource::self_shadow_volume, 0, true});
                march.bindings.push_back({0, 74, FogResource::self_shadow_space});
                prep.passes.push_back(std::move(march));
                prep.self_shadow_surface_changed =
                    fog.self_shadow_surfaces && shadow.mapping_changed;
            }
        }
        prep.passes.push_back({FogPassKind::inject,
                               {columns, rows, grid.depth},
                               fog_injection_bindings(cpu, fog, resources)});
        if (fog.temporal_reprojection) {
            const std::uint32_t read = static_cast<std::uint32_t>(cpu.temporal.read_index);
            const std::uint32_t write = 1u - read;
            prep.passes.push_back({FogPassKind::temporal,
                                   {columns, rows, grid.depth},
                                   {{0, 0, FogResource::params},
                                    {0, 1, FogResource::injected},
                                    {0, 2, FogResource::history, read},
                                    {0, 3, FogResource::history, write, true},
                                    {0, 4, FogResource::linear_sampler},
                                    {0, 5, FogResource::temporal_params}}});
            upstream::advance_fog_temporal(cpu.temporal);
            input = {0, 1, FogResource::history, write};
        }
    }
    prep.passes.push_back({FogPassKind::integrate,
                           {columns, rows, 1u},
                           fog_integration_bindings(cpu, fog, resources, input)});
}

/**
 * The parameters a frame that keeps the volume uploads, from this float on: the
 * analytic suffix alone, or all of them where nothing local is integrated.
 */
[[nodiscard]] inline std::optional<std::size_t>
fog_kept_volume_upload(upstream::FogParams& params, bool local, bool params_changed) {
    const std::size_t begin = !local && params_changed ? 0u : 56u;
    const auto packed = std::span{params.data}.subspan(begin);
    const auto uploaded = std::span{params.uploaded}.subspan(begin);
    if (std::ranges::equal(packed, uploaded))
        return std::nullopt;
    std::ranges::copy(packed, uploaded.begin());
    return begin;
}

/**
 * Makes the volumes a fog lacks through `resize(grid)`: for a new target, or
 * for the grid the program set, whose failure keeps the previous one.
 */
template <class Resize>
void update_volumetric_fog_grid(VolumetricFogCpuState& cpu, upstream::FogFrame& frame,
                                std::uint32_t width, std::uint32_t height, Resize&& resize) {
    const VolumetricFogRecord& fog = frame.fog;
    const auto install = [&](const VolumetricFogGrid& grid) {
        resize(grid);
        cpu.grid = grid;
        cpu.params = {};
        cpu.temporal = {};
        cpu.shadow_revision = 0.0;
        cpu.stable_frames = 0.0;
        cpu.frame.temporal_reset = true;
    };
    if (!cpu.grid || cpu.grid->target_width != width || cpu.grid->target_height != height) {
        upstream::assert_fog_ready(frame, cpu.frame);
        install(make_volumetric_fog_grid(
            frame.engine, fog, cpu.grid ? cpu.grid->tile_size : fog.tile_size,
            cpu.grid ? cpu.grid->depth : fog.depth_slices, width, height));
        frame.sized = true;
    }
    if (cpu.grid && cpu.grid->tile_size == fog.tile_size && cpu.grid->depth == fog.depth_slices) {
        cpu.refused_grid.reset();
        return;
    }
    const std::array<double, 2> wanted{fog.tile_size, fog.depth_slices};
    if (cpu.refused_grid &&
        std::ranges::equal(*cpu.refused_grid, wanted, [](double left, double right) {
            return js::detail::same_value_as<true>(left, right);
        }))
        return;
    try {
        const VolumetricFogGrid grid = make_volumetric_fog_grid(frame.engine, fog, fog.tile_size,
                                                                fog.depth_slices, width, height);
        // What WebGPU's default device limits a 3D texture's sides to.
        if ((std::max)({grid.width, grid.height, grid.depth}) > 2048u)
            throw js::NamedError("RangeError",
                                 "Volumetric fog: grid exceeds maxTextureDimension3D.");
        install(grid);
        cpu.refused_grid.reset();
    } catch (const std::exception& error) {
        cpu.refused_grid = wanted;
        std::cerr << "Volumetric fog: grid resize failed; keeping the previous grid. "
                  << error.what() << '\n';
    }
}

/**
 * One frame of the fog `scene` composites into a target of this size: its
 * checks, its blocks and the passes that read them, as the pin's phase runs
 * them. The backend uploads each block marked dirty, then encodes the passes.
 */
template <class Resize, class UploadMask>
[[nodiscard]] VolumetricFogFramePrep prepare_volumetric_fog_frame(
    VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog, const Engine& engine,
    const Scene& scene, const CameraRecord& camera, std::uint32_t width, std::uint32_t height,
    const VolumetricFogFrameInputs& inputs, const FogPassResources& resources, Resize&& resize,
    UploadMask&& upload_mask) {
    const bool first_frame = !cpu.grid;
    upstream::FogFrameState& state = cpu.frame;
    state.prepare(fog, scene.state->light_cookies_enabled);
#if BBLITE_LIGHT_COOKIES
    state.lights.cookie_indices.clear();
    if (scene.state->light_cookies_enabled)
        for (const VolumetricFogLightEntry& entry : fog.selected_lights)
            state.lights.cookie_indices.push_back(packed_light_index(engine, scene, entry.light)
                                                      .value_or(upstream::light_cookie_max_lights));
#endif
    upstream::FogFrame frame(engine, *scene.state, fog, camera, width, height);
    if (first_frame && !fog.lighting_installed && frame.sun)
        cpu.prepared_shadow = frame.sun->shadow_generator;
    frame.sized = !first_frame;
    frame.prepared = true;
    frame.prepared_shadow = cpu.prepared_shadow;
    frame.shadow_revisions = inputs.shadow_revisions;
    frame.cookie_data = static_cast<double>(inputs.cookie_data);
    frame.cookie_structure = static_cast<double>(inputs.cookie_structure);
    frame.volumes = fog.volumes_enabled ? &cpu.volumes_data : nullptr;
    update_volumetric_fog_grid(cpu, frame, width, height, resize);

    const VolumetricFogGrid grid = fog_view_grid(frame, *cpu.grid);
    VolumetricFogFramePrep prep{};
    prep.transfer_mode = fog_transfer_mode(cpu, frame, grid);
    const bool local = prep.transfer_mode != FogTransferMode::none;
    if (!local && !fog.far_field_enabled) {
        prep.composites = false;
        interrupt_volumetric_fog(cpu);
        return prep;
    }
    upstream::assert_fog_ready(frame, state);
    cpu.transfers = local;
    if (fog.lighting_installed && local)
        prep.lighting_changed = prep.injects()
                                    ? upstream::begin_fog_lighting(frame, state)
                                    : upstream::write_fog_medium_terms(frame, state, true);
    const bool transport_changed =
        prep.injects() && fog.self_shadow_enabled && upstream::begin_fog_self_shadow(frame, state);
    // The frames run ahead of the first one left it their unit and their history's age.
    const bool warmed = first_frame && fog.pre_render_frames > 0u;
    if (warmed) {
        cpu.params.radiance_scale = state.radiance_scale;
        cpu.temporal.frame_index = fog.pre_render_frames;
    }
    if (fog.temporal_reprojection && state.radiance_scale > cpu.params.radiance_scale)
        state.temporal_reset = true;
    prep.reset = prep.injects() && state.temporal_reset;
    state.temporal_reset = !prep.injects();
    const bool params_changed = upstream::write_fog_params(frame, state, cpu.params, grid,
                                                           static_cast<double>(prep.transfer_mode));
    const double shadow_revision =
        cpu.params.data[43] != 0.0f ? frame.shadow_revision(cpu.prepared_shadow) : 0.0;
    const bool masks_changed =
        prep.injects() && sync_volumetric_fog_volume_masks(cpu, fog, engine, upload_mask);
    const bool changed = params_changed || prep.lighting_changed || transport_changed ||
                         masks_changed || prep.reset || shadow_revision != cpu.shadow_revision;
    cpu.shadow_revision = shadow_revision;
    if (warmed && state.radiance_scale == 1.0)
        cpu.stable_frames = fog.pre_render_frames;
    else
        cpu.stable_frames = changed ? 0.0 : cpu.stable_frames + 1.0;
    if (local &&
        (changed || (prep.injects() && cpu.stable_frames < upstream::fog_reuse_frames(frame))))
        plan_volumetric_fog_passes(cpu, frame, grid, prep, prep.reset && !warmed, resources);
    else if (fog.far_field_enabled)
        prep.params_upload = fog_kept_volume_upload(cpu.params, local, params_changed);
    return prep;
}

/** Refuses what the pin refuses as `part` is added to `fog`, whose target has this size. */
inline void check_volumetric_fog_part(const Engine& engine, const VolumetricFogRecord& fog,
                                      VolumetricFogPart part, std::uint32_t width,
                                      std::uint32_t height) {
    const std::shared_ptr<SceneState> scene = fog.scene.lock();
    if (!scene)
        throw std::logic_error("A volumetric fog outlived its scene.");
    const CameraRecord* const held = handle_find(engine.cameras, scene->camera);
    if (!held && part == VolumetricFogPart::fog)
        throw std::runtime_error("#1201");
    if (!held && part == VolumetricFogPart::volumes)
        throw std::runtime_error("#1196");
    const CameraRecord none{};
    const CameraRecord& camera = held ? *held : none;
    const upstream::FogFrame frame(engine, *scene, fog, camera, width, height);
    upstream::FogFrameState state;
    state.prepare(fog, scene->light_cookies_enabled);
    switch (part) {
    case VolumetricFogPart::fog:
        upstream::assert_fog_ready(frame, state);
        return;
    case VolumetricFogPart::lights:
        upstream::validate_fog_selection(fog);
        break;
    case VolumetricFogPart::shadow_controls:
        upstream::validate_fog_shadow_controls(frame);
        break;
    case VolumetricFogPart::environment_ambient:
        upstream::validate_fog_environment(frame);
        break;
    case VolumetricFogPart::far_field:
        upstream::validate_fog_far_field(fog);
        return;
    case VolumetricFogPart::self_shadowing:
        upstream::validate_fog_self_shadow_size(fog);
        upstream::validate_fog_self_shadow(frame);
        return;
    case VolumetricFogPart::volumes: {
        FogVolumesCpuState volumes;
        std::vector<float> packed;
        const VolumetricFogGrid grid =
            volumetric_fog_grid_extent(fog, fog.tile_size, fog.depth_slices, width, height);
        static_cast<void>(
            pack_fog_volumes(volumes, packed, fog, engine, camera, fog_view_grid(frame, grid)));
        break;
    }
    case VolumetricFogPart::clustered_lights:
    case VolumetricFogPart::color_field:
    case VolumetricFogPart::emission_field:
        break;
    }
    upstream::validate_fog_lights(frame, state);
}

/**
 * How many floats of the self-shadow space the surfaces' copy takes: all of it once, then all
 * but the strength, which eases on its own (`fog_self_shadow_surface_strength`).
 */
[[nodiscard]] inline std::size_t publish_fog_self_shadow_surface(VolumetricFogCpuState& cpu) {
    if (std::exchange(cpu.self_shadow_surface_ready, true))
        return 15;
    cpu.self_shadow_surface_strength = cpu.frame.self_shadow.space[15];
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

/** The fog `handle` names, none once disposed. */
[[nodiscard]] inline const VolumetricFogRecord* live_volumetric_fog(const Engine& engine,
                                                                    VolumetricFogHandle handle) {
    const VolumetricFogRecord* const fog = handle_find(engine.volumetric_fogs, handle);
    return fog && !fog->disposed ? fog : nullptr;
}

/** Drops what the backend holds of the disposed fogs, and of the dust that is retired or reads one. */
template <class Instances, class DustInstances>
inline void release_disposed_volumetric_fogs(Instances& instances, DustInstances& dust_instances,
                                             const Engine& engine) {
    for (std::size_t index = 0; index < instances.size(); ++index) {
        auto& instance = instances[index];
        if (instance.program_id != invalid_handle &&
            !live_volumetric_fog(engine, VolumetricFogHandle{static_cast<std::uint32_t>(index)}))
            instance = {};
    }
    std::erase_if(dust_instances, [&](const auto& entry) {
        const FrameTaskRecord* const task =
            handle_find(engine.frame_tasks, TaskHandle{entry.first});
        return !task || task->disposed || task->slot_retired ||
               task->kind != FrameTaskKind::volumetric_fog_dust ||
               !live_volumetric_fog(engine, task->volumetric_fog_dust.fog);
    });
}

struct VolumetricFogDustCpuState {
    std::array<double, 3> drift_offset{0.0, 0.0, 0.0};
    std::array<float, 16> uniforms{};
};

struct VolumetricFogDustPrep {
    /** The motes simulated and drawn: none records nothing. */
    std::uint32_t count = 0;
    std::uint32_t groups_x = 0;
    std::uint32_t groups_y = 0;
};

/** The motes a dust task simulates over a target of this size. */
[[nodiscard]] inline std::uint32_t fog_dust_count(const VolumetricFogDustTaskOptions& dust,
                                                  std::uint32_t target_width,
                                                  std::uint32_t target_height) {
    if (!(dust.count > 0.0) || dust.intensity <= 0.0 || target_width == 0u || target_height == 0u)
        return 0u;
    return (std::min)(kFogDustMaxMotes, static_cast<std::uint32_t>(std::floor(dust.count)));
}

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
    const std::uint32_t count = fog_dust_count(dust, target_width, target_height);
    if (count == 0u)
        return prep;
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
    prep.count = count;
    prep.groups_x = (std::min)(groups, row_groups);
    prep.groups_y = (groups + row_groups - 1u) / row_groups;
    return prep;
}

} // namespace bbl::pal
