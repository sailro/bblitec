/**
 * A retained UI canvas's 2D context (`bblite/pal_ui.hpp`'s `ui_canvas_*`):
 * the context methods whose arguments are plain values and the properties
 * it stores. A context is its canvas's element handle.
 */

/** How a context method's argument or a stored property converts. */
export type Canvas2DValueKind = "number" | "boolean" | "string";

/** A context method the retained canvas draws with plain-value arguments. */
export interface Canvas2DMethod {
    /** The library interface that declares it (`CanvasRect`). */
    readonly declaredBy: string;
    /** Its native name, after `ui_canvas_` (`fill_rect`). */
    readonly native: string;
    /** Each argument's kind, in order. */
    readonly parameters: readonly Canvas2DValueKind[];
    /** How many arguments a call passes at least; a missing boolean is false. */
    readonly required: number;
}

const numbers = (count: number): readonly Canvas2DValueKind[] =>
    Array.from({ length: count }, () => "number");

function method(
    declaredBy: string,
    native: string,
    parameters: readonly Canvas2DValueKind[],
    required = parameters.length,
): Canvas2DMethod {
    return { declaredBy, native, parameters, required };
}

/** The plain-value context methods, by their DOM name. */
export const CANVAS_2D_METHODS: ReadonlyMap<string, Canvas2DMethod> = new Map([
    ["save", method("CanvasState", "save", [])],
    ["restore", method("CanvasState", "restore", [])],
    ["scale", method("CanvasTransform", "scale", numbers(2))],
    ["translate", method("CanvasTransform", "translate", numbers(2))],
    ["rotate", method("CanvasTransform", "rotate", numbers(1))],
    ["transform", method("CanvasTransform", "transform", numbers(6))],
    ["resetTransform", method("CanvasTransform", "reset_transform", [])],
    // The DOMMatrix2DInit form is not lowered; no argument resets.
    ["setTransform", method("CanvasTransform", "set_transform", numbers(6))],
    ["clearRect", method("CanvasRect", "clear_rect", numbers(4))],
    ["fillRect", method("CanvasRect", "fill_rect", numbers(4))],
    ["strokeRect", method("CanvasRect", "stroke_rect", numbers(4))],
    ["beginPath", method("CanvasDrawPath", "begin_path", [])],
    ["fill", method("CanvasDrawPath", "fill", [])],
    ["stroke", method("CanvasDrawPath", "stroke", [])],
    ["moveTo", method("CanvasPath", "move_to", numbers(2))],
    ["lineTo", method("CanvasPath", "line_to", numbers(2))],
    ["closePath", method("CanvasPath", "close_path", [])],
    ["arcTo", method("CanvasPath", "arc_to", numbers(5))],
    ["arc", method("CanvasPath", "arc", [...numbers(5), "boolean"], 5)],
    ["fillText", method("CanvasText", "fill_text", ["string", ...numbers(2)])],
]);

/**
 * The method a call of `name` with `count` arguments is: `setTransform()`
 * without one resets. Undefined for another method; the caller checks the
 * count against its parameters.
 */
export function canvas2DMethod(
    name: string,
    count: number,
): Canvas2DMethod | undefined {
    if (name === "setTransform" && count === 0)
        return CANVAS_2D_METHODS.get("resetTransform");
    return CANVAS_2D_METHODS.get(name);
}

/**
 * A context method's call on `element` (the canvas): `args` its converted
 * arguments, a missing optional boolean passed false.
 */
export function canvas2DCallCpp(
    engine: string,
    element: string,
    method: Canvas2DMethod,
    args: readonly string[],
): string {
    const passed = method.parameters.map(
        (kind, index) => args[index] ?? (kind === "boolean" ? "false" : ""),
    );
    return `bbl::ui_canvas_${method.native}(${[engine, element, ...passed].join(", ")})`;
}

/** A context property the retained canvas stores: its native name and kind. */
export interface Canvas2DProperty {
    readonly native: string;
    readonly kind: Canvas2DValueKind;
    /** Offscreen support: defaults to the native field unless a field or setter differs. */
    readonly offscreen?: { readonly field?: string; readonly setter?: string };
}

/** The stored context properties, by their DOM name. */
export const CANVAS_2D_PROPERTIES: ReadonlyMap<string, Canvas2DProperty> =
    new Map<string, Canvas2DProperty>([
        [
            "fillStyle",
            {
                native: "fill_style",
                kind: "string",
                offscreen: { setter: "set_canvas_fill_style" },
            },
        ],
        ["strokeStyle", { native: "stroke_style", kind: "string" }],
        ["lineWidth", { native: "line_width", kind: "number" }],
        ["lineJoin", { native: "line_join", kind: "string" }],
        ["lineCap", { native: "line_cap", kind: "string" }],
        [
            "imageSmoothingEnabled",
            {
                native: "image_smoothing",
                kind: "boolean",
                offscreen: { field: "image_smoothing_enabled" },
            },
        ],
        [
            "imageSmoothingQuality",
            {
                native: "image_smoothing_quality",
                kind: "string",
                offscreen: { setter: "set_canvas_image_smoothing_quality" },
            },
        ],
        ["font", { native: "font", kind: "string" }],
        ["textBaseline", { native: "text_baseline", kind: "string" }],
        ["shadowColor", { native: "shadow_color", kind: "string" }],
        ["shadowBlur", { native: "shadow_blur", kind: "number" }],
    ]);

/** A store of a context property on `element` (the canvas): `value` converted to its kind. */
export function canvas2DStoreCpp(
    engine: string,
    element: string,
    property: Canvas2DProperty,
    value: string,
): string {
    return `bbl::ui_canvas_set_${property.native}(${engine}, ${element}, ${value})`;
}

/** Only the properties with an offscreen field are supported on this context. */
export function offscreen2DReadCpp(context: string, name: string) {
    const property = CANVAS_2D_PROPERTIES.get(name);
    if (!property?.offscreen) return undefined;
    return {
        cpp: `bbl::ir::offscreen_state(${context}).drawing.${property.offscreen.field ?? property.native}`,
        held: property.kind,
    };
}

export function offscreen2DStoreCpp(
    context: string,
    name: string,
    value: string,
): string | undefined {
    const property = CANVAS_2D_PROPERTIES.get(name);
    if (!property?.offscreen) return undefined;
    const { field = property.native, setter } = property.offscreen;
    const state = `bbl::ir::offscreen_state(${context})`;
    const convert = {
        boolean: "truthy",
        string: "to_string",
        number: "to_number",
    }[property.kind];
    const converted = `bbl::ir::${convert}(${value})`;
    return setter
        ? `bbl::pal::${setter}(${state}, ${converted})`
        : `${state}.drawing.${field} = ${converted}`;
}
