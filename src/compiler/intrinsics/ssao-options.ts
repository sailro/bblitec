// `createSsaoTask` and its public enablers.
//
// The task's textures and camera compile as handles; every setting is
// resolved statically and forwarded whole to the pin's own factory, which
// composition runs (`pinned-ssao.ts`), so a default the pin changes is the
// pin's answer. The enablers record what composition has to build for and
// emit the native call that installs the same state at run time.
import ts from "typescript";
import { EmissionSet } from "../emission-transaction.js";
import { argumentAt, conditionalExpression, selectionArms } from "../syntax.js";
import type {
    GeometryTextureTypeName,
    PostProcessOptionValue,
    SsaoLiveSetting,
    SsaoTaskManifest,
    Value,
} from "../types.js";
import { recordAt } from "../record-access.js";
import {
    SSAO_INTRINSICS,
    SSAO_MODULE,
    ssaoPbrPluginManifest,
} from "../../pinned-ssao.js";
import { isPbrMaterialValue } from "../values/model.js";
import { compileRenderTextureValue } from "./engine-options.js";
import type { EngineIntrinsicContext } from "./engine.js";
import type { LoweringServices } from "../lowering-services.js";
import {
    compilerTaskDescriptor,
    descriptorOptions,
    type TaskDescriptor,
} from "./post-process-options.js";
import { stringLiteral } from "../../cpp-literals.js";
import type { TaskTexture } from "./geometry-task-options.js";
import { unionMembers } from "../type-facts.js";
import type { SceneManifestRecorder } from "../scene-manifest.js";

/** The config members the task reads as handles, or compiles itself. */
const HANDLE_OPTIONS = new EmissionSet([
    "name",
    "depthTexture",
    "normalTexture",
    "camera",
    "temporal",
]);

/** The intrinsics this module compiles: the family's pinned entry points. */
export function isSsaoIntrinsic(name: string): boolean {
    return SSAO_INTRINSICS.has(name);
}

/**
 * The records an SSAO task publishes: the task itself, `task.temporal`, and
 * the settings `enableSsaoHalfResolution` and `enableSsaoMotionPruning`
 * return. A record other than the task is a `task-record` value naming it.
 */
export type SsaoRecord = "task" | NonNullable<Value["taskRecord"]>;

/** One setting a record publishes, as the native record holds it. */
export interface SsaoRecordField {
    native: string;
    kind: "boolean" | "number" | "string";
    /** The pin derives it (`active`, `resetVersion`): a read, never a write. */
    derived?: true;
    /** Every value it takes selects programs, which composition builds. */
    live?: SsaoLiveSetting;
}

/** Each record's settings, read and written through this one table. */
export const SSAO_RECORD_FIELDS: Readonly<
    Record<SsaoRecord, Readonly<Record<string, SsaoRecordField>>>
> = {
    task: {
        enabled: { native: "enabled", kind: "boolean" },
        radius: { native: "radius", kind: "number" },
        intensity: { native: "intensity", kind: "number" },
        quality: { native: "quality", kind: "string", live: "quality" },
    },
    temporal: {
        enabled: { native: "enabled", kind: "boolean", live: "temporal" },
        historySamples: { native: "history_samples", kind: "number" },
        resetVersion: {
            native: "reset_version",
            kind: "number",
            derived: true,
        },
    },
    "half-resolution": {
        enabled: { native: "enabled", kind: "boolean" },
        active: { native: "active", kind: "boolean", derived: true },
    },
    "motion-pruning": {
        enabled: { native: "enabled", kind: "boolean", live: "pruning" },
    },
};

/** Why a write of an SSAO record's setting is not lowered, as both pipelines refuse it. */
export function ssaoWriteRefusal(
    record: SsaoRecord,
    setting: string,
    why: string,
): string {
    return `SSAO ${record} '${setting}' write is not lowered: ${why}.`;
}

/** Why a normal input of another attachment than the task's is not lowered. */
export function ssaoNormalAttachmentConflict(
    held: GeometryTextureTypeName,
): string {
    return `the task's normal input is its ${held} attachment, and one plan composes one normal format`;
}

/**
 * The setting a write names on an SSAO record (`SSAO_RECORD_FIELDS`),
 * refusing (`fail`) one the record does not publish or the pin derives.
 */
export function writtenSsaoSetting(
    record: SsaoRecord,
    setting: string,
    fail: (message: string) => never,
): SsaoRecordField {
    const refuse = (why: string): never =>
        fail(ssaoWriteRefusal(record, setting, why));
    const field = SSAO_RECORD_FIELDS[record][setting];
    if (!field)
        return refuse(
            `the ${record === "task" ? "task" : "record"} publishes no such setting`,
        );
    return field.derived ? refuse("the pin derives it") : field;
}

/** The record an SSAO value names, if it names one. */
export function ssaoRecordOf(value: Value): SsaoRecord | undefined {
    if (!value.ssaoTask) return undefined;
    if (value.kind === "task") return "task";
    return value.kind === "task-record" ? value.taskRecord : undefined;
}

/** The native record an SSAO value names: the task's frame record, or the one its reference names. */
export function ssaoRecordCpp(
    record: SsaoRecord,
    engine: string,
    owner: string,
): string {
    return record === "task"
        ? `${recordAt(`${engine}.frame_tasks`, owner)}.ssao`
        : `bbl::ssao_record(${engine}, ${owner})`;
}

/**
 * `record[key] = value` (`emitComputedKeyAssignment`, the IR's
 * `keyedStore`): a store by a computed key is one on an SSAO record held
 * by name; a key generation knows makes that name's store, any other key
 * one store per name its string-literal type allows
 * (`for (const name of ["radius", "intensity"] as const)`), the one it
 * names chosen at run time. The key evaluates once, before the value.
 */
export const SSAO_COMPUTED_KEY_STORE = {
    /**
     * The names the store makes and whether generation knows the key (one
     * name); undefined for a receiver other than an SSAO record held by
     * name. Fails for a key of another type.
     */
    names(
        receiver: {
            readonly record: SsaoRecord | undefined;
            readonly byName: boolean;
        },
        key: () => {
            readonly known: string | undefined;
            readonly type: ts.Type;
        },
        fail: (message: string) => never,
    ):
        | { readonly names: readonly string[]; readonly known: boolean }
        | undefined {
        if (!receiver.byName || receiver.record === undefined) return undefined;
        const { known, type } = key();
        if (known !== undefined) return { names: [known], known: true };
        const names: string[] = [];
        for (const member of unionMembers(type)) {
            if (!member.isStringLiteral())
                return fail(
                    "A member written by a computed key needs a key of string-literal type.",
                );
            names.push(member.value);
        }
        return names.length > 0
            ? { names, known: false }
            : fail(
                  "A member written by a computed key needs a key of string-literal type.",
              );
    },
    /** The test selecting `name`'s store by the key held in `key`; the names are distinct, so at most one runs. */
    armTest: (key: string, name: string): string =>
        `${key} == ${stringLiteral(name)}`,
};

/**
 * `task.outputTexture`: the pin's output target aliases the texture the
 * task's last pass writes, which the backend resolves per frame.
 */
export const SSAO_OUTPUT_TEXTURE: TaskTexture = {
    cpp: (task) => `bbl::ssao_output_texture(${task})`,
    facts: { renderTextureSource: "task-output" },
};

/** `task.temporal`: the reference naming the task's temporal settings. */
export function ssaoTemporalCpp(task: string): string {
    return `bbl::SsaoTemporalRef{${task}}`;
}

/** The SSAO entry points' native calls, which both pipelines spell. */
export const SSAO_CALLS = {
    /** The generated factory of the task `taskIndex` composed. */
    task: (
        taskIndex: number,
        engine: string,
        depth: string,
        normal: string,
        camera: string,
        velocity: string,
        historySamples: string,
    ): string =>
        `bbl::upstream::create_ssao_task_${taskIndex}(${engine}, ${depth}, ${normal}, ${camera}, ${velocity}, ${historySamples})`,
    /** An enabler's install, returning its settings' reference. */
    enabler: (
        record: "half-resolution" | "motion-pruning",
        engine: string,
        task: string,
    ): string =>
        `bbl::${record === "half-resolution" ? "enable_ssao_half_resolution" : "enable_ssao_motion_pruning"}(${engine}, ${task})`,
    resetTemporal: (engine: string, settings: string): string =>
        `bbl::upstream::reset_ssao_temporal(${ssaoRecordCpp("temporal", engine, settings)})`,
    /** `enablePbrSsao`'s promise; `materials` the list given, or `std::nullopt`. */
    pbr: (
        engine: string,
        scene: string,
        task: string,
        materials: string,
        binding: { readonly texture: string; readonly sampler: string },
        pluginId: number,
    ): string =>
        `bbl::enable_pbr_ssao(${engine}, ${scene}, ${task}, ${materials}, ` +
        `${stringLiteral(binding.texture)}, ${stringLiteral(binding.sampler)}, ` +
        `[](std::uint8_t signature) { return bblscene::pbr_plugin_signature_append(signature, ${pluginId}u); })`,
} as const;

/**
 * The pinned PBR plugin `enablePbrSsao` appends and the one texture it
 * samples; refuses (`fail`) a pin whose plugin samples another count.
 */
export function ssaoPbrPlugin(fail: (message: string) => never): {
    readonly plugin: ReturnType<typeof ssaoPbrPluginManifest>;
    readonly binding: { readonly texture: string; readonly sampler: string };
} {
    const plugin = ssaoPbrPluginManifest();
    const [binding, ...others] = plugin.samplers ?? [];
    if (!binding || others.length > 0)
        return fail(
            "The pinned PBR SSAO plugin no longer samples exactly one texture.",
        );
    return { plugin, binding };
}

/**
 * `enablePbrSsao` without a list: its plugin appended to every PBR material
 * the program made so far, its views aside, and to every asset's.
 */
export function recordScenePbrSsaoPlugin(
    manifest: Pick<
        SceneManifestRecorder,
        "scenePbrMaterials" | "recordPbrStateWrite"
    >,
    pluginId: number,
): void {
    manifest.scenePbrMaterials.forEach((material, index) => {
        if (!material.noColorView && !material.esmShadowView)
            manifest.recordPbrStateWrite(
                { scenePbrMaterialIndex: index },
                { pluginAppend: pluginId },
            );
    });
    manifest.recordPbrStateWrite({}, { pluginAppend: pluginId });
}

/** What a pipeline knows at generation of an SSAO task's normal and temporal inputs. */
export interface SsaoInputs {
    /** The normal input's attachment, and whether creation knows it is present. */
    readonly normal?: {
        readonly attachment: GeometryTextureTypeName;
        readonly known: boolean;
    };
    readonly temporal: SsaoTemporalDecision;
    /** The attachment `temporal.velocityTexture` names, where it names one. */
    readonly velocity?: GeometryTextureTypeName;
}

/** `config.temporal` as composition records it (`decideSsaoTemporal`). */
export interface SsaoTemporalDecision {
    /** The options composition forwards to the pin's factory. */
    readonly options: Readonly<Record<string, PostProcessOptionValue>>;
    /** Present where `velocityTexture` is named, with `velocityHasPreviousDepth`. */
    readonly velocity?: { readonly previousDepth: boolean };
    /** `historySamples` only run time knows, which is the factory's argument. */
    readonly runTimeHistorySamples: boolean;
}

/**
 * `config.temporal`: a boolean, or the reconstruction options this port
 * carries, as both pipelines decide them; each pipeline compiles the
 * velocity input and a run-time `historySamples` the decision names.
 */
export function decideSsaoTemporal(
    descriptor: TaskDescriptor,
): SsaoTemporalDecision {
    if (!descriptor.property("temporal"))
        return { options: {}, runTimeHistorySamples: false };
    if (!descriptor.isObject("temporal"))
        return {
            options: {
                temporal: descriptor.optionValue(
                    "temporal",
                    "createSsaoTask temporal",
                    { kind: "boolean" },
                ),
            },
            runTimeHistorySamples: false,
        };
    const temporal = descriptor.object("temporal");
    const options: Record<string, PostProcessOptionValue> = {};
    let velocity = false;
    let previousDepth = false;
    let runTimeHistorySamples = false;
    for (const key of temporal.names) {
        const label = `createSsaoTask temporal.${key}`;
        if (key === "enabled") {
            options["temporal.enabled"] = temporal.optionValue(key, label, {
                kind: "boolean",
            });
        } else if (key === "historySamples") {
            // The limit selects no pass: one only run time knows is the
            // factory's argument, validated there as the pin validates it.
            const known = temporal.generationNumber(key);
            if (known !== undefined) options["temporal.historySamples"] = known;
            else runTimeHistorySamples = true;
        } else if (key === "velocityTexture") {
            velocity = true;
        } else if (key === "velocityHasPreviousDepth") {
            previousDepth =
                temporal.optionValue(key, label, { kind: "boolean" }) === true;
        } else {
            return temporal.fail(
                temporal.property(key) ?? temporal.site,
                `createSsaoTask temporal.${key} is not a reconstruction option the pin declares.`,
            );
        }
    }
    // The pin's own refusal: previous depth names the velocity's Z.
    if (!velocity && previousDepth)
        options["temporal.velocityHasPreviousDepth"] = true;
    return {
        options,
        ...(velocity ? { velocity: { previousDepth } } : {}),
        runTimeHistorySamples,
    };
}

/**
 * One `createSsaoTask` task as composition records it: its name and the
 * settings forwarded whole to the pin's factory, generation's, beside the
 * inputs a pipeline read (`SsaoInputs`).
 */
export function decideSsaoTask(
    descriptor: TaskDescriptor,
    inputs: SsaoInputs,
    taskIndex: number,
): SsaoTaskManifest {
    const name = descriptor.property("name")
        ? descriptor.knownString("name")
        : undefined;
    const options = {
        ...descriptorOptions(
            descriptor,
            { module: SSAO_MODULE, factory: "createSsaoTask" },
            HANDLE_OPTIONS,
        ),
        ...inputs.temporal.options,
    };
    if (options.normalSpace !== undefined && options.normalSpace !== "view")
        descriptor.fail(
            descriptor.site,
            "createSsaoTask normalSpace 'world' is not lowered; supply view-space normals.",
        );
    return {
        taskIndex,
        ...(name !== undefined ? { name } : {}),
        options,
        ...(inputs.normal
            ? { normalAttachment: inputs.normal.attachment }
            : {}),
        initialNormal: inputs.normal !== undefined,
        ...(inputs.temporal.velocity && inputs.velocity
            ? {
                  velocity: {
                      attachment: inputs.velocity,
                      previousDepth: inputs.temporal.velocity.previousDepth,
                  },
              }
            : {}),
        halfResolution: false,
        motionPruning: false,
        live: [],
    };
}

/** The `config.temporal` member `name` its decision names (`decideSsaoTemporal`). */
function temporalMember(
    context: EngineIntrinsicContext,
    object: ts.ObjectLiteralExpression,
    name: string,
): ts.Expression {
    const temporal = context.expectObjectLiteral(
        context.objectProperty(object, "temporal") ??
            context.fail(object, "createSsaoTask names no temporal options."),
    );
    return (
        context.objectProperty(temporal, name) ??
        context.fail(temporal, `createSsaoTask temporal names no ${name}.`)
    );
}

/** What compiling an SSAO normal input reads: values, the condition, refusals. */
export interface SsaoNormalInputContext extends Pick<
    LoweringServices,
    "unwrap" | "compileValue" | "conditions" | "fail" | "symbols"
> {}

/** A geometry renderer task's colour attachment an SSAO input samples. */
function geometryAttachmentInput(
    context: Pick<LoweringServices, "compileValue" | "fail">,
    expression: ts.Expression,
    what: string,
): { cpp: string; attachment: GeometryTextureTypeName } {
    const value = context.compileValue(expression);
    if (!value.geometryAttachment) {
        return context.fail(
            expression,
            `${what} must be a geometry renderer task's attachment.`,
        );
    }
    return {
        cpp: compileRenderTextureValue(context, expression, value, what, {
            sampling: "color",
            sources: ["geometry"],
        }),
        attachment: value.geometryAttachment,
    };
}

/**
 * An SSAO normal input (`config.normalTexture`, a `normalTexture` write): a
 * geometry attachment, or a choice only run time makes between one and none
 * (`checked ? normals : undefined`), which the plan composes both ways.
 */
export function compileNormalInput(
    context: SsaoNormalInputContext,
    expression: ts.Expression,
    what: string,
): { cpp: string; attachment: GeometryTextureTypeName; known: boolean } {
    const absent = (node: ts.Expression): boolean =>
        context.symbols.isNullishLiteral(context.unwrap(node));
    const attachment = (node: ts.Expression) =>
        geometryAttachmentInput(context, node, what);
    const selection = conditionalExpression(context.unwrap(expression));
    const [whenTrue, whenFalse] = selection
        ? selectionArms(selection)
        : [undefined, undefined];
    if (
        selection &&
        whenTrue &&
        whenFalse &&
        absent(whenTrue) !== absent(whenFalse)
    ) {
        const condition = context.conditions.compileCondition(
            selection.condition,
        );
        const input = attachment(absent(whenTrue) ? whenFalse : whenTrue);
        const some = `std::optional<bbl::RenderTextureRef>{${input.cpp}}`;
        return {
            cpp: absent(whenTrue)
                ? `((${condition}) ? std::optional<bbl::RenderTextureRef>{} : ${some})`
                : `((${condition}) ? ${some} : std::optional<bbl::RenderTextureRef>{})`,
            attachment: input.attachment,
            known: false,
        };
    }
    const input = attachment(expression);
    return { cpp: input.cpp, attachment: input.attachment, known: true };
}

/** The SSAO task a value names, refusing any other. */
function ssaoTaskOf(
    context: EngineIntrinsicContext,
    value: Value,
    site: ts.Node,
    what: string,
): SsaoTaskManifest {
    if (value.kind !== "task" || !value.ssaoTask) {
        return context.fail(site, `${what} requires a createSsaoTask task.`);
    }
    return value.ssaoTask;
}

export function compileSsaoIntrinsic(
    context: EngineIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
    taskEngine: () => Value,
): Value {
    switch (importedName) {
        case "createSsaoTask":
            return compileCreateSsaoTask(context, call, taskEngine());
        case "enableSsaoHalfResolution":
            return compileSsaoEnabler(
                context,
                call,
                importedName,
                "half-resolution",
            );
        case "resetSsaoTemporal": {
            context.expectArgumentCount(call, 1, 1);
            const settings = context.compileValue(argumentAt(call, 0));
            if (ssaoRecordOf(settings) !== "temporal") {
                return context.fail(
                    call,
                    "resetSsaoTemporal requires a createSsaoTask task's temporal settings.",
                );
            }
            return {
                kind: "void",
                cpp: SSAO_CALLS.resetTemporal(
                    context.requireEngine(settings, call),
                    settings.cpp,
                ),
            };
        }
        case "enablePbrSsao":
            return compileEnablePbrSsao(context, call);
        case "enableSsaoMotionPruning":
            return compileSsaoEnabler(
                context,
                call,
                importedName,
                "motion-pruning",
            );
    }
    return context.fail(call, `'${importedName}' is not an SSAO entry point.`);
}

/**
 * An enabler that installs settings on the task once and returns them
 * (`enableSsaoHalfResolution`, `enableSsaoMotionPruning`): composition
 * builds the modes it reaches, and the native call installs the same state.
 */
function compileSsaoEnabler(
    context: EngineIntrinsicContext,
    call: ts.CallExpression,
    intrinsic: string,
    record: "half-resolution" | "motion-pruning",
): Value {
    context.expectArgumentCount(call, 1, 1);
    const task = context.compileValue(argumentAt(call, 0));
    const manifest = ssaoTaskOf(context, task, call, intrinsic);
    context.sceneManifest.recordSsaoEnabler(record, manifest);
    const engine = context.requireEngine(task, call);
    return {
        kind: "task-record",
        cpp: SSAO_CALLS.enabler(record, engine, task.cpp),
        taskRecord: record,
        ssaoTask: manifest,
        engineCpp: engine,
    };
}

/**
 * `enablePbrSsao(scene, task, materials?)`: the pin appends its plugin
 * (`ssaoPbrPluginManifest`) to the selected PBR source materials before the
 * scene registers, which is the `plugins = [...plugins, plugin]` growth the
 * composition already composes every reachable state of. The selection is
 * the list given, or the scene's meshes' materials at the call, which the
 * native call walks; composition then covers every PBR material the program
 * made so far and every asset's.
 */
function compileEnablePbrSsao(
    context: EngineIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const task = context.compileValue(argumentAt(call, 1));
    ssaoTaskOf(context, task, call, "enablePbrSsao");
    context.expectSameEngine(scene, task, call);
    const { plugin, binding } = ssaoPbrPlugin((message) =>
        context.fail(call, message),
    );
    const id = context.sceneManifest.pbrPluginId(plugin);
    const listExpression = call.arguments[2];
    let materials = "std::nullopt";
    if (listExpression) {
        const list = context.unwrap(listExpression);
        if (!ts.isArrayLiteralExpression(list)) {
            return context.fail(
                listExpression,
                "enablePbrSsao materials must be an array literal of PBR materials.",
            );
        }
        const handles = list.elements.map((element) => {
            if (ts.isSpreadElement(element)) {
                return context.fail(
                    element,
                    "enablePbrSsao materials must list each PBR material.",
                );
            }
            const material = context.compileValue(element);
            context.expectKind(material, "material", element);
            if (!isPbrMaterialValue(material)) {
                return context.fail(
                    element,
                    "enablePbrSsao accepts only PBR source materials.",
                );
            }
            context.sceneManifest.recordPbrStateWrite(material, {
                pluginAppend: id,
            });
            return material.cpp;
        });
        materials = `std::vector<bbl::MaterialHandle>{${handles.join(", ")}}`;
    } else {
        recordScenePbrSsaoPlugin(context.sceneManifest, id);
    }
    context.reachFeature("material:pbr", call);
    // The pin's enabler calls `enableMaterialPlugins(scene)` itself.
    context.reachFeature("material:plugins", call);
    context.reachFeature("material:plugin-index", call);
    context.reachFeature("material:plugin-textures", call);
    const engine = context.requireEngine(task, call);
    return {
        kind: "promise",
        cpp: SSAO_CALLS.pbr(
            engine,
            scene.cpp,
            task.cpp,
            materials,
            binding,
            id,
        ),
        promiseType: "bbl::js::PromiseVoid",
        promiseResult: { kind: "void", cpp: "" },
    };
}

function compileCreateSsaoTask(
    context: EngineIntrinsicContext,
    call: ts.CallExpression,
    engine: Value,
): Value {
    context.reachFeature("renderer:ssao", call);
    const object = context.expectObjectLiteral(argumentAt(call, 0));
    const depthExpression = context.objectProperty(object, "depthTexture");
    if (!depthExpression)
        return context.fail(object, "createSsaoTask requires a depthTexture.");
    const depthValue = context.compileValue(depthExpression);
    if (depthValue.kind === "render-target") {
        return context.fail(
            depthExpression,
            "createSsaoTask depthTexture as a scene render target is not lowered; " +
                "pass a geometry renderer task's geometryDepthTexture.",
        );
    }
    const depth = compileRenderTextureValue(
        context,
        depthExpression,
        depthValue,
        "createSsaoTask depthTexture",
        {
            sources: ["geometry-depth"],
        },
    );
    const normalExpression = context.objectProperty(object, "normalTexture");
    let normalCpp = "std::nullopt";
    let normalAttachment: SsaoTaskManifest["normalAttachment"];
    let normalKnown = true;
    if (normalExpression) {
        const normal = compileNormalInput(
            context,
            normalExpression,
            "createSsaoTask normalTexture",
        );
        normalCpp = normal.cpp;
        normalAttachment = normal.attachment;
        normalKnown = normal.known;
    }
    const cameraExpression = context.objectProperty(object, "camera");
    if (!cameraExpression)
        return context.fail(object, "createSsaoTask requires a camera.");
    const camera = context.compileValue(cameraExpression);
    context.expectKind(camera, "camera", cameraExpression);
    const descriptor = compilerTaskDescriptor(context, object);
    const temporal = decideSsaoTemporal(descriptor);
    const velocity =
        temporal.velocity &&
        geometryAttachmentInput(
            context,
            temporalMember(context, object, "velocityTexture"),
            "createSsaoTask temporal.velocityTexture",
        );
    const historyCpp = temporal.runTimeHistorySamples
        ? context.compileNumber(
              temporalMember(context, object, "historySamples"),
              "double",
          )
        : "std::nullopt";
    const manifest = decideSsaoTask(
        descriptor,
        {
            ...(normalAttachment !== undefined
                ? {
                      normal: {
                          attachment: normalAttachment,
                          known: normalKnown,
                      },
                  }
                : {}),
            temporal,
            ...(velocity ? { velocity: velocity.attachment } : {}),
        },
        context.sceneManifest.ssaoTasks.length,
    );
    context.sceneManifest.recordSsaoTask(manifest);
    if (!normalKnown)
        context.sceneManifest.recordSsaoLiveSetting("normal", manifest);
    const velocityCpp = velocity ? velocity.cpp : "std::nullopt";
    return {
        kind: "task",
        cpp: SSAO_CALLS.task(
            manifest.taskIndex,
            engine.cpp,
            depth,
            normalCpp,
            camera.cpp,
            velocityCpp,
            historyCpp,
        ),
        engineCpp: engine.engineCpp ?? engine.cpp,
        ssaoTask: manifest,
    };
}
