// The vertex both backends upload and every input they bind: the packed
// `GpuVertex`, its streams, the deformation block, the mesh vertex and
// shared-geometry caches, the thin-instance pool and the morph payloads.
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <string_view>
#include <vector>
#if BBLITE_GPU_INSTANCING
#include <bblite/upstream/renderer_plan.hpp>
#endif

namespace bbl::pal {

// Where the per-instance streams sit in the shared attribute table both
// backends bind against. The matrix columns take the four lanes after the
// vertex attributes, and the RGBA stream a material with
// `useThinInstanceColors` reads takes the one after them -- the same
// numbers `src/shader-ir.ts` specializes the WGSL to, stated once here so
// the two backends cannot disagree about them.
inline constexpr std::uint32_t instance_matrix_first_location = 16;
inline constexpr std::uint32_t instance_color_location = instance_matrix_first_location + 4;

inline constexpr std::uint32_t scene_vertex_attribute_limit() {
#if BBLITE_GPU_INSTANCE_COLORS
    return instance_color_location + 1;
#elif BBLITE_GPU_INSTANCING
    return instance_matrix_first_location + 4;
#else
    return 0;
#endif
}

struct GpuVertex {
    float position[3];
    float normal[3];
    float tangent[4];
    float uv[2];
    float uv2[2];
    float color[4];
#if BBLITE_GPU_DEFORMATION
    // Joint indices stay integer u32x4 across every skinned stage (composed
    // colour, picking, and diagnostic) and carry both influence pairs so
    // eight-influence skinning needs no second vertex layout.
    std::uint32_t joint_indices[4];
    float weights[4];
    std::uint32_t joint_indices1[4];
    float weights1[4];
#endif
};
#if BBLITE_GPU_DEFORMATION
static_assert(sizeof(GpuVertex) == 136);
#else
static_assert(sizeof(GpuVertex) == 72);
#endif

/**
 * Which vertex buffer a declared input comes from.
 *
 * The pin's own thin-instance fragment names two instance-stepped groups
 * beside the vertex one -- `ti-matrix` for the four world columns and
 * `ti-color` for the RGBA lane -- and both the transcribed path and the
 * composed variants bind that same set of slots, so the table lives beside
 * `GpuVertex` rather than inside either path's own guard.
 */
enum class VertexInputStream : std::uint32_t {
    vertex = 0,
    instance_matrix = 1,
    instance_color = 2,
};

/** The buffer slot both backends bind a stream at. */
inline constexpr std::uint32_t vertex_stream_slot(VertexInputStream stream) {
    return static_cast<std::uint32_t>(stream);
}

/**
 * The pin's own name for the buffer group a stream carries.
 *
 * This mapping is the only part of the layout that is ours: the pin declares
 * groups by name (`ti-matrix`, `ti-color`) and assigns no slot at all, so
 * which slot each binds at is the backend's answer and everything else --
 * stride, offset, step rate -- comes from the generated declaration.
 */
inline constexpr std::string_view vertex_stream_group(VertexInputStream stream) {
    switch (stream) {
    case VertexInputStream::instance_matrix:
        return "ti-matrix";
    case VertexInputStream::instance_color:
        return "ti-color";
    case VertexInputStream::vertex:
        break;
    }
    return "";
}

/**
 * One stream's element stride.
 *
 * The vertex stream's is ours -- it is `GpuVertex`. The instance-stepped
 * ones are the pin's, read from `pinned_instance_attributes`, which is
 * lowered from `createThinInstanceFragment`'s own `_arrayStride`
 * declarations. A stride the pin moves therefore moves here, in both
 * backends, without either one restating it.
 */
inline constexpr std::uint64_t vertex_stream_stride([[maybe_unused]] VertexInputStream stream) {
#if BBLITE_GPU_INSTANCING
    if (stream != VertexInputStream::vertex) {
        return upstream::pinned_instance_group_stride(vertex_stream_group(stream));
    }
#endif
    return sizeof(GpuVertex);
}

/** Whether a stream steps per instance rather than per vertex. */
inline constexpr bool vertex_stream_is_instanced(VertexInputStream stream) {
    return stream != VertexInputStream::vertex;
}

#if BBLITE_GPU_INSTANCING
// The join between this backend's slots and the pin's groups. Naming a group
// here is how a slot is chosen; proving the name is the pin's is these three
// lines. A pin that renames a group leaves its stride lookup at zero, and one
// that adds a third leaves the list longer than the two streams this backend
// declares -- either way the build stops rather than binding the wrong buffer
// at the right slot.
static_assert(upstream::pinned_instance_groups.size() == 2);
static_assert(vertex_stream_stride(VertexInputStream::instance_matrix) != 0);
static_assert(vertex_stream_stride(VertexInputStream::instance_color) != 0);
#endif

/** The streams, in slot order, for a backend filling a buffer list. */
inline constexpr std::array<VertexInputStream, 3> vertex_streams{
    VertexInputStream::vertex,
    VertexInputStream::instance_matrix,
    VertexInputStream::instance_color,
};

#if BBLITE_GPU_DEFORMATION
// Vertex deformation flag block shared by diagnostic draws on both backends.
// Bone palettes ride storage buffers (diagnostic) or per-bone textures
// (composed colour/picking) with no fixed joint cap.
struct DeformationUniforms {
    float options[4]{};
};

DeformationUniforms build_deformation_uniforms(const MeshRecord& mesh);
#endif

/**
 * One mesh's vertex buffer: its geometry's local lanes, uploaded once as the
 * pin's own `createMappedBuffer` uploads them. A node's world never enters
 * these bytes -- it reaches the vertex stage through the mesh block
 * (`mesh_block_world`) -- so a transform-only change uploads nothing.
 *
 * The morph lanes carry the geometry's first two targets for the
 * vertex-attribute morph transport.
 */
inline std::size_t mesh_gpu_vertex_count(const ModelGeometry& geometry) {
    return (geometry.render_vertices_override ? *geometry.render_vertices_override
                                              : geometry.vertices)
        .size();
}

void pack_mesh_gpu_vertex_range(const ModelGeometry& geometry,
                                [[maybe_unused]] const MeshRecord& mesh, std::size_t begin,
                                std::size_t end, void* out);

void pack_mesh_gpu_vertices(const ModelGeometry& geometry, [[maybe_unused]] const MeshRecord& mesh,
                            void* out);

std::vector<GpuVertex> mesh_gpu_vertices(const ModelGeometry& geometry,
                                         [[maybe_unused]] const MeshRecord& mesh);

/** The physical GPU index image; retained CPU geometry may have a different active length. */
inline const std::vector<std::uint32_t>& mesh_gpu_indices(const ModelGeometry& geometry) {
    return geometry.render_indices_override ? *geometry.render_indices_override : geometry.indices;
}

/**
 * What identifies one immutable shader-geometry upload in a backend cache.
 *
 * The cache exists so short-lived custom-shader meshes that repeat one
 * geometry -- particles, falling blocks, mob parts -- share a buffer. It
 * used to keep a CPU copy of every cached geometry to compare against,
 * which for a streaming voxel world meant a copy of every chunk mesh held
 * for the whole time the mesh was drawn, hundreds of megabytes that never
 * matched anything. A 64-bit content hash beside the two counts is the
 * identity now; the bytes are kept only for a small geometry, where an
 * exact compare confirms the hash and where sharing actually happens.
 */
struct SharedGeometryIdentity {
    std::size_t vertex_count = 0;
    std::size_t index_count = 0;
    std::uint64_t hash = 0;
};

/** Below this many vertices a cached geometry also keeps its bytes. */
inline constexpr std::size_t shared_geometry_bytes_kept_below = 4096;

SharedGeometryIdentity shared_geometry_identity(const std::vector<GpuVertex>& vertices,
                                                const std::vector<std::uint32_t>& indices);

inline bool shared_geometry_keeps_bytes(const std::vector<GpuVertex>& vertices) {
    return vertices.size() < shared_geometry_bytes_kept_below;
}

/** Find an exact immutable shader-geometry upload in a backend cache. */
template <typename SharedGeometry>
inline SharedGeometry*
find_shared_shader_geometry(const std::vector<std::unique_ptr<SharedGeometry>>& cache,
                            const SharedGeometryIdentity& identity,
                            const std::vector<GpuVertex>& vertices,
                            const std::vector<std::uint32_t>& indices) {
    const auto found = std::find_if(
        cache.begin(), cache.end(), [&](const std::unique_ptr<SharedGeometry>& candidate) {
            if (candidate->identity.vertex_count != identity.vertex_count ||
                candidate->identity.index_count != identity.index_count ||
                candidate->identity.hash != identity.hash) {
                return false;
            }
            // A kept copy confirms the hash byte for byte; a geometry too
            // large to keep is matched on the hash alone.
            if (candidate->vertices.empty() && !vertices.empty())
                return true;
            return candidate->indices == indices &&
                   (vertices.empty() || std::memcmp(candidate->vertices.data(), vertices.data(),
                                                    vertices.size() * sizeof(GpuVertex)) == 0);
        });
    return found == cache.end() ? nullptr : found->get();
}

/** Find the backend texture upload owned by one shader material. */
template <typename SharedTextures>
inline SharedTextures*
find_shared_shader_material_textures(const std::vector<std::unique_ptr<SharedTextures>>& cache,
                                     MaterialHandle material) {
    const auto found = std::find_if(cache.begin(), cache.end(),
                                    [&](const std::unique_ptr<SharedTextures>& candidate) {
                                        return candidate->material.value == material.value;
                                    });
    return found == cache.end() ? nullptr : found->get();
}

/** A task override keeps the geometry row but binds its own material's upload. */
template <typename SharedTextures>
inline const SharedTextures&
shader_draw_textures(const std::vector<std::unique_ptr<SharedTextures>>& cache,
                     const SharedTextures* mesh_textures, MaterialHandle material) {
    const auto* textures = mesh_textures && mesh_textures->material == material
                               ? mesh_textures
                               : find_shared_shader_material_textures(cache, material);
    if (!textures)
        throw std::runtime_error("Shader draw material textures were not prepared.");
    return *textures;
}

/**
 * The entry of `cache` that `matches`, else the one `create()` uploads, with one
 * more user ({@link release_shared_user}). An upload that throws adds no entry.
 */
template <typename Shared, typename Matches, typename Create>
inline Shared* retain_shared_user(std::vector<std::unique_ptr<Shared>>& cache,
                                  const Matches& matches, const Create& create) {
    auto found = std::find_if(cache.begin(), cache.end(),
                              [&](const auto& entry) { return matches(*entry); });
    if (found == cache.end())
        found = cache.insert(cache.end(), create());
    ++(*found)->users;
    return found->get();
}

/**
 * Drops one mesh's reference to a backend-owned shared cache entry. It runs
 * on the noexcept mesh-release paths, so an underflow -- a broken ownership
 * count -- ends the process naming itself instead of throwing.
 */
template <typename Shared>
inline void release_shared_user(Shared*& shared, const char* underflow_message) noexcept {
    if (!shared)
        return;
    if (shared->users == 0) {
        terminate_after("release_shared_user", underflow_message);
    }
    --shared->users;
    shared = nullptr;
}

/** Releases and erases cache entries after their last mesh retires. */
template <typename Cache, typename Release>
inline void prune_unused_shared(Cache& cache, Release release) {
    const auto unused = std::remove_if(cache.begin(), cache.end(), [&](const auto& entry) {
        if (entry->users != 0)
            return false;
        release(*entry);
        return true;
    });
    cache.erase(unused, cache.end());
}

/** Releases all backend objects in a cache during renderer teardown. */
template <typename Cache, typename Release>
inline void release_all_shared(Cache& cache, Release release) {
    for (const auto& entry : cache) {
        release(*entry);
    }
    cache.clear();
}

#if BBLITE_PINNED_MATERIALS || BBLITE_PICK_DISCARD
/**
 * Where one of Babylon Lite's own vertex-input names sits in our vertex.
 *
 * All three composed families declare their inputs by the pin's names, and
 * the pin numbers the locations densely per variant — an unskinned stage puts
 * nothing where a skinned one puts `joints`. So a PAL resolves each declared
 * name against the vertex we pack, and the table that answers it is a
 * property of `GpuVertex` rather than of a family or a backend.
 *
 * `lane` is the shape, which each backend maps to its own format enum;
 * `stream` says which buffer it comes from. The pin's own thin-instance
 * fragment names two instance-stepped groups -- `ti-matrix` at stride 64
 * for the four world columns and `ti-color` at stride 16 for the RGBA lane
 * -- so an input is in the vertex, in the matrix stream, or in the colour
 * stream, and those are the slots both backends already bind. A pick
 * discard rule's `vertexData` attribute resolves through the same table.
 */
enum class VertexInputLane {
    float2,
    float3,
    float4,
    uint4,
};

struct PinnedVertexInput {
    VertexInputLane lane = VertexInputLane::float3;
    std::uint64_t offset = 0;
    VertexInputStream stream = VertexInputStream::vertex;
    /** False when this vertex carries nothing under that name. */
    bool mapped = false;
};

/**
 * Resolve one declared input onto the vertex's own lanes, which hold the
 * geometry's local values for every family and view.
 */
PinnedVertexInput pinned_vertex_input(std::string_view name);
#endif

#if BBLITE_PINNED_MATERIALS
/** Whether a record draws through the pin's thin-instance arm: stamped by
 *  the scene setter or filled by the glTF EXT_mesh_gpu_instancing pool. */
inline bool pinned_record_instanced(const MeshRecord& record) {
    return static_cast<bool>(record.thin_instances);
}

/**
 * Whether that pool also carries per-instance colours.
 *
 * `_computeMeshFeatures` reads `mesh.thinInstances.colors`, so this is what
 * the variant KEY asks and what each backend's binding asks, and the two
 * have to agree: a pipeline declaring the colour stream that no draw binds
 * is a validation failure, and the reverse silently shades white. One
 * predicate rather than five transcriptions of the same expression.
 */
inline bool pinned_record_instance_colored(const MeshRecord& record) {
    return has_instance_colors(record);
}

#endif

#if BBLITE_GPU_MORPH_STORAGE
// Storage-buffer morph payloads shared by both render backends. The deltas
// are the pin's own packing (`upstream::pack_morph_deltas`); the weights
// blob carries a 16-byte header the shader reads before the float array.
// The empty binding still needs the 16-byte header plus one runtime-array
// element. Both WebGPU and Metal validate that 20-byte minimum.
inline constexpr std::array<std::uint32_t, 5> empty_morph_weight_data{};

/**
 * The float array behind the weights blob's 16-byte header: one weight
 * per target, zero past the record's stored values. Split out because a
 * version-gated re-upload may rewrite just this span (the header is
 * constant after creation), and both backends must fill it identically.
 */
void morph_weight_values(const ModelGeometry& geometry, const MeshRecord& mesh_record,
                         std::vector<float>& weights);

std::vector<std::uint8_t> pack_morph_weights(const ModelGeometry& geometry,
                                             const MeshRecord& mesh_record);
#endif

} // namespace bbl::pal
