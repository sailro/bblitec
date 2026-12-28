import { browserCaptureStaleness } from "../src/capture-instrumented.js";
import { scenes } from "../src/scene-registry.js";

/**
 * Whether a capture directory is evidence for the scene it is named after,
 * at the pin this tree carries.
 *
 * The shader gates read `artifacts/capture/**` as ground truth. A directory
 * no registered scene owns, or one taken through another pin, is not — and
 * answering `false` rather than throwing is what those gates want, because a
 * capture is disposable: an absent or superseded one means "no evidence
 * considered", never "the evidence disagrees".
 */
export function captureIsCurrent(
    sceneId: string,
    captureDirectory: string,
): boolean {
    const scene = scenes.find(({ id }) => id === sceneId);
    if (!scene) return false;
    return browserCaptureStaleness(scene, captureDirectory) === undefined;
}
