#define BBLITE_GPU_INSTANCING 1
#define BBLITE_GPU_MORPH_STORAGE 0
#define BBLITE_PBR_VARIANTS 0
#define BBLITE_NODE_GEOMETRY_VARIANTS 0
#define BBLITE_FLOATING_ORIGIN 0
#define BBLITE_GPU_DEFORMATION 0
#include "matrix.hpp"
#include "world.hpp"
#include <bblite/byte_hash.hpp>
#include <bblite/shader_uniforms.hpp>
#include <cassert>
#include <cstring>
#include "geometry.hpp"
namespace bbl::upstream {
enum class RenderMaterialKind { standard, shader };
}
namespace bbl::pal {
#include "shader-consumers.hpp"
void check_position(const GpuVertex& vertex, float x, float y, float z) {
    assert(vertex.position[0] == x && vertex.position[1] == y && vertex.position[2] == z);
}
void check_shared_geometry() {
    struct Shared {
        SharedGeometryIdentity identity;
        std::vector<GpuVertex> vertices;
        std::vector<std::uint32_t> indices;
        MaterialHandle material{3};
    };
    std::vector<GpuVertex> vertices(3);
    vertices[0].position[0] = 2;
    const std::vector<std::uint32_t> indices{0, 1, 2};
    const auto identity = shared_geometry_identity(vertices, indices);
    std::vector<std::unique_ptr<Shared>> cache;
    cache.push_back(std::make_unique<Shared>(Shared{identity, vertices, indices}));
    assert(shared_geometry_keeps_bytes(vertices));
    assert(find_shared_shader_geometry(cache, identity, vertices, indices) == cache[0].get());
    vertices[0].position[0] = 3;
    assert(!find_shared_shader_geometry(cache, identity, vertices,
                                        indices)); // Retained bytes reject a hash collision.
    assert(shared_geometry_identity(vertices, indices).hash != identity.hash);
    assert(find_shared_shader_material_textures(cache, MaterialHandle{3}) == cache[0].get());
    assert(!find_shared_shader_material_textures(cache, MaterialHandle{4}));
    vertices.resize(shared_geometry_bytes_kept_below);
    assert(!shared_geometry_keeps_bytes(vertices));
    cache[0]->identity = shared_geometry_identity(vertices, indices);
    cache[0]->vertices.clear();
    cache[0]->indices.clear();
    assert(find_shared_shader_geometry(cache, cache[0]->identity, vertices, indices) ==
           cache[0].get());
    // Above the kept size the hash alone is the identity: every byte of the
    // last vertex reaches it, as do the last index of an odd count (a
    // half-word tail) and the vertex count.
    const std::vector<std::uint32_t> odd{0, 1, 2, 2, 1};
    const std::uint64_t large = shared_geometry_identity(vertices, odd).hash;
    auto* last = reinterpret_cast<unsigned char*>(&vertices.back());
    for (std::size_t byte = 0; byte < sizeof(GpuVertex); ++byte) {
        last[byte] ^= 0x10;
        assert(shared_geometry_identity(vertices, odd).hash != large);
        last[byte] ^= 0x10;
    }
    assert(shared_geometry_identity(vertices, odd).hash == large);
    auto changed = odd;
    changed.back() = 3;
    assert(shared_geometry_identity(vertices, changed).hash != large);
    const std::vector<GpuVertex> fewer(vertices.begin(), vertices.end() - 1);
    assert(shared_geometry_identity(fewer, odd).hash != large);
}
void check_shader_blocks() {
    Engine engine;
    engine.meshes.resize(1);
    engine.meshes[0].position = {10, 20, 30};
    const std::array<float, 16> view{2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, -1, -2, -3, 1};
    const std::array<float, 16> projection{5, 0, 0, 0, 0, 6, 0, 0, 0, 0, 7, 0, 8, 9, 10, 1};
    const auto vp = upstream::matrix_product(projection, view);
    const std::array<float, 4> camera{1, 2, 3, 0};
    ShaderPassMatrices pass{vp.data(), &view, &projection};
    pass.camera_position = &camera;
    if constexpr (upstream::public_camera_matrix_caches) {
        // Under public camera caches, shadow passes bypass the packet cache gate
        // via shadow_camera_facade and must still compute per-mesh world products
        // (including non-unit scaling such as 0.01) for every backend packer.
        pass.shadow_camera_facade = true;
    }
    using Matrix = upstream::ShaderSystemMatrix;
    upstream::ShaderVariantStageBlock block{true,
                                            {{Matrix::world, 0},
                                             {Matrix::world_view, 16},
                                             {Matrix::world_view_projection, 32},
                                             {Matrix::camera_position, 48}},
                                            56,
                                            {{52, 2, 2}}};
    MaterialRecord material;
    material.shader_uniform_values = {6, 7, 8, 9};
    std::vector<float> reference;
    for (const auto pack : packers) {
        const auto values = pack(engine, pass, block, material);
        assert(values.size() == 56 && values[12] == 10 && values[13] == 20 && values[14] == 30);
        assert(values[28] == 19 && values[29] == 58 && values[30] == 117);
        assert(values[44] == 103 && values[45] == 357 && values[46] == 829);
        assert(values[48] == 1 && values[49] == 2 && values[50] == 3 && values[51] == 0);
        assert(values[52] == 8 && values[53] == 9 && values[54] == 0 && values[55] == 0);
        if (!reference.empty())
            assert(values == reference);
        reference = values;
        auto missing_view = pass;
        missing_view.view = nullptr;
        bool refused = false;
        try {
            pack(engine, missing_view, block, material);
        } catch (const std::runtime_error&) {
            refused = true;
        }
        assert(refused);
    }
    if constexpr (upstream::public_camera_matrix_caches) {
        engine.meshes[0].scaling = {0.01f, 0.01f, 0.01f};
        for (const auto pack : packers) {
            const auto values = pack(engine, pass, block, material);
            assert(values[0] == 0.01f && values[5] == 0.01f && values[10] == 0.01f);
            assert(values[12] == 10 && values[13] == 20 && values[14] == 30);
        }
        engine.meshes[0].scaling = {1.0f, 1.0f, 1.0f};
    }
    for (const auto matrix :
         {Matrix::world, Matrix::world_view, Matrix::world_view_projection, Matrix::view,
          Matrix::projection, Matrix::view_projection, Matrix::camera_position}) {
        block.system_uniforms = {{matrix, 0}};
        block.gather.clear();
        assert(block_is_shared_scene_matrix(block) ==
               (!upstream::public_camera_matrix_caches && matrix == Matrix::view_projection));
    }
    block.gather = {{16, 0, 1}};
    assert(!block_is_shared_scene_matrix(block));
}
/** A lane that is absent is read ToNumber: undefined is NaN, null zero. */
void check_absent_uniform_lanes() {
    const js::Array<std::variant<js::Undefined, js::Null, double>> tagged{0.5, js::Undefined{},
                                                                          js::Null{}};
    const auto lanes = make_shader_uniform_input(tagged);
    assert(lanes.size() == 3 && lanes.load(0) == .5);
    assert(std::isnan(lanes.load(1)) && lanes.load(2) == 0);
    const js::Array<std::optional<double>> unchecked{.25, std::nullopt};
    const auto read = make_shader_uniform_input(unchecked);
    assert(read.size() == 2 && read.load(0) == .25 && std::isnan(read.load(1)));
}
} // namespace bbl::pal
int main() {
    using namespace bbl;
    using namespace bbl::pal;
    Engine engine;
    ModelGeometry geometry;
    ModelVertex local;
    local.position = {1, 2, 3};
    local.normal = {-0.0f, 1, 0};
    local.tangent = {1, 0, 0, -1};
    local.uv = {.2f, .3f};
    local.uv2 = {.4f, .5f};
    local.color = {.6f, .7f, .8f, .9f};
    geometry.vertices = {local};
    MeshRecord mesh;
    mesh.position = {10, 20, 30};
    // The pin uploads the source lanes whatever the mesh's transform.
    const auto packed = mesh_gpu_vertices(geometry, mesh);
    check_position(packed[0], 1, 2, 3);
    assert(std::memcmp(packed[0].normal, &local.normal, sizeof(packed[0].normal)) == 0);
    assert(packed[0].uv[0] == .2f && packed[0].uv2[1] == .5f && packed[0].color[3] == .9f &&
           packed[0].tangent[3] == -1);
    const Scene scene{};
    const auto world = mesh_block_world(scene, engine, mesh);
    assert(world[12] == 10 && world[13] == 20 && world[14] == 30);
    mesh.outer_position = {5, 6, 7};
    const auto moved = mesh_block_world(scene, engine, mesh);
    assert(moved[12] == 15 && moved[13] == 26 && moved[14] == 37);
    // No mesh name selects a quaternion convention: the write is the pin's
    // `rotationQuaternion` store and the dirty mark, for every mesh.
    engine.meshes.resize(2);
    auto& named = engine.meshes[0];
    named.name = "wheel_front";
    named.position = {10, 20, 30};
    named.scaling = {2, 3, 4};
    named.parented_meshes.push_back(MeshHandle{1});
    const auto version = named.transform_version;
    const auto child_version = engine.meshes[1].transform_version;
    set_mesh_rotation_quaternion(engine, MeshHandle{0}, {.1f, .2f, .3f, .9f});
    assert(named.has_rotation_quaternion && named.rotation_quaternion.x == .1f &&
           named.rotation_quaternion.y == .2f && named.rotation_quaternion.z == .3f &&
           named.rotation_quaternion.w == .9f);
    assert(named.position.x == 10 && named.position.y == 20 && named.position.z == 30);
    assert(named.scaling.x == 2 && named.scaling.y == 3 && named.scaling.z == 4);
    assert(named.transform_version == version + 1 &&
           engine.meshes[1].transform_version == child_version + 1);
    check_shared_geometry();
    check_shader_blocks();
    check_absent_uniform_lanes();
}
