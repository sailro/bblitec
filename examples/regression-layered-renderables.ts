// Billboards, depth-hosted sprites and text in layered scenes. The root scene
// fills the left half with a box, a transparent and a cutout billboard system
// and a depth-writing sprite layer. An overlay with a camera of its own holds
// the same families in the right half, its sprites depth-tested only. A second
// overlay holds one line of text. Each family is drawn by its own scene's pass,
// against that scene's camera and depth.
import {
    addBillboardSpriteIndex,
    addBillboardSystemToScene,
    addDepthHostedSpriteLayerToScene,
    addSprite2DIndex,
    addTextRenderableToScene,
    addToScene,
    billboardBlendCutout,
    createArcRotateCamera,
    createBox,
    createDefaultTextData,
    createEngine,
    createFacingBillboardSystem,
    createHemisphericLight,
    createOverlayScene,
    createSceneContext,
    createSprite2DLayer,
    createStandardMaterial,
    createTextRenderable,
    loadFont,
    loadSpriteAtlas,
    registerScene,
    startEngine,
    type EngineContext,
    type SceneContext,
    type SpriteAtlas,
} from "@babylonjs/lite";

// Four 32 pixel cells, each a flat colour with a notch on its left.
const ATLAS_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAAAgCAYAAADaInAlAAAAlklEQVR42u3YsQ2AMAxFwQyWmpo6kzAO41AzBHU2CCOYxrKEztKrf3OV2zP6qmw/Z2nHPUqb11ZaAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADg9wCiywYQ7WcDiPazAUT7AAAAAAAAAAAAAAAAAAAAAADgEeQRBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB97AcUQK+hv/3yaAAAAAElFTkSuQmCC";

/** A box among billboards before, through and behind it, and two sprites, in the half that starts at `x`. */
function fillHalf(engine: EngineContext, scene: SceneContext, atlas: SpriteAtlas, x: number, turn: number, depth: "test" | "test-write"): void {
    const camera = createArcRotateCamera(-Math.PI / 2 + turn, 1.3, 8, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    camera.farPlane = 100;
    camera.viewport = { x, y: 0, width: 0.5, height: 1 };
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    const box = createBox(engine, 1.5);
    box.material = createStandardMaterial();
    addToScene(scene, box);

    const clouds = createFacingBillboardSystem(atlas, { capacity: 4 });
    addBillboardSpriteIndex(clouds, { position: [-0.6, 0.6, -1.4], sizeWorld: [1.2, 0.8], frame: 0, color: [1, 1, 1, 0.6] });
    addBillboardSpriteIndex(clouds, { position: [-0.2, 0.9, 1.6], sizeWorld: [2.4, 1], frame: 1, color: [1, 1, 1, 0.6] });
    addBillboardSystemToScene(scene, clouds);

    const signs = createFacingBillboardSystem(atlas, { capacity: 4, blendMode: billboardBlendCutout });
    addBillboardSpriteIndex(signs, { position: [0.8, 0, 0], sizeWorld: [1, 1], frame: 2 });
    addBillboardSystemToScene(scene, signs);

    const sprites = createSprite2DLayer(atlas, { capacity: 4, depth });
    addSprite2DIndex(sprites, { positionPx: [x * 1280 + 240, 500], sizePx: [160, 120], frame: 3, z: 0.5 });
    addSprite2DIndex(sprites, { positionPx: [x * 1280 + 400, 380], sizePx: [160, 120], frame: 0, z: 0.99 });
    addDepthHostedSpriteLayerToScene(scene, sprites);
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const atlas = await loadSpriteAtlas(engine, ATLAS_URL, { gridSize: [32, 32], sampling: "nearest" });
    const font = await loadFont("/fonts/Inter.ttf");

    const root = createSceneContext(engine);
    root.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    fillHalf(engine, root, atlas, 0, 0.3, "test-write");

    const { rt, rst } = root.defaultRenderTask!.config;
    const right = createOverlayScene(root, { rt, rst });
    fillHalf(engine, right, atlas, 0.5, -0.5, "test");

    const caption = createOverlayScene(root, { rt, rst });
    caption.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 12, { x: 0, y: 0, z: 0 });
    const data = createDefaultTextData(font, 48, "Layered");
    const text = createTextRenderable(data, { opacity: 1 });
    const scale = 0.02;
    text.position.set(-data.width * scale * 0.5, 4.4, 0);
    text.scaling.set(scale, scale, scale);
    addTextRenderableToScene(caption, text);

    await registerScene(root);
    await registerScene(right);
    await registerScene(caption);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
