#pragma once
#include <bblite/mesh_cpu_streams.hpp>
#include <bblite/runtime.hpp>
#include <cstring>

namespace bbl::pal {
enum class MeshAttribute { Position, Normal, Uv, Uv2, Tangent, Color };

/** A tightly packed source attribute mapped onto native interleaved vertices. */
struct MeshAttributeBuffer {
    ModelGeometry* geometry;
    MeshAttribute attribute;
    [[nodiscard]] std::size_t components() const {
        switch (attribute) {
        case MeshAttribute::Position:
        case MeshAttribute::Normal:
            return 3u;
        case MeshAttribute::Uv:
        case MeshAttribute::Uv2:
            return 2u;
        case MeshAttribute::Tangent:
        case MeshAttribute::Color:
            return 4u;
        }
        throw std::runtime_error("Unknown mesh attribute.");
    }
    [[nodiscard]] double size() const {
        const auto& capacities = geometry->attribute_capacities;
        switch (attribute) {
        case MeshAttribute::Position:
            return capacities.position;
        case MeshAttribute::Normal:
            return capacities.normal;
        case MeshAttribute::Uv:
            return capacities.uv;
        case MeshAttribute::Uv2:
            return capacities.uv2;
        case MeshAttribute::Tangent:
            return capacities.tangent;
        case MeshAttribute::Color:
            return capacities.color;
        }
        throw std::runtime_error("Unknown mesh attribute.");
    }
    explicit operator bool() const {
        // Imported layouts have no represented per-attribute buffer owners:
        // reach the pinned ownership refusal instead of treating them as absent.
        if (!geometry->owned_packed_geometry)
            return true;
        switch (attribute) {
        case MeshAttribute::Position:
        case MeshAttribute::Normal:
        case MeshAttribute::Uv:
            return true;
        case MeshAttribute::Uv2:
        case MeshAttribute::Tangent:
        case MeshAttribute::Color:
            return size() != 0;
        }
        throw std::runtime_error("Unknown mesh attribute.");
    }
};

inline void write_mesh_attribute_bytes(MeshAttributeBuffer buffer, double destination_offset,
                                       const js::F32Array& values, double source_offset,
                                       double byte_length) {
    const auto width = buffer.components();
    const auto destination = static_cast<std::size_t>(destination_offset) / (width * sizeof(float));
    const auto source = static_cast<std::size_t>(source_offset) / sizeof(float);
    const auto count = static_cast<std::size_t>(byte_length) / (width * sizeof(float));
    const auto extent = buffer.geometry->render_vertices_override
                            ? buffer.geometry->render_vertices_override->size()
                            : buffer.geometry->vertices.size();
    const auto& indices = buffer.geometry->render_indices_override
                              ? *buffer.geometry->render_indices_override
                              : buffer.geometry->indices;
    if (destination + count > extent && std::ranges::any_of(indices, [&](std::uint32_t index) {
            return index >= extent && index >= destination && index - destination < count;
        }))
        throw std::runtime_error(
            "Mesh attribute uploads to indexed vertices outside the position stream are not represented.");
    auto& rendered = buffer.geometry->render_vertices_override;
    if (!rendered)
        rendered = buffer.geometry->vertices;
    const std::size_t writable =
        destination < rendered->size() ? std::min(count, rendered->size() - destination) : 0u;
    if (writable > 0) {
        if (source > values.size() || writable * width > values.size() - source)
            throw std::runtime_error("Mesh attribute upload exceeds represented buffer storage.");
        const std::uint8_t* src = typed_array_raw_bytes(values) + source * sizeof(float);
        ModelVertex* dst = rendered->data() + destination;
        const auto copy_attr = [&](auto ModelVertex::* member, std::size_t elem_bytes) {
            for (std::size_t index = 0; index < writable; ++index)
                std::memcpy(&(dst[index].*member), src + index * elem_bytes, elem_bytes);
        };
        switch (buffer.attribute) {
        case MeshAttribute::Position:
            copy_attr(&ModelVertex::position, 3 * sizeof(float));
            break;
        case MeshAttribute::Normal:
            copy_attr(&ModelVertex::normal, 3 * sizeof(float));
            break;
        case MeshAttribute::Uv:
            copy_attr(&ModelVertex::uv, 2 * sizeof(float));
            break;
        case MeshAttribute::Uv2:
            copy_attr(&ModelVertex::uv2, 2 * sizeof(float));
            break;
        case MeshAttribute::Tangent:
            copy_attr(&ModelVertex::tangent, 4 * sizeof(float));
            break;
        case MeshAttribute::Color:
            copy_attr(&ModelVertex::color, 4 * sizeof(float));
            break;
        }
        buffer.geometry->dirty_vertices.mark_range(destination, destination + writable);
    }
    ++buffer.geometry->attribute_version;
}
} // namespace bbl::pal
