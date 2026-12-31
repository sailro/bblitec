#pragma once

/** A shadow map's casters, lanes and receiver block. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <optional>

namespace bbl::upstream {

// src/shadow/thin-instance-shadow-bounds.ts#getShadowCasterWorldBounds
struct ShadowBoundsCache {
    MeshHandle owner{};
    bool valid = false;
    double version{}, world_version{}, count{};
    js::NumericArrayView matrices;
    std::array<double, 6> local_bounds{};
    std::array<double, 3> min{}, max{};
};

struct ShadowEnabledUploadState {
    std::optional<bool> uploaded_enabled;
    std::optional<std::uint64_t> uploaded_ubo;
    std::array<float, 1> upload_data{};
};

/**
 * The receiver block the composed fragment declares
 * (`shadowInfo_NUniforms`), mirrored field for field over the pinned
 * writer's own float order.
 */
struct ShadowInfoUniforms {
    std::array<float, 16> lightMatrix{};
    std::array<float, 4> depthValues{};
    std::array<float, 4> shadowsInfo{};
};

/** What `_computeSpotLightMatrix` returns. */
struct ShadowLightMatrix {
    std::array<float, 16> view{};
    std::array<float, 16> view_projection{};
    double near_plane = 0.0;
    double far_plane = 0.0;
};

/**
 * One caster, as `computeDirectionalLightMatrix` reads it.
 *
 * The pin walks `Mesh` objects; composing a mesh's world matrix is the
 * PAL's, so the PAL fills this carrier and the fold stays the pin's.
 */
struct ShadowCaster {
    /**
     * The caster's `mesh.worldMatrix`, kept at the composition's
     * own DOUBLE width, unlike the narrowed world every GPU consumer takes.
     * The fit's first act is to subtract the eye from cell 12, and
     * `MeshRecord::position` is a `Vec3d` precisely so that large-minus-
     * large happens at full width; narrowing first would round the large
     * coordinate, which at five million units is half a unit of
     * shadow-volume placement.
     */
    std::array<double, 16> world{};
    std::array<double, 3> bounds_min{};
    std::array<double, 3> bounds_max{};
};

/**
 * The CSM gate's camera terms — `_cameraChangeKey(camera)` and the
 * fitted aspect. Mutable camera matrix bytes do not change this key.
 */
struct CsmCameraKey {
    double change_key = 0.0;
    double aspect = 0.0;
    const CameraRecord* camera = nullptr;
};

} // namespace bbl::upstream
