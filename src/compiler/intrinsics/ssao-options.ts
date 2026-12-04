// `createSsaoTask` and its public enablers.
//
// The task's textures and camera compile as handles; every setting is
// resolved statically and forwarded whole to the pin's own factory, which
// composition runs (`pinned-ssao.ts`), so a default the pin changes is the
// pin's answer. The enablers record what composition has to build for and
// emit the native call that installs the same state at run time.
import ts from "typescript";
import { EmissionSet } from "../emission-transaction.js";
import type {
    GeometryTextureTypeName,
    PostProcessOptionValue,
    SsaoLiveSetting,
    SsaoTaskManifest,
    Value,
} from "../types.js";
import { recordAt } from "../record-access.js";
import { SSAO_MODULE, ssaoPbrPluginManifest } from "../../pinned-ssao.js";
import {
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
