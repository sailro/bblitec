// Reads of a part of plain data generation cannot read (`unreadableValue`).
//
// Such a part passes on with the data holding it: a binding, a return, an
// argument of a program function, an object or array literal and a spread
// of what holds it keep it whole. A use that asks what any array answers
// (`typeof`, truthiness, presence) folds. Every other use reads it, and
// refuses there with the part's refusal: a member, element or method read,
// iteration, a library or pinned call it is handed to, a comparison of its
// identity, a conversion, and a write of it into storage.
import ts from "typescript";
import { CompileError } from "./compile-error.js";
import type { Value } from "./types.js";
import { unreadableRefusal } from "./values/model.js";

interface UnreadableContext {
    readonly checker: ts.TypeChecker;
    fail(
        node: ts.Node,
        message: string,
        reason?: CompileError["reason"],
    ): never;
}

/** Refuses where a reader takes an unreadable value (a sink storing it). */
export function refuseUnreadable(
    context: Pick<UnreadableContext, "fail">,
    value: Value,
    node: ts.Node,
): void {
    const refusal = unreadableRefusal(value);
    if (refusal !== undefined) context.fail(node, refusal, "unreadable-value");
}
