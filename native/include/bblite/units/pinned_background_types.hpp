#pragma once

/** The arms and buffers of a pinned background. */

#include <bblite/render_plan_types.hpp>
#include <bblite/runtime.hpp>

#include <cstdint>
#include <cstring>
#include <string_view>
#include <vector>

namespace bbl::upstream {

/** Every background arm the pin builds; a scene's table carries the reached ones. */
enum class PinnedBackgroundArmKind : std::uint8_t {
    ground,
    ground_dither,
    dds_skybox,
    dds_skybox_no_dither,
    hdr_skybox,
    solid_skybox,
    image_skybox,
};

enum class PinnedVertexFormat : std::uint8_t {
    float32x2,
    float32x3,
    float32x4,
};

struct PinnedVertexAttribute {
    std::uint32_t location;
    std::uint32_t offset;
    PinnedVertexFormat format;
};

/** One vertex buffer layout: its stride and its attributes' row range. */
struct PinnedVertexStream {
    std::uint32_t stride;
    std::uint32_t first_attribute;
    std::uint32_t attribute_count;
};

/**
 * One arm, as the pin's factory built its pipeline: the two stage stems,
 * its vertex layouts and group-1 entries (row ranges into the tables
 * below), its rasterizer, depth and blend state, and its index width. The
 * depth compare and sample count are the pass's, as they are the pin's
 * target signature's.
 */
struct PinnedBackgroundArm {
    PinnedBackgroundArmKind kind;
    std::string_view vertex_stem;
    std::string_view fragment_stem;
    std::uint32_t first_stream;
    std::uint32_t stream_count;
    std::uint32_t first_binding;
    std::uint32_t binding_count;
    RenderCullMode cull;
    bool clockwise_front_face;
    bool depth_write;
    bool blend;
    BlendFactors blend_factors;
    bool index_uint32;
    std::uint32_t mesh_block_bytes;
};

/** A pinned typed array's bytes, as the pin uploads them. */
template <typename Values> std::vector<std::uint8_t> pinned_background_bytes(const Values& values) {
    std::vector<std::uint8_t> bytes(values.size() * sizeof(typename Values::value_type));
    if (!bytes.empty())
        std::memcpy(bytes.data(), values.data(), bytes.size());
    return bytes;
}

/** A geometry builder's result: the buffers the draw binds, by vertex slot. */
struct PinnedBackgroundGeometry {
    std::vector<std::vector<std::uint8_t>> vertex;
    std::vector<std::uint8_t> indices;
};

/** Everything one arm uploads: its vertex slots, its indices, its mesh block. */
struct PinnedBackgroundBuffers {
    std::vector<std::vector<std::uint8_t>> vertex;
    std::vector<std::uint8_t> indices;
    std::vector<std::uint8_t> mesh_block;
};

} // namespace bbl::upstream
