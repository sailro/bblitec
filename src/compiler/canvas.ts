
import { parseMediaQuery } from "../media-query.js";

/** The globals natively a function whatever the realm (`typeof Worker`). */
export const NATIVE_FUNCTION_GLOBALS: ReadonlySet<string> = new Set(["Worker"]);

/** A canvas element's members natively a function (`typeof canvas.transferControlToOffscreen`). */
export const CANVAS_FUNCTION_MEMBERS: ReadonlySet<string> = new Set([
    "transferControlToOffscreen",
]);





/**
 * `matchMedia(query)` and its result's reads, as both pipelines spell
 * them: the Window realm's `bbl::pal::MediaQueryList` (`refusal` for a
 * literal query outside the represented grammar, `parseMediaQuery`).
 */
export const MEDIA_QUERY = {
    reads: ["matches", "media"],
    refusal: "matchMedia query is outside the represented media grammar.",
    represented: (query: string): boolean =>
        parseMediaQuery(query, "window") !== undefined,
    create: (query: string): string => `bbl::pal::create_media_query(${query})`,
    read: (owner: string, name: string): string => `(${owner})->${name}()`,
} as const;


/**
 * A canvas size read, and which of the engine's two dimensions answers it.
 *
 * `clientWidth`/`clientHeight` are the logical window box rather than the
 * backing store, and the pin reads both: pointer mapping scales a client
 * coordinate by `backingWidth / clientWidth`. The PAL retains both sizes so
 * Windows display scaling and interactive resize keep that ratio faithful.
 */
export interface CanvasSizeProperty {
    readonly axis: "width" | "height";
    readonly client: boolean;
}

const CANVAS_SIZE_AXES: ReadonlyMap<string, CanvasSizeProperty> = new Map([
    ["width", { axis: "width", client: false }],
    ["height", { axis: "height", client: false }],
    ["clientWidth", { axis: "width", client: true }],
    ["clientHeight", { axis: "height", client: true }],
]);

/** The engine dimension a read of the surface canvas's `name` answers; undefined for another property. */
export function canvasSizeAxis(name: string): CanvasSizeProperty | undefined {
    return CANVAS_SIZE_AXES.get(name);
}

/** A read of the surface canvas's size over `engine`: its client box or its backing extent, as a double. */
export function canvasSizeCpp(
    engine: string,
    property: CanvasSizeProperty,
): string {
    return property.client
        ? `${engine}.canvas_client_${property.axis}`
        : `static_cast<double>(${engine}.options.${property.axis})`;
}

/** The window size dimension the library global `name` (`innerWidth`, `innerHeight`) reads; undefined for another. */
export function windowViewportAxis(
    name: string | undefined,
): "width" | "height" | undefined {
    return name === "innerWidth"
        ? "width"
        : name === "innerHeight"
          ? "height"
          : undefined;
}


/**
 * The window's size along `axis`, as both pipelines read it: the Window
 * host's viewport in an application realm (no `engine`), else the engine's
 * surface size.
 */
export function windowViewportSizeCpp(
    axis: "width" | "height",
    engine: string | undefined,
): string {
    return engine === undefined
        ? `bbl::pal::window_viewport_size().${axis}`
        : canvasSizeCpp(engine, { axis, client: false });
}




/** An OffscreenCanvas's `width` or `height` store, in both pipelines. */
export function offscreenCanvasSizeStoreCpp(
    canvas: string,
    axis: string,
    value: string,
): string {
    return `${canvas}->set_${axis}(${value})`;
}
