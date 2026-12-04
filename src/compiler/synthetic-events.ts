import ts from "typescript";
import { pinDetached } from "./dom-listeners.js";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";
import { domTargetIdentity } from "./dom-targets.js";
import { namedMember } from "./symbols.js";
import { constructsSyntheticEvent } from "./synthetic-event-classes.js";

type Context = Pick<
    LoweringServices,
    | "unwrap"
    | "libraryGlobal"
    | "checker"
    | "compileValue"
    | "dataLowerer"
    | "allocateTemporaryCppName"
    | "emit"
    | "reachFeature"
    | "fail"
    | "bindings"
    | "requireDefaultEngine"
    | "defaultEngine"
    | "options"
    | "cppString"
    | "probeEmission"
>;

/** Synthetic dispatch uses the same identity as listener registration, including stored targets. */
export function compileSyntheticEventDispatch(
    context: Context,
    call: ts.CallExpression,
): Value | undefined {
    const callee = namedMember(
        context.checker,
        context.unwrap(call.expression),
    );
    if (!callee || callee.name !== "dispatchEvent") return undefined;
    if (call.arguments.length !== 1)
        context.fail(call, "dispatchEvent requires one event.");
    const type = context.dataLowerer.dataTypeAt(call.arguments[0]!);
    const expression = context.unwrap(call.arguments[0]!);
    const constructed = constructsSyntheticEvent(expression, (callee) =>
        context.libraryGlobal(callee),
    );
    const bound = ts.isIdentifier(expression)
        ? context.bindings.lookupOptional(expression)
        : undefined;
    const owned =
        constructed ||
        bound?.kind === "dom-event" ||
        (type?.kind === "handle" && type.handle === "dom-event");
    // A call may return the event it constructed (declared as the base
    // `Event`): its result decides, and another dispatch takes the call
    // where it is none.
    if (!owned && !ts.isCallExpression(expression)) return undefined;
    const dispatch = (): Value | undefined => {
        const owner = pinDetached(
            context,
            context.compileValue(callee.expression),
            "dispatch_target",
            callee.expression,
        );
        const { target, engine } =
            owner.dataType?.kind === "event-target"
                ? {
                      target: `${owner.cpp}.target`,
                      engine: `bbl::dom_target_owner(${owner.cpp})`,
                  }
                : domTargetIdentity(context, owner, callee.expression);
        const event = context.compileValue(call.arguments[0]!);
        if (event.kind !== "dom-event")
            return owned
                ? context.fail(
                      call.arguments[0]!,
                      "Synthetic dispatch requires an owned event payload.",
                  )
                : undefined;
        context.reachFeature("input:dom", call);
        context.reachFeature("data:json", call);
        return {
            kind: "boolean",
            dataType: { kind: "boolean" },
            impure: true,
            cpp: `bbl::dispatch_synthetic_event(${engine}, ${target}, ${event.cpp})`,
        };
    };
    return owned ? dispatch() : context.probeEmission(dispatch);
}
