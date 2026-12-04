import type { Value } from "./types.js";

/** The engine surface's sample count, or undefined when the run selects it. */
export function knownEngineSampleCount(
    value: Pick<Value, "msaaSamples">,
): 1 | 4 | undefined {
    return value.msaaSamples === "runtime"
        ? undefined
        : (value.msaaSamples ?? 4);
}

