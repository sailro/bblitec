// The PBR variants a program with several scenes composes when one of them
// loads no environment: what that scene can draw, and nothing else.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { joinAssetFeatures } from "../src/asset-feature-join.js";
import { emitAssetSpecializations } from "../src/asset-specializer.js";
import { composeScenePipeline } from "../src/compose-pipeline.js";
import { GeneratedTree } from "../src/generated-tree.js";
import { compileIrSource } from "../src/ir/compile.js";

interface Composed {
    /** Distinct pipelines, a vertex and a fragment file each. */
    readonly pipelines: number;
    /** The materials composed without an environment, by creation order. */
    readonly without: readonly number[];
    /** The light arms those compose under. */
    readonly arms: readonly string[];
    /** Whether one of those reads the clustered lights. */
    readonly clusteredWithout: boolean;
}

async function composed(source: string, fileName: string): Promise<Composed> {
    const root = mkdtempSync(join(tmpdir(), "bblitec-environmentless-"));
    try {
        const result = compileIrSource(source, { fileName });
        const documents = new Map();
        const tree = new GeneratedTree(root);
        const assetJoin = await joinAssetFeatures({
            result,
            outputPath: root,
            documents,
            specialization: emitAssetSpecializations(root, [], documents, tree),
            splatHarmonics: undefined,
        });
        const { pinnedVariants } = await composeScenePipeline({
            result,
            documents,
            assetJoin,
            tree,
        });
        const without = pinnedVariants.flatMap((variant) =>
            variant.selectors
                .filter(({ environment }) => environment === false)
                .map((selector) => ({ variant, selector })),
        );
        return {
            pipelines: pinnedVariants.length,
            without: [
                ...new Set(
                    without.map(({ selector }) => selector.materialIndex),
                ),
            ].sort((left, right) => left - right),
            arms: [
                ...new Set(
                    without.map(({ selector }) =>
                        `${selector.lightMode} ${selector.singleLightType}`.trim(),
                    ),
                ),
            ].sort(),
            clusteredWithout: without.some(({ variant }) =>
                JSON.stringify(variant).includes("clusteredLight"),
            ),
        };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

const IMPORTS = `import { addClusteredLightContainer, addToScene, createArcRotateCamera, createBox, createClusteredLightContainer, createClusteredPointLight, createDirectionalLight, createEngine, createHemisphericLight, createPbrMaterial, createSceneContext, createSphere, disposeScene, loadEnvironment, onBeforeRender, registerScene, startEngine, unregisterScene, type EngineContext, type SceneContext } from "babylon-lite";`;

/**
 * A program whose one world, built with its environment and its clustered
 * lights, is made again on a click, \`probe\` running beside it.
 */
const rebuiltWorld = (probe: string): string => `${IMPORTS}
async function setupEnvironment(scene: SceneContext): Promise<void> {
    await loadEnvironment(scene, "https://assets.babylonjs.com/environments/environmentSpecular.env", { skipSkybox: true, skipGround: true, brdfUrl: "/brdf-lut.png" });
}
function kickoff(scene: SceneContext): Promise<void> {
    const environment = setupEnvironment(scene);
    return environment;
}
async function buildWorld(engine: EngineContext, scene: SceneContext): Promise<void> {
    const ready = kickoff(scene);
    scene.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    addToScene(scene, createDirectionalLight([0, -1, 0], 1));
    const lights = createClusteredLightContainer();
    createClusteredPointLight(lights, { position: [0, 1, 0], range: 4, diffuse: [1, 1, 1], intensity: 1 });
    addClusteredLightContainer(scene, lights);
    const box = createBox(engine, 1);
    box.material = createPbrMaterial({ metallicFactor: 0, roughnessFactor: 0.5 });
    addToScene(scene, box);
    const ball = createSphere(engine, { diameter: 1 });
    ball.material = createPbrMaterial({ metallicFactor: 1, roughnessFactor: 0.2, alpha: 0.5 });
    addToScene(scene, ball);
    await ready;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    let scene = createSceneContext(engine);
    await buildWorld(engine, scene);
    const rebuild = async (): Promise<void> => {
        const old = scene;
        unregisterScene(scene);
        scene = createSceneContext(engine);
        await buildWorld(engine, scene);
        await registerScene(scene);
        disposeScene(old);
    };
    canvas.addEventListener("click", () => { void rebuild(); });
    await registerScene(scene);
    ${probe}
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;

/** A scene of the probe's own, which loads no environment. */
const PROBE = `let extra: SceneContext | null = null;
    const start = async (): Promise<void> => {
        if (extra) return;
        extra = createSceneContext(engine, { defaultRenderTask: false });
        let frames = 0;
        onBeforeRender(extra, () => { frames += 1; });
        await registerScene(extra);
    };
    canvas.addEventListener("keydown", () => { void start(); if (extra) disposeScene(extra); });`;

test("composes nothing for a scene that draws nothing beside a world made again with its environment", async () => {
    const alone = await composed(rebuiltWorld(""), "rebuilt-world.ts");
    const probed = await composed(
        rebuiltWorld(PROBE),
        "rebuilt-world-probe.ts",
    );
    assert.deepEqual(alone.without, []);
    assert.deepEqual(probed.without, []);
    assert.equal(probed.pipelines, alone.pipelines);
});

test("composes both ways where the program does not tell what a scene without an environment draws", async () => {
    const hidden = PROBE.replace(
        "await registerScene(extra);",
        "const held = { scene: extra }; addToScene(held.scene, createBox(engine, 1)); await registerScene(extra);",
    );
    const { without, clusteredWithout } = await composed(
        rebuiltWorld(hidden),
        "rebuilt-world-hidden.ts",
    );
    assert.deepEqual(without, [0, 1]);
    assert.equal(clusteredWithout, true);
});

/** Two scenes: one with an environment and clustered lights, one with neither. */
const twoScenes = (second: string): string => `${IMPORTS}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const lit = createSceneContext(engine);
    lit.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    await loadEnvironment(lit, "https://assets.babylonjs.com/environments/environmentSpecular.env", { skipSkybox: true, skipGround: true, brdfUrl: "/brdf-lut.png" });
    addToScene(lit, createDirectionalLight([0, -1, 0], 1));
    const lights = createClusteredLightContainer();
    createClusteredPointLight(lights, { position: [0, 1, 0], range: 4, diffuse: [1, 1, 1], intensity: 1 });
    addClusteredLightContainer(lit, lights);
    const box = createBox(engine, 1);
    box.material = createPbrMaterial({ metallicFactor: 0, roughnessFactor: 0.5 });
    addToScene(lit, box);
    const ball = createSphere(engine, { diameter: 1 });
    ball.material = createPbrMaterial({ metallicFactor: 1, roughnessFactor: 0.2, alpha: 0.5 });
    const plain = createSceneContext(engine);
    plain.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    ${second}
    await registerScene(lit);
    await registerScene(plain);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("composes without an environment the materials and the lights of the scene that loads none", async () => {
    const { pipelines, without, arms, clusteredWithout } = await composed(
        twoScenes(
            "addToScene(plain, createHemisphericLight([0, 1, 0], 1)); addToScene(plain, ball);",
        ),
        "two-scenes.ts",
    );
    assert.deepEqual(without, [1]);
    assert.deepEqual(arms, ["1 hemispheric"]);
    assert.equal(clusteredWithout, false);
    const empty = await composed(twoScenes(""), "two-scenes-empty.ts");
    assert.deepEqual(empty.without, []);
    assert.ok(pipelines > empty.pipelines);
});

test("composes both ways where a container the program makes brings a scene without an environment its nodes", async () => {
    const { without, clusteredWithout } = await composed(
        twoScenes(
            "addToScene(plain, { entities: [createHemisphericLight([0, 1, 0], 1), ball] });",
        ),
        "two-scenes-container.ts",
    );
    assert.deepEqual(without, [0, 1]);
    assert.equal(clusteredWithout, false);
});

/** What generation records of the scenes without an environment. */
const without = (source: string, fileName: string) =>
    compileIrSource(source, { fileName }).manifest.environmentlessScenes;

const NOTHING = {
    meshes: [],
    assets: [],
    lightKinds: [],
    registeredLightKinds: [],
    clusteredLights: false,
};
const ANYTHING = {
    meshes: null,
    assets: null,
    lightKinds: null,
    clusteredLights: true,
};

test("takes a scene for one with an environment only where each creation loads it before the scene is registered", () => {
    const world = (from: string, to: string): string => {
        const source = rebuiltWorld("");
        assert.ok(source.includes(from));
        return source.replace(from, to);
    };
    assert.deepEqual(without(world("", ""), "world.ts"), NOTHING);
    const ready = "const ready = kickoff(scene);";
    for (const [name, source] of [
        // A path of the builder that returns first.
        [
            "returns",
            world(
                ready,
                `if (!scene.camera && engine === null) return;\n    ${ready}`,
            ),
        ],
        // The builder registers its scene itself, first.
        [
            "registers",
            world(ready, `await registerScene(scene);\n    ${ready}`),
        ],
        // One of the two creations is not built.
        [
            "unbuilt",
            world(
                "scene = createSceneContext(engine);\n        await buildWorld(engine, scene);",
                "scene = createSceneContext(engine);",
            ),
        ],
    ] as const) {
        const { registeredLightKinds: _, ...drawn } = without(
            source,
            `world-${name}.ts`,
        )!;
        assert.notDeepEqual(drawn.meshes, [], name);
        assert.equal(drawn.clusteredLights, true, name);
    }
});

test("follows a scene without an environment through the functions that take it, and a node to its children", () => {
    const helped = without(
        twoScenes(
            "const fill = (into: SceneContext): void => { addToScene(into, ball); }; fill(plain);",
        ),
        "two-scenes-helper.ts",
    );
    assert.deepEqual(helped?.meshes, [1]);
    assert.deepEqual(helped.lightKinds, []);
    const parented = without(
        twoScenes("box.parent = ball; addToScene(plain, ball);"),
        "two-scenes-children.ts",
    );
    assert.equal(parented?.meshes, null);
    assert.equal(parented.lightKinds, null);
    const held = without(
        twoScenes("const held = [plain]; addToScene(held[0]!, ball);"),
        "two-scenes-held.ts",
    );
    const { registeredLightKinds: _, ...drawn } = held!;
    assert.deepEqual(drawn, ANYTHING);
});

/** A program whose `plain` scene loads no environment, `body` before the registrations and `register` the second one. */
const beside = (body: string, register = "await registerScene(plain);") =>
    twoScenes(body).replace("await registerScene(plain);", register);

/** Whether the scenes without an environment may draw the ball's material. */
function drawsBall(source: string, fileName: string): boolean {
    const { manifest } = compileIrSource(source, { fileName });
    const meshes = manifest.environmentlessScenes?.meshes;
    const ball = manifest.scenePbrMaterials[1]!;
    return (
        manifest.optionalEnvironment === true ||
        meshes === null ||
        ball.unknownSceneMesh === true ||
        (ball.sceneMeshIndices ?? []).some((index) => meshes?.includes(index))
    );
}

const DEFAULTED =
    "const reg = async (s: SceneContext = plain): Promise<void> => { await registerScene(s); };";
const BALL = "addToScene(plain, ball);";
const BOX = "addToScene(plain, box);";
const FLAG = "const flag = performance.now() > 5;";

test("follows a parameter's default value where a call leaves it out or passes undefined", () => {
    for (const [name, body, register] of [
        ["left-out", DEFAULTED, "await reg();"],
        ["undefined", DEFAULTED, "await reg(undefined);"],
        [
            "unset",
            `${DEFAULTED} let none: SceneContext | undefined;`,
            "await reg(none);",
        ],
        [
            "loaded-or-unset",
            `${DEFAULTED} ${FLAG} let none: SceneContext | undefined = lit; if (flag) none = undefined;`,
            "await reg(none);",
        ],
    ] as const) {
        const source = beside(`${BALL} ${body}`, register);
        assert.ok(drawsBall(source, `default-${name}.ts`), name);
    }
    const drawn = without(
        beside(`${BALL} ${DEFAULTED}`, "await reg(undefined);"),
        "default-precise.ts",
    );
    assert.deepEqual(drawn?.meshes, [1]);
    assert.equal(drawn.clusteredLights, false);
});

test("sees a material or a child given to a mesh however the program writes it", () => {
    for (const [name, body] of [
        ["assign", "Object.assign(box, { material: ball.material });"],
        [
            "assign-function",
            "const dress = (m: typeof box, from: typeof box): void => { Object.assign(m, { material: from.material }); }; dress(box, ball);",
        ],
        [
            "assign-options",
            "const options = { material: ball.material }; Object.assign(box, options);",
        ],
        [
            "define",
            'Object.defineProperty(box, "material", { value: ball.material });',
        ],
        [
            "run-time-key",
            `${FLAG} const put = (into: Record<string, unknown>, key: string, value: unknown): void => { into[key] = value; }; put(box as unknown as Record<string, unknown>, flag ? "material" : "name", ball.material);`,
        ],
        ["parent", "Object.assign(ball, { parent: box });"],
        [
            "define-parent",
            "Object.defineProperties(ball, { parent: { value: box } });",
        ],
        [
            "children",
            "const { children } = box; box.children.push(ball); console.log(children.length);",
        ],
    ] as const)
        assert.ok(
            drawsBall(beside(`${BOX} ${body}`), `written-${name}.ts`),
            name,
        );
    const named = without(
        beside(`${BOX} Object.assign(box, { name: "crate" });`),
        "written-name.ts",
    );
    assert.deepEqual(named?.meshes, [0]);
    const assigned = without(
        beside(`${BOX} Object.assign(box, { material: ball.material });`),
        "written-known.ts",
    );
    assert.deepEqual(assigned?.meshes, [0]);
});

test("takes a variable a branch or a function gives another value for any of them", () => {
    for (const [name, body, register] of [
        ["mesh", "let m = box; if (flag) m = ball; addToScene(plain, m);"],
        [
            "mesh-by-call",
            "let m = box; const swap = (): void => { m = ball; }; swap(); addToScene(plain, m);",
        ],
        [
            "dressed",
            `${BOX} let m = ball; if (flag) m = box; m.material = ball.material;`,
        ],
        [
            "material-field",
            `${BOX} const o = { worn: box.material }; if (flag) o.worn = ball.material; box.material = o.worn;`,
        ],
        [
            "scene",
            `${BALL} let s = lit; if (flag) s = plain;`,
            "await registerScene(s);",
        ],
        [
            "scene-choice",
            `${BALL} const s = flag ? plain : lit;`,
            "await registerScene(s);",
        ],
    ] as const)
        assert.ok(
            drawsBall(beside(`${FLAG} ${body}`, register), `given-${name}.ts`),
            name,
        );
});

test("composes the lights of each scene a registration may take", async () => {
    const program = beside(
        `${FLAG} addToScene(plain, createHemisphericLight([0, 1, 0], 1)); ${BALL} let s = lit; if (flag) s = plain;`,
        "",
    ).replace("await registerScene(lit);", "await registerScene(s);");
    const { without: materials, arms } = await composed(
        program,
        "registered-either.ts",
    );
    assert.ok(materials.includes(1));
    assert.ok(arms.includes("1 hemispheric"));
});

/** One scene drawing a box, `before` its registration and `after` it. */
const oneScene = (before: string, after: string): string =>
    `${IMPORTS.replace("import {", "import { AcesToneMapping, NeutralToneMapping, setFog,")}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    const box = createBox(engine, 1);
    box.material = createPbrMaterial({ metallicFactor: 0, roughnessFactor: 0.5 });
    addToScene(scene, box);
    ${before}
    await registerScene(scene);
    ${after}
}
main().catch(console.error);
`;

const LOAD =
    'await loadEnvironment(scene, "https://assets.babylonjs.com/environments/environmentSpecular.env", { skipSkybox: true, skipGround: true, brdfUrl: "/brdf-lut.png" });';
const START = 'await startEngine(engine); canvas.dataset.ready = "true";';
const FOG =
    "setFog(scene, { mode: 3, density: 0, start: 4, end: 10, color: [0, 0, 1] });";
const ACES = "scene.imageProcessing.toneMapping = AcesToneMapping;";
const MAPPED = "scene.imageProcessing.toneMappingEnabled = true;";

const LATE_FEATURES: readonly string[] = [
    "scene:late-environment",
    "renderer:late-fog",
    "renderer:tone-mapping-curves",
];

/** The features of a program that changes what a built scene composes with. */
const lateFeatures = (source: string, fileName: string): readonly string[] =>
    compileIrSource(source, { fileName }).manifest.features.filter((feature) =>
        LATE_FEATURES.includes(feature),
    );

test("composes a scene both ways where its environment comes once it is registered", async () => {
    const early = await composed(oneScene(LOAD, START), "load-early.ts");
    assert.deepEqual(early.without, []);
    for (const [name, after] of [
        ["registered", `${LOAD} ${START}`],
        ["started", `${START} ${LOAD}`],
        [
            "callback",
            `document.addEventListener("click", () => { void (async () => { ${LOAD} })(); }); ${START}`,
        ],
    ] as const) {
        const source = oneScene("", after);
        const late = await composed(source, `load-${name}.ts`);
        assert.deepEqual(late.without, [0], name);
        assert.ok(late.pipelines > early.pipelines, name);
        assert.deepEqual(
            lateFeatures(source, `load-${name}.ts`),
            ["scene:late-environment"],
            name,
        );
    }
    // A scene that has one is never drawn without.
    const replaced = await composed(
        oneScene(LOAD, `${START} ${LOAD}`),
        "load-replaced.ts",
    );
    assert.deepEqual(replaced.without, []);
    assert.equal(replaced.pipelines, early.pipelines);
});

test("keeps to one fog state unless the fog may come once its scene is registered", async () => {
    const early = oneScene(FOG, START);
    assert.deepEqual(lateFeatures(early, "fog-early.ts"), []);
    // The fog of a scene that has one only changes its values.
    assert.deepEqual(
        lateFeatures(oneScene(FOG, `${FOG} ${START}`), "fog-again.ts"),
        [],
    );
    const late = oneScene("", `${FOG} ${START}`);
    assert.deepEqual(lateFeatures(late, "fog-late.ts"), ["renderer:late-fog"]);
    assert.equal(
        (await composed(late, "fog-late.ts")).pipelines,
        2 * (await composed(early, "fog-early.ts")).pipelines,
    );
});

test("composes the curves a scene's tone mapping may be built with", () => {
    const curves = (before: string, after: string, name: string) =>
        compileIrSource(oneScene(before, `${after} ${START}`), {
            fileName: `curve-${name}.ts`,
        }).manifest.toneMappings;
    const aces = ["AcesToneMapping"];
    const either = ["AcesToneMapping", "StandardToneMapping"];
    assert.equal(curves(MAPPED, "", "unset"), undefined);
    assert.deepEqual(curves(`${MAPPED} ${ACES}`, "", "beside"), aces);
    assert.deepEqual(curves(`${ACES} ${LOAD} ${MAPPED}`, "", "above"), aces);
    assert.deepEqual(curves("", `${MAPPED} ${ACES}`, "both-late"), aces);
    assert.deepEqual(curves(MAPPED, ACES, "late"), either);
    assert.deepEqual(
        curves(`${MAPPED} if (performance.now() > 5) ${ACES}`, "", "branch"),
        either,
    );
    assert.deepEqual(
        curves(
            `${MAPPED} ${ACES}`,
            "scene.imageProcessing.toneMapping = NeutralToneMapping;",
            "changed",
        ),
        ["AcesToneMapping", "NeutralToneMapping"],
    );
});

test("takes a scene made and filled in one callback in its own order", () => {
    const made = (body: string): string =>
        oneScene(
            "",
            `document.addEventListener("click", () => { void (async () => { const scene = createSceneContext(engine); ${body} })(); }); ${START}`,
        );
    assert.deepEqual(
        lateFeatures(
            made(`${FOG} ${LOAD} await registerScene(scene);`),
            "made-early.ts",
        ),
        [],
    );
    assert.deepEqual(
        lateFeatures(
            made(`await registerScene(scene); ${FOG} ${LOAD}`),
            "made-late.ts",
        ),
        ["scene:late-environment", "renderer:late-fog"],
    );
    // What an asynchronous function does once it waited comes after what
    // follows a call nothing awaits.
    const helped = (call: string): string =>
        made(
            `const fog = async (scene: SceneContext) => { await new Promise((done) => setTimeout(done, 100)); ${FOG} }; ${call} fog(scene); await registerScene(scene);`,
        );
    assert.deepEqual(lateFeatures(helped("await"), "made-awaited.ts"), []);
    assert.deepEqual(lateFeatures(helped("void"), "made-left.ts"), [
        "renderer:late-fog",
    ]);
});

test("follows the scenes a program keeps in a list to where they are registered", () => {
    const FILL = `async function fill(scene: SceneContext): Promise<void> { ${LOAD} scene.imageProcessing.toneMappingEnabled = false; ${FOG} }`;
    /** A run of one or two scenes the menu makes again, `listed` giving each what it draws with. */
    const runs = (listed: string, after = ""): string =>
        `${IMPORTS.replace("import {", "import { setFog,")}
${FILL}
async function run(engine: EngineContext, panes: number): Promise<void> {
    const scenes: SceneContext[] = [];
    const first = createSceneContext(engine);
    scenes.push(first);
    if (panes === 2) {
        const second = createSceneContext(engine);
        scenes.push(second);
    }
    ${listed}
    for (const scene of scenes) {
        const box = createBox(engine, 1);
        box.material = createPbrMaterial({ metallicFactor: 0, roughnessFactor: 0.5 });
        addToScene(scene, box);
        await registerScene(scene);
    }
    ${after}
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await run(engine, 1);
    canvas.addEventListener("click", () => { void run(engine, 2); });
    ${START}
}
main().catch(console.error);
`;
    const each = "await Promise.all(scenes.map(fill));";
    assert.deepEqual(lateFeatures(runs(each), "listed.ts"), []);
    assert.deepEqual(
        lateFeatures(
            runs("for (const scene of scenes) await fill(scene);"),
            "listed-loop.ts",
        ),
        [],
    );
    const late = ["scene:late-environment", "renderer:late-fog"];
    assert.deepEqual(lateFeatures(runs("", each), "listed-late.ts"), late);
    // One more function holds the list, or the scene, the program registers.
    assert.deepEqual(
        lateFeatures(
            runs(
                `const register = async () => { for (const scene of scenes) await registerScene(scene); }; await register(); ${each}`,
            ),
            "listed-captured.ts",
        ),
        late,
    );
    assert.deepEqual(
        lateFeatures(
            runs(
                "for (const scene of scenes) { await registerScene(scene); unregisterScene(scene); await fill(scene); }",
            ),
            "listed-same-turn.ts",
        ),
        late,
    );
    // The registration takes either scene of the list, the first one too.
    assert.deepEqual(
        lateFeatures(runs("", "await fill(first);"), "listed-first.ts"),
        late,
    );
});

test("takes a branch that leaves the function for another way than what follows it", () => {
    const branch = (left: string): string =>
        oneScene(
            `if (performance.now() > 5) { await registerScene(scene); ${left} } ${LOAD} ${FOG}`,
            START,
        );
    assert.deepEqual(lateFeatures(branch("return;"), "branch-left.ts"), []);
    assert.deepEqual(lateFeatures(branch(""), "branch-kept.ts"), [
        "scene:late-environment",
        "renderer:late-fog",
    ]);
});

/** Each way a program may register `scene` other than where it says so, and the declarations it needs. */
const INDIRECT: ReadonlyMap<string, readonly [string, string?]> = new Map([
    [
        "closure",
        [
            "const register = async () => { await registerScene(scene); }; await register();",
        ],
    ],
    [
        "default",
        [
            "const register = async (each: SceneContext = scene) => { await registerScene(each); }; await register();",
        ],
    ],
    [
        "hoisted",
        [
            "await register(); async function register() { await registerScene(scene); }",
        ],
    ],
    [
        "nested",
        [
            "const inner = async () => { await registerScene(scene); }; const register = async () => { await inner(); }; await register();",
        ],
    ],
    [
        "getter",
        [
            "const world = { get ready() { return registerScene(scene); } }; await world.ready;",
        ],
    ],
    [
        "class",
        [
            "const world = new World(scene); await world.register();",
            "class World { constructor(readonly scene: SceneContext) {} async register() { await registerScene(this.scene); } }",
        ],
    ],
]);

/** `oneScene`, registered by `register` alone, with its declarations. */
const indirectly = (
    before: string,
    [register, declarations = ""]: readonly [string, string?],
    after: string,
): string =>
    oneScene(before, "/*after*/").replace(
        /await registerScene\(scene\);\s*\/\*after\*\//,
        () => `${register} ${after} ${START}`,
    ) + declarations;

test("takes a change for a late one after a function that registers the scene", () => {
    for (const [name, way] of INDIRECT) {
        assert.deepEqual(
            lateFeatures(
                indirectly("", way, `${FOG} ${LOAD}`),
                `indirect-${name}.ts`,
            ),
            ["scene:late-environment", "renderer:late-fog"],
            name,
        );
        assert.deepEqual(
            lateFeatures(
                indirectly(`${FOG} ${LOAD}`, way, ""),
                `indirect-early-${name}.ts`,
            ),
            [],
            name,
        );
        assert.deepEqual(
            compileIrSource(indirectly(MAPPED, way, ACES), {
                fileName: `indirect-curve-${name}.ts`,
            }).manifest.toneMappings,
            ["AcesToneMapping", "StandardToneMapping"],
            name,
        );
    }
});

test("takes the scene each turn of a loop changes for any of its list", () => {
    const listed = (list: string, body: string): string =>
        oneScene(
            `const list = ${list}; for (const each of list) { ${body} await registerScene(each); }`,
            START,
        ).replace("await registerScene(scene);", "");
    const fog = (scene: string): string => FOG.replace("scene", scene);
    for (const [name, source] of [
        [
            "first",
            listed(
                "[createSceneContext(engine), createSceneContext(engine)]",
                fog("list[0]!"),
            ),
        ],
        ["twice", listed("[scene, scene]", fog("each"))],
    ] as const)
        assert.deepEqual(
            lateFeatures(source, `listed-${name}.ts`),
            ["renderer:late-fog"],
            name,
        );
    assert.deepEqual(
        lateFeatures(
            listed(
                "[createSceneContext(engine), createSceneContext(engine)]",
                fog("each"),
            ),
            "listed-own.ts",
        ),
        [],
    );
});

test("takes a fog one way gives a scene for no fog of another way", () => {
    const left = oneScene(
        `if (performance.now() > 5) { addToScene(scene, createHemisphericLight([1, 0, 0], 1)); ${FOG} await registerScene(scene); return; }`,
        `${FOG} ${START}`,
    );
    assert.deepEqual(lateFeatures(left, "fog-one-way.ts"), [
        "renderer:late-fog",
    ]);
});
