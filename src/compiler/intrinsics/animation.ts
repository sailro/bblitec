import ts from "typescript";
import { gltfAnimationGroupOnly } from "../../engine-operations.js";
import type { Value } from "../types.js";

/**
 * The two group factories produce different native things - a loader
 * handle and the shared record a property clip is bound into - and every
 * group operation lowered by name serves the loader handle, so each states
 * that rather than emitting a call whose argument would not compile. A
 * property animation group is driven by its manager instead.
 */
export function requireGltfGroupSource(
    context: { fail(node: ts.Node, message: string): never },
    group: Value,
    node: ts.Node,
    operation: string,
): void {
    if (group.animationGroupSource !== "property") return;
    context.fail(node, gltfAnimationGroupOnly(operation));
}
