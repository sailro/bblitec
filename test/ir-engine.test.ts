import assert from "node:assert/strict";
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { contentKey } from "../src/content-key.js";
import { nativeModuleUrl } from "../src/compiler/deployment.js";
import type ts from "typescript";
import { CompileError } from "../src/compiler/compile-error.js";
import { SHOWN_BODY_DISCARDED_REFUSAL } from "../src/compiler/physics-viewer-material.js";
import { LoweringContext } from "../src/lowering/context.js";
import { NodeParticleLowerer } from "../src/lowering/node-particle-lowerer.js";
import { probeValue, rightHandedProbes } from "./right-handed-process.js";
import {
    buildIrNative,
    featureMacroFlags,
    HEADLESS_REALM_FLAGS,
    irRuntimeMacroFlags,
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    runNativeFixtureCompiler,
    pinnedVec3HeaderFlag,
} from "./native-fixture.js";
import { assertLines, engineProgram, lowered, staged } from "./ir-fixture.js";
import {
    DEFAULT_UPSTREAM_EMIT_OPTIONS,
    emitUpstreamGenerated,
} from "../src/upstream-lower.js";
import { readAssetBytesSync } from "../src/compiler/asset-bytes-sync.js";
import { buildGlb } from "./glb-fixture.js";
import { nodeHierarchyFeatures } from "../src/compiler/output-projection.js";
import { GenerationRefusal } from "../src/generation-refusal.js";
import { packageGltfLoadPlan } from "../src/gltf-load-plan.js";
import { engineCallName } from "../src/ir/engine.js";
import {
    engineEmission,
    NativeDefinitions,
    type EngineEmission,
    type EngineOperand,
} from "../src/ir/emit-engine.js";
import type { IrExpression, IrProgram, IrStatement } from "../src/ir/model.js";
import { representationOf } from "../src/ir/storage.js";
import { compileIrSource } from "../src/ir/compile.js";
import { pinnedLabPublicUrl } from "../src/pinned-lab-public.js";
import { composeScreenSpaceTask } from "../src/pinned-screen-space.js";
import { composeSsaoTaskManifest } from "../src/pinned-ssao.js";
import { hostUiOptions } from "./host-page-fixture.js";

/** Scene 2 of the registry (Directional Light Sphere), as the lab writes it. */
const scene2 = `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createDirectionalLight, createSphere, createStandardMaterial, attachControl, registerScene,
} from "babylon-lite";
import type { ArcRotateCamera } from "babylon-lite";

async function main(): Promise<void> {
    const __initStart = performance.now();
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);

    scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 5, { x: 0, y: 0, z: 0 });
    scene.camera.nearPlane = 1;
    scene.camera.farPlane = 10000;
    attachControl(scene.camera as ArcRotateCamera, canvas, scene);

    const light = createDirectionalLight([0, -1, 0]);
    light.diffuse = [1, 0, 0];
    light.specular = [0, 1, 0];
    addToScene(scene, light);

    const sphere = createSphere(engine);
    sphere.material = createStandardMaterial();
    addToScene(scene, sphere);

    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.drawCalls = String(engine.drawCallCount);
    canvas.dataset.initMs = String(performance.now() - __initStart);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
`;

test("lowers pinned package calls to engine intrinsics named by their pinned declaration", () => {
    assertLines(lowered(scene2, "ir-engine.ts"), [
        "  declare engine#2 = await(call(intrinsic(babylon-lite#createEngine), local(canvas#1)))",
        "  declare sphere#5 = call(intrinsic(babylon-lite#createSphere), local(engine#2))",
        "  assign(property(local(light#4), diffuse), array(constant(1), constant(0), constant(0)))",
        "  call(intrinsic(Promise.prototype.catch, call(function(main@1))), global(console.error))",
    ]);
});

test("settles the entry wrapper's engine awaits and erases the canvas and its instrumentation", () => {
    const { facts, dump } = staged(scene2);
    assert.equal(facts.engine, true);
    assert.equal(facts.entryWrapper?.name, "main");
    assert.equal(facts.settledAwaits.length, 3);
    assert.equal(facts.erasedBrowser.length, 4);
    assert.equal(facts.engineLocal?.name, "engine");
    assertLines(dump, [
        "  call(function(main@1))",
        "function main@1() -> void",
        "  declare engine#2 = call(intrinsic(babylon-lite#createEngine), constant(undefined))",
        "  call(intrinsic(babylon-lite#attachControl), view(property(local(scene#3), camera)), constant(undefined), local(scene#3))",
        "  call(intrinsic(babylon-lite#startEngine), local(engine#2))",
    ]);
    assert.doesNotMatch(
        dump,
        /dataset|performance\.now|getElementById|await\(/,
    );
});

test("dropping several instrumentation writes keeps helpers still used by the entry", () => {
    const { dump } = staged(
        engineProgram(`    function shared(n: number): string { return String(n); }
    function first(): string { return shared(1); }
    function second(): string { return first() + shared(2); }
    canvas.dataset.first = first();
    canvas.dataset.second = second();
    console.log(shared(3));`),
    );
    assert.match(dump, /function shared@/);
    assert.doesNotMatch(dump, /dataset|function (first|second)@/);
});

test("follows an entry helper called with options, which generation reads through its parameter", () => {
    const source = `import { createEngine, createSceneContext, createArcRotateCamera, registerScene, startEngine } from "babylon-lite";
interface Options { precise: boolean }
async function run(options: Options): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement, {
        useHighPrecisionMatrix: options.precise,
    });
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
run({ precise: true }).catch(console.error);
`;
    const { facts } = staged(source);
    assert.equal(facts.entryWrapper?.name, "run");
    assert.equal(facts.realm, false);
    const { manifest } = compileIrSource(source, {
        fileName: "entry-helper.ts",
    });
    assert.ok(manifest.features.includes("renderer:high-precision-matrix"));
});

test("keeps an entry whose rejection handler goes on with the engine as written, a realm program", () => {
    const program = (handler: string): string =>
        engineProgram("").replace(
            "main().catch(console.error);",
            `async function recover(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    await startEngine(await createEngine(canvas));
}
main().catch(${handler});`,
        );
    // The native report does a reporter's job.
    const reported = staged(program("console.error"));
    assert.equal(reported.facts.realm, false);
    assert.doesNotMatch(reported.dump, /Promise\.prototype\.catch/);
    const recovering = staged(program("() => { void recover(); }"));
    assert.equal(recovering.facts.realm, true);
    assert.match(recovering.dump, /Promise\.prototype\.catch/);
    // `then`'s second argument is a rejection handler too.
    const second = staged(
        program("() => {}").replace(
            "main().catch(() => {});",
            "main().then(undefined, () => { void recover(); });",
        ),
    );
    assert.equal(second.facts.realm, true);
    assert.match(second.dump, /Promise\.prototype\.then/);
});

test("takes for the entry wrapper the asynchronous call that runs the engine", () => {
    const { facts } = staged(
        engineProgram("").replace(
            "main().catch(console.error);",
            `async function check(): Promise<void> { throw new Error("expected"); }
void check().catch(() => { document.title = "caught"; });
main().catch(console.error);`,
        ),
    );
    assert.equal(facts.entryWrapper?.name, "main");
});

test("runs what a method is read from where its typeof is generation's", () => {
    const { cpp } = compileIrSource(
        `let reads = 0;
const context = new AudioContext();
function inspect(): AudioContext { reads++; return context; }
if (typeof inspect().createGain !== "function") throw new Error("missing");
console.log(reads);`,
        { fileName: "typeof-receiver.ts" },
    );
    assert.match(cpp, /static_cast<void>\(f\d+_inspect\(\)\)/);
});

test("keeps only the branch of a conditional expression generation settles", () => {
    const { dump } =
        staged(`import { createEngine, createFreeCamera, createArcRotateCamera, createSceneContext } from "babylon-lite";
const WIDE = false;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = WIDE ? createFreeCamera({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 0 }) : createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
}
main().catch(console.error);
`);
    assert.doesNotMatch(dump, /createFreeCamera|conditional\(/);
    assert.match(dump, /createArcRotateCamera/);
});

test("settles Promise.all over a then reaction that may run at once, its callback walked in run order", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    await Promise.all([
        loadGltf(engine, "https://example.com/model.glb").then((asset) => {
            addToScene(scene, asset);
            addToScene(scene, createHemisphericLight([0, 1, 0], 1));
        }),
        loadGltf(engine, "https://example.com/other.glb"),
    ]);`,
            { imports: ["addToScene", "createHemisphericLight", "loadGltf"] },
        ),
        { fileName: "promise-all-then.ts" },
    );
    assert.ok(manifest.features.includes("light:hemispheric"));
    assert.ok(manifest.features.includes("loader:gltf"));
    assert.match(cpp, /model\.glb/);
    assert.match(cpp, /other\.glb/);
    // The reaction runs at once (`reactionOrderIsUnobservable`): the
    // awaits settle, and the program is no realm application.
    assert.doesNotMatch(cpp, /run_window_application/);
});

test("reacts at run time to the promise of a realm glTF load and a synchronous texture load", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createSceneContext, loadGltf, loadTexture2D, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const scene = createSceneContext(engine);
    await Promise.all([
        loadGltf(engine, "https://example.com/model.glb").then((asset) => addToScene(scene, asset)),
        loadTexture2D(engine, "https://example.com/tex.png").then((tex) => void tex),
    ]);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "realm-load-then.ts" },
    );
    // A realm program: loadGltf runs on NativeWorkers via load_realm_gltf; non-awaited loadTexture2D wraps its resolved handle.
    assert.match(cpp, /run_window_application/);
    assert.match(
        cpp,
        /bbl::ir::(?:native_)?promise_then\(bbl::ir::promise_boxed\(bbl::pal::rejecting_load\(\[&\] \{ return bbl::pal::load_realm_gltf\(/,
    );
    assert.match(
        cpp,
        /bbl::ir::(?:native_)?promise_then\(bbl::ir::promise_resolve\(bbl::ir::box_engine<bbl::StoredTexture>\(bbl::load_file_texture\(/,
    );
});

test("keeps an entry wrapper async where an await does not settle at generation: a realm program", () => {
    const { facts, dump } = staged(`import { createEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    void engine;
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`);
    assert.equal(facts.entryWrapper?.name, "main");
    assert.equal(facts.realm, true);
    // The engine created behind the kept await is the program's engine.
    assert.equal(facts.engineLocal?.name, "engine");
    assertLines(dump, ["function main@1() -> Promise<void> async"]);
});

test("leaves a program that reaches no engine as it is", () => {
    const { facts } =
        staged(`async function main(): Promise<number> { return await Promise.resolve(1); }
void main();
`);
    assert.equal(facts.engine, false);
    assert.equal(facts.entryWrapper, undefined);
});

/**
 * The engine statements of a staged program spelled through engine
 * emission, operands named `v_<local>`:
 * what the C++ emitter's hook will produce for them.
 */
function spelledStatements(
    ir: IrProgram,
    checker: ts.TypeChecker,
    emission: EngineEmission,
): string[] {
    const operand = (expression: IrExpression): EngineOperand => {
        const representation = representationOf(checker, expression.type);
        const handle =
            representation.kind === "handle"
                ? representation.handle
                : undefined;
        const held = (cpp: string): EngineOperand => ({
            cpp,
            expression,
            ...(handle ? { handle } : {}),
        });
        switch (expression.kind) {
            case "local":
                return held(`v_${expression.local.name}`);
            case "view":
                return { ...operand(expression.value), expression };
            case "property": {
                const read = emission.read(
                    operand(expression.object),
                    expression.name,
                    expression,
                );
                return {
                    cpp: read.cpp,
                    expression,
                    ...(read.handle ? { handle: read.handle } : {}),
                };
            }
            case "call": {
                const name = engineCallName(expression);
                const call =
                    name === undefined
                        ? undefined
                        : emission.call(
                              name,
                              expression.arguments.map((argument) =>
                                  operand(argument.value),
                              ),
                              expression.node,
                              expression,
                          );
                assert.ok(call, `no engine call: ${name}`);
                return {
                    cpp: call.cpp,
                    expression,
                    ...(call.handle ? { handle: call.handle } : {}),
                };
            }
            default:
                return { cpp: "", expression };
        }
    };
    const statement = (each: IrStatement): string => {
        if (each.kind === "declare" && each.initializer)
            return `auto v_${each.local.name} = ${operand(each.initializer).cpp};`;
        assert.equal(each.kind, "expression");
        if (each.kind !== "expression") return "";
        const value = each.value;
        if (value.kind === "assign" && value.target.kind === "property")
            return emission.write(
                operand(value.target.object),
                value.target.name,
                operand(value.value),
                value,
            ).cpp;
        return `${operand(value).cpp};`;
    };
    const main = ir.functions.find((fn) => fn.name === "main");
    assert.ok(main);
    return main.body.statements.map(statement);
}

test("spells scene 2's engine statements", () => {
    const { ir, checker } = staged(scene2);
    const emission = engineEmission({
        title: '"Babylon Lite Native - Directional Light Sphere"',
        width: 1280,
        height: 720,
        engine: "v_engine",
        prepared: new Map(),
        callbacks: new Set(),
        program: { functions: [], classes: [] },
        preparedCalls: new Map(),
        heldResults: new Map(),
        runtimeMeshes: new Map(),
        storeSpellings: new Map(),
        taskTextures: new Map(),
        taskTargets: new Map(),
        engineCreation: {},
        pageSurface: false,
        realm: false,
        workers: false,
        native: new NativeDefinitions(),
        location: {
            documentUrl: '"http://localhost/"',
            linkNavigation: () => "",
        },
    });
    // Scene 2's statements, the camera's two angles folded by generation
    // (`-Math.PI / 2` is exactly -1.5707963267948966), and `-1` as `-1.0f`.
    assert.deepEqual(spelledStatements(ir, checker, emission), [
        'auto v_engine = bbl::create_engine(bbl::EngineOptions{"Babylon Lite Native - Directional Light Sphere", 1280, 720});',
        "auto v_scene = bbl::create_scene_context(v_engine);",
        "v_scene.camera = bbl::create_arc_rotate_camera(v_engine, -1.5707963267948966, 1.5707963267948966, 5.0, bbl::Vec3d{0.0, 0.0, 0.0});",
        "bbl::handle_at(v_engine.cameras, v_scene.camera).near_plane = 1.0;",
        "bbl::handle_at(v_engine.cameras, v_scene.camera).far_plane = 10000.0;",
        "bbl::ir::callback_value(bbl::attach_control(v_engine, v_scene.camera, v_scene, bbl::CameraControlOptions{{}, {}, {}}));",
        "auto v_light = bbl::create_directional_light(v_engine, bbl::Vec3d{0.0, -1.0, 0.0}, 1.0);",
        "bbl::handle_at(v_engine.lights, v_light).diffuse_color = bbl::Color3d{1.0, 0.0, 0.0};",
        "bbl::handle_at(v_engine.lights, v_light).specular_color = bbl::Color3d{0.0, 1.0, 0.0};",
        "bbl::add_to_scene(v_scene, v_light);",
        "auto v_sphere = bbl::create_sphere(v_engine, bbl::SphereOptions{32u, 1.0, 1.0, 1.0});",
        "bbl::set_mesh_material(v_engine, v_sphere, bbl::create_standard_material(v_engine));",
        "bbl::add_to_scene(v_scene, v_sphere);",
        "bblscene::bbl_register_scene(v_scene);",
        "bbl::start_engine(v_engine);",
    ]);
});

/**
 * The manifest and CMake fragment the IR lowering of `source` projects (the
 * C++ aside, which the emitter spells), the entry's input digests aside, as
 * `test/fixtures/ir-manifests/<name>.json` records them.
 * `BBLITE_RECORD_IR_MANIFESTS=1` records them again.
 */
function assertIrManifest(
    t: TestContext,
    name: string,
    source: string,
    fileName: string,
): void {
    const result = compileIrSource(source, { fileName });
    const { inputs: _inputs, ...manifest } = result.manifest;
    const projected = JSON.parse(
        JSON.stringify({ manifest, cmake: result.cmake }),
    ) as unknown;
    const path = resolve("test/fixtures/ir-manifests", `${name}.json`);
    if (process.env.BBLITE_RECORD_IR_MANIFESTS === "1") {
        mkdirSync(resolve("test/fixtures/ir-manifests"), { recursive: true });
        writeFileSync(path, `${JSON.stringify(projected, null, 2)}\n`);
        t.diagnostic(`recorded ${path}`);
        return;
    }
    assert.deepEqual(projected, JSON.parse(readFileSync(path, "utf8")));
}

test("records scene 2's features, scene records and adaptations", (t) => {
    const fileName = "corpus/babylon-lite/lab/lite/src/lite/scene2.ts";
    assertIrManifest(t, "scene2", readFileSync(fileName, "utf8"), fileName);
});

test("compiles scene 2 into its frame through the emitter's engine hook", () => {
    const { cpp } = compileIrSource(scene2, {
        fileName: "scene2.ts",
        title: "Babylon Lite Native - Directional Light Sphere",
    });
    assertLines(
        cpp,
        [
            "#include <bblite/runtime.hpp>",
            "#include <bblite/upstream/camera_math.hpp>",
            "#include <bblite/ir_runtime.hpp>",
            "void bbl_register_scene(bbl::Scene& scene) {",
            "const bbl::js::CollectOnExit collect_on_exit;",
            "bbl_program::entry();",
            "return bbl::report_uncaught_error(std::current_exception());",
            // Handles are held as their native types, never boxed.
            "[[maybe_unused]] bbl::Scene l3_scene = bbl::create_scene_context(l2_engine);",
            "[[maybe_unused]] bbl::LightHandle l4_light = bbl::create_directional_light(l2_engine, bbl::Vec3d{0.0, -1.0, 0.0}, 1.0);",
            "bbl::handle_at(l2_engine.cameras, l3_scene.camera).near_plane = 1.0;",
            "bbl::handle_at(l2_engine.lights, l4_light).diffuse_color = bbl::Color3d{1.0, 0.0, 0.0};",
            "bblscene::bbl_register_scene(l3_scene);",
            "bbl::start_engine(l2_engine);",
        ],
        { trim: true },
    );
});

test("reaches the engine outside the function creating it through the program's stored engine", () => {
    const { cpp } = compileIrSource(
        `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createDirectionalLight, createSphere, registerScene,
} from "babylon-lite";
import type { DirectionalLight, Mesh } from "babylon-lite";

function paint(light: DirectionalLight): void {
    light.diffuse = [1, 0, 0];
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createDirectionalLight([0, -1, 0]);
    paint(light);
    addToScene(scene, light);
    function make(): Mesh {
        return createSphere(engine);
    }
    addToScene(scene, make());
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`,
        { fileName: "stored-engine.ts" },
    );
    assertLines(
        cpp,
        [
            "thread_local bbl::StoredEngine stored_engine;",
            // The function creating the engine owns it; the others reach it stored.
            'auto l2_engine = bbl::create_engine(bbl::EngineOptions{"Babylon Lite Native", 1280, 720}); stored_engine = bbl::StoredEngine(l2_engine); const auto l2_engine_reads = bbl::ir::install_engine_object_reads(*stored_engine, [] { return std::string("http://localhost/"); }, &stored_engine);',
            "bbl::handle_at((*stored_engine).lights, l0_light).diffuse_color = bbl::Color3d{1.0, 0.0, 0.0};",
            "return bbl::create_sphere((*stored_engine), bbl::SphereOptions{32u, 1.0, 1.0, 1.0});",
            "bbl::start_engine(l2_engine);",
        ],
        { trim: true },
    );
});

test("spells the canvas that is the engine's surface as the engine: its size reads, no lookup, no parameter", () => {
    const source = (use: string) => `import {
    addToScene, attachControl, startEngine, createEngine, createSceneContext,
    createArcRotateCamera, createSphere, registerScene,
} from "babylon-lite";
import type { SceneContext } from "babylon-lite";

function frame(scene: SceneContext, canvas: HTMLCanvasElement): void {
    const camera = createArcRotateCamera(0, canvas.clientHeight / 720, canvas.width / 256, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    attachControl(camera, canvas, scene);
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    ${use}
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    frame(scene, canvas);
    addToScene(scene, createSphere(engine));
    await registerScene(scene);
    // Write-only dataset instrumentation, whatever its value runs.
    canvas.dataset.size = JSON.stringify({ width: canvas.width });
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(source(""), {
        fileName: "surface-canvas.ts",
    });
    // The size reads are the engine's dimensions; the canvas parameter and
    // its argument are gone.
    assert.ok(cpp.includes("bbl::canvas_backing_width((*stored_engine))"), cpp);
    assert.ok(cpp.includes("bbl::canvas_client_height((*stored_engine))"), cpp);
    assert.match(
        cpp,
        /void f\d+_frame\(\[\[maybe_unused\]\] bbl::Scene l\d+_scene\) \{/,
    );
    assert.match(cpp, /f\d+_frame\(l\d+_scene\);/);
    assert.match(
        cpp,
        /bbl::attach_control\(\(\*stored_engine\), l\d+_camera, l\d+_scene,/,
    );
    assert.doesNotMatch(cpp, /getElementById|dataset|stringify/);
    // A read before createEngine has no engine to answer it; any other use
    // of the surface refuses.
    assert.throws(
        () =>
            compileIrSource(
                source("const early = canvas.width; console.log(early);"),
                {
                    fileName: "surface-canvas.ts",
                },
            ),
        /A host operation before the program's createEngine runs is not spelled\./,
    );
    assert.throws(
        () =>
            compileIrSource(source("console.log(canvas);"), {
                fileName: "surface-canvas.ts",
            }),
        /The canvas that is the engine's surface is read here other than/,
    );
});

test("listens on the engine's surface canvas outside a realm, a pick an unobservable activation awaits settled where it starts", () => {
    const source = engineProgram(
        `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const picker = createGpuPicker(scene);
    const punchAt = async (x: number, y: number): Promise<void> => {
        const rect = canvas.getBoundingClientRect();
        const info = await pickAsync(picker, x - rect.left, y - rect.top);
        if (info.hit) box.position.y += 1;
    };
    canvas.addEventListener("pointerup", (e) => {
        void punchAt(e.clientX, e.clientY);
    });`,
        {
            imports: [
                "addToScene",
                "createArcRotateCamera",
                "createBox",
                "createGpuPicker",
                "pickAsync",
            ],
        },
    );
    const { cpp, manifest } = compileIrSource(source, {
        fileName: "surface-listener.ts",
    });
    // The engine's own canvas target; no document.
    assert.match(
        cpp,
        /bbl::on_dom_pointer\([^,]+, bbl::DomEventTarget::canvas\(\), "pointerup"/,
    );
    assert.match(cpp, /bbl::ir::make_dom_rect\(0\.0, 0\.0, /);
    assert.doesNotMatch(cpp, /window_document_engine|co_await/);
    assert.ok(manifest.features.includes("input:dom"));
    assert.ok(!manifest.features.includes("ui:rml"));
    // A use of the canvas only a document holds keeps the realm, and the
    // activation its pick suspends.
    const realm = compileIrSource(
        source
            .replace(
                "void punchAt(",
                'canvas.classList.add("hit");\n        void punchAt(',
            )
            .replace(
                "await startEngine(engine);",
                'await startEngine(engine);\n    canvas.dataset.ready = "true";',
            ),
        { fileName: "surface-listener-realm.ts" },
    );
    assert.match(realm.cpp, /window_document_engine/);
    assert.match(realm.cpp, /co_await/);
});

test("reads the window's size as the engine's surface size outside a realm", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, window.innerHeight / 720, innerWidth / 256, { x: 0, y: 0, z: 0 });`,
            { imports: ["createArcRotateCamera"] },
        ),
        { fileName: "window-size.ts" },
    );
    assert.ok(cpp.includes("bbl::canvas_backing_height(l1_engine)"), cpp);
    assert.ok(cpp.includes("bbl::canvas_backing_width(l1_engine)"), cpp);
});

test("spells a frame callback over on_before_render, keeping the locals only it writes", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createDirectionalLight([0, -1, 0]);
    addToScene(scene, light);
    let elapsed = 0;
    onBeforeRender(scene, (deltaMs) => {
        elapsed += deltaMs;
        light.diffuse = [1, 0, 0];
    });`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createDirectionalLight",
                    "onBeforeRender",
                ],
            },
        ),
        { fileName: "frame-callback.ts" },
    );
    const lines = cpp.split("\n").map((line) => line.trim());
    assertLines(
        cpp,
        [
            // The local only the callback writes is declared: a cell the callback shares.
            "l4_elapsed->init(0.0);",
            // The callback reaches the engine through the program's stored engine.
            'bbl::handle_at((*stored_engine).lights, l3_light->ref("light")).diffuse_color = bbl::Color3d{1.0, 0.0, 0.0};',
        ],
        { trim: true },
    );
    assert.ok(
        lines.some((line) =>
            line.startsWith(
                "bbl::on_before_render(l2_scene, bbl::js::make_closure(",
            ),
        ),
        `missing the callback's registration in:\n${cpp}`,
    );
});

test("writes a mesh transform component through its owner", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    box.position.x = 2;
    box.scaling.y += 0.5;
    addToScene(scene, box);`,
            { imports: ["addToScene", "createArcRotateCamera", "createBox"] },
        ),
        { fileName: "transform-component.ts" },
    );
    assertLines(
        cpp,
        [
            // A double lane stores the value; a float lane computes in double and rounds once.
            "bbl::handle_at(l1_engine.meshes, l3_box).position.x = 2.0;",
            "bbl::handle_at(l1_engine.meshes, l3_box).scaling.y = static_cast<float>((static_cast<double>(bbl::handle_at(l1_engine.meshes, l3_box).scaling.y) + 0.5));",
            "bbl::node_trs_written(l1_engine, l3_box);",
        ],
        { trim: true },
    );
});

test("runs an engine program's timers on the engine's queues", () => {
    const source = (delay: string) => `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createDirectionalLight, registerScene,
} from "babylon-lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createDirectionalLight([0, -1, 0]);
    addToScene(scene, light);
    await registerScene(scene);
    await startEngine(engine);
    let ticks = 0;
    const interval = setInterval(() => {
        ticks += 1;
    }, 400);
    setTimeout(() => clearInterval(interval), ${delay});
    setTimeout(() => {
        light.diffuse = [1, 0, 0];
    }, 0);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("1000"), {
        fileName: "engine-timers.ts",
    });
    const lines = cpp.split("\n").map((line) => line.trim());
    for (const expected of [
        "bbl::set_interval(l1_engine, bbl::js::make_closure(",
        "static_cast<void>(bbl::set_timeout(l1_engine, bbl::js::make_closure(",
        "bbl::defer_callback(l1_engine, bbl::js::make_closure(",
        "bbl::clear_interval((*stored_engine), ",
    ])
        assert.ok(
            lines.some((line) => line.includes(expected)),
            `missing:\n${expected}\nin:\n${cpp}`,
        );
    // A delay known only at run time is a realm's timer, which an engine has not.
    assert.throws(
        () =>
            compileIrSource(source("ticks"), {
                fileName: "engine-timers.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "setTimeout delay must be a generation-known finite non-negative number.",
    );
});

test("runs an animation frame request on the engine's frame, in a realm program the realm's repaint once the engine is stopped", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, startEngine } from "babylon-lite";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await startEngine(engine);
    // A callback taking the frame's time: no frame yield, a realm's wait.
    await new Promise<void>((resolve) => requestAnimationFrame((_time) => resolve()));
    canvas.dataset.ready = "true";
}

main().catch(console.error);
`,
        { fileName: "animation-frame.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::request_engine_frame_callback\((?:\(stored_engine\.weak_key\(\)\.expired\(\) \? nullptr : &\*stored_engine\)|&\(\*l\d+_engine\)), /,
    );
});

test("reads and writes a realm canvas's backing size as a retained UI canvas, its client box the surface's", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, startEngine } from "babylon-lite";

function boxHeight(surface: HTMLCanvasElement): number {
    return surface.clientHeight;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await startEngine(engine);
    await new Promise<void>((resolve) => requestAnimationFrame((_time) => resolve()));
    canvas.height = canvas.width / 2;
    canvas.dataset.box = String(canvas.clientWidth + boxHeight(canvas));
    canvas.dataset.ready = "true";
    console.log(canvas.dataset.box);
}

main().catch(console.error);
`,
        { fileName: "realm-canvas.ts" },
    );
    assert.match(
        cpp,
        /bbl::ui_canvas_set_height\(\S+, l\d+_canvas, [^;]*bbl::ui_canvas_width\(\S+, l\d+_canvas\)/,
    );
    // Its client box is the engine surface's, also read through a
    // parameter every call passes it.
    assert.match(cpp, /bbl::canvas_client_width\(\(\*l\d+_engine\)\)/);
    assert.match(cpp, /bbl::canvas_client_height\(\(\*stored_engine\)\)/);
});
test("boxes an engine object into dynamic places by its handle, and refuses a dynamic access of one known statically", () => {
    const source = (use: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    const meshes: Mesh[] = [sphere];
    ${use}
    addToScene(scene, sphere);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                    "type Mesh",
                ],
            },
        );
    const { cpp } = compileIrSource(source("meshes[0]!.position.x = 1;"), {
        fileName: "boxed-mesh.ts",
    });
    assertLines(
        cpp,
        [
            "[[maybe_unused]] bbl::js::Array<bbl::MeshHandle> l4_meshes = bbl::js::Array<bbl::MeshHandle>{l3_sphere};",
            // Read back from its native handle array, it is unboxed checked, then written through the engine.
            'bbl::handle_at(l1_engine.meshes, bbl::ir::unbox_engine<bbl::MeshHandle>(bbl::ir::native_element(l4_meshes, 0.0), "a mesh")).position.x = 1.0;',
        ],
        { trim: true },
    );
    // Its properties are the engine's: a dynamic access of one refuses at its site.
    for (const [use, detail] of [
        [
            "console.log(Object.keys(meshes[0]!));",
            "A call of 'Object.keys' on an engine object (mesh) is not spelled: its properties are the engine's.",
        ],
        [
            "delete (meshes[0]! as { name?: string }).name;",
            "A delete on an engine object (mesh) is not spelled: its properties are the engine's.",
        ],
    ] as const)
        assert.throws(
            () => compileIrSource(source(use), { fileName: "boxed-mesh.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail === detail &&
                error.line === 10,
        );
});

test("stores on a scene's meshes at run time: a material, and a field of the material each holds", () => {
    const source = (body: string) => `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createSphere, createStandardMaterial, registerScene,
} from "babylon-lite";
import type { StandardMaterialProps } from "babylon-lite";

function tinted(): StandardMaterialProps {
    const material = createStandardMaterial();
    material.specularColor = [0, 0, 0];
    material.ambientColor = [1, 0, 0];
    return material;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createSphere(engine));
    addToScene(scene, createSphere(engine));
    for (const mesh of scene.meshes) {
${body}
    }
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source(`        if (mesh.name === "a") mesh.material = tinted();
        const mat = mesh.material as StandardMaterialProps | undefined;
        if (mat) mat.alpha = 0.5;`),
        { fileName: "scene-meshes-stores.ts" },
    );
    assertLines(
        cpp,
        [
            // The material a helper returns, made at run time, on each mesh.
            /^bbl::set_mesh_material\(l\d+_engine, l\d+_mesh, \w+\(\)\);$/,
            // A mesh's material slot as an optional handle: the null it holds
            // unassigned is a present sentinel, not the undefined its type
            // names, and the store is under the test that rules out both.
            /^\[\[maybe_unused\]\] std::optional<bbl::MaterialHandle> l\d+_mat = std::optional<bbl::MaterialHandle>\(bbl::handle_at\(l\d+_engine\.meshes, l\d+_mesh\)\.material\);$/,
            /^if \(bbl::ir::truthy_optional_engine\(l\d+_mat\)\) \{$/,
            /^bbl::handle_at\(l\d+_engine\.materials, bbl::ir::present_optional\(l\d+_mat, "scene-meshes-stores\.ts:\d+"\)\)\.alpha = static_cast<float>\(0\.5\);$/,
            /\.ambient_color = bbl::Color3\{1\.0f, 0\.0f, 0\.0f\};$/,
        ],
        { trim: true },
    );
    // A shadow receiver the run marks composes the dynamic receivers.
    assert.match(
        compileIrSource(source("        mesh.receiveShadows = true;"), {
            fileName: "scene-meshes-stores.ts",
        }).cpp,
        /\.receives_shadows = true;/,
    );
    // Another store the reach records on such a mesh refuses at its site.
    assert.throws(
        () =>
            compileIrSource(source(`        mesh.id = "a";`), {
                fileName: "scene-meshes-stores.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A store to the property id of a scene's mesh at run time is not reached yet.",
    );
});

test("a mesh's material is null until one is assigned, in every place its handle goes", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    const material = box.material;
    const holder = { material: box.material };
    const boxed = box.material ?? null;
    console.log(box.material === null, box.material == null, box.material === undefined);
    console.log(material === null, holder.material === null, boxed === null);
    console.log(box.material?.name, box.material === (material as Material | undefined));
    console.log(box.material._shadowCasterMaterial === undefined);`,
            {
                imports: [
                    "createArcRotateCamera",
                    "createBox",
                    "type Material",
                ],
            },
        ),
        { fileName: "unassigned-material.ts" },
    );
    const slot = String.raw`bbl::handle_at\(l\d+_engine\.meshes, l\d+_box\)\.material`;
    const logs = cpp
        .split("\n")
        .filter((line) => line.includes("console_erased("));
    assert.equal(logs.length, 4, cpp);
    assert.match(
        logs[0]!,
        new RegExp(
            String.raw`box\(!bbl::ir::truthy_engine\(${slot}\)\), bbl::ir::box\(!bbl::ir::truthy_engine\(${slot}\)\), bbl::ir::box\(\(static_cast<void>\(${slot}\), false\)\)`,
        ),
    );
    assert.match(logs[1]!, /!bbl::ir::truthy_engine\(l\d+_material\)/);
    assert.match(
        logs[1]!,
        /\((l\d+_holder->\w+_material)\.has_value\(\) && !bbl::ir::truthy_engine\(\*\1\)\)/,
    );
    assert.match(logs[1]!, /l\d+_boxed\.is<bbl::js::Null>\(\)/);
    assert.match(
        logs[2]!,
        /if \(!bbl::ir::truthy_engine\((t\d+)\)\) \{ return std::optional<std::string>\(\); \} return std::optional<std::string>\(bbl::handle_at\(l\d+_engine\.materials, \1\)\.name\)/,
    );
    // Another slot of the kind is undefined while empty, as the pin leaves it.
    assert.match(
        logs[3]!,
        /truthy_engine\(handle\) \? bbl::ir::box_engine\(handle\) : bbl::ir::Value\(\); \}\(.*\.shadow_caster_material\)/,
    );
    const built = buildIrNative(
        t,
        "ir-engine-native/unassigned-material",
        cpp,
        manifest.features,
    );
    if (!built) return;
    // The handle's conversions keep the null both ways, and tell it from undefined.
    assert.equal(
        runGeneratedProgram(
            built.tools,
            "ir-engine-native/unassigned-material-boxes",
            `#include <bblite/ir_runtime.hpp>
#include <bblite/runtime.hpp>
#include <cstdio>
using bbl::MaterialHandle;
using bbl::ir::Null;
using bbl::ir::Undefined;
using bbl::ir::Value;
int main() {
    const MaterialHandle none;
    const MaterialHandle given{3u, 1u};
    const std::optional<MaterialHandle> held(none);
    const auto say = [](bool value) { std::printf("%d", value ? 1 : 0); };
    say(bbl::ir::box_engine(none).is<Null>());
    say(bbl::ir::box_native(none).is<Null>());
    say(bbl::ir::box_native(held).is<Null>());
    say(bbl::ir::box_native(std::optional<MaterialHandle>()).is<Undefined>());
    say(bbl::ir::box_optional_engine<MaterialHandle>(held, false).is<Null>());
    say(bbl::ir::unbox_engine<MaterialHandle>(Value(Null{}), "a material") == none);
    say(bbl::ir::unbox_engine<MaterialHandle>(bbl::ir::box_engine(given), "a material") == given);
    say(bbl::ir::unbox_optional_engine<MaterialHandle>(Value(Null{}), false, "a material") == held);
    say(!bbl::ir::unbox_optional_engine<MaterialHandle>(Value(), false, "a material").has_value());
    say(bbl::ir::native_if<std::optional<MaterialHandle>>(Value(Null{})) == std::optional(held));
    say(bbl::ir::box_engine(bbl::CameraHandle{}).is<Undefined>());
}
`,
        ),
        "11111111111",
    );
});

test("refuses a recorded store on an engine object the reach does not know, and leaves a program object's own", () => {
    const source = (body: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const meshes: Mesh[] = [];
    meshes.push(createSphere(engine));
${body}
    addToScene(scene, meshes[0]!);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                    "createStandardMaterial",
                    "type Camera",
                    "type Mesh",
                ],
            },
        );
    // A program object's `camera` is its own property, which records nothing.
    compileIrSource(
        source(`    const rig: { camera?: Camera } = {};
    rig.camera = scene.camera;`),
        { fileName: "recorded-store.ts" },
    );
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "    meshes.reverse();\n    meshes[0]!.material = createStandardMaterial();",
                ),
                { fileName: "recorded-store.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A store the engine reach records, on an engine object it does not know, is not reached yet.",
    );
});

test("knows an array literal's elements only while every read leaves them as they are", () => {
    const source = (mutation: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    const materials = [createStandardMaterial()];
    ${mutation}
    sphere.material = materials[0]!;
    addToScene(scene, sphere);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                    "createStandardMaterial",
                    "createPbrMaterial",
                ],
            },
        );
    // Read alone, the element is the Standard material the mesh records.
    const { manifest } = compileIrSource(source(""), {
        fileName: "array-elements.ts",
    });
    assert.equal(manifest.sceneMeshes?.[0]?.standardMaterial, true);
    // Changed after its declaration, the element is no longer the literal's.
    for (const mutation of [
        "materials.unshift(createPbrMaterial({}));",
        "materials[0] = createPbrMaterial({});",
    ])
        assert.throws(
            () =>
                compileIrSource(source(mutation), {
                    fileName: "array-elements.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail ===
                    "A mesh material the engine reach does not know.",
            mutation,
        );
});

test("knows a module constant of uniform records an engine operation's options read, and writes typed uniform setters to their slots", () => {
    const source = (write: string) => `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createBox, createShaderMaterial, registerScene, setShaderFloat, setShaderUniform, setShaderVector3,
} from "babylon-lite";
import type { ShaderUniformOption } from "babylon-lite";

const VERTEX = \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}\`;
const FRAGMENT = \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(uniforms.color * uniforms.depth, 1.0);}\`;
const UNIFORMS: readonly ShaderUniformOption[] = [
    { name: "depth", type: "f32" },
    { name: "color", type: "vec3<f32>" },
];

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createShaderMaterial({
        name: "card",
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: UNIFORMS,
    });
    ${write}
    const box = createBox(engine);
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source(
            'setShaderFloat(material, "depth", 0.6);\n    setShaderVector3(material, "color", [1, 0.25, 0.1]);',
        ),
        { fileName: "shader-uniform-constant.ts" },
    );
    // Both writes reach their slots, none the run-time lookup by name.
    assert.doesNotMatch(cpp, /bbl::set_shader_uniform\(/);
    // A value typed as a tuple of the uniform's lanes is read lane by lane
    // at run time; an array of any length is not.
    const runtime = compileIrSource(
        source(
            'const color: readonly [number, number, number] = [canvas.width % 2, 0.5, 0.25];\n    setShaderVector3(material, "color", color);',
        ),
        { fileName: "shader-uniform-tuple.ts" },
    ).cpp;
    assert.match(runtime, /static_cast<float>\(l\d+_color->f2_2\)\)/);
    // So is one given to a uniform the run names.
    const named = compileIrSource(
        source(
            'const color: readonly [number, number, number] = [canvas.width % 2, 0.5, 0.25];\n    setShaderUniform(material, canvas.width > 1 ? "color" : "none", color);',
        ),
        { fileName: "shader-uniform-named.ts" },
    ).cpp;
    assert.match(
        named,
        /bbl::set_shader_uniform\(.*std::array<double, 3>\{(\w+_color)->f0_0, \1->f1_1, \1->f2_2\}\)/,
    );
    // A runtime number[] is read lane by lane into the slot too.
    const runtimeArray = compileIrSource(
        source(
            'const color: number[] = [canvas.width % 2, 0.5, 0.25];\n    setShaderVector3(material, "color", color);',
        ),
        { fileName: "shader-uniform-array.ts" },
    ).cpp;
    assert.match(
        runtimeArray,
        /static_cast<float>\(\((\w+_color)\.size\(\) > 2u \? \1\[2u\] : /,
    );
    // A setter's width is its own: a scalar setter on a three-lane uniform refuses.
    assert.throws(
        () =>
            compileIrSource(source('setShaderFloat(material, "color", 1);'), {
                fileName: "shader-uniform-width.ts",
            }),
        (error: unknown) => error instanceof CompileError,
    );
});

test("knows shader options built by program functions, a callback and a settled conditional spread", () => {
    const source = `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createBox, createShaderMaterial, registerScene,
} from "babylon-lite";

const CULL_BACK = true;
const LANES = { tint: 2 } as const;
const VERTEX = \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}\`;

function stage(name: string, read: (lane: string) => string, base: number): string {
    return \`fn \${name}() -> f32 { return \${read("lane")} * \${base}.0; }\`;
}
const FRAGMENT = \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
\${stage("tintScale", (lane) => \`f32(\${lane.length}) * 0.05\`, LANES.tint)}
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(tintScale());}\`;

function uniformsOf() {
    return ["worldViewProjection"] as const;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    box.material = createShaderMaterial({
        name: "built",
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: uniformsOf(),
        ...(CULL_BACK ? { backFaceCulling: true } : {}),
    });
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { manifest } = compileIrSource(source, {
        fileName: "built-shader-options.ts",
    });
    // The builder ran at generation, its callback with it.
    assert.match(
        JSON.stringify(manifest),
        /fn tintScale\(\) -> f32 \{ return f32\(4\) \* 0\.05 \* 2\.0; \}/,
    );
});

test("marks a material's UBO dirty, storing again first an array the program may change", () => {
    const source = (
        color: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createSphere, createStandardMaterial, invalidateRenderBundles, markMaterialUboDirty, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createStandardMaterial();
    const tint: [number, number, number] = [0.2, 0.4, 0.6];
    const made = (): [number, number, number] => tint;
    material.emissiveColor = ${color};
    const sphere = createSphere(engine);
    sphere.material = material;
    addToScene(scene, sphere);
    await registerScene(scene);
    await startEngine(engine);
    tint[0] = 1;
    markMaterialUboDirty(material);
    invalidateRenderBundles(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("[0, 0, 0]"), {
        fileName: "ubo-dirty.ts",
    });
    assert.ok(
        cpp.includes("bbl::mark_material_ubo_dirty(") &&
            cpp.includes("bbl::invalidate_render_bundles("),
        cpp,
    );
    // The pin re-reads the held array there: the local's lanes stored
    // again first.
    const held = compileIrSource(source("tint"), {
        fileName: "ubo-dirty-held.ts",
    }).cpp;
    assert.equal(held.match(/\.emissive_factor = /g)?.length, 2);
    assert.match(
        held,
        /\.emissive_factor = [^;]*;\s*bbl::mark_material_ubo_dirty\(/,
    );
    // An array the mark cannot read again refuses, never stale.
    assert.throws(
        () =>
            compileIrSource(source("made()"), {
                fileName: "ubo-dirty-made.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail.startsWith("markMaterialUboDirty where a material"),
    );
});

test("knows the values pushed on a push-only array, another use refusing", () => {
    const source = (
        extra: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
function keep(list: unknown[]): number {
    return list.push(undefined);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const materials = [];
    materials.push(createPbrMaterial({ baseColorFactor: [0.5, 0.5, 0.5, 1] }));
    ${extra}
    for (let i = 0; i < canvas.width % 7; i++) {
        const sphere = createSphere(engine);
        sphere.material = materials[i % materials.length]!;
        addToScene(scene, sphere);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source(""), { fileName: "pushed.ts" });
    assert.ok(cpp.includes("bbl::set_mesh_material("), cpp);
    // Another push gives another value: the mesh may take either.
    assert.ok(
        compileIrSource(
            source("materials.push(createPbrMaterial({ alpha: 0.5 }));"),
            { fileName: "pushed.ts" },
        ).cpp.includes("bbl::set_mesh_material("),
    );
    // Any other use may change the array: the element is no longer known.
    for (const extra of [
        "materials[0] = createPbrMaterial({});",
        "materials.splice(0, 1);",
        "materials.unshift(createPbrMaterial({}));",
        "const alias = materials; alias.length = 0;",
        "keep(materials);",
        "function reset(): void { materials.length = 0; } if (canvas.width) reset();",
    ])
        assert.throws(
            () => compileIrSource(source(extra), { fileName: "pushed.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail ===
                    "A mesh material the engine reach does not know.",
            extra,
        );
});

test("spells a custom billboard shader descriptor as a native value its system reads", () => {
    const source = (
        shader: string,
        extra = "",
    ) => `import { addBillboardSpriteIndex, addBillboardSystemToScene, addToScene, createArcRotateCamera, createBillboardCustomShader, createEngine, createFacingBillboardSystem, createSceneContext, createSprite2DCustomShader, createTexture2DFromPixels, loadSpriteAtlas, registerScene, setBillboardShaderParams, startEngine } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
        sampling: "linear",
    });
    const palette = createTexture2DFromPixels(engine, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]), 2, 1);
    const customShader = ${shader};
    ${extra}
    const billboards = createFacingBillboardSystem(atlas, { capacity: 2, customShader });
    setBillboardShaderParams(billboards, [1, 0.5, 0.25, 1]);
    addBillboardSpriteIndex(billboards, { position: [0, 0, 0], sizeWorld: [1, 1], frame: 0 });
    addBillboardSystemToScene(scene, billboards);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (shader: string, extra?: string) =>
        compileIrSource(source(shader, extra), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "billboard-descriptor.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const billboard = (fragment: string) =>
        `createBillboardCustomShader({ fragment: \`${fragment}\`, extraTextures: [{ name: "palette", texture: palette }] })`;
    const { cpp, manifest } = compile(
        billboard(
            "return textureSample(paletteTex, paletteSamp, in.uv) * fx.params;",
        ),
    );
    for (const pattern of [
        /bbl::SpriteCustomShader \w+ = bbl::SpriteCustomShader\{1u, \{std::get<bbl::PixelsTexture>\(bbl::StoredTexture\{\w+\}\)\}, \{"palette"\}\}/,
        /\.custom_shader = \w+\.program, \.custom_textures = \w+\.textures, \.custom_texture_names = \w+\.texture_names/,
        /bbl::set_billboard_shader_params\(\w+, \w+, bbl::Vec4\{1\.0f, 0\.5f, 0\.25f, 1\.0f\}\)/,
    ])
        assert.match(cpp, pattern);
    // The drawn atlas is the module's baked sprite atlas, and the folded
    // factory's canvas never runs.
    assert.deepEqual(
        manifest.assets.map((asset) => asset.kind),
        ["sprite-atlas"],
    );
    assert.ok(!manifest.features.includes("ui:rml"));
    const refused = (
        shader: string,
        extra: string | undefined,
        detail: string,
    ) =>
        assert.throws(
            () => compile(shader, extra),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    // A 2D descriptor's fragment is written against another varying struct.
    refused(
        "createSprite2DCustomShader({ fragment: `return in.tint;` })",
        undefined,
        "customShader must be a createBillboardCustomShader descriptor.",
    );
    refused(
        billboard("return in.tint;"),
        `const other = ${billboard("return in.tint * 0.5;")};`,
        "A second distinct billboard custom shader is not lowered.",
    );
});

test("binds a Standard lightmap and enables bent normals ahead of registration only", () => {
    const source = (
        after: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createSphere, createStandardMaterial, enableBentNormals, loadTexture2D, registerScene, setStandardLightmapTexture, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    enableBentNormals();
    const material = createStandardMaterial();
    const lightmap = await loadTexture2D(engine, "https://example.com/lightmap.png");
    setStandardLightmapTexture(material, lightmap);
    const sphere = createSphere(engine);
    sphere.material = material;
    addToScene(scene, sphere);
    await registerScene(scene);
    ${after}
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "lightmap.ts",
    });
    assert.match(
        cpp,
        /bbl::set_standard_lightmap_texture\(\w+, \w+, bbl::stored_file_texture\(bbl::StoredTexture\{\w+\}\)\)/,
    );
    assert.doesNotMatch(cpp, /enable_bent_normals|enableBentNormals/);
    for (const feature of [
        "material:standard-lightmap",
        "material:bent-normal",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    assert.throws(
        () =>
            compileIrSource(
                source("setStandardLightmapTexture(material, null);"),
                { fileName: "lightmap.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "Standard lightmap texture binding requires setup before scene registration.",
    );
});

test("binds an engine call's code-running parts in source order beside the tuples it reads lane by lane", () => {
    const source = `import { addSprite2DIndex, createArcRotateCamera, createEngine, createSceneContext, createSprite2DLayer, createSpriteRenderer, loadSpriteAtlas, registerSpriteRenderer, startEngine } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
function tint(index: number): [number, number, number, number] {
    return [index % 2, 0.5, 0.25, 1];
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
        sampling: "linear",
    });
    const layer = createSprite2DLayer(atlas, { capacity: 8 });
    const frames = [3, 1, 4, 1];
    let calls = 0;
    const frameFor = (index: number): number => {
        calls++;
        return frames[index % frames.length]!;
    };
    for (let index = 0; index < canvas.width % 5; index++)
        addSprite2DIndex(layer, { positionPx: [index * 10, 20], frame: frameFor(index), color: tint(calls) });
    registerSpriteRenderer(createSpriteRenderer(engine, { layers: [layer] }));
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source, {
        fileName: resolve(
            "corpus/babylon-lite/lab/lite/src/lite",
            "bound-parts.ts",
        ),
        publicUrl: pinnedLabPublicUrl(),
    });
    // The frame's call runs before the colour's, as written: the colour
    // reads the count the frame's call raised.
    assert.match(
        cpp,
        /const auto (t\d+_\d+) = [^;]*frameFor[^;]*; const auto (t\d+_\d+) = \w*tint\([^;]*; const bbl::js::Ref<native_\d+>& (t\d+_\d+) = \2;\s+static_cast<void>\(bbl::add_sprite_2d_index\([^;]*, \1, [^;]*\3->f0_0/,
    );
});

test("reads a sprite renderer's clear colour off a record, never the default in its place", (t) => {
    const source = (
        clear: string,
    ) => `import { createEngine, createSprite2DLayer, createSpriteRenderer, loadSpriteAtlas, registerSpriteRenderer, startEngine } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
export const CLEAR = ${clear};
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
    });
    const layer = createSprite2DLayer(atlas, { capacity: 4, depth: "none" });
    registerSpriteRenderer(createSpriteRenderer(engine, { layers: [layer], clearValue: CLEAR }));
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (clear: string) =>
        compileIrSource(source(clear), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "sprite-clear.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const { cpp, manifest } = compile("{ r: 0.82, g: 0.8, b: 0.86, a: 1 }");
    // Each channel read off the record as a number, which builds natively.
    for (const [index, channel] of (["r", "g", "b", "a"] as const).entries())
        assert.match(
            cpp,
            new RegExp(
                `static_cast<float>\\(\\w+\\.ref\\("CLEAR"\\)->f${index}_${channel}\\)`,
            ),
        );
    buildIrNative(t, "ir-engine-native/sprite-clear", cpp, manifest.features);
    assert.throws(
        () => compile("{ r: 0.82, g: 0.8 }"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A sprite clear colour generation does not know is not reached yet.",
    );
});

test("animates a camera through a property group beside a container's glTF groups", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-camera-group-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "fish.glb"),
        buildGlb({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "fish" }],
        }),
    );
    const source = (groups: string) =>
        engineProgram(
            `    const cam = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = cam;
    const fish = await loadGltf(engine, "fish.glb");
    addToScene(scene, fish);
    for (const group of ${groups}) stopAnimation(group);
    const manager = createAnimationManager({ engine });
    const clip = createPropertyAnimationClip("orbit", [{ path: "alpha", keys: [{ frame: 0, value: 0 }, { frame: 10, value: 1 }] }], { frameRate: 10 });
    createPropertyAnimationGroup(manager, cam, clip, { loop: true });
    onBeforeRender(scene, (deltaMs) => updateAnimationManager(manager, deltaMs));`,
            {
                imports: [
                    "addToScene",
                    "createAnimationManager",
                    "createArcRotateCamera",
                    "createPropertyAnimationClip",
                    "createPropertyAnimationGroup",
                    "loadGltf",
                    "onBeforeRender",
                    "stopAnimation",
                    "updateAnimationManager",
                ],
            },
        );
    const compile = (groups: string) =>
        compileIrSource(source(groups), {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        });
    const { cpp } = compile("fish.animationGroups ?? []");
    assert.match(
        cpp,
        /bbl::PropertyAnimationTarget\{bbl::PropertyAnimationTargetKind::camera, \{\}, \w+\.value, \{\}\}/,
    );
    assert.match(cpp, /bbl::stop_animation\(\w+, \w+\)/);
    // The scene's groups may hold a property group: the glTF row may not.
    assert.throws(
        () => compile("scene.animationGroups"),
        /stopAnimation in a program with property animation groups is not reached yet/,
    );
});

test("takes the canvas an exported scene function is passed as the engine's surface", () => {
    const { cpp } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
export async function run(canvas: HTMLCanvasElement): Promise<void> {
    const start = performance.now();
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.initMs = String(performance.now() - start);
    canvas.dataset.ready = "true";
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
if (canvas) {
    void run(canvas);
}
`,
        { fileName: "exported-scene-canvas.ts" },
    );
    assert.doesNotMatch(cpp, /initMs|dataset/);
});

test("runs a recursive material walk over a loaded hierarchy and its clone, storing only on meshes", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-material-walk-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "ball.glb"),
        buildGlb({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "ball", children: [1] }, { name: "shell" }],
        }),
    );
    const source = (test: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const result = await loadGltf(engine, "ball.glb");
    addToScene(scene, result);
    const root = result.entities[0] as TransformNode;
    const red = createPbrMaterial({ baseColorFactor: [1, 0, 0, 1] });
    const blue = createPbrMaterial({ baseColorFactor: [0, 0, 1, 1] });
    function setMaterial(node: TransformNode, mat: typeof red): void {
        for (const child of node.children) {
            if (${test}) {
                setMaterial(child as TransformNode, mat);
            } else {
                (child as any).material = mat;
            }
        }
    }
    setMaterial(root, red);
    const copy = cloneTransformNode(root);
    setMaterial(copy, blue);
    addToScene(scene, copy);`,
            {
                imports: [
                    "addToScene",
                    "cloneTransformNode",
                    "createArcRotateCamera",
                    "createPbrMaterial",
                    "loadGltf",
                    "type TransformNode",
                ],
            },
        );
    const compile = (test: string) =>
        compileIrSource(source(test), {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        });
    const { cpp } = compile(
        `"children" in child && "rotationQuaternion" in child && !("_gpu" in child)`,
    );
    assert.match(
        cpp,
        /bbl::ir::scene_node_in\(bbl::SceneNodeHandle\(\w+\), "rotationQuaternion"\)/,
    );
    assert.match(
        cpp,
        /bbl::set_mesh_material\([^,]+, bbl::ir::scene_node_mesh\(\w+\), \w+\)/,
    );
    // Another test proves no mesh: the store's node may be any.
    assert.throws(
        () => compile(`"children" in child && !("_gpu" in child)`),
        /A store the engine reach records/,
    );
});

test("reads a glTF container's entities with the punctual lights its loader appends", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-lights-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "lamp.glb"),
        buildGlb({
            asset: { version: "2.0" },
            extensionsUsed: ["KHR_lights_punctual"],
            extensions: {
                KHR_lights_punctual: { lights: [{ type: "point" }] },
            },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [
                { name: "lamp", children: [1], translation: [0, 2, 0] },
                {
                    name: "bulb",
                    extensions: { KHR_lights_punctual: { light: 0 } },
                },
            ],
        }),
    );
    const source = (use: string) =>
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
import type { AssetContainer, Mesh } from "babylon-lite";
function collectMeshes(container: AssetContainer): Mesh[] {
    const out: Mesh[] = [];
    const stack: unknown[] = [...container.entities];
    while (stack.length > 0) {
        const node = stack.pop() as { _gpu?: unknown; material?: unknown; children?: unknown[] } | undefined;
        if (!node) continue;
        if ("_gpu" in node && "material" in node) out.push(node as unknown as Mesh);
        if (node.children?.length) stack.push(...node.children);
    }
    return out;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const loaded = await loadGltf(engine, "lamp.glb");
    ${use}
    addToScene(scene, loaded);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (use: string) =>
        compileIrSource(source(use), {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        });
    // The root, then the light: each answers what the walk reads of it.
    const { cpp, manifest } = compile(
        "console.log(collectMeshes(loaded).length);",
    );
    assert.match(cpp, /bbl::ir::asset_entities\(/);
    // The walk reads the loaded hierarchy and moves no node: the loader
    // keeps the hierarchy beside the light it places as loaded, where a
    // write of a node's transform refuses the light.
    assert.ok(manifest.features.includes("scene:node-hierarchy"));
    assert.ok(!manifest.features.includes("scene:node-transforms"));
    const lamp = readFileSync(join(directory, "lamp.glb"));
    await packageGltfLoadPlan(
        lamp,
        "lamp.glb",
        nodeHierarchyFeatures(manifest.features),
    );
    await assert.rejects(
        packageGltfLoadPlan(lamp, "lamp.glb", { nodeTransforms: true }),
        (error: unknown) =>
            error instanceof GenerationRefusal &&
            error.unit === "scene:node-transforms" &&
            error.message.startsWith(
                "A scene that writes SceneNode transforms loads a glTF asset with punctual lights",
            ),
    );
    buildIrNative(
        t,
        "ir-engine-native/entities-lights",
        cpp,
        manifest.features,
    );
    // A light is no scene node handle: no use holds an entity as one.
    assert.throws(
        () =>
            compile(
                "for (const entity of loaded.entities) addToScene(scene, entity as unknown as Mesh);",
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A container's entities read where the program may ask its scene nodes what the IR runtime does not answer (it answers children, _gpu, material and name) is not reached yet.",
    );
});

test("pushes a child onto a scene node's own children list, or a parameter's every call passes one kind of, and refuses any other change of a children read", (t) => {
    const source = (body: string) =>
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createTransformNode, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const flip = createTransformNode("flip", 0, 0, 0, 0, 0, 0, 1, -1, 1, 1);
    const box = createBox(engine, 1);
    box.parent = flip;
    ${body}
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("flip.children.push(box);"),
        { fileName: "children-push.ts" },
    );
    assert.match(cpp, /bbl::push_transform_node_child\(/);
    assert.doesNotMatch(cpp, /scene_node_children_value/);
    buildIrNative(t, "ir-engine-native/children-push", cpp, manifest.features);
    // A copy of the list changed in the node's place refuses.
    for (const body of [
        "const list = flip.children; list.push(box);",
        "flip.children.pop();",
        "flip.children.splice(0, 1);",
        "flip.children.sort();",
        "flip.children.unshift(box);",
        "flip.children.reverse();",
        "flip.children[0] = box;",
        "flip.children.length = 0;",
        "const count = flip.children.push(box); void count;",
    ])
        assert.throws(
            () =>
                compileIrSource(source(body), { fileName: "children-copy.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail ===
                    "A scene node's children list changed other than by a push of one child, as a statement, onto a mesh's or a transform node's own list is not reached yet: the program reads the list as a copy.",
            body,
        );
    // A scene-node parameter every call passes a transform node: the push
    // onto the transform node the union holds.
    const passed = compileIrSource(
        source(
            "const attach = (node: typeof flip, child: typeof box): void => { node.children.push(child); }; attach(flip, box);",
        ),
        { fileName: "children-parameter.ts" },
    );
    assert.match(
        passed.cpp,
        /bbl::push_transform_node_child\([^;]*std::get<bbl::TransformNodeHandle>\(/,
    );
    buildIrNative(
        t,
        "ir-engine-native/children-parameter",
        passed.cpp,
        passed.manifest.features,
    );
    // One whose calls pass nodes of two kinds: only the run knows its list.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "const attach = (node: typeof flip | typeof box, child: typeof box): void => { node.children.push(child); }; attach(flip, box); attach(box, createBox(engine, 1));",
                ),
                { fileName: "children-parameter-kinds.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A push onto the children of a scene node whose kind, a mesh's or a transform node's list, only the run knows is not reached yet.",
    );
});

test("reads an effect task's and a scene's clear colour off a record, never a default in its place", () => {
    const source = (
        clear: string,
        extra = "",
    ) => `import { addTaskAtStart, addToScene, createArcRotateCamera, createEffectRenderTask, createEffectWrapper, createEngine, createRenderTargetTexture, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
export const CLEAR = ${clear};
const SCENE_CLEAR = { r: 0.2, g: 0.3, b: 0.4, a: 1 };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.clearColor = SCENE_CLEAR;${extra}
    const { rt } = createRenderTargetTexture(engine, { lbl: "rtt", format: "rgba8unorm", samples: 1, size: { width: 64, height: 64 } });
    const effect = createEffectWrapper(engine, {
        name: "fill",
        fragmentWGSL: "@fragment fn effectFragment(input:EffectVertexOutput)->@location(0) vec4<f32>{return vec4<f32>(0.0,1.0,0.0,1.0);}",
    });
    addTaskAtStart(scene, createEffectRenderTask({ name: "fill", effect, target: rt, clear: true, clearColor: CLEAR }, engine, scene));
    addToScene(scene, createSphere(engine));
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (clear: string, extra?: string) =>
        compileIrSource(source(clear, extra), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "effect-clear.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const { cpp } = compile("{ r: 0.82, g: 0.8, b: 0.86, a: 1 }");
    for (const [index, channel] of (["r", "g", "b", "a"] as const).entries())
        assert.match(
            cpp,
            new RegExp(`\\w+\\.ref\\("CLEAR"\\)->f${index}_${channel}`),
        );
    // A literal local stored whole to an engine property never read back.
    assert.match(
        cpp,
        /\.clear_color = bbl::Color4\{0\.2f, 0\.3f, 0\.4f, 1\.0f\};/,
    );
    assert.throws(
        () => compile("{ r: 0.82, g: 0.8 }"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "An effect render task's clear colour generation does not know is not reached yet.",
    );
    // A program that writes through the property writes the object it stored.
    const written = compile(
        "{ r: 0.82, g: 0.8, b: 0.86, a: 1 }",
        "\n    scene.clearColor.r = 0.5;",
    ).cpp;
    assert.match(written, /\.clear_color = bbl::ir::clear_color\(/);
    assert.match(written, /\.clear_color\.set\(0, 0\.5\);/);
});

test("spells a sprite's uv offset, a pick, a sprite's patch and a scene disposal callback", () => {
    const source = `import { addSprite2DIndex, createEngine, createSceneContext, createSprite2DLayer, createSpriteRenderer, disposeSpriteRenderer, loadSpriteAtlas, onSceneDispose, pickSprite2D, registerScene, registerSpriteRenderer, setSprite2DUvOffset, startEngine, updateSprite2DIndex } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
const OFFSETS: readonly (readonly [number, number])[] = [[0.25, 0], [0.5, 0.125]];
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await registerScene(scene);
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
    });
    const layer = createSprite2DLayer(atlas, { capacity: 4, depth: "none" });
    for (let index = 0; index < 2; index++) {
        addSprite2DIndex(layer, { positionPx: [10 + index * 20, 10], sizePx: [16, 16], frame: 0 });
        const offset = OFFSETS[index]!;
        setSprite2DUvOffset(layer, index, [offset[0], offset[1]]);
    }
    updateSprite2DIndex(layer, 1, { color: [1, 0.5, 0, 1] });
    const renderer = createSpriteRenderer(engine, { layers: [layer] });
    registerSpriteRenderer(renderer);
    onSceneDispose(scene, () => disposeSpriteRenderer(renderer));
    await startEngine(engine);
    const hit = pickSprite2D(renderer.layers, 10, 10);
    if (hit) updateSprite2DIndex(hit.layer, hit.spriteIndex, { visible: false });
    canvas.dataset.picked = hit ? String(hit.u) : "miss";
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: resolve(
            "corpus/babylon-lite/lab/lite/src/lite",
            "sprite-uv.ts",
        ),
        publicUrl: pinnedLabPublicUrl(),
    });
    assert.match(
        cpp,
        /bbl::set_sprite_2d_uv_offset\(\w+, \w+, [^;]*bbl::Vec2\{static_cast<float>\([^;]*\), static_cast<float>\(/,
    );
    assert.match(cpp, /bbl::on_scene_dispose\(\w+, bbl::js::make_closure\(/);
    assert.match(cpp, /bbl::dispose_sprite_renderer\(/);
    // A pick: null or its hit's record, off the renderer's layers; its
    // layer goes back to the engine as a layer's handle.
    assert.match(
        cpp,
        /bbl::ir::make_object\(bbl::ir::literal_shape<"layer", "spriteIndex", "u", "v">\(\), \{bbl::ir::box_engine\(hit->layer\)[^;]*; \}\(bbl::pick_sprite_2d\(\S+, bbl::ir::engine_handles<bbl::Sprite2DLayerHandle>\(bbl::ir::engine_array\(bbl::handle_at\([^;]*\.sprite_renderers, [^;]*\)\.layers\), "a sprite layer"\)/,
    );
    assert.match(
        cpp,
        /bbl::update_sprite_2d_index\([^;]*bbl::ir::unbox_engine<bbl::Sprite2DLayerHandle>\(bbl::ir::get_in\(\w+, "layer"/,
    );
    // The patch names its color alone: every other field keeps the slot's.
    assert.match(
        cpp,
        /bbl::update_sprite_2d_index\([^;]*, 1\.0, bbl::Sprite2DProps\{bbl::Vec2d\{0\.0, 0\.0\}, false, bbl::Vec2d\{0\.0, 0\.0\}, false, 0\.0, false, 0\.0, false, bbl::Vec4d\{[^}]*\}, true,/,
    );
    assert.ok(manifest.features.includes("sprite:uv-scroll"));
});

test("holds a sprite's index and hosts a depth-tested layer in its scene", () => {
    const source = (
        depth: string,
    ) => `import { addDepthHostedSpriteLayerToScene, addSprite2DIndex, createArcRotateCamera, createEngine, createSceneContext, createSprite2DLayer, loadSpriteAtlas, registerScene, startEngine, updateSprite2DIndex } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
    });
    const layer = createSprite2DLayer(atlas, { capacity: 2, depth: "${depth}" });
    const index = addSprite2DIndex(layer, { positionPx: [10, 10], sizePx: [16, 16], frame: 0, z: 0.5 });
    updateSprite2DIndex(layer, index, { positionPx: [20, 10] });
    addDepthHostedSpriteLayerToScene(scene, layer);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const options = {
        fileName: resolve(
            "corpus/babylon-lite/lab/lite/src/lite",
            "sprite-depth.ts",
        ),
        publicUrl: pinnedLabPublicUrl(),
    };
    const { cpp, manifest } = compileIrSource(source("test-write"), options);
    // The index the add returns, a number, is the patch's.
    assert.match(
        cpp,
        /(?:double|auto) (\w+) = [^;]*bbl::add_sprite_2d_index\([^;]*;[\s\S]*bbl::update_sprite_2d_index\([^;]*, \1, /,
    );
    assert.match(cpp, /bbl::add_depth_hosted_sprite_layer\(\w+, \w+\)/);
    assert.ok(manifest.features.includes("sprite:2d-depth-host"));
    assert.throws(
        () => compileIrSource(source("none"), options),
        /Depth-hosted sprites require depth != "none"\./,
    );
});

test("looks a module's page element up once the function it calls has created the engine", () => {
    const source = (
        between: string,
    ) => `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const input = document.getElementById("textInput") as HTMLTextAreaElement;
${between}
async function run(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    console.log(input.value);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void run();
`;
    const { cpp } = compileIrSource(source(""), {
        fileName: "deferred-lookup.ts",
    });
    assert.match(
        cpp,
        /bbl::create_engine\([\s\S]*bbl::ui_find_element_by_id\(\w+, std::string\("textInput"\)\)/,
    );
    assert.doesNotMatch(cpp, /ui_find_element_by_id\(\(\*stored_engine\)/);
    assert.throws(
        () =>
            compileIrSource(source("console.log(input.id);"), {
                fileName: "deferred-lookup.ts",
            }),
        /A page element looked up before the function creating the engine runs, and read before the creation, is not reached yet/,
    );
});

test("erases a test hook on the window with the closures only it holds", () => {
    const source = (
        read: string,
    ) => `import { createEngine, createSceneContext, enableFlowGraphPointerPicking, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await enableFlowGraphPointerPicking(scene);
    await registerScene(scene);
    await startEngine(engine);
    const probe = (): unknown => document.createElementNS("http://www.w3.org/2000/svg", "svg");
    (window as unknown as { __hook?: unknown }).__hook = { probe: (): unknown => probe() };
    ${read}
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "window-hook.ts",
    });
    assert.doesNotMatch(cpp, /__hook|createElementNS/);
    assert.match(cpp, /bbl::enable_flow_graph_pointer_picking\(/);
    assert.ok(manifest.features.includes("flow-graph:interactivity"));
    // A hook the program reads back stays on the Window.
    const kept = compileIrSource(
        source(
            "console.log(typeof (window as unknown as { __hook?: unknown }).__hook);",
        ),
        { fileName: "window-hook.ts" },
    ).cpp;
    assert.match(kept, /__hook/);
});

test("reads a camera's view, projection and view-projection matrices, each a Float32Array copy", () => {
    const source = `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createSphere, getProjectionMatrix, getViewMatrix, getViewProjectionMatrix, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    addToScene(scene, createSphere(engine, { diameter: 1 }));
    await registerScene(scene);
    await startEngine(engine);
    const aspect = canvas.width / canvas.height;
    const view = getViewMatrix(camera);
    const projection = getProjectionMatrix(camera, aspect);
    const both = getViewProjectionMatrix(camera, aspect);
    canvas.dataset.matrix = String(view[0]! + projection[5]! + both[15]!);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: resolve(
            "corpus/babylon-lite/lab/lite/src/lite",
            "camera-matrices.ts",
        ),
        publicUrl: pinnedLabPublicUrl(),
    });
    for (const pattern of [
        /bbl::ir::typed_copy\(bbl::upstream::get_camera_view_matrix\(bbl::handle_at\(\w+\.cameras, \w+\)\)\)/,
        /bbl::ir::typed_copy\(bbl::upstream::get_camera_projection_matrix\(bbl::handle_at\(\w+\.cameras, \w+\), \w+aspect\)\)/,
        /bbl::ir::typed_copy\(bbl::upstream::get_camera_view_projection_matrix\(bbl::handle_at\(\w+\.cameras, \w+\), \w+aspect\)\)/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("camera:view-projection"));
});

test("picks a billboard sprite as its hit record and reads a camera's position", () => {
    const source = `import { addBillboardSpriteIndex, addBillboardSystemToScene, createArcRotateCamera, createEngine, createFacingBillboardSystem, createSceneContext, getCameraPosition, loadSpriteAtlas, pickBillboardSprite, registerScene, startEngine, updateBillboardSpriteIndex } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
    });
    const billboards = createFacingBillboardSystem(atlas, { capacity: 2 });
    const index = addBillboardSpriteIndex(billboards, { position: [0, 0, 0], sizeWorld: [1, 1], frame: 0 });
    addBillboardSystemToScene(scene, billboards);
    await registerScene(scene);
    await startEngine(engine);
    const pick = await pickBillboardSprite(scene, 640, 360);
    const eye = getCameraPosition(camera);
    canvas.dataset.pick = pick && pick.pickedPoint ? String(pick.spriteIndex + eye.x + index) : "miss";
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source, {
        fileName: resolve(
            "corpus/babylon-lite/lab/lite/src/lite",
            "billboard-pick.ts",
        ),
        publicUrl: pinnedLabPublicUrl(),
    });
    assert.match(
        cpp,
        /info\.picked_kind != bbl::PickedNodeKind::billboard_sprite \? bbl::ir::Value\(bbl::ir::Null\{\}\) : bbl::ir::make_object\(bbl::ir::literal_shape<"system", "spriteIndex", "pickedPoint", "distance">\(\), [^;]*bbl::ir::nullable_tuple\(bbl::picked_point\(info\)\)[^;]*; \}\(bbl::pick_billboard_sprite\(/,
    );
    assert.match(
        cpp,
        /bbl::ir::Shape::literal\(\{"x", "y", "z"\}\);[^;]*; \}\(bbl::upstream::camera_position\(/,
    );
    // The index the add returns is a number the program holds.
    assert.match(
        cpp,
        /(?:double|auto) \w+ = [^;]*bbl::add_billboard_sprite_index\(/,
    );
    assert.ok(manifest.features.includes("picking:billboard"));
});

test("spells an orthographic camera's bounds and its live half height", () => {
    const source = (
        bounds: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, enableOrthographicCamera, registerScene, startEngine } from "babylon-lite";
const HALF = 6;
function plane(width: number): number | null {
    return width > 2 ? 1 : null;
}
function half(width: number): number | undefined {
    return width > 2 ? 1 : undefined;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 30, { x: 0, y: 0, z: 0 });
    const ortho = enableOrthographicCamera(camera, ${bounds});
    scene.camera = camera;
    ortho.halfHeight = canvas.width / 100;
    addToScene(scene, createBox(engine, 2));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (bounds: string) =>
        compileIrSource(source(bounds), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "ortho.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const { cpp, manifest } = compile(
        "{ halfHeight: HALF, left: -4, top: null }",
    );
    assert.match(
        cpp,
        /bbl::enable_orthographic_camera\(\w+, \w+, [^,]*HALF[^,]*, std::optional<double>\(+-4\.0\)+, std::nullopt, std::nullopt, std::nullopt\)/,
    );
    assert.match(cpp, /\.ortho_half_height = /);
    assert.ok(manifest.features.includes("camera:orthographic"));
    assert.throws(
        () => compile("{ left: plane(canvas.width) }"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "An orthographic plane generation does not know as a number or null is not reached yet.",
    );
    assert.throws(
        () => compile("{ halfHeight: half(canvas.width) }"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "An orthographic half height that may be undefined is not reached yet.",
    );
});

test("packages a DDS environment and its BRDF table", () => {
    const source = (options: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await loadDdsEnvironment(scene, "https://playground.babylonjs.com/textures/environment.dds", ${options});
    addToScene(scene, createSphere(engine));`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                    "loadDdsEnvironment",
                ],
            },
        );
    const compile = (options: string) =>
        compileIrSource(source(options), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "dds.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const { cpp, manifest } = compile(
        '{ brdfUrl: "/brdf-lut.png", skipSkybox: true, skipGround: true }',
    );
    assert.match(
        cpp,
        /bbl::load_dds_environment\(\w+, bbl::DdsEnvironmentOptions\{bbl::asset_path\("[^"]+"\), bbl::asset_path\("[^"]+"\)\}\)/,
    );
    for (const feature of ["environment:ibl", "environment:dds"])
        assert.ok(manifest.features.includes(feature), feature);
    assert.throws(
        () => compile('{ brdfUrl: "/brdf-lut.png", skyboxSize: 100 }'),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "loadDdsEnvironment's skyboxSize is not an option it takes so.",
    );
});

test("packages an HDR environment, and refuses what it refuses", () => {
    const source = (options: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await loadHdrEnvironment(scene, "https://playground.babylonjs.com/textures/room.hdr", ${options});
    addToScene(scene, createSphere(engine));`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                    "loadHdrEnvironment",
                ],
            },
        );
    const compile = (options: string) =>
        compileIrSource(source(options), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "hdr.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const { cpp, manifest } = compile(
        "{ faceSize: 512, useCubemapSkybox: true, skipGround: true, skyboxSize: 400, skyboxPosition: [0, -40, 0] }",
    );
    assert.match(
        cpp,
        /bbl::load_hdr_environment\(\w+, bbl::HdrEnvironmentOptions\{bbl::asset_path\("[^"]+"\), bbl::asset_path\("[^"]+"\), true, 400\.0, bbl::Vec3d\{0\.0, -40\.0, 0\.0\}\}\)/,
    );
    for (const feature of [
        "environment:ibl",
        "environment:hdr",
        "background:skybox",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    for (const [options, refusal] of [
        [
            "{ faceSize: 300, skipGround: true }",
            "HDR faceSize must be a power of two no larger than 2048.",
        ],
        [
            "{ useCubemapSkybox: true, skipGround: true, skyboxSize: 400 }",
            "Reached HDR cubemap skyboxes require explicit skyboxSize and skyboxPosition.",
        ],
        [
            "{ faceSize: 512 }",
            "Reached HDR environment lowering currently requires skipGround: true.",
        ],
    ] as const)
        assert.throws(
            () => compile(options),
            (error: unknown) =>
                error instanceof CompileError && error.detail === refusal,
            options,
        );
});

test("knows a set-only map's value at a key generation knows", () => {
    const source = (
        extra: string,
        key = '"lit"',
    ) => `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { Material } from "babylon-lite";
function keep(map: Map<string, Material>): number {
    return map.size;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const shared = new Map<string, Material>();
    for (const name of ["lit", "flat"]) {
        shared.set(name, name === "lit" ? createPbrMaterial({ baseColorFactor: [0.5, 0.5, 0.5, 1] }) : createStandardMaterial());
    }
    ${extra}
    const sphere = createSphere(engine);
    if (shared.has("lit")) sphere.material = shared.get(${key})!;
    addToScene(scene, sphere);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { manifest } = compileIrSource(source(""), { fileName: "mapped.ts" });
    // The PBR material the "lit" set stored is the sphere's.
    assert.deepEqual(
        manifest.scenePbrMaterials.map((row) => row.sceneMeshIndices),
        [[0]],
    );
    for (const [extra, key] of [
        ["const alias = shared; alias.clear();", undefined],
        ["keep(shared);", undefined],
        ['shared.delete("lit");', undefined],
        ["shared.clear();", undefined],
        [
            "function reset(): void { shared.clear(); } if (canvas.width) reset();",
            undefined,
        ],
        [
            "shared.set(String(canvas.width), createStandardMaterial());",
            undefined,
        ],
        ["for (const [name] of shared) console.log(name);", undefined],
        ['shared.set("lit", createStandardMaterial());', undefined],
        ["", "String(canvas.width)"],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(extra, key), { fileName: "mapped.ts" }),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail ===
                    "A mesh material the engine reach does not know.",
            `${extra} ${key ?? ""}`,
        );
});

test("names a shader material whose name generation does not know by its position", () => {
    const source = `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createBox, createShaderMaterial, registerScene,
} from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";

const VERTEX = \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}\`;
const FRAGMENT = \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(1.0);}\`;

function panel(engine: EngineContext, scene: SceneContext, name: string): void {
    const box = createBox(engine);
    box.material = createShaderMaterial({
        name,
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
    addToScene(scene, box);
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    panel(engine, scene, "left");
    panel(engine, scene, "right");
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(source, { fileName: "shader-name.ts" });
    // One program, named by its position: the pin never reads a name back.
    assert.match(cpp, /bbl::create_shader_material\(\(\*stored_engine\), 0u\)/);
    assert.doesNotMatch(
        cpp,
        /create_shader_material\(\(\*stored_engine\), 1u\)/,
    );
    // A template literal of values generation knows is its text there.
    compileIrSource(
        source.replace(
            "const VERTEX = `",
            "const LANES = 1;\nconst VERTEX = `// ${LANES + 1} lanes\n",
        ),
        {
            fileName: "shader-template.ts",
        },
    );
});

test("shares identical shader programs across names but separates render state on the same stages", () => {
    const { manifest } = compileIrSource(
        engineProgram(
            `    const vertexSource = "@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> { return vec4<f32>(input.position, 1.0); }";
    const fragmentSource = "@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }";
    createShaderMaterial({ name: "paint", vertexSource, fragmentSource, attributes: ["position"], depthWrite: true });
    createShaderMaterial({ name: "paint", vertexSource, fragmentSource, attributes: ["position"], depthWrite: false });
    createShaderMaterial({ name: "alias", vertexSource, fragmentSource, attributes: ["position"], depthWrite: true });`,
            { imports: ["createShaderMaterial"] },
        ),
        { fileName: "shader-identity.ts" },
    );
    assert.deepEqual(
        manifest.customShaderPrograms.map(({ name, depthWrite }) => [
            name,
            depthWrite,
        ]),
        [
            ["paint", true],
            ["paint-1", false],
        ],
    );
});

test("binds a shader material's texture at the sampler slot its program declares", () => {
    const source = (sampler: string) => `import {
    addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera,
    createBox, createShaderMaterial, createSolidTexture2D, registerScene, setShaderTexture,
} from "babylon-lite";

const VERTEX = \`struct VertexOutput{@builtin(position) position:vec4<f32>,@location(0) uv:vec2<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);out.uv=input.uv;return out;}\`;
const FRAGMENT = \`struct VertexOutput{@builtin(position) position:vec4<f32>,@location(0) uv:vec2<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return textureSample(picture, pictureSampler, input.uv);}\`;

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createShaderMaterial({
        name: "picture",
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position", "uv"],
        uniforms: ["worldViewProjection"],
        samplers: [${sampler}],
    });
    setShaderTexture(material, "picture", createSolidTexture2D(engine, 0.25, 0.5, 1, 1));
    const box = createBox(engine);
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    for (const sampler of [
        `"picture"`,
        `{ name: "picture", sampleType: "float" }`,
    ]) {
        const { cpp } = compileIrSource(source(sampler), {
            fileName: "shader-texture.ts",
        });
        assert.match(
            cpp,
            /bbl::set_shader_pixels_texture\([^,]+, \w+, 0u, /,
            sampler,
        );
    }
    // A name the program does not declare refuses where it binds.
    assert.throws(
        () =>
            compileIrSource(source(`"other"`), {
                fileName: "shader-texture.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "Shader variant 'picture' declares no sampler 'picture'.",
    );
});

test("passes a node material's textures under the binding names the call keys them by", () => {
    const file = resolve("corpus/babylon-lite/lab/lite/src/lite/scene81.ts");
    const { cpp } = compileIrSource(readFileSync(file, "utf8"), {
        fileName: file,
        publicDir: resolve("corpus/babylon-lite/lab/public"),
    });
    const atlas =
        /bbl::StoredTexture (l\d+_\d+_atlas) = bbl::load_file_texture\(/.exec(
            cpp,
        );
    assert.ok(atlas);
    for (const name of ["AtlasUV", "TriAtlas", "BiAtlas"])
        assert.ok(
            cpp.includes(`bbl::node_material_texture("${name}", ${atlas[1]})`),
            name,
        );
});

test("composes a node material's block selection, its factory absorbed by generation", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createNodeMaterialBlockLoader, createPlane, createSceneContext, nodeFragmentOutputBlock, nodeInputBlock, nodeTransformBlock, nodeVertexOutputBlock, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
function createBlockLoader() {
    return createNodeMaterialBlockLoader([nodeFragmentOutputBlock, nodeInputBlock, nodeTransformBlock, nodeVertexOutputBlock]);
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, blockLoader: createBlockLoader() });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "node-block-loader.ts" },
    );
    assert.doesNotMatch(cpp, /createBlockLoader/);
    assert.match(cpp, /bbl::create_node_material\(\w+, 0u, \{\}\)/);
    const [material] = manifest.nodeMaterials ?? [];
    assert.deepEqual(
        material?.blockEmitters?.map((emitter) => emitter.className),
        [
            "FragmentOutputBlock",
            "InputBlock",
            "TransformBlock",
            "VertexOutputBlock",
        ],
    );
});

test("passes a node material the textures record a loading helper returns", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, loadTexture2D, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
import type { Texture2D } from "babylon-lite";
async function loadTextures(engine: Parameters<typeof loadTexture2D>[0]): Promise<Record<string, Texture2D>> {
    const [bump, albedo] = await Promise.all([
        loadTexture2D(engine, "/textures/bump.png", { invertY: false }),
        loadTexture2D(engine, "/textures/albedo.png", { invertY: false }),
    ]);
    return { Bump_texture: bump, Albedo_texture: albedo };
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const textures = await loadTextures(engine);
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, textures });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: "node-helper-textures.ts",
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    assert.deepEqual(manifest.nodeMaterials?.[0]?.textureNames, [
        "Bump_texture",
        "Albedo_texture",
    ]);
    for (const [index, name] of (
        ["Bump_texture", "Albedo_texture"] as const
    ).entries())
        assert.match(
            cpp,
            new RegExp(
                `bbl::node_material_texture\\("${name}", bbl::ir::present_optional\\(l\\d+_textures->f${index}_${name}, "node-helper-textures\\.ts:\\d+"\\)\\)`,
            ),
        );
});

test("stores a node material input's texture before registration", () => {
    const source = (before: string, after: string) =>
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createSolidTexture2D, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))} });
    const red = createSolidTexture2D(engine, 1, 0, 0, 1);
    ${before}
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    ${after}
    await startEngine(engine);
}
main().catch(console.error);
`;
    const store = "material.inputs.albedo!.texture = red;";
    const { cpp, manifest } = compileIrSource(source(store, ""), {
        fileName: "node-input-texture.ts",
    });
    assert.match(
        cpp,
        /bbl::set_node_input_texture\(bbl::ir::unbox_engine<bbl::NodeInputHandle>\(bbl::ir::get_in\(.*bbl::node_material_inputs\(\w+, \w+material\)\), "albedo", cache_\d+\(\)\), "a node-input"\), /,
    );
    assert.ok(manifest.features.includes("material:node-inputs"));
    assert.throws(
        () =>
            compileIrSource(source("", store), {
                fileName: "node-input-texture-late.ts",
            }),
        /Node input texture changes require setup before scene registration/,
    );
});

test("composes a node material's closed switch block loader, which no run spells", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
async function loadBlock(className: string): Promise<unknown> {
    switch (className) {
        case "InputBlock":
            return (await import("babylon-lite/material/node/blocks/input-block.js")).emitter;
        default:
            throw new Error(className);
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, blockLoader: loadBlock });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "node-switch-loader.ts" },
    );
    assert.doesNotMatch(cpp, /loadBlock|input-block|create_realm_engine/);
    assert.deepEqual(manifest.nodeMaterials?.[0]?.blockEmitters, [
        {
            className: "InputBlock",
            module: "material/node/blocks/input-block.js",
        },
    ]);
});

test("takes the pin's geometry block loader whole, and stores a transform node's lanes as the scene node it is", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, blockLoader: loadNodeBlockEmitterWithGeometry });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    const holder = createTransformNode("holder");
    holder.position.y = 1;
    holder.rotation.z = -0.2;
    holder.scaling.x += 0.5;
    plane.parent = holder;
    addToScene(scene, plane);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPlane",
                    "createTransformNode",
                    "loadNodeBlockEmitterWithGeometry",
                    "parseNodeMaterialFromSnippet",
                ],
            },
        ),
        { fileName: "node-pinned-loader.ts" },
    );
    // The pin's loader owns its registry fallback (`PINNED_GEOMETRY_BLOCK_LOADER`).
    assert.equal(manifest.nodeMaterials?.[0]?.pinnedBlockLoader, "geometry");
    assert.doesNotMatch(cpp, /loadNodeBlockEmitterWithGeometry/);
    // A transform node's lane, whole or compound, through the scene node setter.
    assert.match(
        cpp,
        /bbl::set_scene_node_position_component\(\w+, bbl::SceneNodeHandle\(\w+_holder\), 1u, 1\.0\);/,
    );
    assert.match(
        cpp,
        /bbl::set_scene_node_scaling_component\(\w+, bbl::SceneNodeHandle\(\w+_holder\), 0u, static_cast<float>\(\(static_cast<double>\(bbl::scene_node_scaling\(\w+, bbl::SceneNodeHandle\(\w+_holder\)\)\.x\) \+ 0\.5\)\)\);/,
    );
});

/** A node-material scene whose graph is a compressed document a shared helper decodes, `use` reading its `json`. */
const compressedGraphSource = (use: string): string =>
    `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
const GRAPH = "${gzipSync(JSON.stringify({ blocks: [{ id: 1, inputs: [{ name: "a" }] }] })).toString("base64")}";
async function decode<T>(encoded: string): Promise<T> {
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return (await new Response(stream).json()) as T;
}
function restore<T extends Record<string, unknown>>(json: T): T {
    const blocks = json.blocks;
    if (!Array.isArray(blocks)) {
        return json;
    }
    for (const block of blocks) {
        if (!block || typeof block !== "object") {
            continue;
        }
        const inputs = (block as { inputs?: unknown }).inputs;
        if (!Array.isArray(inputs)) {
            continue;
        }
        for (const input of inputs) {
            if (!input || typeof input !== "object") {
                continue;
            }
            const entry = input as { name?: unknown; inputName?: unknown };
            if (entry.inputName === undefined && typeof entry.name === "string") {
                entry.inputName = entry.name;
            }
        }
    }
    return json;
}
function graph(): Promise<Record<string, unknown>> {
    return decode<Record<string, unknown>>(GRAPH).then(restore);
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const json = await graph();
    ${use}
    const material = await parseNodeMaterialFromSnippet(engine, "", { json });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("decodes a node material's compressed graph at generation, its decoder absorbed", () => {
    const { cpp, manifest } = compileIrSource(compressedGraphSource(""), {
        fileName: "node-compressed-graph.ts",
    });
    assert.doesNotMatch(cpp, /decode|restore|atob|GRAPH/);
    const [material] = manifest.nodeMaterials ?? [];
    assert.deepEqual(material?.kind === "literal" && material.graph, {
        blocks: [{ id: 1, inputs: [{ name: "a", inputName: "a" }] }],
    });
});

test("refuses a run-time read of a compressed graph generation decoded", () => {
    assert.throws(
        () =>
            compileIrSource(
                compressedGraphSource("console.log(json.blocks);"),
                { fileName: "node-compressed-graph-read.ts" },
            ),
        /A value generation consumed is read at run time/,
    );
});

/**
 * A node-material scene loading the textures its compressed graph's blocks
 * name, in a loop over the decoded blocks (`continue` past the others, a
 * `try` around each load), into a record; `textures` the material takes.
 */
const graphTexturesSource = (textures: string): string =>
    `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createSolidTexture2D, loadTexture2D, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
import type { Texture2D } from "babylon-lite";
const GRAPH = "${gzipSync(
        JSON.stringify({
            blocks: [
                { id: 1, customType: "BABYLON.InputBlock", name: "a" },
                {
                    id: 2,
                    customType: "BABYLON.TextureBlock",
                    name: "Bump texture",
                    texture: { url: "/textures/bump.png", invertY: false },
                },
                {
                    id: 3,
                    customType: "BABYLON.TextureBlock",
                    name: "Albedo texture",
                    texture: { url: "" },
                },
                {
                    id: 4,
                    customType: "BABYLON.TextureBlock",
                    name: "Albedo texture",
                    texture: { url: "/textures/albedo.png" },
                },
            ],
        }),
    ).toString("base64")}";
async function decode<T>(encoded: string): Promise<T> {
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return (await new Response(stream).json()) as T;
}
function sanitize(name: string): string {
    return name.replace(/[^A-Za-z0-9_]/g, "_");
}
async function loadGraphTextures(engine: Parameters<typeof loadTexture2D>[0], json: unknown): Promise<Record<string, Texture2D>> {
    const blocks = (json as { blocks?: Array<Record<string, unknown>> }).blocks ?? [];
    const out: Record<string, Texture2D> = {};
    for (const b of blocks) {
        if (b.customType !== "BABYLON.TextureBlock") continue;
        const tex = b.texture as { url?: string; invertY?: boolean } | undefined;
        const url = tex?.url && tex.url.length > 0 ? tex.url : undefined;
        if (!url) continue;
        const key = sanitize(b.name as string);
        try {
            out[key] = await loadTexture2D(engine, url, { invertY: tex?.invertY ?? true });
        } catch (e) {
            console.warn("failed to load", key, e);
        }
    }
    return out;
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const json = await decode<Record<string, unknown>>(GRAPH);
    const loaded = await loadGraphTextures(engine, json);
    const white = createSolidTexture2D(engine, 1, 1, 1, 1);
    const fallback: Record<string, Texture2D> = { Bump_texture: white, Albedo_texture: white };
    const textures = ${textures};
    const material = await parseNodeMaterialFromSnippet(engine, "", { json, textures });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("unrolls a loop over a decoded graph's blocks at generation, one load per texture block", () => {
    const { cpp, manifest } = compileIrSource(
        graphTexturesSource("{ ...fallback, ...loaded }"),
        { fileName: "node-graph-textures.ts", publicUrl: pinnedLabPublicUrl() },
    );
    assert.doesNotMatch(cpp, /customType|sanitize|BABYLON/);
    assert.equal(cpp.match(/bbl::load_file_texture\(/g)?.length, 2);
    for (const name of ["Bump_texture", "Albedo_texture"]) {
        assert.match(
            cpp,
            new RegExp(`bbl::ir::box\\(std::string\\("${name}"\\)\\)`),
        );
        assert.match(
            cpp,
            new RegExp(
                `bbl::node_material_texture\\("${name}", bbl::ir::unbox_engine<bbl::StoredTexture>\\(bbl::ir::(?:get|field)_in\\(l\\d+_textures, (?:shape_\\d+\\(\\), \\d+, )?"${name}"`,
            ),
        );
    }
    assert.deepEqual(manifest.nodeMaterials?.[0]?.textureNames, [
        "Bump_texture",
        "Albedo_texture",
    ]);
});

test("refuses a node material's texture a load in a try may leave unset", () => {
    assert.throws(
        () =>
            compileIrSource(graphTexturesSource("loaded"), {
                fileName: "node-graph-textures-unset.ts",
                publicUrl: pinnedLabPublicUrl(),
            }),
        /A node material's texture 'Bump_texture' a run may leave unset/,
    );
});

/**
 * A scene whose shared graph module decodes its node-material graph, lists
 * its texture blocks in a pass over it, returns both, and derives a second
 * graph from the first (`pass`: the derivation the scene calls); casters of
 * a generator the page may leave out, morph bounds enabled.
 */
const sharedGraphEntry = (pass: string): string => {
    const directory = resolve("artifacts/ir-engine-shared-graph");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "graph.ts"),
        `const GRAPH = "${gzipSync(
            JSON.stringify({
                blocks: [
                    { id: 1, customType: "BABYLON.InputBlock", name: "a" },
                    {
                        id: 2,
                        customType: "BABYLON.TextureBlock",
                        name: "Albedo texture",
                        texture: { url: "/textures/albedo.png" },
                    },
                ],
            }),
        ).toString("base64")}";
async function decode<T>(encoded: string): Promise<T> {
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return (await new Response(stream).json()) as T;
}
export interface TextureInfo { readonly name: string; readonly url: string }
function textureInfos(json: Record<string, unknown>): TextureInfo[] {
    const infos: TextureInfo[] = [];
    for (const b of (json as { blocks?: Array<Record<string, unknown>> }).blocks ?? []) {
        const tex = b["texture"] as { url?: string } | undefined;
        if (b["customType"] !== "BABYLON.TextureBlock" || !tex?.url) continue;
        infos.push({ name: b["name"] as string, url: tex.url });
    }
    return infos;
}
export function sanitize(name: string): string {
    return name.replace(/[^A-Za-z0-9_]/g, "_");
}
export async function getGraph(): Promise<{ json: Record<string, unknown>; textures: TextureInfo[] }> {
    const json = await decode<Record<string, unknown>>(GRAPH);
    return { json, textures: textureInfos(json) };
}
export function derive(json: Record<string, unknown>): Record<string, unknown> {
    const clone = JSON.parse(JSON.stringify(json)) as Record<string, unknown>;
    clone.derived = true;
    return clone;
}
export function mark(json: Record<string, unknown>): Record<string, unknown> {
    json.marked = true;
    return json;
}
`,
    );
    return `import { addToScene, createArcRotateCamera, createDirectionalLight, createEngine, createPcfDirectionalShadowGenerator, createPlane, createSceneContext, enableMorphTargetShadows, loadTexture2D, parseNodeMaterialFromSnippet, registerSceneWithShadowSupport, setShadowTaskCasterMeshes, startEngine } from "babylon-lite";
import type { Texture2D } from "babylon-lite";
import { getGraph, sanitize, derive, mark } from "./graph.js";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const noShadows = new URLSearchParams(location.search).has("noShadows");
    const light = createDirectionalLight([1, -1, 1], 0.7);
    addToScene(scene, light);
    const plane = createPlane(engine, { width: 2, height: 2 });
    const sg = noShadows ? null : createPcfDirectionalShadowGenerator(engine, light, { mapSize: 512 });
    if (sg) {
        enableMorphTargetShadows(sg);
        setShadowTaskCasterMeshes(sg, [plane]);
    }
    light.shadowGenerator = sg ?? undefined;
    const { json, textures } = await getGraph();
    const overrides: Record<string, Texture2D> = {};
    for (const t of textures) overrides[sanitize(t.name)] = await loadTexture2D(engine, t.url, { invertY: false });
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${pass}(json), textures: overrides });
    plane.material = material;
    addToScene(scene, plane);
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
};

test("runs a shared module's passes over a decoded graph at generation, a helper's result built of them", () => {
    const { cpp, manifest } = compileIrSource(sharedGraphEntry("derive"), {
        fileName: resolve("artifacts/ir-engine-shared-graph/entry.ts"),
        publicUrl: pinnedLabPublicUrl(),
    });
    assert.doesNotMatch(cpp, /getGraph|textureInfos|derive|sanitize|BABYLON/);
    assert.equal(cpp.match(/bbl::load_file_texture\(/g)?.length, 1);
    const [material] = manifest.nodeMaterials ?? [];
    assert.equal(material?.kind === "literal" && material.graph.derived, true);
    assert.deepEqual(material?.textureNames, ["Albedo_texture"]);
    assert.match(cpp, /bbl::enable_morph_target_shadows\(\w+, /);
    assert.match(cpp, /bbl::set_shadow_task_caster_meshes\(/);
});

test("refuses a pass at generation that writes the decoded graph it takes", () => {
    assert.throws(
        () =>
            compileIrSource(sharedGraphEntry("mark"), {
                fileName: resolve(
                    "artifacts/ir-engine-shared-graph/entry-mark.ts",
                ),
                publicUrl: pinnedLabPublicUrl(),
            }),
        /mark threw at generation/,
    );
});

test("refuses a node material's textures record a store at a key generation does not know fills", () => {
    assert.throws(
        () =>
            compileIrSource(
                `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createSolidTexture2D, parseNodeMaterialFromSnippet, registerScene, startEngine } from "babylon-lite";
import type { Texture2D } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const textures: Record<string, Texture2D> = {};
    textures[String(Date.now())] = createSolidTexture2D(engine, 1, 1, 1, 1);
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, textures });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
                { fileName: "node-open-textures.ts" },
            ),
        /A node material's textures record a store at a key generation does not know fills/,
    );
});

test("erases a store of an engine object's member its pinned type does not declare, which nothing reads", () => {
    const source = (read: string) =>
        `import { addToScene, createArcRotateCamera, createEngine, createGround, createHemisphericLight, createSceneContext, registerScene, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    const ground = createGround(engine, { width: 6, height: 6 });
    (ground as Mesh & { layerMask?: number }).layerMask = 1;
    ${read}
    addToScene(scene, ground);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source(""), {
        fileName: "mesh-expando.ts",
    });
    assert.doesNotMatch(cpp, /layerMask/);
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "console.log((ground as Mesh & { layerMask?: number }).layerMask);",
                ),
                { fileName: "mesh-expando-read.ts" },
            ),
        /layerMask/,
    );
});

test("stores a camera's viewport, its lanes fractions generation knows", () => {
    const source = (viewport: string) =>
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    scene.camera.viewport = ${viewport};
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source("{ x: 0.5, y: 0, width: 0.5, height: 1 }"),
        { fileName: "camera-viewport.ts" },
    );
    assert.match(
        cpp,
        /\.viewport = bbl::NormalizedViewport\{0\.5, 0(?:\.0)?, 0\.5, 1(?:\.0)?\};/,
    );
    assert.throws(
        () =>
            compileIrSource(source("{ x: 0, y: 0, width: 1.5, height: 1 }"), {
                fileName: "camera-viewport-out.ts",
            }),
        /A camera viewport 'width' must be a generation-known fraction inside \[0, 1\]/,
    );
    // A lane a parameter holds is read at run time where every call site
    // passes a fraction inside, and refuses where one passes another.
    const halves = (second: string) =>
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine, type SceneContext } from "babylon-lite";
function half(scene: SceneContext, x: number): void {
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    scene.camera.viewport = { x, y: 0, width: 0.5, height: 1 };
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const left = createSceneContext(engine);
    const right = createSceneContext(engine);
    half(left, 0);
    half(right, ${second});
    await registerScene(left);
    await registerScene(right);
    await startEngine(engine);
}
main().catch(console.error);
`;
    assert.match(
        compileIrSource(halves("0.5"), {
            fileName: "camera-viewport-halves.ts",
        }).cpp,
        /\.viewport = bbl::NormalizedViewport\{\w+_x, 0(?:\.0)?, 0\.5, 1(?:\.0)?\};/,
    );
    assert.throws(
        () =>
            compileIrSource(halves("1.5"), {
                fileName: "camera-viewport-halves-out.ts",
            }),
        /A camera viewport 'x' must be a generation-known fraction inside \[0, 1\]/,
    );
});

test("records each registered scene's lights, a helper called per scene adding one", () => {
    const { manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createHemisphericLight, createOverlayScene, createSceneContext, registerScene, startEngine, type SceneContext } from "babylon-lite";
function half(scene: SceneContext): void {
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1.0));
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const left = createSceneContext(engine);
    const { rt, rst } = left.defaultRenderTask!.config;
    const right = createOverlayScene(left, { rt, rst });
    half(left);
    half(right);
    await registerScene(left);
    await registerScene(right);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "scene-lights-per-call.ts" },
    );
    assert.deepEqual(manifest.registeredSceneLightKinds, [
        ["hemispheric"],
        ["hemispheric"],
    ]);
});

test("records what the registered scenes that load no environment draw", () => {
    const without = (loads: string): unknown =>
        compileIrSource(
            `import { createEngine, createOverlayScene, createSceneContext, loadEnvironment, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const root = createSceneContext(engine);
    const { rt, rst } = root.defaultRenderTask!.config;
    const layer = createOverlayScene(root, { rt, rst });
    const options = { skipSkybox: true, skipGround: true, brdfUrl: "/brdf-lut.png" };
    ${loads}
    await registerScene(root);
    await registerScene(layer);
    await startEngine(engine);
}
main().catch(console.error);
`,
            { fileName: "layered-environments.ts" },
        ).manifest.environmentlessScenes;
    const load = (scene: string): string =>
        `await loadEnvironment(${scene}, "https://assets.babylonjs.com/environments/environmentSpecular.env", options);`;
    assert.deepEqual(without(load("root")), {
        meshes: [],
        assets: [],
        lightKinds: [],
        registeredLightKinds: [[]],
        clusteredLights: false,
    });
    assert.equal(without(load("root") + load("layer")), undefined);
});

test("registers a device recovery's option callbacks, each called with what the runtime passes it", () => {
    const source = (options: string) =>
        `import { createEngine, createSceneContext, enableDeviceLostSceneRecovery, forceWebGpuDeviceLossForTesting, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    enableDeviceLostSceneRecovery(engine, ${options});
    const scene = createSceneContext(engine);
    await registerScene(scene);
    await startEngine(engine);
    forceWebGpuDeviceLossForTesting(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source(
            "{ onLost(info) { canvas.dataset.lost = info.reason; }, onRecovered() { canvas.dataset.recovered = 'true'; }, onRecoveryFailed(error) { canvas.dataset.error = error instanceof Error ? error.message : String(error); } }",
        ),
        { fileName: "device-recovery.ts" },
    );
    assert.match(
        cpp,
        /auto registration = bbl::enable_device_lost_scene_recovery\(.+registration->on_lost = bbl::js::make_closure\(.+bbl::ir::make_object\(bbl::ir::Shape::literal\(\{"reason", "message"\}\), \{bbl::ir::Value\(std::string\("destroyed"\)\), bbl::ir::Value\(std::string\(""\)\)\}\)\); \}\); registration->on_recovered = bbl::js::make_closure\(.+\); registration->on_failed = bbl::js::make_closure\(.+bbl::ir::make_error\("Error", argument0\)\); \}\); return registration; \}\(\)/,
    );
    assert.match(cpp, /bbl::force_device_loss\(/);
    assert(manifest.features.includes("engine:device-recovery"));
    // A callback declaring no parameter ignores what the runtime passes it.
    assert.match(
        compileIrSource(
            source(
                "{ onRecoveryFailed() { canvas.dataset.failed = 'true'; } }",
            ),
            { fileName: "device-recovery-ignored.ts" },
        ).cpp,
        /registration->on_failed = bbl::js::make_closure\(.+const std::string&/,
    );
    assert.throws(
        () =>
            compileIrSource(source("{ onLost() {}, onReady() {} }"), {
                fileName: "device-recovery-option.ts",
            }),
        /A device recovery's options are onLost, onRecovered and onRecoveryFailed only\./,
    );
    assert.throws(
        () =>
            compileIrSource(
                source("{ onRecovered(extra: unknown) { void extra; } }"),
                {
                    fileName: "device-recovery-parameters.ts",
                },
            ),
        /enableDeviceLostSceneRecovery's onRecovered declares more parameters than the runtime passes it/,
    );
});

test("pairs a node material's shadow generators with their lights' slots", () => {
    const source = (indices: string) =>
        `import { addToScene, createArcRotateCamera, createDirectionalLight, createEngine, createEsmDirectionalShadowGenerator, createGround, createHemisphericLight, createSceneContext, parseNodeMaterialFromSnippet, registerSceneWithShadowSupport, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 0.2));
    const light = createDirectionalLight([-1, -2, -1], 1);
    addToScene(scene, light);
    const ground = createGround(engine, { width: 10, height: 10 });
    ground.receiveShadows = true;
    light.shadowGenerator = createEsmDirectionalShadowGenerator(engine, light, { mapSize: 512 });
    const material = await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, shadowGenerators: [light.shadowGenerator]${indices} });
    ground.material = material;
    addToScene(scene, ground);
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { manifest } = compileIrSource(source(""), {
        fileName: "node-shadow-generators.ts",
    });
    assert.deepEqual(manifest.nodeMaterials?.[0]?.shadowLights, [
        { lightIndex: 1, generatorIndex: 0 },
    ]);
    assert.throws(
        () =>
            compileIrSource(source(", shadowLightIndices: [0]"), {
                fileName: "node-shadow-light-indices.ts",
            }),
        /names light 0 for a shadow generator built on light 1/,
    );
});

test("inlines an async helper returning a node material per call, its texture dictionary and generator list its arguments", () => {
    const { manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createDirectionalLight, createEngine, createEsmDirectionalShadowGenerator, createGround, createHemisphericLight, createSceneContext, loadTexture2D, parseNodeMaterialFromSnippet, registerSceneWithShadowSupport, startEngine, type EngineContext, type NodeMaterial, type ShadowGenerator, type Texture2D } from "babylon-lite";
async function graph(engine: EngineContext, textures: Readonly<Record<string, Texture2D>>, shadowGenerators: readonly ShadowGenerator[]): Promise<NodeMaterial> {
    return parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))}, textures, shadowGenerators });
}
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 0.2));
    const light = createDirectionalLight([-1, -2, -1], 1);
    addToScene(scene, light);
    const shadow = createEsmDirectionalShadowGenerator(engine, light, { mapSize: 512 });
    light.shadowGenerator = shadow;
    const texel = await loadTexture2D(engine, "https://example.com/base.png");
    const [first, second] = await Promise.all([graph(engine, { baseColor: texel }, [shadow]), graph(engine, {}, [shadow])]);
    const ground = createGround(engine, { width: 10, height: 10 });
    ground.receiveShadows = true;
    ground.material = first;
    addToScene(scene, ground);
    const other = createGround(engine, { width: 2, height: 2 });
    other.material = second;
    addToScene(scene, other);
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "node-material-helper.ts" },
    );
    assert.ok((manifest.nodeMaterials?.length ?? 0) > 0);
    for (const material of manifest.nodeMaterials ?? [])
        assert.deepEqual(material.shadowLights, [
            { lightIndex: 1, generatorIndex: 0 },
        ]);
});

test("holds an engine handle's type as the program's stored engine", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

type Engine = Awaited<ReturnType<typeof createEngine>>;

function same(engine: Engine): Engine {
    return engine;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(same(engine));
}

main().catch(console.error);
`,
        { fileName: "engine-parameter.ts" },
    );
    assertLines(
        cpp,
        [
            // The engine anywhere but its creating local is a `bbl::StoredEngine`,
            // which an operation dereferences.
            "bbl::StoredEngine f1_same([[maybe_unused]] bbl::StoredEngine l0_engine) {",
            "bbl::start_engine((*f1_same(stored_engine)));",
        ],
        { trim: true },
    );
});

test("reads a tuple-valued option lane by lane, the tuple evaluated once before the call", () => {
    const source = (props: string) => `import {
    addBillboardSpriteIndex, addBillboardSystemToScene, createEngine, createFacingBillboardSystem,
    createSceneContext, loadSpriteAtlas, registerScene, startEngine,
} from "babylon-lite";

function tint(alpha: number): number[] {
    return [1, 1, 1, alpha];
}

let frame = 0;
function next(): number {
    return frame++;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const atlas = await loadSpriteAtlas(engine, "sprites.png", { gridSize: [16, 16] });
    const billboards = createFacingBillboardSystem(atlas, { capacity: 2 });
    addBillboardSpriteIndex(billboards, ${props});
    addBillboardSystemToScene(scene, billboards);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source("{ position: [0, 0, 0], sizeWorld: [1, 1], color: tint(0.5) }"),
        { fileName: "lanes.ts" },
    );
    const call = cpp
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.includes("bbl::add_billboard_sprite_index("));
    assert.ok(call, cpp);
    const tuple =
        /const bbl::js::Array<double> (t\d+) = f\d+_tint\(0\.5\);\s+static_cast<void>\(bbl::add_billboard_sprite_index\(/.exec(
            cpp,
        )?.[1];
    assert.ok(tuple, cpp);
    assert.ok(
        call.includes(
            `bbl::Vec4d{${[0, 1, 2, 3].map((lane) => `(${tuple}.size() > ${lane}u ? ${tuple}[${lane}u] : std::numeric_limits<double>::quiet_NaN())`).join(", ")}}`,
        ),
        call,
    );
    // Beside another argument part that runs code, both are bound before
    // the call, in source order.
    const ordered = compileIrSource(
        source(
            "{ position: [0, 0, 0], sizeWorld: [1, 1], frame: next(), color: tint(0.5) }",
        ),
        { fileName: "lanes.ts" },
    ).cpp;
    assert.match(
        ordered,
        /const auto t\d+ = f\d+_next\(\); const auto t\d+ = f\d+_tint\(0\.5\);[^\n]*\n\s+static_cast<void>\(bbl::add_billboard_sprite_index\(/,
    );
    // A frame the run reads off a parsed JSON record is read as a number.
    const read = compileIrSource(
        source(
            '{ position: [0, 0, 0], sizeWorld: [1, 1], frame: (JSON.parse("{\\"frame\\": 3}") as { frame: number }).frame }',
        ),
        { fileName: "lanes.ts" },
    ).cpp;
    assert.match(
        read,
        /bbl::add_billboard_sprite_index\([^\n]*bbl::ir::unbox<double>\(bbl::ir::from_json\(bbl::js::json_parse\(/,
    );
});

test("writes a shader uniform generation resolves to its slot, in order and in a loop", () => {
    const source = `import { createEngine, createSceneContext, createShaderMaterial, createSphere, addToScene, setShaderUniform, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const material = createShaderMaterial({
        name: "tinted",
        vertexSource: "@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> { return shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0); }",
        fragmentSource: "@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(uniforms.tint, 1.0); }",
        attributes: ["position"],
        uniforms: ["worldViewProjection", { name: "tint", type: "vec3<f32>", defaultValue: [1, 1, 1] }],
    });
    setShaderUniform(material, "tint", [1, 0.5, 0.25]);
    for (let i = 0; i < 2; i++) setShaderUniform(material, "tint", [i, 0, 0]);
    const sphere = createSphere(engine, { segments: 8, diameter: 1 });
    sphere.material = material;
    addToScene(scene, sphere);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const cpp =
        compileIrSource(source, { fileName: "uniform-slots.ts" }).cppFiles.get(
            "main.cpp",
        ) ?? "";
    const writes = cpp
        .split("\n")
        .filter((line) => line.includes("shader_uniform"))
        .filter((line) => !line.includes("#include"));
    assert.equal(writes.length, 2);
    for (const write of writes)
        assert.match(write, /set_scene_shader_uniform_value\(/);
});

test("spells a realm program's frame: its window application, its engine with the surface resize, its readiness", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "realm-frame.ts" },
    );
    for (const feature of ["platform:workers", "platform:window", "ui:rml"])
        assert.ok(manifest.features.includes(feature), feature);
    assert.equal(manifest.canvasReadyGate, true);
    const lines = cpp.split("\n").map((line) => line.trim());
    // The window's primary canvas exists before the program runs, and its
    // readiness gates the capture.
    assertLines(
        cpp,
        [
            "bbl::pal::window_defer_capture_until_canvas_ready();",
            "realm.loop().await_engine_clock();",
            'static_cast<void>(bbl::ui_primary_canvas(bbl::pal::window_document_engine(), "renderCanvas"));',
            "bbl::pal::update_window_document();",
            "bbl::ir::start_entry(&bbl_program::entry);",
        ],
        { trim: true },
    );
    // The engine is held as its creation returns it, the pin's resizeSurface
    // installed on it, lowered once at namespace scope.
    assert.match(
        cpp,
        /auto l\d+_engine = \(bbl::ir::engine_on\(bbl::pal::create_realm_engine\(bbl::EngineOptions\{[^}]*\}, bbl::pal::window_canvas\((l\d+_canvas)\)\), \1, &native_resize_surface, &native_resize_surface_auxiliary\)\);/,
    );
    assert.ok(!cpp.includes("unbox_engine<bbl::StoredEngine>"), cpp);
    assert.equal(
        lines.filter(
            (line) =>
                line === "void native_resize_surface(bbl::Engine& engine);",
        ).length,
        1,
    );
    assert.match(
        cpp,
        /bbl::ir::promise_void\(bbl::pal::start_realm_engine\(bbl::pal::owned_engine\(/,
    );
    assert.match(
        cpp,
        /bbl::ui_set_attribute\(bbl::pal::window_document_engine\(\), l\d+_canvas, "data-ready", std::string\("true"\)\);/,
    );
});

test("reads a lane's component of a mesh where it is", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    sphere.position.x = sphere.position.y + sphere.scaling.x;`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                ],
            },
        ),
        { fileName: "lane-read.ts" },
    );
    // The double lane and the float lane, each read off the mesh record.
    for (const read of [
        "bbl::handle_at(l1_engine.meshes, l3_sphere).position.y",
        "bbl::handle_at(l1_engine.meshes, l3_sphere).scaling.x",
    ])
        assert.ok(cpp.includes(read), `missing read:\n${read}\nin:\n${cpp}`);
});

test("stores a mesh's name in its record, a string as it is held", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    sphere.name = "ball";
    for (let i = 0; i < 2; i++) sphere.name = "ball" + i;`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                ],
            },
        ),
        { fileName: "mesh-name.ts" },
    );
    assertLines(
        cpp,
        [
            'bbl::handle_at(l1_engine.meshes, l3_sphere).name = std::string("ball");',
            'bbl::handle_at(l1_engine.meshes, l3_sphere).name = bbl::js::concat(std::string_view("ball"), bbl::js::NumberPart(l4_i));',
        ],
        { trim: true },
    );
});

test("unboxes a dynamic value into the handle slot that fixes its kind, checked", () => {
    // `StandardMaterial` is no type the pin exports: the parameter is `any`,
    // held as a value, and `mesh.material` takes a material handle.
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Mesh, SceneContext, StandardMaterial } from "babylon-lite";
function addBox(engine: EngineContext, scene: SceneContext, material: StandardMaterial = createStandardMaterial()): Mesh {
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
    return box;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addBox(engine, scene, undefined);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "dynamic-material.ts" },
    );
    assert.ok(
        cpp.includes(
            'bbl::set_mesh_material((*stored_engine), l3_box, bbl::ir::unbox_engine<bbl::MaterialHandle>(l2_material, "a material"));',
        ),
        cpp,
    );
});

test("refuses an operand whose form holds no handle in a slot that takes one", () => {
    const { ir } = staged(scene2);
    const emission = engineEmission({
        title: '"Refusal"',
        width: 1280,
        height: 720,
        engine: "v_engine",
        prepared: new Map(),
        callbacks: new Set(),
        program: { functions: [], classes: [] },
        preparedCalls: new Map(),
        heldResults: new Map(),
        runtimeMeshes: new Map(),
        storeSpellings: new Map(),
        taskTextures: new Map(),
        taskTargets: new Map(),
        engineCreation: {},
        pageSurface: false,
        realm: false,
        workers: false,
        native: new NativeDefinitions(),
        location: {
            documentUrl: '"http://localhost/"',
            linkNavigation: () => "",
        },
    });
    const main = ir.functions.find((fn) => fn.name === "main");
    const first = main?.body.statements[0];
    assert.ok(first?.kind === "declare" && first.initializer);
    const expression = first.initializer;
    // An operand neither held as a handle nor convertible to one.
    assert.throws(
        () =>
            emission.write(
                { cpp: "v_box", expression, handle: "mesh" },
                "material",
                { cpp: "v_value", expression },
                expression,
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "mesh.material's material is held as a dynamic value here, not as its handle.",
    );
});

test("stores a mesh's receiveShadows lane, a run-time value's function still spelled", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera, createSphere, registerScene } from "babylon-lite";

function isOn(): boolean { return Math.random() < 2; }
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    sphere.receiveShadows = true;
    sphere.receiveShadows = false;
    sphere.receiveShadows = isOn();
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`,
        { fileName: "receive-shadows.ts" },
    );
    const stores = cpp
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.includes(".receives_shadows"));
    // A known false on a profiled mesh stores nothing: its composed
    // variant already answers.
    assert.deepEqual(stores, [
        "bbl::handle_at(l1_engine.meshes, l3_sphere).receives_shadows = true;",
        "bbl::handle_at(l1_engine.meshes, l3_sphere).receives_shadows = f1_isOn();",
    ]);
    // The function only the stored value calls is the program's.
    assert.match(cpp, /bool f1_isOn\(\) \{/);
});

test("stores a PBR material's record field on a material its type view proves PBR, refusing another family's", () => {
    const source = (setup: string, store: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
${setup}
    addToScene(scene, sphere);
${store}`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPbrMaterial",
                    "createSphere",
                    "createStandardMaterial",
                    "type PbrMaterialProps",
                ],
            },
        );
    // A material read back off the scene's meshes: the reach does not know
    // it, its PBR view proves its family, and the field composes nothing.
    const { cpp } = compileIrSource(
        source(
            "    sphere.material = createPbrMaterial({});",
            `    for (const mesh of scene.meshes) {
        const mat = mesh.material as PbrMaterialProps | undefined;
        if (mat) mat.usePhysicalLightFalloff = false;
    }`,
        ),
        { fileName: "pbr-falloff.ts" },
    );
    assert.match(
        cpp,
        /bbl::handle_at\(\w+\.materials, bbl::ir::present_optional\(l\d+_mat, "pbr-falloff\.ts:\d+"\)\)\.use_physical_light_falloff = false;/,
    );
    // A known Standard material is not a PBR one.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "    const standard = createStandardMaterial();\n    sphere.material = standard;",
                    "    (standard as unknown as PbrMaterialProps).usePhysicalLightFalloff = false;",
                ),
                { fileName: "pbr-falloff-standard.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A store to 'usePhysicalLightFalloff' requires a PBR material the engine reach knows.",
    );
});

test("loads a KTX texture from its packaged candidates and stores a material's uvScale pair", () => {
    const source = (suffixes: string) =>
        `import { addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera, createGround, createStandardMaterial, loadKtxTexture2D, registerScene } from "babylon-lite";

const SUFFIXES = ["-astc.ktx"];

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const ground = createGround(engine, { width: 6, height: 6 });
    const material = createStandardMaterial();
    ground.material = material;
    material.diffuseTexture = await loadKtxTexture2D(engine, "https://example.com/grid.png", ${suffixes});
    material.uvScale = [2, 3];
    addToScene(scene, ground);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source('["-astc.ktx", "-dxt.ktx", "-etc2.ktx"]'),
        {
            fileName: "ktx-uv-scale.ts",
        },
    );
    // The native-supported candidates (no ETC2), each packaged.
    assert.match(
        cpp,
        /bbl::load_compressed_texture_variants\(\w+, \{bbl::asset_path\("\w+-grid-astc\.ktx"\), bbl::asset_path\("\w+-grid-dxt\.ktx"\)\}, false\)/,
    );
    assert.match(
        cpp,
        /\.diffuse_u_scale = static_cast<float>\(2\.0\); bbl::handle_at\(\w+\.materials, \w+\)\.diffuse_v_scale = static_cast<float>\(3\.0\);/,
    );
    assert.throws(
        () =>
            compileIrSource(source("SUFFIXES"), {
                fileName: "ktx-suffixes-unknown.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A reached loadKtxTexture2D takes its suffixes as an array literal so generation can package the supported candidates.",
    );
});

test("clears a scene's lights on a length store of zero, refusing another length", () => {
    const source = (store: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createSphere(engine));
${store}`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createSphere",
                ],
            },
        );
    const { cpp } = compileIrSource(source("    scene.lights.length = 0;"), {
        fileName: "scene-lights-clear.ts",
    });
    assert.match(cpp, /\w+_scene\.lights\.clear\(\);/);
    assert.throws(
        () =>
            compileIrSource(source("    scene.lights.length = 1;"), {
                fileName: "scene-lights-truncate.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "Reached scene light list assignment supports clearing to zero.",
    );
});

test("a slot of an engine object is tested where its type, narrowed by a store, names it present", () => {
    const tested = (statements: string, test: string) =>
        compileIrSource(
            engineProgram(
                `    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createDirectionalLight([0, -1, 0], 1);
    ${statements}
    const answer = ${test};
    console.log(answer === undefined ? "none" : String(answer));`,
                {
                    imports: [
                        "addToScene",
                        "createArcRotateCamera",
                        "createDirectionalLight",
                        "createPcfDirectionalShadowGenerator",
                        "removeFromScene",
                    ],
                },
            ),
            { fileName: "engine-slot.ts" },
        ).cpp;
    const removed =
        "scene.camera = camera; removeFromScene(scene, scene.camera);";
    for (const [statements, test, slot] of [
        [removed, "scene.camera === null", "camera"],
        [removed, "scene.camera !== null", "camera"],
        [removed, "scene.camera == null", "camera"],
        [removed, "scene.camera?.alpha", "camera"],
        [removed, "(scene.camera ?? camera).alpha", "camera"],
        [`${removed} const gone = scene.camera;`, "gone === null", "gone"],
        [
            "addToScene(scene, light); light.shadowGenerator = createPcfDirectionalShadowGenerator(engine, light);",
            "light.shadowGenerator == null",
            "shadow_generator",
        ],
    ] as const)
        assert.match(
            tested(statements, test),
            new RegExp(`truthy_engine\\([^;]*${slot}\\)`),
            test,
        );
    assert.doesNotMatch(
        tested(removed, "scene.camera === undefined"),
        /truthy_engine/,
    );
});

test("a scene keeps the clear colour object only where the program can tell it from its colour", () => {
    const stores = (body: string) => {
        const { cpp } = compileIrSource(
            engineProgram(`    ${body}`, {
                imports: ["createRenderTask", "createRenderTarget"],
            }),
            { fileName: "scene-clear-color-store.ts" },
        );
        return [...cpp.matchAll(/\.clear_color = ([\w:]+)/g)].map(
            ([, kept]) => kept,
        );
    };
    const color = "const color = { r: 0, g: 0, b: 0, a: 1 };";
    const click = (body: string) =>
        `window.addEventListener("click", () => { ${body} });`;
    const [copied, literal, held] = [
        "bbl::Color4",
        "bbl::ClearColor",
        "bbl::ir::clear_color",
    ];
    for (const [body, kept] of [
        ["scene.clearColor = { r: 0.2, g: 0, b: 0, a: 1 };", [copied]],
        [`${color} scene.clearColor = color;`, [copied]],
        // Changed right before its store, each time.
        [
            `${color} ${click("color.r = Math.random(); color.g = 1; scene.clearColor = color;")}`,
            [copied],
        ],
        [
            `${color} scene.clearColor = color; ${click("color.r = Math.random();")}`,
            [held],
        ],
        [
            `${color} ${click("color.r = Math.random(); if (color.r > 0.5) scene.clearColor = color;")}`,
            [held],
        ],
        [
            `${color} const same = color; scene.clearColor = color; ${click("same.r = Math.random();")}`,
            [held],
        ],
        [
            "scene.clearColor = { r: 0.2, g: 0, b: 0, a: 1 }; console.log(scene.clearColor.r);",
            [literal],
        ],
        [
            `${color} scene.clearColor = color; console.log(scene.clearColor === color);`,
            [held],
        ],
    ] as const)
        assert.deepEqual(stores(body), kept, body);
});

test("refuses a write to a scene's meshes or lights, which its operations alone change", () => {
    for (const [write, name] of [
        ["scene.meshes.push(box);", "meshes"],
        ["scene.meshes.length = 0;", "meshes"],
        ["scene.meshes[0] = box;", "meshes"],
        [
            "const held = scene.meshes; held.sort((a, b) => a.renderOrder! - b.renderOrder!);",
            "meshes",
        ],
        ["scene.lights.splice(0, 1);", "lights"],
        ["const held = scene.lights; held.length = 0;", "lights"],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(
                    engineProgram(
                        `    const box = createBox(engine, 1);\n    ${write}`,
                        { imports: ["createBox"] },
                    ),
                    { fileName: "scene-list-write.ts" },
                ),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail ===
                    `A write to scene.${name}, which addToScene and removeFromScene alone change, is not spelled.`,
            write,
        );
});

test("adds a light pushed to a scene's lights as addToScene does, refusing a push whose length is read", () => {
    const source = (push: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createDirectionalLight([-1, -2, -1], 1);
${push}
    addToScene(scene, createSphere(engine));`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createDirectionalLight",
                    "createSphere",
                ],
            },
        );
    const { cpp } = compileIrSource(source("    scene.lights.push(light);"), {
        fileName: "scene-light-push.ts",
    });
    assert.match(cpp, /bbl::add_to_scene\(\w+_scene, \w+_light\)/);
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "    const count = scene.lights.push(light);\n    console.log(count);",
                ),
                { fileName: "scene-light-push-length.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            /a push to a scene's lights whose length is read/.test(
                error.message,
            ),
    );
});

test("an option the run leaves undefined takes the pin's default", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const camera = createGeospatialCamera({ planetRadius: 10 });
    scene.camera = camera;
    const fog = enableVolumetricFog(scene, engine, { density: 0.1 });
    interface Options { size?: number; flat?: boolean; milliseconds?: number }
    const points = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }];
    const make = (o: Options): void => {
        addToScene(scene, createPolyhedron(engine, { type: 1, sizeX: o.milliseconds, size: o.size, flat: o.flat }));
        addToScene(scene, createExtrudeShape(engine, { shape: points, path: points, scale: o.size }));
        enableVolumetricFogFarField(fog, { maxOpacity: o.size });
        attachGeospatialControls(camera, canvas, scene, { doubleTapAnimationDurationMs: o.milliseconds });
    };
    const list: Options[] = [{}, { size: 2, flat: false, milliseconds: 3 }];
    for (const o of list) make(o);`,
            {
                imports: [
                    "addToScene",
                    "attachGeospatialControls",
                    "createExtrudeShape",
                    "createGeospatialCamera",
                    "createPolyhedron",
                    "enableVolumetricFog",
                    "enableVolumetricFogFarField",
                ],
            },
        ),
        { fileName: "undefined-options.ts" },
    );
    assert.doesNotMatch(cpp, /present_optional\(/);
    const given = (absent: string, coerce: string) =>
        String.raw`\[&\]\(const bbl::ir::Value& (\w+)\) \{ return bbl::ir::is_nullish\(\1\) \? ${absent} : ${coerce}\(\1\); \}`;
    const number = (absent: string) =>
        new RegExp(given(absent, "bbl::ir::to_number"));
    // `sizeX ?? size ?? 1` and `flat ?? true` of createPolyhedronData.
    assert.match(cpp, number(String.raw`polyhedron_size\.value_or\(1\.0\)`));
    assert.match(cpp, new RegExp(given("true", "bbl::ir::truthy")));
    // The extrusion's scale and the far field's opacity.
    assert.match(cpp, number(String.raw`1\.0`));
    buildIrNative(
        t,
        "ir-engine-native/undefined-options",
        cpp,
        manifest.features,
    );
});

test("a custom post-process task refuses an option its native pass lacks", () => {
    const task = (options: string) =>
        compileIrSource(
            engineProgram(
                `    const target = (samples: number) => createRenderTarget({ format: "rgba8unorm", samples, size: { width: 64, height: 64 } });
    addTask(scene, createCustomPostProcessTask({ sourceTexture: target(1), targetTexture: target(1), fragmentWGSL: "fn applyPostProcess(color: vec4f, uv: vec2f) -> vec4f { return color; }", ${options} }, engine, scene));`,
                {
                    imports: [
                        "addTask",
                        "createCustomPostProcessTask",
                        "createRenderTarget",
                    ],
                },
            ),
            { fileName: "custom-post-process.ts" },
        );
    assert.throws(
        () => task("resolveTexture: target(1)"),
        /createCustomPostProcessTask option 'resolveTexture' requires a native post-process resolve attachment/,
    );
    task("resolveTexture: null");
});

test("a material's plugins read as undefined only where it has none", (t) => {
    const { cpp, manifest } = compileIrSource(
        `
import { addToScene, createBox, createEngine, createPbrMaterial, createSceneContext, registerScene, startEngine, type MaterialPlugin } from "@babylonjs/lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    const half: MaterialPlugin = { name: "half", getCustomCode: (stage) => (stage === "fragment" ? { CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: "color=color*0.5;" } : null) };
    const gains = { gain: 0.5 };
    const gain: MaterialPlugin = {
        name: "gain",
        getUniforms: () => ({ ubo: [{ name: "gain", type: "f32" }] }),
        writeUbo: (data, offsets) => { data[offsets.get("gain")! / 4] = gains.gain; },
        getCustomCode: (stage) => (stage === "fragment" ? { CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: "color=color*material.gain;" } : null),
    };
    const material = createPbrMaterial({ plugins: [half] });
    material.plugins = [...(material.plugins ?? []), gain];
    const box = createBox(engine);
    box.material = material;
    addToScene(scene, box);
    console.log(material.plugins?.length);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "plugin-reads.ts" },
    );
    // The append attaches its plugin, the first of the list it builds, to the material's own.
    assert.match(
        cpp,
        /set_material_plugin_signature\([^;]*\); bbl::ir::add_material_plugin_writer\([^;]*, bbl::ir::element\(plugin_list, 0\.0\)\);/,
    );
    assert.equal(cpp.match(/bbl::ir::material_plugins_value\(/g)?.length, 1);
    buildIrNative(t, "ir-engine-native/plugin-reads", cpp, manifest.features, {
        flags: HEADLESS_REALM_FLAGS,
    });
});

test("a plugin appended to a material keeps what its earlier plugins bound, in the pin's order", (t) => {
    const program = (creation: string, priority = "") =>
        compileIrSource(
            `
import { addToScene, createBox, createEngine, createPbrMaterial, createSceneContext, createStandardMaterial, createTexture2DFromPixels, enableMaterialPlugins, registerScene, startEngine, type MaterialPlugin, type Texture2D } from "@babylonjs/lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    const texel = (red: number): Texture2D => createTexture2DFromPixels(engine, new Uint8Array([red, 128, 255, 255]), 1, 1);
    const tiles = { base: texel(200), detail: texel(100) };
    const base: MaterialPlugin = {
        name: "base",
        getSamplers: () => [{ texture: "baseT", sampler: "baseS" }],
        getCustomCode: (stage) => (stage === "fragment" ? { CUSTOM_FRAGMENT_UPDATE_ALPHA: "baseColor = baseColor * textureSample(baseT, baseS, vec2<f32>(0.5)).rgb;" } : null),
        bindTextures: (out) => { out.push({ texture: tiles.base }); },
        getActiveTextures: (out) => { out.push(tiles.base); },
    };
    const detail: MaterialPlugin = {
        name: "detail",${priority}
        getSamplers: () => [{ texture: "detailT", sampler: "detailS" }],
        getCustomCode: (stage) => (stage === "fragment" ? { CUSTOM_FRAGMENT_UPDATE_ALPHA: "baseColor = baseColor * textureSample(detailT, detailS, vec2<f32>(0.5)).rgb;" } : null),
        bindTextures: (out) => { out.push({ texture: tiles.detail }); },
        getActiveTextures: (out) => { out.push(tiles.detail); },
    };
    ${creation}
    material.plugins = [...(material.plugins ?? []), detail];
    const box = createBox(engine);
    box.material = material;
    addToScene(scene, box);
    enableMaterialPlugins(scene);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
            { fileName: "plugin-append.ts" },
        );
    const appended = (cpp: string) =>
        [
            ...cpp.matchAll(
                /set_material_plugin_signature\([^;]*; bbl::ir::add_material_plugin_bound_textures\([^;]*\{\{"detailT", "detailS"\}\}(, \d+)?\);/g,
            ),
        ].map(([, before]) => before);
    const names = (plugins?: readonly { readonly name: string }[]) =>
        plugins?.map(({ name }) => name);
    for (const [family, creation] of [
        ["pbr", "const material = createPbrMaterial({ plugins: [base] });"],
        [
            "standard",
            "const material = createStandardMaterial();\n    material.plugins = [base];",
        ],
    ] as const) {
        const { cpp, manifest } = program(creation);
        // The material's own list, then the one appended to it.
        assert.equal(cpp.match(/bbl::set_material_plugins\(/g)?.length, 1);
        assert.deepEqual(appended(cpp), [undefined]);
        // Both plugins compose the material's shader.
        assert.deepEqual(
            names(
                family === "pbr"
                    ? manifest.scenePbrMaterials[0]?.plugins
                    : manifest.standardMaterialPlugins.at(-1),
            ),
            ["base", "detail"],
        );
        buildIrNative(
            t,
            `ir-engine-native/plugin-append-${family}`,
            cpp,
            manifest.features,
            { flags: HEADLESS_REALM_FLAGS },
        );
        // A plugin of an earlier priority binds ahead of the material's own.
        assert.deepEqual(
            appended(program(creation, "\n        priority: 10,").cpp),
            [", 0"],
        );
    }
});

test("plugin WGSL folded with the canvas size and the camera fov is checked against the run's", (t) => {
    const compile = (cameraStores: string) =>
        compileIrSource(
            `
import { addToScene, createBox, createEngine, createFreeCamera, createPbrMaterial, createSceneContext, registerScene, startEngine, type MaterialPlugin, type PbrMaterialProps } from "@babylonjs/lite";
function install(material: PbrMaterialProps, values: readonly number[]): void {
    const parts: string[] = [];
    for (const value of values) parts.push(value.toFixed(4));
    const text = parts.join(",");
    const plugin: MaterialPlugin = {
        name: "sized",
        getCustomCode: (stage) => (stage === "fragment" ? { CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: \`color=color*vec3f(\${text});\` } : null),
    };
    material.plugins = [...(material.plugins ?? []), plugin];
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    const camera = createFreeCamera({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 0 });
    ${cameraStores}
    scene.camera = camera;
    const material = createPbrMaterial({});
    install(material, [canvas.width, canvas.height, camera.fov]);
    const box = createBox(engine);
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
            { fileName: "sized-plugin.ts", width: 800, height: 400 },
        );
    const { cpp, manifest } = compile("camera.fov = 0.5;");
    assert.match(
        JSON.stringify(manifest.scenePbrMaterials),
        /vec3f\(800\.0000,400\.0000,0\.5000\)/,
    );
    for (const value of ["800\\.0", "400\\.0", "0\\.5"])
        assert.match(
            cpp,
            new RegExp(`bbl::ir::folded_read<0>\\([^;]*?, ${value}\\)`),
        );
    assert.match(
        cpp,
        /bbl::ir::check_folded_reads<0>\(\); bbl::set_material_plugin_signature\(/,
    );
    buildIrNative(t, "ir-engine-native/sized-plugin", cpp, manifest.features, {
        flags: HEADLESS_REALM_FLAGS,
    });
    // A fov the program stores twice is not one value.
    assert.match(
        compile("camera.fov = 0.5; camera.fov = 0.6;").cpp,
        /Runtime-generated MaterialPlugin WGSL is not supported natively/,
    );
});

test("an engine record read whole is the record's own object, or a frozen copy of its numbers", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const light = createHemisphericLight([0, 1, 0], 1);
    addToScene(scene, light);
    const spot = createSpotLight([0, 5, 0], [0, -1, 0], 1, 2, 1);
    addToScene(scene, spot);
    const cookie = enableLightCookie(scene, spot, { texture: createSolidTexture2D(engine, 1, 1, 1, 1), position: [0, 5, 0], right: [1, 0, 0], up: [0, 0, 1] });
    const move = (to: { x: number }): void => { to.x = 3; };
    const target = camera.target;
    move(target);
    const processing = scene.imageProcessing;
    processing.exposure = 2;
    const ground = light.groundColor;
    const tint = cookie.color;
    console.log(ground[1], tint[0]);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createHemisphericLight",
                    "createSolidTexture2D",
                    "createSpotLight",
                    "enableLightCookie",
                ],
            },
        ),
        { fileName: "record-views.ts" },
    );
    assert.match(cpp, /bbl::ir::camera_target_value\(\w+, [^;]*\)/);
    assert.match(cpp, /bbl::ir::image_processing_value\(/);
    assert.match(
        cpp,
        /bbl::ir::record_numbers\(\{static_cast<double>\([^;]*ground_color\.r\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::record_numbers\(\{static_cast<double>\([^;]*light_cookies[^;]*\.color\.x\)/,
    );
    buildIrNative(t, "ir-engine-native/record-views", cpp, manifest.features);
});

test("spells a colour's and a camera target's lanes at run time where generation does not know them", () => {
    const source = (color: string) =>
        `import { addToScene, startEngine, createEngine, createSceneContext, createArcRotateCamera, createBox, createStandardMaterial, registerScene } from "babylon-lite";

const TARGET = { x: 1, y: 2, z: 0 };

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    TARGET.z = 3;
    scene.camera = createArcRotateCamera(0, 1, 5, TARGET);
    const paint = (color: ${color}): void => {
        const box = createBox(engine, 1);
        const material = createStandardMaterial();
        material.diffuseColor = color;
        box.material = material;
        addToScene(scene, box);
    };
    paint([0.1, 0.2, 0.3]);
    for (let i = 0; i < 3; i++) {
        const box = createBox(engine, 1);
        const material = createStandardMaterial();
        material.diffuseColor = [i / 2, 0.4, 0.5];
        box.material = material;
        addToScene(scene, box);
    }
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("[number, number, number]"), {
        fileName: "runtime-lanes.ts",
    });
    // An object's fields by name, a tuple's by element, a literal's elements.
    assert.match(
        cpp,
        /bbl::create_arc_rotate_camera\(\w+, 0\.0, 1\.0, 5\.0, bbl::Vec3d\{\w+\.ref\("TARGET"\)->f0_x, /,
    );
    assert.match(
        cpp,
        /bbl::js::Array<double>\{(l\d+_color)->f0_0, \1->f1_1, \1->f2_2\}/,
    );
    assert.match(cpp, /bbl::js::Array<double>\{\(\w+ \/ 2\.0\), 0\.4, 0\.5\}/);
    // An array whose type proves no lanes.
    assert.throws(
        () =>
            compileIrSource(source("number[]"), {
                fileName: "runtime-lanes-array.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "diffuseColor takes a list of 3 numbers: one generation knows, an array literal, or a tuple.",
    );
});

test("runs a page without an engine as a realm program on the window's document", () => {
    const result = compileIrSource(
        `const panel = document.createElement("div");
panel.textContent = "ready";
document.body.append(panel);
`,
        { fileName: "page-no-engine.ts" },
    );
    const { cpp } = result;
    // A window application, no scene registered.
    assert.match(cpp, /return bbl::pal::run_window_application\(/);
    assert.ok(cpp.includes("bbl::ir::start_entry(&bbl_program::entry);"), cpp);
    assert.ok(!cpp.includes("bbl_register_scene"), cpp);
    assert.ok(!cpp.includes("stored_engine"), cpp);
    assert.ok(
        cpp.includes(
            'bbl::ui_create_element(bbl::pal::window_document_engine(), "div")',
        ),
        cpp,
    );
    for (const feature of [
        "platform:workers",
        "platform:window",
        "ui:rml",
    ] as const)
        assert.ok(result.manifest.features.includes(feature), feature);
});

test("finds a realm program's engine canvas", () => {
    const realm = (
        lookup: string,
    ) => `import { createEngine, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    ${lookup}
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    // A bare canvas query selects the host's own canvas.
    const { cpp } = compileIrSource(
        realm(
            `const canvas = document.querySelector("canvas") as HTMLCanvasElement; const engine = await createEngine(canvas);`,
        ),
        { fileName: "realm-bare-canvas.ts" },
    );
    assert.match(
        cpp,
        /ui_primary_canvas\(bbl::pal::window_document_engine\(\), "renderCanvas"\)/,
    );
    assert.throws(
        () =>
            compileIrSource(
                realm(
                    `const canvas = document.getElementById("a") as HTMLCanvasElement; const engine = await createEngine(canvas); await createEngine(document.getElementById("b") as HTMLCanvasElement);`,
                ),
                { fileName: "realm-two-canvases.ts" },
            ),
        /Multiple implicit engine canvases/,
    );
});

test("constructs out of run order through the run-time consequences", () => {
    const program = (body: string) => `import {
    addToScene, createArcRotateCamera, createDirectionalLight, createEngine, createSceneContext,
    createSphere, createStandardMaterial, registerScene, startEngine,
} from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
function ball(engine: EngineContext, scene: SceneContext): void {
    addToScene(scene, createSphere(engine));
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createDirectionalLight([0, -1, 0]));
    ${body}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    // A sphere and its material in a loop, and one in a function called
    // twice: each creation site a runtime profile, its store recorded on it.
    const { cpp } = compileIrSource(
        program(`for (let i = 0; i < 3; i++) {
        const sphere = createSphere(engine);
        const material = createStandardMaterial();
        sphere.material = material;
        addToScene(scene, sphere);
    }
    ball(engine, scene);
    ball(engine, scene);`),
        { fileName: "runtime-constructions.ts" },
    );
    assert.equal(cpp.match(/begin_scene_mesh_profile\(/g)?.length, 2, cpp);
    // A light counts in the scene's lights, which run order settles: a
    // counted loop is walked once per iteration, the loop kept; a loop
    // whose count only the run knows reaches its light once, a dynamic
    // light of the scene.
    const counted = compileIrSource(
        program(`for (let i = 0; i < 2; i++)
        addToScene(scene, createDirectionalLight([0, -1, 0]));`),
        { fileName: "runtime-light.ts" },
    );
    assert.match(counted.cpp, /for \(/);
    assert.equal(counted.manifest.dynamicSceneLights, false);
    const uncounted = compileIrSource(
        program(`while (Math.random() < 0.5)
        addToScene(scene, createDirectionalLight([0, -1, 0]));`),
        { fileName: "runtime-light.ts" },
    );
    assert.equal(uncounted.manifest.dynamicSceneLights, true);
});

test("reads a template literal of values generation knows as the string it joins", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
const BASE = "https://example.com/";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    addToScene(scene, await loadGltf(engine, \`\${BASE}model\${2}.glb\`));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "template-url.ts" },
    );
    assert.match(cpp, /model2\.glb/);
});

test("reaches nothing of a function no run of the program reaches", () => {
    const { manifest } = compileIrSource(
        `import { addToScene, createEngine, createHemisphericLight, createSceneContext, registerScene, startEngine } from "babylon-lite";
import type { SceneContext } from "babylon-lite";
export function unused(scene: SceneContext): void {
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "unused-helper.ts" },
    );
    assert.ok(!manifest.features.includes("light:hemispheric"));
});

test("walks a try block without a handler in run order, then its finalizer", () => {
    const { manifest } = compileIrSource(
        engineProgram(
            `    try {
        addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    } finally {
        addToScene(scene, createHemisphericLight([0, -1, 0], 0.5));
    }`,
            { imports: ["addToScene", "createHemisphericLight"] },
        ),
        { fileName: "try-finally.ts" },
    );
    assert.ok(manifest.features.includes("light:hemispheric"));
});

test("splits a material helper per call site where a setter takes one call's result, and refuses one its record shares", () => {
    const source = (inHelper: string, outside: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = (color: [number, number, number]) => {
        const result = createPbrMaterial({});
        result.baseColorFactor = [...color, 1];
        ${inHelper}
        return result;
    };
    const white = material([0.65, 0.65, 0.65]);
    const glow = material([0, 0, 0]);
    ${outside}
    const plain = createBox(engine);
    plain.material = white;
    addToScene(scene, plain);
    const lit = createBox(engine);
    lit.material = glow;
    addToScene(scene, lit);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createPbrMaterial",
                    "setPbrEmissive",
                    "setPbrUnlit",
                ],
            },
        );
    // One creation per call site, each call inlined:
    // the setter stamps the third material alone.
    const emissive = (inHelper: string, outside: string) =>
        compileIrSource(source(inHelper, outside), {
            fileName: "per-call-site.ts",
        }).manifest.scenePbrMaterials?.map(
            (record) => record.hasEmissiveColor === true,
        );
    assert.deepEqual(emissive("", "setPbrEmissive(glow, [0.8, 0.28, 0.08]);"), [
        false,
        true,
    ]);
    // Every material of the creation takes it: one record, no split.
    assert.deepEqual(
        emissive("setPbrEmissive(result, [0.8, 0.28, 0.08]);", ""),
        [true],
    );
    // Conditional setPbrEmissive on a shared profile clones a non-emissive
    // variant so both emissive and plain materials compose cleanly.
    assert.deepEqual(
        emissive(
            "",
            `for (const red of [0, 1, 2]) {
        const made = material([red, 0, 0]);
        if (red === 2) setPbrEmissive(made, [0.8, 0.28, 0.08]);
    }`,
        ),
        [false, false, true, false],
    );
    // Any other setter on one of a shared profile's materials still refuses.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "",
                    `for (const red of [0, 1, 2]) {
        const made = material([red, 0, 0]);
        if (red === 2) setPbrUnlit(made);
    }`,
                ),
                { fileName: "shared-profile.ts" },
            ),
        /setPbrUnlit on one of the PBR materials a creation at run time makes is not reached yet/,
    );
});

test("spells a metallic reflectance colour's lanes the run gives as a colour", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createSolidTexture2D, registerScene, setPbrMetallicReflectance, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const texture = createSolidTexture2D(engine, 1, 1, 1, 1);
    const red = Math.pow(255 / 255, 2.2);
    const blue = Math.pow(250 / 255, 2.2) * Math.random();
    const mat = createPbrMaterial({});
    setPbrMetallicReflectance(mat, { color: [red, 0.9, blue], texture });
    const box = createBox(engine, 1);
    box.material = mat;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "runtime-reflectance-color.ts" },
    );
    // Each lane converted from the form it is held in, a float.
    assert.match(
        cpp,
        /bbl::set_pbr_metallic_reflectance\([^;]*bbl::Color3\{static_cast<float>\(l\d+_red\), static_cast<float>\(0\.9\), static_cast<float>\(l\d+_blue\)\}/,
    );
    buildIrNative(
        t,
        "ir-engine-native/reflectance-color",
        cpp,
        manifest.features,
    );
});

test("binds a vector set's receiver that runs code once, before the lane's writes", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const meshes = [createBox(engine, 1), createBox(engine, 1)];
    for (const mesh of meshes) addToScene(scene, mesh);
    let at = 0;
    meshes[at++].scaling.set(-1, at, 1);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "receiver-once.ts" },
    );
    // One read of the element, its index stepped once, before the operand
    // that reads the index: the store and the dirty mark take the mesh.
    assert.match(
        cpp,
        /const auto (t\d+) = [^\n]*l\d+_meshes[^\n]*;\s*bbl::handle_at\([^;]*, \1\)\.scaling = bbl::Vec3\{-1\.0f, static_cast<float>\([^;]*at[^;]*\), 1\.0f\};\s*bbl::node_trs_written\(\w+, \1\);/,
    );
    buildIrNative(t, "ir-engine-native/receiver-once", cpp, manifest.features);
});

test("splits a material helper per call site where a setter in it takes what each call passes", () => {
    const { manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const metallic = await loadTexture2D(engine, "https://example.com/m.png");
    const reflectance = await loadTexture2D(engine, "https://example.com/r.png");
    function makeMat(opts: { texture?: Texture2D; reflectanceTexture?: Texture2D; useOnly?: boolean }) {
        const mat = createPbrMaterial({});
        setPbrMetallicReflectance(mat, {
            color: [1, 0.96, 0.96],
            texture: opts.texture,
            reflectanceTexture: opts.reflectanceTexture,
            useOnlyMetallicFromTexture: opts.useOnly,
        });
        return mat;
    }
    const materials = [
        makeMat({ texture: metallic }),
        makeMat({ reflectanceTexture: reflectance }),
        makeMat({ texture: metallic, reflectanceTexture: reflectance, useOnly: true }),
    ];
    for (const material of materials) {
        const box = createBox(engine);
        box.material = material;
        addToScene(scene, box);
    }`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createPbrMaterial",
                    "loadTexture2D",
                    "setPbrMetallicReflectance",
                    "type Texture2D",
                ],
            },
        ),
        { fileName: "per-call-setter.ts" },
    );
    // One record per call, each with the maps its call passed; an option
    // a call leaves out of its literal is undefined there.
    assert.deepEqual(
        manifest.scenePbrMaterials?.map((record) => [
            record.metallicReflectance?.hasMetallicTexture,
            record.metallicReflectance?.hasReflectanceTexture,
            record.metallicReflectance?.useOnlyMetallicFromTexture,
        ]),
        [
            [true, false, undefined],
            [false, true, undefined],
            [true, true, true],
        ],
    );
});

test("stores a material on a mesh made at run time in a loop of a function followed per call", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
function tinted(color: [number, number, number]) {
    const material = createStandardMaterial();
    material.diffuseColor = color;
    return material;
}
function row(engine: EngineContext, scene: SceneContext, color: [number, number, number]): void {
    const count = Math.floor(Math.random() * 3) + 1;
    for (let i = 0; i < count; i++) {
        const box = createBox(engine);
        if (i % 2 === 0) box.material = tinted(color);
        else box.material = createStandardMaterial();
        addToScene(scene, box);
    }
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
row(engine, scene, [1, 0, 0]);
row(engine, scene, [0, 1, 0]);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "runtime-mesh-material-paths.ts" },
    );
    // The box each iteration makes draws through its creation's profile,
    // whatever path it runs on; so does the material stored on it.
    assert.match(cpp, /begin_scene_mesh_profile/);
    assert.match(cpp, /bbl::set_mesh_material\(/);
});

test("walks a function called in run order and out of it out of run order at every call", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
function tinted(color: [number, number, number]) {
    const material = createStandardMaterial();
    material.diffuseColor = color;
    return material;
}
function row(engine: EngineContext, scene: SceneContext, color: [number, number, number]): void {
    const count = Math.floor(Math.random() * 3) + 1;
    for (let i = 0; i < count; i++) {
        const box = createBox(engine);
        box.material = tinted(color);
        addToScene(scene, box);
    }
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
row(engine, scene, [1, 0, 0]);
const colors: [number, number, number][] = [[0, 1, 0], [0, 0, 1]];
const picked = colors.filter(() => Math.random() > 0.5);
for (const color of picked) row(engine, scene, color);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "mixed-run-order.ts" },
    );
    // `row`'s material reads its parameter (a walk per call), but the loop
    // over a run-time list calls it out of run order: every call reaches
    // it out of order, its box and material through their profiles.
    assert.match(cpp, /begin_scene_mesh_profile/);
    assert.match(cpp, /bbl::set_mesh_material\(/);
});

test("rotates a scene's environment, refused with a visible textured skybox either side of it", () => {
    const source = (
        load: string,
        after: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, loadEnvironment, registerScene, setEnvironmentRotation, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    ${load}
    setEnvironmentRotation(scene, 1.9);
    ${after}
    addToScene(scene, createBox(engine, 1));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source(
            'await loadEnvironment(scene, "https://example.com/studio.env", { skipSkybox: true, skipGround: true });',
            "",
        ),
        { fileName: "environment-rotation.ts" },
    );
    assert.match(cpp, /\.environment\.rotation_y = 1\.9f?/);
    assert.throws(
        () =>
            compileIrSource(
                source(
                    'await loadEnvironment(scene, "https://example.com/studio.env", { skyboxUrl: "https://example.com/studio.env", skipGround: true });',
                    "",
                ),
                { fileName: "rotation-after-skybox.ts" },
            ),
        /setEnvironmentRotation is currently lowered without a textured environment skybox/,
    );
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "",
                    'await loadEnvironment(scene, "https://example.com/studio.env", { skyboxUrl: "https://example.com/studio.env", skipGround: true });',
                ),
                { fileName: "skybox-after-rotation.ts" },
            ),
        /Loading a visible environment skybox after setEnvironmentRotation/,
    );
});

test("clones a scene node whichever node it is at run time, its lanes set whole", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, cloneTransformNode, createArcRotateCamera, createBox, createEngine, createSceneContext, createSphere, createTransformNode, registerScene, startEngine } from "babylon-lite";
import type { Mesh, SceneNode } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const holder = createTransformNode("holder", 0, 1, 0, 0, 0, 0, 1, 1, 1, 1);
const nodes: SceneNode[] = [createBox(engine, 1), createSphere(engine)];
for (const node of nodes) {
    addToScene(scene, node as Mesh);
    const clone = cloneTransformNode(node);
    clone.position.set(2, 0, 0);
    clone.scaling.set(0.5, 0.5, 0.5);
    clone.position.y = clone.position.x + 1;
    clone.position.z += 0.25;
    clone.parent = holder;
    holder.children.push(clone);
    addToScene(scene, clone);
}
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "clone-scene-node.ts" },
    );
    assert.match(cpp, /bbl::clone_scene_node\(/);
    assert.match(cpp, /bbl::set_scene_node_position\(/);
    assert.match(cpp, /bbl::set_scene_node_scaling\(/);
    // A lane's component read, whole or under a compound store, through its
    // generated getter.
    assert.match(
        cpp,
        /bbl::set_scene_node_position_component\([^;]*, 1u, [^;]*bbl::scene_node_position\([^;]*\)\.x/,
    );
    assert.match(
        cpp,
        /bbl::set_scene_node_position_component\([^;]*, 2u, [^;]*static_cast<double>\(bbl::scene_node_position\([^;]*\)\.z\) \+ /,
    );
    // The clone, a scene node only the run knows the kind of, hangs under
    // the holder and joins its children as the node it is.
    assert.match(cpp, /bbl::set_scene_node_parent\(/);
    assert.match(
        cpp,
        /std::visit\(\[&\]\(const auto& pushed\) \{[^\n]*bbl::push_transform_node_child\(/,
    );
    assert.ok(manifest.features.includes("scene:node-transforms"));
});

test("adds a clone or a transform node to a scene out of run order, as a mesh is", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, cloneTransformNode, createArcRotateCamera, createBox, createEngine, createSceneContext, createTransformNode, onBeforeRender, registerScene, removeFromScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box = createBox(engine, 1);
addToScene(scene, box);
const clone = cloneTransformNode(box);
clone.position.set(0, 2, 0);
const holder = createTransformNode("holder", 0, 0, 0, 0, 0, 0, 1, 1, 1, 1);
let frame = 0;
onBeforeRender(scene, () => {
    if (++frame === 10) {
        removeFromScene(scene, box);
        addToScene(scene, clone);
        addToScene(scene, holder);
    }
});
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "clone-added-later.ts" },
    );
    // A scene node handle holds no light: adding it records nothing per call.
    assert.equal(cpp.match(/bbl::add_to_scene\(/g)?.length, 3, cpp);
});

test("follows a class constructor at its one new in run order, its instance's fields read by its methods", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createBox, createEngine, createFreeCamera, createSceneContext, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, FreeCamera, Mesh, SceneContext } from "babylon-lite";
class Rig {
    private readonly camera: FreeCamera;
    private readonly box: Mesh;
    private frame = 0;
    constructor(engine: EngineContext, scene: SceneContext) {
        this.camera = createFreeCamera({ x: 0, y: 1, z: -5 }, { x: 0, y: 0, z: 0 });
        this.camera.nearPlane = 0.1;
        scene.camera = this.camera;
        this.box = createBox(engine, 1);
        addToScene(scene, this.box);
    }
    step(): void {
        this.frame++;
        this.box.position.set(0, Math.sin(this.frame / 30), 0);
    }
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const rig = new Rig(engine, scene);
onBeforeRender(scene, () => rig.step());
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "class-rig.ts" },
    );
    // The camera, a factory without a runtime profile, is made in run order
    // in the constructor; the method run each frame reads the instance's box.
    assert.equal(cpp.match(/bbl::create_free_camera\(/g)?.length, 1, cpp);
    assert.match(cpp, /\.near_plane = 0\.1;/);
    assert.equal(cpp.match(/bbl::create_box\(/g)?.length, 1, cpp);
    assert.match(cpp, /\.position = bbl::Vec3d\{0\.0, /);
});

test("reparents a container's root or a scene node the run finds under a transform node, a moved root's later write refused", () => {
    const source = (
        after: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createTransformNode, loadGltf, registerScene, setParent, startEngine } from "babylon-lite";
import type { SceneNode } from "babylon-lite";
function findNode(root: SceneNode, name: string): SceneNode | undefined {
    if (root.name === name) return root;
    for (const child of root.children) {
        const hit = findNode(child, name);
        if (hit) return hit;
    }
    return undefined;
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const first = await loadGltf(engine, "https://example.com/model.gltf");
const second = await loadGltf(engine, "https://example.com/model.gltf");
const firstRoot = first.entities[0] as SceneNode;
const secondRoot = second.entities[0] as SceneNode;
setParent(firstRoot, createTransformNode("parent"));
secondRoot.position.set(1, 2, 3);
${after}
addToScene(scene, first);
addToScene(scene, second);
await registerScene(scene);
await startEngine(engine);
`;
    const options = {
        fileName: "reparent.ts",
        readAssetBytes: () =>
            new TextEncoder().encode(
                JSON.stringify({
                    asset: { version: "2.0" },
                    scenes: [{ nodes: [0] }],
                    nodes: [{ name: "root", children: [1] }, { name: "inner" }],
                }),
            ),
    };
    // The second load's root is its own: its write stays.
    const { cpp } = compileIrSource(
        source(
            `setParent(findNode(secondRoot, "inner")!, createTransformNode("puller"));`,
        ),
        options,
    );
    assert.match(
        cpp,
        /std::visit\(\[&\]\(const auto& node\) \{ using Node = std::decay_t<decltype\(node\)>; if constexpr \(std::is_same_v<Node, bbl::AssetHandle>\) bbl::set_asset_root_parent\(/,
    );
    // A write through the moved root, or through any root once a node the
    // run picks moved, follows a stale hierarchy.
    for (const after of [
        "firstRoot.position.set(0, 1, 0);",
        `setParent(findNode(secondRoot, "inner")!, createTransformNode("puller"));
secondRoot.position.x = 2;`,
    ])
        assert.throws(
            () => compileIrSource(source(after), options),
            /Writing an imported root after setParent is not lowered/,
        );
});

test("knows a literal a for...of iterates, its loop local taking each element", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
export const ITEMS: { x: number; size: number }[] = [
    { x: -2, size: 1 },
    { x: 0, size: 0.5 },
    { x: 2, size: 0.75 },
];
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
addToScene(scene, createBox(engine, ITEMS.length));
for (const item of ITEMS) {
    const box = createBox(engine, item.size);
    box.position.set(item.x, 0, 0);
    addToScene(scene, box);
}
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "loop-literal.ts" },
    );
    // Iterating the list leaves it as it is: its length is generation's.
    assert.match(
        cpp,
        /bbl::create_box\(\w+, bbl::BoxOptions\{3\.0f, 3\.0f, 3\.0f\}\)/,
    );
});

test("clones a mesh into a mesh of its own, its name and material stored on it", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, cloneTransformNode, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box = createBox(engine, 1);
addToScene(scene, box);
const material = createStandardMaterial();
material.diffuseColor = [1, 0, 0];
const copy = cloneTransformNode(box) as Mesh;
copy.name = "copy";
copy.material = material;
copy.position.set(2, 0, 0);
addToScene(scene, copy);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "clone-mesh.ts" },
    );
    // The clone viewed as a Mesh is held as one (`unitedSceneNode`), its scene
    // mesh its own (`recordMeshClone`).
    assert.match(cpp, /bbl::ir::Binding<bbl::MeshHandle> \w+_copy;/);
    assert.match(cpp, /bbl::set_mesh_material\(\w+, \w+_copy\.ref\("copy"\), /);
    assert.match(cpp, /\.name = std::string\("copy"\);/);
});

test("reads a node vector alias in place through a record field, beside a pure helper", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createSphere, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
function rotate(x: number, y: number, z: number, w: number, v: { x: number; y: number; z: number }) {
    return { x: v.x * w + x, y: v.y + y, z: v.z + z };
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const entries: { mesh: Mesh; marker: Mesh }[] = [];
for (let i = 0; i < 2; i++) {
    const mesh = createBox(engine, 1);
    const marker = createSphere(engine);
    addToScene(scene, mesh);
    addToScene(scene, marker);
    entries.push({ mesh, marker });
}
onBeforeRender(scene, () => {
    for (const entry of entries) {
        const p = entry.mesh.position;
        const q = entry.mesh.rotationQuaternion;
        const r = rotate(q.x, q.y, q.z, q.w, { x: 1, y: 0, z: 0 });
        entry.marker.position.set(p.x + r.x, p.y + r.y, p.z + r.z);
    }
});
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "vector-alias.ts" },
    );
    // `p` and `q` are the live vectors of the node read once into a local of
    // its own, read where they are (`inlineEngineAliases`).
    assert.match(cpp, /bbl::node_rotation_quaternion\([^;]*?_node\)\.w[),]/);
    assert.match(cpp, /\w+_node\)\.position\.x[ )]/);
    assert.doesNotMatch(cpp, /\w+_p = /);
});

test("follows a helper attaching thin instances per call, each call's mesh its own", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createSphere, registerScene, setThinInstances, startEngine } from "babylon-lite";
import type { EngineContext, Mesh, SceneContext } from "babylon-lite";
function spread(scene: SceneContext, mesh: Mesh, count: number): number {
    const matrices = new Float32Array(count * 16);
    for (let i = 0; i < count; i++) {
        matrices[i * 16] = 1;
        matrices[i * 16 + 5] = 1;
        matrices[i * 16 + 10] = 1;
        matrices[i * 16 + 12] = i * 2;
        matrices[i * 16 + 15] = 1;
    }
    setThinInstances(mesh, matrices, count);
    addToScene(scene, mesh);
    return count;
}
const engine: EngineContext = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
let total = spread(scene, createBox(engine, 1), 2);
total += spread(scene, createSphere(engine), 3);
console.log(total);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "thin-helper.ts" },
    );
    // A thin-instance operation takes a mesh the reach knows: the helper is
    // walked per call (`THIN_INSTANCE_OPERATIONS`), one spelling for both.
    assert.equal(cpp.match(/bbl::set_thin_instances\(/g)?.length, 1, cpp);
    assert.ok(manifest.features.includes("mesh:thin-instances"));
});

test("splits a helper's effect per name it is called with, and samples a render target through a pooled sampler", () => {
    const { cpp } = compileIrSource(
        `import { addTaskAtStart, createEffectRenderTask, createEffectWrapper, createEngine, createRenderTargetTexture, createSceneContext, getOrCreateSampler, registerScene, startEngine } from "babylon-lite";
const FILL = "@fragment fn effectFragment(input:EffectVertexOutput)->@location(0) vec4<f32>{return vec4<f32>(input.vUV, 0.0, 1.0);}";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const filled = (name: string) => {
    const target = createRenderTargetTexture(engine, { lbl: name, format: "rgba8unorm", samples: 1, size: { width: 4, height: 4 } });
    const effect = createEffectWrapper(engine, { name, fragmentWGSL: FILL });
    addTaskAtStart(scene, createEffectRenderTask({ name, effect, target: target.rt, clear: true }, engine, scene));
    return target;
};
filled("smooth");
const sharp = filled("sharp");
sharp.texture.sampler = getOrCreateSampler(engine, { magFilter: "nearest", minFilter: "nearest" });
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "sampler.ts" },
    );
    // One effect descriptor per name the calls pass (`callSelectors`).
    assert.equal(cpp.match(/bbl::create_effect_wrapper\(/g)?.length, 2, cpp);
    // The pool's sampler, its key's members the descriptor's or the pool's,
    // set on the render target the texture keeps (`renderTextureSamplerCpp`).
    assert.match(
        cpp,
        /bbl::set_render_texture_sampler\(\w+, bbl::StoredTexture\{[^\n]*\.mag_filter = std::string\("nearest"\), \.min_filter = std::string\("nearest"\)/,
    );
});

test("walks a try block with a handler in run order, its handler out of it, and a scene its page canvas guards", () => {
    const source = (
        handler: string,
    ) => `import { addToScene, createEngine, createHemisphericLight, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function scene(canvas: HTMLCanvasElement): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    try {
        addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    } catch (error) {
        ${handler}
    }
    await registerScene(scene);
    await startEngine(engine);
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
if (canvas) {
    void scene(canvas);
}
`;
    const { manifest } = compileIrSource(source("console.error(error);"), {
        fileName: "try-catch.ts",
    });
    assert.ok(manifest.features.includes("light:hemispheric"));
    // A light the handler adds joins the scene's lights only where
    // something threw, which run order does not walk: a dynamic light.
    assert.equal(
        compileIrSource(
            source("addToScene(scene, createHemisphericLight([0, -1, 0], 1));"),
            { fileName: "try-catch-light.ts" },
        ).manifest.dynamicSceneLights,
        true,
    );
});

test("adds a glTF container's entities out of run order where they are its root alone", () => {
    const source = engineProgram(
        `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await loadGltf(engine, "https://example.com/model.glb");
    for (const entity of container.entities) {
        addToScene(scene, entity);
    }`,
        { imports: ["addToScene", "createArcRotateCamera", "loadGltf"] },
    );
    const document = (extensions: object) => () =>
        new TextEncoder().encode(
            JSON.stringify({ asset: { version: "2.0" }, extensions }),
        );
    const { manifest } = compileIrSource(source, {
        fileName: "entities.ts",
        readAssetBytes: document({}),
    });
    assert.ok(manifest.features.includes("loader:gltf"));
    // A punctual light is an entity too, no scene node to add as the root.
    assert.throws(
        () =>
            compileIrSource(source, {
                fileName: "entities.ts",
                readAssetBytes: document({
                    KHR_lights_punctual: { lights: [{ type: "point" }] },
                }),
            }),
        /what the IR runtime does not answer/,
    );
});

test("walks a for-of over an array literal an unchanged field holds once per element", () => {
    const source = (
        extra: string,
    ) => `import { addToScene, createDirectionalLight, createEngine, createHemisphericLight, createSceneContext, registerScene, startEngine } from "babylon-lite";
function buildLighting() {
    const ambient = createHemisphericLight([0, 1, 0], 0.5);
    const sun = createDirectionalLight([0, -1, 0], 1);
    return { lights: [ambient, sun], sun };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const lighting = buildLighting();
    ${extra}
    for (const light of lighting.lights) {
        addToScene(scene, light);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { manifest } = compileIrSource(source(""), {
        fileName: "record-lights.ts",
    });
    for (const feature of ["light:hemispheric", "light:directional"] as const)
        assert.ok(manifest.features.includes(feature), feature);
    // A field a read may change holds no list run order knows: its
    // lights are dynamic.
    assert.equal(
        compileIrSource(
            source(
                "lighting.lights.push(createDirectionalLight([1, 0, 0], 1));",
            ),
            { fileName: "record-lights.ts" },
        ).manifest.dynamicSceneLights,
        true,
    );
});

test("walks a counted loop over an array literal's length once per element", () => {
    const source = (extra: string) =>
        engineProgram(
            `    const tiles = [
        { name: "ambient", light: createHemisphericLight([0, 1, 0], 0.5) },
        { name: "sun", light: createDirectionalLight([0, -1, 0], 1) },
    ];
    ${extra}
    for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i]!;
        console.log(\`light \${tile.name}\`);
        addToScene(scene, tile.light);
    }`,
            {
                imports: [
                    "addToScene",
                    "createDirectionalLight",
                    "createHemisphericLight",
                ],
            },
        );
    const { manifest } = compileIrSource(source(""), {
        fileName: "counted-lights.ts",
    });
    for (const feature of ["light:hemispheric", "light:directional"] as const)
        assert.ok(manifest.features.includes(feature), feature);
    // A list a read may change has no length run order knows: its lights
    // are dynamic.
    assert.equal(
        compileIrSource(
            source(
                'tiles.push({ name: "key", light: createDirectionalLight([1, 0, 0], 1) });',
            ),
            { fileName: "counted-lights.ts" },
        ).manifest.dynamicSceneLights,
        true,
    );
    // A helper called with each list walks its loop once per call, the
    // list passed to a parameter every read of which leaves it as it is.
    const helper = compileIrSource(
        engineProgram(
            `    const low = [{ light: createHemisphericLight([0, 1, 0], 0.5) }];
    const high = [{ light: createDirectionalLight([0, -1, 0], 1) }, { light: createPointLight([0, 2, 0], 1) }];
    const place = (strip: { light: Parameters<typeof addToScene>[1] }[]) => {
        for (let i = 0; i < strip.length; i++) addToScene(scene, strip[i]!.light);
    };
    place(low);
    place(high);`,
            {
                imports: [
                    "addToScene",
                    "createDirectionalLight",
                    "createHemisphericLight",
                    "createPointLight",
                ],
            },
        ),
        { fileName: "placed-lights.ts" },
    );
    for (const feature of [
        "light:hemispheric",
        "light:directional",
        "light:point",
    ] as const)
        assert.ok(helper.manifest.features.includes(feature), feature);
});

test("settles a branch on the engine's sample count", () => {
    const source = (
        options: string,
    ) => `import { addToScene, createDirectionalLight, createEngine, createPointLight, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas${options});
    const scene = createSceneContext(engine);
    const samples = engine.msaaSamples as 1 | 4;
    if (samples > 1) addToScene(scene, createPointLight([0, 2, 0], 1));
    else addToScene(scene, createDirectionalLight([0, -1, 0], 1));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const features = (options: string) =>
        compileIrSource(source(options), { fileName: "samples.ts" }).manifest
            .features;
    assert.ok(features("").includes("light:point"));
    assert.ok(!features("").includes("light:directional"));
    assert.ok(features(", { msaaSamples: 1 }").includes("light:directional"));
    assert.ok(!features(", { msaaSamples: 1 }").includes("light:point"));
});

test("loads a splat cloud with a scene's shader plugin, its lanes and its rows", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadSplat, registerScene, startEngine } from "babylon-lite";
import type { GsShaderFragment } from "babylon-lite";
const plugin: GsShaderFragment = { id: "tint", fragmentSlots: { GS_FRAGMENT_MAIN_END: "finalColor = vec4<f32>(1.0, 0.0, 0.0, 1.0);" } };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const splat = await loadSplat(scene, "https://example.com/cloud.splat", [plugin]);
    splat.position.y = 3;
    const rows = splat.splatsData;
    splat.updateData(rows);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "splat.ts" },
    );
    assert.match(cpp, /bbl::load_splat\(/);
    assert.match(cpp, /splat_meshes.*\.position\.y = static_cast<float>/);
    assert.match(cpp, /bbl::ir::array_buffer_value\(bbl::splat_data\(/);
    assert.match(cpp, /bbl::update_splat_data\(.*bbl::ir::array_buffer_of\(/);
    for (const feature of ["loader:splat", "loader:splat-data"] as const)
        assert.ok(manifest.features.includes(feature), feature);
});

test("builds a ground from a height map, lit by rect area lights parented to a panel", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const ground = await createGroundFromHeightMap(engine, "https://example.com/height.png", { width: 10, height: 10, subdivisions: 8, maxHeight: 2 });
    const material = createPbrMaterial({ baseColorFactor: [1, 1, 1, 1] });
    setPbrGammaAlbedo(material);
    ground.material = material;
    addToScene(scene, ground);
    const panel = createBox(engine, { width: 2, height: 2, depth: 0.01 });
    addToScene(scene, panel);
    const light = createRectAreaLight([0, 0, 0], 2, 2);
    light.name = "panel light";
    light.parent = panel;
    addToScene(scene, light);
    enableRectAreaLights(scene);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createGroundFromHeightMap",
                    "createPbrMaterial",
                    "createRectAreaLight",
                    "enableRectAreaLights",
                    "setPbrGammaAlbedo",
                ],
            },
        ),
        { fileName: "area.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_ground_from_height_map\(.*bbl::GroundOptions\{10(?:\.0)?, 10(?:\.0)?, 8u, .*\}, 0\.0, 2(?:\.0)?, /,
    );
    assert.match(cpp, /bbl::create_rect_area_light\(/);
    assert.match(
        cpp,
        /\(l\d+_engine\.lights, l\d+_light\)\.name = std::string\("panel light"\);/,
    );
    assert.match(cpp, /bbl::set_light_parent\(/);
    assert.match(cpp, /bbl::enable_rect_area_lights\(/);
    assert.match(cpp, /bbl::set_pbr_gamma_albedo\(/);
    for (const feature of [
        "mesh:ground-heightmap",
        "light:rect-area-lighting",
        "light:hierarchy",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
});

test("branch folding sees a bare return in a loop but not a closure's return", () => {
    const { dump } = staged(`import { lengthVec3 } from "babylon-lite";
lengthVec3({ x: 1, y: 0, z: 0 });
function pick(k: number) {
    try {
        for (let i = 0; i < k; i++) if (i === 1) return;
    } finally { console.log(k); }
    return { ready: true };
}
function always(k: number) {
    const read = () => { if (k === 2) return 7; return 0; };
    return { ready: true, n: read() };
}
for (const k of [1, 2]) {
    const p = pick(k);
    if (p?.ready) console.log(11);
    const q = always(k);
    if (q.ready) console.log(12); else console.log(13);
}`);
    assert.match(
        dump,
        /if optional-chain\(property\?\(local\(p#\d+\), ready\)\)/,
    );
    assert.match(dump, /constant\(12\)/);
    assert.doesNotMatch(dump, /constant\(13\)/);
});

test("Vec3 output writes survive aliasing and repeated engine reads", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addVec3ToRef, lengthVec3, scaleVec3ToRef } from "babylon-lite";
function run() {
    const out = { x: 0, y: 0, z: 0 };
    const alias = out;
    addVec3ToRef({ x: 1, y: 2, z: 0 }, { x: 2, y: 2, z: 0 }, alias);
    console.log(lengthVec3(alias), lengthVec3(out));
    scaleVec3ToRef(alias, 2, out);
    console.log(lengthVec3(out));
}
run();`,
        { fileName: "vector-outputs.ts" },
    );
    assert.doesNotMatch(cpp, /length_vec3\(bbl::Vec3d\{0\.0, 0\.0, 0\.0\}/);
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.diagnostic(
            "Native compiler unavailable: checked emitted operands only.",
        );
        return;
    }
    const output = runGeneratedProgram(
        tools,
        "ir-engine-native/vector-outputs",
        cpp,
        {
            flags: [
                ...irRuntimeMacroFlags(manifest.features),
                ...OBSERVE_CONSOLE_FLAGS,
                pinnedVec3HeaderFlag(),
            ],
        },
    );
    assert.equal(output, "5 5\n10\n");
});

test("navigation path endpoints read the coordinates that successful queries wrote", () => {
    const { cpp } = compileIrSource(
        `import { computePath, createNavigationPluginAsync, disposeNavigationPlugin, findClosestPointWithinInto } from "babylon-lite";
async function run() {
    const plugin = await createNavigationPluginAsync();
    const a = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: 0 };
    const extents = { x: 3, y: 4, z: 5 };
    function plan() {
        const start = a, end = b;
        if (!findClosestPointWithinInto(plugin, { x: 1, y: 0, z: 2 }, extents, start) ||
            !findClosestPointWithinInto(plugin, { x: 4, y: 0, z: 6 }, extents, end)) return;
        console.log(computePath(plugin, start, end).length);
    }
    plan();
    disposeNavigationPlugin(plugin);
}
void run();`,
        { fileName: "path-outputs.ts" },
    );
    const call = cpp
        .split("\n")
        .find((line) => line.includes("nav_compute_path("));
    assert.ok(call);
    assert.doesNotMatch(call, /Vec3d\{0\.0, 0\.0, 0\.0\}/);
    for (const axis of ["x", "y", "z"])
        assert.equal(
            [...call.matchAll(new RegExp(`->f\\d+_${axis}\\b`, "g"))].length,
            2,
        );
    assert.match(cpp, /Vec3d\{3\.0, 4\.0, 5\.0\}/);
});

test("runs the pinned Vec3 math: fresh records, numbers, and writes through out", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const box = createBox(engine, 1);
    addToScene(scene, box);
    const out = { x: 0, y: 0, z: 0 };
    let t = 0;
    onBeforeRender(scene, (dt) => {
        t += dt;
        const a = { x: Math.sin(t), y: 1, z: 0 };
        const b = { x: 0, y: Math.cos(t), z: 1 };
        normalizeVec3ToRef(crossVec3(a, b), out);
        lerpVec3ToRef(a, b, 0.5, out);
        const s = addVec3(scaleVec3(normalizeVec3(a), dotVec3(a, b)), out);
        box.position.set(s.x, s.y + lengthVec3(b), s.z);
    });`,
            {
                imports: [
                    "addToScene",
                    "addVec3",
                    "createBox",
                    "crossVec3",
                    "dotVec3",
                    "lerpVec3ToRef",
                    "lengthVec3",
                    "normalizeVec3",
                    "normalizeVec3ToRef",
                    "onBeforeRender",
                    "scaleVec3",
                ],
            },
        ),
        { fileName: "vec3-math.ts" },
    );
    for (const pattern of [
        /bbl::ir::vec3_value\(bbl::upstream::cross_vec3\(/,
        /bbl::ir::Value bbl_normalize_vec3_to_ref\(\s*const bbl::Vec3d& v,\s*const bbl::ir::Value& out,\s*double epsilon = 1e-10\);/,
        /const double len = bbl::js::hypot_js\(\{v\.x, v\.y, v\.z\}\);/,
        /out_vec\.x = \(a\.x \+ \(\(b\.x - a\.x\) \* t\)\);/,
        /bbl::ir::set_vec3\(out, out_vec\.x, out_vec\.y, out_vec\.z\)/,
        /bbl::ir::vec3_value\(bbl::upstream::scale_vec3\(/,
        /bbl::ir::Value\(bbl::upstream::dot_vec3\(/,
        /bbl::ir::Value\(bbl::upstream::length_vec3\(/,
        /bbl::ir::vec3_value\(bbl::upstream::normalize_vec3_object\(/,
        /bbl_normalize_vec3_to_ref\(/,
        /bbl_lerp_vec3_to_ref\(/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("math:vec3"));
});

test("reads a box's data, a fresh object of its streams and counts", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    for (const box of [createBoxData(2), createBoxData()])
        addToScene(scene, createMeshFromData(engine, "box", box.positions, box.normals, box.indices));`,
            { imports: ["addToScene", "createBoxData", "createMeshFromData"] },
        ),
        { fileName: "box-data.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::mesh_data_value\(bbl::create_box_data\(2\.0, 2\.0, 2\.0\)\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::mesh_data_value\(bbl::create_box_data\(1\.0, 1\.0, 1\.0\)\)/,
    );
    assert.ok(manifest.features.includes("mesh:box"));
});

test("attaches morph targets built from a sphere's data and drives their weights each frame", () => {
    const source = (attach: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const data = createSphereData({ segments: 16 });
    const deltas = new Float32Array(data.vertexCount * 3);
    for (let i = 0; i < data.vertexCount; i++) deltas[i * 3 + 1] = data.positions[i * 3 + 1]!;
    const sphere = createSphere(engine, { segments: 16 }) as Mesh & { morphTargets?: unknown };
    const morph = createMorphTargets(engine, [{ positions: deltas, normals: null }], data.vertexCount, [0.5]);
    ${attach}
    (sphere as { material?: unknown }).material = createStandardMaterial();
    addToScene(scene, sphere);
    const weights = new Float32Array([0]);
    onBeforeRender(scene, () => {
        weights[0] = 1;
        setMorphTargetWeights(engine, morph, weights);
    });`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createMorphTargets",
                    "createSphere",
                    "createSphereData",
                    "createStandardMaterial",
                    "onBeforeRender",
                    "setMorphTargetWeights",
                    "type Mesh",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(
        source("sphere.morphTargets = morph;"),
        { fileName: "morph.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::mesh_data_value\(bbl::create_sphere_data\(bbl::SphereOptions\{16/,
    );
    assert.match(
        cpp,
        /bbl::create_morph_targets\(std::vector<bbl::MorphTargetEntry>\{bbl::MorphTargetEntry\{l\d+_deltas, std::vector<float>\{\}\}\}, .*static_cast<float>\(0\.5\)\}\)/,
    );
    assert.match(cpp, /bbl::attach_morph_targets\(/);
    // A mesh typed as an intersection, and stored through a view of
    // another type, is still the engine's mesh.
    assert.match(cpp, /bbl::set_mesh_material\(/);
    assert.doesNotMatch(cpp, /bbl::ir::set\([^;]*"(?:morphTargets|material)"/);
    assert.match(cpp, /bbl::set_morph_target_weights\(.*, l\d+_weights\);/);
    assert.ok(manifest.features.includes("mesh:morph-targets"));
    assert.ok(manifest.sceneMeshes?.some((mesh) => mesh.morphTargets));
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "setTimeout(() => { sphere.morphTargets = morph; }, 0);",
                ),
                { fileName: "late-morph.ts" },
            ),
        /A mesh.s morphTargets attached out of run order/,
    );
});

test("parents meshes in chains over a run-time list, and refuses a parent of another kind", () => {
    const source = (parent: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const meshes: Mesh[] = [];
    for (let i = 0; i < 6; i++) meshes.push(createBox(engine));
    for (let i = 1; i < meshes.length; i++) if (i % 3 !== 0) setParent(meshes[i]!, ${parent});
    setParent(meshes[0]!, null);
    for (const mesh of meshes) addToScene(scene, mesh);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "setParent",
                    "type Mesh",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(source("meshes[i - 1]!"), {
        fileName: "parents.ts",
    });
    assert.match(cpp, /bbl::set_mesh_parent\(.*bbl::ir::/);
    assert.match(cpp, /bbl::set_mesh_parent\([^;]*bbl::MeshHandle\{\}\)/);
    assert.ok(manifest.features.includes("mesh:parenting"));
    assert.throws(
        () =>
            compileIrSource(source("scene.camera"), {
                fileName: "camera-parent.ts",
            }),
        /setParent: a mesh's parent is a mesh, a transform node or null/,
    );
});

test("writes a tracked PBR material's anisotropy intensity each frame, and refuses it untracked", () => {
    const source = (
        tracking: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, onBeforeRender, registerScene, setPbrAnisotropy, startEngine } from "babylon-lite";
import { installPbrTracking } from "babylon-lite/material/tracking/pbr-tracking";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createPbrMaterial({});
    setPbrAnisotropy(material, { isEnabled: true, intensity: 0.5, direction: [1, 0] });
    ${tracking}
    const sphere = createSphere(engine);
    sphere.material = material;
    addToScene(scene, sphere);
    let a = 0;
    onBeforeRender(scene, () => {
        a += 0.01;
        material._anisotropy!.intensity = Math.cos(a);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("installPbrTracking(material);"),
        { fileName: "tracked.ts" },
    );
    assert.match(cpp, /\.anisotropy_intensity = static_cast<float>\(/);
    assert.doesNotMatch(cpp, /installPbrTracking|install_pbr_tracking/);
    assert.ok(manifest.features.includes("material:tracking"));
    assert.throws(
        () => compileIrSource(source(""), { fileName: "untracked.ts" }),
        /without installPbrTracking/,
    );
    // Installed before the layer's setter, tracking does not wrap the layer.
    assert.throws(
        () =>
            compileIrSource(
                source("installPbrTracking(material);").replace(
                    /( {4}setPbrAnisotropy\([^\n]*\n)( {4}installPbrTracking\(material\);\n)/,
                    "$2$1",
                ),
                { fileName: "tracked-early.ts" },
            ),
        /without installPbrTracking after its layer's setter/,
    );
});

test("loads a packaged fetch's bytes as raw glTF data, folding the response away", () => {
    const output = resolve("artifacts/ir-gltf-raw-data");
    mkdirSync(output, { recursive: true });
    copyFileSync(
        resolve("examples/assets/regression/gltf-uv-sets.gltf"),
        resolve(output, "embedded.gltf"),
    );
    writeFileSync(
        resolve(output, "external.gltf"),
        JSON.stringify({
            asset: { version: "2.0" },
            buffers: [{ uri: "external.bin", byteLength: 4 }],
        }),
    );
    const source = (url: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const response = await fetch("${url}", { cache: "no-store" });
    if (!response.ok) throw new Error("The packaged glTF is missing.");
    addToScene(scene, await loadGltf(engine, await response.arrayBuffer()));`,
            { imports: ["addToScene", "createArcRotateCamera", "loadGltf"] },
        );
    const { cpp, manifest } = compileIrSource(source("embedded.gltf"), {
        fileName: resolve(output, "input.ts"),
    });
    assert.deepEqual(
        manifest.assets.map(({ kind }) => kind),
        ["gltf"],
    );
    assert.match(cpp, /bbl::load_gltf\(.*bbl::asset_path\(/);
    assert.doesNotMatch(cpp, /fetch|packaged glTF is missing/);
    // The fetch awaited nothing at run time: the entry's awaits settle.
    assert.doesNotMatch(cpp, /start_realm_engine/);
    assert.throws(
        () =>
            compileIrSource(source("external.gltf"), {
                fileName: resolve(output, "input.ts"),
            }),
        /no base URL to resolve 'external\.bin'/,
    );
});

test("draws an overlay scene into its base's targets, on an engine created as an argument", () => {
    const source = (
        targets: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createHemisphericLight, createOverlayScene, createRenderTarget, createSceneContext, createSphere, registerScene, startEngine, type EngineContext } from "babylon-lite";
async function run(engine: EngineContext): Promise<void> {
    const root = createSceneContext(engine);
    root.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const target = createRenderTarget({ lbl: "overlay-target", format: engine.format, samples: 1, size: engine });
    const overlay = createOverlayScene(root, ${targets});
    overlay.camera = root.camera;
    addToScene(overlay, createHemisphericLight([0, 1, 0], 1));
    addToScene(overlay, createSphere(engine, { diameter: 1 }));
    await registerScene(root);
    await registerScene(overlay);
    await startEngine(engine);
}
// A shared module's export the entry never calls: nothing of it runs.
export async function unused(engine: EngineContext): Promise<void> {
    await run(engine);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    await run(await createEngine(canvas));
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source("{ rt: target }"), {
        fileName: "overlay.ts",
    });
    assert.match(
        cpp,
        /bbl::create_overlay_scene\(\w+, bbl::OverlayTargets\{\w+, bbl::RenderTargetHandle\{\}\}\)/,
    );
    assert.ok(manifest.features.includes("scene:overlay"));
    assert.throws(
        () =>
            compileIrSource(source("{ rt: target, clr: true }"), {
                fileName: "overlay.ts",
            }),
        /Overlay options support only rt and rst, not 'clr'/,
    );
    assert.throws(
        () =>
            compileIrSource(source("{ rst: target }"), {
                fileName: "overlay.ts",
            }),
        /Overlay options require a color target \(rt\)/,
    );
});

test("reads a scene's default render task's targets, and switches GPU task timing whose snapshot nothing reads", () => {
    const source = (
        targets: string,
        timing: string,
    ) => `import { createEngine, createOverlayScene, createSceneContext, registerScene, setRenderTaskGpuTimingEnabled, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const root = createSceneContext(engine);
    ${targets}
    await registerScene(root);
    await registerScene(overlay);
    ${timing}
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const targets =
        "const { rt, rst } = root.defaultRenderTask!.config; const overlay = createOverlayScene(root, { rt, rst });";
    const timing = "await setRenderTaskGpuTimingEnabled(engine, true);";
    const { cpp, manifest } = compileIrSource(source(targets, timing), {
        fileName: "default-task.ts",
    });
    // The task built first; its absent resolve target is none.
    assert.match(
        cpp,
        /\(bbl_ensure_default_render_task\((\w+)\), \1\.state->default_render_task_handle\)/,
    );
    assert.match(cpp, /bbl::render_task_targets\(.*\)\.rt;/);
    assert.match(
        cpp,
        /bbl::ir::unbox_engine_or_none<bbl::RenderTargetHandle>\(/,
    );
    assert.match(
        cpp,
        /bbl::ir::set_render_task_gpu_timing_enabled_value\(bbl::pal::gpu_task_timing_state\(/,
    );
    assert.ok(manifest.features.includes("engine:gpu-task-timing"));
    // Another field of the config is not reached; the resolved snapshot is spelled as a value.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    `${targets} void root.defaultRenderTask!.config.name;`,
                    timing,
                ),
                { fileName: "default-task-name.ts" },
            ),
        /The engine property config of a task is not spelled yet/,
    );
    assert.match(
        compileIrSource(
            source(targets, `const snapshot = ${timing} void snapshot;`),
            { fileName: "default-task-timing.ts" },
        ).cpp,
        /bbl::ir::set_render_task_gpu_timing_enabled_value\(/,
    );
});

test("reads GPU task timing snapshots as the pin's plain objects in an application realm, its scene registered through the default render task the timer brackets", () => {
    const source = (
        timing: string,
    ) => `import { createEngine, createSceneContext, getRenderTaskGpuTimings, registerScene, setRenderTaskGpuTimingEnabled, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    ${timing}
    const timings = getRenderTaskGpuTimings(engine);
    for (const task of timings.tasks) console.log(timings.status, task.name, task.durationMs.toFixed(3));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source("await setRenderTaskGpuTimingEnabled(engine, true);"),
        { fileName: "gpu-timings.ts" },
    );
    assert.match(cpp, /#include <bblite\/ir_gpu_task_timing\.hpp>/);
    assert.match(
        cpp,
        /bbl::ir::render_task_gpu_timings\(bbl::pal::gpu_task_timing_state\(/,
    );
    // Timing reached after the registration still times its scene's tasks.
    assert.match(
        cpp,
        /\[&\]\(auto default_scene\) \{ return bbl_ensure_default_render_task\(default_scene\), bbl::register_scene\(default_scene\); \}/,
    );
    assert.throws(
        () => compileIrSource(source(""), { fileName: "gpu-timings-page.ts" }),
        /getRenderTaskGpuTimings outside an application realm is not reached/,
    );
});

test("keeps a realm program's canvas dataset writes, read back or not", () => {
    const source = (
        read: string,
    ) => `import { createEngine, createSceneContext, getRenderTaskGpuTimings, onBeforeRender, registerScene, setRenderTaskGpuTimingEnabled, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await registerScene(scene);
    const configure = async (): Promise<void> => {
        await setRenderTaskGpuTimingEnabled(engine, true);
        canvas.dataset.timingOn = String(getRenderTaskGpuTimings(engine).enabled);
        canvas.dataset.ready = "true";
    };
    let started = false;
    onBeforeRender(scene, () => {
        if (started) return;
        started = true;
        void configure().catch(console.error);
    });
    await startEngine(engine);${read}
}
main().catch(console.error);
`;
    // The document's dataset is what a capture settles on, read back or not.
    for (const read of ["", `\n    console.log(canvas.dataset.timingOn);`]) {
        const kept = compileIrSource(source(read), {
            fileName: "realm-dataset.ts",
        }).cpp;
        assert.match(kept, /timing-on|timingOn/);
        assert.match(kept, /ready/);
    }
});

test("runs an async helper awaiting an engine operation from a frame callback and a listener", (t) => {
    // The run-time proof is artifacts/ir-async-listener's variant of
    // regression-overlay-gpu-timing, whose capture waits on the helper's
    // statements after the await.
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, getRenderTaskGpuTimings, onBeforeRender, registerScene, setLightIntensity, createDirectionalLight, addToScene, setRenderTaskGpuTimingEnabled, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const toggle = document.getElementById("timing") as HTMLInputElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const sun = createDirectionalLight([0, -1, 0], 0);
    addToScene(scene, sun);
    await registerScene(scene);
    const configure = async (): Promise<void> => {
        await setRenderTaskGpuTimingEnabled(engine, toggle.checked);
        const timings = getRenderTaskGpuTimings(engine);
        setLightIntensity(sun, timings.enabled ? 1.2 : 0);
        canvas.dataset.ready = "true";
    };
    let started = false;
    onBeforeRender(scene, () => {
        if (started) return;
        started = true;
        void configure().catch(console.error);
    });
    toggle.addEventListener("change", () => {
        void configure().catch(console.error);
    });
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "async-listener.ts" },
    );
    assert.match(cpp, /bbl::ir::set_render_task_gpu_timing_enabled_value\(/);
    assert.match(cpp, /bbl::set_light_intensity\(bbl::handle_at\(/);
    assert.ok(manifest.features.includes("light:parameters"));
    // A realm program runs on the window application's workers.
    buildIrNative(
        t,
        "ir-engine-native/async-listener",
        cpp,
        manifest.features,
        { flags: ["/DBBLITE_WORKERS=1"] },
    );
});

test("hosts an editing gizmo on a utility layer over a scene's targets", () => {
    const source = (
        options: string,
    ) => `import { attachAxisDragGizmoToNode, createAxisDragGizmo, createBox, createEngine, createSceneContext, createUtilityLayer, registerScene, registerUtilityLayer, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const { rt, rst } = scene.defaultRenderTask!.config;
    const cube = createBox(engine, 1);
    await registerScene(scene);
    const layer = createUtilityLayer(scene, { rt, rst });
    const drag = createAxisDragGizmo(engine, layer, ${options});
    attachAxisDragGizmoToNode(drag, cube);
    await registerUtilityLayer(layer);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("{ dragAxis: { x: 1, y: 0, z: 0 }, color: [1, 0, 0] }"),
        { fileName: "gizmo.ts" },
    );
    assert.match(cpp, /bbl::create_utility_layer\(\w+, bbl::OverlayTargets\{/);
    assert.match(
        cpp,
        /bbl::create_axis_drag_gizmo\(\w+, \w+, bbl::Vec3d\{1\.0, 0\.0, 0\.0\}, std::optional<bbl::Vec3d>\{bbl::Vec3d\{1\.0, 0\.0, 0\.0\}\}, std::optional<double>\{\}\)/,
    );
    assert.match(cpp, /bbl::attach_gizmo_to_node\(\w+, \w+, \w+\)/);
    assert.match(cpp, /bbl::register_utility_layer\(\w+, \w+\)/);
    const features = new Set<string>(manifest.features);
    for (const feature of [
        "gizmo:utility-layer",
        "gizmo:axis-drag",
        "mesh:cylinder",
    ])
        assert.ok(features.has(feature), feature);
    // A member only a pointer drag installs refuses by name.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "{ dragAxis: { x: 1, y: 0, z: 0 }, hoverColor: [1, 1, 0] }",
                ),
                { fileName: "gizmo-hover.ts" },
            ),
        /createAxisDragGizmo options support dragAxis, color, thickness/,
    );
});

test("a canvas proxy an object keeps is the program's object where a pointer drag asks for a canvas", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createPositionGizmo, createSceneContext, createUtilityLayer, isGizmoDragging, registerPointerDrag, registerScene, registerUtilityLayer, startEngine } from "babylon-lite";
interface Proxied { readonly canvas: HTMLCanvasElement; emit(type: string): void }
function proxied(canvas: HTMLCanvasElement): Proxied {
    const heard: string[] = [];
    const proxy = {
        get width(): number { return canvas.width; },
        addEventListener(type: string): void { heard.push(type); },
        removeEventListener(type: string): void { heard.splice(heard.indexOf(type), 1); },
    } as unknown as HTMLCanvasElement;
    return { canvas: proxy, emit: (type) => { heard.push(type); } };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const { rt, rst } = scene.defaultRenderTask!.config;
    await registerScene(scene);
    const layer = createUtilityLayer(scene, { rt, rst });
    const gizmo = createPositionGizmo(engine, layer);
    const proxy = proxied(canvas);
    for (const axis of [gizmo.xGizmo, gizmo.yGizmo, gizmo.zGizmo]) {
        axis._disposePointer();
        axis._disposePointer = registerPointerDrag(layer, proxy.canvas, axis.drag);
    }
    if (!isGizmoDragging(proxy.canvas)) proxy.emit("idle");
    await registerUtilityLayer(layer);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "canvas-proxy.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::registered_pointer_dispatcher\(\w+, .*->f0_canvas/,
    );
    assert.match(cpp, /bbl::ir::pointer_dispatcher\(\w+, .*->f0_canvas/);
});

test("parents meshes under a node a bounding-box gizmo binds, and defers the camera to gizmo interaction", () => {
    const source = (
        deferrals: string,
        parent = "root",
    ) => `import { attachBoundingBoxGizmoToNode, attachControl, attachScaleGizmoToNode, createArcRotateCamera, createBoundingBoxGizmo, createBox, createEngine, createScaleGizmo, createSceneContext, createTransformNode, createUtilityLayer, isGizmoDragging, isGizmoInteracting, registerScene, registerUtilityLayer, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const { rt, rst } = scene.defaultRenderTask!.config;
    const camera = createArcRotateCamera(0, 1, 10, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    attachControl(camera, canvas, scene, ${deferrals});
    const root = createTransformNode("root", 0, 1, 0, 0, 0, 0, 1);
    const cube = createBox(engine, 1);
    cube.parent = ${parent};
    await registerScene(scene);
    const layer = createUtilityLayer(scene, { rt, rst });
    attachBoundingBoxGizmoToNode(createBoundingBoxGizmo(engine, layer, { color: [1, 1, 0.4] }), root);
    attachScaleGizmoToNode(createScaleGizmo(engine, layer), cube);
    await registerUtilityLayer(layer);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source(
            "{ shouldHandlePointerDown: () => !isGizmoInteracting(canvas), isExternalDragActive: () => isGizmoDragging(canvas) }",
        ),
        { fileName: "bounding-box.ts" },
    );
    assert.match(
        cpp,
        /bbl::attach_control\(\w+, \w+, \w+, bbl::CameraControlOptions\{\[predicate = bbl::js::make_closure\(.+\)\]\(const bbl::PlatformMouseEvent&\) mutable \{ return static_cast<bool>\(predicate\(\)\); \}, bbl::js::make_closure\(.+\), \{\}\}\)/,
    );
    assert.match(
        cpp,
        /bbl::pointer_drag_state\(bbl::ir::pointer_dispatcher\(\(\*stored_engine\), bbl::ir::Value\(\)\), 2u\)/,
    );
    assert.match(cpp, /bbl::set_mesh_transform_parent\(\w+, \w+, \w+\);/);
    assert.match(
        cpp,
        /bbl::attach_bounding_box_gizmo_to_node\(\w+, bbl::create_bounding_box_gizmo\(\w+, \w+, std::optional<bbl::Vec3d>\{bbl::Vec3d\{1\.0, 1\.0, 0\.4\}\}, std::optional<double>\{\}, std::optional<double>\{\}, std::optional<double>\{\}\), \w+\)/,
    );
    assert.match(
        cpp,
        /bbl::attach_composite_gizmo_to_node\(\w+, bbl::create_scale_gizmo\(\w+, \w+, std::optional<double>\{\}\), \w+\)/,
    );
    const features = new Set<string>(manifest.features);
    for (const feature of [
        "gizmo:bounding-box",
        "gizmo:scale",
        "mesh:polyhedron",
        "mesh:transform-node",
    ])
        assert.ok(features.has(feature), feature);
    // A null parent unlinks.
    assert.match(
        compileIrSource(source("{}", "null"), { fileName: "unparent.ts" }).cpp,
        /bbl::set_mesh_transform_parent\(\w+, \w+, bbl::TransformNodeHandle\{\}\);/,
    );
    // A pointer predicate reading its event takes the record of what it
    // reads; another use of the event, or a member no record carries, refuses.
    assert.match(
        compileIrSource(
            source(
                "{ shouldHandlePointerDown: (event) => event.button === 0 }",
            ),
            { fileName: "deferral-event.ts" },
        ).cpp,
        /bbl::CameraControlOptions\{bbl::ir::native_event_predicate<bbl::PlatformMouseEvent>\(bbl::js::make_closure\(.+\), \[\]\(const bbl::PlatformMouseEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"button"\}\); return bbl::ir::make_object\(shape, \{\(event\.has_mouse_payload\(\) \? bbl::ir::Value\(event\.button\) : bbl::ir::Value\(\)\)\}\); \}\), \{\}, \{\}\}/,
    );
    for (const [deferrals, message] of [
        [
            "{ shouldHandlePointerDown: (event) => event.cancelBubble === false }",
            /attachControl's shouldHandlePointerDown's read of its event's cancelBubble is not spelled yet/,
        ],
        [
            "{ shouldHandlePointerDown: (event) => { event.preventDefault(); return true; } }",
            /attachControl's shouldHandlePointerDown does other than read the members of the event it is called with/,
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(deferrals), {
                    fileName: "deferral-event-refused.ts",
                }),
            message,
            deferrals,
        );
});

test("builds a navmesh, queries it and drives a crowd agent, its answers the program's values", () => {
    const source = (build: string) =>
        engineProgram(
            `    const ground = createBox(engine, 4);
    addToScene(scene, ground);
    const nav = await createNavigationPluginAsync({ locateFile: () => "/recast-navigation.wasm" });
    createNavMesh(nav, [ground], ${build});
    const debug = createDebugNavMeshGeometry(nav);
    addToScene(scene, createMeshFromData(engine, "navDebug", debug.positions, debug.normals, debug.indices));
    const start = { x: -1, y: 2, z: -1 };
    const result = raycast(nav, start, { x: 1, y: 2, z: 1 });
    const end = result.hit && result.hitPoint ? result.hitPoint : { x: 1, y: 2, z: 1 };
    addToScene(scene, createTube(engine, { path: [start, end], radius: 0.02, tessellation: 4 }));
    addToScene(scene, createTube(engine, { path: computePath(nav, start, end), radius: 0.02, tessellation: 4 }));
    const crowd = createNavCrowd(nav, 4, 0.1);
    const agent = addAgent(crowd, getClosestPoint(nav, start), { radius: 0.1, height: 0.2, maxAcceleration: 4, maxSpeed: 1, collisionQueryRange: 0.5, pathOptimizationRange: 0, separationWeight: 1 });
    onBeforeRender(scene, () => {
        const p = getAgentPosition(crowd, agent);
        ground.position.set(p.x, p.y, p.z);
    });`,
            {
                imports: [
                    "addAgent",
                    "addToScene",
                    "computePath",
                    "createBox",
                    "createDebugNavMeshGeometry",
                    "createMeshFromData",
                    "createNavCrowd",
                    "createNavMesh",
                    "createNavigationPluginAsync",
                    "createTube",
                    "getAgentPosition",
                    "getClosestPoint",
                    "onBeforeRender",
                    "raycast",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(
        source("{ cs: 0.2, ch: 0.2, maxObstacles: 0 }"),
        { fileName: "navigation.ts" },
    );
    assert.match(cpp, /bbl::upstream::create_navigation_plugin\(\)/);
    assert.match(
        cpp,
        /bbl::upstream::create_nav_mesh\(\w+, \w+, bbl::ir::engine_handles<bbl::MeshHandle>\(bbl::js::Array<bbl::MeshHandle>\{[^}]+\}\), \[&\] \{ bbl::pal::NavMeshBuildParams parameters\{\}; parameters\.cs = 0\.2; parameters\.ch = 0\.2; parameters\.max_obstacles = 0\.0; return parameters; \}\(\)\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::nav_debug_geometry_value\(bbl::upstream::create_debug_nav_mesh_geometry\(\w+\)\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::nav_raycast_value\(bbl::upstream::nav_raycast\(/,
    );
    assert.match(cpp, /bbl::create_tube\(\w+, std::vector<bbl::Vec3d>\{/);
    assert.match(
        cpp,
        /bbl::create_tube\(\w+, bbl::ir::vec3_list<bbl::Vec3d>\(bbl::ir::vec3_list_value\(bbl::upstream::nav_compute_path\(/,
    );
    assert.match(cpp, /bbl::upstream::create_nav_crowd\(\w+, 4\.0, 0\.1\)/);
    assert.match(
        cpp,
        /bbl::upstream::add_agent\(.+, \[&\] \{ bbl::pal::NavAgentParams parameters\{\}; parameters\.radius = static_cast<float>\(0\.1\);/,
    );
    assert.match(
        cpp,
        /bbl::ir::vec3_value\(bbl::upstream::get_agent_position\(/,
    );
    const features = new Set<string>(manifest.features);
    for (const feature of [
        "navigation:recast",
        "navigation:crowd",
        "mesh:tube",
    ])
        assert.ok(features.has(feature), feature);
    assert.ok(!features.has("navigation:tile-cache"));
    // Off-mesh connections, packed at run time as the wrapper reads them.
    assert.match(
        compileIrSource(
            source(
                "{ cs: 0.2, offMeshConnections: [{ startPosition: { x: -1, y: 0, z: -1 }, endPosition: { x: 1, y: 0, z: 1 }, radius: 0.1, bidirectional: true, area: null }] }",
            ),
            { fileName: "navigation-connections.ts" },
        ).cpp,
        /parameters\.cs = 0\.2; parameters\.off_mesh_connections = bbl::ir::off_mesh_connections<bbl::pal::NavOffMeshConnection>\(/,
    );
    // The tile-cache arm by its gates; a tiled build without obstacles refuses as the pin's.
    const cache = compileIrSource(
        source("{ cs: 0.2, ch: 0.2, tileSize: 32, maxObstacles: 8 }"),
        { fileName: "navigation-cache.ts" },
    );
    assert.ok(cache.manifest.features.includes("navigation:tile-cache"));
    assert.throws(
        () =>
            compileIrSource(
                source("{ cs: 0.2, tileSize: 32, maxObstacles: 0 }"),
                {
                    fileName: "navigation-tiled.ts",
                },
            ),
        /tileSize > 0 and no obstacles builds a tiled navmesh/,
    );
});

test("tests an engine object held as its handle for truthiness, an absent one and a handle naming none falsy", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    addToScene(scene, createBox(engine, 1));
    const first: Mesh | undefined = scene.meshes.find((mesh) => mesh.name === "box") ?? scene.meshes[0];
    if (!first) throw new Error("no mesh");`,
            { imports: ["addToScene", "createBox", "type Mesh"] },
        ),
        { fileName: "handle-truthy.ts" },
    );
    assert.match(
        cpp,
        /if \(!bbl::ir::truthy_optional_engine\(l\d+_first\)\) \{/,
    );
});

test("runs a declared function calling a sibling that captures, the caller carrying the capture", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    const material = createStandardMaterial();
    function addCube(size: number) {
        const cube = createBox(engine, size);
        cube.material = material;
        addToScene(scene, cube);
    }
    function addCubes(count: number) {
        for (let i = 0; i < count; i++) addCube(1 + i);
    }
    addCubes(3);`,
            { imports: ["addToScene", "createBox", "createStandardMaterial"] },
        ),
        { fileName: "sibling-captures.ts" },
    );
    assert.match(cpp, /bbl::create_box\(/);
});

test("runs a frame yield: none before the loop, a frame's continuation after it", () => {
    const source = (
        wait: string,
    ) => `import { createEngine, createSceneContext, invalidateRenderBundles, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    registerScene(createSceneContext(engine));
    await startEngine(engine);
    ${wait}
    invalidateRenderBundles(engine);
}
main().catch(console.error);
`;
    const frame =
        "await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));";
    const { cpp } = compileIrSource(source(frame), { fileName: "frame.ts" });
    // A plain engine program: what follows the yield runs a frame later.
    assert.doesNotMatch(cpp, /start_realm_engine|request_animation_frame/);
    assert.match(
        cpp,
        /bbl::defer_start_continuation\(\w+, \[&\]\(\) \{\n\s+bbl::defer_start_continuation\(\w+, \[&\]\(\) \{\n\s+bbl::invalidate_render_bundles/,
    );
    // A local a continuation declares ends before the next one runs.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    `const scene = createSceneContext(engine); ${frame} registerScene(scene);`,
                ),
                { fileName: "frame-local.ts" },
            ),
        /read past the next frame yield is not spelled yet/,
    );
    // Another wait keeps a window realm, whose capture without a canvas
    // ready gate would precede its first drawn frame.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "await new Promise<void>((resolve) => setTimeout(resolve, 1));",
                ),
                { fileName: "ungated.ts" },
            ),
        /without a canvas ready gate, is not reached yet/,
    );
    // Writing the gate through a canvas parameter defers the capture to it.
    const gated = compileIrSource(
        source(
            "await new Promise<void>((resolve) => setTimeout(resolve, 1)); ready(canvas);",
        ).replace(
            "async function main",
            'function ready(target: HTMLCanvasElement): void {\n    target.dataset.ready = "true";\n}\nasync function main',
        ),
        { fileName: "gated.ts" },
    ).cpp;
    assert.match(
        gated,
        /bbl::pal::window_defer_capture_until_canvas_ready\(\);/,
    );
    // An operation needing an application realm (a Window's mutation
    // observer) makes the program a window application too, captured as the run's environment says: no gate needed.
    const realm = compileIrSource(
        source(
            "await new Promise<void>((resolve) => setTimeout(resolve, 1)); new MutationObserver(() => {}).observe(canvas, { attributes: true });",
        ),
        { fileName: "realm-operation.ts" },
    ).cpp;
    assert.match(realm, /bbl::pal::run_window_application\(/);
    assert.doesNotMatch(realm, /window_defer_capture_until_canvas_ready/);
});

test("settles an entry wrapper the page canvas's presence guards", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
export async function scene(canvas: HTMLCanvasElement): Promise<void> {
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
if (canvas) {
    void scene(canvas);
}
`,
        { fileName: "guarded.ts" },
    );
    // A plain engine program: no window realm keeps the wrapper asynchronous.
    assert.doesNotMatch(cpp, /run_window_application|start_realm_engine/);
    assert.match(cpp, /bbl::create_engine\(/);
});

test("settles async helpers an awaited Promise.all runs in order, an ordered setup input", () => {
    const source = (
        extra: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
import type { AssetContainer, EngineContext } from "babylon-lite";
async function load(engine: EngineContext, url: string): Promise<AssetContainer> {
    return await loadGltf(engine, url);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const [a, b] = await Promise.all([load(engine, "https://example.com/a.gltf"), load(engine, "https://example.com/b.gltf")]);
${extra}
    addToScene(scene, a);
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const document = new TextEncoder().encode(
        JSON.stringify({ asset: { version: "2.0" }, scenes: [{ nodes: [] }] }),
    );
    const compile = (extra: string) =>
        compileIrSource(source(extra), {
            fileName: "all.ts",
            readAssetBytes: () => document,
        }).cpp;
    const cpp = compile("");
    // The helpers run in order to completion: no realm, no promise, each
    // call inlined where it is awaited, its load its own.
    assert.doesNotMatch(cpp, /run_window_application|promise/i);
    assert.equal([...cpp.matchAll(/bbl::load_gltf\(/g)].length, 2, cpp);
    // A helper also called without awaiting it keeps the program
    // asynchronous past it: a window realm, which needs a ready gate.
    assert.throws(
        () => compile('    void load(engine, "https://example.com/c.gltf");'),
        /kept asynchronous past an await the IR does not settle, without a canvas ready gate/,
    );
});

test("reads a loaded container's meshes through getContainerMeshes as its asset's mesh collection", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const kitchen = await loadGltf(engine, "https://example.com/kitchen.gltf");
    const material = createPbrMaterial({ metallicFactor: 0 });
    for (const mesh of getContainerMeshes(kitchen)) {
        mesh.material = material;
    }
    addToScene(scene, kitchen);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPbrMaterial",
                    "getContainerMeshes",
                    "loadGltf",
                ],
            },
        ),
        {
            fileName: "container-meshes.ts",
            readAssetBytes: () =>
                new TextEncoder().encode(
                    JSON.stringify({
                        asset: { version: "2.0" },
                        scenes: [{ nodes: [] }],
                    }),
                ),
        },
    );
    assert.match(cpp, /bbl::ir::asset_container_meshes\(\w+, \w+_kitchen\)/);
    assert.match(cpp, /bbl::set_mesh_material\(\w+, \w+, \w+\);/);
});

test("composes an SSAO task with its enablers", () => {
    const compile = (options: string) =>
        compileIrSource(
            `import { addTask, createArcRotateCamera, createEngine, createGeometryRendererTask, createSceneContext, createSsaoTask, enablePbrSsao, enableSsaoHalfResolution, GeometryTextureType, onBeforeRender, registerScene, resetSsaoTemporal, startEngine, waitForGpuIdle } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const geometry = createGeometryRendererTask({ name: "g", samples: 1, textureDescriptions: [{ type: GeometryTextureType.VIEW_NORMAL }] }, engine, scene);
    const ao = createSsaoTask({ depthTexture: geometry.geometryDepthTexture, normalTexture: geometry.geometryViewNormalTexture!, camera, radius: 0.3, quality: "medium"${options} }, engine, scene);
    const temporal = ao.temporal;
    enableSsaoHalfResolution(ao);
    await enablePbrSsao(scene, ao);
    addTask(scene, geometry);
    addTask(scene, ao);
    let frames = 0;
    onBeforeRender(scene, () => {
        if (++frames === 16) resetSsaoTemporal(temporal);
    });
    await registerScene(scene);
    await startEngine(engine);
    await waitForGpuIdle(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
            { fileName: "ssao.ts" },
        );
    const { cpp, manifest } = compile("");
    assert.match(
        cpp,
        /bbl::upstream::create_ssao_task_0\(\(\*\w+\), bbl::geometry_task_depth_texture\(\w+\), bbl::geometry_task_texture\(\w+, bbl::GeometryTextureType::view_normal\), \w+, std::nullopt, std::nullopt\)/,
    );
    assert.match(cpp, /bbl::enable_ssao_half_resolution\(/);
    assert.match(
        cpp,
        /co_await bbl::ir::awaited\(bbl::ir::promise_void\(bbl::enable_pbr_ssao\(/,
    );
    assert.match(
        cpp,
        /bbl::upstream::reset_ssao_temporal\(bbl::ssao_record\(\(\*stored_engine\), bbl::ir::unbox_engine<bbl::SsaoTemporalRef>\(/,
    );
    assert.match(
        cpp,
        /bbl::pal::submitted_gpu_work\(\(\*\w+\)\.offscreen_run\)/,
    );
    assert.match(cpp, /inline std::uint8_t pbr_plugin_signature_append\(/);
    const [task] = manifest.ssaoTasks;
    assert.equal(task?.normalAttachment, "VIEW_NORMAL");
    assert.equal(task?.halfResolution, true);
    assert.equal(task?.options.radius, 0.3);
    assert.ok(manifest.features.includes("renderer:ssao"));
    assert.equal(
        compile(", temporal: false").manifest.ssaoTasks[0]?.options.temporal,
        false,
    );
    assert.throws(
        () => compile(", temporal: { blend: 1 }"),
        /createSsaoTask temporal\.blend is not a reconstruction option the pin declares/,
    );
});

const SSAO_PRESENT_PROGRAM = (
    key: string,
): string => `import { addTask, buildFrameGraphTask, createArcRotateCamera, createCopyToTextureTask, createEngine, createGeometryRendererTask, createSceneContext, createSsaoTask, getFrameGraph, GeometryTextureType, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const geometry = createGeometryRendererTask({ name: "g", samples: 1, textureDescriptions: [{ type: GeometryTextureType.VIEW_NORMAL }] }, engine, scene);
    const ao = createSsaoTask({ depthTexture: geometry.geometryDepthTexture, camera, radius: 0.6 }, engine, scene);
    const visibility = createCopyToTextureTask({ name: "ao-only", sourceTexture: ao.outputTexture, targetTexture: engine.scRT }, engine, scene);
    visibility.executionEnabled = false;
    addTask(scene, geometry);
    addTask(scene, ao);
    addTask(scene, visibility);
    for (const name of ${key}) {
        const input = document.getElementById(name) as HTMLInputElement;
        input.addEventListener("input", () => {
            ao[name] = Number(input.value);
            visibility.executionEnabled = undefined;
            buildFrameGraphTask(getFrameGraph(scene), ao);
            buildFrameGraphTask(getFrameGraph(scene), visibility);
        });
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("presents an SSAO task's output, its settings stored by a key of several names from a listener", async (t) => {
    const { cpp, manifest } = compileIrSource(
        SSAO_PRESENT_PROGRAM(`["radius", "intensity"] as const`),
        {
            fileName: "ssao-present.ts",
        },
    );
    // The SSAO output a copy task samples; the task's gate, set and cleared.
    assert.match(cpp, /bbl::ssao_output_texture\(/);
    assert.match(cpp, /\.execution_enabled = std::optional<bool>\(false\);/);
    assert.match(cpp, /\.execution_enabled = std::nullopt;/);
    // The key once, each name's setting store selected by it (`SSAO_COMPUTED_KEY_STORE`).
    assert.match(
        cpp,
        /\{ const (?:std::string|auto&) (\w+) = [^;]*; if \(\1 == "radius"\) \{ [^}]*\.ssao\.radius = [^}]*\} if \(\1 == "intensity"\) \{ [^}]*\.ssao\.intensity = /,
    );
    assert.match(cpp, /bbl::build_frame_graph_task\(/);
    assert.ok(manifest.features.includes("frame-graph:task-build"));
    // The task's frame function is composed from its manifest, as the CLI composes it.
    buildIrNative(t, "ir-engine-native/ssao-present", cpp, manifest.features, {
        emit: {
            ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
            ssaoTasks: await Promise.all(
                manifest.ssaoTasks.map(async (task) => ({
                    manifest: task,
                    composed: await composeSsaoTaskManifest(
                        task,
                        manifest.features.includes("camera:orthographic"),
                    ),
                })),
            ),
        },
    });
    // A key of another type refuses.
    assert.throws(
        () =>
            compileIrSource(
                SSAO_PRESENT_PROGRAM(`["radius", "intensity"] as string[]`),
                { fileName: "ssao-present-string.ts" },
            ),
        /A member written by a computed key needs a key of string-literal type\./,
    );
});

const CSG2_PROGRAM = (
    body: string,
): string => `import { addToScene, createArcRotateCamera, createBox, createCsg2FromMesh, createEngine, createHemisphericLight, createMeshesFromCsg2, createSceneContext, createSphere, createStandardMaterial, csg2Subtract, disposeCsg2, initializeCsg2Async, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    await initializeCsg2Async();
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(-1.5, 1.6, 8, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    const crate = createStandardMaterial();
    crate.diffuseColor = [0.8, 0.5, 0.2];
    const grass = createStandardMaterial();
    grass.diffuseColor = [0.2, 0.7, 0.2];
    ${body}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("bakes a CSG2 solid generation plans into scene meshes from data with their slots' materials", (t) => {
    const { cpp, manifest } = compileIrSource(
        CSG2_PROGRAM(`const box = createBox(engine, 2);
    box.material = crate;
    const sphere = createSphere(engine, { diameter: 2.5, segments: 16 });
    const boxCsg = createCsg2FromMesh(box, 0);
    const sphereCsg = createCsg2FromMesh(sphere, 1);
    const result = csg2Subtract(boxCsg, sphereCsg);
    const meshes = createMeshesFromCsg2(engine, result, [crate, grass], "cut");
    disposeCsg2(boxCsg);
    disposeCsg2(sphereCsg);
    disposeCsg2(result);
    for (const mesh of meshes) addToScene(scene, mesh);`),
        { fileName: "csg2.ts" },
    );
    // Each output reads its packaged streams once and takes its slot's material.
    assert.match(cpp, /bbl::read_baked_mesh\(bbl::pal::read_binary_file\(/);
    assert.match(cpp, /bbl::create_mesh_from_data\([^;]*"cut[^"]*"/);
    assert.match(cpp, /\.material = /);
    // No solid reaches the run.
    assert.doesNotMatch(cpp, /createCsg2FromMesh|csg2Subtract|disposeCsg2/);
    assert.ok(manifest.features.includes("mesh:csg2"));
    assert.ok(manifest.sceneMeshes.some((mesh) => mesh.kind === "from-data"));
    buildIrNative(t, "ir-engine-native/csg2", cpp, manifest.features);
    // A moved source, or a solid used after its disposal, refuses.
    assert.throws(
        () =>
            compileIrSource(
                CSG2_PROGRAM(`const box = createBox(engine, 2);
    box.position.x = 1;
    createCsg2FromMesh(box, 0);`),
                { fileName: "csg2-moved.ts" },
            ),
        /createCsg2FromMesh requires an unchanged identity-transform createBox\/createSphere/,
    );
    assert.throws(
        () =>
            compileIrSource(
                CSG2_PROGRAM(`const solid = createCsg2FromMesh(createBox(engine, 2), 0);
    disposeCsg2(solid);
    createMeshesFromCsg2(engine, solid, [crate], "late");`),
                { fileName: "csg2-disposed.ts" },
            ),
        /CSG2 requires a live generation-known solid; this solid is absent or disposed\./,
    );
});

test("bakes one CSG2 solid per row of a loop, selected at run time by the row's operation", (t) => {
    const { cpp, manifest } = compileIrSource(
        CSG2_PROGRAM(`const marker = createStandardMaterial();
    const rows: Array<{ y: number; op: "subtract" | "union"; label: typeof marker }> = [
        { y: -2, op: "subtract", label: marker },
        { y: 2, op: "union", label: crate },
    ];
    for (const row of rows) {
        const box = createBox(engine, 2);
        const sphere = createSphere(engine, { diameter: 2.5, segments: 16 });
        box.material = crate;
        sphere.material = grass;
        const boxCsg = createCsg2FromMesh(box, 0);
        const sphereCsg = createCsg2FromMesh(sphere, 1);
        let resultCsg: ReturnType<typeof csg2Subtract> | undefined;
        let resultMeshes: ReturnType<typeof createMeshesFromCsg2> = [];
        try {
            resultCsg = row.op === "subtract" ? csg2Subtract(boxCsg, sphereCsg) : csg2Add(boxCsg, sphereCsg);
            resultMeshes = createMeshesFromCsg2(engine, resultCsg, [crate, grass], \`csg-\${row.op}\`);
        } finally {
            disposeCsg2(boxCsg);
            disposeCsg2(sphereCsg);
            if (resultCsg) disposeCsg2(resultCsg);
        }
        box.position.y = row.y;
        addToScene(scene, box);
        addToScene(scene, sphere);
        for (const result of resultMeshes) {
            result.position.y = row.y;
            addToScene(scene, result);
        }
        const label = createBox(engine, 0.5);
        label.material = row.label;
        addToScene(scene, label);
    }`).replace(
            "csg2Subtract, disposeCsg2",
            "csg2Add, csg2Subtract, disposeCsg2",
        ),
        { fileName: "csg2-rows.ts" },
    );
    // One bake per row, chosen by the row's operation; no solid reaches the run.
    assert.match(
        cpp,
        /\w+->f\d+_op == std::string_view\("subtract"\) \? bbl::ir::Value\(bbl::ir::engine_array\(/,
    );
    assert.match(cpp, /"csg-subtract/);
    assert.match(cpp, /"csg-union/);
    assert.doesNotMatch(cpp, /resultCsg/);
    assert.equal(
        manifest.sceneMeshes.filter((mesh) => mesh.kind === "from-data")
            .length >= 2,
        true,
    );
    buildIrNative(t, "ir-engine-native/csg2-rows", cpp, manifest.features);
    // A local only generation holds, written at run time, refuses.
    assert.throws(
        () =>
            compileIrSource(
                CSG2_PROGRAM(`let solid = createCsg2FromMesh(createBox(engine, 2), 0);
    if (Math.random() > 2) solid = undefined as unknown as typeof solid;
    createMeshesFromCsg2(engine, solid, [crate], "late");`),
                { fileName: "csg2-written.ts" },
            ),
        /A local only generation holds is written at run time\.|CSG2 requires a live generation-known solid/,
    );
});

const CSG_PROGRAM = (body: string): string =>
    CSG2_PROGRAM(body)
        .replace(
            "createCsg2FromMesh, createEngine, createHemisphericLight, createMeshesFromCsg2,",
            "createCsgFromMesh, createEngine, createHemisphericLight, createMeshFromCsg,",
        )
        .replace(
            "csg2Subtract, disposeCsg2, initializeCsg2Async,",
            "csgIntersect, csgSubtract, csgUnion,",
        )
        .replace("    await initializeCsg2Async();\n", "");

test("bakes one CSG solid per row of a loop through createMeshFromCsg", (t) => {
    const { cpp, manifest } = compileIrSource(
        CSG_PROGRAM(`const rows: Array<{ y: number; op: "subtract" | "intersect" | "union"; label: typeof crate }> = [
        { y: -4, op: "subtract", label: crate },
        { y: 0, op: "intersect", label: grass },
        { y: 4, op: "union", label: crate },
    ];
    for (const row of rows) {
        const box = createBox(engine, 2);
        const sphere = createSphere(engine, { diameter: 2.5, segments: 16 });
        const boxSolid = createCsgFromMesh(box);
        const sphereSolid = createCsgFromMesh(sphere);
        const resultSolid = row.op === "subtract" ? csgSubtract(boxSolid, sphereSolid) : row.op === "intersect" ? csgIntersect(boxSolid, sphereSolid) : csgUnion(boxSolid, sphereSolid);
        const result = createMeshFromCsg(engine, resultSolid, \`csg-\${row.op}\`);
        box.material = crate;
        result.material = row.label;
        result.position.y = row.y;
        addToScene(scene, box);
        addToScene(scene, sphere);
        addToScene(scene, result);
    }`),
        { fileName: "csg-rows.ts" },
    );
    // One bake per row, chosen by the row's operation; no solid reaches the run.
    for (const op of ["subtract", "intersect", "union"])
        assert.match(
            cpp,
            new RegExp(`bbl::create_mesh_from_data\\([^;]*"csg-${op}"`),
        );
    assert.doesNotMatch(cpp, /resultSolid|boxSolid|createCsgFromMesh/);
    assert.ok(manifest.features.includes("mesh:csg"));
    assert.ok(!manifest.features.includes("mesh:csg2"));
    assert.ok(
        manifest.sceneMeshes.filter((mesh) => mesh.kind === "from-data")
            .length >= 3,
    );
    buildIrNative(t, "ir-engine-native/csg-rows", cpp, manifest.features);
    // A moved source refuses.
    assert.throws(
        () =>
            compileIrSource(
                CSG_PROGRAM(`const box = createBox(engine, 2);
    box.position.x = 1;
    addToScene(scene, createMeshFromCsg(engine, createCsgFromMesh(box)));`),
                { fileName: "csg-moved.ts" },
            ),
        /createCsgFromMesh replays the pinned factory that built the mesh's retained CPU geometry/,
    );
});

test("records a PBR baseColorFactor store as a composition state", () => {
    const source = (
        store: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createPbrMaterial();
    ${store}
    const box = createBox(engine);
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const written = compileIrSource(
        source("material.baseColorFactor = [0.6, 0.2, 0.05, 1];"),
        { fileName: "pbr-base-color.ts" },
    ).manifest;
    assert.equal(written.pbrMaterialStates?.length, 1);
    assert.equal(written.pbrMaterialStates[0]?.baseColorFactor, true);
    // Without the store, no state composes a written factor.
    assert.equal(
        compileIrSource(source(""), {
            fileName: "pbr-base-color-none.ts",
        }).manifest.pbrMaterialStates?.some((state) => state.baseColorFactor) ??
            false,
        false,
    );
});

test("passes an engine object to a defaulted parameter of a local closure, or its default", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = (roughness: number): PbrMaterialProps => {
        const result = createPbrMaterial();
        result.roughnessFactor = roughness;
        return result;
    };
    const white = material(0.85);
    const blue = material(0.3);
    const box = (x: number, mat = white): void => {
        const mesh = createBox(engine);
        mesh.position.x = x;
        mesh.material = mat;
        addToScene(scene, mesh);
    };
    box(-1);
    box(1, blue);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createPbrMaterial",
                    "type PbrMaterialProps",
                ],
            },
        ),
        { fileName: "defaulted-material.ts" },
    );
    // The closure called directly: a missing argument takes the default.
    assert.match(cpp, /f\d+_box\([^;]*\(-1\.0\), std::nullopt\)/);
    assert.match(
        cpp,
        /f\d+_box\([^;]*, std::optional<bbl::MaterialHandle>\(l\d+_blue\)\)/,
    );
    assert.match(
        cpp,
        /l\d+_mat_in\.has_value\(\) \? bbl::js::take_temporary\(\*l\d+_mat_in\) : bbl::MaterialHandle\(l\d+_white->ref\("white"\)\)/,
    );
    const built = buildIrNative(
        t,
        "ir-engine-native/defaulted-material",
        cpp,
        manifest.features,
    );
    if (built) {
        const { tools, directory: output } = built;
        // `present`'s two forms take disjoint types: a call either form
        // accepts resolves as it did before the other existed.
        const forms = resolve(output, "present-forms.cpp");
        writeFileSync(
            forms,
            `#include <bblite/ir_runtime.hpp>
using bbl::ir::present;
using bbl::ir::Value;
struct Handle {};
template <typename T>
concept OneArgument = requires(const Value& v) { present<T>(v); };
template <typename T>
concept TwoArguments = requires(const Value& v) { present<T>(v, [](const Value&) { return T{}; }); };
static_assert(OneArgument<double> && OneArgument<bool> && OneArgument<std::string> && OneArgument<bbl::js::BigInt> && OneArgument<Value>);
static_assert(!OneArgument<Handle>);
static_assert(TwoArguments<Handle>);
static_assert(!TwoArguments<double> && !TwoArguments<bool> && !TwoArguments<std::string> && !TwoArguments<bbl::js::BigInt> && !TwoArguments<Value>);
`,
        );
        runNativeFixtureCompiler(tools, [
            "/Zs",
            "/I",
            resolve(output, "upstream/include"),
            forms,
        ]);
    }
});

test("reaches an SSAO task's temporal inputs, its records' settings and a run-time normal choice", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addTask, addToScene, createArcRotateCamera, createBox, createEngine, createGeometryRendererTask, createPbrMaterial, createSceneContext, createSsaoTask, enableGeometryVelocity, enableSsaoHalfResolution, enableSsaoMotionPruning, GeometryTextureType, onBeforeRender, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const status = document.getElementById("status")!;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const white = createPbrMaterial();
    white.baseColorFactor = [0.65, 0.65, 0.65, 1];
    white.metallicFactor = 0;
    white.roughnessFactor = 0.85;
    const box = createBox(engine);
    box.material = white;
    addToScene(scene, box);
    const geometry = createGeometryRendererTask({ name: "g", samples: 1, textureDescriptions: [{ type: GeometryTextureType.VIEW_NORMAL }, { type: GeometryTextureType.LINEAR_VELOCITY, format: "rgba16float" }] }, engine, scene);
    enableGeometryVelocity(geometry, { previousDepth: true });
    const useNormals = Math.random() < 0.5;
    const history = Math.ceil(Math.random() * 8) + 1;
    const ao = createSsaoTask({
        depthTexture: geometry.geometryDepthTexture,
        normalTexture: useNormals ? geometry.geometryViewNormalTexture! : undefined,
        camera,
        temporal: { velocityTexture: geometry.geometryLinearVelocityTexture!, velocityHasPreviousDepth: true, historySamples: history },
    }, engine, scene);
    const temporal = ao.temporal;
    const resolution = enableSsaoHalfResolution(ao);
    const pruning = enableSsaoMotionPruning(ao);
    pruning.enabled = useNormals;
    ao.quality = useNormals ? "high" : "low";
    temporal.enabled = !useNormals;
    temporal.historySamples = history;
    resolution.enabled = true;
    let frames = 0;
    onBeforeRender(scene, () => {
        const flip = ++frames % 2 === 0;
        ao.normalTexture = flip ? geometry.geometryViewNormalTexture! : null;
        ao.enabled = flip;
        status.textContent = \`\${resolution.active ? "half" : "full"} \${ao.normalTexture ? "texture" : "depth"} \${temporal.historySamples}\`;
    });
    addTask(scene, geometry);
    addTask(scene, ao);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "ssao-records.ts" },
    );
    assert.match(
        cpp,
        /bbl::upstream::create_ssao_task_0\(\w+, bbl::geometry_task_depth_texture\([^;]*\), \[\]\(const bbl::ir::Value& texture\) \{ return bbl::ir::is_nullish\(texture\)/,
    );
    assert.match(
        cpp,
        /GeometryTextureType::linear_velocity\), \w+_history\)\);/,
    );
    assert.match(cpp, /bbl::enable_ssao_motion_pruning\(/);
    assert.match(cpp, /bbl::ssao_record\([^;]*\)\.enabled = /);
    assert.match(cpp, /\.ssao\.quality = /);
    assert.match(cpp, /bbl::ssao_record\([^;]*\)\.history_samples = /);
    assert.match(cpp, /bbl::ssao_record\([^;]*\)\.active/);
    assert.match(cpp, /\.ssao\.normal = \[\]\(const bbl::ir::Value& texture\)/);
    assert.match(
        cpp,
        /\[\]\(const std::optional<bbl::RenderTextureRef>& texture\)/,
    );
    const [task] = manifest.ssaoTasks;
    assert.equal(task?.normalAttachment, "VIEW_NORMAL");
    assert.equal(task?.initialNormal, true);
    assert.deepEqual(task?.velocity, {
        attachment: "LINEAR_VELOCITY",
        previousDepth: true,
    });
    assert.equal(task?.motionPruning, true);
    assert.deepEqual([...(task?.live ?? [])].sort(), [
        "normal",
        "pruning",
        "quality",
        "temporal",
    ]);
});

test("knows a mesh material a loop element, a counter or a loaded mesh store chooses", () => {
    const { manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Mesh, StandardMaterialProps } from "babylon-lite";
function unlit(r: number): StandardMaterialProps { const m = createStandardMaterial(); m.diffuseColor = [r, r, r]; return m; }
function bar(engine: EngineContext, material: StandardMaterialProps, x: number): Mesh { const b = createBox(engine, 1); b.position.x = x; b.material = material; return b; }
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const white = unlit(1);
    const cyan = unlit(0.5);
    for (const each of [{ x: 1, material: white }, { x: 2, material: cyan }]) addToScene(scene, bar(engine, each.material, each.x));
    for (let i = 0; i < 3; i++) addToScene(scene, bar(engine, i % 3 === 0 ? cyan : white, i));
    const rows: readonly (readonly [number, "standard" | "pbr"])[] = [[-1, "standard"], [1, "pbr"]];
    for (const [x, family] of rows) {
        const mesh = createBox(engine, 1);
        mesh.position.x = x;
        mesh.material = family === "standard" ? createStandardMaterial() : createPbrMaterial({ metallicFactor: 0 });
        addToScene(scene, mesh);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "material-paths.ts" },
    );
    assert.equal(manifest.sceneMeshes.length, 7);
    assert.equal(
        manifest.sceneMeshes.filter((mesh) => mesh.standardMaterial).length,
        6,
    );
    assert.equal(manifest.scenePbrMaterials.length, 1);
    const loaded = (own: string) =>
        compileIrSource(
            engineProgram(
                `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await loadGltf(engine, "https://example.com/model.glb");
    const groups = new Map<string, Mesh[]>();
    for (const mesh of getContainerMeshes(container)) {
        const key = mesh.name.length > 3 ? "long" : "short";
        let list = groups.get(key);
        if (!list) { list = []; groups.set(key, list); }
        list.push(mesh);
    }
    const material = createStandardMaterial();
    for (const [, meshes] of groups) for (const mesh of meshes) mesh.material = material;
    addToScene(scene, container);${own}`,
                {
                    imports: [
                        "addToScene",
                        "createArcRotateCamera",
                        "createBox",
                        "createStandardMaterial",
                        "getContainerMeshes",
                        "loadGltf",
                        "type Mesh",
                    ],
                },
            ),
            { fileName: "loaded-material.ts" },
        );
    assert.match(loaded("").cpp, /bbl::set_mesh_material\(/);
    assert.throws(
        () => loaded("\n    addToScene(scene, createBox(engine, 1));"),
        /A store the engine reach records, on an object it does not know or where run order settles it/,
    );
});

test("runs a glTF producer at generation and loads the document it built", () => {
    const compile = (call: string) =>
        compileIrSource(
            `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
import type { EngineContext } from "babylon-lite";
function produce(engine: EngineContext) {
    const names: string[] = [];
    for (let i = 0; i < 2; i++) names.push(\`node\${i}\`);
    const gltf = { asset: { version: "2.0" }, nodes: names.map((name) => ({ name })), scenes: [{ nodes: [0, 1] }], scene: 0 };
    return loadGltf(engine, new Blob([JSON.stringify(gltf)], { type: "model/gltf+json" }));
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await ${call};
    addToScene(scene, container);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
            { fileName: "producer.ts" },
        );
    const { cpp, assetPayloads } = compile("produce(engine)");
    assert.doesNotMatch(cpp, /produce/);
    assert.doesNotMatch(cpp, /Blob|JSON/);
    assert.match(cpp, /bbl::load_gltf\w*\(/);
    assert.ok(
        [...assetPayloads.values()].some((payload) =>
            payload.startsWith("data:model/gltf+json;base64,"),
        ),
    );
    assert.throws(
        () => compile("produce(engine, engine)"),
        /'produce' takes the engine its glTF loads into, alone/,
    );
});

test("bakes a skinned mesh a node walk finds into a VAT and plays it through its handle", () => {
    const compile = (extra: string) =>
        compileIrSource(
            `import { addToScene, attachVat, bakeVat, createArcRotateCamera, createBox, createEngine, createSceneContext, loadGltf, onBeforeRender, registerScene, setThinInstances, startEngine } from "babylon-lite";
import type { Mesh, TransformNode, VatHandle } from "babylon-lite";
function findSkinned(node: TransformNode): Mesh | null {
    const m = node as unknown as Mesh;
    if (m.skeleton) return m;
    for (const c of (node.children ?? []) as TransformNode[]) {
        const hit = findSkinned(c);
        if (hit) return hit;
    }
    return null;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await loadGltf(engine, "https://example.com/shark.gltf");
    addToScene(scene, container);
    const mesh = findSkinned(container.entities[0] as TransformNode);
    let handle: VatHandle | null = null;
    if (mesh && container.animationGroups.length > 0) {
        const baked = bakeVat(engine, mesh, container.animationGroups);
        handle = attachVat(engine, mesh, baked, "swimming");
        const swim = baked.clips["swimming"];
        setThinInstances(mesh, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 1);
        if (swim) handle.setInstances(new Float32Array([swim.fromRow, swim.fromRow + swim.frameCount - 1, 0, swim.fps]));
    }
    onBeforeRender(scene, () => {
        handle?.play("swimming", { offset: 3, fps: 0 });
        handle?.update(0.016);
    });
${extra}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
            {
                fileName: "vat.ts",
                readAssetBytes: () =>
                    new TextEncoder().encode(
                        JSON.stringify({
                            asset: { version: "2.0" },
                            scenes: [{ nodes: [] }],
                        }),
                    ),
            },
        );
    const { cpp, manifest } = compile("");
    // The cast holds any scene node: its skeleton and children are the
    // engine's answers, read off whichever node it is.
    assert.match(cpp, /bbl::ir::get\(\w+, "skeleton"/);
    assert.match(cpp, /bbl::ir::scene_node_children_value\(/);
    assert.match(
        cpp,
        /bbl::bake_vat\(\w+, bbl::ir::present_optional\(l\d+_mesh, "vat\.ts:\d+"\), bbl::ir::engine_handles<bbl::AnimationGroupHandle>\(/,
    );
    assert.match(cpp, /bbl::attach_vat\(\w+, [^;]*std::string\("swimming"\)\)/);
    assert.match(cpp, /bbl::ir::vat_clips\(\w+, \w+\)/);
    assert.match(cpp, /bbl::vat_set_instances\(\w+, vat_handle, vat_0\)/);
    // The handle's methods once it is there, the receiver bound first.
    assert.match(
        cpp,
        /if \(!\(bbl::ir::is_nullish\((\w+)\)\)\) \{\s+\{ const auto vat_handle = bbl::ir::unbox_engine<bbl::VatHandle>\(\1, "a vat-handle"\); const auto vat_0 = std::string\("swimming"\); const auto vat_1 = 3\.0; const auto vat_2 = 0\.0; bbl::vat_play\(/,
    );
    assert.match(
        cpp,
        /bbl::vat_update\(\(\*stored_engine\), vat_handle, vat_0\)/,
    );
    for (const feature of [
        "mesh:vat",
        "animation:gltf-groups",
        "mesh:vat-instances",
        "mesh:thin-instances",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    // A mesh the reach does not know takes a pool only where the program
    // makes no mesh of its own.
    assert.throws(
        () => compile("    addToScene(scene, createBox(engine));"),
        /setThinInstances takes a mesh the engine reach knows/,
    );
});

test("stores a processed area-light image as a rect area light's emission", () => {
    const source = (stored: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createRectAreaLight([0, 0, 0], 2, 2);
    const texture = await loadTexture2D(engine, "https://example.com/panel.png", { srgb: false });
    ${stored}
    const material = createStandardMaterial();
    setStandardEmissiveTexture(material, texture);
    addToScene(scene, light);
    enableRectAreaLights(scene);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createRectAreaLight",
                    "createStandardMaterial",
                    "enableRectAreaLights",
                    "loadTexture2D",
                    "processAreaLightTexture",
                    "setStandardEmissiveTexture",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(
        source(
            "light.emissionTexture = await processAreaLightTexture(engine, texture);",
        ),
        { fileName: "area-image.ts" },
    );
    assert.match(
        cpp,
        /bbl::set_rect_area_light_emission\(.*bbl::process_area_light_texture\(/,
    );
    assert.match(cpp, /bbl::set_standard_emissive_file_texture\(/);
    for (const feature of [
        "light:rect-area-emission",
        "material:standard-emissive-file-texture",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    // Held elsewhere, the image is no texture the native side keeps.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "const image = await processAreaLightTexture(engine, texture);\n    light.emissionTexture = image;",
                ),
                { fileName: "area-image.ts" },
            ),
        /A processed area-light image other than stored to a light's emissionTexture is not spelled yet/,
    );
});

test("animates a mesh's property through a group its manager drives, seeking it", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createAnimationManager, createArcRotateCamera, createBox, createEngine, createPropertyAnimationClip, createPropertyAnimationGroup, createSceneContext, goToFrame, registerScene, startAnimationManager, startEngine } from "babylon-lite";
const FRAME_RATE = 30;
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    addToScene(scene, box);
    const manager = createAnimationManager();
    const slide = createPropertyAnimationClip("slide", [
        { path: "position.x", frameRate: FRAME_RATE, keys: [{ frame: 0, value: 2 }, { frame: FRAME_RATE, value: -2 }] },
    ]);
    const group = createPropertyAnimationGroup(manager, box, slide, { fromFrame: 0, toFrame: FRAME_RATE, loop: true });
    goToFrame(group, 15);
    startAnimationManager(manager);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "property-animation.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_property_animation_group\(.*bbl::create_property_animation_clip\("slide"/,
    );
    assert.match(
        cpp,
        /bbl::PropertyAnimationGroupOptions\{\(0(?:\.0)? \/ 30(?:\.0)?\)/,
    );
    assert.match(cpp, /bbl::go_to_frame\(/);
    assert.match(cpp, /bbl::start_animation_manager\(/);
    assert.ok(manifest.features.includes("animation:property"));
    assert.ok(!manifest.features.includes("animation:gltf-groups"));
});

test("blends weighted property groups, seeks, pauses and cross-fades them", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    addToScene(scene, box);
    const manager = createAnimationManager();
    const rightSlide = createPropertyAnimationClip("right", [{ path: "position.x", keys: [{ frame: 0, value: 0 }, { frame: 60, value: 2 }] }]);
    const leftSlide = createPropertyAnimationClip("left", [{ path: "position.x", keys: [{ frame: 0, value: 0 }, { frame: 60, value: -2 }] }]);
    const right = createPropertyAnimationGroup(manager, box, rightSlide, { loop: true });
    const left = createPropertyAnimationGroup(manager, box, leftSlide, { loop: true });
    enablePropertyAnimationBlending(manager);
    setAnimationWeight(right, 0.7);
    setAnimationWeight(left, 0.3);
    right.currentTime = 0.5;
    pauseAnimation(left);
    updateAnimationManager(manager, 0);
    setTimeout(() => {
        crossFadeAnimationGroups(manager, right, left, { durationMs: 500 });
    }, 1000);
    startAnimationManager(manager);`,
            {
                imports: [
                    "addToScene",
                    "createAnimationManager",
                    "createArcRotateCamera",
                    "createBox",
                    "createPropertyAnimationClip",
                    "createPropertyAnimationGroup",
                    "crossFadeAnimationGroups",
                    "enablePropertyAnimationBlending",
                    "pauseAnimation",
                    "setAnimationWeight",
                    "startAnimationManager",
                    "updateAnimationManager",
                ],
            },
        ),
        { fileName: "property-blending.ts" },
    );
    assert.match(cpp, /bbl::enable_property_animation_blending\(/);
    assert.match(cpp, /bbl::set_animation_weight\([^,]+, 0\.7\)/);
    assert.match(cpp, /->current_time = 0\.5/);
    assert.match(cpp, /bbl::pause_animation\([^,)]+\)/);
    assert.match(cpp, /bbl::update_animation_manager\(/);
    assert.match(
        cpp,
        /bbl::cross_fade_animation_groups\(.*from_property.*from_property.*500(?:\.0)?, 1\.0\)/,
    );
    for (const feature of [
        "animation:property-blending",
        "animation:weight-fades",
        "animation:managed-groups",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    assert.ok(!manifest.features.includes("animation:gltf-groups"));
});

test("holds a record of property groups as property groups, read by name and at a run-time key", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createAnimationManager, createArcRotateCamera, createBox, createEngine, createPropertyAnimationClip, createPropertyAnimationGroup, createSceneContext, crossFadeAnimationGroups, enablePropertyAnimationBlending, onBeforeRender, playAnimation, registerScene, setAnimationWeight, startEngine, stopAnimation, updateAnimationManager } from "babylon-lite";
import type { AnimationGroup, AnimationManager } from "babylon-lite";
type State = "rest" | "walk";
class Controller {
    private readonly manager: AnimationManager;
    private readonly groups: Record<State, AnimationGroup>;
    private current: State = "rest";
    constructor(target: { angle: number }) {
        this.manager = createAnimationManager();
        enablePropertyAnimationBlending(this.manager);
        const clip = createPropertyAnimationClip("swing", [{ path: "angle", frameRate: 30, keys: [{ frame: 0, value: 0 }, { frame: 30, value: 1 }] }]);
        this.groups = {
            rest: createPropertyAnimationGroup(this.manager, target, clip, { loop: true }),
            walk: createPropertyAnimationGroup(this.manager, target, clip, { loop: false }),
        };
        stopAnimation(this.groups.walk);
        setAnimationWeight(this.groups.walk, 0);
    }
    fadeTo(state: State): void {
        if (state === this.current) return;
        const from = this.groups[this.current];
        const to = this.groups[state];
        if (!to.loopAnimation) to.currentTime = 0;
        playAnimation(to);
        crossFadeAnimationGroups(this.manager, from, to, { durationMs: 150 });
        this.current = state;
    }
    tick(deltaMs: number): void {
        updateAnimationManager(this.manager, deltaMs);
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine));
    const controller = new Controller({ angle: 0 });
    let frames = 0;
    onBeforeRender(scene, (deltaMs) => {
        frames += 1;
        controller.fadeTo(frames % 60 < 30 ? "walk" : "rest");
        controller.tick(deltaMs);
    });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "property-group-record.ts" },
    );
    // The record is a native struct of groups: a read by name is its
    // field; one at a key its type names, the field the key names.
    assert.doesNotMatch(cpp, /AnimationGroupHandle/);
    assert.match(
        cpp,
        /bbl::PropertyAnimationGroup \w+ = \(self->f\d+_current == "rest" \? bbl::PropertyAnimationGroup\(bbl::ir::present_optional\(self->f\d+_groups->f\d+_rest, /,
    );
    assert.match(
        cpp,
        /bbl::stop_animation\(bbl::ir::present_optional\(self->f\d+_groups->f\d+_walk, /,
    );
    assert.match(cpp, /\w+->loop\b/);
    assert.match(cpp, /\w+->current_time = 0(?:\.0)?;/);
    buildIrNative(
        t,
        "ir-engine-native/property-group-record",
        cpp,
        manifest.features,
    );
});

test("unboxes a property group read off a dynamic record, at a key its type names or a run-time string", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createAnimationManager, createArcRotateCamera, createBox, createEngine, createPropertyAnimationClip, createPropertyAnimationGroup, createSceneContext, crossFadeAnimationGroups, enablePropertyAnimationBlending, onBeforeRender, playAnimation, registerScene, setAnimationWeight, startEngine, stopAnimation, updateAnimationManager } from "babylon-lite";
import type { AnimationGroup, AnimationManager } from "babylon-lite";
type State = "rest" | "walk";
class Controller {
    private readonly manager: AnimationManager;
    private readonly groups: Record<State, AnimationGroup>;
    #current: State = "rest";
    constructor(target: { angle: number }) {
        this.manager = createAnimationManager();
        enablePropertyAnimationBlending(this.manager);
        const clip = createPropertyAnimationClip("swing", [{ path: "angle", frameRate: 30, keys: [{ frame: 0, value: 0 }, { frame: 30, value: 1 }] }]);
        this.groups = {
            rest: createPropertyAnimationGroup(this.manager, target, clip, { loop: true }),
            walk: createPropertyAnimationGroup(this.manager, target, clip, { loop: false }),
        };
        stopAnimation(this.groups.walk);
        setAnimationWeight(this.groups.walk, 0);
    }
    fadeTo(state: State): void {
        if (state === this.#current) return;
        const from = this.groups[this.#current];
        const to = this.groups[state];
        if (!to.loopAnimation) to.currentTime = 0;
        playAnimation(to);
        crossFadeAnimationGroups(this.manager, from, to, { durationMs: 150 });
        this.#current = state;
    }
    restart(name: string): void {
        const named = (this.groups as Record<string, AnimationGroup>)[name];
        playAnimation(named);
        crossFadeAnimationGroups(this.manager, this.groups.rest, named, { durationMs: 150 });
    }
    tick(deltaMs: number): void {
        updateAnimationManager(this.manager, deltaMs);
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine));
    const controller = new Controller({ angle: 0 });
    let frames = 0;
    onBeforeRender(scene, (deltaMs) => {
        frames += 1;
        controller.fadeTo(frames % 60 < 30 ? "walk" : "rest");
        if (frames === 90) controller.restart(String(frames % 2 === 0 ? "rest" : "walk"));
        controller.tick(deltaMs);
    });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "property-group-dynamic-record.ts" },
    );
    // A class with a private member is a dynamic object, as is its record.
    assert.match(
        cpp,
        /Controller_fadeTo\(\[\[maybe_unused\]\] const bbl::ir::Value& self\b/,
    );
    // A read at a key the record's type names is the member read by name:
    // its group unboxed checked where it is read, so the operations take
    // the group itself and its fields stay the group's own.
    assert.match(
        cpp,
        /bbl::PropertyAnimationGroup \w+_to = [^\n]*\(l\d+_state == "rest" \? bbl::PropertyAnimationGroup\(bbl::ir::present_optional\(/,
    );
    assert.match(cpp, /bbl::play_animation\(\w+_to\);/);
    assert.match(
        cpp,
        /from_property\(\w+_from\), bbl::AnimationWeightFadeTarget::from_property\(\w+_to\)/,
    );
    assert.match(cpp, /\w+_to->loop\b/);
    assert.match(cpp, /\w+_to->current_time = 0(?:\.0)?;/);
    // A run-time string may name no member: the local holds the read as a
    // value, which each group operation unboxes checked.
    assert.match(cpp, /bbl::ir::Value \w+_named = bbl::ir::element\(/);
    assert.match(
        cpp,
        /bbl::play_animation\(bbl::ir::unbox_engine<bbl::PropertyAnimationGroup>\(\w+_named, "a property-animation-group"\)\);/,
    );
    assert.match(
        cpp,
        /from_property\(bbl::ir::unbox_engine<bbl::PropertyAnimationGroup>\(\w+_named, "a property-animation-group"\)\), 150(?:\.0)?, 1\.0\)/,
    );
    buildIrNative(
        t,
        "ir-engine-native/property-group-dynamic-record",
        cpp,
        manifest.features,
    );
});

test("bakes and packages a bounded browser texture producer's textures", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import { createFaceMaterialThroughParameter, createTilePair } from "./fixtures/browser-texture/tiles.js";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const tiles = await createTilePair(engine);
    const box = createBox(engine, { size: 1 });
    box.material = createFaceMaterialThroughParameter(engine);
    addToScene(scene, box);
    const floor = createBox(engine, { size: 2 });
    const tile = createStandardMaterial();
    tile.diffuseTexture = tiles.baseColor;
    floor.material = tile;
    addToScene(scene, floor);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: resolve("test/browser-texture-ir.ts") },
    );
    // The record's two textures, the browser's PNGs; the face, its pixels.
    assert.equal(cpp.match(/bbl::load_file_texture\(/g)?.length, 2);
    assert.match(
        cpp,
        /bbl::create_texture_2d_from_pixels\([^;]*bbl::asset_path\("[^"]+\.rgba"\), 2\.0, 2\.0, bbl::PixelsTextureOptions\{/,
    );
    assert.match(cpp, /bbl::set_standard_diffuse_pixels_texture\(/);
    // The producers run at generation only: no canvas of theirs is drawn.
    assert.doesNotMatch(cpp, /ui_canvas|offscreen/i);
    assert.deepEqual(manifest.assets.map((asset) => asset.kind).sort(), [
        "pixels",
        "texture",
        "texture",
    ]);
    assert.ok(
        manifest.adaptations.some(
            (adaptation) =>
                adaptation.id === "browser-produced-textures" &&
                adaptation.sourceSemantics.includes("makeFaceTexture"),
        ),
    );
    buildIrNative(
        t,
        "ir-engine-native/browser-texture-producers",
        cpp,
        manifest.features,
    );
});

test("bakes a browser texture producer only where one run of it stands for every call", (t) => {
    const program = (
        file: string,
        producer: string,
        call: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import { ${producer} } from "./fixtures/browser-texture/${file}.js";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, { size: 1 });
    const material = createStandardMaterial();
    material.diffuseTexture = ${call};
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`;
    const compiled = (file: string, producer: string, call: string) =>
        compileIrSource(program(file, producer, call), {
            fileName: resolve("test/browser-texture-ir.ts"),
        });
    const baked = compiled(
        "import-cache",
        "createUncachedTile",
        "createUncachedTile(engine)",
    );
    assert.deepEqual(
        baked.manifest.assets.map((asset) => asset.kind),
        ["pixels"],
    );
    assert.doesNotMatch(baked.cpp, /ui_canvas|offscreen/i);
    // One writing module state, one reaching another factory, one returning
    // from two arms: each draws its own canvas at run time.
    for (const [file, producer] of [
        ["import-cache", "createImportCachedTile"],
        ["refusals", "createBoxBesideTexture"],
        ["refusals", "createBranchingTile"],
    ] as const) {
        const { cpp, manifest } = compiled(
            file,
            producer,
            `${producer}(engine)`,
        );
        assert.deepEqual(manifest.assets, [], producer);
        assert.match(cpp, /ui_canvas|offscreen/i, producer);
        buildIrNative(
            t,
            `ir-engine-native/browser-texture-${producer}`,
            cpp,
            manifest.features,
        );
    }
    // A readback of a constant drawing packages its pixels.
    assert.deepEqual(
        compiled(
            "readback",
            "paintPatch",
            'paintPatch(engine, "red")',
        ).manifest.assets.map((asset) => asset.kind),
        ["pixels"],
    );
    for (const [file, producer, call, refusal] of [
        [
            "readback",
            "mutablePatch",
            'mutablePatch(engine, "red")',
            /Canvas readback cannot mutate or capture mutable module bindings/,
        ],
        [
            "readback",
            "paintCounts",
            "paintCounts(engine, { a: new Map([[1, 2]]), b: new Map() })",
            /Canvas readback arguments require generation-known data/,
        ],
        [
            "refusals",
            "createCachedTile",
            "createCachedTile(engine)",
            /A diffuse texture the engine reach does not know/,
        ],
        [
            "refusals",
            "loadFetchedTileBesideCanvas",
            "await loadFetchedTileBesideCanvas(engine)",
            /loadTexture2D reached 'tile\.png', which is not a browser object URL/,
        ],
    ] as const)
        assert.throws(() => compiled(file, producer, call), refusal, producer);
});

for (const [name, spelling] of [
    ["effect-csm-receiver", /csm_receiver_texture/],
    ["effect-render-texture", /bbl::set_effect_texture\(/],
    [
        "effect-texture-3d",
        /bbl::PixelsTexture3DOptions\{bbl::TextureFilter::nearest, true, /,
    ],
    ["frame-graph-post-process-only", /bbl::create_post_process_task\(/],
    ["shader-render-texture", /bbl::set_shader_pixels_texture\(/],
    ["solid-texture-storage", /bbl::create_solid_texture\(/],
] as const)
    test(`builds the fixture program ${name}`, (t) => {
        const fileName = resolve(`test/fixtures/${name}.ts`);
        const { cpp, manifest } = compileIrSource(
            readFileSync(fileName, "utf8"),
            { fileName },
        );
        assert.match(cpp, spelling);
        buildIrNative(
            t,
            `ir-engine-native/fixture-${name}`,
            cpp,
            manifest.features,
            {
                emit: {
                    ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                    effects: manifest.effects,
                    shaderPrograms: manifest.customShaderPrograms,
                },
            },
        );
    });

test("stores a material's array again before a mark re-reads it, the array a field of the mark's own this", (t) => {
    const source = (
        mark: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, markMaterialUboDirty, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
const BASE: readonly [number, number, number] = [0.4, 0.75, 1.0];
class Outline {
    private readonly outline: ReturnType<typeof createStandardMaterial>;
    private readonly emissive: [number, number, number];
    // An accessor of another name: the array's lanes are read in place.
    get tint(): readonly number[] {
        return this.emissive;
    }
    constructor(engine: EngineContext, scene: SceneContext) {
        const mat = createStandardMaterial();
        mat.disableLighting = true;
        this.emissive = [...BASE] as [number, number, number];
        mat.emissiveColor = this.emissive;
        this.outline = mat;
        const box = createBox(engine);
        box.material = mat;
        addToScene(scene, box);
    }
    setColor(rgb: readonly [number, number, number]): void {
        this.emissive[0] = rgb[0];
        this.emissive[1] = rgb[1];
        this.emissive[2] = rgb[2];
        ${mark}
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const outline = new Outline(engine, scene);
    let frames = 0;
    onBeforeRender(scene, () => {
        frames += 1;
        outline.setColor(frames % 60 < 30 ? [1, 0.2, 0.2] : [0.4, 0.75, 1.0]);
    });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`;
    const { cpp, manifest } = compileIrSource(
        source("markMaterialUboDirty(this.outline);"),
        { fileName: "material-array-mark.ts" },
    );
    // The colour read again off the array, then the mark.
    assert.match(
        cpp,
        /\.emissive_factor = bbl::Color3\{[^;]*self->f\d+_emissive[^;]*;\s*bbl::mark_material_ubo_dirty\(/,
    );
    buildIrNative(
        t,
        "ir-engine-native/material-array-mark",
        cpp,
        manifest.features,
    );
    // A mark the array is not read at refuses.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "const m = this.outline; void [m].map((each) => markMaterialUboDirty(each));",
                ),
                { fileName: "material-array-mark.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            /markMaterialUboDirty/.test(error.detail ?? ""),
    );
});

test("reads a camera's world matrix and its target's lanes", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    const camera = createArcRotateCamera(0, 1, 5, { x: 1, y: 2, z: 3 });
    scene.camera = camera;
    const box = createBox(engine, 1);
    box.position.x = camera.target.x;
    onBeforeRender(scene, () => {
        const w = camera.worldMatrix;
        box.position.set(w[12]!, w[13]!, w[14]!);
    });
    addToScene(scene, box);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "onBeforeRender",
                ],
            },
        ),
        { fileName: "camera-reads.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::typed_copy\(bbl::upstream::camera_world_matrix\(/,
    );
    assert.match(cpp, /bbl::camera_target\([^;]*\)\.x/);
});

test("sizes a box by a dimension only the run knows", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    addToScene(scene, createBox(engine, Math.random() + 1));`,
            { imports: ["addToScene", "createBox"] },
        ),
        { fileName: "runtime-box.ts" },
    );
    // The run's size, which runs code, bound once for the three extents.
    assert.match(
        cpp,
        /\[&\]\(\) \{ const double (\w+) = \(static_cast<double>\(bbl::js::random_js\(\)\) \+ 1\.0\); return bbl::create_box\([^;]*bbl::BoxOptions\{static_cast<float>\(\1\), static_cast<float>\(\1\), static_cast<float>\(\1\)\}\)/,
    );
});

test("creates a PBR skybox material with its environment intensity and textures made in its props", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const skybox = createBox(engine, 50);
    skybox.material = createPbrMaterial({
        baseColorTexture: createSolidTexture2D(engine, 1, 1, 1),
        environmentIntensity: 1.5,
        directIntensity: 0,
        doubleSided: true,
    });
    setPbrSkybox(skybox.material);
    addToScene(scene, skybox);`,
            {
                imports: [
                    "addToScene",
                    "createBox",
                    "createPbrMaterial",
                    "createSolidTexture2D",
                    "setPbrSkybox",
                ],
            },
        ),
        { fileName: "pbr-skybox.ts" },
    );
    assert.match(cpp, /\.environment_intensity = 1\.5f/);
    assert.match(cpp, /bbl::set_pbr_skybox\(/);
    assert.ok(manifest.features.includes("material:pbr"));
});

test("creates a render target sized by its extents or by the engine's surface", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const samples = engine.msaaSamples as 1 | 4;
    createRenderTarget({ lbl: "surface", format: engine.format, dFormat: "depth24plus-stencil8", samples, size: engine });
    createRenderTarget({ lbl: "fixed", format: "rgba8unorm", samples: 1, size: { width: 64, height: 32 } });`,
            { imports: ["createRenderTarget"] },
        ),
        { fileName: "render-targets.ts" },
    );
    assert.equal(cpp.match(/bbl::create_render_target\(/g)?.length, 2, cpp);
    assert.ok(manifest.features.includes("frame-graph:resources"));
});

test("walks an engine operation that records per call once per call path: each iteration, each call", () => {
    const program = (body: string, helpers = "") => `import {
    addToScene, createArcRotateCamera, createCylinder, createEngine, createHemisphericLight,
    createSceneContext, loadGltf, onBeforeRender, registerScene, startEngine,
} from "babylon-lite";
import type { SceneContext } from "babylon-lite";
function lamp(scene: SceneContext): void {
    addToScene(scene, createHemisphericLight([0, 1, 0], 0.5));
}
${helpers}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    ${body}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    // A factory without a runtime profile in nested counted loops, and a
    // function adding a light called twice in run order.
    const { cpp, manifest } = compileIrSource(
        program(`for (let row = 0; row < 2; row++)
        for (let column = 0; column < 3; column++) {
            const cylinder = createCylinder(engine, { diameter: 1, height: 2 });
            cylinder.position.set(column * 2, 0, row * 2);
            addToScene(scene, cylinder);
        }
    lamp(scene);
    lamp(scene);
    const glow = (intensity: number) => addToScene(scene, createHemisphericLight([0, -1, 0], intensity));
    glow(0.1);
    glow(0.2);`),
        { fileName: "call-paths.ts" },
    );
    assert.ok(manifest.features.includes("mesh:cylinder"));
    assert.equal(cpp.match(/create_cylinder\(/g)?.length, 1, cpp);
    // What generation prepares differs between the iterations.
    assert.throws(
        () =>
            compileIrSource(
                program(`for (let i = 0; i < 2; i++)
        addToScene(scene, await loadGltf(engine, "https://example.com/model" + i + ".glb"));`),
                { fileName: "call-paths.ts" },
            ),
        /spelled differently on them/,
    );
    // A call out of run order walks the function out of run order at
    // every call: its light, reached once at its site, is dynamic.
    assert.equal(
        compileIrSource(
            program(`lamp(scene);
    onBeforeRender(scene, () => lamp(scene));`),
            { fileName: "call-paths.ts" },
        ).manifest.dynamicSceneLights,
        true,
    );
});

test("stores a scene's fixed delta and a camera's target through their shared owners", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.fixedDeltaMs = 16;
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    camera.target = { x: 1, y: 2, z: 3 };
    scene.camera = camera;`,
            { imports: ["createArcRotateCamera"] },
        ),
        { fileName: "scene-stores.ts" },
    );
    const lines = cpp.split("\n").map((line) => line.trim());
    assert.ok(
        lines.some((line) => /^\w+\.fixed_delta_ms = 16\.0;$/.test(line)),
        cpp,
    );
    assert.ok(
        lines.some((line) =>
            /^bbl::ir::store_camera_target\(\w+, \w+, .*1\.0.*2\.0.*3\.0.*\);$/.test(
                line,
            ),
        ),
        cpp,
    );
});

test("reaches an array literal's engine operations in run order, and its elements", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const [sphere, , box] = [createSphere(engine), 0, createBox(engine)];
    sphere.material = createStandardMaterial();
    addToScene(scene, sphere);
    addToScene(scene, box);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createSphere",
                    "createStandardMaterial",
                ],
            },
        ),
        { fileName: "array-operations.ts" },
    );
    // Each construction is definite: walked once, in run order.
    assert.doesNotMatch(cpp, /begin_scene_mesh_profile/);
});

test("reaches loadBabylon and refuses an option it does not take", () => {
    const program = (options: string) =>
        engineProgram(
            `    addToScene(scene, await loadBabylon(engine, "https://example.com/a.babylon"${options}));`,
            { imports: ["addToScene", "loadBabylon"] },
        );
    const { manifest } = compileIrSource(program(", { loadCamera: false }"), {
        fileName: "load-babylon.ts",
    });
    assert.ok(manifest.features.includes("loader:babylon"));
    // A literal `false` reaches no camera parser.
    assert.ok(!manifest.features.includes("camera:free"));
    assert.throws(
        () =>
            compileIrSource(program(", { maxMeshes: 2 }"), {
                fileName: "load-babylon-max.ts",
            }),
        /maxMeshes truncates/,
    );
});

test("writes an ArcRotate camera's limits through the shared native write", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const span = 2;
    setCameraLimits(camera, { upperBetaLimit: 1.5, lowerRadiusLimit: span * 2 }, scene);`,
            { imports: ["createArcRotateCamera", "setCameraLimits"] },
        ),
        { fileName: "camera-limits.ts" },
    );
    // upperBetaLimit is bit 3, lowerRadiusLimit bit 4.
    assert.match(
        cpp,
        /bbl::write_camera_limits\(\w+, \w+, 24u, std::array<std::optional<double>, 6>\{std::nullopt, std::nullopt, std::nullopt, 1\.5, .+, std::nullopt\}\)/,
    );
});

test("settles a helper's const, if and return at generation, its branch's listener gone, and casts a physics ray", () => {
    const source = `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createEngine, createHavokWorld, createPhysicsAggregate, createSceneContext, createSphere, onPhysicsAfterStep, physicsRaycast, PhysicsShapeType, registerScene, startEngine } from "babylon-lite";
function readCaptureFrame(): number | null {
    const params = new URLSearchParams(location.search);
    const frameValue = params.get("captureFrame");
    if (frameValue !== null) {
        const frame = Number(frameValue);
        return Number.isFinite(frame) && frame >= 0 ? Math.round(frame) : 10;
    }
    return null;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    createPhysicsAggregate(world, sphere, PhysicsShapeType.SPHERE, { mass: 1 });
    const captureFrame = readCaptureFrame();
    if (captureFrame !== null) {
        onPhysicsAfterStep(world, () => {
            const hit = physicsRaycast(world, { x: 0, y: 5, z: 0 }, { x: 0, y: -5, z: 0 });
            if (hit.hasHit) sphere.position.set(hit.hitPoint.x, hit.hitPoint.y + captureFrame, hit.hitPoint.z);
        });
    } else {
        canvas.addEventListener("pointerdown", (evt) => {
            const rect = canvas.getBoundingClientRect();
            sphere.position.x = evt.clientX - rect.left;
        });
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "capture-frame.ts",
        search: "?captureFrame=5",
    });
    assert.match(
        cpp,
        /bbl::ir::physics_raycast_value\(bbl::upstream::physics_raycast\([^,]+, bbl::Vec3d\{0\.0, 5\.0, 0\.0\}, bbl::Vec3d\{0\.0, -5\.0, 0\.0\}, 0xffffffffu, 0xffffffffu, false\)\)/,
    );
    assert.doesNotMatch(cpp, /client_x|pointerdown/);
});

test("reaches a Havok world and its primitive aggregates through their owners", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, applyPhysicsImpulse, createArcRotateCamera, createEngine, createHavokWorld, createPhysicsAggregate, createSceneContext, createSphere, onBeforeRender, PhysicsShapeType, registerScene, setPhysicsTimestepMs, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    onBeforeRender(scene, () => {
        canvas.dataset.drawCalls = String(engine.drawCallCount);
    });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    setPhysicsTimestepMs(world, (1000 / 60 / 8) * 6);
    const aggregate = createPhysicsAggregate(world, sphere, PhysicsShapeType.SPHERE, { mass: 1, restitution: 0.75 });
    const point = Math.random() > 0.5 ? [1, 2, 3] : null;
    applyPhysicsImpulse(world, aggregate.body, { x: 0, y: 4, z: 0 }, point ? { x: point[0], y: point[1], z: point[2] } : undefined);
    applyPhysicsImpulse(world, aggregate.body, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "havok-aggregate.ts" },
    );
    for (const pattern of [
        /bbl::upstream::create_havok_world\(\w+, bbl::Vec3d\{0\.0, -9\.8, 0\.0\}\)/,
        /bbl::upstream::create_physics_aggregate\(\w+, \w+, bbl::upstream::PhysicsShapeType::SPHERE, bbl::upstream::PhysicsAggregateOptions\{1\.0, bbl::js::Nullable<double>\{\}, bbl::js::Nullable<double>\{0\.75\}, /,
        /bbl::upstream::set_physics_timestep_ms\(/,
        // A point the run chooses: none where it is nullish, else its lanes.
        /bbl::Vec3d\{0\.0, 4\.0, 0\.0\}, \[\]\(const bbl::ir::Value& point\) -> std::optional<bbl::Vec3d> \{ if \(bbl::ir::is_nullish\(point\)\) return std::nullopt;/,
        /std::optional<bbl::Vec3d>\{bbl::Vec3d\{0\.0, 0\.0, 0\.0\}\}/,
    ])
        assert.match(cpp, pattern);
    // The frame callback's canvas write is erased, and so is its capture.
    assert.doesNotMatch(cpp, /canvas/);
});

test("spells a glTF container's entities, whose scene nodes the engine reads, and refuses an entity held as an engine object where the loader appends lights", () => {
    const source = (
        helper: string,
        use: string,
    ) => `import { addToScene, cloneTransformNode, createArcRotateCamera, createEngine, createSceneContext, createStandardMaterial, loadGltf, loadTexture2D, registerScene, setPbrUnlit, startEngine } from "babylon-lite";
import type { AssetContainer, Mesh, PbrMaterialProps, SceneNode } from "babylon-lite";
function visit(node: unknown, out: Mesh[]): void {
    const n = node as { _gpu?: unknown; children?: unknown[] };
    if (n._gpu) {
        out.push(node as Mesh);
    }
    for (const child of n.children ?? []) {
        visit(child, out);
    }
}
function collectMeshes(container: AssetContainer): Mesh[] {
    const out: Mesh[] = [];
    const stack: unknown[] = [...container.entities];
    while (stack.length > 0) {
        const node = stack.pop() as { _gpu?: unknown; material?: unknown; children?: unknown[] } | undefined;
        if (!node) {
            continue;
        }
        if ("_gpu" in node && "material" in node) {
            ${helper}
        }
        if (node.children?.length) {
            stack.push(...node.children);
        }
    }
    return out;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await loadGltf(engine, "https://example.com/model.gltf");
    const bent = await loadTexture2D(engine, "https://example.com/bent.png");
    (container.entities[0] as SceneNode).position.x = 0.5;
${use}
    addToScene(scene, container);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const document = (lights: boolean) =>
        new TextEncoder().encode(
            JSON.stringify({
                asset: { version: "2.0" },
                scenes: [{ nodes: [0] }],
                nodes: [{ name: "node" }],
                ...(lights
                    ? {
                          extensionsUsed: ["KHR_lights_punctual"],
                          extensions: {
                              KHR_lights_punctual: {
                                  lights: [{ type: "point" }],
                              },
                          },
                      }
                    : {}),
            }),
        );
    const push = "out.push(node as unknown as Mesh);";
    const compile = (use: string, lights = false, helper = push) =>
        compileIrSource(source(helper, use), {
            fileName: "entities.ts",
            readAssetBytes: () => document(lights),
        });
    const refuses = (detail: string, use: string, helper?: string) =>
        assert.throws(
            () => compile(use, false, helper),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    // A recursive visitor's fill: its elements are the container's meshes.
    const filled = `    const meshes: Mesh[] = [];
    for (const entity of container.entities) {
        visit(entity, meshes);
    }
    meshes[0]!.material = createStandardMaterial();`;
    const { cpp, manifest } = compile(filled);
    // The fill is the container's packaged preorder walk, in the loop's place.
    assert.match(
        cpp,
        /\[&\]\(auto _bbl_dst\) \{ for \(const auto _bbl_m : bbl::asset_mesh_walk\(\w+, \w+, 0\)\) _bbl_dst\.push_back\(_bbl_m\); \}\(\w+\);/,
    );
    assert.deepEqual(
        manifest.assets?.find((each) => each.kind === "gltf")?.meshWalks,
        [0],
    );
    assert.match(cpp, /#include <bblite\/ir_engine\.hpp>/);
    assert.match(cpp, /bbl::ir::asset_entities\(/);
    assert.match(
        cpp,
        /bbl::set_scene_node_position_component\([^;]*bbl::ir::unbox_engine<bbl::SceneNodeHandle>\([^;]*, 0u, static_cast<double>\(0\.5\)\)|bbl::set_scene_node_position_component\([^;]*, 0u, /,
    );
    assert.match(
        cpp,
        /bbl::set_mesh_material\(\w+, bbl::ir::unbox_engine<bbl::MeshHandle>\(bbl::ir::native_element\(\w+, 0\.0\), "a mesh"\), /,
    );
    assert.ok(manifest.features.includes("scene:node-transforms"));
    // A helper's fill over each of two containers: a mesh of no one walk,
    // whose clone is a mesh of its own (`recordMeshClone`).
    const cloned =
        compile(`    const other = await loadGltf(engine, "https://example.com/other.gltf");
    const first = (owner: AssetContainer): Mesh => {
        const meshes: Mesh[] = [];
        for (const entity of owner.entities) {
            visit(entity, meshes);
        }
        return meshes[0]!;
    };
    const copy = cloneTransformNode(first(container)) as Mesh;
    copy.name = "copy";
    copy.position.set(1, 0, 0);
    copy.material = createStandardMaterial();
    addToScene(scene, copy);
    const otherCopy = cloneTransformNode(first(other)) as Mesh;
    otherCopy.material = createStandardMaterial();
    addToScene(scene, otherCopy);`);
    assert.match(cloned.cpp, /bbl::clone_scene_node\(/);
    assert.match(cloned.cpp, /bbl::set_mesh_material\(/);
    // A loop over the fill binds one of its meshes; a loaded material's
    // base colour texture is its source's, or undefined where it has none.
    const looped = (store: string) => `    const meshes: Mesh[] = [];
    for (const entity of container.entities) {
        visit(entity, meshes);
    }
    for (const mesh of meshes) {
        const pbr = mesh.material as PbrMaterialProps;
        const standard = createStandardMaterial();
        ${store}
        mesh.material = standard;
    }`;
    const sourced = compile(
        looped(
            "if (pbr.baseColorTexture) { standard.diffuseTexture = pbr.baseColorTexture; }",
        ),
    );
    assert.match(
        sourced.cpp,
        /bbl::ir::truthy_optional_engine\(bbl::ir::unbox_optional_engine<bbl::StoredTexture>\(\(\(bbl::material_texture_present\(\w+, (\w+), bbl::MaterialTextureSlot::base_color\)\) \? bbl::ir::box_engine\(bbl::material_source_texture\(\w+, \1, bbl::MaterialTextureSlot::base_color\)\) : bbl::ir::Value\(\)\), false, "a texture"\)\)/,
    );
    assert.match(
        sourced.cpp,
        /bbl::set_standard_diffuse_texture\(\w+, \w+, bbl::StoredTexture\{bbl::ir::unbox_engine<bbl::StoredTexture>\(/,
    );
    assert.match(sourced.cpp, /bbl::set_mesh_material\(\w+, \w+, \w+\);/);
    assert.ok(
        sourced.manifest.features.includes("material:source-texture-read"),
    );
    // The pin clears the slot for undefined, which the setter does not take.
    refuses(
        "A diffuse texture that may be absent is not reached yet.",
        looped("standard.diffuseTexture = pbr.baseColorTexture;"),
    );
    // A loop over a proven worklist's call: every mesh of the container, so
    // a stamp in its body is the container's, and packaging proves the walk.
    const walked = compile(`    for (const mesh of collectMeshes(container)) {
        const material = mesh.material as PbrMaterialProps;
        material.bentNormalTexture = bent;
        setPbrUnlit(material, [0.5, 0.5, 0.5]);
    }`);
    assert.match(
        walked.cpp,
        /bbl::set_pbr_texture\(\w+, [^;]*, bbl::MaterialTextureSlot::bent_normal, bbl::StoredTexture\{\w+\}\);/,
    );
    assert.equal(walked.manifest.meshWalks?.length, 1);
    const asset = walked.manifest.assets?.find((each) => each.kind === "gltf");
    assert.deepEqual(asset?.meshWalks, [0]);
    assert.deepEqual(asset?.sceneUnlit, { tint: [0.5, 0.5, 0.5] });
    // A list the program may change past the fill knows no mesh: a store
    // that needs the mesh's record refuses (a material store takes a mesh
    // of a program that makes none of its own as a loaded one, and any
    // mesh's receiveShadows is its record's at run time).
    refuses(
        "A store the engine reach records, on an engine object it does not know, is not reached yet.",
        `    const meshes: Mesh[] = [];
    for (const entity of container.entities) {
        visit(entity, meshes);
    }
    const alias = meshes;
    alias.reverse();
    meshes[0]!.id = "first";`,
    );
    // A stamp a branch may skip, or on a list a loop does not walk whole.
    const stamp =
        "setPbrUnlit on a loaded material stamps its container: a call each mesh of a proven walk in run order takes, directly in the walk's body, is reached; another is not.";
    refuses(
        stamp,
        `    for (const mesh of collectMeshes(container)) {
        if (canvas.width > 1) setPbrUnlit(mesh.material as PbrMaterialProps);
    }`,
    );
    // A walk that collects anything else proves nothing; neither does an
    // entity held as a type the engine does not spell.
    const unfollowed =
        "A container's entities read where the program may ask its scene nodes what the IR runtime does not answer (it answers children, _gpu, material and name) is not reached yet.";
    refuses(
        unfollowed,
        "    console.log(collectMeshes(container).length);",
        `${push} out.push(node as unknown as Mesh);`,
    );
    refuses(
        unfollowed,
        "    (container.entities[0] as unknown as { position: { x: number } }).position.x = 1;",
    );
    // Scene nodes followed through the program functions they are passed
    // to, each use one the runtime answers (a map of each named node's
    // meshes); a key it does not answer refuses.
    const owners = (
        key: string,
    ) => `    function isMeshNode(node: unknown): node is Mesh {
        return typeof node === "object" && node !== null && "_gpu" in node;
    }
    function hasChildren(node: unknown): node is SceneNode {
        return typeof node === "object" && node !== null && "${key}" in node && Array.isArray((node as { children?: unknown }).children);
    }
    function collectByOwner(node: SceneNode, ownerName: string, out: Map<string, Mesh[]>): void {
        for (const child of node.children) {
            if (isMeshNode(child)) {
                const list = out.get(ownerName) ?? [];
                list.push(child);
                out.set(ownerName, list);
            }
            if (hasChildren(child)) {
                collectByOwner(child, isMeshNode(child) ? ownerName : child.name, out);
            }
        }
    }
    const owners = new Map<string, Mesh[]>();
    for (const entity of container.entities) {
        if (hasChildren(entity)) {
            collectByOwner(entity, entity.name, owners);
        }
    }
    console.log(owners.size);`;
    assert.match(compile(owners("children")).cpp, /bbl::ir::asset_entities\(/);
    refuses(unfollowed, owners("position"));
    // An appended light is no scene node handle: an entity held as one refuses.
    assert.throws(
        () => compile(filled, true),
        (error: unknown) =>
            error instanceof CompileError && error.detail === unfollowed,
    );
});

test("spells a right-handed program's container entities as scene nodes, its root edit the pin's unmirrored __root__", () => {
    const source = engineProgram(
        `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await loadGltf(engine, "https://example.com/model.gltf");
    (container.entities[0] as SceneNode).position.x = 0.5;
    addToScene(scene, container);`,
        {
            imports: [
                "addToScene",
                "createArcRotateCamera",
                "loadGltf",
                "type SceneNode",
            ],
        },
    );
    const asset = JSON.stringify({
        asset: { version: "2.0" },
        scenes: [{ nodes: [0] }],
        nodes: [{ name: "node" }],
    });
    const [outcome] = rightHandedProbes([
        { probe: "irCompile", argument: JSON.stringify({ source, asset }) },
    ]);
    assert.match(
        String(probeValue(outcome)),
        /bbl::set_scene_node_position_component\([^;]*bbl::ir::asset_entities\(/,
    );
});

test("a frame-graph task's options are read at run time, a depth pyramid's source each frame", (t) => {
    const program = (filter: string): string =>
        engineProgram(
            `    const some = Math.random() > 0.5;
    const chosen: { name?: string; reduce?: "min" } = some ? { name: "x" } : { reduce: "min" };
    const color = createSurfaceRenderTargetTexture(engine, { lbl: "color", format: "rgba16float", samples: 1, size: engine }).rt;
    const geometry = createGeometryRendererTask({ name: "geometry", samples: 1, textureDescriptions: [{ type: GeometryTextureType.VIEW_NORMAL }], targetTexture: color, targetTextureClearColor: scene.clearColor }, engine, scene);
    const first = createDepthPyramid(engine, { width: 1, height: 1, reduce: some ? "min" : "max" });
    const second = createDepthPyramid(engine, { width: 1, height: 1, reduce: chosen.reduce });
    addTask(scene, geometry);
    addTask(scene, createDepthPyramidTask(engine, scene, { name: chosen.name, pyramid: first, source: () => (some ? geometry.geometryDepthTexture : null) }));
    addTask(scene, createDepthPyramidTask(engine, scene, { pyramid: second, source: () => geometry.geometryDepthTexture }));
    const mips = createMipMappedRenderTarget({ lbl: "mips", format: "rgba16float", samples: 1, size: engine });
    addTask(scene, createGenerateMipMapsTask({ name: some ? "a" : "b", targetTexture: mips, filter: ${filter} }, engine, scene));
    const cube = prefilterCubeTexture(engine, await loadCubeTexture(engine, "https://www.babylonjs.com/Scenes/hillvalley/cubmap_hhv"), { gammaSpace: some });
    canvas.dataset.cube = String(cube !== null);
`,
            {
                imports: [
                    "addTask",
                    "createDepthPyramid",
                    "createDepthPyramidTask",
                    "createGenerateMipMapsTask",
                    "createGeometryRendererTask",
                    "createMipMappedRenderTarget",
                    "createSurfaceRenderTargetTexture",
                    "GeometryTextureType",
                    "loadCubeTexture",
                    "prefilterCubeTexture",
                    "tentMipmapFilter",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(program("tentMipmapFilter"), {
        fileName: "frame-graph-options.ts",
    });
    assert.match(
        cpp,
        /bbl::depth_pyramid_reduce\(\(\w+_some \? std::string\("min"\) : std::string\("max"\)\)\)/,
    );
    assert.match(cpp, /is_nullish\((\w+)\) \? std::string\("max"\)/);
    assert.match(cpp, /is_nullish\((\w+)\) \? std::string\("depth-pyramid"\)/);
    assert.match(
        cpp,
        /DepthPyramidTaskOptions\{[^;]*bbl::js::make_closure\(std::tuple<bbl::ir::Value>/,
    );
    assert.match(
        cpp,
        /bbl::GenerateMipMapsTaskOptions\{\(\w+_some \? std::string\("a"\) : std::string\("b"\)\), /,
    );
    assert.doesNotMatch(cpp, /prefilter_cube_texture\([^;]*, (true|false)\)/);
    buildIrNative(
        t,
        "ir-engine-native/frame-graph-options",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
    assert.throws(
        () =>
            compileIrSource(program("some ? tentMipmapFilter : undefined"), {
                fileName: "frame-graph-options.ts",
            }),
        /createGenerateMipMapsTask's filter is tentMipmapFilter or omitted here/,
    );
});

test("a frame callback makes a mipmap task and a screen-space task, reached once at their sites", () => {
    const { manifest } = compileIrSource(
        engineProgram(
            `    const camera = createArcRotateCamera(1, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const target = createRenderTarget({ lbl: "scene", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: engine });
    canvas.addEventListener("click", () => {
        const mips = createMipMappedRenderTarget({ lbl: "mips", format: "rgba16float", samples: 1, size: engine });
        addTask(scene, createGenerateMipMapsTask({ targetTexture: mips }, engine, scene));
        addTask(scene, createScreenSpaceContactShadowsPostProcessTask({ name: "contact", sourceTexture: target, camera, lightDirection: { x: 0, y: -1, z: 0 } }, engine, scene));
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    canvas.dataset.ready = "true";
`,
            {
                imports: [
                    "addTask",
                    "createArcRotateCamera",
                    "createGenerateMipMapsTask",
                    "createMipMappedRenderTarget",
                    "createRenderTarget",
                    "createScreenSpaceContactShadowsPostProcessTask",
                ],
            },
        ),
        { fileName: "tasks-in-a-callback.ts" },
    );
    assert.equal(manifest.screenSpaceTasks.length, 1);
});

test("a mesh's skeleton and vat are tested for presence, their other members refused", (t) => {
    const program = (body: string): string =>
        engineProgram(`    const mesh = createBox(engine, 1);\n${body}`, {
            imports: ["createBox"],
        });
    const { cpp, manifest } = compileIrSource(
        program(`    const vat = mesh.vat;
    document.title = String(mesh.skeleton ? 1 : 0) + (vat ? 1 : 0) + (vat?.joints1Buffer === null) + (mesh.skeleton?.weights1Buffer === null);
`),
        { fileName: "attach-records.ts" },
    );
    assert.match(cpp, /\.has_vat \? bbl::ir::box_engine\(bbl::ir::MeshVat\{/);
    buildIrNative(
        t,
        "ir-engine-native/attach-records",
        cpp,
        manifest.features,
        {},
    );
    for (const [record, member] of [
        ["skeleton", "boneCount"],
        ["skeleton", "boneMatrices"],
        ["vat", "boneCount"],
        ["vat", "settingsBuffer"],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(
                    program(
                        `    document.title = String(mesh.${record}?.${member});\n`,
                    ),
                    { fileName: "attach-records.ts" },
                ),
            new RegExp(
                `A mesh's ${record} is tested for presence here; its ${member} is not read natively`,
            ),
        );
});

test("a GPU device's error listener is removed by its function, and its error scopes are statements or null promises", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`
    const device = engine._device;
    const events = new AbortController();
    const failed = (event: GPUUncapturedErrorEvent): void => {
        canvas.dataset.error = event.error.message;
    };
    device.addEventListener("uncapturederror", failed, { once: true, signal: events.signal });
    device.removeEventListener("uncapturederror", failed);
    device.pushErrorScope("validation");
    device.pushErrorScope("validation");
    device.popErrorScope();
    void device.popErrorScope().then((error) => {
        canvas.dataset.scope = String(error?.message);
    });
`),
        { fileName: "gpu-error-scopes.ts" },
    );
    const added =
        /bbl::ir::add_gpu_error_listener\((.+?), (bbl::ir::\w*\(?\w+\)?|\w+), (.+)\);/.exec(
            cpp,
        );
    assert.ok(added, cpp);
    assert.ok(
        cpp.includes(
            `bbl::ir::remove_gpu_error_listener(${added[1]}, ${added[2]});`,
        ),
    );
    assert.ok(manifest.features.includes("engine:device-recovery"));
    buildIrNative(
        t,
        "ir-engine-native/gpu-error-scopes",
        cpp,
        manifest.features,
    );
});

test("registers a GPU uncapturederror listener on the engine's device, its event the record the program reads", () => {
    const source = (
        event: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    engine._device.addEventListener("${event}", (event) => {
        canvas.dataset.gpuError = (event as GPUUncapturedErrorEvent).error.message;
    });
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine, 1));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (event: string) =>
        compileIrSource(source(event), { fileName: "gpu-error.ts" });
    const { cpp, manifest } = compile("uncapturederror");
    assert.match(
        cpp,
        /bbl::ir::add_gpu_error_listener\([^;]*bbl::gpu_device_identity\(\w+\)/,
    );
    assert.doesNotMatch(cpp, /call_method\([^;]*"addEventListener"/);
    assert.ok(manifest.features.includes("engine:device-recovery"));
    assert.throws(
        () => compile("lost"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "Only GPU uncapturederror listeners are represented.",
    );
});

test("reads a mesh's transform vector held in a local as the mesh's own, the mesh read once where the local is declared", () => {
    const source = (
        body: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
function nudge(boxes: Mesh[]): void {
    boxes.length = boxes.length;
}
function keep(value: unknown): void {
    console.log(value);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const boxes: Mesh[] = [];
    for (let i = 0; i < 2; i++) {
        const box = createBox(engine, 1);
        addToScene(scene, box);
        boxes.push(box);
    }
    onBeforeRender(scene, () => {
        for (let i = 0; i < boxes.length; i++) {
            const p = boxes[i]!.position;${body}
        }
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (body: string) =>
        compileIrSource(source(body), { fileName: "transform-alias.ts" });
    for (const body of [
        "\n            p.set(p.x + 0.01, 0, p.z);",
        // The mesh `p` is the vector of is the one read at its declaration.
        "\n            boxes[0] = boxes[1]!;\n            p.set(p.x + 0.01, 0, p.z);",
    ])
        assert.match(
            compile(body).cpp,
            /bbl::handle_at\([^;]*\.meshes, \w+_node\)\.position = bbl::Vec3d\{[^;]*\w+_node\)\.position\.x[ )]/,
        );
    const refusal =
        /The engine property position of a mesh is not spelled yet\./;
    for (const body of [
        "\n            nudge(boxes);\n            p.x = 1;",
        "\n            keep(p);",
    ])
        assert.throws(
            () => compile(body),
            (error: unknown) =>
                error instanceof CompileError && refusal.test(error.detail),
            body,
        );
});

test("spells a light's vector component and a mesh's bound overrides", () => {
    const source = (extra: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine, { diameter: 0.1 });
    sphere.boundMin = [0, 0.02 - 0.0025, -0.2];
    sphere.boundMax = [0, 0.0225, -0.1975];
    addToScene(scene, sphere);
    const light = createPointLight([0, 0.02, -0.2], 0.5);
    addToScene(scene, light);
    let angle = 0;
    onBeforeRender(scene, () => {
        angle += 0.01;
        light.position.x = Math.sin(angle);${extra}
    });`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPointLight",
                    "createSphere",
                    "onBeforeRender",
                ],
            },
        );
    const compile = (extra = "") =>
        compileIrSource(source(extra), { fileName: "light-bounds.ts" });
    const { cpp, manifest } = compile();
    assert.match(
        cpp,
        /bbl::set_light_position_component\([^;]*, 0u, static_cast<double>\([^;]*\)\);/,
    );
    assert.match(
        cpp,
        /\.bounds_min_override = bbl::Vec3\{0\.0f, 0\.0175f, -0\.2f\};/,
    );
    assert.match(cpp, /\.bounds_max_override = bbl::Vec3\{/);
    assert.ok(manifest.features.includes("light:parameters"));
    assert.throws(
        () => compile("\n        light.position.z += 0.1;"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A compound store to a light vector component is not spelled yet.",
    );
    // An array scene code may still write is read live where the bound
    // applies, as the pin keeps the array.
    assert.match(
        compileIrSource(
            source("").replace(
                "sphere.boundMax = [0, 0.0225, -0.1975];",
                "const top: [number, number, number] = [0, canvas.width, 0];\n    sphere.boundMax = top;\n    top[1] = 2;",
            ),
            { fileName: "light-bounds.ts" },
        ).cpp,
        /\.bounds_max_override = \[array = [^\]]*\]\(\) \{ const auto lanes = bbl::ir::tuple_numbers\(array, 3\);/,
    );
});

test("builds the pinned matrix factories' fresh Float32Arrays as program values", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    const matrices = new Float32Array(16 * 3);
    matrices.set(createTranslationMat4(-2, 2, 0), 0);
    matrices.set(createIdentityMat4(), 16);
    matrices.set(composeMat4(2, 1, 0, 0, 0, 0, 1, -1, 1, 1), 32);
    setThinInstances(box, matrices, 3);
    addToScene(scene, box);`,
            {
                imports: [
                    "addToScene",
                    "composeMat4",
                    "createArcRotateCamera",
                    "createBox",
                    "createIdentityMat4",
                    "createTranslationMat4",
                    "setThinInstances",
                ],
            },
        ),
        { fileName: "mat4-factories.ts" },
    );
    for (const pattern of [
        /bbl::ir::typed_value\(bbl::upstream::create_translation_mat4\(-2\.0, 2\.0, 0\.0\)\)/,
        /bbl::ir::typed_value\(bbl::upstream::create_identity_mat4\(\)\)/,
        /bbl::ir::typed_value\(bbl::upstream::compose_mat4\(2\.0, 1\.0, 0\.0, 0\.0, 0\.0, 0\.0, 1\.0, -1\.0, 1\.0, 1\.0\)\)/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("math:mat4-create"));
});

test("spells a physics constraint's options and limits", () => {
    const source = (
        options: string,
        limits = "",
    ) => `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsAggregate, createPhysicsConstraint, createSceneContext, PhysicsConstraintAxis, PhysicsConstraintType, PhysicsShapeType, registerScene, startEngine } from "babylon-lite";
function join(slider: boolean, world: ReturnType<typeof createHavokWorld>, a: ReturnType<typeof createPhysicsAggregate>, b: ReturnType<typeof createPhysicsAggregate>): void {
    createPhysicsConstraint(world, a.body, b.body, slider ? PhysicsConstraintType.SLIDER : PhysicsConstraintType.PRISMATIC, ${options}${limits});
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const first = createBox(engine, 1);
    const second = createBox(engine, 1);
    addToScene(scene, first);
    addToScene(scene, second);
    const a = createPhysicsAggregate(world, first, PhysicsShapeType.BOX, { mass: 0, extents: { x: 1, y: 1, z: 1 } });
    const b = createPhysicsAggregate(world, second, PhysicsShapeType.BOX, { mass: 1, extents: { x: 1, y: 1, z: 1 } });
    join(true, world, a, b);
    join(false, world, a, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (options: string, limits?: string) =>
        compileIrSource(source(options, limits), {
            fileName: "physics-constraint.ts",
        });
    const { cpp, manifest } = compile(
        "{ pivotA: { x: 0, y: 0, z: -0.2 }, axisA: { x: 0, y: 1, z: 0 }, maxDistance: 2 }",
        ", [{ axis: PhysicsConstraintAxis.LINEAR_DISTANCE, minLimit: 1, maxLimit: 2 }]",
    );
    assert.match(
        cpp,
        /bbl::upstream::create_physics_constraint\([^;]*bbl::upstream::PhysicsConstraintOptions\{\.pivot_a = bbl::js::Nullable<bbl::Vec3d>\{bbl::Vec3d\{[^}]*\}\}, \.axis_a = [^;]*\.max_distance = bbl::js::Nullable<double>\{[^}]*\}\}, \{\{[^}]*\}\}\)/,
    );
    assert.ok(manifest.features.includes("physics:constraints"));
    for (const [options, limits, refusal] of [
        [
            "{ pivotA: { x: 0, y: 0, z: 0 }, stiffness: 1 }",
            "",
            "Constraint options support anchor vectors, maximum distance and collision.",
        ],
        [
            "{}",
            ", [{ axis: PhysicsConstraintAxis.LINEAR_DISTANCE, minLimit: 1, maxLimit: 2, stiffness: 3 }]",
            "Constraint limits require both bounds; stiffness and damping are not represented.",
        ],
        [
            "{}",
            ", [{ axis: PhysicsConstraintAxis.LINEAR_DISTANCE, minLimit: 1 }]",
            "Constraint limits require an axis, minLimit and maxLimit.",
        ],
    ] as const)
        assert.throws(
            () => compile(options, limits),
            (error: unknown) =>
                error instanceof CompileError && error.detail === refusal,
            options + limits,
        );
});

test("spells a physics aggregate's run-time option lanes and body setters as numbers, never boxed values", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsAggregate, createSceneContext, PhysicsMotionType, PhysicsPrestepType, PhysicsShapeType, registerScene, setPhysicsBodyMotionType, setPhysicsBodyPrestepType, setPhysicsBodyPreStep, startEngine } from "babylon-lite";
import type { Mesh, PhysicsWorld } from "babylon-lite";
const MOTIONS = [PhysicsMotionType.STATIC, PhysicsMotionType.DYNAMIC];
const PRESTEPS = [PhysicsPrestepType.TELEPORT, PhysicsPrestepType.ACTION];
function aggregate(world: PhysicsWorld, mesh: Mesh, mass: number): void {
    const created = createPhysicsAggregate(world, mesh, PhysicsShapeType.BOX, { mass, restitution: mass / 2, extents: { x: mesh.scaling.x, y: mesh.scaling.y, z: mesh.scaling.z } });
    setPhysicsBodyMotionType(world, created.body, MOTIONS[mass]!);
    setPhysicsBodyPrestepType(created.body, PRESTEPS[mass]!);
    setPhysicsBodyPreStep(created.body, mass > 0);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const box = createBox(engine, 1);
    box.scaling.set(2, 0.5, 2);
    addToScene(scene, box);
    aggregate(world, box, 1);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "aggregate-lanes.ts" },
    );
    assert.match(cpp, /bbl::upstream::create_physics_aggregate\(/);
    assert.doesNotMatch(cpp, /bbl::Vec3d\{bbl::ir::box\(/);
    assert.doesNotMatch(cpp, /Nullable<double>\{bbl::ir::box\(/);
    for (const enumName of ["PhysicsMotionType", "PhysicsPrestepType"])
        assert.match(
            cpp,
            new RegExp(
                `static_cast<bbl::upstream::${enumName}>\\(bbl::ir::native_element_present\\(`,
            ),
        );
});

test("reaches a physics collision handler through the runtime's event callback", () => {
    const { cpp, manifest } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createEngine, createHavokWorld, createSceneContext, createSphere, onPhysicsCollision, onPhysicsTrigger, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createSphere(engine));
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    onPhysicsCollision(world, (info) => {
        console.log(info.type, info.impulse);
    });
    onPhysicsTrigger(world, (info) => {
        if (info.type === "ENTERED") console.log("entered");
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "collision.ts" },
    );
    assert.match(
        cpp,
        /bbl::upstream::on_physics_collision\(\w+, bbl::ir::native_event_callback<bbl::upstream::PhysicsCollisionInfo>\(bbl::js::make_closure\(.+\), \[\]\(const bbl::upstream::PhysicsCollisionInfo& record\) \{ return bbl::ir::make_object\(bbl::ir::literal_shape<"type", "point"/,
    );
    // A trigger's record is its type alone (`PHYSICS_EVENT_INFO`).
    assert.match(
        cpp,
        /bbl::upstream::on_physics_trigger\(\w+, bbl::ir::native_event_callback<bbl::upstream::PhysicsTriggerInfo>\(bbl::js::make_closure\(.+\), \[\]\(const bbl::upstream::PhysicsTriggerInfo& record\) \{ return bbl::ir::make_object\(bbl::ir::literal_shape<"type">\(\), \{bbl::ir::box\(std::string\(bbl::upstream::physics_trigger_type_name\(record\.type\)\)\)\}\)/,
    );
    assert.ok(manifest.features.includes("physics:trigger"));
});

test("reaches physics shapes, bodies and aggregates wherever they run, their options spelled at run time", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsAggregate, createPhysicsBody, createPhysicsShape, getPhysicsBodyInstanceCount, createSceneContext, physicsRaycast, PhysicsMotionType, PhysicsShapeType, registerScene, setPhysicsBodyMassProperties, setPhysicsBodyMotionType, setPhysicsBodyShape, setPhysicsShapeFilterCollideMask, setPhysicsShapeFilterMembershipMask, setPhysicsShapeMaterial, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { useHighPrecisionMatrix: true, useFloatingOrigin: true });
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const ground = createBox(engine, 1);
    addToScene(scene, ground);
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const shape = createPhysicsShape(world, { type: PhysicsShapeType.BOX, parameters: { extents: { x: 4, y: 0.1, z: 4 } } });
    setPhysicsShapeMaterial(world, shape, 0.5, 0.2);
    setPhysicsShapeFilterMembershipMask(world, shape, 2);
    setPhysicsShapeFilterCollideMask(world, shape, 1 | 4);
    const hit = physicsRaycast(world, { x: 0, y: 5, z: 0 }, { x: 0, y: -5, z: 0 }, { collideWith: 2 });
    if (hit.hasHit) ground.position.set(0, hit.hitPoint.y, 0);
    const body = createPhysicsBody(world, ground, PhysicsMotionType.STATIC);
    setPhysicsBodyShape(world, body, shape);
    setPhysicsBodyMassProperties(world, body, { mass: 2, centerOfMass: { x: 0, y: 0.5, z: 0 } });
    ground.position.y = getPhysicsBodyInstanceCount(body);
    const motions = [PhysicsMotionType.DYNAMIC, PhysicsMotionType.ANIMATED];
    for (let i = 0; i < motions.length; i++) {
        const aggregate = createPhysicsAggregate(world, ground, PhysicsShapeType.BOX, { mass: i, extents: { x: i + 1, y: 1, z: 1 } });
        setPhysicsBodyMotionType(world, aggregate.body, motions[i]!);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "havok-shapes.ts" },
    );
    for (const pattern of [
        /bbl::upstream::create_physics_primitive_shape\(\w+, bbl::upstream::PhysicsShapeType::BOX, bbl::upstream::PhysicsShapeParameters\{\.center = bbl::js::Nullable<bbl::Vec3d>\{\}, .*\.extents = bbl::js::Nullable<bbl::Vec3d>\{bbl::Vec3d\{4\.0, 0\.1, 4\.0\}\}\}\)/,
        /bbl::upstream::set_physics_shape_material\(\w+, \w+, 0\.5, 0\.2, bbl::js::Nullable<double>\{\}\)/,
        // A filter mask, a uint32 the pin hands the back end (`PHYSICS_SHAPE_FILTER_MASKS`).
        /bbl::upstream::set_physics_shape_filter_membership_mask\(\w+, \w+, bbl::js::to_uint32\(2\.0\)\)/,
        /bbl::upstream::set_physics_shape_filter_collide_mask\(\w+, \w+, bbl::js::to_uint32\(/,
        // A body's native body count, a number the run reads.
        /bbl::ir::box\(bbl::upstream::get_physics_body_instance_count\(\w+\)\)/,
        // Mass overrides, the inertia left the shape's (`PHYSICS_MASS_PROPERTIES`).
        /bbl::upstream::set_physics_body_mass_properties\(\w+, \w+, bbl::upstream::PhysicsMassPropertyOverrides\{bbl::js::Nullable<bbl::Vec3d>\{bbl::Vec3d\{0\.0, 0\.5, 0\.0\}\}, bbl::js::Nullable<double>\{2\.0\}, bbl::js::Nullable<bbl::Vec3d>\{\}\}\)/,
        // A raycast's filter option, the others at their defaults (`PHYSICS_RAYCAST.filter`).
        /bbl::upstream::physics_raycast\([^;]*bbl::Vec3d\{0\.0, -5\.0, 0\.0\}, 0xffffffffu, bbl::js::to_uint32\(2\.0\), false\)/,
        /bbl::upstream::create_physics_body\(\w+, bbl::upstream::physics_node\(\w+\), static_cast<bbl::upstream::PhysicsMotionType>\(/,
        // In the loop, the aggregate's mass and extents are the run's own.
        /bbl::upstream::create_physics_aggregate\(\w+, \w+, bbl::upstream::PhysicsShapeType::BOX, bbl::upstream::PhysicsAggregateOptions\{\w+, /,
        /bbl::upstream::set_physics_body_motion_type\(\w+, .+, static_cast<bbl::upstream::PhysicsMotionType>\(/,
    ])
        assert.match(cpp, pattern);
});

test("binds a physics mesh shape and a body to a transform node typed as any scene node", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsBody, createPhysicsShape, createSceneContext, createTransformNode, PhysicsMotionType, PhysicsShapeType, registerScene, setPhysicsBodyShape, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const flip = createTransformNode("flip", 0, 0, 0, 0, 0, 0, 1, -1, 1, 1);
    box.parent = flip;
    flip.children.push(box);
    const shape = createPhysicsShape(world, { type: PhysicsShapeType.MESH, mesh: flip, includeChildMeshes: true });
    const body = createPhysicsBody(world, flip, PhysicsMotionType.STATIC);
    setPhysicsBodyShape(world, body, shape);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "havok-node-mesh.ts" },
    );
    // \`createTransformNode\` returns a SceneNode: the node's kind is the
    // operation's result, as emission holds it.
    assert.match(
        cpp,
        /bbl::upstream::create_physics_mesh_shape\(\w+, bbl::upstream::PhysicsShapeType::MESH, bbl::upstream::physics_node\(\w+\), true\)/,
    );
    assert.match(
        cpp,
        /bbl::upstream::create_physics_body\(\w+, bbl::upstream::physics_node\(\w+\), static_cast<bbl::upstream::PhysicsMotionType>\(/,
    );
});

test("shows physics bodies through a viewer, and runs its construction for their debug geometry", () => {
    const source = (
        show: string,
    ) => `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsBody, createPhysicsShape, createPhysicsViewer, createSceneContext, PhysicsMotionType, PhysicsShapeType, registerScene, setPhysicsBodyShape, showPhysicsBody, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const viewer = createPhysicsViewer(scene, world, { color: [1, 0, 0, 1] });
    const box = createBox(engine, 1);
    addToScene(viewer.scene, box);
    const shape = createPhysicsShape(world, { type: PhysicsShapeType.BOX, parameters: { center: { x: 0, y: 0, z: 0 }, extents: { x: 1, y: 1, z: 1 } } });
    const body = createPhysicsBody(world, box, PhysicsMotionType.STATIC);
    setPhysicsBodyShape(world, body, shape);
    ${show}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("showPhysicsBody(viewer, body);"),
        { fileName: "physics-viewer.ts" },
    );
    assert.match(cpp, /bbl::upstream::create_physics_viewer\(\w+, \w+, \d+u\)/);
    assert.match(cpp, /bbl::add_to_scene\(\w+->scene, \w+\)/);
    assert.match(cpp, /bbl::upstream::show_physics_body\(\w+, \w+, \d+u\)/);
    assert.ok(manifest.features.includes("physics:viewer"));
    // Generation runs the entry until it starts its engine, collecting the
    // shapes the viewer shows.
    assert.match(
        cpp,
        /static void extract_physics_constructor_inputs\(const char\* output_path\) \{\n {4}bbl::pal::PhysicsDebugExtractionScope extraction;\n {4}try \{\n {8}bbl_program::entry\(\);\n {4}\} catch \(const bbl::pal::ConstructionComplete&\) \{/,
    );
    assert.match(cpp, /"--physics-constructor-inputs"/);
    // A shown body's debug mesh the program reads refuses.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "const shown = showPhysicsBody(viewer, body); void shown;",
                ),
                { fileName: "physics-viewer-read.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail === SHOWN_BODY_DISCARDED_REFUSAL,
    );
});

test("unrolls a forEach callback over a literal list per element, its switch settled and its return ending the element", () => {
    const source = (
        list: string,
    ) => `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsBody, createPhysicsShape, createPhysicsViewer, createSceneContext, PhysicsMotionType, PhysicsShapeType, registerScene, setPhysicsBodyShape, showPhysicsBody, startEngine } from "babylon-lite";
import type { PhysicsViewer, PhysicsWorld, Mesh } from "babylon-lite";
const SIZES = ${list};
function sized(kind: number): number {
    switch (kind) {
        case 1:
            return 1;
        case 2:
            return 2;
        default:
            return 3;
    }
}
function show(world: PhysicsWorld, viewer: PhysicsViewer, box: Mesh): void {
    const shape = createPhysicsShape(world, { type: PhysicsShapeType.BOX, parameters: { center: { x: 0, y: 0, z: 0 }, extents: { x: 1, y: 1, z: 1 } } });
    const body = createPhysicsBody(world, box, PhysicsMotionType.STATIC);
    setPhysicsBodyShape(world, body, shape);
    showPhysicsBody(viewer, body);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const viewer = createPhysicsViewer(scene, world);
    SIZES.forEach((entry, i) => {
        const box = createBox(engine, sized(entry.kind) + i);
        addToScene(scene, box);
        if (entry.kind === 3) return;
        show(world, viewer, box);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    // One block per element, in run order: each its own box at its size
    // (the switch settled by its kind, plus its index), the third ending
    // at its return before it shows a body.
    const { cpp } = compileIrSource(
        source("[{ kind: 1 }, { kind: 2 }, { kind: 3 }]"),
        { fileName: "for-each.ts" },
    );
    assert.doesNotMatch(cpp, /for_each|forEach/);
    assert.equal(cpp.match(/bbl::create_box\(/g)?.length, 3);
    for (const [kind, index] of [
        [1, 0],
        [2, 1],
        [3, 2],
    ])
        assert.match(
            cpp,
            new RegExp(`\\(\\w+_sized\\(${kind}\\.0\\) \\+ ${index}\\.0\\)`),
        );
    assert.equal(cpp.match(/^\s+\w+_show\(/gm)?.length, 2);
    assert.match(cpp, /bbl::upstream::show_physics_body\(\w+, \w+, \d+u\)/);
    // A list the program may change is walked out of run order, where the
    // shown body refuses.
    assert.throws(
        () =>
            compileIrSource(
                source("[{ kind: 1 }, { kind: 2 }]; SIZES.push({ kind: 3 })"),
                { fileName: "for-each-changed.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail.startsWith(
                "An engine operation that records per call, where the engine reach does not walk it once in run order",
            ),
    );
});

test("inlines per call site a helper whose texture load's URL a function computes from its parameter, its calls an awaited Promise.all's elements", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, loadTexture2D, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, StandardMaterialProps } from "babylon-lite";
function urlOf(name: string): string {
    return "https://example.com/" + name + ".png";
}
async function label(engine: EngineContext, name: string): Promise<StandardMaterialProps> {
    const material = createStandardMaterial();
    material.diffuseTexture = await loadTexture2D(engine, urlOf(name));
    return material;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const [first, second] = await Promise.all([label(engine, "first"), label(engine, "second")]);
    const a = createBox(engine, 1);
    a.material = first;
    addToScene(scene, a);
    const b = createBox(engine, 1);
    b.material = second;
    addToScene(scene, b);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "label-helpers.ts" },
    );
    // Each call its own load, of the URL it names: no helper left.
    assert.equal(cpp.match(/bbl::load_file_texture\(/g)?.length, 2);
    assert.equal(cpp.match(/bbl::create_standard_material\(/g)?.length, 2);
    assert.doesNotMatch(cpp, /\b\w+_label\(/);
});

test("starts each element of an awaited Promise.all over an async map's literal in a function of its own, a realm's texture loads its loader's promises", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, loadTexture2D, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Texture2D } from "babylon-lite";
async function loadTextures(engine: EngineContext): Promise<Record<string, Texture2D>> {
    const definitions: readonly [string, string, boolean][] = [
        ["first", "https://example.com/first.png", true],
        ["second", "https://example.com/second.png", false],
    ];
    const pairs = await Promise.all(definitions.map(async ([name, url, srgb]) => [name, await loadTexture2D(engine, url, { srgb })] as const));
    return Object.fromEntries(pairs);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const textures = await loadTextures(engine);
    const material = createStandardMaterial();
    material.diffuseTexture = textures.first!;
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "texture-pairs.ts" },
    );
    // Each element's load the realm loader's promise its own function awaits,
    // both started before the Promise.all waits: no load of the file in place.
    assert.equal(
        cpp.match(
            /co_await bbl::ir::awaited\(bbl::ir::promise_boxed\(bbl::pal::rejecting_load\(\[&\] \{ return bbl::pal::load_realm_file_texture\(/g,
        )?.length,
        2,
    );
    assert.doesNotMatch(cpp, /bbl::load_file_texture\(/);
});

test("inlines per call site an awaited async helper returning a record of engine objects, and a helper whose default parameter a call omits", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-async-helper-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const name of ["a", "b"])
        writeFileSync(
            join(directory, `${name}.glb`),
            buildGlb({
                asset: { version: "2.0" },
                scene: 0,
                scenes: [{ nodes: [0] }],
                nodes: [{ name }],
            }),
        );
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
import type { AssetContainer, EngineContext, SceneContext, TransformNode } from "babylon-lite";
interface Placed { readonly container: AssetContainer; readonly root: TransformNode }
async function load(engine: EngineContext, url: string): Promise<Placed> {
    const container = await loadGltf(engine, url);
    return { container, root: container.entities[0] as TransformNode };
}
function place(scene: SceneContext, placed: Placed, x: number, y = 0): void {
    placed.root.position.set(x, y, 0);
    addToScene(scene, placed.container);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const [a, b] = await Promise.all([load(engine, "a.glb"), load(engine, "b.glb")]);
    place(scene, a, 1);
    place(scene, b, 2, 3);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        },
    );
    // Each call its own load and placement: neither helper left.
    assert.equal(cpp.match(/bbl::load_gltf\(/g)?.length, 2);
    assert.doesNotMatch(cpp, /\b\w+_(?:load|place)\(/);
});

test("places a container the run chooses, a clone's or a loaded one, in a loop over a run-time list, and stores receiveShadows on the meshes it pushed", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-placed-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const name of ["a", "b"])
        writeFileSync(
            join(directory, `${name}.glb`),
            buildGlb({
                asset: { version: "2.0" },
                scene: 0,
                scenes: [{ nodes: [0] }],
                nodes: [{ name, children: [1] }, { name: "child" }],
            }),
        );
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, cloneTransformNode, createArcRotateCamera, createCsmDirectionalShadowGenerator, createDirectionalLight, createEngine, createSceneContext, getContainerMeshes, loadGltf, registerScene, setShadowTaskCasterMeshes, startEngine } from "babylon-lite";
import type { AssetContainer, EngineContext, Mesh, SceneContext, TransformNode } from "babylon-lite";
interface PlacementAsset { readonly container: AssetContainer; readonly root: TransformNode; placed: boolean }
async function loadPlacementAsset(engine: EngineContext, url: string): Promise<PlacementAsset> {
    const container = await loadGltf(engine, url);
    return { container, root: container.entities[0] as TransformNode, placed: false };
}
function placeAsset(scene: SceneContext, asset: PlacementAsset, meshes: Mesh[], x: number, quarterTurns = 0): void {
    const container = asset.placed ? { entities: [cloneTransformNode(asset.root)] } : asset.container;
    asset.placed = true;
    const root = container.entities[0] as TransformNode;
    root.position.set(x, 0, 0);
    root.rotation.y = (quarterTurns * Math.PI) / 2;
    addToScene(scene, container);
    meshes.push(...getContainerMeshes(container));
}
const CELLS = [{ x: 1, kind: "a" }, { x: 2, kind: "b" }, { x: 3, kind: "a" }];
function cells(list: readonly { x: number; kind: string }[]): { x: number; kind: string }[] {
    return list.map((cell) => ({ x: cell.x * 2, kind: cell.kind }));
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sun = createDirectionalLight([0, -1, 0], 1);
    addToScene(scene, sun);
    const shadows = createCsmDirectionalShadowGenerator(engine, sun, { mapSize: 512 });
    sun.shadowGenerator = shadows;
    const [a, b] = await Promise.all([loadPlacementAsset(engine, "a.glb"), loadPlacementAsset(engine, "b.glb")]);
    const meshes: Mesh[] = [];
    for (const c of cells(CELLS)) {
        placeAsset(scene, c.kind === "a" ? a : b, meshes, c.x, 1);
    }
    for (const x of [1, 2]) {
        placeAsset(scene, a, meshes, x);
    }
    const track = { meshes };
    for (const mesh of track.meshes) {
        mesh.receiveShadows = true;
    }
    const casters = (): void => setShadowTaskCasterMeshes(shadows, [...meshes, ...track.meshes]);
    casters();
    window.addEventListener("keydown", () => casters());
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        },
    );
    // A clone's container where the asset was placed, else the loaded one.
    assert.match(
        cpp,
        /f2_placed \? bbl::ir::Value\(bbl::ir::box_native\([^;]*bbl::clone_scene_node\([^;]* : bbl::ir::Value\([^;]*f0_container/,
    );
    assert.match(
        cpp,
        /bbl::add_to_scene\(\w+, bbl::ir::Container\(\w+_container, /,
    );
    assert.match(cpp, /\.receives_shadows = true;/);
    assert.match(cpp, /bbl::set_shadow_task_caster_meshes\(/);
    // A clone is no light: the scene's own stays the only one.
    assert.equal(manifest.dynamicSceneLights, false);
});

test("unrolls a map over a literal list into per-element loads of an async helper, each URL a module-relative helper's, an element read handing out a record no store writes", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-mapped-loads-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const name of ["a", "b"])
        writeFileSync(
            join(directory, `${name}.glb`),
            buildGlb({
                asset: { version: "2.0" },
                scene: 0,
                scenes: [{ nodes: [0] }],
                nodes: [{ name }],
            }),
        );
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext, TransformNode } from "babylon-lite";
function assetUrl(path: string, moduleUrl: string): string {
    const url = new URL(path, moduleUrl);
    url.pathname = url.pathname.replace("/bundle/", "/");
    return url.href;
}
interface Def { name: string; url: string; moto: boolean }
const DEFS: readonly Def[] = [
    { name: "A", url: "./a.glb", moto: false },
    { name: "B", url: "./b.glb", moto: true },
];
interface Loaded { readonly root: TransformNode; readonly moto: boolean }
async function loadOne(engine: EngineContext, scene: SceneContext, url: string, moto = false): Promise<Loaded> {
    const container = await loadGltf(engine, url);
    addToScene(scene, container);
    return { root: container.entities[0] as TransformNode, moto };
}
class Garage {
    static async load(engine: EngineContext, scene: SceneContext): Promise<readonly Loaded[]> {
        const all = await Promise.all(DEFS.map((def) => loadOne(engine, scene, assetUrl(def.url, import.meta.url), def.moto)));
        return all;
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const loaded = await Garage.load(engine, scene);
    loaded[0]!.root.position.set(1, 0, 0);
    canvas.dataset.vehicle = DEFS[0]!.name;
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        },
    );
    // Each element its own load of its packaged file.
    assert.equal(cpp.match(/bbl::load_gltf\(/g)?.length, 2);
});

test("queries a physics shape's proximity and its cast each step, reading the pin's result records", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createCapsule, createEngine, createHavokWorld, createPhysicsBody, createPhysicsShape, createSceneContext, createSphere, onPhysicsAfterStep, PhysicsMotionType, PhysicsShapeType, registerScene, setPhysicsBodyShape, shapeCast, shapeProximity, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp);
    const probe = createPhysicsShape(world, { type: PhysicsShapeType.SPHERE, parameters: { center: { x: 0, y: 0, z: 0 }, radius: 0.5 } });
    const capsule = createCapsule(engine, { height: 2, radius: 0.5 });
    addToScene(scene, capsule);
    const body = createPhysicsBody(world, capsule, PhysicsMotionType.ANIMATED);
    setPhysicsBodyShape(world, body, createPhysicsShape(world, { type: PhysicsShapeType.CAPSULE, parameters: { pointA: { x: 0, y: -0.5, z: 0 }, pointB: { x: 0, y: 0.5, z: 0 }, radius: 0.5 } }));
    const marker = createSphere(engine, { diameter: 0.1 });
    addToScene(scene, marker);
    const start = { x: -3, y: 0, z: 0 };
    onPhysicsAfterStep(world, () => {
        const near = shapeProximity(world, { shape: probe, position: { x: -2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, maxDistance: 10 });
        if (near.hasHit) marker.position.set(near.hitPoint.x, near.hitPoint.y, near.distance);
        const cast = shapeCast(world, { shape: probe, rotation: { x: 0, y: 0, z: 0, w: 1 }, startPosition: start, endPosition: { x: 3, y: 0, z: 0 } });
        if (cast.hasHit) marker.position.x = cast.fraction;
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "shape-queries.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::physics_shape_query_value\(bbl::upstream::shape_proximity\([^,]+, [^,]+, bbl::Vec3d\{\(-2\.0\), 0\.0, 0\.0\}, std::array<double, 4>\{0\.0, 0\.0, 0\.0, 1\.0\}, 10\.0, false\), true\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::physics_shape_query_value\(bbl::upstream::shape_cast\(.*, bbl::Vec3d\{3\.0, 0\.0, 0\.0\}, false, bbl::pal::PhysicsBodyHandle\{\}\), false\)/,
    );
});

test("inlines the callback a static method is handed where every call passes it, its module-relative URL folded and the literal passed no more", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-static-callback-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const name of ["a", "b"])
        writeFileSync(
            join(directory, `${name}.glb`),
            buildGlb({
                asset: { version: "2.0" },
                scene: 0,
                scenes: [{ nodes: [0] }],
                nodes: [{ name }],
            }),
        );
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext, TransformNode } from "babylon-lite";
function assetUrl(path: string, moduleUrl: string): string {
    const url = new URL(path, moduleUrl);
    url.pathname = url.pathname.replace("/bundle/", "/");
    return url.href;
}
const DEFS: readonly { url: string }[] = [{ url: "./a.glb" }, { url: "./b.glb" }];
interface Loaded { readonly root: TransformNode }
async function loadOne(engine: EngineContext, scene: SceneContext, url: string): Promise<Loaded> {
    const container = await loadGltf(engine, url);
    addToScene(scene, container);
    return { root: container.entities[0] as TransformNode };
}
class Garage {
    static async load(engine: EngineContext, scene: SceneContext, resolve: (url: string) => string): Promise<readonly Loaded[]> {
        const all = await Promise.all(DEFS.map((def) => loadOne(engine, scene, resolve(def.url))));
        return all;
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const loaded = await Garage.load(engine, scene, (url) => assetUrl(url, import.meta.url));
    loaded[0]!.root.position.set(1, 0, 0);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        },
    );
    // Each element its own load of its packaged file; the helper is gone.
    assert.equal(cpp.match(/bbl::load_gltf\(/g)?.length, 2);
    assert.doesNotMatch(cpp, /\bURL\b|_assetUrl\(/);
});

test("reaches a body's velocity, a run-time sphere diameter, a rig's camera alpha, an instance matrix and billboard sprites a class's methods change each frame", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addBillboardSprite, addBillboardSystemToScene, addToScene, applyPhysicsBodyForce, composeMat4, createArcRotateCamera, createEngine, createFacingBillboardSystem, createGround, createHavokWorld, createPhysicsAggregate, createSceneContext, createSphere, getPhysicsBodyLinearVelocity, loadSpriteAtlas, onBeforeRender, PhysicsShapeType, registerScene, removeBillboardSprite, setThinInstanceMatrix, setThinInstances, startEngine, updateBillboardSprite } from "babylon-lite";
import type { ArcRotateCamera, BillboardSpriteHandle, EngineContext, FacingBillboardSpriteSystem, Mesh, SceneContext } from "babylon-lite";
import { getSpriteAtlasDataUrl, SPRITE_ATLAS_INFO } from "../_shared/sprite-atlas-image";
class Rig {
    private readonly camera: ArcRotateCamera;
    private alpha = 0;
    constructor(scene: SceneContext) {
        const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        scene.camera = camera;
        this.camera = camera;
    }
    tick(dt: number): void {
        this.alpha += dt;
        this.camera.alpha = this.alpha;
    }
}
class Marks {
    private readonly mesh: Mesh;
    constructor(engine: EngineContext, scene: SceneContext) {
        const mesh = createGround(engine, { width: 1, height: 1, subdivisions: 1 });
        setThinInstances(mesh, new Float32Array(32), 2);
        addToScene(scene, mesh);
        this.mesh = mesh;
    }
    stamp(index: number, x: number): void {
        setThinInstanceMatrix(this.mesh, index, composeMat4(x, 0, 0, 0, 0, 0, 1, 1, 1, 1));
    }
}
class Smoke {
    private readonly system: FacingBillboardSpriteSystem;
    private readonly live: BillboardSpriteHandle[] = [];
    constructor(system: FacingBillboardSpriteSystem) {
        this.system = system;
    }
    update(x: number): void {
        if (this.live.length === 0) this.live.push(addBillboardSprite(this.system, { position: [x, 0, 0], sizeWorld: [1, 1], frame: 0 }));
        const handle = this.live[0]!;
        if (x > 10) {
            removeBillboardSprite(handle);
            this.live.pop();
        } else {
            updateBillboardSprite(handle, { position: [x, 0, 0] });
        }
    }
}
const BUMPS = [{ r: 0.5 }, { r: 1 }];
function bumps(list: readonly { r: number }[]): { r: number }[] {
    return list.map((bump) => ({ r: bump.r * 2 }));
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const rig = new Rig(scene);
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    for (const bump of bumps(BUMPS)) {
        const sphere = createSphere(engine, { diameter: bump.r * 2, segments: 8 });
        addToScene(scene, sphere);
    }
    const ball = createSphere(engine, { diameter: 1, segments: 8 });
    addToScene(scene, ball);
    const { body } = createPhysicsAggregate(world, ball, PhysicsShapeType.SPHERE, { mass: 1 });
    const marks = new Marks(engine, scene);
    const atlas = await loadSpriteAtlas(engine, getSpriteAtlasDataUrl(), {
        gridSize: [SPRITE_ATLAS_INFO.cellWidthPx, SPRITE_ATLAS_INFO.cellHeightPx],
        sampling: "linear",
    });
    const system = createFacingBillboardSystem(atlas, { capacity: 4 });
    addBillboardSystemToScene(scene, system);
    const smoke = new Smoke(system);
    onBeforeRender(scene, () => {
        const velocity = getPhysicsBodyLinearVelocity(world, body);
        applyPhysicsBodyForce(world, body, { x: -velocity.x, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
        rig.tick(0.016);
        marks.stamp(0, velocity.x);
        smoke.update(velocity.x);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "racer-pieces.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    assert.match(
        cpp,
        /bbl::ir::vec3_value\(bbl::upstream::get_physics_body_linear_velocity\(/,
    );
    assert.match(cpp, /bbl::set_thin_instance_matrix\(/);
    assert.match(cpp, /bbl::update_billboard_sprite\(/);
    assert.match(cpp, /bbl::remove_billboard_sprite\(/);
});

test("folds a wgsl template of a helper-returned record's members into a sprite shader, and spells the template the run joins", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createGridSpriteAtlas, createSprite2DCustomShader, createSprite2DLayer, createSpriteRenderer, createTexture2DFromPixels, registerSpriteRenderer, startEngine, type EngineContext } from "babylon-lite";
import { wgsl } from "babylon-lite/shader/wgsl.js";
interface GameMap { width: number; height: number; tiles: Uint8Array; seen?: number }
function generateWorld(opts: { width?: number; height?: number } = {}): GameMap {
    const width = opts.width ?? 48;
    const height = opts.height ?? 48;
    const tiles = new Uint8Array(width * height);
    const map: GameMap = { width, height, tiles };
    map.seen = 0;
    return map;
}
const FRAGMENT = "fn shade() -> vec4<f32> { return vec4<f32>(FOG_W / FOG_H, 0.0, 0.0, 1.0); }";
function createFog(engine: EngineContext, world: GameMap) {
    const { width, height } = world;
    const white = createTexture2DFromPixels(engine, new Uint8Array([255, 255, 255, 255]), 1, 1);
    const atlas = createGridSpriteAtlas(white, { cellWidthPx: 1, cellHeightPx: 1 });
    const fragment = wgsl\`const FOG_W = \${width}.0;\\nconst FOG_H = \${height}.0;\\n\${FRAGMENT}\`;
    const shader = createSprite2DCustomShader({ fragment });
    return createSprite2DLayer(atlas, { capacity: 1, customShader: shader });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const world = generateWorld({ width: 96, height: 64 });
    const layer = createFog(engine, world);
    registerSpriteRenderer(createSpriteRenderer(engine, { layers: [layer] }));
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "wgsl-fog.ts" },
    );
    // The shader's text generation knows (96 by 64), its template still
    // spelled where the run joins it.
    assert.ok(
        JSON.stringify(manifest).includes(
            "const FOG_W = 96.0;\\nconst FOG_H = 64.0;",
        ),
    );
    assert.match(
        cpp,
        /std::string l\d+_fragment = bbl::js::concat\(std::string_view\("const FOG_W = "\), bbl::js::NumberPart\(l\d+_width\)/,
    );
});

test("reads the size of the engine's surface canvas a realm helper holds in a local", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine, type EngineContext } from "babylon-lite";
function pixelRatio(engine: EngineContext): number {
    const canvas = engine.canvas as HTMLCanvasElement;
    return (canvas.width || 1) / (canvas.clientWidth || 1);
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    window.addEventListener("resize", () => console.log(pixelRatio(engine)));
    canvas.dataset.ready = "true";
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "surface-helper.ts" },
        ),
    );
    assert.match(
        cpp,
        /(?:bbl::ui_canvas_width\(bbl::pal::window_document_engine\(\), bbl::ir::engine_canvas\(|bbl::canvas_backing_width\(\(\*stored_engine\)\))/,
    );
    assert.match(cpp, /bbl::canvas_client_width\(\(\*stored_engine\)\)/);
    buildIrNative(
        t,
        "ir-engine-native/surface-helper",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});

test("loads a texture whose URL frames a run-time name among the packaged files the frame matches", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-sheet-pattern-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
    );
    mkdirSync(join(directory, "sheets"));
    writeFileSync(join(directory, "sheets", "terrain.png"), png);
    writeFileSync(join(directory, "sheets", "units.png"), png);
    writeFileSync(join(directory, "sheets", "units.spec"), "[file]\n");
    const { cpp } = compileIrSource(
        `import { createEngine, createGridSpriteAtlas, createSprite2DLayer, createSpriteRenderer, loadTexture2D, registerSpriteRenderer, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const name = localStorage.getItem("sheet") ?? "terrain";
    const texture = await loadTexture2D(engine, \`sheets/\${name}.png\`);
    const atlas = createGridSpriteAtlas(texture, { cellWidthPx: 1, cellHeightPx: 1 });
    registerSpriteRenderer(createSpriteRenderer(engine, { layers: [createSprite2DLayer(atlas, { capacity: 1 })] }));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                { fileName: join(directory, "main.ts") },
            ),
            readAssetBytes: readAssetBytesSync,
        },
    );
    // The two PNGs the frame matches, selected by the URL the run spells.
    assert.match(cpp, /"sheets\/terrain\.png"/);
    assert.match(cpp, /"sheets\/units\.png"/);
    assert.doesNotMatch(cpp, /units\.spec/);
});

test("uploads a pixels texture's texels a queue write on the engine's device names", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createGridSpriteAtlas, createSprite2DLayer, createSpriteRenderer, createTexture2DFromPixels, registerSpriteRenderer, startEngine, type Texture2D } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const field = new Uint8Array(4 * 4 * 4);
    const fieldTex: Texture2D = createTexture2DFromPixels(engine, field, 4, 4);
    const device = engine._device;
    const upload = (): void => {
        device.queue.writeTexture({ texture: fieldTex.texture }, field as Uint8Array<ArrayBuffer>, { bytesPerRow: 16, rowsPerImage: 4 }, { width: 4, height: 4 });
    };
    const atlas = createGridSpriteAtlas(fieldTex, { cellWidthPx: 1, cellHeightPx: 1 });
    registerSpriteRenderer(createSpriteRenderer(engine, { layers: [createSprite2DLayer(atlas, { capacity: 1 })] }));
    window.addEventListener("pointerdown", () => {
        field[0] = 255;
        upload();
    });
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "pixels-upload.ts" },
    );
    assert.ok(manifest.features.includes("texture:pixels-writes"));
    assert.match(
        cpp,
        /bbl::update_pixels_texture\(\(\*stored_engine\), std::get<bbl::PixelsTexture>\(l\d+_fieldTex->ref\("fieldTex"\)\), bbl::ir::u8_array\(/,
    );
    buildIrNative(t, "ir-engine-native/pixels-upload", cpp, manifest.features);
});

test("picks a sprite in an optional chain's call, and renders layers a list the run builds holds", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addSprite2DIndex, createEngine, createGridSpriteAtlas, createSprite2DLayer, createSpriteRenderer, createTexture2DFromPixels, pickSprite2D, registerSpriteRenderer, startEngine, type Sprite2DLayer } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const texture = createTexture2DFromPixels(engine, new Uint8Array([255, 255, 255, 255]), 1, 1);
    const atlas = createGridSpriteAtlas(texture, { cellWidthPx: 1, cellHeightPx: 1 });
    const unit = createSprite2DLayer(atlas, { capacity: 4 });
    const index = addSprite2DIndex(unit, { positionPx: [0, 0], sizePx: [8, 8], frame: 0 });
    const layers: Sprite2DLayer[] = [];
    layers.push(unit);
    layers.push(createSprite2DLayer(atlas, { capacity: 1 }));
    registerSpriteRenderer(createSpriteRenderer(engine, { layers }));
    window.addEventListener("pointerdown", (event) => {
        console.log(pickSprite2D([unit], event.clientX, event.clientY)?.spriteIndex === index);
    });
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "sprite-pick-chain.ts" },
    );
    assert.match(cpp, /\(bbl::pick_sprite_2d\(/);
    buildIrNative(
        t,
        "ir-engine-native/sprite-pick-chain",
        cpp,
        manifest.features,
    );
});

test("pools a cloned glTF root's hierarchy, pins textures inertly, and loads a mapped URL list's element", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-pool-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "ship.glb"),
        buildGlb({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "ship", children: [1] }, { name: "hull" }],
        }),
    );
    const { cpp, manifest } = compileIrSource(
        `import { acquireTexture, addHierarchyInstance, addToScene, cloneTransformNode, createArcRotateCamera, createEngine, createHierarchyInstancePool, createSceneContext, loadGltf, loadTexture2D, registerScene, releaseTexture, setHierarchyInstanceCount, setHierarchyInstanceMatrix, startEngine } from "babylon-lite";
import type { SceneNode } from "babylon-lite";
const SHEETS = [{ file: "a.png" }, { file: "b.png" }] as const;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const result = await loadGltf(engine, "ship.glb");
    const root = cloneTransformNode(result.entities[0] as SceneNode);
    const pool = createHierarchyInstancePool(root, 4);
    const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const index = addHierarchyInstance(pool, matrix);
    setHierarchyInstanceMatrix(pool, index, matrix);
    setHierarchyInstanceCount(pool, pool.meshes.length > 0 ? 1 : 0);
    addToScene(scene, root);
    const urls = SHEETS.map((sheet) => \`https://example.com/\${sheet.file}\`);
    for (let i = 0; i < SHEETS.length; i++) {
        const texture = await loadTexture2D(engine, urls[i]!);
        acquireTexture(texture);
        releaseTexture(texture);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        },
    );
    assert.match(
        cpp,
        /bbl::create_hierarchy_instance_pool\([^;]*bbl::cloned_asset_container\(/,
    );
    assert.match(cpp, /bbl::set_hierarchy_instance_matrix\(/);
    assert.doesNotMatch(cpp, /acquire|release_texture/);
    buildIrNative(
        t,
        "ir-engine-native/hierarchy-instance-pool",
        cpp,
        manifest.features,
    );
});

test("writes a sprite layer's view zoom and position lanes", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createGridSpriteAtlas, createSprite2DLayer, createSpriteRenderer, createTexture2DFromPixels, registerSpriteRenderer, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const texture = createTexture2DFromPixels(engine, new Uint8Array([255, 255, 255, 255]), 1, 1);
    const atlas = createGridSpriteAtlas(texture, { cellWidthPx: 1, cellHeightPx: 1 });
    const layer = createSprite2DLayer(atlas, { capacity: 4 });
    const sr = createSpriteRenderer(engine, { layers: [layer] });
    registerSpriteRenderer(sr);
    const zoom = Number(location.search.slice(1)) || 1;
    layer.view.positionPx[0] = zoom * 2;
    layer.view.positionPx[1] = 3;
    layer.view.zoom = zoom;
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "sprite-view.ts" },
    );
    for (const pattern of [
        /\.sprite_layers, [^;]*\)\.view\.position_px\.x = static_cast<float>\(/,
        /\.sprite_layers, [^;]*\)\.view\.position_px\.y = static_cast<float>\(3\.0\);/,
        /\.sprite_layers, [^;]*\)\.view\.zoom = static_cast<float>\(/,
    ])
        assert.match(cpp, pattern);
    buildIrNative(t, "ir-engine-native/sprite-view", cpp, manifest.features);
});

test("sets a body's velocities and transform, places a child shape, and removes a body and a shape", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addPhysicsShapeChild, addToScene, createArcRotateCamera, createEngine, createHavokWorld, createPhysicsAggregate, createPhysicsShape, createSceneContext, createSphere, onBeforeRender, PhysicsShapeType, registerScene, releasePhysicsShape, removePhysicsBody, setPhysicsBodyAngularVelocity, setPhysicsBodyLinearVelocity, setPhysicsBodyTransform, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const ball = createSphere(engine, { diameter: 1, segments: 8 });
    addToScene(scene, ball);
    const { body } = createPhysicsAggregate(world, ball, PhysicsShapeType.SPHERE, { mass: 1 });
    const container = createPhysicsShape(world, { type: PhysicsShapeType.CONTAINER });
    const child = createPhysicsShape(world, { type: PhysicsShapeType.SPHERE, parameters: { radius: 0.5 } });
    addPhysicsShapeChild(world, container, child, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    let frames = 0;
    onBeforeRender(scene, () => {
        frames++;
        setPhysicsBodyLinearVelocity(world, body, { x: 1, y: 0, z: 0 });
        setPhysicsBodyAngularVelocity(world, body, { x: 0, y: frames, z: 0 });
        if (frames === 10) setPhysicsBodyTransform(world, body, { x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
        if (frames === 20) {
            removePhysicsBody(world, body);
            releasePhysicsShape(world, child);
        }
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "physics-rows.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /bbl::upstream::add_physics_shape_child\([^;]*bbl::js::Nullable<bbl::Vec3d>\{bbl::Vec3d\{0\.0, 1\.0, 0\.0\}\}, bbl::js::Nullable<bbl::Vec4d>\{bbl::Vec4d\{0\.0, 0\.0, 0\.0, 1\.0\}\}, bbl::js::Nullable<bbl::Vec3d>\{\}\)/,
        /bbl::upstream::set_physics_body_velocity\([^;]*, false\)/,
        /bbl::upstream::set_physics_body_velocity\([^;]*, true\)/,
        /bbl::upstream::set_physics_body_transform\([^;]*, bbl::Vec4d\{0\.0, 0\.0, 0\.0, 1\.0\}\)/,
        /bbl::upstream::remove_physics_body\(/,
        /bbl::upstream::release_physics_shape\(/,
    ])
        assert.match(cpp, pattern);
});

test("stores a camera's fov compounded each frame and reads a lane of a scene node that may be absent", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-node-lane-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "car.glb"),
        buildGlb({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "car", translation: [0, 2, 0] }],
        }),
    );
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, loadGltf, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { TransformNode } from "babylon-lite";
function find(root: TransformNode, name: string): TransformNode | null {
    return root.name === name ? root : null;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const container = await loadGltf(engine, "car.glb");
    addToScene(scene, container);
    const body = find(container.entities[0] as TransformNode, "car");
    const rest = body?.position.y ?? 0;
    onBeforeRender(scene, () => {
        camera.fov += (0.8 + rest - camera.fov) * 0.1;
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        },
    );
    assert.match(cpp, /\.fov = [^;]*\.fov \+ \(/);
    assert.match(cpp, /bbl::scene_node_position\([^;]*\)\.y/);
});

test("reads a media query, focuses the canvas and leaves its tabIndex the native surface's in a window application", () => {
    const { cpp } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    canvas.tabIndex = 0;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const touch = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
    scene.camera = createArcRotateCamera(touch ? 1 : 0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    canvas.focus();
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "media-focus.ts" },
    );
    assert.match(cpp, /bbl::pal::create_media_query\(/);
    assert.match(cpp, /\)->matches\(\)/);
    // The window's canvas is a retained element: the UI focuses it.
    assert.match(cpp, /bbl::ui_focus\(/);
    assert.doesNotMatch(cpp, /bbl::focus_canvas\(/);
    assert.doesNotMatch(cpp, /tabIndex|tab_index/);
});

test("navigates to another query by storing location.search, in a timer's callback", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const query = new URLSearchParams(location.search);
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    window.addEventListener("keydown", () => {
        query.set("resolution", "128");
        window.setTimeout(() => {
            location.search = query.toString();
        }, 250);
    });
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "navigate-search.ts" },
        ),
    );
    // The store navigates; the live search is no C++ lvalue.
    assert.match(cpp, /bbl::pal::window_location_set_search\(/);
    assert.doesNotMatch(cpp, /window_location_search\([^)]*\) = /);
});

test("drops what only another query reaches where no navigation leaves the page's query", () => {
    const compiled = (target: string): string =>
        compileIrSource(
            `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
function withoutQuality(href: string): string {
    const url = new URL(href);
    url.searchParams.delete("quality");
    return url.href;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const query = new URLSearchParams(location.search);
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    if (query.has("debug")) canvas.dataset.probe = "on";
    window.addEventListener("keydown", () => { location.replace(${target}); });
    window.addEventListener("keyup", () => { location.reload(); });
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
            hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                { fileName: "navigate-own.ts" },
            ),
        ).cpp;
    for (const kept of [
        "withoutQuality(location.href)",
        "location.pathname",
        '"/#camera"',
    ]) {
        const cpp = compiled(kept);
        assert.match(cpp, /bbl::pal::window_location_assign\(/);
        assert.doesNotMatch(cpp, /window_location_search|"probe"/);
    }
    for (const moved of [
        'location.pathname + "?debug"',
        "String(performance.now())",
    ]) {
        const cpp = compiled(moved);
        assert.match(cpp, /bbl::pal::window_location_search\(/);
        assert.match(cpp, /probe/);
    }
});

test("adds and removes a media query list's change listener by the function's identity", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    let query: MediaQueryList | null = null;
    const watch = (): void => {
        query?.removeEventListener("change", watch);
        query = window.matchMedia(\`(resolution: \${devicePixelRatio}dppx)\`);
        query.addEventListener("change", watch);
        console.log(query.matches);
    };
    watch();
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "media-listener.ts" },
    );
    assert.match(cpp, /->remove_change_listener\(bbl::ir::listener_identity\(/);
    assert.match(
        cpp,
        /\[&\]\(const bbl::ir::Value& listener\) \{ [^;]*->add_change_listener\(bbl::ir::listener_identity\(listener\), bbl::ir::void_callback\(listener\)\); \}/,
    );
});

test("loads a texture whose URL a record entry's field gives, the entry a key the run selects, among the packaged candidates on every path", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, loadTexture2D, registerScene, startEngine } from "babylon-lite";
const ASSETS = {
    stone: { color: "https://example.com/stone.png" },
    wall: { color: "https://example.com/wall.png" },
} as const;
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const load = (asset: keyof typeof ASSETS) => {
        const urls = ASSETS[asset];
        return Promise.all([loadTexture2D(engine, urls.color, { srgb: false })]);
    };
    const [color] = await load("stone");
    const material = createStandardMaterial();
    material.diffuseTexture = color;
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
    canvas.addEventListener("pointerdown", (event) => {
        void load(event.button === 0 ? "stone" : "wall");
    });
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "selected-textures.ts" },
    );
    // One load, its URL looked up among both packaged files at run time.
    assert.equal(cpp.match(/bbl::load_file_texture\(/g)?.length, 1);
    assert.match(
        cpp,
        /for \(const auto& \[source, output\] : std::array<std::pair<std::string_view, std::string_view>, 2>\{\{\{"https:\/\/example\.com\/stone\.png", "[^"]+"\}, \{"https:\/\/example\.com\/wall\.png", "[^"]+"\}\}\}\)/,
    );
});

test("inlines per call site the helpers that carry records of engine objects, and a record's field calls of a material helper", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createSolidTexture2D, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Mesh, PbrMaterialProps } from "babylon-lite";
interface Pair { floor: Mesh; back: Mesh }
interface Materials { floor: PbrMaterialProps; back: PbrMaterialProps }
function surface(engine: EngineContext, rough: boolean): PbrMaterialProps {
    return createPbrMaterial({ ormTexture: createSolidTexture2D(engine, 1, rough ? 0.8 : 0.1, 0, 1), environmentIntensity: rough ? 0.35 : 1 });
}
function pair(engine: EngineContext, size: number): Pair {
    const floor = createBox(engine, size);
    return { floor, back: createBox(engine, size * 2) };
}
function dress(scene: ReturnType<typeof createSceneContext>, faces: Pair, materials: Materials): void {
    faces.floor.material = materials.floor;
    faces.back.material = materials.back;
    addToScene(scene, faces.floor);
    addToScene(scene, faces.back);
}
function dull(engine: EngineContext, materials: Materials): void {
    materials.floor.ormTexture = createSolidTexture2D(engine, 1, 0.01, 1, 1);
    materials.back.environmentIntensity = 0;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const left: Materials = { floor: surface(engine, true), back: surface(engine, false) };
    const right: Materials = { floor: surface(engine, true), back: surface(engine, false) };
    const leftFaces = pair(engine, 1);
    const rightFaces = pair(engine, 2);
    dull(engine, left);
    dull(engine, right);
    dress(scene, leftFaces, left);
    dress(scene, rightFaces, right);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "inline-helpers.ts" },
    );
    // Each call its own creations: four materials, four boxes, no helper left.
    assert.equal(cpp.match(/bbl::create_pbr_material\(/g)?.length, 4);
    assert.equal(cpp.match(/bbl::create_box\(/g)?.length, 4);
    assert.doesNotMatch(cpp, /\b\w+_(surface|pair|dress|dull)\(/);
    // A scene-code PBR material's ORM slot before registration, and the
    // environment intensity with the lane keeping the program's own number.
    assert.match(cpp, /bbl::set_pbr_texture\([^;]*MaterialTextureSlot::orm/);
    assert.match(
        cpp,
        /\.environment_intensity = static_cast<float>\(\*\([^;]*\.source_environment_intensity = /,
    );
});

test("spells a heightfield, the world's gravity, an aggregate's built shape and geometry a helper's record holds", () => {
    const { cpp } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createHeightFieldShape, createPhysicsAggregate, createPhysicsBody, createPhysicsShape, createSceneContext, PhysicsMotionType, PhysicsShapeType, registerScene, setPhysicsBodyShape, setPhysicsGravity, startEngine } from "babylon-lite";
import type { PhysicsShapeParameters } from "babylon-lite";
const BOX_PARAMS: PhysicsShapeParameters = { center: { x: 0, y: 0, z: 0 }, extents: { x: 2, y: 2, z: 2 } };
const SPHERE_PARAMS: PhysicsShapeParameters = { center: { x: 0, y: 1, z: 0 }, radius: 1 };
function params(type: PhysicsShapeType): PhysicsShapeParameters {
    return type === PhysicsShapeType.BOX ? BOX_PARAMS : SPHERE_PARAMS;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: 0, z: 0 });
    const ground = createBox(engine, 10);
    addToScene(scene, ground);
    const groundShape = createHeightFieldShape(world, { groundMesh: ground });
    const groundBody = createPhysicsBody(world, ground, PhysicsMotionType.STATIC);
    setPhysicsBodyShape(world, groundBody, groundShape);
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const geometry = params(PhysicsShapeType.BOX);
    createPhysicsAggregate(world, box, PhysicsShapeType.BOX, { mass: 1, center: geometry.center, extents: geometry.extents });
    const ball = createBox(engine, 1);
    addToScene(scene, ball);
    const shape = createPhysicsShape(world, { type: PhysicsShapeType.SPHERE, parameters: params(PhysicsShapeType.SPHERE) });
    createPhysicsAggregate(world, ball, PhysicsShapeType.SPHERE, { mass: 1, shape });
    await registerScene(scene);
    await startEngine(engine);
    setPhysicsGravity(world, { x: 0, y: -9.8, z: 0 });
}
main().catch(console.error);
`,
        { fileName: "physics-heightfield.ts" },
    );
    assert.match(
        cpp,
        /bbl::upstream::create_physics_heightfield_from_ground\(\w+, \w+\)/,
    );
    // An omitted world position is the pin's absent one.
    assert.match(
        cpp,
        /bbl::upstream::set_physics_gravity\(\w+, [^;]+, bbl::js::Nullable<[^>]+>\{\}\)/,
    );
    // The built shape's handle, in place of one from geometry.
    assert.match(cpp, /PhysicsAggregateOptions\{[^;]*\w+\.handle, /);
    // A record the run holds as a shape's parameters, read once, each
    // lane absent where it is nullish (the pin's `??`).
    assert.match(
        cpp,
        /\[&\]\(const bbl::ir::Value& (\w+)\) \{ return bbl::upstream::PhysicsShapeParameters\{\.\w+ = \[&\]\(const bbl::ir::Value& (\w+)\) \{ return bbl::ir::is_nullish\(\2\)/,
    );
    assert.equal(
        cpp.match(/bbl::upstream::create_physics_aggregate\(/g)?.length,
        2,
    );
});

test("binds bodies and child shapes to scene-node parameters whose calls pass meshes and transform nodes", () => {
    const source = (
        extra: string,
    ) => `import HavokPhysics from "@babylonjs/havok";
import { addPhysicsShapeChildFromParent, addToScene, createArcRotateCamera, createBox, createEngine, createHavokWorld, createPhysicsBody, createPhysicsShape, createSceneContext, createTransformNode, PhysicsMotionType, PhysicsShapeType, registerScene, startEngine } from "babylon-lite";
import type { PhysicsWorld, SceneNode } from "babylon-lite";
function bind(world: PhysicsWorld, node: SceneNode): void {
    createPhysicsBody(world, node, PhysicsMotionType.DYNAMIC);
}
function helper(parent: SceneNode, name: string): SceneNode {
    const made = createTransformNode(name);
    made.parent = parent;
    parent.children.push(made);
    return made;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const root = createTransformNode("root");
    addToScene(scene, root);
    const container = createPhysicsShape(world, { type: PhysicsShapeType.CONTAINER });
    const head = helper(root, "head");
    const sphere = createPhysicsShape(world, { type: PhysicsShapeType.SPHERE, parameters: { center: { x: 0, y: 0, z: 0 }, radius: 0.5 } });
    addPhysicsShapeChildFromParent(world, container, root, sphere, head);
    bind(world, box);
    bind(world, root);
    ${extra}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source(""), { fileName: "node-kinds.ts" });
    // `parent` is a transform node at every call: read as one.
    assert.match(
        cpp,
        /bbl::push_transform_node_child\([^;]*, std::get<bbl::TransformNodeHandle>\(\w+\), /,
    );
    // `head` is what the helper's one return is, a transform node, held
    // as the union the helper returns.
    assert.match(
        cpp,
        /bbl::upstream::add_physics_shape_child_from_parent\(\w+, \w+, bbl::upstream::physics_node\(\w+\), \w+, std::visit\(/,
    );
    // `node` is a mesh or a transform node: the union visited.
    assert.match(
        cpp,
        /bbl::upstream::create_physics_body\(\w+, std::visit\(\[\]\(const auto& held\) -> bbl::upstream::PhysicsNodeRef/,
    );
    // A node of a kind no call settles refuses.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    'const loose = JSON.parse("null") as SceneNode; bind(world, loose);',
                ),
                { fileName: "node-kinds-loose.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "createPhysicsBody binds a body to a scene node: a mesh or a transform node.",
    );
});

test("reaches createEngine's sample count, pixel ratio cap and required limits", () => {
    const result = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1, maxDevicePixelRatio: 2, requiredLimits: { maxColorAttachmentBytesPerSample: 64, maxBindGroups: undefined } });
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "engine-options.ts" },
    );
    assert.equal(result.manifest.engineMsaaSamples, 1);
    assert.match(
        result.cpp,
        /bbl::create_engine\(bbl::EngineOptions\{"[^"]*", 1280, 720, 0, 2, std::vector<std::pair<std::string, double>>\{\{"maxColorAttachmentBytesPerSample", 64\.0\}\}\}\)/,
    );
    assert.throws(
        () =>
            compileIrSource(
                `import { createEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    await createEngine(canvas, { msaaSamples: 2 });
}
main().catch(console.error);
`,
                { fileName: "engine-samples.ts" },
            ),
        /msaaSamples: 1 or 4 only/,
    );
});

test("refuses an engine's floating origin without its high-precision matrix, as the pin does", () => {
    assert.throws(
        () =>
            compileIrSource(
                `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { useFloatingOrigin: true });
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
                { fileName: "floating-origin.ts" },
            ),
        /useFloatingOrigin requires useHighPrecisionMatrix/,
    );
});

test("records a mesh's receiveShadows store for composition", () => {
    const records = (store: string) =>
        JSON.stringify(
            compileIrSource(
                engineProgram(
                    `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    ${store}
    addToScene(scene, sphere);`,
                    {
                        imports: [
                            "addToScene",
                            "createArcRotateCamera",
                            "createSphere",
                        ],
                    },
                ),
                { fileName: "receive-shadows.ts" },
            ).manifest,
        );
    assert.match(
        records("sphere.receiveShadows = false;"),
        /"shadowReceiverMeshes":\[\],"dynamicShadowReceivers":false/,
    );
    assert.match(
        records("sphere.receiveShadows = true;"),
        /"shadowReceiverMeshes":\[0\],"dynamicShadowReceivers":false/,
    );
    assert.match(
        records("sphere.receiveShadows = Math.random() > 0.5;"),
        /"shadowReceiverMeshes":\[\],"dynamicShadowReceivers":true/,
    );
});

test("records a PBR alpha store's blending for composition", () => {
    const records = (store: string) =>
        JSON.stringify(
            compileIrSource(
                engineProgram(
                    `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    const material = createPbrMaterial({ metallicFactor: 0.5 });
    ${store}
    sphere.material = material;
    addToScene(scene, sphere);`,
                    {
                        imports: [
                            "addToScene",
                            "createArcRotateCamera",
                            "createPbrMaterial",
                            "createSphere",
                        ],
                    },
                ),
                { fileName: "pbr-alpha.ts" },
            ).manifest,
        );
    assert.doesNotMatch(records(""), /"alphaBelowOne"/);
    assert.match(records("material.alpha = 0.5;"), /"alphaBelowOne":\[true\]/);
    assert.match(
        records("material.alpha = Math.random();"),
        /"alphaBelowOne":\[true,false\]/,
    );
});

test("creates a PBR material from props evaluated at run time, in source order, before the creation", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const channel = canvas.width > 0 ? 0.25 : 0.75;
    const box = createBox(engine);
    box.material = createPbrMaterial({
        baseColorTexture: createSolidTexture2D(engine, 0.2, 0.6, 1, 1),
        baseColorFactor: [channel, 0.4, 0.9, 1],
        environmentIntensity: 0.5,
    });
    addToScene(scene, box);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createPbrMaterial",
                    "createSolidTexture2D",
                ],
            },
        ),
        { fileName: "pbr-props.ts" },
    );
    const texture = cpp.indexOf(
        "const bbl::StoredTexture pbr_props_0_baseColorTexture = bbl::StoredTexture{bbl::solid_texture_file(bbl::create_solid_texture(",
    );
    const channel = cpp.indexOf(
        "const double pbr_props_0_baseColorFactor_0 = l3_channel;",
    );
    const creation = cpp.indexOf("bbl::create_pbr_material(");
    assert.ok(texture >= 0 && texture < channel && channel < creation, cpp);
    assert.ok(
        cpp.includes(
            ".base_color_factor = bbl::Color4{static_cast<float>(pbr_props_0_baseColorFactor_0), ",
        ),
        cpp,
    );
    assert.ok(cpp.includes(".environment_intensity = 0.5f"), cpp);
    assert.ok(cpp.includes(".source_environment_intensity = 0.5;"), cpp);
    assert.ok(
        cpp.includes(
            "bbl::MaterialTextureSlot::base_color, pbr_props_0_baseColorTexture);",
        ),
        cpp,
    );
});

test("refuses a PBR base colour factor the program keeps an array of", () => {
    assert.throws(
        () =>
            compileIrSource(
                engineProgram(
                    `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const color = [1, 0, 0, 1];
    const box = createBox(engine);
    box.material = createPbrMaterial({ baseColorFactor: color });
    color[1] = 1;
    addToScene(scene, box);`,
                    {
                        imports: [
                            "addToScene",
                            "createArcRotateCamera",
                            "createBox",
                            "createPbrMaterial",
                        ],
                    },
                ),
                { fileName: "pbr-kept-factor.ts" },
            ),
        /baseColorFactor is an array literal of four channels here/,
    );
});

test("configures a scene's default render task and its samples", () => {
    const scene = (engineOptions: string, options: string) =>
        compileIrSource(
            `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas${engineOptions});
    const keep = canvas.width > 0;
    const scene = createSceneContext(engine${options});
    void keep;
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine, 1));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
            { fileName: "scene-defaults.ts" },
        ).cpp;
    assert.ok(
        !scene("", "").includes("configure_scene_render_defaults"),
        scene("", ""),
    );
    assert.ok(
        scene("", ", { defaultRenderTask: false }").includes(
            "bbl::configure_scene_render_defaults(bbl::create_scene_context(l1_engine), false, 4u)",
        ),
    );
    assert.ok(
        scene(", { msaaSamples: 1 }", "").includes(
            "bbl::configure_scene_render_defaults(bbl::create_scene_context(l1_engine), true, 1u)",
        ),
    );
    assert.match(
        scene("", ", { defaultRenderTask: keep }"),
        /configure_scene_render_defaults\(bbl::create_scene_context\(l1_engine\), l\d+_keep, 4u\)/,
    );
});

test("creates a shadow generator on its light from its factory's row, its casters recorded", () => {
    const source = (
        casters: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createGround, createPcfSpotlightShadowGenerator, createSceneContext, createSpotLight, registerSceneWithShadowSupport, setShadowTaskCasterMeshes, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    scene.camera = camera;
    const ground = createGround(engine, { width: 10, height: 10 });
    ground.receiveShadows = true;
    addToScene(scene, ground);
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const light = createSpotLight([0, 5, 0], [0, -1, 0], 1.2, 2);
    addToScene(scene, light);
    light.shadowGenerator = createPcfSpotlightShadowGenerator(engine, light, { mapSize: 512, near: camera.nearPlane });
    ${casters}
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source("setShadowTaskCasterMeshes(light.shadowGenerator, [box]);"),
        { fileName: "spot-shadow.ts" },
    );
    assert.ok(
        cpp.includes(
            ".shadow_generator = [&] { const auto shadow_options_0_near = ",
        ),
        cpp,
    );
    assert.ok(
        cpp.includes(
            "return bbl::create_pcf_spotlight_shadow_generator(l1_engine, l6_light, ",
        ),
        cpp,
    );
    assert.ok(cpp.includes("bbl::PcfSpotShadowOptions{512u, "), cpp);
    assert.ok(cpp.includes("std::vector<bbl::MeshHandle>{l5_box}"), cpp);
    assert.ok(cpp.includes("bbl::register_scene_with_shadow_support("), cpp);
    const records = (casters: string) =>
        JSON.stringify(
            compileIrSource(source(casters), {
                fileName: "spot-shadow.ts",
            }).manifest,
        );
    assert.match(
        records("setShadowTaskCasterMeshes(light.shadowGenerator, [box]);"),
        /"shadowGenerators":\[\{"kind":"pcf-spot","lightIndex":0,"casters":\[\{"meshIndex":1,/,
    );
    assert.match(
        records(
            "const casters = [box]; setShadowTaskCasterMeshes(light.shadowGenerator, casters);",
        ),
        /"dynamicCasters":true/,
    );
    // Out of run order, a list the run builds records the same dynamic
    // casters at every call; an array literal names each call's meshes.
    const perFrame = (list: string) =>
        source(
            `const shadows = light.shadowGenerator;
    setShadowTaskCasterMeshes(shadows, [box]);
    onBeforeRender(scene, () => {
        ${list}
        setShadowTaskCasterMeshes(shadows, next);
    });`,
        ).replace(
            "registerSceneWithShadowSupport,",
            "onBeforeRender, registerSceneWithShadowSupport,",
        );
    const dynamic = compileIrSource(
        perFrame(
            "const next: (typeof box)[] = []; if (Math.random() > 0.5) next.push(box);",
        ),
        { fileName: "per-frame-casters.ts" },
    ).manifest;
    assert.match(JSON.stringify(dynamic), /"dynamicCasters":true/);
    assert.throws(
        () =>
            compileIrSource(
                perFrame("const next = 0;").replace(
                    "shadows, next",
                    "shadows, [box]",
                ),
                {
                    fileName: "per-frame-literal.ts",
                },
            ),
        /records per call, where the engine reach does not walk it once in run order/,
    );
});

test("restricts lights to the meshes their ids name, and refuses an id written after a light's set", () => {
    const source = (
        after: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createGround, createPointLight, createSceneContext, registerScene, startEngine } from "babylon-lite";
import type { LightBase } from "babylon-lite";
const PLANE = { width: 2, height: 3, subdivisions: 2 };
function restrict(light: LightBase, ids: readonly string[]): void {
    light.includedOnlyMeshIds = new Set(ids);
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    box.id = "box";
    const ground = createGround(engine, PLANE);
    ground.id = "ground";
    const left = createPointLight([-1, 2, 0], 0.5);
    const right = createPointLight([1, 2, 0], 0.5);
    const both = ["box", "ground"];
    restrict(left, ["box"]);
    restrict(right, [...both]);
    ${after}
    addToScene(scene, left);
    addToScene(scene, right);
    addToScene(scene, box);
    addToScene(scene, ground);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "restricted.ts",
    });
    assert.match(
        cpp,
        /\(\w+_engine\.meshes, \w+_box\)\.id = std::string\("box"\);/,
    );
    assert.match(
        cpp,
        /\.included_mesh_ids = bbl::ir::light_mesh_ids\(bbl::ir::box_native\(bbl::js::Set<std::string>\(/,
    );
    assert.match(cpp, /bbl::create_ground\(/);
    assert.ok(manifest.features.includes("light:included-meshes"));
    assert.throws(
        () =>
            compileIrSource(source('box.id = "late";'), {
                fileName: "late.ts",
            }),
        /A mesh id written after a light's includedOnlyMeshIds, which/,
    );
});
test("adds the lights of an array literal through a for...of in run order, a shadow generator's light among them", () => {
    const source = (
        added: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createHemisphericLight, createPcfSpotlightShadowGenerator, createSceneContext, createSpotLight, registerSceneWithShadowSupport, setShadowTaskCasterMeshes, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const ambient = createHemisphericLight([0, 1, 0], 0.5);
    const spot = createSpotLight([0, 5, 0], [0, -1, 0], 1.2, 2);
    const lights = [ambient, spot] as const;
    ${added}
    spot.shadowGenerator = createPcfSpotlightShadowGenerator(engine, spot, { mapSize: 512 });
    setShadowTaskCasterMeshes(spot.shadowGenerator, [box]);
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    assert.match(
        JSON.stringify(
            compileIrSource(
                source("for (const light of lights) addToScene(scene, light);"),
                { fileName: "lights.ts" },
            ).manifest,
        ),
        /"shadowGenerators":\[\{"kind":"pcf-spot","lightIndex":1,/,
    );
    assert.throws(
        () =>
            compileIrSource(source("addToScene(scene, ambient);"), {
                fileName: "lights.ts",
            }),
        (error: Error) =>
            error.name === "CompileError" &&
            /lights\.ts:\d+:\d+: A shadow generator's light was never added to the scene\./.test(
                error.message,
            ),
    );
});

test("reaches the frame graph's transmission store and a DDS environment background through their owners", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, getFrameGraph, registerScene, startEngine, type RenderTask } from "babylon-lite";
import { addDdsEnvironmentBackground } from "babylon-lite/material/pbr/background-dds-environment.js";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    (getFrameGraph(scene)._tasks[0] as RenderTask)._config.transmission = { copyCount: 1 };
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addDdsEnvironmentBackground(scene, { groundTextureUrl: "ground.png", skyboxUrl: "sky.dds", skyboxSize: 1000, enableNoise: false });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "transmission.ts" },
    );
    for (const pattern of [
        /bbl::enable_scene_transmission\(\w+\)/,
        /bbl::add_dds_environment_background\(\w+, bbl::DdsEnvironmentBackgroundOptions\{.+, .+, 1000\.0, false\}\)/,
    ])
        assert.match(cpp, pattern);
    for (const feature of [
        "renderer:transmission",
        "background:dds-environment",
        "background:skybox",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    assert.doesNotMatch(cpp, /_tasks|_config/);
});

test("reaches a line system of polylines generation knows through its owners", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createLineSystem, createSceneContext, registerScene, startEngine } from "babylon-lite";
const LINES = [[{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }]] as const;
const COLORS = [[{ r: 1, g: 0, b: 0, a: 1 }, { r: 0, g: 1, b: 0, a: 0.5 }]] as const;
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createLineSystem(engine, { name: "lines", lines: LINES, colors: COLORS }));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "line-system.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_line_system\(\w+, "lines", std::vector<std::vector<bbl::Vec3>>\{\{bbl::Vec3\{0\.0f, 0\.0f, 0\.0f\}, bbl::Vec3\{1\.0f, 1\.0f, 0\.0f\}\}\}, std::vector<std::vector<bbl::Vec4>>\{\{.+\}\}, bbl::create_shader_material\(\w+, \d+u\)\)/,
    );
    for (const feature of ["mesh:lines", "mesh:from-data", "material:shader"])
        assert.ok(manifest.features.includes(feature), feature);
});

test("folds a grid material from its options through the grid factory", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const ground = createGround(engine, { width: 4, height: 4 });
    ground.material = createGridMaterial({ gridRatio: 0.5, mainColor: [0, 0, 0], antialias: true });
    addToScene(scene, ground);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createGridMaterial",
                    "createGround",
                ],
            },
        ),
        { fileName: "grid.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_shader_material\(\w+, \d+u\).*bbl::set_shader_uniform_value\(/s,
    );
    assert.ok(manifest.features.includes("material:shader"));
});

test("reaches an image skybox's faces and a glTF variant selection through their owners", () => {
    const skybox = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await loadSkybox(scene, "textures/skybox", ".jpg");`,
            { imports: ["createArcRotateCamera", "loadSkybox"] },
        ),
        { fileName: "skybox.ts" },
    );
    assert.match(
        skybox.cpp,
        /bbl::load_image_skybox\(\w+, std::array<std::string, 6>\{(?:[^,}]+, ){5}[^,}]+\}, 100\.0\)/,
    );
    assert.equal(skybox.manifest.assets.length, 6);
    const variant = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const container = await loadGltf(engine, "shoe.glb");
    selectVariant(container, "beach");
    addToScene(scene, container);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "loadGltf",
                    "selectVariant",
                ],
            },
        ),
        { fileName: "variant.ts" },
    );
    assert.ok(variant.manifest.features.includes("loader:gltf-variants"));
    assert.equal(variant.manifest.assets[0]?.selectedVariant, "beach");
    assert.doesNotMatch(variant.cpp, /selectVariant|beach/);
});

test("keeps a glTF variant selection on the asset it names", () => {
    const compile = (body: string) =>
        compileIrSource(
            engineProgram(
                `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
${body}`,
                {
                    imports: [
                        "addToScene",
                        "createArcRotateCamera",
                        "loadGltf",
                        "selectVariant",
                    ],
                },
            ),
            { fileName: "variant.ts" },
        );
    const { manifest } =
        compile(`    const first = await loadGltf(engine, "shoe.glb");
    const second = await loadGltf(engine, "hat.glb");
    selectVariant(second, "beach");
    addToScene(scene, first);
    addToScene(scene, second);`);
    assert.deepEqual(
        manifest.assets.map(({ source, selectedVariant }) => [
            source,
            selectedVariant,
        ]),
        [
            ["shoe.glb", undefined],
            ["hat.glb", "beach"],
        ],
    );
    const load = (name: string) =>
        `    const ${name} = await loadGltf(engine, "shoe.glb");\n`;
    const select = `    selectVariant(first, "beach");\n`;
    const add = `    addToScene(scene, first);
    addToScene(scene, second);`;
    for (const body of [
        load("first") + load("second") + select + add,
        load("first") + select + load("second") + add,
    ])
        assert.throws(
            () => compile(body),
            /is loaded more than once, and selectVariant on one of its containers/,
        );
});

test("reaches enableMirroredMeshes through the operations table", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine));
    await enableMirroredMeshes(scene);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "enableMirroredMeshes",
                ],
            },
        ),
        { fileName: "mirrored.ts" },
    );
    assert.match(cpp, /bbl::enable_mirrored_meshes\(\w+\)/);
    assert.ok(manifest.features.includes("mesh:mirrored"));
});

test("reaches a mesh's thin-instance pool and its colors through their records", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    const matrices = new Float32Array(32);
    setThinInstances(box, matrices, 2);
    setThinInstanceColors(box, new Float32Array(8));
    enableThinInstanceGpuCulling(box);
    addToScene(scene, box);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "enableThinInstanceGpuCulling",
                    "setThinInstanceColors",
                    "setThinInstances",
                ],
            },
        ),
        { fileName: "thin-instances.ts" },
    );
    for (const pattern of [
        /bbl::set_thin_instances\(\w+, \w+, bbl::ir::typed_array_of<float, double>\(\w+, "setThinInstances"\), 2\.0\)/,
        /bbl::set_thin_instance_colors\(\w+, \w+, (?:bbl::ir::typed_array<float>\(.+, "setThinInstanceColors"\)|bbl::ir::native_typed_of_length<float>\(8\.0\))\)/,
        /bbl::enable_thin_instance_gpu_culling\(\w+, \w+, true\)/,
    ])
        assert.match(cpp, pattern);
    for (const feature of [
        "mesh:thin-instances",
        "mesh:thin-instance-colors",
        "mesh:thin-instance-gpu-culling",
    ])
        assert.ok(manifest.features.includes(feature), feature);
});

test("keeps only the branch an if takes where generation settles its condition", () => {
    const program = (
        condition: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, registerScene, setSubtreeVisible, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const debug = new URLSearchParams(window.location.search).get("debug") === "1";
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine);
    if (${condition}) {
        await import("./debug-helpers.js");
    } else {
        setSubtreeVisible(box, false);
    }
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    for (const condition of [
        "debug",
        'location.search === "?debug"',
        "!(2 > 1)",
    ]) {
        // The import's branch is gone; the other is taken.
        const { manifest } = compileIrSource(program(condition), {
            fileName: "prune.ts",
        });
        assert.ok(manifest.features.includes("mesh:visible"), condition);
    }
});

test("records a scene's tone-mapping enable write for composition", () => {
    const program = (store: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    ${store}`,
            { imports: ["createArcRotateCamera"] },
        );
    const mutable = (store: string) =>
        JSON.stringify(
            compileIrSource(program(store), {
                fileName: "tone-mapping.ts",
            }).manifest,
        ).includes('"mutableToneMappingEnabled":true');
    assert.equal(
        mutable("scene.imageProcessing.toneMappingEnabled = false;"),
        true,
    );
    assert.equal(mutable(""), false);
    // The curve a scene selects is the pinned record composition splices.
    const curve = JSON.stringify(
        compileIrSource(
            program(
                "scene.imageProcessing.toneMapping = StandardToneMapping;",
            ).replace(
                "registerScene, startEngine",
                "registerScene, StandardToneMapping, startEngine",
            ),
            { fileName: "tone-mapping-curve.ts" },
        ).manifest,
    );
    assert.ok(curve.includes('"toneMappings":["StandardToneMapping"]'), curve);
});

test("reads a scene's animation groups as an array of their handles", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    addToScene(scene, await loadGltf(engine, "https://example.com/model.glb"));
    const seek = 0 / 0;
    for (const g of scene.animationGroups) {
        goToFrame(g, seek * 60);
        pauseAnimation(g);
    }`,
            {
                imports: [
                    "addToScene",
                    "goToFrame",
                    "loadGltf",
                    "pauseAnimation",
                ],
            },
        ),
        { fileName: "animation-groups.ts" },
    );
    for (const pattern of [
        /bbl::ir::box_native\(\w+\.animation_groups\)/,
        // A frame generation folds to NaN is the limit it is.
        /bbl::go_to_frame\(\w+, \w+, std::numeric_limits<double>::quiet_NaN\(\), false\)/,
        /bbl::pause_animation\(\w+, \w+\)/,
    ])
        assert.match(cpp, pattern);
});

test("stores a glTF group's speed ratio through its writer, refusing where the program has property groups", () => {
    const source = (body: string, extra = "") =>
        `import { addToScene, createEngine, createSceneContext, loadGltf, registerScene, startEngine${extra} } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    addToScene(scene, await loadGltf(engine, "https://example.com/model.glb"));
${body}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source(
            "    for (const g of scene.animationGroups) g.speedRatio = 0.5;",
        ),
        { fileName: "speed-ratio.ts" },
    );
    assert.match(cpp, /bbl::set_animation_speed_ratio\(\w+, \w+, 0\.5\);/);
    for (const feature of [
        "animation:gltf-groups",
        "animation:gltf-group-speed",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    for (const [body, extra, detail] of [
        [
            "    for (const g of scene.animationGroups) g.speedRatio *= 2;",
            "",
            "Compound assignment is not supported for speedRatio.",
        ],
        [
            `    const box = createBox(engine);
    addToScene(scene, box);
    const clip = createPropertyAnimationClip("slide", [{ path: "position.x", keys: [{ frame: 0, value: 0 }, { frame: 60, value: 2 }] }]);
    createPropertyAnimationGroup(createAnimationManager(), box, clip, { loop: true });
    for (const g of scene.animationGroups) g.speedRatio = 0.5;`,
            ", createAnimationManager, createBox, createPropertyAnimationClip, createPropertyAnimationGroup",
            "speedRatio in a program with property animation groups is not reached yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(body, extra), {
                    fileName: "speed-ratio.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
});

test("spells a disc and a manager driving a container's glTF groups: attached, blended, additive, looped and timed", (t) => {
    const source = (setup: string) =>
        `import { addAnimationGroups, addToScene, createAnimationManager, createArcRotateCamera, createDisc, createEngine, createSceneContext, enableAnimationBlending, loadGltf, onBeforeRender, registerScene, setAnimationAdditive, startEngine, updateAnimationManager } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createDisc(engine, { radius: 0.5, arc: 0.5 }));
    const xbot = await loadGltf(engine, "https://example.com/xbot.glb");
    addToScene(scene, xbot);
    const walk = xbot.animationGroups?.find((group) => group.name === "walk");
    if (!walk) throw new Error("no walk");
    ${setup}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source(`const manager = createAnimationManager({ engine });
    walk.loopAnimation = true;
    walk.currentTime = 0.5;
    addAnimationGroups(manager, [walk]);
    setAnimationAdditive(walk, { referenceFrame: 2 });
    enableAnimationBlending(manager);
    onBeforeRender(scene, (deltaMs) => updateAnimationManager(manager, deltaMs));`),
        { fileName: "managed-groups.ts" },
    );
    for (const pattern of [
        // An omitted option is the pinned factory's default.
        /bbl::create_disc\(\w+, bbl::DiscOptions\{0\.5, [\d.]+, 0\.5\}\)/,
        /bbl::create_animation_manager\(\w+, bbl::PropertyAnimationManagerOptions\{\}\)/,
        /bbl::ir::box_native\(bbl::handle_at\(\w+\.assets, \w+\)\.animation_groups\)/,
        /bbl::set_animation_loop\(\w+, [^;]*l\d+_walk[^;]*, true\);/,
        /bbl::set_animation_current_time\(\w+, [^;]*l\d+_walk[^;]*, 0\.5\);/,
        /bbl::add_animation_groups\([^;]*bbl::ir::engine_handles<bbl::AnimationGroupHandle>\(/,
        /bbl::set_animation_additive_from_frame\(\w+, [^;]*l\d+_walk[^;]*, 2\.0\)/,
        /bbl::enable_animation_blending\(/,
    ])
        assert.match(cpp, pattern);
    for (const feature of [
        "mesh:disc",
        "animation:managed-groups",
        "animation:gltf-blending",
        "animation:gltf-additive",
        "animation:gltf-group-time",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(t, "ir-engine-native/managed-groups", cpp, manifest.features);
    for (const [setup, detail] of [
        [
            "setAnimationAdditive(walk, { referenceFrame: 1, referenceTime: 0 });",
            "Additive animation reference must use either referenceFrame or referenceTime, not both - the pinned setter throws on the pair.",
        ],
        [
            "setAnimationAdditive(walk, { referenceTime: -1 });",
            "Additive animation reference time must be a finite non-negative number, got -1.",
        ],
        [
            "setAnimationAdditive(walk, { referenceFrame: Math.random() });",
            "An additive animation reference resolves at generation: the pinned setter validates it before any frame runs.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(setup), {
                    fileName: "managed-groups.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
            setup,
        );
    // A manager's update callback, on the engine its options name.
    assert.match(
        compileIrSource(
            source("createAnimationManager({ engine, onUpdate: () => {} });"),
            { fileName: "managed-groups.ts" },
        ).cpp,
        /bbl::create_animation_manager\([^;]*\.on_update = bbl::js::make_closure\(/,
    );
});

test("inlines a view of a material or a scene where the engine spells each of its reads, and keeps one it does not dynamic", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createSolidTexture2D, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { Material, Texture2D } from "babylon-lite";
function albedo(engine: Parameters<typeof createSolidTexture2D>[0], mat: Material): Texture2D {
    const m = mat as { baseColorTexture?: Texture2D; diffuseTexture?: Texture2D; baseColorFactor?: readonly number[]; diffuseColor?: readonly number[] };
    if (m.baseColorTexture) return m.baseColorTexture;
    if (m.diffuseTexture) return m.diffuseTexture;
    const c = m.baseColorFactor ?? m.diffuseColor ?? [0.8, 0.8, 0.8];
    return createSolidTexture2D(engine, c[0] ?? 0.8, c[1] ?? 0.8, c[2] ?? 0.8, 1);
}
function tagged(mat: Material): boolean {
    const m = mat as { baseColorFactor?: readonly number[]; tag?: string };
    return m.tag !== undefined && m.baseColorFactor !== undefined;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    const material = createStandardMaterial();
    material.diffuseTexture = albedo(engine, material);
    box.material = material;
    addToScene(scene, box);
    console.log(tagged(material));
    const internals = scene as unknown as { _rebuildHook?: unknown };
    console.log(internals._rebuildHook ? "pending" : "applied");
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "material-view.ts" },
    );
    // A loaded material's albedo reads, each the engine's: its textures
    // where it holds them, its colours undefined where its props gave none.
    assert.match(cpp, /bbl::material_texture_present\([^;]*base_color\)/);
    assert.ok(manifest.features.includes("material:source-texture-read"));
    assert.match(
        cpp,
        /bbl::ir::optional_number_array\(bbl::material_color\([^;]*base_color_factor\)\)/,
    );
    // A view also read for a field the engine has not stays the dynamic
    // local the run answers reads of.
    assert.match(
        cpp,
        /bbl::ir::unbox_optional<std::string>\(bbl::ir::get_in\(\w+, "tag"/,
    );
    // The scene's, read only for its native field, is the scene.
    assert.match(cpp, /\w+\.topology_rebuild_pending/);
    buildIrNative(t, "ir-engine-native/material-view", cpp, manifest.features);
});

test("folds a material's plugin list at generation and attaches it, a plugin constant read elsewhere refusing", (t) => {
    const source = (
        use: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createSphere, createStandardMaterial, enableMaterialPlugins, registerScene, startEngine } from "babylon-lite";
import type { MaterialPlugin } from "babylon-lite";
const grey: MaterialPlugin = {
    name: "Grey",
    getCustomCode(shaderType) {
        if (shaderType !== "fragment") return null;
        return { CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: "color.r = color.g;" };
    },
};
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const pbr = createPbrMaterial({ usePhysicalLightFalloff: false });
    pbr.plugins = [grey];
    const sphere = createSphere(engine, { diameter: 1 });
    sphere.material = pbr;
    addToScene(scene, sphere);
    const standard = createStandardMaterial();
    standard.plugins = [grey];
    const box = createBox(engine, 1);
    box.material = standard;
    addToScene(scene, box);
    ${use}
    enableMaterialPlugins(scene);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "material-plugins.ts",
    });
    // Each store attaches the list generation folded; the constant, read
    // only by the stores, and its custom code run no more.
    assert.equal(cpp.match(/bbl::set_material_plugins\(/g)?.length, 2);
    assert.doesNotMatch(cpp, /"Grey"|color\.r = color\.g/);
    assert.ok(manifest.features.includes("material:plugins"));
    assert.ok(manifest.features.includes("material:plugin-index"));
    buildIrNative(
        t,
        "ir-engine-native/material-plugins",
        cpp,
        manifest.features,
    );
    // A plugin the program also holds elsewhere may change: not folded.
    assert.throws(
        () =>
            compileIrSource(source("console.log(grey.name);"), {
                fileName: "material-plugins.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A MaterialPlugin read as a value other than a texture or a factory's argument (a plugin held elsewhere, a priority or its defines) is not reached by the IR pipeline yet.",
    );
});

test("folds a plugin's constant priority, and refuses one a store of the program may replace", () => {
    const compile = (store: string): string =>
        compileIrSource(
            `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, enableMaterialPlugins, registerScene, startEngine } from "babylon-lite";
import type { MaterialPlugin } from "babylon-lite";
function put<T extends { priority?: number }>(held: T): void { held.priority = 5; }
function makePlugin(level: string): { plugin: MaterialPlugin; order: { priority: number } } {
    const order = { priority: 1 };
    order.priority = 2;
    const plugin: MaterialPlugin = {
        name: "tint",
        priority: 100,
        getCustomCode(shaderType) {
            if (shaderType !== "fragment") return null;
            return { CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: \`color.g = \${level};\` };
        },
    };
    return { plugin, order };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const made = makePlugin("0.5");
    const box = createBox(engine, 1);
    box.material = createPbrMaterial({ usePhysicalLightFalloff: false, plugins: [made.plugin] });
    addToScene(scene, box);
    ${store}
    console.log(made.order.priority);
    enableMaterialPlugins(scene);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
            { fileName: "plugin-priority.ts" },
        ).cpp;
    // A store on another object of the same shape is not on the plugin.
    assert.match(
        compile("made.order.priority;"),
        /bbl::set_material_plugins\(/,
    );
    for (const store of [
        "made.plugin.priority = 5;",
        "made.plugin.priority! += 5;",
        "delete made.plugin.priority;",
        "(made.plugin as { priority?: number }).priority = 5;",
        "(made.plugin as any).priority = 5;",
        'made.plugin["priority"] = 5;',
        "(made.plugin as any)[document.title] = 5;",
        "Object.assign(made.plugin, { priority: 5 });",
        'Object.defineProperty(made.plugin, "priority", { value: 5 });',
        "({ priority: made.plugin.priority } = { priority: 7 });",
        "put(made.plugin);",
    ])
        assert.throws(
            () => compile(store),
            (error: unknown) =>
                error instanceof CompileError &&
                error.detail === "MaterialPlugin.priority must be constant.",
            store,
        );
});

test("folds a creation's plugins a factory makes per call site, its writer and textures the plugin object's own at run time", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createTexture2DFromPixels, enableMaterialPlugins, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { MaterialPlugin, Mesh, PbrMaterialProps, PluginTextureBinding, Texture2D } from "babylon-lite";
function makePlugin(texture: Texture2D, bright: boolean): { plugin: MaterialPlugin; state: { level: number } } {
    const state = { level: 0.5 };
    const textures = [texture] as const;
    const line = bright ? "color.r = 1.0;" : "";
    const plugin: MaterialPlugin = {
        name: \`tint-\${bright ? 1 : 0}\`,
        defines: { BRIGHT: bright },
        getUniforms() {
            return { ubo: [{ name: "tintLevel", type: "f32" }] };
        },
        getSamplers() {
            return [{ texture: "tintMap", sampler: "tintMapSampler" }];
        },
        bindTextures(out: PluginTextureBinding[]) {
            for (const each of textures) out.push({ texture: each });
        },
        getActiveTextures(out: Texture2D[]) {
            out.push(...textures);
        },
        writeUbo(data, offsets) {
            data[offsets.get("tintLevel")! / 4] = state.level;
        },
        getCustomCode(shaderType) {
            if (shaderType !== "fragment") return null;
            return { CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: \`color.g = material.tintLevel;\${line}\` };
        },
    };
    return { plugin, state };
}
function variant(made: { plugin: MaterialPlugin }): PbrMaterialProps {
    return createPbrMaterial({ metallicFactor: 0, plugins: [made.plugin] });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const texture = createTexture2DFromPixels(engine, new Uint8Array([255, 255, 255, 255]), 1, 1);
    const brightPlugin = makePlugin(texture, true);
    const bright = variant(brightPlugin);
    const dim = variant(makePlugin(texture, false));
    const boxes: Mesh[] = [];
    const first = createBox(engine, 1);
    first.material = bright;
    boxes.push(first);
    addToScene(scene, first);
    const second = createBox(engine, 1);
    second.material = bright;
    boxes.push(second);
    addToScene(scene, second);
    onBeforeRender(scene, () => {
        for (let i = 0; i < boxes.length; i++) boxes[i]!.material = i === 0 ? bright : dim;
        brightPlugin.state.level = 0.25;
    });
    enableMaterialPlugins(scene);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "material-plugin-sites.ts" },
    );
    // One list per call site, each attached with its own signature, its
    // textures and writer called on the plugin object at run time.
    assert.equal(cpp.match(/bbl::set_material_plugins\(/g)?.length, 2);
    assert.equal(
        cpp.match(
            /bbl::ir::add_material_plugin_bound_textures\([^;]*\{\{"tintMap", "tintMapSampler"\}\}\);/g,
        )?.length,
        2,
    );
    assert.equal(
        cpp.match(/bbl::ir::add_material_plugin_writer\(/g)?.length,
        2,
    );
    assert.ok(manifest.features.includes("material:plugin-textures"));
    buildIrNative(
        t,
        "ir-engine-native/material-plugin-sites",
        cpp,
        manifest.features,
    );
});

test("binds the textures a plugin factory's object binds at run time after the attach", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, createTexture2DFromPixels, enableMaterialPlugins, registerScene, startEngine } from "babylon-lite";
import type { MaterialPlugin, Texture2D } from "babylon-lite";
interface Tiles { base: Texture2D; detail: Texture2D }
function tilePlugin(tiles: Tiles): MaterialPlugin {
    return {
        name: "tiles",
        getSamplers: () => [
            { texture: "tileBT", sampler: "tileBS" },
            { texture: "tileDT", sampler: "tileDS" },
        ],
        getCustomCode: (shaderType) =>
            shaderType === "fragment"
                ? { CUSTOM_FRAGMENT_UPDATE_ALPHA: "baseColor = baseColor * textureSample(tileBT, tileBS, vec2<f32>(0.5)).rgb * textureSample(tileDT, tileDS, vec2<f32>(0.5)).rgb;" }
                : null,
        bindTextures: (out) => {
            out.push({ texture: tiles.base }, { texture: tiles.detail });
        },
        getActiveTextures: (out) => {
            out.push(tiles.base, tiles.detail);
        },
    };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const texel = (r: number) => createTexture2DFromPixels(engine, new Uint8Array([r, 128, 255, 255]), 1, 1);
    const tiles: Tiles = { base: texel(200), detail: texel(100) };
    const material = createStandardMaterial();
    material.plugins = [tilePlugin(tiles)];
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
    enableMaterialPlugins(scene);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "material-plugin-textures.ts" },
    );
    // The attach, then the textures the plugin object's bindTextures binds,
    // each under the sampler its plugin declared at its position.
    assert.match(
        cpp,
        /bbl::set_material_plugins\([^;]*; bbl::ir::add_material_plugin_bound_textures\([^;]*\{\{"tileBT", "tileBS"\}, \{"tileDT", "tileDS"\}\}\);/,
    );
    assert.ok(manifest.features.includes("material:plugin-textures"));
    buildIrNative(
        t,
        "ir-engine-native/material-plugin-textures",
        cpp,
        manifest.features,
    );
});

test("writes regions of a pixels texture, makes a grid atlas, and stores the textures a helper is passed by their one storage", (t) => {
    const source = (
        second: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createGridSpriteAtlas, createPlane, createSceneContext, createStandardMaterial, createTexture2DFromPixels, loadTexture2D, onBeforeRender, registerScene, startEngine, updateTexture2DFromPixels } from "babylon-lite";
import type { StandardMaterial, Texture2D } from "babylon-lite";
function panel(texture: Texture2D): StandardMaterial {
    const material = createStandardMaterial();
    material.diffuseTexture = texture;
    return material;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const first = createTexture2DFromPixels(engine, new Uint8Array(16).fill(255), 2, 2);
    updateTexture2DFromPixels(engine, first, new Uint8Array(4), 1, 1, 1, 1);
    updateTexture2DFromPixels(engine, first, new Uint8Array(16), 0);
    const atlas = createGridSpriteAtlas(first, { cellWidthPx: 2, cellHeightPx: 2 });
    console.log(atlas !== undefined);
    const left = panel(first);
    const right = panel(${second});
    const plane = createPlane(engine, { width: 1, height: 1 });
    plane.material = left;
    addToScene(scene, plane);
    const other = createPlane(engine, { width: 1, height: 1 });
    other.material = right;
    other.position.x = 1;
    addToScene(scene, other);
    let frame = 0;
    onBeforeRender(scene, () => {
        frame++;
        updateTexture2DFromPixels(engine, first, new Uint8Array(4), frame % 2, 0, 1, 1);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("createTexture2DFromPixels(engine, new Uint8Array(16), 2, 2)"),
        { fileName: "pixels-writes.ts" },
    );
    // An omitted region lane takes the pin's default in the lowered body.
    assert.match(
        cpp,
        /bbl::update_texture_2d_from_pixels\([^;]*std::optional<double>\(1\.0\), std::optional<double>\(1\.0\), std::optional<double>\(1\.0\), std::optional<double>\(1\.0\)\)/,
    );
    assert.match(
        cpp,
        /bbl::update_texture_2d_from_pixels\([^;]*std::optional<double>\(0\.0\), std::nullopt, std::nullopt, std::nullopt\)/,
    );
    assert.match(
        cpp,
        /bbl::create_grid_sprite_atlas\([^;]*bbl::GridSpriteAtlasOptions\{\.cell_width_px = 2\.0, \.cell_height_px = 2\.0\}\)/,
    );
    // Both calls pass a pixels texture: the helper's store takes that setter.
    assert.match(cpp, /bbl::set_standard_diffuse_pixels_texture\(/);
    assert.ok(manifest.features.includes("texture:pixels-writes"));
    buildIrNative(t, "ir-engine-native/pixels-writes", cpp, manifest.features);
    // Textures of two storages: the store's setter is the run's to choose.
    assert.throws(
        () =>
            compileIrSource(source('await loadTexture2D(engine, "a.png")'), {
                fileName: "pixels-writes.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A diffuse texture the engine reach does not know.",
    );
});

test("writes a texture's UV transform before a material takes it, and marks the material's per-texture transform", (t) => {
    const source = (after: string, invert = "true") =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const texture = createTexture2DFromPixels(engine, new Uint8Array(16).fill(255), 2, 2);
    texture.uScale = 2;
    texture.uAng = 0.5;
    texture.invertY = ${invert};
    const material = createStandardMaterial();
    material.diffuseTexture = texture;
    ${after}
    enableMaterialUvTransform(material);
    const plane = createPlane(engine, { width: 1, height: 1 });
    plane.material = material;
    addToScene(scene, plane);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPlane",
                    "createStandardMaterial",
                    "createTexture2DFromPixels",
                    "enableMaterialUvTransform",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "texture-uv.ts",
    });
    assert.match(
        cpp,
        /bbl::ir::texture_uv_record\(\w+\)\.uv_transform\.u_scale = 2\.0;/,
    );
    assert.match(cpp, /bbl::ir::texture_uv_record\(\w+\)\.uv_invert_y = true;/);
    assert.match(cpp, /bbl::enable_material_uv_transform\(/);
    assert.ok(manifest.features.includes("material:standard-uv-transform"));
    buildIrNative(t, "ir-engine-native/texture-uv", cpp, manifest.features);
    const refuses = (detail: string, after: string, invert?: string) =>
        assert.throws(
            () =>
                compileIrSource(source(after, invert), {
                    fileName: "texture-uv.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
    // The material's slot took a copy: a later write would not reach it.
    refuses(
        "'vScale' is written after this texture was bound to a material, where the slot already took its copy. Upstream binds one object, so the write would reach the material there and not here.",
        "texture.vScale = 3;",
    );
    // invertY is composition input.
    refuses(
        "A texture's `invertY` is composition input — the lightmap extension folds it against `uAng` — so it settles at generation.",
        "",
        "Math.random() < 0.5",
    );
});

test("stamps a PBR lightmap on a scene material and on each mesh a scene walk's name filter selects", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-lightmap-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "level.glb"),
        buildGlb({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "level" }],
        }),
    );
    const source = (enable: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    ${enable}
    const lightmap = await loadTexture2D(engine, "lightmap.png");
    lightmap.uAng = Math.PI;
    addToScene(scene, await loadGltf(engine, "level.glb"));
    for (const mesh of scene.meshes) {
        if (mesh.name !== "level") continue;
        const mat = mesh.material as PbrMaterialProps | undefined;
        if (mat) setPbrLightmap(mat, lightmap, { coordIndex: 1, level: 3.2, useAsShadowmap: true });
    }
    const material = createPbrMaterial({});
    setPbrLightmap(material, lightmap, { coordIndex: 0, gamma: true });
    const other = createBox(engine, 1);
    other.material = material;
    addToScene(scene, other);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createPbrMaterial",
                    "enablePbrLightmap",
                    "loadGltf",
                    "loadTexture2D",
                    "setPbrLightmap",
                    "type PbrMaterialProps",
                ],
            },
        );
    const compile = (enable: string) =>
        compileIrSource(source(enable), {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        });
    const { cpp, manifest } = compile("await enablePbrLightmap();");
    assert.match(
        cpp,
        /bbl::ir::texture_uv_record\(\w+\)\.uv_transform\.u_ang = 3\.14159/,
    );
    // The walk's call and the scene material's: each the run's level.
    assert.equal(cpp.match(/bbl::set_pbr_lightmap\(/g)?.length, 2);
    assert.match(cpp, /static_cast<float>\(3\.2\)\)/);
    buildIrNative(t, "ir-engine-native/pbr-lightmap", cpp, manifest.features);
    // Without the opt-in no extension detects the stamp.
    assert.throws(
        () => compile(""),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail?.startsWith(
                "setPbrLightmap is reached before `enablePbrLightmap()`.",
            ) === true,
    );
});

test("hides a loaded skeleton's bone by name after bone control, and composes a shadow-only PBR material", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-bones-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "bot.glb"),
        buildGlb({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: "bot" }],
        }),
    );
    const source = (before: string, after: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    ${before}
    const bot = await loadGltf(engine, "bot.glb");
    ${after}
    addToScene(scene, bot);
    const skeleton = bot.skeletons?.[0];
    const arm = skeleton ? getBoneByName(skeleton, "arm") : undefined;
    if (skeleton && arm) setBoneVisible(skeleton, arm, false);
    const ground = createGround(engine, { width: 4, height: 4 });
    ground.material = createPbrMaterial({});
    setShadowOnly(ground.material, { color: [0, 0, 0], opacity: 0.5 });
    addToScene(scene, ground);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createGround",
                    "createPbrMaterial",
                    "enableBoneControl",
                    "getBoneByName",
                    "loadGltf",
                    "setBoneVisible",
                    "setShadowOnly",
                ],
            },
        );
    const compile = (before: string, after: string) =>
        compileIrSource(source(before, after), {
            fileName: join(directory, "main.ts"),
            readAssetBytes: readAssetBytesSync,
        });
    const { cpp, manifest } = compile("enableBoneControl();", "");
    // A miss is undefined: the invalid handle boxes as none.
    assert.match(cpp, /bbl::ir::box_engine\(bbl::get_bone_by_name\(/);
    assert.match(cpp, /bbl::set_bone_visible\([^;]*, false\)/);
    assert.match(
        cpp,
        /\.shadow_only = true; [^;]*\.shadow_only_color = \{0\.0f, 0\.0f, 0\.0f\}; [^;]*\.shadow_only_opacity = 0\.5f; [^;]*\.shadow_only_falloff = 1\.0f;/,
    );
    assert.ok(manifest.features.includes("loader:gltf-bone-control"));
    buildIrNative(t, "ir-engine-native/bone-control", cpp, manifest.features);
    // A load before the opt-in carries no skeletons.
    assert.throws(
        () => compile("", "enableBoneControl();"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail?.startsWith(
                "enableBoneControl installs the pin's builder hook",
            ) === true,
    );
});

test("clips a scene by a plane and makes a mesh whose optional streams the run settles", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createMeshFromData, createSceneContext, registerScene, setClipPlane, startEngine } from "babylon-lite";
interface Data { positions: Float32Array; normals: Float32Array; indices: Uint32Array; uvs?: Float32Array; colors?: Float32Array }
function data(colored: boolean): Data {
    const triangle: Data = {
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        indices: new Uint32Array([0, 1, 2]),
    };
    if (colored) triangle.colors = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
    return triangle;
}
const PLANE: readonly [number, number, number, number] = [0.8, 0.4, 0, -0.45];
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    setClipPlane(scene, PLANE);
    const made = data(Math.random() > 0.5);
    addToScene(scene, createMeshFromData(engine, "tri", made.positions, made.normals, made.indices, made.uvs, undefined, undefined, made.colors));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "clip-runtime-streams.ts" },
    );
    assert.match(
        cpp,
        /bbl::set_scene_clip_plane\(\w+, bbl::Vec4\{static_cast<float>\(/,
    );
    assert.match(cpp, /bbl::ir::optional_typed_array<float>\([^;]*colors/);
    assert.match(cpp, /\.runtime_attribute_features = true;/);
    assert.ok(manifest.features.includes("renderer:clip-plane"));
    buildIrNative(
        t,
        "ir-engine-native/clip-runtime-streams",
        cpp,
        manifest.features,
    );
});

test("keeps the Float32Arrays a geometry update takes as optional streams native, one that may be absent optional", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createMeshFromData, createSceneContext, registerScene, startEngine, updateMeshGeometry } from "babylon-lite";
function streams(count: number, colored: boolean): { uvs: Float32Array; colors: Float32Array | undefined } {
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < uvs.length; i++) uvs[i] = i / uvs.length;
    let colors: Float32Array | undefined;
    if (colored) {
        const made = new Float32Array(count * 4);
        for (let i = 0; i < made.length; i++) made[i] = 1;
        colors = made;
    }
    return { uvs, colors };
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const indices = new Uint32Array([0, 1, 2]);
    const mesh = createMeshFromData(engine, "tri", positions, normals, indices);
    addToScene(scene, mesh);
    const uvs = new Float32Array(6);
    for (let i = 0; i < 6; i++) uvs[i] = i * 0.1;
    const extra = streams(3, Math.random() > 0.5);
    updateMeshGeometry(engine, mesh, positions, normals, indices, uvs, extra.uvs, undefined, extra.colors);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "optional-geometry-streams.ts" },
    );
    // Each stream's array is native where it is made and filled.
    assert.match(
        cpp,
        /bbl::js::TypedArray<float> (l\d+_uvs) = bbl::ir::native_typed_of_length<float>\(6\.0\);[\s\S]*?bbl::js::typed_array_write\(\1, t\d+, \(l\d+_i \* 0\.1\)\);/,
    );
    assert.match(
        cpp,
        /std::optional<bbl::js::TypedArray<float>> l\d+_colors\{\};/,
    );
    assert.doesNotMatch(cpp, /set_element<float>/);
    // The update takes each as it is held: native, optional, undefined.
    assert.match(
        cpp,
        /bbl::update_mesh_geometry\(l\d+_engine, l\d+_mesh, l\d+_positions, l\d+_normals, l\d+_indices, bbl::ir::optional_typed_array<float>\(l\d+_uvs, "updateMeshGeometry"\), bbl::ir::optional_typed_array<float>\(l\d+_extra->f0_uvs, "updateMeshGeometry"\), bbl::ir::optional_typed_array<float>\(bbl::ir::Value\(\), "updateMeshGeometry"\), bbl::ir::optional_typed_array<float>\(l\d+_extra->f1_colors, "updateMeshGeometry"\)\);/,
    );
    buildIrNative(
        t,
        "ir-engine-native/optional-geometry-streams",
        cpp,
        manifest.features,
    );
});

test("boxes an optional geometry stream whose type admits null or another value, which the run checks, a Float32Array beside it native", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createMeshFromData, createSceneContext, registerScene, startEngine, updateMeshGeometry } from "babylon-lite";
function filled(count: number): Float32Array {
    const made = new Float32Array(count);
    for (let i = 0; i < made.length; i++) made[i] = i / count;
    return made;
}
function nullable(present: boolean): Float32Array | null {
    return present ? filled(6) : null;
}
function either(present: boolean): Float32Array | null | undefined {
    if (present) return filled(6);
    if (Math.random() > 0.5) return null;
    return undefined;
}
function mixed(present: boolean): Float32Array | number {
    return present ? filled(12) : 7;
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const indices = new Uint32Array([0, 1, 2]);
    const mesh = createMeshFromData(engine, "tri", positions, normals, indices);
    addToScene(scene, mesh);
    const uvs = nullable(Math.random() > 0.5);
    const uvs2 = either(Math.random() > 0.5);
    const tangents = new Float32Array(12);
    for (let i = 0; i < 12; i++) tangents[i] = i % 4 === 3 ? 1 : 0;
    const colors = mixed(Math.random() > 0.5);
    updateMeshGeometry(engine, mesh, positions, normals, indices, uvs, uvs2, tangents, colors);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "optional-geometry-stream-forms.ts" },
    );
    // A stream that may be null, null or undefined, or a number is held
    // natively and given boxed: `optional_typed_array`'s value overload
    // takes undefined as none and throws a TypeError for null or the number.
    for (const pattern of [
        /std::optional<bbl::js::TypedArray<float>> l\d+_uvs = /,
        /std::optional<std::optional<bbl::js::TypedArray<float>>> l\d+_uvs2 = /,
        /std::variant<double, bbl::js::TypedArray<float>> l\d+_colors = /,
    ])
        assert.match(cpp, pattern);
    assert.match(
        cpp,
        /bbl::js::TypedArray<float> l\d+_tangents = bbl::ir::native_typed_of_length<float>\(12\.0\);/,
    );
    assert.match(
        cpp,
        /bbl::update_mesh_geometry\(l\d+_engine, l\d+_mesh, l\d+_positions, l\d+_normals, l\d+_indices, bbl::ir::optional_typed_array<float>\(bbl::ir::box_native\(l\d+_uvs, true\), "updateMeshGeometry"\), bbl::ir::optional_typed_array<float>\(bbl::ir::box_native\(l\d+_uvs2\), "updateMeshGeometry"\), bbl::ir::optional_typed_array<float>\(l\d+_tangents, "updateMeshGeometry"\), bbl::ir::optional_typed_array<float>\(bbl::ir::box_native\(l\d+_colors\), "updateMeshGeometry"\)\);/,
    );
    buildIrNative(
        t,
        "ir-engine-native/optional-geometry-stream-forms",
        cpp,
        manifest.features,
    );
});

test("re-registers a scene after a topology change and reads its rebuild sentinel through a view alias", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createHemisphericLight, createSceneContext, rebuildSceneRenderables, registerScene, removeFromScene, startEngine, unregisterScene } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine, 1));
    const light = createHemisphericLight([0, 1, 0], 1);
    addToScene(scene, light);
    await registerScene(scene);
    await startEngine(engine);
    removeFromScene(scene, light);
    addToScene(scene, createHemisphericLight([0, -1, 0], 1));
    unregisterScene(scene);
    await registerScene(scene);
    const internals = scene as unknown as { _rebuildHook?: unknown };
    if (internals._rebuildHook) await rebuildSceneRenderables(scene);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "scene-rebuild.ts" },
    );
    assert.match(cpp, /bbl::unregister_scene\(\w+\)/);
    assert.match(cpp, /bbl::rebuild_scene_renderables\(\w+\)/);
    // The alias is the scene: its sentinel is the native field.
    assert.match(cpp, /\w+\.topology_rebuild_pending/);
    assert.doesNotMatch(cpp, /"_rebuildHook"/);
    buildIrNative(t, "ir-engine-native/scene-rebuild", cpp, manifest.features, {
        flags: ["/DBBLITE_WORKERS=1"],
    });
});

test("rotates a light by its quaternion and makes PBR materials whose factors the run chooses", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createRectAreaLight, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createRectAreaLight([0, 0, 0], 2.5, 2, 3);
    light.rotationQuaternion.set(0, Math.sin(0.1), 0, Math.cos(0.1));
    addToScene(scene, light);
    for (let i = 0; i < 4; i++) {
        const tinted = i % 2 === 1;
        const sphere = createSphere(engine, { diameter: 1, segments: 16 });
        sphere.material = createPbrMaterial({
            baseColorFactor: tinted ? [0.8, 0.12, 0.04, 1] : [1, 1, 1, 1],
            roughnessFactor: 0.25,
            metallicFactor: i < 2 ? 0 : 1,
        });
        addToScene(scene, sphere);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "light-quaternion-pbr-factors.ts" },
    );
    for (const pattern of [
        /bbl::set_light_rotation_quaternion\(\w+, \w+, bbl::Vec4\{/,
        // The chosen array bound once, read channel by channel.
        /const auto (pbr_props_\d+_baseColorFactor_value) = \[&\]\(const bbl::js::Array<double>& t\d+\) \{[^}]+\}\(\(l\d+_tinted \? bbl::js::Array<double>\{[^}]+\} : bbl::js::Array<double>\{[^}]+\}\)\); const double pbr_props_\d+_baseColorFactor_0 = \1\[0\];/,
        // A metallic factor the run chooses, bound from its field.
        /const double (pbr_props_\d+_metallicFactor) = [^;]*;[^\n]*\.metallic_factor = \1,/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("light:hierarchy"));
    buildIrNative(
        t,
        "ir-engine-native/light-quaternion-pbr-factors",
        cpp,
        manifest.features,
    );
});

test("fills a clustered light container in a loop and adds it to the scene once, its spot layout recorded", (t) => {
    const source = (after: string, option = "") =>
        `import { addClusteredLightContainer, addToScene, createArcRotateCamera, createBox, createClusteredLightContainer, createClusteredPointLight, createClusteredSpotLight, createEngine, createPbrMaterial, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    box.material = createPbrMaterial({});
    addToScene(scene, box);
    const clustered = createClusteredLightContainer({ horizontalTiles: 16${option} });
    for (let i = 0; i < 8; i++)
        createClusteredPointLight(clustered, { position: [i, 1, 0], diffuse: [1, 0.5, 0.25], range: 2 });
    createClusteredSpotLight(clustered, { position: [0, 2, 0], diffuse: [1, 1, 1], direction: [0, -1, 0] });
    addClusteredLightContainer(scene, clustered);
    ${after}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "clustered-lights.ts",
    });
    for (const pattern of [
        /bbl::create_clustered_light_container\(\w+, bbl::ClusteredLightContainerOptions\{\.horizontalTiles = 16\.0\}\)/,
        /bbl::create_clustered_point_light\(\w+, \w+, bbl::ClusteredPointLightOptions\{\.position = bbl::ClusteredVector\{[^}]*\}, \.diffuse = bbl::ClusteredVector\{1\.0, 0\.5, 0\.25\}, \.range = 2\.0\}\)/,
        /bbl::create_clustered_spot_light\(/,
        /bbl::add_clustered_light_container\(\w+, \w+, \w+\)/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("light:clustered"));
    buildIrNative(
        t,
        "ir-engine-native/clustered-lights",
        cpp,
        manifest.features,
    );
    // A light keeps the arrays the program holds, as the pin does.
    const kept = compileIrSource(
        source(`const place: [number, number, number] = [1, 2, 3];
    const lights = clustered.pointLights;
    const lamp = lights[0]!;
    lamp.position = place;
    lamp.diffuse[1] += 0.5;
    place[0] = lamp.position[2] + clustered.zSlices;`).replace(
            "for (let i",
            `const shared: [number, number, number] = [4, 5, 6];
    createClusteredPointLight(clustered, { position: shared, diffuse: [1, 1, 1] });
    shared[1] = 7;
    for (let i`,
        ),
        { fileName: "clustered-lights.ts" },
    );
    for (const pattern of [
        /\{\.position = bbl::ir::clustered_vector\(bbl::ir::box_native\(l\d+_shared\)\), /,
        /\)\.position = bbl::ir::clustered_vector\(bbl::ir::box_native\(l\d+_place\)\);/,
        /\)\.diffuse\.set\(1, bbl::clustered_light_at\([^;]*\)\.diffuse\[1\] \+ \(0\.5\)\);/,
        /\.z_slices/,
    ])
        assert.match(kept.cpp, pattern);
    buildIrNative(
        t,
        "ir-engine-native/clustered-vectors",
        kept.cpp,
        kept.manifest.features,
    );
    for (const [after, option, detail] of [
        [
            "createClusteredPointLight(clustered, { position: [0, 0, 0], diffuse: [1, 1, 1] });",
            "",
            "A clustered light created after `addClusteredLightContainer` is refused: the pin bakes the light capacity and the point-versus-spot data layout when the GPU state is built, and its own refresh throws rather than growing either.",
        ],
        [
            "addClusteredLightContainer(scene, clustered);",
            "",
            "A clustered light container is added to one scene: the pin stores it on `scene._clusteredLightContainer` and stamps every material present, so a second call would leave the first scene's materials bound to another scene's textures.",
        ],
        [
            "",
            ", depth: 4",
            "createClusteredLightContainer: createClusteredLightContainer takes only horizontalTiles, verticalTiles, zSlices.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(after, option), {
                    fileName: "clustered-lights.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
            detail,
        );
});

test("loads a glTF container's cameras after enableGltfCameras and renders through one", (t) => {
    const source = (enable: string) =>
        engineProgram(
            `    ${enable}
    const root = await loadGltf(engine, "https://example.com/city.gltf");
    addToScene(scene, root);
    const cam = root.cameras!.find((camera) => camera.name === "camera6") as FreeCamera;
    scene.camera = cam;
    attachFreeControl(cam, canvas, scene);`,
            {
                imports: [
                    "addToScene",
                    "attachFreeControl",
                    "enableGltfCameras",
                    "loadGltf",
                    "onBeforeRender",
                    "type FreeCamera",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(source("enableGltfCameras();"), {
        fileName: "gltf-cameras.ts",
    });
    assert.match(cpp, /bbl::load_gltf\(\w+, [^;]*, true\)/);
    assert.match(
        cpp,
        /bbl::ir::box_native\(bbl::handle_at\(\w+\.assets, \w+\)\.cameras\)/,
    );
    for (const feature of ["loader:gltf-cameras", "camera:free"] as const)
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(t, "ir-engine-native/gltf-cameras", cpp, manifest.features);
    assert.throws(
        () =>
            compileIrSource(
                source("onBeforeRender(scene, () => enableGltfCameras());"),
                { fileName: "gltf-cameras.ts" },
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "enableGltfCameras out of run order is not reached yet: the loads after it in run order take the document's cameras.",
    );
});

test("emits an object literal's getter and passes a scene a field holds to its operations", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import type { Mesh, SceneContext } from "babylon-lite";
class Spawner {
    private readonly scene: SceneContext;
    constructor(scene: SceneContext) {
        this.scene = scene;
    }
    spawn(mesh: Mesh): void {
        addToScene(this.scene, mesh);
    }
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    function counter() {
        let count = 0;
        function bump(): void { count++; }
        return { bump, get value() { return count; } };
    }
    const ticks = counter();
    const spawner = new Spawner(scene);
    const late = createBox(engine, 1);
    onBeforeRender(scene, () => {
        ticks.bump();
        if (ticks.value === 2) spawner.spawn(late);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "getter-scene-field.ts" },
    );
    // The getter is a function of the program, defined as well as named.
    const getter = /(?:double|bbl::ir::Value) (f\d+_value)\(/.exec(cpp)?.[1];
    assert.ok(getter, "the getter's function");
    assert.match(cpp, new RegExp(`${getter}\\([^;]*\\) \\{`));
    // The scene the native struct's field holds, passed as it is; the
    // field's definition, which the constructor stores over, stores nothing.
    assert.match(cpp, /std::optional<bbl::Scene> f\d+_scene\{\};/);
    assert.match(
        cpp,
        /bbl::add_to_scene\(bbl::ir::present_optional\(self->f\d+_scene, /,
    );
    assert.doesNotMatch(cpp, /f\d+_scene = bbl::ir::Value\(\)/);
    buildIrNative(
        t,
        "ir-engine-native/getter-scene-field",
        cpp,
        manifest.features,
    );
});

test("updates a thin-instance pool's count and publishes its matrices each frame", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, flushThinInstances, onBeforeRender, registerScene, setThinInstanceCount, setThinInstances, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    const matrices = new Float32Array(16 * 4);
    for (let i = 0; i < 4; i++) matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i, 0, 0, 1], i * 16);
    setThinInstances(box, matrices, 4);
    addToScene(scene, box);
    let frame = 0;
    onBeforeRender(scene, () => {
        frame++;
        matrices[12] = frame * 0.01;
        flushThinInstances(box);
        setThinInstanceCount(box, 1 + (frame % 4));
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "thin-instance-updates.ts" },
    );
    assert.match(cpp, /bbl::flush_thin_instances\([^;]*l\d+_box[^;]*\)/);
    assert.match(cpp, /bbl::set_thin_instance_count\([^;]*l\d+_box[^;]*, /);
    for (const feature of [
        "mesh:thin-instances",
        "mesh:thin-instances-dynamic",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(
        t,
        "ir-engine-native/thin-instance-updates",
        cpp,
        manifest.features,
    );
});

test("refreshes a render task's meshes and awaits a CSM static cache whose rejection is the promise's", (t) => {
    const source = (
        cache: string,
        refresh = "enableRenderTaskMeshRefresh(task);",
    ) =>
        `import { addMeshToTask, addTaskAtStart, addToScene, createArcRotateCamera, createBox, createCsmDirectionalShadowGenerator, createDirectionalLight, createEngine, createRenderTargetTexture, createRenderTask, createSceneContext, enableCsmStaticCache, enableRenderTaskMeshRefresh, registerSceneWithShadowSupport, setShadowTaskCasterMeshes, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    addToScene(scene, box);
    const { rt } = createRenderTargetTexture(engine, { lbl: "task", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: { width: 64, height: 64 } });
    const task = createRenderTask({ name: "task", rt, clrColor: { r: 0, g: 0, b: 0, a: 1 }, cam: scene.camera, cs: true, autoMirror: false }, engine, scene);
    ${refresh}
    addTaskAtStart(scene, task);
    addMeshToTask(task, box);
    const light = createDirectionalLight([0, -1, -1], 0.8);
    addToScene(scene, light);
    light.shadowGenerator = createCsmDirectionalShadowGenerator(engine, light, { mapSize: 512, numCascades: 2 });
    setShadowTaskCasterMeshes(light.shadowGenerator, [box]);
    await enableCsmStaticCache(engine, light.shadowGenerator, ${cache});
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("{ refitAngle: 0.01, staticCascadesPerFrame: 1 }"),
        { fileName: "task-refresh-csm-cache.ts" },
    );
    assert.match(
        cpp,
        /bbl::enable_render_task_mesh_refresh\([^;]*, l\d+_task\)/,
    );
    // The options in the native call's order, the unnamed ones absent.
    assert.match(
        cpp,
        /const auto rejection = bbl::enable_csm_static_cache\([^;]*, 0\.01, std::nullopt, std::optional<double>\{1\.0\}, std::nullopt\); return \(rejection \? bbl::js::Promise<bbl::js::PromiseVoid>::rejected\(\*rejection\)/,
    );
    for (const feature of [
        "frame-graph:task-mesh-refresh",
        "shadow:csm-static-cache",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    // Awaiting the cache keeps the program asynchronous: a window realm's.
    buildIrNative(
        t,
        "ir-engine-native/task-refresh-csm-cache",
        cpp,
        manifest.features,
        { flags: ["/DBBLITE_WORKERS=1"] },
    );
    for (const [cache, detail] of [
        [
            "{ staticCascadesPerFrame: 1 }",
            "enableCsmStaticCache: enableCsmStaticCache requires refitAngle.",
        ],
        [
            "{ refitAngle: 0.01, budget: 2 }",
            "enableCsmStaticCache: enableCsmStaticCache options are refitAngle, refitMaxIntervalMs, staticCascadesPerFrame and cascadeCoveragePadding.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(cache), {
                    fileName: "task-refresh-csm-cache.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
            cache,
        );
});

test("spells a polyhedron by its pinned table row, and an extrusion and a ribbon along points the run builds", (t) => {
    const source = (type: string) =>
        `import { addToScene, createArcRotateCamera, createEngine, createExtrudeShape, createPolyhedron, createRibbon, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createPolyhedron(engine, { type: ${type}, size: 0.8 }));
    const path: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 4; i++) path.push({ x: i, y: Math.sin(i), z: 0 });
    const square = [{ x: -0.2, y: -0.2, z: 0 }, { x: 0.2, y: -0.2, z: 0 }, { x: 0.2, y: 0.2, z: 0 }];
    addToScene(scene, createExtrudeShape(engine, { shape: square, path, scale: 1 }));
    const rows: { x: number; y: number; z: number }[][] = [];
    for (let r = 0; r < 2; r++) rows.push(path.map((point) => ({ x: point.x, y: point.y, z: r })));
    addToScene(scene, createRibbon(engine, { pathArray: rows }));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source("3"), {
        fileName: "polyhedron-extrude.ts",
    });
    for (const pattern of [
        // The pinned row of type 3, its flatness the factory's default.
        /bbl::create_polyhedron\(\w+, [^;]*bbl::PolyhedronOptions\{(?:polyhedron_size\.value_or\(1\.0\), ){3}(?:true|false), \{\{[^;]*; \}\(std::optional<double>\{0\.8\}\)\)/,
        // The rotation unnamed: the factory's own default.
        /bbl::create_extrude_shape\(\w+, bbl::ir::vec3_list<bbl::Vec3d>\(l\d+_square\), bbl::ir::vec3_list<bbl::Vec3d>\(l\d+_path\), 1\.0, [\d.]+\)/,
        /bbl::create_ribbon\(\w+, bbl::RibbonOptions\{bbl::ir::vec3_lists<bbl::Vec3d>\([^;]*\), false, false\}\)/,
    ])
        assert.match(cpp, pattern);
    for (const feature of [
        "mesh:polyhedron",
        "mesh:extrude",
        "mesh:ribbon",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(
        t,
        "ir-engine-native/polyhedron-extrude",
        cpp,
        manifest.features,
    );
    assert.throws(
        () =>
            compileIrSource(source("Math.floor(Math.random() * 4)"), {
                fileName: "polyhedron-extrude.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A polyhedron's type selects a pinned table row at generation, so it must be a compile-time number.",
    );
});

test("spells a camera gizmo and a light gizmo on a utility layer", (t) => {
    const source = (options: string) =>
        `import { addToScene, attachCameraGizmoToCamera, attachLightGizmoToLight, createArcRotateCamera, createCameraGizmo, createEngine, createFreeCamera, createHemisphericLight, createLightGizmo, createSceneContext, createUtilityLayer, registerScene, registerUtilityLayer, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const light = createHemisphericLight([0, 1, 0], 1);
    addToScene(scene, light);
    const subject = createFreeCamera({ x: 0, y: 1, z: -4 }, { x: 0, y: 0, z: 0 });
    const { rt, rst } = scene.defaultRenderTask!.config;
    await registerScene(scene);
    const layer = createUtilityLayer(scene, { rt, rst });
    const cameraGizmo = createCameraGizmo(engine, layer${options});
    attachCameraGizmoToCamera(cameraGizmo, subject);
    const lightGizmo = createLightGizmo(engine, layer);
    attachLightGizmoToLight(lightGizmo, light);
    await registerUtilityLayer(layer);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "display-gizmos.ts",
    });
    for (const pattern of [
        /bbl::create_camera_gizmo\(\w+, \w+\)/,
        /bbl::attach_camera_gizmo_to_camera\(\w+, \w+, \w+\)/,
        /bbl::create_light_gizmo\(\w+, \w+\)/,
        /bbl::attach_light_gizmo_to_light\(\w+, \w+, \w+\)/,
    ])
        assert.match(cpp, pattern);
    for (const feature of ["gizmo:camera", "gizmo:light"] as const)
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(t, "ir-engine-native/display-gizmos", cpp, manifest.features);
    assert.throws(
        () =>
            compileIrSource(source(", { frustumColor: [1, 0, 0] }"), {
                fileName: "display-gizmos.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "createCameraGizmo: options are not supported: the generated gizmo family is built from the pinned factory's own defaults, so a supplied colour, light intensity or display flag would be accepted and then ignored.",
    );
});

test("reaches what a helper called out of run order returns, through a local closure", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const col = () => {
        const m = createStandardMaterial();
        m.diffuseColor = [1, 0, 0];
        return m;
    };
    const sphere = createSphere(engine);
    sphere.material = col();
    const box = createBox(engine);
    box.material = col();
    const cylinder = createCylinder(engine, { height: 2, diameter: 1 });
    cylinder.material = col();
    addToScene(scene, sphere);
    addToScene(scene, box);
    addToScene(scene, cylinder);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createCylinder",
                    "createSphere",
                    "createStandardMaterial",
                ],
            },
        ),
        { fileName: "helper-material.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_cylinder\(\w+, bbl::CylinderOptions\{2\.0, 1\.0, 1\.0, .+, false\}\)/,
    );
});

test("spells a capsule's options in the pin's order, an unnamed one zero", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createCapsule(engine, { height: 2, radius: 0.5, tessellation: 12 }));
    addToScene(scene, createCapsule(engine));`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createCapsule",
                ],
            },
        ),
        { fileName: "capsule.ts" },
    );
    assert.ok(manifest.features.includes("mesh:capsule"));
    assert.match(
        cpp,
        /bbl::create_capsule\(\w+, bbl::CapsuleOptions\{2\.0, 0\.5, 0\.0, 0\.0, 12\.0, 0\.0, 0\.0, 0\.0, 0\.0\}\)/,
    );
    assert.match(
        cpp,
        /bbl::create_capsule\(\w+, bbl::CapsuleOptions\{0\.0, 0\.0, 0\.0, 0\.0, 0\.0, 0\.0, 0\.0, 0\.0, 0\.0\}\)/,
    );
});

test("follows a helper with a defaulted and a rest parameter, its default reached at the call", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Mesh, SceneContext } from "babylon-lite";
function addBoxes(engine: EngineContext, scene: SceneContext, material: ReturnType<typeof createStandardMaterial> = createStandardMaterial(), ...sizes: number[]): Mesh {
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
    return box;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addBoxes(engine, scene, undefined, 1, 2);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "helper-parameters.ts" },
    );
    assert.match(cpp, /bbl::create_box\(/);
    // The default, reached at the call, makes the box's material.
    assert.match(cpp, /bbl::create_standard_material\(/);
    assert.match(cpp, /bbl::set_mesh_material\(/);
});

test("erases a canvas's dataset writes through a local holding its dataset", () => {
    const { cpp } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const data = canvas.dataset;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
    data.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "dataset-alias.ts" },
    );
    assert.doesNotMatch(cpp, /canvas|dataset|data-ready/);
});

test("bakes a frozen node-particle system's steps at generation and erases them", () => {
    const { cpp, nodeParticles } = compileIrSource(
        `import { addBillboardSystemToScene, animateParticleSystem, buildNodeParticleSet, createArcRotateCamera, createEngine, createParticleBillboard, createSceneContext, parseNodeParticleSource, registerScene, startEngine, startParticleSystem, syncParticleBillboard } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
const STEPS = 3;
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const graph = parseNodeParticleSource(GRAPH);
    const set = await buildNodeParticleSet(engine, scene, graph, { emitter: { x: 0, y: 1, z: 0 } });
    const system = set.systems[0]!;
    let seed = 1;
    Math.random = () => {
        const x = Math.sin(seed++) * 10000;
        return x - Math.floor(x);
    };
    startParticleSystem(system);
    for (let i = 0; i < STEPS; i++) animateParticleSystem(system, 1);
    const billboard = createParticleBillboard(system);
    syncParticleBillboard(system, billboard);
    addBillboardSystemToScene(scene, billboard);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "node-particles.ts" },
    );
    for (const pattern of [
        /bbl::upstream::create_node_particle_billboard\(\w+, 0, 0\)/,
        /bbl::upstream::sync_node_particle_billboard\(\w+, 0, 0, \w+billboard\)/,
    ])
        assert.match(cpp, pattern);
    assert.doesNotMatch(cpp, /Math|random|animate|buildNodeParticle/);
    assert.deepEqual(
        nodeParticles?.steps.map((step) => step.op),
        ["random", "start", "animate", "animate", "animate"],
    );
});

test("marks an awaited normalized node-particle graph for the bake, which runs the pin's normalizer", () => {
    const source = (
        graph: string,
    ) => `import { addBillboardSystemToScene, buildNodeParticleSet, createArcRotateCamera, createEngine, createParticleBillboard, createSceneContext, normalizeNodeParticleGraph, parseNodeParticleSource, registerScene, startEngine, startParticleSystem, syncParticleBillboard } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const graph = await normalizeNodeParticleGraph(${graph});
    const set = await buildNodeParticleSet(engine, scene, graph, { emitter: { x: 0, y: 0, z: 0 } });
    const system = set.systems[0]!;
    startParticleSystem(system);
    const billboard = createParticleBillboard(system);
    syncParticleBillboard(system, billboard);
    addBillboardSystemToScene(scene, billboard);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, nodeParticles } = compileIrSource(
        source("parseNodeParticleSource(GRAPH)"),
        { fileName: "node-particles-normalized.ts" },
    );
    assert.doesNotMatch(
        cpp,
        /normalizeNodeParticleGraph|parseNodeParticleSource/,
    );
    const graph = nodeParticles?.sets[0]?.graph;
    assert.equal(
        graph && "normalized" in graph ? graph.normalized : undefined,
        true,
    );
    assert.throws(
        () =>
            compileIrSource(source("GRAPH as never"), {
                fileName: "node-particles-unparsed.ts",
            }),
        /normalizeNodeParticleGraph takes a graph parseNodeParticleSource parsed\./,
    );
});

test("composes one built set's system into another's as a step the bake replays before the 2D registration", () => {
    const source = (
        pushed: string,
    ) => `import { animateParticleSystem, buildNodeParticleSet, createEngine, createSceneContext, createSpriteRenderer, parseNodeParticleSource, registerNodeParticleSet2DWithBlendModes, registerSpriteRenderer, startEngine, startParticleSystem } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    const first = await buildNodeParticleSet(engine, scene, parseNodeParticleSource(GRAPH));
    const second = await buildNodeParticleSet(engine, scene, parseNodeParticleSource(GRAPH));
    const a = first.systems[0]!;
    const b = second.systems[0]!;
    startParticleSystem(a);
    animateParticleSystem(a, 1);
    startParticleSystem(b);
    animateParticleSystem(b, 1);
    first.systems.push(${pushed});
    const renderer = createSpriteRenderer(engine, { layers: [] });
    registerNodeParticleSet2DWithBlendModes(renderer, first, { autoStart: false, invertY: false });
    registerSpriteRenderer(renderer);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, nodeParticles } = compileIrSource(source("b"), {
        fileName: "node-particles-push.ts",
    });
    assert.doesNotMatch(cpp, /push/);
    assert.deepEqual(
        nodeParticles?.steps.filter((step) => step.op === "push-system"),
        [{ op: "push-system", set: 0, fromSet: 1, fromSystem: 0 }],
    );
    assert.throws(
        () =>
            compileIrSource(source("first"), {
                fileName: "node-particles-push-set.ts",
            }),
        /A pushed particle system comes from a built set\./,
    );
});

test("binds a live node-particle set to a 2D renderer, its bridge's origin and live count spelled by request", () => {
    const { cpp, manifest } = compileIrSource(
        `import { buildNodeParticleSet, createEngine, createSceneContext, createSpriteRenderer, parseNodeParticleSource, registerNodeParticleSet2D, registerSpriteRenderer, startEngine } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const buildScene = createSceneContext(engine);
    let set;
    try {
        set = await buildNodeParticleSet(engine, buildScene, parseNodeParticleSource(GRAPH));
    } finally {
        console.log("built");
    }
    const renderer = createSpriteRenderer(engine, { layers: [] });
    const binding = registerNodeParticleSet2D(renderer, set, { pixelsPerUnit: 190, layer: { order: 1 } });
    const bridge = binding.bridges[0]!;
    registerSpriteRenderer(renderer);
    await startEngine(engine);
    let x = 0;
    const tick = (): void => {
        x += 1;
        bridge.originPx[0] = x;
        bridge.originPx[1] = 2 * x;
        console.log(bridge.system.buffer.alive);
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}
main().catch(console.error);
`,
        { fileName: "node-particles-live-2d.ts" },
    );
    assert.match(cpp, /bbl::upstream::register_node_particle_set_2d\(/);
    assert.match(cpp, /bbl::upstream::set_node_particle_2d_origin\(0, 0, 0, /);
    assert.match(cpp, /bbl::upstream::set_node_particle_2d_origin\(0, 0, 1, /);
    assert.match(cpp, /bbl::upstream::node_particle_2d_alive\(0, 0\)/);
    // The live set draws from the seeded JS generator; no binding or bridge reaches the run.
    assert.match(cpp, /bbl::js::seed_random\(1u\);/);
    assert.doesNotMatch(cpp, /bridges|originPx/);
    assert.equal(
        manifest.adaptations.some(
            (each) => each.id === "deterministic-seeded-random",
        ),
        true,
    );
});

test("packs a sprite atlas from frame records the run builds, out of run order, each frame's pixels a view the call keeps", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSpriteAtlasFromFrames, createSpriteRenderer, registerSpriteRenderer, startEngine, type SpriteAtlasFrameSource } from "babylon-lite";
class Frames {
    constructor(private readonly engine: Awaited<ReturnType<typeof createEngine>>) {}
    build(count: number) {
        const sources: SpriteAtlasFrameSource[] = [];
        for (let index = 0; index < count; index++)
            sources.push({ pixels: new Uint8Array(4 * 4 * 4).fill(index * 16), width: 4, height: 4, pivot: [0, 0], name: \`f\${index}\` });
        return createSpriteAtlasFromFrames(this.engine, sources, { maxWidthPx: 64 });
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const frames = new Frames(engine);
    const renderer = createSpriteRenderer(engine, { layers: [] });
    registerSpriteRenderer(renderer);
    renderer._beforeUpdate.push(() => {
        frames.build(3);
    });
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "atlas-frames.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_sprite_atlas_from_frames\([^;]*, frames, bbl::SpriteAtlasPackOptions\{std::optional<double>\{\}, std::optional<double>\{64\.0\}, std::nullopt, std::optional<bool>\{\}, std::nullopt\}\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::u8_array\(bbl::ir::get\(source, "pixels", cache_pixels\), "createSpriteAtlasFromFrames"\)/,
    );
    assert.ok(manifest.features.includes("sprite:2d"));
    buildIrNative(t, "ir-engine-native/atlas-frames", cpp, manifest.features);
});

test("stores a material a class's method caches in a field's Map, joined over the local's writes, out of run order", () => {
    const source = (
        refill: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createShaderMaterial, createSphere, onBeforeRender, registerScene, startEngine, type ShaderMaterial } from "babylon-lite";
const vertexSource = ${JSON.stringify("@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> {\n    return shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);\n}")};
const fragmentSource = ${JSON.stringify("@fragment fn mainFragment() -> @location(0) vec4<f32> {\n    return vec4<f32>(1.0, 0.0, 0.0, 1.0);\n}")};
function createFlat(name: string): ShaderMaterial {
    return createShaderMaterial({ name, vertexSource, fragmentSource, attributes: ["position"], uniforms: ["worldViewProjection"] });
}
class Materials {
    private readonly materials = new Map<string, ShaderMaterial>();
    materialFor(name: string): ShaderMaterial {
        let material = this.materials.get(name);
        if (!material) {
            ${refill}
            this.materials.set(name, material);
        }
        return material;
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    const materials = new Materials();
    sphere.material = materials.materialFor("start");
    let frame = 0;
    onBeforeRender(scene, () => {
        frame++;
        sphere.material = materials.materialFor(\`frame\${frame % 2}\`);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("material = createFlat(name);"), {
        fileName: "material-cache.ts",
    });
    assert.match(cpp, /bbl::create_shader_material\(/);
    // A write the reach does not know leaves the material unknown, as before.
    assert.throws(
        () =>
            compileIrSource(
                source(
                    "material = (globalThis as unknown as { m: ShaderMaterial }).m;",
                ),
                { fileName: "material-cache-unknown.ts" },
            ),
        /A mesh material the engine reach does not know/,
    );
});

test("binds a video a producer bakes at generation to a shader material's external texture, its dispose the measured readyState", (t) => {
    const source = (
        bind: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createExternalTexture, createPlane, createSceneContext, createShaderMaterial, registerScene, setShaderExternalTexture, startEngine } from "babylon-lite";
import { createStillVideo } from "./fixtures/executed-video/producers.js";
const vertexSource = ${JSON.stringify("struct VertexOutput {\n    @builtin(position) position: vec4<f32>,\n    @location(0) uv: vec2<f32>,\n};\n@vertex fn mainVertex(input: VertexInput) -> VertexOutput {\n    var out: VertexOutput;\n    out.position = vec4<f32>(input.position.xy, 0.0, 1.0);\n    out.uv = input.uv;\n    return out;\n}")};
const fragmentSource = ${JSON.stringify("struct VertexOutput {\n    @builtin(position) position: vec4<f32>,\n    @location(0) uv: vec2<f32>,\n};\n@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {\n    return textureSampleBaseClampToEdge(frame, frameSampler, input.uv);\n}")};
async function main(): Promise<void> {
    const fixture = await createStillVideo();
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 4, { x: 0, y: 0, z: 0 });
    const material = createShaderMaterial({ vertexSource, fragmentSource, attributes: ["position", "uv"], externalTextures: ["frame"] });
    ${bind}
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = material;
    addToScene(scene, plane);
    window.addEventListener("beforeunload", () => fixture.dispose(), { once: true });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (bind: string) =>
        compileIrSource(source(bind), {
            fileName: resolve("test/executed-video-ir.ts"),
        });
    const { cpp, manifest } = compile(
        `setShaderExternalTexture(material, "frame", createExternalTexture(fixture.video));`,
    );
    // The producer's body is its baked video; its method writes the measured readyState.
    assert.match(
        cpp,
        /bbl::create_baked_video\(bbl::asset_path\("[^"]+"\), \d+u, \d+u, \d+\)/,
    );
    assert.match(cpp, /->ready_state = \d+/);
    assert.match(
        cpp,
        /bbl::set_shader_external_texture\(\S+, [^;]*, 0u, bbl::create_external_texture\(/,
    );
    // A page lifecycle listener on the window is the pointer family's.
    assert.match(cpp, /bbl::on_dom_pointer\([^;]*"beforeunload"/);
    assert.doesNotMatch(cpp, /createElement|captureStream|srcObject/);
    assert.ok(manifest.features.includes("material:shader-external-texture"));
    assert.ok(
        manifest.adaptations.some(
            (each) => each.id === "browser-produced-videos",
        ),
    );
    // A null texture unbinds; an undeclared name refuses.
    assert.match(
        compile(`setShaderExternalTexture(material, "frame", null);`).cpp,
        /bbl::set_shader_external_texture\([^;]*, 0u, nullptr\)/,
    );
    assert.throws(
        () => compile(`setShaderExternalTexture(material, "other", null);`),
        /declares no external texture 'other'/,
    );
    buildIrNative(t, "ir-engine-native/baked-video", cpp, manifest.features);
});

test("writes a frozen buffer through an alias local, sizes a sprite sheet by its capacity and binds it in 2D at a run-time origin", (t) => {
    const { cpp, manifest, nodeParticles } = compileIrSource(
        `import { animateParticleSystem, buildNodeParticleSet, createEngine, createSceneContext, createSpriteRenderer, parseNodeParticleSource, registerNodeParticleSet2D, registerSpriteRenderer, startEngine, startParticleSystem } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const buildScene = createSceneContext(engine);
    const set = await buildNodeParticleSet(engine, buildScene, parseNodeParticleSource(GRAPH));
    const system = set.systems[0]!;
    startParticleSystem(system);
    animateParticleSystem(system, 1);
    system.updateSpeed = 0;
    const buffer = system.buffer;
    if (buffer.alive === 0) {
        throw new Error("no live particle");
    }
    const originPx: [number, number] = [canvas.width * 0.5, canvas.height * 0.72];
    buffer.posX[0] = originPx[0] / 220;
    buffer.size[0] = 0.25;
    const cellIndex = new Int32Array(buffer.capacity);
    cellIndex[0] = 1;
    system._spriteSheet = { cellWidth: 64, cellHeight: 64, startCellID: 0, endCellID: 0, cellIndex, update: () => undefined };
    const renderer = createSpriteRenderer(engine, { layers: [] });
    registerNodeParticleSet2D(renderer, set, { autoStart: false, pixelsPerUnit: 220, originPx });
    renderer._beforeUpdate.push(() => {
        console.log(system.buffer.alive, system.buffer.age[0] ?? 0);
    });
    registerSpriteRenderer(renderer);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "node-particles-frozen-sheet.ts" },
    );
    // The alias is generation's: the run writes the column it names, by set and system.
    assert.doesNotMatch(cpp, /\bv_buffer\b/);
    assert.match(
        cpp,
        /bbl::upstream::write_node_particle_column\(0, 0, "posX", 0, /,
    );
    // The guard is the bake's; a column after a run-time one is the run's too.
    assert.doesNotMatch(cpp, /no live particle/);
    assert.match(
        cpp,
        /bbl::upstream::write_node_particle_column\(0, 0, "size", 0, 0\.25\);/,
    );
    assert.match(cpp, /bbl::upstream::node_particle_frozen_capacity\(0, 0\)/);
    assert.match(
        cpp,
        /bbl::upstream::set_frozen_node_particle_sheet\(0, 0, 64\.0, 64\.0, l\d+_cellIndex\)/,
    );
    assert.match(
        cpp,
        /bbl::upstream::register_node_particle_set_2d\([^;]*, 0, std::array<double, 2>\{/,
    );
    // The listener's reads: the frozen count and a column's element, absent past its end.
    assert.match(cpp, /bbl::upstream::node_particle_frozen_alive\(0, 0\)/);
    assert.match(
        cpp,
        /bbl::ir::optional_number\(bbl::upstream::node_particle_frozen_column\(0, 0, "age", /,
    );
    assert.deepEqual(
        nodeParticles?.buffers.map(
            ({ set, system, sheet, observed, columns }) => ({
                set,
                system,
                sheet,
                observed,
                columns,
            }),
        ),
        [{ set: 0, system: 0, sheet: true, observed: true, columns: ["age"] }],
    );
    // The column read's helper is the node-particle feature's (`BBLITE_HAS_NODE_PARTICLES`).
    assert.ok(manifest.features.includes("particle:node"));
    buildIrNative(t, "ir-engine-native/frozen-sheet", cpp, manifest.features, {
        flags: ["/DBBLITE_HAS_NODE_PARTICLES=1"],
        // The frozen-set declarations the 2D request reaches, no bake needed for their header.
        prepare: (output) => {
            const lowered = new NodeParticleLowerer(
                new LoweringContext(),
            ).lower(
                [],
                [
                    {
                        systems: [{ set: 0, system: 0 }],
                        exact: false,
                        autoStart: false,
                        pixelsPerUnit: 220,
                        originPx: [0, 0],
                        invertY: true,
                        retainFrozen: true,
                    },
                ],
                [],
            );
            writeFileSync(
                resolve(
                    output,
                    "upstream/include/bblite/upstream/node_particles.hpp",
                ),
                lowered.header,
            );
        },
    });
});

test("registers a node-particle set its blend modes enabled, its system frozen by a scalar store the bake replays", () => {
    const source = (
        after: string,
    ) => `import { animateParticleSystem, buildNodeParticleSet, createArcRotateCamera, createEngine, createSceneContext, enableNodeParticleBlendModes, parseNodeParticleSource, registerNodeParticleSet, registerScene, startEngine, startParticleSystem } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const graph = parseNodeParticleSource(GRAPH);
    const set = enableNodeParticleBlendModes(await buildNodeParticleSet(engine, scene, graph, { emitter: { x: 0, y: 1, z: 0 } }));
    const system = set.systems[0]!;
    startParticleSystem(system);
    animateParticleSystem(system, 1);
    system.updateSpeed = 0;
    registerNodeParticleSet(scene, set, { autoStart: false });
    ${after}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, nodeParticles, manifest } = compileIrSource(source(""), {
        fileName: "registered-particles.ts",
    });
    assert.match(
        cpp,
        /bbl::upstream::register_node_particle_set\(\w+, \w+, 0\)/,
    );
    assert.doesNotMatch(cpp, /updateSpeed|enableNodeParticle|animate/);
    assert.deepEqual(
        nodeParticles?.steps.map((step) => step.op),
        ["start", "animate", "scalar"],
    );
    assert.deepEqual(nodeParticles?.registrations, [
        { set: 0, autoStart: false },
    ]);
    assert.equal(nodeParticles?.sets[0]?.enableBlendModes, true);
    assert.ok(manifest.features.includes("particle:node"));
    assert.throws(
        () =>
            compileIrSource(source("registerNodeParticleSet(scene, set);"), {
                fileName: "registered-twice.ts",
            }),
        /This node-particle set is already registered/,
    );
});
test("replays the scene's arc-rotate camera in a flow-map node-particle build, and refuses a camera write after it", () => {
    const source = (
        after: string,
    ) => `import { buildNodeParticleSetWithFlowMaps, createArcRotateCamera, createEngine, createSceneContext, parseNodeParticleSource, registerNodeParticleSet, registerScene, startEngine } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(-Math.PI / 2, 1.2, 10, { x: 0, y: 1, z: 0 });
    camera.nearPlane = 0.1;
    scene.camera = camera;
    const set = await buildNodeParticleSetWithFlowMaps(engine, scene, parseNodeParticleSource(GRAPH));
    ${after}
    registerNodeParticleSet(scene, set);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { nodeParticles } = compileIrSource(source(""), {
        fileName: "flow-map.ts",
    });
    assert.deepEqual(nodeParticles?.sets[0]?.camera, {
        kind: "arc-rotate",
        alpha: -Math.PI / 2,
        beta: 1.2,
        radius: 10,
        target: [0, 1, 0],
        properties: [["nearPlane", 0.1]],
    });
    assert.throws(
        () =>
            compileIrSource(source("camera.radius = 4;"), {
                fileName: "flow-map-late.ts",
            }),
        /A camera a flow-map node-particle build replayed, written after the build/,
    );
});
test("shapes default text data at generation and attaches its renderable, a pipeline change after the attachment refused", () => {
    const source = (
        after: string,
    ) => `import { addTextRenderableToScene, createArcRotateCamera, createDefaultTextData, createEngine, createSceneContext, createTextRenderable, loadFont, registerScene, setAlphaToCoverage, startEngine, updateDefaultTextData } from "babylon-lite";
const COLOR: readonly [number, number, number, number] = [1, 0.5, 0.25, 1];
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const font = await loadFont("/fonts/Roboto-Regular.ttf");
    const data = createDefaultTextData(font, 64, "Hi", COLOR);
    const scale = 0.01;
    const text = createTextRenderable(data, { position: { x: -data.width * scale, y: 0, z: 0 }, scaling: { x: scale, y: scale, z: scale }, order: 2 });
    setAlphaToCoverage(text, true);
    addTextRenderableToScene(scene, text);
    ${after}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const compile = (after: string, fileName: string) =>
        compileIrSource(source(after), {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                fileName,
            ),
            publicUrl: pinnedLabPublicUrl(),
        });
    const { cpp, manifest } = compile("", "text-static.ts");
    for (const pattern of [
        /bbl::create_compiled_text_data\(0\)/,
        /\(\w+\)->width/,
        /bbl::create_text_renderable\(\w+, \[&\]\(\) \{ bbl::TextRenderableOptions options; const double text_lane_0 = [^;]*->width[^;]*; [\s\S]*?options\.position = bbl::Vec3d\{text_lane_0, text_lane_1, text_lane_2\}; [\s\S]*?options\.order = 2\.0; return options; \}\(\)\)/,
        /bbl::set_alpha_to_coverage\(\w+, true\)/,
        /bbl::add_text_renderable_to_scene\(/,
    ])
        assert.match(cpp, pattern);
    assert.doesNotMatch(cpp, /loadFont|load_font/);
    assert.ok(manifest.features.includes("text:renderable"));
    assert.throws(
        () => compile("setAlphaToCoverage(text, false);", "text-late.ts"),
        /Text pipeline\/order changes require definite initialization before text attachment/,
    );
    // A text update lays the text out at run time: the data is live.
    const updated = compile(
        "updateDefaultTextData(data, String(Math.random()));",
        "text-update.ts",
    );
    assert.match(
        updated.cpp,
        /bbl::update_default_text_data\(\w+(?:->ref\("data"\))?, /,
    );
    assert.ok(updated.manifest.features.includes("text:layout"));
});
test("spells the standalone text renderer: its layer, a run replaced by a copy, the weight setter, layer stores and pointer capture", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createDefaultTextData, createEngine, createTextLayer, createTextRenderer, loadFont, loadFontWeightOffset, registerTextRenderer, startEngine, updateTextData } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const red = document.getElementById("red") as HTMLInputElement;
function currentColor(): [number, number, number, number] {
    return [+red.value, 0, 0, 1];
}
async function run(): Promise<void> {
    const engine = await createEngine(canvas);
    const font = await loadFont("/fonts/Roboto-Regular.ttf");
    const data = createDefaultTextData(font, 48, "Hi", currentColor());
    const layer = createTextLayer(data, { positionPx: { y: 380, x: 360 }, opacity: 1 });
    registerTextRenderer(createTextRenderer(engine, { layers: [layer], clearValue: { r: 0.05, g: 0.06, b: 0.09, a: 1 } }));
    // A weight setter loaded when first needed (an async function: a realm).
    let setter: Awaited<ReturnType<typeof loadFontWeightOffset>> | null = null;
    const applyWeight = async (): Promise<void> => {
        if (!setter) setter = await loadFontWeightOffset();
        setter(data, 0, +red.value);
    };
    red.addEventListener("input", () => {
        const r = data.runs[0]!;
        updateTextData(data, { update: "replaceRun", previous: r, run: { ...r, defaultColor: currentColor() } });
        void applyWeight();
        layer.opacity = +red.value;
        layer.rotationRad += 0.1;
    });
    canvas.addEventListener("pointerdown", (e) => {
        layer.positionPx.x += e.clientX;
        canvas.setPointerCapture(e.pointerId);
    });
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void run();
`,
        {
            // A page's canvas and slider: the canvas is a document one.
            ...hostUiOptions(
                {
                    elements: [
                        {
                            tag: "input",
                            attributes: { id: "red", type: "range" },
                        },
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "text-renderer.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        // A colour the run computes makes the text data live.
        /bbl::create_live_text_data\(0, [^;]*bbl::js::Tuple<4>\{(t\d+)->f0_0, \1->f1_1, \1->f2_2, \1->f3_3\}/,
        // The position's lanes are read in source order, stored whole.
        /bbl::create_text_layer\([^;]*\[&\]\(\) \{ bbl::TextLayerOptions options; const double text_lane_0 = 380\.0; const double text_lane_1 = 360\.0; options\.position_px = bbl::Vec2d\{text_lane_1, text_lane_0\}; options\.opacity = 1\.0; return options; \}\(\)\)/,
        /bbl::create_text_renderer\(bbl::text_surface\([^;]*bbl::TextRendererOptions options; options\.layers = bbl::js::Array<bbl::TextLayer>\{[^;]*\}; options\.clear_value = bbl::text_color\(bbl::Color4\{/,
        /bbl::register_text_renderer\(/,
        /bbl::ir::Value\(bbl::ir::Function\(bbl::js::make_closure\(std::tuple<>\{\}, [^\n]*bbl::set_font_weight_offset\(/,
        /bbl::ir::engine_array\(\([^;]*\)->runs\)/,
        /update\.update = std::string\("replaceRun"\); update\.previous = bbl::TextRunRef\{\w+\}; update\.run = bbl::TextRunRef\{\[&\]\(\) \{ auto run = std::make_shared<bbl::GlyphRun>\(\*\w+\); run->default_color = bbl::js::Tuple<4>\{/,
        /->opacity = /,
        /\{ const double text_previous = \([^;]*\)->rotation_rad; \([^;]*\)->rotation_rad = text_previous \+ \(0\.1\); \}/,
        /\{ const double text_previous = \([^;]*\)->position_px\.x; bbl::text_write_position_px\(\*\([^;]*\), 0, text_previous \+ \(/,
        /bbl::dom_set_pointer_capture\(bbl::dom_target_value\(/,
    ])
        assert.match(cpp, pattern);
    for (const feature of ["renderer:text", "text:layout", "text:weight"])
        assert.ok(manifest.features.includes(feature), feature);
});

test("spells a run-time packaged fetch, a Blob's stream through a DecompressionStream and a Response's arrayBuffer in a realm", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function inflate(bytes: Uint8Array): Promise<number> {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer()).length;
}
async function fetchBytes(url: string): Promise<Uint8Array> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(String(response.status));
    return new Uint8Array(await response.arrayBuffer());
}
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const packed = await fetchBytes("/textures/a.bin");
    const inflated = await inflate(packed);
    const other = await fetchBytes("/textures/b.bin");
    console.log(inflated, other.length);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "web-streams.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /#include <bblite\/ir_web_streams\.hpp>/,
        /#include <bblite\/ir_web_compression\.hpp>/,
        // The URL's two alternatives, selected at run time.
        /bbl::ir::fetch_response\(bbl::pal::fetch_packaged\([^;]*std::array<bbl::pal::PackagedFetchEntry, 2>/,
        /bbl::ir::make_blob\(/,
        /bbl::ir::blob_stream\(/,
        /bbl::ir::make_byte_transform\(true, /,
        /bbl::ir::stream_pipe_through\(/,
        /bbl::ir::make_response\(/,
        /bbl::ir::response_array_buffer\(/,
    ])
        assert.match(cpp, pattern);
    for (const feature of ["platform:compression", "platform:packaged-fetch"])
        assert.ok(manifest.features.includes(feature), feature);
    // A scene a call creates is registered as the temporary it is.
    assert.match(
        cpp,
        /bbl_register_scene\(bbl::ir::as_lvalue\(bbl::create_scene_context\(/,
    );
    buildIrNative(
        t,
        "ir-engine-native/packaged-fetch-streams",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});
test("pipes a fetch's body through a program's own pull stream, reader and Response init in a realm", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
function abortError(): DOMException {
    return new DOMException("The operation was aborted.", "AbortError");
}
function requestUrl(input: RequestInfo | URL): string {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.href;
    return typeof Request !== "undefined" && input instanceof Request ? input.url : String(input);
}
function throttle(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    const reader = source.getReader();
    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            try {
                const { done, value } = await reader.read();
                if (done) {
                    controller.close();
                    return;
                }
                controller.enqueue(value.subarray(0, value.byteLength));
            } catch (err) {
                await reader.cancel(err).catch(() => undefined);
                controller.error(err);
            }
        },
        cancel(reason) {
            return reader.cancel(reason);
        },
    });
}
function el(tag: "div" | "span"): HTMLElement {
    return document.createElement(tag);
}
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const page = Math.random() > 2 ? new URL(location.href) : location.href;
    console.log(requestUrl(page));
    const response = await fetch("/textures/a.bin");
    if (!response.body) throw abortError();
    const copy = new Response(throttle(response.body), { status: response.status, statusText: response.statusText, headers: response.headers });
    console.log(new Uint8Array(await copy.arrayBuffer()).length);
    document.body.append(el("div"), el("span"));
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "program-streams.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /bbl::ir::make_dom_exception\(/,
        /bbl::ir::instance_of\([^;]*bbl::ir::url_class\)/,
        /bbl::ir::stream_get_reader\(/,
        /bbl::ir::make_readable_stream\(/,
        /bbl::ir::reader_read\(/,
        /bbl::ir::controller_enqueue\(/,
        /bbl::ir::make_response\([^;]*, /,
        /#include <bblite\/ir_web\.hpp>/,
    ])
        assert.match(cpp, pattern);
    buildIrNative(
        t,
        "ir-engine-native/program-streams",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});
test("hands a MeshLoD load a program's own fetch and registers the packaged files its run-time URL selects", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, loadMeshLoD, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const FILES = ["harvard-yenching_institute_statue.mesh000.prim000.mlod"] as const;
function base(moduleUrl: string): string {
    return new URL("./mesh-lod/", moduleUrl).href;
}
function wrap(baseFetch: typeof fetch): typeof fetch {
    return async (input, init) => {
        if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
        return baseFetch(input, init);
    };
}
async function main(): Promise<void> {
    const raw: typeof fetch = globalThis.fetch.bind(globalThis);
    const fetcher = wrap(raw);
    const engine = await createEngine(canvas);
    const root = base(import.meta.url);
    const assets = await Promise.all(FILES.map((file) => loadMeshLoD(engine, \`\${root}\${file}\`, { request: { fetch: fetcher } })));
    console.log(assets.length);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/demos",
                        "mesh-lod-fetch.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /harvard-yenching_institute_statue\.mesh000\.prim000\.mlod"[^\n]*bbl::pal::register_packaged_responses\(/,
        /bbl::ir::library_fetch\(/,
        /bbl::ir::fetch_function_value\(\)/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("platform:packaged-fetch"));
});
test("settles a native typeof at generation, the branch it rules out dropped", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function start(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<void> {
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
void start(canvas);
const offscreen = typeof canvas.transferControlToOffscreen === "function" && typeof Worker !== "undefined";
if (!offscreen) void start(canvas);
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "native-typeof.ts" },
        ),
    );
    assert.doesNotMatch(cpp, /Worker|transferControlToOffscreen/);
});
test("reads a mesh's CPU geometry and makes a mesh of it on each iteration", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createMeshFromData, createSceneContext, enableGltfCpuTangents, getMeshGeometry, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    enableGltfCpuTangents();
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const source = createBox(engine, 1);
    for (const scale of [1, 2]) {
        const geometry = getMeshGeometry(source);
        if (!geometry) throw new Error("The box retained no geometry.");
        const positions = geometry.positions;
        for (let i = 0; i < positions.length; i++) positions[i] = positions[i]! * scale;
        addToScene(scene, createMeshFromData(engine, "copy", positions, geometry.normals, geometry.indices, geometry.uvs));
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "mesh-geometry-copies.ts" },
    );
    assert.match(cpp, /bbl::ir::mesh_geometry_value\(bbl::get_mesh_geometry\(/);
    for (const feature of ["loader:gltf-cpu-tangents", "mesh:geometry-access"])
        assert.ok(manifest.features.includes(feature), feature);
});
test("a streamed ambience plays its packaged files through Audio elements routed into the graph", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ambience-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(join(directory, "rain.mp3"), "rain");
    const { cpp, manifest } = compileIrSource(
        `interface Track { audio: HTMLAudioElement; gain: GainNode }
let current: Track | null = null;
const live = new Set<Track>();
function release(track: Track): void {
    if (!live.delete(track)) return;
    track.audio.pause();
    track.audio.removeAttribute("src");
    track.audio.load();
    track.gain.disconnect();
}
function start(ctx: AudioContext, url: string): void {
    const audio = new Audio(url);
    audio.preload = "auto";
    audio.loop = true;
    const gain = ctx.createGain();
    ctx.createMediaElementSource(audio).connect(gain);
    gain.connect(ctx.destination);
    const track: Track = { audio, gain };
    live.add(track);
    current = track;
    audio.addEventListener("timeupdate", () => {
        if (current === track && audio.duration - audio.currentTime < 4) release(track);
    });
    audio.addEventListener("ended", () => release(track));
    void audio.play().then(() => ctx.resume()).catch(() => release(track));
}
const context = new AudioContext();
document.getElementById("rain")!.addEventListener("click", (event) => start(context, (event.currentTarget as HTMLElement).dataset.url!));`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        {
                            tag: "button",
                            attributes: { id: "rain", "data-url": "rain.mp3" },
                        },
                    ],
                },
                { fileName: join(directory, "entry.ts") },
            ),
            publicDir: directory,
            mirrorPublicDir: true,
        },
    );
    for (const pattern of [
        /bbl::pal::audio_create_element\([^;]*\.audio_session, /,
        /bbl::pal::audio_create_media_element_source\(/,
        /bbl::pal::audio_element_set_preload\(/,
        /bbl::pal::audio_element_set_loop\(/,
        /AudioElementEvent::TimeUpdate, /,
        /AudioElementEvent::Ended, /,
        /bbl::pal::audio_element_duration\(/,
        /bbl::pal::audio_element_current_time\(/,
        /bbl::pal::audio_element_play\(/,
        /bbl::pal::audio_element_pause\(/,
        /bbl::pal::audio_element_remove_source\(/,
        /bbl::pal::audio_element_load\(/,
        /packaged_responses_table/,
    ])
        assert.match(cpp, pattern);
    assert.deepEqual(
        manifest.assets.map((asset) => asset.source),
        ["rain.mp3"],
    );
    for (const feature of ["audio:media-element", "audio:decode-mp3"])
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(t, "ir-engine-native/ambience", cpp, manifest.features, {
        flags: featureMacroFlags(manifest.features),
    });
});

test("a page's video and image settle as the retained UI loads them", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const figure = document.getElementById("figure")!;
const video = document.createElement("video");
video.preload = "none";
video.src = "clip.mp4";
video.addEventListener("error", () => { figure.hidden = true; });
figure.appendChild(video);
const image = document.createElement("img");
image.src = "data:image/png;base64,AAAA";
void image.decode().catch(() => undefined).then(() => video.play()).catch(() => {
    video.pause();
    video.removeAttribute("src");
    video.load();
});`,
        hostUiOptions(
            { elements: [{ tag: "div", attributes: { id: "figure" } }] },
            { fileName: "page-media.ts" },
        ),
    );
    for (const pattern of [
        /bbl::ui_decode_image\(/,
        /bbl::ui_video_play\(/,
        /bbl::ui_video_pause\(/,
        /bbl::ui_video_load\(/,
        /"error"/,
    ])
        assert.match(cpp, pattern);
    buildIrNative(t, "ir-engine-native/page-media", cpp, manifest.features, {
        flags: featureMacroFlags(manifest.features),
    });
});

test("mirrored fetches see nested additions and removals between compilations", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-mirror-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const nested = join(directory, "nested");
    mkdirSync(nested);
    const options = {
        ...hostUiOptions(
            { elements: [{ tag: "div", attributes: { id: "output" } }] },
            { fileName: join(directory, "entry.ts") },
        ),
        publicDir: directory,
        mirrorPublicDir: true,
    };
    const files = () =>
        compileIrSource(
            `async function read(): Promise<void> {
    const output = document.getElementById("output")!;
    output.textContent = await (await fetch(output.textContent!)).text();
}
void read();`,
            options,
        ).manifest.assets.map((asset) => asset.source);
    writeFileSync(join(nested, "a.bin"), "a");
    assert.deepEqual(files(), ["nested/a.bin"]);
    writeFileSync(join(nested, "b.bin"), "b");
    assert.deepEqual(files(), ["nested/a.bin", "nested/b.bin"]);
    rmSync(join(nested, "a.bin"));
    assert.deepEqual(files(), ["nested/b.bin"]);
});

test("packaged fetches share a file across requests but not across compilations", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-fetch-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const compile = () =>
        compileIrSource(
            `async function read(): Promise<void> {
    const output = document.getElementById("output")!;
    output.textContent = await (await fetch("/data.bin?first")).text();
    console.log(await (await fetch("/data.bin?second")).text());
    console.log(await (await fetch("/data.bin?first")).text());
}
void read();`,
            {
                ...hostUiOptions(
                    {
                        elements: [
                            { tag: "div", attributes: { id: "output" } },
                        ],
                    },
                    { fileName: join(directory, "entry.ts") },
                ),
                publicDir: directory,
                siteUrl: "http://localhost/",
            },
        );
    assert.equal(compile().manifest.assets.length, 0);
    writeFileSync(join(directory, "data.bin"), "payload");
    const { cpp, manifest } = compile();
    assert.equal(manifest.assets.length, 1);
    assert.match(cpp, /data\.bin\?first/);
    assert.match(cpp, /data\.bin\?second/);
    rmSync(join(directory, "data.bin"));
    assert.equal(compile().manifest.assets.length, 0);
});

test("reads a run-time packaged fetch's body as text and as JSON in a realm", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const map = await (await fetch("/textures/a.bin")).json();
    const text = await (await fetch("/textures/b.bin")).text();
    console.log(map, text.length);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "web-body.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /#include <bblite\/ir_web_streams\.hpp>/,
        /bbl::js::JsonValue l\d+_map = bbl::js::json_parse\(/,
        /bbl::ir::response_text\(/,
    ])
        assert.match(cpp, pattern);
    buildIrNative(
        t,
        "ir-engine-native/packaged-fetch-body",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});
test("specializes a node material's graph from a packaged fetch's text and its local JSON edits, the run still fetching", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, parseNodeMaterialFromSnippet, registerScene, startEngine, type EngineContext } from "babylon-lite";
async function readText(path: string): Promise<string> {
    const response = await fetch(path);
    if (!response.ok) throw new Error(\`Could not load \${path}.\`);
    return response.text();
}
async function loadGraph(engine: EngineContext, file: string) {
    let json = await readText(\`/playroom/shaders/\${file}\`);
    if (file === "aiming.json") {
        const graph = JSON.parse(json) as { backFaceCulling?: boolean };
        graph.backFaceCulling = false;
        json = JSON.stringify(graph);
    }
    return parseNodeMaterialFromSnippet(engine, "", { json });
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const plane = createPlane(engine, { width: 2, height: 2 });
    plane.material = await loadGraph(engine, "aiming.json");
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "node-fetched-graph.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    assert.match(cpp, /bbl::pal::fetch_packaged\(/);
    const [material] = manifest.nodeMaterials ?? [];
    const graph = material?.kind === "literal" ? material.graph : undefined;
    assert.equal(graph?.backFaceCulling, false);
    assert.ok(Array.isArray(graph?.blocks));
});
test("binds a shader material's storage buffers, CSM receiver texture and updates, and shadow caster", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createCsmDirectionalShadowGenerator, createDirectionalLight, createEngine, createSceneContext, createShaderMaterial, createStorageBuffer, getCsmReceiverTexture, onCsmReceiverUpdate, registerScene, setShaderStorageBuffer, setShaderTexture, setShadowCasterMaterial, startEngine, updateStorageBuffer, waitForGpuIdle } from "babylon-lite";
const VERTEX = "@vertex fn main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> { return vec4<f32>(position + trackFrames[0].xyz, 1.0); }";
const FRAGMENT = "@fragment fn main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const sun = createDirectionalLight([0, -1, 0], 1);
    addToScene(scene, sun);
    const shadows = createCsmDirectionalShadowGenerator(engine, sun, { mapSize: 512 });
    sun.shadowGenerator = shadows;
    const frames = new Float32Array(16);
    const csm = new Float32Array(16);
    const material = createShaderMaterial({
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["viewProjection"],
        samplers: [{ name: "csmShadow", sampleType: "depth", viewDimension: "2d-array", comparison: true }],
        storageBuffers: [{ name: "trackFrames", type: "array<vec4<f32>>" }, { name: "csmReceiver", type: "array<vec4<f32>>" }],
    });
    const caster = createShaderMaterial({ vertexSource: VERTEX, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["viewProjection"], storageBuffers: [{ name: "trackFrames", type: "array<vec4<f32>>" }] });
    setShaderTexture(material, "csmShadow", getCsmReceiverTexture(shadows));
    const frameBuffer = createStorageBuffer(engine, new Uint8Array(frames.buffer), "frames");
    const csmBuffer = createStorageBuffer(engine, new Uint8Array(csm.buffer), "csm");
    setShaderStorageBuffer(material, "trackFrames", frameBuffer);
    setShaderStorageBuffer(material, "csmReceiver", csmBuffer);
    setShaderStorageBuffer(caster, "trackFrames", frameBuffer);
    setShadowCasterMaterial(material, caster);
    const stop = onCsmReceiverUpdate(shadows, (data) => {
        csm.set(data);
        updateStorageBuffer(engine, csmBuffer, new Uint8Array(csm.buffer));
    });
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
    window.addEventListener("keydown", () => stop());
    await waitForGpuIdle(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "shader-storage-csm.ts" },
        ),
    );
    for (const pattern of [
        /bbl::set_shader_storage_buffer_by_name\(/,
        /bbl::set_shader_pixels_texture\([^;]*, 0u, [^;]*bbl::get_csm_receiver_texture\(/,
        /bbl::set_shadow_caster_material\(/,
        /bbl::on_csm_receiver_update\(/,
    ])
        assert.match(cpp, pattern);
    buildIrNative(
        t,
        "ir-engine-native/shader-storage-csm",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});
test("declares an engine a local declared empty is assigned once, its reads past the block declaring it through the stored engine", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, disposeEngine, disposeScene, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    let engine: Awaited<ReturnType<typeof createEngine>> | null = null;
    let scene: ReturnType<typeof createSceneContext> | null = null;
    try {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        engine = await createEngine(canvas);
        scene = createSceneContext(engine);
        scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        await registerScene(scene);
        await startEngine(engine);
        canvas.dataset.ready = "true";
    } catch (error: unknown) {
        if (scene) disposeScene(scene);
        if (engine) disposeEngine(engine);
        console.error(error);
    }
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "assigned-engine.ts" },
        ),
    );
    assert.match(
        cpp,
        /auto (l\d+_engine) = [^\n]*stored_engine = bbl::StoredEngine\(\1\);/,
    );
    assert.match(cpp, /bbl::create_scene_context\(\(\*l\d+_engine\)\)/);
    // Past the try block, the engine is the stored one: none until made.
    assert.match(
        cpp,
        /if \(bbl::ir::truthy\(bbl::ir::box_engine<bbl::StoredEngine>\(bbl::StoredEngine\(stored_engine\)\)\)\) \{\s*bbl::dispose_engine\(\(\*stored_engine\)\);/,
    );
    buildIrNative(
        t,
        "ir-engine-native/assigned-engine",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});
test("holds the engine a generic helper's settled promise passes on as the engine, boxed as its stored engine", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, disposeEngine, registerScene, startEngine, type EngineContext } from "babylon-lite";
async function acquire<T>(resource: Promise<T>, isDisposed: () => boolean, disposeLate: (value: T) => void): Promise<T | null> {
    const value = await resource;
    if (isDisposed()) {
        disposeLate(value);
        return null;
    }
    return value;
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    let disposed = false;
    let engine: EngineContext | null = null;
    const created = await acquire(createEngine(canvas), () => disposed, disposeEngine);
    if (!created) {
        return;
    }
    engine = created;
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
    window.addEventListener("pagehide", () => {
        disposed = true;
    });
    canvas.dataset.ready = "true";
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "generic-engine.ts" },
        ),
    );
    assert.match(
        cpp,
        /bbl::ir::box_engine<bbl::StoredEngine>\(bbl::StoredEngine\(/,
    );
    buildIrNative(
        t,
        "ir-engine-native/generic-engine",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});

test("follows in run order a callback a helper calls off the record its one call passes", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
interface Phases {
    readonly register: () => Promise<unknown>;
    readonly start: () => Promise<unknown>;
    readonly isDisposed: () => boolean;
    readonly ready: () => void;
}
async function finish(phases: Phases): Promise<void> {
    try {
        await phases.register();
        if (phases.isDisposed()) {
            return;
        }
        await phases.start();
        phases.ready();
    } catch (reason) {
        console.error(reason);
    }
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    let disposed = false;
    await finish({
        register: () => registerScene(scene),
        start: () => startEngine(engine),
        isDisposed: () => disposed,
        ready: () => {
            canvas.dataset.ready = "true";
        },
    });
    disposed = true;
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "record-callbacks.ts" },
        ),
    );
    assert.match(
        cpp,
        /bbl::ir::Value f\d+_register\([^)]*\) \{\s*return \(bblscene::bbl_register_scene\(/,
    );
    buildIrNative(
        t,
        "ir-engine-native/record-callbacks",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});

test("pushes a function onto a scene's before-render list, finds it by identity and splices it out", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine, type SceneContext } from "babylon-lite";
function attach(scene: SceneContext): () => void {
    let frames = 0;
    const tick = (): void => {
        frames++;
        console.log(frames);
    };
    scene._beforeRender.push(tick);
    return () => {
        const index = scene._beforeRender.indexOf(tick);
        if (index >= 0) {
            scene._beforeRender.splice(index, 1);
        }
    };
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const detach = attach(scene);
    await registerScene(scene);
    await startEngine(engine);
    detach();
}
main().catch(console.error);
`,
        { fileName: "scene-before-render.ts" },
    );
    for (const pattern of [
        /bbl::scene_list_push\([^;]*\.state->before_render, bbl::js::Callback<void\(double\)>\(static_cast<std::size_t>\(bbl::ir::listener_identity\((t\d+)\)\), bbl::ir::ProgramCallback<double>\{\1\}\)\)/,
        /bbl::scene_list_index_of\([^;]*\.state->before_render, static_cast<std::size_t>\(bbl::ir::listener_identity\(/,
        /bbl::scene_list_splice\([^;]*\.state->before_render, [^;]*, 1\.0\)/,
    ])
        assert.match(cpp, pattern);
    buildIrNative(
        t,
        "ir-engine-native/scene-before-render",
        cpp,
        manifest.features,
    );
});

test("requests an engine's limits the run reads off the record its options hold", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
function limitsFor(high: boolean) {
    const size = high ? 4096 : 1024;
    return { maxBufferSize: size * 64, maxStorageBufferBindingSize: size * 64 };
}
async function main(): Promise<void> {
    const engine = await createEngine(canvas, { requiredLimits: limitsFor(location.search === "?high") });
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "runtime-limits.ts" },
        ),
    );
    assert.match(
        cpp,
        /bbl::create_engine\(bbl::EngineOptions\{[^}]*, 0, std::numeric_limits<double>::infinity\(\), \[&\]\(const auto& t\d+\) \{ return std::vector<std::pair<std::string, double>>\{\{"maxBufferSize", bbl::ir::to_number\(t\d+->f0_maxBufferSize\)[^}]*\}, \{"maxStorageBufferBindingSize", /,
    );
});

test("assigns an options record's members to a lowered library record, a union member in the arm the run holds", () => {
    const { cpp } = compileIrSource(
        `import { attachGaussianSplatStream, createArcRotateCamera, createEngine, createSceneContext, enableGaussianPointSplatting, loadGaussianSplatStream, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const stream = await loadGaussianSplatStream(engine, "https://example.com/stream/meta.json");
    attachGaussianSplatStream(scene, stream);
    const points = enableGaussianPointSplatting(scene, stream, { colorRenderMode: false });
    const scale = location.search === "?auto" ? ("auto" as const) : 2;
    const options = { pointScale: 1.5, renderScale: scale, occlusionCulling: true };
    Object.assign(points, options);
    console.log(points.progress?.accumulatedSamples);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "library-assign.ts" },
        ),
    );
    for (const pattern of [
        /bbl::enable_gaussian_point_splatting\(l\d+_scene\.state, l\d+_stream, \[&\]\(\) \{ bbl::GaussianPointSplattingOptions options\{\}; options\.color_render_mode = false; return options; \}\(\)\)/,
        /\(l\d+_points\)->point_scale = l\d+_options->f\d+_pointScale; \(l\d+_points\)->render_scale = \((l\d+_options->f\d+_renderScale)\.is<double>\(\) \? std::variant<double, std::string>\(bbl::ir::to_number\(\1\)\) : std::variant<double, std::string>\(bbl::ir::to_string\(\1\)\)\)/,
        /bbl::ir::nullable_engine\(bbl::library::nullable_handle\(\(l\d+_points\)->get_progress\(\)\)\)/,
    ])
        assert.match(cpp, pattern);
});

test("inlines an element builder copying its properties with Object.assign at each call, nested ones in their run order", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    Object.assign(node, props);
    for (const child of children) {
        node.append(child);
    }
    return node;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const container = document.getElementById("hud") as HTMLDivElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    const input = el("input", { type: "range", id: "size", value: String(3) });
    container.append(el("label", { className: "row" }, [el("span", { textContent: "Size" }), input]));
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "element-builder.ts" },
    );
    // Each call's literal spells its stores; the builder goes.
    assert.doesNotMatch(cpp, /f\d+_el\(/);
    assert.match(cpp, /bbl::ui_set_attribute\([^;]*, "type", "range"\);/);
    const created = [
        ...cpp.matchAll(/bbl::ui_create_element\([^;]*?"(\w+)"\)/g),
    ].map((match) => match[1]);
    // The label's children are its arguments: created before it.
    assert.deepEqual(created, ["input", "span", "label"]);
});

test("calls a native class's method body directly on its instance, and a local closure's definition directly", () => {
    const { cpp } = compileIrSource(
        `class Grid {
    private readonly cells = new Uint8Array(16);
    at(x: number, y: number): number {
        return this.cells[y * 4 + x]!;
    }
    sum(): number {
        const read = (x: number, y: number): number => this.at(x, y);
        let total = 0;
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) total += read(x, y);
        return total;
    }
}
console.log(new Grid().sum());
`,
        { fileName: "direct-calls.ts" },
    );
    // The method's typed body, called on the struct the instance is.
    assert.match(cpp, /return f\d+_Grid_at\(l\d+_this, l\d+_x, l\d+_y\);/);
    assert.doesNotMatch(cpp, /bbl::ir::call_method\(/);
    // The closure's definition, its captured receiver passed.
    assert.match(cpp, /\bf\d+_read\(l\d+_this, l\d+_x, l\d+_y\)/);
    assert.doesNotMatch(cpp, /bbl::ir::call\(l\d+_read/);
});

test("calls a lowered library's functions, its options filled from a literal, and reads and writes its records' members", () => {
    const { cpp, manifest } = compileIrSource(
        `import { attachGaussianSplatStream, createArcRotateCamera, createEngine, createSceneContext, loadGaussianSplatStream, onBeforeRender, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const limits = { maxSplats: 1000, maxGpuBytes: 1 << 20 };
    const stream = await loadGaussianSplatStream(engine, "https://example.com/stream/meta.json", { ...limits, screenError: 2 });
    stream.rotation.z = Math.PI;
    stream.screenError = 3;
    attachGaussianSplatStream(scene, stream);
    onBeforeRender(scene, () => {
        const stats = stream.stats;
        console.log(stats.phase, stats.firstFrameMs === null ? 0 : stats.firstFrameMs, stats.error ? stats.error.message : "");
    });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "splat-stream-library.ts" },
        ),
    );
    assert.ok(manifest.features.includes("loader:splat-stream"));
    for (const pattern of [
        // The promise of a record, its options' copied fields read off the
        // record once, then the literal's own.
        /bbl::ir::promise_value\(bbl::load_gaussian_splat_stream\(bbl::StoredEngine\(\(\*l\d+_engine\)\), std::string\("https:\/\/example\.com\/stream\/meta\.json"\), \[&\]\(\) \{ bbl::GaussianSplatStreamOptions options\{\}; \[&\]\(\) \{ options\.max_splats = l\d+_limits->f0_maxSplats; options\.max_gpu_bytes = l\d+_limits->f1_maxGpuBytes; \}\(\); options\.screen_error = 2\.0; return options; \}\(\)\), \[\]\(std::shared_ptr<bbl::GaussianSplatStream> value\) \{ return bbl::ir::box_engine\(std::move\(value\)\); \}\)/,
        /bbl::library::node_euler_write\(\*[^,]+, 2, 3\.141592653589793\);/,
        /->screen_error = 3\.0;/,
        /bbl::attach_gaussian_splat_stream\(l\d+_scene\.state, /,
        /->get_phase\(\)/,
        /bbl::ir::nullable_number\(\(l\d+_stats\)->get_first_frame_ms\(\)\)/,
        /bbl::ir::nullable_error\(bbl::library::nullable_error\(\(l\d+_stats\)->get_error\(\)\)\)/,
    ])
        assert.match(cpp, pattern);
});
test("object URL texture keys follow local bytes across same-size edits with restored mtime", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-content-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const path = join(directory, "input.bin");
    const time = new Date(1_700_000_000_000);
    const source = engineProgram(
        `    const bytes = await (await fetch("/input.bin")).arrayBuffer();
    const url = URL.createObjectURL(new Blob([bytes]));
    const map = await loadKtx2Texture2D(engine, url, false);
    console.log(map.width);`,
        { imports: ["loadKtx2Texture2D"] },
    ).replace(
        "await startEngine(engine);",
        'await startEngine(engine);\n    canvas.dataset.ready = "true";',
    );
    const options = {
        ...hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: join(directory, "entry.ts") },
        ),
        publicDir: directory,
    };
    for (const value of [1, 2, 1]) {
        const bytes = Buffer.from("ab4b5458203230bb0d0a1a0a00", "hex");
        bytes[bytes.length - 1] = value;
        writeFileSync(path, bytes);
        utimesSync(path, time, time);
        const { manifest } = compileIrSource(source, options);
        assert.deepEqual(
            manifest.assets
                .filter((asset) => asset.kind === "ktx2")
                .map((asset) => asset.output),
            [`content/${contentKey(bytes)}.ktx`],
        );
    }
});

test("a KTX2 texture's run-time URL names a packaged file or an object URL", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ktx2-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
        join(directory, "atlas.ktx2"),
        Buffer.from("ab4b5458203230bb0d0a1a0a01", "hex"),
    );
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const shared = async (url: string) => (await loadKtx2Texture2D(engine, url, true)).width;
    console.log(await shared(location.origin + "/atlas.ktx2"));`,
            { imports: ["loadKtx2Texture2D"] },
        ).replace(
            "await startEngine(engine);",
            'await startEngine(engine);\n    canvas.dataset.ready = "true";',
        ),
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                { fileName: join(directory, "entry.ts") },
            ),
            publicDir: directory,
            mirrorPublicDir: true,
        },
    );
    assert.match(
        cpp,
        /load_realm_ktx2_texture\(.*is_object_url\(.*object_url_ktx2_path\(.*"\/atlas\.ktx2"/,
    );
    assert.deepEqual(
        manifest.assets
            .filter((asset) => asset.kind === "ktx2")
            .map((asset) => asset.source),
        ["atlas.ktx2"],
    );
});

test("loads textures from object URLs in a realm as promises, stores them as diffuse textures at run time, and hoists a conditional's await", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createStandardMaterial, loadKtx2Texture2D, loadTexture2D, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext, Texture2D } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const REPEAT = { addressModeU: "repeat" as const, invertY: false };
function loadMap(engine: EngineContext, bytes: Uint8Array, compressed: boolean, srgb: boolean): Promise<Texture2D> {
    const url = URL.createObjectURL(new Blob([bytes]));
    const loading = compressed ? loadKtx2Texture2D(engine, url, srgb) : loadTexture2D(engine, url, { srgb, ...REPEAT });
    return loading.finally(() => URL.revokeObjectURL(url));
}
async function read(bytes: Uint8Array, stored: boolean, members: Map<string, Uint8Array>): Promise<void> {
    members.set("a", stored ? bytes : await Promise.resolve(bytes));
}
function panel(engine: EngineContext, scene: SceneContext, texture: Texture2D): void {
    const material = createStandardMaterial();
    material.diffuseTexture = texture;
    const plane = createPlane(engine, { width: 1, height: 1 });
    plane.material = material;
    addToScene(scene, plane);
}
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const members = new Map<string, Uint8Array>();
    await read(new Uint8Array(4), false, members);
    const [a, b] = await Promise.all([loadMap(engine, members.get("a")!, true, false), loadMap(engine, new Uint8Array(4), false, members.size > 0)]);
    panel(engine, scene, a);
    panel(engine, scene, b);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "object-url-textures.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /#include <bblite\/ir_web_files\.hpp>/,
        /bbl::ir::create_object_url\(/,
        /bbl::ir::revoke_object_url\(/,
        /bbl::ir::promise_boxed\(bbl::pal::rejecting_load\(\[&\] \{ return bbl::pal::load_realm_ktx2_texture\([^;]*bbl::js::object_url_ktx2_path\(bbl::pal::window_document_engine\(\), bbl::js::object_url_handle\(/,
        // The PNG's srgb is the run's, its other options generation's.
        /bbl::pal::load_realm_file_texture\([^;]*bbl::js::object_url_image\([^;]*bbl::TextureAddressMode::repeat[^;]*, false, (?!true|false)[^,]+, false\)/,
        /bbl::set_standard_diffuse_texture\(/,
        // The conditional's await is a statement's, before the call.
        /\w+___await_\d+ = bbl::ir::typed_array<std::uint8_t>\(\(co_await /,
    ])
        assert.match(cpp, pattern);
    for (const feature of [
        "texture:ktx2",
        "browser:file",
        "image:packaged-bytes",
        "material:standard-diffuse-file-texture",
        "material:standard-diffuse-pixels-texture",
    ])
        assert.ok(manifest.features.includes(feature), feature);
});
test("sizes a render target at run time from the canvas (render_target_dimension)", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    const target = createRenderTarget({ format: engine.format, samples: 1, size: { width: Math.max(1, Math.floor(canvas.width * 0.5)), height: canvas.height } });
    console.log(target !== undefined);`,
            { imports: ["createRenderTarget"] },
        ),
        { fileName: "run-time-target.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_render_target\(\w+, bbl::RenderTargetOptions\{\.samples = 1u, \.has_color = true, \.has_depth = false, \.width = bbl::render_target_dimension\(/,
    );
    // Both lanes the run's, from the engine's extents.
    assert.equal(
        [...cpp.matchAll(/bbl::render_target_dimension\(/g)].length,
        2,
    );
});
test("replaces a material's occlusion texture its presence test guards, a rebuildMaterial before the start doing nothing", (t) => {
    const source = (
        swap: string,
        after = "",
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createSolidTexture2D, onBeforeRender, rebuildMaterial, registerScene, startEngine } from "babylon-lite";
import type { PbrMaterialProps } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    box.material = createPbrMaterial({ baseColorTexture: createSolidTexture2D(engine, 1, 1, 1) });
    addToScene(scene, box);
    await registerScene(scene);
    const found = scene.meshes.map((m) => m.material).find((mat): mat is PbrMaterialProps => !!mat && mat.name === "metal");
    ${swap}
    await startEngine(engine);
    ${after}
}
main().catch(console.error);
`;
    const compile = (swap: string, after?: string) =>
        compileIrSource(source(swap, after), { fileName: "occlusion.ts" }).cpp;
    const guarded = compile(
        "if (found?.occlusionTexture) { found.occlusionTexture = createSolidTexture2D(engine, 1, 1, 1); void rebuildMaterial(scene, found, { rebuildFrameGraph: true }); }",
    );
    // Through its PBR view; the rebuild before the start is nothing.
    assert.match(
        guarded,
        /\[&\]\(const bbl::MaterialHandle material\) \{ if \(!bbl::handle_at\([^,]*\.materials, material\)\.standard_material\) bbl::set_pbr_texture\([^;]*bbl::MaterialTextureSlot::occlusion, bbl::StoredTexture\{/,
    );
    assert.doesNotMatch(guarded, /rebuild_material/);
    // Without its presence test, the material may not compose the slot.
    assert.throws(
        () =>
            compile(
                "if (found) found.occlusionTexture = createSolidTexture2D(engine, 1, 1, 1);",
            ),
        /A store to the engine property occlusionTexture of a material is not spelled yet/,
    );
    // After the start, the material's rows rebuilt, its completion a
    // promise where the pin returns one.
    const { cpp, manifest } = compileIrSource(
        source(
            "",
            "onBeforeRender(scene, () => { if (found) void rebuildMaterial(scene, found, { rebuildViews: false }); });",
        ),
        { fileName: "occlusion-rebuild.ts" },
    );
    assert.match(
        cpp,
        /bbl::rebuild_material\([^;]*, false\); return completion\.has_value\(\) \? bbl::ir::promise_void\(completion\.value\(\)\) : bbl::ir::Value\(\);/,
    );
    assert.ok(manifest.features.includes("material:runtime-rebuild"));
    buildIrNative(
        t,
        "ir-engine-native/runtime-rebuild",
        cpp,
        manifest.features,
    );
    assert.throws(
        () =>
            compile(
                "",
                "if (found) void rebuildMaterial(scene, found, { rebuildFrameGraph: true });",
            ),
        /rebuildMaterial with rebuildFrameGraph after startEngine rebuilds a live frame graph, which is not lowered\./,
    );
});

test("stores a texture slot past the first build on materials a pushed list holds", (t) => {
    const program = (
        normal: string,
    ) => `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createPlane, createSceneContext, createStandardMaterial, loadTexture2D, onBeforeRender, rebuildMaterial, registerScene, startEngine } from "babylon-lite";
import type { PbrMaterialProps, StandardMaterialProps } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const color = await loadTexture2D(engine, "https://example.com/albedo.png");
    const bump = await loadTexture2D(engine, "https://example.com/bump.png");
    const pbrs: { material: PbrMaterialProps }[] = [];
    const standards: { material: StandardMaterialProps }[] = [];
${[-1, 1]
    .map(
        (
            x,
            index,
        ) => `    const mesh${index} = createPlane(engine, { width: 1, height: 1 });
    mesh${index}.position.x = ${x};
    const material${index} = createPbrMaterial({ baseColorTexture: color${normal} });
    pbrs.push({ material: material${index} });
    mesh${index}.material = material${index};
    addToScene(scene, mesh${index});
    const flat${index} = createPlane(engine, { width: 1, height: 1 });
    const standard${index} = createStandardMaterial();
    standard${index}.diffuseTexture = color;
    standards.push({ material: standard${index} });
    flat${index}.material = standard${index};
    addToScene(scene, flat${index});`,
    )
    .join("\n")}
    await registerScene(scene);
    await startEngine(engine);
    onBeforeRender(scene, () => {
        for (const entry of pbrs) {
            entry.material.baseColorTexture = bump;
            entry.material.normalTexture = color;
            void rebuildMaterial(scene, entry.material);
        }
        for (const entry of standards) {
            entry.material.diffuseTexture = bump;
            void rebuildMaterial(scene, entry.material);
        }
    });
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        program(", normalTexture: bump"),
        { fileName: "live-slots.ts" },
    );
    // Each slot through its setter.
    assert.match(
        cpp,
        /bbl::set_pbr_texture\([^;]*bbl::MaterialTextureSlot::base_color, bbl::StoredTexture\{/,
    );
    assert.match(
        cpp,
        /bbl::set_pbr_texture\([^;]*bbl::MaterialTextureSlot::normal, bbl::StoredTexture\{/,
    );
    assert.ok(manifest.features.includes("material:runtime-rebuild"));
    buildIrNative(t, "ir-engine-native/live-slots", cpp, manifest.features);
    // A normal texture replaces one only where every PBR material it can be was created with one.
    assert.throws(
        () =>
            compileIrSource(program(""), {
                fileName: "live-slots-unmapped.ts",
            }),
        /Replacing normalTexture is lowered for a scene-code PBR material created with one, whose composed variants carry the normal map\./,
    );
});
test("stores the scene camera where its value is read and sets a text renderable's transform records", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    const camera = (scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 }));
    attachControl(camera, canvas, scene);
    const font = await loadFont("/fonts/Roboto-Regular.ttf");
    const data = createDefaultTextData(font, 64, "Hi", [1, 1, 1, 1]);
    const text = createTextRenderable(data, { opacity: 1 });
    const scale = 0.01;
    text.position.set(-data.width * scale * 0.5, 0, 0);
    text.scaling.set(scale, scale, scale);
    addTextRenderableToScene(scene, text);`,
            {
                imports: [
                    "addTextRenderableToScene",
                    "attachControl",
                    "createArcRotateCamera",
                    "createDefaultTextData",
                    "createTextRenderable",
                    "loadFont",
                ],
            },
        ),
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "text-transform.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    assert.match(
        cpp,
        /bbl::CameraHandle \w+_camera = \[&\]\(\) \{ auto (\w+) = bbl::create_arc_rotate_camera\([^;]*; \w+_scene\.camera = \1; return \1; \}\(\);/,
    );
    assert.match(
        cpp,
        /\{ const double text_argument_0 = [^;]*->width[^;]*; const double text_argument_1 = 0\.0; const double text_argument_2 = 0\.0; bbl::observable_vec3_set\(\(\w+_text\)->position, text_argument_0, text_argument_1, text_argument_2\); \}/,
    );
    assert.match(
        cpp,
        /bbl::observable_vec3_set\(\(\w+_text\)->scaling, text_argument_0, text_argument_1, text_argument_2\);/,
    );
    // A store read as a value: the field written, then the value stored.
    assert.match(
        compileIrSource(
            engineProgram(
                `    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const fov = (camera.fov = 0.8);
    console.log(fov);`,
                { imports: ["createArcRotateCamera"] },
            ),
            { fileName: "camera-fov-value.ts" },
        ).cpp,
        /double l\d+_fov = \[&\]\(\) \{ bbl::handle_at\(\w+\.cameras, \w+\)\.fov = 0\.8; return 0\.8; \}\(\);/,
    );
});
test("grabs a render task's scene colour in the raw mode and reads the grab's textures live, the linear mode refused", () => {
    const source = (
        samples: number,
        options: string,
    ) => `import { addTask, createEngine, createRenderTarget, createRenderTask, createSceneContext, enableRenderTaskTransmission, onBeforeRender, registerScene, startEngine, type Texture2D } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    const target = createRenderTarget({ lbl: "grab", format: engine.format, dFormat: "depth24plus-stencil8", samples: ${samples}, size: engine });
    const task = createRenderTask({ name: "scene", rt: target, clr: true }, engine, scene);
    addTask(scene, task);
    const grab = enableRenderTaskTransmission(task, engine, ${options});
    let bound: Texture2D | null = null;
    onBeforeRender(scene, () => {
        if (grab.texture !== bound) bound = grab.texture;
        console.log(grab.depthTexture === null);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const single = compileIrSource(
        source(1, "{ linear: false, generateMipmaps: false, grabDepth: true }"),
        { fileName: "transmission-single.ts" },
    );
    assert.match(
        single.cpp,
        /bbl::enable_render_task_transmission\(\w+, \w+, bbl::RenderTaskTransmission\{\d+u, std::nullopt, false, std::nullopt, true\}\)/,
    );
    assert.match(
        single.cpp,
        /bbl::ir::nullable_engine\(bbl::transmission_grab_texture\(/,
    );
    assert.match(
        single.cpp,
        /bbl::ir::nullable_engine\(bbl::transmission_grab_depth_texture\(/,
    );
    assert.ok(
        single.manifest.features.includes(
            "frame-graph:render-task-transmission",
        ),
    );
    assert.ok(
        !single.manifest.features.includes(
            "frame-graph:multisampled-task-transmission",
        ),
    );
    const multisampled = compileIrSource(source(4, "{ linear: false }"), {
        fileName: "transmission-multisampled.ts",
    });
    assert.ok(
        multisampled.manifest.features.includes(
            "frame-graph:multisampled-task-transmission",
        ),
    );
    assert.throws(
        () =>
            compileIrSource(source(1, "{ grabDepth: true }"), {
                fileName: "transmission-linear.ts",
            }),
        /Render-task transmission requires linear: false/,
    );
});
test("loads a splat cloud with the shader fragments generation splices, its position a float store", () => {
    const source = (
        fragments: string,
    ) => `import { createArcRotateCamera, createEngine, createSceneContext, gsLinearDepthFragment, loadSplat, registerScene, startEngine } from "babylon-lite";
const PLUGIN = { id: "tint", fragmentSlots: { GS_FRAGMENT_MAIN_END: "finalColor = vec4<f32>(1.0);" } };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const splat = await loadSplat(scene, "https://example.com/cloud.splat", ${fragments});
    splat.position.y += 3;
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        source("[gsLinearDepthFragment, PLUGIN]"),
        { fileName: "splat.ts" },
    );
    assert.match(
        cpp,
        /bbl::load_splat\(\w+, bbl::asset_path\("[^"]*cloud\.splat"\)\)/,
    );
    assert.match(
        cpp,
        /\.splat_meshes[^;]*\.position\.y = static_cast<float>\(static_cast<double>\([^;]*\.position\.y\) \+ 3\.0\);/,
    );
    assert.ok(manifest.features.includes("loader:splat"));
    assert.throws(
        () =>
            compileIrSource(source("[Math.random() > 0.5 ? PLUGIN : PLUGIN]"), {
                fileName: "splat-runtime.ts",
            }),
        /A splat fragment is a pinned export or an object literal generation knows\./,
    );
});
test("walks a frame callback a local names, one an operation out of run order takes, and one a helper's call returns", () => {
    const program = (
        install: string,
    ) => `import { createEngine, createSceneContext, onBeforeRender, registerScene, startEngine } from "babylon-lite";
let frames = 0;
${install}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    function tick(): void { frames += 1; }
    const tock = (): void => { frames += 2; };
    onBeforeRender(scene, tick);
    for (let i = 0; i < 2; i++) onBeforeRender(scene, tock);
    onBeforeRender(scene, install(3));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        program(
            "function install(step: number): () => void { let seen = 0; return () => { seen += step; frames += seen; }; }",
        ),
        { fileName: "named-frame-callbacks.ts" },
    );
    const callbacks = cpp
        .split("\n")
        .filter((line) => line.includes("bbl::on_before_render("));
    assert.equal(callbacks.length, 3, cpp);
    // A helper returning another value on some path names no one callback.
    assert.throws(
        () =>
            compileIrSource(
                program(
                    "function install(step: number): () => void { if (step > 2) return () => { frames += 1; }; return () => { frames += step; }; }",
                ),
                { fileName: "branching-frame-callback.ts" },
            ),
        /onBeforeRender's callback is reached as a function literal or a local declared with one only\./,
    );
    // A parameter whose type names no engine object, a call passing it a
    // camera: read as that camera, through the engine, whatever another
    // call passes. A call passing either refuses: emission spells an engine
    // object's properties by its type.
    const posed = (calls: string) =>
        program(`function install(step: number): () => void { return () => { frames += step; }; }
interface Pose { alpha: number }
function poseAlpha(pose: Pose): number { return pose.alpha; }`)
            .replace(
                "    await registerScene(scene);",
                `    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });\n    scene.camera = camera;\n    ${calls}\n    await registerScene(scene);`,
            )
            .replace(
                "import { createEngine,",
                "import { createArcRotateCamera, createEngine,",
            );
    for (const calls of [
        "poseAlpha(camera)",
        "poseAlpha(camera) + poseAlpha({ alpha: 1 })",
    ]) {
        const { cpp: camera } = compileIrSource(posed(`frames += ${calls};`), {
            fileName: "structural-camera-parameter.ts",
        });
        assert.match(
            camera,
            /bbl::handle_at\(\(\*stored_engine\)\.cameras, l\d+_pose\)\.alpha/,
        );
    }
    assert.throws(
        () =>
            compileIrSource(
                posed(
                    "frames += poseAlpha(frames > 1 ? camera : { alpha: 1 });",
                ),
                {
                    fileName: "structural-mixed-parameter.ts",
                },
            ),
        /An engine object passed to a parameter whose type names no engine object, a property of which is read, is not spelled yet where its calls pass other values too/,
    );
});

test("spells a mesh's visibility, and a scene disposal callback", () => {
    const program = (dispose: string) =>
        engineProgram(
            `    const sphere = createSphere(engine);
    addToScene(scene, sphere);
    for (let i = 0; i < 2; i++) setSubtreeVisible(sphere, i === 0);
    ${dispose}`,
            {
                imports: [
                    "createSphere",
                    "addToScene",
                    "setSubtreeVisible",
                    "onSceneDispose",
                ],
            },
        );
    const { cpp } = compileIrSource(program(""), {
        fileName: "subtree-visible.ts",
    });
    assert.ok(cpp.includes("bbl::set_mesh_visible("), cpp);
    const disposed = compileIrSource(
        program(
            "onSceneDispose(scene, () => setSubtreeVisible(sphere, false));",
        ),
        {
            fileName: "scene-dispose.ts",
        },
    ).cpp;
    assert.match(
        disposed,
        /bbl::on_scene_dispose\(\w+, bbl::js::make_closure\(/,
    );
});

test("records PBR layer, anisotropy, subsurface, metallic-reflectance, unlit and alpha-cutoff setters", (t) => {
    const fileName = "pbr-layers.ts";
    const source = `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, loadTexture2D, registerScene, setPbrAlphaCutoff, setPbrAnisotropy, setPbrClearCoat, setPbrIridescence, setPbrMetallicReflectance, setPbrSheen, setPbrSubsurface, setPbrUnlit, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const coated = createPbrMaterial({ baseColorFactor: [0.2, 0.3, 0.8, 1] });
    setPbrClearCoat(coated, { isEnabled: true, intensity: 0.7, roughness: 0.2 });
    const iridescent = createPbrMaterial({ baseColorFactor: [0.1, 0.1, 0.1, 1] });
    setPbrIridescence(iridescent, { isEnabled: true });
    const cloth = createPbrMaterial({ baseColorFactor: [0.1, 0.2, 0.9, 1] });
    const sheen = await loadTexture2D(engine, "https://example.com/sheen.png", { invertY: false });
    setPbrSheen(cloth, { isEnabled: true, color: [1, 0.5, 1], roughness: 0.5, texture: sheen });
    const skin = createPbrMaterial({ baseColorFactor: [0.9, 0.6, 0.5, 1] });
    setPbrSubsurface(skin, { translucency: { intensity: 0.8, diffusionDistance: [1, 0.5, 0.25] }, thickness: { texture: sheen, max: 2.2 } });
    const left = createSphere(engine);
    left.material = coated;
    addToScene(scene, left);
    const right = createSphere(engine);
    right.material = iridescent;
    addToScene(scene, right);
    const middle = createSphere(engine);
    middle.material = cloth;
    addToScene(scene, middle);
    const back = createSphere(engine);
    back.material = skin;
    addToScene(scene, back);
    const flat = createPbrMaterial({ baseColorFactor: [0.5, 0.5, 0.5, 1] });
    setPbrUnlit(flat, [1, 0.8, 0.6]);
    const cut = createPbrMaterial({ baseColorFactor: [0.3, 0.9, 0.3, 1] });
    setPbrAlphaCutoff(cut, 0.4);
    const brushed = createPbrMaterial({ baseColorFactor: [0.8, 0.8, 0.8, 1] });
    setPbrAnisotropy(brushed, { isEnabled: true, intensity: 0.6, direction: [0, 1] });
    const side = createSphere(engine);
    side.material = brushed;
    addToScene(scene, side);
    const top = createSphere(engine);
    top.material = flat;
    addToScene(scene, top);
    const bottom = createSphere(engine);
    bottom.material = cut;
    addToScene(scene, bottom);
    const mapped = createPbrMaterial({ baseColorFactor: [0.4, 0.4, 0.4, 1] });
    setPbrMetallicReflectance(mapped, { color: [1, 0.97, 0.97], texture: sheen, useOnlyMetallicFromTexture: true });
    const tinted = createPbrMaterial({ baseColorFactor: [0.6, 0.6, 0.6, 1] });
    setPbrMetallicReflectance(tinted, { color: [0.9, 0.9, 1] });
    const front = createSphere(engine);
    front.material = mapped;
    addToScene(scene, front);
    const rear = createSphere(engine);
    rear.material = tinted;
    addToScene(scene, rear);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    assertIrManifest(t, "pbr-setters", source, fileName);
    const { cpp } = compileIrSource(source, { fileName });
    assert.ok(
        cpp.includes("bbl::set_pbr_clearcoat(") &&
            cpp.includes("bbl::set_pbr_iridescence(") &&
            cpp.includes("bbl::set_pbr_sheen_texture(") &&
            cpp.includes("bbl::set_pbr_sheen(") &&
            cpp.includes("bbl::set_pbr_subsurface(") &&
            cpp.includes("bbl::set_pbr_unlit(") &&
            cpp.includes("bbl::set_pbr_alpha_cutoff(") &&
            cpp.includes("bbl::set_pbr_anisotropy("),
        cpp,
    );
    assert.match(
        cpp,
        /bbl::set_pbr_metallic_reflectance\(\w+, \w+, true, bbl::Color3\{1\.0f, 0\.97f, 0\.97f\}, bbl::stored_file_texture\(bbl::StoredTexture\{\w+\}\), bbl::FileTexture\{\}\)/,
    );
    assert.match(
        cpp,
        /bbl::set_pbr_metallic_reflectance\(\w+, \w+, true, bbl::Color3\{0\.9f, 0\.9f, 1\.0f\}, bbl::FileTexture\{\}, bbl::FileTexture\{\}\)/,
    );
});

test("walks a for...of over materials once per element, each mesh its element's material", () => {
    const fileName = "material-elements.ts";
    const source = engineProgram(
        `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const flat = createPbrMaterial({ baseColorFactor: [0.5, 0.5, 0.5, 1] });
    setPbrUnlit(flat);
    const lit = createPbrMaterial({ baseColorFactor: [0.3, 0.9, 0.3, 1] });
    for (const material of [flat, lit]) {
        const sphere = createSphere(engine);
        sphere.material = material;
        addToScene(scene, sphere);
    }`,
        {
            imports: [
                "addToScene",
                "createArcRotateCamera",
                "createPbrMaterial",
                "createSphere",
                "setPbrUnlit",
            ],
        },
    );
    const { cpp, manifest } = compileIrSource(source, { fileName });
    // The loop is kept: one material store, run per element.
    assert.equal(cpp.split("bbl::set_mesh_material(").length, 2, cpp);
    // Each material row names the mesh its element's iteration made.
    assert.deepEqual(
        manifest.scenePbrMaterials.map((row) => [
            row.unlit === true,
            row.sceneMeshIndices,
            row.unknownSceneMesh,
        ]),
        [
            [true, [0], undefined],
            [false, [1], undefined],
        ],
    );
});

test("unpacks a destructured Promise.all a slot of which nothing reads", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const [asset, ] = await Promise.all([
        loadGltf(engine, "https://example.com/model.glb"),
        loadEnvironment(scene, "https://example.com/room.env", { skipGround: true }),
    ]);
    addToScene(scene, asset);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "loadEnvironment",
                    "loadGltf",
                ],
            },
        ),
        { fileName: "promise-all-hole.ts" },
    );
    // The environment loads as a statement after the model, in order.
    assert.match(cpp, /model\.glb[\s\S]*bbl::load_environment\(/);
});

test("records PBR emissive and gamma albedo stamps", (t) => {
    const fileName = "pbr-stamps.ts";
    const source = `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, registerScene, setPbrEmissive, setPbrGammaAlbedo, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const glowing = createPbrMaterial({ baseColorFactor: [0.2, 0.3, 0.8, 1] });
    setPbrEmissive(glowing, [0.8, 0.3, 0.1]);
    setPbrGammaAlbedo(glowing);
    const sphere = createSphere(engine);
    sphere.material = glowing;
    addToScene(scene, sphere);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    assertIrManifest(t, "pbr-stamps", source, fileName);
});

test("records a linear-depth material", (t) => {
    const fileName = "linear-depth.ts";
    const source = `import { addToScene, createArcRotateCamera, createBox, createEngine, createGround, createLinearDepthMaterial, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 10, { x: 0, y: 0, z: 0 });
    const depth = createLinearDepthMaterial({ near: 0.5, far: 20 });
    const box = createBox(engine, 2);
    box.material = depth;
    addToScene(scene, box);
    const ground = createGround(engine, { width: 6, height: 6 });
    ground.material = createLinearDepthMaterial();
    addToScene(scene, ground);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    assertIrManifest(t, "linear-depth", source, fileName);
    const { cpp } = compileIrSource(source, { fileName });
    assert.equal(cpp.match(/bbl::create_shader_material\(/g)?.length, 2, cpp);
});

test("follows a helper per call where each call names the material it stores", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createPlane, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Mesh, PbrMaterialProps, SceneContext, StandardMaterialProps } from "babylon-lite";
function plane(engine: EngineContext, scene: SceneContext, x: number, material: StandardMaterialProps | PbrMaterialProps): Mesh {
    const mesh = createPlane(engine, { width: 1, height: 1 });
    mesh.position.set(x, 0, 0);
    mesh.material = material;
    addToScene(scene, mesh);
    return mesh;
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const faded = (x: number, pbr: boolean): Mesh =>
        plane(engine, scene, x, pbr ? createPbrMaterial({ baseColorFactor: [0.2, 0.4, 0.9, 1] }) : createStandardMaterial());
    faded(-1, false);
    faded(0, true);
    faded(1, true);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "per-call-material.ts" },
    );
    // One creation each, which the run constructs at each call.
    assert.equal(cpp.split("bbl::create_standard_material(").length, 2, cpp);
});

test("walks a for...of once per element where the element chooses a mesh's material", () => {
    const source = (store: string) =>
        `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createPlane, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
const ROWS = [
    { family: "standard", y: 1 },
    { family: "pbr", y: 0 },
    { family: "pbr", y: -1 },
] as const;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    for (const row of ROWS) {
        const material = row.family === "standard" ? createStandardMaterial() : createPbrMaterial({ baseColorFactor: [0.2, 0.4, 0.9, 1] });
        const mesh = createPlane(engine, { width: 1, height: 1 });
        mesh.position.set(0, row.y, 0);
        ${store}
        addToScene(scene, mesh);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(source("mesh.material = material;"), {
        fileName: "per-element-material.ts",
    });
    assert.equal(cpp.split("bbl::create_standard_material(").length, 2, cpp);
    // A program storing through the loop's element leaves the loop out of
    // run order, where the mesh takes either material the run may make.
    const unordered = compileIrSource(
        source("mesh.material = material; (row as { y: number }).y = 2;"),
        { fileName: "stored-element.ts" },
    ).cpp;
    assert.match(unordered, /bbl::create_standard_material\(/);
    assert.match(unordered, /bbl::create_pbr_material\(/);
});

test("walks `void main()` in run order, its awaits after startEngine included", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
async function frames(count: number): Promise<void> {
    for (let i = 0; i < count; i++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createSphere(engine));
    await registerScene(scene);
    await startEngine(engine);
    await frames(2);
    canvas.dataset.ready = "true";
}
void main().catch(console.error);
`,
        { fileName: "void-main.ts" },
    );
    assert.match(cpp, /bbl::ir::request_engine_frame_callback\(/);
});

test("sets alpha-to-coverage on the material family the reach knows", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createStandardMaterial, registerScene, setAlphaToCoverage, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createStandardMaterial();
    setAlphaToCoverage(material, true);
    const plane = createPlane(engine, { width: 1, height: 1 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "alpha-to-coverage.ts" },
    );
    assert.match(cpp, /\.alpha_to_coverage = true\b/);
});

test("sets alpha-to-coverage on a material of either family", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createShaderMaterial, createStandardMaterial, registerScene, setAlphaToCoverage, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const shader = createShaderMaterial({
        name: "leaf",
        vertexSource: \`struct Out { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> Out { var o: Out; o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0); return o; }\`,
        fragmentSource: "@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 0.0, 0.0, 0.5); }",
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
    const standard = createStandardMaterial();
    setAlphaToCoverage(Math.random() > 0.5 ? shader : standard, true);
    for (const material of [shader, standard]) {
        const plane = createPlane(engine, { width: 1, height: 1 });
        plane.material = material;
        addToScene(scene, plane);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "alpha-to-coverage-either.ts" },
    );
    assert.match(cpp, /\.alpha_to_coverage = true\b/);
    buildIrNative(
        t,
        "ir-engine-native/alpha-to-coverage-either",
        cpp,
        manifest.features,
    );
});

test("caches a shader material's uniform slots where the program asks for it", () => {
    const { cpp } = compileIrSource(
        engineProgram("    enableShaderMaterialUniformCaching();", {
            imports: ["enableShaderMaterialUniformCaching"],
        }),
        { fileName: "uniform-caching.ts" },
    );
    assert.match(cpp, /bbl::enable_shader_uniform_caching\(\);/);
});

test("stores a material colour a call returns as a tuple, the call run once", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
function colorFor(index: number): [number, number, number] {
    return [(index * 73) % 255 / 255, (index * 151) % 255 / 255, 0.5];
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    for (let i = 0; i < 3; i++) {
        const box = createBox(engine, 1);
        const material = createStandardMaterial();
        material.diffuseColor = colorFor(i);
        box.material = material;
        addToScene(scene, box);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "tuple-colour.ts" },
    );
    // The call runs once, its lanes read off the value it returns.
    assert.match(
        cpp,
        /const bbl::js::Ref<native_\d+> (t\d+) = f\d+_colorFor\(\w+\); bbl::set_material_diffuse_color\([^;]*bbl::js::Array<double>\{\1->f0_0, \1->f1_1, \1->f2_2\}\);/,
    );
});

test("folds a shader source writing a known number's text", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import { wgsl } from "babylon-lite/shader/wgsl.js";
const SCALE = 2.5;
const vertexSource = wgsl\`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  return out;
}\`;
const fragmentSource = wgsl\`struct VertexOutput { @builtin(position) position: vec4<f32>, };
const SCALE: f32 = \${SCALE.toFixed(1)};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(0.2 * SCALE, 0.3, 0.4, 1.0); }\`;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    box.material = createShaderMaterial({ name: "scaled", vertexSource, fragmentSource, attributes: ["position"], uniforms: ["worldViewProjection"] });
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "known-number-text.ts" },
    );
    assert.ok(!cpp.includes("toFixed"), cpp);
});

test("creates a pixels texture from a run-time Uint8Array", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createStandardMaterial, createTexture2DFromPixels, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const pixels = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37) % 256;
    const material = createStandardMaterial();
    material.diffuseTexture = createTexture2DFromPixels(engine, pixels, 4, 4);
    const plane = createPlane(engine, { width: 1, height: 1 });
    plane.material = material;
    addToScene(scene, plane);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "runtime-pixels.ts" },
    );
    assert.ok(cpp.includes("bbl::ir::u8_array("), cpp);
});

test("creates pixels textures out of run order, from a producer taking arguments, their options the same each run", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createTexture2DFromPixels, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Texture2D } from "babylon-lite";
export function gray(size: number, level: number): Uint8Array {
    return new Uint8Array(size * size * 4).fill(level);
}
class Cache {
    private readonly textures = new Map<number, Texture2D>();
    constructor(private readonly engine: EngineContext) {}
    get(level: number): Texture2D {
        const cached = this.textures.get(level);
        if (cached) return cached;
        const texture = createTexture2DFromPixels(this.engine, gray(2, level), 2, 2, { addressModeU: "repeat", addressModeV: "repeat" });
        this.textures.set(level, texture);
        return texture;
    }
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const cache = new Cache(engine);
    cache.get(128);
    cache.get(64);
    addToScene(scene, createPlane(engine, { width: 1, height: 1 }));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "pixels-cache.ts" },
    );
    assert.match(cpp, /bbl::create_texture_2d_from_pixels\([^;]*\w+_gray\(/);
    assert.ok(manifest.features.includes("texture:pixels"));
    assert.equal(
        manifest.assets?.some((asset) => asset.kind === "pixels") ?? false,
        false,
    );
});

test("walks a for...of once per element where its body records per call", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createHemisphericLight, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
const LIGHTS = [
    { direction: [0, 1, 0], intensity: 0.6 },
    { direction: [0, -1, 0], intensity: 0.3 },
] as const;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    for (const light of LIGHTS) addToScene(scene, createHemisphericLight([...light.direction], light.intensity));
    addToScene(scene, createSphere(engine));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "per-element-lights.ts" },
    );
    assert.ok(cpp.includes("bbl::create_hemispheric_light("), cpp);
});

test("walks an if its path settles in run order", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createHemisphericLight, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
const ROWS = [
    { lit: true, intensity: 0.6 },
    { lit: false, intensity: 0.3 },
] as const;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    for (const row of ROWS) {
        if (row.lit) addToScene(scene, createHemisphericLight([0, 1, 0], row.intensity));
    }
    addToScene(scene, createSphere(engine));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "path-settled-if.ts" },
    );
    assert.ok(cpp.includes("bbl::create_hemispheric_light("), cpp);
});

test("folds a shader source a known string's replace and a known number's text build", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
const DEPTH_BIAS = 0.0001;
const VERTEX = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * HEIGHT, 1.0);
  out.position.z = out.position.z + BIAS / out.position.w;
  return out;
}\`;
const FRAGMENT = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(0.2, 0.3, 0.4, 1.0); }\`;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    box.material = createShaderMaterial({
        name: "folded",
        vertexSource: VERTEX.replace("HEIGHT", "1.6").replace("BIAS", DEPTH_BIAS.toExponential(6)),
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "folded-replace.ts" },
    );
    assert.ok(
        cpp.includes("bbl::create_shader_material(") ||
            cpp.includes("shader_material"),
        cpp,
    );
});

test("writes a shader uniform default the run gives once the material is made", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
const VERTEX = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  return out;
}\`;
const FRAGMENT = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(shaderUniforms.uTint * shaderUniforms.uGain, 1.0); }\`;
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const row = JSON.parse('{ "tint": [0.2, 0.3, 0.4], "gain": 1.5 }') as { tint: [number, number, number]; gain: number };
    const box = createBox(engine, 1);
    box.material = createShaderMaterial({
        name: "tinted",
        vertexSource: VERTEX,
        fragmentSource: FRAGMENT,
        attributes: ["position"],
        uniforms: [
            "worldViewProjection",
            { name: "uTint", type: "vec3<f32>", defaultValue: row.tint },
            { name: "uGain", type: "f32", defaultValue: row.gain },
        ],
    });
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "runtime-uniform-default.ts" },
    );
    for (const [uniform, field] of [
        ["uTint", "tint"],
        ["uGain", "gain"],
    ] as const)
        assert.match(
            cpp,
            new RegExp(
                `bbl::ir::initialize_shader_uniform\\(l\\d+_engine, material, "${uniform}", [^;]*read_property\\("${field}"\\)`,
            ),
        );
});

test("splits a shader material's creation over the outcomes its sources depend on", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
const VERTEX = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * HEIGHT, 1.0);
  return out;
}\`;
function surface(opts: { tall: boolean; tint: [number, number, number] }): ShaderMaterial {
    let fragmentSource = \`struct VertexOutput { @builtin(position) position: vec4<f32>, };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(shaderUniforms.uTint, 1.0); }\`;
    if (opts.tall) fragmentSource = fragmentSource.replace("shaderUniforms.uTint", "shaderUniforms.uTint * 2.0");
    return createShaderMaterial({
        name: "surface",
        vertexSource: VERTEX.replace("HEIGHT", opts.tall ? "1.6" : "0.8"),
        fragmentSource,
        attributes: ["position"],
        uniforms: ["worldViewProjection", { name: "uTint", type: "vec3<f32>", defaultValue: opts.tint }],
    });
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const rows = JSON.parse('[{ "tall": true }, { "tall": false }]') as { tall: boolean }[];
    for (const row of rows) {
        const box = createBox(engine, 1);
        box.material = surface({ tall: row.tall, tint: [0.2, 0.3, 0.4] });
        addToScene(scene, box);
    }
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "case-split-shader.ts" },
    );
    // One composed program per outcome of opts.tall.
    assert.equal(manifest.customShaderPrograms.length, 2, cpp);
});

test("splits a shader material over a mode parameter read whole, its builder run and its flags folded per mode", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
import { wgsl } from "babylon-lite/shader/wgsl.js";
type Mode = "opaque" | "blend";
function vertexSource(mode: Mode) {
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
        vertexSource: vertexSource(mode),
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
    const solid = createBox(engine, 1);
    solid.material = voxel("opaque", "opaque");
    addToScene(scene, solid);
    const water = createBox(engine, 1);
    water.material = voxel("blend", "blend");
    addToScene(scene, water);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "mode-split.ts" },
    );
    // One composed program per mode, each from its own builder run.
    assert.equal(manifest.customShaderPrograms.length, 2, cpp);
});

test("formats an approximated Math member into generation-time text, keeping it native at run time", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, onBeforeRender, registerScene, startEngine } from "babylon-lite";
const SCALE = Math.cos(0.5).toFixed(4);
const vertexSource = \`@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> {
  return shaderSystem.worldViewProjection * vec4<f32>(input.position * \${SCALE}, 1.0);
}\`;
const fragmentSource = \`@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }\`;
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box = createBox(engine, 1);
box.material = createShaderMaterial({ name: "scaled", vertexSource, fragmentSource, attributes: ["position"], uniforms: ["worldViewProjection"] });
addToScene(scene, box);
let time = 0;
onBeforeRender(scene, (delta) => {
    time += delta;
    box.position.y = Math.pow(Math.max(time, 1), 0.5);
});
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "formatted-math.ts" },
    );
    // JavaScript's cos, formatted where JavaScript formats it.
    assert.ok(
        manifest.customShaderPrograms.some((program) =>
            JSON.stringify(program).includes(Math.cos(0.5).toFixed(4)),
        ),
    );
    // A run-time pow stays the native call.
    assert.match(cpp, /std::pow\(/);
});

test("runs a shader stage's closed builder at generation, a run-time number it formats read from a lifted uniform", () => {
    const source = (builders: string, body: string) =>
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
import { wgsl } from "babylon-lite/shader/wgsl.js";
const fragmentSource = wgsl\`@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }\`;
${builders}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    ${body}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    // A loop over a count its call passes: only the closed run folds it.
    const lifts = `function vertexSource(lifts: number) {
    let body = "";
    for (let i = 0; i < lifts; i++) body += "p.y = p.y + 0.25;";
    return wgsl\`@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> {
  var p = input.position;
  \${body}
  return shaderSystem.worldViewProjection * vec4<f32>(p, 1.0);
}\`;
}
function make(name: string): ShaderMaterial {
    return createShaderMaterial({ name, vertexSource: vertexSource(2), fragmentSource, attributes: ["position"], uniforms: ["worldViewProjection"] });
}`;
    const biased = `const biased = (bias: number) => wgsl\`const BIAS: f32 = \${bias.toExponential(6)};
@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> {
  var position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  position.z = position.z + BIAS / position.w;
  return position;
}\`;
function lifted(name: string, bias = 0): ShaderMaterial {
    return createShaderMaterial({ name, vertexSource: biased(bias), fragmentSource, attributes: ["position"], uniforms: ["worldViewProjection"] });
}`;
    // Arguments known at the call: the builder's text, its function gone.
    const closed = compileIrSource(
        source(
            lifts,
            `const box = createBox(engine, 1); box.material = make("a"); addToScene(scene, box);`,
        ),
        { fileName: "closed-builder.ts" },
    );
    assert.equal(closed.manifest.customShaderPrograms.length, 1, closed.cpp);
    assert.match(
        closed.manifest.customShaderPrograms[0]!.vertexSource,
        /p\.y = p\.y \+ 0\.25;p\.y = p\.y \+ 0\.25;/,
    );
    // A number only the run knows is one program, its formatted text read
    // from a uniform the creation writes.
    const holes = compileIrSource(
        source(
            biased,
            `for (const bias of [0, Math.random()]) { const box = createBox(engine, 1); box.material = lifted("m", bias); addToScene(scene, box); }`,
        ),
        { fileName: "lifted-builder.ts" },
    );
    assert.equal(holes.manifest.customShaderPrograms.length, 1, holes.cpp);
    assert.match(holes.cpp, /bblDynamicVertex0/);
    assert.match(holes.cpp, /number_to_exponential\(/);
});

test("settles an awaited async helper whose awaits all settle", () => {
    const source = (call: string) =>
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createSphere, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
async function makeScene(engine: EngineContext): Promise<SceneContext> {
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createSphere(engine));
    await registerScene(scene);
    return scene;
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    ${call}
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        source("const scene = await makeScene(engine); void scene;"),
        { fileName: "awaited-helper.ts" },
    );
    assert.ok(cpp.includes("bbl::start_engine("), cpp);
    // A call it does not await keeps the helper asynchronous.
    assert.throws(
        () =>
            compileIrSource(
                source("void makeScene(engine).then(() => undefined);"),
                { fileName: "unawaited-helper.ts" },
            ),
        (error: unknown) => error instanceof CompileError,
    );
});

test("erases a decoder base call, which generation consumes", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, setDracoBaseUrl, setMeshoptBaseUrl, startEngine } from "babylon-lite";
function configureDecoders(base: string): void {
    setDracoBaseUrl(base);
    setMeshoptBaseUrl(base);
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    configureDecoders("https://assets.example.com/decoders/");
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "decoder-base.ts" },
    );
    assert.ok(!cpp.includes("static_cast<void>();"), cpp);
});

test("spells a mesh's opacity, in run order and in a frame callback", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createSceneContext, createSphere, createStandardMaterial, onBeforeRender, registerScene, setMeshOpacity, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    const sphere = createSphere(engine);
    sphere.material = createStandardMaterial();
    setMeshOpacity(sphere, 0.5);
    addToScene(scene, sphere);
    let frame = 0;
    onBeforeRender(scene, () => {
        frame += 1;
        if (frame === 3) setMeshOpacity(sphere, 1);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "mesh-opacity.ts" },
    );
    assert.equal(cpp.match(/bbl::set_mesh_opacity\(/g)?.length, 2, cpp);
    assert.ok(manifest.features.includes("mesh:opacity"));
});

test("folds a module-relative asset helper's call against import.meta.url to the package path", () => {
    const { ir, dump } =
        staged(`import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

function demoAssetUrl(path: string, moduleUrl: string): string {
    const url = new URL(path, moduleUrl);
    url.pathname = url.pathname.replace("/lite/bundle/demos/", "/bundle/demos/");
    return url.href;
}
const base = import.meta.url;
const MODEL = demoAssetUrl("./models/ship.glb", base);

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    console.log(MODEL, demoAssetUrl("https://example.com/a.png", import.meta.url), demoAssetUrl("./b.png", "https://other.invalid/"));
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
export {};
`);
    for (const pattern of [
        // Through a local declared with import.meta.url.
        /declare MODEL#\d+ = constant\("\/models\/ship\.glb"\)/,
        // An absolute URL is itself.
        /constant\("https:\/\/example\.com\/a\.png"\)/,
        // Against another base, the call stays.
        /call\(function\(demoAssetUrl@\d+\), constant\("\.\/b\.png"\), constant\("https:\/\/other\.invalid\/"\)\)/,
    ])
        assert.match(dump, pattern);
    assert.ok(ir.functions.some((fn) => fn.name === "demoAssetUrl"));
    // Where every call folds, no call reaches the helper: it is absorbed, so
    // emission spells none of its body (`new URL`), and neither its row's
    // feature nor its header is reached.
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

function demoAssetUrl(path: string, moduleUrl: string): string {
    const url = new URL(path, moduleUrl);
    return url.href;
}
const MODEL = demoAssetUrl("./models/ship.glb", import.meta.url);

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    console.log(MODEL);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
export {};
`,
        { fileName: "asset-fold.ts" },
    );
    assert.ok(cpp.includes('"/models/ship.glb"'), cpp);
    assert.ok(!cpp.includes("demoAssetUrl"), cpp);
    assert.ok(!cpp.includes("bblite/ir_web.hpp"), cpp);
    assert.ok(!manifest.features.includes("platform:web-objects"));
});

test("reads a parameter as the argument every call site passes", () => {
    const program = (
        calls: string,
    ) => `import { addToScene, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

function addBox(engine: Parameters<typeof createBox>[0], scene: ReturnType<typeof createSceneContext>, size: number): void {
    addToScene(scene, createBox(engine, { size }));
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
${calls}
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(
        program("    addBox(engine, scene, 2);\n    addBox(engine, scene, 2);"),
        { fileName: "parameter-argument.ts" },
    );
    assert.match(cpp, /bbl::BoxOptions\{2\.0f, 2\.0f, 2\.0f\}/);
    // Call sites passing different values leave the parameter a run-time
    // one, which the options read at run time.
    const { cpp: varying } = compileIrSource(
        program("    addBox(engine, scene, 2);\n    addBox(engine, scene, 3);"),
        { fileName: "parameter-arguments.ts" },
    );
    assert.match(varying, /bbl::BoxOptions\{static_cast<float>\(\w+_size\), /);
});

test("folds a module-relative asset through a parameter only where every call site passes import.meta.url", () => {
    const program = (
        calls: string,
    ) => `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";

function demoAssetUrl(path: string, moduleUrl: string): string {
    const url = new URL(path, moduleUrl);
    return url.href;
}
function configure(moduleUrl: string): void {
    const base = demoAssetUrl("./", moduleUrl);
    console.log(base);
}
${calls}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
export {};
`;
    assert.match(
        staged(program("configure(import.meta.url);")).dump,
        /declare base#\d+ = constant\("\/"\)/,
    );
    // A string equal to the module URL is not one: provenance, not value;
    // and a parameter no call site passes is not one either.
    for (const calls of [
        `configure(import.meta.url);\nconfigure(${JSON.stringify(nativeModuleUrl)});`,
        "",
    ])
        assert.doesNotMatch(
            staged(program(calls)).dump,
            /declare base#\d+ = constant/,
        );
});

test("unboxes an engine operand under a type assertion by the asserted type, checked", () => {
    // `scene.camera` is a union (`Camera | null`) set by no store of the
    // program: the assertion names the handle the native call takes.
    const { cpp } = compileIrSource(
        engineProgram(
            `    attachFreeControl(scene.camera as FreeCamera, canvas, scene);`,
            { imports: ["attachFreeControl", "type FreeCamera"] },
        ),
        { fileName: "asserted-camera.ts" },
    );
    assert.ok(
        cpp.includes(
            'bbl::attach_free_control(l1_engine, bbl::ir::present_optional(bbl::ir::optional_engine_handle<bbl::CameraHandle>(l2_scene.camera), "asserted-camera.ts:7"), l2_scene)',
        ),
        cpp,
    );
});

test("sets a free camera's position and target whole, the arguments first", () => {
    const { cpp } = compileIrSource(
        engineProgram(
            `    const camera = createFreeCamera({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    camera.position.set(1, 2, Math.sqrt(9));
    camera.target.set(0, 1, 0);
    attachFreeControl(camera, canvas, scene);`,
            { imports: ["attachFreeControl", "createFreeCamera"] },
        ),
        { fileName: "camera-set.ts" },
    );
    assert.match(
        cpp,
        /\{ const bbl::Vec3d set_value\{1\.0, 2\.0, [^;]*sqrt[^;]*\}; bbl::set_camera_vector\([^;]*, &bbl::CameraRecord::position, set_value\); \}/,
    );
    assert.match(
        cpp,
        /const bbl::Vec3d set_value\{0\.0, 1\.0, 0\.0\}; bbl::set_camera_target\([^;]*, set_value\)/,
    );
});

test("stores a scene's image processing", () => {
    const source = (store: string) =>
        engineProgram(`    ${store}`, { imports: ["StandardToneMapping"] });
    const { cpp } = compileIrSource(
        source(`scene.imageProcessing.toneMappingEnabled = false;
    scene.imageProcessing.exposure = 0.85;
    scene.imageProcessing.contrast = 1.15;
    scene.imageProcessing.toneMapping = StandardToneMapping;`),
        { fileName: "image-processing.ts" },
    );
    assertLines(
        cpp,
        [
            "l2_scene.environment.tone_mapping_enabled = false;",
            "l2_scene.environment.exposure = 0.85f;",
            "l2_scene.environment.contrast = 1.15f;",
            'l2_scene.environment.tone_mapping = "StandardToneMapping";',
        ],
        { trim: true },
    );
    for (const [store, detail] of [
        [
            "scene.imageProcessing.toneMappingEnabled = Math.random() > 2;",
            "imageProcessing.toneMappingEnabled takes a boolean generation knows here.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(source(store), {
                    fileName: "image-processing.ts",
                }),
            (error: unknown) =>
                error instanceof CompileError && error.detail === detail,
        );
});

test("binds an effect texture by a binding name generation knows, a solid texture through its Texture2D storage", () => {
    const source = (key: string) => `import {
    createEffectRenderer, createEffectWrapper, createEngine, createSolidTexture2D,
    registerEffectRenderer, setEffectTexture, startEngine,
} from "babylon-lite";

const FRAGMENT_WGSL = \`@group(0) @binding(0) var inputTexture:texture_2d<f32>;
@group(0) @binding(1) var inputSampler:sampler;
@fragment fn effectFragment(input:EffectVertexOutput)->@location(0) vec4<f32>{return textureSample(inputTexture,inputSampler,input.uv);}\`;

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const texture = createSolidTexture2D(engine, 0.25, 0.5, 1, 1);
    const effect = createEffectWrapper(engine, {
        name: "effect-texture",
        fragmentWGSL: FRAGMENT_WGSL,
        bindings: [
            { name: "inputTexture", binding: 0, kind: "texture" },
            { name: "inputSampler", binding: 1, kind: "sampler", textureBinding: "inputTexture" },
        ],
    });
    setEffectTexture(effect, ${key}, texture);
    registerEffectRenderer(createEffectRenderer(engine, effect, { name: "effect-texture", clear: true }));
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp } = compileIrSource(source('"inputTexture"'), {
        fileName: "effect-texture.ts",
    });
    assert.match(
        cpp,
        /bbl::set_effect_texture\(l\d+_engine, l\d+_effect, bbl::EffectBindingKey\{std::string\("inputTexture"\)\}, l\d+_texture\)/,
    );
    assert.match(
        compileIrSource(source("0"), { fileName: "effect-texture.ts" }).cpp,
        /bbl::EffectBindingKey\{static_cast<double>\(0\.0\)\}/,
    );
    assert.match(
        compileIrSource(source("String(Math.random())"), {
            fileName: "effect-texture.ts",
        }).cpp,
        /bbl::ir::effect_binding_key\(/,
    );
});

test("creates a bloom composite over a render target, its uniforms updated", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addTask, addTaskAtStart, addToScene, createArcRotateCamera, createBloomPostProcessTask, createBox, createEngine, createRenderTarget, createRenderTask, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine, 1));
    const source = createRenderTarget({ lbl: "source", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: { width: 256, height: 256 } });
    const task = createRenderTask({ name: "source", rt: source, clrColor: scene.clearColor, clr: true }, engine, scene);
    const bloom = createBloomPostProcessTask({ name: "bloom", sourceTexture: source, targetTexture: engine.scRT, threshold: 0.1, weight: 2, kernel: 64 }, engine, scene);
    addTaskAtStart(scene, task);
    addTask(scene, bloom);
    await registerScene(scene);
    bloom.updateUniforms();
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "bloom.ts" },
    );
    assert.match(
        cpp,
        /l\d+_source = bbl::create_render_target\(\w+, bbl::RenderTargetOptions\{\.samples = 1u, \.has_color = true, \.has_depth = true, \.width = 256u, \.height = 256u, /,
    );
    assert.match(
        cpp,
        /bbl::create_composite_post_process_task_0\(\w+, bbl::PostProcessCompositeInputs\{"bloom", \w+, \{\}, bbl::swapchain_render_target\(\w+\), /,
    );
    assert.match(
        cpp,
        /#include <bblite\/upstream\/frame_graph_post_process\.hpp>/,
    );
    assert.match(
        cpp,
        /bbl::RenderTaskOptions\{\.name = std::string\("source"\), \.target = \w+, \.clear_color = \w+\.clear_color, \.clear = true,/,
    );
    assert.match(cpp, /bbl::update_post_process_uniforms\(\w+, \w+_bloom\);/);
    assert.ok(manifest.features.includes("renderer:post-process"));
});

test("sets an engine vector from one array value spread, lane by lane", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
function turn(angle: number): number[] {
    return [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    box.rotationQuaternion.set(...turn(0.5));
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "spread-set.ts" },
    );
    assert.match(
        cpp,
        /const bbl::js::Array<double> (\w+) = [^;]*turn[^;]*;[\s\S]*\1\[0u\][\s\S]*\1\[3u\]/,
    );
});

test("chains a post-process pass onto the target the one before it writes, and sets an option of it", () => {
    const { cpp } = compileIrSource(
        `import { addTask, addTaskAtStart, addToScene, createArcRotateCamera, createBlackAndWhitePostProcessTask, createBlurPostProcessTask, createBox, createEngine, createRenderTarget, createRenderTask, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createBox(engine, 1));
    const source = createRenderTarget({ lbl: "source", format: engine.format, samples: 1, size: { width: 256, height: 256 } });
    addTaskAtStart(scene, createRenderTask({ name: "source", rt: source, clr: true }, engine, scene));
    const blurX = createBlurPostProcessTask({ name: "blur-x", sourceTexture: source, direction: { x: 1, y: 0 }, kernel: 16 }, engine, scene);
    const gray = createBlackAndWhitePostProcessTask({ name: "gray", sourceTexture: blurX.outputTexture, targetTexture: engine.scRT, degree: 0 }, engine, scene);
    addTask(scene, blurX);
    addTask(scene, gray);
    await registerScene(scene);
    gray.degree = 0.5;
    gray.updateUniforms();
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "blur.ts" },
    );
    assert.match(
        cpp,
        /bbl::PostProcessPassOptions\{"gray", 1u, bbl::render_target_texture\(bbl::handle_at\(\w+\.frame_tasks, \w+_blurX\)\.post_process\.output_target\)/,
    );
    assert.match(
        cpp,
        /bbl::handle_at\(\w+\.frame_tasks, \w+_gray\)\.post_process\.passes\[0\]\.params\[0\] = 0\.5;/,
    );
});

/** A geometry renderer task whose textures a render task and a post-process pass (its `cocDepth`) take, then `after`'s statements. */
function geometryTaskProgram(
    after = "",
    cocDepth = "geometryNormalizedViewDepthTexture",
): string {
    return `import { addTask, addToScene, createArcRotateCamera, createBox, createCircleOfConfusionPostProcessTask, createEngine, createGeometryRendererTask, createRenderTarget, createRenderTask, createSceneContext, GeometryTextureType, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    addToScene(scene, createBox(engine, 1));
    const color = createRenderTarget({ lbl: "color", format: engine.format, samples: 1, size: { width: 256, height: 256 } });
    const geometry = createGeometryRendererTask({ name: "geometry", samples: 1, textureDescriptions: [{ type: GeometryTextureType.NORMALIZED_VIEW_DEPTH }] }, engine, scene);
    const task = createRenderTask({ name: "color", rt: color, depth: geometry.geometryDepthTexture, clrColor: scene.clearColor, clr: true }, engine, scene);
    const coc = createCircleOfConfusionPostProcessTask({ name: "coc", sourceTexture: color, depthTexture: geometry.${cocDepth}!, camera, targetTexture: engine.scRT }, engine, scene);
    addTask(scene, geometry);
    addTask(scene, task);
    addTask(scene, coc);
    ${after}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
}

test("creates a geometry renderer task whose textures a render task's depth and a pass take", () => {
    const { cpp, manifest } = compileIrSource(geometryTaskProgram(), {
        fileName: "geometry.ts",
    });
    assert.match(
        cpp,
        /bbl::create_geometry_renderer_task\(\w+, \w+, bbl::GeometryTaskOptions\{"geometry", 0u, 1u, \{bbl::GeometryTextureDescription\{bbl::GeometryTextureType::normalized_view_depth, bbl::GeometryTextureFormat::automatic\}\}, bbl::RenderTargetHandle\{\}, false, bbl::Color4\{\}, \{\}, \{\}, std::nullopt\}\)/,
    );
    assert.match(
        cpp,
        /bbl::RenderTaskOptions\{\.name = std::string\("color"\), [^;]*\.depth = bbl::geometry_task_depth_texture\(\w+_geometry\)/,
    );
    assert.match(
        cpp,
        /bbl::geometry_task_texture\(\w+_geometry, bbl::GeometryTextureType::normalized_view_depth\)/,
    );
    assert.match(
        JSON.stringify(
            compileIrSource(geometryTaskProgram(), {
                fileName: "geometry.ts",
            }).manifest,
        ),
        /"geometryOutputTasks":\[\{"shaderIndex":0,"attachments":\["NORMALIZED_VIEW_DEPTH"\],"emitColor":false\}\]/,
    );
    assert.ok(manifest.features.includes("renderer:geometry-output"));
});

test("copies a render target and a geometry task's texture, over a viewport, after a render task resolving into a target", () => {
    const { cpp, manifest } = compileIrSource(
        geometryTaskProgram(
            `addTask(scene, createCopyToTextureTask({ name: "depth-copy", sourceTexture: geometry.geometryNormalizedViewDepthTexture!, targetTexture: color, viewport: { x: 0, y: 0, width: 0.25, height: 0.25 } }, engine, scene));
    addTask(scene, createCopyToTextureTask({ sourceTexture: color, targetTexture: engine.scRT }, engine, scene));
    addTask(scene, createCopyToTextureTask({ name: "history", sourceTexture: color, targetTexture: resolved, ownsTargetTexture: true }, engine, scene));`,
        )
            .replace("createBox,", "createBox, createCopyToTextureTask,")
            .replace(
                'const task = createRenderTask({ name: "color", rt: color,',
                'const resolved = createRenderTarget({ lbl: "resolved", format: engine.format, samples: 1, size: { width: 256, height: 256 } });\n    const task = createRenderTask({ name: "color", rt: color, rst: resolved,',
            ),
        { fileName: "copy.ts" },
    );
    assert.match(
        cpp,
        /bbl::RenderTaskOptions\{\.name = std::string\("color"\), [^;]*\.resolve_target = \w+_resolved/,
    );
    assert.match(
        cpp,
        /bbl::create_copy_to_texture_task\(\w+, \w+, bbl::CopyTaskOptions\{"depth-copy", bbl::geometry_task_texture\(\w+_geometry, bbl::GeometryTextureType::normalized_view_depth\), \w+_color, bbl::RenderTargetHandle\{\}, true, bbl::NormalizedViewport\{0\.0, 0\.0, 0\.25, 0\.25\}\}\)/,
    );
    assert.match(
        cpp,
        /bbl::CopyTaskOptions\{"copy-task", bbl::render_target_texture\(\w+_color\), bbl::swapchain_render_target\(\w+\), bbl::RenderTargetHandle\{\}, false, bbl::NormalizedViewport\{\}\}/,
    );
    assert.match(
        cpp,
        /bbl::CopyTaskOptions\{"history", [^;]*, \w+_resolved, bbl::RenderTargetHandle\{\}, false, bbl::NormalizedViewport\{\}, true\}/,
    );
    assert.ok(manifest.features.includes("renderer:geometry-output"));
});

test("copies the geometry textures an array holds, each element read as the texture it is", () => {
    const { cpp } = compileIrSource(
        geometryTaskProgram(
            `const tiles = [geometry.geometryNormalizedViewDepthTexture!, color];
    for (let i = 0; i < tiles.length; ++i)
        addTask(scene, createCopyToTextureTask({ name: "tile", sourceTexture: tiles[i]!, targetTexture: color, viewport: { x: i / 2, y: 0, width: 0.5, height: 0.25 } }, engine, scene));`,
        ).replace("createBox,", "createBox, createCopyToTextureTask,"),
        { fileName: "tiles.ts" },
    );
    // An element of a dynamic array may be a texture a task publishes: read
    // as the value it holds, a render texture either way.
    assert.match(
        cpp,
        /bbl::CopyTaskOptions\{"tile", bbl::ir::unbox_engine_widened<bbl::RenderTextureRef, bbl::RenderTargetHandle>\(bbl::ir::element\(/,
    );
});

test("copies the geometry textures records hold, a loop over each strip of them in a function called per strip, and a branch on the engine's sample count", () => {
    const { cpp, manifest } = compileIrSource(
        geometryTaskProgram(
            `const strips = [{ name: "depth", source: geometry.geometryNormalizedViewDepthTexture! }, { name: "color", source: color }];
    const place = (strip: { name: string; source: typeof color }[], y: number) => {
        const width = 1 / strip.length;
        for (let i = 0; i < strip.length; i++) {
            const entry = strip[i]!;
            addTask(scene, createCopyToTextureTask({ name: \`impostor-\${entry.name}\`, sourceTexture: entry.source, targetTexture: color, viewport: { x: i * width, y, width, height: 0.15 } }, engine, scene));
        }
    };
    place(strips, 0);
    place([{ name: "again", source: color }], 0.85);
    const samples = engine.msaaSamples as 1 | 4;
    if (samples > 1) addTask(scene, createCopyToTextureTask({ name: "resolve", sourceTexture: color, targetTexture: engine.scRT }, engine, scene));`,
        ).replace("createBox,", "createBox, createCopyToTextureTask,"),
        { fileName: "strips.ts" },
    );
    assert.deepEqual(manifest.copyTasks, [
        "impostor-depth",
        "impostor-color",
        "impostor-again",
        "resolve",
    ]);
    assert.match(
        cpp,
        /bbl::ir::box_engine\(bbl::geometry_task_texture\(\w+_geometry, bbl::GeometryTextureType::normalized_view_depth\)\)/,
    );
    assert.match(
        cpp,
        /bbl::CopyTaskOptions\{[^;]*bbl::ir::unbox_engine_widened<bbl::RenderTextureRef, bbl::RenderTargetHandle>\(/,
    );
    assert.doesNotMatch(cpp, /"impostor-depth"/);
    // A record a store changes keeps no name generation folds: the task name is built at run time.
    const changed = compileIrSource(
        geometryTaskProgram(
            `const strips = [{ name: "depth", source: color }];
    strips[0]!.name = "changed";
    for (let i = 0; i < 1; i++) addTask(scene, createCopyToTextureTask({ name: \`impostor-\${strips[i]!.name}\`, sourceTexture: strips[i]!.source, targetTexture: color }, engine, scene));`,
        ).replace("createBox,", "createBox, createCopyToTextureTask,"),
        { fileName: "changed.ts" },
    );
    assert.ok(!(changed.manifest.copyTasks ?? []).includes("impostor-depth"));
    assert.match(
        changed.cpp,
        /bbl::js::concat\(std::string_view\("impostor-"\)/,
    );
});

test("refuses a geometry task's texture it was not asked for and its depth sampled as colour, and boxes one a local holds", () => {
    assert.throws(
        () =>
            compileIrSource(geometryTaskProgram("", "geometryAlbedoTexture"), {
                fileName: "geometry.ts",
            }),
        /Geometry task did not request ALBEDO\./,
    );
    assert.throws(
        () =>
            compileIrSource(geometryTaskProgram("", "geometryDepthTexture"), {
                fileName: "geometry.ts",
            }),
        /Frame-graph depthTexture is sampled as colour, so it cannot be a depth attachment\./,
    );
    const { cpp } = compileIrSource(
        geometryTaskProgram(
            "const depth = geometry.geometryDepthTexture; console.log(depth);",
        ),
        { fileName: "geometry.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::box_engine\(bbl::geometry_task_depth_texture\(/,
    );
});

test("a slot naming the textures it takes compares a render target with them as it does a task's texture", () => {
    const program = (depth: string) =>
        geometryTaskProgram()
            .replace("createBox,", "createBox, createSsaoTask,")
            .replace(
                "const geometry =",
                'const shared = createRenderTarget({ lbl: "shared", dFormat: "depth32float", samples: 1, size: { width: 256, height: 256 } });\n    const geometry =',
            )
            .replace(
                "addTask(scene, coc);",
                `addTask(scene, coc);\n    addTask(scene, createSsaoTask({ depthTexture: ${depth}, camera, radius: 0.6 }, engine, scene));`,
            );
    const compile = (source: string) =>
        compileIrSource(source, { fileName: "slot-sources.ts" });
    assert.match(
        compile(program("geometry.geometryDepthTexture")).cpp,
        /create_ssao_task_0\(/,
    );
    assert.throws(
        () => compile(program("shared")),
        /createSsaoTask depthTexture accepts geometry-depth textures, received a render-target one\./,
    );
    // A render task's depth is either.
    assert.match(
        compile(
            program("geometry.geometryDepthTexture").replace(
                "depth: geometry.geometryDepthTexture,",
                "depth: shared,",
            ),
        ).cpp,
        /bbl::RenderTaskOptions\{\.name = std::string\("color"\), [^;]*\.depth = bbl::render_target_texture\(\w+_shared\)/,
    );
});

test("makes a host page's markup on the engine once it is created and presents into the page's canvas", () => {
    const page = (source: string) =>
        compileIrSource(
            `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function run(): Promise<void> {
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
${source}
    await registerScene(scene);
    await startEngine(engine);
}
void run();
`,
            hostUiOptions(
                {
                    styleSheets: [
                        {
                            text: "canvas { width: 640px; height: 360px; }",
                            line: 3,
                        },
                    ],
                    htmlAttributes: { lang: "en" },
                    elements: [
                        {
                            tag: "div",
                            attributes: { id: "frame" },
                            children: [
                                {
                                    tag: "canvas",
                                    attributes: { id: "renderCanvas" },
                                },
                            ],
                        },
                    ],
                },
                { fileName: "page.ts" },
            ),
        );
    const { cpp, manifest } = page("");
    const lines = cpp.split("\n").map((line) => line.trim());
    const created = lines.findIndex((line) =>
        line.includes("stored_engine = bbl::StoredEngine("),
    );
    const expected = [
        'const auto host_ui_style_1 = bbl::ui_create_element((*stored_engine), "style");',
        'bbl::ui_set_attribute((*stored_engine), bbl::ui_document_root((*stored_engine), bbl::UiDocumentPart::Html), "lang", "en");',
        'const auto host_ui_element_2 = bbl::ui_create_element((*stored_engine), "div");',
        'const auto host_ui_element_3 = bbl::ui_create_element((*stored_engine), "canvas");',
        "bbl::ui_append_child((*stored_engine), host_ui_element_2, host_ui_element_3);",
        "bbl::ui_append_to_root((*stored_engine), host_ui_element_2);",
        'const auto host_ui_surface = bbl::ui_get_element_by_id((*stored_engine), "renderCanvas");',
        "(*stored_engine).surface_canvas = host_ui_surface;",
        "bbl::handle_at((*stored_engine).ui_elements, host_ui_surface).client_rect_requested = true;",
    ];
    let at = created;
    for (const line of expected) {
        const found = lines.indexOf(line, at + 1);
        assert.ok(
            found > at,
            `missing in order after line ${at}:\n${line}\nin:\n${cpp}`,
        );
        at = found;
    }
    // The scene presents into the canvas through its default render task.
    assert.ok(
        lines.some((line) =>
            line.includes(
                "(bbl_ensure_default_render_task(l2_scene), bbl::register_scene(l2_scene));",
            ),
        ),
        cpp,
    );
    for (const feature of [
        "ui:rml",
        "renderer:surface",
        "frame-graph:resources",
        "frame-graph:target-disposal",
        "renderer:geometry-output",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    // The canvas's size is its element's, which the IR does not read yet.
    assert.throws(
        () => page("    const width = canvas.width;\n    console.log(width);"),
        /The width of a host page canvas that is the engine's surface is not spelled yet\./,
    );
});

test("presents a second scene into a page's second canvas through an additional surface", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, attachControl, createArcRotateCamera, createBox, createEngine, createSceneContext, createSurface, registerScene, startEngine } from "babylon-lite";
import type { ArcRotateCamera } from "babylon-lite";
async function main(): Promise<void> {
    const renderCanvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const canvasB = document.getElementById("canvasB") as HTMLCanvasElement;
    const engine = await createEngine(renderCanvas);
    const surfaceB = createSurface(engine, canvasB);
    const sceneA = createSceneContext(engine);
    sceneA.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(sceneA, createBox(engine, 1));
    const sceneB = createSceneContext(surfaceB);
    sceneB.camera = createArcRotateCamera(1, 1, 5, { x: 0, y: 0, z: 0 });
    attachControl(sceneB.camera as ArcRotateCamera, canvasB, sceneB);
    addToScene(sceneB, createBox(surfaceB.engine, 2));
    await registerScene(sceneA);
    await registerScene(sceneB);
    await startEngine(engine);
    canvasB.dataset.ready = "true";
}
main().catch(console.error);
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                    { tag: "canvas", attributes: { id: "canvasB" } },
                ],
            },
            { fileName: "surfaces.ts" },
        ),
    );
    // The second canvas, looked up once the engine owns the page, is the
    // surface's element; the engine's own canvas is its surface.
    const lines = cpp.split("\n").map((line) => line.trim());
    const created = lines.findIndex((line) =>
        line.includes("stored_engine = bbl::StoredEngine("),
    );
    const lookup = lines.findIndex((line) => line.includes('"canvasB"'));
    assert.ok(created >= 0 && lookup > created, cpp);
    assert.match(cpp, /bbl::create_surface\([^,]+, /);
    assert.match(cpp, /bbl::create_scene_context\([^)]*surface/i);
    // Its scene presents into it through its default render task.
    assert.match(
        cpp,
        /bbl_ensure_default_render_task\((l\d+_sceneB)\), bbl::register_scene\(\1\)/,
    );
    // The surface's engine is the program's, as an engine handle is held.
    assert.match(
        cpp,
        /bbl::create_box\(\(\*stored_engine\), bbl::BoxOptions\{2\.0f/,
    );
    assert.ok(manifest.features.includes("renderer:surface"));
});

/** A page whose canvas precedes `start.js`, a classic script of `source`. */
function startupPageOptions(source: string): ReturnType<typeof hostUiOptions> {
    const options = hostUiOptions(
        {
            elements: [
                { tag: "canvas", attributes: { id: "renderCanvas" } },
                {
                    tag: "script",
                    startupScript: "start.js",
                    attributes: { src: "/start.js" },
                },
            ],
        },
        { fileName: "page.ts" },
    );
    return {
        ...options,
        hostPage: {
            ...options.hostPage!,
            startup: [{ fileName: "start.js", source }],
        },
    };
}

const STARTUP_ENTRY = `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;

test("builds markup of form controls as retained elements, and reads the location at run time where a link navigates", () => {
    const { cpp } = compileIrSource(
        STARTUP_ENTRY.replace(
            'canvas.dataset.ready = "true";',
            'canvas.dataset.ready = "true";\n    canvas.dataset.search = location.search;',
        ),
        startupPageOptions(`(function () {
  var panel = document.createElement('div');
  panel.innerHTML = '<form class="controls"><select name="view"><option value="a">A</option><option value="b">B</option></select></form><a href="?view=b">B</a>';
  document.body.prepend(panel);
  var form = panel.querySelector('form');
  form.addEventListener('change', function () {});
  var view = form.elements.namedItem('view');
  var data = new FormData(form);
  var link = panel.querySelector('a');
  link.href = link.href + '#x';
  history.replaceState(null, '', '?view=b');
  window.dispatchEvent(new CustomEvent('panel-ready', { detail: [view !== null, data.get('view')] }));
})();`),
    );
    // A form's control by name, its entries, a link's href read and written.
    assert.match(cpp, /bbl::ui_form_named_item\(/);
    assert.match(cpp, /bbl::ir::make_form_data\(bbl::ui_form_entries\(/);
    assert.match(cpp, /bbl::ui_get_url_attribute\([^;]*"href", /);
    assert.match(cpp, /bbl::ui_set_attribute\([^;]*"href", /);
    assert.match(
        cpp,
        /bbl::ir::dispatch_custom_event\([^;]*bbl::DomEventTarget::window\(\), "panel-ready", /,
    );
    assert.doesNotMatch(cpp, /replaceState/);
    // The controls are retained elements, which a run-time query walks.
    assert.match(cpp, /bbl::ui_set_inner_rml\([^;]*, ""\);/);
    assert.match(cpp, /bbl::ui_create_element\([^;]*"select"\)/);
    assert.match(cpp, /bbl::ui_set_attribute\([^;]*"name", "view"\);/);
    assert.match(cpp, /bbl::ui_query_element\(/);
    assert.doesNotMatch(cpp, /ui_query_markup/);
    // A link navigates: the page's search is the run's.
    assert.match(cpp, /bbl::ui_set_link_navigation\(/);
    assert.match(cpp, /bbl::pal::window_location_search\(/);
});

test("a <style> element's text is one of the sheets generation knows, any other throwing", () => {
    const program = (sheet: string): string =>
        engineProgram(`
    const add = (css: string): void => {
        const style = document.createElement("style");
        style.textContent = css;
        document.head.appendChild(style);
    };
    add(".a { color: red; }");
    add(${sheet});
`);
    const { cpp } = compileIrSource(program('".b { color: blue; }"'), {
        fileName: "style-sheets.ts",
    });
    assert.match(
        cpp,
        /if \(bbl_css == "\.a \{ color: red; \}"\) \{[^}]*\} else if \(bbl_css == "\.b \{ color: blue; \}"\) \{[^}]*\} else throw std::logic_error\(/,
    );
    assert.throws(
        () =>
            compileIrSource(program('localStorage.getItem("css") ?? ""'), {
                fileName: "style-sheets.ts",
            }),
        /A <style> element's text is a sheet generation knows here/,
    );
});

test("runs a host page's startup script at its script element, in a window application", () => {
    const { cpp, manifest } = compileIrSource(
        STARTUP_ENTRY,
        startupPageOptions(`(function () {
  var style = document.createElement('style');
  style.textContent = '#overlay { color: red; }';
  document.head.appendChild(style);
  var overlay = document.createElement('div');
  overlay.innerHTML = '<div class="ring"></div><div class="text">Loading</div>';
  document.body.prepend(overlay);
  var canvas = document.getElementById('renderCanvas');
  if (canvas) {
    var observer = new MutationObserver(function () { if (canvas.dataset.ready === 'true') observer.disconnect(); });
    observer.observe(canvas, { attributes: true, attributeFilter: ['data-ready'] });
  }
  function fail(msg) {
    var text = overlay.querySelector('.text');
    text.textContent = msg;
    text.style.display = 'block';
    overlay.querySelector('.ring').innerHTML = '<span>Error</span>';
  }
  window.addEventListener('scene-load-error', function (e) { fail(e.detail); });
  window.addEventListener('error', function (e) { fail(e.message || 'An error occurred'); });
  window.addEventListener('unhandledrejection', function (e) { fail(String(e.reason)); });
})();
`),
    );
    // The script runs where the page's parser meets it, on the window
    // realm's loop, before the entry.
    assert.match(cpp, /bbl::pal::run_window_application/);
    assert.match(
        cpp,
        /dispatch_callback\(\[&\] \{\s*bbl_program::f\d+_startup\(\);\s*\}\);/,
    );
    // Its style sheet, held in a var bound where it is declared.
    assert.match(cpp, /bbl::ui_add_id_style\([^;]*"overlay", "color:red;"/);
    // Its markup, numbered for the queries that find it at generation.
    assert.match(
        cpp,
        /bbl::ui_set_inner_rml\([^;]*"<div class=\\"ring\\" data-bbl-node=\\"0\\"><\/div><div class=\\"text\\" data-bbl-node=\\"1\\">Loading<\/div>"\)/,
    );
    for (const each of ["text", "ring"])
        assert.match(
            cpp,
            new RegExp(
                `bbl::ui_query_markup_first\\([^;]*\\{0u, "div"\\}, \\{1u, "div"\\}[^;]*::Class, "${each}", ""`,
            ),
        );
    assert.match(
        cpp,
        /bbl::ui_set_inner_rml\([^;]*"<span data-bbl-node=\\"0\\">Error<\/span>"\)/,
    );
    assert.match(cpp, /bbl::ui_set_text\([^;]*bbl::ir::nullable_dom_string\(/);
    assert.match(cpp, /bbl::ui_set_style_property\([^;]*"display", /);
    // Prepended before the body's first other child.
    assert.match(cpp, /bbl::ui_first_child_node\([^;]*\{node_0\}\)/);
    assert.match(cpp, /bbl::ui_insert_child\([^;]*node_0, reference\)/);
    // The observer and the window's listeners.
    assert.match(
        cpp,
        /bbl::pal::create_mutation_observer\(bbl::ir::void_callback\(/,
    );
    assert.match(
        cpp,
        /->observe\([^;]*std::vector<std::string>\{"data-ready"\}, false\)/,
    );
    assert.match(cpp, /->disconnect\(\)/);
    assert.match(
        cpp,
        /bbl::on_dom_custom\([^;]*bbl::DomEventTarget::window\(\), "scene-load-error"/,
    );
    assert.match(cpp, /bbl::pal::window_on_application_error\(false, /);
    assert.match(cpp, /bbl::pal::window_on_application_error\(true, /);
    assert.ok(manifest.features.includes("platform:window"));
});

test("stores markup a run chooses among the strings generation finds, and queries it at run time", () => {
    const source = (stack: string) => `function button(label: string): string {
    return '<button class="go">' + label + '</button>';
}
function panel(stack: boolean): void {
    const root = document.createElement("div");
    let label = "Apply";
    const go = button(label);
    const cancel = '<button class="cancel">' + label + '</button>';
    label = "Later";
    root.innerHTML = '<div class="choices' + (stack ? ' stacked' : '') + '">' + (stack ? go + cancel : cancel + go) + '</div>';
    const apply = root.querySelector(".go") as HTMLElement;
    apply.addEventListener("click", () => { apply.textContent = "Done"; });
    document.body.append(root);
}
const selected = performance.now() >= 0;
panel(selected);
panel(${stack});
`;
    const { cpp } = compileIrSource(source("!selected"), {
        fileName: "markup-alternatives.ts",
    });
    // Each markup the store may set, a superset of the run's: a reassigned
    // local holds any value written to it.
    const arms = [
        ...cpp.matchAll(/if \(stored == "([^;]*?)"\) \{ return "/g),
    ].map((match) => match[1]!.replace(/\\"/g, '"'));
    assert.ok(
        arms.includes(
            '<div class="choices stacked"><button class="go">Apply</button><button class="cancel">Apply</button></div>',
        ),
    );
    assert.ok(
        arms.includes(
            '<div class="choices"><button class="cancel">Later</button><button class="go">Apply</button></div>',
        ),
    );
    assert.equal(arms.length, 16);
    assert.match(
        cpp,
        /bbl::ui_set_inner_rml\([^;]*\[\]\(const std::string& stored\) -> std::string \{ if \(stored == /,
    );
    // The query tests every alternative's elements at run time.
    assert.match(
        cpp,
        /bbl::ir::optional_engine\(bbl::ui_query_markup_first\([^;]*\{0u, "div"\}, \{1u, "button"\}[^;]*\{bbl::UiSelectorTestKind::Class, "go", ""\}\)\)/,
    );
    // A dynamic markup string in a realm lowers to runtime HTML parsing (`ui_set_inner_html`).
    assert.match(
        compileIrSource(
            source("selected").replace(
                'let label = "Apply";',
                "let label = String(performance.now());",
            ),
            { fileName: "markup-unknown.ts" },
        ).cpp,
        /bbl::ui_set_inner_html\(/,
    );
});

test("knows the markups a loop over a record literal's elements stores, their fields joined arrays", () => {
    const { cpp } = compileIrSource(
        `const ICON_A = ["<div>", "a", "</div>"].join("");
const ICON_B = ["<span>", "b", "</span>"].join("");
const TOOLS: readonly { readonly key: string; readonly icon: string }[] = [
    { key: "1", icon: ICON_A },
    { key: "2", icon: ICON_B },
];
const root = document.createElement("div");
for (const tool of TOOLS) {
    const button = document.createElement("button");
    button.innerHTML = tool.icon + \`<span class="key">\${tool.key}</span>\`;
    root.appendChild(button);
}
document.body.append(root);
`,
        { fileName: "markup-loop.ts" },
    );
    const arms = [
        ...cpp.matchAll(/if \(stored == "([^;]*?)"\) \{ return "/g),
    ].map((match) => match[1]!.replace(/\\"/g, '"'));
    // Each element's markup, within the superset of each field's strings.
    assert.ok(
        arms.includes('<div>a</div><span class="key">1</span>'),
        arms.join("\n"),
    );
    assert.ok(
        arms.includes('<span>b</span><span class="key">2</span>'),
        arms.join("\n"),
    );
    assert.equal(arms.length, 4);
});

test("creates SVG elements of the tags a parameter passes, stores cssText by its known strings, and replaces children", () => {
    const source = (
        tag: string,
    ) => `const panel = document.createElement("div");
document.body.append(panel);
function element(tag: string): SVGElement {
    return document.createElementNS("http://www.w3.org/2000/svg", tag);
}
function icon(left: string): SVGElement {
    const svg = element("svg");
    svg.style.cssText = \`position:absolute;left:\${left};top:80px\`;
    panel.append(svg);
    return svg;
}
const first = icon("80px");
const second = icon("280px");
const shape = element(${tag});
first.append(shape);
requestAnimationFrame(() => second.replaceChildren(shape));
`;
    const { cpp, manifest } = compileIrSource(source('"circle"'), {
        fileName: "retained-svg.ts",
    });
    // The tag read at run time: the call sites pass "svg" and "circle".
    assert.match(cpp, /bbl::ui_create_svg_element\([^;]*, (?!")/);
    assert.ok(manifest.features.includes("ui:inline-svg"));
    assert.ok(!manifest.features.includes("ui:svg-image"));
    // One lowering per string the store may store, chosen at run time.
    assert.match(
        cpp,
        /bbl::ui_set_attribute\([^;]*"style", \[\]\(const std::string& stored\) -> std::string \{ if \(stored == "position:absolute;left:80px;top:80px"\)/,
    );
    assert.match(
        cpp,
        /static_cast<void>\(bbl::ui_replace_children\([^;]*parent\)\); static_cast<void>\(bbl::ui_append_child\(/,
    );
    // An image created at run time reaches the SVG image feature.
    assert.ok(
        compileIrSource(source('"image"'), {
            fileName: "retained-svg-image.ts",
        }).manifest.features.includes("ui:svg-image"),
    );
    assert.throws(
        () =>
            compileIrSource(source('"div"'), {
                fileName: "retained-svg-outside.ts",
            }),
        /Native SVG element 'div' is outside the bounded svg\/shape\/text\/image subset/,
    );
});

test("draws on a created canvas through its 2D context, the canvas's handle", () => {
    const source = (
        kind: string,
    ) => `const canvas = document.createElement("canvas");
document.body.append(canvas);
const context = canvas.getContext(${kind});
function draw(target: CanvasRenderingContext2D, x: number): void {
    target.fillStyle = "#d7a960";
    target.fillRect(x, 0, target.canvas.width, 10);
    target.lineWidth = 2;
    target.imageSmoothingEnabled = false;
    target.beginPath();
    target.arc(x, 5, 3, 0, Math.PI);
    target.setTransform();
    target.fillText("label", x, 4);
}
requestAnimationFrame((time) => {
    if (context) draw(context, time);
});
`;
    const { cpp } = compileIrSource(source('"2d"'), {
        fileName: "canvas-2d.ts",
    });
    for (const spelled of [
        /bbl::ui_canvas_set_fill_style\([^;]*"#d7a960"\)/,
        /bbl::ui_canvas_fill_rect\([^;]*bbl::ui_canvas_width\(/,
        /bbl::ui_canvas_set_line_width\([^;]*, 2(?:\.0)?\)/,
        /bbl::ui_canvas_set_image_smoothing\([^;]*, false\)/,
        // A missing anticlockwise is false; setTransform() resets.
        /bbl::ui_canvas_arc\([^;]*, false\)/,
        /bbl::ui_canvas_reset_transform\(/,
        /bbl::ui_canvas_fill_text\([^;]*"label"/,
    ])
        assert.match(cpp, spelled);
    assert.throws(
        () =>
            compileIrSource(source('"webgl2"'), {
                fileName: "canvas-webgl.ts",
            }),
        /Retained native canvas only supports the '2d' context/,
    );
});

test("presents an engine-less 2D canvas on a host it creates and starts, animating a record and listening to window resizes", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createAnimationManager, createPropertyAnimationClip, createPropertyAnimationGroup, startAnimationManager } from "babylon-lite";
interface Target { position: { x: number } }
function draw(canvas: HTMLCanvasElement, target: Target): void {
    canvas.width = Math.max(1, Math.floor(canvas.clientWidth));
    canvas.dataset.x = String(target.position.x);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no context");
    ctx.fillStyle = "#f2b84b";
    ctx.fillRect(target.position.x, 0, 10, 10);
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const target: Target = { position: { x: -2 } };
const manager = createAnimationManager({ onUpdate: () => draw(canvas, target) });
const clip = createPropertyAnimationClip("slide", [{ path: "position.x", frameRate: 10, keys: [{ frame: 0, value: -2 }, { frame: 10, value: 2 }] }]);
createPropertyAnimationGroup(manager, target, clip, { fromFrame: 0, toFrame: 10, loop: true });
draw(canvas, target);
startAnimationManager(manager);
window.addEventListener("resize", () => draw(canvas, target));
`,
        { fileName: "presentation-host.ts" },
    );
    // The host first, its primary canvas made, started last.
    const lines = cpp.split("\n").map((line) => line.trim());
    const created = lines.findIndex((line) =>
        /= bbl::create_engine\(bbl::EngineOptions\{/.test(line),
    );
    const canvas = lines.findIndex((line) =>
        line.includes(
            'bbl::ui_primary_canvas((*stored_engine), "renderCanvas")',
        ),
    );
    const started = lines.findIndex((line) =>
        line.includes("bbl::start_engine("),
    );
    assert.ok(created >= 0 && canvas > created && started > canvas, cpp);
    // The host: its local where the entry holds it, else the stored engine.
    const host = String.raw`(?:\(\*stored_engine\)|l\d+_presentation_host)`;
    assert.match(
        cpp,
        new RegExp(
            String.raw`bbl::create_animation_manager\(${host}, bbl::PropertyAnimationManagerOptions\{\.on_update = `,
        ),
    );
    // The record's path, walked at each sample, its owner the identity.
    assert.match(
        cpp,
        /bbl::PropertyAnimationTargetKind::callback, \{\}, 0u, bbl::js::make_closure\(std::tuple<bbl::ir::Value>/,
    );
    assert.match(
        cpp,
        /bbl::ir::set\(bbl::ir::get\(std::get<0>\(environment\), "position", caches\[0\]\), "x"/,
    );
    assert.match(
        cpp,
        /bbl::ir::property_animation_owner\(bbl::ir::get\(std::get<0>\(environment\), "position", caches\[0\]\), "position\.x", retain\)/,
    );
    assert.match(
        cpp,
        new RegExp(
            String.raw`bbl::on_dom_pointer\(${host}, bbl::DomEventTarget::window\(\), "resize"`,
        ),
    );
    assert.match(
        cpp,
        new RegExp(
            String.raw`(?:${host}\.canvas_client_width|bbl::pal::window_element_size\(\w+_canvas\)\.width|bbl::ui_get_client_rect\(${host}, \w+_canvas\)\.unzoomed\(\)\.width)`,
        ),
    );
    for (const feature of ["backend:sdl", "renderer:canvas", "input:dom"])
        assert.ok(manifest.features.includes(feature), feature);
    assert.ok(!manifest.features.includes("platform:window"));
});

test("holds a Sprite2D handle as the pin's record of its layer and id, and plays sprite animations stepped by the program", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addSprite2D, createEngine, createGridSpriteAtlas, createSolidTexture2D, createSprite2DLayer, createSpriteAnimationManager, createSpriteRenderer, enableSprite2DYSort, getSprite2DHandleIndex, playSprite2DAnimation, registerSpriteRenderer, setSprite2DYSortHandleBias, startEngine, updateSprite2D, updateSpriteAnimationManager } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const atlas = createGridSpriteAtlas(createSolidTexture2D(engine, 1, 1, 1, 1), { cellWidthPx: 1, cellHeightPx: 1, columns: 1, rows: 1 });
const layer = createSprite2DLayer(atlas, { capacity: 2, depth: "none" });
const sprite = addSprite2D(layer, { positionPx: [10, 20], frame: 0 });
const state = enableSprite2DYSort(layer, { defaultBias: 2 });
updateSprite2D(sprite, { positionPx: [30, 40] });
setSprite2DYSortHandleBias(sprite, 5);
const manager = createSpriteAnimationManager();
playSprite2DAnimation(manager, sprite, 0, 3, true, 100, { removeWhenFinished: false });
for (let step = 0; step < 4; step++) updateSpriteAnimationManager(manager, 100);
const renderer = createSpriteRenderer(engine, { layers: [layer] });
renderer._beforeUpdate.push(() => updateSprite2D(sprite, { frame: 1 }));
registerSpriteRenderer(renderer);
await startEngine(engine);
console.log(getSprite2DHandleIndex(sprite), state.enabled);
`,
        { fileName: "sprite-handles.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::make_object\(bbl::ir::literal_shape<"layer", "id">\(\), \{bbl::ir::box_engine<bbl::Sprite2DLayerHandle>\(layer\), bbl::ir::Value\(bbl::add_sprite_2d\(/,
    );
    for (const spelled of [
        /bbl::update_sprite_2d_id\([^;]*, layer, id, /,
        /bbl::set_sprite_2d_y_sort_bias_id\([^;]*, layer, id, 5(?:\.0)?\)/,
        /bbl::enable_sprite_2d_y_sort\([^;]*std::optional<double>\{2(?:\.0)?\}/,
        /bbl::upstream::create_sprite_animation_manager\(/,
        /bbl::SpriteAnimationTarget\{bbl::SpriteAnimationTargetKind::sprite_2d, layer, id, \{\}\}, 0(?:\.0)?, 3(?:\.0)?, true, 100(?:\.0)?, false\)/,
        /bbl::upstream::update_sprite_animation_manager\(/,
        /bbl::sprite_2d_handle_index\(/,
        // The renderer's own hook list, its push the hook's installation.
        /bbl::sprite_renderer_before_update\([^;]*, bbl::js::make_closure\(/,
    ])
        assert.match(cpp, spelled);
    for (const feature of ["sprite:2d", "sprite:2d-y-sort", "sprite:animation"])
        assert.ok(manifest.features.includes(feature), feature);
});

test("runs a page script observing its canvas with a named callback and removing an element from its parent", () => {
    const { cpp } = compileIrSource(
        STARTUP_ENTRY,
        startupPageOptions(`(function () {
  var overlay = document.createElement('div');
  document.body.prepend(overlay);
  var canvas = document.getElementById('renderCanvas');
  if (!canvas) return;
  function hide() {
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
  }
  function check() {
    if (canvas.dataset.ready === 'true') { delete canvas.dataset.loading; hide(); return true; }
    return false;
  }
  if (!check()) new MutationObserver(check).observe(canvas, { attributes: true, attributeFilter: ['data-ready'] });
})();
`),
    );
    assert.match(
        cpp,
        /bbl::ir::optional_engine\(bbl::ui_tree_element\([^;]*bbl::UiTreeRead::Parent\)\)/,
    );
    // A dataset entry's delete removes its attribute.
    assert.match(cpp, /bbl::ui_remove_attribute\([^;]*"data-loading"\);/);
    assert.match(
        cpp,
        /bbl::pal::create_mutation_observer\(bbl::ir::void_callback\(/,
    );
});

test("erases a fetch replacement as loading instrumentation, and reads an injected global as undefined", () => {
    const { cpp } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
function install(canvas: HTMLElement): { done(): void } {
    const engineKB = Math.max(0, (globalThis as { __DEMO_ENGINE_KB?: number }).__DEMO_ENGINE_KB ?? 0);
    const original = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
        const response = await original.call(globalThis, input, init);
        canvas.dataset.progress = "50";
        return response;
    };
    globalThis.fetch = wrapped;
    canvas.dataset.loadingSize = engineKB > 0 ? "Engine " + engineKB + " KB" : "Assets";
    return {
        done(): void {
            if (globalThis.fetch === wrapped) {
                globalThis.fetch = original;
            }
            delete canvas.dataset.progress;
        },
    };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const progress = install(canvas);
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 4, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    progress.done();
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "fetch-instrumentation.ts" },
    );
    // A realm program, whose canvas's dataset is its document's.
    assert.match(cpp, /run_window_application/);
    assert.doesNotMatch(cpp, /fetch(?!-instrumentation\.ts)/);
});

test("listens to window resizes outside an application realm, and refuses there a window listener only a realm holds", () => {
    const source = (
        type: string,
    ) => `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
await registerScene(createSceneContext(engine));
await startEngine(engine);
window.addEventListener("${type}", () => undefined);
`;
    // A DOM family's listener on the window.
    const { cpp, manifest } = compileIrSource(source("resize"), {
        fileName: "window-resize.ts",
    });
    assert.match(
        cpp,
        /bbl::on_dom_pointer\([^;]*bbl::DomEventTarget::window\(\), "resize"/,
    );
    assert.ok(!manifest.features.includes("platform:window"));
    // The error report's feature only an application realm holds: a
    // program that is not one refuses.
    assert.throws(
        () => compileIrSource(source("error"), { fileName: "window-error.ts" }),
        /window-error\.ts:5:1: An operation reaching platform:window, which only an application realm holds, in a program that is not one is not reached\./,
    );
});

test("refuses a startup script's top-level declaration, a global of the window", () => {
    assert.throws(
        () =>
            compileIrSource(
                STARTUP_ENTRY,
                startupPageOptions("var shared = 1;\n"),
            ),
        /a page startup script's top-level statement other than an expression statement \(syntax VariableStatement\)/,
    );
});

test("lowers innerHTML into retained DOM when a realm queries across the document tree", () => {
    const { cpp } = compileIrSource(
        STARTUP_ENTRY,
        startupPageOptions(`(function () {
  var overlay = document.createElement('div');
  overlay.innerHTML = '<div class="ring"></div>';
  document.body.appendChild(overlay);
  document.body.querySelector('.ring').remove();
})();
`),
    );
    assert.match(cpp, /bbl::ui_set_inner_html\(/);
});

test("splits a creation whose props generation knows per element of a loop over known rows", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createPbrMaterial, createPlane, createSceneContext, registerScene, startEngine } from "babylon-lite";
const ROWS = [
    { name: "plain", y: 0, color: [0.1, 0.2, 0.3] },
    { name: "opaque", y: 1, color: [0.4, 0.5, 0.6] },
] as const;
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
for (const row of ROWS) {
    const material = createPbrMaterial({
        baseColorFactor: [...row.color, 1],
        metallicFactor: 0,
        ...(row.name.startsWith("opaque") ? { alphaBlend: false } : {}),
    });
    const mesh = createPlane(engine, { width: 1, height: 1 });
    mesh.position.set(0, row.y, 0);
    mesh.material = material;
    addToScene(scene, mesh);
}
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "rows.ts" },
    );
    const selected = cpp
        .split("\n")
        .find((line) => line.includes("l4_material = "));
    assert.ok(selected, cpp);
    // One creation per row, selected by the row's name at run time.
    assert.ok(
        selected.includes(
            '(l3_row->f0_name == std::string_view("plain") ? bbl::create_pbr_material(',
        ),
        selected,
    );
    assert.equal(selected.split("bbl::create_pbr_material(").length - 1, 2);
    assert.ok(
        selected.includes("bbl::Color4{0.1f, 0.2f, 0.3f, 1.0f}"),
        selected,
    );
    assert.ok(
        selected.includes("bbl::Color4{0.4f, 0.5f, 0.6f, 1.0f}"),
        selected,
    );
});

test("splits a creation whose props generation knows per call of its function", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createPbrMaterial, createPlane, createSceneContext, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
function panel(engine: EngineContext, scene: SceneContext, roughness: number): void {
    const mesh = createPlane(engine, { width: 1, height: 1 });
    mesh.material = createPbrMaterial({ roughnessFactor: roughness });
    addToScene(scene, mesh);
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
panel(engine, scene, 0.25);
panel(engine, scene, 0.75);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "calls.ts" },
    );
    const selected = cpp
        .split("\n")
        .find(
            (line) =>
                line.includes("== 0.25") &&
                line.includes("bbl::create_pbr_material("),
        );
    assert.ok(selected, cpp);
    assert.equal(selected.split("bbl::create_pbr_material(").length - 1, 2);
});

test("splits the calls taking a creation split per call, each over its arm", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createRectAreaLight, createSceneContext, createStandardMaterial, enableRectAreaLights, loadTexture2D, processAreaLightTexture, registerScene, setStandardEmissiveTexture, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
async function emitter(scene: SceneContext, engine: EngineContext, asset: string): Promise<void> {
    const light = createRectAreaLight([0, 0, 0], 2, 2);
    const source = await loadTexture2D(engine, \`https://example.com/\${asset}\`, { srgb: false });
    light.emissionTexture = await processAreaLightTexture(engine, source);
    const material = createStandardMaterial();
    setStandardEmissiveTexture(material, source);
    addToScene(scene, light);
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await emitter(scene, engine, "a.png");
    await emitter(scene, engine, "b.png");
    enableRectAreaLights(scene);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "emitters.ts" },
    );
    const processed = cpp
        .split("\n")
        .find((line) => line.includes("bbl::process_area_light_texture("));
    assert.ok(processed, cpp);
    assert.match(
        processed,
        /_asset == std::string_view\("a\.png"\) \? bbl::process_area_light_texture\(/,
    );
    assert.equal(
        processed.split("bbl::process_area_light_texture(").length - 1,
        2,
    );
});

test("reaches a geospatial camera, its orientation and its controls", () => {
    const { cpp, manifest } = compileIrSource(
        `import { attachGeospatialControls, createEngine, createGeospatialCamera, createSceneContext, registerScene, setGeospatialOrientation, startEngine } from "babylon-lite";
function ecef(lat: number, r: number): { x: number; y: number; z: number } {
    return { x: r * Math.cos(lat), y: 0, z: r * Math.sin(lat) };
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
const cam = createGeospatialCamera({ planetRadius: 6378137 });
cam.nearPlane = 1;
setGeospatialOrientation(cam, { center: ecef(0.5, 6378137), radius: 2000, pitch: 0.7 });
scene.camera = cam;
attachGeospatialControls(cam, canvas, scene);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "geospatial.ts" },
    );
    assert.match(cpp, /bbl::create_geospatial_camera\(.*, 6378137\.0\)/);
    // yaw omitted: pitch, radius and center present.
    assert.match(
        cpp,
        /bbl::set_geospatial_orientation\(.*, 14u, 0\.0, 0\.7, 2000\.0, bbl::Vec3d\{t\d+->f0_x, /,
    );
    assert.match(
        cpp,
        /bbl::attach_geospatial_controls\(.*, bbl::ir::controls_canvas\(.*\), .*, std::nullopt\)/,
    );
    assert.ok(manifest.features.includes("camera:geospatial-controls"));
    assert.throws(
        () =>
            compileIrSource(
                `import { attachGeospatialControls, createEngine, createFreeCamera, createSceneContext } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
attachGeospatialControls(createFreeCamera({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 0 }) as never, canvas, scene);
`,
                { fileName: "geospatial-free.ts" },
            ),
        /attachGeospatialControls requires a GeospatialCamera\./,
    );
});

test("flies a geospatial camera, with its controls or alone", (t) => {
    const program = (controls: boolean) =>
        compileIrSource(
            `import { ${controls ? "attachGeospatialControls, " : ""}createEngine, createGeospatialCamera, createSceneContext, flyGeospatialCameraToAsync, registerScene, startEngine } from "babylon-lite";
import type { GeospatialCamera, SceneContext } from "babylon-lite";
async function visit(camera: GeospatialCamera, scene: SceneContext, height: number): Promise<void> {
    await flyGeospatialCameraToAsync(camera, scene, { yaw: 1, pitch: 0.4, radius: height, center: { x: height, y: 0, z: 0 }, durationMs: 500, centerHopScale: 0.2, ease: (g) => g * g });
    await flyGeospatialCameraToAsync(camera, scene, { radius: 2 * height });
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const cam = createGeospatialCamera({ planetRadius: 6378137 });
    scene.camera = cam;
    ${controls ? "attachGeospatialControls(cam, canvas, scene);" : ""}
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
    await visit(cam, scene, 8000000 + Math.random());
    console.log("landed");
}
void main().catch(console.error);
`,
            { fileName: "geospatial-flight.ts" },
        );
    for (const controls of [false, true]) {
        const { cpp, manifest } = program(controls);
        assert.equal(
            cpp.match(/bbl::fly_geospatial_camera_to_async\(/g)?.length,
            2,
        );
        assert.ok(manifest.features.includes("camera:geospatial-fly"));
        assert.equal(
            manifest.features.includes("camera:geospatial-controls"),
            controls,
        );
        buildIrNative(
            t,
            `ir-engine-native/geospatial-flight-${controls ? "controls" : "alone"}`,
            cpp,
            manifest.features,
            { flags: HEADLESS_REALM_FLAGS },
        );
    }
});

test("binds the run-time props of each arm of a split creation", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createPbrMaterial, createPlane, createSceneContext, loadTexture2D, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext, Texture2D } from "babylon-lite";
function panel(engine: EngineContext, scene: SceneContext, textured: boolean, texture: Texture2D): void {
    const mesh = createPlane(engine, { width: 1, height: 1 });
    mesh.material = createPbrMaterial({ roughnessFactor: 0.5, ...(textured ? { baseColorTexture: texture } : {}) });
    addToScene(scene, mesh);
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const texture = await loadTexture2D(engine, "https://example.com/a.png");
panel(engine, scene, true, texture);
panel(engine, scene, false, texture);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "arm-props.ts" },
    );
    const bound =
        /const bbl::StoredTexture (pbr_props_\d+_baseColorTexture) = /.exec(
            cpp,
        );
    assert.ok(bound, cpp);
    assert.match(
        cpp,
        new RegExp(`bbl::MaterialTextureSlot::base_color, ${bound[1]}[)]`),
    );
});

test("boxes an engine object as its handle's held type", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, loadTexture2D, registerScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const [texture] = await Promise.all([loadTexture2D(engine, "https://example.com/a.png")]);
console.log(texture === undefined);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "boxed-texture.ts" },
    );
    // The awaited tuple is a native struct: its element, the stored texture.
    assert.match(
        cpp,
        /\.f0_0 = bbl::ir::optional_engine_handle<bbl::StoredTexture>\(bbl::load_file_texture\(/,
    );
});

test("names a subpath export the entry re-exports as the entry's operation", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import { createMeshFromData } from "babylon-lite/mesh/mesh-factories.js";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const mesh = createMeshFromData(engine, "tri", new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), new Uint32Array([0, 1, 2]));
mesh.material = createStandardMaterial();
addToScene(scene, mesh);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "subpath-mesh.ts" },
    );
    assert.match(cpp, /bbl::create_retained_mesh_from_data\(/);
    assert.match(cpp, /bbl::set_mesh_material\(/);
});

test("reaches a scene-authored skeleton and a mesh's vertex-alpha flag", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createEngine, createSceneContext, createStandardMaterial, enableStandardSkeleton, onBeforeRender, registerScene, startEngine } from "babylon-lite";
import { createMeshFromData } from "babylon-lite/mesh/mesh-factories.js";
import { createSkeleton } from "babylon-lite/skeleton/create-skeleton.js";
import { updateSkeletonBoneMatrices } from "babylon-lite/skeleton/update-skeleton-bone-matrices.js";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
enableStandardSkeleton();
const mesh = createMeshFromData(engine, "tri", new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), new Uint32Array([0, 1, 2]));
mesh.hasVertexAlpha = true;
mesh.material = createStandardMaterial();
const bones = new Float32Array(16);
bones[0] = bones[5] = bones[10] = bones[15] = 1;
const skeleton = createSkeleton(engine, new Uint16Array(12), new Float32Array(12).fill(0.25), 1, bones);
mesh.skeleton = skeleton;
addToScene(scene, mesh);
onBeforeRender(scene, () => {
    bones[12] += 0.01;
    updateSkeletonBoneMatrices(engine, skeleton, bones);
});
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "skeleton.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_scene_skeleton\(l\d+_engine, bbl::ir::native_typed_of_length<std::uint16_t>\(/,
    );
    assert.match(cpp, /bbl::attach_scene_skeleton\(/);
    assert.match(cpp, /bbl::update_scene_skeleton_bone_matrices\(/);
    assert.match(cpp, /\.has_vertex_alpha = true;/);
    for (const feature of ["mesh:skeleton", "mesh:vertex-alpha"] as const)
        assert.ok(manifest.features.includes(feature), feature);
});

test("compares a creation reading typed arrays across the calls of its function", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createEngine, createMeshFromData, createSceneContext, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
function triangle(engine: EngineContext, scene: SceneContext, name: string): void {
    const mesh = createMeshFromData(engine, name, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), new Uint32Array([0, 1, 2]));
    mesh.material = createStandardMaterial();
    addToScene(scene, mesh);
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
triangle(engine, scene, "a");
triangle(engine, scene, "b");
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "triangles.ts" },
    );
    assert.equal(
        cpp.split("bbl::create_retained_mesh_from_data(").length - 1,
        1,
    );
});

test("picks through a GPU picker and reads the pick's point and normal", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createGpuPicker, createSceneContext, disposePicker, enableDetailedPicking, getPickedNormal, normalizeVec3TupleOrUp, pickAsync, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
addToScene(scene, createBox(engine, 1));
await registerScene(scene);
await startEngine(engine);
const picker = createGpuPicker(scene);
enableDetailedPicking(picker);
const info = await pickAsync(picker, 640, 360);
const point = info.hit ? info.pickedPoint : null;
const normal = getPickedNormal(info, true);
const axis = normal ? normalizeVec3TupleOrUp(normal[0], normal[1], normal[2], 1e-8) : null;
console.log(point ? point.map((lane) => lane.toPrecision(12)).join(",") : "", axis);
disposePicker(picker);
`,
        { fileName: "pick.ts" },
    );
    assert.match(cpp, /bbl::create_gpu_picker\(/);
    assert.match(cpp, /bbl::enable_detailed_picking\(/);
    assert.match(cpp, /bbl::gpu_pick\(.*640\.0, 360\.0\)/);
    assert.match(cpp, /bbl::ir::nullable_tuple\(bbl::picked_point\(/);
    assert.match(
        cpp,
        /bbl::ir::nullable_tuple\(bbl::picked_normal\(.*, true\)\)/,
    );
    assert.match(
        cpp,
        /bbl::ir::tuple_value\(bbl::js::Tuple<3>\(bbl::upstream::normalize_vec3\(/,
    );
    assert.match(cpp, /bbl::js::number_to_precision\(/);
    assert.match(cpp, /bbl::dispose_picker\(/);
    for (const feature of [
        "picking:gpu",
        "picking:detailed",
        "math:vec3",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
});

test("reads a pick's node name through its optional chain and stores a mesh's visibility", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createGpuPicker, createSceneContext, pickAsync, registerScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box = createBox(engine, 1);
addToScene(scene, box);
const hidden = createBox(engine, 1);
addToScene(scene, hidden);
hidden.visible = false;
box.visible = undefined;
await registerScene(scene);
await startEngine(engine);
const info = await pickAsync(createGpuPicker(scene), 640, 360);
console.log(info.hit ? (info.pickedMesh?.name ?? "") : "miss");
`,
        { fileName: "pick-name.ts" },
    );
    assert.match(cpp, /\.visible = false;/);
    assert.match(cpp, /\.visible = std::nullopt;/);
    assert.match(
        cpp,
        /\(!\(\((g\d+_info\.ref\("info"\))\.picked_kind != bbl::PickedNodeKind::none\)\) \? std::optional<std::string>\(\) : std::optional<std::string>\(bbl::picked_node_name\(\1\)\)\)/,
    );
    assert.ok(manifest.features.includes("mesh:visible"));
});

test("binds a Standard bump map and parallax occlusion on both families, and erases resizeEngine", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createPlane, createSceneContext, createStandardMaterial, loadTexture2D, registerScene, resizeEngine, setPbrParallaxOcclusion, setStandardBumpTexture, setStandardParallaxOcclusion, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const height = await loadTexture2D(engine, "textures/height.png", { srgb: false });
const props = (depth: number) => ({ heightTexture: height, heightChannel: "a" as const, heightScale: depth, minSteps: 8 });
const standard = createStandardMaterial();
setStandardBumpTexture(standard, height);
setStandardParallaxOcclusion(standard, props(0.1));
const pbr = createPbrMaterial({ metallicFactor: 0 });
setPbrParallaxOcclusion(pbr, Math.random() > 0.5 ? props(0.2) : null);
const plane = createPlane(engine, { width: 1, height: 1 });
plane.material = standard;
addToScene(scene, plane);
const other = createPlane(engine, { width: 1, height: 1 });
other.material = pbr;
addToScene(scene, other);
await registerScene(scene);
await startEngine(engine);
resizeEngine(engine);
`,
        { fileName: "parallax.ts", publicUrl: pinnedLabPublicUrl() },
    );
    assert.match(cpp, /bbl::set_standard_bump_texture\(/);
    // The props a value holds, read member by member; none for null.
    assert.match(
        cpp,
        /bbl::set_parallax_occlusion\([^[]*\[\]\(const bbl::ir::Value& props\) -> std::optional<bbl::ParallaxOcclusionProps> \{ if \(bbl::ir::is_nullish\(props\)\) return std::nullopt;/,
    );
    assert.match(
        cpp,
        /\.height_texture = bbl::stored_texture_data\(bbl::ir::unbox_engine<bbl::StoredTexture>\(member\("heightTexture"\), "a texture"\)\), \.height_scale = number\("heightScale"\), \.height_center = number\("heightCenter"\), \.height_channel = text\("heightChannel"\), \.min_steps = number\("minSteps"\)/,
    );
    assert.doesNotMatch(cpp, /resize_engine/);
    for (const feature of [
        "material:standard-bump",
        "material:parallax-occlusion",
        "material:standard",
        "material:pbr",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
});

test("folds a comparison of the Window's names, and compares a value with the Window by identity", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
await startEngine(engine);
if (window.parent !== window) {
    window.parent.postMessage({ type: "framed" }, location.origin);
}
const source: unknown = Math.random() > 2 ? 1 : null;
console.log(source !== window.parent);
`,
        { fileName: "window-identity.ts" },
    );
    // Natively the window is top level: the framed branch is gone.
    assert.doesNotMatch(cpp, /postMessage|framed/);
    assert.match(cpp, /bbl::ir::window_object\(\)/);
    assert.throws(
        () =>
            compileIrSource(
                `import { createEngine, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
await startEngine(engine);
console.log(Object.keys(window.parent).length);
`,
                { fileName: "window-value.ts" },
            ),
        /The Window \(parent\) read as a value other than an identity comparison's operand is not spelled yet/,
    );
});

test("holds the program's own properties of the Window, directly and through a const alias", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
await startEngine(engine);
const injected = (globalThis as { __INJECTED_KB?: number }).__INJECTED_KB ?? 0;
const hooks = globalThis as typeof globalThis & { readCount?: () => number };
const readCount = () => injected;
hooks.readCount = readCount;
if (hooks.readCount === readCount) delete hooks.readCount;
console.log(injected);
`,
        { fileName: "window-own-properties.ts" },
    );
    assert.match(cpp, /bbl::ir::window_object\(\)/);
    // A property nothing on the page sets is absent natively.
    assert.doesNotMatch(cpp, /__INJECTED_KB/);
    assert.match(
        cpp,
        /bbl::ir::set\(bbl::ir::window_object\(\), "readCount", bbl::ir::box_native\(g3_readCount\.ref\("readCount"\)\), cache_0\(\)\)/,
    );
    // An alias reading a member the library declares is not the program's.
    assert.throws(
        () =>
            compileIrSource(
                `import { createEngine, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
await startEngine(engine);
const hooks = globalThis as typeof globalThis & { readCount?: () => number };
hooks.readCount = () => 1;
console.log(hooks.innerWidth);
`,
                { fileName: "window-library-member.ts" },
            ),
        /The Window \(globalThis\) read as a value other than an identity comparison's operand is not spelled yet/,
    );
});

test("holds a property of the Window the program writes and reads as a variable of its own", () => {
    const source = (
        extra: string,
    ) => `import { createEngine, startEngine } from "babylon-lite";
interface Hooks { ccPerf?: { track(label: string, work: () => number): number } }
let labels = "";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
if (engine) (window as unknown as Record<string, unknown>).ccPerf = {
    track: (label: string, work: () => number): number => { labels += label; return work(); },
};
await startEngine(engine);
const track = (window as unknown as Hooks).ccPerf?.track;
console.log(track ? track("a", () => 2) : 1, labels);
${extra}
`;
    const { cpp } = compileIrSource(source(""), {
        fileName: "window-variable.ts",
    });
    assert.doesNotMatch(cpp, /window_object\(\)/);
    assert.match(cpp, /Binding<bbl::js::Ref<native_\d+>> g\d+_ccPerf;/);
    // Hooks a function installs on the Window it is given, and a Window held
    // as a type every value of which names the members read, name it too.
    const { cpp: passed } = compileIrSource(
        source(`interface Host { layer?: number }
const hook = (host: Host): void => { host.layer = 1; };
hook(globalThis as Host);
const options = { host: globalThis as Host };
options.host.layer ??= 2;
function install(target: Record<string, unknown>, value: () => string): void {
    target.ccLabels = value;
    target.ccAll = () => (target.ccPerf ? value() : "");
}
const target = window as unknown as Record<string, unknown>;
install(target, () => labels);
target.ccMore = 1;`),
        { fileName: "window-passed.ts" },
    );
    assert.match(passed, /Binding<bbl::js::Ref<native_\d+>> g\d+_ccPerf;/);
    assert.doesNotMatch(passed, /window_object\(\), "ccPerf"/);
    // A name removed again is not a variable's.
    const { cpp: removed } = compileIrSource(
        source("delete (window as unknown as Hooks).ccPerf;"),
        { fileName: "window-removed-variable.ts" },
    );
    assert.match(removed, /window_object\(\)/);
});

test("loads, updates and colours a procedural sky from options held at run time", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const settings = { luminance: 1, turbidity: 10, rayleigh: 2, mieCoefficient: 0.005, mieDirectionalG: 0.8 };
    const options = () => ({ sunDirection: [0, 1, 0] as [number, number, number], ...settings });
    const sky = await loadProceduralSkyEnvironment(scene, { ...options(), brdfUrl: "https://example.com/brdf-lut.png" });
    console.log(computeProceduralSkySunColor(options())[0]);
    settings.turbidity = Math.random() * 10;
    void updateProceduralSkyEnvironment(sky, options());`,
            {
                imports: [
                    "computeProceduralSkySunColor",
                    "loadProceduralSkyEnvironment",
                    "updateProceduralSkyEnvironment",
                ],
            },
        ),
        { fileName: "procedural-sky.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::promise_boxed\(bbl::load_procedural_sky_environment\(/,
    );
    assert.match(cpp, /bbl::ProceduralSkyOptions \w+\{\};/);
    assert.match(cpp, /bbl::compute_procedural_sky_sun_color\(/);
    assert.match(
        cpp,
        /bbl::ir::promise_value\(bbl::update_procedural_sky_environment\(/,
    );
    for (const feature of [
        "environment:procedural-sky",
        "environment:sky-atmosphere",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
});

test("reads a pick's mesh and ray, a mesh's world matrix, bounds and positions, and the surface canvas's rect", () => {
    const { cpp, manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createGpuPicker, createSceneContext, pickAsync, registerScene, startEngine, type Mesh } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box = createBox(engine, 1);
addToScene(scene, box);
await registerScene(scene);
await startEngine(engine);
const positions = (box as unknown as { _cpuPositions?: Float32Array })._cpuPositions;
const wm = box.worldMatrix;
const min = box.boundMin ?? [-0.5, -0.5, -0.5];
console.log(positions ? positions.length : -1, wm[12], min[0], box.boundMax?.[1]);
const boxes = new Map<Mesh, string>([[box, "box"]]);
const rect = canvas.getBoundingClientRect();
const info = await pickAsync(createGpuPicker(scene), 640 - rect.left, 360 - rect.top);
let picked = info.pickedMesh as Mesh | null;
while (picked && !boxes.has(picked)) picked = picked.parent as Mesh | null;
const d = info.ray?.direction ?? [0, -1, 0];
console.log(picked ? boxes.get(picked) : "none", d[1], rect.width > 0);
`,
        { fileName: "pick-mesh.ts" },
    );
    // The pick's node as the engine object it is, and its ray, null for a basic pick.
    assert.match(cpp, /bbl::ir::picked_node\(/);
    assert.match(
        cpp,
        /if \(!info\.ray\) return bbl::ir::Value\(bbl::js::Null\{\}\);/,
    );
    // A mesh's parent, an `IWorldMatrixProvider | null`: boxed through mesh_parent_value.
    assert.match(cpp, /bbl::ir::mesh_parent_value\(/);
    // The pin's Float32Array world matrix, the shared CPU positions, plain bounds.
    assert.match(
        cpp,
        /bbl::ir::typed_copy_as<float>\(bbl::mesh_world_matrix_array\(/,
    );
    assert.match(
        cpp,
        /bbl::ir::typed_value\(\*stream\) : bbl::ir::Value\(\); \}\(bbl::mesh_cpu_stream_owner\(/,
    );
    assert.match(
        cpp,
        /bbl::ir::optional_number_array\(bbl::mesh_bound_min_array\(/,
    );
    // The surface canvas sits at the client origin, its size the client box.
    assert.match(
        cpp,
        /bbl::ir::make_dom_rect\(0\.0, 0\.0, bbl::canvas_client_width\(l\d+_engine\), bbl::canvas_client_height\(l\d+_engine\)\)/,
    );
    assert.match(cpp, /#include <bblite\/ir_web\.hpp>/);
    for (const feature of [
        "mesh:geometry-access",
        "platform:web-objects",
    ] as const)
        assert.ok(manifest.features.includes(feature), feature);
    assert.ok(!manifest.features.includes("ui:rml"));
});

test("reads a pick that may be absent through the engine, never dynamically", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createGpuPicker, createSceneContext, pickAsync, registerScene, startEngine, type PickingInfo, type SceneContext } from "babylon-lite";
async function pickHit(scene: SceneContext): Promise<PickingInfo | null> {
    const info = await pickAsync(createGpuPicker(scene), 640, 360);
    return info.hit ? info : null;
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
addToScene(scene, createBox(engine, 1));
await registerScene(scene);
await startEngine(engine);
const found = await pickHit(scene);
console.log(found?.hit ? "hit" : "miss");
`,
        { fileName: "pick-absent.ts" },
    );
    // The present pick's field, read through the engine.
    assert.match(
        cpp,
        /\(bbl::ir::is_nullish\((g\d+_found\.ref\("found"\))\) \? std::optional<bool>\(\) : std::optional<bool>\(bbl::ir::unbox_engine<bbl::PickingInfo>\(\1, "a picking-info"\)\.hit\)\)/,
    );
    assert.doesNotMatch(cpp, /bbl::ir::get\([^;]*"hit"/);
    // A dynamic access of one refuses where it is compiled.
    assert.throws(
        () =>
            compileIrSource(
                `import { createGpuPicker, createEngine, createSceneContext, pickAsync, type PickingInfo } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const info = await pickAsync(createGpuPicker(createSceneContext(engine)), 0, 0);
const found: PickingInfo | null = Math.random() > 0.5 ? info : null;
const key = Math.random() > 0.5 ? "hit" : "bu";
console.log(found?.[key]);
`,
                { fileName: "pick-absent-keyed.ts" },
            ),
        /An optional element read on an engine object \(picking-info\) is not spelled/,
    );
});

test("removes a mesh from its scene wherever it runs, and a light in run order", () => {
    const source = (
        late: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createHemisphericLight, createSceneContext, registerScene, removeFromScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box = createBox(engine, 1);
addToScene(scene, box);
const light = createHemisphericLight([0, 1, 0]);
addToScene(scene, light);
${late}
await registerScene(scene);
await startEngine(engine);
if (Math.random() > 0.5) removeFromScene(scene, box);
`;
    const { cpp } = compileIrSource(source("removeFromScene(scene, light);"), {
        fileName: "remove.ts",
    });
    assert.equal(cpp.split("bbl::remove_from_scene(").length - 1, 2);
    assert.throws(
        () =>
            compileIrSource(
                source("").replace(
                    "removeFromScene(scene, box);",
                    "removeFromScene(scene, light);",
                ),
                { fileName: "remove-late-light.ts" },
            ),
        /records per call, where the engine reach does not walk it once in run order/,
    );
    // In run order, a mesh whichever builder made it, which the reach
    // need not know: its type says it is one.
    const unknown = compileIrSource(
        source("")
            .replace(
                "addToScene(scene, light);",
                `addToScene(scene, light);
const meshes: Mesh[] = [];
meshes.push(Math.random() > 0.5 ? createBox(engine) : box);
removeFromScene(scene, meshes[0]!);`,
            )
            .replace(
                'from "babylon-lite";',
                'from "babylon-lite";\nimport type { Mesh } from "babylon-lite";',
            ),
        { fileName: "remove-unknown-mesh.ts" },
    );
    assert.match(
        unknown.cpp,
        /bbl::remove_from_scene\([^;]*, bbl::ir::unbox_engine<bbl::MeshHandle>\(bbl::ir::native_element\([^;]*, 0\.0\), "a mesh"\)\)/,
    );
});

test("knows a reassigned mesh local out of run order after its assignment in the same block", () => {
    const source = (
        early: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createSphere, createStandardMaterial, registerScene, removeFromScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const mat = createStandardMaterial();
let shown = createBox(engine);
shown.material = mat;
addToScene(scene, shown);
if (Math.random() > 0.5) {
    removeFromScene(scene, shown);
    ${early}shown = createSphere(engine);
    shown.material = mat;
    addToScene(scene, shown);
}
await registerScene(scene);
await startEngine(engine);
`;
    const { cpp } = compileIrSource(source(""), { fileName: "reassigned.ts" });
    assert.match(
        cpp,
        /= \(bbl::upstream::begin_scene_mesh_profile\([^;]*bbl::create_sphere\([^;]*;\s*bbl::set_mesh_material\(l0_engine, g\d+_shown\.ref\("shown"\), g\d+_mat\.ref\("mat"\)\);/,
    );
    // Before the assignment, the read is what run order left in the local,
    // which a block walked out of run order does not know.
    assert.throws(
        () =>
            compileIrSource(source("shown.material = mat;\n    "), {
                fileName: "reassigned-early.ts",
            }),
        /on an object it does not know or where run order settles it/,
    );
});

test("enables a geometry task's velocity and sizes a box per call at run time", () => {
    const source = (
        size: string,
    ) => `import { addTask, addToScene, createArcRotateCamera, createBox, createEngine, createGeometryRendererTask, createSceneContext, enableGeometryVelocity, GeometryTextureType, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, SceneContext } from "babylon-lite";
function box(engine: EngineContext, scene: SceneContext, size: number): void {
    addToScene(scene, createBox(engine, { size: ${size} }));
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement, { msaaSamples: 1 });
const scene = createSceneContext(engine, { defaultRenderTask: false });
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
box(engine, scene, 0.9);
box(engine, scene, 0.7);
const geometry = createGeometryRendererTask({ name: "velocity", samples: 1, textureDescriptions: [{ type: GeometryTextureType.LINEAR_VELOCITY, format: "rgba16float" }] }, engine, scene);
enableGeometryVelocity(geometry, { previousDepth: true });
addTask(scene, geometry);
await registerScene(scene);
await startEngine(engine);
`;
    const { cpp, manifest } = compileIrSource(source("size"), {
        fileName: "velocity.ts",
    });
    assert.match(cpp, /bbl::upstream::enable_geometry_velocity\(.*, true\)/);
    assert.match(
        cpp,
        /bbl::create_box\(.*, bbl::BoxOptions\{static_cast<float>\(\w+_size\), /,
    );
    assert.ok(manifest.features.includes("renderer:geometry-velocity"));
    // A size that runs code, which the box reads for each extent, is bound
    // once before the call, as an options literal's field or as the scalar.
    for (const [form, file] of [
        ["{ size: Math.random() }", "velocity-random.ts"],
        ["Math.random()", "velocity-random-scalar.ts"],
    ] as const) {
        const random = compileIrSource(
            source("size").replace("{ size: size }", form),
            { fileName: file },
        ).cpp;
        assert.match(
            random,
            /\[&\]\(\) \{ const double (\w+) = static_cast<double>\(bbl::js::random_js\(\)\); return [^;]*bbl::create_box\([^;]*bbl::BoxOptions\{static_cast<float>\(\1\), static_cast<float>\(\1\), static_cast<float>\(\1\)\}\)/,
            form,
        );
    }
});

test("reads a tuple each call passes a function where its reach needs the value", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createSolidTexture2D, registerScene, setPbrUnlit, startEngine } from "babylon-lite";
import type { EngineContext, Mesh } from "babylon-lite";
type ColorTuple = [number, number, number];
function createUnlitPbr(engine: EngineContext, color: ColorTuple) {
    const mat = createPbrMaterial({ baseColorTexture: createSolidTexture2D(engine, color[0], color[1], color[2]), metallicFactor: 0 });
    setPbrUnlit(mat, color);
    return mat;
}
function helper(engine: EngineContext, color: ColorTuple): Mesh {
    const box = createBox(engine, 1);
    box.material = createUnlitPbr(engine, color);
    return box;
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
addToScene(scene, helper(engine, [1, 0.5, 0]));
addToScene(scene, helper(engine, [0, 0.5, 1]));
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "unlit-per-call.ts" },
    );
    assert.match(cpp, /bbl::set_pbr_unlit\(/);
});

test("binds a lightmap in a loop that runs in place before registration, not in a callback", () => {
    const source = (
        inLoop: string,
        inCallback: string,
    ) => `import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, createStandardMaterial, loadTexture2D, onBeforeRender, registerScene, setStandardLightmapTexture, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const lightmap = await loadTexture2D(engine, "https://example.com/lightmap.png");
const count = Math.floor(Math.random() * 3) + 1;
for (let i = 0; i < count; i++) {
    const material = createStandardMaterial();
    ${inLoop}
    const box = createBox(engine, 1);
    box.material = material;
    addToScene(scene, box);
}
const late = createStandardMaterial();
onBeforeRender(scene, () => {
    ${inCallback}
});
await registerScene(scene);
await startEngine(engine);
`;
    const { cpp } = compileIrSource(
        source("setStandardLightmapTexture(material, lightmap);", ""),
        { fileName: "lightmap-loop.ts" },
    );
    assert.match(cpp, /bbl::set_standard_lightmap_texture\(/);
    assert.throws(
        () =>
            compileIrSource(
                source("", "setStandardLightmapTexture(late, lightmap);"),
                { fileName: "lightmap-callback.ts" },
            ),
        /Standard lightmap texture binding requires setup before scene registration\./,
    );
});

test("reaches the arguments of a program function running no engine operation in run order", () => {
    const { cpp } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, loadTexture2D, registerScene, startEngine } from "babylon-lite";
import type { Texture2D } from "babylon-lite";
function describe(texture: Texture2D | undefined): string {
    return texture === undefined ? "none" : "texture";
}
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
console.log(describe(await loadTexture2D(engine, "https://example.com/a.png")));
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "operand-load.ts" },
    );
    assert.match(cpp, /bbl::load_file_texture\(/);
});

test("packs local cubemaps over the environments their loads hold; a rerun of the reach keeps generation's steps", (t) => {
    const source = (debug: string, extra = "") =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await enablePbrLocalCubemap({ maxCandidates: 2 });
    const options = { brdfUrl: "/brdf-lut.png", skipGround: true, skipSkybox: true };
    const left = await loadEnvironment(scene, "/textures/scene186/left.env", options);
    const right = await loadEnvironment(scene, "/textures/scene186/right.env", options);
    const blended = createPbrMaterial({});
    const single = createPbrMaterial({});
    const whole = createPbrMaterial({});
    const set = createPbrLocalEnvironmentProbeSet(scene, {
        probes: [
            { environment: left, capturePosition: [-3, 0, 1], projectionPosition: [-3, 0, 2], projectionSize: [6, 5, 5], influencePosition: [-3, 0, 2], influenceInnerSize: [0.1, 5, 5], influenceOuterPosition: [0, 0, 2], influenceOuterSize: [24, 6, 6] },
            { environment: right, capturePosition: [3, 0, 1], projectionPosition: [3, 0, 2], projectionSize: [6, 5, 5], influencePosition: [3, 0, 2], influenceInnerSize: [0.1, 5, 5], influenceOuterPosition: [0, 0, 2], influenceOuterSize: [24, 6, 6] },
        ],
        voxelGrid: { minimum: [-6, -2.5, -0.5], maximum: [6, 2.5, 4.5], cellSize: 2 },
    });
    setPbrLocalEnvironmentProbeDebug(set, ${debug});
    setPbrLocalEnvironmentProbeSet(blended, set);
    const pair = blended ? { material: single } : null;
    if (pair) setPbrLocalEnvironment(pair.material, left, { capturePosition: [0, 0, 1], projectionPosition: [0, 0, 2], projectionSize: [6, 5, 5] });
    setPbrEnvironment(whole, right);
    const first = createSphere(engine, {});
    first.material = blended;
    addToScene(scene, first);
    const second = createSphere(engine, {});
    second.material = single;
    addToScene(scene, second);
    const third = createSphere(engine, {});
    third.material = whole;
    addToScene(scene, third);
    ${extra}`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPbrLocalEnvironmentProbeSet",
                    "createPbrMaterial",
                    "createSphere",
                    "enablePbrLocalCubemap",
                    "loadEnvironment",
                    "setPbrEnvironment",
                    "setPbrLocalEnvironment",
                    "setPbrLocalEnvironmentProbeDebug",
                    "setPbrLocalEnvironmentProbeSet",
                    "enablePbrLightmap",
                    "loadTexture2D",
                    "setPbrLightmap",
                    "type PbrMaterialProps",
                ],
            },
        );
    const compile = (debug: string, extra?: string) =>
        compileIrSource(source(debug, extra), {
            fileName: "local-cubemap.ts",
            publicUrl: pinnedLabPublicUrl(),
            readAssetBytes: readAssetBytesSync,
        });
    const { cpp, manifest } = compile("false");
    // Each load a cubemap copies from holds its state by the scene's environment identity.
    assert.equal(
        cpp.match(/bbl::ir::hold_environment\(\w+, bbl::load_environment\(/g)
            ?.length,
        2,
    );
    assert.match(
        cpp,
        /std::shared_ptr<bbl::LocalCubemapRecord> \w+ = bbl::load_local_cubemap\(bbl::asset_path\("[^"]+"\), \{bbl::ir::held_environment\(\w+_left\), bbl::ir::held_environment\(\w+_right\)\}\)/,
    );
    assert.equal(cpp.match(/\.local_environment = /g)?.length, 3);
    assert.match(cpp, /#include <bblite\/ir_local_cubemap\.hpp>/);
    assert.ok(manifest.features.includes("material:local-cubemap"));
    buildIrNative(t, "ir-engine-native/local-cubemap", cpp, manifest.features);
    // A debug change packs the set anew over environments the call does not name.
    assert.throws(
        () => compile("true"),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail?.startsWith("A probe set's debug change") === true,
    );
    // A function followed at one call and walked out of run order at the
    // other: the reach runs again with it unordered, its first trial
    // having erased no generation step, so the lightmap's refusal is its
    // own, not `enablePbrLocalCubemap`'s.
    assert.throws(
        () =>
            compile(
                "false",
                `await enablePbrLightmap();
    const lightmap = await loadTexture2D(engine, "https://example.com/lightmap.png");
    const bake = (material: PbrMaterialProps): void => setPbrLightmap(material, lightmap);
    bake(whole);
    if (canvas.width > 1) bake(whole);`,
            ),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail?.startsWith(
                "An engine operation that records per call",
            ) === true,
    );
});

test("loads a .basis texture generation transcodes, its texture object's invertY set", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const texture = await loadBasisTexture2D(engine, "https://example.com/plane.basis");
    const material = createStandardMaterial();
    material.diffuseTexture = texture;
    setStandardEmissiveTexture(material, texture);
    const box = createBox(engine, 2);
    box.material = material;
    addToScene(scene, box);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createStandardMaterial",
                    "loadBasisTexture2D",
                    "setStandardEmissiveTexture",
                ],
            },
        ),
        { fileName: "basis.ts", readAssetBytes: readAssetBytesSync },
    );
    assert.match(
        cpp,
        /bbl::StoredTexture \w+ = bbl::load_compressed_texture\(\w+, bbl::asset_path\("[^"]+-plane\.ktx"\), true\);/,
    );
    assert.ok(manifest.features.includes("texture:compressed"));
    buildIrNative(t, "ir-engine-native/basis", cpp, manifest.features);
});

test("bakes a seeded window, its restore, a column write and a live-count guard, then binds the frozen set in 2D", () => {
    const source = (
        column: string,
    ) => `import { animateParticleSystem, buildNodeParticleSet, createEngine, createSceneContext, createSpriteRenderer, parseNodeParticleSource, registerNodeParticleSet2DWithBlendModes, registerSpriteRenderer, startEngine, startParticleSystem } from "babylon-lite";
const GRAPH = { customType: "BABYLON.NodeParticleSystemSet", blocks: [] };
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const build = createSceneContext(engine);
    const set = await buildNodeParticleSet(engine, build, parseNodeParticleSource(GRAPH));
    const system = set.systems[0];
    if (!system) throw new Error("no system");
    const original = Math.random;
    let seed = 1;
    Math.random = () => {
        const x = Math.sin(seed++) * 10000;
        return x - Math.floor(x);
    };
    try {
        startParticleSystem(system);
        animateParticleSystem(system, 1);
        if (system.buffer.alive !== 1) throw new Error("expected one particle");
        system.updateSpeed = 0;
        system.buffer.posX[0] = ${column};
    } finally {
        Math.random = original;
    }
    const renderer = createSpriteRenderer(engine, { layers: [] });
    registerNodeParticleSet2DWithBlendModes(renderer, set, { autoStart: false, invertY: false, layer: { opacity: 0.5, order: 10 } });
    registerSpriteRenderer(renderer);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, nodeParticles } = compileIrSource(source("4"), {
        fileName: "node-particles-2d.ts",
    });
    assert.match(
        cpp,
        /bbl::upstream::register_node_particle_set_2d\(\w+, \w+, 0\)/,
    );
    assert.doesNotMatch(cpp, /Math|random|buffer|no system|expected one/);
    assert.deepEqual(
        nodeParticles?.steps.map((step) => step.op),
        [
            "random",
            "start",
            "animate",
            "expect-alive",
            "scalar",
            "buffer-write",
            "random-restore",
        ],
    );
    assert.deepEqual(nodeParticles?.sprite2d[0], {
        set: 0,
        exact: true,
        autoStart: false,
        invertY: false,
        pixelsPerUnit: nodeParticles?.sprite2d[0]?.pixelsPerUnit,
        originPx: nodeParticles?.sprite2d[0]?.originPx,
        opacity: 0.5,
        order: 10,
    });
    // A value the run computes: the run writes the column natively, by the
    // set and system it names.
    const runtime = compileIrSource(source("Math.round(canvas.width * 0.3)"), {
        fileName: "node-particles-2d.ts",
    });
    assert.match(
        runtime.cpp,
        /bbl::upstream::write_node_particle_column\(0, 0, "posX", 0, [^;]*\);/,
    );
    assert.ok(
        !runtime.nodeParticles?.steps.some(
            (step) => step.op === "buffer-write",
        ),
    );
});

test("replaces a line system's points and colours from a frame callback", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const white = { r: 1, g: 1, b: 1, a: 1 };
    const mesh = createLineSystem(engine, {
        name: "trail",
        lines: [[{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }]],
        colors: [[white, white]],
    });
    addToScene(scene, mesh);
    let time = 0;
    onBeforeRender(scene, (deltaMs) => {
        time += deltaMs;
        const points = [0, 1].map((x) => ({ x, y: Math.sin(time + x), z: 0 }));
        const colors = points.map(({ y }) => ({ r: 1, g: y, b: 0, a: 1 }));
        updateLineSystem(engine, mesh, { lines: [points], colors: [colors] });
    });`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createLineSystem",
                    "onBeforeRender",
                    "updateLineSystem",
                ],
            },
        ),
        { fileName: "line-trail.ts" },
    );
    assert.match(
        cpp,
        /bbl::update_line_system\([^;]*bbl::ir::line_rows\([^;]*bbl::ir::line_colors\(/,
    );
    buildIrNative(t, "ir-engine-native/line-trail", cpp, manifest.features);
});

test("creates a line material, draws a line system through it and replaces its geometry", (t) => {
    const source = (extra: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const material = createLineMaterial({ useVertexAlpha: true });
    const mesh = createLineSystem(engine, { name: "lines", lines: [[{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }]], material${extra} });
    updateLineSystem(engine, mesh, { lines: [[{ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }]] });
    addToScene(scene, mesh);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createLineMaterial",
                    "createLineSystem",
                    "updateLineSystem",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(source(""), {
        fileName: "line-material.ts",
    });
    assert.match(
        cpp,
        /bbl::MaterialHandle (\w+) = bbl::create_shader_material\(\w+, \d+u\);[\s\S]*bbl::create_line_system\(\w+, "lines", [^;]*, \{\}, \1\)/,
    );
    assert.match(
        cpp,
        /bbl::update_line_system\(\w+, \w+, std::vector<std::vector<bbl::Vec3>>\{\{bbl::Vec3\{0\.0f, 1\.0f, 0\.0f\}/,
    );
    buildIrNative(t, "ir-engine-native/line-material", cpp, manifest.features);
    // The material owns its flags: the system names none of them.
    assert.throws(
        () =>
            compileIrSource(source(", useVertexAlpha: false"), {
                fileName: "line-material.ts",
            }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail?.startsWith(
                "A line system given a `material` cannot also set `useVertexAlpha`",
            ) === true,
    );
});

test("attaches a configurable free control whose detach function a scene's disposal takes", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    const camera = createFreeCamera({ x: 0, y: 2, z: -5 }, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    onSceneDispose(scene, attachConfigurableFreeControl(camera, canvas, scene, { upKeys: ["Space"], fastMultiplier: 5 }));`,
            {
                imports: [
                    "attachConfigurableFreeControl",
                    "createFreeCamera",
                    "onSceneDispose",
                ],
            },
        ),
        { fileName: "configurable-free.ts" },
    );
    assert.match(
        cpp,
        /bbl::on_scene_dispose\(\w+, bbl::ir::void_callback\(bbl::ir::callback_value\(bbl::attach_configurable_free_control\(\w+, \w+, \w+, bbl::ConfigurableFreeControlOptions\{std::vector<std::string>\{[^}]*\}, std::nullopt, std::nullopt, 5\.0\}\)\)/,
    );
    assert.ok(manifest.features.includes("camera:configurable-free"));
    buildIrNative(
        t,
        "ir-engine-native/configurable-free",
        cpp,
        manifest.features,
    );
});

test("samples a colorless render target's depth through a no-color view and shows it as an emissive texture", (t) => {
    const source = (provider: string) =>
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const { texture } = createRenderTargetTexture(engine, { lbl: "depth", dFormat: "depth24plus-stencil8", samples: 1, size: { width: 256, height: 256 } }${provider});
    const material = createStandardMaterial();
    const torus = createTorus(engine, {});
    torus.material = material;
    addToScene(scene, torus);
    createStandardNoColorMaterialView(material);
    createPbrNoColorMaterialView(createPbrMaterial({}));
    const display = createPlane(engine, { width: 2, height: 2 });
    const shown = createStandardMaterial();
    setStandardEmissiveTexture(shown, texture);
    display.material = shown;
    addToScene(scene, display);`,
            {
                imports: [
                    "addToScene",
                    "createArcRotateCamera",
                    "createPbrMaterial",
                    "createPbrNoColorMaterialView",
                    "createPlane",
                    "createRenderTargetTexture",
                    "createStandardMaterial",
                    "createStandardNoColorMaterialView",
                    "createTorus",
                    "setStandardEmissiveTexture",
                    "withSampledDepthTexture",
                ],
            },
        );
    const { cpp, manifest } = compileIrSource(
        source(", withSampledDepthTexture"),
        { fileName: "sampled-depth.ts" },
    );
    assert.match(
        cpp,
        /bbl::create_render_target_texture\(\w+, bbl::sampling_depth\(/,
    );
    assert.match(cpp, /bbl::create_standard_no_color_material_view\(/);
    assert.match(cpp, /bbl::create_pbr_no_color_material_view\(/);
    assert.match(
        cpp,
        /bbl::set_standard_emissive_texture\(\w+, \w+, \*bbl::stored_render_texture\(bbl::StoredTexture\{\w+\}\)\)/,
    );
    assert.ok(
        manifest.features.includes("material:standard-emissive-render-texture"),
    );
    buildIrNative(t, "ir-engine-native/sampled-depth", cpp, manifest.features);
    assert.throws(
        () => compileIrSource(source(""), { fileName: "sampled-depth.ts" }),
        (error: unknown) =>
            error instanceof CompileError &&
            error.detail ===
                "A colorless render-target texture requires withSampledDepthTexture.",
    );
});

test("renders a uniform effect wrapper through its task, its uniforms written", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addTaskAtStart, addToScene, createArcRotateCamera, createEngine, createRenderTargetTexture, createSceneContext, createSphere, createUniformEffectRenderTask, createUniformEffectWrapper, registerScene, setUniformEffectUniforms, startEngine } from "babylon-lite";
const FRAGMENT = "@group(0) @binding(0) var<uniform> u: vec4<f32>; @fragment fn effectFragment(input: EffectVertexOutput) -> @location(0) vec4<f32> { return u; }";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const { rt } = createRenderTargetTexture(engine, { lbl: "tint", format: "rgba8unorm", samples: 1, size: { width: 64, height: 64 } });
    const effect = createUniformEffectWrapper(engine, { name: "tint", fragmentWGSL: FRAGMENT, uniformByteLength: 14 });
    setUniformEffectUniforms(effect, new Float32Array([1, 0, 0, 1]));
    addTaskAtStart(scene, createUniformEffectRenderTask({ name: "tint", effect, target: rt }, engine, scene));
    addToScene(scene, createSphere(engine));
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "uniform-effect.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    assert.match(cpp, /bbl::create_effect_wrapper\(\w+, 0u\)/);
    assert.match(cpp, /bbl::set_effect_uniforms\(/);
    assert.match(cpp, /bbl::create_effect_render_task\(/);
    // One uniform binding of the pin's aligned byte length.
    assert.deepEqual(manifest.effects[0]?.bindings, [
        {
            name: "",
            binding: 0,
            kind: "uniform",
            uniformBytes: 16,
            texture: -1,
        },
    ]);
    // The effect variants header is composed from the manifest's effects, as the CLI passes them.
    buildIrNative(
        t,
        "ir-engine-native/uniform-effect",
        cpp,
        manifest.features,
        {
            emit: {
                ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                effects: manifest.effects,
            },
        },
    );
});

const FRAME_GRAPH_CONTEXT_PROGRAM = (
    options: string,
): string => `import { addTask, addTaskAtStart, createEngine, createFrameGraphContext, createRenderTarget, createUniformEffectRenderTask, createUniformEffectWrapper, registerFrameGraphContext, setUniformEffectUniforms, startEngine } from "babylon-lite";
const FRAGMENT = "@group(0) @binding(0) var<uniform> u: vec4<f32>; @fragment fn effectFragment(input: EffectVertexOutput) -> @location(0) vec4<f32> { return u; }";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const effect = createUniformEffectWrapper(engine, { name: "pulse", fragmentWGSL: FRAGMENT, uniformByteLength: 16 });
    const u = new Float32Array(4);
    let elapsed = 0;
    const source = createRenderTarget({ lbl: "pulse-source", format: engine.format, samples: 1, size: engine });
    const context = createFrameGraphContext(engine, ${options});
    addTaskAtStart(context.frameGraph, createUniformEffectRenderTask({ name: "pulse-source", effect, target: source }, engine));
    addTask(context.frameGraph, createUniformEffectRenderTask({ name: "pulse-output", effect, target: engine.scRT }, engine));
    registerFrameGraphContext(context);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("runs a frame-graph context's tasks, its update called each frame", (t) => {
    const { cpp, manifest } = compileIrSource(
        FRAME_GRAPH_CONTEXT_PROGRAM(`{
        name: "pulse",
        update: (deltaMs) => {
            elapsed += deltaMs;
            u[0] = Math.sin(elapsed / 1000);
            u[3] = 1;
            setUniformEffectUniforms(effect, u);
        },
    }`),
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "frame-graph-context.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    // The engine holds the context, its update registered on it.
    assert.match(cpp, /#include <bblite\/ir_frame_graph_context\.hpp>/);
    assert.match(
        cpp,
        /bbl::on_frame_graph_update\(\*context, bbl::js::make_closure\(/,
    );
    assert.match(cpp, /bbl::ir::held_frame_graph_context\(/);
    // Its tasks are its own: no scene's default render task.
    assert.match(cpp, /bbl::add_task_at_start\(\*\w+, /);
    assert.match(cpp, /bbl::add_task\(\*\w+, /);
    assert.doesNotMatch(cpp, /bbl_ensure_default_render_task/);
    assert.match(cpp, /bbl::register_frame_graph_context\(\*\w+\)/);
    assert.ok(manifest.features.includes("renderer:frame-graph"));
    buildIrNative(
        t,
        "ir-engine-native/frame-graph-context",
        cpp,
        manifest.features,
        {
            emit: {
                ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                effects: manifest.effects,
            },
        },
    );
});

test("refuses a frame-graph context option the pin does not declare", () => {
    assert.throws(
        () =>
            compileIrSource(FRAME_GRAPH_CONTEXT_PROGRAM(`{ label: "pulse" }`), {
                fileName: resolve(
                    "corpus/babylon-lite/lab/lite/src/lite",
                    "frame-graph-context.ts",
                ),
                publicUrl: pinnedLabPublicUrl(),
            }),
        /A frame-graph context supports name, clearColor, and update\./,
    );
});

test("draws the scene's meshes into a surface-sized sampled-depth target, each a shadow receiver", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(
            `    addToScene(scene, createBox(engine));
    addToScene(scene, createSphere(engine));
    scene.camera = createArcRotateCamera(1, 1, 5, { x: 0, y: 0, z: 0 });
    const depth = createSurfaceRenderTargetTexture(engine, { lbl: "depth", format: engine.format, dFormat: "depth32float", samples: 1, size: engine }, withSampledDepthTexture);
    const depthTask = createRenderTask({ name: "depth", rt: depth.rt, clr: true, cs: true }, engine, scene);
    for (const mesh of scene.meshes) {
        mesh.receiveShadows = true;
        addMeshToTask(depthTask, mesh);
    }
    addTask(scene, depthTask);
    // A surface-sized target is a realm program's: an await kept.
    await new Promise<void>((resolve) => setTimeout(resolve, 1));`,
            {
                imports: [
                    "addMeshToTask",
                    "addTask",
                    "addToScene",
                    "createArcRotateCamera",
                    "createBox",
                    "createRenderTask",
                    "createSphere",
                    "createSurfaceRenderTargetTexture",
                    "withSampledDepthTexture",
                ],
            },
        ),
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "surface-depth.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    // Sized to the surface, its depth sampled.
    assert.match(
        cpp,
        /bbl::create_render_target_texture\(\(\*\w+_engine\), bbl::sampling_depth\([^\n]*, true\);/,
    );
    assert.ok(manifest.features.includes("frame-graph:surface-target"));
    // Each mesh the run walks: drawn with its own material, a receiver
    // the dynamic receivers compose.
    assert.match(
        cpp,
        /bbl::add_render_task_mesh\(\(\*\w+\), \w+, (\w+), bbl::handle_at\(\(\*\w+\)\.meshes, \1\)\.material, false\)/,
    );
    assert.match(cpp, /\.receives_shadows = true;/);
    // A realm program runs on the window application's workers.
    buildIrNative(t, "ir-engine-native/surface-depth", cpp, manifest.features, {
        flags: ["/DBBLITE_WORKERS=1"],
    });
});

const CSM_CONDITIONAL_PROGRAM = (
    spread: string,
): string => `import { addToScene, createArcRotateCamera, createBox, createCsmDirectionalShadowGenerator, createDirectionalLight, createEngine, createGround, createSceneContext, enableCsmStaticCache, registerSceneWithShadowSupport, setShadowTaskCasterMeshes, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(1, 1, 30, { x: 0, y: 0, z: 0 });
    const light = createDirectionalLight([0, -1, -1], 0.8);
    addToScene(scene, light);
    const ground = createGround(engine, { width: 40, height: 40 });
    ground.receiveShadows = true;
    addToScene(scene, ground);
    const left = createBox(engine);
    left.position.set(-3, 1, 0);
    const right = createBox(engine);
    right.position.set(3, 1, 0);
    addToScene(scene, left);
    addToScene(scene, right);
    const casters: Mesh[] = [left, right];
    // A test only the run answers.
    const bias = canvas.width > 0 ? 2 : 0;
    const padding = canvas.width > 0 ? 0.125 : 0;
    light.shadowGenerator = createCsmDirectionalShadowGenerator(engine, light, {
        mapSize: 1024,
        numCascades: 2,
        bias: 0.00005,
        ${spread}
    });
    setShadowTaskCasterMeshes(light.shadowGenerator, casters);
    await enableCsmStaticCache(engine, light.shadowGenerator, {
        refitAngle: 0.01,
        ...(padding > 0 ? { cascadeCoveragePadding: padding } : {}),
    });
    await registerSceneWithShadowSupport(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;

test("selects CSM options a conditional spread decides by its run-time test", (t) => {
    const { cpp, manifest } = compileIrSource(
        CSM_CONDITIONAL_PROGRAM(
            "...(bias > 0 ? { worldSpaceBias: bias } : {}),",
        ),
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "csm-conditional.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    // Each option the arms spell apart, selected where it is read; the
    // arms' shared options alike.
    assert.match(cpp, /\(\w+_bias > 0\.0 \? \w+ : std::optional<double>\{\}\)/);
    assert.match(
        cpp,
        /bbl::enable_csm_static_cache\([^\n]*\(\w+_padding > 0\.0 \? std::optional<double>\{\w+_padding\} : std::nullopt\)\)/,
    );
    // A realm program runs on the window application's workers.
    buildIrNative(
        t,
        "ir-engine-native/csm-conditional",
        cpp,
        manifest.features,
        { flags: ["/DBBLITE_WORKERS=1"] },
    );
});

test("refuses a run-time test selecting a CSM option that decides generated resources", () => {
    assert.throws(
        () =>
            compileIrSource(
                CSM_CONDITIONAL_PROGRAM(
                    "...(bias > 0 ? { forceRefreshEveryFrame: true } : {}),",
                ),
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "csm-conditional.ts",
                    ),
                    publicUrl: pinnedLabPublicUrl(),
                },
            ),
        /Option 'forceRefreshEveryFrame' decides generated resources: a run-time condition cannot select it\./,
    );
});

test("refuses a provider-backed node-particle texture assigned from a frame callback", () => {
    assert.throws(
        () =>
            compileIrSource(
                `import { buildNodeParticleSet, composeMat4, createArcRotateCamera, createEngine, createSceneContext, createTexture2DFromPixels, onBeforeRender, parseNodeParticleSource, registerNodeParticleSet, registerScene, startEngine, withNodeParticleEmitterProvider } from "babylon-lite";
import { createScene302NpeGraph } from "../shared/scene302-npe-moving-emitter.js";
function whitePixels(): Uint8Array {
    const pixels = new Uint8Array(16);
    pixels.fill(255);
    return pixels;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(1, 1, 8, { x: 0, y: 0, z: 0 });
    const matrix = composeMat4(0, 0, 0, 0, 0, 0, 1, 1, 1, 1);
    const set = await buildNodeParticleSet(engine, scene, parseNodeParticleSource(createScene302NpeGraph()), withNodeParticleEmitterProvider(() => matrix, { emitter: { x: 0, y: 0, z: 0 } }));
    const system = set.systems[0]!;
    const texture = createTexture2DFromPixels(engine, whitePixels(), 2, 2, { minFilter: "nearest", magFilter: "nearest" });
    registerNodeParticleSet(scene, set);
    let textured = false;
    onBeforeRender(scene, () => {
        if (!textured) {
            textured = true;
            system.texture = texture;
        }
    });
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "native-particles-frame-texture.ts",
                    ),
                    publicUrl: pinnedLabPublicUrl(),
                },
            ),
        /A provider-backed particle texture must be assigned before recurring frame callbacks/,
    );
});

test("runs a provider-backed node-particle set natively, its frozen or live registration chosen at run time", () => {
    const { cpp, nodeParticles } = compileIrSource(
        `import { animateParticleSystem, buildNodeParticleSet, composeMat4, createArcRotateCamera, createEngine, createSceneContext, parseNodeParticleSource, registerNodeParticleSet, registerScene, startEngine, startParticleSystem, withNodeParticleEmitterProvider } from "babylon-lite";
import { createScene302NpeGraph, createScene302SeededRandom } from "../shared/scene302-npe-moving-emitter.js";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(1, 1, 8, { x: 0, y: 0, z: 0 });
    const matrix = composeMat4(0, 0, 0, 0, 0, 0, 1, 1, 1, 1);
    let calls = 0;
    const provider = () => {
        calls++;
        return matrix;
    };
    const originalRandom = Math.random;
    try {
        const set = await buildNodeParticleSet(engine, scene, parseNodeParticleSource(createScene302NpeGraph()), withNodeParticleEmitterProvider(provider, { emitter: { x: 0, y: 0, z: 0 } }));
        const system = set.systems[0]!;
        // A test only the run answers.
        if (canvas.width > 0) {
            Math.random = createScene302SeededRandom();
            startParticleSystem(system);
            animateParticleSystem(system, 1);
            system.updateSpeed = 0;
            registerNodeParticleSet(scene, set, { autoStart: false });
        } else {
            registerNodeParticleSet(scene, set);
        }
        await registerScene(scene);
        await startEngine(engine);
        canvas.dataset.ready = "true";
    } finally {
        Math.random = originalRandom;
    }
}
main().catch(console.error);
`,
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "native-particles.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    // Built at run time over the provider, sampled at once.
    assert.match(
        cpp,
        /bbl::upstream::initialize_native_node_particle_set\(0, provider, bbl::upstream::sample_node_particle_emitter\(provider\)\); return bbl::ir::Value\(\); \}\((?:bbl::js::Callback<bbl::js::TypedArray<float>\(\)>|bbl::ir::typed_array_callback<float>)\(/,
    );
    // Each step, scalar and the override the run takes, natively.
    assert.match(
        cpp,
        /bbl::js::set_random_override\(bbl::ir::number_callback\(/,
    );
    assert.match(
        cpp,
        /bbl::upstream::start_native_node_particle_system\(0, 0\)/,
    );
    assert.match(
        cpp,
        /bbl::upstream::animate_native_node_particle_system\(0, 0, /,
    );
    assert.match(
        cpp,
        /bbl::upstream::set_native_node_particle_scalar\(0, 0, "updateSpeed", /,
    );
    // One request per arm, which never run together.
    assert.match(cpp, /bbl::upstream::register_node_particle_set\([^;]*, 0\)/);
    assert.match(cpp, /bbl::upstream::register_node_particle_set\([^;]*, 1\)/);
    assert.deepEqual(nodeParticles?.registrations, [
        { set: 0, autoStart: false },
        { set: 0, autoStart: true },
    ]);
    // The finalizer a guard the start's continuation runs at its end.
    assert.match(
        cpp,
        /auto \w+ = bbl::js::finally\(\[&\]\(\) \{\s*bbl::js::set_random_override\(bbl::js::Callback<double\(\)>\{\}\);/,
    );
    assert.match(
        cpp,
        /auto \w+ = bbl::js::finally\(\[&\]\(\) \{ \w+\.run\(\); \}\);/,
    );
    assert.equal(nodeParticles?.sets[0]?.native, true);
});

test("refuses to restore a Math.random saved while another function replaces it", () => {
    const program = (
        saved: string,
    ) => `import { buildNodeParticleSet, composeMat4, createEngine, createSceneContext, parseNodeParticleSource, withNodeParticleEmitterProvider } from "@babylonjs/lite";
async function main(): Promise<void> {
    const engine = await createEngine({});
    const scene = createSceneContext(engine);
    const matrix = composeMat4(0, 0, 0, 0, 0, 0, 1, 1, 1, 1);
    await buildNodeParticleSet(engine, scene, parseNodeParticleSource({ blocks: [] }), withNodeParticleEmitterProvider(() => matrix, { emitter: { x: 0, y: 0, z: 0 } }));
    ${saved}
}
void main();
`;
    // Restored, the built-in generator is what a later save holds again.
    const { cpp } = compileIrSource(
        program(
            "const first = Math.random; Math.random = () => 0.5; Math.random = first; const second = Math.random; Math.random = () => 0.25; Math.random = second;",
        ),
        { fileName: "random-restored.ts" },
    );
    assert.equal(
        cpp.split("bbl::js::set_random_override(bbl::js::Callback<double()>{})")
            .length,
        3,
    );
    assert.throws(
        () =>
            compileIrSource(
                program(
                    "Math.random = () => 0.5; const saved = Math.random; Math.random = () => 0.25; Math.random = saved;",
                ),
                { fileName: "random-replaced.ts" },
            ),
        /A Math\.random saved while another function replaces it is not restored yet\./,
    );
});

const VAT_PREPARED_PROGRAM = (
    extra: string,
): string => `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createVatBakeResults, registerScene, startEngine } from "babylon-lite";
import type { PreparedVatBakeResult } from "babylon-lite";
function payload(): PreparedVatBakeResult {
    const data = new Float32Array(4 * 4 * 2 * 4);
    for (let texel = 0; texel < 32; texel++) data[texel * 4 + 3] = 1;
    return { boneCount: 4, frameCount: 2, data, clips: { idle: { fromRow: 0, frameCount: 2, fps: 30 } }${extra} };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const [first, second] = createVatBakeResults(engine, [payload(), payload()]);
    if (!first || !second) throw new Error("No bakes.");
    const shared = first.texture === second.texture ? 1 : 0;
    scene.clearColor = { r: 0.4 - 0.3 * shared, g: 0.05 + 0.1 * shared, b: first.boneCount / 40, a: 1 };
    addToScene(scene, createPlane(engine));
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;

test("bakes prepared VAT payloads the run builds, their textures and counts read off their records", (t) => {
    const { cpp, manifest } = compileIrSource(VAT_PREPARED_PROGRAM(""), {
        fileName: resolve(
            "corpus/babylon-lite/lab/lite/src/lite",
            "vat-prepared.ts",
        ),
        publicUrl: pinnedLabPublicUrl(),
    });
    // Each record copied into the native payload at run time.
    assert.match(cpp, /#include <bblite\/ir_vat\.hpp>/);
    assert.match(cpp, /bbl::ir::vat_bakes\(/);
    // A bake's texture and count, off its record; a colour the run computes, lane by lane.
    assert.match(
        cpp,
        /bbl::handle_at\(\(?\*?\w+\)?\.vat_bakes, [^;]*\)\.texture/,
    );
    assert.match(
        cpp,
        /static_cast<double>\(bbl::handle_at\([^;]*\.vat_bakes, [^;]*\)\.bone_count\)/,
    );
    assert.match(cpp, /bbl::Color4\{static_cast<float>\(/);
    assert.ok(manifest.features.includes("mesh:vat-prepared"));
    buildIrNative(t, "ir-engine-native/vat-prepared", cpp, manifest.features);
});

test("refuses a prepared VAT record carrying bone captures", () => {
    assert.throws(
        () =>
            compileIrSource(
                VAT_PREPARED_PROGRAM(
                    ", boneOrigins: new Map<number, Float32Array>()",
                ),
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/lite",
                        "vat-prepared.ts",
                    ),
                    publicUrl: pinnedLabPublicUrl(),
                },
            ),
        /A prepared VAT record's boneOrigins is not reached yet\./,
    );
});

const VAT_PARTS_PROGRAM = (
    view: string,
): string => `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createShaderMaterial, createVatBakeResults, registerScene, setShaderTexture, startEngine } from "babylon-lite";
import type { EngineContext, Texture2D } from "babylon-lite";
function partsTexture(engine: EngineContext, texture: GPUTexture): Texture2D {
    const device = (engine as unknown as { _device: GPUDevice })._device;
    const sampler = device.createSampler({ magFilter: "nearest", minFilter: "nearest", addressModeU: "clamp-to-edge" });
    return { texture, view: ${view}, sampler, width: texture.width, height: texture.height } as unknown as Texture2D;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const data = new Float32Array(4 * 4 * 2 * 4);
    for (let texel = 0; texel < 32; texel++) data[texel * 4] = texel / 31;
    const [bake] = createVatBakeResults(engine, [{ boneCount: 4, frameCount: 2, data, clips: { idle: { fromRow: 0, frameCount: 2, fps: 30 } } }]);
    if (!bake) throw new Error("No bake.");
    const material = createShaderMaterial({
        name: "bones",
        vertexSource: "struct VertexOutput{@builtin(position) position:vec4<f32>,};\\n@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}",
        fragmentSource: "struct VertexOutput{@builtin(position) position:vec4<f32>,};\\n@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return textureLoad(bones,vec2<i32>(1,1),0);}",
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: [{ name: "bones", sampleType: "unfilterable-float" }],
    });
    setShaderTexture(material, "bones", partsTexture(engine, bake.texture));
    const plane = createPlane(engine);
    plane.material = material;
    addToScene(scene, plane);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
const VAT_PARTS_OPTIONS = {
    fileName: resolve(
        "corpus/babylon-lite/lab/lite/src/lite",
        "vat-parts-texture.ts",
    ),
    publicUrl: pinnedLabPublicUrl(),
};

test("binds a bake's texture through a Texture2D of its GPU parts", (t) => {
    const { cpp, manifest } = compileIrSource(
        VAT_PARTS_PROGRAM("texture.createView()"),
        VAT_PARTS_OPTIONS,
    );
    // The spellings of each part and of the texture they make.
    assert.match(cpp, /bbl::create_device_sampler\(/);
    assert.match(cpp, /\.mag_filter = std::string\("nearest"\)/);
    assert.match(cpp, /\.address_mode_u = std::string\("clamp-to-edge"\)/);
    assert.match(cpp, /bbl::create_texture_view\(/);
    assert.match(
        cpp,
        /static_cast<double>\(bbl::gpu_texture_texels\([^;]*\)\.width\)/,
    );
    assert.match(
        cpp,
        /static_cast<double>\(bbl::gpu_texture_texels\([^;]*\)\.height\)/,
    );
    assert.match(cpp, /bbl::StoredTexture\{bbl::gpu_parts_texture\(/);
    buildIrNative(
        t,
        "ir-engine-native/vat-parts-texture",
        cpp,
        manifest.features,
    );
});

test("refuses a Texture2D of a view other than its texture's whole one", () => {
    assert.throws(
        () =>
            compileIrSource(
                VAT_PARTS_PROGRAM("texture.createView({ mipLevelCount: 1 })"),
                VAT_PARTS_OPTIONS,
            ),
        /A GPU texture's view of a descriptor is not spelled yet\./,
    );
});

test("chains screen-space tasks, their gates stored from a callback", async (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { addTask, addToScene, createArcRotateCamera, createBox, createDirectionalLight, createEngine, createRenderTarget, createRenderTask, createSceneContext, createScreenSpaceAmbientOcclusionPostProcessTask, createScreenSpaceContactShadowsPostProcessTask, onBeforeRender, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    addToScene(scene, createBox(engine));
    const camera = createArcRotateCamera(1, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const sun = createDirectionalLight([0.3, -1, 0.2], 0.9);
    addToScene(scene, sun);
    const target = createRenderTarget({ lbl: "scene", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: engine });
    const sceneTask = createRenderTask({ name: "scene", rt: target, clr: true }, engine, scene);
    const contact = createScreenSpaceContactShadowsPostProcessTask({ name: "contact", sourceTexture: target, camera, lightDirection: sun.direction, intensity: 0.6 }, engine, scene);
    const occlusion = createScreenSpaceAmbientOcclusionPostProcessTask({ name: "ao", sourceTexture: contact.outputTexture, depthTexture: target, camera, targetTexture: engine.scRT, radius: 0.5 }, engine, scene);
    addTask(scene, sceneTask);
    addTask(scene, contact);
    addTask(scene, occlusion);
    let frames = 0;
    onBeforeRender(scene, () => {
        frames += 1;
        contact.enabled = frames % 2 === 0;
        occlusion.radius = 0.5 + (frames % 3) * 0.1;
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/lite",
                "screen-space.ts",
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    // Each task is its generated factory's, the contact producer reading
    // its light live, the occlusion sampling the contact's output.
    assert.match(
        cpp,
        /#include <bblite\/upstream\/frame_graph_screen_space\.hpp>/,
    );
    assert.match(
        cpp,
        /bbl::create_screen_space_task_0\([^;]*bbl::ScreenSpaceLightDirection\{\w+, bbl::Vec3d\{\}\}\)/,
    );
    assert.match(
        cpp,
        /bbl::create_screen_space_task_1\([^;]*\.screen_space\.output_target, /,
    );
    assert.match(cpp, /\.screen_space\.enabled = /);
    assert.match(cpp, /\.screen_space\.radius = /);
    assert.deepEqual(
        manifest.screenSpaceTasks.map((task) => [
            task.intrinsic,
            task.hasTarget,
            task.hasDepthTexture,
        ]),
        [
            ["createScreenSpaceContactShadowsPostProcessTask", false, false],
            ["createScreenSpaceAmbientOcclusionPostProcessTask", true, true],
        ],
    );
    // The factories are composed from the manifest's tasks, as the CLI composes them.
    const built = buildIrNative(
        t,
        "ir-engine-native/screen-space",
        cpp,
        manifest.features,
        {
            emit: {
                ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                screenSpaceTasks: await Promise.all(
                    manifest.screenSpaceTasks.map(async (task) => ({
                        manifest: task,
                        composed: await composeScreenSpaceTask(task),
                    })),
                ),
            },
        },
    );
    // The factories' unit reads the light the contact producer follows.
    if (built)
        runNativeFixtureCompiler(built.tools, [
            ...irRuntimeMacroFlags(manifest.features),
            "/Zs",
            "/I",
            resolve(built.directory, "upstream/include"),
            resolve(
                built.directory,
                "upstream/src/frame_graph_screen_space.cpp",
            ),
        ]);
});

test("a Lite engine tap adopts its audio context and disposes the stream without static sound playback", (t) => {
    const body = `const context = new AudioContext();
const audio = await createAudioEngineAsync({ audioContext: context, volume: 0.25 });
if (audio.audioContext !== context) throw new Error("context");
const tap = createAudioEngineMediaStream(audio);
const stream = tap.stream;
if (stream.getAudioTracks()[0]!.kind !== "audio" || !stream.active) throw new Error("capture");
disposeAudioEngineMediaStream(tap);
if (stream.active) throw new Error("live");`;
    const imports = [
        "createAudioEngineAsync",
        "createAudioEngineMediaStream",
        "disposeAudioEngineMediaStream",
    ];
    for (const realm of [false, true]) {
        const source = engineProgram(
            realm
                ? `window.addEventListener("pointerdown", async () => { ${body} });`
                : body,
            { imports },
        );
        const { cpp, manifest } = compileIrSource(
            realm
                ? source.replace(
                      "await startEngine(engine);",
                      'await startEngine(engine); canvas.dataset.ready = "true";',
                  )
                : source,
            { fileName: "tap.ts" },
        );
        assert.deepEqual(manifest.audioLibraryRoots, imports);
        assert.ok(!manifest.features.includes("audio:static-sound"));
        assert.match(cpp, /\.audio_context = \w+_context;/);
        assert.match(cpp, /\.volume = 0\.25;/);
        assert.match(cpp, /->stream;/);
        assert.match(cpp, /bbl::dispose_audio_engine_media_stream\(/);
        buildIrNative(
            t,
            "ir-engine-native/audio-tap-" + (realm ? "realm" : "settled"),
            cpp,
            manifest.features,
            {
                flags: featureMacroFlags(manifest.features),
                emit: {
                    ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                    audioLibraryRoots: manifest.audioLibraryRoots ?? [],
                },
            },
        );
    }
});

test("plays Web Audio through the Lite audio engine in a realm: packaged clips fetched and decoded, a graph of gains and looping sources, its parameters written each frame", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createAudioEngineAsync, createEngine, createSceneContext, createSoundSourceAsync, onBeforeRender, registerScene, startEngine, unlockAudioEngineAsync, type AudioEngine } from "babylon-lite";
import { demoAssetUrl } from "./demo-asset-url.js";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
interface Urls { engine: string; impact: string }
async function decode(ctx: BaseAudioContext, url: string): Promise<AudioBuffer | null> {
    try {
        const res = await fetch(url);
        if (!res.ok) {
            return null;
        }
        return await ctx.decodeAudioData(await res.arrayBuffer());
    } catch {
        return null;
    }
}
class Sounds {
    private readonly _engine: AudioEngine | null;
    private readonly _ctx: BaseAudioContext | null;
    private readonly _master: GainNode | null;
    private readonly _engineBuf: AudioBuffer | null;
    private readonly _impactBuf: AudioBuffer | null;
    private _gain: GainNode | null = null;
    private _src: AudioBufferSourceNode | null = null;
    private _started = false;
    private constructor(engine: AudioEngine | null, ctx: BaseAudioContext | null, master: GainNode | null, engineBuf: AudioBuffer | null, impactBuf: AudioBuffer | null) {
        this._engine = engine;
        this._ctx = ctx;
        this._master = master;
        this._engineBuf = engineBuf;
        this._impactBuf = impactBuf;
    }
    static async create(urls: Urls): Promise<Sounds> {
        try {
            const engine = await createAudioEngineAsync();
            const ctx = engine.audioContext;
            const master = ctx.createGain();
            master.gain.value = 0.5;
            await createSoundSourceAsync(engine, master);
            const [engineBuf, impactBuf] = await Promise.all([decode(ctx, urls.engine), decode(ctx, urls.impact)]);
            return new Sounds(engine, ctx, master, engineBuf, impactBuf);
        } catch {
            return new Sounds(null, null, null, null, null);
        }
    }
    start(): void {
        if (this._started || !this._engine || !this._ctx || !this._master || !this._engineBuf) {
            return;
        }
        this._started = true;
        void unlockAudioEngineAsync(this._engine);
        const src = this._ctx.createBufferSource();
        src.buffer = this._engineBuf;
        src.loop = true;
        const gain = this._ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain).connect(this._master);
        src.start();
        this._src = src;
        this._gain = gain;
    }
    update(level: number, pitch: number): void {
        if (this._gain) {
            this._gain.gain.value = level;
        }
        if (this._src) {
            this._src.playbackRate.value = pitch;
        }
    }
    impact(): void {
        if (!this._started || !this._ctx || !this._master || !this._impactBuf) {
            return;
        }
        if (this._src) {
            try {
                this._src.stop();
            } catch {
                // already stopped
            }
        }
        const src = this._ctx.createBufferSource();
        src.buffer = this._impactBuf;
        const gain = this._ctx.createGain();
        src.connect(gain).connect(this._master);
        src.onended = (): void => {
            src.disconnect();
            gain.disconnect();
        };
        src.start();
    }
}
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    const sounds = await Sounds.create({
        engine: demoAssetUrl("./racer/audio/engine.ogg", import.meta.url),
        impact: demoAssetUrl("./racer/audio/impact.ogg", import.meta.url),
    });
    window.addEventListener("keydown", (event) => {
        if (event.key === " ") sounds.impact();
        else sounds.start();
    });
    const scene = createSceneContext(engine);
    onBeforeRender(scene, (deltaMs: number) => sounds.update(deltaMs / 1000, 1.5));
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            ...hostUiOptions(
                {
                    elements: [
                        { tag: "canvas", attributes: { id: "renderCanvas" } },
                    ],
                },
                {
                    fileName: resolve(
                        "corpus/babylon-lite/lab/lite/src/demos",
                        "audio-graph.ts",
                    ),
                },
            ),
            publicUrl: pinnedLabPublicUrl(),
        },
    );
    for (const pattern of [
        /bbl::create_audio_engine_async\(/,
        /bbl::create_sound_source_async\(/,
        /bbl::pal::audio_resume\(/,
        /bbl::pal::fetch_packaged\([^;]*std::array<bbl::pal::PackagedFetchEntry, 2>/,
        /bbl::pal::audio_decode_async\(/,
        /bbl::pal::audio_create_gain\(/,
        /bbl::pal::audio_create_buffer_source\(/,
        /bbl::pal::audio_set_buffer\(/,
        /bbl::pal::audio_set_loop\(/,
        /bbl::pal::audio_connected\(/,
        /bbl::pal::audio_node_start\(/,
        /bbl::pal::audio_node_stop\(/,
        /bbl::pal::audio_param_set_value\(/,
        /bbl::pal::audio_set_ended_handler\(/,
        /bbl::pal::audio_disconnect\(/,
    ])
        assert.match(cpp, pattern);
    for (const feature of [
        "audio:pinned-engine",
        "audio:buffer-source",
        "audio:decode-ogg",
        "platform:packaged-fetch",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    // Only the decoder of the fetched clips' bytes.
    assert.ok(!manifest.features.includes("audio:decode-mp3"));
    assert.deepEqual(manifest.audioLibraryRoots, [
        "createAudioEngineAsync",
        "createSoundSourceAsync",
    ]);
    buildIrNative(t, "ir-engine-native/audio-graph", cpp, manifest.features, {
        // A realm program, built with the macros its features turn on.
        flags: [
            ...HEADLESS_REALM_FLAGS,
            ...featureMacroFlags(manifest.features),
        ],
        // The audio family's roots join the library header, as the CLI passes them.
        emit: {
            ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
            audioLibraryRoots: manifest.audioLibraryRoots ?? [],
        },
    });
});

test("reads the window's size and a canvas's tabIndex, stores a created button's type, and keeps an element's animation a no-op", () => {
    const { cpp } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    if (canvas.tabIndex < 0) {
        canvas.tabIndex = 0;
    }
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(window.innerWidth > window.innerHeight ? 1 : 0, 1, 5, { x: 0, y: 0, z: 0 });
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Go";
    document.body.appendChild(button);
    button.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    await registerScene(scene);
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        hostUiOptions(
            {
                elements: [
                    { tag: "canvas", attributes: { id: "renderCanvas" } },
                ],
            },
            { fileName: "window-dom.ts" },
        ),
    );
    // The window's viewport, a native canvas's tabIndex 0 (its branch
    // settled), a button's type its attribute, its animation nothing.
    assert.match(
        cpp,
        /bbl::pal::window_viewport_size\(\)\.width > bbl::pal::window_viewport_size\(\)\.height/,
    );
    assert.match(
        cpp,
        /bbl::ui_set_attribute\([^;]*"type", std::string\("button"\)\)/,
    );
    assert.match(cpp, /static_cast<void>\(0\);/);
    assert.doesNotMatch(cpp, /tab_index|tabIndex/);
});

const COMPUTE_PROGRAM = (
    resources: string,
): string => `import { addComputeDispatch, armComputeOneShot, computeStorageBufferBinding, computeStorageTextureViewBinding, computeTextureBinding, computeUniformBufferBinding, createComputeBindingSet, createComputeDispatch, createComputeOneShot, createComputeShader, createComputeStorageTexture, createComputeStorageTextureMipmapsTask, createComputeTask, createComputeUniformArena, createComputeUniformLayout, createComputeUniformWriter, createEngine, createSceneContext, createArcRotateCamera, createStorageBuffer, getComputeUniformSlotOffset, prepareComputeShader, registerScene, setComputeDispatchDynamicOffset, setComputeUniformF32, setComputeUniformU32, setComputeUniformVector, startEngine, submitComputeTasks, waitForGpuIdle } from "babylon-lite";
import type { ComputeStorageTexture, EngineContext } from "babylon-lite";
const FILL_WGSL = "@group(0) @binding(0) var outputTex: texture_storage_2d<rgba16float, write>; @group(0) @binding(1) var<uniform> params: vec4<f32>; @group(0) @binding(2) var<storage, read> samples: array<f32>; @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(outputTex, vec2<i32>(id.xy), params * samples[0]); }";
const COPY_WGSL = "@group(0) @binding(0) var inputTex: texture_2d<f32>; @group(0) @binding(1) var outputTex: texture_storage_2d<rgba16float, write>; @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(outputTex, vec2<i32>(id.xy), textureLoad(inputTex, vec2<i32>(id.xy), 0)); }";
function owner(engine: EngineContext) {
    return {
        shader(options: Parameters<typeof createComputeShader>[1]) {
            return createComputeShader(engine, options);
        },
        bindings(shader: Parameters<typeof createComputeBindingSet>[0], resources: Parameters<typeof createComputeBindingSet>[1]) {
            return createComputeBindingSet(shader, resources);
        },
    };
}
// The owner and the factory handed on to helpers, every call passing them.
function copyShaderOf(own: ReturnType<typeof owner>) {
    return own.shader({ name: "copy", computeSource: COPY_WGSL, bindings: [computeTextureBinding("inputTex", { group: 0, binding: 0, sampleType: "float" }), computeStorageTextureViewBinding("outputTex", { group: 0, binding: 1, format: "rgba16float", access: "write-only", viewDimension: "2d" })] });
}
async function copyTextureOf(make: (options: Parameters<typeof createComputeStorageTexture>[1]) => Promise<ComputeStorageTexture>, label: string): Promise<ComputeStorageTexture> {
    return make({ width: 64, viewDimension: "2d", format: "rgba16float", sampled: true, label });
}
function buffer(engine: EngineContext, source: Float32Array | number, options: Parameters<typeof createStorageBuffer>[2]) {
    return createStorageBuffer(engine, source, options);
}
function sampled(resource: ComputeStorageTexture) {
    if (!resource.computeTexture) throw new Error("not sampleable");
    return resource.computeTexture;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const own = owner(engine);
    const create = async (options: Parameters<typeof createComputeStorageTexture>[1]): Promise<ComputeStorageTexture> => createComputeStorageTexture(engine, options);
    const target = await create({ width: 64, height: 64, viewDimension: "2d", format: "rgba16float", access: "write-only", sampled: true, mipMaps: true, sampler: { addressModeU: "repeat", minFilter: "linear", maxAnisotropy: 4 }, invertY: false, label: "target" });
    const copy = await copyTextureOf(create, "copy");
    const task = createComputeTask(engine, "fill");
    const layout = createComputeUniformLayout([{ name: "tint", type: "vec4<f32>" }, { name: "scale", type: "f32" }, { name: "count", type: "u32" }]);
    const arena = createComputeUniformArena(task, layout.byteLength, 2, { label: "params" });
    const writer = createComputeUniformWriter(arena, 1, layout);
    setComputeUniformVector(writer, "tint", new Float32Array([1, 0.5, 0.25, 1]));
    setComputeUniformF32(writer, "scale", 2);
    setComputeUniformU32(writer, "count", 3);
    const samples = buffer(engine, new Float32Array([0.5, 1]), { label: "samples" });
    const scratch = buffer(engine, 4 * 4, { label: "scratch", writable: true });
    const bytes = createStorageBuffer(engine, new Uint8Array(16), "bytes");
    const fill = own.shader({ name: "fill", computeSource: FILL_WGSL, bindings: [computeStorageTextureViewBinding("outputTex", { group: 0, binding: 0, format: "rgba16float", access: "write-only", viewDimension: "2d" }), computeUniformBufferBinding("params", { group: 0, binding: 1, dynamicOffset: true, minBindingSize: layout.byteLength }), computeStorageBufferBinding("samples", { group: 0, binding: 2 })] });
    const copyShader = copyShaderOf(own);
    await prepareComputeShader(fill);
    await prepareComputeShader(copyShader);
    const fillBindings = own.bindings(fill, { outputTex: target, params: { buffer: arena.buffer, size: layout.byteLength }, samples: ${resources} });
    const dispatch = createComputeDispatch(fill, fillBindings, { size: { x: 8, y: 8 } });
    setComputeDispatchDynamicOffset(dispatch, "params", getComputeUniformSlotOffset(arena, 1));
    addComputeDispatch(task, dispatch);
    const copyBindings = own.bindings(copyShader, { inputTex: sampled(target), outputTex: copy });
    addComputeDispatch(task, createComputeDispatch(copyShader, copyBindings, { size: { x: 8, y: 8 }, enabled: true }));
    const once = createComputeOneShot(task);
    await armComputeOneShot(once);
    const mipmaps = createComputeStorageTextureMipmapsTask("mips", [target]);
    submitComputeTasks([task, mipmaps]);
    await registerScene(scene);
    await startEngine(engine);
    await waitForGpuIdle(engine);
    void scratch;
    void bytes;
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;

test("reads and writes a composite post-process task's scalar through its generated accessors", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createBloomPostProcessTask, createEngine, createRenderTarget, createSceneContext, registerScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const target = createRenderTarget({ lbl: "scene", format: engine.format, dFormat: "depth24plus-stencil8", samples: 1, size: engine });
const bloom = createBloomPostProcessTask({ name: "bloom", sourceTexture: target, targetTexture: engine.scRT, threshold: 0.78, exposure: 1, weight: 0, kernel: 48, bloomScale: 0.5 }, engine, scene);
registerScene(scene);
await startEngine(engine);
window.addEventListener("keydown", () => {
    if (bloom.weight !== 0.32) {
        bloom.weight = 0.32;
        bloom.updateUniforms();
    }
});
`,
        { fileName: "composite-scalar.ts" },
    );
    assert.match(cpp, /bbl::get_composite_post_process_0_weight\(/);
    assert.match(cpp, /bbl::set_composite_post_process_0_weight\(/);
    assert.deepEqual(manifest.postProcessComposites[0]?.scalarAccesses, [
        "weight",
    ]);
});

test("tests an event's target and a page element against element interfaces", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
registerScene(scene);
await startEngine(engine);
const status = document.createElement("div");
console.log(status instanceof HTMLInputElement, status instanceof HTMLElement);
window.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.code !== "F8" || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
});
`,
        { fileName: "dom-instanceof.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::event_target_value\(bbl::dom_target_value\(bbl::dom_event_owner\(event\), bbl::dom_event_state\(event\)\.exposed_target\(\)\)\)/,
    );
    assert.match(
        cpp,
        /target\.has_value\(\) && bbl::dom_target_has_tag\(\(\*target\), "input"\); \}\(bbl::ir::dom_instance_target\(/,
    );
    assert.ok(manifest.features.includes("input:dom"));
    buildIrNative(
        t,
        "ir-engine-native/dom-instanceof",
        cpp,
        manifest.features,
        { flags: ["/DBBLITE_HAS_UI=1"] },
    );
});

test("a storage buffer's handle keeps its byteLength past its disposal", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createStorageBuffer, disposeStorageBuffer, type StorageBuffer } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const held: StorageBuffer[] = [createStorageBuffer(engine, new Float32Array(4), { label: "first" })];
    disposeStorageBuffer(held[0]!);
    held.push(createStorageBuffer(engine, new Float32Array(16), { label: "second" }));
    canvas.dataset.lengths = held.map((buffer) => buffer.byteLength).join();
    canvas.dataset.first = String(held[0]!.byteLength);
}
main().catch(console.error);`,
        { fileName: "storage-length.ts" },
    );
    assert.match(cpp, /\.byte_length\b/);
    buildIrNative(
        t,
        "ir-engine-native/storage-length",
        cpp,
        manifest.features,
        { flags: ["/DBBLITE_WORKERS=1"] },
    );
});

test("reaches the compute family, each resource the kind its types prove, through wrappers' call sites", (t) => {
    const { cpp, manifest } = compileIrSource(COMPUTE_PROGRAM("samples"), {
        fileName: "compute.ts",
    });
    // Both programs recorded, the run's WGSL selecting the one artifact.
    assert.equal(manifest.computePrograms?.length, 2);
    assert.match(cpp, /bbl::create_compute_shader\(bbl::pal::owned_engine\(/);
    assert.match(
        cpp,
        /if \(compute_options\.source == "@group\(0\) @binding\(0\) var (outputTex|inputTex)/,
    );
    // A byte length or a Float32Array, selected among those alone.
    assert.match(
        cpp,
        /compute_source\.is<double>\(\) \? bbl::storage_buffer_source\(bbl::ir::to_number\(compute_source\)\) : bbl::storage_buffer_source\(bbl::ir::typed_array_of<float>/,
    );
    // A byte view, its label a string.
    assert.match(
        cpp,
        /bbl::ir::typed_array_of<std::uint8_t>\([^\n]*compute_options\.label = bbl::ir::to_string\(bbl::ir::box\(std::string\("bytes"\)\)\)/,
    );
    // Each resource read as the kind its type proves: no run-time kind dispatch.
    assert.match(
        cpp,
        /bbl::ComputeBufferRange\{bbl::compute_buffer_reference\(bbl::ir::unbox_engine<std::shared_ptr<bbl::UniformBuffer>>/,
    );
    assert.match(
        cpp,
        /bbl::ir::unbox_engine<std::shared_ptr<bbl::ComputeTextureResource>>/,
    );
    assert.match(
        cpp,
        /bbl::ir::promise_boxed\(bbl::create_compute_storage_texture\(/,
    );
    assert.match(cpp, /bbl::create_compute_storage_texture_mipmaps_task\(/);
    assert.match(cpp, /#include <bblite\/ir_compute\.hpp>/);
    // A realm program runs on the window application's workers.
    buildIrNative(
        t,
        "ir-engine-native/compute-family",
        cpp,
        manifest.features,
        { flags: ["/DBBLITE_WORKERS=1"] },
    );
    // A binding the calls pass different engine objects selects the one the
    // run's value holds among those alone.
    const mixed = compileIrSource(
        COMPUTE_PROGRAM("samples").replace(
            "outputTex: copy });",
            "outputTex: copy, samples: sampled(copy) });",
        ),
        { fileName: "compute-mixed.ts" },
    ).cpp;
    assert.match(
        mixed,
        /compute_object->get_if<(bbl::StorageBufferHandle|std::shared_ptr<bbl::ComputeTextureResource>)>\(\) != nullptr; \}\(\) \? bbl::ComputeBindingInput\(/,
    );
    // A resource whose type proves no one kind refuses.
    assert.throws(
        () =>
            compileIrSource(
                COMPUTE_PROGRAM("(canvas.width > 0 ? samples : sampled(copy))"),
                { fileName: "compute-union.ts" },
            ),
        /Unrepresented compute binding resource samples\./,
    );
    // A method taken as a value has calls the program does not show: its
    // options refuse, no program unproven.
    assert.throws(
        () =>
            compileIrSource(
                COMPUTE_PROGRAM("samples").replace(
                    "await prepareComputeShader(copyShader);",
                    "const make = own.shader;\n    await prepareComputeShader(make({ computeSource: COPY_WGSL, bindings: [] }));",
                ),
                { fileName: "compute-escaped.ts" },
            ),
        /createComputeShader's options are object literals here\./,
    );
    // An object of methods the program lets escape (`Object.values`) may
    // have its methods called where the program does not show: refused.
    assert.throws(
        () =>
            compileIrSource(
                COMPUTE_PROGRAM("samples").replace(
                    "await prepareComputeShader(copyShader);",
                    "await prepareComputeShader(copyShader);\n    void Object.values(own);",
                ),
                { fileName: "compute-values.ts" },
            ),
        /createComputeShader's options are object literals here\./,
    );
});

test("drives a physics character controller: its capsule, a move and its position each step, its trigger collisions' records, a camera's position and a body's node", () => {
    const { cpp, manifest } = compileIrSource(
        `import HavokPhysics from "@babylonjs/havok";
import { addToScene, createArcRotateCamera, createCapsule, createEngine, createHavokWorld, createPhysicsCharacterController, createSceneContext, onPhysicsAfterStep, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const capsule = createCapsule(engine, { height: 1.8, radius: 0.4 });
    addToScene(scene, capsule);
    const hknp = await HavokPhysics({ locateFile: () => "/HavokPhysics.wasm" });
    const world = createHavokWorld(scene, hknp, { x: 0, y: -9.8, z: 0 });
    const character = createPhysicsCharacterController(world, { x: 0, y: 1, z: 0 }, { capsuleHeight: 1.8, capsuleRadius: 0.4 });
    const touched: string[] = [];
    character.onTriggerCollisionObservable.add((event) => {
        touched.push(event.collider.node.name + event.impulsePosition.x);
    });
    onPhysicsAfterStep(world, (dt) => {
        const yaw = Math.atan2(camera.target.x - camera.position.x, camera.target.z - camera.position.z);
        character.moveWithCollisions({ x: Math.sin(yaw) * dt, y: -dt, z: Math.cos(yaw) * dt });
        const p = character.getPosition();
        capsule.position.set(p.x, p.y, p.z);
    });
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "character.ts" },
    );
    for (const pattern of [
        /bbl::character::create_physics_character_controller\([^;]*bbl::character::options\(bbl::js::Nullable<double>\{1\.8\}, bbl::js::Nullable<double>\{0\.4\}\)\)/,
        /->onTriggerCollisionObservable\.add\(bbl::ir::native_event_callback<bbl::character::CharacterCollisionEvent>\(bbl::js::make_closure\(/,
        /\(\*record\.impulsePosition\)\.x/,
        /bbl::upstream::physics_body_node\(/,
        /\.position\.x/,
        /->moveWithCollisions\(bbl::character::vector\(/,
        /bbl::ir::vec3_value\(\*[^;]*->getPosition\(\)\)/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("physics:character-controller"));
});

test("compiles a worker application: each module worker its realm, messages cloned between them", () => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-ir-worker-"));
    try {
        writeFileSync(
            join(directory, "echo-worker.ts"),
            `const ctx = self as unknown as Worker;
ctx.addEventListener("message", (ev: MessageEvent<{ type: "ping"; value: number } | { type: "resize"; canvas: OffscreenCanvas; width: number }>) => {
    const msg = ev.data;
    if (msg.type === "ping") ctx.postMessage({ type: "pong", value: msg.value + 1 });
    else {
        const canvas = msg.canvas;
        canvas.width = msg.width;
        canvas.height = 10;
    }
});
`,
        );
        const { cppFiles, manifest } = compileIrSource(
            `async function main(): Promise<void> {
    const worker = new Worker(new URL("./echo-worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (ev: MessageEvent<{ type: string; value: number }>) => {
        console.log(ev.data.value);
    });
    worker.postMessage({ type: "ping", value: 1 });
}
main().catch(console.error);
`,
            { fileName: join(directory, "main.ts") },
        );
        const application = cppFiles.get("main.cpp")!;
        const [module] = [...cppFiles].filter(([path]) =>
            path.startsWith("sources/workers/"),
        );
        assert.ok(module, [...cppFiles.keys()].join());
        const namespace = /namespace (bblworker_\w+) \{ void initialize/.exec(
            application,
        )?.[1];
        assert.ok(namespace, application);
        for (const pattern of [
            new RegExp(
                `bbl::ir::create_worker\\(&::${namespace}::initialize\\)`,
            ),
            /bbl::ir::add_message_listener\(/,
            /bbl::ir::post_message\(/,
            /#include <bblite\/ir_worker\.hpp>/,
        ])
            assert.match(application, pattern);
        assert.doesNotMatch(application, /await_engine_clock/);
        // A transferred canvas has no local constructor to pull in the setter's header.
        assert.doesNotMatch(application, /#include <bblite\/ir_canvas\.hpp>/);
        assert.match(module[1], /bbl::ir::set_offscreen_dimension\(/);
        assert.match(module[1], /#include <bblite\/ir_canvas\.hpp>/);
        // The module's code in its namespace, its entry the worker's.
        for (const pattern of [
            new RegExp(`namespace ${namespace} \\{`),
            /void initialize\(\[\[maybe_unused\]\] bbl::pal::WorkerRealm& realm\)/,
            /\.init\(bbl::ir::box_engine\(bbl::ir::WorkerGlobal\{\}\)\);/,
            /bbl::ir::add_message_listener\(/,
        ])
            assert.match(module[1], pattern);
        assert.ok(manifest.features.includes("platform:workers"));
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("makes a program that navigates the window a window application", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    const retry = document.createElement("a");
    retry.href = "?retry=1";
    document.body.append(retry);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "navigates.ts" },
    );
    assert.match(cpp, /bbl::pal::run_window_application\(/);
});

test("hangs a function a realm's program stores on the Window as its harness hook", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine, stopEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    (globalThis as { __dispose?: () => void }).__dispose = () => stopEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "hook.ts" },
    );
    assert.match(
        cpp,
        /bbl::pal::define_window_hook\("__dispose", bbl::ir::void_callback\(/,
    );
});

test("inlines each call of a helper returning an engine object, which its callers then dress apart", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createBox, createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
import type { EngineContext, Mesh } from "babylon-lite";
function makeBox(engine: EngineContext, name: string): Mesh {
    const box = createBox(engine, 1);
    box.name = name;
    return box;
}
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
const left = makeBox(engine, "left");
left.position.x = -1;
const right = makeBox(engine, "right");
right.position.x = 1;
addToScene(scene, left);
addToScene(scene, right);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "boxes.ts" },
    );
    assert.equal(cpp.match(/bbl::create_box\(/g)?.length, 2);
    assert.doesNotMatch(cpp, /f\d+_makeBox/);
});

test("recognizes main().then(onFulfilled, onRejected) as the entry wrapper", () => {
    const { cpp } = compileIrSource(
        `import { createBox, createEngine, createSceneContext, addToScene, registerScene, startEngine } from "babylon-lite";
let finished = false;
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    addToScene(scene, createBox(engine, 1));
    await registerScene(scene);
    await startEngine(engine);
}
main().then(() => { finished = true; }, (err: unknown) => { console.error(err); });
void finished;
`,
        { fileName: "entry-then-pair.ts" },
    );
    assert.match(cpp, /bbl::create_box\(/);
    assert.match(cpp, /bbl::register_scene\(/);
});

test("routes GPU frame timing, overdraw probe, and task timing snapshot resolution", () => {
    const { cpp } = compileIrSource(
        `import {
    createEngine,
    createSceneContext,
    createRenderTarget,
    createRenderTask,
    registerScene,
    startEngine,
    setGpuTimingEnabled,
    setRenderTaskGpuTimingEnabled,
    measureRenderTaskOverdrawCost,
} from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const rt = createRenderTarget({ lbl: "probe", format: "rgba8unorm", samples: 1, size: engine });
    const task = createRenderTask({ name: "probe", rt, cam: scene.camera! }, engine, scene);
    await registerScene(scene);
    await startEngine(engine);
    setGpuTimingEnabled(engine, true);
    const snap = await setRenderTaskGpuTimingEnabled(engine, true);
    const ms = engine.gpuFrameTimeMs + snap.totalDurationMs;
    const overdraw = measureRenderTaskOverdrawCost(engine, task);
    void ms;
    void overdraw;
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "gpu-timing-all.ts" },
    );
    assert.match(cpp, /bbl::set_gpu_timing_enabled\(/);
    assert.match(cpp, /bbl::pal::gpu_frame_time_ms\(/);
    assert.match(cpp, /bbl::ir::set_render_task_gpu_timing_enabled_value\(/);
    assert.match(cpp, /bbl::ir::measure_render_task_overdraw_cost\(/);
});

test("folds closed shader builders for stages, storage buffers, uniforms, and render-target color texture facades", () => {
    const { cpp } = compileIrSource(
        `import {
    createEngine,
    createSceneContext,
    createBox,
    createShaderMaterial,
    createRenderTarget,
    getOrCreateSampler,
    setShaderTexture,
    addToScene,
    registerScene,
    startEngine,
    wgsl,
} from "babylon-lite";
import type { Texture2D } from "babylon-lite";
function sceneDecls() {
    return [{ name: "uShared", type: "array<vec4<f32>>" }];
}
function extraUniforms() {
    return [{ name: "uGain", type: "f32", defaultValue: 1 }];
}
function buildFrag(scale: number): string {
    return \`@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(\${scale.toFixed(1)}, 0.0, 0.0, 1.0); }\`;
}
const FRAG = buildFrag(0.5);
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const rt = createRenderTarget({ lbl: "aux", format: "rgba8unorm", samples: 1, size: engine });
    const sampler = getOrCreateSampler(engine, { magFilter: "linear", minFilter: "linear" });
    const internals = rt as unknown as { _colorView: GPUTextureView | null };
    const wrapped = {
        get view(): GPUTextureView { return internals._colorView!; },
        sampler,
        _sampleType: "float",
    } as unknown as Texture2D;
    const mat = createShaderMaterial({
        name: "folded",
        vertexSource: wgsl\`struct VertexOutput { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput { var out: VertexOutput; out.position = vec4<f32>(input.position, 1.0); return out; }\`,
        fragmentSource: wgsl\`\${FRAG}\`,
        attributes: ["position"],
        storageBuffers: [...sceneDecls()],
        uniforms: ["worldViewProjection", ...extraUniforms()],
        samplers: ["uTex"],
    });
    setShaderTexture(mat, "uTex", wrapped);
    const box = createBox(engine, 1);
    box.material = mat;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "shader-closed-builders.ts" },
    );
    assert.match(cpp, /bbl::retained_render_texture\(/);
    assert.match(cpp, /bbl::render_target_texture\(/);
});

test("lowers innerHTML to retained DOM nodes in a realm program with general element queries", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
function findButtons(root: HTMLElement): NodeListOf<Element> {
    return root.querySelectorAll("button");
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const panel = document.createElement("div");
    panel.innerHTML = '<button type="button" class="ok">OK</button>';
    document.body.appendChild(panel);
    const buttons = findButtons(panel);
    void buttons.length;
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "realm-inner-html-query.ts" },
    );
    assert.match(cpp, /bbl::ui_set_inner_html\(/);
});

test("supports injectable Window resize target union and ResizeObserver read as a value", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
type ResizeTarget = {
    addEventListener(type: "resize", listener: () => void): void;
    removeEventListener(type: "resize", listener: () => void): void;
};
type ResizeObserverLike = Pick<ResizeObserver, "observe" | "disconnect">;
type ResizeObserverCtor = new (cb: ResizeObserverCallback) => ResizeObserverLike;
function bindToolbar(
    el: HTMLElement,
    options: { resizeTarget?: ResizeTarget; resizeObserver?: ResizeObserverCtor | null } = {},
): () => void {
    const resizeTarget = options.resizeTarget ?? window;
    const Observer = options.resizeObserver === undefined
        ? (typeof ResizeObserver === "undefined" ? null : ResizeObserver)
        : options.resizeObserver;
    const measure = (): void => {
        void el.getBoundingClientRect().height;
    };
    const observer = Observer ? new Observer(measure) : null;
    observer?.observe(el);
    resizeTarget.addEventListener("resize", measure);
    return () => {
        observer?.disconnect();
        resizeTarget.removeEventListener("resize", measure);
    };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await registerScene(createSceneContext(engine));
    await startEngine(engine);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const toolbar = document.createElement("div");
    document.body.appendChild(toolbar);
    const unbind = bindToolbar(toolbar);
    unbind();
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "injectable-resize-target.ts" },
    );
    assert.match(cpp, /bbl::ir::class_value\(/);
    assert.match(cpp, /bbl::DomEventTarget::window\(\)/);
    assert.match(cpp, /bbl::ir::call_method\(/);
});

test("supports spread runtime uniform defaults, spread shader options in case-split, and dynamic effect wrapper names", () => {
    const { cpp } = compileIrSource(
        `import {
    createEngine,
    createSceneContext,
    createBox,
    createShaderMaterial,
    createEffectWrapper,
    createEffectRenderTask,
    createRenderTarget,
    addTask,
    addToScene,
    registerScene,
    startEngine,
    wgsl,
} from "babylon-lite";
import type { ShaderUniformOption } from "babylon-lite";
let origin = -50;
function dynamicUniforms(): ShaderUniformOption[] {
    return [{ name: "uOrigin", type: "vec4<f32>", defaultValue: [origin, origin, 0.01, 10] }];
}
function makeShader(depthOnly: boolean) {
    return createShaderMaterial({
        name: depthOnly ? "depth-mat" : "color-mat",
        vertexSource: wgsl\`struct VOut { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> VOut { var o: VOut; o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0); return o; }\`,
        fragmentSource: wgsl\`@fragment fn mainFragment() -> @location(0) vec4<f32> { return shaderUniforms.uOrigin; }\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection", ...dynamicUniforms()],
        ...(depthOnly ? { depthOnlyFragment: true } : {}),
    });
}
function makeEffect(engine: Awaited<ReturnType<typeof createEngine>>, label: string) {
    return createEffectWrapper(engine, {
        name: \`\${label}-pass\`,
        fragmentWGSL: "@fragment fn effectFragment(input: EffectVertexOutput) -> @location(0) vec4<f32> { return vec4<f32>(1.0); }",
        bindings: [],
    });
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    origin = -60;
    const m1 = makeShader(false);
    const m2 = makeShader(true);
    const box = createBox(engine, 1);
    box.material = m1;
    void m2;
    addToScene(scene, box);
    const rt = createRenderTarget({ lbl: "out", format: "rgba8unorm", samples: 1, size: engine });
    const effect = makeEffect(engine, "fx");
    addTask(scene, createEffectRenderTask({ name: "fx-task", effect, target: rt }, engine, scene));
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "spread-uniform-defaults-and-effect-name.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::initialize_shader_uniform\([^;]*, material, "uOrigin", /,
    );
});

test("supports createShaderMaterial custom blend, composition bundles with callbacks, and call-site-paired multi-option helpers", () => {
    const { cpp, manifest } = compileIrSource(
        `import {
    createEngine,
    createSceneContext,
    createBox,
    createShaderMaterial,
    addToScene,
    registerScene,
    startEngine,
    wgsl,
} from "babylon-lite";
import type { ShaderMaterial } from "babylon-lite";
interface FadeBundle {
    readonly wgsl: string;
    readonly bind: (m: ShaderMaterial) => void;
}
function makeFadeBundle(enabled: boolean): FadeBundle {
    if (!enabled) return { wgsl: "fn fadeOk() -> bool { return false; }", bind: () => {} };
    return { wgsl: "fn fadeOk() -> bool { return true; }", bind: (m) => { void m; } };
}
interface SurfaceOpts {
    a?: boolean;
    b?: boolean;
    c?: boolean;
    d?: boolean;
    e?: boolean;
    f?: boolean;
    depthOnly?: boolean;
}
function makeSurface(opts: SurfaceOpts): ShaderMaterial {
    const fade = makeFadeBundle(opts.a === true);
    let frag = \`\${fade.wgsl}\\n@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }\`;
    if (opts.b) {
        frag = \`// tinted\\n\${frag}\`;
    }
    return createShaderMaterial({
        name: "surf",
        vertexSource: wgsl\`struct VOut { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> VOut { var o: VOut; o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0); return o; }\`,
        fragmentSource: wgsl\`\${frag}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        ...(opts.depthOnly ? { depthOnlyFragment: true } : {}),
        blend: {
            color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
            alpha: { srcFactor: "zero", dstFactor: "zero", operation: "add" },
        },
    });
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const m1 = makeSurface({ a: true, b: false, c: true, d: false, e: true, f: false });
    const m2 = makeSurface({ a: false, b: true, depthOnly: true });
    const box = createBox(engine, 1);
    box.material = m1;
    void m2;
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "shader-blend-bundle-and-callsite-options.ts" },
    );
    assert.ok(manifest.customShaderPrograms.length >= 2);
    assert.deepEqual(manifest.customShaderPrograms[0]?.blend, {
        color: {
            operation: "add",
            srcFactor: "src-alpha",
            dstFactor: "one-minus-src-alpha",
        },
        alpha: { operation: "add", srcFactor: "zero", dstFactor: "zero" },
    });
    assert.match(cpp, /bbl::create_shader_material\(/);
});

test("supports spread createFogVolume options, mesh.metadata, optional-chain engine element read, and runtime TAA factor", () => {
    const { cpp } = compileIrSource(
        `import {
    createEngine,
    createSceneContext,
    createBox,
    createFogVolume,
    createRenderTarget,
    createRenderTask,
    createTaaPostProcessTask,
    addTask,
    addToScene,
    registerScene,
    startEngine,
} from "babylon-lite";
import type { Mesh } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const baseOpts = { shape: "box" as const, size: [4, 2, 4] as [number, number, number], density: 0.2 };
    const vol = createFogVolume({ ...baseOpts, name: "cloud" });
    void vol;
    const meshes: Mesh[] = [createBox(engine, 1)];
    const tagged = meshes.filter((m) => (m.metadata as { gltf?: { extras?: { tag?: boolean } } } | undefined)?.gltf?.extras?.tag);
    const mat = tagged[0]?.material;
    void mat;
    addToScene(scene, meshes[0]!);
    const rt = createRenderTarget({ lbl: "scene", format: "rgba16float", samples: 1, size: engine });
    const outRt = createRenderTarget({ lbl: "taa-out", format: "rgba16float", samples: 1, size: engine });
    const sceneTask = createRenderTask({ name: "scene-pass", rt }, engine, scene);
    addTask(scene, sceneTask);
    const dynamicFactor = Math.random() > 0.5 ? 0.05 : 0.1;
    addTask(scene, createTaaPostProcessTask({
        name: "taa",
        sourceTexture: rt,
        targetTexture: outRt,
        sourceRenderTask: sceneTask,
        factor: dynamicFactor,
        samples: 8,
    }, engine, scene));
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "fog-volume-spread-metadata-taa-factor.ts" },
    );
    assert.match(cpp, /bbl::populate_fog_volume_options_from_value\(/);
    assert.match(cpp, /bbl::ir::mesh_metadata_value\(/);
    assert.match(cpp, /\.post_process\.taa->factor =/);
    // Optional-chain on `tagged[0]?.material` checks nullish before unboxing to MeshHandle.
    assert.match(cpp, /bbl::ir::is_nullish\(/);
});

test("attachControl returns its detach callback as a callable JS value", () => {
    const { cpp } = compileIrSource(
        `import {
    attachControl,
    createArcRotateCamera,
    createEngine,
    createSceneContext,
    registerScene,
    startEngine,
} from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    scene.camera = camera;
    const detach = attachControl(camera, canvas, scene);
    detach();
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "attach-control-detach-callback.ts" },
    );
    assert.match(cpp, /bbl::ir::callback_value\(bbl::attach_control\(/);
    assert.doesNotMatch(
        cpp,
        /\(bbl::attach_control\([^)]*\),\s*bbl::ir::Value\(\)\)/,
    );
});

test("compiles engineless navigation operations without createEngine while refusing engine-dependent calls", () => {
    const { cpp } = compileIrSource(
        `import {
    computePath,
    createNavigationPluginAsync,
    disposeNavigationPlugin,
} from "babylon-lite";
async function run(): Promise<void> {
    const plugin = await createNavigationPluginAsync();
    const path = computePath(plugin, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 });
    console.log(path.length);
    disposeNavigationPlugin(plugin);
}
void run();
`,
        { fileName: "engineless-navigation.ts" },
    );
    assert.match(cpp, /bbl::upstream::create_navigation_plugin/);
    assert.doesNotMatch(cpp, /namespace bblscene/);
    assert.doesNotMatch(cpp, /bbl-no-engine/);
});

test("pairs correlated call-site parameters in template URL alternatives instead of Cartesian products", () => {
    const { manifest } = compileIrSource(
        `import { createEngine, createSceneContext, loadTexture2D, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const loadIcon = (dir: string, name: string) =>
        loadTexture2D(engine, \`https://example.test/\${dir}/\${name}.png\`);
    await loadIcon("shapes", "cube");
    await loadIcon("shapes", "sphere");
    await loadIcon("icons", "star");
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "correlated-url-alternatives.ts" },
    );
    const sources = manifest.assets.map((a) => a.source).sort();
    assert.deepEqual(sources, [
        "https://example.test/icons/star.png",
        "https://example.test/shapes/cube.png",
        "https://example.test/shapes/sphere.png",
    ]);
});

test("derives ShaderMaterial views redefined with Object.defineProperties", () => {
    const { cpp, manifest } = compileIrSource(
        `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    registerScene,
    setShaderTexture,
    startEngine,
    type ShaderMaterial,
    type Texture2D,
} from "babylon-lite";
function deriveMaskView(source: ShaderMaterial, depthRange: number, fallback: Texture2D): ShaderMaterial {
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    const samplerDecls = [...source.samplerDecls, { name: "maskTex" }];
    const uniformDecls = [...source.uniformDecls, { name: "uMaskRange", type: "vec4<f32>" }];
    Object.defineProperties(view, {
        fragmentSource: {
            value: \`struct VertexOut { @builtin(position) pos: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
    let m = textureSampleLevel(maskTex, maskTexSampler, input.vWorldPos.xz, 0.0).r;
    return vec4<f32>(m, clamp(input.vWorldPos.y / \${depthRange.toFixed(1)}, 0.0, 1.0), shaderUniforms.uMaskRange.x, 1.0);
}\`,
            enumerable: true,
            configurable: true,
        },
        samplerDecls: { value: samplerDecls, enumerable: true, configurable: true },
        uniformDecls: { value: uniformDecls, enumerable: true, configurable: true },
    });
    void fallback;
    return view;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const base = createShaderMaterial({
        vertexSource: \`struct VertexOut { @builtin(position) pos: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@vertex fn mainVertex(@location(0) position: vec3<f32>) -> VertexOut {
    var out: VertexOut;
    out.pos = scene.viewProjection * vec4<f32>(position, 1.0);
    out.vWorldPos = position;
    return out;
}\`,
        fragmentSource: \`struct VertexOut { @builtin(position) pos: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
    return vec4<f32>(input.vWorldPos, 1.0);
}\`,
        attributes: ["position"],
        uniforms: ["uTint:vec4<f32>"],
        samplers: [],
    });
    const view = deriveMaskView(base, 40, null as unknown as Texture2D);
    setShaderTexture(view, "maskTex", null as unknown as Texture2D);
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "shader-material-view-derive.ts" },
    );
    assert.match(cpp, /bbl::shader_material_view_variant\(/);
    assert.match(cpp, /bbl::derive_shader_material_view\(/);
    assert.ok(
        manifest.customShaderPrograms.some((program) =>
            program.samplerDeclarations.some((s) => s.name === "maskTex"),
        ),
        "derived ShaderMaterial view registers its added sampler declaration",
    );
    assert.ok(
        manifest.features.includes("material:shader-declaration-lists"),
        "reading samplerDecls/uniformDecls activates material:shader-declaration-lists",
    );
});

/** A program whose `captureView` makes `definitions` on a shader material's view. */
function capturedViews(definitions: string, more = ""): string {
    return `import { createEngine, createMaterialView, createSceneContext, createShaderMaterial, registerScene, startEngine, type ShaderMaterial } from "babylon-lite";
function redefine(target: object, key: string, value: unknown): void {
    Object.defineProperty(target, key, { value, configurable: true });
}
function captureView(source: ShaderMaterial): ShaderMaterial {
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    ${definitions}
    return view;
}
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    const water = createShaderMaterial({
        vertexSource: \`struct Out { @builtin(position) pos: vec4<f32> };
@vertex fn mainVertex(@location(0) position: vec3<f32>) -> Out {
    var out: Out;
    out.pos = scene.viewProjection * vec4<f32>(position, 1.0);
    return out;
}\`,
        fragmentSource: \`@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(0.5); }\`,
        attributes: ["position"],
        uniforms: [],
    });
    const view = captureView(water);
    ${more}
    console.log(view.name);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`;
}

test("a ShaderMaterial view's program holds the definitions made on it", () => {
    const greatest =
        'redefine(view, "blend", { color: { srcFactor: "one", dstFactor: "one" }, alpha: { operation: "max", srcFactor: "one", dstFactor: "one" } });';
    const { cpp, manifest } = compileIrSource(capturedViews(greatest), {
        fileName: "shader-material-view-blend.ts",
    });
    assert.deepEqual(
        manifest.customShaderPrograms.map(({ blend }) => blend),
        [
            undefined,
            {
                color: { operation: "add", srcFactor: "one", dstFactor: "one" },
                alpha: { operation: "max", srcFactor: "one", dstFactor: "one" },
            },
        ],
    );
    assert.match(cpp, /bbl::ir::held_definition\(/);
    assert.doesNotMatch(cpp, /bbl::ir::object_define_property\(/);
    // A source material generation did not follow refuses by its maker's name.
    assert.match(
        cpp,
        /if \(!bbl_view_followed\) bbl::refuse_shader_material_view\([^;]*"captureView"\);/,
    );

    // A property no derived program holds: the view keeps its definitions, which refuse.
    const unknown = compileIrSource(
        capturedViews(`${greatest} redefine(view, "depthBias", 4);`),
        { fileName: "shader-material-view-unknown-property.ts" },
    );
    assert.doesNotMatch(unknown.cpp, /bbl::derive_shader_material_view\(/);
    assert.match(unknown.cpp, /bbl::ir::object_define_property\(/);

    // The helper defines a property on another object too: it keeps its definition.
    const shared = compileIrSource(
        capturedViews(
            greatest,
            'const own: Record<string, unknown> = {}; redefine(own, "label", "water"); console.log(Object.keys(own).length);',
        ),
        { fileName: "shader-material-view-shared-helper.ts" },
    );
    assert.doesNotMatch(shared.cpp, /bbl::ir::held_definition\(/);
    assert.match(shared.cpp, /bbl::derive_shader_material_view\(/);
});

test("derives WeakMap-registered ShaderMaterial views across multi-hop helpers, runtime uniforms, getters, and depthOnlyFragment", () => {
    const { cpp, manifest } = compileIrSource(
        `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    isShaderMaterial,
    isStandardMaterial,
    registerScene,
    startEngine,
    type Material,
    type MaterialView,
    type ShaderMaterial,
    type ShaderUniformDecl,
} from "babylon-lite";

interface SurfaceContract {
    input: "VertexOutput" | "CustomVaryings";
    surface: "terrain" | "prop";
}
const contracts = new WeakMap<Material, SurfaceContract>();

function registerSurface(
    material: ShaderMaterial,
    surface: SurfaceContract["surface"],
    input: SurfaceContract["input"] = "VertexOutput",
): void {
    const target = material;
    contracts.set(target, { input, surface });
}

function registerPropSurface(material: ShaderMaterial): void {
    registerSurface(material, "prop");
}

const INSTANCE_FIELD = "@location(13) @interpolate(flat) tagInstance: u32,";
const TAG_BASE_UNIFORM: ShaderUniformDecl = {
    name: "uTagBase",
    type: "vec4<f32>",
    defaultValue: [1, 0, 0, 0],
};

function withInstanceField(source: string, input: SurfaceContract["input"]): string {
    const entry = \`struct \${input} {\`;
    if (source.split(entry).length !== 2) throw new Error("expected one struct");
    if (source.includes("@location(13)")) throw new Error("occupied");
    return source.replace(entry, \`\${entry}\\n  \${INSTANCE_FIELD}\`);
}

function captureVertex(source: string, input: SurfaceContract["input"]): string {
    const sig = \`fn mainVertex(input: VertexInput) -> \${input}\`;
    const entry = \`@vertex \${sig}\`;
    if (source.split(entry).length !== 2) throw new Error("expected vertex");
    const body = withInstanceField(source, input).replace(
        entry,
        \`fn visibleVertex(input: VertexInput) -> \${input}\`,
    );
    return \`\${body}\\n@vertex fn mainVertex(input: VertexInput, @builtin(instance_index) inst: u32) -> \${input} {
  var out = visibleVertex(input);
  out.tagInstance = inst;
  return out;
}\`;
}

function captureFragment(
    source: string,
    contract: SurfaceContract,
    depthOnly = false,
): string {
    const sig = \`fn mainFragment(input: \${contract.input}) -> @location(0) vec4<f32>\`;
    const entry = \`@fragment \${sig}\`;
    if (source.split(entry).length !== 2) throw new Error("expected fragment");
    const frag = (
        depthOnly ? source : withInstanceField(source, contract.input)
    ).replace(entry, \`fn visibleSurface(input: \${contract.input}) -> vec4<f32>\`);
    if (depthOnly) {
        return \`\${frag}\\n@fragment fn mainFragment(input: \${contract.input}) {
  _ = visibleSurface(input);
}\`;
    }
    return \`\${frag}\\n@fragment \${sig} {
  _ = visibleSurface(input);
  let id = u32(shaderUniforms.uTagBase.x) + input.tagInstance;
  return vec4<f32>(f32(id & 255u) / 255.0, 0.0, 0.0, 1.0);
}\`;
}

interface UniformSlot {
    decl: ShaderUniformDecl;
    value: Float32Array;
}
type UniformState = ShaderMaterial & {
    _uniformValues: Map<string, UniformSlot>;
    _uniformVersion: number;
    _resourceVersion: number;
    _uboVersion: number;
};

function viewRevision(readSource: () => number): PropertyDescriptor {
    let seen = readSource();
    let revision = seen;
    return {
        get: () => {
            const cur = readSource();
            if (cur !== seen) {
                seen = cur;
                revision++;
            }
            return revision;
        },
        set: () => {
            revision++;
        },
        enumerable: true,
        configurable: true,
    };
}

function withTagBaseUniform(
    view: ShaderMaterial & MaterialView,
    source: ShaderMaterial,
    base: number,
): void {
    if (!Number.isInteger(base) || base < 1 || base > 0xffffff) {
        throw new RangeError("invalid tag base");
    }
    const src = source as UniformState;
    const uniformValues = new Map<string, UniformSlot>(src._uniformValues);
    uniformValues.set(TAG_BASE_UNIFORM.name, {
        decl: TAG_BASE_UNIFORM,
        value: Float32Array.of(base, 0, 0, 0),
    });
    Object.defineProperties(view, {
        uniformDecls: {
            value: [
                ...source.uniformDecls.filter((d) => d.name !== TAG_BASE_UNIFORM.name),
                TAG_BASE_UNIFORM,
            ],
            enumerable: true,
            configurable: true,
        },
        _uniformValues: { value: uniformValues, enumerable: true, configurable: true },
        _uniformVersion: viewRevision(() => src._uniformVersion),
        _resourceVersion: viewRevision(() => src._resourceVersion),
        _uboVersion: viewRevision(() => src._uboVersion),
    });
}

const CLEAR_MASK: GPUBlendState = {
    color: { operation: "add", srcFactor: "zero", dstFactor: "zero" },
    alpha: { operation: "add", srcFactor: "zero", dstFactor: "zero" },
};

function deriveDepthOnlyView(material: Material): ShaderMaterial | null {
    const contract = contracts.get(material);
    if (!contract) return null;
    const source = material as ShaderMaterial;
    if (source.needAlphaBlending) return null;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial & MaterialView;
    Object.defineProperties(view, {
        fragmentSource: { value: captureFragment(source.fragmentSource, contract, true) },
        depthOnlyFragment: { value: true },
    });
    return view;
}

function deriveSurfaceTagView(material: Material, tagBase = 1): Material | null {
    if (isStandardMaterial(material)) return material;
    const contract = contracts.get(material);
    if (!contract && !isShaderMaterial(material)) return null;
    const source = material as ShaderMaterial;
    if (!contract && source.depthWrite && !source.needAlphaBlending) return null;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial & MaterialView;
    if (contract && !source.needAlphaBlending) {
        Object.defineProperty(view, "vertexSource", {
            value: captureVertex(source.vertexSource, contract.input),
            configurable: true,
        });
        Object.defineProperty(view, "fragmentSource", {
            value: captureFragment(source.fragmentSource, contract, false),
            configurable: true,
        });
        withTagBaseUniform(view, source, tagBase);
    } else {
        Object.defineProperty(view, "blend", {
            value: CLEAR_MASK,
            configurable: true,
        });
    }
    Object.defineProperty(view, "transmissive", { value: false, configurable: true });
    return view;
}

function makePropMaterial(tint: number): { material: ShaderMaterial } {
    const material = createShaderMaterial({
        vertexSource: \`struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
};
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vWorldPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
};
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vWorldPos + shaderSystem.cameraPosition * 0.0 + shaderUniforms.uTint.rgb, 1.0);
}\`,
        attributes: ["position"],
        uniforms: [
            "worldViewProjection",
            "cameraPosition",
            { name: "uTint", type: "vec4<f32>", defaultValue: [tint, 0, 0, 1] },
        ],
        samplers: [],
    });
    return { material };
}

function makeTerrainMaterial(): ShaderMaterial {
    const material = createShaderMaterial({
        vertexSource: \`struct CustomVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vPos: vec3<f32>,
};
@vertex fn mainVertex(input: VertexInput) -> CustomVaryings {
  var out: CustomVaryings;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct CustomVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vPos: vec3<f32>,
};
@fragment fn mainFragment(input: CustomVaryings) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vPos, 1.0);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: [],
    });
    registerSurface(material, "terrain", "CustomVaryings");
    return material;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const propA = makePropMaterial(Math.random());
    const propB = makePropMaterial(Math.random());
    registerPropSurface(propA.material);
    registerPropSurface(propB.material);
    const terrain = makeTerrainMaterial();
    const mask = createShaderMaterial({
        vertexSource: \`struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vPos, 1.0);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: [],
        depthWrite: false,
    });
    const dynamicBase = Math.floor(Math.random() * 100) + 1;
    const v1 = deriveSurfaceTagView(propA.material, dynamicBase);
    const v2 = deriveSurfaceTagView(terrain, dynamicBase);
    const v3 = deriveSurfaceTagView(mask);
    const d1 = deriveDepthOnlyView(propA.material);
    const d2 = deriveDepthOnlyView(terrain);
    void v1;
    void v2;
    void v3;
    void d1;
    void d2;
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "shader-material-view-weakmap-capture.ts" },
    );
    // Both view functions must emit derived cases (including depthOnlyFragment and runtime uniform updates).
    const deriveMatches =
        cpp.match(/bbl::derive_shader_material_view\(/g) ?? [];
    assert.ok(
        deriveMatches.length >= 5,
        `expected derived cases for registered prop, terrain, mask, and depth-only views, found ${deriveMatches.length}`,
    );
    assert.match(
        cpp,
        /bbl::set_shader_uniform\([^,]+,\s*[^,]+,\s*"uTagBase",\s*std::array<double,\s*4>\{[^}]+,\s*0\.0,\s*0\.0,\s*0\.0\}\)/,
        "runtime number parameter updates uTagBase uniform on derived view",
    );
    assert.ok(
        manifest.customShaderPrograms.some(
            (program) =>
                program.uniforms.includes("uTagBase:vec4<f32>") &&
                program.uniforms.includes("cameraPosition") &&
                !program.uniforms.includes("cameraPosition:vec3<f32>") &&
                program.vertexSource.includes("tagInstance: u32"),
        ),
        "derived capture shader adds uTagBase, preserves cameraPosition as a system uniform, and injects u32 varying",
    );
    assert.ok(
        manifest.customShaderPrograms.some(
            (program) =>
                program.depthOnlyFragment === true &&
                program.fragmentSource.includes("visibleSurface(input)"),
        ),
        "depth-only derived view registers a depthOnlyFragment shader program",
    );
});

test("guards conditional WeakMap ShaderMaterial view derivations on runtime WeakMap lookup", () => {
    const { cpp } = compileIrSource(
        `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    isShaderMaterial,
    registerScene,
    startEngine,
    type Material,
    type ShaderMaterial,
} from "babylon-lite";

const contracts = new WeakMap<Material, { tag: string }>();

function makeSharedVariant(registerIt: boolean): ShaderMaterial {
    const material = createShaderMaterial({
        name: "shared-conditional-surface",
        vertexSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOut {
  var out: VertexOut;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vPos, 1.0);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: [],
        depthWrite: false,
    });
    if (registerIt) contracts.set(material, { tag: "receiver" });
    return material;
}

const CLEAR_MASK: GPUBlendState = {
    color: { operation: "add", srcFactor: "zero", dstFactor: "zero" },
    alpha: { operation: "add", srcFactor: "zero", dstFactor: "zero" },
};

function deriveConditionalView(material: Material): Material | null {
    const contract = contracts.get(material);
    if (!contract && !isShaderMaterial(material)) return null;
    const source = material as ShaderMaterial;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    if (contract) {
        Object.defineProperty(view, "fragmentSource", {
            value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return vec4<f32>(1.0, 0.0, 0.0, 1.0);
}\`,
            configurable: true,
        });
    } else {
        Object.defineProperty(view, "blend", {
            value: CLEAR_MASK,
            configurable: true,
        });
    }
    return view;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const a = makeSharedVariant(Math.random() > 0.5);
    const va = deriveConditionalView(a);
    void va;
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "shader-material-view-conditional-weakmap.ts" },
    );
    assert.match(cpp, /if \([^\n]*contract[^\n]*== true\)/);
    assert.match(cpp, /else if \([^\n]*contract[^\n]*== false\)/);
});

test("keeps per-call ShaderMaterial variants separate across a shared multi-variant factory and WeakMap contracts", () => {
    const { cpp, manifest } = compileIrSource(
        `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    registerScene,
    startEngine,
    type Material,
    type ShaderMaterial,
} from "babylon-lite";

interface VariantContract {
    label: "alpha" | "beta";
}
const contracts = new WeakMap<Material, VariantContract>();

function makeMaterial(kind: "alpha" | "beta" | "plain"): ShaderMaterial {
    return createShaderMaterial({
        vertexSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOut {
  var out: VertexOut;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vPos, \${kind === "alpha" ? "0.2" : kind === "beta" ? "0.6" : "1.0"});
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: [],
    });
}

function registerContract(
    material: ShaderMaterial,
    label: VariantContract["label"],
): void {
    contracts.set(material, { label });
}

function deriveTaggedView(material: Material): Material | null {
    const contract = contracts.get(material);
    if (!contract) return null;
    const source = material as ShaderMaterial;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    const color =
        contract.label === "alpha"
            ? "vec4<f32>(0.25, 0.0, 0.0, 1.0)"
            : "vec4<f32>(0.0, 0.75, 0.0, 1.0)";
    Object.defineProperty(view, "fragmentSource", {
        value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return \${color};
}\`,
        configurable: true,
    });
    return view;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const matAlpha = makeMaterial("alpha");
    const matBeta = makeMaterial("beta");
    const matPlain = makeMaterial("plain");
    registerContract(matAlpha, "alpha");
    registerContract(matBeta, "beta");
    const va = deriveTaggedView(matAlpha);
    const vb = deriveTaggedView(matBeta);
    const vp = deriveTaggedView(matPlain);
    void va;
    void vb;
    void vp;
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        { fileName: "shader-material-view-shared-factory-variants.ts" },
    );
    const deriveMatches =
        cpp.match(/bbl::derive_shader_material_view\(/g) ?? [];
    assert.equal(
        deriveMatches.length,
        2,
        `expected exactly two derived cases (alpha and beta, excluding unregistered plain), found ${deriveMatches.length}`,
    );
    assert.match(
        cpp,
        /case 0u: bbl::derive_shader_material_view\([^,]+,\s*[^,]+,\s*3u,/,
    );
    assert.match(
        cpp,
        /case 1u: bbl::derive_shader_material_view\([^,]+,\s*[^,]+,\s*4u,/,
    );
    assert.doesNotMatch(cpp, /case 2u:/);
    assert.ok(
        manifest.customShaderPrograms[3]?.fragmentSource.includes(
            "vec4<f32>(0.25, 0.0, 0.0, 1.0)",
        ),
        "alpha variant derives its own contract fragment",
    );
    assert.ok(
        manifest.customShaderPrograms[4]?.fragmentSource.includes(
            "vec4<f32>(0.0, 0.75, 0.0, 1.0)",
        ),
        "beta variant derives its own contract fragment",
    );
});

test("guards multi-WeakMap ShaderMaterial view derivations across all participating tables and skips unguarded or conflicting combinations", () => {
    const multiSource = (body: string, registerExtra = "") => `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    registerScene,
    startEngine,
    type Material,
    type ShaderMaterial,
} from "babylon-lite";

const primaryMap = new WeakMap<Material, { mode: string }>();
const secondaryMap = new WeakMap<Material, { color: string }>();

function makeShared(
    withPrimary: boolean,
    withSecondary: boolean,
): ShaderMaterial {
    const material = createShaderMaterial({
        name: "shared-multi-surface",
        vertexSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOut {
  var out: VertexOut;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return vec4<f32>(input.vPos, 1.0);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: [],
    });
    if (withPrimary) primaryMap.set(material, { mode: "primary" });
    if (withSecondary) {
        secondaryMap.set(material, { color: "vec4<f32>(0.0, 0.0, 1.0, 1.0)" });
    }
    return material;
}

${body}

async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const a = makeShared(Math.random() > 0.5, Math.random() > 0.5);
    ${registerExtra}
    const va = deriveMultiView(a);
    void va;
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`;

    // 1. Both WeakMaps have top-level lookup locals: all 3 derived combinations are guarded on both locals.
    const guarded = compileIrSource(
        multiSource(`function deriveMultiView(material: Material): Material | null {
    const primary = primaryMap.get(material);
    const secondary = secondaryMap.get(material);
    if (!primary && !secondary) return null;
    const source = material as ShaderMaterial;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    const color =
        primary && secondary
            ? "vec4<f32>(1.0, 1.0, 0.0, 1.0)"
            : primary
              ? "vec4<f32>(1.0, 0.0, 0.0, 1.0)"
              : secondary!.color;
    Object.defineProperty(view, "fragmentSource", {
        value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return \${color};
}\`,
        configurable: true,
    });
    return view;
}`),
        { fileName: "shader-material-view-multi-weakmap-guarded.ts" },
    );
    const guardedDerives =
        guarded.cpp.match(/bbl::derive_shader_material_view\(/g) ?? [];
    assert.equal(guardedDerives.length, 3);
    assert.match(
        guarded.cpp,
        /if \(\([^\n]*primary[^\n]*== true\) && \([^\n]*secondary[^\n]*== true\)\)/,
    );
    assert.match(
        guarded.cpp,
        /else if \(\([^\n]*primary[^\n]*== true\) && \([^\n]*secondary[^\n]*== false\)\)/,
    );
    assert.match(
        guarded.cpp,
        /else if \(\([^\n]*primary[^\n]*== false\) && \([^\n]*secondary[^\n]*== true\)\)/,
    );

    // 2. Secondary WeakMap affects the outcome without a top-level lookup local: skip cleanly without conflation.
    const unguardedSecondary = compileIrSource(
        multiSource(`function readSecondary(material: Material): { color: string } | undefined {
    return secondaryMap.get(material);
}
function deriveMultiView(material: Material): Material | null {
    const primary = primaryMap.get(material);
    if (!primary && !readSecondary(material)) return null;
    const source = material as ShaderMaterial;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    const color =
        primary && readSecondary(material)
            ? "vec4<f32>(1.0, 1.0, 0.0, 1.0)"
            : primary
              ? "vec4<f32>(1.0, 0.0, 0.0, 1.0)"
              : readSecondary(material)!.color;
    Object.defineProperty(view, "fragmentSource", {
        value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return \${color};
}\`,
        configurable: true,
    });
    return view;
}`),
        { fileName: "shader-material-view-multi-weakmap-unguarded.ts" },
    );
    assert.doesNotMatch(
        unguardedSecondary.cpp,
        /bbl::derive_shader_material_view\(/,
    );

    // 3. Secondary WeakMap has conflicting payloads for the same variant: skip cleanly instead of picking values[0].
    const conflictingSecondary = compileIrSource(
        multiSource(
            `function deriveMultiView(material: Material): Material | null {
    const primary = primaryMap.get(material);
    const secondary = secondaryMap.get(material);
    if (!primary || !secondary) return null;
    const source = material as ShaderMaterial;
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    Object.defineProperty(view, "fragmentSource", {
        value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return \${secondary.color};
}\`,
        configurable: true,
    });
    return view;
}`,
            `if (Math.random() > 0.5) secondaryMap.set(a, { color: "vec4<f32>(0.0, 1.0, 0.0, 1.0)" });`,
        ),
        { fileName: "shader-material-view-multi-weakmap-conflict.ts" },
    );
    assert.doesNotMatch(
        conflictingSecondary.cpp,
        /bbl::derive_shader_material_view\(/,
    );
});

test("derives ShaderMaterial views for unconditionally registered helper-read WeakMaps and 1-hop lookup wrappers", () => {
    const { cpp, manifest } = compileIrSource(
        `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    registerScene,
    startEngine,
    type Material,
    type ShaderMaterial,
} from "babylon-lite";

const vertexSamplers = new WeakMap<Material, readonly string[]>();
const geometryVertices = new WeakMap<Material, { source: string; samplerNames: readonly string[] }>();

function declareVertexSamplers(material: ShaderMaterial, names: readonly string[]): void {
    if (vertexSamplers.has(material)) throw new Error("duplicate");
    for (const name of names) {
        if (!material.samplerDecls.some((d) => d.name === name)) throw new Error("missing");
    }
    vertexSamplers.set(material, Object.freeze([...names]));
}

function readVertexSamplers(material: ShaderMaterial): readonly { name: string }[] {
    const names = vertexSamplers.get(material);
    return names ? material.samplerDecls.filter((d) => names.includes(d.name)) : material.samplerDecls;
}

function declareGeometryVertex(
    material: ShaderMaterial,
    geometry: { source: string; samplerNames: readonly string[] },
): void {
    if (geometryVertices.has(material)) throw new Error("duplicate");
    geometryVertices.set(material, Object.freeze({ ...geometry }));
}

function readGeometryVertex(
    material: ShaderMaterial,
): { source: string; samplerNames: readonly string[] } | undefined {
    return geometryVertices.get(material);
}

function makeFactoryMaterial(withGeometry: boolean): ShaderMaterial {
    const mat = createShaderMaterial({
        name: "masonry-like-surface",
        vertexSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOut {
  var out: VertexOut;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
  out.vWorldPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return textureSample(albedoTex, albedoTexSampler, input.vWorldPos.xy);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: ["albedoTex"],
    });
    declareVertexSamplers(mat, []);
    if (withGeometry) {
        declareGeometryVertex(mat, {
            source: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOut {
  var out: VertexOut;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * 0.5, 1.0);
  out.vWorldPos = input.position;
  return out;
}\`,
            samplerNames: [],
        });
    }
    return mat;
}

function deriveDepthView(source: ShaderMaterial): ShaderMaterial {
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    const geometry = readGeometryVertex(source);
    const keptSamplers = geometry
        ? source.samplerDecls.filter((d) => geometry.samplerNames.includes(d.name))
        : readVertexSamplers(source);
    const samplerDecls = [...keptSamplers, { name: "extraMaskTex" }];
    Object.defineProperties(view, {
        ...(geometry ? { vertexSource: { value: geometry.source, configurable: true } } : {}),
        fragmentSource: {
            value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return textureSampleLevel(extraMaskTex, extraMaskTexSampler, input.vWorldPos.xz, 0.0);
}\`,
            configurable: true,
        },
        samplerDecls: { value: samplerDecls, configurable: true },
    });
    return view;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const a = makeFactoryMaterial(Math.random() > 0.5);
    const va = deriveDepthView(a);
    void va;
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            fileName:
                "shader-material-view-unconditional-and-wrapper-weakmap.ts",
        },
    );
    // Both geometry-present and geometry-absent branches must derive (never skipped),
    // guarded on the 1-hop `geometry` wrapper local, with `albedoTex` pruned by the
    // unconditionally registered `vertexSamplers` WeakMap and `extraMaskTex` added.
    const deriveMatches =
        cpp.match(/bbl::derive_shader_material_view\(/g) ?? [];
    assert.equal(deriveMatches.length, 2);
    assert.match(cpp, /if \([^\n]*geometry[^\n]*== true\)/);
    assert.match(cpp, /else if \([^\n]*geometry[^\n]*== false\)/);
    const derivedPrograms = manifest.customShaderPrograms.slice(1);
    assert.equal(derivedPrograms.length, 2);
    for (const prog of derivedPrograms) {
        assert.deepEqual(prog.samplers, ["extraMaskTex"]);
    }
    assert.ok(
        derivedPrograms.some((prog) =>
            prog.vertexSource.includes("input.position * 0.5"),
        ),
        "geometry-present branch uses replacement geometry vertex shader",
    );
});

test("ShaderMaterial view derivation tracks unconditional WeakMap registration across case-split createShaderMaterial chains", () => {
    const { cpp, manifest } = compileIrSource(
        `import {
    createEngine,
    createMaterialView,
    createSceneContext,
    createShaderMaterial,
    registerScene,
    startEngine,
    type Material,
    type ShaderMaterial,
} from "babylon-lite";

const vertexSamplers = new WeakMap<Material, readonly string[]>();

function declareVertexSamplers(material: ShaderMaterial, names: readonly string[]): void {
    if (vertexSamplers.has(material)) throw new Error("duplicate");
    for (const name of names) {
        if (!material.samplerDecls.some((d) => d.name === name)) throw new Error("missing");
    }
    vertexSamplers.set(material, Object.freeze([...names]));
}

function readVertexSamplers(material: ShaderMaterial): readonly { name: string }[] {
    const names = vertexSamplers.get(material);
    return names ? material.samplerDecls.filter((d) => names.includes(d.name)) : material.samplerDecls;
}

function makeSplitSurface(opts: { tall: boolean }): ShaderMaterial {
    const scale = opts.tall ? "1.6" : "0.8";
    const mat = createShaderMaterial({
        name: "split-surface",
        vertexSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@vertex fn mainVertex(input: VertexInput) -> VertexOut {
  var out: VertexOut;
  out.position = shaderSystem.worldViewProjection * vec4<f32>(input.position * \${scale}, 1.0);
  out.vWorldPos = input.position;
  return out;
}\`,
        fragmentSource: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return textureSample(albedoTex, albedoTexSampler, input.vWorldPos.xy);
}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        samplers: ["albedoTex"],
    });
    declareVertexSamplers(mat, []);
    return mat;
}

function deriveDepthView(source: ShaderMaterial): ShaderMaterial {
    const view = createMaterialView(source, { features: 0 }) as ShaderMaterial;
    const samplerDecls = [...readVertexSamplers(source), { name: "extraMaskTex" }];
    Object.defineProperties(view, {
        fragmentSource: {
            value: \`struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) vWorldPos: vec3<f32> };
@fragment fn mainFragment(input: VertexOut) -> @location(0) vec4<f32> {
  return textureSampleLevel(extraMaskTex, extraMaskTexSampler, input.vWorldPos.xz, 0.0);
}\`,
            configurable: true,
        },
        samplerDecls: { value: samplerDecls, configurable: true },
    });
    return view;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const rows = JSON.parse('[{ "tall": true }, { "tall": false }]') as { tall: boolean }[];
    for (const row of rows) {
        const m = makeSplitSurface(row);
        const v = deriveDepthView(m);
        void v;
    }
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
void main();
`,
        {
            fileName:
                "shader-material-view-case-split-unconditional-weakmap.ts",
        },
    );
    // Two base case-split variants + two derived depth views (both with `albedoTex` pruned).
    assert.equal(manifest.customShaderPrograms.length, 4, cpp);
    const deriveMatches =
        cpp.match(/bbl::derive_shader_material_view\(/g) ?? [];
    assert.equal(deriveMatches.length, 2, cpp);
    const derivedPrograms = manifest.customShaderPrograms.slice(2);
    for (const prog of derivedPrograms) {
        assert.deepEqual(prog.samplers, ["extraMaskTex"]);
    }
});

function compilePick(body: string, publicDir?: string) {
    return compileIrSource(
        `import { createEngine, createSceneContext, createGpuPicker, pickAsync, type Mesh, type PickDiscardRule } from "babylon-lite";
const canvas = document.getElementById("c") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
const picker = createGpuPicker(scene);
const choose = Math.random() > 0.5;
${body}`,
        {
            fileName: "pick-options.ts",
            ...(publicDir
                ? {
                      ...hostUiOptions({
                          elements: [
                              { tag: "canvas", attributes: { id: "c" } },
                          ],
                      }),
                      publicDir,
                  }
                : {}),
        },
    );
}

test("pickAsync records both discard branches once and keeps storage callbacks live", () => {
    const { cpp, manifest } = compilePick(`
const mask = new Float32Array([0, 1]);
const rule: PickDiscardRule = {
    key: "coverage", wgsl: "predicate",
    storage: [{ name: "mask", type: "array<f32>", data: (mesh: Mesh) => mesh.pickable ? mask.subarray(1) : null }],
};
const other = { key: "offset", wgsl: "second", worldAdjustWgsl: "adjust" };
const hit = await pickAsync(picker, 0, 0, { discard: choose ? rule : other, ...(choose ? { debugLabel: "pick" } : {}) });
mask[1] = 0;
const next = await pickAsync(picker, 0, 0, { discard: rule });
console.log(hit.hit, next.hit);`);
    // The engine reads the callback from its boxed rule.
    assert.match(cpp, /if \(key == "data"\) return bbl::ir::box_native\(/);
    assert.doesNotMatch(cpp, /has no dynamic form/);
    assert.deepEqual(manifest.pickDiscardRules, [
        {
            key: "coverage",
            wgsl: "predicate",
            storage: [{ name: "mask", type: "array<f32>", vertex: false }],
        },
        {
            key: "offset",
            wgsl: "second",
            worldAdjustWgsl: "adjust",
            storage: [],
        },
    ]);
    assert.match(cpp, /typed_array_subarray\(/);
    assert.match(cpp, /gpu_pick_with_options/);
});

test("pickAsync composes partial records without running their storage callbacks", () => {
    const { manifest } = compilePick(`
interface Part {
    label: string;
    slots: { name: string; fetch: (mesh: Mesh) => Float32Array }[];
}
function part(label: string, fetch: (mesh: Mesh) => Float32Array): Part {
    return { label, slots: [{ name: label + "Buffer", fetch }] };
}
function build(parts: readonly Part[]): PickDiscardRule {
    const key = parts.map(p => p.label).join("_");
    const storage = parts.flatMap(p => p.slots).map((slot, i) => ({
        name: slot.name, type: "array<f32>", vertex: i > 0, data: (mesh: Mesh) => slot.fetch(mesh),
    }));
    return { key, wgsl: "shader " + key, storage };
}
function owner() {
    const item = part("one", () => { throw new Error("not at generation"); });
    return { item, get count() { throw new Error("unrelated getter"); } };
}
const shared = [owner().item];
const a = build(shared);
const b = build([...shared, part("two", () => new Float32Array([1]))]);
await pickAsync(picker, 0, 0, { discard: choose ? a : b });`);
    const first = { name: "oneBuffer", type: "array<f32>", vertex: false };
    assert.deepEqual(manifest.pickDiscardRules, [
        { key: "one", wgsl: "shader one", storage: [first] },
        {
            key: "one_two",
            wgsl: "shader one_two",
            storage: [
                first,
                { name: "twoBuffer", type: "array<f32>", vertex: true },
            ],
        },
    ]);
});

test("pickAsync resolves shared option spreads and callback-backed factories through aliases", () => {
    const { manifest } = compilePick(`
function make(data: (mesh: Mesh) => Float32Array) {
    return { key: "pulse", wgsl: "live", storage: [{ name: "values", type: "array<f32>", data }] };
}
const pulse = make(() => new Float32Array([1]));
const fallback = { key: "other", wgsl: "plain" };
const selected = choose ? pulse : fallback;
const alias = selected;
const common = { filter: (mesh: Mesh) => mesh.pickable !== false };
const opts = { ...common, discard: alias };
await pickAsync(picker, 0, 0, { ...opts, debugLabel: "test" });
common.filter = () => true;
await pickAsync(picker, 0, 0, common);`);
    assert.deepEqual(
        manifest.pickDiscardRules.map((rule) => rule.key),
        ["pulse", "other"],
    );
    assert.equal(manifest.pickDiscardRules[0]?.storage[0]?.name, "values");
    assert.throws(
        () =>
            compilePick(`
const rule = {key:"a",wgsl:"x"};
const alias = rule;
alias.key = "b";
await pickAsync(picker, 1, 2, {discard:rule});`),
        /mutated discard/,
    );
});

test("pickAsync follows only the last discard field, including spreads through locals", () => {
    const { manifest } = compilePick(`
const a = {discard: {key:"a",wgsl:"x"}};
const b = {discard: {key:"b",wgsl:"y"}};
const extra = {debugLabel:"test"};
await pickAsync(picker, 0, 0, {...a, ...b, ...extra, discard: undefined});
await pickAsync(picker, 0, 0, {...a, ...b});
await pickAsync(picker, 0, 0, {...b, ...(choose ? a : extra)});`);
    assert.deepEqual(
        manifest.pickDiscardRules.map((r) => r.key),
        ["b", "a"],
    );
});

test("pickAsync refuses indirect writes to a saved discard rule", () => {
    for (const write of [
        'const v = choose ? a : b; v.key = "new";',
        'const box = { rule:a }; box.rule.key = "new";',
        'const box = { rule:a }; const v=box.rule; v.key = "new";',
        'function mutate(r: {key:string}){r.key = "new"} mutate(a);',
        'const entries = [a]; entries[0].key = "new";',
        'for (const item of [a,b]) item.key = "new";',
        'Object.assign(a, {key:"new"});',
        'Object.defineProperty(a, "key", {value:"new"});',
        'Object.defineProperties(a, {key:{value:"new"}});',
        'const names = ["key"]; Object.defineProperty(a, names[0]!, {value:"new"});',
        'const v=Object.assign({}, {rule:a}); v.rule.key = "new";',
        'const list = [b]; list.push(a); list[1].key = "new";',
        'const holder={rule:b}; holder.rule=a; holder.rule.key = "new";',
        'function pass(v:typeof a){edit(v)} function edit(v:{key:string}){v.key="new"} pass(a);',
        'function edit(v:{rule:{key:string}}){v.rule.key="new"} edit({rule:a});',
        'function id(x:{key:string}){return x} id(a).key="new";',
    ])
        assert.throws(
            () =>
                compilePick(`
const a = {key:"a",wgsl:"x"};
const b = {key:"b",wgsl:"y"};
${write}
await pickAsync(picker, 0, 0, {discard:a});`),
            /mutated discard/,
        );
});

test("pickAsync keeps independent objects distinct across calls and overriding spreads", () => {
    const { manifest } = compilePick(`
type Rule={key:string,wgsl:string};
const a:Rule={key:"a",wgsl:"x"};
const b:Rule={key:"b",wgsl:"y"};
function id(v:Rule){return v}
const fromA=id(a);
const fromB=id(b);
fromB.key="other";
const holder={rule:a};
const copy={...holder,rule:b};
copy.rule.wgsl="changed";
console.log(fromA.key);
await pickAsync(picker,0,0,{discard:a});`);
    assert.deepEqual(
        manifest.pickDiscardRules.map((r) => r.key),
        ["a"],
    );
});

test("pickAsync checks projected builder arguments and storage layouts for indirect writes", () => {
    assert.throws(
        () =>
            compilePick(`
const input={label:"a"};
function change(v:{label:string}){v.label="b"}
function make(v:{label:string}){return {key:v.label,wgsl:"x"}}
change(input);
await pickAsync(picker,0,0,{discard:make(input)});`),
        /mutated discard/,
    );
    assert.throws(
        () =>
            compilePick(`
const slot = {name:"mask",type:"array<u32>",data:()=>new Uint32Array([1])};
const rule = {key:"a",wgsl:"x",storage:[slot]};
function rename(v:{name:string}){v.name="other"}
rename(rule.storage[0]);
await pickAsync(picker,0,0,{discard:rule});`),
        /mutated discard/,
    );
});

test("pickAsync leaves unused runtime fields out of partial factory argument bindings", () => {
    const { manifest } = compilePick(`
const clock={time:1};
function tick(c:typeof clock){c.time++}
tick(clock);
function factory(opts:{clock:typeof clock,read:()=>boolean}){
    return {part:{key:"one",wgsl:"x"},clock:opts.clock,get active(){return opts.read()}};
}
const owner=factory({clock,read:()=>choose});
function build(part:{key:string,wgsl:string}){return {key:part.key,wgsl:part.wgsl}}
await pickAsync(picker,0,0,{discard:build(owner.part)});`);
    assert.deepEqual(
        manifest.pickDiscardRules.map((r) => r.key),
        ["one"],
    );
});

test("pickAsync keeps mutable callbacks out of the static rule layout", () => {
    const { manifest } = compilePick(`
const slot={name:"mask",type:"array<u32>",data:()=>new Uint32Array([1])};
const rule = {key:"live",wgsl:"x",storage:[slot]};
const options = {discard:rule, filter:(m: Mesh)=>m.pickable !== false, debugLabel:"before"};
rule.storage[0].data = () => new Uint32Array([2]);
Object.assign(slot,{data:()=>new Uint32Array([3])});
options.filter = () => true;
options.debugLabel="after";
await pickAsync(picker, 0, 0, options);`);
    assert.deepEqual(
        manifest.pickDiscardRules.map((r) => r.key),
        ["live"],
    );
});

test("pickAsync refuses conflicting rule keys and runtime shader text", () => {
    assert.throws(
        () =>
            compilePick(`
const a = { key: "same", wgsl: "a" }, b = { key: "same", wgsl: "b" };
await pickAsync(picker, 1, 2, { discard: choose ? a : b });`),
        /share the key 'same'/,
    );
    assert.throws(
        () =>
            compilePick(`
await pickAsync(picker, 1, 2, { discard: { key: "a", wgsl: String(Math.random()) } });`),
        /pickAsync.*wgsl/,
    );
});

test("pickAsync reads shader constants through a packaged loader without erasing the fetch", () => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-pick-"));
    try {
        for (const scale of [3, 5]) {
            writeFileSync(
                join(directory, "settings.json"),
                JSON.stringify({ projection: { scale } }),
            );
            const { cpp, manifest } = compilePick(
                `
async function load(url: string) {
    const result = await fetch(url);
    return await result.json() as { projection: { scale: number } };
}
function build(parts: readonly { source: number }[]) {
    return { key: "shift", wgsl: parts.map(p => p.source).join("") };
}
const settings = await load("/settings.json");
const rule = build([{ source: settings.projection.scale }]);
await pickAsync(picker, 0, 0, { discard: rule });
canvas.dataset.ready = "true";`,
                directory,
            );
            assert.equal(manifest.pickDiscardRules[0]?.wgsl, String(scale));
            assert.match(cpp, /fetch_packaged/);
        }
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("pickAsync never substitutes runtime fields or getter results into a builder", () => {
    assert.throws(
        () =>
            compilePick(`
function build(opts: { source: string }) {
    try { return { key: "key", wgsl: opts.source }; }
    catch { return { key: "key", wgsl: "fallback" }; }
}
const rule = build({ source: String(Math.random()) });
await pickAsync(picker, 0, 0, { discard: rule });`),
        /runtime field/,
    );
    assert.throws(
        () =>
            compilePick(`
function build() {
    return { key: "key", get wgsl() { return "getter"; } };
}
await pickAsync(picker, 0, 0, { discard: build() });`),
        /pickAsync.*wgsl/,
    );
});

test("typed mesh.parent reads use mesh_parent_value and pickAsync forwards options", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createBox, createEngine, createGpuPicker, createSceneContext, pickAsync, registerScene, startEngine, type Mesh } from "babylon-lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const box: Mesh = createBox(engine, 1);
const preview: Mesh = createBox(engine, 1);
addToScene(scene, box);
addToScene(scene, preview);
await registerScene(scene);
await startEngine(engine);
const hasParent = Boolean(box.parent);
const picker = createGpuPicker(scene);
const ignored = Math.random() > 0.5 ? [{ mesh: preview }] : undefined;
const info = await pickAsync(picker, 100, 100, {
    filter: (mesh: Mesh) => mesh === box,
    ...(ignored ? { ignore: ignored } : {}),
});
console.log(hasParent, info.hit);
`,
        { fileName: "mesh-parent-and-pick-options.ts" },
    );
    assert.match(cpp, /bbl::ir::mesh_parent_value\(/);
    assert.match(cpp, /bbl::ir::gpu_pick_with_options\(/);
});

test("material:shader-declaration-lists populates vertex_source and fragment_source on ShaderMaterialMeta", (t) => {
    const { manifest } = compileIrSource(
        `import { createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine, type ShaderMaterial } from "babylon-lite";
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const mat: ShaderMaterial = createShaderMaterial({
    vertexSource: \`struct Out { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> Out {
    var o: Out;
    o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
    return o;
}\`,
    fragmentSource: \`@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }\`,
    attributes: ["position"],
    uniforms: ["worldViewProjection"],
    samplers: [],
});
await registerScene(scene);
await startEngine(engine);
console.log(mat.vertexSource.includes("@vertex fn mainVertex"), mat.fragmentSource.includes("@fragment fn mainFragment"));
`,
        { fileName: "shader-meta-sources.ts" },
    );
    const out = mkdtempSync(join(tmpdir(), "bblite-shader-meta-sources-"));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    emitUpstreamGenerated(out, manifest.features, {
        ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
        shaderPrograms: manifest.customShaderPrograms,
    });
    const planCpp = readFileSync(
        join(out, "upstream", "src", "renderer_plan.cpp"),
        "utf8",
    );
    const matCpp = readFileSync(
        join(out, "upstream", "src", "material_shader.cpp"),
        "utf8",
    );
    assert.match(planCpp, /shader_sources\[/);
    assert.match(planCpp, /@vertex fn mainVertex/);
    assert.match(planCpp, /@fragment fn mainFragment/);
    assert.match(matCpp, /meta->vertex_source\.assign\(vi\.vertex_source\)/);
    assert.match(
        matCpp,
        /meta->fragment_source\.assign\(vi\.fragment_source\)/,
    );
});

test("reads a material's own members off its record, and refuses a GPU texture's it does not hold", (t) => {
    const { cpp, manifest } = compileIrSource(
        `import { createEngine, createSceneContext, createShaderMaterial, createStandardMaterial, getFrameGraph, registerScene, setShaderUniform, startEngine, type ShaderMaterial } from "babylon-lite";
interface Slots { _uniformValues: Map<string, { value: Float32Array }>; _textureSlots: Map<string, unknown>; _uniformVersion: number; _resourceVersion: number; _uboVersion: number }
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const scene = createSceneContext(engine);
const mat: ShaderMaterial = createShaderMaterial({
    vertexSource: "struct Out { @builtin(position) position: vec4<f32> };\\n@vertex fn mainVertex(input: VertexInput) -> Out { var o: Out; o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0); return o; }",
    fragmentSource: "@fragment fn mainFragment() -> @location(0) vec4<f32> { return shaderUniforms.tint; }",
    attributes: ["position"],
    uniforms: ["worldViewProjection", { name: "tint", type: "vec4<f32>" }],
    samplers: [],
});
setShaderUniform(mat, "tint", [1, 0, 0, 1]);
const slots = mat as unknown as ShaderMaterial & Slots;
const standard = createStandardMaterial() as unknown as ShaderMaterial;
console.log(standard.needAlphaBlending, standard.depthWrite);
console.log(slots._uniformValues.size, slots._textureSlots.size, standard.uniformDecls === undefined);
console.log(slots._uniformVersion, slots._resourceVersion, slots._uboVersion);
await registerScene(scene);
console.log((getFrameGraph(scene) as unknown as { _tasks: unknown[] })._tasks.length);
await startEngine(engine);
`,
        { fileName: "material-member-reads.ts" },
    );
    // Each call with the line before it, which reads what its later parts may write.
    const lines = cpp.split("\n");
    const logs = lines.flatMap((line, index) =>
        line.includes("console_erased(") ? [`${lines[index - 1]}${line}`] : [],
    );
    assert.match(logs[0]!, /shader_material_alpha_blending\(/);
    assert.match(logs[0]!, /shader_material_depth_write\(/);
    assert.doesNotMatch(logs[0]!, /alpha_mode|shader_depth_write\b/);
    assert.match(logs[1]!, /shader_uniform_slots_value\(/);
    assert.match(logs[1]!, /shader_texture_slots_value\(/);
    assert.match(logs[1]!, /shader_uniform_decls_value\(/);
    assert.match(logs[2]!, /shader_uniform_version_value\(/);
    assert.match(logs[2]!, /shader_resource_version_value\(/);
    assert.match(logs[2]!, /material_ubo_version_value\(/);
    assert.match(cpp, /frame_graph_tasks_value\(/);
    assert.ok(manifest.features.includes("material:shader-slot-maps"));
    buildIrNative(
        t,
        "ir-engine-native/material-member-reads",
        cpp,
        manifest.features,
        {
            emit: {
                ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
                shaderPrograms: manifest.customShaderPrograms,
            },
        },
    );

    for (const [use, refused] of [
        [
            "console.log(gpu.label);",
            /The engine property label of a gpu-texture is not spelled yet/,
        ],
        [
            "const free = gpu.destroy; free();",
            /The engine property destroy of a gpu-texture is not spelled yet/,
        ],
        ["gpu.destroy = () => undefined;", /destroy/],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(
                    `import { createEngine, createRenderTexture2D, type Texture2D } from "babylon-lite";
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const texture: Texture2D = createRenderTexture2D(engine, 4, 4);
const gpu = texture.texture;
${use}
`,
                    { fileName: "gpu-texture-members.ts" },
                ),
            refused,
        );
});

test("scene.surface.canvas falls back to engine.ir_realm_canvas when surface_canvas is unset", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const scene = createSceneContext(engine);
await registerScene(scene);
await startEngine(engine);
const canvas = scene.surface.canvas;
console.log(Boolean(canvas));
`,
        { fileName: "scene-surface-canvas-fallback.ts" },
    );
    assert.match(
        cpp,
        /surface_canvas\.value_or\(.+engine->ir_realm_canvas\.value_or\(/,
    );
});

test("typedArray engine operand unwraps optional native typed arrays from array indexing", () => {
    const { cpp } = compileIrSource(
        COMPUTE_PROGRAM("samples").replace(
            'setComputeUniformVector(writer, "tint", new Float32Array([1, 0.5, 0.25, 1]));',
            'const raw = new Float32Array(8); const views = [new Float32Array(raw.buffer, 0, 4), new Float32Array(raw.buffer, 16, 4)]; const idx = Math.random() > 2 ? 1 : 0; setComputeUniformVector(writer, "tint", views[idx]!);',
        ),
        { fileName: "optional-native-typed-array-operand.ts" },
    );
    assert.match(cpp, /set_compute_uniform_vector\(.+native_element_present\(/);
});

test("settles packaged fetch arrayBuffer, audio creation, and void this.start() outside a window realm", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createAudioEngineAsync, createEngine, createSceneContext, createSoundSourceAsync, registerScene, startEngine, unlockAudioEngineAsync, type AudioEngine } from "babylon-lite";
class SoundHost {
    private engine: AudioEngine | null = null;
    private starting = false;
    resume(): void {
        if (this.engine) {
            void unlockAudioEngineAsync(this.engine);
            return;
        }
        if (this.starting) return;
        this.starting = true;
        void this.start();
    }
    private async start(): Promise<void> {
        const audio = await createAudioEngineAsync();
        const master = audio.audioContext.createGain();
        await createSoundSourceAsync(audio, master);
        this.engine = audio;
        await unlockAudioEngineAsync(audio);
    }
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const res = await fetch("/loader.js");
    if (!res.ok) throw new Error("missing " + res.status);
    const bytes = await res.arrayBuffer();
    const direct = await (await fetch("/loader.js")).arrayBuffer();
    console.log(bytes.byteLength + direct.byteLength);
    const host = new SoundHost();
    window.addEventListener("keydown", (e) => {
        if (e.code === "Space") e.preventDefault();
    });
    window.addEventListener("keydown", () => host.resume(), { once: true });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        {
            fileName: resolve(
                "corpus/babylon-lite/lab/lite/src/demos",
                "doom-non-realm-check.ts",
            ),
            publicDir: resolve("corpus/babylon-lite/lab/public"),
            siteUrl: "http://localhost/",
        },
    );
    assert.doesNotMatch(cpp, /run_window_application/);
    assert.doesNotMatch(cpp, /\bco_await\b/);
    assert.match(cpp, /bbl::ir::read_packaged_array_buffer\(bbl::asset_path\(/);
    assert.match(cpp, /bbl::ir::run_settled_promise<bbl::AudioEngineHandle>/);
    assert.match(
        cpp,
        /bbl::ir::run_settled_promise<std::shared_ptr<bbl::AudioInputSource>>/,
    );
    assert.ok(!manifest.features.includes("platform:workers"));
    assert.ok(!manifest.features.includes("platform:packaged-fetch"));
});

test("spreads native numeric tuples into engine vector .set and holds engine handle arrays natively", () => {
    const { cpp } = compileIrSource(
        `import {
    createBox,
    createEngine,
    createSceneContext,
    createSprite2DLayer,
    pickSprite2D,
    registerScene,
    resizeSharedMeshGeometry,
    startEngine,
} from "babylon-lite";
import type { Mesh, Sprite2DLayer } from "babylon-lite";

function makeQuat(angle: number): [number, number, number, number] {
    return [0, Math.sin(angle * 0.5), 0, Math.cos(angle * 0.5)];
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const m1 = createBox(engine, { size: 1 });
    const m2 = createBox(engine, { size: 2 });
    const q = makeQuat(0.5);
    m1.rotationQuaternion.set(...q);
    m2.rotationQuaternion.set(...q);
    const meshes: Mesh[] = [m1, m2];
    for (const mesh of meshes) mesh.position.y += 1;
    resizeSharedMeshGeometry(
        engine,
        meshes,
        new Float32Array(9),
        new Float32Array(9),
        new Uint32Array([0, 1, 2]),
    );
    const layers: Sprite2DLayer[] = [];
    layers.push(createSprite2DLayer(engine, { capacity: 16 }));
    const hit = pickSprite2D(layers, 10, 20);
    console.log(meshes.length, layers.length, hit !== null);
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "native-tuple-spread-and-handle-array.ts" },
    );
    assert.doesNotMatch(cpp, /bbl::ir::tuple_number\(/);
    assert.match(cpp, /bbl::js::Array<bbl::MeshHandle>/);
    assert.match(cpp, /bbl::js::Array<bbl::Sprite2DLayerHandle>/);
    assert.match(cpp, /bbl::ir::engine_handles<bbl::MeshHandle>\(/);
    assert.match(cpp, /bbl::ir::engine_handles<bbl::Sprite2DLayerHandle>\(/);
    assert.doesNotMatch(cpp, /bbl::ir::box_engine<bbl::MeshHandle>/);
});

test("keeps object literals and closures native across engine operations and DOM callbacks", () => {
    const { cpp } = compileIrSource(
        `import {
    createBox,
    createEngine,
    createPointLight,
    createSceneContext,
    onBeforeRender,
    registerScene,
    startEngine,
} from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const box = createBox(engine, { size: 2 });
    const pos = { x: Math.random(), y: 2, z: 3 };
    const light = createPointLight(pos, 1.5);
    const state = { ticks: 0, keys: 0 };
    onBeforeRender(engine, (dt: number) => {
        state.ticks += dt;
        box.position.y = state.ticks + light.intensity;
    });
    window.addEventListener("keydown", () => {
        state.keys += 1;
    });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`,
        { fileName: "native-engine-boundary-values.ts" },
    );
    assert.doesNotMatch(cpp, /bbl::ir::frame_callback\(/);
    assert.doesNotMatch(cpp, /bbl::ir::event_listener</);
    assert.doesNotMatch(cpp, /bbl::ir::Function\(/);
    assert.doesNotMatch(cpp, /bbl::ir::get\(/);
    assert.match(cpp, /bbl::js::next_callback_identity\(\)/);
    assert.match(cpp, /bbl::js::make_closure\(/);
});

test("holds the meshes a node's walk collects natively, as a list's, a set's and a map's keys", () => {
    const { cpp } = compileIrSource(
        `import { addToScene, startEngine, createEngine, createSceneContext, createBox, createTransformNode, registerScene, createArcRotateCamera } from "babylon-lite";
import type { Mesh, TransformNode } from "babylon-lite";
function collect(root: TransformNode, into: Mesh[] = []): Mesh[] {
    if ("_gpu" in (root as object)) into.push(root as unknown as Mesh);
    for (const child of root.children as TransformNode[]) collect(child, into);
    return into;
}
function worlds(root: TransformNode, into: Map<Mesh, Float32Array> = new Map<Mesh, Float32Array>()): Map<Mesh, Float32Array> {
    if ("_gpu" in (root as object)) into.set(root as unknown as Mesh, new Float32Array(16));
    for (const child of root.children as TransformNode[]) worlds(child, into);
    return into;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const root = createTransformNode("root");
    const bodies: Mesh[] = [];
    for (let i = 0; i < canvas.width % 7; i++) { const box = createBox(engine); addToScene(scene, box); bodies.push(box); }
    const casters: Mesh[] = [];
    for (let i = 0; i < bodies.length; i++) casters.push(bodies[i]!);
    casters.push(...collect(root));
    const map = worlds(root);
    for (const mesh of new Set([...bodies, ...casters])) if (!map.has(mesh)) mesh.visible = false;
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "mesh-lists.ts" },
    );
    // A node asserted to be a mesh is checked to be one where it is kept.
    assert.match(
        cpp,
        /native_push\(\w+_into, bbl::ir::unbox_engine<bbl::MeshHandle>\(/,
    );
    assert.match(
        cpp,
        /bbl::js::Map<bbl::MeshHandle, bbl::js::TypedArray<float>> \w+_map = /,
    );
    assert.match(cpp, /bbl::js::Array<bbl::MeshHandle> \w+_casters = /);
    assert.match(cpp, /bbl::js::Set<bbl::MeshHandle>\(/);
});

test("follows an engine helper given as a list's callback, as it does a call of it", () => {
    const { cpp, manifest } = compileIrSource(
        `import { createArcRotateCamera, createBox, createEngine, createSceneContext, addToScene, registerScene, startEngine } from "babylon-lite";
import type { SceneContext } from "babylon-lite";
interface Row { x: number; y: number }
function plain(scene: SceneContext): void {
    scene.imageProcessing.toneMappingEnabled = false;
}
async function rows(url: string, key: string): Promise<Row[]> {
    const tables = (await (await fetch(url)).json()) as Record<string, Row[]>;
    return tables[key]!;
}
function asset(path: string, module: string): string {
    const url = new URL(path, module);
    url.pathname = url.pathname.replace("/lab/", "/");
    return url.href;
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scenes = [createSceneContext(engine), createSceneContext(engine)];
    scenes.map(plain);
    for (const row of await rows(asset("./package.json", import.meta.url), "walls")) {
        const box = createBox(engine, row.x);
        addToScene(scenes[0]!, box);
    }
    scenes[0]!.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    await registerScene(scenes[0]!);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
        { fileName: "callback-helpers.ts" },
    );
    // The file its one call names, though a copy of the helper reads by its key.
    assert.match(cpp, /PackagedFetchEntry\{"\/package\.json"/);
    assert.equal(manifest.mutableToneMappingEnabled, true);
});

test("makes the engine's atlas of one the program holds as an object of its own", () => {
    const { cpp } = compileIrSource(
        `import { createEngine, createSolidTexture2D, createSprite2DLayer, createSpriteRenderer, registerSpriteRenderer, startEngine } from "babylon-lite";
import type { EngineContext, SpriteAtlas } from "babylon-lite";
interface Sheet { atlas: SpriteAtlas; names: string[] }
function sheet(engine: EngineContext, names: string[]): Sheet {
    const atlas: SpriteAtlas = {
        texture: createSolidTexture2D(engine, 1, 1, 1),
        textureSizePx: [1, 1],
        frames: names.map((_, at) => ({ uvMin: [0, 0], uvMax: [1, 1], sourceSizePx: [1 + at, 1], pivot: [0.5, 0.5] })),
        premultipliedAlpha: false,
    };
    return { atlas, names };
}
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const { atlas, names } = sheet(engine, ["a", "b"]);
    const layer = createSprite2DLayer(atlas, { capacity: names.length });
    registerSpriteRenderer(createSpriteRenderer(engine, { layers: [layer] }));
    await startEngine(engine);
}
main().catch(console.error);
`,
        { fileName: "data-atlas.ts" },
    );
    assert.match(cpp, /bbl::js::Ref<native_\d+> \w+_atlas = /);
    assert.match(cpp, /sprite_atlas_of\([^;]*box_native\(/);
});

test("refuses a property the native runtime cannot answer with the reason its row states", () => {
    for (const [body, imports, reason] of [
        [
            "const box = createBox(engine);\n    addToScene(scene, box);\n    document.title = String(box.worldMatrixVersion);",
            ["createBox", "addToScene"],
            /Mesh\.worldMatrixVersion counts the pin's world-matrix invalidations/,
        ],
        [
            "document.title = String(engine._device.queue);",
            [],
            /A GPU device's queue is supported only as the receiver of writeBuffer and writeTexture\./,
        ],
        [
            'canvas.addEventListener("touchstart", (event) => {\n        document.title = String(event.touches[0]!.radiusX);\n    });',
            [],
            /SDL finger events report no contact geometry or stylus state, so Touch\.radiusX is not lowered\./,
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(engineProgram(body, { imports }), {
                    fileName: "refused-property.ts",
                }),
            reason,
        );
});

test("getContainerMeshes walks the entities of any container the program makes", () => {
    const walked = (body: string): string =>
        compileIrSource(
            engineProgram(
                `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const first = createBox(engine, 1);
    const second = createBox(engine, 2);
    addToScene(scene, first);
    addToScene(scene, second);
${body}`,
                {
                    imports: [
                        "addToScene",
                        "createArcRotateCamera",
                        "createBox",
                        "getContainerMeshes",
                        "type AssetContainer",
                    ],
                },
            ),
            { fileName: "program-container.ts" },
        ).cpp.match(/bbl::container_meshes\([^;]*;/)?.[0] ?? "";
    // A literal of nothing else is its list, no object made.
    assert.doesNotMatch(
        walked(
            "for (const mesh of getContainerMeshes({ entities: [first, second] })) mesh.visible = false;",
        ),
        /native_/,
    );
    for (const container of [
        "{ entities: [first, second], animationGroups: [] }",
        "stored",
        "annotated",
        "make()",
    ])
        assert.match(
            walked(`    const stored = { entities: [first] };
    stored.entities.push(second);
    const annotated: AssetContainer = { entities: [first, second] };
    const make = () => ({ entities: [first, second] });
    for (const mesh of getContainerMeshes(${container})) mesh.visible = false;`),
            /->f0_entities/,
            container,
        );
});

/** A program over two boxes and `body`, which may make and load containers. */
const containerProgram = (helpers: string, body: string) =>
    compileIrSource(
        `${helpers}
${engineProgram(
    `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    const first = createBox(engine, 1);
    const second = createBox(engine, 2);
    ${body}`,
    {
        imports: [
            "addToScene",
            "createArcRotateCamera",
            "createBox",
            "createHemisphericLight",
            "createPbrMaterial",
            "createPointLight",
            "createStandardMaterial",
            "getContainerMeshes",
            "loadGltf",
            "onBeforeRender",
            "removeFromScene",
            "type AssetContainer",
            "type Mesh",
            "type PointLight",
            "type SceneContext",
        ],
    },
)}`,
        { fileName: "program-container.ts" },
    );

test("a glTF loaded past materials a loop or a function makes names its composed materials, not the next handles", () => {
    const make =
        "const box = createBox(engine, 1); box.material = createStandardMaterial(); addToScene(scene, box);";
    const loop = `for (let index = 0; index < 8; index++) { ${make} }`;
    const called = `const post = () => { ${make} }; post(); post();`;
    const load =
        'addToScene(scene, await loadGltf(engine, "https://playground.babylonjs.com/scenes/BoomBox.glb"));';
    const one =
        "first.material = createStandardMaterial(); addToScene(scene, first);";
    const profiled = (body: string) =>
        containerProgram("", body).manifest.profiledGltfLoads;
    assert.equal(profiled(`${loop} ${load}`), true);
    assert.equal(profiled(`${called} ${load}`), true);
    assert.equal(profiled(loop), undefined);
    assert.equal(profiled(`${one} ${load}`), undefined);
});

test("a container the program makes with no entity is its own object", () => {
    for (const body of [
        "const own: AssetContainer = { entities: [] }; addToScene(scene, own); removeFromScene(scene, own);",
        "addToScene(scene, { entities: [], clearColor: { r: 1, g: 0, b: 0, a: 1 } });",
    ])
        assert.match(
            containerProgram("", body).cpp,
            /add_to_scene\([^;]*bbl::ir::Container\(/,
            body,
        );
});

test("a container the program makes is taken where an AssetContainer is", () => {
    const hide =
        "function hide(container: AssetContainer): void { for (const mesh of getContainerMeshes(container)) mesh.visible = false; }";
    const own =
        "const own: AssetContainer = { entities: [first] }; own.entities.push(second);";
    // An engine operation is given the object itself.
    const taken = /bbl::ir::Container\(bbl::ir::box_native\(/;
    for (const [helpers, body, spelled] of [
        [hide, "hide({ entities: [first, second] });", taken],
        [hide, `${own} hide(own);`, taken],
        [
            "function count(container: AssetContainer): number { return container.entities.length; }",
            "console.log(count({ entities: [first, second] }));",
            /->f0_entities/,
        ],
        [
            "function add(scene: SceneContext, container: AssetContainer): void { addToScene(scene, container); }",
            "add(scene, { entities: [first, second] });",
            taken,
        ],
        [
            "function remove(scene: SceneContext, container: AssetContainer): void { removeFromScene(scene, container); }",
            `${own} addToScene(scene, own); remove(scene, own); removeFromScene(scene, own);`,
            /remove_from_scene\([^;]*bbl::ir::Container\(/,
        ],
        ["", "addToScene(scene, { entities: [first, second] });", taken],
        ["", `${own} addToScene(scene, own);`, taken],
        [
            "",
            "const own = { entities: [first] }; own.entities.push(second); addToScene(scene, own);",
            taken,
        ],
        [
            hide,
            "hide({ entities: [first, second] }); hide(await loadGltf(engine, 'https://playground.babylonjs.com/scenes/BoomBox.glb'));",
            /asset_container_meshes/,
        ],
        [
            `interface Held { container: AssetContainer }
function hide(held: Held): void { for (const mesh of getContainerMeshes(held.container)) mesh.visible = false; }`,
            "hide({ container: { entities: [first, second] } });",
            taken,
        ],
        [
            "function make(a: Mesh): AssetContainer { return { entities: [a], animationGroups: [] }; }",
            "for (const mesh of getContainerMeshes(make(first))) mesh.visible = false;",
            /container_meshes/,
        ],
        [
            "class Own { constructor(readonly entities: Mesh[]) {} }",
            "const own: AssetContainer = new Own([first]); addToScene(scene, own);",
            taken,
        ],
        // Its properties are the object's, whatever type names it.
        [
            "",
            `${own} for (const entity of own.entities) console.log(entity.name); console.log(own.animationGroups?.length ?? 0);`,
            /l\d+_own[^;]*->f0_entities/,
        ],
    ] as const)
        assert.match(containerProgram(helpers, body).cpp, spelled, body);
});

test("a place that may hold a container the program makes holds its object", () => {
    const load =
        "const loaded = await loadGltf(engine, 'https://playground.babylonjs.com/scenes/BoomBox.glb');";
    const hide =
        "for (const mesh of getContainerMeshes(container)) mesh.visible = false;";
    for (const [helpers, body] of [
        [
            "function pick(own: AssetContainer, other: AssetContainer): AssetContainer { return Math.random() > 0.5 ? own : other; }",
            `${load} const container = pick({ entities: [first] }, loaded); ${hide}`,
        ],
        [
            "const kept: AssetContainer[] = [];",
            `${load} kept.push({ entities: [first] }); kept.push(loaded); for (const container of kept) ${hide}`,
        ],
        [
            "const kept: WeakRef<AssetContainer>[] = [];",
            `kept.push(new WeakRef<AssetContainer>({ entities: [first] })); const container = kept[0]!.deref(); if (container) ${hide}`,
        ],
    ] as const) {
        const { cpp } = containerProgram(helpers, body);
        assert.match(cpp, /asset_container_meshes\([^;]*bbl::ir::Container\(/);
        assert.doesNotMatch(cpp, /unbox\w*<bbl::AssetHandle>/);
    }
});

test("a container the program makes gives a scene lights the run knows where it may hold one", () => {
    for (const [held, own, dynamic] of [
        ["Mesh", "{ entities: [first] }", false],
        ["Mesh | PointLight", "{ entities: [first, lamp] }", true],
        ["Mesh | PointLight", "{ entities: listed }", true],
        [
            "Mesh | PointLight",
            "{ entities: [first] as (Mesh | PointLight)[] }",
            true,
        ],
    ] as const)
        assert.equal(
            containerProgram(
                "function put(scene: SceneContext, container: AssetContainer): void { addToScene(scene, container); }",
                `const lamp = createPointLight([0, 1, 0], 1); addToScene(scene, lamp);
    const listed: (${held})[] = [first];
    canvas.addEventListener("click", () => { const own = ${own}; ${dynamic ? "own.entities.push(lamp); " : ""}put(scene, own); });
    console.log(listed.length);`,
            ).manifest.dynamicSceneLights,
            dynamic,
            own,
        );
});

test("a color several materials take keeps its channels beside a glTF whose animations write the materials it loads", () => {
    const color = "[number, number, number, number]";
    const compiled = (body: string): string =>
        containerProgram(
            "",
            `addToScene(scene, await loadGltf(engine, "https://playground.babylonjs.com/scenes/BoomBox.glb"));
    const black = performance.now() > 1;
    ${body}`,
        ).cpp;
    const both =
        "first.material = createPbrMaterial({ baseColorFactor: color }); second.material = createPbrMaterial({ baseColorFactor: color, metallicFactor: 0 });";
    assert.equal(
        compiled(
            `const color: ${color} = [0.125, 0.25, 0.5, 1]; ${both}`,
        ).split("bbl::Color4{0.125f, 0.25f, 0.5f, 1.0f}").length - 1,
        2,
    );
    assert.match(
        compiled(
            `const color: ${color} = black ? [0.125, 0.25, 0.5, 1] : [1, 1, 1, 1]; ${both}`,
        ),
        /static_cast<float>\(pbr_props_1_baseColorFactor_3\)/,
    );
    // A store of the program to the color itself is not the engine's.
    assert.throws(
        () =>
            compiled(
                `const color: ${color} = [0.125, 0.25, 0.5, 1]; const other = [color]; other[0]![0] = black ? 1 : 0; ${both}`,
            ),
        /baseColorFactor is an array literal of four channels here/,
    );
});

test("a container the program makes joins and leaves a scene wherever the run does it", () => {
    const put =
        "function put(scene: SceneContext, container: AssetContainer): void { addToScene(scene, container); removeFromScene(scene, container); }";
    for (const [helpers, body] of [
        [
            "",
            "for (let index = 0; index < 9; index++) addToScene(scene, { entities: [first] });",
        ],
        [
            put,
            "canvas.addEventListener('click', () => put(scene, { entities: [first] }));",
        ],
        [
            "",
            "onBeforeRender(scene, () => { const own = { entities: [first] }; addToScene(scene, own); removeFromScene(scene, own); });",
        ],
        [
            "let last: AssetContainer | undefined;",
            "last = { entities: [first] }; addToScene(scene, last); canvas.addEventListener('click', () => { if (last) removeFromScene(scene, last); last = undefined; });",
        ],
        // Beside a loaded one, by what a function of the program returns.
        [
            "function make(mesh: Mesh): AssetContainer { return { entities: [mesh] }; }",
            `addToScene(scene, await loadGltf(engine, 'https://playground.babylonjs.com/scenes/BoomBox.glb'));
             canvas.addEventListener('click', () => { const own = make(first); addToScene(scene, own); });`,
        ],
    ] as const)
        assert.match(
            containerProgram(helpers, body).cpp,
            /_scene\([^;]*bbl::ir::Container\(/,
            body,
        );
});

test("the lights of a container the program makes join its scene's", () => {
    const light = "const light = createHemisphericLight([0, 1, 0]);";
    const point = "const point = createPointLight([0, 1, 0]);";
    const lights = (helpers: string, body: string) => {
        const { sceneLightKinds, dynamicSceneLights } = containerProgram(
            helpers,
            body,
        ).manifest;
        return [sceneLightKinds, dynamicSceneLights];
    };
    // Those run order knows, in their order.
    assert.deepEqual(
        lights(
            "",
            `${light} ${point} addToScene(scene, { entities: [first, light, point] });`,
        ),
        [["hemispheric", "point"], false],
    );
    assert.deepEqual(
        lights(
            "",
            `${light} ${point} const own: AssetContainer = { entities: [light, first] };
             addToScene(scene, point); addToScene(scene, own); removeFromScene(scene, own);`,
        ),
        [["point"], false],
    );
    // Those only the run knows.
    for (const [helpers, body] of [
        [
            "",
            `${light} const own: AssetContainer = { entities: [first] }; own.entities.push(light); addToScene(scene, own);`,
        ],
        [
            "",
            `${light} canvas.addEventListener('click', () => addToScene(scene, { entities: [light] }));`,
        ],
        [
            "function put(scene: SceneContext, container: AssetContainer): void { addToScene(scene, container); }",
            `${light} for (const entity of [first, light]) put(scene, { entities: [entity] });`,
        ],
    ] as const)
        assert.equal(lights(helpers, body)[1], true, body);
    // A program without lights composes none.
    assert.deepEqual(
        lights(
            "",
            "canvas.addEventListener('click', () => addToScene(scene, { entities: [first] }));",
        ),
        [[], false],
    );
});

test("a program's own thin-instance upload is ordinary code: the pool's fields and the device queue's writeBuffer", () => {
    const program = (body: string) =>
        `import { addToScene, createBox, createEngine, createSceneContext, registerScene, setThinInstances, startEngine, type Mesh } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    const device = (engine as unknown as { _device: GPUDevice })._device;
    const mesh = createBox(engine, 1);
    const matrices = new Float32Array(32);
    setThinInstances(mesh, matrices, 2);
    addToScene(scene, mesh);
    ${body}
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(
        program(`function upload(target: Mesh, from: Float32Array, count: number, first = 0): void {
        const pool = target.thinInstances!;
        const bytes = 64 * count;
        if (pool._gpuBuffer) {
            device.queue.writeBuffer(pool._gpuBuffer, first * 64, from.buffer, from.byteOffset, bytes);
            return;
        }
        pool._version++;
        pool._dirtyMin = first;
        pool._dirtyMax = first + count;
    }
    upload(mesh, matrices, 2);`),
        { fileName: "thin-upload.ts" },
    );
    assert.match(
        cpp,
        /bbl::write_gpu_buffer\([^;]*unbox_engine<bbl::GpuHandle>\(bbl::ir::get\([^;]*"_gpuBuffer"[^;]*_bytes\}\);/,
    );
    for (const field of ["_version", "_dirtyMin", "_dirtyMax"])
        assert.match(cpp, new RegExp(`bbl::ir::set\\(\\w+, "${field}"`));
    assert.ok(manifest.features.includes("mesh:thin-instances-dynamic"));
    assert.throws(
        () =>
            compileIrSource(
                program(
                    "device.queue.writeBuffer(mesh.thinInstances!._gpuBuffer!, 0, matrices);",
                ),
                { fileName: "thin-upload-view.ts" },
            ),
        /GPUQueue\.writeBuffer takes a buffer of the program's engine, its offset, an ArrayBuffer/,
    );
});

test("a render target's textures and size are published for a read whose type does not name it", () => {
    const source = (read: string) =>
        `import { createEngine, createRenderTarget, createSceneContext, onBeforeRender, registerScene, startEngine } from "babylon-lite";
interface BuiltTarget { _depthTexture: unknown; _width: number; }
const held: unknown[] = [];
let total = 0;
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    held.push(createRenderTarget({ lbl: "aux", format: "rgba8unorm", samples: 1, size: engine }));
    onBeforeRender(scene, () => {
        ${read}
    });
    await registerScene(scene);
    await startEngine(engine);
}
void main();
`;
    const features = (read: string): readonly string[] =>
        compileIrSource(source(read), { fileName: "held-render-target.ts" })
            .manifest.features;
    const published = "frame-graph:color-texture-identity";
    assert.ok(
        features(
            "for (const each of held) total += (each as BuiltTarget)._width; console.log(total);",
        ).includes(published),
    );
    assert.ok(
        !features("total += held.length; console.log(total);").includes(
            published,
        ),
    );
});

test("records each material a record's field may hold for the mesh reading it, however the program writes the field", () => {
    const meshes = (written: string): string => {
        const { manifest } = compileIrSource(
            `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
interface Held { material: NonNullable<Mesh["material"]> }
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const standard = createStandardMaterial();
const pbr = createPbrMaterial({});
const sphere = createSphere(engine, { diameter: 1 });
const held: Held = { material: standard };
${written}
sphere.material = held.material;
addToScene(scene, sphere);
await registerScene(scene);
await startEngine(engine);
`,
            { fileName: "record-material-written.ts" },
        );
        assert.equal(manifest.sceneMeshes[0]?.standardMaterial, true);
        return manifest.scenePbrMaterials
            .map((material) => material.sceneMeshIndices?.join())
            .join(";");
    };
    assert.equal(meshes("sphere.name = 'ball';"), "");
    for (const written of [
        "held.material = pbr;",
        "const other = held; other.material = pbr;",
        "const give = (to: Held): void => { to.material = pbr; }; give(held);",
        "Object.assign(held, { material: pbr });",
        'Object.defineProperty(held, "material", { value: pbr });',
    ])
        assert.equal(meshes(written), "0", written);
});

test("reads fields the program stores from one another once each", () => {
    const program = (fields: number, store: (field: number) => string) => {
        const names = Array.from({ length: fields }, (_, index) => index);
        const started = performance.now();
        const { manifest } = compileIrSource(
            `import { addToScene, createArcRotateCamera, createEngine, createPbrMaterial, createSceneContext, createSphere, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
import type { Mesh } from "babylon-lite";
type Material = NonNullable<Mesh["material"]>;
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const standard = createStandardMaterial();
const pbr = createPbrMaterial({});
const sphere = createSphere(engine, { diameter: 1 });
${names.map((each) => `const r${each}: { f${each}: Material } = { f${each}: standard };`).join("\n")}
const mix = (): void => {
${names.map(store).join("\n")}
};
mix();
sphere.material = r0.f0;
addToScene(scene, sphere);
await registerScene(scene);
await startEngine(engine);
`,
            { fileName: "fields-stored-from-one-another.ts" },
        );
        const seconds = (performance.now() - started) / 1000;
        assert.ok(seconds < 10, `${fields} fields took ${seconds} s.`);
        assert.equal(manifest.sceneMeshes[0]?.standardMaterial, true);
        return manifest.scenePbrMaterials
            .map((material) => material.sceneMeshIndices?.join())
            .join(";");
    };
    // Each field stored twice from the next one: 2^30 paths to the last.
    const twice =
        (last: string) =>
        (field: number): string => {
            const next = field === 29 ? last : `r${field + 1}.f${field + 1}`;
            return `r${field}.f${field} = ${next}; r${field}.f${field} = ${next};`;
        };
    assert.equal(program(30, twice("standard")), "");
    assert.equal(program(30, twice("pbr")), "0");
    // Each stored from every other one: as many paths as their orders.
    const all =
        (also: string) =>
        (field: number): string =>
            Array.from({ length: 12 }, (_, other) => other)
                .filter((other) => other !== field)
                .map((other) => `r${field}.f${field} = r${other}.f${other};`)
                .join(" ") + (field === 11 ? also : "");
    assert.equal(program(12, all("")), "");
    assert.equal(program(12, all(" r11.f11 = pbr;")), "0");
    // Two stored from each other.
    const cycle =
        (also: string) =>
        (field: number): string =>
            `r${field}.f${field} = r${1 - field}.f${1 - field};${field ? also : ""}`;
    assert.equal(program(2, cycle("")), "");
    assert.equal(program(2, cycle(" r1.f1 = pbr;")), "0");
});

test("records a mesh's material given by Object.assign as its store does", () => {
    const records = (made: string, given: string): string => {
        const { manifest } = compileIrSource(
            `import { addToScene, createArcRotateCamera, createBox, createEngine, createPbrMaterial, createSceneContext, createShaderMaterial, createStandardMaterial, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 8, { x: 0, y: 0, z: 0 });
    const box = createBox(engine, 1);
    const material = ${made};
    ${given}
    addToScene(scene, box);
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`,
            { fileName: "assigned-material.ts" },
        );
        return JSON.stringify([
            manifest.features,
            manifest.sceneMeshes,
            manifest.scenePbrMaterials,
        ]);
    };
    const later = (store: string): string =>
        `canvas.addEventListener("click", () => { ${store} });`;
    const stored = "box.material = material;";
    const assigned = "Object.assign(box, { material });";
    for (const made of [
        "createPbrMaterial({ metallicFactor: 1, alpha: 0.5 })",
        "createStandardMaterial()",
        'createShaderMaterial({ name: "flat", vertexSource: "@vertex fn mainVertex(@location(0) position: vec3f) -> @builtin(position) vec4f { return vec4f(position, 1.0); }", fragmentSource: "@fragment fn mainFragment() -> @location(0) vec4f { return vec4f(1.0); }", attributes: ["position"], uniforms: [] })',
    ]) {
        assert.equal(records(made, assigned), records(made, stored), made);
        assert.equal(
            records(made, later(assigned)),
            records(made, later(stored)),
            made,
        );
    }
});
