#pragma once

/** The lanes and camera a fog volume reads. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <array>
#include <cstdint>
#include <string>
#include <string_view>

namespace bbl::upstream {

inline std::string_view fog_depth_mapping_name(VolumetricFogDepthMappingKind kind) {
    switch (kind) {
    case VolumetricFogDepthMappingKind::linear:
        return "linear";
    case VolumetricFogDepthMappingKind::log:
        return "log";
    case VolumetricFogDepthMappingKind::power:
        break;
    }
    return "power";
}

inline std::array<double, 3> fog_volume_lanes(const Vec3& value) {
    return {value.x, value.y, value.z};
}

/** One volume as the pinned bodies read it: its record, its vectors as lanes and its world matrix. */
struct FogVolumeView {
    explicit FogVolumeView(const FogVolumeRecord& volume)
        : record(volume), size(fog_volume_lanes(volume.size)),
          albedo{volume.albedo.r, volume.albedo.g, volume.albedo.b},
          bounds_min(fog_volume_lanes(volume.bounds_min)),
          bounds_max(fog_volume_lanes(volume.bounds_max)),
          mask_tiling(fog_volume_lanes(volume.density_mask_tiling)),
          mask_offset(fog_volume_lanes(volume.density_mask_offset)), world(trs_matrix(volume)) {}
    const FogVolumeRecord& record;
    std::array<double, 3> size, albedo, bounds_min, bounds_max, mask_tiling, mask_offset;
    std::array<float, 16> world;
};

/** The camera a frame integrates through; `world_version` changes with its world matrix. */
struct FogVolumeCamera {
    const void* identity = nullptr;
    std::uint64_t world_version = 0;
    bool orthographic = false;
    std::array<float, 16> world{}, view{}, view_projection{};
};

// src/volumetric-fog/fog-volume-spatial.ts#createFogVolumeSpatial
struct FogVolumeSpatial {
    std::array<float, 16> world{}, inverse{};
    std::array<double, 6> bounds{}, local{};
    double version = -1, camera_version = -1;
    const void* camera = nullptr;
    bool camera_space = false;
    std::string shape;
    double min_x = 0, min_y = 0, min_z = 0, max_x = 0, max_y = 0, max_z = 0;
    bool changed = true;
};

} // namespace bbl::upstream
