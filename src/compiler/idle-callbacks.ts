import ts from "typescript";
import type { DataLowerer } from "./data-lowering.js";
import { type Value } from "./types.js";

/** `deadline.didTimeout`. */
export function idleDeadlineProperty(
    lowerer: DataLowerer,
    owner: Value,
    property: string,
): Value | undefined {
    return owner.dataType?.kind === "idle-deadline" && property === "didTimeout"
        ? lowerer.leafValue(`(${owner.cpp})->did_timeout`, {
              kind: "boolean",
          })
        : undefined;
}

/** `deadline.timeRemaining()`: milliseconds left in the idle period, read now. */
export function compileIdleDeadlineMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value | undefined {
    if (method !== "timeRemaining") return undefined;
    lowerer.context.expectArgumentCount(call, 0, 0);
    return {
        ...lowerer.leafValue(`(${owner.cpp})->time_remaining()`, {
            kind: "number",
        }),
        impure: true,
    };
}
