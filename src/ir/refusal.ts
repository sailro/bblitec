import type ts from "typescript";
import { CompileError } from "../compiler/compile-error.js";
import { sourceLocation } from "../source-location.js";

/**
 * Throws the refusal of an IR construct the pipeline does not spell,
 * located at the source the IR node lowers.
 */
export function refuse(node: ts.Node, message: string): never {
    const { file, line, character } = sourceLocation(node);
    throw new CompileError(
        file.fileName,
        line,
        character,
        message,
        "unsupported",
        node,
    );
}
