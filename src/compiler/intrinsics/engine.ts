import { ENGINE_OPERATIONS } from "../../engine-operations.js";
import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { engineSampleCountCpp } from "../engine-samples.js";
import {
    retainedOptions,
    type RetainedOptionsContext,
} from "./retained-options.js";
import { overlayRefusals } from "../../lowering/overlay-scene-lowerer.js";
import { argumentAt } from "../syntax.js";
import {
    postProcessComposite,
    postProcessEffect,
} from "../../post-process-effects.js";
import type { Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import type { EngineOptionContext } from "./engine-options.js";
import { compileScreenSpaceTaskOptions } from "./screen-space-options.js";
import {
    compilePostProcessCompositeOptions,
    compilePostProcessTaskOptions,
} from "./post-process-options.js";
import { isScreenSpaceIntrinsic } from "../../pinned-screen-space.js";
import { compileSsaoIntrinsic, isSsaoIntrinsic } from "./ssao-options.js";
import { compileEnableGeometryVelocity } from "./geometry-velocity.js";
import { sharedPinnedContext } from "../../lowering/context.js";
import { ApplicationRealmRequired } from "../worker-modules.js";

/**
 * Why `resizeEngine` runs nothing natively, read off the pin once: the
 * render loop calls it at the head of every frame, and it only resizes each
 * surface from its canvas.
 */
let resizeEngineAnchored = false;
function assertPinnedResizeEngine(): void {
    if (resizeEngineAnchored) return;
    const context = sharedPinnedContext();
    const module = "src/engine/engine.ts";
    const { declaration: start } = context.functionDeclaration(
        module,
        "startEngine",
    );
    context.expectShapeCount(
        start,
        "resizeEngine(engine)",
        "startEngine per-frame resize",
    );
    const { declaration: resize } = context.functionDeclaration(
        module,
        "resizeEngine",
    );
    context.assertStatementShapes(
        resize,
        resize.body!.statements,
        "for (const surface of engine.surfaces) { resizeSurface(surface); }",
        "resizeEngine surface resize",
    );
    resizeEngineAnchored = true;
}

/** `enableShaderMaterialUniformCaching` only installs the memoizing writers. */
let uniformCachingAnchored = false;
function assertPinnedUniformCaching(): void {
    if (uniformCachingAnchored) return;
    const context = sharedPinnedContext();
    const { declaration } = context.functionDeclaration(
        "src/material/shader/enable-shader-material-uniform-caching.ts",
        "enableShaderMaterialUniformCaching",
    );
    context.assertStatementShapes(
        declaration,
        declaration.body!.statements,
        "_installShaderUniformWriters(writeCachedSystemUniforms, writeCachedCustomUniforms);",
        "shader uniform caching",
    );
    uniformCachingAnchored = true;
}
/**
 * `enableShaderMaterialPipelineSharing` only installs the shared pipeline
 * cache: materials whose WGSL, layout and pipeline state are equal compile
 * once, and every frame draws the same.
 */
let pipelineSharingAnchored = false;
function assertPinnedPipelineSharing(): void {
    if (pipelineSharingAnchored) return;
    const context = sharedPinnedContext();
    const { declaration } = context.functionDeclaration(
        "src/material/shader/enable-shader-material-pipeline-sharing.ts",
        "enableShaderMaterialPipelineSharing",
    );
    context.assertStatementShapes(
        declaration,
        declaration.body!.statements,
        "_setShaderVertexBuffersKey(vertexBuffersKey); _setSharedShaderPipelineCache((device, material) => { const current = _getShaderDeviceCache(device); if (material._shaderPipelineCache !== current) { material._shaderPipelineCache = current; } });",
        "ShaderMaterial pipeline sharing",
    );
    pipelineSharingAnchored = true;
}

/**
 * `enableKtx2WorkerDecoding` moves KTX2 transcoding into a page's Web Worker
 * pool, with uploads and formats unchanged; without `Worker` it returns at
 * once. A native realm has no page worker pool to transcode in.
 */
let ktx2WorkerDecodingAnchored = false;
function assertPinnedKtx2WorkerDecoding(): void {
    if (ktx2WorkerDecodingAnchored) return;
    const context = sharedPinnedContext();
    const { declaration } = context.functionDeclaration(
        "src/texture/ktx2-worker-decoder.ts",
        "enableKtx2WorkerDecoding",
    );
    context.assertStatementShapes(
        declaration,
        declaration.body!.statements.slice(0, 1),
        'if (_enabled || typeof Worker === "undefined") { return; }',
        "KTX2 worker decoding opt-in",
    );
    ktx2WorkerDecodingAnchored = true;
}

/**
 * `enableAsyncShaderPipelineCompilation` installs, once per engine, the
 * preparation `registerScene` awaits before building its frame graph. Native
 * scene preparation compiles every reached pipeline before the scene's first
 * frame, and later renderables compile at their first draw on both sides.
 */
let asyncShaderPipelinesAnchored = false;
function assertPinnedAsyncShaderPipelines(): void {
    if (asyncShaderPipelinesAnchored) return;
    const context = sharedPinnedContext();
    const { declaration } = context.functionDeclaration(
        "src/material/shader/enable-async-shader-pipeline-compilation.ts",
        "enableAsyncShaderPipelineCompilation",
    );
    context.assertStatementShapes(
        declaration,
        declaration.body!.statements,
        "if (_recipesByEngine?.has(engine)) { return; } if (!_recipesByEngine) { _recipesByEngine = new WeakMap(); _installAsyncShaderPipelineRegistrar(_registerAsyncShaderPipelineRecipe); _installAsyncShaderPipelinePreparation(_prepareAsyncShaderPipelinesForScene); } const recipes = new WeakMap<object, PrepareRecipe>(); _recipesByEngine.set(engine, recipes);",
        "Async ShaderMaterial pipeline opt-in",
    );
    const { declaration: register } = context.functionDeclaration(
        "src/scene/scene-core.ts",
        "registerScene",
    );
    context.expectShapeCount(
        register,
        "_prepareShaderPipelines(ctx)",
        "registration pipeline preparation",
    );
    asyncShaderPipelinesAnchored = true;
}
import {
    compileOptionalStaticBoolean,
    validateObjectProperties,
} from "../option-helpers.js";
import { pinnedTransmissionGrabSize } from "../../lowering/pinned-texture.js";
import {
    compileGpuTaskTimingIntrinsic,
    type GpuTaskTimingIntrinsicContext,
} from "./gpu-task-timing.js";
import {
    compileScreenshotIntrinsic,
    type ScreenshotIntrinsicContext,
} from "./screenshot.js";
import {
    absenceOf,
    knownCondition,
    optionalPresentCpp,
    optionalValueCpp,
} from "../values/model.js";

export interface EngineIntrinsicContext
    extends
        IntrinsicCallContext,
        GpuTaskTimingIntrinsicContext,
        ScreenshotIntrinsicContext,
        EngineOptionContext,
        RetainedOptionsContext,
        Pick<
            LoweringServices,
            | "admissions"
            | "options"
            | "emit"
            | "emitDiscardedValue"
            | "fail"
            | "expectSameEngine"
            | "requireDefaultEngine"
            | "requireEngine"
            | "allocateTemporaryCppName"
            | "compileEngineCreation"
            | "dataValue"
            | "intrinsicOptions"
            | "sceneManifest"
            | "expectObjectLiteral"
            | "objectProperty"
            | "propertyName"
            | "callbacks"
            | "bindings"
            | "conditions"
            | "captureEmittedLines"
            | "dataLowerer"
            | "enterRuntimeControlFlow"
            | "leaveRuntimeControlFlow"
            | "engineLifecycle"
            | "hasRegisteredScene"
            | "isRuntimeResourceConstruction"
        > {}

/** The pinned RTT provider is an optional capability, selected in source order. */
function compileDepthSampler(
    context: EngineIntrinsicContext,
    expression: ts.Expression,
): string {
    const node = context.unwrap(expression);
    if (ts.isConditionalExpression(node)) {
        const condition = context.conditions.compileCondition(node.condition);
        if (knownCondition(condition) !== undefined)
            return compileDepthSampler(
                context,
                knownCondition(condition) === true
                    ? node.whenTrue
                    : node.whenFalse,
            );
        const arm = (branch: ts.Expression): string => {
            let result = "";
            context.enterRuntimeControlFlow();
            try {
                const lines = context.captureEmittedLines(() => {
                    result = compileDepthSampler(context, branch);
                });
                return context.dataLowerer.armExpression(branch, lines, result);
            } finally {
                context.leaveRuntimeControlFlow();
            }
        };
        return `(${condition} ? ${arm(node.whenTrue)} : ${arm(node.whenFalse)})`;
    }
    const value = context.compileValue(node);
    if (value.intrinsicName === "withSampledDepthTexture") return "true";
    if (value.kind === "json-null" || value.kind === "void") {
        context.emitDiscardedValue(value);
        return "false";
    }
    return context.fail(
        node,
        "Render-target depth sampling requires withSampledDepthTexture or an absent provider.",
    );
}

function reachRenderer(
    context: EngineIntrinsicContext,
    call: ts.CallExpression,
): void {
    context.reachFeature("renderer:scene", call);
    context.reachFeature("renderer:geometry-output", call);
}

/**
 * `enableRenderTaskTransmission(task, engine, options)` in the pin's raw
 * mode: `applyTransmissionOptions` stores each given option on the task and
 * the grab reads stay live. The linear arm retargets the task to an
 * offscreen HDR target with a trailing tone-map pass, which is not lowered.
 */
function compileRenderTaskTransmission(
    context: EngineIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const task = context.compileValue(argumentAt(call, 0));
    context.expectKind(task, "task", argumentAt(call, 0));
    if (!task.renderTask)
        context.fail(
            argumentAt(call, 0),
            "enableRenderTaskTransmission requires a render task.",
        );
    const engine = context.compileValue(argumentAt(call, 1));
    context.expectKind(engine, "engine", argumentAt(call, 1));
    context.expectSameEngine(task, engine, call);
    const optionsExpression = call.arguments[2];
    const object = optionsExpression
        ? context.expectObjectLiteral(optionsExpression)
        : undefined;
    if (object)
        validateObjectProperties(
            context,
            object,
            [
                "linear",
                "copyCount",
                "generateMipmaps",
                "mipLevelCount",
                "grabDepth",
            ],
            "Render-task transmission supports linear, copyCount, generateMipmaps, mipLevelCount, and grabDepth.",
        );
    const linear = object && context.objectProperty(object, "linear");
    if (
        compileOptionalStaticBoolean(
            context,
            linear,
            true,
            "Render-task transmission's linear option",
        )
    )
        context.fail(
            linear ?? call,
            "Render-task transmission requires linear: false; the linear offscreen retarget and its tone-map pass are not lowered.",
        );
    const optional = (
        name: string,
        compile: (expression: ts.Expression) => string,
    ): string => {
        const expression = object && context.objectProperty(object, name);
        return expression ? compile(expression) : "std::nullopt";
    };
    const engineCpp = context.requireEngine(task, call);
    reachRenderer(context, call);
    context.reachFeature("frame-graph:render-task-transmission", call);
    // A target not proven single-sample may grab through the pin's
    // multisampled arms.
    if (!task.singleSampleTarget)
        context.reachFeature(
            "frame-graph:multisampled-task-transmission",
            call,
        );
    return {
        kind: "transmission-grab",
        cpp:
            `bbl::enable_render_task_transmission(${engineCpp}, ${task.cpp}, ` +
            `bbl::RenderTaskTransmission{` +
            `${pinnedTransmissionGrabSize(sharedPinnedContext())}u, ` +
            `${optional("copyCount", (e) => context.compileNumber(e, "double"))}, ` +
            `${optional("generateMipmaps", (e) => context.compileBoolean(e))}, ` +
            `${optional("mipLevelCount", (e) => context.compileNumber(e, "double"))}, ` +
            `${optional("grabDepth", (e) => context.compileBoolean(e))}})`,
        engineCpp,
    };
}

/**
 * The base scene of `createOverlayScene`, which `createUtilityLayer` builds
 * on. A scene of an auxiliary surface presents through its own frame graph,
 * which an overlay's default task would clear rather than composite onto
 * (create_overlay_scene refuses it at run time too).
 */
export function compileOverlayBase(
    context: Pick<
        LoweringServices,
        "compileValue" | "expectKind" | "reachFeature" | "fail"
    >,
    argument: ts.Expression,
): Value {
    const base = context.compileValue(argument);
    context.expectKind(base, "scene", argument);
    if (base.surfaceCanvas)
        context.fail(argument, overlayRefusals.auxiliarySurface);
    context.reachFeature("scene:overlay", argument);
    context.reachFeature("renderer:geometry-output", argument);
    context.reachFeature("frame-graph:resources", argument);
    context.reachFeature("frame-graph:target-disposal", argument);
    return base;
}

/** Borrow the caller's named color attachments; the native seam validates their ownership. */
export function compileOverlayTargets(
    context: RetainedOptionsContext &
        Pick<LoweringServices, "compileValue" | "dataValue" | "requireEngine">,
    base: Value,
    site: ts.Expression,
): string {
    const members = retainedOptions(context, context.compileValue(site), site);
    const baseEngine = context.requireEngine(base, site);
    let rt: string | undefined;
    let rst = "bbl::RenderTargetHandle{}";
    for (const member of members) {
        if (member.name !== "rt" && member.name !== "rst")
            return context.fail(
                site,
                `Overlay options support only rt and rst, not '${member.name}'.`,
            );
        if (
            member.name === "rst" &&
            member.value &&
            absenceOf(member.value) === "undefined"
        )
            continue;
        const optional = member.type?.kind === "optional";
        const type =
            member.type?.kind === "optional" ? member.type.inner : member.type;
        if (
            member.value?.kind !== "render-target" &&
            !(type?.kind === "handle" && type.handle === "render-target")
        )
            return context.fail(
                site,
                `Overlay ${member.name} requires a render target.`,
            );
        if (optional && member.name === "rt")
            return context.fail(site, "Overlay rt must be present.");
        const target =
            member.value?.kind === "render-target"
                ? member.value
                : context.dataValue(
                      optional ? optionalValueCpp(member.cpp) : member.cpp,
                      type!,
                  );
        const cpp =
            !target.engineCpp || baseEngine === target.engineCpp
                ? target.cpp
                : `bbl::overlay_target_for_engine(${baseEngine}, ${target.engineCpp}, ${target.cpp})`;
        if (member.name === "rt") rt = cpp;
        else
            rst = optional
                ? `(${optionalPresentCpp(member.cpp)} ? ${cpp} : bbl::RenderTargetHandle{})`
                : cpp;
    }
    if (!rt)
        return context.fail(
            site,
            "Overlay options require a color target (rt).",
        );
    return `bbl::OverlayTargets{${rt}, ${rst}}`;
}

export function compileEngineIntrinsic(
    context: EngineIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    const timing = compileGpuTaskTimingIntrinsic(context, importedName, call);
    if (timing) return timing;
    const screenshot = compileScreenshotIntrinsic(context, importedName, call);
    if (screenshot) return screenshot;
    switch (importedName) {
        case "waitForGpuIdle":
        case "waitForGpuResourceRetirements": {
            context.expectArgumentCount(call, 1, 1);
            context.reachFeature("engine:gpu-retirement", call);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", call);
            if (!engine.ownedEngineCpp)
                return context.fail(
                    call,
                    "GPU completion requires a realm-owned engine.",
                );
            return {
                kind: "promise",
                cpp:
                    importedName === "waitForGpuIdle"
                        ? `bbl::pal::submitted_gpu_work(${engine.cpp}.offscreen_run)`
                        : `bbl::wait_for_gpu_resource_retirements(bbl::pal::gpu_retirement_state(${engine.cpp}))`,
                promiseType: "bbl::js::PromiseVoid",
                promiseResult: { kind: "void", cpp: "" },
            };
        }
        case "createEngine":
            return context.compileEngineCreation(
                call,
                context.allocateTemporaryCppName("inline_engine"),
            );

        case "createSurface": {
            context.expectArgumentCount(call, 2, 2);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            const canvas = context.compileValue(argumentAt(call, 1));
            context.expectKind(canvas, "ui-element", argumentAt(call, 1));
            context.expectSameEngine(engine, canvas, call);
            // An element whose tag only run time knows is a Window
            // document's: that realm attaches it as a surface only when it
            // is a canvas (`window_canvas`), as the pin's `getContext`
            // reads it.
            if (canvas.uiTag === undefined && !context.options.workers)
                throw new ApplicationRealmRequired();
            const windowElement =
                canvas.uiTag === undefined &&
                !context.options.workers?.namespace;
            if (canvas.uiTag !== "canvas" && !windowElement) {
                context.fail(
                    call,
                    "Additional surfaces require retained canvas elements.",
                );
            }
            context.reachFeature("renderer:surface", call);
            return {
                kind: "surface",
                surfaceCanvas: true,
                // Surface defaults are independent of the engine's primary surface.
                msaaSamples: 4,
                cpp: `bbl::create_surface(${engine.cpp}, ${canvas.cpp})`,
                engineCpp: engine.engineCpp ?? engine.cpp,
            };
        }

        case "disposeSurface": {
            context.expectArgumentCount(call, 1, 1);
            const surface = context.compileValue(argumentAt(call, 0));
            context.expectKind(surface, "surface", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: `bbl::dispose_surface(${surface.cpp})`,
            };
        }

        case "enableSurfaceResizeObserver": {
            context.expectArgumentCount(call, 1, 1);
            const surface = context.compileValue(argumentAt(call, 0));
            if (surface.kind !== "engine") {
                context.expectKind(surface, "surface", argumentAt(call, 0));
            }
            // Native frame loops already refresh canvas extents. Installing or
            // cancelling the browser's layout cache does not change that policy,
            // but evaluating the surface expression still has source effects.
            context.emitDiscardedValue(surface);
            return {
                kind: "callback",
                cpp: "std::function<void()>{[]() {}}",
                nativeCallbackParameterTypes: [],
            };
        }

        case "resizeEngine":
        case "resizeSurface": {
            // The pin's render loop runs `resizeEngine` at the head of every
            // frame; native frame loops already refresh every surface's
            // extent from its window. A cap write (application realm only)
            // installs the lowered `resizeSurface`, which this call also
            // runs. An engine is its own primary surface, the one the
            // installed resize sizes; other surfaces refuse by kind.
            assertPinnedResizeEngine();
            context.expectArgumentCount(call, 1, 1);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            if (!context.options.workers) {
                context.emitDiscardedValue(engine);
                return { kind: "void", cpp: "" };
            }
            return { kind: "void", cpp: `bbl::resize_engine(${engine.cpp})` };
        }

        case "enableAsyncShaderPipelineCompilation": {
            assertPinnedAsyncShaderPipelines();
            context.expectArgumentCount(call, 1, 1);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            context.emitDiscardedValue(engine);
            return { kind: "void", cpp: "" };
        }

        case "enableShaderMaterialPipelineSharing": {
            assertPinnedPipelineSharing();
            context.expectArgumentCount(call, 0, 0);
            return { kind: "void", cpp: "" };
        }

        case "enableKtx2WorkerDecoding": {
            assertPinnedKtx2WorkerDecoding();
            context.expectArgumentCount(call, 0, 1);
            const options = call.arguments[0];
            if (options)
                context.emitDiscardedValue(context.compileValue(options));
            return { kind: "void", cpp: "" };
        }

        case "enableShaderMaterialUniformCaching": {
            assertPinnedUniformCaching();
            context.expectArgumentCount(call, 0, 0);
            return {
                kind: "void",
                cpp: "bbl::enable_shader_uniform_caching()",
            };
        }

        case "createSceneContext": {
            context.expectArgumentCount(call, 1, 2);
            const engine = context.compileValue(argumentAt(call, 0));
            if (engine.kind !== "surface") {
                context.expectKind(engine, "engine", argumentAt(call, 0));
            }
            const defaultRenderTask =
                context.intrinsicOptions.compileSceneDefaultRenderTask(
                    call.arguments[1],
                );
            // A run-time choice may go either way.
            if (defaultRenderTask.known !== true)
                context.admissions.noteTextSceneLifecycle(
                    call,
                    "Text requires the default scene render task; empty and custom text task execution is not represented.",
                );
            if (defaultRenderTask.known !== false)
                context.admissions.noteTemporalRecordBoundary(
                    call,
                    "implicit default scene passes",
                    "always",
                );
            const samples = engine.msaaSamples ?? 4;
            const create = ENGINE_OPERATIONS.createSceneContext.spell(
                engine.cpp,
                [engine.cpp],
            );
            return {
                kind: "scene",
                ...(engine.kind === "engine"
                    ? { scenePrimarySurface: true as const }
                    : {}),
                ...(engine.surfaceCanvas
                    ? { surfaceCanvas: true as const }
                    : {}),
                cpp:
                    defaultRenderTask.known === true && samples === 4
                        ? create
                        : `bbl::configure_scene_render_defaults(${create}, ${defaultRenderTask.cpp}, ${engineSampleCountCpp(engine)})`,
                sceneEnvironmentState: {
                    rotationSet: false,
                    hasTexturedSkybox: false,
                },
                sceneTopologyState: { lights: [] },
                engineCpp: engine.engineCpp ?? engine.cpp,
                ...(engine.msaaSamples
                    ? {
                          msaaSamples: engine.msaaSamples,
                      }
                    : {}),
            };
        }

        case "createOverlayScene": {
            context.expectArgumentCount(call, 2, 2);
            const base = compileOverlayBase(context, argumentAt(call, 0));
            const targets = compileOverlayTargets(
                context,
                base,
                argumentAt(call, 1),
            );
            context.admissions.noteTemporalRecordBoundary(
                call,
                "implicit default scene passes",
                "always",
            );
            const create = `bbl::create_overlay_scene(${base.cpp}, ${targets})`;
            return {
                kind: "scene",
                ...(base.scenePrimarySurface
                    ? { scenePrimarySurface: true as const }
                    : {}),
                cpp: create,
                sceneEnvironmentState: {
                    rotationSet: false,
                    hasTexturedSkybox: false,
                },
                sceneTopologyState: { lights: [] },
                engineCpp: context.requireEngine(base, call),
                ...(base.msaaSamples ? { msaaSamples: base.msaaSamples } : {}),
            };
        }

        case "createFrameGraphContext": {
            context.expectArgumentCount(call, 1, 2);
            const surface = context.compileValue(argumentAt(call, 0));
            context.expectKind(surface, "engine", argumentAt(call, 0));
            const options = call.arguments[1]
                ? context.expectObjectLiteral(call.arguments[1])
                : undefined;
            if (options) {
                validateObjectProperties(
                    context,
                    options,
                    ["name", "clearColor", "update"],
                    "A frame-graph context supports name, clearColor, and update.",
                );
            }
            const update = options
                ? context.objectProperty(options, "update")
                : undefined;
            context.reachFeature("renderer:frame-graph", call);
            const nativeContext =
                context.allocateTemporaryCppName("frame_graph");
            context.emit({
                kind: "declaration",
                type: "auto",
                name: nativeContext,
                initializer: `bbl::create_frame_graph_context(${surface.cpp})`,
            });
            if (update) {
                context.emit({
                    kind: "expression",
                    code: `bbl::on_frame_graph_update(${nativeContext}, ${context.callbacks.compileFrameCallback(update)});`,
                });
            }
            return {
                kind: "frame-graph-context",
                cpp: nativeContext,
                engineCpp: surface.engineCpp ?? surface.cpp,
                ...(surface.msaaSamples
                    ? { msaaSamples: surface.msaaSamples }
                    : {}),
                sceneEnvironmentState: {
                    rotationSet: false,
                    hasTexturedSkybox: false,
                },
            };
        }

        case "createRenderTarget": {
            context.expectArgumentCount(call, 1, 1);
            const engine = context.requireDefaultEngine(call);
            const options = context.intrinsicOptions.compileRenderTargetOptions(
                argumentAt(call, 0),
            );
            context.reachFeature("frame-graph:resources", call);
            return {
                kind: "render-target",
                cpp: `bbl::create_render_target(${engine}, ${options.cpp})`,
                engineCpp: engine,
                renderTargetSignature: options.signature,
            };
        }

        case "createRenderTargetTexture":
        case "createSurfaceRenderTargetTexture": {
            context.expectArgumentCount(call, 2, 3);
            const provider = call.arguments[2];
            const engineValue = context.compileValue(argumentAt(call, 0));
            context.expectKind(engineValue, "engine", argumentAt(call, 0));
            const engine = provider
                ? context.bindings.pinValueToTemporary(
                      engineValue,
                      "render_target_engine",
                      argumentAt(call, 0),
                  )
                : engineValue;
            const options = context.intrinsicOptions.compileRenderTargetOptions(
                argumentAt(call, 1),
            );
            const surfaceSized =
                importedName === "createSurfaceRenderTargetTexture";
            if (surfaceSized) {
                context.reachFeature("frame-graph:surface-target", call);
                context.reachFeature("engine:gpu-retirement", call);
            }
            if ((options.surface !== undefined) !== surfaceSized) {
                context.fail(
                    call,
                    `${importedName} requires ${surfaceSized ? "surface-backed" : "fixed pixel"} dimensions.`,
                );
            }
            if (options.surface)
                context.expectSameEngine(engine, options.surface, call);
            let optionsCpp = options.cpp;
            let sampleDepth = "false";
            if (provider) {
                const descriptor = context.allocateTemporaryCppName(
                    "render_target_options",
                );
                context.emit({
                    kind: "declaration",
                    type: "bbl::RenderTargetOptions",
                    name: descriptor,
                    initializer: optionsCpp,
                });
                sampleDepth = compileDepthSampler(context, provider);
                context.emit({
                    kind: "expression",
                    code: `${descriptor}.sampled_depth = ${sampleDepth};`,
                });
                optionsCpp = descriptor;
            }
            if (
                knownCondition(sampleDepth) === true &&
                (!options.signature.depthFormat ||
                    options.signature.samples !== 1)
            ) {
                context.fail(
                    call,
                    "withSampledDepthTexture requires a single-sample depth attachment.",
                );
            }
            if (!options.hasColor && knownCondition(sampleDepth) !== true) {
                context.fail(
                    call,
                    "A colorless render-target texture requires withSampledDepthTexture.",
                );
            }
            for (const feature of ENGINE_OPERATIONS.createRenderTargetTexture
                .features)
                context.reachFeature(feature, call);
            return {
                kind: "render-target-texture",
                cpp: ENGINE_OPERATIONS.createRenderTargetTexture.spell(
                    engine.cpp,
                    [engine.cpp, optionsCpp, surfaceSized ? "true" : undefined],
                ),
                renderTextureSource: "render-target",
                renderTargetSignature: options.signature,
                // `rtt.ts` hands back the colour attachment when the
                // descriptor declared one and the depth attachment
                // otherwise, so a colourless target's texture samples
                // depth. The `.texture` read carries this through.
                ...(options.hasColor ? {} : { isDepthTexture: true as const }),
                engineCpp: engine.engineCpp ?? engine.cpp,
            };
        }

        case "onRenderTargetTextureResize": {
            context.expectArgumentCount(call, 2, 2);
            const target = context.compileValue(argumentAt(call, 0));
            context.expectKind(target, "render-target-texture", call);
            const engine = context.requireEngine(target, call);
            context.reachFeature("frame-graph:resources", call);
            context.reachFeature("frame-graph:surface-target", call);
            context.reachFeature("engine:gpu-retirement", call);
            return {
                kind: "data",
                cpp: `bbl::on_render_target_texture_resize(${engine}, ${target.cpp}, ${context.callbacks.compileVoidCallback(argumentAt(call, 1))})`,
                dataType: { kind: "function", parameters: [], identity: true },
            };
        }

        case "disposeRenderTargetTexture": {
            context.expectArgumentCount(call, 1, 1);
            const target = context.compileValue(argumentAt(call, 0));
            context.expectKind(target, "render-target-texture", call);
            context.reachFeature("frame-graph:resources", call);
            context.reachFeature("frame-graph:target-disposal", call);
            return {
                kind: "void",
                cpp: `bbl::dispose_render_target_texture(${context.requireEngine(target, call)}, ${target.cpp})`,
            };
        }

        case "enableRenderTaskMeshRefresh": {
            context.expectArgumentCount(call, 1, 1);
            const task = context.compileValue(argumentAt(call, 0));
            context.expectKind(task, "task", call);
            if (!task.renderTask)
                context.fail(
                    call,
                    "Mesh refresh requires a retained render task.",
                );
            reachRenderer(context, call);
            context.reachFeature("frame-graph:task-mesh-refresh", call);
            return {
                kind: "void",
                cpp: `bbl::enable_render_task_mesh_refresh(${context.requireEngine(task, call)}, ${task.cpp})`,
            };
        }

        case "enableRenderTaskTransmission":
            return compileRenderTaskTransmission(context, call);

        case "removeMeshFromTask": {
            context.expectArgumentCount(call, 2, 2);
            const task = context.compileValue(argumentAt(call, 0));
            context.expectKind(task, "task", argumentAt(call, 0));
            const mesh = context.compileValue(argumentAt(call, 1));
            context.expectKind(mesh, "mesh", argumentAt(call, 1));
            context.expectSameEngine(task, mesh, call);
            reachRenderer(context, call);
            context.reachFeature("frame-graph:task-mesh-removal", call);
            return {
                kind: "void",
                cpp: `bbl::remove_render_task_mesh(${context.requireEngine(task, call)}, ${task.cpp}, ${mesh.cpp})`,
            };
        }

        case "createRenderTask": {
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 1));
            const scene = context.compileValue(argumentAt(call, 2));
            context.expectKind(engine, "engine", argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 2));
            context.expectSameEngine(engine, scene, call);
            const options = context.intrinsicOptions.compileRenderTaskOptions(
                argumentAt(call, 0),
            );
            reachRenderer(context, call);
            return {
                kind: "task",
                cpp: ENGINE_OPERATIONS.createRenderTask.spell(engine.cpp, [
                    options.cpp,
                    engine.cpp,
                    scene.cpp,
                ]),
                renderTask: true,
                ...(options.singleSampleTarget
                    ? { singleSampleTarget: true as const }
                    : {}),
                engineCpp: engine.engineCpp ?? engine.cpp,
            };
        }

        case "createGeometryRendererTask": {
            context.admissions.noteTemporalRecordBoundary(
                call,
                "geometry-output task preparation",
                "always",
            );
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 1));
            const scene = context.compileValue(argumentAt(call, 2));
            context.expectKind(engine, "engine", argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 2));
            context.expectSameEngine(engine, scene, call);
            const compiled =
                context.intrinsicOptions.compileGeometryTaskOptions(
                    argumentAt(call, 0),
                );
            context.sceneManifest.recordGeometryOutputTask(compiled.manifest);
            reachRenderer(context, call);
            return {
                kind: "task",
                cpp:
                    `bbl::create_geometry_renderer_task(` +
                    `${engine.cpp}, ${scene.cpp}, ` +
                    `${compiled.cpp})`,
                engineCpp: engine.engineCpp ?? engine.cpp,
                geometryTask: compiled.manifest,
            };
        }

        case "enableGeometryVelocity":
            return compileEnableGeometryVelocity(context, call);

        case "createCopyToTextureTask": {
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 1));
            const scene = context.compileValue(argumentAt(call, 2));
            context.expectKind(engine, "engine", argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 2));
            context.expectSameEngine(engine, scene, call);
            const options = context.intrinsicOptions.compileCopyTaskOptions(
                argumentAt(call, 0),
            );
            reachRenderer(context, call);
            return {
                kind: "task",
                cpp:
                    `bbl::create_copy_to_texture_task(` +
                    `${engine.cpp}, ${scene.cpp}, ${options})`,
                engineCpp: engine.engineCpp ?? engine.cpp,
                copyTask: true,
            };
        }

        case "createDepthResolveTask": {
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 1));
            const scene = context.compileValue(argumentAt(call, 2));
            context.expectKind(engine, "engine", argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 2));
            context.expectSameEngine(engine, scene, call);
            const options =
                context.intrinsicOptions.compileDepthResolveTaskOptions(
                    argumentAt(call, 0),
                );
            reachRenderer(context, call);
            context.reachFeature("frame-graph:depth-resolve", call);
            return {
                kind: "task",
                cpp:
                    `bbl::create_depth_resolve_task(` +
                    `${engine.cpp}, ${scene.cpp}, ${options})`,
                engineCpp: engine.engineCpp ?? engine.cpp,
            };
        }

        default:
            if (isScreenSpaceIntrinsic(importedName)) {
                return compileScreenSpaceIntrinsic(context, importedName, call);
            }
            if (isSsaoIntrinsic(importedName)) {
                return compileSsaoIntrinsic(context, importedName, call, () =>
                    compileTaskEngineAndScene(
                        context,
                        importedName,
                        call,
                        "the AO frame function reads the scene renderer's camera matrices.",
                    ),
                );
            }
            return compilePostProcessIntrinsic(context, importedName, call);
    }
}

/**
 * A screen-space effect task. The pin builds it over the scene's own
 * camera math and two ordinary post-process passes, so it reaches the scene
 * renderer and the post-process family beside its own; a call with no scene
 * has no camera to reconstruct depth through and is refused.
 */
/**
 * The `(config, engine, scene?)` tail every frame-graph task factory takes:
 * the engine compiled and checked, the scene compiled and matched to it
 * when given, and the renderer or the bare frame graph reached accordingly.
 * A factory whose frame function reads the scene renderer requires the
 * scene and names why.
 */
function compileTaskEngineAndScene(
    context: EngineIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
    sceneRequired?: string,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 1));
    context.expectKind(engine, "engine", argumentAt(call, 1));
    if (!call.arguments[2] && sceneRequired) {
        context.fail(
            call,
            `${importedName} without a scene is not supported: ${sceneRequired}`,
        );
    }
    const scene = call.arguments[2]
        ? context.compileValue(call.arguments[2])
        : undefined;
    if (scene) {
        context.expectKind(scene, "scene", argumentAt(call, 2));
        context.expectSameEngine(engine, scene, call);
        reachRenderer(context, call);
    } else {
        context.reachFeature("renderer:frame-graph", call);
    }
    context.reachFeature("frame-graph:resources", call);
    context.reachFeature("renderer:post-process", call);
    return engine;
}

function compileScreenSpaceIntrinsic(
    context: EngineIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value {
    const engine = compileTaskEngineAndScene(
        context,
        importedName,
        call,
        "the frame function reads the scene renderer's camera matrices.",
    );
    context.reachFeature("renderer:screen-space", call);
    const compiled = compileScreenSpaceTaskOptions(
        context,
        importedName,
        argumentAt(call, 0),
        context.sceneManifest.screenSpaceTasks.length,
    );
    context.sceneManifest.recordScreenSpaceTask(compiled.manifest);
    return {
        kind: "task",
        cpp:
            `bbl::create_screen_space_task_${compiled.manifest.taskIndex}(` +
            `${engine.cpp}, ${compiled.argumentsCpp})`,
        engineCpp: engine.engineCpp ?? engine.cpp,
        screenSpaceTask: compiled.manifest,
    };
}

/**
 * Every post-process pass is the same task with a different composed stage, so
 * one case serves all of them: the effect table names which factories exist,
 * and the options compiler reads the rest out of the descriptor. Reach order
 * is the generated shader table's index order, which is why the index comes
 * from how many passes the scene has already reached.
 */
function compilePostProcessIntrinsic(
    context: EngineIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    const effect = postProcessEffect(importedName);
    const composite = postProcessComposite(importedName);
    if (!effect && !composite) {
        return undefined;
    }
    if (effect?.internal) {
        // The pin marks these `@internal`: they exist for a composite to
        // build, and their config carries textures a caller has no way to
        // make. Refusing by name says so, rather than failing later on one.
        context.fail(
            call,
            `'${importedName}' is a composite's own pass, not a scene entry ` +
                "point.",
        );
    }
    const engine = compileTaskEngineAndScene(context, importedName, call);
    if (composite) {
        const built = compilePostProcessCompositeOptions(
            context,
            importedName,
            argumentAt(call, 0),
            context.sceneManifest.postProcessComposites.length,
        );
        context.sceneManifest.recordPostProcessComposite(built.manifest, call);
        for (const task of built.sourceTasks) {
            context.expectSameEngine(engine, task, call);
        }
        return {
            kind: "task",
            cpp: `bbl::create_composite_post_process_task_${
                built.manifest.compositeIndex
            }(${engine.cpp}, ${built.cpp})`,
            engineCpp: engine.engineCpp ?? engine.cpp,
            postProcessComposite: built.manifest,
        };
    }
    const compiled = compilePostProcessTaskOptions(
        context,
        importedName,
        argumentAt(call, 0),
        context.sceneManifest.postProcessTasks.length,
    );
    context.sceneManifest.recordPostProcessTask(compiled.manifest);
    return {
        kind: "task",
        cpp: `bbl::create_post_process_task(${engine.cpp}, ${compiled.cpp})`,
        engineCpp: engine.engineCpp ?? engine.cpp,
        postProcessTask: compiled.manifest,
    };
}
