import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transpileCommonJs } from "../src/typescript-transpile.js";
import { LoweringContext } from "../src/lowering/context.js";
import {
    HOOK_NAMES,
    type LiveGraph,
    type LiveSystemFacts,
    NodeParticleLiveLowerer,
    SLOT_NAMES,
} from "../src/lowering/node-particle-live-lowerer.js";
import {
    NodeParticleLowerer,
    type NodeParticleSystemEmit,
} from "../src/lowering/node-particle-lowerer.js";
import { liveNodeParticleSystemBake } from "../src/cli-generate.js";
import { findRepositoryRoot } from "../src/upstream-source.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { doctoredContext } from "./doctored-store.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

/**
 * The live node-particle lowering over the demo's own graph.
 *
 * The pinned parser and builder run under Node here -- the texture block's
 * load fails inside the pin's own catch, which is the one effect this
 * lowering does not take from the build -- so the facts the bake driver
 * would report come off a real built system, and the lowering is checked
 * against them exactly as generation checks it.
 */
async function lowerDemoGraph(context = new LoweringContext()): Promise<{
    source: string;
    facts: LiveSystemFacts;
}> {
    const root = findRepositoryRoot();
    const text = readFileSync(
        join(root, "corpus/babylon-lite/lab/lite/src/shared/scene262-npe.ts"),
        "utf8",
    );
    const document = JSON.parse(
        text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1),
    ) as { blocks: Array<Record<string, unknown>> };
    // The fixture's own edits (`createNpeSprite2DGraph`), restated as data.
    const textureBlock = document.blocks.find(
        (block) => block.customType === "BABYLON.ParticleTextureSourceBlock",
    )!;
    const systemBlock = document.blocks.find(
        (block) => block.customType === "BABYLON.SystemBlock",
    )!;
    textureBlock.url = "flare.png";
    systemBlock.capacity = 600;
    systemBlock.blendMode = 0;
    systemBlock.updateSpeed = 0.0167;
    const emitRate = (
        systemBlock.inputs as Array<Record<string, unknown>>
    ).find((input) => input.name === "emitRate")!;
    emitRate.value = 90;

    const { parseNodeParticleSource } = await importPinnedModule<{
        parseNodeParticleSource(
            this: void,
            document: object,
        ): {
            blocks: Map<number, LiveGraph["blocks"][number]>;
            systemBlockIds: number[];
        };
    }>("particle/node/npe-parser.js");
    const { buildNodeParticleSet } = await importPinnedModule<{
        buildNodeParticleSet(
            this: void,
            engine: object,
            scene: object,
            graph: object,
            options: { emitter: { x: number; y: number; z: number } },
        ): Promise<{ systems: Array<Record<string, unknown>> }>;
    }>("particle/node/npe-build.js");
    const { createTranslationMat4 } = await importPinnedModule<{
        createTranslationMat4(
            this: void,
            x: number,
            y: number,
            z: number,
        ): Float32Array;
    }>("math/create-translation-mat4.js");
    const graph = parseNodeParticleSource(document);
    const visits: number[] = [];
    const recording = new Map(graph.blocks);
    const plain = recording.get.bind(recording);
    recording.get = (key: number) => {
        visits.push(key);
        return plain(key);
    };
    graph.blocks = recording;
    const set = await buildNodeParticleSet({}, {}, graph, {
        emitter: { x: 0, y: 0, z: 0 },
    });
    const system = set.systems[0]!;
    const systemId = graph.systemBlockIds[0]!;
    const slots = Object.fromEntries(
        SLOT_NAMES.map((slot) => [slot, system[slot] !== null]),
    ) as LiveSystemFacts["slots"];
    const hooks = Object.fromEntries(
        HOOK_NAMES.map((hook) => [hook, system[hook] !== undefined]),
    ) as LiveSystemFacts["hooks"];
    const pivot = system._translationPivot as { x: number; y: number };
    const mask = system._textureMask as {
        r: number;
        g: number;
        b: number;
        a: number;
    };
    const facts: LiveSystemFacts = {
        set: 0,
        system: 0,
        systemBlockId: systemId,
        capacity: (system.buffer as { capacity: number }).capacity,
        emitRate: system.emitRate as number,
        updateSpeed: system.updateSpeed as number,
        blendMode: system.blendMode as number,
        targetStopDuration: system.targetStopDuration as number,
        billboardMode: system._billboardMode as number,
        isBillboardBased: system._isBillboardBased as boolean,
        renderingGroupId: system._renderingGroupId as number,
        creationOrder: system._creationOrder as number,
        translationPivot: [pivot.x, pivot.y],
        textureMask: [mask.r, mask.g, mask.b, mask.a],
        updateSteps: (system.updateSteps as unknown[]).length,
        slots,
        hooks,
        emitter: [0, 0, 0],
        emitterWorldMatrix: Array.from(createTranslationMat4(0, 0, 0)),
        visitOrder: visits,
    };
    const liveGraph: LiveGraph = {
        blocks: [...graph.blocks.values()],
        systemBlockIds: graph.systemBlockIds,
    };
    const lowerer = new NodeParticleLiveLowerer(context);
    const lowered = lowerer.lowerSystem(liveGraph, facts);
    return { source: `${lowerer.sharedSource()}\n${lowered.source}`, facts };
}

const demo = lowerDemoGraph();

test("particle retirement lowers source control and stores across all column widths", async (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native compiler unavailable.");
        return;
    }
    const module = "src/particle/particle-buffer.ts";
    const contexts = [
        new LoweringContext(),
        doctoredContext(
            module,
            "col[i] = col[last]!",
            "col[i] = col[last]! + 0.25",
        ),
        doctoredContext(
            module,
            "const last = --buffer.alive",
            "buffer.alive--; const last = --buffer.alive",
        ),
    ];
    const variants: string[] = [];
    for (const [index, context] of contexts.entries()) {
        const { source } =
            index === 0 ? await demo : await lowerDemoGraph(context);
        const declaration = context.functionDeclaration(
            module,
            "killParticle",
        ).declaration;
        const script = transpileCommonJs(declaration.getText(), module);
        interface Buffer {
            alive: number;
            _all: (Float32Array | Float64Array | Uint32Array)[];
        }
        const sandbox = {
            exports: {} as {
                killParticle(buffer: Buffer, index: number): void;
            },
        };
        runInNewContext(script, sandbox);
        const buffer: Buffer = {
            alive: 4,
            _all: [
                new Float32Array([1.1, 2.2, 3.3, 4.4]),
                new Float64Array([1.1, 2.2, 3.3, 4.4]),
                new Uint32Array([11, 22, 33, 44]),
            ],
        };
        const calls = [0, 1];
        const checks: string[] = [];
        for (const particle of calls) {
            sandbox.exports.killParticle(buffer, particle);
            checks.push(`kill_particle(state, ${particle});
                assert(state.alive == ${buffer.alive});
                assert((state.pos_x == std::vector<float>{${Array.from(
                    buffer._all[0]!,
                )
                    .map((value) => `${value}f`)
                    .join(",")}}));
                assert((state.age == std::vector<double>{${Array.from(buffer._all[1]!).join(",")}}));
                assert((state.id == std::vector<std::uint32_t>{${Array.from(buffer._all[2]!).join(",")}}));`);
        }
        variants.push(`namespace variant_${index} {
            ${cppRecord(source, "struct State")}
            ${cppFunction(source, "void kill_particle(State& state, double i)")}
            void check() {
                State state(4); state.alive = 4;
                state.pos_x = {1.1f, 2.2f, 3.3f, 4.4f};
                state.age = {1.1, 2.2, 3.3, 4.4}; state.id = {11,22,33,44};
                ${checks.join("\n")}
            }
        }`);
    }
    const directory = resolve("artifacts/node-particle-retirement");
    mkdirSync(directory, { recursive: true });
    const cpp = join(directory, "check.cpp"),
        executable = join(directory, "check.exe");
    writeFileSync(
        cpp,
        `#include <bblite/runtime.hpp>\n#include <bblite/js_data.hpp>\n#include <cassert>\nusing namespace bbl;\n${variants.join("\n")}\nint main(){${contexts.map((_, index) => `variant_${index}::check();`).join("")}}`,
    );
    runNativeFixtureCompiler(tools, [
        "/O2",
        cpp,
        `/Fo${directory}/`,
        `/Fe${executable}`,
    ]);
    assert.equal(
        execFileSync(executable, { encoding: "utf8", windowsHide: true }),
        "",
    );
});

test("the live lowering derives the executed pin's own build", async () => {
    const { facts } = await demo;
    assert.equal(facts.updateSteps, 2);
    assert.deepEqual(Object.values(facts.slots), [
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
    ]);
    assert.ok(Object.values(facts.hooks).every((installed) => !installed));
});

test("the simulation loop keeps the pin's creation order and emission count", async () => {
    const { source } = await demo;
    const createNew = source.slice(source.indexOf("void create_new("));
    const order = [
        "create_life_time",
        "create_position",
        "create_direction",
        "create_emit_power",
        "create_size",
        "create_angle",
        "create_color",
        "create_color_dead",
    ].map((slot) => createNew.indexOf(`${slot}(state, i)`));
    assert.ok(
        order.every((index, position) => index > (order[position - 1] ?? -1)),
    );
    // `emission >> 0` is ECMAScript ToInt32, not a C++ cast.
    assert.match(source, /bbl::js::shift_right\(emission, 0\.0\)/);
    // Absent hooks fold away rather than emitting a null test.
    assert.doesNotMatch(
        source,
        /_prepareFrame|_emitRateGetter|_writeColorDead/,
    );
    // The two update steps in graph order: colour before position.
    assert.match(
        source,
        /update_steps = \{\s*&update_step_35,\s*&update_step_40\}/,
    );
});

test("per-particle closures are lowered with their shapes folded", async () => {
    const { source } = await demo;
    // The PerParticle lock: the mode folded, the id read, the draw stored.
    assert.match(
        source,
        /if \(\(\(false\) \|\| \(state\.b8_current_lock_id != lockId\)\)\) \{\s*\{\s*state\.b8_current_lock_id = lockId;\s*\}\s*state\.b8_stored = draw_b8\(state, i\);/,
    );
    // A scalar random draws through the pin's own randomBetween over the
    // pinned generator.
    assert.match(source, /double npe_random_between\(/);
    assert.match(source, /bbl::js::random_js\(\)/);
    // A colour math block: the shape test folded to the Color4 arm, the
    // operation a constant argument of the pin's own applyScalar.
    assert.match(
        source,
        /state\.b32_c4\.a = npe_apply_scalar\(0\.0, state\.b32_c4\.a, r\.a\);/,
    );
    // The box shape draws each component through randomRange and transforms
    // by the emitter matrix the executed pin composed.
    assert.match(source, /npe_random_range\(minX, maxBox\.x\)/);
    assert.match(
        source,
        /npe_transform_coordinates_to_ref\(rx, ry, rz, emitter_world_matrix, state\.b27_scratch\)/,
    );
    // A stored vector draw takes the shape the body assigns, not the
    // number the pin initialises the cell with.
    assert.match(source, /Vec2d b14_stored\{\};/);
    // Typed-array stores round at the pin's widths: f32 columns, f64 age.
    assert.match(
        source,
        /state\.pos_x\[static_cast<std::size_t>\(i\)\] = static_cast<float>\(v\.x\);/,
    );
    assert.match(
        source,
        /state\.age\[static_cast<std::size_t>\(i\)\] = \(previousAge \+ stepSpeed\);/,
    );
});

test("a graph variant the lowering does not cover refuses by name", async () => {
    const lowerer = new NodeParticleLiveLowerer(new LoweringContext());
    const graph: LiveGraph = {
        blocks: [
            {
                id: 1,
                className: "SystemBlock",
                name: "system",
                inputs: [
                    {
                        name: "emitRate",
                        targetBlockId: 2,
                        targetConnectionName: "output",
                    },
                ],
                serialized: { capacity: 4 },
            },
            {
                id: 2,
                className: "ParticleInputBlock",
                name: "rate",
                inputs: [],
                serialized: { type: 2, value: 3 },
            },
        ],
        systemBlockIds: [1],
    };
    const facts: LiveSystemFacts = {
        set: 0,
        system: 0,
        systemBlockId: 1,
        capacity: 4,
        emitRate: 3,
        updateSpeed: 0.0167,
        blendMode: 2,
        targetStopDuration: 0,
        billboardMode: 7,
        isBillboardBased: true,
        renderingGroupId: 0,
        creationOrder: 0,
        translationPivot: [0, 0],
        textureMask: [1, 1, 1, 1],
        updateSteps: 0,
        slots: {
            createLifeTime: false,
            createPosition: false,
            createDirection: false,
            createEmitPower: false,
            createSize: false,
            createAngle: false,
            createColor: false,
            createColorDead: false,
        },
        hooks: {
            _emitRateGetter: true,
            _prepareFrame: false,
            _spriteSheet: false,
            _resetParticle: false,
            _writeColorDead: false,
            _suppressInitialDirectionCapture: false,
            _seedLocalPosition: false,
            _registerBillboard: false,
        },
        emitter: [0, 0, 0],
        emitterWorldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        visitOrder: [1, 2],
    };
    assert.throws(
        () => lowerer.lowerSystem(graph, facts),
        /does not install 'system\._emitRateGetter'/,
    );
});

test("live lowering evaluates SystemBlock render settings and refuses camera-dependent and non-billboard graphs", () => {
    const lowerer = new NodeParticleLiveLowerer(new LoweringContext());
    const baseFacts = (
        overrides: Partial<LiveSystemFacts> = {},
    ): LiveSystemFacts => ({
        set: 0,
        system: 0,
        systemBlockId: 1,
        capacity: 4,
        emitRate: 10,
        updateSpeed: 0.0167,
        blendMode: 2,
        targetStopDuration: 0,
        billboardMode: 7,
        isBillboardBased: true,
        renderingGroupId: 0,
        creationOrder: 0,
        translationPivot: [0, 0],
        textureMask: [1, 1, 1, 1],
        updateSteps: 0,
        slots: {
            createLifeTime: false,
            createPosition: false,
            createDirection: false,
            createEmitPower: false,
            createSize: false,
            createAngle: false,
            createColor: false,
            createColorDead: false,
        },
        hooks: {
            _emitRateGetter: false,
            _prepareFrame: false,
            _spriteSheet: false,
            _resetParticle: false,
            _writeColorDead: false,
            _suppressInitialDirectionCapture: false,
            _seedLocalPosition: false,
            _registerBillboard: false,
        },
        emitter: [0, 0, 0],
        emitterWorldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        visitOrder: [1],
        ...overrides,
    });
    // SystemBlock render settings (billBoardMode, renderingGroupId, translationPivot, textureMask)
    // are evaluated and cross-checked against facts.
    const settingsGraph: LiveGraph = {
        blocks: [
            {
                id: 1,
                className: "SystemBlock",
                name: "system",
                inputs: [
                    {
                        name: "translationPivot",
                        targetBlockId: null,
                        targetConnectionName: null,
                        value: [0.25, -0.5],
                        valueType: "BABYLON.Vector2",
                    } as LiveGraph["blocks"][number]["inputs"][number],
                    {
                        name: "textureMask",
                        targetBlockId: null,
                        targetConnectionName: null,
                        value: [1, 0.5, 0.25, 0],
                        valueType: "BABYLON.Color4",
                    } as LiveGraph["blocks"][number]["inputs"][number],
                ],
                serialized: {
                    capacity: 4,
                    billBoardMode: 2,
                    renderingGroupId: 2,
                },
            },
        ],
        systemBlockIds: [1],
    };
    const lowered = lowerer.lowerSystem(
        settingsGraph,
        baseFacts({
            billboardMode: 2,
            renderingGroupId: 2,
            translationPivot: [0.25, -0.5],
            textureMask: [1, 0.5, 0.25, 0],
            visitOrder: [1, 1, 1],
        }),
    );
    assert.match(lowered.source, /double billboard_mode = 2\.0;/);
    assert.match(lowered.source, /double rendering_group_id = 2\.0;/);
    // AlignAngleBlock reads ctx.state.scene through getNpeSceneSource and refuses explicitly.
    assert.throws(
        () =>
            lowerer.lowerSystem(
                {
                    blocks: [
                        {
                            id: 1,
                            className: "SystemBlock",
                            name: "system",
                            inputs: [
                                {
                                    name: "particle",
                                    targetBlockId: 2,
                                    targetConnectionName: "output",
                                },
                            ],
                            serialized: { capacity: 4 },
                        },
                        {
                            id: 2,
                            className: "AlignAngleBlock",
                            name: "align",
                            inputs: [],
                            serialized: { alignment: 0 },
                        },
                    ],
                    systemBlockIds: [1],
                },
                baseFacts({ visitOrder: [1, 2, 1, 1, 2] }),
            ),
        /AlignAngleBlock|getNpeSceneSource/,
    );
    // SYS_CAMERA_POSITION (systemSource: 4) reads ctx.state.scene and refuses explicitly.
    assert.throws(
        () =>
            lowerer.lowerSystem(
                {
                    blocks: [
                        {
                            id: 1,
                            className: "SystemBlock",
                            name: "system",
                            inputs: [
                                {
                                    name: "emitRate",
                                    targetBlockId: 2,
                                    targetConnectionName: "output",
                                },
                            ],
                            serialized: { capacity: 4 },
                        },
                        {
                            id: 2,
                            className: "ParticleInputBlock",
                            name: "camPos",
                            inputs: [],
                            serialized: { systemSource: 4 },
                        },
                    ],
                    systemBlockIds: [1],
                },
                baseFacts({ visitOrder: [1, 2, 1, 1, 2] }),
            ),
        /SYS_CAMERA_POSITION|getNpeSceneSource/,
    );
    // Non-billboard systems (isBillboardBased: false) refuse explicitly.
    assert.throws(
        () =>
            lowerer.lowerSystem(
                {
                    blocks: [
                        {
                            id: 1,
                            className: "SystemBlock",
                            name: "system",
                            inputs: [],
                            serialized: {
                                capacity: 4,
                                isBillboardBased: false,
                            },
                        },
                    ],
                    systemBlockIds: [1],
                },
                baseFacts({ isBillboardBased: false, visitOrder: [1, 1, 1] }),
            ),
        /isBillboardBased: false|_localRenderMatrix/,
    );
});

test("node-particle billboard lowerer emits rendering-group metadata and refuses unsupported shader modes", () => {
    const lowerer = new NodeParticleLowerer(new LoweringContext());
    const makeEntry = (
        overrides: Partial<NodeParticleSystemEmit["bake"]> = {},
        exactBlend = false,
    ): NodeParticleSystemEmit => ({
        bake: {
            set: 0,
            system: 0,
            capacity: 4,
            blendMode: 1,
            billboardMode: 7,
            isBillboardBased: true,
            renderingGroupId: 0,
            creationOrder: 0,
            translationPivot: [0, 0],
            textureMask: [1, 1, 1, 1],
            updateSpeed: 0,
            stepIsIdentity: true,
            texture: {
                url: "fixture.png",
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
            ...overrides,
        },
        exactBlend,
        textureAsset: "fixture.png",
    });
    const lowered = lowerer.lower([
        makeEntry({ renderingGroupId: 2, creationOrder: 3 }),
    ]);
    assert.match(lowered.source, /particle_billboard_order\(/);
    assert.match(lowered.source, /particle_billboard_visible\(/);
    assert.match(lowered.source, /particle_billboard_sort_distance\(/);
    assert.match(lowered.source, /particle_billboard_depth_compare\(/);
    // Ordinary and Multiply particle billboards both bind `particle` UBO, so
    // non-default textureMask and translationPivot are lowered for all blends.
    const ordinaryStyled = lowerer.lower([
        makeEntry({
            blendMode: 1,
            textureMask: [1, 0.5, 1, 0],
            translationPivot: [0.25, -0.5],
        }),
    ]);
    assert.match(
        ordinaryStyled.source,
        /\.texture_mask = system\.texture_mask/,
    );
    assert.match(
        ordinaryStyled.source,
        /\.translation_pivot = system\.translation_pivot/,
    );
    const multiply = lowerer.lower([
        makeEntry(
            {
                blendMode: 3,
                textureMask: [1, 0.5, 1, 0],
                translationPivot: [0.5, 0],
            },
            true,
        ),
    ]);
    assert.match(multiply.source, /\.texture_mask = system\.texture_mask/);
    // Unsupported billboard modes and non-billboard systems refuse explicitly.
    for (const bad of [
        { isBillboardBased: false },
        { billboardMode: 2 },
        { billboardMode: 8 },
        { billboardMode: 9 },
    ]) {
        assert.throws(() => lowerer.lower([makeEntry(bad)]), /not lowered/);
    }
});

test("cli-generate live-NPE join preserves SystemBlock render settings and creationOrder", async () => {
    const { facts } = await demo;
    const texture = {
        url: "flare.png",
        invertY: false,
        sceneAssigned: false,
        width: 64,
        height: 64,
    };
    const styledBake = liveNodeParticleSystemBake(
        {
            set: 0,
            system: 0,
            facts: {
                ...facts,
                renderingGroupId: 2,
                creationOrder: 7,
                translationPivot: [0.25, -0.5],
                textureMask: [1, 0.5, 0.25, 0],
                billboardMode: 7,
                isBillboardBased: true,
            },
        },
        texture,
    );
    assert.equal(styledBake.renderingGroupId, 2);
    assert.equal(styledBake.creationOrder, 7);
    assert.deepEqual(styledBake.translationPivot, [0.25, -0.5]);
    assert.deepEqual(styledBake.textureMask, [1, 0.5, 0.25, 0]);
    assert.equal(styledBake.billboardMode, 7);
    assert.equal(styledBake.isBillboardBased, true);

    const lowerer = new NodeParticleLowerer(new LoweringContext());
    const liveGraph: LiveGraph = {
        blocks: [
            {
                id: 1,
                className: "SystemBlock",
                name: "system",
                inputs: [
                    {
                        name: "translationPivot",
                        targetBlockId: null,
                        targetConnectionName: null,
                        value: [0.25, -0.5],
                        valueType: "BABYLON.Vector2",
                    } as LiveGraph["blocks"][number]["inputs"][number],
                    {
                        name: "textureMask",
                        targetBlockId: null,
                        targetConnectionName: null,
                        value: [1, 0.5, 0.25, 0],
                        valueType: "BABYLON.Color4",
                    } as LiveGraph["blocks"][number]["inputs"][number],
                ],
                serialized: {
                    capacity: 4,
                    blendMode: 1,
                    updateSpeed: 0.0167,
                    renderingGroupId: 2,
                },
            },
        ],
        systemBlockIds: [1],
    };
    const baseFacts = {
        ...facts,
        systemBlockId: 1,
        capacity: 4,
        emitRate: 10,
        updateSpeed: 0.0167,
        blendMode: 1,
        targetStopDuration: 0,
        billboardMode: 7,
        isBillboardBased: true,
        renderingGroupId: 2,
        creationOrder: 7,
        translationPivot: [0.25, -0.5] as const,
        textureMask: [1, 0.5, 0.25, 0] as const,
        updateSteps: 0,
        slots: Object.fromEntries(
            SLOT_NAMES.map((name) => [name, false]),
        ) as LiveSystemFacts["slots"],
        hooks: {
            ...(Object.fromEntries(
                HOOK_NAMES.map((name) => [name, false]),
            ) as LiveSystemFacts["hooks"]),
            _prepareFrame: true,
        },
        visitOrder: [1, 1, 1],
    };
    const lowered = lowerer.lower([
        {
            bake: liveNodeParticleSystemBake(
                { set: 0, system: 0, facts: baseFacts },
                texture,
            ),
            exactBlend: false,
            textureAsset: "flare.png",
            live: { graph: liveGraph, facts: baseFacts, provider: true },
        },
    ]);
    // baked_systems[] preserves renderingGroupId, creationOrder, textureMask, and translationPivot.
    assert.match(
        lowered.source,
        /2\.0, 7\.0, Color4\{1\.0f, 0\.5f, 0\.25f, 0\.0f\}, Vec2\{0\.25f, -0\.5f\}/,
    );

    // Unsupported SystemBlock render settings on live billboard systems must refuse.
    for (const unsupported of [
        { isBillboardBased: false },
        { billboardMode: 2 },
        { billboardMode: 8 },
        { billboardMode: 9 },
    ]) {
        const entryFacts = { ...baseFacts, ...unsupported };
        assert.throws(
            () =>
                lowerer.lower([
                    {
                        bake: liveNodeParticleSystemBake(
                            { set: 0, system: 0, facts: entryFacts },
                            texture,
                        ),
                        exactBlend: false,
                        textureAsset: "flare.png",
                        live: {
                            graph: liveGraph,
                            facts: entryFacts,
                            provider: true,
                        },
                    },
                ]),
            /not lowered/,
        );
    }
});
