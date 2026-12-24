import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { jsonObject, jsonRecords, jsonString } from "./json.js";
import { GeneratedTree } from "../src/generated-tree.js";
import { BillboardLowerer } from "../src/lowering/billboard-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import type { NodeParticleSystemEmit } from "../src/lowering/node-particle-lowerer.js";
import { SpriteLowerer } from "../src/lowering/sprite-lowerer.js";
import {
    emitUpstreamGenerated,
    type UpstreamEmitOptions,
} from "../src/upstream-lower.js";

class EmittedFiles extends GeneratedTree {
    readonly contents = new Map<string, string>();
    constructor() {
        super(resolve("artifacts/sprite-emission"));
    }
    override write(path: string, data: string | Uint8Array): boolean {
        this.contents.set(
            path,
            typeof data === "string"
                ? data
                : Buffer.from(data).toString("utf8"),
        );
        return true;
    }
    read(path: string): string {
        const result = this.contents.get(path);
        assert.notEqual(result, undefined, path);
        return result!;
    }
}

function options(pure: boolean): UpstreamEmitOptions {
    return {
        idDiagnostics: false,
        shaderPrograms: [],
        spriteCustomShaders: [],
        effects: [],
        pureSpriteVertex: pure,
        plainSpriteLayer: true,
        plainBillboardSystem: false,
        geometryOutputTasks: [],
        postProcessTasks: [],
        postProcessShaders: [],
        postProcessComposites: [],
        gpuDeformation: false,
        morphStorage: false,
        nonTrianglePrimitives: false,
        gaussianSplats: false,
        compressedImages: false,
        nodeVisibility: false,
        gltfNodeVisibility: false,
        animationPointer: false,
        animationPointerMaterials: false,
        transmission: false,
        selectedMaterialVariant: "",
        standardLightLists: false,
        imageBasedLighting: false,
        gpuInstancing: false,
        gpuInstanceColors: false,
        punctualLights: false,
        clearcoat: false,
        sheen: false,
        iridescence: false,
        specularGlossiness: false,
        dispersion: false,
        occlusionUv2: false,
    };
}

test("upstream emission publishes only reached sprite programs and their pinned origins", () => {
    const context = new LoweringContext(),
        sprites = new SpriteLowerer(context);
    const provenance = context.provenance(
        "src/sprite/sprite-pipeline.ts",
        "makeSpriteWgsl",
    );
    const origins = [
        {
            modulePath: "src/sprite/sprite-scene.ts",
            symbolName: "addDepthHostedSpriteLayerToScene",
        },
        {
            modulePath: "src/sprite/sprite-renderable.ts",
            symbolName: "buildSpriteRenderable",
        },
        {
            modulePath: "src/render/alpha-to-coverage.ts",
            symbolName: "setAlphaToCoverage",
        },
    ];
    for (const pure of [false, true])
        for (const depth of [false, true])
            for (const scroll of [false, true]) {
                const tree = new EmittedFiles();
                emitUpstreamGenerated(
                    tree.root,
                    [
                        "core",
                        "sprite:2d",
                        "renderer:sprite",
                        ...(depth ? ["sprite:2d-depth-host"] : []),
                        ...(scroll ? ["sprite:uv-scroll"] : []),
                    ],
                    options(pure),
                    tree,
                );
                // Each reached permutation's program is the pin's module,
                // deployed whole under its fragment stem, the vertex stem
                // compiling from it.
                const expected = new Map<string, string>();
                for (const [reached, depthHosted, stem] of [
                    [pure, false, "sprite"],
                    [depth, true, "sprite_depth"],
                ] as const) {
                    if (!reached) continue;
                    for (const uvScroll of scroll ? [false, true] : [false]) {
                        expected.set(
                            `upstream/shaders/${stem}${uvScroll ? "_uvscroll" : ""}.frag.native.wgsl`,
                            `// ${provenance}\n${sprites.module({ hasDepth: depthHosted, uvScroll })}`,
                        );
                    }
                }
                assert.deepEqual(
                    new Map(
                        [...tree.contents].filter(
                            ([path]) =>
                                path.includes("/sprite") &&
                                path.endsWith(".native.wgsl"),
                        ),
                    ),
                    expected,
                    JSON.stringify({ pure, depth, scroll }),
                );
                const composition = jsonObject(
                    JSON.parse(tree.read("upstream/shaders/composition.json")),
                );
                const modules = jsonRecords(composition.modules).filter(
                    (module) => jsonString(module.output).includes("/sprite"),
                );
                assert.deepEqual(
                    modules.map((module) => jsonString(module.output)).sort(),
                    [...expected.keys()].sort(),
                );
                // Both stages enter where the pin's module declares them.
                for (const module of modules) {
                    assert.equal(jsonString(module.entryPoint), "fs");
                    const [vertex] = jsonRecords(module.alsoStages);
                    assert.equal(jsonString(vertex!.entryPoint), "vs");
                    assert.equal(
                        jsonString(vertex!.stem),
                        jsonString(module.output)
                            .slice("upstream/shaders/".length)
                            .replace(".frag.native.wgsl", ".vert"),
                    );
                }
                const manifest = jsonObject(
                    JSON.parse(tree.read("upstream/provenance.json")),
                );
                for (const origin of origins)
                    assert.equal(
                        jsonRecords(manifest.generated).filter(
                            (item) =>
                                item.modulePath === origin.modulePath &&
                                item.symbolName === origin.symbolName,
                        ).length,
                        1,
                    );
            }
    const absent = new EmittedFiles();
    emitUpstreamGenerated(absent.root, ["core"], options(true), absent);
    assert.equal(
        [...absent.contents.keys()].some((path) => path.includes("/sprite")),
        false,
    );
    const manifest = jsonObject(
        JSON.parse(absent.read("upstream/provenance.json")),
    );
    for (const origin of origins)
        assert.equal(
            jsonRecords(manifest.generated).some(
                (item) =>
                    item.modulePath === origin.modulePath &&
                    item.symbolName === origin.symbolName,
            ),
            false,
        );
});

test("upstream emission deploys billboard_particle for ordinary and MultiplyAdd particle systems with particle-shader provenance", () => {
    const context = new LoweringContext();
    const billboards = new BillboardLowerer(context);
    const particleProvenance = context.provenance(
        "src/particle/particle-shader.ts",
        "makeParticleWgsl",
    );
    const makeParticle = (
        blendMode: number,
        exactBlend: boolean,
    ): NodeParticleSystemEmit => ({
        bake: {
            set: 0,
            system: 0,
            capacity: 4,
            blendMode,
            billboardMode: 7,
            isBillboardBased: true,
            renderingGroupId: 0,
            creationOrder: 0,
            translationPivot: [0, 0],
            textureMask: [1, 1, 1, 1],
            updateSpeed: 0,
            stepIsIdentity: true,
            texture: {
                url: "flare.png",
                invertY: false,
                sceneAssigned: false,
                width: 64,
                height: 64,
            },
            spriteSheet: null,
            alive: 0,
            positions: [],
            sizeColumns: { size: [], scaleX: [], scaleY: [] },
            colors: [],
            rotations: [],
            frames: null,
        },
        exactBlend,
        textureAsset: "flare.png",
    });

    const cases: ReadonlyArray<{
        name: string;
        blendMode: number;
        exactBlend: boolean;
        expectedStems: readonly string[];
    }> = [
        {
            name: "ordinary blend",
            blendMode: 1,
            exactBlend: false,
            expectedStems: ["billboard_particle"],
        },
        {
            name: "exact Multiply",
            blendMode: 3,
            exactBlend: true,
            expectedStems: ["billboard_particle_multiply"],
        },
        {
            name: "exact MultiplyAdd",
            blendMode: 4,
            exactBlend: true,
            expectedStems: [
                "billboard_particle",
                "billboard_particle_multiply",
            ],
        },
    ];

    for (const entry of cases) {
        const tree = new EmittedFiles();
        emitUpstreamGenerated(
            tree.root,
            ["core", "sprite:2d", "sprite:billboard", "particle:node"],
            {
                ...options(false),
                plainSpriteLayer: false,
                plainBillboardSystem: false,
                nodeParticles: [
                    makeParticle(entry.blendMode, entry.exactBlend),
                ],
            },
            tree,
        );
        const emittedBillboardShaders = [...tree.contents.keys()]
            .filter(
                (path) =>
                    path.includes("/billboard") &&
                    path.endsWith(".native.wgsl"),
            )
            .sort();
        assert.deepEqual(
            emittedBillboardShaders,
            entry.expectedStems
                .map((stem) => `upstream/shaders/${stem}.frag.native.wgsl`)
                .sort(),
            entry.name,
        );
        if (entry.expectedStems.includes("billboard_particle")) {
            assert.equal(
                tree.read(
                    "upstream/shaders/billboard_particle.frag.native.wgsl",
                ),
                `// ${particleProvenance}\n${billboards.particleFacingModule(false)}`,
                entry.name,
            );
        }
        if (entry.expectedStems.includes("billboard_particle_multiply")) {
            assert.equal(
                tree.read(
                    "upstream/shaders/billboard_particle_multiply.frag.native.wgsl",
                ),
                `// ${particleProvenance}\n${billboards.particleFacingModule(true)}`,
                entry.name,
            );
        }
        const manifest = jsonObject(
            JSON.parse(tree.read("upstream/provenance.json")),
        );
        assert.equal(
            jsonRecords(manifest.generated).filter(
                (item) =>
                    item.modulePath === "src/particle/particle-shader.ts" &&
                    item.symbolName === "makeParticleWgsl",
            ).length,
            1,
            entry.name,
        );
        assert.equal(
            jsonRecords(manifest.generated).some(
                (item) => item.symbolName === "makeMultiplyWgsl",
            ),
            false,
            entry.name,
        );
    }
});
