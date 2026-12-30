import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { importPinnedModuleFetching } from "../src/pinned-shader-composer.js";
import { runBabylonLoaderCheck } from "./babylon-loader-fixture.js";
import { optionalNativeFixtureTools } from "./native-fixture.js";

test("a .babylon mesh culls by its positions' box, though it has no bounds of its own", async (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const mesh = {
        positions: [-2, 0.5, 3, 1, -4, 0, 0, 1, 7, 9, 9, 9],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        indices: [0, 1, 2],
    };
    const document = {
        meshes: [
            { ...mesh, id: "plain", name: "plain" },
            {
                ...mesh,
                id: "baked",
                name: "baked",
                localMatrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, -1, 1],
            },
        ],
    };
    const imported = await importPinnedModuleFetching<{
        loadBabylon(
            engine: object,
            url: string,
            options: object,
        ): Promise<{
            entities: Array<{
                boundMin?: number[];
                boundMax?: number[];
                _cpuPositions: Float32Array;
            }>;
        }>;
    }>("loader-babylon/load-babylon.js", () =>
        Buffer.from(JSON.stringify(document)),
    );
    let expected: number[][][];
    try {
        const loaded = await imported.module.loadBabylon(
            {
                _device: {
                    createBuffer({ size }: { size: number }) {
                        const bytes = new ArrayBuffer(size);
                        return { getMappedRange: () => bytes, unmap() {} };
                    },
                },
            },
            "https://fixture/bounds.babylon",
            { loadTextures: false },
        );
        expected = loaded.entities.map((entity) => {
            assert.equal(entity.boundMin, undefined);
            assert.equal(entity.boundMax, undefined);
            // `computeLocalSphere` of thin-instance-gpu-culling.ts folds these.
            return [Math.min, Math.max].map((fold) =>
                [0, 1, 2].map((axis) =>
                    fold(
                        ...entity._cpuPositions.filter(
                            (_, index) => index % 3 === axis,
                        ),
                    ),
                ),
            );
        });
        assert.equal(expected.length, 2);
    } finally {
        imported.release();
    }
    const directory = resolve("artifacts/test-babylon-mesh-bounds");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "source.json"), JSON.stringify(document));
    writeFileSync(join(directory, "expected.json"), JSON.stringify(expected));
    runBabylonLoaderCheck(
        native,
        directory,
        "",
        `    Json expected;
    std::ifstream("expected.json") >> expected;
    Engine engine;
    const auto loaded=load_babylon(engine,"source.json");
    const auto& meshes=engine.assets.at(loaded.value).meshes;
    assert(meshes.size()==expected.size());
    const auto same=[](const std::optional<Vec3>& corner,const Json& want) {
        return corner && corner->x==want[0].get<float>() && corner->y==want[1].get<float>() && corner->z==want[2].get<float>();
    };
    for(std::size_t index=0;index<meshes.size();++index) {
        auto& record=engine.meshes.at(meshes[index].value);
        assert(!mesh_local_bounds(engine,record).minimum && !mesh_local_bounds(engine,record).maximum);
        // A bound the program assigns leaves the positions' box in charge.
        for(const bool assigned:{false,true}) {
            if(assigned) record.bounds_min_override=record.bounds_max_override=Vec3{100,100,100};
            const auto box=mesh_position_bounds(engine,record);
            assert(same(box.minimum,expected[index][0]) && same(box.maximum,expected[index][1]));
        }
    }`,
    );
});
