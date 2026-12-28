import assert from "node:assert/strict";
import test from "node:test";
import { engineCallName, objectField, unview } from "../src/ir/engine.js";
import type { IrExpression, IrFunction } from "../src/ir/model.js";
import { walkFunction } from "../src/ir/walk.js";
import { selectedMaterial } from "../src/ir/engine-reach-materials.js";
import type { Reached } from "../src/ir/engine-reach-state.js";
import { engineProgram, staged } from "./ir-fixture.js";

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

test("a split material helper receives its selector in nested calls and parameter defaults", () => {
    for (const header of [
        "function make(tint: number, inner?: unknown)",
        "const make = (tint: number, inner?: unknown) =>",
    ]) {
        const { ir, dump } = staged(
            engineProgram(
                `    ${header} {
        const mat = createPbrMaterial({});
        setPbrMetallicReflectance(mat, { color: [1, tint, 0] });
        return mat;
    }
    function other(mat = make(0.75)) { return mat; }
    const a = createBox(engine);
    a.material = make(0.25, make(0.5));
    addToScene(scene, a);
    const b = createBox(engine);
    b.material = other();
    addToScene(scene, b);`,
                {
                    imports: [
                        "createPbrMaterial",
                        "setPbrMetallicReflectance",
                        "createBox",
                        "addToScene",
                    ],
                },
            ),
            "split-default.ts",
        );
        const make = ir.functions.find((fn) => fn.name === "make");
        assert.ok(make, dump);
        assert.equal(make.parameters.length, 3, dump);
        const calls: unknown[][] = [];
        for (const fn of ir.functions)
            walkFunction(fn, (expression) => {
                if (expression.kind !== "call") return;
                const callee = expression.callee;
                const local = callee.kind === "value" && unview(callee.value);
                if (
                    !(callee.kind === "function" && callee.function === make) &&
                    !(
                        local &&
                        local.kind === "local" &&
                        local.local.name === "make"
                    )
                )
                    return;
                calls.push([
                    fn.name,
                    ...expression.arguments.map((arg) => {
                        const value = unview(arg.value);
                        if (value.kind === "call") return "nested";
                        assert.equal(value.kind, "constant");
                        return value.value;
                    }),
                ]);
            });
        assert.deepEqual(
            calls,
            [
                ["main", 0.25, "nested", 0],
                ["main", 0.5, undefined, 1],
                ["other", 0.75, undefined, 2],
            ],
            dump,
        );
    }
});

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
    // 2 (tall) * 2 (glow PRESENT | undefined) * 2 (bright truthy | !== true) = 8 arms.
    assert.equal(calls.length, 8, dump);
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

test("lifts a conditional pure-formatter shader builder passed through a material helper", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const HEADER = \`struct VertexInput { @location(0) position: vec3<f32>, };
struct VertexOutput { @builtin(position) position: vec4<f32>, };\`;
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
const fmtFloat = (value: number): string => Number.isInteger(value) ? value.toFixed(1) : String(value);
const buildVertex = (cfg: { scale: number; boost: number }): string => {
    const boostExpr = cfg.boost > 0 ? \`\${fmtFloat(cfg.boost)}\` : "0.0";
    return \`@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  let s = \${fmtFloat(cfg.scale)} + \${boostExpr};
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * s, 1.0);
  return out;
}\`;
};
const STATIC_VERT = \`@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  return out;
}\`;
function makeHelper(opts: { name: string; vertexSource: string }): ShaderMaterial {
    return createShaderMaterial({
        name: opts.name,
        vertexSource: wgsl\`\${\`\${HEADER}\\n\${opts.vertexSource}\`}\`,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cfg = JSON.parse('{"scale":1.5,"boost":0.25}') as { scale: number; boost: number };
    const a = createBox(engine, 1);
    a.material = makeHelper({ name: "dynamic", vertexSource: buildVertex(cfg) });
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeHelper({ name: "static", vertexSource: STATIC_VERT });
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-lifted-helper.ts",
    );
    const helper = ir.functions.find((fn) => fn.name === "makeHelper");
    assert.ok(helper, dump);
    const calls = engineCalls(helper, "createShaderMaterial");
    // 2 variants for buildVertex(cfg) + 1 static call site = 3 concrete creations.
    assert.equal(calls.length, 3, dump);
    for (const call of calls) {
        const vs = unview(
            objectField(call.arguments[0]!.value, "vertexSource")!,
        );
        assert.equal(vs.kind, "constant", dump);
    }
});

test("specializes createShaderMaterial reading from a WeakMap recipe registry", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial, ShaderMaterialOptions } from "babylon-lite";
const VERTEX_A = ${JSON.stringify(VERTEX.replace("HEIGHT", "1.0"))};
const VERTEX_B = ${JSON.stringify(VERTEX.replace("HEIGHT", "2.0"))};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
const recipes = new WeakMap<ShaderMaterial, { readonly options: ShaderMaterialOptions }>();
function createTracked(options: ShaderMaterialOptions): ShaderMaterial {
    const mat = createShaderMaterial(options);
    recipes.set(mat, { options });
    return mat;
}
function deriveVariant(source: ShaderMaterial): ShaderMaterial {
    const recipe = recipes.get(source)!;
    return createShaderMaterial({
        ...recipe.options,
        name: \`\${recipe.options.name}-derived\`,
        fragmentSource: FRAGMENT,
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const a = createTracked({ name: "a", vertexSource: VERTEX_A, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"] });
    const b = createTracked({ name: "b", vertexSource: VERTEX_B, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"] });
    const box = createBox(engine, 1);
    box.material = deriveVariant(a);
    addToScene(scene, box);
    const box2 = createBox(engine, 1);
    box2.material = deriveVariant(b);
    addToScene(scene, box2);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-weakmap-recipe.ts",
    );
    const derive = ir.functions.find((fn) => fn.name === "deriveVariant");
    assert.ok(derive, dump);
    const calls = engineCalls(derive, "createShaderMaterial");
    assert.equal(calls.length, 2, dump);
    for (const call of calls) {
        const vs = unview(
            objectField(call.arguments[0]!.value, "vertexSource")!,
        );
        assert.equal(vs.kind, "constant", dump);
    }
});

test("a WeakMap recipe records its site wherever the program sets it", () => {
    const program = (first: string, second: string, alias = "") =>
        `import { createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, type ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX.replace("HEIGHT", "1.0"))};
const recipes = new WeakMap<ShaderMaterial, { vertex: string }>();
${alias}
const make = (vertex: string): ShaderMaterial =>
    createShaderMaterial({ name: "m", vertexSource: vertex, fragmentSource: ${JSON.stringify(FRAGMENT)}, attributes: ["position"], uniforms: ["worldViewProjection"] });
function clone(source: ShaderMaterial): ShaderMaterial {
    const recipe = recipes.get(source)!;
    return createShaderMaterial({ name: "c", vertexSource: recipe.vertex, fragmentSource: ${JSON.stringify(FRAGMENT)}, attributes: ["position"], uniforms: ["worldViewProjection"] });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    const a = make(VERTEX), b = make(VERTEX);
    ${first}
    ${second}
    clone(a);
    clone(b);
    await registerScene(scene);
    await startEngine(engine);
}
main();
`;
    const setB = 'recipes.set(b, { vertex: VERTEX + "// b" });';
    const setA = 'recipes.set(a, { vertex: VERTEX + "// a" });';
    for (const first of [
        setB,
        `for (let i = 0; i < 1; i++) { ${setB} }`,
        `for (const each of [b]) { recipes.set(each, { vertex: VERTEX + "// b" }); }`,
        `try { ${setB} } catch { }`,
        `switch (Math.floor(Math.random())) { default: ${setB} }`,
        `Math.random() < 2 && recipes.set(b, { vertex: VERTEX + "// b" });`,
    ]) {
        const { ir, dump } = staged(
            program(first, setA),
            "case-split-weakmap-sites.ts",
        );
        let recorded = 0;
        for (const fn of ir.functions)
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic" &&
                    expression.callee.name === "WeakMap.prototype.set" &&
                    expression.callee.receiver?.kind === "local" &&
                    expression.callee.receiver.local.name === "recipes_site"
                )
                    recorded++;
            });
        assert.equal(recorded, 2, dump);
        // Each of the two clones (inlined) chooses between the two recipes.
        assert.equal(
            ir.functions
                .flatMap((fn) => engineCalls(fn, "createShaderMaterial"))
                .filter((call) => constantField(call, "name") === "c").length,
            4,
            dump,
        );
    }
    // A set through another name of the map is counted by no site.
    const { dump } = staged(
        program(
            'others.set(b, { vertex: VERTEX + "// b" });',
            setA,
            "const others = recipes;",
        ),
        "case-split-weakmap-sites.ts",
    );
    assert.ok(!dump.includes("recipes_site"), dump);
});

test("folds partial-record closed builders and lifts partial-record numeric lanes in call-site splits", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const fmt = (value: number): string => Number.isInteger(value) ? value.toFixed(1) : String(value);
interface StyleOpts {
    readonly name: string;
    readonly useScale: boolean;
    readonly color: readonly [number, number, number];
    readonly stripe?: { readonly count: number; readonly pitch: number };
}
function buildVert(opts: Pick<StyleOpts, "useScale">): string {
    return \`struct VertexInput { @location(0) position: vec3<f32>, };
struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * \${opts.useScale ? "2.0" : "1.0"}, 1.0);
  return out;
}\`;
}
function buildFrag(stripe?: { readonly count: number; readonly pitch: number }): string {
    const mod = stripe ? \`abs(fract(input.position.x * \${fmt(stripe.count)} / \${fmt(stripe.pitch)}) - 0.5)\` : "0.0";
    return \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  let m = \${mod};
  return vec4<f32>(shaderUniforms.uColor * (1.0 - m), 1.0);
}\`;
}
function makeStyled(opts: StyleOpts): ShaderMaterial {
    return createShaderMaterial({
        name: opts.name,
        vertexSource: wgsl\`\${buildVert(opts)}\`,
        fragmentSource: wgsl\`\${buildFrag(opts.stripe)}\`,
        attributes: ["position"],
        uniforms: [
            "worldViewProjection",
            { name: "uColor", type: "vec3<f32>", defaultValue: opts.color },
        ],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const runtime = JSON.parse('{"pitch":0.4,"r":0.8}') as { pitch: number; r: number };
    const a = createBox(engine, 1);
    a.material = makeStyled({ name: "plain", useScale: false, color: [runtime.r, 0.5, 0.2] });
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeStyled({ name: "striped", useScale: true, color: [runtime.r, 0.4, 0.3], stripe: { count: 3, pitch: runtime.pitch } });
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-partial-record-builder.ts",
    );
    const makeStyled = ir.functions.find((fn) => fn.name === "makeStyled");
    assert.ok(makeStyled, dump);
    const calls = engineCalls(makeStyled, "createShaderMaterial");
    assert.equal(calls.length, 2, dump);
    for (const call of calls) {
        const vs = unview(
            objectField(call.arguments[0]!.value, "vertexSource")!,
        );
        const fs = unview(
            objectField(call.arguments[0]!.value, "fragmentSource")!,
        );
        assert.equal(vs.kind, "constant", dump);
        assert.equal(fs.kind, "constant", dump);
    }
});

test("collapses truthy-only optional booleans from 3 outcomes to 2", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function make(opts: { a?: boolean; b?: boolean; c?: boolean; d?: boolean }): ShaderMaterial {
    const h = \`\${opts.a ? 1 : 0}.\${opts.b ?? false ? 1 : 0}\${opts.c === true ? 1 : 0}\${opts.d !== false ? 1 : 0}\`;
    return createShaderMaterial({
        name: "opt-bools",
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
    const r = JSON.parse('{}') as { a?: boolean; b?: boolean; c?: boolean; d?: boolean };
    const box = createBox(engine, 1);
    box.material = make(r);
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-opt-bool-collapse.ts",
    );
    const make = ir.functions.find((fn) => fn.name === "make");
    assert.ok(make, dump);
    // 4 optional booleans collapse from 3^4 = 81 to 2^4 = 16 (within MAX_ARMS).
    assert.equal(engineCalls(make, "createShaderMaterial").length, 16, dump);
});

test("prunes throwing guard arms, follows local property aliases, and lifts symbolic arithmetic formatters", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const fmt = (value: number): string => Number.isInteger(value) ? value.toFixed(1) : String(value);
function tonePrelude(drift: number): string {
    return \`fn tintFactor() -> f32 { return mix(\${fmt(1 - drift)}, \${fmt(1 + drift)}, 0.5); }\`;
}
function makeGuarded(opts: {
    readonly name: string;
    readonly drift: number;
    readonly requirePair?: boolean;
    readonly pair?: { readonly alt: boolean };
}): ShaderMaterial {
    if (opts.requirePair && !opts.pair) throw new Error("pair required");
    const pair = opts.pair;
    const h = pair ? (pair.alt ? "2.0" : "1.5") : "1.0";
    return createShaderMaterial({
        name: opts.name,
        vertexSource: wgsl\`\${VERTEX.replace("HEIGHT", h)}\`,
        fragmentSource: wgsl\`\${tonePrelude(opts.drift)}
struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(shaderUniforms.uTint * tintFactor(), 1.0);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection", { name: "uTint", type: "vec3<f32>", defaultValue: [1, 1, 1] }],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cfg = JSON.parse('{"drift":0.2,"alt":true}') as { drift: number; alt: boolean };
    const a = createBox(engine, 1);
    a.material = makeGuarded({ name: "a", drift: cfg.drift });
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeGuarded({ name: "b", drift: cfg.drift, requirePair: true, pair: { alt: cfg.alt } });
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-guard-alias-symbolic.ts",
    );
    const makeGuarded = ir.functions.find((fn) => fn.name === "makeGuarded");
    assert.ok(makeGuarded, dump);
    const calls = engineCalls(makeGuarded, "createShaderMaterial");
    assert.equal(calls.length, 3, dump);
    for (const call of calls) {
        const vs = unview(
            objectField(call.arguments[0]!.value, "vertexSource")!,
        );
        const fs = unview(
            objectField(call.arguments[0]!.value, "fragmentSource")!,
        );
        assert.equal(vs.kind, "constant", dump);
        assert.equal(fs.kind, "constant", dump);
        assert.ok(
            typeof fs.value === "string" &&
                fs.value.includes("shaderUniforms.bblDynamic"),
            dump,
        );
    }
});

test("ignores unrelated conditional spreads in WeakMap recipe specialization", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial, ShaderMaterialOptions } from "babylon-lite";
const VERTEX_A = ${JSON.stringify(VERTEX.replace("HEIGHT", "1.0"))};
const VERTEX_B = ${JSON.stringify(VERTEX.replace("HEIGHT", "2.0"))};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
const recipes = new WeakMap<ShaderMaterial, { readonly options: ShaderMaterialOptions; readonly bind?: (m: ShaderMaterial) => void }>();
function createTracked(options: ShaderMaterialOptions, bind?: (m: ShaderMaterial) => void): ShaderMaterial {
    const mat = createShaderMaterial(options);
    recipes.set(mat, { options, ...(bind ? { bind } : {}) });
    return mat;
}
function deriveVariant(source: ShaderMaterial): ShaderMaterial {
    const recipe = recipes.get(source)!;
    return createShaderMaterial({
        ...recipe.options,
        name: \`\${recipe.options.name}-derived\`,
        fragmentSource: FRAGMENT,
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const flag = JSON.parse('{"b":true}') as { b: boolean };
    const a = createTracked(
        { name: "a", vertexSource: VERTEX_A, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"] },
        flag.b ? (_m) => {} : undefined,
    );
    const b = createTracked({ name: "b", vertexSource: VERTEX_B, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"] });
    const box = createBox(engine, 1);
    box.material = deriveVariant(a);
    addToScene(scene, box);
    const box2 = createBox(engine, 1);
    box2.material = deriveVariant(b);
    addToScene(scene, box2);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-weakmap-unrelated-spread.ts",
    );
    const derive = ir.functions.find((fn) => fn.name === "deriveVariant");
    assert.ok(derive, dump);
    const calls = engineCalls(derive, "createShaderMaterial");
    assert.equal(calls.length, 2, dump);
    for (const call of calls) {
        const vs = unview(
            objectField(call.arguments[0]!.value, "vertexSource")!,
        );
        assert.equal(vs.kind, "constant", dump);
    }
});

test("folds string indexing, settled-if partial record helpers, and reassigned shader stage locals", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const AXES = [[0, 1, 2], [1, 0, 2]] as const;
const SWIZZLES = AXES.map((axes) => axes.map((i) => "xyz"[i]).join(""));
const HEADER = \`fn pickAxis(v: vec3<f32>) -> vec3<f32> { return v.\${SWIZZLES[1]}; }\`;
const VERTEX = ${JSON.stringify(VERTEX.replace("HEIGHT", "1.0"))};
const fmt = (value: number): string => Number.isInteger(value) ? value.toFixed(1) : String(value);
function seedWgsl(drift: number | null): string {
    return drift === null
        ? "fn seedGain() -> f32 { return 1.0; }"
        : \`fn seedGain() -> f32 { return mix(\${fmt(1 - drift)}, \${fmt(1 + drift)}, 0.5); }\`;
}
function laneFor(baseVertex: string, drift: number | undefined): {
    readonly vertex: string;
    readonly prelude: string;
    readonly uniforms: readonly string[];
} {
    if (drift === undefined) {
        return { vertex: baseVertex, prelude: seedWgsl(null), uniforms: ["worldViewProjection"] };
    }
    return { vertex: baseVertex, prelude: seedWgsl(drift), uniforms: ["worldViewProjection"] };
}
function makeSurface(opts: { readonly name: string; readonly drift?: number; readonly invert?: boolean }): ShaderMaterial {
    const lane = laneFor(VERTEX, opts.drift);
    let fragmentSource = \`\${HEADER}\\n\${lane.prelude}
struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(pickAxis(vec3<f32>(1.0)) * seedGain(), 1.0);
}\`;
    if (opts.invert) {
        fragmentSource = fragmentSource.replace("seedGain()", "(1.0 - seedGain())");
    }
    return createShaderMaterial({
        name: opts.name,
        vertexSource: wgsl\`\${lane.vertex}\`,
        fragmentSource: wgsl\`\${fragmentSource}\`,
        attributes: ["position"],
        uniforms: [...lane.uniforms],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const runtime = JSON.parse('{"d":0.15}') as { d?: number };
    const a = createBox(engine, 1);
    a.material = makeSurface({ name: "plain" });
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeSurface({ name: "seeded", drift: runtime.d ?? 0.1 });
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-string-index-reaching-stage.ts",
    );
    const makeSurface = ir.functions.find((fn) => fn.name === "makeSurface");
    assert.ok(makeSurface, dump);
    const calls = engineCalls(makeSurface, "createShaderMaterial");
    assert.equal(calls.length, 2, dump);
    for (const call of calls) {
        const vs = unview(
            objectField(call.arguments[0]!.value, "vertexSource")!,
        );
        const fs = unview(
            objectField(call.arguments[0]!.value, "fragmentSource")!,
        );
        assert.equal(vs.kind, "constant", dump);
        assert.equal(fs.kind, "constant", dump);
        assert.ok(
            typeof fs.value === "string" && fs.value.includes("v.yxz"),
            dump,
        );
    }
});

test("narrows forwarded object literal dependencies to fields actually read by shader helpers", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function buildVertex(cfg: { readonly a?: boolean; readonly b?: boolean }): string {
    return VERTEX.replace("HEIGHT", \`\${cfg.a ? 2 : 1}.\${cfg.b ? 5 : 0}\`);
}
function makeField(opts: {
    readonly a: boolean;
    readonly b: boolean;
    readonly unused1?: boolean;
    readonly unused2?: boolean;
    readonly unused3?: boolean;
    readonly unused4?: boolean;
}): ShaderMaterial {
    const cfg = {
        a: opts.a,
        b: opts.b,
        ...(opts.unused1 ? { u1: 1 } : {}),
        ...(opts.unused2 ? { u2: 2 } : {}),
        ...(opts.unused3 ? { u3: 3 } : {}),
        ...(opts.unused4 ? { u4: 4 } : {}),
    };
    return createShaderMaterial({
        name: "narrowed",
        vertexSource: wgsl\`\${buildVertex(cfg)}\`,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const r = JSON.parse('{"a":true,"b":false}') as { a: boolean; b: boolean; unused1?: boolean; unused2?: boolean; unused3?: boolean; unused4?: boolean };
    const box = createBox(engine, 1);
    box.material = makeField(r);
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-forwarded-object-narrowing.ts",
    );
    const makeField = ir.functions.find((fn) => fn.name === "makeField");
    assert.ok(makeField, dump);
    // Only a and b are read by buildVertex -> 4 arms instead of 2^6 = 64 (> MAX_ARMS).
    assert.equal(
        engineCalls(makeField, "createShaderMaterial").length,
        4,
        dump,
    );
});

test("expands local array spreads containing nested conditional runtime-default uniform helpers", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { ShaderMaterial, ShaderUniformOption } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
let RUNTIME_EXTENT = 100;
function extraUniformDecls(): ShaderUniformOption[] {
    return [{ name: "uExtra", type: "vec4<f32>", defaultValue: [RUNTIME_EXTENT, 0, 0, 1] }];
}
function makeMat(opts: { readonly sway?: { readonly sub?: boolean; readonly amp: number } }): ShaderMaterial {
    const sub = opts.sway ? opts.sway.sub !== false : false;
    const swayUniforms: ShaderUniformOption[] = opts.sway
        ? [
              { name: "uWind", type: "vec4<f32>", defaultValue: [0.5, 1.0, 0, 0] },
              ...(sub ? extraUniformDecls() : []),
          ]
        : [];
    const vs = VERTEX.replace("HEIGHT", opts.sway ? (sub ? "3.0" : "2.0") : "1.0");
    return createShaderMaterial({
        name: "local-spread",
        vertexSource: wgsl\`\${vs}\`,
        fragmentSource: wgsl\`\${FRAGMENT}\`,
        attributes: ["position"],
        uniforms: [
            "worldViewProjection",
            { name: "uTint", type: "vec3<f32>", defaultValue: [1, 1, 1] },
            ...swayUniforms,
        ],
    });
}
async function main(): Promise<void> {
    RUNTIME_EXTENT = 250;
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cfg = JSON.parse('{"amp":0.2}') as { amp: number };
    const a = createBox(engine, 1);
    a.material = makeMat({});
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeMat({ sway: { amp: cfg.amp } });
    addToScene(scene, b);
    const c = createBox(engine, 1);
    c.material = makeMat({ sway: { amp: cfg.amp, sub: false } });
    addToScene(scene, c);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-local-spread-runtime-default.ts",
    );
    const makeMat = ir.functions.find((fn) => fn.name === "makeMat");
    assert.ok(makeMat, dump);
    const calls = engineCalls(makeMat, "createShaderMaterial");
    assert.equal(calls.length, 3, dump);
    for (const call of calls) {
        const uniforms = unview(
            objectField(call.arguments[0]!.value, "uniforms")!,
        );
        assert.equal(uniforms.kind, "array", dump);
        // None of the arms should still reference the local `swayUniforms` spread.
        assert.ok(
            uniforms.elements.every(
                (el) => !(el.spread && unview(el.value).kind === "local"),
            ),
            dump,
        );
    }
});

test("shader choices combine overlapping variants but never hide an unknown or slotted material", () => {
    const shader = (name: string): Reached => ({
        kind: "material",
        value: { kind: "material", cpp: "", sceneShaderVariant: name },
    });
    const first = selectedMaterial([shader("z"), shader("a")]);
    const second = selectedMaterial([shader("b"), shader("z")]);
    const selected = selectedMaterial([first, second, shader("a")]);
    assert.ok(selected?.kind === "material");
    assert.deepEqual(selected.value.possibleSceneShaderVariants, [
        "a",
        "b",
        "z",
    ]);
    const single = selectedMaterial([shader("z"), shader("z"), shader("z")]);
    assert.ok(single?.kind === "material");
    assert.equal(single.value.sceneShaderVariant, "z");
    assert.equal(selectedMaterial([first, undefined, second]), undefined);
    const slotted: Reached = {
        kind: "material",
        value: {
            kind: "material",
            cpp: "",
            sceneShaderVariant: "x",
            sceneMaterialSlot: 0,
        },
    };
    assert.equal(selectedMaterial([first, slotted, second]), undefined);
});

test("records multi-variant ShaderMaterial assignment onto an unknown-profile mesh with runtime layout check", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
import type { Mesh, ShaderMaterial } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
function makeMat(alt: boolean): ShaderMaterial {
    const vs = VERTEX.replace("HEIGHT", alt ? "2.0" : "1.0");
    return createShaderMaterial({
        name: "runtime-choice",
        vertexSource: wgsl\`\${vs}\`,
        fragmentSource: wgsl\`\${FRAGMENT}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
}
function applyToUnknownMesh(mesh: Mesh, alt: boolean): void {
    mesh.material = makeMat(alt);
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cfg = JSON.parse('{"alt":true}') as { alt: boolean };
    const meshes: Mesh[] = [createBox(engine, 1)];
    for (const m of meshes) {
        applyToUnknownMesh(m, cfg.alt);
        addToScene(scene, m);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-runtime-shader-unknown-mesh.ts",
    );
    const makeMat = ir.functions.find((fn) => fn.name === "makeMat");
    assert.ok(makeMat, dump);
    assert.equal(engineCalls(makeMat, "createShaderMaterial").length, 2, dump);
});

test("keeps unknown fields in partial object literals out of fillOmitted so numeric fields lift and union fields split", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
const VERTEX = ${JSON.stringify(VERTEX)};
const fmt = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
interface Twist { readonly strands: number; readonly lay: number; }
function fragFor(twist?: Twist): string {
    return twist
        ? \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(shaderUniforms.uTint * (\${fmt(twist.strands)} / \${fmt(twist.lay)}), 1.0);
}\`
        : ${JSON.stringify(FRAGMENT)};
}
function makeMat(opts: { twist?: Twist; mode?: { readonly src: "a" | "b" } }) {
    const vs = VERTEX.replace("HEIGHT", opts.mode?.src === "a" ? "2.0" : "1.0");
    return createShaderMaterial({
        name: "partial-fields",
        vertexSource: wgsl\`\${vs}\`,
        fragmentSource: wgsl\`\${fragFor(opts.twist)}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection", { name: "uTint", type: "vec3<f32>", defaultValue: [1, 1, 1] }],
        useThinInstanceColors: opts.mode?.src === "b",
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cfg = JSON.parse('{"lay":0.5,"flag":true}') as { lay: number; flag: boolean };
    const a = createBox(engine, 1);
    a.material = makeMat({ twist: { strands: 3, lay: cfg.lay } });
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeMat({ mode: { src: cfg.flag ? "a" : "b" } });
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-partial-object-unknown-fields.ts",
    );
    const makeMat = ir.functions.find((fn) => fn.name === "makeMat");
    assert.ok(makeMat, dump);
    const calls = engineCalls(makeMat, "createShaderMaterial");
    assert.equal(calls.length, 3, dump);
    for (const call of calls) {
        const fs = objectField(call.arguments[0]!.value, "fragmentSource")!;
        assert.equal(fs.kind, "constant", dump);
        assert.ok(
            typeof fs.value === "string" && !fs.value.includes("undefined"),
            dump,
        );
    }
});

test("omits impossible PRESENT arms with undefined required fields on optional record parameters", () => {
    const { ir, dump } = staged(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, wgsl } from "babylon-lite";
const FRAGMENT = ${JSON.stringify(FRAGMENT)};
interface Placement { readonly key: string; readonly helper: string; readonly fnName: string; }
const vertFor = (p?: Placement): string => \`\${p?.helper ?? ""}
struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  let pos = \${p ? \`\${p.fnName}(input.position)\` : "input.position"};
  out.position = shaderSystem.worldViewProjection * vec4<f32>(pos, 1.0);
  return out;
}\`;
function makeMask(p?: Placement) {
    return createShaderMaterial({
        name: p ? \`mask-\${p.key}\` : "mask",
        vertexSource: wgsl\`\${vertFor(p)}\`,
        fragmentSource: wgsl\`\${FRAGMENT}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection", { name: "uTint", type: "vec3<f32>", defaultValue: [1, 1, 1] }],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cfg = JSON.parse('{"tag":"a"}') as { tag: string };
    const a = createBox(engine, 1);
    a.material = makeMask();
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = makeMask({
        key: \`k-\${cfg.tag}\`,
        helper: "fn customPos(p: vec3<f32>) -> vec3<f32> { return p * 2.0; }",
        fnName: "customPos",
    });
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        "case-split-optional-record-required-fields.ts",
    );
    const makeMask = ir.functions.find((fn) => fn.name === "makeMask");
    assert.ok(makeMask, dump);
    const calls = engineCalls(makeMask, "createShaderMaterial");
    assert.equal(calls.length, 2, dump);
    for (const call of calls) {
        const vs = objectField(call.arguments[0]!.value, "vertexSource")!;
        assert.equal(vs.kind, "constant", dump);
        assert.ok(
            typeof vs.value === "string" && !vs.value.includes("undefined"),
            dump,
        );
    }
});
