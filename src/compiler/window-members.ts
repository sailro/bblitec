import ts from "typescript";
import { isDomReceiver } from "./dom-targets.js";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";

/**
 * Whether a receiver is the Window: the Window identity value, the
 * `window`/`globalThis` globals, or a receiver the checker types as Window.
 */
export function isWindowReceiver(
    context: Pick<LoweringServices, "checker" | "libraryGlobal" | "unwrap">,
    value: Value,
    node: ts.Expression,
): boolean {
    const receiver = context.unwrap(node);
    const global = context.libraryGlobal(receiver);
    return (
        value.domEventTargetCpp === "bbl::DomEventTarget::window()" ||
        global === "window" ||
        global === "globalThis" ||
        isDomReceiver(context, receiver, "Window")
    );
}
