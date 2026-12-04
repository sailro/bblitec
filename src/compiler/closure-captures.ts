
/** An emitted native binding, shared by every expression that reads it. */
export interface NativeCaptureBinding {
    readonly name: string;
    readonly sequence: number;
    readonly borrowed: boolean;
    readonly allowReference: boolean;
    readonly entryLifetime: boolean;
}

/** A delayed expression and the native storage it reads. */
export interface NativeExpression {
    readonly cpp: string;
    readonly nativeCaptures: readonly NativeCaptureBinding[];
}

const nativeCompanionKeys = [
    "engineCpp",
    "ownedEngineCpp",
    "storedEngineCpp",
    "resourceStorageCpp",
    "optionalStorageCpp",
    "optionalFoundCpp",
    "slotFoundCpp",
    "truthinessCpp",
    "spriteLayerCpp",
    "dynamicAssetPathCpp",
] as const;
export type NativeCompanionKey = (typeof nativeCompanionKeys)[number];

export interface CapturedClosure {
    lines: string[];
    environment: string;
    initializer: string;
    nativeCaptures: readonly NativeCaptureBinding[];
    localBindings: readonly string[];
    environmentType?: string;
}






/**
 * Which captures an environment borrows rather than owns. `true` borrows the
 * bindings that allow a reference, `"entry"` only those living as long as the
 * entry. `"call"` is an environment built for one synchronous call and
 * released when it returns: every capture is a binding of the caller, which
 * outlives the call, so it borrows them all and a call copies no owner.
 */
export type ClosureBorrowing = boolean | "entry" | "call";

