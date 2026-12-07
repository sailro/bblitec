import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { lowerBabylonMeshConstruction } from "../src/lowering/babylon-mesh-construction.js";
import { importPinnedModuleFetching } from "../src/pinned-shader-composer.js";
import { babylonRenderableCount } from "../src/babylon-asset-features.js";
import { packageBabylonMeshWalks } from "../src/babylon-mesh-walks.js";
import { GLTF_MESH_WALKS } from "../src/gltf-document.js";
import { type JsonObject } from "../src/json-fields.js";
import { runBabylonLoaderCheck } from "./babylon-loader-fixture.js";
import { optionalNativeFixtureTools } from "./native-fixture.js";
import { doctoredContext } from "./doctored-store.js";

test("the complete Babylon loader preserves parent chains, split meshes and root traversal", async (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const geometry = {
        positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
        indices: [0, 1, 2, 0, 2, 1],
    };
    const mesh = (id: string, properties: object = {}) => ({
        id,
        name: id,
        ...geometry,
        ...properties,
    });
    const document = {
        meshes: [
            mesh("leaf", {
                parentId: "mid",
                position: [1, 2, 3],
                rotation: [0.1, -0.2, 0.3],
            }),
            mesh("split", {
                position: [-2, 0, 0],
                subMeshes: [0, 1].map((materialIndex) => ({
                    materialIndex,
                    indexStart: materialIndex * 3,
                    indexCount: 3,
                })),
            }),
            mesh("split-child", { parentId: "split", position: [0, 4, 0] }),
            {
                id: "mid",
                name: "mid",
                parentId: "root",
                rotation: [0.2, 0.3, 0.4],
                scaling: [-1, 2, 0.5],
            },
            mesh("root", {
                position: [2, 3, 4],
                localMatrix: [
                    2, 0, 0, 0, 0, -3, 0, 0, 0, 0, 0.5, 0, 4, 5, 6, 1,
                ],
            }),
            mesh("orphan", {
                parentId: "missing",
                position: [0, 0, 7],
                isVisible: null,
            }),
            mesh("hidden", { isVisible: false }),
            mesh("visible-child", { parentId: "hidden" }),
            {
                id: "container-root",
                name: "container-root",
                position: [9, 0, 0],
            },
            mesh("nested", { parentId: "container-root", position: [0, 5, 0] }),
            { id: "empty-container", name: "empty-container" },
            mesh("empty-submeshes", { subMeshes: [] }),
            mesh("empty-parent-child", { parentId: "empty-submeshes" }),
        ],
    };
    interface PinNode {
        name: string;
        worldMatrix: Float32Array;
        children: PinNode[];
        _gpu?: object;
        _cpuPositions?: Float32Array;
        _cpuNormals?: Float32Array;
    }
    const imported = await importPinnedModuleFetching<{
        loadBabylon(
            engine: object,
            url: string,
            options: object,
        ): Promise<{ entities: PinNode[] }>;
    }>("loader-babylon/load-babylon.js", () =>
        Buffer.from(JSON.stringify(document)),
    );
    const expected: Array<{
        name: string;
        world: number[];
        positions: number[];
        normals: number[];
    }> = [];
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
            "https://fixture/hierarchy.babylon",
            { loadTextures: false },
        );
        const walk = (node: PinNode): void => {
            if (node._gpu)
                expected.push({
                    name: node.name,
                    world: [...node.worldMatrix],
                    positions: [...node._cpuPositions!],
                    normals: [...node._cpuNormals!],
                });
            for (const child of node.children) walk(child);
        };
        loaded.entities.forEach(walk);
        assert.deepEqual(
            expected.map((mesh) => mesh.name),
            [
                "split_sub0",
                "split-child",
                "split_sub1",
                "root",
                "leaf",
                "orphan",
                "visible-child",
                "empty-parent-child",
                "nested",
            ],
        );
        assert.equal(await babylonRenderableCount(document), expected.length);
    } finally {
        imported.release();
    }
    const packed: JsonObject = structuredClone(document);
    await packageBabylonMeshWalks(packed, [
        { kind: "preorder" },
        {
            kind: "source",
            parameter: "container",
            body: `{
            const pending = [...container.entities], meshes = [];
            while (pending.length) {
                const node = pending.shift();
                if (node._gpu) meshes.push(node);
                if (node.children) pending.push(...node.children);
            }
            return meshes;
        }`,
        },
        {
            kind: "source",
            parameter: "container",
            body: `{
            const pending = [...container.entities], meshes = [];
            while (pending.length) {
                const node = pending.pop();
                if (node._gpu) meshes.push(node);
                if (node.children) pending.push(...node.children);
            }
            return meshes;
        }`,
        },
    ]);
    const walks = packed[GLTF_MESH_WALKS] as number[][];
    assert.deepEqual(
        walks[0],
        expected.map((_mesh, index) => index),
    );
    assert.notDeepEqual(walks[0], walks[1]);
    assert.notDeepEqual(walks[1], walks[2]);
    const directory = resolve("artifacts/test-babylon-hierarchy");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "source.json"), JSON.stringify(packed));
    writeFileSync(join(directory, "expected.json"), JSON.stringify(expected));
    writeFileSync(
        join(directory, "containers.json"),
        JSON.stringify({ meshes: [{ id: "container", name: "container" }] }),
    );
    const changedName = lowerBabylonMeshConstruction(
        doctoredContext(
            "src/loader-babylon/load-babylon.ts",
            "subMeshes.length > 1",
            "subMeshes.length > 0",
        ),
    ).replace("construct_babylon_meshes(", "construct_changed_names(");
    const changedVisibility = lowerBabylonMeshConstruction(
        doctoredContext(
            "src/loader-babylon/load-babylon.ts",
            "md.isVisible === false",
            "md.isVisible === true",
        ),
    ).replace("construct_babylon_meshes(", "construct_changed_visibility(");
    runBabylonLoaderCheck(
        native,
        directory,
        `${changedName}\n${changedVisibility}`,
        `    nlohmann::json expected;
    std::ifstream("expected.json") >> expected;
    Engine engine;
    const auto loaded=load_babylon(engine,"source.json");
    const auto& asset=engine.assets.at(loaded.value);
    assert(asset.meshes.size()==expected.size() && engine.meshes.size()==expected.size());
    for(std::size_t index=0;index<asset.meshes.size();++index) {
        const auto& mesh=engine.meshes.at(asset.meshes[index].value);
        const auto& wanted=expected[index];
        assert(mesh.name==wanted.at("name").get<std::string>());
        // The record's own TRS under the parent world its loader recorded is
        // the pin's node worldMatrix.
        auto world=upstream::trs_matrix(mesh);
        if(mesh.parent_world) {
            std::array<double,16> product{};
            upstream::mat4_multiply_into_f64(product,0,*mesh.parent_world,0,world,0);
            world=upstream::narrow_mat4(product);
        }
        for(std::size_t cell=0;cell<16;++cell)
            assert(std::abs(double(world[cell])-wanted.at("world")[cell].get<double>())<2e-6);
        const auto& geometry=engine.geometries.at(mesh.geometry);
        // load-babylon.ts builds a mesh without boundMin/boundMax.
        assert(!mesh.has_bounds);
        assert(engine.materials.at(mesh.material.value).standard_material);
        assert(!mesh.receives_shadows);
        assert(geometry.vertices.size()*3==wanted.at("positions").size());
        for(std::size_t vertex=0;vertex<geometry.vertices.size();++vertex) {
            // The pin uploads the source lanes untransformed.
            const auto& normal=geometry.vertices[vertex].normal;
            const std::array<float,3> normal_lanes{normal.x,normal.y,normal.z};
            const auto& position=geometry.vertices[vertex].position;
            const std::array<float,3> position_lanes{position.x,position.y,position.z};
            for(std::size_t lane=0;lane<3;++lane) {
                assert(normal_lanes[lane]==wanted.at("normals")[vertex*3+lane].get<float>());
                assert(position_lanes[lane]==wanted.at("positions")[vertex*3+lane].get<float>());
            }
        }
    }
    const auto walks=nlohmann::json::parse(R"(${JSON.stringify(walks)})");
    for(std::size_t index=0;index<walks.size();++index) {
        const auto collected=asset_mesh_walk(engine,loaded,index);
        for(std::size_t mesh=0;mesh<collected.size();++mesh)
            assert(collected[mesh]==asset.meshes.at(walks[index][mesh].get<std::size_t>()));
    }
    AssetRecord light_asset;
    load_babylon_lights(engine,light_asset,Json::parse(R"({"lights":[{"type":0,"position":[1,2,3],"intensity":16777217}]})"));
    const auto direct=create_point_light(engine,{1,2,3},16777217);
    assert(engine.lights.at(light_asset.lights.at(0).value).intensity==engine.lights.at(direct.value).intensity);
    const auto containers=load_babylon(engine,"containers.json");
    assert(engine.assets.at(containers.value).meshes.empty());
    Json input;
    std::ifstream("source.json")>>input;
    for(const bool visibility:{false,true}) {
        Engine changed;
        std::vector<BabylonHierarchyNode> nodes;
        BabylonNodeMap node_map;
        std::unordered_map<std::string,std::vector<std::size_t>> meshes_by_id;
        std::vector<std::size_t> all_meshes;
        (visibility?construct_changed_visibility:construct_changed_names)(changed,input.at("meshes"),{},{},nodes,node_map,meshes_by_id,all_meshes);
        if(visibility) {
            assert(changed.meshes.size()==expected.size()+1);
            assert(std::any_of(changed.meshes.begin(),changed.meshes.end(),[](const auto& mesh){return mesh.name=="hidden";}));
        } else {
            assert(changed.meshes.size()==expected.size());
            assert(std::all_of(changed.meshes.begin(),changed.meshes.end(),[](const auto& mesh){return mesh.name.find("_sub")!=std::string::npos;}));
        }
    }`,
    );
});
