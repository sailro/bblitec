/**
 * An application's thin-instance matrix upload helper
 * (`thinInstanceUploadParameters`), as the entry compiler lowers it: each
 * call is the pin's upload, which the engine reach spells
 * (`lowerThinInstanceUploadBody`); a helper no call reaches any more goes
 * with the uncalled declarations.
 */
import ts from "typescript";
import { thinInstanceUploadParameters } from "../compiler/thin-instance-upload.js";
import { unview } from "./engine.js";
import { PINNED_PACKAGE } from "./frontend.js";
import type { IrExpression, IrProgram } from "./model.js";
import { rewriteFunction } from "./walk.js";

/** The helper each upload call stands for: its declaration and its parameters' names. */
export interface ThinInstanceUpload {
    readonly declaration: ts.FunctionDeclaration;
    readonly parameters: readonly [string, string, string];
}

const uploads = new WeakMap<IrExpression, ThinInstanceUpload>();

/** The helper an `uploadThinInstanceMatrices` call stands for (`foldThinInstanceUploads`). */
export function thinInstanceUploadOf(
    call: IrExpression,
): ThinInstanceUpload | undefined {
    return uploads.get(call);
}

/** Rewrites each call of an upload helper to the pin's upload, its operands as they were. */
export function foldThinInstanceUploads(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    for (const fn of program.functions)
        rewriteFunction(fn, (value) => {
            const call = unview(value);
            if (call.kind !== "call" || call.callee.kind !== "function")
                return undefined;
            const declaration = call.callee.function.declaration;
            const parameters =
                ts.isFunctionDeclaration(declaration) &&
                call.arguments.length === 3 &&
                !call.arguments.some((argument) => argument.spread)
                    ? thinInstanceUploadParameters(checker, declaration)
                    : undefined;
            if (!parameters || !ts.isFunctionDeclaration(declaration))
                return undefined;
            const upload: IrExpression = {
                ...call,
                callee: {
                    kind: "intrinsic",
                    name: `${PINNED_PACKAGE}#uploadThinInstanceMatrices`,
                    optional: false,
                },
            };
            uploads.set(upload, { declaration, parameters });
            return upload;
        });
}
