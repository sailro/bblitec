import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import {
    importPinnedModule,
    importPinnedModuleFetching,
} from "../src/pinned-shader-composer.js";
import { runBabylonLoaderCheck } from "./babylon-loader-fixture.js";
import { cppFunction, optionalNativeFixtureTools } from "./native-fixture.js";

test("a .babylon light affects each mesh carrying an id its sets name, of its own file or another", async (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const light = {
        type: 0,
        position: [0, 1, 0],
        intensity: 1.1,
        range: 7.3,
        diffuse: [0.1, 0.2, 0.3],
        specular: [0.4, 0.6, 0.7],
    };
    const document = {
        lights: [
            light,
            { ...light, includedOnlyMeshesIds: ["b"] },
            { ...light, includedOnlyMeshesIds: ["absent"] },
            { ...light, includedOnlyMeshesIds: [] },
            { ...light, excludedMeshesIds: ["a"] },
            { ...light, excludedMeshesIds: ["absent"] },
            {
                ...light,
                includedOnlyMeshesIds: ["a"],
                excludedMeshesIds: ["a"],
            },
        ],
        meshes: ["a", "b"].map((id) => ({
            id,
            name: id,
            positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
            normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
            indices: [0, 1, 2],
        })),
    };
    const selection = await importPinnedModule<{
        lightAffectsMesh(light: object, mesh: object): boolean;
    }>("render/mesh-light-selection.js");
    const imported = await importPinnedModuleFetching<{
        loadBabylon(
            engine: object,
            url: string,
            options: object,
        ): Promise<{ entities: Array<{ _gpu?: object }> }>;
    }>("loader-babylon/load-babylon.js", () =>
        Buffer.from(JSON.stringify(document)),
    );
    let expected: boolean[][];
    try {
        const { entities } = await imported.module.loadBabylon(
            {
                _device: {
                    createBuffer({ size }: { size: number }) {
                        const bytes = new ArrayBuffer(size);
                        return { getMappedRange: () => bytes, unmap() {} };
                    },
                },
            },
            "https://fixture/lights.babylon",
            { loadTextures: false },
        );
        const meshes = entities.filter((entity) => entity._gpu);
        expected = entities
            .filter((entity) => !entity._gpu)
            .map((each) =>
                meshes.map((mesh) => selection.lightAffectsMesh(each, mesh)),
            );
    } finally {
        imported.release();
    }
    assert.deepEqual(expected, [
        [true, true],
        [false, true],
        [false, false],
        [true, true],
        [false, true],
        [true, true],
        [true, false],
    ]);
    const directory = resolve("artifacts/test-babylon-light-lists");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "source.json"), JSON.stringify(document));
    writeFileSync(join(directory, "expected.json"), JSON.stringify(expected));
    const render = new RendererLowerer(new LoweringContext()).lowerRenderPlan(
        {},
    ).source;
    runBabylonLoaderCheck(
        native,
        directory,
        cppFunction(render, "bool light_affects_mesh("),
        `    nlohmann::json expected;
    std::ifstream("expected.json") >> expected;
    Engine engine;
    const auto loaded=load_babylon(engine,"source.json");
    // The pin joins ids at each read: the second load's meshes carry them too.
    const auto other=load_babylon(engine,"source.json");
    const auto& asset=engine.assets.at(loaded.value);
    assert(asset.lights.size()==expected.size());
    // The program's own numbers, unrounded.
    const auto& first=engine.lights.at(asset.lights[0].value);
    assert(first.intensity==1.1 && first.range==7.3);
    assert(first.diffuse_color.r==0.1 && first.diffuse_color.g==0.2 && first.diffuse_color.b==0.3);
    assert(first.specular_color.r==0.4 && first.specular_color.g==0.6 && first.specular_color.b==0.7);
    for(std::size_t light=0;light<expected.size();++light)
        for(const auto& meshes:{asset.meshes,engine.assets.at(other.value).meshes})
            for(std::size_t mesh=0;mesh<meshes.size();++mesh)
                if(light_affects_mesh(engine.lights.at(asset.lights[light].value),handle_at(engine.meshes,meshes[mesh]))!=expected[light][mesh].get<bool>())
                    throw std::runtime_error("light "+std::to_string(light)+" mesh "+std::to_string(mesh));`,
    );
});
