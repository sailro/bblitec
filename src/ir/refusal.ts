import type ts from "typescript";
import { CompileError } from "../compiler/compile-error.js";
import { sourceLocation } from "../source-location.js";

/**
 * A construct the IR pipeline does not lower or spell, refused at the
 * source it comes from. `construct` is its class of refusals (`an object
 * spread`), which coverage reports group by.
 */
export class IrRefusal extends CompileError {
    public constructor(
        node: ts.Node,
        public readonly construct: string,
        message: string,
    ) {
        const { file, line, character } = sourceLocation(node);
        super(file.fileName, line, character, message, "unsupported", node);
    }
}

/** Refuses an IR construct emission does not spell yet. */
export function refuse(node: ts.Node, message: string): never {
    throw new IrRefusal(node, message, message);
}
