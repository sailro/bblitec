// The fog each material group composes with. Four scenes share the surface,
// each with a PBR sphere over a Standard box, whose groups take the fog their
// scene has when they are built: the first scene has one from the start, and
// the second is given one once registered, which neither group draws. In the
// third a gamma albedo rebuilds the PBR group, which then draws the late fog
// while the Standard box keeps going without. The fourth has no Standard mesh
// until its fog has come: the box is built with it, the sphere was not.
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
    onBeforeRender,
    registerScene,
    setFog,
    setPbrGammaAlbedo,
    startEngine,
    type EngineContext,
    type PbrMaterialProps,
    type SceneContext,
} from "@babylonjs/lite";

let frames = 0;

/** A lit view of `scene` in the quarter of the surface that starts at `x`. */
function view(scene: SceneContext, x: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.3, 7, { x: 0, y: 0, z: 0 });
    camera.viewport = { x, y: 0, width: 1 / 4, height: 1 };
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
}

function ball(engine: EngineContext, scene: SceneContext, y: number, material: PbrMaterialProps): void {
    const sphere = createSphere(engine, { diameter: 1.4 });
    sphere.position.y = y;
    sphere.material = material;
    addToScene(scene, sphere);
}

function cube(engine: EngineContext, scene: SceneContext): void {
    const box = createBox(engine, 1.2);
    box.position.y = -1;
    box.material = createStandardMaterial();
    addToScene(scene, box);
}

function fog(scene: SceneContext): void {
    setFog(scene, { mode: 3, density: 0, start: 4, end: 10, color: [0.2, 0.6, 0.9] });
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

    const matte = createPbrMaterial({ baseColorFactor: [0.9, 0.4, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.6 });
    const decoded = createPbrMaterial({ baseColorFactor: [0.9, 0.4, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.6 });
    setPbrGammaAlbedo(decoded);

    const early = createSceneContext(engine);
    early.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    onBeforeRender(early, () => {
        frames++;
    });
    const { rt, rst } = early.defaultRenderTask!.config;
    const late = createOverlayScene(early, { rt, rst });
    const rebuilt = createOverlayScene(early, { rt, rst });
    const joined = createOverlayScene(early, { rt, rst });
    view(early, 0);
    view(late, 1 / 4);
    view(rebuilt, 2 / 4);
    view(joined, 3 / 4);
    for (const scene of [early, late, rebuilt, joined]) ball(engine, scene, 0.9, matte);
    for (const scene of [early, late, rebuilt]) cube(engine, scene);

    fog(early);
    for (const scene of [early, late, rebuilt, joined]) await registerScene(scene);
    fog(late);
    await startEngine(engine);
    await framesDrawn(2);

    fog(rebuilt);
    fog(joined);
    await framesDrawn(2);
    ball(engine, rebuilt, 2.4, decoded);
    cube(engine, joined);
    await framesDrawn(20);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
