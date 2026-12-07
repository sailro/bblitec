import ts from "typescript";
import { libraryGlobal } from "./symbols.js";

/** How a library scheduler runs the callback it is handed: never before it returns. */
export type SchedulerKind =
    "timeout" | "interval" | "microtask" | "frame" | "idle";

/** The library schedulers, by global name. */
export const SCHEDULERS: ReadonlyMap<string, SchedulerKind> = new Map([
    ["queueMicrotask", "microtask"],
    ["requestAnimationFrame", "frame"],
    ["requestIdleCallback", "idle"],
    ["setInterval", "interval"],
    ["setTimeout", "timeout"],
]);

/** The library cancel functions, by global name: the scheduler each undoes. */
export const CANCELS: ReadonlyMap<string, SchedulerKind> = new Map([
    ["cancelAnimationFrame", "frame"],
    ["cancelIdleCallback", "idle"],
    ["clearInterval", "interval"],
    ["clearTimeout", "timeout"],
]);

/**
 * The scheduler a callee names as a library global (`setTimeout`), or
 * undefined: a user function or method that shares the name is not one.
 */
export function schedulerOf(
    checker: ts.TypeChecker,
    callee: ts.Expression,
): SchedulerKind | undefined {
    const name = libraryGlobal(checker, callee);
    return name === undefined ? undefined : SCHEDULERS.get(name);
}

/**
 * How an engine runs `setTimeout(callback, delay)`, by the delay generation
 * knows: a zero delay on the deferred queue the engine drains at the next
 * frame boundary, another finite one of at least 0 on the conductor's
 * one-shot timer queue (elapsed-time semantics, no timer thread). A delay
 * known only at run time (`runTime`) is a realm's timer queue, which an
 * engine has not; an invalid one refuses.
 */
export type EngineTimeout =
    | { readonly kind: "deferred" }
    | { readonly kind: "timer"; readonly delay: number }
    | {
          readonly kind: "refused";
          readonly runTime: boolean;
          readonly message: string;
      };

export function engineTimeout(delay: number | undefined): EngineTimeout {
    if (delay === 0) return { kind: "deferred" };
    if (delay !== undefined && Number.isFinite(delay) && delay >= 0)
        return { kind: "timer", delay };
    return {
        kind: "refused",
        runTime: delay === undefined,
        message:
            "setTimeout delay must be a generation-known finite non-negative number.",
    };
}

/** An engine's `setTimeout` call: void on the deferred queue, the timer's id on the timer queue. */
export function engineTimeoutCpp(
    timeout: Exclude<EngineTimeout, { kind: "refused" }>,
    engine: string,
    callback: string,
): string {
    return timeout.kind === "deferred"
        ? `bbl::defer_callback(${engine}, ${callback})`
        : `bbl::set_timeout(${engine}, ${callback}, ${timeout.delay})`;
}

/** An engine's `setInterval(callback, period)`: the interval's id. */
export function engineIntervalCpp(
    engine: string,
    callback: string,
    period: string,
): string {
    return `bbl::set_interval(${engine}, ${callback}, ${period})`;
}

/** An engine's `requestAnimationFrame(callback)`: the callback runs once, at its next frame. */
export function engineAnimationFrameCpp(
    engine: string,
    callback: string,
): string {
    return `bbl::request_animation_frame(${engine}, ${callback})`;
}

/** An engine's `cancelAnimationFrame(id)`, `id` the request's as a double. */
export function engineCancelAnimationFrameCpp(
    engine: string,
    identifier: string,
): string {
    return `bbl::cancel_animation_frame(${engine}, static_cast<std::size_t>(${identifier}))`;
}

/** An engine's `clearTimeout(id)` or `clearInterval(id)`. */
export function engineCancelCpp(
    kind: "timeout" | "interval",
    engine: string,
    identifier: string,
): string {
    return `bbl::clear_${kind}(${engine}, ${identifier})`;
}
