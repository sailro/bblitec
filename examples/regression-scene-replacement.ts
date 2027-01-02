// Regression gate: a scene whose frame graph chains tasks is disposed, and
// another one takes its place on the same engine.
//
// Each world draws an effect pass into a target of its own, blooms it to the
// canvas over intermediates sized from that target, and keeps a copy of it in
// a history target the copy task owns. The first world is red and is replaced
// after three frames. The second one's colour counts the effect task's own
// `dispose`, which the program wraps: green when disposing the first world ran
// it once, red otherwise. Its bright disc shows the bloom still runs.

import {
    addTask,
    createArcRotateCamera,
    createBloomPostProcessTask,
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
    type SceneContext,
} from "babylon-lite";

const DISC_WGSL = `struct Tint { color: vec4<f32> };
@group(0) @binding(0) var<uniform> tint: Tint;
@fragment fn effectFragment(input: EffectVertexOutput) -> @location(0) vec4<f32> {
    let lit = step(distance(input.uv, vec2<f32>(0.5, 0.5)), 0.2);
    return vec4<f32>(mix(tint.color.rgb * 0.5, vec3<f32>(1.0, 1.0, 0.8), lit), 1.0);
}`;

let disposals = 0;
let frames = 0;

function world(engine: EngineContext, effect: EffectWrapper, color: [number, number, number]): SceneContext {
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 5, { x: 0, y: 0, z: 0 });
    const drawn = createRenderTarget({ lbl: "drawn", format: engine.format, samples: 1, size: engine });
    const history = createRenderTarget({ lbl: "history", format: engine.format, samples: 1, size: engine });

    setEffectUniforms(effect, new Float32Array([color[0], color[1], color[2], 1]));
    const task = createEffectRenderTask({ name: "disc", effect, target: drawn }, engine, scene);
    const dispose = task.dispose.bind(task);
    task.dispose = () => {
        disposals++;
        dispose();
    };
    addTask(scene, task);
    addTask(
        scene,
        createBloomPostProcessTask({ name: "bloom", sourceTexture: drawn, targetTexture: engine.scRT, threshold: 0.6, weight: 0.6, kernel: 48 }, engine, scene)
    );
    addTask(scene, createCopyToTextureTask({ name: "history", sourceTexture: drawn, targetTexture: history, ownsTargetTexture: true }, engine, scene));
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
    let current: SceneContext | null = null;
    while (disposals < 2 && frames < 6) {
        if (current) {
            unregisterScene(current);
            disposeScene(current);
        }
        const next = world(engine, effect, disposals === 1 ? [0, 0.8, 0.2] : [1, 0, 0]);
        await registerScene(next);
        if (!current) await startEngine(engine);
        current = next;
        await framesDrawn(3);
    }
    canvas.dataset.ready = "true";
}

main().catch(console.error);
