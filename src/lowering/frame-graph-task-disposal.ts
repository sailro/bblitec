import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { recordAt } from "../compiler/record-access.js";
import { pinnedErrorCode } from "./pinned-error.js";

const baseModule = "src/frame-graph/render-task-base.ts";
const refreshModule = "src/frame-graph/render-task-mesh-refresh.ts";
const effectModule = "src/effect/effect-renderer.ts";

/**
 * The pin's `task._disposed` for the task record `record`: its own
 * `dispose()` when a program reaches it, else its scene's disposal.
 */
export function taskDisposedCpp(record: string, taskDisposal: boolean): string {
    const scene = `(${record}.source_scene && ${record}.source_scene->disposed)`;
    return taskDisposal ? `(${record}.disposed || ${scene})` : scene;
}

/**
 * `RenderTask.dispose()`. Native `render_meshes` holds the pending
 * requests, the renderables and their bindings, so emptying it is the
 * pin's clearing; a built renderable's owners stay shared with the backend
 * draw list naming them until the next build replaces it. Owned targets go
 * through `dispose_render_target`. A refreshed task's override (`tracked`,
 * `dirty`) clears the same list.
 */
export function lowerRenderTaskDisposal(context: LoweringContext): string {
    const dispose = context.propertyFunction(
        baseModule,
        "_createAutomaticRenderTask",
        "dispose",
        { unique: true },
    ).declaration;
    context.assertStatementShapes(
        dispose.body,
        dispose.body.statements,
        `
        if (task._disposed) {
            return;
        }
        task._disposed = true;
        if (drawBindingLifecycle) {
            drawBindingLifecycle._retire([task._opaqueBindings, task._directBindings, task._transparentBindings]);
        }
        const pending = (task as RenderTask)._pendingMeshes;
        if (pending) {
            pending.length = 0;
        }
        for (const renderable of task._renderables) {
            task._retireRenderable?.(task.engine, renderable);
        }
        task._passes.length = task._opaqueBindings.length = task._directBindings.length = 0;
        task._transparentBindings.length = task._renderables.length = task._ob.length = 0;
        if (task._ownsTargets) {
            disposeRenderTarget(config.rt);
            disposeRenderTarget(config.rst);
        }
        if (!config.depth?._eager) {
            disposeRenderTarget(config.depth);
        }
        const buffer = task._sceneUBO;
        retireGpuResources(task.engine, () => buffer.destroy());
        task._batchState?._release(task.engine);
        task._batchState = undefined;
    `,
        "Render task disposal",
    );
    const automatic = context.functionDeclaration(
        baseModule,
        "_createAutomaticRenderTask",
    ).declaration;
    const owns = context.findNodes(
        automatic,
        (node): node is ts.PropertyAssignment =>
            ts.isPropertyAssignment(node) &&
            context.propertyName(node.name) === "_ownsTargets",
    );
    if (owns.length !== 1)
        context.contractError(automatic, "Expected one target ownership.");
    context.assertExpressionShape(
        owns[0]!.initializer,
        "!config.sharedRt",
        "Render task target ownership",
    );
    const refresh = context.functionDeclaration(
        refreshModule,
        "enableRenderTaskMeshRefresh",
    ).declaration;
    const override = context.findNodes(
        refresh,
        (node): node is ts.BinaryExpression =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            context.expressionMatchesShape(node.left, "task.dispose"),
    );
    const closure = override[0]?.right;
    if (
        override.length !== 1 ||
        !closure ||
        !ts.isArrowFunction(closure) ||
        !ts.isBlock(closure.body)
    )
        return context.contractError(
            refresh,
            "Expected the refreshed task's dispose override.",
        );
    context.assertStatementShapes(
        closure.body,
        closure.body.statements,
        `
        tracked.length = 0;
        dirty = false;
        dispose();
    `,
        "Refreshed task disposal",
    );
    return `// ${context.provenance(baseModule, "_createAutomaticRenderTask dispose", `${refreshModule}#enableRenderTaskMeshRefresh`)}
void dispose_render_task(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = ${recordAt("engine.frame_tasks", "handle")};
    if (task.kind != FrameTaskKind::render) throw std::runtime_error("RenderTask.dispose requires a render task.");
    if (task.disposed) return;
    task.disposed = true;
    task.render_meshes.clear();
    ++engine.draw_list_epoch;
    // \`_ownsTargets\`.
    if (!task.render.shared_target) {
        dispose_render_target(engine, task.render.target);
        dispose_render_target(engine, task.render.resolve_target);
    }
    // \`drawBindingLifecycle\`, which \`enablePbrSsao\` installs, retires the
    // task's draw bindings and the texture leases they hold; a backend's
    // groups belong to its mesh draw states and lease nothing.
    // Geometry depth is eager; a task-owned depth target (an overlay's) is not.
    if (task.render.depth.target.value != invalid_handle)
        dispose_render_target(engine, task.render.depth.target);
    // No native target signature installs the
    // \`_batchState\` collector. A backend keeps the task's pass block
    // (\`_sceneUBO\`) until teardown, since task handles are never reused,
    // and refuses to execute the disposed task.
}
`;
}

/**
 * `EffectRenderTask.dispose()`: the target goes through
 * `dispose_render_target` (the swapchain's is kept); the cleared pipeline
 * makes the next execute throw the pin's #37 until a record restores it.
 */
export function lowerEffectTaskDisposal(
    context: LoweringContext,
    methodSlots = false,
): string {
    const method = (name: string) =>
        context.propertyFunction(effectModule, "createEffectRenderTask", name, {
            unique: true,
        }).declaration;
    const dispose = method("dispose");
    context.assertStatementShapes(
        dispose.body,
        dispose.body.statements,
        `
        task._passes.length = 0;
        disposeRenderTarget(task._rt);
        task._pipeline = null;
        task._bindGroup = null;
    `,
        "Effect render task disposal",
    );
    const execute = method("execute");
    const code = pinnedErrorCode(context, execute);
    const own = methodSlots
        ? "static void dispose_effect_render_task_default"
        : "void dispose_effect_render_task";
    return `// ${context.provenance(effectModule, "createEffectRenderTask dispose")}
${own}(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = ${recordAt("engine.frame_tasks", "handle")};
    if (task.kind != FrameTaskKind::effect) throw std::runtime_error("EffectRenderTask.dispose requires an effect task.");
    dispose_render_target(engine, task.effect.target);
    // \`_pipeline = null\`: execute throws #${code} until the next record.
    task.disposed = true;
}
${
    methodSlots
        ? `
// \`task.dispose()\`: the method scene code put there, else the pin's own.
void dispose_effect_render_task(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = ${recordAt("engine.frame_tasks", "handle")};
    if (task.dispose_override) {
        const auto method = task.dispose_override;
        method();
        return;
    }
    dispose_effect_render_task_default(engine, handle);
}
`
        : ""
}`;
}

/** Where each task kind's pinned `dispose` releases a target its factory made or was handed over. */
const OWNED_TARGETS: readonly {
    readonly module: string;
    readonly factory: string;
    readonly releases: readonly string[];
    /** The factory's `dispose` releases through a function of its own. */
    readonly shared?: true;
}[] = [
    {
        module: "src/frame-graph/post-process-task.ts",
        factory: "createPostProcessTask",
        releases: ["disposeRenderTarget(task._internalTarget)"],
    },
    {
        module: "src/frame-graph/copy-to-texture-task.ts",
        factory: "createCopyToTextureTask",
        releases: ["disposeRenderTarget(task.targetTexture)"],
    },
    {
        module: "src/frame-graph/msaa-resolve-task.ts",
        factory: "createMsaaResolveTask",
        releases: [
            "disposeRenderTarget(outputTexture)",
            "disposeRenderTarget(depthTexture)",
        ],
    },
    {
        module: "src/post-process/screen-space-reflections.ts",
        factory: "createScreenSpaceReflectionTask",
        releases: ["disposeRenderTarget(output)"],
        shared: true,
    },
    {
        module: "src/post-process/screen-space-reflection-composite.ts",
        factory: "createScreenSpaceReflectionCompositeTask",
        releases: ["disposeRenderTarget(output)"],
        shared: true,
    },
    {
        module: "src/post-process/screen-space-contact-shadows.ts",
        factory: "createScreenSpaceContactShadowsPostProcessTask",
        releases: ["composite?.dispose()", "disposeRenderTarget(raw)"],
    },
    {
        module: "src/post-process/screen-space-global-illumination.ts",
        factory: "createScreenSpaceGlobalIlluminationPostProcessTask",
        releases: ["composite?.dispose()", "disposeRenderTarget(raw)"],
    },
    {
        module: "src/post-process/screen-space-ambient-occlusion.ts",
        factory: "createScreenSpaceAmbientOcclusionPostProcessTask",
        releases: ["composite?.dispose()", "disposeRenderTarget(target)"],
    },
    {
        module: "src/post-process/screen-space-temporal.ts",
        factory: "createScreenSpaceTemporalOwner",
        releases: [
            "disposeRenderTarget(stable)",
            "disposeRenderTarget(history)",
        ],
    },
];

/**
 * `Task.dispose()` as the frame graph calls it, for a task of any kind: the
 * targets its factory made are released, so none outlives the target it is
 * sized from. The other kinds make no target of their own: what a backend
 * built for one is the backend's to release. `effect` and `render`: the
 * program holds such tasks, whose own disposal is defined.
 */
export function lowerFrameTaskDisposal(
    context: LoweringContext,
    { effect, render }: { readonly effect: boolean; readonly render: boolean },
): string {
    for (const { module, factory, releases, shared } of OWNED_TARGETS) {
        const dispose = context.propertyFunction(module, factory, "dispose", {
            unique: true,
        }).declaration;
        for (const release of releases)
            context.expectShapeCount(
                // A release function its `dispose` calls sits beside it.
                shared
                    ? context.functionDeclaration(module, factory).declaration
                    : dispose,
                release,
                "Frame task target disposal",
            );
    }
    return `// ${context.provenance("src/frame-graph/frame-graph.ts", "createFrameGraph dispose", OWNED_TARGETS.map(({ module, factory }) => `${module}#${factory}`).join(", "))}
void dispose_frame_task(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = ${recordAt("engine.frame_tasks", "handle")};
${effect ? "    if (task.kind == FrameTaskKind::effect) return dispose_effect_render_task(engine, handle);\n" : ""}\
${render ? "    if (task.kind == FrameTaskKind::render) return dispose_render_task(engine, handle);\n" : ""}\
    if (task.disposed) return;
    task.disposed = true;
    if (task.copy.owns_target) dispose_render_target(engine, task.copy.target);
    // A pass its caller gave no target draws into its own.
    for (const PostProcessPassOptions& pass : task.post_process.passes)
        if (pass.target.value == invalid_handle) dispose_owned_render_target(engine, pass.output_target);
    // The later ones are sized from the earlier.
    for (const auto* targets : {&task.post_process.intermediates, &task.screen_space.intermediates})
        for (auto target = targets->rbegin(); target != targets->rend(); ++target)
            dispose_owned_render_target(engine, *target);
    for (const RenderTargetHandle target :
         {task.screen_space.stable, task.screen_space.history, task.msaa_resolve.output_target,
          task.msaa_resolve.depth_target, task.ssr.output_target, task.ssr_composite.output_target})
        dispose_owned_render_target(engine, target);
}

`;
}
