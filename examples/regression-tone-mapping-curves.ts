// The tone-mapping curve each PBR group composes with. Four scenes share the
// surface, all with tone mapping on. The first selects the ACES curve before it
// is registered, and the second the neutral one. The third keeps the default
// curve: ACES comes once it is registered, and its sphere never takes it. The
// fourth is given ACES once it draws, and a gamma albedo then rebuilds its group,
// whose first sphere takes the curve with it.
import {
    AcesToneMapping,
    addToScene,
    createArcRotateCamera,
    createEngine,
    createHemisphericLight,
    createOverlayScene,
    createPbrMaterial,
    createSceneContext,
    createSphere,
    NeutralToneMapping,
    onBeforeRender,
    registerScene,
    setPbrGammaAlbedo,
    startEngine,
    type EngineContext,
    type PbrMaterialProps,
    type SceneContext,
} from "@babylonjs/lite";

let frames = 0;

/** A lit view of `scene`, tone mapped, in the quarter of the surface that starts at `x`. */
function view(scene: SceneContext, x: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.3, 7, { x: 0, y: 0, z: 0 });
    camera.viewport = { x, y: 0, width: 1 / 4, height: 1 };
    scene.camera = camera;
    scene.imageProcessing.toneMappingEnabled = true;
    addToScene(scene, createHemisphericLight([0, 1, 0], 2));
}

function ball(engine: EngineContext, scene: SceneContext, y: number, material: PbrMaterialProps): void {
    const sphere = createSphere(engine, { diameter: 1.6 });
    sphere.position.y = y;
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

    const matte = createPbrMaterial({ baseColorFactor: [0.9, 0.4, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.6 });
    const decoded = createPbrMaterial({ baseColorFactor: [0.9, 0.4, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.6 });
    setPbrGammaAlbedo(decoded);

    const aces = createSceneContext(engine);
    aces.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    onBeforeRender(aces, () => {
        frames++;
    });
    const { rt, rst } = aces.defaultRenderTask!.config;
    const neutral = createOverlayScene(aces, { rt, rst });
    const late = createOverlayScene(aces, { rt, rst });
    const rebuilt = createOverlayScene(aces, { rt, rst });
    view(aces, 0);
    view(neutral, 1 / 4);
    view(late, 2 / 4);
    view(rebuilt, 3 / 4);
    for (const scene of [aces, neutral, late, rebuilt]) ball(engine, scene, 1, matte);

    aces.imageProcessing.toneMapping = AcesToneMapping;
    neutral.imageProcessing.toneMapping = NeutralToneMapping;
    for (const scene of [aces, neutral, late, rebuilt]) await registerScene(scene);
    late.imageProcessing.toneMapping = AcesToneMapping;
    await startEngine(engine);
    await framesDrawn(2);

    rebuilt.imageProcessing.toneMapping = AcesToneMapping;
    ball(engine, late, -1, matte);
    ball(engine, rebuilt, -1, decoded);
    await framesDrawn(20);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
