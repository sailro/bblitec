import type { GeometryOutputTaskManifest } from "../types.js";

/** The previous-depth contract stores view depth in velocity Z, which needs an RGBA float target. */
const PREVIOUS_DEPTH_FORMATS: ReadonlySet<string> = new Set([
    "rgba16float",
    "rgba32float",
]);

/**
 * `enableGeometryVelocity`'s rules and call, for both pipelines: why a
 * geometry task's manifest refuses it (`refusal`, undefined where none),
 * the feature it reaches, its native call.
 */
export const GEOMETRY_VELOCITY = {
    feature: "renderer:geometry-velocity",
    refusal: (
        manifest: GeometryOutputTaskManifest,
        previousDepth: boolean,
    ): string | undefined =>
        !manifest.attachments.includes("LINEAR_VELOCITY")
            ? "Geometry velocity requires a live LINEAR_VELOCITY attachment."
            : previousDepth &&
                !PREVIOUS_DEPTH_FORMATS.has(manifest.velocityFormat ?? "")
              ? "Geometry previous-depth velocity requires a floating-point RGBA velocity attachment."
              : undefined,
    /** Why a call where the program already started or registered refuses. */
    lateRefusal:
        "enableGeometryVelocity is lowered as an unconditional call before " +
        "scene registration: the geometry views it marks compose at registration.",
    cpp: (engine: string, task: string, previousDepth: boolean): string =>
        `bbl::upstream::enable_geometry_velocity(${engine}, ${task}, ${previousDepth ? "true" : "false"})`,
} as const;
