/** An emitted native binding, shared by every expression that reads it. */
export interface NativeCaptureBinding {
    readonly name: string;
    readonly sequence: number;
    readonly borrowed: boolean;
}

/** A delayed expression and the native storage it reads. */
export interface NativeExpression {
    readonly cpp: string;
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
