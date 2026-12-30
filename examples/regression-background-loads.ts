// What several loads draw around one scene. A load adds its ground and its
// skybox to those its scene has: the left scene draws the ground of its first
// load, which its second one skips, and the skybox of the second, drawn over
// the image skybox pushed before the scene was built. The middle scene is given
// an image skybox once it draws, which waits for its renderables to be
// collected again: the added sphere brings it. Nothing changes in the right
// scene after its image skybox comes, so it never shows.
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
    loadSkybox,
    onBeforeRender,
    registerScene,
    startEngine,
    type EngineContext,
    type PbrMaterialProps,
    type SceneContext,
} from "@babylonjs/lite";

const BRDF_URL = "/brdf-lut.png";
const SPECULAR = "https://assets.babylonjs.com/environments/environmentSpecular.env";
const COUNTRY = "https://playground.babylonjs.com/textures/country.env";
const GROUND = "https://assets.babylonjs.com/core/environments/backgroundGround.png";
const SKYBOX = "https://playground.babylonjs.com/textures/skybox";

let frames = 0;

/** A lit view of `scene` in the third of the surface that starts at `x`. */
function view(scene: SceneContext, x: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.2, 6, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    camera.farPlane = 10000;
    camera.viewport = { x, y: 0, width: 1 / 3, height: 1 };
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
}

function ball(engine: EngineContext, scene: SceneContext, x: number, material: PbrMaterialProps): void {
    const sphere = createSphere(engine, { diameter: 1.4 });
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

    const loads = createSceneContext(engine);
    loads.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    onBeforeRender(loads, () => {
        frames++;
    });
    const { rt, rst } = loads.defaultRenderTask!.config;
    const collected = createOverlayScene(loads, { rt, rst });
    const waiting = createOverlayScene(loads, { rt, rst });
    view(loads, 0);
    view(collected, 1 / 3);
    view(waiting, 2 / 3);
    for (const scene of [loads, collected, waiting]) ball(engine, scene, -0.8, metal);

    await loadEnvironment(loads, SPECULAR, { groundTextureUrl: GROUND, skipSkybox: true, brdfUrl: BRDF_URL });
    await loadSkybox(loads, SKYBOX, ".jpg");
    await loadEnvironment(loads, COUNTRY, { skyboxUrl: COUNTRY, skipGround: true, brdfUrl: BRDF_URL });

    for (const scene of [loads, collected, waiting]) await registerScene(scene);
    await startEngine(engine);
    await framesDrawn(2);

    await loadSkybox(collected, SKYBOX, ".jpg");
    await loadSkybox(waiting, SKYBOX, ".jpg");
    await framesDrawn(2);
    ball(engine, collected, 0.8, metal);
    await framesDrawn(4);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
