/**
 * A scene's image-processing properties (`scene.imageProcessing.<name> =
 * value`), as both pipelines store them on the scene's environment.
 */

import { stringLiteral } from "../cpp-literals.js";

/** The image-processing properties a program may store; another is unsupported. */
export const SCENE_IMAGE_PROCESSING_PROPERTIES: readonly string[] = [
    "exposure",
    "contrast",
    "toneMapping",
    "toneMappingEnabled",
];

/** The C++ place of a numeric image-processing property (`exposure`, `contrast`): a float. */
export function sceneImageProcessingNumberPlace(
    scene: string,
    property: string,
): string {
    return `${scene}.environment.${property}`;
}

/**
 * `scene.imageProcessing.toneMapping = record`: the name of one of the
 * pin's `ToneMapping` records, whose WGSL composition splices in
 * (`selectToneMapping`, which the walk reaching it records).
 */
export function sceneToneMappingCpp(scene: string, record: string): string {
    return `${scene}.environment.tone_mapping = ${stringLiteral(record)};`;
}

/**
 * `scene.imageProcessing.toneMappingEnabled = value`: the environment's
 * flag, `value` the C++ of a boolean. The store also makes composition
 * keep both tone-mapping states (`recordToneMappingEnabledMutation`),
 * which the walk reaching it records.
 */
export function sceneToneMappingEnabledCpp(
    scene: string,
    value: string,
): string {
    return `${scene}.environment.tone_mapping_enabled = ${value};`;
}
