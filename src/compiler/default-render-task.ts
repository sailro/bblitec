import { handleCppType } from "./data-types.js";
import { recordAt } from "./record-access.js";
import type { Feature } from "./types.js";

/** What a scene's default render task reaches: its scene pass, its targets and their disposal. */
export const DEFAULT_RENDER_TASK_FEATURES: readonly Feature[] = [
    "renderer:scene",
    "renderer:geometry-output",
    "frame-graph:resources",
    "frame-graph:target-disposal",
];

/**
 * The native function that gives a scene its default render task before a
 * task is added to it (`addTask`, `addTaskAtStart`): the pin's own
 * default render, resolve and present passes into the scene's surface,
 * built once, the first time. One definition per program, named in
 * `bblscene`; both pipelines emit it as written here.
 */
export const DEFAULT_RENDER_TASK_FUNCTION = "bbl_ensure_default_render_task";

/** The function's prototype and its definition, line by line. */
export function defaultRenderTaskFunction(): {
    readonly prototype: string;
    readonly lines: string[];
} {
    return {
        prototype: `void ${DEFAULT_RENDER_TASK_FUNCTION}(bbl::Scene& scene);`,
        lines: [
            `void ${DEFAULT_RENDER_TASK_FUNCTION}(bbl::Scene& scene) {`,
            '    if (!scene.engine) throw std::runtime_error("A scene render task requires its owning engine.");',
            "    if (scene.state->default_render_task && scene.state->default_render_task_handle.value == bbl::invalid_handle) {",
            "        auto& engine = *scene.engine;",
            "        auto target = bbl::create_render_target(engine, " +
                "bbl::RenderTargetOptions{scene.state->default_render_task_samples, true, true, false, 0u, 0u});",
            "        auto resolve_target = bbl::create_render_target(engine, " +
                "bbl::RenderTargetOptions{1u, true, false, false, 0u, 0u});",
            `        ${recordAt("engine.render_targets", "target")}.surface_canvas = scene.surface_canvas;`,
            `        ${recordAt("engine.render_targets", "resolve_target")}.surface_canvas = scene.surface_canvas;`,
            "        // The readable attachments belong to the scene's default frame graph.",
            "        scene.disposables.emplace_back([owner = scene.engine, target, resolve_target] {",
            "            bbl::dispose_render_target(*owner, target);",
            "            bbl::dispose_render_target(*owner, resolve_target);",
            "        });",
            "        auto render_task = bbl::create_render_task(engine, scene, " +
                'bbl::RenderTaskOptions{"default-render-task", target, std::nullopt, true, ' +
                `${handleCppType("camera")}{}, false, true, true, true});`,
            "        bbl::add_task(scene, render_task);",
            "        auto resolve_task = bbl::create_copy_to_texture_task(engine, scene, " +
                'bbl::CopyTaskOptions{"default-resolve", bbl::render_target_texture(target), ' +
                "bbl::RenderTargetHandle{}, resolve_target, false, bbl::NormalizedViewport{}});",
            "        bbl::add_pass_after(*scene.state, resolve_task, render_task);",
            "        auto present_task = bbl::create_copy_to_texture_task(engine, scene, " +
                'bbl::CopyTaskOptions{"default-present", bbl::render_target_texture(resolve_target), ' +
                "bbl::swapchain_render_target(engine), bbl::RenderTargetHandle{}, false, bbl::NormalizedViewport{}});",
            "        bbl::add_pass_after(*scene.state, present_task, render_task);",
            "        scene.state->default_render_task_handle = render_task;",
            "    }",
            "}",
        ],
    };
}
