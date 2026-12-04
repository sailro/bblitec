import { writable } from "../emission-transaction.js";
import ts from "typescript";
import {
    staticNumberValue,
    type PositiveIntegerContext,
} from "../option-helpers.js";
import { type Value } from "../types.js";

/**
 * Record a write to a camera record on that camera's replayable program, or
 * drop the program when the write cannot be replayed.
 *
 * The polarity is deliberate. A recorded program is only worth anything if
 * it describes the camera the scene actually built, and there are several
 * places that write `engine.cameras[...]` -- through the camera handle,
 * through `scene.camera`, and through the vector setters. An unrecognised
 * write therefore has to *invalidate*, so a site that forgets to call this
 * leaves the program stale only if it also forgets the write is a write.
 * Its one consumer -- the node-particle flow-map build, which replays the
 * camera at generation -- then refuses by name instead of baking against a
 * view-projection the scene never had.
 */
export function noteCameraRecordWrite(
    context: PositiveIntegerContext,
    camera: Value | undefined,
    property: string,
    value: ts.Expression | undefined,
    simple: boolean,
): void {
    if (!camera?.cameraProgram) return;
    const written = value ? staticNumberValue(context, value) : undefined;
    if (!simple || written === undefined) {
        delete writable(camera).cameraProgram;
        return;
    }
    writable(camera.cameraProgram.properties).push([property, written]);
}

/** The lanes of the pin's `NormalizedViewport`, in its native order. */
export const CAMERA_VIEWPORT_LANES = ["x", "y", "width", "height"] as const;

/**
 * Why a camera viewport lane refuses; undefined for a fraction generation
 * knows inside [0, 1]. The pinned render task multiplies the raw fraction
 * by the target extent where `resolveCameraViewport` clamps it first, so
 * the two agree only there, and this port emits the clamping one. A lane
 * it cannot prove is inside refuses too (`{ x: t, width: 1 - t }`).
 */
export function cameraViewportLaneRefusal(
    name: string,
    fraction: number | undefined,
): string | undefined {
    return fraction === undefined || fraction < 0 || fraction > 1
        ? `A camera viewport '${name}' must be a generation-known fraction ` +
              "inside [0, 1]: the pinned render task multiplies the raw " +
              "fraction by the target extent where resolveCameraViewport " +
              "clamps it first, so the two agree only there -- and this port " +
              "emits the clamping one."
        : undefined;
}

/**
 * `camera.viewport = { x, y, width, height }` on a camera's record, its
 * lanes doubles (`getEffectiveAspectRatio` divides them as JavaScript
 * numbers before the projection's float32 store).
 */
export function cameraViewportStoreCpp(
    record: string,
    lanes: readonly string[],
): string {
    return `${record}.viewport = bbl::NormalizedViewport{${lanes.join(", ")}};`;
}
