// Two scenes sharing one surface, the right one layered over the left: a
// ground under a spot light in each, tinted by a cookie of its own.
import {
    addToScene,
    createArcRotateCamera,
    createEngine,
    createGround,
    createOverlayScene,
    createPbrMaterial,
    createSceneContext,
    createSpotLight,
    createTexture2DFromPixels,
    enableLightCookie,
    registerScene,
    startEngine,
} from "@babylonjs/lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1 });
    const left = createSceneContext(engine);
    left.clearColor = { r: 0.1, g: 0.1, b: 0.2, a: 1 };
    const leftCamera = createArcRotateCamera(-Math.PI / 2, 0.7, 9, { x: 0, y: 0, z: 0 });
    leftCamera.viewport = { x: 0, y: 0, width: 0.5, height: 1 };
    left.camera = leftCamera;
    const leftLamp = createSpotLight([0, 6, 0], [0, -1, 0.01], 1.6, 1, 40);
    addToScene(left, leftLamp);
    const leftGround = createGround(engine, { width: 7, height: 7 });
    leftGround.material = createPbrMaterial({ baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.9 });
    addToScene(left, leftGround);
    const stripes = new Uint8Array([255, 40, 40, 255, 30, 30, 30, 255, 255, 40, 40, 255, 30, 30, 30, 255]);
    enableLightCookie(left, leftLamp, { texture: createTexture2DFromPixels(engine, stripes, 4, 1), position: [0, 4, 0], right: [2, 0, 0], up: [0, 0, 2] });

    const { rt, rst } = left.defaultRenderTask!.config;
    const right = createOverlayScene(left, { rt, rst });
    const rightCamera = createArcRotateCamera(-Math.PI / 2, 0.7, 9, { x: 0, y: 0, z: 0 });
    rightCamera.viewport = { x: 0.5, y: 0, width: 0.5, height: 1 };
    right.camera = rightCamera;
    const rightLamp = createSpotLight([0, 6, 0], [0, -1, 0.01], 1.6, 1, 40);
    addToScene(right, rightLamp);
    const rightGround = createGround(engine, { width: 7, height: 7 });
    rightGround.material = createPbrMaterial({ baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.9 });
    addToScene(right, rightGround);
    const checks = new Uint8Array([40, 255, 90, 255, 30, 30, 90, 255, 30, 30, 90, 255, 40, 255, 90, 255]);
    enableLightCookie(right, rightLamp, { texture: createTexture2DFromPixels(engine, checks, 2, 2), position: [0, 4, 0], right: [2, 0, 0], up: [0, 0, 2] });

    await registerScene(left);
    await registerScene(right);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
