import assert from "node:assert/strict";
import test from "node:test";
import { engineCallName, objectField, unview } from "../src/ir/engine.js";
import type { IrExpression, IrFunction } from "../src/ir/model.js";
import { walkFunction } from "../src/ir/walk.js";
import { staged } from "./ir-fixture.js";

const VERTEX = `struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * HEIGHT, 1.0);
  return out;
}`;

const FRAGMENT = `struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(shaderUniforms.uTint, 1.0);
}`;

function engineCalls(
    fn: IrFunction,
    name: string,
): (IrExpression & { kind: "call" })[] {
    const calls: (IrExpression & { kind: "call" })[] = [];
    walkFunction(fn, (expression) => {
        if (expression.kind === "call" && engineCallName(expression) === name)
            calls.push(expression);
    });
    return calls;
}

function constantField(
    call: IrExpression & { kind: "call" },
    name: string,
): unknown {
    const options = call.arguments[0]?.value;
    const field = options ? objectField(options, name) : undefined;
    const value = field && unview(field);
    return value?.kind === "constant" ? value.value : undefined;
}

test("splits createShaderMaterial across cooperating option paths, PRESENT records, and uniforms spreads", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
interface SurfaceOptions {
    tint: [number, number, number];
    bright?: boolean;
    glow?: { strength: number };
    tall: boolean;
}
function surface(name: string, opts: SurfaceOptions): ShaderMaterial {
    const vertexSource = VERTEX.replace("HEIGHT", opts.tall ? "1.6" : "0.8");
    const glow = opts.glow ? " + vec3<f32>(shaderUniforms.uGlow)" : "";
    let fragmentSource = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(shaderUniforms.uTint\${glow}, 1.0);
}\`;
    if (opts.bright) fragmentSource = fragmentSource.replace("shaderUniforms.uTint", "shaderUniforms.uTint * 2.0");
    return createShaderMaterial({
        name,
        vertexSource,
        fragmentSource,
        attributes: ["position"],
        uniforms: [
            "worldViewProjection",
            { name: "uTint", type: "vec3<f32>", defaultValue: opts.tint },
            ...(opts.glow ? [{ name: "uGlow", type: "f32" as const, defaultValue: opts.glow.strength }] : []),
        ],
        backFaceCulling: false,
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const rows = JSON.parse('[{ "tall": true, "bright": true, "glow": null }]') as { tall: boolean; bright: boolean | null; glow: number | null }[];
    for (const row of rows) {
        const box = createBox(engine, 1);
        box.material = surface("s", {
            tint: [0.2, 0.3, 0.4],
            tall: row.tall,
            bright: row.bright === null ? undefined : row.bright,
            glow: row.glow === null ? undefined : { strength: row.glow },
        });
        addToScene(scene, box);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-options.ts",
    );
    const surface = ir.functions.find((fn) => fn.name === "surface");
    assert.ok(surface, dump);
    const calls = engineCalls(surface, "createShaderMaterial");
    // 2 (tall) * 2 (glow PRESENT | undefined) * 3 (bright true | false | undefined) = 12 arms.
    assert.equal(calls.length, 12, dump);
    for (const call of calls) {
        assert.equal(typeof constantField(call, "vertexSource"), "string");
        assert.equal(typeof constantField(call, "fragmentSource"), "string");
        const uniforms = unview(
            objectField(call.arguments[0]!.value, "uniforms")!,
        );
        assert.equal(uniforms.kind, "array");
        assert.equal(
            uniforms.elements.some((element) => element.spread),
            false,
        );
    }
    // Optional record presence check emitted for `opts.glow`.
    assert.match(
        dump,
        /binary\(!=, property\(local\(opts#\d+\), glow\), constant\(null\)\)/,
    );
});

test("splits createShaderMaterial over nested optional record member paths", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function make(opts: { tone?: { warm: boolean } }): ShaderMaterial {
    const scale = opts.tone ? (opts.tone.warm ? "1.5" : "1.0") : "0.5";
    return createShaderMaterial({
        name: "nested",
        vertexSource: VERTEX.replace("HEIGHT", scale),
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const rows = JSON.parse('[{}]') as { tone?: { warm: boolean } }[];
    for (const row of rows) {
        const box = createBox(engine, 1);
        box.material = make(row);
        addToScene(scene, box);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-nested.ts",
    );
    const make = ir.functions.find((fn) => fn.name === "make");
    assert.ok(make, dump);
    const calls = engineCalls(make, "createShaderMaterial");
    // 3 arms: (tone PRESENT, warm true), (tone PRESENT, warm false), (tone undefined).
    assert.equal(calls.length, 3, dump);
    const scales = calls.map((call) =>
        String(constantField(call, "vertexSource")),
    );
    assert.ok(
        scales.some((source) => source.includes("1.5")),
        dump,
    );
    assert.ok(
        scales.some((source) => source.includes("1.0")),
        dump,
    );
    assert.ok(
        scales.some((source) => source.includes("0.5")),
        dump,
    );
});

test("splits closed shader builder over union mode without splitting on ignored name", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
import { wgsl } from "babylon-lite/shader/wgsl.js";
type Mode = "opaque" | "blend";
function buildVertex(mode: Mode) {
    return wgsl\`@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> {
  var p = input.position;
  \${mode === "blend" ? wgsl\`p.y = p.y - 0.1;\` : wgsl\`\`}
  return shaderSystem.worldViewProjection * vec4<f32>(p, 1.0);
}\`;
}
const fragmentSource = wgsl\`@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }\`;
function voxel(name: string, mode: Mode): ShaderMaterial {
    return createShaderMaterial({
        name,
        vertexSource: buildVertex(mode),
        fragmentSource,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        backFaceCulling: mode !== "blend",
        needAlphaBlending: mode === "blend",
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const a = createBox(engine, 1);
    a.material = voxel("opaque", "opaque");
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = voxel("blend", "blend");
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-mode.ts",
    );
    const voxel = ir.functions.find((fn) => fn.name === "voxel");
    assert.ok(voxel, dump);
    const calls = engineCalls(voxel, "createShaderMaterial");
    // Only 2 arms (one per mode), not 4 (name is ignored).
    assert.equal(calls.length, 2, dump);
    assert.deepEqual(
        calls.map((call) => constantField(call, "needAlphaBlending")),
        [false, true],
    );
    assert.deepEqual(
        calls.map((call) => constantField(call, "backFaceCulling")),
        [true, false],
    );
    for (const call of calls)
        assert.equal(typeof constantField(call, "vertexSource"), "string");
});

test("splits createShaderMaterial over loop selectors and propagates splitHandles to setters", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, createSolidTexture2D, registerScene, setShaderTexture, startEngine } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
const SPECS = [
    { id: "a", height: "1.6", hasUv: true },
    { id: "b", height: "0.8", hasUv: false },
] as const;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const tex = createSolidTexture2D(engine, [255, 255, 255, 255]);
    for (const spec of SPECS) {
        const material = createShaderMaterial({
            name: spec.id,
            vertexSource: VERTEX.replace("HEIGHT", spec.height),
            fragmentSource: FRAGMENT,
            attributes: spec.hasUv ? ["position", "uv"] : ["position"],
            uniforms: ["worldViewProjection"],
            samplers: ["uTex"],
        });
        setShaderTexture(material, "uTex", tex);
        const box = createBox(engine, 1);
        box.material = material;
        addToScene(scene, box);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-loop-shader.ts",
    );
    const main = ir.functions.find((fn) => fn.name === "main");
    assert.ok(main, dump);
    const creations = engineCalls(main, "createShaderMaterial");
    assert.equal(creations.length, 2, dump);
    assert.ok(
        String(constantField(creations[0]!, "vertexSource")).includes("1.6"),
    );
    assert.ok(
        String(constantField(creations[1]!, "vertexSource")).includes("0.8"),
    );
    // `splitHandles` propagates the split to `setShaderTexture`.
    assert.equal(engineCalls(main, "setShaderTexture").length, 2, dump);
});

test("ignores unreferenced boolean parameters and enforces MAX_ARMS on composed options", () => {
    const { ir: okIr, dump: okDump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function make(tall: boolean, a: boolean, b: boolean, c: boolean, d: boolean): ShaderMaterial {
    if (a && b && c && d) console.log("unused");
    return createShaderMaterial({
        name: "filtered",
        vertexSource: VERTEX.replace("HEIGHT", tall ? "1.6" : "0.8"),
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const row = JSON.parse('{"t":true,"a":false,"b":false,"c":false,"d":false}') as { t: boolean; a: boolean; b: boolean; c: boolean; d: boolean };
    const box = createBox(engine, 1);
    box.material = make(row.t, row.a, row.b, row.c, row.d);
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-filter.ts",
    );
    const makeOk = okIr.functions.find((fn) => fn.name === "make");
    assert.ok(makeOk, okDump);
    assert.equal(engineCalls(makeOk, "createShaderMaterial").length, 2, okDump);

    const { ir: overIr, dump: overDump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function make(a: boolean, b: boolean, c: boolean, d: boolean, e: boolean): ShaderMaterial {
    const h = \`\${a ? 1 : 0}.\${b ? 1 : 0}\${c ? 1 : 0}\${d ? 1 : 0}\${e ? 1 : 0}\`;
    return createShaderMaterial({
        name: "too-many",
        vertexSource: VERTEX.replace("HEIGHT", h),
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const r = JSON.parse('{"a":true,"b":false,"c":true,"d":false,"e":true}') as { a: boolean; b: boolean; c: boolean; d: boolean; e: boolean };
    const box = createBox(engine, 1);
    box.material = make(r.a, r.b, r.c, r.d, r.e);
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-max-arms.ts",
    );
    const makeOver = overIr.functions.find((fn) => fn.name === "make");
    assert.ok(makeOver, overDump);
    // 2^5 = 32 > MAX_ARMS (16): stays unsplit.
    assert.equal(
        engineCalls(makeOver, "createShaderMaterial").length,
        1,
        overDump,
    );
});

test("leaves already-known composed options unsplit even when call sites pass distinct names", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX.replace("HEIGHT", "1.0"))};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function createFlat(name: string): ShaderMaterial {
    return createShaderMaterial({
        name,
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const a = createBox(engine, 1);
    a.material = createFlat("a");
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = createFlat("b");
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-known.ts",
    );
    const createFlat = ir.functions.find((fn) => fn.name === "createFlat");
    assert.ok(createFlat, dump);
    assert.equal(
        engineCalls(createFlat, "createShaderMaterial").length,
        1,
        dump,
    );
});

test("resolves conditional spreads inside composed attributes", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX.replace("HEIGHT", "1.0"))};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function make(opts: { hasUv: boolean }): ShaderMaterial {
    return createShaderMaterial({
        name: "attrs",
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position", ...(opts.hasUv ? ["uv"] : [])],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const row = JSON.parse('{"hasUv":true}') as { hasUv: boolean };
    const box = createBox(engine, 1);
    box.material = make(row);
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-attrs-spread.ts",
    );
    const make = ir.functions.find((fn) => fn.name === "make");
    assert.ok(make, dump);
    const calls = engineCalls(make, "createShaderMaterial");
    assert.equal(calls.length, 2, dump);
    const lengths = calls.map((call) => {
        const attributes = unview(
            objectField(call.arguments[0]!.value, "attributes")!,
        );
        assert.equal(attributes.kind, "array");
        assert.equal(
            attributes.elements.some((element) => element.spread),
            false,
        );
        return attributes.elements.length;
    });
    assert.deepEqual(lengths, [2, 1]);
});
