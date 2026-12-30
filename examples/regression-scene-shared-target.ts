// Regression gate: a disposed scene releases its tasks' targets, and the scene
// that takes its place draws into one of them again.
//
// The program owns `drawn` and `small`. Each world draws a disc
// into `drawn`, copies it into `small` and shows both: `drawn` blurred over the
// canvas, `small` in a corner. Disposing the first, red world destroys the
// attachments of `drawn`; the second, green world's task builds them again.

import {
    addTask,
    createArcRotateCamera,
    createBlurPostProcessTask,
    createCopyToTextureTask,
    createEffectRenderTask,
    createEffectWrapper,
    createEngine,
    createRenderTarget,
    createSceneContext,
    disposeScene,
    onBeforeRender,
    registerScene,
    setEffectUniforms,
    startEngine,
    unregisterScene,
    type EffectWrapper,
    type EngineContext,
    type RenderTarget,
    type SceneContext,
} from "babylon-lite";

const DISC_WGSL = `struct Tint { color: vec4<f32> };
@group(0) @binding(0) var<uniform> tint: Tint;
@fragment fn effectFragment(input: EffectVertexOutput) -> @location(0) vec4<f32> {
    let lit = step(distance(input.uv, vec2<f32>(0.5, 0.5)), 0.2);
    return vec4<f32>(mix(tint.color.rgb * 0.5, vec3<f32>(1.0, 1.0, 0.8), lit), 1.0);
}`;

let frames = 0;

function world(engine: EngineContext, effect: EffectWrapper, drawn: RenderTarget, small: RenderTarget, color: [number, number, number]): SceneContext {
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 5, { x: 0, y: 0, z: 0 });
    setEffectUniforms(effect, new Float32Array([color[0], color[1], color[2], 1]));
    addTask(scene, createEffectRenderTask({ name: "disc", effect, target: drawn }, engine, scene));
    addTask(scene, createCopyToTextureTask({ name: "small", sourceTexture: drawn, targetTexture: small }, engine, scene));
    addTask(scene, createBlurPostProcessTask({ name: "blur", sourceTexture: drawn, targetTexture: engine.scRT, direction: { x: 1, y: 0 }, kernel: 48 }, engine, scene));
    addTask(
        scene,
        createCopyToTextureTask({ name: "corner", sourceTexture: small, targetTexture: engine.scRT, viewport: { x: 0.02, y: 0.02, width: 0.3, height: 0.3 } }, engine, scene)
    );
    onBeforeRender(scene, () => {
        frames++;
    });
    return scene;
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
    const effect = createEffectWrapper(engine, {
        name: "disc",
        fragmentWGSL: DISC_WGSL,
        bindings: [{ name: "tint", binding: 0, kind: "uniform", uniformByteLength: 16 }],
    });
    const drawn = createRenderTarget({ lbl: "drawn", format: engine.format, samples: 1, size: engine });
    const small = createRenderTarget({ lbl: "small", format: engine.format, samples: 1, size: { width: 320, height: 180 } });
    let current: SceneContext | null = null;
    while (frames < 6) {
        if (current) {
            unregisterScene(current);
            disposeScene(current);
        }
        const next = world(engine, effect, drawn, small, current ? [0, 0.8, 0.2] : [1, 0, 0]);
        await registerScene(next);
        if (!current) await startEngine(engine);
        current = next;
        await framesDrawn(3);
    }
    canvas.dataset.ready = "true";
}

main().catch(console.error);
