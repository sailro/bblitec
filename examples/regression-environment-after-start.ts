// An environment that arrives while its scene draws, and what is built after
// it. Six scenes share the surface, and each loads its environment once frames
// have been drawn.
//
// Bottom row: a sphere built before the load keeps neither environment nor tone
// mapping, and one added after the load joins the group composed without them;
// a sphere that is its scene's first PBR mesh composes the group with them; a
// sphere whose gamma albedo the group has not loaded rebuilds it whole,
// so both spheres take them.
// Top row: the scene registered again draws the skybox and the ground its
// load queued, and its sphere stays as it was; the scene whose environment is
// replaced keeps the first one on its spheres; a gamma albedo rebuilds the last
// scene's group, whose spheres then take the environment that replaced theirs.
import {
    addToScene,
    createArcRotateCamera,
    createBox,
    createEngine,
    createHemisphericLight,
    createOverlayScene,
    createPbrMaterial,
    createSceneContext,
    createSphere,
    createStandardMaterial,
    loadEnvironment,
    onBeforeRender,
    registerScene,
    setPbrGammaAlbedo,
    startEngine,
    unregisterScene,
    type EngineContext,
    type PbrMaterialProps,
    type SceneContext,
} from "@babylonjs/lite";

const BRDF_URL = "/brdf-lut.png";
const SPECULAR = "https://assets.babylonjs.com/environments/environmentSpecular.env";
const COUNTRY = "https://playground.babylonjs.com/textures/country.env";
const GROUND = "https://assets.babylonjs.com/core/environments/backgroundGround.png";
const PLAIN = { skipSkybox: true, skipGround: true, brdfUrl: BRDF_URL };

let frames = 0;

/** A lit view of `scene` in the sixth of the surface that starts at `x`, `y`. */
function view(scene: SceneContext, x: number, y: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.2, 5, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    camera.farPlane = 10000;
    camera.viewport = { x, y, width: 1 / 3, height: 1 / 2 };
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
}

/** A sphere at `x`. */
function ball(engine: EngineContext, scene: SceneContext, x: number, material: PbrMaterialProps): void {
    const sphere = createSphere(engine, { diameter: 1.6 });
    sphere.position.x = x;
    sphere.material = material;
    addToScene(scene, sphere);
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

    const metal = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    const decoded = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    setPbrGammaAlbedo(decoded);

    const joined = createSceneContext(engine);
    joined.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    onBeforeRender(joined, () => {
        frames++;
    });
    const { rt, rst } = joined.defaultRenderTask!.config;
    const first = createOverlayScene(joined, { rt, rst });
    const widened = createOverlayScene(joined, { rt, rst });
    const again = createOverlayScene(joined, { rt, rst });
    const kept = createOverlayScene(joined, { rt, rst });
    const taken = createOverlayScene(joined, { rt, rst });
    view(joined, 0, 0);
    view(first, 1 / 3, 0);
    view(widened, 2 / 3, 0);
    view(again, 0, 1 / 2);
    view(kept, 1 / 3, 1 / 2);
    view(taken, 2 / 3, 1 / 2);

    ball(engine, joined, -0.9, metal);
    const box = createBox(engine, 1.2);
    box.position.x = -0.9;
    box.material = createStandardMaterial();
    addToScene(first, box);
    ball(engine, widened, -0.9, metal);
    ball(engine, again, 0, metal);
    ball(engine, kept, -0.9, metal);
    ball(engine, taken, -0.9, metal);
    await loadEnvironment(kept, SPECULAR, PLAIN);
    await loadEnvironment(taken, SPECULAR, PLAIN);

    for (const scene of [joined, first, widened, again, kept, taken]) await registerScene(scene);
    await startEngine(engine);
    await framesDrawn(2);

    await loadEnvironment(joined, SPECULAR, PLAIN);
    await loadEnvironment(first, SPECULAR, PLAIN);
    await loadEnvironment(widened, SPECULAR, PLAIN);
    await loadEnvironment(again, SPECULAR, { groundTextureUrl: GROUND, skyboxUrl: SPECULAR, brdfUrl: BRDF_URL });
    await loadEnvironment(kept, COUNTRY, PLAIN);
    await loadEnvironment(taken, COUNTRY, PLAIN);
    await framesDrawn(2);

    ball(engine, joined, 0.9, metal);
    ball(engine, first, 0.9, metal);
    ball(engine, widened, 0.9, decoded);
    unregisterScene(again);
    await registerScene(again);
    ball(engine, kept, 0.9, metal);
    ball(engine, taken, 0.9, decoded);
    await framesDrawn(20);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
