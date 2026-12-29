// Project-owned differential gate: discards a uniform decides.
//
// The fragment discards only while `uOpacity` is under one. SDL_GPU draws an
// opaque material with the variant whose discard was removed and a faded one
// with the whole fragment; both must draw the browser's pixels, also for a
// material faded or restored after its creation.

import {
    addToScene,
    createArcRotateCamera,
    createBox,
    createEngine,
    createSceneContext,
    createShaderMaterial,
    registerScene,
    setShaderUniform,
    startEngine,
} from "@babylonjs/lite";
import type { ShaderMaterial } from "@babylonjs/lite";
import { SURFACE_VERTEX } from "./regression-option-surface.js";

function fading(name: string, opacity: number, tint: [number, number, number]): ShaderMaterial {
    return createShaderMaterial({
        name,
        vertexSource: SURFACE_VERTEX.replace("HEIGHT", "1.0"),
        fragmentSource: `struct VertexOutput{@builtin(position) position:vec4<f32>,};
fn dither(pixel:vec2<f32>)->f32{
    let cell = floor(pixel / 4.0);
    return fract((cell.x + cell.y * 2.0) * 0.25);
}
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{
    if (shaderUniforms.uOpacity < 0.999 && dither(input.position.xy) >= shaderUniforms.uOpacity) { discard; }
    return vec4<f32>(shaderUniforms.uTint, 1.0);
}`,
        attributes: ["position"],
        uniforms: [
            "worldViewProjection",
            { name: "uTint", type: "vec3<f32>", defaultValue: tint },
            { name: "uOpacity", type: "f32", defaultValue: opacity },
        ],
        backFaceCulling: false,
    });
}

const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
scene.clearColor = { r: 0.1, g: 0.1, b: 0.15, a: 1 };

const opaque = fading("opaque", 1, [0.8, 0.3, 0.2]);
const faded = fading("faded", 0.5, [0.2, 0.7, 0.3]);
const fadedLater = fading("faded-later", 1, [0.2, 0.4, 0.9]);
const restored = fading("restored", 0.25, [0.9, 0.8, 0.2]);
setShaderUniform(fadedLater, "uOpacity", 0.75);
setShaderUniform(restored, "uOpacity", 1);

[opaque, faded, fadedLater, restored].forEach((material, index) => {
    const box = createBox(engine, { size: 0.9 });
    box.position.x = index * 1.2 - 1.8;
    box.material = material;
    addToScene(scene, box);
});
scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2.4, 6, { x: 0, y: 0, z: 0 });
await registerScene(scene);
await startEngine(engine);
