import {
    AUDIO_CODECS,
    audioCodecForBytes,
    type AudioCodec,
} from "../audio-codecs.js";
import { readAssetBytesSync } from "./asset-bytes-sync.js";

import { type Feature } from "./types.js";
import {
    AUDIO_ELEMENT_PROPERTIES,
    BIQUAD_FILTER_KINDS,
    OSCILLATOR_WAVES,
    PANNER_MODELS,
    PANNER_PROPERTIES,
    SOURCE_LOOP_MEMBERS,
} from "./web-audio-members.js";

/** `oscillator.type` and `filter.type`: each reached Web Audio spelling's native one. */
const AUDIO_NODE_TYPES: ReadonlyMap<string, string> = new Map([
    ...OSCILLATOR_WAVES,
    ...BIQUAD_FILTER_KINDS,
]);

/** Whether `type` is a reached oscillator or filter type, which a store takes. */
export function isAudioNodeType(type: unknown): type is string {
    return typeof type === "string" && AUDIO_NODE_TYPES.has(type);
}

/**
 * The decoders a decode of fetched bytes needs: each packaged source's
 * codec, by its bytes; every decoder where generation cannot trace them
 * (`sources` undefined).
 */
export function decodedAudioCodecs(
    sources: readonly string[] | undefined,
    fileName: string,
): readonly AudioCodec[] {
    if (!sources) return AUDIO_CODECS;
    return [
        ...new Set(
            sources.flatMap((source) => {
                const codec = audioCodecForBytes(
                    readAssetBytesSync(source, fileName),
                );
                return codec ? [codec] : [];
            }),
        ),
    ];
}

// -- writes --------------------------------------------------------------

/** The Web Audio interface, and record, a lowered value's kind stands for. */
const AUDIO_INTERFACES: Readonly<Record<string, string>> = {
    "audio-buffer": "AudioBuffer",
    "audio-context": "AudioContext",
    "audio-node": "AudioNode",
    "audio-param": "AudioParam",
    "audio-element": "HTMLAudioElement",
    "media-stream-track": "MediaStreamTrack",
};

/**
 * A Web Audio member's written value as the records take it: a scalar, an
 * AudioBuffer, a panner model, a node's type (closed at generation), or a
 * source's `onended` handler.
 */
export type AudioWriteForm =
    | "number"
    | "boolean"
    | "string"
    | "audio-buffer"
    | "panner-model"
    | "node-type"
    | "ended-handler";

/**
 * An application property write the records spell (`webAudioMemberAssign`
 * of `record`): its value's form and the feature it reaches; undefined for
 * a member they do not write.
 */
export function audioWrite(
    kind: string,
    property: string,
):
    | {
          readonly record: string;
          readonly form: AudioWriteForm;
          readonly feature?: Feature;
      }
    | undefined {
    const record = AUDIO_INTERFACES[kind];
    if (!record) return undefined;
    if (kind === "media-stream-track" && property === "enabled")
        return { record, form: "boolean", feature: "platform:media-stream" };
    if (kind === "audio-param")
        return property === "value" ? { record, form: "number" } : undefined;
    if (kind === "audio-element") {
        const member = AUDIO_ELEMENT_PROPERTIES.find(
            ([name, , , writable]) => writable && name === property,
        );
        return member
            ? { record, form: member[1], feature: "audio:media-element" }
            : undefined;
    }
    if (kind !== "audio-node") return undefined;
    if (property === "onended") return { record, form: "ended-handler" };
    if (property === "buffer")
        return {
            record,
            form: "audio-buffer",
            feature: "audio:buffer-source",
        };
    const loop = SOURCE_LOOP_MEMBERS.find(([name]) => name === property);
    if (loop) return { record, form: loop[1], feature: "audio:buffer-source" };
    if (PANNER_PROPERTIES.some(([name]) => name === property))
        return { record, form: "number", feature: "audio:panner" };
    if (PANNER_MODELS.some(([name]) => name === property))
        return { record, form: "panner-model", feature: "audio:panner" };
    if (property === "type") return { record, form: "node-type" };
    return undefined;
}
