import type ts from "typescript";
import type { Value } from "../types.js";
import { argumentAt } from "../syntax.js";
import type { ComputeTaskIntrinsicContext } from "./compute-task.js";

/** A compute one-shot's operations, which the entry compiler and the IR share. */
export const COMPUTE_ONE_SHOT = {
    feature: "compute:one-shot" as const,
    createCpp: (task: string) => `bbl::create_compute_one_shot(${task})`,
    disposeCpp: (oneShot: string) =>
        `bbl::dispose_compute_one_shot(${oneShot})`,
    /** A `js::PromiseVoid` of the armed run. */
    armCpp: (oneShot: string) => `bbl::arm_compute_one_shot(${oneShot})`,
};

export function compileComputeOneShotIntrinsic(
    context: ComputeTaskIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (
        ![
            "createComputeOneShot",
            "armComputeOneShot",
            "disposeComputeOneShot",
        ].includes(name)
    )
        return undefined;
    context.expectArgumentCount(call, 1, 1);
    context.reachFeature(COMPUTE_ONE_SHOT.feature, call);
    const value = context.compileValue(argumentAt(call, 0));
    context.expectKind(
        value,
        name === "createComputeOneShot" ? "compute-task" : "compute-one-shot",
        call,
    );
    if (name === "createComputeOneShot")
        return {
            kind: "compute-one-shot",
            dataType: { kind: "handle", handle: "compute-one-shot" },
            cpp: COMPUTE_ONE_SHOT.createCpp(value.cpp),
            ...(value.engineCpp ? { engineCpp: value.engineCpp } : {}),
        };
    if (name === "disposeComputeOneShot")
        return {
            kind: "void",
            cpp: COMPUTE_ONE_SHOT.disposeCpp(value.cpp),
        };
    return {
        kind: "promise",
        cpp: COMPUTE_ONE_SHOT.armCpp(value.cpp),
        promiseType: "bbl::js::PromiseVoid",
        promiseResult: { kind: "void", cpp: "" },
    };
}
