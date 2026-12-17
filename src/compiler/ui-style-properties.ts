/**
 * The retained UI's style rules (`bblite/pal_ui.hpp`): the CSS properties the projection renders, treats as inert
 * hints or accepts degraded; the values it rewrites into RmlUi's grammar at
 * generation; the longhands a shorthand resets; and the native style
 * writes.
 */
import { UI_BORDER_IMAGE_LONGHANDS } from "../ui-border-image.js";
import { UI_BORDER_LINE_PROPERTIES, uiBorderLine } from "../ui-borders.js";
import { uiBackgroundLonghands } from "../ui-gradient-background.js";
import {
    cssWideKeyword,
    nativeUiImageProperty,
} from "../ui-image-background.js";
import {
    isUiLayoutProperty,
    uiLogicalSpacingProperties,
} from "../ui-layout.js";
import { UI_SVG_PRESENTATION_PROPERTIES } from "../ui-svg-presentation.js";

export function isCustomStyleProperty(name: string): boolean {
    return /^--[A-Za-z0-9_-]+$/.test(name) && !name.startsWith("--bbl-");
}

export const PROJECTED_UI_STYLE_PROPERTIES = new Set<string>([
    ...uiLogicalSpacingProperties,
    ...UI_SVG_PRESENTATION_PROPERTIES,
    "accent-color",
    "appearance",
    "-webkit-appearance",
    "aspect-ratio",
    "align-content",
    "align-items",
    "align-self",
    "animation",
    "animation-delay",
    "animation-duration",
    "background",
    "background-color",
    "background-clip",
    "background-image",
    "background-size",
    "background-position",
    "background-repeat",
    "background-origin",
    "background-attachment",
    "border",
    "border-color",
    "border-top",
    "border-right",
    "border-bottom",
    "border-left",
    "border-width",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "border-style",
    "border-top-style",
    "border-right-style",
    "border-bottom-style",
    "border-left-style",
    "border-image",
    ...UI_BORDER_IMAGE_LONGHANDS,
    "border-radius",
    "border-collapse",
    "border-spacing",
    "box-sizing",
    "box-shadow",
    "bottom",
    "color",
    "color-scheme",
    "contain",
    "clip",
    "clip-path",
    "clear",
    "break-inside",
    "column-gap",
    "column-rule",
    "columns",
    "cursor",
    "display",
    "-webkit-box-orient",
    "-webkit-line-clamp",
    "grid-template-columns",
    "grid-template-areas",
    "grid-area",
    "grid-column",
    "grid-row",
    "grid-auto-columns",
    "grid-auto-rows",
    "grid-auto-flow",
    "isolation",
    "mix-blend-mode",
    "container-type",
    "grid-template-rows",
    "flex",
    "flex-basis",
    "flex-direction",
    "flex-flow",
    "flex-grow",
    "flex-shrink",
    "flex-wrap",
    "filter",
    "float",
    "font",
    "font-family",
    "font-size",
    "font-style",
    "font-weight",
    "gap",
    "height",
    "image-rendering",
    "inset",
    "justify-content",
    "justify-items",
    "justify-self",
    "left",
    "letter-spacing",
    "line-height",
    "margin",
    "margin-bottom",
    "margin-left",
    "margin-right",
    "margin-top",
    "mask",
    "-webkit-mask",
    "mask-image",
    "-webkit-mask-image",
    "mask-size",
    "-webkit-mask-size",
    "mask-position",
    "-webkit-mask-position",
    "mask-repeat",
    "-webkit-mask-repeat",
    "max-height",
    "max-width",
    "min-height",
    "min-width",
    "object-fit",
    "opacity",
    "order",
    "overflow",
    "overflow-x",
    "overflow-y",
    "overflow-wrap",
    "overscroll-behavior",
    "overscroll-behavior-x",
    "overscroll-behavior-y",
    "padding",
    "padding-bottom",
    "padding-left",
    "padding-right",
    "padding-top",
    "pointer-events",
    "place-items",
    "position",
    "right",
    "row-gap",
    "resize",
    "scale",
    "scrollbar-gutter",
    "scrollbar-width",
    "scrollbar-color",
    "table-layout",
    "text-align",
    "text-decoration",
    "text-shadow",
    "text-transform",
    "text-overflow",
    "top",
    "transform",
    "transform-origin",
    "transition",
    "transition-delay",
    "transition-duration",
    "vertical-align",
    "visibility",
    "white-space",
    "will-change",
    "word-break",
    "word-wrap",
    "width",
    "z-index",
    "zoom",
]);

export const INERT_UI_STYLE_PROPERTIES = new Set<string>([
    "-webkit-user-select",
    "-webkit-tap-highlight-color",
    "-webkit-touch-callout",
    "-webkit-user-drag",
    "list-style",
    "list-style-type",
    "scroll-behavior",
    "scroll-padding",
    "scroll-padding-block",
    "scroll-padding-bottom",
    "scroll-padding-inline",
    "scroll-padding-left",
    "scroll-padding-right",
    "scroll-padding-top",
    "scroll-snap-align",
    "scroll-snap-type",
    "touch-action",
    "user-select",
]);

/**
 * Reached properties the projection accepts WITHOUT a native rendering:
 * box shadows need saved layer textures and inverse masks, unsupported
 * backdrop functions have no projection, and RmlUi has no numeral
 * variants. Each acceptance is recorded per scene in the
 * `substituted-ui-runtime` fidelity adaptation.
 */
export const DEGRADED_UI_STYLE_PROPERTIES = new Set<string>([
    "-webkit-backdrop-filter",
    "backdrop-filter",
    "font-feature-settings",
    "font-variant-numeric",
    "text-indent",
]);

/**
 * CSS admits two transform-origin keywords in either order; RmlUi's
 * shorthand reads the horizontal one first.
 */
const UI_TRANSFORM_ORIGIN_KEYWORDS =
    /^\s*(left|center|right|top|bottom)\s+(left|center|right|top|bottom)(\s+[^\s]+)?\s*$/i;

export function canonicalUiTransformOrigin(value: string): string {
    const keywords = UI_TRANSFORM_ORIGIN_KEYWORDS.exec(value);
    if (!keywords) return value;
    const [, first, second, depth] = keywords;
    return /^(?:top|bottom)$/i.test(first!) || /^(?:left|right)$/i.test(second!)
        ? `${second!} ${first!}${depth ?? ""}`
        : value;
}

/** CSSStyleDeclaration camelCase to the CSS spelling consumed by RmlUi. */
export function nativeUiStyleProperty(property: string): string {
    const cssName = cssStylePropertyName(property);
    if (cssName.startsWith("--")) return cssName;
    if (cssName === "webkit-appearance" || cssName === "-webkit-appearance")
        return "appearance";
    return cssName === "background"
        ? "background-color"
        : cssName === "word-wrap"
          ? "overflow-wrap"
          : nativeUiImageProperty(cssName);
}

export function cssStylePropertyName(property: string): string {
    if (property === "cssFloat") return "float";
    const css = property.startsWith("--")
        ? property
        : property.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
    return css.startsWith("webkit-") ? `-${css}` : css;
}

/** The `background` longhands besides the colour, at their initial values. */
export const UI_BACKGROUND_RESETS: readonly (readonly [string, string])[] =
    uiBackgroundLonghands();

export const UI_SHORTHAND_RESETS: ReadonlyMap<
    string,
    readonly (readonly [string, string])[]
> = new Map([
    ["background", UI_BACKGROUND_RESETS],
    ["border", [["border-image", "none"]]],
]);

/** Properties whose values RmlUi reads in its own grammar. */
export const UI_LOWERED_STYLE_VALUES = new Set([
    "border-image",
    ...UI_BORDER_IMAGE_LONGHANDS,
    ...UI_BORDER_LINE_PROPERTIES,
    "transform-origin",
]);

/**
 * Whether a written value of a property is audited at generation when it
 * is known there (`auditUiStyleDeclarations`): a runtime value passes as
 * written.
 */
export function auditsUiStyleValue(nativeProperty: string): boolean {
    return (
        [
            "filter",
            "overflow-wrap",
            "word-break",
            "transform-origin",
            "transition",
            "animation",
            "animation-duration",
            "transition-duration",
            "grid-area",
            "grid-template-areas",
            "container-type",
            "columns",
            "column-rule",
            "break-inside",
            "mix-blend-mode",
            "clip-path",
        ].includes(nativeProperty) || isUiLayoutProperty(nativeProperty)
    );
}

/** A declaration's value without its `!important` mark, and whether it had one. */
export function splitUiImportant(value: string): {
    readonly value: string;
    readonly important: boolean;
} {
    const mark = /\s*!\s*important\s*$/i.exec(value);
    return mark
        ? { value: value.slice(0, mark.index), important: true }
        : { value, important: false };
}

/**
 * A known value of a property whose value RmlUi reads in its own grammar
 * (`UI_LOWERED_STYLE_VALUES`), rewritten into it: a border line's width,
 * style and color in RmlUi's order, a transform origin's horizontal
 * keyword first. A border image's source is packaged, which the caller
 * does.
 */
export function rewrittenUiStyleValue(property: string, value: string): string {
    if (UI_BORDER_LINE_PROPERTIES.includes(property)) {
        // RmlUi's border shorthands read width, style and color in that
        // order and reset nothing they omit; spell every CSS value so.
        const marked = splitUiImportant(value);
        const line = uiBorderLine(marked.value);
        return line === undefined
            ? value
            : line + (marked.important ? " !important" : "");
    }
    return canonicalUiTransformOrigin(value);
}

/**
 * A CSSOM property name as `setProperty` and its kin take it: a custom
 * property exactly, any other ASCII-insensitively (lower-cased).
 */
export function cssPropertyName(name: string): string {
    return name.startsWith("--")
        ? name
        : name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** `style.removeProperty(property)` (native CSS spelling, as C++): its old value. */
export function uiRemoveStylePropertyCpp(
    engine: string,
    element: string,
    property: string,
): string {
    return `bbl::ui_remove_style_property(${engine}, ${element}, ${property})`;
}

/** `style.getPropertyValue(property)` (native CSS spelling, as C++). */
export function uiGetStylePropertyCpp(
    engine: string,
    element: string,
    property: string,
): string {
    return `bbl::ui_get_style_property(${engine}, ${element}, ${property})`;
}

/** A style write: `property` (native CSS spelling, as C++) set to `value`. */
export function uiSetStylePropertyCpp(
    engine: string,
    element: string,
    property: string,
    value: string,
    important = false,
): string {
    return `bbl::${important ? "ui_set_important_style_property" : "ui_set_style_property"}(${engine}, ${element}, ${property}, ${value})`;
}

/**
 * A `background` write, as statements: each longhand but the colour at
 * the value's CSS-wide keyword (RmlUi's cascade resolves it) or else its
 * initial value, chosen at generation for a `known` value and else at run
 * time; then the value, which the PAL tells apart as a colour or plain
 * gradient layers. `shorthand` names the value once evaluated;
 * `cppString` spells a C++ string.
 */
export function uiBackgroundShorthandCpp(
    engine: string,
    element: string,
    known: string | undefined,
    shorthand: string,
    cppString: (text: string) => string,
): string[] {
    const keywordOr = (initial: string): string =>
        known === undefined
            ? `bbl::ui_background_longhand(${shorthand}, ${cppString(initial)})`
            : cppString(cssWideKeyword(known) ?? initial);
    return [
        ...UI_BACKGROUND_RESETS.map(([name, initial]) =>
            uiSetStylePropertyCpp(
                engine,
                element,
                cppString(nativeUiImageProperty(name)),
                keywordOr(initial),
            ),
        ),
        `bbl::ui_set_background(${engine}, ${element}, ${shorthand})`,
    ];
}
