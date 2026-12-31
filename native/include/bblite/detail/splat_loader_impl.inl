/** A splat mesh's data and geometry. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/splat_geometry.hpp>

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <utility>

namespace bbl {

// src/mesh/GaussianSplatting/gaussian-splatting-mesh.ts#createGaussianSplattingMesh.updateData
js::ArrayBuffer splat_data(const Engine& engine, SplatMeshHandle splat) {
    const auto& retained = bbl::handle_at(engine.splat_meshes, splat).splats_data;
    if (!retained) {
        throw std::runtime_error("The splat source buffer was not retained by this scene.");
    }
    return *retained;
}

// The record fields one geometry build fills, in one place: the loader
// builds them once and the transform bake rebuilds them from rewritten
// rows, and a field only one of the two carried would be the drift.
void apply_splat_geometry(
    SplatMeshRecord& record,
    upstream::SplatGeometry& geometry) {
    record.vertex_count =
        static_cast<std::uint32_t>(geometry.vertexCount);
    record.texture_width =
        static_cast<std::uint32_t>(geometry.textureWidth);
    record.texture_height =
        static_cast<std::uint32_t>(geometry.textureHeight);
    for (std::size_t axis = 0; axis < 3u; ++axis) {
        record.bound_min[axis] =
            static_cast<float>(geometry.boundMin[axis]);
        record.bound_max[axis] =
            static_cast<float>(geometry.boundMax[axis]);
    }
    record.positions = std::move(geometry.positions);
    record.centers_rgba = std::move(geometry.centersRGBA);
    record.cov_a_rgba = std::move(geometry.covARGBA);
    record.cov_b_rgba = std::move(geometry.covBRGBA);
    record.colors_rgba = std::move(geometry.colorsRGBA);
}

// attachGaussianSplattingMesh: the scene half, which pushes the renderable
// onto the scene's own list.
void attach_gaussian_splatting_mesh(Scene& scene, SplatMeshHandle splat) {
    scene.splat_meshes.push_back(splat);
}

} // namespace bbl
