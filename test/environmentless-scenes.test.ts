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
