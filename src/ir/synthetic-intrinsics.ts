/**
 * The intrinsics the engine stage makes of library code it folds, which
 * intrinsics spell: their names, which both modules read while they
 * initialize, outside the cycle their imports make.
 */

/**
 * The window's or the document's dispatch of a CustomEvent its call
 * constructs (`dispatchCustomEventsWhole`), by the library operation it
 * folds.
 */
export const DISPATCH_CUSTOM_EVENTS: ReadonlyMap<
    string,
    { readonly name: string; readonly target: "window" | "document" }
> = new Map([
    [
        "dispatchEvent",
        { name: "window.dispatchEvent(CustomEvent)", target: "window" },
    ],
    [
        "document.dispatchEvent",
        { name: "document.dispatchEvent(CustomEvent)", target: "document" },
    ],
]);

/** The element property that is whether its `innerHTML` is the empty string (`spellEmptyMarkupTests`). */
export const MARKUP_EMPTY = "innerHTML is empty";

/** The `arguments` object of a call, of the values it passed. */
export const ARGUMENTS_OBJECT = "arguments";

/** The library operation a form's controls collection answers by name. */
export const FORM_NAMED_ITEM = "HTMLFormControlsCollection.prototype.namedItem";

/** The intrinsic a definition on the global object is (`foldGlobalDefinitions`). */
export const GLOBAL_DEFINE_PROPERTY = "Object.defineProperty(globalThis)";

/** The intrinsic a definition its view's derived program holds is (`heldViewDefinitions`). */
export const HELD_VIEW_DEFINITION = "Object.defineProperty(derived view)";

/** The intrinsic a realm's harness hook is (`windowHook`). */
export const WINDOW_HOOK = "globalThis.<hook>";

/** A synchronous packaged `fetch(url)` -> `arrayBuffer()` read (`foldPackagedFetches`). */
export const READ_PACKAGED_ARRAY_BUFFER = "fetch.packagedArrayBuffer";

/** The header of the web platform's files (`File`, `FileReader`, object URLs). */
export const IR_WEB_FILES_HEADER = "ir_web_files.hpp";
