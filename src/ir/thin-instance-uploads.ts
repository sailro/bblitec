/**
 * An application's thin-instance matrix upload helper
 * (`thinInstanceUploadParameters`): each
 * call is the pin's upload, which the engine reach spells
 * (`lowerThinInstanceUploadBody`); a helper no call reaches any more goes
 * with the uncalled declarations.
 */
import ts from "typescript";
import { applyPinnedHandleMemberRules } from "./engine.js";
import type { IrExpression, IrProgram } from "./model.js";

/** The helper each upload call stands for: its declaration and its parameters' names. */
export interface ThinInstanceUpload {
    readonly declaration: ts.FunctionDeclaration;
    readonly parameters: readonly [string, string, string];
}

const uploads = new WeakMap<IrExpression, ThinInstanceUpload>();

/** Records the helper an `uploadThinInstanceMatrices` call stands for. */
export function recordThinInstanceUpload(
    call: IrExpression,
    upload: ThinInstanceUpload,
): void {
    uploads.set(call, upload);
}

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
    applyPinnedHandleMemberRules(program, checker, "pre-engine");
}
