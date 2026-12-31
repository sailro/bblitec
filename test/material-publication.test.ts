import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import {
    transpileCommonJs,
    createJavaScriptFunction,
} from "../src/typescript-transpile.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";
import { lowerPbrMaterialGroups } from "../src/lowering/pbr-material-groups.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { lowerArcRotateUnit } from "./arc-rotate-unit.js";
import { CameraLowerer } from "../src/lowering/camera-lowerer.js";
import { pinnedSurfaceHeader } from "../src/lowering/pinned-surface.js";
import { meshFeaturesNamespace } from "../src/lowering/mesh-attribute-features.js";
import { featurelessPbrMaterialFeatures } from "./variant-headers.js";
import { lightKindsHeader } from "../src/pinned-pbr-variant-cpp.js";
import { sceneContextSource } from "./pinned-scene.js";
import { pinnedDeclaration, pinnedModuleSource } from "./pinned-source.js";

test("material output publication and captured draw identity follow source frame boundaries", async (t) => {
    const native = optionalNativeFixtureTools(false);
    if (!native) {
        t.skip("Native fixture compiler unavailable");
        return;
    }
    const context = new LoweringContext();
    const directory = resolve("artifacts/test-material-publication");
    mkdirSync(directory, { recursive: true });
    const declaration = (module: string, name: string): string =>
        pinnedDeclaration(context, module, name);
    const swap = "src/scene/scene-material-swap.ts";
    const renderTask = "src/frame-graph/render-task-base.ts";
    const pbr = context.functionDeclaration(
        "src/material/pbr/pbr-renderable.ts",
        "buildPbrRenderables",
    ).declaration;
    const draw = context.variableInitializer(pbr, "drawWith");
    assert.ok(ts.isArrowFunction(draw) && ts.isBlock(draw.body));
    const guard = draw.body.statements[0]!.getText();
    const moduleSource = (module: string, omitOrder = false): string =>
        pinnedModuleSource(
            context,
            module,
            (node) =>
                !(
                    omitOrder &&
                    ts.isVariableStatement(node) &&
                    node.declarationList.declarations[0]?.name.getText() ===
                        "byOrder"
                ),
        );

    // Complete source renderFrame and task bundle body establish the actual synchronous
    // submit boundary and distinguish cached opaque replay from a direct draw callback.
    const runSource = createJavaScriptFunction(
        transpileCommonJs(
            `
        const require = () => ({A, B, C, X, rebuildScenePbrPipelines});
        const _lateCleanup = undefined;
        const _vis = 0, _refreshScRT = () => {}, flushGpuResourceRetirements = () => {};
        const retireGpuResources = (_engine, callback) => callback();
        ${moduleSource(swap)}
        ${moduleSource("src/scene/scene-material-group.ts")}
        ${moduleSource("src/scene/scene-runtime-build-hooks.ts")}
        ${moduleSource("src/scene/scene-runtime-mesh-build.ts")}
        ${moduleSource("src/scene/scene-rebuild.ts", true)}
        ${declaration("src/mesh/thin-instance.ts", "buildRuntimeThinMesh")}
        ${declaration("src/engine/engine.ts", "renderFrame")}
        ${declaration("src/engine/engine.ts", "_renderFrame")}
        ${declaration("src/camera/camera.ts", "_applyCameraViewport")}
        ${declaration(renderTask, "setTaskPassState")}
        ${declaration(renderTask, "drawTaskOpaque")}
        ${declaration(renderTask, "drawList")}
        ${sceneContextSource(context)}
        let scene, task, draws, pending;
        const makeOutput = (mesh, isOverride = false) => {
            const mat = mesh.material;
            return {mesh, order: 0, mat, draw: () => { ${guard} draws.push(mat.id); return 1; }};
        };
        return async (kind, opaque, direct) => {
            const first = kind.startsWith('first');
            const materials = [{id: 0}, {id: 1}], mesh = {material: materials[0], visible: true};
            const builder = Object.assign(async (_scene, meshes) => {
                if (kind === 'failure' && meshes.some(mesh => mesh.material.id === 1)) throw new Error('builder');
                return {renderables: meshes.map(mesh => makeOutput(mesh)), rebuildSingle: (_scene, mesh) => makeOutput(mesh)};
            }, {_materialFamily: 'pbr'});
            const group = [mesh]; group.r = (_scene, mesh) => makeOutput(mesh); group.o = [];
            const encoder = {finish: () => ({})};
            const engine = {_cbs: [], surfaces: [{_renderingContexts: []}],
                _device: {createCommandEncoder: () => encoder, queue: {submit() {}},
                    createRenderBundleEncoder: () => {
                        const start = draws.length;
                        return {setBindGroup() {}, setPipeline() {}, finish() { const recorded = draws.splice(start); return recorded; }};
                    }}};
            // The swaps run after the initial build.
            scene = Object.assign(createSceneContext({engine}, {defaultRenderTask: false}), {_built: true});
            scene.meshes.push(mesh);
            engine.surfaces[0]._renderingContexts.push(scene);
            materials.forEach(material => material._buildGroup = builder);
            scene._groups.set(builder, group);
            if (!first) { const output = makeOutput(mesh); scene._renderables.push(output); group.o.push(output); }
            task = {scene, engine, _config: {rt: {_descriptor: {}}}, _targetSignature: {}, _ob: [], _sceneBG: {},
                _lastVersion: -1, _lastVis: -1, _opaqueBindings: [], _directBindings: [], _transparentBindings: []};
            const pass = {setBindGroup() {}, setPipeline() {}, executeBundles(bundles) { for (const bundle of bundles) draws.push(...bundle); }};
            const record = () => {
                if (task._lastVersion !== scene._renderableVersion) {
                    const bindings = scene._renderables.map(output => ({renderable: output, pipeline: null, draw: output.draw}));
                    task._opaqueBindings = opaque ? bindings : [];
                    task._directBindings = direct ? bindings : [];
                    task._transparentBindings = opaque || direct ? [] : bindings;
                    task._ob = [];
                    task._lastVersion = scene._renderableVersion;
                }
                return drawTaskOpaque(task, pass) + drawList(pass, task._transparentBindings, engine, true);
            };
            // No render task: frames record the test task, and each phase sets its own update.
            scene._update = () => {}; scene._record = record;
            draws = []; renderFrame(engine, 16); // Prime the old opaque bundle.
            if (first) group.r = undefined;
            else if (kind.startsWith('gamma') || kind === 'failure') group._w = () => true;
            else if (kind.startsWith('thin')) mesh._runtimeThinBuild = buildRuntimeThinMesh;
            if (!first) mesh.material = materials[1];
            scene._materialSwapQueue.push(mesh);
            // The pin's update drops the drain's promise; this one keeps it.
            scene._update = () => { pending = processMaterialSwaps(scene); };
            draws = []; renderFrame(engine, 16);
            const before = draws.slice(), outputsBefore = scene._renderables.map(output => output.mat.id);
            if (kind.endsWith('cancel')) mesh.material = materials[0];
            if (kind === 'first-changed') mesh.material = materials[1];
            if (kind === 'first-removed') scene.meshes.length = 0;
            if (kind === 'first-disposed') scene._z = true;
            await pending;
            scene._update = () => { for (const callback of scene._beforeRender) callback(); };
            draws = []; let failed = false;
            try { renderFrame(engine, 16); } catch { failed = true; }
            return {before, outputsBefore, after: draws.slice(), outputsAfter: scene._renderables.map(output => output.mat.id), failed};
        };
    `,
            "material-publication-source.ts",
        ),
    )() as (kind: string, opaque: boolean, direct: boolean) => Promise<unknown>;

    const scenarios = [
        "first",
        "gamma",
        "thin",
        "single",
        "gamma-cancel",
        "thin-cancel",
        "first-changed",
        "first-removed",
        "first-disposed",
        "failure",
    ].flatMap((kind) =>
        [false, true].map((opaque) => ({ kind, opaque, direct: false })),
    );
    scenarios.push(
        { kind: "thin", opaque: false, direct: true },
        { kind: "gamma", opaque: false, direct: true },
    );
    const expected = [];
    for (const scenario of scenarios)
        expected.push(
            await runSource(scenario.kind, scenario.opaque, scenario.direct),
        );
    const runSharedSource = createJavaScriptFunction(
        transpileCommonJs(
            `
        const require = () => ({A, B, C, X, rebuildScenePbrPipelines});
        const _lateCleanup = undefined;
        const retireGpuResources = (_engine, callback) => callback();
        ${moduleSource(swap)}
        ${moduleSource("src/scene/scene-material-group.ts")}
        ${moduleSource("src/scene/scene-runtime-build-hooks.ts")}
        ${moduleSource("src/scene/scene-runtime-mesh-build.ts")}
        ${moduleSource("src/scene/scene-rebuild.ts", true)}
        ${sceneContextSource(context)}
        return async () => {
            const material = {id: 0}, mesh = {material};
            const builder = async (_scene, meshes) => ({
                renderables: meshes.map(mesh => ({mesh, mat: mesh.material})), rebuildSingle: () => {},
            });
            material._buildGroup = builder;
            const engine = {};
            const scenes = [0, 1].map(() => {
                // The swaps run after the initial build.
                const scene = Object.assign(createSceneContext({engine}, {defaultRenderTask: false}), {_built: true});
                scene.meshes.push(mesh);
                scene._groups.set(builder, [mesh]);
                scene._materialSwapQueue.push(mesh);
                return scene;
            });
            const pending = scenes.map(processMaterialSwaps);
            scenes[0]._z = true;
            await Promise.all(pending);
            return scenes.map(scene => scene._renderables.map(output => output.mat.id));
        };
    `,
            "material-publication-shared-source.ts",
        ),
    )() as () => Promise<number[][]>;
    const sharedExpected = await runSharedSource();
    writeFileSync(
        resolve(directory, "source.json"),
        JSON.stringify(expected, null, 2),
    );

    const cases = expected as {
        before: number[];
        after: number[];
        outputsBefore: number[];
        outputsAfter: number[];
        failed: boolean;
    }[];
    const vector = (values: readonly number[]) =>
        `std::vector<unsigned>{${values.join(",")}}`;
    const renderer = new RendererLowerer(context).lowerRenderPlan({
        picking: true,
    });
    writeFileSync(resolve(directory, "renderer-plan.hpp"), renderer.header);
    const headers = resolve(directory, "include/bblite/upstream");
    mkdirSync(headers, { recursive: true });
    writeFileSync(
        resolve(headers, "pinned_surface.hpp"),
        pinnedSurfaceHeader(context, 4),
    );
    writeFileSync(resolve(headers, "light_kinds.hpp"), lightKindsHeader());
    writeFileSync(
        resolve(headers, "camera_math.hpp"),
        lowerArcRotateUnit(new CameraLowerer(context)).header,
    );
    const integrated = resolve(directory, "integrated.cpp"),
        integratedExecutable = resolve(directory, "integrated.exe");
    writeFileSync(
        integrated,
        `#include "renderer-plan.hpp"
    #include <bblite/js_data.hpp>
    #include <bblite/units/pbr_material_groups.hpp>
    #include <bblite/upstream/light_kinds.hpp>
    #include <cassert>
    #include <iostream>
    namespace bbl::upstream {
    RenderItem bind_render_item(RenderItem item, const Engine& engine, MaterialHandle material) {
        item.material = material;
        if (material.value == invalid_handle) return item;
        item.bucket = engine.materials.at(material.value).alpha_mode == MaterialAlphaMode::blend ? RenderBucket::alpha_blend : RenderBucket::opaque;
        return item;
    }
    RenderPipelineKind render_pipeline_kind(const RenderItem&) { return {}; }
    double default_render_order(const RenderItem&) { return 0; }
    ${["bool mesh_draws(", "bool render_item_material_draws(", "bool render_item_draws_now(", "void append_draw(", "void order_draw_lists(", "RenderDrawLists build_render_draw_lists(", "RenderPlan build_render_plan(", "bool light_affects_mesh(", "MeshLightSelection mesh_light_selection("].map((name) => cppFunction(renderer.source, name)).join("\n")}
    }
    ${meshFeaturesNamespace(context)}
    namespace bbl {
    ${featurelessPbrMaterialFeatures}
    bool reject_material_build = false;
    void run_pbr_scene_hooks(Scene&, const std::vector<MeshHandle>&) { if (reject_material_build) throw std::runtime_error("builder"); }
    std::optional<PbrLazyWidening> run_pbr_rebuild_transaction(Scene& scene, const std::vector<MeshHandle>& meshes, PbrLazyWidening (*builder)(Scene&, const std::vector<MeshHandle>&)) {
        return builder(scene, meshes);
    }
    void rebuild_scene_renderables(Scene&) {}
    ${cppFunction(new SceneLowerer(context).lowerCore().source, "void drain_scene_deferred_builders(")}
    ${lowerPbrMaterialGroups(context)}
    std::vector<unsigned> material_ids(const Scene& scene) {
        std::vector<unsigned> result;
        for (const auto& output : scene.state->material_outputs) result.push_back(output->material.value);
        return result;
    }
    void integrated_phase(bool first, bool gamma, bool thin, bool opaque, bool direct, unsigned mutation, bool reject,
        const std::vector<unsigned>& before, const std::vector<unsigned>& after,
        const std::vector<unsigned>& outputs_before, const std::vector<unsigned>& outputs_after, bool expected_failure) {
        reject_material_build = false;
        Engine engine; engine.materials.resize(2);
        for (auto& material : engine.materials) { material.source_pbr_group_builder = true; material.alpha_mode = opaque || direct ? MaterialAlphaMode::opaque : MaterialAlphaMode::blend; }
        engine.materials[1].source_gamma_albedo = gamma;
        engine.meshes.emplace_back().material = MaterialHandle{0};
        engine.meshes[0].geometry = 0;
        engine.meshes[0].thin_instances = std::make_shared<ThinInstancePoolData>();
        engine.meshes[0].thin_instances->gpu_culling_enabled = direct;
        engine.geometries.emplace_back();
        Scene scene; scene.engine = &engine; scene.state->source_material_publication = true;
        const auto add = [&] { scene.meshes.push_back(MeshHandle{0}); queue_pbr_material_group(scene, MeshHandle{0}); };
        if (!first) add();
        prepare_pbr_scene_build(scene);
        while (!scene.deferred_builders.empty()) {
            auto builders = std::move(scene.deferred_builders); scene.deferred_builders.clear();
            for (const auto& build : builders) build();
        }
        finish_pbr_scene_build(scene);
        upstream::RenderPlan plan;
        std::uint64_t cached_version = ~std::uint64_t{0};
        const auto record = [&] {
            std::vector<unsigned> result;
            if (cached_version != scene.render_topology_version) plan = upstream::build_render_plan(scene, engine);
            const auto& commands = opaque || direct ? plan.draw_lists.opaque.commands : plan.draw_lists.transparent.visibility_candidates;
            for (const auto& command : commands) {
                if (upstream::render_item_draws_now(command.item, engine)) result.push_back(command.item.material.value);
            }
            cached_version = scene.render_topology_version;
            return result;
        };
        (void)record();
        if (first) add();
        else {
            engine.meshes[0].material = MaterialHandle{1};
            engine.meshes[0].source_runtime_thin_builder = thin;
            enqueue_pbr_material_swap(scene, MeshHandle{0});
        }
        reject_material_build = reject;
        process_pbr_material_swaps(scene);
        assert(record() == before); assert(material_ids(scene) == outputs_before);
        if (mutation == 1) engine.meshes[0].material = MaterialHandle{0};
        if (mutation == 2) engine.meshes[0].material = MaterialHandle{1};
        if (mutation == 3) scene.meshes.clear();
        if (mutation == 4) scene.disposed = true;
        drain_material_continuations(engine);
        bool failed = false;
        try { for (const auto& callback : scene.before_render) callback(16); } catch (const std::runtime_error&) { failed = true; }
        assert(failed == expected_failure);
        assert((failed ? std::vector<unsigned>{} : record()) == after); assert(material_ids(scene) == outputs_after);
    }
    void shared_scene_cancellation() {
        reject_material_build = false;
        Engine engine;
        engine.materials.emplace_back().source_pbr_group_builder = true;
        engine.meshes.emplace_back().material = MaterialHandle{0};
        Scene scenes[2];
        for (auto& scene : scenes) {
            scene.engine = &engine;
            prepare_pbr_scene_build(scene);
            finish_pbr_scene_build(scene);
        }
        for (auto& scene : scenes) {
            scene.meshes.push_back(MeshHandle{0});
            queue_pbr_material_group(scene, MeshHandle{0});
            process_pbr_material_swaps(scene);
        }
        scenes[0].disposed = true;
        drain_material_continuations(engine);
        assert(material_ids(scenes[0]) == ${vector(sharedExpected[0]!)});
        assert(material_ids(scenes[1]) == ${vector(sharedExpected[1]!)});
    }
    // A mesh without a material is the picker's, whether a task draws it or nothing does; one a
    // task alone draws is not.
    void picker_rows() {
        Engine engine;
        engine.materials.emplace_back();
        engine.geometries.emplace_back();
        engine.meshes.resize(4);
        for (auto& mesh : engine.meshes) mesh.geometry = 0;
        engine.meshes[0].material = MaterialHandle{0};
        Scene scene; scene.engine = &engine; scene.state->source_material_publication = true;
        scene.meshes = {MeshHandle{0}, MeshHandle{1}, MeshHandle{2}};
        append_material_outputs(scene, {capture_material_output(scene, MeshHandle{0})});
        auto& task = engine.frame_tasks.emplace_back();
        task.kind = FrameTaskKind::render;
        for (const unsigned mesh : {1u, 3u}) task.render_meshes.push_back({MeshHandle{mesh}, MaterialHandle{0}});
        scene.state->tasks.push_back(TaskHandle{0});
        const auto plan = upstream::build_render_plan(scene, engine);
        std::vector<unsigned> members;
        for (const auto& item : plan.items) if (item.scene_member) members.push_back(item.mesh.value);
        assert(plan.items.size() == 4 && plan.scene_items().size() == 1);
        assert((members == std::vector<unsigned>{0, 1, 2}));
        assert(plan.draw_lists.opaque.commands.size() == 1);
    }
    }
    int main() {
        bbl::picker_rows();
    ${scenarios.map((scenario, i) => `bbl::integrated_phase(${scenario.kind.startsWith("first")}, ${scenario.kind.startsWith("gamma") || scenario.kind === "failure"}, ${scenario.kind.startsWith("thin")}, ${scenario.opaque}, ${scenario.direct}, ${scenario.kind.endsWith("cancel") ? 1 : scenario.kind === "first-changed" ? 2 : scenario.kind === "first-removed" ? 3 : scenario.kind === "first-disposed" ? 4 : 0}, ${scenario.kind === "failure"}, ${vector(cases[i]!.before)}, ${vector(cases[i]!.after)}, ${vector(cases[i]!.outputsBefore)}, ${vector(cases[i]!.outputsAfter)}, ${cases[i]!.failed});`).join("\n")}
        bbl::shared_scene_cancellation();
        std::cout << "${scenarios.length + 1} source/native publication phases passed\\n";
    }
    `,
    );
    runNativeFixtureCompiler(native, [
        "/O2",
        `/Fo:${directory}/`,
        `/Fe:${integratedExecutable}`,
        "/I",
        resolve(directory, "include"),
        integrated,
    ]);
    console.log(execFileSync(integratedExecutable, { encoding: "utf8" }));
});
