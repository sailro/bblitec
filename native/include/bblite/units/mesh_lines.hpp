#pragma once

/** The rows and view of a line mesh. */

#include <bblite/js_data.hpp>
#include <bblite/pal_mesh_attributes.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>

#include <cstddef>
#include <utility>
#include <vector>

namespace bbl::mesh_lines_detail {
namespace {

template <class T> js::Array<js::Array<T>> line_rows(const std::vector<std::vector<T>>& rows) {
    js::Array<js::Array<T>> result;
    for (const std::vector<T>& row : rows) {
        js::Array<T> values;
        for (const T& value : row)
            values.push_back(value);
        result.push_back(std::move(values));
    }
    return result;
}

struct LineMeshView {
    Engine* engine = nullptr;
    MeshHandle mesh{};
    [[nodiscard]] MeshRecord& record() const { return bbl::handle_at(engine->meshes, mesh); }
    [[nodiscard]] ModelGeometry& geometry() const {
        return engine->geometries.at(record().geometry);
    }
    [[nodiscard]] bool has_colors() const {
        return static_cast<bool>(pal::MeshAttributeBuffer{&geometry(), pal::MeshAttribute::Color});
    }
    void store_bound(Vec3 ModelGeometry::* bound, const js::Tuple<3>& value) const {
        geometry().*bound = Vec3{static_cast<float>(value[0]), static_cast<float>(value[1]),
                                 static_cast<float>(value[2])};
    }
    /** `mesh._cpuPositions`: the geometry's own vertices. */
    void store_positions(const js::F32Array& values) const {
        std::size_t lane = 0;
        for (ModelVertex& vertex : geometry().vertices) {
            vertex.position =
                Vec3{values.load(lane), values.load(lane + 1u), values.load(lane + 2u)};
            lane += 3u;
        }
    }
    void store_colors(const js::F32Array& values) const {
        std::size_t lane = 0;
        for (ModelVertex& vertex : geometry().vertices) {
            vertex.color = Vec4{values.load(lane), values.load(lane + 1u), values.load(lane + 2u),
                                values.load(lane + 3u)};
            lane += 4u;
        }
    }
};

} // namespace
} // namespace bbl::mesh_lines_detail
