// Frame-graph option lowering: render targets, render/copy tasks, and the
// scene's default-render-task flag (geometry tasks are
// geometry-task-options.ts's).
//
// Each function turns a task factory's options argument into the
// C++ options struct literal the PAL executes. The intrinsic lowerer in
// engine.ts calls these through its context.
import type { Feature } from "../types.js";
import type { TaskTextureFacts } from "./geometry-task-options.js";
import { isSampleCount } from "../option-helpers.js";

/** A render target's extent the run computes, as a `double`: its dimension, snapshot when the target is created. */
export function renderTargetDimensionCpp(number: string): string {
    return `bbl::render_target_dimension(${number})`;
}

/** Who owns the texture filling a slot: a task publishing it, or a render target of the program's own. */
type RenderTextureSlotSource =
    TaskTextureFacts["renderTextureSource"] | "render-target";

/** Which textures a slot accepts (`checkRenderTextureSlot`). */
export interface RenderTextureSlot {
    readonly sampling?: "color" | "any";
    readonly sources?: readonly RenderTextureSlotSource[];
}

/**
 * The one place a slot says which textures may fill it.
 *
 * Two axes decide, and both are compile-time constants: the ASPECT
 * (`sampling`) is what a bound view gives the shader, and the SOURCE
 * (`sources`) is who owns the texture -- a geometry task's MRT attachment,
 * its packed output, its own depth, or a render target.
 * A slot naming its accepted set gets a refusal with a source location;
 * leaving it out lets a backend fail a binding at run time instead, which
 * is a PAL adjudicating what Babylon a slot accepts.
 */
export function checkRenderTextureSlot(
    texture: Pick<TaskTextureFacts, "isDepthTexture"> & {
        readonly renderTextureSource: RenderTextureSlotSource;
    },
    describe: string,
    slot: RenderTextureSlot,
    fail: (message: string) => never,
): void {
    if (slot.sampling === "color" && texture.isDepthTexture)
        fail(
            `${describe} is sampled as colour, so it cannot be a depth attachment.`,
        );
    if (slot.sources && !slot.sources.includes(texture.renderTextureSource))
        fail(
            `${describe} accepts ${slot.sources.join(" or ")} textures, ` +
                `received a ${texture.renderTextureSource} one.`,
        );
}

/** The engine's precision policy, as `createEngine` reads it. */
interface EnginePrecisionPolicy {
    highPrecisionMatrix: boolean;
    floatingOrigin: boolean;
}

/** The `createEngine` options the native engine reaches. */
export const ENGINE_OPTIONS = [
    "maxDevicePixelRatio",
    "msaaSamples",
    "requiredLimits",
    "useHighPrecisionMatrix",
    "useFloatingOrigin",
] as const;

/** A `createEngine` options bag naming another option. */
export const ENGINE_OPTIONS_REFUSAL =
    "Reached engine options support maxDevicePixelRatio, msaaSamples, " +
    "requiredLimits, useHighPrecisionMatrix and useFloatingOrigin.";

/** An engine's `msaaSamples` generation knows: 1 or 4, as the native engine takes it. */
export function engineSampleCount(
    count: number,
    fail: (message: string) => never,
): 1 | 4 {
    return isSampleCount(count)
        ? count
        : fail(
              "Native engine lowering supports explicit msaaSamples: 1 or 4 only.",
          );
}

/**
 * A `maxDevicePixelRatio` generation knows, as the window (or an application
 * realm's DOM canvas when `allowSubUnity` is true) applies it: the cap,
 * unbounded for `Infinity`. Undefined when outside the supported range.
 */
export function windowPixelRatioCapCpp(
    cap: number | undefined,
    allowSubUnity = false,
): string | undefined {
    if (cap === undefined || !(allowSubUnity ? cap > 0 : cap >= 1))
        return undefined;
    return Number.isFinite(cap)
        ? String(cap)
        : "std::numeric_limits<double>::infinity()";
}

/**
 * The precision policy of an engine's two flags, with the pin's own
 * precondition between them.
 *
 * `createEngine` refuses the pair synchronously: subtracting an F64-accurate
 * eye offset from an already-narrowed world translation recovers nothing,
 * the low bits having gone upstream. The compiler refuses it at generation
 * for the same reason, at the call that asked.
 */
export function enginePrecisionPolicy(
    highPrecisionMatrix: boolean,
    floatingOrigin: boolean,
    fail: (message: string) => never,
): EnginePrecisionPolicy {
    if (floatingOrigin && !highPrecisionMatrix)
        fail(
            "useFloatingOrigin requires useHighPrecisionMatrix on the " +
                "engine.",
        );
    return { highPrecisionMatrix, floatingOrigin };
}

/**
 * The features a precision policy reaches, which is what every other
 * emission decision reads: `useHighPrecisionMatrix` is what the pin's
 * process-global allocator swaps on, and this port composes every world in
 * double already -- so it reaches generation as the precondition floating
 * origin needs rather than as a storage choice, and `useFloatingOrigin` is
 * the one that changes what is emitted.
 */
export function enginePrecisionFeatures(
    policy: EnginePrecisionPolicy,
): Feature[] {
    return [
        ...(policy.highPrecisionMatrix
            ? (["renderer:high-precision-matrix"] as const)
            : []),
        ...(policy.floatingOrigin
            ? (["renderer:floating-origin"] as const)
            : []),
    ];
}
