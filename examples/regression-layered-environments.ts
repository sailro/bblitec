// The environment of each layered scene. The root scene lights a metal sphere
// with one environment and draws an image skybox and a ground, in the left half.
// An overlay lights its sphere with another environment and draws that one's
// skybox, in the right half. A second overlay loads none: its box is lit by its
// light alone and shows over both halves, which stay as the others left them.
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
    loadEnvironment,
    loadSkybox,
    registerScene,
    startEngine,
    type SceneContext,
} from "@babylonjs/lite";

const BRDF_URL = "/brdf-lut.png";

/** A camera drawing `scene` into part of the surface. */
function view(scene: SceneContext, turn: number, x: number, y: number, width: number, height: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2 + turn, 1.3, 8, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    camera.farPlane = 10000;
    camera.viewport = { x, y, width, height };
    scene.camera = camera;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);

    const root = createSceneContext(engine);
    root.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    view(root, 0.3, 0, 0, 0.5, 1);
    const metal = createSphere(engine, { diameter: 3 });
    metal.material = createPbrMaterial({ baseColorFactor: [0.9, 0.8, 0.6, 1], metallicFactor: 1, roughnessFactor: 0.3 });
    addToScene(root, metal);
    await loadEnvironment(root, "https://assets.babylonjs.com/environments/environmentSpecular.env", {
        groundTextureUrl: "https://assets.babylonjs.com/core/environments/backgroundGround.png",
        skipSkybox: true,
        brdfUrl: BRDF_URL,
    });
    await loadSkybox(root, "https://playground.babylonjs.com/textures/skybox", ".jpg");

    const { rt, rst } = root.defaultRenderTask!.config;
    const right = createOverlayScene(root, { rt, rst });
    view(right, 2.2, 0.5, 0, 0.5, 1);
    const mirror = createSphere(engine, { diameter: 3 });
    mirror.material = createPbrMaterial({ baseColorFactor: [0.8, 0.85, 0.9, 1], metallicFactor: 1, roughnessFactor: 0.15 });
    addToScene(right, mirror);
    await loadEnvironment(right, "https://playground.babylonjs.com/textures/country.env", {
        skyboxUrl: "https://playground.babylonjs.com/textures/country.env",
        skipGround: true,
        brdfUrl: BRDF_URL,
    });

    const middle = createOverlayScene(root, { rt, rst });
    view(middle, -0.6, 0.35, 0.3, 0.3, 0.4);
    addToScene(middle, createHemisphericLight([0, 1, 0], 1));
    const box = createBox(engine, 2);
    box.material = createPbrMaterial({ baseColorFactor: [0.9, 0.85, 0.3, 1], metallicFactor: 0, roughnessFactor: 0.6 });
    addToScene(middle, box);

    await registerScene(root);
    await registerScene(right);
    await registerScene(middle);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
