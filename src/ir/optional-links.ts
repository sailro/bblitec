/** The optional links (`a?.b.c`) of a chain a pass over the program takes apart. */
import ts from "typescript";
import { unview } from "./model.js";
import type { IrExpression } from "./model.js";

/** Whether a chain ending with `value` stops at a link of it that finds nothing. */
function hasOptionalLink(value: IrExpression): boolean {
    const link = unview(value);
    switch (link.kind) {
        case "property":
        case "element":
            return link.optional || hasOptionalLink(link.object);
        case "call": {
            const { callee } = link;
            const from =
                callee.kind === "value"
                    ? callee.value
                    : "receiver" in callee
                      ? callee.receiver
                      : undefined;
            return (
                link.optional ||
                ("optional" in callee && callee.optional) ||
                (from !== undefined && hasOptionalLink(from))
            );
        }
        default:
            return false;
    }
}

/**
 * The object a link reads, as a value of its own rather than a part of the
 * link's chain, where a link of that object can end the chain: undefined
 * then, which the link must test. Otherwise undefined.
 */
export function endedChain(
    object: IrExpression,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    return hasOptionalLink(object)
        ? {
              node: object.node,
              type: checker.getNullableType(
                  object.type,
                  ts.TypeFlags.Undefined,
              ),
              kind: "optional-chain",
              value: object,
          }
        : undefined;
}
