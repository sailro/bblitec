#include "pal_physics_bullet.cpp"
#include "physics.cpp"
#include <bblite/upstream/renderer_plan.hpp>
#include <cmath>
#include <cstdio>
#include <iostream>

namespace bbl::upstream {
std::array<float, 16> mesh_local_matrix(const MeshRecord& mesh) { return mesh_node_local(mesh); }
std::array<float, 16> mesh_world_matrix(const Engine&, const MeshRecord& mesh) {
    return mesh_node_local(mesh);
}
std::array<float, 16> transform_node_world(const Engine& engine, TransformNodeHandle node) {
    return trs_matrix(engine.transform_nodes[node.value]);
}
} // namespace bbl::upstream

namespace {
int failures = 0;

void turned(const bbl::upstream::PhysicsBody& body, const char* what) {
    // rotation.z = 0.5, as the quaternion HP_Body_SetQTransform takes.
    const double expected[4] = {0, 0, std::sin(0.25), std::cos(0.25)};
    const auto transform = bbl::pal::physics_body_get_transform(body.handle);
    for (int lane = 0; lane < 4; ++lane) {
        if (std::abs(transform.rotation[lane] - expected[lane]) <= 1e-6)
            continue;
        std::printf("%s rotation[%d]: %.9g, the node has %.9g\n", what, lane,
                    transform.rotation[lane], expected[lane]);
        ++failures;
    }
}
} // namespace

int main() {
    using namespace bbl;
    using namespace bbl::upstream;
    Engine engine;
    Scene scene;
    scene.engine = &engine;
    scene.fixed_delta_ms = 20;
    auto world = create_havok_world(scene, {0, -10, 0});

    engine.meshes.emplace_back();
    engine.meshes[0].rotation.z = 0.5f;
    engine.transform_nodes.emplace_back();
    engine.transform_nodes[0].rotation.z = 0.5f;
    turned(
        create_physics_body(world, physics_node(MeshHandle{0}), PhysicsMotionType::STATIC, false),
        "mesh");
    turned(create_physics_body(world, PhysicsNodeRef{TransformNodeHandle{0, 0, nullptr}},
                               PhysicsMotionType::STATIC, false),
           "transform node");

    // The step's pose is a transform write: it takes the node back from the
    // raw matrix setParent kept.
    engine.meshes.emplace_back();
    engine.meshes[1].position.y = 5;
    engine.meshes[1].local_matrix = trs_matrix(engine.meshes[1]);
    const auto falling =
        create_physics_body(world, physics_node(MeshHandle{1}), PhysicsMotionType::DYNAMIC, false);
    PhysicsShape shape;
    shape.handle = pal::physics_shape_create_sphere({0, 0, 0}, 0.5);
    set_physics_body_shape(world, falling, shape);
    set_physics_body_mass(world, falling, 1);
    scene.before_render.front()(20);
    if (engine.meshes[1].local_matrix || !(engine.meshes[1].position.y < 5)) {
        std::printf("the integrated pose is not the node's transform: y %.9g, raw matrix %s\n",
                    engine.meshes[1].position.y, engine.meshes[1].local_matrix ? "kept" : "gone");
        ++failures;
    }
    // A .babylon mesh has vertices and no boundMin/boundMax: the pin sizes
    // its shape from the unit box it falls back to.
    engine.geometries.emplace_back();
    engine.geometries[0].bounds_min = {-7, -7, -7};
    engine.geometries[0].bounds_max = {7, 7, 7};
    engine.meshes.emplace_back();
    engine.meshes[2].geometry = 0;
    const double mass = pal::physics_shape_default_mass(
        create_physics_aggregate(world, MeshHandle{2}, PhysicsShapeType::BOX, {}).shape.handle);
    const double unit = pal::physics_shape_default_mass(
        pal::physics_shape_create_box({0, 0, 0}, {0, 0, 0, 1}, {1, 1, 1}));
    if (std::abs(mass - unit) > 1e-6 * unit) {
        std::printf("a mesh without bounds: shape mass %.9g, a unit box has %.9g\n", mass, unit);
        ++failures;
    }
    // A body with no shape has no tensor to derive: setPhysicsBodyMass gives
    // it the isotropic one, stated per unit mass, and the properties form a
    // unit mass and inertia.
    const auto isotropic = [](const PhysicsBody& body, double expected_mass,
                              double expected_inertia, const char* what) {
        const auto properties = pal::physics_body_get_mass_properties(body.handle);
        if (std::abs(properties.mass - expected_mass) <= 1e-6 &&
            std::abs(properties.inertia[1] - expected_inertia) <= 1e-6)
            return;
        std::printf("%s without a shape: mass %.9g, inertia %.9g\n", what, properties.mass,
                    properties.inertia[1]);
        ++failures;
    };
    const auto bare =
        create_physics_body(world, physics_node(MeshHandle{0}), PhysicsMotionType::DYNAMIC, false);
    set_physics_body_mass(world, bare, 3);
    isotropic(bare, 3, 9, "setPhysicsBodyMass");
    set_physics_body_mass_properties(world, bare, {});
    isotropic(bare, 1, 1, "setPhysicsBodyMassProperties");
    if (failures)
        return 1;
    std::cout << "physics-node-records-check: ok\n";
}
