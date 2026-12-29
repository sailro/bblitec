// Everything a scene draws beside its meshes, in a render task that mirrors it.
// The scene has no pass of its own: a single-sample task with its own camera
// draws the skybox, the ground, a metal sphere, transparent and cutout billboards
// and a depth-hosted sprite into a target, which a copy task shows.
import {
    addBillboardSpriteIndex,
    addBillboardSystemToScene,
    addDepthHostedSpriteLayerToScene,
    addSprite2DIndex,
    addTask,
    addToScene,
    billboardBlendCutout,
    createArcRotateCamera,
    createCopyToTextureTask,
    createEngine,
    createFacingBillboardSystem,
    createPbrMaterial,
    createRenderTarget,
    createRenderTask,
    createSceneContext,
    createSphere,
    createSprite2DLayer,
    loadEnvironment,
    loadSpriteAtlas,
    registerScene,
    startEngine,
    type ArcRotateCamera,
} from "@babylonjs/lite";

// Four 32 pixel cells, each a flat colour with a notch on its left.
const ATLAS_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAAAgCAYAAADaInAlAAAAlklEQVR42u3YsQ2AMAxFwQyWmpo6kzAO41AzBHU2CCOYxrKEztKrf3OV2zP6qmw/Z2nHPUqb11ZaAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADg9wCiywYQ7WcDiPazAUT7AAAAAAAAAAAAAAAAAAAAAADgEeQRBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB97AcUQK+hv/3yaAAAAAElFTkSuQmCC";

function createCamera(turn: number, radius: number): ArcRotateCamera {
    const camera = createArcRotateCamera(-Math.PI / 2 + turn, 1.3, radius, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    camera.farPlane = 10000;
    return camera;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const atlas = await loadSpriteAtlas(engine, ATLAS_URL, { gridSize: [32, 32], sampling: "nearest" });

    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    scene.camera = createCamera(0.3, 9);
    const metal = createSphere(engine, { diameter: 2 });
    metal.material = createPbrMaterial({ baseColorFactor: [0.9, 0.8, 0.6, 1], metallicFactor: 1, roughnessFactor: 0.3 });
    addToScene(scene, metal);
    await loadEnvironment(scene, "https://assets.babylonjs.com/environments/environmentSpecular.env", {
        skyboxUrl: "https://assets.babylonjs.com/core/environments/backgroundSkybox.dds",
        groundTextureUrl: "https://assets.babylonjs.com/core/environments/backgroundGround.png",
        brdfUrl: "/brdf-lut.png",
    });

    const clouds = createFacingBillboardSystem(atlas, { capacity: 4 });
    addBillboardSpriteIndex(clouds, { position: [-0.8, 0.7, -1.6], sizeWorld: [1.4, 0.9], frame: 0, color: [1, 1, 1, 0.6] });
    addBillboardSpriteIndex(clouds, { position: [0.6, 1.1, 1.8], sizeWorld: [2.4, 1], frame: 1, color: [1, 1, 1, 0.6] });
    addBillboardSystemToScene(scene, clouds);
    const signs = createFacingBillboardSystem(atlas, { capacity: 4, blendMode: billboardBlendCutout });
    addBillboardSpriteIndex(signs, { position: [1.3, 0, 0], sizeWorld: [1, 1], frame: 2 });
    addBillboardSystemToScene(scene, signs);
    const sprites = createSprite2DLayer(atlas, { capacity: 4, depth: "test" });
    addSprite2DIndex(sprites, { positionPx: [200, 160], sizePx: [160, 120], frame: 3, z: 0.5 });
    addDepthHostedSpriteLayerToScene(scene, sprites);

    const target = createRenderTarget({ lbl: "mirror", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: engine });
    addTask(scene, createRenderTask({ name: "mirror", rt: target, cam: createCamera(-0.7, 11), clr: true, clrColor: scene.clearColor }, engine, scene));
    addTask(scene, createCopyToTextureTask({ name: "show", sourceTexture: target, targetTexture: engine.scRT }, engine, scene));

    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
