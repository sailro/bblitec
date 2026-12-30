// What `rebuildMaterial`, a tone-mapping write and a node material take of an
// environment that changes while its scene draws. Four scenes share the surface.
// The first one is built without an environment: the rebuild of its material
// after the load rebuilds its PBR group, whose sphere then takes it. The second
// replaces its environment between two rebuilds: the variant of its sphere is
// composed already, so the second rebuild goes through the group's closure and
// keeps the first environment. The third switches its tone mapping off, which
// reaches its first sphere only when a gamma albedo rebuilds the group. The
// fourth draws a node material: the sphere built before the environment is
// replaced keeps the first one, and the one added after takes the second.
import {
    addToScene,
    createArcRotateCamera,
    createEngine,
    createHemisphericLight,
    createOverlayScene,
    createPbrMaterial,
    createSceneContext,
    createSphere,
    loadEnvironment,
    onBeforeRender,
    parseNodeMaterialFromSnippet,
    rebuildMaterial,
    registerScene,
    setPbrGammaAlbedo,
    startEngine,
    type EngineContext,
    type Mesh,
    type SceneContext,
} from "@babylonjs/lite";
import { SCENE67_NME_JSON } from "../corpus/babylon-lite/lab/lite/src/shared/scene67-nme.js";

const BRDF_URL = "/brdf-lut.png";
const SPECULAR = "https://assets.babylonjs.com/environments/environmentSpecular.env";
const COUNTRY = "https://playground.babylonjs.com/textures/country.env";
const PLAIN = { skipSkybox: true, skipGround: true, brdfUrl: BRDF_URL };

let frames = 0;

/** A lit view of `scene` in the quarter of the surface that starts at `x`. */
function view(scene: SceneContext, x: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.3, 7, { x: 0, y: 0, z: 0 });
    camera.viewport = { x, y: 0, width: 1 / 4, height: 1 };
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
}

function ball(engine: EngineContext, y: number): Mesh {
    const sphere = createSphere(engine, { diameter: 1.6 });
    sphere.position.y = y;
    return sphere;
}

function framesDrawn(count: number): Promise<void> {
    const target = frames + count;
    return new Promise((resolve) => {
        const poll = (): void => {
            if (frames >= target) resolve();
            else requestAnimationFrame(poll);
        };
        poll();
    });
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);

    const rebuilt = createSceneContext(engine);
    rebuilt.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    onBeforeRender(rebuilt, () => {
        frames++;
    });
    const { rt, rst } = rebuilt.defaultRenderTask!.config;
    const swapped = createOverlayScene(rebuilt, { rt, rst });
    const toned = createOverlayScene(rebuilt, { rt, rst });
    const graph = createOverlayScene(rebuilt, { rt, rst });
    view(rebuilt, 0);
    view(swapped, 1 / 4);
    view(toned, 2 / 4);
    view(graph, 3 / 4);

    const first = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    const second = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    const third = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    const decoded = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    setPbrGammaAlbedo(decoded);
    const node = await parseNodeMaterialFromSnippet(engine, "", { json: SCENE67_NME_JSON });

    const rebuiltBall = ball(engine, 0);
    rebuiltBall.material = first;
    addToScene(rebuilt, rebuiltBall);
    const swappedBall = ball(engine, 0);
    swappedBall.material = second;
    addToScene(swapped, swappedBall);
    const tonedBall = ball(engine, -1);
    tonedBall.material = third;
    addToScene(toned, tonedBall);
    const graphBall = ball(engine, -1);
    graphBall.material = node;
    addToScene(graph, graphBall);
    await loadEnvironment(swapped, SPECULAR, PLAIN);
    await loadEnvironment(toned, SPECULAR, PLAIN);
    await loadEnvironment(graph, SPECULAR, PLAIN);

    for (const scene of [rebuilt, swapped, toned, graph]) await registerScene(scene);
    await startEngine(engine);
    await framesDrawn(2);

    await loadEnvironment(rebuilt, SPECULAR, PLAIN);
    await loadEnvironment(graph, COUNTRY, PLAIN);
    toned.imageProcessing.toneMappingEnabled = false;
    void rebuildMaterial(rebuilt, first);
    await framesDrawn(20);
    void rebuildMaterial(swapped, second);
    await framesDrawn(20);
    await loadEnvironment(swapped, COUNTRY, PLAIN);
    void rebuildMaterial(swapped, second);
    const tonedLate = ball(engine, 1);
    tonedLate.material = decoded;
    addToScene(toned, tonedLate);
    const graphLate = ball(engine, 1);
    graphLate.material = node;
    addToScene(graph, graphLate);
    await framesDrawn(20);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
