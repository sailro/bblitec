import type ts from "typescript";
import { declaredInDomLibrary, libraryName } from "../symbols.js";

/** Whether a DOM interface is an element's: `Element` or an HTML or SVG element interface. */
export function isDomElementType(symbol: ts.Symbol): boolean {
    return (
        declaredInDomLibrary(symbol) &&
        (libraryName(symbol) === "Element" ||
            /^(?:HTML|SVG)[A-Za-z0-9]*Element$/.test(symbol.name))
    );
}

/** Text nodes share retained node handles, but are never element interfaces. */
function isDomTextType(symbol: ts.Symbol): boolean {
    return libraryName(symbol) === "Text";
}

/**
 * The DOM interfaces a retained UI element handle carries: an element, a
 * text node, and a canvas's 2D context, which is its canvas's handle.
 */
export function isUiElementHandleType(symbol: ts.Symbol): boolean {
    return (
        isDomElementType(symbol) ||
        isDomTextType(symbol) ||
        (declaredInDomLibrary(symbol) &&
            libraryName(symbol) === "CanvasRenderingContext2D")
    );
}
