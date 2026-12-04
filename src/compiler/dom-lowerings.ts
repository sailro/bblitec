




/** `pointer-capture.ts`: each API and the `pal_dom_events.hpp` operation it lowers to. */
export const POINTER_CAPTURE_OPERATIONS: ReadonlyMap<string, string> = new Map([
    ["Element.setPointerCapture", "bbl::dom_set_pointer_capture"],
    ["Element.releasePointerCapture", "bbl::dom_release_pointer_capture"],
    ["Element.hasPointerCapture", "bbl::dom_has_pointer_capture"],
]);



/** A table caption lays out beside its table's grid, which the native table layout does not represent. */
export const CAPTION_ELEMENT_REFUSAL =
    "A <caption> element is a table caption box, which the native table layout does not represent.";






