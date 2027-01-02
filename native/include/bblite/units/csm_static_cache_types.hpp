#pragma once

/** The views a cascade refit reads. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>

#include <cstddef>
#include <vector>

namespace bbl {

/** A caster's thin-instance pool as the refit gate reads it. */
struct CsmRefitThinView {
    double version = 0.0;
};

/**
 * A cached generator's caster as the refit gate reads it (`CsmRefitCaster`):
 * the mesh by identity, the gate's Map key, and its two versions.
 */
struct CsmRefitCasterView {
    const Engine* engine = nullptr;
    MeshHandle mesh{};
    [[nodiscard]] bool operator==(const CsmRefitCasterView& other) const {
        return mesh == other.mesh;
    }
    [[nodiscard]] std::size_t key_hash() const noexcept {
        return (static_cast<std::size_t>(mesh.generation) << 32u) ^ mesh.value;
    }
    [[nodiscard]] double world_matrix_version() const {
        return static_cast<double>(handle_at(engine->meshes, mesh).transform_version);
    }
    [[nodiscard]] js::Nullable<CsmRefitThinView> thin_instances() const {
        const MeshRecord& record = handle_at(engine->meshes, mesh);
        if (!record.thin_instances)
            return {};
        return CsmRefitThinView{record.thin_instances->version};
    }
    [[nodiscard]] js::Nullable<double> visibility_version() const {
        const double version = handle_at(engine->meshes, mesh).visible.version;
        if (version == 0.0)
            return {};
        return version;
    }
};

using CsmCameraRef = const CameraRecord*;

using CsmCoverageRef = CsmCoverageState*;

/** `_pendingCascades`: the cache's own fit, while cascades of it are due. */
using CsmFittedCascadesRef = const std::vector<ShadowCascade>*;

/** `_pendingMeshes`: a pass lists its casters whole, so none is pending. */
struct CsmNoPendingMeshes {};

} // namespace bbl

namespace bbl::upstream {

/**
 * `publishCsmCascades`: a full update publishes every cascade's block
 * (`_writeCsmUbo`); a spread one only the updated cascades' transforms,
 * the splits staying at the last full write. Each updated cascade's caster
 * camera takes its view and its biased transform.
 */
inline void csm_publish_cascades(ShadowGeneratorRecord& generator,
                                 const std::vector<ShadowCascade>& pending,
                                 const js::Array<double>& updated) {
    const bool full = updated.size() == generator.csm_num_cascades;
    for (const double index : updated) {
        const auto cascade = static_cast<std::size_t>(index);
        ShadowCascade& published = generator.csm_cascades[cascade];
        const ShadowCascade& fitted = pending[cascade];
        published.transform = fitted.transform;
        published.view = fitted.view;
        published.caster_view_projection = fitted.caster_view_projection;
        if (full) {
            published.view_frustum_z = fitted.view_frustum_z;
            published.frustum_length = fitted.frustum_length;
        }
    }
}

} // namespace bbl::upstream
