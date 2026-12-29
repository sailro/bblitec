// Three scenes on one surface. The first renders only into a texture, the
// second clears the surface and draws a sphere, and the third only copies the
// texture into a corner, which leaves the rest of the surface as it is. The
// first one's box turns every frame, so its picture is this frame's.
import {
    addTask,
    addToScene,
    createArcRotateCamera,
    createBox,
    createCopyToTextureTask,
    createEngine,
    createHemisphericLight,
    createRenderTarget,
    createRenderTask,
    createSceneContext,
    createSphere,
    createStandardMaterial,
    onBeforeRender,
    registerScene,
    startEngine,
} from "@babylonjs/lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1 });

    const source = createSceneContext(engine, { defaultRenderTask: false });
    source.camera = createArcRotateCamera(-Math.PI / 2, 1.1, 5, { x: 0, y: 0, z: 0 });
    addToScene(source, createHemisphericLight([0, 1, 0], 1));
    const box = createBox(engine, 1.6);
    const orange = createStandardMaterial();
    orange.diffuseColor = [0.9, 0.35, 0.2];
    box.material = orange;
    addToScene(source, box);
    let frames = 0;
    onBeforeRender(source, () => {
        frames++;
        box.rotation.y = Math.min(frames, 4) * 0.2;
    });
    const picture = createRenderTarget({ lbl: "picture", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: engine });
    addTask(source, createRenderTask({ name: "picture", rt: picture, clrColor: { r: 0.1, g: 0.3, b: 0.2, a: 1 }, clr: true }, engine, source));

    const shown = createSceneContext(engine);
    shown.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    shown.camera = createArcRotateCamera(-Math.PI / 2, 1.1, 5, { x: 0, y: 0, z: 0 });
    addToScene(shown, createHemisphericLight([0, 1, 0], 1));
    const sphere = createSphere(engine, { diameter: 1.4 });
    sphere.position.x = -1.2;
    sphere.material = createStandardMaterial();
    addToScene(shown, sphere);

    const inset = createSceneContext(engine, { defaultRenderTask: false });
    addTask(
        inset,
        createCopyToTextureTask({ name: "corner", sourceTexture: picture, targetTexture: engine.scRT, viewport: { x: 0.5, y: 0.5, width: 0.45, height: 0.45 } }, engine, inset),
    );

    await registerScene(source);
    await registerScene(shown);
    await registerScene(inset);
    await startEngine(engine);
    for (let frame = 0; frame < 6; frame++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    canvas.dataset.ready = "true";
}

main().catch(console.error);
