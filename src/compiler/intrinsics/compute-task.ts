import ts from "typescript";
import type { IntrinsicCallContext } from "./context.js";
import type { LoweringServices } from "../lowering-services.js";
import type { Value } from "../types.js";
import { argumentAt } from "../syntax.js";

export interface ComputeTaskIntrinsicContext
    extends
        IntrinsicCallContext,
        Pick<
            LoweringServices,
            "fail" | "bindings" | "emit" | "allocateTemporaryCppName"
        > {}

/** A compute task's operations, which the entry compiler and the IR share. */
export const COMPUTE_TASK = {
    feature: "compute:task" as const,
    executionFeature: "compute:task-execution" as const,
    realmRefusal: "Compute tasks require a realm-owned engine.",
    /** `label` the native label argument, or undefined for none. */
    createCpp: (engine: string, label: string | undefined) =>
        `bbl::create_compute_task(${engine}${label === undefined ? "" : `, ${label}`})`,
    membershipCpp: (add: boolean, task: string, dispatch: string) =>
        `bbl::${add ? "add_compute_dispatch" : "remove_compute_dispatch"}(${task}, ${dispatch})`,
    prepareCpp: (task: string) => `bbl::prepare_compute_task(${task})`,
    /** `tasks` a braced list or a vector of tasks. */
    submitCpp: (tasks: string) => `bbl::submit_compute_tasks(${tasks})`,
};

export function compileComputeTaskIntrinsic(
    context: ComputeTaskIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (
        ![
            "createComputeTask",
            "addComputeDispatch",
            "removeComputeDispatch",
            "prepareComputeTask",
            "submitComputeTasks",
        ].includes(name)
    )
        return undefined;
    if (name !== "createComputeTask") {
        context.reachFeature(COMPUTE_TASK.executionFeature, call);
        const membership =
            name === "addComputeDispatch" || name === "removeComputeDispatch";
        context.expectArgumentCount(
            call,
            membership ? 2 : 1,
            membership ? 2 : 1,
        );
        const site = argumentAt(call, 0),
            value = context.compileValue(site);
        if (name === "submitComputeTasks") {
            let values: string;
            if (value.kind === "tuple" && value.tupleElements) {
                const entries = value.tupleElements.map((item) => {
                    context.expectKind(item, "compute-task", site);
                    return context.bindings.pinValueToTemporary(
                        item,
                        "submitted_compute_task",
                        site,
                    ).cpp;
                });
                values = `{${entries.join(", ")}}`;
            } else {
                const type = value.dataType;
                if (
                    type?.kind !== "vector" ||
                    type.element.kind !== "handle" ||
                    type.element.handle !== "compute-task"
                )
                    return context.fail(
                        site,
                        "Compute submission requires a retained array of compute tasks.",
                    );
                const array = context.bindings.pinValueToTemporary(
                    value,
                    "submitted_compute_tasks",
                    site,
                );
                values = `bbl::js::array_to_vector(${array.cpp})`;
            }
            return {
                kind: "void",
                cpp: COMPUTE_TASK.submitCpp(values),
            };
        }
        context.expectKind(value, "compute-task", site);
        if (name === "prepareComputeTask")
            return {
                kind: "promise",
                cpp: COMPUTE_TASK.prepareCpp(value.cpp),
                promiseType: "bbl::js::PromiseVoid",
                promiseResult: { kind: "void", cpp: "" },
            };
        const task = context.bindings.pinValueToTemporary(
            value,
            "compute_membership_task",
            site,
        );
        const dispatch = context.compileValue(argumentAt(call, 1));
        context.expectKind(dispatch, "compute-dispatch", call);
        return {
            kind: "void",
            cpp: COMPUTE_TASK.membershipCpp(
                name === "addComputeDispatch",
                task.cpp,
                dispatch.cpp,
            ),
        };
    }
    context.expectArgumentCount(call, 1, 2);
    context.reachFeature(COMPUTE_TASK.feature, call);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", call);
    if (!engine.ownedEngineCpp)
        return context.fail(call, COMPUTE_TASK.realmRefusal);
    let label: string | undefined;
    if (call.arguments[1]) {
        const value = context.compileValue(call.arguments[1]);
        if (value.kind !== "json-null") {
            context.expectKind(value, "string", call.arguments[1]);
            label = value.cpp;
        }
    }
    return {
        kind: "compute-task",
        dataType: { kind: "handle", handle: "compute-task" },
        engineCpp: engine.cpp,
        cpp: COMPUTE_TASK.createCpp(engine.ownedEngineCpp, label),
    };
}
