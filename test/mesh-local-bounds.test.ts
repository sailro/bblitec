import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { EnvironmentLowerer } from "../src/lowering/environment-lowerer.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { lowerWorldAabbHelpers } from "../src/lowering/world-bounds-lowerer.js";
import { doubleLiteral } from "../src/cpp-literals.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";
import { nativeUnitSource } from "./unit-native-sources.js";

const tools = optionalNativeFixtureTools(false);

interface PinMesh {
    worldMatrix: Float32Array;
    boundMin?: number[];
    boundMax?: number[];
}

test(
    "scene sizing, bound reads and retirement take a mesh's own bounds, absent ones included",
    { skip: !tools },
    async () => {
        const { computeSceneSize } = await importPinnedModule<{
            computeSceneSize: (scene: { meshes: PinMesh[] }) => {
                groundSize: number;
                skyboxSize: number;
                rootPosition: readonly number[];
            };
        }>("material/pbr/scene-size.js");
        const worldMatrix = new Float32Array([
            1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
        ]);
        const unit = {
            worldMatrix,
            boundMin: [-0.5, -0.5, -0.5],
            boundMax: [0.5, 0.5, 0.5],
        };
        const expect = (mesh: PinMesh): string => {
            const size = computeSceneSize({ meshes: [unit, mesh] });
            return `{${[size.groundSize, size.skyboxSize, ...size.rootPosition].map(doubleLiteral).join(", ")}}`;
        };
        const context = new LoweringContext();
        const environment = new EnvironmentLowerer(context).lowerLoaderAdapter({
            loadEnvironment: true,
            ddsBackground: true,
        }).source;
        const scene = new SceneLowerer(context).lowerCore({
            geometryAccess: true,
        }).source;
        const start = environment.indexOf("struct SceneSize");
        assert.ok(start >= 0);
        runGeneratedProgram(
            tools!,
            "mesh-local-bounds",
            `#include <bblite/runtime.hpp>
#include <bblite/thin_instance.hpp>
#include <cassert>
#include <cmath>
#include <limits>
namespace bbl::upstream {
std::array<float, 16> mesh_world_matrix(const Engine&, const MeshRecord&) {
    return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
}
}
namespace bbl {
${cppRecord(nativeUnitSource("units/world_bounds.hpp"), "struct WorldAabbMesh {")}
${cppFunction(nativeUnitSource("units/world_bounds.hpp"), "inline void read_thin_instance_world_bounds(")}
${cppFunction(nativeUnitSource("units/world_bounds.hpp"), "inline WorldAabbMesh world_aabb_mesh(")}
${lowerWorldAabbHelpers(context, { emptyAccumulator: true })}
struct SceneSize { double ground_size; double skybox_size; std::array<double, 3> root_position; };
${cppFunction(environment, "SceneSize compute_scene_size(")}
${cppFunction(scene, "js::Nullable<js::Array<double>> mesh_bound_min_array(")}
}
int main() {
    using namespace bbl;
    Engine engine;
    Scene scene;
    scene.engine = &engine;
    const auto add = [&](float extent, bool has_bounds) {
        ModelGeometry geometry;
        geometry.vertices.resize(1);
        geometry.bounds_min = {-extent, -extent, -extent};
        geometry.bounds_max = {extent, extent, extent};
        MeshRecord record;
        record.geometry = store_geometry_record(engine, std::move(geometry));
        record.has_bounds = has_bounds;
        const MeshHandle mesh = store_mesh_record(engine, std::move(record));
        scene.meshes.push_back(mesh);
        return mesh;
    };
    const auto check = [&](const std::array<double, 5>& expected) {
        const SceneSize size = compute_scene_size(scene, std::nullopt);
        const std::array<double, 5> actual{size.ground_size, size.skybox_size,
            size.root_position[0], size.root_position[1], size.root_position[2]};
        for (std::size_t lane = 0; lane < 5; ++lane)
            assert(std::abs(actual[lane] - expected[lane]) < 1e-9);
    };
    add(0.5f, true);
    // A .babylon mesh: vertices, and no boundMin or boundMax.
    const MeshHandle mesh = add(100, false);
    check(${expect({ worldMatrix })});
    assert(!mesh_local_bounds(engine, handle_at(engine.meshes, mesh)).minimum);
    // The scene assigns them one after the other.
    handle_at(engine.meshes, mesh).bounds_min_override = Vec3{-50, -50, -50};
    check(${expect({ worldMatrix, boundMin: [-50, -50, -50] })});
    handle_at(engine.meshes, mesh).bounds_max_override = Vec3{10, 20, 30};
    check(${expect({ worldMatrix, boundMin: [-50, -50, -50], boundMax: [10, 20, 30] })});
    assert(mesh_bound_min_array(engine, mesh)->at(0) == -50);
    // Retirement keeps the bounds a mesh has, and gives it none.
    const MeshHandle bounded = add(3, true), unbounded = add(4, false);
    assert(!mesh_bound_min_array(engine, unbounded));
    const MeshName names[]{name_mesh(engine, bounded), name_mesh(engine, unbounded)};
    retire_mesh_record(engine, bounded);
    retire_mesh_record(engine, unbounded);
    assert(mesh_local_bounds(engine, handle_at(engine.meshes, bounded)).maximum->x == 3);
    assert(!mesh_local_bounds(engine, handle_at(engine.meshes, unbounded)).maximum);
}
`,
        );
    },
);
