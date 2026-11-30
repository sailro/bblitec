import {
    attachControlCpp,
    cameraControlOptionsCpp,
    ENGINE_OPERATIONS,
    FOG_OPTIONS,
    liveTaskAddCpp,
    recordSceneLight,
} from "../../engine-operations.js";
import { EmissionSet, writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import type { Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import { validateObjectProperties } from "../option-helpers.js";
import {
    type CameraDeferralContext,
    compileCameraDeferralOptions,
} from "./gizmo.js";

export interface SceneIntrinsicContext
    extends
        IntrinsicCallContext,
        CameraDeferralContext,
        Pick<
            LoweringServices,
            | "engineLifecycle"
            | "bindings"
            | "admissions"
            | "compileNumber"
            | "compileColor3"
            | "evaluator"
            | "unwrap"
            | "expectObjectLiteral"
            | "objectProperty"
            | "expectSameEngine"
            | "callbacks"
            | "captureManagedClosureLines"
            | "useNativeValue"
            | "compileStringLiteral"
            | "dataLowerer"
            | "emit"
            | "allocateTemporaryCppName"
            | "asyncActivations"
            | "sceneManifest"
            | "requireEngine"
            | "ensureDefaultRenderTask"
            | "compileSceneRegistration"
            | "fail"
        > {}

/** A dispose callback joins the scene's native list (`bbl::on_scene_dispose`); a
 * repeated registration allocates no generation-owned composition row. */
export const runtimeOnlySceneIntrinsics: ReadonlySet<string> = new EmissionSet([
    "onSceneDispose",
]);

export function compileSceneIntrinsic(
    context: SceneIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    const recovery = context.engineLifecycle.compileDeviceRecoveryIntrinsic(
        importedName,
        call,
    );
    if (recovery) return recovery;
    if (
        [
            "unregisterScene",
            "addToScene",
            "removeFromScene",
            "addTask",
            "addTaskAtStart",
            "addTaskAfter",
            "removeTask",
        ].includes(importedName)
    ) {
        context.admissions.noteTemporalRecordBoundary(
            call,
            `${importedName} after scene registration`,
        );
    }
    if (importedName === "rebuildSceneRenderables") {
        context.admissions.noteTemporalRecordBoundary(
            call,
            importedName,
            "always",
        );
        context.admissions.noteMaterialColorRenderBoundary(
            call,
            importedName,
            true,
        );
    }
    switch (importedName) {
        case "addToScene": {
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            const resource = context.compileValue(argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            if (
                resource.kind !== "asset" &&
                resource.kind !== "asset-entity" &&
                !(
                    resource.kind === "asset-root" &&
                    (resource.assetRootClone || resource.soleAssetEntity)
                ) &&
                resource.kind !== "mesh" &&
                resource.kind !== "light" &&
                resource.kind !== "camera" &&
                resource.kind !== "scene-node" &&
                resource.kind !== "transform-node"
            ) {
                context.fail(
                    argumentAt(call, 1),
                    `addToScene supports asset, entity, mesh, light, camera, and transform-node values, received ${resource.kind}.`,
                );
            }
            context.expectSameEngine(scene, resource, call);
            if (resource.kind !== "camera" && resource.kind !== "light") {
                context.admissions.noteMaterialColorRenderBoundary(
                    call,
                    "adding material groups after registration",
                );
            }
            if (resource.kind === "light")
                recordSceneLight(context.sceneManifest, scene, resource);
            // A container's entity takes the pin's entity walk alone: its
            // animation groups, per-frame tick, camera and clear colour
            // belong to the container arm, which a scene iterating
            // `entities` never reaches.
            return {
                kind: "void",
                cpp:
                    resource.kind === "camera"
                        ? ""
                        : resource.kind === "asset-entity" ||
                            resource.kind === "asset-root"
                          ? `bbl::add_asset_entities(` +
                            `${scene.cpp}, ${resource.cpp})`
                          : ENGINE_OPERATIONS.addToScene.spell(scene.cpp, [
                                scene.cpp,
                                resource.cpp,
                            ]),
            };
        }

        case "removeFromScene": {
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            const resource = context.compileValue(argumentAt(call, 1));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            // The pinned removal accepts the same union as addToScene. Mesh
            // retirement, light topology and child recursion retain their
            // concrete handle dispatch in the native implementation.
            if (
                ![
                    "mesh",
                    "light",
                    "scene-node",
                    "transform-node",
                    "asset-root",
                ].includes(resource.kind)
            ) {
                context.fail(
                    argumentAt(call, 1),
                    `removeFromScene supports mesh, light and scene-node values, received ${resource.kind}.`,
                );
            }
            context.expectSameEngine(scene, resource, call);
            if (resource.kind === "light") {
                context.sceneManifest.removeSceneLight(scene, resource);
            }
            if (
                ["scene-node", "transform-node", "asset-root"].includes(
                    resource.kind,
                )
            )
                context.reachFeature("scene:node-transforms", call);
            context.reachFeature("scene:remove", call);
            return {
                kind: "void",
                cpp:
                    `bbl::remove_from_scene(` +
                    `${scene.cpp}, ${resource.cpp})`,
            };
        }

        case "onBeforeRender": {
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.onBeforeRender.spell(scene.cpp, [
                    scene.cpp,
                    context.callbacks.compileFrameCallback(
                        argumentAt(call, 1),
                        "double-delta",
                    ),
                ]),
            };
        }

        case "onSceneDispose": {
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.onSceneDispose.spell(scene.cpp, [
                    scene.cpp,
                    context.callbacks.compileVoidCallback(argumentAt(call, 1)),
                ]),
            };
        }

        case "addTaskAfter": {
            context.expectArgumentCount(call, 3, 3);
            const argument = (index: number) =>
                context.bindings.pinValueToTemporary(
                    context.compileValue(argumentAt(call, index)),
                    "task_after_argument",
                    argumentAt(call, index),
                );
            const scene = argument(0),
                task = argument(1),
                after = argument(2);
            if (scene.kind !== "scene" && scene.kind !== "frame-graph-context")
                context.fail(
                    argumentAt(call, 0),
                    `addTaskAfter requires a scene or frame-graph context, received ${scene.kind}.`,
                );
            context.expectKind(task, "task", argumentAt(call, 1));
            context.expectKind(after, "task", argumentAt(call, 2));
            context.expectSameEngine(scene, task, call);
            context.expectSameEngine(scene, after, call);
            if (
                context.isRuntimeResourceConstruction() ||
                context.engineLifecycle.engineHasStarted() ||
                context.admissions.temporalSceneRegistration
            ) {
                context.fail(
                    call,
                    "addTaskAfter requires initial setup before scene or frame-graph registration; native runtime task attachment is not represented.",
                );
            }
            context.reachFeature("renderer:geometry-output", call);
            const defaultTask =
                scene.kind === "scene"
                    ? context.ensureDefaultRenderTask(scene, call)
                    : undefined;
            const target = defaultTask?.sceneCpp ?? scene.cpp;
            const insertion = `bbl::add_task_after(${target}, ${task.cpp}, ${after.cpp})`;
            return {
                kind: "void",
                cpp: defaultTask
                    ? `${defaultTask.setup};\n        ${insertion}`
                    : insertion,
            };
        }

        case "addTask":
        case "addTaskAtStart": {
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            const task = context.compileValue(argumentAt(call, 1));
            if (
                scene.kind !== "scene" &&
                scene.kind !== "frame-graph-context"
            ) {
                context.fail(
                    argumentAt(call, 0),
                    `addTask requires a scene or frame-graph context, received ${scene.kind}.`,
                );
            }
            if (task.kind === "compute-task")
                context.reachFeature("compute:frame-graph", call);
            else context.expectKind(task, "task", argumentAt(call, 1));
            context.expectSameEngine(scene, task, call);
            const defaultTask =
                scene.kind === "scene"
                    ? context.ensureDefaultRenderTask(scene, call)
                    : undefined;
            const sceneCpp = defaultTask?.sceneCpp ?? scene.cpp;
            // A scene may be registered already: the pin records a task
            // added to its built graph only through buildFrameGraphTask,
            // and the native add checks at run time whether it is.
            const live = scene.kind === "scene" && task.kind === "task";
            if (live) context.reachFeature("frame-graph:live-task-add", call);
            const taskCall = live
                ? liveTaskAddCpp(
                      sceneCpp,
                      task.cpp,
                      importedName === "addTaskAtStart",
                  )
                : importedName === "addTaskAtStart"
                  ? `bbl::add_task_at_start(${sceneCpp}, ${task.cpp})`
                  : `bbl::add_task(${sceneCpp}, ${task.cpp})`;
            return {
                kind: "void",
                cpp: defaultTask
                    ? `${defaultTask.setup};\n        ${taskCall}`
                    : taskCall,
            };
        }

        case "registerFrameGraphContext": {
            context.expectArgumentCount(call, 1, 1);
            const frameGraph = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                frameGraph,
                "frame-graph-context",
                argumentAt(call, 0),
            );
            context.admissions.noteTemporalRecordBoundary(
                call,
                importedName,
                "registration",
                frameGraph,
            );
            return {
                kind: "void",
                cpp: `bbl::register_frame_graph_context(${frameGraph.cpp})`,
            };
        }

        case "attachControl":
        case "attachFreeControl":
        case "attachConfigurableFreeControl": {
            const configurable =
                importedName === "attachConfigurableFreeControl";
            // Only the ArcRotate hook takes a fourth argument: the pinned
            // `AttachControlOptions` bag of camera-deferral callbacks,
            // compiled as live predicates over the registered dispatcher.
            // `attachFreeControl` declares no such parameter.
            context.expectArgumentCount(
                call,
                2,
                importedName === "attachControl" || configurable ? 4 : 3,
            );
            const camera = context.compileValue(argumentAt(call, 0));
            const sceneArgument =
                call.arguments.length >= 3
                    ? argumentAt(call, 2)
                    : argumentAt(call, 1);
            const scene = context.compileValue(sceneArgument);
            context.expectKind(camera, "camera", argumentAt(call, 0));
            context.expectKind(scene, "scene", sceneArgument);
            context.expectSameEngine(camera, scene, call);
            context.admissions.noteTextCameraControl(
                call,
                camera,
                importedName === "attachControl",
            );
            const deferrals =
                !configurable && call.arguments[3]
                    ? compileCameraDeferralOptions(context, call.arguments[3])
                    : [];
            if (importedName !== "attachControl") {
                for (const feature of ENGINE_OPERATIONS.attachFreeControl
                    .features)
                    context.reachFeature(feature, call);
            }
            let configuration = "bbl::ConfigurableFreeControlOptions{}";
            if (configurable) {
                context.reachFeature("camera:configurable-free", call);
                const options = call.arguments[3]
                    ? context.expectObjectLiteral(call.arguments[3])
                    : undefined;
                const names = [
                    "upKeys",
                    "downKeys",
                    "fastKeys",
                    "fastMultiplier",
                ] as const;
                if (options)
                    validateObjectProperties(
                        context,
                        options,
                        names,
                        "configurable free camera controls",
                    );
                const fields = names.map((name) => {
                    const value = options
                        ? context.objectProperty(options, name)
                        : undefined;
                    if (!value) return "std::nullopt";
                    if (name === "fastMultiplier")
                        return context.compileNumber(value, "double");
                    const literal = context.unwrap(value);
                    if (!ts.isArrayLiteralExpression(literal))
                        return context.fail(
                            value,
                            "Configurable camera key lists require array literals.",
                        );
                    return `std::vector<std::string>{${literal.elements
                        .map((key) => context.compileStringLiteral(key))
                        .map((key) => JSON.stringify(key))
                        .join(", ")}}`;
                });
                configuration = `bbl::ConfigurableFreeControlOptions{${fields.join(", ")}}`;
            }
            const engine = context.requireEngine(camera, call);
            const deferral = (member: string): string =>
                deferrals.find((entry) => entry.member === member)?.cpp ?? "{}";
            const options = cameraControlOptionsCpp([
                deferral("should_handle_pointer_down"),
                deferral("external_drag_active"),
                deferral("external_pick_pending"),
            ]);
            return {
                kind: "data",
                cpp: configurable
                    ? `bbl::attach_configurable_free_control(${engine}, ${camera.cpp}, ${scene.cpp}, ${configuration})`
                    : importedName === "attachFreeControl"
                      ? ENGINE_OPERATIONS.attachFreeControl.spell(engine, [
                            camera.cpp,
                            undefined,
                            scene.cpp,
                        ])
                      : attachControlCpp(
                            engine,
                            camera.cpp,
                            scene.cpp,
                            options,
                        ),
                dataType: { kind: "function", parameters: [] },
            };
        }

        case "setEnvironmentRotation": {
            context.admissions.noteTemporalRecordBoundary(
                call,
                "setEnvironmentRotation invalidates source-task caches beyond the retained key fields",
                "always",
            );
            // src/scene/set-environment-rotation.ts stores the Y rotation on
            // the scene and registers the environment uniform/skybox patch.
            // Native carries the same scalar in EnvironmentState; its shared
            // scene block and composed IBL shader already consume it.
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            if (scene.sceneEnvironmentState!.hasTexturedSkybox) {
                context.fail(
                    call,
                    "setEnvironmentRotation is currently lowered without a textured environment skybox; rotating one requires native skybox rotation support.",
                );
            }
            writable(scene.sceneEnvironmentState!).rotationSet = true;
            return {
                kind: "void",
                cpp:
                    `${scene.cpp}.environment.rotation_y = ` +
                    context.compileNumber(argumentAt(call, 1), "float"),
            };
        }

        // src/flow-graph/scene-flow-graph-pointer.ts: the explicit opt-in
        // that installs the canvas press/release bridge and the GPU picker
        // once a pointer-receiving graph is attached, and re-evaluates on
        // every later attach. Awaited upstream because the picker is a
        // dynamic import; the awaited value is void.
        case "enableFlowGraphPointerPicking": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            context.reachFeature("flow-graph:interactivity", call);
            context.reachFeature("picking:gpu", call);
            return {
                kind: "void",
                cpp: `bbl::enable_flow_graph_pointer_picking(${scene.cpp})`,
                ...(scene.engineCpp ? { engineCpp: scene.engineCpp } : {}),
            };
        }

        case "enableMirroredMeshes": {
            // src/mesh/enable-mirrored-meshes.ts: the opt-in that reaches
            // the winding resolution through a dynamic import, so a scene
            // that never calls it composes none of it. Awaited upstream
            // because that import is; the awaited value is void.
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            context.reachFeature("mesh:mirrored", call);
            return {
                kind: "void",
                cpp: `bbl::enable_mirrored_meshes(${scene.cpp})`,
                ...(scene.engineCpp ? { engineCpp: scene.engineCpp } : {}),
            };
        }

        case "setFog": {
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            const config = context.expectObjectLiteral(argumentAt(call, 1));
            const property = (name: string): ts.Expression => {
                const expression = context.objectProperty(config, name);
                if (!expression) {
                    context.fail(
                        config,
                        `setFog requires a '${name}' property.`,
                    );
                }
                return expression;
            };
            const modeExpression = property("mode");
            // This adapter snapshots the numeric fields. A fresh literal and
            // its fresh color array cannot subsequently be mutated through an
            // alias; retained bags need their own live object carrier first.
            if (
                !ts.isObjectLiteralExpression(
                    context.unwrap(argumentAt(call, 1)),
                ) ||
                !ts.isArrayLiteralExpression(context.unwrap(property("color")))
            ) {
                context.admissions.noteTemporalAdmissionFailure(
                    argumentAt(call, 1),
                    "TAA requires setFog to receive a fresh inline config with an inline color array; " +
                        "named or aliased fog objects do not yet retain their identity and live fields.",
                );
            }
            const mode = context.compileValue(modeExpression);
            if (
                mode.kind !== "number" ||
                mode.staticNumber === undefined ||
                !FOG_OPTIONS.choices?.mode?.includes(mode.staticNumber)
            ) {
                context.fail(
                    modeExpression,
                    "setFog mode must be a static 0 (none), 1 (exp), 2 (exp2), or 3 (linear) literal.",
                );
            }
            for (const feature of ENGINE_OPERATIONS.setFog.features)
                context.reachFeature(feature, call);
            const fields = new Map<string, string>([
                ["mode", `${mode.staticNumber}.0f`],
                [
                    "density",
                    context.compileNumber(property("density"), "float"),
                ],
                ["start", context.compileNumber(property("start"), "float")],
                ["end", context.compileNumber(property("end"), "float")],
                ["color", context.compileColor3(property("color"))],
            ]);
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.setFog.spell(scene.cpp, [
                    scene.cpp,
                    FOG_OPTIONS.initializer(
                        FOG_OPTIONS.fields((name) => fields.get(name), "float"),
                    ),
                ]),
            };
        }

        case "setClipPlane": {
            // src/scene/scene-ubo-extras.ts, `setFog`'s sibling: the plane
            // is stored on the scene and the writer that puts it in the
            // scene UBO's own `clipPlane` lane is registered. The pin makes
            // importing the setter the opt-in that pulls those bytes in --
            // "keeping those bytes out of scenes that never clip" -- so the
            // feature is reached at the same call, and the lane a scene
            // never writes stays the zero its block was packed with.
            context.expectArgumentCount(call, 2, 2);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            context.reachFeature("renderer:clip-plane", call);
            return {
                kind: "void",
                cpp:
                    `bbl::set_scene_clip_plane(${scene.cpp}, ` +
                    `${context.evaluator.compileVec4(argumentAt(call, 1))})`,
            };
        }

        case "registerScene": {
            context.expectArgumentCount(call, 1, 1);
            let scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            // The native registration takes the scene by reference, so a
            // scene the argument creates is held first.
            if (ts.isCallExpression(context.unwrap(argumentAt(call, 0)))) {
                const held =
                    context.allocateTemporaryCppName("registered_scene");
                context.emit({
                    kind: "declaration",
                    type: "auto",
                    name: held,
                    initializer: scene.cpp,
                });
                scene = { ...scene, cpp: held };
            }
            context.admissions.noteTemporalRecordBoundary(
                call,
                importedName,
                "registration",
                scene,
            );
            return {
                kind: "void",
                cpp: context.compileSceneRegistration(scene, call),
            };
        }

        case "unregisterScene": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: `bbl::unregister_scene(${scene.cpp})`,
            };
        }

        case "disposeScene": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: `bbl::dispose_scene(${scene.cpp})`,
            };
        }

        case "getFrameGraph": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            // A native scene copy shares its state, task list included.
            return {
                kind: "frame-graph",
                cpp: scene.cpp,
                ...(scene.engineCpp ? { engineCpp: scene.engineCpp } : {}),
            };
        }

        case "removeTask": {
            context.expectArgumentCount(call, 2, 2);
            const argument = (index: number) =>
                context.bindings.pinValueToTemporary(
                    context.compileValue(argumentAt(call, index)),
                    "removed_task_argument",
                    argumentAt(call, index),
                );
            const target = argument(0),
                task = argument(1);
            if (
                target.kind !== "scene" &&
                target.kind !== "frame-graph" &&
                target.kind !== "frame-graph-context"
            )
                context.fail(
                    argumentAt(call, 0),
                    `removeTask requires a scene, its frame graph or a frame-graph context, received ${target.kind}.`,
                );
            if (task.kind !== "compute-task")
                context.expectKind(task, "task", argumentAt(call, 1));
            context.expectSameEngine(target, task, call);
            context.reachFeature("frame-graph:task-removal", call);
            return {
                kind: "boolean",
                cpp: `bbl::remove_task(${target.cpp}, ${task.cpp})`,
            };
        }

        case "buildFrameGraphTask": {
            context.expectArgumentCount(call, 2, 2);
            const frameGraph = context.compileValue(argumentAt(call, 0));
            context.expectKind(frameGraph, "frame-graph", argumentAt(call, 0));
            const task = context.compileValue(argumentAt(call, 1));
            context.expectKind(task, "task", argumentAt(call, 1));
            if (
                !task.renderTask &&
                !task.effectTask &&
                !task.ssaoTask &&
                !task.copyTask
            )
                context.fail(
                    argumentAt(call, 1),
                    "buildFrameGraphTask lowers render, effect render, SSAO and copy tasks.",
                );
            context.expectSameEngine(frameGraph, task, call);
            context.admissions.noteTemporalRecordBoundary(
                call,
                importedName,
                "always",
            );
            context.reachFeature("frame-graph:task-build", call);
            return {
                kind: "void",
                cpp: `bbl::build_frame_graph_task(${frameGraph.cpp}, ${task.cpp})`,
            };
        }

        case "rebuildSceneRenderables": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: `bbl::rebuild_scene_renderables(${scene.cpp})`,
            };
        }

        case "startEngine": {
            context.expectArgumentCount(call, 1, 1);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            for (const feature of ENGINE_OPERATIONS.startEngine.features)
                context.reachFeature(feature, call);
            const asynchronous =
                context.asyncActivations.compileAsyncEngineStart(engine, call);
            if (asynchronous) return asynchronous;
            // Upstream this returns to a continuation that runs alongside
            // the frames it just scheduled; here the call blocks, so the
            // statements after it are hoisted into the frame conductor's
            // deferred queue.
            context.engineLifecycle.markEngineStart(
                engine.engineCpp ?? engine.cpp,
                call,
            );
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.startEngine.spell(engine.cpp, [
                    engine.cpp,
                ]),
            };
        }

        case "setEngineSize": {
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            if (!engine.ownedEngineCpp)
                return context.fail(
                    call,
                    "Explicit engine size currently requires a realm-owned canvas.",
                );
            const width = context.compileNumber(argumentAt(call, 1), "double");
            const height = context.compileNumber(argumentAt(call, 2), "double");
            return {
                kind: "void",
                cpp: `bbl::set_engine_size(${engine.cpp}, ${width}, ${height})`,
            };
        }

        // `stopEngine` is the pin's own end of the render loop, and the
        // corpus reaches it from inside a zero-delay `setTimeout` -- the
        // freeze every physics scene pins its measured pose with. What it
        // means here is a flag the frame conductor reads.
        case "stopEngine": {
            context.expectArgumentCount(call, 1, 1);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.stopEngine.spell(engine.cpp, [
                    engine.cpp,
                ]),
            };
        }

        default:
            return undefined;
    }
}
