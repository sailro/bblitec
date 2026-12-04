import ts from "typescript";
import { receiverType } from "./dynamic-binding-storage.js";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";
import { libraryName, namedMember } from "./symbols.js";
import { domTargetIdentity } from "./dom-targets.js";
import { pinDetached } from "./dom-listeners.js";

type Context = Pick<
    LoweringServices,
    | "dynamicBindings"
    | "unwrap"
    | "libraryGlobal"
    | "checker"
    | "compileValue"
    | "dataLowerer"
    | "allocateTemporaryCppName"
    | "emit"
    | "reachFeature"
    | "fail"
    | "requireDefaultEngine"
    | "defaultEngine"
    | "options"
    | "compileStringLiteral"
    | "bindings"
>;

export function customEventDispatchTarget(
    context: Pick<
        Context,
        "unwrap" | "libraryGlobal" | "checker" | "dynamicBindings"
    >,
    call: ts.CallExpression,
): "document" | "window" | undefined {
    const callee = namedMember(
        context.checker,
        context.unwrap(call.expression),
    );
    if (!callee || callee.name !== "dispatchEvent") return undefined;
    let target = context.libraryGlobal(callee.expression);
    if (!target) {
        const symbol = context.checker
            .getNonNullableType(receiverType(context, callee.expression))
            .getSymbol();
        if (
            symbol &&
            (libraryName(symbol) === "Document" ||
                libraryName(symbol) === "Window")
        )
            target = libraryName(symbol) === "Document" ? "document" : "window";
    }
    if (target !== "document" && target !== "window") return undefined;
    return target;
}

export function compileCustomEventDispatch(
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
    if (
        !customEventDispatchTarget(context, call) &&
        !(type?.kind === "handle" && type.handle === "custom-event")
    )
        return undefined;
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
    const value = context.compileValue(call.arguments[0]!);
    if (value.kind !== "custom-event" && !value.platformEventBase)
        context.fail(
            call.arguments[0]!,
            "dispatchEvent requires an owned CustomEvent payload.",
        );
    context.reachFeature("input:dom", call);
    context.reachFeature("data:json", call);
    const event = value.platformEventBase
        ? `${value.cpp}.as<bbl::PlatformCustomEvent>()`
        : value.cpp;
    return {
        kind: "boolean",
        dataType: { kind: "boolean" },
        impure: true,
        cpp: `bbl::dispatch_custom_event(${engine}, ${target}, ${event})`,
    };
}
