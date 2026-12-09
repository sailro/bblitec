import type { HandleKind } from "./data-types/model.js";
import ts from "typescript";
import { declaredIn, declaredInDomLibrary, libraryName } from "./symbols.js";
import { callSignatures, inheritsFrom } from "./type-facts.js";
export type { DataType } from "./data-types/model.js";
export { handleCppType } from "./data-types/handles.js";
export {
    pinnedSourceHandleKind,
    pinnedRecordHandleKind,
} from "./data-types/pinned-handles.js";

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
    if (type.isIntersection())
        return type.types.some((member) => isPinnedType(member, names));
    return [type.aliasSymbol, type.symbol].some(
        (symbol) =>
            symbol !== undefined &&
            names.includes(symbol.name) &&
            declaredIn(symbol, "babylon"),
    );
}

/** The pin's `Mat4`: the reached native matrix producers own its F32 storage. */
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
