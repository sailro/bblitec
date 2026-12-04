import type { Value } from "./types.js";

/**
 * The native counter a value reads. A value stored under its own name (a
 * materialized parameter, a local initialized from the counter) drops the
 * metadata where it is stored.
 */
export function integerCounterOf(value: Value | undefined): string | undefined {
    return value?.integerCounterCpp;
}
