/**
 * Engine operation calls and handle-object method emission
 * (`call`, `valueMethod`, `partsTexture`, `method`).
 */
import type ts from "typescript";
import {
    gpuTextureViewCpp,
    TEXTURE2D_PARTS,
    texture2DFromPartsCpp,
} from "../compiler/data-sinks/resources.js";
import {
    audioEngineUnlockCpp,
    soundSourceCpp,
} from "../compiler/intrinsics/audio.js";
import { CHARACTER_CONTROLLER } from "../compiler/intrinsics/character-controller.js";
import {
    deviceSamplerCpp,
    SAMPLER_DESCRIPTOR_REFUSAL,
    samplerDescriptorMember,
} from "../compiler/intrinsics/sampler.js";
import { runtimeMeshCreationCpp } from "../compiler/runtime-construction.js";
import {
    lowerResizeSurface,
    surfaceResizeCpp,
} from "../compiler/surface-pixel-ratio.js";
import { readOften } from "../cpp-in-place.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    FRAME_TASK_METHODS,
    DEFAULT_TASK_SCENE_REGISTRATION,
    deviceRecoveryDisableCpp,
    engineCreationCpp,
    engineOperation,
    engineOptionsCpp,
    eventCallbackCpp,
    postProcessUniformsUpdateCpp,
    realmEngineCreationCpp,
    realmEngineStartCpp,
    requiredLimitsCpp,
    SPLAT_DATA_UPDATE,
    typedArrayElementCpp,
    type EngineCreationOptions,
} from "../engine-operations.js";
import { editGizmoDisposePointerCpp } from "../gizmo-shapes.js";
import {
    bagCallbackCpp,
    engineCallResult,
    gpuErrorListenerCpp,
    nativeCallbackCall,
    recordListenerCpp,
    requireEngineCpp,
    spellArgument,
    spelledField,
    vatHandleMethodCpp,
    type EngineEmissionOptions,
    type EngineOperand,
    type EngineSpelled,
} from "./emit-engine-args.js";
import {
    ENGINE_CALL_DISPATCH,
    ENGINE_METHOD_DISPATCH,
    STORE_SPELLING_KIND,
} from "./engine-dispatch.js";
import { spellPrepared } from "./engine-reach.js";
import {
    callbackFunction,
    detachCall,
    generationValue,
    isGenerationRecord,
    isSettledInPlaceAudio,
} from "./engine.js";
import {
    eventParameterUse,
    eventReaderRefusal,
    eventRecordCpp,
    recordEventCpp,
} from "./event-records.js";
import { heldTyped } from "./intrinsics.js";
import type { IrExpression, IrFunction } from "./model.js";
import { refuse } from "./refusal.js";

/** Spells an engine operation call (`EngineEmission.call`). */
export function emitEngineCall(
    options: EngineEmissionOptions,
    name: string,
    args: readonly EngineOperand[],
    node: ts.Node,
    expression: IrExpression,
    factoredInit?: string,
): EngineSpelled | undefined {
    const operation = engineOperation(name);
    if (!operation) return undefined;
    const isFactored =
        factoredInit !== undefined &&
        options.preparedCalls.get(expression)?.factored !== undefined;
    if (!isFactored && args.length < operation.required)
        refuse(
            node,
            `${name} takes at least ${operation.required} argument(s).`,
        );
    if (!isFactored && args.length > operation.parameters.length)
        refuse(
            node,
            `${name} takes at most ${operation.parameters.length} argument(s).`,
        );
    // The creation's limits the run reads off the record the
    // options hold (`IrEngineCreation.limitsAtRunTime`).
    const engineCreation = (): EngineCreationOptions => {
        const { limitsAtRunTime, samplesAtRunTime, ...known } =
            options.engineCreation;
        let result: EngineCreationOptions = known;
        if (samplesAtRunTime) {
            const msaa = args[1]?.field?.("msaaSamples");
            if (!msaa)
                refuse(node, "createEngine's msaaSamples are not read here.");
            const boxed = msaa.boxed?.() ?? `bbl::ir::Value(${msaa.cpp})`;
            result = {
                ...result,
                samples: `([](const bbl::ir::Value& v) -> std::uint32_t { if (v.is<bbl::ir::Undefined>()) return 0u; const double n = bbl::ir::to_number(v); if (n == 1.0) return 1u; if (n == 4.0) return 4u; throw std::runtime_error("Native engine lowering supports explicit msaaSamples: 1 or 4 only."); }(${boxed}))`,
            };
        }
        if (!limitsAtRunTime) return result;
        const limits = args[1]?.field?.("requiredLimits");
        const read =
            (limits && spelledField(limits, name).readOnce) ??
            refuse(node, "createEngine's requiredLimits are not read here.");
        return {
            ...result,
            requiredLimits: read((property) =>
                requiredLimitsCpp(
                    limitsAtRunTime.map((limit) => [
                        stringLiteral(limit),
                        `bbl::ir::to_number(${property(limit).cpp})`,
                    ]),
                ),
            ),
        };
    };
    if (options.realm && name === ENGINE_CALL_DISPATCH.createEngine) {
        const canvas = args[0];
        // In a worker application, the canvas as a value: an element
        // or an OffscreenCanvas, which `bbl::ir::create_realm_engine`
        // tells apart at run time. Otherwise the element; one held as
        // a value (a `RenderCanvas` parameter) checked at run time.
        const held =
            options.workers && canvas
                ? canvas.handle === undefined
                    ? canvas.cpp
                    : `bbl::ir::box_engine(${canvas.cpp})`
                : undefined;
        const element =
            held === undefined && canvas?.handle === "ui-element"
                ? canvas.cpp
                : held === undefined && canvas?.handle === undefined
                  ? canvas &&
                    spelledField(canvas, name).asHandle?.("ui-element")
                  : undefined;
        const created = held
            ? (value: string): string =>
                  `bbl::ir::create_realm_engine(${engineOptionsCpp(
                      options.title,
                      options.width,
                      options.height,
                      engineCreation(),
                  )}, ${value})`
            : element
              ? (value: string): string =>
                    realmEngineCreationCpp(
                        options.title,
                        options.width,
                        options.height,
                        value,
                        engineCreation(),
                    )
              : undefined;
        if (!created)
            return refuse(
                node,
                "A realm engine is created on a canvas element of the window or, in a worker, on an OffscreenCanvas.",
            );
        const resize = options.native.define(
            "native_resize_surface",
            lowerResizeSurface,
        );
        // Its canvas element kept for `engine.canvas`.
        return {
            cpp: readOften(
                held ?? element!,
                "canvas",
                (value) =>
                    `bbl::ir::engine_on(${created(value)}, ${value}, ${surfaceResizeCpp(resize)})`,
            ),
            handle: "engine",
        };
    }
    // A scene presenting into its page's canvas or an additional
    // surface, or a timed one, registers through its default render
    // task.
    if (
        (options.pageSurface ||
            options.storeSpellings.get(expression)?.kind ===
                STORE_SPELLING_KIND.defaultTaskSceneRegistration) &&
        name === ENGINE_CALL_DISPATCH.registerScene &&
        args[0]
    ) {
        options.native.define(
            DEFAULT_TASK_SCENE_REGISTRATION.native.name,
            DEFAULT_TASK_SCENE_REGISTRATION.native.lower,
        );
        return {
            cpp: DEFAULT_TASK_SCENE_REGISTRATION.cpp(
                spellArgument(operation.parameters[0]!, args[0], name),
            ),
        };
    }
    // A realm engine's start is a promise of its first frame, awaited.
    if (options.realm && name === ENGINE_CALL_DISPATCH.startEngine && args[0])
        return {
            cpp: `bbl::ir::promise_void(${realmEngineStartCpp(args[0].cpp)})`,
            value: true,
        };
    // Audio operations whose await settled in place run synchronously on a local
    // EventLoop without requiring an application window realm.
    if (
        name === "createAudioEngineAsync" &&
        isSettledInPlaceAudio(expression)
    ) {
        const init = args[0]
            ? spellArgument(operation.parameters[0]!, args[0], name)
            : "bbl::AudioEngineOptions{}";
        return {
            cpp: `bbl::ir::run_settled_promise<bbl::AudioEngineHandle>([&] { auto o = ${init}; if (!o.audio_context) o.audio_context = bbl::pal::audio_create_context(${requireEngineCpp(options.engine, node)}.audio_session); return bbl::create_audio_engine_async(std::move(o)); })`,
            handle: "audio-engine",
        };
    }
    if (
        name === "createSoundSourceAsync" &&
        isSettledInPlaceAudio(expression) &&
        args[0] &&
        args[1]
    )
        return {
            cpp: `bbl::ir::run_settled_promise<std::shared_ptr<bbl::AudioInputSource>>([&] { return ${soundSourceCpp(
                spellArgument(operation.parameters[0]!, args[0], name),
                spellArgument(operation.parameters[1]!, args[1], name),
                "bbl::SoundSourceOptions{}",
            )}; })`,
            handle: "audio-source",
        };
    if (
        name === "unlockAudioEngineAsync" &&
        args[0] &&
        (!options.realm || isSettledInPlaceAudio(expression))
    )
        return {
            cpp: `(${audioEngineUnlockCpp(spellArgument(operation.parameters[0]!, args[0], name))}, bbl::ir::Value())`,
            value: true,
        };
    const requireEngine = (): string =>
        name === ENGINE_CALL_DISPATCH.createEngine
            ? engineCreationCpp(
                  options.title,
                  options.width,
                  options.height,
                  engineCreation(),
              )
            : requireEngineCpp(options.engine, node);
    // An operation spelling nothing is generation's, whose call the
    // engine reach erases: one left here would emit no expression.
    const spelledCall = (cpp: string): string =>
        cpp === ""
            ? refuse(
                  expression.node,
                  `The engine operation ${name} spells nothing: generation consumes it, and the engine reach did not erase this call.`,
              )
            : cpp;
    const held = options.heldResults.get(expression);
    const result =
        held === "value"
            ? { value: true as const }
            : held
              ? { handle: held }
              : engineCallResult(operation);
    // A mesh a creation site makes at run time begins the profile it
    // draws through (`runtimeMeshCreationCpp`).
    const profile = options.runtimeMeshes.get(expression);
    const profiled = (cpp: string): string =>
        profile === undefined
            ? cpp
            : runtimeMeshCreationCpp(requireEngine(), profile, cpp);
    const preparedEntry = options.preparedCalls.get(expression);
    if (factoredInit !== undefined && preparedEntry?.factored) {
        const created = profiled(
            spelledCall(
                preparedEntry.factored.create(
                    preparedEntry.engineless ? "" : requireEngine(),
                ),
            ),
        );
        return {
            cpp: `${factoredInit}(${created})`,
            ...result,
        };
    }
    const spell = preparedEntry?.spell ?? operation.spellOperands;
    if (spell)
        return {
            cpp: profiled(
                spelledCall(
                    spell(
                        preparedEntry?.engineless ? "" : requireEngine(),
                        args.map((operand) => spelledField(operand, name)),
                    ),
                ),
            ),
            ...result,
        };
    // The native function its own spelling calls; a prepared call
    // spells another (`FRAME_GRAPH_CONTEXT_TASK_OPERATIONS`).
    if (operation.native)
        options.native.define(operation.native.name, operation.native.lower);
    // A bag member's function, which the reach walked (`reachBag`).
    const walkedMember = (value: EngineOperand, member: string): IrFunction => {
        const callback = callbackFunction(value.expression);
        return callback && options.callbacks.has(callback)
            ? callback
            : refuse(
                  value.expression.node,
                  `${name}'s ${member} is not a callback the engine reach walked.`,
              );
    };
    const spelled = operation.parameters.map((parameter, index) => {
        const operand = args[index];
        if (!operand || parameter.kind === "absorbed") return undefined;
        // Each member's function value, a callback the runtime
        // calls later.
        if (parameter.kind === "callback-bag")
            return parameter.spell(
                parameter.members.map((member) => {
                    const value = operand.field?.(member.name);
                    return value
                        ? bagCallbackCpp(
                              member,
                              value.cpp,
                              walkedMember(value, member.name).parameters
                                  .length > 0,
                              value.nativeCallback,
                          )
                        : undefined;
                }),
            );
        // Each member's function value, a predicate the runtime
        // calls later.
        if (parameter.kind === "predicate-bag")
            return parameter.spell(
                parameter.members.map((member) => {
                    const value = operand.field?.(member);
                    if (!value) return undefined;
                    const callback = walkedMember(value, member);
                    if (callback.parameters.length === 0)
                        return {
                            cpp: value.nativeCallback
                                ? value.nativeCallback({
                                      params: [],
                                      args: [],
                                      result: "boolean",
                                  })
                                : `bbl::ir::predicate_callback(${value.cpp})`,
                            event: false,
                        };
                    // The pointer event its member is called with,
                    // which it reads (the reach checked it).
                    const use =
                        eventParameterUse(callback, options.program) ??
                        refuse(
                            value.expression.node,
                            eventReaderRefusal(`${name}'s ${member}`),
                        );
                    const convert = eventRecordCpp(
                        "pointer",
                        use,
                        `${name}'s ${member}`,
                        (message) => refuse(value.expression.node, message),
                    );
                    return {
                        cpp: value.nativeCallback
                            ? `bbl::ir::native_event_predicate<${recordEventCpp("pointer")}>(${value.nativeCallback({ params: [{ type: "bbl::ir::Value", name: "event" }], args: [{ cpp: "event", held: "value" }], result: "boolean" })}, ${convert})`
                            : `bbl::ir::event_predicate<${recordEventCpp("pointer")}>(${value.cpp}, ${convert})`,
                        event: true,
                    };
                }),
                (parameter.booleanMembers ?? []).map((member) => {
                    const value = operand.field?.(member);
                    if (!value) return undefined;
                    return (
                        value.asBoolean?.() ??
                        refuse(
                            value.expression.node,
                            `${name}'s ${member} must be boolean.`,
                        )
                    );
                }),
            );
        if (
            parameter.kind === "frame-callback" ||
            parameter.kind === "callback" ||
            parameter.kind === "event-callback"
        ) {
            if (parameter.kind === "callback" && detachCall(operand.expression))
                return `bbl::ir::void_callback(${operand.cpp})`;
            const callback = callbackFunction(operand.expression);
            if (
                !options.realm &&
                (!callback || !options.callbacks.has(callback))
            )
                refuse(
                    operand.expression.node,
                    `${name}'s callback is not one the engine reach walked.`,
                );
            if (operand.nativeCallback) {
                if (parameter.kind === "callback")
                    return operand.nativeCallback({ params: [], args: [] });
                if (parameter.kind === "event-callback") {
                    const eventType = eventCallbackCpp(parameter);
                    if (parameter.typedElement)
                        return operand.nativeCallback({
                            params: [
                                {
                                    type: `const ${eventType}&`,
                                    name: "event",
                                },
                            ],
                            args: [
                                {
                                    cpp: "event",
                                    held: heldTyped(
                                        typedArrayElementCpp(
                                            parameter.typedElement,
                                        ),
                                    ),
                                    boxed: parameter.value("event"),
                                },
                            ],
                        });
                    return recordListenerCpp(operand, eventType, (record) =>
                        parameter.value(record),
                    );
                }
                return operand.nativeCallback({
                    params: [{ type: "double", name: "arg0" }],
                    args: [{ cpp: "arg0", held: "number" }],
                });
            }
            const callbackCpp = operand.boxed?.() ?? operand.cpp;
            // The function value the runtime calls later with no argument.
            if (parameter.kind === "callback")
                return `bbl::ir::void_callback(${callbackCpp})`;
            // The function value the runtime calls with each event
            // record, as the program's value.
            if (parameter.kind === "event-callback")
                return recordListenerCpp(
                    operand,
                    eventCallbackCpp(parameter),
                    (record) => parameter.value(record),
                );
            // The function value the runtime calls each frame with its delta.
            return `bbl::ir::frame_callback(${callbackCpp})`;
        }
        const prepared = options.prepared.get(operand.expression);
        // A baked buffer's path, else the run's Uint8Array.
        if (parameter.kind === "pixels")
            return prepared === undefined
                ? (operand.typedArray?.("u8", name) ??
                      refuse(
                          operand.expression.node,
                          `${name}'s pixels are not held as a value here.`,
                      ))
                : spellPrepared(prepared, requireEngine);
        // An options bag, its callback members walked callbacks.
        if (parameter.kind === "bag")
            return parameter.spell(
                spelledField(operand, name, (value, member) =>
                    bagCallbackCpp(
                        member,
                        value.cpp,
                        walkedMember(value, member.name).parameters.length > 0,
                        value.nativeCallback,
                    ),
                ),
                requireEngine,
            );
        if (parameter.kind !== "prepared")
            return spellArgument(parameter, operand, name);
        if (prepared === undefined)
            refuse(
                operand.expression.node,
                `${name}'s argument has no spelling the engine reach prepared.`,
            );
        return spellPrepared(prepared, requireEngine);
    });
    const finished = profiled(
        spelledCall(
            operation.spellNoEngine
                ? operation.spellNoEngine(spelled)
                : operation.spell(requireEngine(), spelled),
        ),
    );
    return {
        cpp: operation.held ? operation.held(finished) : finished,
        ...result,
    };
}

/** Spells a value-returning method on an engine handle (`EngineEmission.valueMethod`). */
export function emitEngineValueMethod(
    options: EngineEmissionOptions,
    object: EngineOperand,
    method: string,
    args: readonly EngineOperand[],
    node: ts.Node,
): EngineSpelled | undefined {
    if (
        object.handle === "ui-element" &&
        method === "decode" &&
        args.length === 0
    )
        return {
            cpp: `(static_cast<void>(${object.cpp}), bbl::ir::promise_resolve())`,
            value: true,
        };
    // A character controller's vector, the pin's fresh `{ x, y, z }`.
    if (
        object.handle === "physics-character-controller" &&
        (CHARACTER_CONTROLLER.vectorGetters as readonly string[]).includes(
            method,
        ) &&
        args.length === 0
    )
        return {
            cpp: `bbl::ir::vec3_value(*${CHARACTER_CONTROLLER.getterCpp(object.cpp, method)})`,
            value: true,
        };
    if (
        object.handle === "gpu-texture" &&
        method === ENGINE_METHOD_DISPATCH.createView
    ) {
        if (args.length > 0)
            return refuse(
                node,
                "A GPU texture's view of a descriptor is not spelled yet.",
            );
        return {
            cpp: gpuTextureViewCpp(
                requireEngineCpp(options.engine, node),
                object.cpp,
            ),
            handle: "gpu-texture-view",
        };
    }
    if (
        object.handle === "gpu-device" &&
        method === ENGINE_METHOD_DISPATCH.createSampler
    ) {
        const descriptor = args[0];
        const known = descriptor && generationValue(descriptor.expression);
        if (descriptor && !isGenerationRecord(known))
            return refuse(node, SAMPLER_DESCRIPTOR_REFUSAL.unknown);
        const given = new Map<string, string | number>();
        for (const [name, value] of Object.entries(known ?? {}))
            if (value !== undefined)
                given.set(
                    name,
                    samplerDescriptorMember(name, value, (message) =>
                        refuse(node, message),
                    ),
                );
        return {
            cpp: deviceSamplerCpp(object.cpp, given),
            handle: "gpu-sampler",
        };
    }
    if (object.handle === "gpu-device" && method === "popErrorScope") {
        return {
            cpp: "bbl::ir::promise_resolve(bbl::ir::Value(bbl::js::Null{}))",
            value: true,
        };
    }
    return undefined;
}

/** Spells a `Texture2D` assembled from GPU parts (`EngineEmission.partsTexture`). */
export function emitEnginePartsTexture(
    options: EngineEmissionOptions,
    part: (name: string) => EngineOperand,
    node: ts.Node,
): EngineSpelled {
    const [texture, view, sampler, width, height] = TEXTURE2D_PARTS.map(part);
    if (
        texture?.handle !== "gpu-texture" ||
        view?.handle !== "gpu-texture-view" ||
        sampler?.handle !== "gpu-sampler"
    )
        return refuse(
            node,
            "A Texture2D of GPU parts takes a GPU texture, a view of it and a sampler here.",
        );
    return {
        cpp: texture2DFromPartsCpp(requireEngineCpp(options.engine, node), [
            texture.cpp,
            view.cpp,
            sampler.cpp,
            ...[width!, height!].map((lane) => lane.asNumber?.() ?? lane.cpp),
        ]),
        handle: "texture",
    };
}

/** Spells a `Texture2D` facade wrapping a `RenderTarget`'s color attachment. */
export function emitEngineRenderTargetColorTexture(
    options: EngineEmissionOptions,
    target: EngineOperand,
    node: ts.Node,
): EngineSpelled {
    const rtCpp =
        target.handle === "render-target"
            ? target.cpp
            : target.asHandle?.("render-target");
    if (rtCpp === undefined)
        return refuse(
            node,
            "A RenderTarget color texture facade takes a RenderTarget here.",
        );
    return {
        cpp: `bbl::StoredTexture{bbl::retained_render_texture(${requireEngineCpp(options.engine, node)}, bbl::render_target_texture(${rtCpp}))}`,
        handle: "texture",
    };
}

/** Spells the shared post-creation statements of a factored prepared call. */
export function emitEngineFactoredPostCreate(
    options: EngineEmissionOptions,
    name: string,
    args: readonly EngineOperand[],
    node: ts.Node,
    expression: IrExpression,
    target: string,
): string | undefined {
    const preparedEntry = options.preparedCalls.get(expression);
    if (!preparedEntry?.factored) return undefined;
    const engine = preparedEntry.engineless
        ? ""
        : requireEngineCpp(options.engine, node);
    return preparedEntry.factored.postCreate(
        engine,
        target,
        args.map((operand) => spelledField(operand, name)),
    );
}

/** Spells a statement method call on an engine handle (`EngineEmission.method`). */
export function emitEngineMethod(
    options: EngineEmissionOptions,
    object: EngineOperand,
    method: string,
    args: readonly EngineOperand[],
    node: ts.Node,
): string {
    // A character controller's vector setter.
    if (
        object.handle === "physics-character-controller" &&
        (CHARACTER_CONTROLLER.vectorSetters as readonly string[]).includes(
            method,
        ) &&
        args.length === 1
    )
        return `${CHARACTER_CONTROLLER.setterCpp(
            object.cpp,
            method,
            spellArgument(
                { kind: "vec3", precision: "double" },
                args[0]!,
                method,
            ),
        )};`;
    if (object.handle === "gpu-device") {
        const removing = method === ENGINE_METHOD_DISPATCH.removeEventListener;
        if (removing || method === ENGINE_METHOD_DISPATCH.addEventListener)
            return gpuErrorListenerCpp(object, args, removing, node);
        // A native failure throws from the call or the frame it is of: no scope holds one.
        if (method === "pushErrorScope" || method === "popErrorScope")
            return args
                .map((arg) => `static_cast<void>(${arg.cpp});`)
                .concat("static_cast<void>(0);")
                .join(" ");
    }
    if (
        object.handle === "device-recovery" &&
        method === ENGINE_METHOD_DISPATCH.disable &&
        args.length === 0
    )
        return `${deviceRecoveryDisableCpp(object.cpp)};`;
    if (
        object.handle === "task" &&
        method === ENGINE_METHOD_DISPATCH.updateUniforms &&
        args.length === 0
    )
        return postProcessUniformsUpdateCpp(
            requireEngineCpp(options.engine, node),
            object.cpp,
        );
    if (object.handle === "task" && args.length === 0) {
        const owner = FRAME_TASK_METHODS.owner(
            object.expression.type,
            method,
            "call",
        );
        if (owner === "effect" || owner === "render")
            return FRAME_TASK_METHODS.callCpp(
                owner,
                requireEngineCpp(options.engine, node),
                object.cpp,
                method,
            );
    }
    // A splat cloud's rows, replaced by a buffer's (the reach
    // reached its feature).
    if (
        object.handle === "splat-mesh" &&
        method === ENGINE_METHOD_DISPATCH.updateData &&
        args.length === 1
    )
        return `${SPLAT_DATA_UPDATE.spell(
            requireEngineCpp(options.engine, node),
            object.cpp,
            args[0]!.arrayBuffer?.("updateData") ??
                refuse(
                    node,
                    "A splat cloud's updateData of a buffer not held as a value is not spelled.",
                ),
        )};`;
    if (object.handle === "vat-handle")
        return vatHandleMethodCpp(
            requireEngineCpp(options.engine, node),
            object,
            method,
            args,
            node,
        );
    // An edit gizmo part's pointer disposal.
    if (
        (object.handle === "axis-drag-gizmo" ||
            object.handle === "plane-drag-gizmo") &&
        method === "_disposePointer" &&
        args.length === 0
    )
        return `${editGizmoDisposePointerCpp(requireEngineCpp(options.engine, node), object.cpp)}();`;
    return (
        nativeCallbackCall(object, method, args) ??
        refuse(
            node,
            `The method ${method} of a ${object.handle ?? "value"} is not spelled yet.`,
        )
    );
}
