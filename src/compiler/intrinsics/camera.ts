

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
