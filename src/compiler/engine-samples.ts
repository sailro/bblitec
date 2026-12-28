import type { ObjectFacts } from "./types.js";

/** The engine surface's sample count, or undefined when the run selects it. */
export function knownEngineSampleCount(
    value: Pick<ObjectFacts, "msaaSamples">,
): 1 | 4 | undefined {
    return value.msaaSamples === "runtime"
        ? undefined
        : (value.msaaSamples ?? 4);
}
