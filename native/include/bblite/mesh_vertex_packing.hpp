#pragma once
#include <algorithm>
#include <bblite/mesh_cpu_streams.hpp>
#include <bblite/runtime.hpp>
#include <cstdint>
#include <cstring>
#include <type_traits>

namespace bbl::pal {

namespace detail {
template <class Stream> struct MeshFloatReader {
    const std::uint8_t* bytes = nullptr;
    const Stream* fallback = nullptr;
    std::size_t count = 0;

    explicit MeshFloatReader(const Stream& stream) : fallback(&stream), count(stream.size()) {
        if constexpr (requires { stream.dense_bytes(); }) {
            bytes = stream.dense_bytes();
        } else if constexpr (requires {
                                 stream.owns_elements();
                                 stream.view_bytes();
                                 stream.load(std::size_t{0});
                             }) {
            if constexpr (std::is_same_v<std::remove_cvref_t<decltype(stream.load(0))>, float>) {
                if (count > 0)
                    bytes = typed_array_raw_bytes(stream);
            }
        } else if constexpr (requires { stream.data(); }) {
            if constexpr (std::is_same_v<
                              std::remove_cv_t<std::remove_pointer_t<decltype(stream.data())>>,
                              float>) {
                if (count > 0)
                    bytes = reinterpret_cast<const std::uint8_t*>(stream.data());
            }
        }
    }

    template <class Vec> void read_into(Vec& out, std::size_t offset) const {
        static_assert(std::is_trivially_copyable_v<Vec>);
        if (bytes) {
            std::memcpy(&out, bytes + offset * sizeof(float), sizeof(Vec));
            return;
        }
        out.x = (*fallback)[offset];
        out.y = (*fallback)[offset + 1];
        if constexpr (requires { out.z; })
            out.z = (*fallback)[offset + 2];
        if constexpr (requires { out.w; })
            out.w = (*fallback)[offset + 3];
    }
};
} // namespace detail

/** Native interleaved storage for the source's separate attribute buffers. */
template <class Positions, class Normals, class Uvs, class Uv2s, class Tangents, class Colors>
inline std::vector<ModelVertex>
pack_mesh_vertices(const Positions& positions, const Normals& normals, const Uvs& uvs,
                   const Uv2s& uvs2, const Tangents& tangents, const Colors& colors) {
    static_assert(sizeof(Vec2) == 2 * sizeof(float));
    static_assert(sizeof(Vec3) == 3 * sizeof(float));
    static_assert(sizeof(Vec4) == 4 * sizeof(float));
    const detail::MeshFloatReader pos_r(positions);
    const detail::MeshFloatReader norm_r(normals);
    const detail::MeshFloatReader uv_r(uvs);
    const detail::MeshFloatReader uv2_r(uvs2);
    const detail::MeshFloatReader tan_r(tangents);
    const detail::MeshFloatReader col_r(colors);
    const std::size_t vertex_count = pos_r.count / 3;
    std::vector<ModelVertex> vertices(vertex_count);
    const std::size_t norm_count = std::min(vertex_count, norm_r.count / 3);
    const std::size_t uv_count = std::min(vertex_count, uv_r.count / 2);
    const std::size_t uv2_count = std::min(vertex_count, uv2_r.count / 2);
    const std::size_t tan_count = std::min(vertex_count, tan_r.count / 4);
    const std::size_t col_count = std::min(vertex_count, col_r.count / 4);
    for (std::size_t index = 0; index < vertex_count; ++index) {
        auto& vertex = vertices[index];
        pos_r.read_into(vertex.position, index * 3);
        if (index < norm_count)
            norm_r.read_into(vertex.normal, index * 3);
        if (index < uv_count)
            uv_r.read_into(vertex.uv, index * 2);
        if (index < uv2_count)
            uv2_r.read_into(vertex.uv2, index * 2);
        if (index < tan_count)
            tan_r.read_into(vertex.tangent, index * 4);
        if (index < col_count)
            col_r.read_into(vertex.color, index * 4);
    }
    return vertices;
}

} // namespace bbl::pal
