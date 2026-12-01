import { EmissionWeakMap } from "./emission-transaction.js";
import type ts from "typescript";
import { argumentAt } from "./syntax.js";
import { renderClosure } from "./closure-captures.js";
import type { Value } from "./types.js";
import type { GizmoIntrinsicContext } from "./intrinsics/gizmo.js";
import { canvasPointerDispatcherCpp } from "../gizmo-shapes.js";

// Structural canvas aliases share their property table. The generated state
// belongs to that runtime object, not to a source spelling or to the engine's
// real canvas. Weak keys cannot retain one compilation's scopes in the next.
const proxyDispatchers = new EmissionWeakMap<object, Value>();

export function pointerDispatcherCpp(
    context: GizmoIntrinsicContext,
    canvas: Value,
    site: ts.Node,
): string {
    if (canvas.kind === "record" && canvas.recordProperties) {
        const dispatcher = proxyDispatchers.get(canvas.recordProperties);
        if (dispatcher) context.useNativeValue(dispatcher);
        return dispatcher?.cpp ?? "nullptr";
    }
    if (canvas.kind !== "browser") {
        context.fail(
            site,
            "Pointer drag requires a canvas or a structural canvas event proxy.",
        );
    }
    return canvasPointerDispatcherCpp(context.requireDefaultEngine(site));
}

export function compilePointerDragRegistration(
    context: GizmoIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 3, 3);
    const layer = context.compileValue(argumentAt(call, 0));
    const canvas = context.compileValue(argumentAt(call, 1));
    const drag = context.compileValue(argumentAt(call, 2));
    context.expectKind(layer, "utility-layer", argumentAt(call, 0));
    context.expectKind(drag, "pointer-drag", argumentAt(call, 2));
    context.expectSameEngine(layer, drag, call);
    context.reachFeature("gizmo:pointer-drag", call);
    context.reachFeature("picking:gpu", call);
    const engine = context.requireEngine(layer, call);
    let dispatcher: string;
    if (canvas.kind === "record" && canvas.recordProperties) {
        const known = proxyDispatchers.get(canvas.recordProperties);
        if (known) {
            context.useNativeValue(known);
            dispatcher = known.cpp;
        } else {
            const add =
                canvas.recordMethods?.addEventListener ??
                canvas.recordProperties.addEventListener?.callbackDeclaration;
            const remove =
                canvas.recordMethods?.removeEventListener ??
                canvas.recordProperties.removeEventListener
                    ?.callbackDeclaration;
            if (!add || !remove) {
                context.fail(
                    argumentAt(call, 1),
                    "A pointer canvas proxy must expose source-defined add/removeEventListener methods.",
                );
            }
            dispatcher = context.allocateTemporaryCppName("pointer_dispatcher");
            context.emit({
                kind: "declaration",
                type: "std::shared_ptr<bbl::PointerDragDispatcher>",
                name: dispatcher,
                initializer: `bbl::create_pointer_drag_dispatcher(${engine}, ${layer.cpp}, false)`,
            });
            proxyDispatchers.set(canvas.recordProperties, {
                kind: "data",
                cpp: dispatcher,
                nativeCaptures: [context.registerNativeBinding(dispatcher)],
            });
            const listeners = [
                "pointerdown",
                "pointermove",
                "pointerup",
                "pointercancel",
                "pointerleave",
            ].map((event, index) => {
                const cpp =
                    context.allocateTemporaryCppName("pointer_listener");
                context.emit({
                    kind: "declaration",
                    type: "bbl::js::Callback<void(bbl::js::BaseEventRef)>",
                    name: cpp,
                    initializer: `bbl::pointer_drag_listener(${dispatcher}, ${index}u)`,
                });
                const arguments_: Value[] = [
                    {
                        kind: "string",
                        cpp: JSON.stringify(event),
                        staticString: event,
                    },
                    {
                        kind: "data",
                        cpp,
                        nativeCaptures: [context.registerNativeBinding(cpp)],
                        dataType: {
                            kind: "function",
                            identity: true,
                            parameters: [
                                {
                                    kind: "platform-event",
                                    event: "event",
                                },
                            ],
                        },
                    },
                ];
                const result = context.withRecordScopes(canvas, () =>
                    context.compileCallbackWithValues(
                        add,
                        arguments_,
                        call,
                        true,
                    ),
                );
                context.emitDiscardedValue(result);
                return arguments_;
            });
            const cleanup = context.captureManagedClosureLines(() => {
                for (const arguments_ of listeners) {
                    const result = context.withRecordScopes(canvas, () =>
                        context.compileCallbackWithValues(
                            remove,
                            arguments_,
                            call,
                            true,
                        ),
                    );
                    context.emitDiscardedValue(result);
                }
            });
            context.emit({
                kind: "expression",
                code: `bbl::set_pointer_drag_cleanup(${dispatcher}, ${renderClosure(cleanup, "")});`,
            });
        }
    } else if (canvas.kind === "browser") {
        dispatcher = `bbl::create_pointer_drag_dispatcher(${engine}, ${layer.cpp}, true)`;
    } else {
        return context.fail(
            argumentAt(call, 1),
            "Pointer drag requires a canvas or a structural canvas event proxy.",
        );
    }
    return {
        kind: "data",
        cpp: `bbl::register_pointer_drag(${dispatcher}, ${drag.cpp})`,
        dataType: { kind: "function", parameters: [] },
    };
}
