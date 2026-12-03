import { soundSourceDisposalCpp } from "../../engine-operations.js";
import type { LoweringServices } from "../lowering-services.js";
// Babylon Lite's audio functions call the pin's lowered family
// (static-sound-library.ts); the engine's disposal of what it holds is
// lowered from the pinned declarations. The rest of the family refuses by
// name.
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import { pinCpp } from "../evaluation-order.js";
import {
    isAbsentValue,
    presenceCpp,
    type Feature,
    type Value,
} from "../types.js";
import type { DataType } from "../data-types.js";
import type { IntrinsicCallContext } from "./context.js";
import { packagedAudioUrl, refuseAudioName } from "../audio-surface.js";
import {
    audioEngineDisposalCpp,
    lowerEngineSoundsDisposal,
} from "../../lowering/audio-engine-disposal.js";
import { isNullable, valueKindOf } from "../type-facts.js";
import {
    emitPresentOption,
    emitScalarOption,
    retainedOptionPresent,
    retainedOptions,
    type RetainedOption,
} from "./retained-options.js";
import { rejectedWhenRefused } from "../promises.js";
import { pinnedModuleFunction } from "../../lowering/pinned-shader-builders.js";
import type { StaticFetchContext } from "../static-fetch.js";
import { AUDIO_CODECS } from "../../audio-codecs.js";
import { cppIdentifier, snakeCase } from "../../cpp-literals.js";
import { mediaStreamValue } from "../media-streams.js";
import { ApplicationRealmRequired } from "../worker-modules.js";

export interface AudioIntrinsicContext
    extends
        IntrinsicCallContext,
        StaticFetchContext,
        Pick<
            LoweringServices,
            | "fail"
            | "allocateTemporaryCppName"
            | "emit"
            | "registerNativeBinding"
            | "registerNativeTemporary"
            | "audioSessionCpp"
            | "expectObjectLiteral"
            | "nativeEmission"
            | "options"
            | "bindings"
            | "deferredCapabilities"
            | "checker"
            | "cppString"
            | "dataTypes"
            | "emitDiscardedValue"
            | "compileNumber"
            | "compileVec3"
            | "vec3FromRecord"
            | "sceneManifest"
            | "unwrap"
        > {}

/** `disposeAudioEngine`'s disposal of what the engine holds, lowered once. */
function engineSoundsDisposer(context: AudioIntrinsicContext): string {
    return context.nativeEmission.lowerOnce(
        "dispose_engine_sounds",
        lowerEngineSoundsDisposal,
    );
}

/**
 * The Lite audio functions that are not lowered: the microphone, the unmute
 * UI and the visualizer refuse by name, because a silent no-op would be a
 * scene that renders without sounding. The engine, its master volume, sound
 * buffers, static and streaming sounds, sources, buses, their spatial audio,
 * stereo panning and analyzer, and the engine's media-stream tap run the
 * pin's lowered family (`compileLibraryCall`).
 */
const REFUSED_BY_NAME: Readonly<Record<string, string>> = {
    createMicrophoneSoundSourceAsync:
        "microphone capture needs a device-permission contract this " +
        "runtime does not have",
    createUnmuteUI: "the unmute UI is a DOM button",
    createAudioVisualizer: "the visualizer draws through canvas2D",
};

/** The data type of a lowered `createAudioEngineAsync` result. */
const audioEngineType: DataType = { kind: "handle", handle: "audio-engine" };

/**
 * A call into the pin's lowered family: `root` joins the program's library
 * header, and the call reaches `feature`.
 */
function reachLibraryRoot(
    context: AudioIntrinsicContext,
    root: string,
    feature: Feature,
    call: ts.CallExpression,
): void {
    context.reachFeature(feature, call);
    context.sceneManifest.recordAudioLibraryRoot(root);
}

/** An audio receiver evaluated and pinned before the remaining arguments. */
function receiverArgument(
    context: AudioIntrinsicContext,
    call: ts.CallExpression,
    kind: Value["kind"],
    label: string,
): string {
    const argument = argumentAt(call, 0);
    const value = context.compileValue(argument);
    context.expectKind(value, kind, argument);
    return context.bindings.pinValueToTemporary(value, label, argument).cpp;
}

// -- static sounds -------------------------------------------------------

/** The static-sound handle a sound function receives. */
const staticSoundType: DataType = { kind: "handle", handle: "static-sound" };

/** The sound buffer handle `createSoundBufferAsync` settles with. */
const soundBufferType: DataType = { kind: "handle", handle: "sound-buffer" };

/** The source handle `createSoundSourceAsync` settles with. */
const audioSourceType: DataType = { kind: "handle", handle: "audio-source" };

/** The streaming-sound handle `createStreamingSoundAsync` settles with. */
const streamingSoundType: DataType = {
    kind: "handle",
    handle: "streaming-sound",
};

/** A promise the pin settles with nothing. */
function voidPromise(cpp: string): Value {
    return {
        kind: "promise",
        cpp,
        promiseType: "bbl::js::PromiseVoid",
        promiseResult: { kind: "void", cpp: "" },
    };
}

/** The bus handle `createAudioBusAsync` settles with. */
const audioBusType: DataType = { kind: "handle", handle: "audio-bus" };

/** The value kind each option member of a sound function's options takes. */
type OptionKinds = Readonly<Record<string, "number" | "boolean" | "string">>;

const PLAY_OPTIONS: OptionKinds = {
    duration: "number",
    loop: "boolean",
    loopEnd: "number",
    loopStart: "number",
    pitch: "number",
    playbackRate: "number",
    startOffset: "number",
    volume: "number",
    waitTime: "number",
};

const SOUND_OPTIONS: OptionKinds = {
    autoplay: "boolean",
    duration: "number",
    loop: "boolean",
    loopEnd: "number",
    loopStart: "number",
    maxInstances: "number",
    pitch: "number",
    playbackRate: "number",
    startOffset: "number",
    volume: "number",
    skipCodecCheck: "boolean",
};

/** An analyzer's options (`enableAnalyzer`). */
const ANALYZER_OPTIONS: OptionKinds = {
    fftSize: "number",
    minDecibels: "number",
    maxDecibels: "number",
    smoothing: "number",
};

/** A source's options (`createSoundSourceAsync`); `outBus` is consumed. */
const SOURCE_OPTIONS: OptionKinds = {
    name: "string",
    outBusAutoDefault: "boolean",
    volume: "number",
};

/** A streaming sound's options (`createStreamingSoundAsync`); `outBus` is consumed. */
const STREAMING_OPTIONS: OptionKinds = {
    autoplay: "boolean",
    loop: "boolean",
    maxInstances: "number",
    preloadCount: "number",
    startOffset: "number",
    volume: "number",
};

/** A streaming sound's per-play options. */
const STREAMING_PLAY_OPTIONS: OptionKinds = {
    loop: "boolean",
    startOffset: "number",
    volume: "number",
};

/** A bus's options (`createAudioBusAsync`). */
const BUS_OPTIONS: OptionKinds = { volume: "number" };

/** A ramp's options (`setSoundVolume`, `setMasterVolume`). */
const RAMP_OPTIONS: OptionsShape = {
    cppType: "bbl::RampOptions",
    kinds: { duration: "number", shape: "string" },
};

/**
 * `createAudioEngineAsync`'s options. The pin reads the three resume
 * switches only in the browser hooks a native engine has nothing to install
 * (`ENGINE_ADAPTERS` in static-sound-library.ts), so each refuses by name;
 * `audioContext` is adopted (`compileEngineCreation`).
 */
const ENGINE_OPTIONS: OptionsShape = {
    cppType: "bbl::AudioEngineOptions",
    kinds: { volume: "number", parameterRampDuration: "number" },
    refusals: {
        resumeOnInteraction:
            "the native engine installs no document click resume hook",
        resumeOnPause: "the native engine installs no statechange resume timer",
        resumeOnPauseRetryInterval:
            "the native engine installs no statechange resume timer",
    },
    label: "Audio engine",
};

/** `enableSpatial`'s scalar options: the panner's attributes and models. */
const SPATIAL_OPTIONS: OptionKinds = {
    coneInnerAngle: "number",
    coneOuterAngle: "number",
    coneOuterVolume: "number",
    distanceModel: "string",
    maxDistance: "number",
    minDistance: "number",
    panningEnabled: "boolean",
    panningModel: "string",
    rolloffFactor: "number",
};

const SPATIAL_OPTION_REFUSALS: Readonly<Record<string, string>> = {
    position: "place the sound with setSpatialPosition",
    orientation: "orientation is not lowered",
    rotationQuaternion: "orientation is not lowered",
    attachedTo: "attaching a sound to a world transform is not lowered",
    attachmentType: "attaching a sound to a world transform is not lowered",
};

/**
 * Writes an options member a scalar kind does not describe, already
 * selected present; `present` is the run-time condition that selected it,
 * none when it is always present.
 */
type OptionConsumer = (
    member: RetainedOption,
    target: string,
    site: ts.Expression,
    present: string | undefined,
) => void;

/** How a family function's options record lowers. */
interface OptionsShape {
    /** The library's value struct. */
    readonly cppType: string;
    readonly kinds: OptionKinds;
    /** Members that refuse, with the reason. */
    readonly refusals?: Readonly<Record<string, string>>;
    /** Members written by their own consumer, by name. */
    readonly consumers?: Readonly<Record<string, OptionConsumer>>;
    /** The options' owner, in refusals. */
    readonly label?: string;
}

/** A lowered options record and, when a refused member may be present, its error. */
interface LoweredOptions {
    /** The value struct's native name. */
    readonly options: string;
    /**
     * A `std::optional<bbl::js::Error>` holding the refusal of a member
     * present at run time; the caller rejects or throws it.
     */
    readonly refused?: string;
}

/**
 * A family function's options record as the library's value struct, each
 * present member written in source order; an absent argument is the
 * struct's defaults. A refused member present at generation fails there;
 * one whose presence is a run-time fact sets `refused`.
 */
function soundOptions(
    context: AudioIntrinsicContext,
    argument: ts.Expression | undefined,
    shape: OptionsShape,
): LoweredOptions {
    const {
        cppType,
        kinds,
        refusals = {},
        consumers = {},
        label = "Static sound",
    } = shape;
    // Named for its struct (`bbl::AudioEngineOptions` -> `audio_engine_options`).
    const target = context.allocateTemporaryCppName(
        snakeCase(cppType.replace(/^bbl::/, "")),
    );
    context.emit({
        kind: "declaration",
        type: cppType,
        name: target,
        initializer: "{}",
    });
    if (!argument) return { options: target };
    const value = context.compileValue(argument);
    if (isAbsentValue(value)) {
        context.emitDiscardedValue(value);
        return { options: target };
    }
    const owner = context.bindings.pinValueToTemporary(
        value,
        "sound_options_owner",
        argument,
    );
    const nullable = isNullable(context.checker.getTypeAtLocation(argument));
    const present = nullable ? presenceCpp(owner) : undefined;
    if (nullable && !present)
        context.fail(
            argument,
            `${label} options that may be absent need represented presence.`,
        );
    // `{ member: undefined }` is the absent member.
    const members = retainedOptions(context, owner, argument).filter(
        (member) =>
            member.value?.kind !== "json-null" &&
            member.type?.kind !== "undefined",
    );
    const refusal = (member: RetainedOption): string =>
        `${label} option '${member.name}' is not lowered: ${refusals[member.name]}.`;
    const refusedMembers = members.filter((member) => refusals[member.name]);
    for (const member of refusedMembers)
        if (!retainedOptionPresent(member))
            context.fail(argument, refusal(member));
    const refused = refusedMembers.length
        ? pinCpp(
              context,
              "{}",
              "options_refused",
              "std::optional<bbl::js::Error>",
          )
        : undefined;
    if (present) context.emit({ kind: "open", code: `if (${present}) {` });
    for (const member of members) {
        if (refusals[member.name]) {
            context.emit(
                `if (${retainedOptionPresent(member)}) ${refused} = bbl::js::make_error("Error", ${context.cppString(refusal(member))});`,
            );
            continue;
        }
        const consume = consumers[member.name];
        if (consume) {
            const selected = [present, retainedOptionPresent(member)].filter(
                (test) => test !== undefined,
            );
            emitPresentOption(context, member, (value) =>
                consume(
                    value,
                    target,
                    argument,
                    selected.length ? selected.join(" && ") : undefined,
                ),
            );
            continue;
        }
        const kind = kinds[member.name];
        if (!kind)
            context.fail(
                argument,
                `'${member.name}' is not a ${label.toLowerCase()} option.`,
            );
        emitPresentOption(context, member, (selected) =>
            emitScalarOption(
                context,
                selected,
                kind,
                `${target}.${cppIdentifier(snakeCase(member.name))}`,
                argument,
            ),
        );
    }
    if (present) context.emit({ kind: "close", code: "}" });
    return { options: target, ...(refused ? { refused } : {}) };
}

/** The pin's scalar setters share one ordered value and optional ramp contract. */
function rampedScalarCall(
    context: AudioIntrinsicContext,
    call: ts.CallExpression,
    receiver: string,
    nativeFunction: string,
    label: string,
): Value {
    const value = pinCpp(
        context,
        context.compileNumber(argumentAt(call, 1), "double"),
        label,
        "const double",
    );
    const ramp = call.arguments[2]
        ? soundOptions(context, call.arguments[2], RAMP_OPTIONS)
        : undefined;
    return {
        kind: "void",
        cpp: `bbl::${nativeFunction}(${receiver}, ${value}${ramp ? `, bbl::js::Nullable<bbl::RampOptions>(${ramp.options})` : ""})`,
    };
}

/** `outBus`: a bus the program created (`createAudioBusAsync`). */
function outBusConsumer(context: AudioIntrinsicContext): OptionConsumer {
    return (member, target, site) => {
        const bus =
            member.value?.kind === "audio-bus" ||
            (member.type?.kind === "handle" &&
                member.type.handle === "audio-bus");
        if (!bus)
            context.fail(
                site,
                "An 'outBus' option must be an AudioBus created by createAudioBusAsync.",
            );
        context.emit(`${target}.out_bus = ${member.cpp};`);
    };
}

/** Throw a refused member's error where the call returns no promise to reject. */
function throwWhenRefused(
    context: AudioIntrinsicContext,
    lowered: LoweredOptions,
): void {
    if (lowered.refused)
        context.emit(
            `if (${lowered.refused}) std::rethrow_exception(*${lowered.refused});`,
        );
}

/**
 * A spatial position, `{ x, y, z }` at JavaScript number precision. A
 * computed one (`opts.listenerPosition()`) is evaluated once, into a
 * temporary, before its lanes are read.
 */
function spatialVector(
    context: AudioIntrinsicContext,
    expression: ts.Expression,
): string {
    if (!ts.isCallExpression(expression))
        return context.compileVec3(expression, "double");
    const value = context.compileValue(expression);
    if (value.kind !== "data" || value.dataType?.kind !== "struct")
        context.fail(expression, "Expected a Vec3 record { x, y, z }.");
    const name = pinCpp(context, value.cpp, "spatial_vector");
    return context.vec3FromRecord(
        { ...value, cpp: name },
        expression,
        "double",
    );
}

/**
 * `panningModel: "HRTF"` written as such: HRTF panning needs an HRTF
 * database this build does not package, and equal-power panning is not it.
 * A model chosen at run time throws there (`audio_set_panner_model`).
 */
function refuseHrtf(
    context: AudioIntrinsicContext,
    argument: ts.Expression | undefined,
): void {
    if (!argument) return;
    const model = context.checker
        .getTypeAtLocation(argument)
        .getProperty("panningModel");
    if (!model) return;
    const type = context.checker.getNonNullableType(
        context.checker.getTypeOfSymbolAtLocation(model, argument),
    );
    if (type.isStringLiteral() && type.value === "HRTF")
        context.fail(
            argument,
            'Spatial panningModel "HRTF" is not lowered: it needs an HRTF database, which this build does not package.',
        );
}

/**
 * An analyzer readout's destination, evaluated into a temporary in source
 * order: a `Float32Array` as it is, a `Uint8Array` as the library's view over
 * the same buffer, so the readout lands in the program's array.
 */
function analyserReadout(
    context: AudioIntrinsicContext,
    call: ts.CallExpression,
    bytes: boolean,
): string {
    const argument = argumentAt(call, 1);
    const value = context.compileValue(argument);
    const kind = bytes ? "u8array" : "f32array";
    if (value.kind !== "data" || value.dataType?.kind !== kind)
        return context.fail(
            argument,
            `An analyzer readout writes into a ${bytes ? "Uint8Array" : "Float32Array"}.`,
        );
    const out = context.bindings.pinValueToTemporary(
        value,
        "analyser_readout",
        argument,
    ).cpp;
    return bytes
        ? `bbl::js::TypedArray<std::uint8_t>(${out}.buffer(), static_cast<double>(${out}.byte_offset()), static_cast<double>(${out}.size()))`
        : out;
}

/** The pin's own `cleanAudioUrl` (audio-fetch.ts), run at generation: the URL as the library requests it. */
function cleanAudioUrl(url: string): string {
    const cleaned = pinnedModuleFunction(
        "src/audio/audio-fetch.ts",
        "cleanAudioUrl",
    )(url);
    if (typeof cleaned !== "string")
        throw new Error("The pinned cleanAudioUrl returned no string.");
    return cleaned;
}

/**
 * A `createSoundAsync` / `createSoundBufferAsync` source: a URL selecting
 * packaged audio (each file it may select packaged, registered as the
 * library requests it, its decoder linked), an array literal of such URLs
 * (the pin decodes the first its codecs accept), an `ArrayBuffer`, an
 * `AudioBuffer` or a sound buffer.
 */
function soundSource(
    context: AudioIntrinsicContext,
    call: ts.CallExpression,
    name: string,
): string {
    const argument = argumentAt(call, 1);
    const url = (element: ts.Expression): string =>
        packagedAudioUrl(
            context,
            call,
            element,
            `A ${name} URL must select packaged audio a linked decoder reads: a literal, or a runtime string whose candidates generation can find.`,
            cleanAudioUrl,
            "sound_url",
        );
    const type = context.checker.getTypeAtLocation(argument);
    if (valueKindOf(type) === "string") return url(argument);
    const list = context.unwrap(argument);
    if (ts.isArrayLiteralExpression(list)) {
        if (list.elements.some(ts.isSpreadElement))
            return context.fail(
                list,
                `A ${name} URL list is an array literal of URLs, without spreads.`,
            );
        return `bbl::js::Array<std::string>{${list.elements.map(url).join(", ")}}`;
    }
    const value = context.compileValue(argument);
    if (value.kind === "audio-buffer" || value.kind === "sound-buffer")
        return context.bindings.pinValueToTemporary(
            value,
            "sound_buffer",
            argument,
        ).cpp;
    if (value.kind === "data" && value.dataType?.kind === "arraybuffer") {
        for (const codec of AUDIO_CODECS)
            context.reachFeature(`audio:decode-${codec}`, call);
        return context.bindings.pinValueToTemporary(
            value,
            "sound_bytes",
            argument,
        ).cpp;
    }
    return context.fail(
        argument,
        `${name} takes a packaged URL, an array literal of packaged URLs, an ArrayBuffer, an AudioBuffer or a SoundBuffer.`,
    );
}

/**
 * A realm's own audio engine, as both pipelines spell it: its context opens
 * its device in a native job on the session, and the engine promise
 * settles after that device transition (the audio contract), the pin's
 * function building the engine on it with the options (`bbl::AudioEngineOptions`).
 */
export function realmAudioEngineCpp(session: string, options: string): string {
    return (
        `bbl::pal::audio_create_context_async(${session}).then(bbl::js::make_closure(std::tuple{${options}}, [](auto& captured, const bbl::pal::AudioContextHandle& context) { ` +
        `auto options = std::get<0>(captured); options.audio_context = context; ` +
        `return bbl::create_audio_engine_async(std::move(options)); }))`
    );
}

/** `createSoundSourceAsync(engine, node, options)`: the pin's source over a node the program built. */
export function soundSourceCpp(
    engine: string,
    node: string,
    options: string,
): string {
    return `bbl::create_sound_source_async(${engine}, ${node}, ${options})`;
}

/**
 * `unlockAudioEngineAsync(engine)`: `ctx.resume()` behind the pin's own
 * `state !== "running"` guard, which the PAL's resume already carries.
 */
export function audioEngineUnlockCpp(engine: string): string {
    return `bbl::pal::audio_resume((${engine}).context)`;
}

/**
 * `createAudioEngineAsync`: the call site opens the context (a device
 * opening is the PAL's) unless the options adopt one, and the pin's own
 * function builds the engine on it: its main output and bus, the master
 * volume ramped there, and its ramp duration.
 */
function compileEngineCreation(
    context: AudioIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 0, 1);
    // Whether the options adopt a context: always, or where a run-time
    // condition holds.
    const adoption: { adopts?: "always" | "maybe" } = {};
    const lowered = soundOptions(context, call.arguments[0], {
        ...ENGINE_OPTIONS,
        consumers: {
            audioContext: (member, target, site, present) => {
                if (
                    member.type?.kind !== "handle" ||
                    member.type.handle !== "audio-context"
                )
                    context.fail(
                        site,
                        "createAudioEngineAsync option 'audioContext' is not an AudioContext the engine adopts.",
                    );
                adoption.adopts = present ? "maybe" : "always";
                context.emit(`${target}.audio_context = ${member.cpp};`);
            },
        },
    });
    reachLibraryRoot(
        context,
        "createAudioEngineAsync",
        "audio:pinned-engine",
        call,
    );
    const { options, refused } = lowered;
    const { adopts } = adoption;
    const session = context.audioSessionCpp();
    const created = `bbl::create_audio_engine_async(${options})`;
    if (context.options.workers) {
        // A realm's own context opens its device in a native job
        // (`realmAudioEngineCpp`); on an adopted context, already open, the
        // pin's function runs at the call. The engine is built on the realm.
        const opened = realmAudioEngineCpp(session, options);
        return {
            kind: "promise",
            cpp: rejectedWhenRefused(
                refused,
                "bbl::AudioEngineHandle",
                adopts === "always"
                    ? created
                    : adopts === "maybe"
                      ? `(${options}.audio_context ? ${created} : ${opened})`
                      : opened,
            ),
            promiseType: "bbl::AudioEngineHandle",
            promiseResult: {
                kind: "audio-engine",
                cpp: "",
                dataType: audioEngineType,
            },
        };
    }
    // The entry realm reads the settlement in place: a refused member
    // throws, and the pin's coroutine settles on a private loop.
    throwWhenRefused(context, lowered);
    const opened = `bbl::pal::audio_create_context(${session})`;
    if (adopts === "maybe")
        context.emit(
            `if (!${options}.audio_context) ${options}.audio_context = ${opened};`,
        );
    else if (!adopts) context.emit(`${options}.audio_context = ${opened};`);
    return context.bindings.pinValueToTemporary(
        {
            kind: "audio-engine",
            cpp: `bbl::js::settle_in_place<bbl::AudioEngineHandle>([&] { return ${created}; })`,
            dataType: audioEngineType,
        },
        "audio_engine",
        call,
    );
}

/** A call into the pin's lowered family, or undefined for any other name. */
function compileLibraryCall(
    context: AudioIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    switch (importedName) {
        case "createAudioEngineAsync":
            return compileEngineCreation(context, call);
        case "setMasterVolume": {
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "master_engine",
            );
            return rampedScalarCall(
                context,
                call,
                engine,
                "set_master_volume",
                "master_volume",
            );
        }
        case "getMasterVolume": {
            context.expectArgumentCount(call, 1, 1);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "audio-engine", argumentAt(call, 0));
            // `setMasterVolume` changes it: two reads are two.
            return {
                kind: "number",
                cpp: `bbl::get_master_volume(${engine.cpp})`,
                impure: true,
            };
        }
        case "createSoundAsync": {
            // The library listens for its sources' `ended` and decodes on
            // native jobs: both are an application realm's.
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "sound_engine",
            );
            const source = soundSource(context, call, importedName);
            const { options, refused } = soundOptions(
                context,
                call.arguments[2],
                {
                    cppType: "bbl::StaticSoundOptions",
                    kinds: SOUND_OPTIONS,
                    consumers: { outBus: outBusConsumer(context) },
                },
            );
            return {
                kind: "promise",
                cpp: rejectedWhenRefused(
                    refused,
                    "std::shared_ptr<bbl::StaticSound>",
                    `bbl::create_sound_async(${engine}, ${source}, ${options})`,
                ),
                promiseType: "std::shared_ptr<bbl::StaticSound>",
                promiseResult: {
                    kind: "static-sound",
                    cpp: "",
                    dataType: staticSoundType,
                },
            };
        }
        case "createSoundBufferAsync": {
            // Decoded on native jobs and fetched like a sound's source.
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "buffer_engine",
            );
            const source = soundSource(context, call, importedName);
            const { options } = soundOptions(context, call.arguments[2], {
                cppType: "bbl::SoundBufferOptions",
                kinds: { skipCodecCheck: "boolean" },
                label: "Sound buffer",
            });
            return {
                kind: "promise",
                cpp: `bbl::create_sound_buffer_async(${engine}, ${source}, ${options})`,
                promiseType: "std::shared_ptr<bbl::SoundBuffer>",
                promiseResult: {
                    kind: "sound-buffer",
                    cpp: "",
                    dataType: soundBufferType,
                },
            };
        }
        case "createSoundSourceAsync": {
            // A node the caller built, routed as a sound into a bus.
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "source_engine",
            );
            const node = context.compileValue(argumentAt(call, 1));
            context.expectKind(node, "audio-node", argumentAt(call, 1));
            const input = context.bindings.pinValueToTemporary(
                node,
                "source_node",
                argumentAt(call, 1),
            ).cpp;
            const lowered = soundOptions(context, call.arguments[2], {
                cppType: "bbl::SoundSourceOptions",
                kinds: SOURCE_OPTIONS,
                consumers: { outBus: outBusConsumer(context) },
                label: "Sound source",
            });
            const created = soundSourceCpp(engine, input, lowered.options);
            if (context.options.workers)
                return {
                    kind: "promise",
                    cpp: created,
                    promiseType: "std::shared_ptr<bbl::AudioInputSource>",
                    promiseResult: {
                        kind: "audio-source",
                        cpp: "",
                        dataType: audioSourceType,
                    },
                };
            // The entry realm reads the settlement in place: the pin's
            // function never suspends.
            return context.bindings.pinValueToTemporary(
                {
                    kind: "audio-source",
                    cpp: `bbl::js::settle_in_place<std::shared_ptr<bbl::AudioInputSource>>([&] { return ${created}; })`,
                    dataType: audioSourceType,
                },
                "audio_source",
                call,
            );
        }
        case "setSoundSourceVolume": {
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            const source = receiverArgument(
                context,
                call,
                "audio-source",
                "audio_source",
            );
            return rampedScalarCall(
                context,
                call,
                source,
                "set_sound_source_volume",
                "source_volume",
            );
        }
        case "disposeSoundSource": {
            context.expectArgumentCount(call, 1, 1);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            return {
                kind: "void",
                cpp: soundSourceDisposalCpp(
                    receiverArgument(
                        context,
                        call,
                        "audio-source",
                        "audio_source",
                    ),
                ),
            };
        }
        case "createStreamingSoundAsync": {
            // A packaged media element per instance, played through its
            // source node; its events and decode are an application realm's.
            context.expectArgumentCount(call, 2, 3);
            if (!context.options.workers) throw new ApplicationRealmRequired();
            reachLibraryRoot(
                context,
                importedName,
                "audio:streaming-sound",
                call,
            );
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "streaming_engine",
            );
            const argument = argumentAt(call, 1);
            let source: string;
            if (
                valueKindOf(context.checker.getTypeAtLocation(argument)) ===
                    "string" ||
                ts.isArrayLiteralExpression(context.unwrap(argument))
            )
                source = soundSource(context, call, importedName);
            else {
                // An Audio element the program built plays as given.
                const element = context.compileValue(argument);
                if (element.kind !== "audio-element")
                    return context.fail(
                        argument,
                        "createStreamingSoundAsync takes a packaged URL, an array literal of packaged URLs or an Audio element.",
                    );
                source = context.bindings.pinValueToTemporary(
                    element,
                    "streaming_element",
                    argument,
                ).cpp;
            }
            const { options, refused } = soundOptions(
                context,
                call.arguments[2],
                {
                    cppType: "bbl::StreamingSoundOptions",
                    kinds: STREAMING_OPTIONS,
                    consumers: { outBus: outBusConsumer(context) },
                    label: "Streaming sound",
                },
            );
            return {
                kind: "promise",
                cpp: rejectedWhenRefused(
                    refused,
                    "std::shared_ptr<bbl::StreamingSound>",
                    `bbl::create_streaming_sound_async(${engine}, ${source}, ${options})`,
                ),
                promiseType: "std::shared_ptr<bbl::StreamingSound>",
                promiseResult: {
                    kind: "streaming-sound",
                    cpp: "",
                    dataType: streamingSoundType,
                },
            };
        }
        case "playStreamingSound":
        case "resumeStreamingSound": {
            context.expectArgumentCount(call, 1, 2);
            reachLibraryRoot(
                context,
                importedName,
                "audio:streaming-sound",
                call,
            );
            const sound = receiverArgument(
                context,
                call,
                "streaming-sound",
                "streaming_sound",
            );
            const lowered = soundOptions(context, call.arguments[1], {
                cppType: "bbl::StreamingSoundPlayOptions",
                kinds: STREAMING_PLAY_OPTIONS,
                label: "Streaming sound",
            });
            return {
                kind: "void",
                cpp: `bbl::${snakeCase(importedName)}(${sound}, ${lowered.options})`,
            };
        }
        case "pauseStreamingSound":
        case "stopStreamingSound":
        case "disposeStreamingSound": {
            context.expectArgumentCount(call, 1, 1);
            reachLibraryRoot(
                context,
                importedName,
                "audio:streaming-sound",
                call,
            );
            return {
                kind: "void",
                cpp: `bbl::${snakeCase(importedName)}(${receiverArgument(context, call, "streaming-sound", "streaming_sound")})`,
            };
        }
        case "setStreamingSoundVolume": {
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(
                context,
                importedName,
                "audio:streaming-sound",
                call,
            );
            const sound = receiverArgument(
                context,
                call,
                "streaming-sound",
                "streaming_sound",
            );
            return rampedScalarCall(
                context,
                call,
                sound,
                "set_streaming_sound_volume",
                "streaming_volume",
            );
        }
        case "preloadStreamingInstanceAsync":
        case "preloadStreamingInstancesAsync": {
            const many = importedName === "preloadStreamingInstancesAsync";
            context.expectArgumentCount(call, many ? 2 : 1, many ? 2 : 1);
            reachLibraryRoot(
                context,
                importedName,
                "audio:streaming-sound",
                call,
            );
            const sound = receiverArgument(
                context,
                call,
                "streaming-sound",
                "streaming_sound",
            );
            const count = many
                ? `, ${pinCpp(context, context.compileNumber(argumentAt(call, 1), "double"), "preload_count", "const double")}`
                : "";
            return voidPromise(
                `bbl::${snakeCase(importedName)}(${sound}${count})`,
            );
        }
        case "createAudioBusAsync": {
            // The bus settles on the realm's loop, as the pin's does.
            context.expectArgumentCount(call, 2, 3);
            if (!context.options.workers) throw new ApplicationRealmRequired();
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "bus_engine",
            );
            const name = context.compileValue(argumentAt(call, 1));
            context.expectKind(name, "string", argumentAt(call, 1));
            const pinnedName = context.bindings.pinValueToTemporary(
                name,
                "bus_name",
                argumentAt(call, 1),
            ).cpp;
            const { options, refused } = soundOptions(
                context,
                call.arguments[2],
                {
                    cppType: "bbl::AudioBusOptions",
                    kinds: BUS_OPTIONS,
                    consumers: { outBus: outBusConsumer(context) },
                    label: "Audio bus",
                },
            );
            return {
                kind: "promise",
                cpp: rejectedWhenRefused(
                    refused,
                    "std::shared_ptr<bbl::AudioBus>",
                    `bbl::create_audio_bus_async(${engine}, ${pinnedName}, ${options})`,
                ),
                promiseType: "std::shared_ptr<bbl::AudioBus>",
                promiseResult: {
                    kind: "audio-bus",
                    cpp: "",
                    dataType: audioBusType,
                },
            };
        }
        case "setBusVolume": {
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            const bus = receiverArgument(
                context,
                call,
                "audio-bus",
                "audio_bus",
            );
            return rampedScalarCall(
                context,
                call,
                bus,
                "set_bus_volume",
                "bus_volume",
            );
        }
        case "disposeAudioBus": {
            context.expectArgumentCount(call, 1, 1);
            reachLibraryRoot(
                context,
                importedName,
                "audio:pinned-engine",
                call,
            );
            return {
                kind: "void",
                cpp: `bbl::dispose_audio_bus(${receiverArgument(context, call, "audio-bus", "audio_bus")})`,
            };
        }
        case "playSound":
        case "stopSound": {
            context.expectArgumentCount(call, 1, 2);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            const lowered = soundOptions(
                context,
                call.arguments[1],
                importedName === "playSound"
                    ? {
                          cppType: "bbl::StaticSoundPlayOptions",
                          kinds: PLAY_OPTIONS,
                      }
                    : {
                          cppType: "bbl::StaticSoundStopOptions",
                          kinds: { waitTime: "number" },
                      },
            );
            throwWhenRefused(context, lowered);
            return {
                kind: "void",
                cpp: `bbl::${importedName === "playSound" ? "play_sound" : "stop_sound"}(${sound}, ${lowered.options})`,
            };
        }
        case "setSoundVolume": {
            context.expectArgumentCount(call, 2, 3);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            return rampedScalarCall(
                context,
                call,
                sound,
                "set_sound_volume",
                "sound_volume",
            );
        }
        case "disposeSound": {
            context.expectArgumentCount(call, 1, 1);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            return {
                kind: "void",
                cpp: `bbl::dispose_sound(${receiverArgument(context, call, "static-sound", "static_sound")})`,
            };
        }
        case "enableSpatial": {
            context.expectArgumentCount(call, 1, 2);
            reachLibraryRoot(
                context,
                importedName,
                "audio:spatial-sound",
                call,
            );
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            refuseHrtf(context, call.arguments[1]);
            const lowered = soundOptions(context, call.arguments[1], {
                cppType: "bbl::SpatialSoundOptions",
                kinds: SPATIAL_OPTIONS,
                refusals: SPATIAL_OPTION_REFUSALS,
                label: "Spatial",
            });
            throwWhenRefused(context, lowered);
            return {
                kind: "void",
                cpp: `bbl::enable_spatial(${sound}, ${lowered.options})`,
            };
        }
        case "enableAnalyzer": {
            // A static sound's analyser tap off its volume.
            context.expectArgumentCount(call, 1, 2);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            context.reachFeature("audio:analyser", call);
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            const lowered = soundOptions(context, call.arguments[1], {
                cppType: "bbl::AudioAnalyzerOptions",
                kinds: ANALYZER_OPTIONS,
                label: "Analyzer",
            });
            return {
                kind: "void",
                cpp: `bbl::enable_analyzer(${sound}, ${lowered.options})`,
            };
        }
        case "getByteFrequencyData":
        case "getFloatFrequencyData":
        case "getByteTimeDomainData":
        case "getFloatTimeDomainData": {
            context.expectArgumentCount(call, 2, 2);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            context.reachFeature("audio:analyser", call);
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            return {
                kind: "void",
                cpp: `bbl::${snakeCase(importedName)}(${sound}, ${analyserReadout(context, call, importedName.includes("Byte"))})`,
            };
        }
        case "enableStereo":
        case "setStereoPan": {
            // A static sound's stereo panner sub-node.
            const stereo = importedName === "enableStereo";
            context.expectArgumentCount(call, stereo ? 1 : 2, stereo ? 2 : 3);
            reachLibraryRoot(context, importedName, "audio:static-sound", call);
            context.reachFeature("audio:stereo-panner", call);
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            if (stereo) {
                const lowered = soundOptions(context, call.arguments[1], {
                    cppType: "bbl::StereoSoundOptions",
                    kinds: { pan: "number" },
                    label: "Stereo",
                });
                return {
                    kind: "void",
                    cpp: `bbl::enable_stereo(${sound}, ${lowered.options})`,
                };
            }
            return rampedScalarCall(
                context,
                call,
                sound,
                "set_stereo_pan",
                "stereo_pan",
            );
        }
        case "setSpatialPosition": {
            context.expectArgumentCount(call, 2, 2);
            reachLibraryRoot(
                context,
                importedName,
                "audio:spatial-sound",
                call,
            );
            const sound = receiverArgument(
                context,
                call,
                "static-sound",
                "static_sound",
            );
            return {
                kind: "void",
                cpp: `bbl::set_spatial_position(${sound}, ${spatialVector(context, argumentAt(call, 1))})`,
            };
        }
        case "createAudioEngineMediaStream": {
            // The pin's tap over the engine's main output: a stream
            // destination whose stream the program reads as `stream`.
            context.expectArgumentCount(call, 1, 1);
            reachLibraryRoot(
                context,
                importedName,
                "audio:engine-media-stream",
                call,
            );
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "audio-engine", argumentAt(call, 0));
            const output = context.allocateTemporaryCppName(
                "engine_media_stream",
            );
            context.emit({
                kind: "declaration",
                type: "const std::shared_ptr<bbl::AudioEngineMediaStream>",
                name: output,
                initializer: `bbl::create_audio_engine_media_stream(${engine.cpp})`,
            });
            return {
                kind: "record",
                cpp: output,
                recordProperties: {
                    stream: mediaStreamValue(`${output}->stream`),
                },
            };
        }
        case "setSpatialListenerPosition": {
            context.expectArgumentCount(call, 2, 2);
            reachLibraryRoot(
                context,
                importedName,
                "audio:spatial-sound",
                call,
            );
            const engine = receiverArgument(
                context,
                call,
                "audio-engine",
                "listener_engine",
            );
            return {
                kind: "void",
                cpp: `bbl::set_spatial_listener_position(${engine}, ${spatialVector(context, argumentAt(call, 1))})`,
            };
        }
        default:
            return undefined;
    }
}

export function compileAudioIntrinsic(
    context: AudioIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    refuseAudioName(
        context,
        REFUSED_BY_NAME,
        importedName,
        call,
        "Babylon Lite audio",
    );
    const library = compileLibraryCall(context, importedName, call);
    if (library) return library;

    switch (importedName) {
        case "unlockAudioEngineAsync": {
            context.expectArgumentCount(call, 1, 1);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "audio-engine", argumentAt(call, 0));
            return { kind: "void", cpp: audioEngineUnlockCpp(engine.cpp) };
        }

        case "disposeAudioEngine": {
            context.expectArgumentCount(call, 1, 1);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "audio-engine", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: audioEngineDisposalCpp(
                    engineSoundsDisposer(context),
                    engine.cpp,
                ),
            };
        }

        default:
            return undefined;
    }
}
