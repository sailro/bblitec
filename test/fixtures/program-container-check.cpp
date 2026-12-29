#include <bblite/runtime.hpp>

#include "program.hpp"
#include "scene_container.hpp"

#include <algorithm>
#include <iostream>
#include <optional>
#include <stdexcept>
#include <vector>

namespace {
std::optional<bbl::Scene> watched;
}

namespace bbl {

Engine create_engine(EngineOptions) { return {}; }

Scene create_scene_context(Engine& engine) {
    Scene scene;
    scene.engine = &engine;
    watched = scene;
    return scene;
}

MeshHandle create_box(Engine& engine, BoxOptions) {
    engine.meshes.emplace_back();
    return MeshHandle{static_cast<std::uint32_t>(engine.meshes.size() - 1)};
}

LightHandle create_hemispheric_light(Engine& engine, Vec3, double) {
    engine.lights.emplace_back();
    return LightHandle{static_cast<std::uint32_t>(engine.lights.size() - 1)};
}

CameraHandle create_arc_rotate_camera(Engine& engine, double, double, double, Vec3d) {
    engine.cameras.emplace_back();
    return CameraHandle{static_cast<std::uint32_t>(engine.cameras.size() - 1)};
}

void add_to_scene(Scene& scene, MeshHandle mesh) {
    if (std::ranges::find(scene.meshes, mesh) == scene.meshes.end())
        scene.meshes.push_back(mesh);
}

void add_to_scene(Scene& scene, LightHandle light) {
    std::cout << "+light\n";
    scene.lights.push_back(light);
}

void add_to_scene(Scene& scene, const SceneNodeHandle& node) {
    add_to_scene(scene, std::get<MeshHandle>(node));
}

void remove_from_scene(Scene& scene, MeshHandle mesh) { std::erase(scene.meshes, mesh); }

void remove_from_scene(Scene& scene, LightHandle light) {
    std::cout << "-light\n";
    std::erase(scene.lights, light);
}

std::size_t SceneNodeChildrenView::size() const {
    static_cast<void>(engine_);
    return 0;
}

SceneNodeHandle SceneNodeChildrenView::operator[](std::size_t) const {
    throw std::out_of_range("The nodes of this check have no children.");
}

// What the program does not ask of a node.
Vec3d scene_node_position(Engine&, const SceneNodeHandle&) { return {}; }
Vec3 scene_node_rotation(Engine&, const SceneNodeHandle&) { return {}; }
Vec3 scene_node_scaling(Engine&, const SceneNodeHandle&) { return {}; }
Vec4 scene_node_rotation_quaternion(Engine&, const SceneNodeHandle&) { return {}; }
void set_scene_node_position_component(Engine&, const SceneNodeHandle&, std::size_t, double) {}
void set_scene_node_rotation_component(Engine&, const SceneNodeHandle&, std::size_t, float) {}
void set_scene_node_scaling_component(Engine&, const SceneNodeHandle&, std::size_t, float) {}
void set_scene_node_rotation_quaternion_component(Engine&, const SceneNodeHandle&, std::size_t,
                                                  float) {}

void start_engine(Engine&) {
    const Color4& clear = watched->clear_color;
    std::cout << "clear " << clear.r << ' ' << clear.g << ' ' << clear.b << ' ' << clear.a << '\n';
    watched.reset();
}

} // namespace bbl
