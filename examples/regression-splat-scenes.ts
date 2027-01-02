// Gaussian clouds in two layered scenes, and picks of them. The root scene
// holds two clouds, the overlay one, and each scene takes one more after the
// first frame. A post rises for every pick that answers as expected. A splat
// passes the pick's depth test only behind a mesh, so a tile stands before each
// sample: the pick names the cloud, or the tile where the scene has none.
import {
    addToScene,
    createArcRotateCamera,
    createBox,
    createEngine,
    createGpuPicker,
    createHemisphericLight,
    createOverlayScene,
    createSceneContext,
    createStandardMaterial,
    loadSplat,
    pickAsync,
    registerScene,
    removeFromScene,
    startEngine,
    type EngineContext,
    type GpuPicker,
    type Mesh,
    type SceneContext,
} from "@babylonjs/lite";

const SPLAT_URL = "/splats/Halo_Believe.splat";

/** A small box of `scene`, at the bottom of the frame. */
function createPost(engine: EngineContext, scene: SceneContext, x: number): Mesh {
    const post = createBox(engine, 0.4);
    post.position.set(x, -3.4, 0);
    post.material = createStandardMaterial();
    addToScene(scene, post);
    return post;
}

/** A tile of `scene` before the clouds, over the pixel (`x`, `y`) of the 1280 by 720 frame. */
function createTile(engine: EngineContext, scene: SceneContext, x: number, y: number): void {
    const tile = createBox(engine, 0.25);
    tile.name = "tile";
    // The camera is 9 units away, with a vertical field of view of 0.8.
    const unitsPerPixel = (2 * 9 * Math.tan(0.4)) / 720;
    tile.position.set((x - 640) * unitsPerPixel, (360 - y) * unitsPerPixel, -3);
    tile.material = createStandardMaterial();
    addToScene(scene, tile);
}

/** Raises `post` when the pick at (`x`, `y`) names `expected`. */
async function check(picker: GpuPicker, x: number, y: number, expected: string, post: Mesh): Promise<void> {
    const info = await pickAsync(picker, x, y);
    const name = info.hit ? (info.pickedMesh?.name ?? "") : "miss";
    if (name === expected) {
        post.position.y = -2.6;
    }
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1 });
    const root = createSceneContext(engine);
    root.clearColor = { r: 0.2, g: 0.2, b: 0.3, a: 1 };
    const camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 12, { x: 0, y: 0, z: 0 });
    root.camera = camera;
    addToScene(root, createHemisphericLight([0, 1, 0], 1));

    const { rt, rst } = root.defaultRenderTask!.config;
    const overlay = createOverlayScene(root, { rt, rst });
    overlay.camera = camera;
    addToScene(overlay, createHemisphericLight([0, 1, 0], 1));

    const left = await loadSplat(root, SPLAT_URL);
    left.name = "left";
    left.position.x = -4;
    left.position.y = 1.5;
    const middle = await loadSplat(root, SPLAT_URL);
    middle.name = "middle";
    middle.position.y = 1.5;
    const right = await loadSplat(overlay, SPLAT_URL);
    right.name = "right";
    right.position.x = 4;
    right.position.y = 1.5;

    const rootLeft = createPost(engine, root, -5);
    const rootMiddle = createPost(engine, root, -4);
    const rootRight = createPost(engine, root, -3);
    const rootMoved = createPost(engine, root, -2);
    const rootLate = createPost(engine, root, -1);
    const overlayLeft = createPost(engine, overlay, 1);
    const overlayRight = createPost(engine, overlay, 2);
    const overlayLate = createPost(engine, overlay, 3);
    const spare = createPost(engine, overlay, 4);

    // Where each cloud's centre column falls.
    const leftX = 346;
    const middleX = 640;
    const rightX = 934;
    const y = 288;
    const lateRootX = 493;
    const lateOverlayX = 787;
    const lateY = 100;
    createTile(engine, root, leftX, y);
    createTile(engine, root, middleX, y);
    createTile(engine, root, rightX, y);
    createTile(engine, root, lateRootX, lateY);
    createTile(engine, overlay, leftX, y);
    createTile(engine, overlay, rightX, y);
    createTile(engine, overlay, lateOverlayX, lateY);

    await registerScene(root);
    await registerScene(overlay);
    await startEngine(engine);
    await Promise.all([left.firstSortReady, middle.firstSortReady, right.firstSortReady]);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const rootPicker = createGpuPicker(root);
    const overlayPicker = createGpuPicker(overlay);
    await check(rootPicker, leftX, y, "left", rootLeft);
    await check(rootPicker, middleX, y, "middle", rootMiddle);
    await check(rootPicker, rightX, y, "tile", rootRight);
    await check(overlayPicker, leftX, y, "tile", overlayLeft);
    await check(overlayPicker, rightX, y, "right", overlayRight);

    // A pick reads the matrices of its own turn, not the last frame's.
    middle.position.x = 4;
    await check(rootPicker, rightX, y, "middle", rootMoved);
    middle.position.x = 0;

    // Attached after the first frame: a pick answers them at once. Only the
    // overlay draws its own, as only its renderables are bound again.
    const lateRoot = await loadSplat(root, SPLAT_URL);
    lateRoot.name = "late root";
    lateRoot.position.x = -2;
    lateRoot.position.y = 4;
    const lateOverlay = await loadSplat(overlay, SPLAT_URL);
    lateOverlay.name = "late overlay";
    lateOverlay.position.x = 2;
    lateOverlay.position.y = 4;
    await check(rootPicker, lateRootX, lateY, "late root", rootLate);
    await check(overlayPicker, lateOverlayX, lateY, "late overlay", overlayLate);
    removeFromScene(overlay, spare);
    await lateOverlay.firstSortReady;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    canvas.dataset.ready = "true";
}

main().catch(console.error);
