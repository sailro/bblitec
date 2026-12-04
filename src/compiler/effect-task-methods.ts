import ts from "typescript";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";
import { namedMember } from "./symbols.js";
import { unwrapExpression } from "./syntax.js";

/** The effect task methods scene code can read, bind and replace. */
export function isEffectTaskMethodName(
    name: string,
): name is "record" | "dispose" {
    return name === "record" || name === "dispose";
}

/** Task methods are native slots, never writable temporary callback values. */
export function isTaskMethodWrite(
    context: Pick<
        LoweringServices,
        "checker" | "compileValue" | "dataLowerer" | "probeEmission"
    >,
    target: ts.Expression,
): boolean {
    const member = namedMember(context.checker, unwrapExpression(target));
    if (
        !member ||
        (!isEffectTaskMethodName(member.name) && member.name !== "execute")
    )
        return false;
    return context.probeEmission(
        () =>
            context.dataLowerer.narrowOptional(
                context.compileValue(member.expression),
                member.expression,
            ).kind === "task",
        () => false,
    );
}

/** Base-interface storage erases the task kind; native dispatch checks it. */
export function requireEffectTaskMethodOwner(
    context: Pick<LoweringServices, "fail">,
    owner: Value,
    node: ts.Node,
): void {
    if (
        owner.renderTask ||
        owner.geometryTask ||
        owner.copyTask ||
        owner.postProcessTask ||
        owner.postProcessComposite ||
        owner.screenSpaceTask ||
        owner.ssaoTask
    )
        context.fail(
            node,
            "Task method wrappers require an effect render task.",
        );
}

/** Methods record bind groups and scene disposal releases their owned targets. */
export function reachEffectTaskMethod(
    context: Pick<LoweringServices, "reachFeature">,
    node: ts.Node,
): void {
    context.reachFeature("frame-graph:task-method-slots", node);
}
