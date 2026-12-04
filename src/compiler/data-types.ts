import type { DataType, HandleKind } from "./data-types/model.js";
export type { DataType, TypedArrayKind } from "./data-types/model.js";
export { handleCppType } from "./data-types/handles.js";
export { pinnedSourceHandleKind, pinnedRecordHandleKind } from "./data-types/pinned-handles.js";
import ts from "typescript";
import { declaredIn, declaredInDomLibrary, libraryName } from "./symbols.js";
import { callSignatures, inheritsFrom } from "./type-facts.js";








/**
 * The element exposed by a native data-container `for...of` loop.
 * Maps expose a typed key/value entry rather than the all-number tuple used
 * for ordinary numeric tuple values.
 */
/**
 * What one for...of step binds: an element, a Map's `[key, value]`, or --
 * for `array.entries()`/`array.keys()` -- the element beside its index,
 * or the index alone. The index variants carry the native loop counter
 * they read, because the loop walks the array by index so an entry's
 * value is the element in place.
 */
export type DataIterationElement =
    | DataType
    | { kind: "map-entry"; key: DataType; value: DataType }
    | { kind: "set-entry"; element: DataType }
    | { kind: "array-entry"; element: DataType; indexCpp: string }
    | { kind: "array-index"; indexCpp: string };








export function propertyIsReadOnly(property: ts.Symbol): boolean {
    return (property.declarations ?? []).some(
        (declaration) =>
            (ts.isPropertySignature(declaration) ||
                ts.isPropertyDeclaration(declaration) ||
                ts.isParameter(declaration)) &&
            declaration.modifiers?.some(
                (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
            ),
    );
}













/**
 * A type the engine declares with no members (`interface NavigationPlugin {}`):
 * an object only the engine makes, which no program record is natively.
 */
export function isOpaqueEngineObject(
    checker: ts.TypeChecker,
    type: ts.Type,
): boolean {
    return (
        declaredIn(type.symbol, "babylon") &&
        (type.symbol.flags & ts.SymbolFlags.Interface) !== 0 &&
        checker.getPropertiesOfType(type).length === 0 &&
        callSignatures(checker, type, "exact").length === 0 &&
        type.getConstructSignatures().length === 0 &&
        checker.getIndexInfosOfType(type).length === 0
    );
}

export function isPinnedType(type: ts.Type, names: readonly string[]): boolean {
    return [type.aliasSymbol, type.symbol].some(
        (symbol) =>
            symbol !== undefined &&
            names.includes(symbol.name) &&
            declaredIn(symbol, "babylon"),
    );
}







/** The pin's `Mat4`: the reached native matrix producers own its F32 storage. Both pipelines read it so. */
export function pinnedMatrix(type: ts.Type): boolean {
    return isPinnedType(type, ["Mat4"]);
}



/** Web Audio and media identities are recognized from the DOM declarations. */
export function domAudioHandleKind(type: ts.Type): HandleKind | undefined {
    if (!type.symbol || !declaredInDomLibrary(type.symbol)) return undefined;
    switch (type.symbol.name) {
        case "MediaStream":
            return "media-stream";
        case "MediaStreamTrack":
            return "media-stream-track";
        case "AudioParam":
            return "audio-param";
        case "AudioBuffer":
            return "audio-buffer";
        case "AudioContext":
        case "BaseAudioContext":
        case "OfflineAudioContext":
            return "audio-context";
        case "AudioNode":
            return "audio-node";
        case "HTMLAudioElement":
            return "audio-element";
    }
    return inheritsFrom(type, (base) => libraryName(base) === "AudioNode")
        ? "audio-node"
        : undefined;
}

export function platformHandleKind(
    type: ts.Type,
):
    | "gamepad"
    | "gamepad-button"
    | "touch"
    | "gpu-device"
    | "gpu-texture"
    | "gpu-texture-view"
    | "gpu-sampler"
    | "custom-event"
    | "dom-event"
    | undefined {
    if (declaredIn(type.symbol, "dom", "webgpu")) {
        if (libraryName(type) === "GPUDevice") return "gpu-device";
        if (libraryName(type) === "GPUTexture") return "gpu-texture";
        if (libraryName(type) === "GPUTextureView") return "gpu-texture-view";
        if (libraryName(type) === "GPUSampler") return "gpu-sampler";
    }
    if (!type.symbol || !declaredInDomLibrary(type.symbol)) return undefined;
    if (libraryName(type) === "Gamepad") return "gamepad";
    if (libraryName(type) === "GamepadButton") return "gamepad-button";
    if (libraryName(type) === "Touch") return "touch";
    if (libraryName(type) === "CustomEvent") return "custom-event";
    if (["PointerEvent", "WheelEvent", "InputEvent"].includes(type.symbol.name))
        return "dom-event";
    return undefined;
}





















































