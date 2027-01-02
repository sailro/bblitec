// Regression gate: views that redefine their ShaderMaterial, and the size of
// an instanced mesh's GPU buffers.
//
// Three quads draw only through views `createMaterialView(source,
// { features: 0 })` made and `Object.defineProperty` redefined, as an
// application's identity capture does. The left one's view replaces both
// stages and adds a uniform of its own. The other two keep their stages and
// replace their blend: the middle one keeps the brighter of itself and what
// it covers (`max`), the right one erases what it covers. The bar below is as
// long as the bytes the instanced boxes' GPU buffers count, read from the
// pool the renderer uploads.

import {
    addMeshToTask,
    addTask,
    addToScene,
    createArcRotateCamera,
    createBox,
    createCopyToTextureTask,
    createEngine,
    createHemisphericLight,
    createMaterialView,
    createPlane,
    createRenderTarget,
    createRenderTask,
    createSceneContext,
    createShaderMaterial,
    createStandardMaterial,
    onBeforeRender,
    registerScene,
    setShaderUniform,
    setThinInstances,
    startEngine,
    type Material,
    type Mesh,
    type ShaderMaterial,
    type ShaderUniformDecl,
} from "babylon-lite";

const varyings = `struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) vUv: vec2<f32> };`;
const vertexSource = `${varyings}
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
    out.vUv = input.uv;
    return out;
}`;
const fragmentSource = `${varyings}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    return vec4<f32>(shaderUniforms.uColor.rgb * (0.5 + 0.5 * input.vUv.x), shaderUniforms.uColor.a);
}`;

interface Capture {
    readonly struct: string;
}
/** The materials whose views draw their capture; any other's keep their stages. */
const captures = new WeakMap<Material, Capture>();
const CAPTURE_BASE: ShaderUniformDecl = { name: "uCaptureBase", type: "vec4<f32>", defaultValue: [1, 0, 0, 0] };
const KEEP_BRIGHTER: GPUBlendState = {
    color: { operation: "max", srcFactor: "one", dstFactor: "one" },
    alpha: { operation: "max", srcFactor: "one", dstFactor: "one" },
};
const ERASE: GPUBlendState = {
    color: { operation: "add", srcFactor: "zero", dstFactor: "zero" },
    alpha: { operation: "add", srcFactor: "zero", dstFactor: "one" },
};

type UniformState = ShaderMaterial & {
    _uniformValues: Map<string, { decl: ShaderUniformDecl; value: Float32Array }>;
};

function defineCaptureBase(view: ShaderMaterial, source: ShaderMaterial, base: number): void {
    const uniformValues = new Map((source as UniformState)._uniformValues);
    uniformValues.set(CAPTURE_BASE.name, { decl: CAPTURE_BASE, value: Float32Array.of(base, 0, 0, 0) });
    Object.defineProperties(view, {
        uniformDecls: { value: [...source.uniformDecls, CAPTURE_BASE], enumerable: true, configurable: true },
        _uniformValues: { value: uniformValues, enumerable: true, configurable: true },
        _shaderDevice: { value: undefined, writable: true, enumerable: true, configurable: true },
        _shaderBindings: { value: undefined, writable: true, enumerable: true, configurable: true },
        _shaderCustomUbo: { value: null, writable: true, enumerable: true, configurable: true },
        _shaderCustomSpec: { value: null, writable: true, enumerable: true, configurable: true },
        _shaderCustomData: { value: null, writable: true, enumerable: true, configurable: true },
        _shaderCustomVersion: { value: -1, writable: true, enumerable: true, configurable: true },
    });
}

function captureView(source: ShaderMaterial, base = 1): ShaderMaterial {
    const capture = captures.get(source);
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    if (capture) {
        Object.defineProperty(view, "vertexSource", {
            value: source.vertexSource.replace("out.vUv = input.uv;", "out.vUv = input.uv.yx * 4.0;"),
            configurable: true,
        });
        Object.defineProperty(view, "fragmentSource", {
            value: `${capture.struct}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let band = fract(input.vUv.x + shaderUniforms.uCaptureBase.x);
    return vec4<f32>(band, 0.8 - 0.5 * band, 0.2, 1.0);
}`,
            configurable: true,
        });
        defineCaptureBase(view, source, base);
    } else {
        Object.defineProperty(view, "blend", {
            value: source.depthWrite ? KEEP_BRIGHTER : ERASE,
            configurable: true,
        });
    }
    Object.defineProperty(view, "transmissive", { value: false, configurable: true });
    return view;
}

interface GpuBuffers {
    thinInstances?: { _gpuBuffer?: GPUBuffer | null } | null;
}

function instanceBytes(mesh: Mesh): number {
    const buffer = (mesh as unknown as GpuBuffers).thinInstances?._gpuBuffer;
    return buffer ? Number((buffer as { size?: number }).size) : 0;
}

async function main(): Promise<void> {
    const __initStart = performance.now();
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 6, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));

    const target = createRenderTarget({
        lbl: "captures",
        format: engine.format,
        dFormat: "depth24plus-stencil8",
        samples: 1,
        size: engine,
    });
    const task = createRenderTask({ name: "captures", rt: target, clr: true, clrColor: { r: 0.2, g: 0.2, b: 0.3, a: 1 } }, engine, scene);
    addTask(scene, task);
    addTask(scene, createCopyToTextureTask({ name: "present", sourceTexture: target, targetTexture: engine.scRT }, engine, scene));

    const boxes = createBox(engine, 0.3);
    boxes.material = createStandardMaterial();
    const matrices = new Float32Array(16 * 9);
    for (let i = 0; i < 9; i++) {
        matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (i - 4) * 0.6, 0, 1, 1], i * 16);
    }
    setThinInstances(boxes, matrices, 9);
    addToScene(scene, boxes);
    addMeshToTask(task, boxes);

    const quad = (x: number, y: number, width: number, height: number): Mesh => {
        const plane = createPlane(engine, { width, height });
        plane.position.x = x;
        plane.position.y = y;
        return plane;
    };
    const opaque = createShaderMaterial({
        vertexSource,
        attributes: ["position", "uv"],
        backFaceCulling: false,
        name: "captured",
        fragmentSource,
        uniforms: ["worldViewProjection", { name: "uColor", type: "vec4<f32>", defaultValue: [1, 0, 0, 1] }],
    });
    captures.set(opaque, { struct: varyings });
    const brighter = createShaderMaterial({
        vertexSource,
        attributes: ["position", "uv"],
        backFaceCulling: false,
        name: "brighter",
        fragmentSource,
        uniforms: ["worldViewProjection", { name: "uColor", type: "vec4<f32>", defaultValue: [0.4, 0.6, 1, 0.5] }],
        needAlphaBlending: true,
        depthWrite: true,
    });
    const erasing = createShaderMaterial({
        vertexSource,
        attributes: ["position", "uv"],
        backFaceCulling: false,
        name: "erasing",
        fragmentSource,
        uniforms: ["worldViewProjection", { name: "uColor", type: "vec4<f32>", defaultValue: [0, 1, 0, 0.5] }],
        needAlphaBlending: true,
    });
    addMeshToTask(task, quad(-1.5, 0, 1.2, 1.6), { material: captureView(opaque, 0.25) });
    addMeshToTask(task, quad(0, 0, 1.2, 1.6), { material: captureView(brighter) });
    addMeshToTask(task, quad(1.5, 0, 1.2, 1.6), { material: captureView(erasing) });

    const counted = createShaderMaterial({
        vertexSource,
        attributes: ["position", "uv"],
        backFaceCulling: false,
        name: "counted",
        fragmentSource: `${varyings}
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
    let reached = input.vUv.x * 1024.0 < shaderUniforms.uBytes;
    return select(vec4<f32>(0.1, 0.1, 0.1, 1.0), vec4<f32>(1.0, 0.8, 0.2, 1.0), reached);
}`,
        uniforms: ["worldViewProjection", { name: "uBytes", type: "f32", defaultValue: 0 }],
    });
    const bar = quad(0, -1.3, 4, 0.3);
    bar.material = counted;
    addToScene(scene, bar);
    addMeshToTask(task, bar);
    onBeforeRender(scene, () => setShaderUniform(counted, "uBytes", instanceBytes(boxes)));

    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.drawCalls = String(engine.drawCallCount);
    canvas.dataset.initMs = String(performance.now() - __initStart);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
