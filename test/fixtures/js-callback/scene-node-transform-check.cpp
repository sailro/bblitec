#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <cassert>
#include <iostream>

namespace bbl {
static int mesh_dirty = 0, node_dirty = 0, asset_writes = 0;
void node_trs_written(Engine&, MeshHandle) { ++mesh_dirty; }
Vec3d node_rotation(const Engine& e, MeshHandle h) {
    return upstream::rotation_of(e.meshes[h.value]);
}
Vec3d node_rotation(const Engine& e, TransformNodeHandle h) {
    return upstream::rotation_of(e.transform_nodes[h.value]);
}
Vec4d node_rotation_quaternion(const Engine& e, MeshHandle h) {
    return upstream::rotation_quaternion_of(e.meshes[h.value]);
}
Vec4d node_rotation_quaternion(const Engine& e, TransformNodeHandle h) {
    return upstream::rotation_quaternion_of(e.transform_nodes[h.value]);
}
void set_mesh_rotation(Engine& e, MeshHandle h, Vec3 p) {
    e.meshes[h.value].rotation = p;
    e.meshes[h.value].has_rotation_quaternion = false;
    ++mesh_dirty;
}
void set_mesh_rotation_quaternion(Engine& e, MeshHandle h, Vec4 q) {
    e.meshes[h.value].rotation_quaternion = q;
    e.meshes[h.value].has_rotation_quaternion = true;
    ++mesh_dirty;
}
void set_transform_node_position(Engine& e, TransformNodeHandle h, Vec3d p) {
    e.transform_nodes[h.value].position = p;
    ++node_dirty;
}
void set_transform_node_rotation(Engine& e, TransformNodeHandle h, Vec3 p) {
    e.transform_nodes[h.value].rotation = p;
    e.transform_nodes[h.value].has_rotation_quaternion = false;
    ++node_dirty;
}
void set_transform_node_scaling(Engine& e, TransformNodeHandle h, Vec3 p) {
    e.transform_nodes[h.value].scaling = p;
    ++node_dirty;
}
void set_transform_node_rotation_quaternion(Engine& e, TransformNodeHandle h, Vec4 p) {
    e.transform_nodes[h.value].rotation_quaternion = p;
    e.transform_nodes[h.value].has_rotation_quaternion = true;
    ++node_dirty;
}
static double& axis(Vec3d& p, std::size_t n) { return n == 0 ? p.x : n == 1 ? p.y : p.z; }
void set_asset_root_position_component(Engine& e, AssetHandle h, std::size_t n, double v) {
    axis(e.assets[h.value].root_position, n) = v;
    ++asset_writes;
}
void set_asset_root_rotation_component(Engine& e, AssetHandle h, std::size_t n, double v) {
    axis(e.assets[h.value].root_rotation, n) = v;
    ++asset_writes;
}
void set_asset_root_position(Engine& e, AssetHandle h, Vec3d p) {
    e.assets[h.value].root_position = p;
    ++asset_writes;
}
void set_asset_root_rotation(Engine& e, AssetHandle h, Vec3d p) {
    e.assets[h.value].root_rotation = p;
    ++asset_writes;
}
Vec3d asset_root_rotation(Engine& e, AssetHandle h) { return e.assets[h.value].root_rotation; }
void set_asset_root_scaling(Engine& e, AssetHandle h, Vec3d value) {
    e.assets[h.value].root_scaling = value;
}
void set_asset_root_scaling_component(Engine& e, AssetHandle h, std::size_t component,
                                      double value) {
    axis(e.assets[h.value].root_scaling, component) = value;
}
void set_asset_root_rotation_quaternion(Engine& e, AssetHandle h, Vec4d value) {
    e.assets[h.value].root_rotation_quaternion = value;
}
void set_asset_root_rotation_quaternion_component(Engine& e, AssetHandle h, std::size_t component,
                                                  double value) {
    auto& q = e.assets[h.value].root_rotation_quaternion;
    (component == 0 ? q.x : component == 1 ? q.y : component == 2 ? q.z : q.w) = value;
}
} // namespace bbl

#include "scene-node-transforms.hpp"

int main() {
    using namespace bbl;
    Engine engine;
    engine.meshes.emplace_back();
    engine.transform_nodes.emplace_back();
    engine.assets.emplace_back();
    const SceneNodeHandle mesh = MeshHandle{0}, node = TransformNodeHandle{0},
                          asset = AssetHandle{0};
    assert(mesh == mesh && mesh != node && asset == asset);
    for (const auto& handle : {mesh, node}) {
        set_scene_node_position(engine, handle, {10000000000.25, 2, 3});
        assert(scene_node_position(engine, handle).x == 10000000000.25);
        set_scene_node_rotation(engine, handle, {1, 2, 3});
        assert(scene_node_rotation(engine, handle).y == 2);
        set_scene_node_scaling(engine, handle, {2, 3, 4});
        assert(scene_node_scaling(engine, handle).z == 4);
        set_scene_node_rotation_quaternion(engine, handle, {0, 1, 0, 0});
        assert(scene_node_rotation_quaternion(engine, handle).y == 1);
    }
    assert(mesh_dirty == 4 && node_dirty == 4);
    for (const auto& handle : {mesh, node}) {
        set_scene_node_position_component(engine, handle, 1, 7);
        assert(scene_node_position(engine, handle).x == 10000000000.25);
        assert(scene_node_position(engine, handle).y == 7);
        // The half turn about y written above, as the Euler proxy reads it.
        const Vec3 half_turn = scene_node_rotation(engine, handle);
        set_scene_node_rotation_component(engine, handle, 2, 8);
        assert(scene_node_rotation(engine, handle).x == half_turn.x);
        assert(scene_node_rotation(engine, handle).z == 8);
        set_scene_node_scaling_component(engine, handle, 0, 9);
        assert(scene_node_scaling(engine, handle).x == 9);
        assert(scene_node_scaling(engine, handle).y == 3);
        const Vec4 turned = scene_node_rotation_quaternion(engine, handle);
        assert(turned.y != 1);
        set_scene_node_rotation_quaternion_component(engine, handle, 3, 1);
        assert(scene_node_rotation_quaternion(engine, handle).y == turned.y);
        assert(scene_node_rotation_quaternion(engine, handle).w == 1);
    }
    assert(mesh_dirty == 8 && node_dirty == 8);
    set_scene_node_position(engine, asset, {4, 5, 6});
    set_scene_node_rotation(engine, asset, {1, 2, 3});
    assert(asset_writes == 2 && scene_node_position(engine, asset).y == 5);
    assert(scene_node_rotation(engine, asset).z == 3);
    set_scene_node_position_component(engine, asset, 0, 12);
    assert(scene_node_position(engine, asset).x == 12);
    assert(scene_node_position(engine, asset).y == 5 && asset_writes == 3);
    assert(scene_node_scaling(engine, asset).x == -1);
    set_scene_node_scaling(engine, asset, {1, 1, 1});
    assert(scene_node_scaling(engine, asset).x == 1);
    set_scene_node_rotation_quaternion(engine, asset, {0, 0, 0, 1});
    set_scene_node_scaling(engine, asset, {2, 1, 1});
    assert(scene_node_scaling(engine, asset).x == 2);
    std::cout << "scene-node-transform-check: ok\n";
}
