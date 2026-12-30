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
std::size_t ticks = 0;
} // namespace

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

LightHandle create_hemispheric_light(Engine& engine, Vec3d, double) {
    engine.lights.emplace_back();
    return LightHandle{static_cast<std::uint32_t>(engine.lights.size() - 1)};
}

CameraHandle create_arc_rotate_camera(Engine& engine, double alpha, double beta, double radius,
                                      Vec3d) {
    CameraRecord& camera = engine.cameras.emplace_back();
    camera.alpha = alpha;
    camera.beta = beta;
    camera.radius = radius;
    return CameraHandle{static_cast<std::uint32_t>(engine.cameras.size() - 1)};
}

AssetHandle load_gltf(Engine& engine, const std::string&) {
    const std::uint32_t asset = static_cast<std::uint32_t>(engine.assets.size());
    AssetRecord& record = engine.assets.emplace_back();
    record.has_synthetic_root = true;
    record.meshes = {create_box(engine, {})};
    record.lights = {create_hemispheric_light(engine, {}, 1.0)};
    record.camera = create_arc_rotate_camera(engine, 0.0, 0.0, 1.0, {});
    record.has_camera = true;
    record.animation_tick = [](double) { ++ticks; };
    record.animation_tick_group = [](std::size_t, double, bool) { ++ticks; };
    record.animation_groups = {
        AnimationGroupHandle{static_cast<std::uint32_t>(engine.animation_groups.size())}};
    engine.animation_groups.emplace_back().asset = asset;
    // A loader feature's wiring, which it undoes when the container leaves the scene.
    record.scene_setup = js::Callback<void(Scene&)>([&engine, asset](Scene& scene) {
        const js::Callback<void()> cleanup([] { std::cout << "cleanup\n"; });
        engine.assets.at(asset).scene_cleanups[scene.state] = cleanup;
        scene.disposables.push_back(cleanup);
    });
    return AssetHandle{asset};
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
    if (std::holds_alternative<AssetHandle>(node))
        throw std::runtime_error("A container is added as its root.");
    add_to_scene(scene, std::get<MeshHandle>(node));
}

void remove_from_scene(Scene& scene, MeshHandle mesh) {
    if (const auto found = std::ranges::find(scene.meshes, mesh); found != scene.meshes.end())
        scene.meshes.erase(found);
}

void remove_from_scene(Scene& scene, LightHandle light) {
    std::cout << "-light\n";
    if (const auto found = std::ranges::find(scene.lights, light); found != scene.lights.end())
        scene.lights.erase(found);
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

std::string asset_path(const std::string& name) { return name; }

void defer_start_continuation(Engine&, std::function<void()> callback) { callback(); }

/** Runs frames, collecting what nothing keeps after each, and says what the scene shows. */
void start_engine(Engine& engine) {
    for (int frame = 0; frame < 5; ++frame) {
        ticks = 0;
        run_scene_before_render(*watched, 16.0);
        js::collect_cycles();
        std::cout << "ticks " << ticks << ", assets " << engine.assets.size() << '\n';
    }
    const Color4 clear = watched->clear_color;
    std::cout << "disposables " << watched->disposables.size() << '\n';
    std::cout << "clear " << clear.r << ' ' << clear.g << ' ' << clear.b << ' ' << clear.a << '\n';
}

} // namespace bbl
