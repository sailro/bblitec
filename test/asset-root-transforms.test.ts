import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { compileSource } from "../src/compiler.js";
import { assetRootTransformSource } from "../src/lowering/asset-root-transform.js";
import { LoweringContext } from "../src/lowering/context.js";
import {
    LightLowerer,
    lowerLightHierarchy,
} from "../src/lowering/light-lowerer.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { GltfLowerer } from "../src/lowering/gltf-lowerer.js";
import { probeValue, rightHandedProbes } from "./right-handed-process.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);
interface Vector {
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): void;
}
interface Quaternion extends Omit<Vector, "set"> {
    w: number;
    set(x: number, y: number, z: number, w: number): void;
}
interface Root {
    position: Vector;
    rotation: Vector;
    scaling: Vector;
    rotationQuaternion: Quaternion;
    worldMatrix: ArrayLike<number>;
}

/**
 * Runs a build's imported root setters (`source`) natively against the
 * pinned SceneNode its loader starts the root edit as (`start`, the pin's
 * glTF root scaling): each edit's TRS, Euler cache, world matrix, the
 * flattened meshes' outer transform and a parented light.
 */
async function checkRootTransforms(
    name: string,
    source: string,
    start: readonly [number, number, number],
): Promise<void> {
        const { createSceneNode } = await importPinnedModule<{
            createSceneNode(this: void, name: string, ...trs: number[]): Root;
        }>("scene/scene-node.js");
        const root = createSceneNode("root", 0, 0, 0, 0, 0, 0, 1, ...start);
        const { createPointLight } = await importPinnedModule<{
            createPointLight(
                this: void,
                position: [number, number, number],
            ): Root & { parent: Root | null };
        }>("light/point-light.js");
        const light = createPointLight([-0.5, 0.25, 1]);
        light.parent = root;
        const output = resolve(`artifacts/${name}`);
        mkdirSync(output, { recursive: true });
        const context = new LoweringContext();
        const headers = join(output, "bblite/upstream");
        mkdirSync(headers, { recursive: true });
        writeFileSync(
            join(headers, "pinned_matrix.hpp"),
            pinnedMatrixHeader(context),
        );
        const lightMatrix = new LightLowerer(context).lowerMatrix();
        writeFileSync(join(headers, "light_matrix.hpp"), lightMatrix.header);
        writeFileSync(
            join(headers, "pinned_world_transform.hpp"),
            pinnedWorldTransformHeader(context),
        );
        // The light hierarchy's mesh and transform-node arms, which a light
        // under an imported root never reaches.
        writeFileSync(
            join(headers, "renderer_plan.hpp"),
            `#pragma once
#include <bblite/runtime.hpp>
#include <stdexcept>
namespace bbl::upstream {
inline std::array<float, 16> mesh_world_matrix(const Engine&, const MeshRecord&) { throw std::logic_error("mesh parent"); }
inline std::array<float, 16> transform_node_world(const Engine&, TransformNodeHandle) { throw std::logic_error("node parent"); }
}
`,
        );
        const steps: string[] = [];
        function snapshot(cpp: string) {
            const rotation = root.rotation;
            const quaternion = root.rotationQuaternion;
            const scaling = root.scaling;
            const expected = [
                rotation.x,
                rotation.y,
                rotation.z,
                quaternion.x,
                quaternion.y,
                quaternion.z,
                quaternion.w,
            ];
            steps.push(`${cpp}
        {
            const auto euler = bbl::asset_root_rotation(engine, asset);
            const auto q = engine.assets[0].root_rotation_quaternion;
            const std::array<double, 7> observed{euler.x, euler.y, euler.z, q.x, q.y, q.z, q.w};
            const std::array<double, 7> expected{${expected.join(",")}};
            for (std::size_t i=0; i<7; ++i) assert(std::abs(observed[i]-expected[i]) < 1e-12);
            const auto s = engine.assets[0].root_scaling;
            assert(s.x == ${scaling.x} && s.y == ${scaling.y} && s.z == ${scaling.z});
            const auto world = bbl::asset_root_world_matrix(engine, asset);
            const std::array<float, 16> expected_world{${Array.from(
                root.worldMatrix,
            )
                .map((x) => context.floatLiteral(x))
                .join(",")}};
            for (std::size_t i=0; i<16; ++i) assert(std::abs(world[i]-expected_world[i]) < 1e-5f);
            auto corrected = bbl::upstream::outer_transform_matrix(engine.meshes[0]);
            // The flattened worlds carry the start root, which the outer transform replaces: compose it back.
            for (std::size_t row=0; row<4; ++row) corrected[row] *= ${start[0]};
            for (std::size_t i=0; i<16; ++i) assert(std::abs(corrected[i]-expected_world[i]) < 1e-5f);
            const auto light_world = bbl::upstream::light_world_matrix(engine.lights[0]);
            const std::array<float, 16> expected_light{${Array.from(
                light.worldMatrix,
            )
                .map((x) => context.floatLiteral(x))
                .join(",")}};
            for (std::size_t i=0; i<16; ++i) assert(std::abs(light_world[i]-expected_light[i]) < 1e-5f);
        }`);
        }
        root.position.set(1, 2, -8);
        root.scaling.set(14, 14, 14);
        root.rotation.set(0, Math.PI / 3, 0);
        snapshot(
            "bbl::set_asset_root_position(engine, asset, {1,2,-8}); bbl::set_asset_root_scaling(engine, asset, {14,14,14}); bbl::set_asset_root_rotation(engine, asset, {0,std::numbers::pi/3,0});",
        );
        root.rotationQuaternion.set(0.2, 0.3, -0.1, 0.9);
        snapshot(
            "bbl::set_asset_root_rotation_quaternion(engine, asset, {.2,.3,-.1,.9});",
        );
        root.rotation.x += 0.05;
        snapshot(
            "bbl::set_asset_root_rotation_component(engine, asset, 0, bbl::asset_root_rotation(engine, asset).x + .05);",
        );
        root.scaling.x = 0;
        root.position.y = 4;
        snapshot(
            "bbl::set_asset_root_scaling_component(engine, asset, 0, 0); bbl::set_asset_root_position_component(engine, asset, 1, 4);",
        );
        root.scaling.set(-2, 3, 4);
        root.rotationQuaternion.w = 0.8;
        snapshot(
            "bbl::set_asset_root_scaling(engine, asset, {-2,3,4}); bbl::set_asset_root_rotation_quaternion_component(engine, asset, 3, .8);",
        );
        runGeneratedProgram(
            tools!,
            name,
            `#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/js_data.hpp>
#include <cassert>
#include <numbers>
namespace bbl {
AssetRecord& asset_record(Engine& engine, std::uint32_t asset) {return engine.assets.at(asset);}
void mark_mesh_dirty(Engine& engine, MeshHandle mesh) {++engine.meshes.at(mesh.value).transform_version;}
${source}
}
${lightMatrix.source}
${lowerLightHierarchy(context).source}
int main() {
    bbl::Engine engine;
    engine.assets.emplace_back(); engine.meshes.emplace_back();
    engine.assets[0].root_scaling = {${start.join(",")}};
    engine.assets[0].meshes.push_back(bbl::MeshHandle{0});
    const bbl::AssetHandle asset{0};
    assert(bbl::cloned_asset_container(bbl::SceneNodeHandle{asset}) == asset);
    bool refused = false;
    try { (void)bbl::cloned_asset_container(bbl::SceneNodeHandle{bbl::MeshHandle{0}}); }
    catch (const std::runtime_error&) { refused = true; }
    assert(refused);
    refused = false;
    try { (void)bbl::asset_container_root(engine, asset); }
    catch (const std::runtime_error&) { refused = true; }
    assert(refused);
    engine.assets[0].has_synthetic_root = true;
    assert(bbl::asset_container_root(engine, asset) == asset);
    engine.lights.emplace_back();
    engine.lights[0].position = {-.5f,.25f,1};
    bbl::set_light_parent(engine, bbl::LightHandle{0}, bbl::SceneNodeHandle{asset});
    assert(engine.assets[0].parented_lights.size() == 1);
    ${steps.join("\n")}
    assert(engine.meshes[0].transform_version > 5);
    bbl::set_light_parent(engine, bbl::LightHandle{0}, bbl::SceneNodeHandle{bbl::AssetHandle{}});
    assert(!engine.lights[0].parent_world_matrix);
    assert(engine.assets[0].parented_lights.empty());
    assert(bbl::upstream::light_world_matrix(engine.lights[0])[12] == -.5f);
}
`,
            { flags: ["/O2", "/I", output] },
        );
}

test(
    "imported root transforms and Euler cache match the pinned SceneNode",
    { skip: !tools },
    () =>
        checkRootTransforms(
            "asset-root-transforms-check",
            assetRootTransformSource(new LoweringContext(), false, true),
            [-1, 1, 1],
        ),
);

test(
    "a right-handed build's imported root starts unmirrored, its scaling read and written as the pin's",
    { skip: !tools },
    async () => {
        const [rightHanded, source, loader] = rightHandedProbes([
            { probe: "rightHanded" },
            { probe: "assetRootTransform" },
            { probe: "gltfLoaderAdapter" },
        ]);
        assert.equal(probeValue(rightHanded), true);
        // The loader starts the edit as the pin's root, which no axis flips.
        assert.match(
            String(probeValue(loader)),
            /AssetRecord asset;\n {4}asset\.root_scaling = Vec3d\{1, 1, 1\};/,
        );
        assert.match(
            String(probeValue(source)),
            /record\.outer_scaling = \{root\.root_scaling\.x, root\.root_scaling\.y, root\.root_scaling\.z\};/,
        );
        await checkRootTransforms(
            "asset-root-transforms-rh-check",
            String(probeValue(source)),
            [1, 1, 1],
        );
    },
);

test("a left-handed build's loader keeps the record's own start root", () => {
    const loader = new GltfLowerer(new LoweringContext()).lowerLoaderAdapter()
        .source;
    assert.match(loader, /AssetRecord asset;\n {4}js::Callback/);
    assert.match(
        assetRootTransformSource(new LoweringContext(), false, true),
        /record\.outer_scaling = \{-root\.root_scaling\.x, root\.root_scaling\.y, root\.root_scaling\.z\};/,
    );
});

test("glTF root TRS reads, compound stores and matrices retain the source owner", () => {
    const url =
        "data:model/gltf+json;base64," +
        Buffer.from(
            JSON.stringify({
                asset: { version: "2.0" },
                scenes: [{ nodes: [] }],
                scene: 0,
            }),
        ).toString("base64");
    const result =
        compileSource(`import {createEngine,loadGltf} from "@babylonjs/lite";
    const engine=await createEngine({});
    const asset=await loadGltf(engine,${JSON.stringify(url)});
    const root=asset.entities[0]!;
    root.scaling.set(14,14,14);
    root.rotation.set(0,Math.PI/3,0);
    root.rotationQuaternion.set(.2,.3,-.1,.9);
    root.position.y += root.worldMatrix[13]!;
    console.log(root.rotationQuaternion.w, root.rotation.x, root.scaling.x);`);
    assert.match(result.cpp, /set_asset_root_scaling/);
    assert.match(result.cpp, /asset_root_world_matrix_array/);
    assert.match(result.cpp, /asset_transform_component/);
});

test("asset records returned through Promise.all retain imported root identity", () => {
    const result = compileSource(`
        import {createEngine, loadGltf, cloneTransformNode, type EngineContext,
            type AssetContainer, type TransformNode} from "@babylonjs/lite";
        interface Placement { readonly container: AssetContainer; readonly root: TransformNode; placed: boolean; }
        async function load(engine: EngineContext, url: string): Promise<Placement> {
            const container = await loadGltf(engine, url);
            return {container, root: container.entities[0] as TransformNode, placed: false};
        }
        const engine = await createEngine({});
        const [first, second] = await Promise.all([load(engine, "first.glb"), load(engine, "second.glb")]);
        const selected = performance.now() > 0 ? first : second;
        selected.placed = true;
        const clone = cloneTransformNode(selected.root);
        clone.position.set(3, 0, 5);
    `);
    assert.match(result.cpp, /clone_scene_node/);
    assert.match(result.cpp, /set_scene_node_position/);
});

test("an async record result keeps the imported root its field names", () => {
    const result = compileSource(`
        import {createEngine, loadGltf, cloneTransformNode, type EngineContext,
            type SceneNode} from "@babylonjs/lite";
        interface Assets { readonly template: SceneNode; dispose(): void; }
        async function loadAssets(engine: EngineContext): Promise<Assets> {
            const model = await loadGltf(engine, "model.glb");
            let disposed = false;
            return { template: model.entities[0] as SceneNode, dispose(): void { disposed = true; } };
        }
        function instantiate(template: SceneNode, reset = false): SceneNode {
            const root = cloneTransformNode(template);
            if (reset) {
                root._localMatrix = undefined;
                root.position.set(0, 0, 0);
            }
            return root;
        }
        const engine = await createEngine({});
        const assets = await loadAssets(engine);
        instantiate(assets.template, true).position.set(1, 2, 3);
    `);
    assert.match(result.cpp, /clone_asset_root/);
});

test("a widened cloned root is checked when projected to an asset container", () => {
    const result = compileSource(`
        import {createEngine, createSceneContext, loadGltf, cloneTransformNode,
            addToScene, getContainerMeshes, type SceneNode} from "@babylonjs/lite";
        const engine = await createEngine({});
        const scene = createSceneContext(engine);
        const first = await loadGltf(engine, "first.glb");
        const second = await loadGltf(engine, "second.glb");
        const placements: Array<{root: SceneNode}> = [];
        placements.push({root: first.entities[0]!});
        placements.push({root: second.entities[0]!});
        for (const placement of placements) {
            const container = performance.now() > 0
                ? {entities: [cloneTransformNode(placement.root)]}
                : first;
            container.entities[0]!.position.set(1, 2, 3);
            addToScene(scene, container);
            console.log(getContainerMeshes(container).length);
        }
    `);
    assert.match(result.cpp, /cloned_asset_container/);
    assert.match(result.cpp, /clone_scene_node/);
});

test("stored asset containers check the actual loader's synthetic-root ownership", () => {
    const result = compileSource(`
        import {createEngine, loadGltf, loadBabylon, type AssetContainer} from "@babylonjs/lite";
        const engine = await createEngine({});
        const containers: AssetContainer[] = [];
        containers.push(await loadGltf(engine, "first.glb"));
        containers.push(await loadBabylon(engine, "second.babylon", {loadCamera:false,loadTextures:false}));
        const index = Math.floor(performance.now()) % containers.length;
        containers[index]!.entities[0]!.position.set(1, 2, 3);
    `);
    assert.match(result.cpp, /bbl::asset_container_root\(/);
    assert.match(result.cpp, /bbl::set_asset_root_position\(/);
});
