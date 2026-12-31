import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { LoweringContext } from "../src/lowering/context.js";
import { EffectLowerer } from "../src/lowering/effect-lowerer.js";
import { lowerFrameGraphTaskBuild } from "../src/lowering/frame-graph-task-build.js";
import { GeometryOutputLowerer } from "../src/lowering/geometry-output-lowerer.js";
import { RenderTargetLowerer } from "../src/lowering/render-target-lowerer.js";
import { lowerSceneDisposalCallbacks } from "../src/lowering/scene-disposal.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { pinnedEffectVariantsHeader } from "../src/pinned-effect-cpp.js";
import { DEFAULT_UPSTREAM_EMIT_OPTIONS } from "../src/upstream-lower.js";
import {
    buildIrNative,
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";
import { nativeUnitSource } from "./unit-native-sources.js";

/** A program with an effect task `effectTask`, a render task `renderTask` and a copy task `copyTask`, then `body`. */
function taskProgram(body: string) {
    return compileIrSource(
        `
import { addTask, createCopyToTextureTask, createEffectRenderTask, createEffectWrapper, createEngine, createRenderTarget, createRenderTask, createSceneContext, registerScene, startEngine, type Task } from "@babylonjs/lite";
const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
const scene = createSceneContext(engine, { defaultRenderTask: false });
const target = createRenderTarget({ lbl: "output", format: "rgba8unorm", samples: 1, size: { width: 4, height: 4 } });
const copied = createRenderTarget({ lbl: "copied", format: "rgba8unorm", samples: 1, size: { width: 4, height: 4 } });
const effect = createEffectWrapper(engine, { name: "flat", fragmentWGSL: "@fragment fn effectFragment()->@location(0) vec4<f32>{return vec4<f32>(1.0);}" });
const effectTask = createEffectRenderTask({ name: "flat", effect, target }, engine, scene);
const renderTask = createRenderTask({ name: "scene", rt: target, clr: true }, engine, scene);
const copyTask = createCopyToTextureTask({ name: "copy", sourceTexture: target, targetTexture: copied }, engine, scene);
${body}
addTask(scene, effectTask);
addTask(scene, renderTask);
addTask(scene, copyTask);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "task-methods.ts" },
    );
}

test("an effect task's record and dispose are the task's own, a render task's dispose releases it", (t) => {
    const { cpp, manifest } = taskProgram(`
function wrap(task: Task): void {
    const record = task.record.bind(task);
    task.record = () => { record(); };
    const dispose = task.dispose;
    task.dispose = () => { dispose(); };
}
wrap(effectTask);
effectTask.record();
effectTask.dispose();
renderTask.dispose();`);
    for (const each of [
        /bbl::ir::callback_value\(bbl::effect_task_method\([^;]*, false\)\)/,
        /bbl::ir::callback_value\(bbl::effect_task_method\([^;]*, true\)\)/,
        /bbl::set_effect_task_method\([^;]*, false, /,
        /bbl::set_effect_task_method\([^;]*, true, /,
        /bbl::effect_task_method\([^;]*, false\)\(\);/,
        /bbl::effect_task_method\([^;]*, true\)\(\);/,
        /bbl::dispose_render_task\(/,
    ])
        assert.match(cpp, each);
    for (const feature of [
        "frame-graph:task-method-slots",
        "frame-graph:disposal",
        "frame-graph:task-disposal",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    buildIrNative(t, "ir-engine-native/task-methods", cpp, manifest.features, {
        emit: {
            ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
            effects: manifest.effects,
        },
    });
});

test("the record and dispose of a task without native ones refuse", () => {
    for (const use of [
        "const dispose = renderTask.dispose; dispose();",
        "renderTask.record();",
        "copyTask.dispose();",
        "copyTask.dispose = () => undefined;",
    ])
        assert.throws(
            () => taskProgram(use),
            /A frame task's record and dispose are an effect render task's here/,
            use,
        );
});

test("an effect task's replaced record runs at each build and every task releases its targets with the scene", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native compiler unavailable");
        return;
    }
    const context = new LoweringContext();
    const factory = new EffectLowerer(context).lowerFactory({
        taskMethodSlots: true,
    }).source;
    const scene = new SceneLowerer(context).lowerCore({
        taskMethodSlots: true,
        frameGraphDisposal: true,
        effectTasks: true,
        renderTasks: true,
        liveTaskAdd: true,
    }).source;
    const geometry = new GeometryOutputLowerer(context).lowerTaskRecords()
        .source;
    const variants = pinnedEffectVariantsHeader("fixture", [
        { family: "effect", name: "flat", fragment: "", bindings: [] },
        {
            family: "effect",
            name: "sample",
            fragment: "",
            bindings: [
                {
                    name: "input",
                    binding: 0,
                    kind: "texture",
                    uniformBytes: 0,
                    texture: -1,
                },
            ],
        },
    ]);
    const directory = resolve("artifacts/effect-task-methods");
    mkdirSync(join(directory, "include/bblite/upstream"), { recursive: true });
    writeFileSync(
        join(directory, "include/bblite/upstream/effect_variants.hpp"),
        variants.header,
    );
    runGeneratedProgram(
        tools,
        "effect-task-methods",
        `
#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/upstream/effect_variants.hpp>
#include <cassert>
${variants.definitions}
${factory}
${new RenderTargetLowerer(context, { disposal: true }).lower().source}
namespace bbl {
${[
    "FrameTaskRecord& task_record(",
    "void add_task(Scene&",
    "void add_task_at_start(Scene&",
    "TaskHandle create_render_task(",
    "TaskHandle create_copy_to_texture_task(",
]
    .map((signature) => cppFunction(geometry, signature))
    .join("\n")}
${[
    "void require_scene_engine(",
    "void dispose_frame_task(",
    "Scene create_scene_context(Engine&",
    "void add_live_task(",
    "void unregister_scene(",
    "void erase_mesh_material_scene(",
    "bool unregister_mesh_material_scene(",
    "void retire_scene_shadow_states(",
]
    .map((signature) => cppFunction(scene, signature))
    .join("\n")}
${lowerSceneDisposalCallbacks(context)}
${cppFunction(nativeUnitSource("detail/render_task_disposal_impl.inl"), "void dispose_render_task(")}
${cppFunction(nativeUnitSource("detail/frame_task_disposal_impl.inl"), "void dispose_frame_task_targets(")}
${cppFunction(scene, "void dispose_scene(")}
${lowerFrameGraphTaskBuild(context, "(void)scene; (void)task;", { effect: true }, true)}
Engine create_engine(EngineOptions options) { Engine engine; engine.options = options; return engine; }
}
int main() {
    bbl::Engine engine;
    auto scene = bbl::create_scene_context(engine);
    const auto effect = bbl::create_effect_wrapper(engine, 1u);
    const auto target = bbl::create_render_target(engine, {});
    const auto task = bbl::create_effect_render_task(engine, {"sample", effect, target});
    bbl::add_task(scene, task);
    const auto original = bbl::effect_task_method(engine, task, false);
    bool refused = false;
    try { original(); } catch (const std::runtime_error&) { refused = true; }
    assert(refused); // A bound original must validate missing bindings even without taskBuild.
    int calls = 0;
    bbl::set_effect_task_method(engine, task, false, bbl::js::Callback<void()>([&] {
        ++calls;
        if (calls == 1)
            for (int index = 0; index < 100; ++index)
                (void)bbl::append_frame_task(engine, bbl::FrameTaskRecord{});
        bbl::set_effect_texture(engine, effect, "input", bbl::SolidTexture{});
        original();
    }));
    engine.frame_tasks[task.value].disposed = true;
    bbl::build_frame_graph_task(scene, task);
    assert(calls == 1 && !engine.frame_tasks[task.value].disposed &&
           engine.frame_tasks[task.value].record_state == bbl::FrameTaskRecordState::recorded);
    engine.rendering_contexts.push_back("scene", std::make_shared<bbl::Scene>(scene));
    bbl::rebuild_canvas_task_targets(engine);
    assert(calls == 2);
    const auto dispose = bbl::effect_task_method(engine, task, true);
    int stopped = 0;
    bbl::set_effect_task_method(engine, task, true, bbl::js::Callback<void()>([&] { dispose(); ++stopped; }));
    // Tasks of other kinds, whose own targets are sized from the effect's.
    const auto sized = [&] {
        bbl::RenderTargetOptions options;
        options.scale_source = target;
        options.width_ratio = options.height_ratio = 0.5;
        return bbl::create_render_target(engine, options);
    };
    bbl::add_task(scene, bbl::create_msaa_resolve_task(engine, scene, {"resolve", target, false, {}, {}}));
    const auto history = sized();
    const auto kept = bbl::create_render_target(engine, {});
    bbl::add_task(scene, bbl::create_copy_to_texture_task(
        engine, scene, {"history", bbl::render_target_texture(target), history, {}, false, {}, true}));
    bbl::add_task(scene, bbl::create_copy_to_texture_task(
        engine, scene, {"shared", bbl::render_target_texture(target), kept, {}, false, {}, false}));
    bbl::FrameTaskRecord composite;
    composite.kind = bbl::FrameTaskKind::post_process;
    composite.post_process.intermediates = {sized(), sized()};
    bbl::PostProcessPassOptions pass;
    pass.output_target = sized();
    composite.post_process.passes = {pass};
    bbl::add_task(scene, bbl::append_frame_task(engine, std::move(composite)));
    bbl::RenderTaskOptions drawn;
    drawn.name = "drawn";
    drawn.target = sized();
    bbl::add_task(scene, bbl::create_render_task(engine, scene, drawn));
    bbl::dispose_scene(scene);
    for (const auto& left : engine.render_targets)
        assert(left.retired || left.scale_source.value == bbl::invalid_handle ||
               !bbl::handle_at(engine.render_targets, left.scale_source).retired);
    const auto allocated = [&](bbl::RenderTargetHandle each) {
        return bbl::render_target_allocated(engine.render_targets[each.value]);
    };
    assert(allocated(kept));
    assert(stopped == 1 && engine.frame_tasks[task.value].disposed && !allocated(target));
    // The program still holds its own targets, which another task may write;
    // the slots of the ones the tasks made are free.
    assert(!engine.render_targets[target.value].retired && !engine.render_targets[history.value].retired);
    assert(engine.free_render_target_slots.size() == 4);
    bbl::dispose_scene(scene);
    assert(stopped == 1);
    bbl::FrameTaskRecord other;
    other.kind = bbl::FrameTaskKind::copy;
    const auto wrong = bbl::append_frame_task(engine, std::move(other));
    refused = false;
    try { (void)bbl::effect_task_method(engine, wrong, false); }
    catch (const std::runtime_error&) { refused = true; }
    assert(refused);
}
`,
        {
            flags: ["/Gy", `/I${join(directory, "include")}`],
            timeoutMs: 10000,
            expectedOutput: "",
        },
    );
});

test("disposeScene disposes the frame graph of any program with task targets", (t) => {
    const program = (dispose: boolean): string =>
        `import { addTask, createCopyToTextureTask, createEngine, createRenderTarget, createSceneContext, disposeScene, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const history = createRenderTarget({ lbl: "history", format: engine.format, samples: 1, size: engine });
    addTask(scene, createCopyToTextureTask({ name: "history", sourceTexture: scene.defaultRenderTask!.config.rst!, targetTexture: history, ownsTargetTexture: true }, engine, scene));
    await registerScene(scene);
    await startEngine(engine);
    ${dispose ? "disposeScene(scene);" : ""}
}
main().catch(console.error);
`;
    const compiled = (dispose: boolean) =>
        compileIrSource(program(dispose), { fileName: "scene-disposal.ts" });
    assert.ok(
        !compiled(false).manifest.features.includes("frame-graph:disposal"),
    );
    const { cpp, manifest } = compiled(true);
    for (const feature of [
        "frame-graph:disposal",
        "frame-graph:task-disposal",
        "frame-graph:target-disposal",
    ])
        assert.ok(manifest.features.includes(feature), feature);
    assert.ok(!manifest.features.includes("frame-graph:task-method-slots"));
    const { source } = new SceneLowerer(new LoweringContext()).lowerCore({
        frameGraphDisposal: true,
        renderTasks: true,
    });
    assert.match(
        cppFunction(source, "Scene create_scene_context(Engine&"),
        /dispose_frame_task\(\*owner, handle\)/,
    );
    assert.doesNotMatch(source, /dispose_effect_render_task/);
    buildIrNative(t, "ir-engine-native/scene-disposal", cpp, manifest.features);
});
