import {
    DEGRADED_UI_STYLE_PROPERTIES,
    INERT_UI_STYLE_PROPERTIES,
    PROJECTED_UI_STYLE_PROPERTIES,
    UI_BACKGROUND_RESETS,
    UI_LOWERED_STYLE_VALUES,
    UI_SHORTHAND_RESETS,
    canonicalUiTransformOrigin,
    cssPropertyName,
    isCustomStyleProperty,
    rewrittenUiStyleValue,
    splitUiImportant,
} from "./ui-style-properties.js";
import ts from "typescript";
import { doubleLiteral } from "../cpp-literals.js";
import {
    parseUiBorderImage,
    renderUiBorderImage,
    renderUiBorderImageLonghand,
    UI_BORDER_IMAGE_LONGHANDS,
    UI_ZERO_LENGTH,
} from "../ui-border-image.js";
import {
    unrepresentedUiAnimation,
    unrepresentedUiDurations,
    unrepresentedUiEasing,
} from "../ui-motion.js";
import {
    uiBackgroundLayer,
    uiBackgroundLonghands,
    uiGradientBackgroundParts,
    uiGradientImageList,
} from "../ui-gradient-background.js";
import { uiCssMathRefusal } from "../ui-css-math.js";
import { supportedUiClipPath } from "../ui-clip-path.js";
import {
    supportedUiGridArea,
    supportedUiGridPlacement,
    supportedUiGridTemplateAreas,
    supportedUiGridTracks,
} from "../ui-grid.js";
import {
    UI_BORDER_LINE_PROPERTIES,
    UI_BORDER_STYLES,
    uiBorderLine,
} from "../ui-borders.js";
import { supportedUiBoxShadow, supportedUiFilter } from "../ui-filters.js";
import {
    UI_SVG_PRESENTATION_PROPERTIES,
    supportedUiSvgPresentation,
} from "../ui-svg-presentation.js";
import {
    cssWideKeyword,
    supportedUiImageBackground,
    uiBackgroundImageSource,
    nativeUiImageProperty,
} from "../ui-image-background.js";
import {
    findUiCssSyntax,
    stripUiCssComments,
    uiCssBlockEnd,
    uiCssSyntaxIndices,
    uiCssValueTokens,
} from "../ui-css-syntax.js";
import {
    parseUiGeneratedContent,
    uiGeneratedContentCpp,
    uiGeneratedPartCpp,
    type UiGeneratedContent,
    type UiGeneratedPart,
} from "../ui-generated-content.js";
import {
    parseUiSelectorSequence,
    splitUiSelectorList,
    uiSelectorSequenceCss,
    uiSelectorSequenceCpp,
} from "../ui-selector.js";
import {
    isUiLayoutProperty,
    supportedUiLayoutValue,
    uiCssLength,
    uiCssMagnitude,
} from "../ui-layout.js";
import {
    uiStyleSelectorCppKind,
    uiStyleInteractionStateCount,
    uiStyleRuleNeedsRuntimeMatch,
    uiStyleRuleHasConditions,
    parseUiMediaQuery,
    uiPointerPrecisionCpp,
    isUiScrollbarPart,
    uiScrollbarPartCpp,
    uiRangePartCpp,
    type UiRuleConditions,
    type UiStyleSelectorShape,
    type UiStyleSelectorKind,
} from "../ui-style-rule.js";
import { documentAssetSource, type DocumentAssetContext } from "./assets.js";
import type { LoweringServices } from "./lowering-services.js";
import type { RefusalSite } from "./types.js";

/** What the retained style lowering reads of its compile: the host page its sheets' URLs resolve against, if any. */
export type UiStyleLoweringContext = Pick<
    LoweringServices,
    | "assetRegistry"
    | "attributeRefusalsTo"
    | "cppString"
    | "fail"
    | "failAtFile"
    | "reachFeature"
    | "sourceFile"
> &
    DocumentAssetContext;

/** A `<style>` element's sheet as generation lowers it: its rules, and its keyframes as RmlUi takes them. */
export interface LoweredUiStyleSheet {
    readonly rules: readonly LoweredUiStyleRule[];
    readonly keyframes: string;
}

export type LoweredUiStyleRule = UiStyleSelectorShape &
    UiRuleConditions & {
        // Preserve source selector and declaration metadata through native emission.
        kind: UiStyleSelectorKind;
        hover: boolean;
        style: string;
        selector: string;
        site?: ts.Node;
        ownerId?: number;
        content?: UiGeneratedContent;
    };

function splitTopLevelWhitespace(value: string): string[] {
    const tokens: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let start = -1;
    for (let i = 0; i < value.length; i += 1) {
        const ch = value[i]!;
        if (quote) {
            if (ch === "\\" && i + 1 < value.length) {
                i += 1;
            } else if (ch === quote) {
                quote = null;
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            if (start < 0) start = i;
            quote = ch;
            continue;
        }
        if (ch === "(") {
            if (start < 0) start = i;
            depth += 1;
            continue;
        }
        if (ch === ")") {
            if (depth > 0) depth -= 1;
            continue;
        }
        if (depth === 0 && /\s/.test(ch)) {
            if (start >= 0) {
                tokens.push(value.slice(start, i));
                start = -1;
            }
            continue;
        }
        if (start < 0) start = i;
    }
    if (start >= 0) tokens.push(value.slice(start));
    return tokens;
}

function splitTopLevelSlash(token: string): [string, string | undefined] {
    let depth = 0;
    let quote: string | null = null;
    for (let i = 0; i < token.length; i += 1) {
        const ch = token[i]!;
        if (quote) {
            if (ch === "\\" && i + 1 < token.length) i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === "(") depth += 1;
        else if (ch === ")" && depth > 0) depth -= 1;
        else if (ch === "/" && depth === 0)
            return [token.slice(0, i), token.slice(i + 1)];
    }
    return [token, undefined];
}

function expandCssFontShorthands(css: string): string {
    return css.replace(
        /(?<![a-z0-9_-])font\s*:\s*([^;]+)\s*;?/gi,
        (full, rawValue: string) => {
            const { value: body, important } = splitUiImportant(rawValue);
            const imp = important ? " !important" : "";
            const tokens = splitTopLevelWhitespace(body.trim());
            if (tokens.length < 2) return full;
            let idx = 0;
            let style: string | undefined;
            let weight: string | undefined;
            while (idx < tokens.length - 1) {
                const lower = tokens[idx]!.toLowerCase();
                if (lower === "italic" || lower === "oblique") {
                    style = lower;
                    idx += 1;
                } else if (
                    lower === "bold" ||
                    lower === "bolder" ||
                    lower === "lighter" ||
                    /^(?:[1-9]\d{0,2}|1000)$/.test(lower)
                ) {
                    weight = lower;
                    idx += 1;
                } else if (lower === "normal" || lower === "small-caps") {
                    idx += 1;
                } else {
                    break;
                }
            }
            if (idx >= tokens.length - 1) return full;
            const [rawSize, inlineLh] = splitTopLevelSlash(tokens[idx]!);
            const size = rawSize.trim();
            if (
                !/^(?:[0-9]+(?:\.[0-9]*)?(?:px|rem|em|%|vw|vh|vmin|vmax|pt)|(?:var|calc|clamp|min|max)\(.+\)|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i.test(
                    size,
                )
            )
                return full;
            idx += 1;
            let lineHeight = inlineLh?.trim();
            if (lineHeight === "") {
                lineHeight = tokens[idx];
                idx += 1;
            } else if (
                lineHeight === undefined &&
                idx < tokens.length &&
                tokens[idx]!.startsWith("/")
            ) {
                if (tokens[idx] === "/") {
                    lineHeight = tokens[idx + 1];
                    idx += 2;
                } else {
                    lineHeight = tokens[idx]!.slice(1);
                    idx += 1;
                }
            }
            const family = tokens.slice(idx).join(" ").trim();
            if (!family) return full;
            return (
                `${style ? `font-style:${style}${imp};` : ""}` +
                `${weight ? `font-weight:${weight}${imp};` : ""}` +
                `font-size:${size}${imp};` +
                `${lineHeight ? `line-height:${lineHeight}${imp};` : ""}` +
                `font-family:${family}${imp};`
            );
        },
    );
}

/**
 * The retained UI's style lowering: a style declaration list as RmlUi takes it (`lowerUiAttributeLiteral`),
 * a `<style>` element's sheet as the native rules that replace its own
 * (`uiStyleSheetRuleStatements`), what each refuses at generation, and
 * what it accepts degraded or scoped, which the scene's adaptations record.
 */
export class UiStyleLowering {
    public constructor(private readonly context: UiStyleLoweringContext) {}

    /**
     * A lowered rule as the native `bbl::UiStyleRule` value: its selector kind
     * and non-default members, designated in member order.
     */
    private uiStyleRuleCpp(rule: LoweredUiStyleRule): string {
        const cppString = (value: string) => this.context.cppString(value);
        const media = [
            rule.reducedMotion !== undefined &&
                `.reduced_motion = ${rule.reducedMotion}`,
            rule.mediaHover !== undefined && `.hover = ${rule.mediaHover}`,
            rule.mediaPointer !== undefined &&
                `.pointer = bbl::PointerPrecision::${uiPointerPrecisionCpp(rule.mediaPointer)}`,
        ].filter((member) => member !== false);
        const viewport = [
            rule.maxWidth !== undefined &&
                `.max_width = ${doubleLiteral(rule.maxWidth)}`,
            rule.minWidth !== undefined &&
                `.min_width = ${doubleLiteral(rule.minWidth)}`,
            rule.maxHeight !== undefined &&
                `.max_height = ${doubleLiteral(rule.maxHeight)}`,
            rule.minHeight !== undefined &&
                `.min_height = ${doubleLiteral(rule.minHeight)}`,
        ].filter((member) => member !== false);
        const members = [
            `.selector = bbl::UiStyleSelectorKind::${uiStyleSelectorCppKind(rule.kind)}`,
            `.primary = ${cppString(rule.primary)}`,
            Boolean(rule.secondary) &&
                `.secondary = ${cppString(rule.secondary!)}`,
            Boolean(rule.tag) && `.tag = ${cppString(rule.tag!)}`,
            `.style = ${cppString(rule.style)}`,
            viewport.length > 0 && `.viewport = {${viewport.join(", ")}}`,
            rule.hover && ".hover = true",
            rule.focusVisible === true && ".focus_visible = true",
            rule.active === true && ".active = true",
            rule.scrollbar !== undefined &&
                `.scrollbar = bbl::UiScrollbarPart::${uiScrollbarPartCpp(rule.scrollbar)}`,
            rule.sequence !== undefined &&
                `.sequence = ${uiSelectorSequenceCpp(rule.sequence, cppString)}`,
            Boolean(rule.pseudo) &&
                `.generated = bbl::UiGeneratedPart::${uiGeneratedPartCpp(rule.pseudo)}, ` +
                    `.content = ${uiGeneratedContentCpp(rule.content, cppString)}`,
            rule.range !== undefined &&
                `.range = bbl::UiRangePart::${uiRangePartCpp(rule.range)}`,
            rule.containerMaxWidth !== undefined &&
                `.container_max_width = ${doubleLiteral(rule.containerMaxWidth)}`,
            rule.orientation !== undefined &&
                `.orientation = bbl::UiOrientation::${rule.orientation === "portrait" ? "Portrait" : "Landscape"}`,
            media.length > 0 && `.media = {${media.join(", ")}}`,
        ].filter((member) => member !== false);
        return `bbl::UiStyleRule{${members.join(", ")}}`;
    }

    /**
     * Reached hints with no rendering semantics in the retained projection:
     * `will-change`/`touch-action`/`user-select` and proximity
     * `scroll-snap-*` describe browser scrolling, selection, and compositor
     * behaviour the native input path does not have, and `image-rendering` is superseded by the sampling intent the
     * retained canvas commands already carry per blit.
     */
    public static readonly PRESENTATION_KEYWORDS: ReadonlyMap<
        string,
        readonly string[]
    > = new Map([
        ["visibility", ["visible", "hidden"]],
        ["image-rendering", ["auto", "smooth", "crisp-edges", "pixelated"]],
        ["border-collapse", ["separate", "collapse"]],
        ["table-layout", ["auto", "fixed"]],
        [
            "vertical-align",
            [
                "baseline",
                "middle",
                "sub",
                "super",
                "text-top",
                "text-bottom",
                "top",
                "bottom",
            ],
        ],
        ["-webkit-tap-highlight-color", ["transparent"]],
        ["text-transform", ["none", "uppercase", "lowercase", "capitalize"]],
        // A preference-dependent list (`light dark`) has no native preference.
        ["color-scheme", ["normal", "light", "dark"]],
        ["text-decoration", ["none", "underline", "overline", "line-through"]],
        ["text-overflow", ["clip", "ellipsis"]],
        ["font-style", ["normal", "italic"]],
        ["scrollbar-gutter", ["auto", "stable"]],
        ["container-type", ["normal", "inline-size"]],
        ["overscroll-behavior-x", ["auto", "contain", "none"]],
        ["overscroll-behavior-y", ["auto", "contain", "none"]],
        ["appearance", ["auto", "none"]],
        ["-webkit-appearance", ["auto", "none"]],
        ["-webkit-user-drag", ["none"]],
        // No native platform shows a long-press callout.
        ["-webkit-touch-callout", ["none"]],
        ["list-style", ["none"]],
        ["list-style-type", ["none"]],
        ["justify-items", ["start", "end", "center", "stretch"]],
        // Sparse auto-placement; `dense` packing is not represented.
        ["grid-auto-flow", ["row", "column"]],
        ["justify-self", ["auto", "start", "end", "center", "stretch"]],
        // Proximity snapping is optional in CSS: native scrolling ends where
        // it lands. A mandatory snap position is a layout contract.
        [
            "scroll-snap-type",
            [
                "none",
                "x proximity",
                "y proximity",
                "block proximity",
                "inline proximity",
                "both proximity",
            ],
        ],
        ["scroll-snap-align", ["none", "start", "end", "center"]],
    ]);

    /**
     * Presentation properties whose value may instead be a length or a
     * percentage, which RmlUi's parser reads as CSS does: `vertical-align`
     * raises the box by it (a percentage of its line height).
     */
    private static readonly PRESENTATION_LENGTHS = new Set<string>([
        "vertical-align",
    ]);

    /** The length units the checked style values below admit. */
    private static readonly UI_STYLE_LENGTH_UNITS = [
        "px",
        "em",
        "rem",
        "vw",
        "vh",
    ];

    /** A table's horizontal and vertical cell spacing: one or two nonnegative lengths. */
    private static readonly UI_BORDER_SPACING = (() => {
        const length = uiCssLength(UiStyleLowering.UI_STYLE_LENGTH_UNITS);
        return new RegExp(`^${length}(?:\\s+${length})?$`);
    })();

    private static readonly PRESENTATION_LENGTH = new RegExp(
        `^${uiCssLength([...UiStyleLowering.UI_STYLE_LENGTH_UNITS, "%"], "+-")}$`,
    );

    /**
     * An accent the native control palette can derive its states from:
     * Chromium composites a translucent accent onto a scheme-dependent base,
     * which the native palette does not represent.
     */
    private static readonly UI_ACCENT_COLOR = (() => {
        const channel = String.raw`\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)\s*`;
        return new RegExp(
            String.raw`^(?:auto|#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\(${channel},${channel},${channel}\)|rgba\(${channel},${channel},${channel},\s*1(?:\.0*)?\s*\)|var\(--[a-z0-9_-]+\)|black|silver|gr[ae]y|white|maroon|red|orange|purple|fuchsia|green|lime|olive|yellow|navy|blue|teal|aqua)$`,
        );
    })();

    /**
     * A zoom RmlUi folds into each element's density ratio: a nonnegative
     * number or percentage, literal or through a custom property.
     */
    private static readonly UI_ZOOM = (() => {
        const amount = `${uiCssMagnitude}%?`;
        return new RegExp(
            String.raw`^(?:(${amount})|var\(--[a-z0-9_-]+(?:\s*,\s*(${amount}))?\))$`,
        );
    })();

    /** font-feature-settings naming only the numeral variants font-variant-numeric covers. */
    private static readonly UI_NUMERAL_FEATURES = (() => {
        const feature = String.raw`["'](?:tnum|lnum|pnum|onum)["'](?:\s+(?:on|off|0|1))?`;
        return new RegExp(
            String.raw`^(?:normal|${feature}(?:\s*,\s*${feature})*)$`,
        );
    })();

    private static supportedBackdropFilter(value: string): boolean {
        return /^(?:none|blur\(\s*(?:\d+(?:\.\d+)?|\.\d+)px\s*\))$/i.test(
            value.trim(),
        );
    }

    /**
     * Properties consumed by the gradient-text projection (the reached
     * `background-clip:text` shimmer combination). Outside that combination
     * nothing lowers them, so they refuse rather than silently dropping.
     */
    private static readonly GRADIENT_TEXT_UI_STYLE_PROPERTIES = new Set<string>(
        [
            "-webkit-background-clip",
            "-webkit-text-stroke",
            "background-clip",
            "background-size",
            "filter",
        ],
    );

    /** The one gradient-text `filter` form the projection consumes. */
    private static readonly GRADIENT_TEXT_SHADOW_PATTERN =
        /\bfilter\s*:\s*drop-shadow\(\s*([^\s]+)\s+([^\s]+)\s+(?:[^\s]+\s+)?(rgba?\([^)]*\)|#[0-9a-f]{3,8})\s*\)/i;

    /** The one gradient-text stroke form the projection consumes. */
    private static readonly GRADIENT_TEXT_STROKE_PATTERN =
        /-webkit-text-stroke\s*:\s*([^\s;]+)\s+([^;]+)/i;

    /** The gradient-text projection trigger both the audit and the
     *  projection test on one declaration list. */
    private static readonly GRADIENT_TEXT_CLIP_PATTERN =
        /(?:-webkit-)?background-clip\s*:\s*text/i;

    /** The gradient-text background half of the same combination; group 1
     *  is the gradient's argument list for the projection's colour reads. */
    private static readonly GRADIENT_TEXT_BACKGROUND_PATTERN =
        /\bbackground\s*:\s*linear-gradient\(([^;]*)\)/i;

    /**
     * Walks one inline declaration list, calling `visit` for each
     * declaration split at top-level semicolons only — a `;` inside
     * strings or nested blocks (`url(...)`, a gradient argument) does not end a
     * declaration. The one segmentation authority for the audit and the
     * projection.
     */
    public static forEachUiStyleDeclaration(
        value: string,
        visit: (declaration: string) => void,
    ): void {
        const closingBrackets: string[] = [];
        let start = 0;
        // Outside strings, escapes and comments (`uiCssSyntaxIndices`).
        for (const index of uiCssSyntaxIndices(value)) {
            const character = value[index]!;
            if (closingBrackets.length === 0 && character === ";") {
                visit(value.slice(start, index));
                start = index + 1;
            } else if (
                character === "(" ||
                character === "[" ||
                character === "{"
            )
                closingBrackets.push(
                    character === "(" ? ")" : character === "[" ? "]" : "}",
                );
            else if (character === closingBrackets.at(-1))
                closingBrackets.pop();
        }
        visit(value.slice(start));
    }

    /** Placeholder for a `;` inside parentheses while the projection's
     *  declaration-scoped rewrites run; restored on the way out. Never
     *  appears in authored CSS. */
    private static readonly UI_MASKED_SEMICOLON = "\u0001";

    /**
     * Style properties accepted with a recorded rendering degradation, for
     * this scene's `substituted-ui-runtime` fidelity adaptation.
     */
    public readonly uiDegradedStyleProperties = new Set<string>();

    /**
     * Reviewed scoped selectors retained in typed form instead of widened to
     * global rules, recorded in the `substituted-ui-runtime` adaptation.
     */
    public readonly uiScopedSheetSelectors = new Set<string>();

    /** CSS math, literal or over var(), resolves natively only in the shapes the PAL math folds. */
    private refuseUnresolvableMath(
        property: string,
        value: string,
        site: ts.Node | undefined,
    ): void {
        const reason = uiCssMathRefusal(property, value);
        if (reason !== undefined)
            this.uiStyleRefusal(
                site,
                property,
                `CSS math resolves px/rem/viewport lengths, times, angles and percentages of a layout length within one min()/max()/clamp() level; ${reason} is not represented`,
            );
    }

    public uiStyleRefusal(
        site: ts.Node | undefined,
        property: string,
        reason: string,
    ): never {
        const message =
            `Retained UI style property '${property}' is not lowered: ` +
            `${reason}. The projected surface is ` +
            `${[...PROJECTED_UI_STYLE_PROPERTIES].join(", ")}; ` +
            "accepted with a recorded degradation: " +
            `${[...DEGRADED_UI_STYLE_PROPERTIES].join(", ")}; ` +
            "accepted inert hints: " +
            `${[...INERT_UI_STYLE_PROPERTIES].join(", ")}.`;
        if (site) this.context.fail(site, message);
        this.context.failAtFile(message);
    }

    /**
     * The runtime holes of the style template being lowered
     * that hold numbers (`compileUiStyleString`), by index: set for that one
     * lowering and restored when it ends.
     */
    public numericStyleHoles: ReadonlySet<number> = new Set();

    /**
     * Whether a layout declaration's value is one the pinned layout
     * formatters lay out (`supportedUiLayoutValue`); undefined for another
     * property. A value with runtime holes is where each holds a number and
     * every shape a finite number's text takes gives such a value; the text
     * of NaN or an infinity makes the declaration invalid, which CSS drops.
     */
    private uiLayoutValueSupported(
        property: string,
        value: string,
    ): boolean | undefined {
        const holes = /__bblite_ui_style_(\d+)__/gi;
        const indices = [...value.matchAll(holes)].map((hole) =>
            Number(hole[1]),
        );
        if (indices.length === 0 || !isUiLayoutProperty(property))
            return supportedUiLayoutValue(property, value);
        return (
            indices.every((index) => this.numericStyleHoles.has(index)) &&
            ["0", "1", "-1.5", "1e-7", "-1e+21", "1.5e+21", "-1.5e-7"].every(
                (text) =>
                    supportedUiLayoutValue(
                        property,
                        value.replace(holes, text),
                    ) === true,
            )
        );
    }

    /**
     * Enforce the reviewed style surface over one static CSS declaration
     * list (AP-3): a projected property lowers, a reached degraded property
     * is accepted and recorded for the scene's `substituted-ui-runtime`
     * adaptation, an inert hint passes through, and anything else refuses at
     * generation naming the property. Values may be runtime substitutions;
     * only the static property names are policed here.
     */
    public auditUiStyleDeclarations(
        value: string,
        site: ts.Node | undefined,
    ): void {
        const clipsGradientToText =
            UiStyleLowering.GRADIENT_TEXT_CLIP_PATTERN.test(value);
        const hasGradientBackground =
            UiStyleLowering.GRADIENT_TEXT_BACKGROUND_PATTERN.test(value);
        UiStyleLowering.forEachUiStyleDeclaration(value, (declaration) => {
            const colon = declaration.indexOf(":");
            if (colon < 0) {
                // Empty segments between semicolons; a declaration is only
                // a declaration once it names a property.
                return;
            }
            const property = cssPropertyName(
                declaration.slice(0, colon).trim(),
            );
            const literalValue = declaration
                .slice(colon + 1)
                .trim()
                .toLowerCase();
            if (property.length === 0) return;
            this.refuseUnresolvableMath(property, literalValue, site);
            if (isCustomStyleProperty(property)) return;
            if (
                property === "contain" &&
                !UiStyleLowering.admitsUiContain(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only none, content, or layout, paint and style are represented (no size containment)",
                );
            }
            if (
                property === "border-spacing" &&
                !UiStyleLowering.UI_BORDER_SPACING.test(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only one or two nonnegative px, em, rem, vw or vh lengths are represented",
                );
            }
            if (
                property === "place-items" &&
                !/^(?:start|end|center|stretch)(?:\s+(?:start|end|center|stretch))?$/.test(
                    literalValue,
                )
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only one or two start, end, center or stretch keywords are represented",
                );
            }
            const keywords =
                UiStyleLowering.PRESENTATION_KEYWORDS.get(property);
            const lengths = UiStyleLowering.PRESENTATION_LENGTHS.has(property);
            if (
                keywords &&
                !keywords.includes(literalValue) &&
                !(
                    lengths &&
                    UiStyleLowering.PRESENTATION_LENGTH.test(literalValue)
                )
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    `only ${keywords.join(", ")}${lengths ? ", a px, em, rem, vw or vh length or a percentage" : ""} are represented`,
                );
            }
            const background = supportedUiImageBackground(
                property,
                literalValue,
            );
            if (background !== undefined && !clipsGradientToText) {
                if (!background)
                    this.uiStyleRefusal(
                        site,
                        property,
                        UiStyleLowering.UI_IMAGE_BACKGROUND_SURFACE,
                    );
                return;
            }
            // RmlUi's cascade resolves the CSS-wide keywords (patch 0066).
            const keyword = cssWideKeyword(literalValue);
            if (property === "accent-color") {
                if (!UiStyleLowering.UI_ACCENT_COLOR.test(literalValue))
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only auto or an opaque literal hex, rgb() or named color is represented",
                    );
                return;
            }
            if (property === "transition" || property === "animation") {
                const reason =
                    unrepresentedUiEasing(literalValue) ??
                    (property === "animation"
                        ? unrepresentedUiAnimation(literalValue)
                        : undefined);
                if (reason) this.uiStyleRefusal(site, property, reason);
            }
            if (
                property === "animation-duration" ||
                property === "transition-duration"
            ) {
                const reason = unrepresentedUiDurations(
                    literalValue,
                    property === "animation-duration",
                );
                if (reason) this.uiStyleRefusal(site, property, reason);
                return;
            }
            if (property === "scale") {
                if (
                    !/^(?:none|[+]?(?:\d+(?:\.\d*)?|\.\d+))$/.test(literalValue)
                )
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only a nonnegative uniform numeric scale is represented",
                    );
                return;
            }
            if (property === "clip") {
                if (
                    !/^(?:auto|rect\(\s*0(?:px)?\s*,\s*0(?:px)?\s*,\s*0(?:px)?\s*,\s*0(?:px)?\s*\))$/.test(
                        literalValue,
                    )
                )
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only auto or an empty rectangle is represented",
                    );
                return;
            }
            // A colour over var() is RmlUi's custom property substitution,
            // whose result the PAL checks as it projects it.
            if (
                UI_BORDER_LINE_PROPERTIES.includes(property) &&
                uiBorderLine(literalValue) === undefined
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only a literal width, the none, hidden, solid, dashed and double styles and a literal color are represented",
                );
            }
            if (
                /^border(?:-(?:top|right|bottom|left))?-style$/.test(property)
            ) {
                const styles = literalValue.toLowerCase().split(/\s+/);
                if (
                    styles.length > (property === "border-style" ? 4 : 1) ||
                    !styles.every((style) => UI_BORDER_STYLES.includes(style))
                )
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only the none, hidden, solid, dashed and double border styles are represented",
                    );
            }
            if (
                /^border(?:-(?:top|right|bottom|left))?-width$/.test(
                    property,
                ) &&
                (!/^(?:0|\d+(?:\.\d+)?(?:px|em|rem))(?:\s+(?:0|\d+(?:\.\d+)?(?:px|em|rem))){0,3}$/.test(
                    literalValue,
                ) ||
                    (property !== "border-width" && /\s/.test(literalValue)))
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only nonnegative literal border widths are represented",
                );
            }
            if (property === "transform-origin") {
                const originTokens = uiCssValueTokens(
                    canonicalUiTransformOrigin(literalValue),
                );
                const mathToken = /^(?:calc|min|max|clamp)\(.*\)$/i;
                const lengthOrPercent =
                    /^(?:0|[+-]?\d+(?:\.\d+)?(?:px|em|rem|%))$/;
                const depthToken = /^(?:0|[+-]?\d+(?:\.\d+)?(?:px|em|rem))$/;
                const validOrigin =
                    originTokens !== undefined &&
                    originTokens.length >= 1 &&
                    originTokens.length <= 3 &&
                    (originTokens.length === 1
                        ? /^(?:left|center|right|top|bottom)$/.test(
                              originTokens[0]!,
                          ) ||
                          lengthOrPercent.test(originTokens[0]!) ||
                          mathToken.test(originTokens[0]!)
                        : (/^(?:left|center|right)$/.test(originTokens[0]!) ||
                              lengthOrPercent.test(originTokens[0]!) ||
                              mathToken.test(originTokens[0]!)) &&
                          (/^(?:top|center|bottom)$/.test(originTokens[1]!) ||
                              lengthOrPercent.test(originTokens[1]!) ||
                              mathToken.test(originTokens[1]!)) &&
                          (originTokens.length < 3 ||
                              depthToken.test(originTokens[2]!) ||
                              mathToken.test(originTokens[2]!)));
                if (!validOrigin) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only literal horizontal/vertical origins with an optional depth are represented",
                    );
                }
            }
            if (
                property === "object-fit" &&
                !/^(?:fill|contain|cover|none|scale-down)$/.test(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only fill, contain, cover, none and scale-down are represented",
                );
            }
            if (
                UI_SVG_PRESENTATION_PROPERTIES.includes(property) &&
                !supportedUiSvgPresentation(property, literalValue)
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "only literal SVG paints, widths, opacities and keywords are represented",
                );
            if (property === "zoom") {
                const zoom = UiStyleLowering.UI_ZOOM.exec(literalValue);
                const amount = zoom?.[1] ?? zoom?.[2];
                if (
                    !zoom ||
                    (amount !== undefined &&
                        !Number.isFinite(Math.fround(parseFloat(amount))))
                )
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only a nonnegative finite number or percentage, literal or through var() with an optional literal fallback, is represented",
                    );
            }
            // RmlUi's cascade resolves the layout properties' CSS-wide keywords.
            if (
                this.uiLayoutValueSupported(property, literalValue) === false &&
                keyword === undefined
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "the value requires layout outside the supported literal flex and box forms",
                );
            }
            if (
                (property === "overflow-wrap" || property === "word-wrap") &&
                !/^(?:normal|break-word|anywhere)$/.test(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only normal, break-word and anywhere wrapping are represented",
                );
            }
            if (
                property === "word-break" &&
                !/^(?:normal|break-word|break-all)$/.test(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only normal, break-word and break-all are represented",
                );
            }
            if (
                property === "overscroll-behavior" &&
                !/^(?:auto|contain|none)(?:\s+(?:auto|contain|none))?$/.test(
                    literalValue,
                )
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "one or two auto, contain or none keywords are represented",
                );
            if (
                property === "scrollbar-width" &&
                !/^(?:auto|thin|none)$/.test(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only auto, thin and none are represented",
                );
            }
            if (property === "scrollbar-color" && literalValue !== "auto") {
                const color = "(?:#[0-9a-f]{3,8}|rgba?\\([^()]+\\)|[a-z]+)";
                if (
                    !new RegExp(`^${color}\\s+${color}$`).test(literalValue) ||
                    /\b(?:currentcolor|inherit|initial|unset|revert)\b/.test(
                        literalValue,
                    )
                ) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only auto or two literal RGB, hex or named colors are represented",
                    );
                }
            }
            if (property === "background-clip" && cssWideKeyword(literalValue))
                return;
            if (
                property === "background-clip" &&
                /^(?:border-box|padding-box|content-box)$/.test(literalValue)
            ) {
                // A later `background` shorthand in the same rule resets it,
                // as the lowered shorthand does natively.
                const after = value.slice(
                    value.indexOf(declaration) + declaration.length,
                );
                // Plain gradient layers paint in the padding box, a border or
                // padding clip's; sized ones and raster images keep their own
                // boxes, and a content clip would crop a layer.
                let boxedImage = literalValue === "content-box";
                UiStyleLowering.forEachUiStyleDeclaration(value, (other) => {
                    const separator = other.indexOf(":");
                    const name = other.slice(0, separator).trim().toLowerCase();
                    const image = other.slice(separator + 1).trim();
                    if (
                        separator > 0 &&
                        (name === "background" ||
                            name === "background-image") &&
                        (/url\(/i.test(image) ||
                            (/gradient\(/i.test(image) &&
                                !uiGradientImageList(image)))
                    )
                        boxedImage = true;
                });
                if (!/(?:^|;)\s*background\s*:/i.test(after) && boxedImage) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "box clipping currently applies to solid backgrounds",
                    );
                }
                return;
            }
            if (
                property === "box-sizing" &&
                !/^(?:content-box|border-box)$/.test(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "only content-box and border-box are represented",
                );
            }
            if (
                property === "resize" &&
                literalValue !== "vertical" &&
                literalValue !== "none"
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "only vertical or none form-control resizing is represented",
                );
            if (property === "mix-blend-mode") {
                this.uiDegradedStyleProperties.add(property);
                return;
            }
            if (property === "box-shadow") {
                if (supportedUiBoxShadow(literalValue)) return;
                this.uiStyleRefusal(
                    site,
                    property,
                    "only none or pixel shadow lists with literal or custom-property colors and nonnegative blur are represented",
                );
            }
            if (
                (property === "backdrop-filter" ||
                    property === "-webkit-backdrop-filter") &&
                UiStyleLowering.supportedBackdropFilter(literalValue)
            ) {
                return;
            }
            if (
                property === "font-feature-settings" &&
                !UiStyleLowering.UI_NUMERAL_FEATURES.test(literalValue)
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "only normal and the numeral variant features tnum, lnum, pnum and onum are accepted, with a recorded degradation",
                );
            if (DEGRADED_UI_STYLE_PROPERTIES.has(property)) {
                this.uiDegradedStyleProperties.add(property);
                return;
            }
            if (property === "outline") {
                // A zero width draws no outline, as none does.
                if (
                    literalValue === "none" ||
                    UI_ZERO_LENGTH.test(literalValue)
                )
                    return;
                if (
                    /^(?:\d+(?:\.\d+)?px (?:solid|dashed) (?:#[0-9a-f]{3,8}|rgba?\([^;]+\)|[a-z]+)|(?:#[0-9a-f]{3,8}|rgba?\([^;]+\)|[a-z]+) (?:solid|dashed) \d+(?:\.\d+)?px)$/.test(
                        literalValue,
                    )
                )
                    return;
                this.uiStyleRefusal(
                    site,
                    property,
                    "outline requires none or a solid or dashed pixel-width color",
                );
            }
            // A negative offset draws the outline inside the border edge.
            if (
                property === "outline-offset" &&
                /^-?\d+(?:\.\d+)?px$/.test(literalValue)
            )
                return;
            if (INERT_UI_STYLE_PROPERTIES.has(property)) return;
            if (property === "filter" && !clipsGradientToText) {
                if (!supportedUiFilter(declaration.slice(colon + 1))) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only color adjustments, pixel blur and drop shadows with bounded scalar/px math and colors are represented",
                    );
                }
                return;
            }
            if (
                UiStyleLowering.GRADIENT_TEXT_UI_STYLE_PROPERTIES.has(property)
            ) {
                if (!clipsGradientToText) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "it is consumed only by the gradient-text " +
                            "projection, which needs background-clip:text " +
                            "in the same declaration list",
                    );
                }
                if (
                    (property === "background-clip" ||
                        property === "-webkit-background-clip") &&
                    !hasGradientBackground
                ) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "the gradient-text projection needs a " +
                            "linear-gradient background beside " +
                            "background-clip:text",
                    );
                }
                if (
                    property === "filter" &&
                    !UiStyleLowering.GRADIENT_TEXT_SHADOW_PATTERN.test(value)
                ) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only the gradient-text drop-shadow(x y color) " +
                            "form is consumed",
                    );
                }
                if (
                    property === "-webkit-text-stroke" &&
                    !UiStyleLowering.GRADIENT_TEXT_STROKE_PATTERN.test(value)
                ) {
                    this.uiStyleRefusal(
                        site,
                        property,
                        "only the gradient-text 'width color' stroke " +
                            "form is consumed",
                    );
                }
                return;
            }
            if (
                (property === "grid-template-columns" ||
                    property === "grid-template-rows" ||
                    property === "grid-auto-columns" ||
                    property === "grid-auto-rows") &&
                !supportedUiGridTracks(
                    literalValue,
                    property.startsWith("grid-auto-"),
                )
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "expected finite auto/length/fr or minmax(auto or length, auto/length/fr) tracks over px/em/rem/vw/vh, with bounded repeat only for explicit tracks",
                );
            }
            if (
                (property === "grid-column" || property === "grid-row") &&
                !supportedUiGridPlacement(literalValue)
            ) {
                this.uiStyleRefusal(
                    site,
                    property,
                    "expected auto, area names, nonzero numeric lines, or positive spans, bounded to 256 tracks per axis",
                );
            }
            if (property === "clip-path" && !supportedUiClipPath(literalValue))
                this.uiStyleRefusal(
                    site,
                    property,
                    "expected none, inset() with one to four lengths or polygon() with an optional nonzero/evenodd fill rule, over px/% lengths and calc() of them",
                );
            if (property === "grid-area" && !supportedUiGridArea(literalValue))
                this.uiStyleRefusal(
                    site,
                    property,
                    "expected up to four slash-separated lines: auto, area names, nonzero numeric lines, or positive spans, bounded to 256 tracks per axis",
                );
            if (
                property === "grid-template-areas" &&
                !supportedUiGridTemplateAreas(declaration.slice(colon + 1))
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "expected none or equal rows of strings whose named cells form rectangles, within 256 tracks per axis",
                );
            if (
                property === "isolation" &&
                !/^(?:auto|isolate)$/.test(literalValue.trim().toLowerCase())
            ) {
                this.uiStyleRefusal(site, property, "expected auto or isolate");
            }
            if (PROJECTED_UI_STYLE_PROPERTIES.has(property)) {
                return;
            }
            this.uiStyleRefusal(
                site,
                property,
                "it is outside the reviewed retained-UI surface",
            );
        });
    }

    /** The longhands a shorthand resets, at their initial values. */
    private static uiShorthandResetStyle(property: string): string {
        return (UI_SHORTHAND_RESETS.get(property) ?? [])
            .map(([name, value]) => `${name}:${value};`)
            .join("");
    }

    private static readonly UI_IMAGE_BACKGROUND_SURFACE =
        "only a single raster image or a list of gradient images, with auto, contain, cover, zero or two-length sizing and centered, default or offset positioning, is represented";

    /**
     * The `background` shorthand's longhands, colour last: a CSS-wide
     * keyword is every one's value (the PAL resolves it), a raster image
     * layer each of its components, `none` the image layer's (the colour
     * initial), another value the colour's, the others taking their initial
     * values.
     */
    private uiBackgroundShorthand(
        value: string,
        site?: ts.Node,
    ): (readonly [string, string])[] {
        const keyword = cssWideKeyword(value);
        const layer =
            keyword === undefined ? uiBackgroundLayer(value) : undefined;
        const raster =
            layer?.image !== undefined && /^url\(/i.test(layer.image);
        // A layer placing no image sets its longhands too; a custom property
        // there may be its colour, which the colour lowering keeps.
        if (
            layer &&
            (raster ||
                (layer.image === undefined &&
                    layer.placed &&
                    !/\bvar\(/i.test(value)))
        ) {
            const longhands = [
                ...uiBackgroundLonghands(layer),
                ["background-color", layer.color ?? "transparent"],
            ] as const;
            if (raster && layer.clip !== "border-box")
                this.uiStyleRefusal(
                    site,
                    "background",
                    "box clipping currently applies to solid backgrounds",
                );
            for (const [name, longhand] of longhands)
                if (supportedUiImageBackground(name, longhand) === false)
                    this.uiStyleRefusal(
                        site,
                        "background",
                        `${name} ${longhand}: ${UiStyleLowering.UI_IMAGE_BACKGROUND_SURFACE}`,
                    );
            return [...longhands];
        }
        return [
            ...UI_BACKGROUND_RESETS.map(
                ([name, initial]) => [name, keyword ?? initial] as const,
            ),
            [
                "background-color",
                keyword ??
                    (/^none$/i.test(value.trim()) ? "transparent" : value),
            ],
        ];
    }

    private lowerUiTextShadow(value: string): string | undefined {
        // `none` removes an inherited shadow, as RmlUi's empty effect list does.
        if (value.trim().toLowerCase() === "none") return "none";
        const shadows = splitUiSelectorList(value);

        const length = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|rem)?`;
        const color = String.raw`(?:#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z][a-z0-9-]*)`;
        const pattern = new RegExp(
            String.raw`^(?:(${color})\s+)?(${length})\s+(${length})(?:\s+(${length}))?(?:\s+(${color}))?$`,
            "i",
        );
        const effects: string[] = [];
        for (const shadow of shadows) {
            const match = shadow.match(pattern);
            if (!match) return undefined;
            const shadowColor = match[1] ?? match[5] ?? "currentcolor";
            const offsetX = match[2]!;
            const offsetY = match[3]!;
            const blur = match[4];
            effects.push(
                blur && Number.parseFloat(blur) > 0
                    ? `glow(0px ${blur} ${offsetX} ${offsetY} ${shadowColor})`
                    : `shadow(${offsetX} ${offsetY} ${shadowColor})`,
            );
        }
        return effects.length > 0 ? effects.join(",") : undefined;
    }

    /**
     * Whether a CSS `contain` value is one RmlUi represents (patch 0075):
     * none, content, or layout, paint and style containment; size
     * containment is not.
     */
    private static admitsUiContain(value: string): boolean {
        const tokens = value.trim().toLowerCase().split(/\s+/);
        return tokens.length === 1 &&
            (tokens[0] === "none" || tokens[0] === "content")
            ? true
            : new Set(tokens).size === tokens.length &&
                  tokens.every((token) =>
                      ["layout", "paint", "style"].includes(token),
                  );
    }

    /** One property value in RmlUi's grammar, for declaration lists and style writes. */
    public lowerUiStyleValue(
        property: string,
        value: string,
        site?: ts.Node,
    ): string {
        if (UI_BORDER_LINE_PROPERTIES.includes(property))
            return rewrittenUiStyleValue(property, value);
        return property === "border-image" ||
            UI_BORDER_IMAGE_LONGHANDS.has(property)
            ? this.lowerUiBorderImage(property, value, site)
            : rewrittenUiStyleValue(property, value);
    }

    /** `border-image` or one of its longhands, its raster source packaged. */
    private lowerUiBorderImage(
        property: string,
        value: string,
        site?: ts.Node,
    ): string {
        const packaged = (source: string): string =>
            this.context.assetRegistry.registerAsset(
                documentAssetSource(this.context, source),
                "texture",
            ).output;
        let lowered: string | undefined;
        if (!/__BBLITE_UI_STYLE_\d+__/.test(value)) {
            if (property !== "border-image")
                lowered = renderUiBorderImageLonghand(
                    property,
                    value,
                    packaged,
                );
            else {
                const image = parseUiBorderImage(value);
                lowered =
                    image === undefined || image === "none"
                        ? image
                        : renderUiBorderImage(image, packaged(image.source));
            }
        }
        return (
            lowered ??
            this.uiStyleRefusal(
                site,
                property,
                "only a static raster URL with non-negative slices and widths, zero outset, stretch and no center fill is represented",
            )
        );
    }

    /** The placeholder a style template's run-time substitution takes, by its order. */
    public static uiStyleHole(this: void, index: number): string {
        return `__BBLITE_UI_STYLE_${index}__`;
    }

    /**
     * A style template (`cssText`) lowered with a run-time hole for each
     * substitution (`uiStyleHole` in `source`; `numeric` the holes holding
     * numbers): its fixed chunks and its holes, by substitution order, each
     * hole's text joined in at run time.
     */
    public lowerUiStyleTemplate(
        source: string,
        numeric: ReadonlySet<number>,
        site: ts.Node,
    ): (string | number)[] {
        const enclosing = this.numericStyleHoles;
        this.numericStyleHoles = numeric;
        let lowered: string;
        try {
            lowered = this.lowerUiAttributeLiteral("style", source, site);
        } finally {
            this.numericStyleHoles = enclosing;
        }
        return lowered
            .split(/(__BBLITE_UI_(?:STYLE|ASSET)_\d+__)/g)
            .filter(Boolean)
            .map((chunk) => {
                const hole = /^__BBLITE_UI_(?:STYLE|ASSET)_(\d+)__$/.exec(
                    chunk,
                );
                return hole ? Number(hole[1]) : chunk;
            });
    }

    public lowerUiAttributeLiteral(
        name: string,
        value: string,
        site?: ts.Node,
    ): string {
        if (name === "hidden" && value.toLowerCase() === "until-found") {
            this.context.fail(
                site ?? this.context.sourceFile,
                "UI hidden='until-found' requires find-in-page support.",
            );
        }
        if (name !== "style") return value;
        // Importance outranks order, so important declarations lower as a
        // group after the normal ones, each native declaration keeping the
        // mark (private PAL metadata excepted).
        const normal: string[] = [];
        const important: string[] = [];
        UiStyleLowering.forEachUiStyleDeclaration(value, (declaration) => {
            const marked = splitUiImportant(declaration);
            (marked.important ? important : normal).push(marked.value);
        });
        if (important.length > 0) {
            const marked: string[] = [];
            UiStyleLowering.forEachUiStyleDeclaration(
                this.lowerUiAttributeLiteral(
                    "style",
                    important.join(";"),
                    site,
                ),
                (declaration) => {
                    if (!declaration.trim()) return;
                    marked.push(
                        declaration.trim().startsWith("--bbl-")
                            ? declaration
                            : `${declaration} !important`,
                    );
                },
            );
            return [
                this.lowerUiAttributeLiteral("style", normal.join(";"), site),
                ...marked,
            ]
                .filter((declarations) => declarations.trim())
                .join(";");
        }
        const customDeclarations: string[] = [];
        const authoredDeclarations: string[] = [];
        UiStyleLowering.forEachUiStyleDeclaration(value, (declaration) => {
            const colon = declaration.indexOf(":");
            authoredDeclarations.push(
                colon >= 0 &&
                    isCustomStyleProperty(declaration.slice(0, colon).trim())
                    ? `\u0002${customDeclarations.push(declaration) - 1}\u0002`
                    : declaration,
            );
        });
        value = authoredDeclarations.join(";");
        for (const declaration of customDeclarations) {
            const colon = declaration.indexOf(":");
            const property = declaration.slice(0, colon).trim();
            const literal = declaration.slice(colon + 1).toLowerCase();
            this.refuseUnresolvableMath(property, literal, site);
        }
        const authoredDisplay = /(?:^|;)\s*display\s*:/i.test(value);
        this.auditUiStyleDeclarations(value, site);
        {
            const declarations: string[] = [];
            UiStyleLowering.forEachUiStyleDeclaration(value, (declaration) => {
                const colon = declaration.indexOf(":");
                const property = declaration
                    .slice(0, colon)
                    .trim()
                    .toLowerCase();
                if (colon >= 0 && INERT_UI_STYLE_PROPERTIES.has(property))
                    return;
                let lowered = declaration;
                if (colon >= 0 && property === "-webkit-appearance") {
                    lowered = `appearance:${declaration.slice(colon + 1)}`;
                } else if (
                    colon >= 0 &&
                    UI_LOWERED_STYLE_VALUES.has(property)
                ) {
                    lowered = `${property}:${this.lowerUiStyleValue(property, declaration.slice(colon + 1), site)}`;
                } else if (colon >= 0 && isUiLayoutProperty(property)) {
                    // A runtime hole keeps its marker's case.
                    lowered = `${property}:${declaration
                        .slice(colon + 1)
                        .trim()
                        .split(/(__BBLITE_UI_STYLE_\d+__)/)
                        .map((chunk, index) =>
                            index % 2 === 1 ? chunk : chunk.toLowerCase(),
                        )
                        .join("")}`;
                }
                declarations.push(
                    lowered.replaceAll(
                        ";",
                        UiStyleLowering.UI_MASKED_SEMICOLON,
                    ),
                );
            });
            value = declarations.join(";");
        }
        // From here every read and rewrite is declaration-scoped by
        // regex; masking nested semicolons and custom declarations makes those regexes
        // segment exactly where the audit's splitter did. The mask is
        // restored on the single return below.
        const clipsGradientToText =
            UiStyleLowering.GRADIENT_TEXT_CLIP_PATTERN.test(value);
        const gradientTextColors = clipsGradientToText
            ? (value
                  .match(UiStyleLowering.GRADIENT_TEXT_BACKGROUND_PATTERN)?.[1]
                  ?.match(/#[0-9a-f]{3,8}/gi) ?? [])
            : [];
        const gradientTextColor = gradientTextColors[0];
        const gradientTextBackgroundScale = clipsGradientToText
            ? value.match(
                  /\bbackground-size\s*:\s*([0-9]+(?:\.[0-9]*)?)%/i,
              )?.[1]
            : undefined;
        const gradientTextStroke = clipsGradientToText
            ? value.match(UiStyleLowering.GRADIENT_TEXT_STROKE_PATTERN)
            : undefined;
        const gradientTextShadow = clipsGradientToText
            ? value.match(UiStyleLowering.GRADIENT_TEXT_SHADOW_PATTERN)
            : undefined;
        const gradientFontEffects: string[] = [];
        if (gradientTextStroke) {
            gradientFontEffects.push(
                `outline(${gradientTextStroke[1]!} ${gradientTextStroke[2]!.trim()})`,
            );
        }
        if (gradientTextShadow) {
            gradientFontEffects.push(
                `shadow(${gradientTextShadow[1]!} ${gradientTextShadow[2]!} ${gradientTextShadow[3]!})`,
            );
        }
        const sourceValue = gradientTextColor
            ? value.replace(/\bbackground\s*:\s*linear-gradient\([^;]*;?/gi, "")
            : value;
        let lowered = expandCssFontShorthands(
            sourceValue.replace(
                /\bposition\s*:\s*fixed\b/gi,
                "position:absolute",
            ),
        )
            .replace(
                /\binset\s*:\s*([^;]+)\s*;?/gi,
                (_match, offsets: string) => {
                    const parts = offsets.trim().split(/\s+/);
                    const [top, right = top, bottom = top, left = right] =
                        parts;
                    return `top:${top};right:${right};bottom:${bottom};left:${left};`;
                },
            )
            .replace(
                /\bbackground\s*:\s*([^;]+)\s*;?/gi,
                (declaration: string, background: string) => {
                    if (!/(?:linear|radial|conic)-gradient\(/i.test(background))
                        return declaration;
                    const parts = uiGradientBackgroundParts(background);
                    if (parts === undefined)
                        return this.uiStyleRefusal(
                            site,
                            "background",
                            "gradient layers require supported positions, nonnegative length/percentage sizes and repeat, repeat-x, repeat-y or no-repeat",
                        );
                    // The layers are the background image the PAL's
                    // background cascade paints, as a longhand's are.
                    return `${UiStyleLowering.uiShorthandResetStyle("background")}background-color:${parts.color ?? "transparent"};background-image:${parts.decorators};`;
                },
            )
            // A browser background can combine a fallback colour with a
            // runtime-selected root-relative image. RmlUi exposes the image
            // through its decorator, while generation packages the closed
            // source image directory at the same logical paths.
            .replace(
                /\bbackground\s*:\s*([^;]*?)\s+url\(\s*["']?__BBLITE_UI_STYLE_(\d+)__["']?\s*\)\s+center\s*\/\s*cover\s*;?/gi,
                (_match, color, index) =>
                    `background-color:${String(color).trim()};` +
                    `decorator:image("__BBLITE_UI_ASSET_${String(index)}__" cover);`,
            )
            .replace(/\bbackground\s*:([^;]*)/gi, (_match, value: string) =>
                this.uiBackgroundShorthand(value, site)
                    .map(([name, longhand]) => `${name}:${longhand}`)
                    .join(";"),
            )
            .replace(
                /(?:-webkit-)?backdrop-filter\s*:\s*([^;]+)\s*;?/gi,
                (_match, filter) =>
                    UiStyleLowering.supportedBackdropFilter(String(filter))
                        ? `backdrop-filter:${String(filter).trim()};`
                        : "",
            )
            .replace(
                /\boutline-offset\s*:\s*([^;]+)\s*;?/gi,
                "--bbl-outline-offset:$1;",
            )
            .replace(/\boutline\s*:\s*([^;]+)\s*;?/gi, "--bbl-outline:$1;")
            .replace(/\bmix-blend-mode\s*:[^;]*;?/gi, "")
            .replace(
                /\bborder\s*:/gi,
                `${UiStyleLowering.uiShorthandResetStyle("border")}border:`,
            )
            .replace(/\bbackground-size\s*:[^;]*;?/gi, (declaration) =>
                clipsGradientToText ? "" : declaration,
            )
            .replace(
                /(^|;)\s*(?:-webkit-)?background-clip\s*:\s*text\s*(?=;|$)/gi,
                "$1",
            )
            .replace(/-webkit-text-stroke\s*:[^;]*;?/gi, "")
            .replace(/(^|;)\s*filter\s*:[^;]*/gi, (declaration, separator) =>
                clipsGradientToText
                    ? String(separator)
                    : declaration
                          .replace(/filter\s*:/i, "filter:")
                          .replace(/[a-z-]+(?=\()/gi, (name: string) =>
                              name.toLowerCase(),
                          ),
            )
            .replace(/(^|;)\s*word-wrap\s*:/gi, "$1overflow-wrap:")
            .replace(/\btext-shadow\s*:\s*([^;]+)\s*;?/gi, (_match, shadow) => {
                const effect = this.lowerUiTextShadow(String(shadow));
                if (effect === undefined) {
                    this.uiStyleRefusal(
                        site,
                        "text-shadow",
                        `the shadow list '${String(shadow).trim()}' is ` +
                            "outside the reviewed '[color] x y [blur] " +
                            "[color]' form",
                    );
                }
                return `font-effect:${effect};`;
            })
            .replace(
                /(^|;)\s*color\s*:\s*transparent\s*(?=;|$)/gi,
                (declaration, separator: string) =>
                    gradientTextColor
                        ? `${separator}color:${gradientTextColor}`
                        : declaration,
            );

        if (gradientTextColors.length > 1) {
            // RmlUi has no background-clip:text. Preserve the declarative
            // intent as private PAL metadata so native UI can materialize a
            // per-glyph gradient at the element's background position.
            lowered +=
                `;--bbl-text-gradient:${gradientTextColors.join("|")};` +
                `--bbl-text-gradient-scale:${gradientTextBackgroundScale ?? "100"}%;`;
            if (gradientFontEffects.length > 0) {
                lowered += `font-effect:${gradientFontEffects.join(",")};`;
            }
        }

        if (/\bposition\s*:\s*absolute\b/i.test(lowered)) {
            const hasWidth = /(?:^|;)\s*width\s*:/i.test(lowered);
            const minimum = lowered
                .match(/(?:^|;)\s*min-width\s*:\s*([^;]+)/i)?.[1]
                ?.trim();
            if (!hasWidth && minimum) {
                // RmlUi cannot complete CSS shrink-to-fit when percentage-
                // width inline children contribute to an absolute block's
                // max-content size. Start from the authored minimum and leave
                // generic measurement metadata for the retained PAL pass.
                lowered += `;--bbl-intrinsic-min-width:${minimum};`;
            } else if (
                !hasWidth &&
                !minimum &&
                !/\bdisplay\s*:/i.test(lowered) &&
                /\bleft\s*:/i.test(lowered) !== /\bright\s*:/i.test(lowered)
            ) {
                lowered += ";--bbl-absolute-inline:1;";
            }
        }
        if (
            /\bdisplay\s*:\s*(?:inline-)?flex\b/i.test(lowered) &&
            /\balign-items\s*:\s*center\b/i.test(lowered) &&
            /\bjustify-content\s*:\s*center\b/i.test(lowered) &&
            !/\bline-height\s*:/i.test(lowered)
        ) {
            const height = lowered.match(
                /(?:^|;)\s*height\s*:\s*([0-9]+(?:\.[0-9]*)?px)/i,
            )?.[1];
            if (height) {
                if (/\bdisplay\s*:\s*inline-flex\b/i.test(lowered)) {
                    // RmlUi does not synthesize the browser's anonymous flex
                    // item for direct text. An inline centred badge needs no
                    // flex distribution beyond that text, so an inline block
                    // with the equivalent line box preserves its layout.
                    lowered = lowered.replace(
                        /\bdisplay\s*:\s*inline-flex\b/gi,
                        "display:inline-block",
                    );
                }
                // RmlUi does not construct an anonymous flex item for a
                // direct text node. A centred fixed-height browser button
                // therefore needs the equivalent line box explicitly.
                lowered += `;line-height:${height};text-align:center;`;
            }
        }
        if (authoredDisplay) lowered += ";--bbl-authored-display:1;";
        const nativeDeclarations: string[] = [];
        UiStyleLowering.forEachUiStyleDeclaration(lowered, (declaration) => {
            const colon = declaration.indexOf(":");
            if (colon < 0) {
                nativeDeclarations.push(declaration);
                return;
            }
            const property = declaration.slice(0, colon).trim().toLowerCase();
            let literal = declaration.slice(colon + 1).trim();
            let nativeProperty = nativeUiImageProperty(property);
            if (property === "background-image") {
                const source = uiBackgroundImageSource(literal);
                if (source !== undefined) {
                    const { output } = this.context.assetRegistry.registerAsset(
                        documentAssetSource(this.context, source),
                        "texture",
                    );
                    // LunaSVG rasterizes an SVG image for its decorator.
                    if (/\.svg$/i.test(output))
                        this.context.reachFeature("ui:inline-svg", site);
                    literal = JSON.stringify(output);
                }
            } else if (property === "clip") {
                nativeProperty = "bbl-zero-clip";
                literal = literal.toLowerCase() === "auto" ? "0" : "1";
            } else if (
                property === "scale" &&
                literal.toLowerCase() === "none"
            ) {
                literal = "1";
            } else if (property === "transition") {
                literal = literal.replace(/\btransform\b/g, "bbl-transform");
            } else if (
                property === "transform-origin" &&
                /(?:calc|min|max|clamp)\(/i.test(literal) &&
                literal.includes("%")
            ) {
                nativeProperty = "--bbl-transform-origin";
            } else if (property === "--bbl-outline") {
                literal = UI_ZERO_LENGTH.test(literal.trim())
                    ? "none"
                    : literal.replace(
                          /^(.+)\s+(solid|dashed)\s+(\d+(?:\.\d+)?px)$/,
                          "$3 $2 $1",
                      );
            }
            nativeDeclarations.push(`${nativeProperty}:${literal}`);
        });
        lowered = nativeDeclarations.join(";");
        // eslint-disable-next-line no-control-regex -- Private delimiters protect retained CSS declarations.
        const customPattern = /\u0002(\d+)\u0002/g;
        return lowered
            .replaceAll(UiStyleLowering.UI_MASKED_SEMICOLON, ";")
            .replace(
                customPattern,
                (_match, index: string) => customDeclarations[Number(index)]!,
            );
    }

    /**
     * `@keyframes` blocks are not sheet rules: their interior percentage
     * blocks lower apart (`ui_set_style_keyframes`), never through the rule
     * parser.
     */
    private static splitUiKeyframesBlocks(source: string): {
        rules: string;
        keyframes: string;
    } {
        let rules = "";
        let keyframes = "";
        let cursor = 0;
        let depth = 0;
        for (const index of uiCssSyntaxIndices(source)) {
            if (index < cursor) continue;
            if (
                depth === 0 &&
                source[index] === "@" &&
                /^@keyframes\b/i.test(source.slice(index))
            ) {
                const opening = findUiCssSyntax(source, "{", index);
                if (opening === undefined) break;
                const end = uiCssBlockEnd(source, opening);
                if (end === undefined) break;
                rules += source.slice(cursor, index);
                keyframes += source.slice(index, end);
                cursor = end;
            } else if (source[index] === "{") depth++;
            else if (source[index] === "}") depth--;
        }
        return { rules: rules + source.slice(cursor), keyframes };
    }

    /**
     * Parse the bounded author-sheet surface into typed retained rules. RmlUi
     * receives only selectors this parser names, so its selector engine
     * evaluates hover and max-width state without making arbitrary browser CSS
     * part of the generated runtime.
     */
    private static uiStyleContainsBlock(source: string): boolean {
        for (const index of uiCssSyntaxIndices(source))
            if (source[index] === "{" || source[index] === "}") return true;
        return false;
    }

    private validateUiPartStyle(
        style: string,
        part: UiGeneratedPart | "range",
        site?: ts.Node,
    ): void {
        UiStyleLowering.forEachUiStyleDeclaration(style, (declaration) => {
            if (!declaration.trim()) return;
            const property = declaration
                .slice(0, declaration.indexOf(":"))
                .trim();
            if (
                part === "placeholder" &&
                property !== "color" &&
                property !== "opacity"
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "placeholder styles currently represent color and opacity",
                );
            if (
                property.startsWith("--bbl-") &&
                property !== "--bbl-authored-display" &&
                // A generated box is an element the retained pass sizes
                // as it sizes an authored one.
                !(
                    property === "--bbl-absolute-inline" &&
                    (part === "before" || part === "after")
                )
            )
                this.uiStyleRefusal(
                    site,
                    property,
                    "this layout or decoration adaptation requires an authored retained element",
                );
        });
    }

    private lowerUiRuleDeclarations(
        source: string,
        site?: ts.Node,
    ): { style: string; content?: UiGeneratedContent } {
        let content: UiGeneratedContent | undefined;
        const declarations: string[] = [];
        UiStyleLowering.forEachUiStyleDeclaration(source, (declaration) => {
            const colon = declaration.indexOf(":");
            if (
                colon < 0 ||
                declaration.slice(0, colon).trim().toLowerCase() !== "content"
            ) {
                declarations.push(declaration);
                return;
            }
            content = parseUiGeneratedContent(declaration.slice(colon + 1));
            if (!content)
                this.uiStyleRefusal(
                    site,
                    "content",
                    "only none/normal and lists of CSS strings or attr(name) are represented",
                );
        });
        return {
            style: this.lowerUiAttributeLiteral(
                "style",
                content ? declarations.join(";") : source,
                site,
            ),
            ...(content ? { content } : {}),
        };
    }

    /**
     * The statements that replace a retained `<style>` element's rules and
     * keyframes with those of `sheet`.
     */
    public uiStyleSheetRuleStatements(
        engine: string,
        styleElement: string,
        sheet: string,
        site?: ts.Node,
        ownerId?: number,
        origin?: RefusalSite,
    ): string[] {
        return this.uiStyleSheetCpp(
            engine,
            styleElement,
            this.lowerUiStyleSheet(sheet, site, ownerId, origin),
        );
    }

    /** The statements that replace `styleElement`'s rules and keyframes with a lowered sheet's. */
    public uiStyleSheetCpp(
        engine: string,
        styleElement: string,
        { rules, keyframes }: LoweredUiStyleSheet,
    ): string[] {
        const statements = [
            `bbl::ui_clear_style_rules(${engine}, ${styleElement});`,
        ];
        if (keyframes)
            statements.push(
                `bbl::ui_set_style_keyframes(${engine}, ${styleElement}, ${this.context.cppString(keyframes)});`,
            );
        for (const rule of rules) {
            statements.push(
                (rule.kind === "class" || rule.kind === "id") &&
                    !uiStyleRuleNeedsRuntimeMatch(rule) &&
                    !rule.scrollbar &&
                    !rule.range &&
                    !rule.pseudo &&
                    !uiStyleRuleHasConditions(rule)
                    ? `bbl::ui_add_${rule.kind}_style(${engine}, ` +
                          `${styleElement}, ` +
                          `${this.context.cppString(rule.primary)}, ` +
                          `${this.context.cppString(rule.style)});`
                    : `bbl::ui_add_style_rule(${engine}, ${styleElement}, ${this.uiStyleRuleCpp(rule)});`,
            );
        }
        return statements;
    }

    /**
     * One keyframe's declarations, lowered as a rule's, each a property RmlUi
     * keys: its animations interpolate numbers, lengths, colours, transforms,
     * decorators, filters and box shadows and swap keywords (ElementAnimation), never the
     * strings and lists below or the PAL's private declarations.
     */
    private lowerUiKeyframeDeclarations(
        declarations: string,
        site?: ts.Node,
    ): string {
        const { style, content } = this.lowerUiRuleDeclarations(
            declarations,
            site,
        );
        if (content) this.uiKeyframeRefusal(site, "content");
        UiStyleLowering.forEachUiStyleDeclaration(style, (declaration) => {
            const colon = declaration.indexOf(":");
            if (colon < 0) return;
            const property = declaration.slice(0, colon).trim().toLowerCase();
            if (
                property.startsWith("--") ||
                UiStyleLowering.UI_UNKEYED_PROPERTIES.has(property)
            )
                this.uiKeyframeRefusal(site, property);
        });
        return style.trim();
    }

    private uiKeyframeRefusal(
        site: ts.Node | undefined,
        property: string,
    ): never {
        return this.uiStyleRefusal(
            site,
            property,
            `a keyframe's '${property}' is not keyed: RmlUi animations interpolate numbers, lengths, colours, transforms, decorators, filters and box shadows and swap keywords`,
        );
    }

    /** RmlUi string and list values its animations do not key. */
    private static readonly UI_UNKEYED_PROPERTIES = new Set<string>([
        "bbl-background-image",
        "bbl-background-size",
        "bbl-background-repeat",
        "bbl-background-origin",
        "bbl-background-attachment",
        "font",
        "font-family",
        "font-effect",
        "cursor",
        "aspect-ratio",
        "border-image",
        ...UI_BORDER_IMAGE_LONGHANDS,
        "grid-area",
        "grid-column",
        "grid-row",
        "grid-template-areas",
        "grid-template-columns",
        "grid-template-rows",
        "grid-auto-columns",
        "grid-auto-rows",
        "grid-auto-flow",
    ]);

    /** A `<style>` element's sheet lowered: its rules and keyframes, refused where unrepresented. */
    public lowerUiStyleSheet(
        value: string,
        site?: ts.Node,
        ownerId?: number,
        origin?: RefusalSite,
    ): LoweredUiStyleSheet {
        const rules: LoweredUiStyleRule[] = [];
        // A host file's sheet: refusals point at the line of the rule being
        // lowered, found in the sheet as written.
        const at = origin && { ...origin };
        let searched = 0;
        const enter = (header: string): void => {
            if (!at || !origin) return;
            // The header as written, followed by its block's brace.
            let offset = value.indexOf(header, searched);
            while (
                offset >= 0 &&
                !/^\s*\{/.test(value.slice(offset + header.length))
            )
                offset = value.indexOf(header, offset + 1);
            if (offset < 0) return;
            searched = offset + header.length;
            at.line =
                origin.line + value.slice(0, offset).split("\n").length - 1;
        };
        const refuseSelector = (selector: string): never => {
            const message =
                `Retained stylesheet selector '${selector}' is not ` +
                "lowered: retained sheets accept tag/id/class compounds, attribute presence/equality, " +
                "descendant/child/sibling chains and hover/active/focus/focus-visible/disabled/checked states, " +
                "scrollbar and range thumb/track pseudo-elements, " +
                "'@media' conjunctions of (min-width|max-width|min-height|max-height:Npx), (orientation:portrait|landscape), (prefers-reduced-motion:reduce|no-preference), (hover:hover|none) and (pointer:none|coarse|fine), '@container (max-width:Npx)', and '@keyframes' blocks.";
            if (site) this.context.fail(site, message);
            this.context.failAtFile(message);
        };
        const { rules: source, keyframes } =
            UiStyleLowering.splitUiKeyframesBlocks(stripUiCssComments(value));
        // Keyframe declarations lower as the rules' do.
        let loweredKeyframes = "";
        const lowerKeyframes = (): void => {
            for (let cursor = 0; cursor < keyframes.length;) {
                const opening = findUiCssSyntax(keyframes, "{", cursor);
                const end =
                    opening === undefined
                        ? undefined
                        : uiCssBlockEnd(keyframes, opening);
                if (opening === undefined || end === undefined) break;
                const header = keyframes.slice(cursor, opening).trim();
                enter(header);
                const body = keyframes.slice(opening + 1, end - 1);
                let blocks = "";
                for (let inner = 0; inner < body.length;) {
                    const start = findUiCssSyntax(body, "{", inner);
                    const close =
                        start === undefined
                            ? undefined
                            : uiCssBlockEnd(body, start);
                    if (start === undefined || close === undefined) break;
                    blocks += `${body.slice(inner, start).trim()}{${this.lowerUiKeyframeDeclarations(body.slice(start + 1, close - 1), site)}}`;
                    inner = close;
                }
                loweredKeyframes += `${header}{${blocks}}\n`;
                cursor = end;
            }
            searched = 0;
        };

        const parseBlocks = (
            text: string,
            inherited: UiRuleConditions = {},
        ): void => {
            let cursor = 0;
            while (cursor < text.length) {
                while (cursor < text.length && /[\s;]/.test(text[cursor]!)) {
                    cursor++;
                }
                if (cursor >= text.length) break;
                const opening =
                    findUiCssSyntax(text, "{", cursor) ??
                    refuseSelector(text.slice(cursor).trim());
                const header = text.slice(cursor, opening).trim();
                enter(header);
                const end =
                    uiCssBlockEnd(text, opening) ?? refuseSelector(header);
                const body = text.slice(opening + 1, end - 1);
                cursor = end;

                if (/^@media\b/i.test(header)) {
                    const { containerMaxWidth, ...media } = inherited;
                    if (Object.keys(media).length) refuseSelector(header);
                    parseBlocks(body, {
                        ...(parseUiMediaQuery(header) ??
                            refuseSelector(header)),
                        ...(containerMaxWidth !== undefined
                            ? { containerMaxWidth }
                            : {}),
                    });
                    continue;
                }
                if (/^@container\b/i.test(header)) {
                    const query =
                        /^@container\s*\(\s*max-width\s*:\s*([0-9]+(?:\.[0-9]*)?)px\s*\)$/i.exec(
                            header,
                        );
                    const width = Number(query?.[1]);
                    if (
                        !query ||
                        !Number.isFinite(width) ||
                        width < 0 ||
                        width > 3.4028234663852886e38
                    )
                        refuseSelector(header);
                    parseBlocks(body, {
                        ...inherited,
                        containerMaxWidth: Math.min(
                            inherited.containerMaxWidth ?? Infinity,
                            width,
                        ),
                    });
                    continue;
                }
                if (/^@property\b/i.test(header)) {
                    const propMatch = /^@property\s+(--[A-Za-z0-9_-]+)$/i.exec(
                        header,
                    );
                    if (
                        !propMatch ||
                        UiStyleLowering.uiStyleContainsBlock(body)
                    )
                        refuseSelector(header);
                    let initialValue: string | undefined;
                    UiStyleLowering.forEachUiStyleDeclaration(
                        body,
                        (declaration) => {
                            const trimmed = declaration.trim();
                            if (!trimmed) return;
                            const colon = trimmed.indexOf(":");
                            if (colon < 0) refuseSelector(header);
                            const desc = trimmed
                                .slice(0, colon)
                                .trim()
                                .toLowerCase();
                            const val = trimmed.slice(colon + 1).trim();
                            if (desc === "initial-value") initialValue = val;
                            else if (desc !== "syntax" && desc !== "inherits")
                                refuseSelector(header);
                        },
                    );
                    if (initialValue) {
                        const rootSeq =
                            parseUiSelectorSequence(":where(:root)");
                        if (rootSeq)
                            rules.push({
                                kind: "sequence",
                                primary: ":where(:root)",
                                sequence: rootSeq,
                                hover: false,
                                style: `${propMatch![1]!}: ${initialValue};`,
                                selector: ":where(:root)",
                                ...inherited,
                                ...(site ? { site } : {}),
                            });
                    }
                    continue;
                }
                if (header.startsWith("@")) refuseSelector(header);
                if (UiStyleLowering.uiStyleContainsBlock(body)) {
                    refuseSelector(header);
                }

                // Chromium, our control reference, discards an entire selector
                // list containing these Gecko-only pseudo-elements. Do this before
                // declaration admission: those declarations never enter its cascade.
                const selectors = splitUiSelectorList(header);
                if (
                    selectors.some((selector) => {
                        const foreign =
                            /^(.*?)::-moz-range-(?:thumb|track|progress)(?::(?:hover|active))?$/.exec(
                                selector,
                            );
                        return (
                            foreign &&
                            parseUiSelectorSequence(foreign[1] || "*")
                        );
                    })
                )
                    continue;
                const sourceStyle = body.trim();
                for (const selector of selectors) {
                    if (
                        parseUiSelectorSequence(
                            selector.replace(
                                /::(?:before|after|placeholder)$/,
                                "",
                            ),
                        )
                            ?.at(-1)
                            ?.tests.some(
                                (test) =>
                                    test.kind === "tag" &&
                                    (test.name === "path" ||
                                        test.name === "rect"),
                            )
                    ) {
                        const message =
                            `Retained stylesheet selector '${selector}' cannot ` +
                            "target SVG path/rect nodes: LunaSVG receives the " +
                            "validated SVG contents as image data, not RmlUi elements.";
                        if (site) this.context.fail(site, message);
                        this.context.failAtFile(message);
                    }
                }
                const { style, content } = this.lowerUiRuleDeclarations(
                    sourceStyle,
                    site,
                );
                for (const selector of selectors) {
                    const parsed =
                        UiStyleLowering.parseUiSelector(selector, style) ??
                        refuseSelector(selector);
                    const rule = { ...parsed, ...inherited };
                    if (
                        content &&
                        rule.pseudo !== "before" &&
                        rule.pseudo !== "after"
                    )
                        this.uiStyleRefusal(
                            site,
                            "content",
                            "text content lists require a before/after pseudo-element",
                        );
                    if (rule.pseudo)
                        this.validateUiPartStyle(style, rule.pseudo, site);
                    if (rule.range)
                        this.validateUiPartStyle(style, "range", site);
                    if (content) rule.content = content;
                    if (site) rule.site = site;
                    if (ownerId !== undefined) rule.ownerId = ownerId;
                    if (
                        !rule.scrollbar &&
                        !rule.range &&
                        (rule.kind === "class-descendant-tag" ||
                            rule.kind === "id-descendant-class")
                    ) {
                        this.uiScopedSheetSelectors.add(selector);
                    }
                    if (!style && !content) continue;
                    rules.push(rule);
                }
            }
        };
        const lower = (): void => {
            lowerKeyframes();
            parseBlocks(source);
        };
        if (at) this.context.attributeRefusalsTo(at, lower);
        else lower();
        return { rules, keyframes: loweredKeyframes };
    }

    /**
     * The bounded stylesheet selector grammar, one pattern per kind in the
     * order they are tried; the first match builds the rule and no match is
     * the caller's refusal.
     */
    private static parseUiSelector(
        selector: string,
        style: string,
    ): LoweredUiStyleRule | undefined {
        const generated = /^(.*)::(before|after|placeholder)$/s.exec(selector);
        if (generated) {
            const origin = generated[1]!;
            const sequence = parseUiSelectorSequence(
                !origin || /[\s>+~]$/.test(origin) ? origin + "*" : origin,
            );
            if (!sequence) return undefined;
            return {
                kind: "sequence",
                primary: uiSelectorSequenceCss(sequence),
                sequence,
                hover: false,
                style,
                pseudo:
                    generated[2] === "before"
                        ? "before"
                        : generated[2] === "after"
                          ? "after"
                          : "placeholder",
                selector,
            };
        }
        const range =
            /^(.*?)::-webkit-slider-(thumb|runnable-track)(?::(hover|active))?$/.exec(
                selector,
            );
        if (range) {
            const origin = range[1]!;
            const sequence = parseUiSelectorSequence(
                !origin || /[\s>+~]$/.test(origin) ? origin + "*" : origin,
            );
            if (!sequence) return undefined;
            return {
                kind: "sequence",
                primary: uiSelectorSequenceCss(sequence),
                sequence,
                style,
                selector,
                range: range[2] === "thumb" ? "thumb" : "track",
                hover: range[3] === "hover",
                active: range[3] === "active",
            };
        }
        const scrollbar = selector.match(
            /^(.*?)::-webkit-scrollbar(?:-(thumb|track|button|corner))?(:hover)?$/,
        );
        if (scrollbar) {
            const owner = UiStyleLowering.parseUiSelector(scrollbar[1]!, style);
            const part = scrollbar[2] ?? "scrollbar";
            if (
                !owner ||
                owner.pseudo ||
                owner.range ||
                owner.scrollbar ||
                uiStyleInteractionStateCount(owner) > 0 ||
                !isUiScrollbarPart(part)
            )
                return undefined;
            return {
                ...owner,
                scrollbar: part,
                hover: scrollbar[3] !== undefined,
                selector,
            };
        }
        const state = /:(hover|active|focus-visible)$/i.exec(selector);
        if (
            state &&
            selector.length > state[0].length &&
            !/[\s>+~]$/.test(selector.slice(0, -state[0].length))
        ) {
            const owner = UiStyleLowering.parseUiSelector(
                selector.slice(0, -state[0].length),
                style,
            );
            const property =
                state[1]!.toLowerCase() === "focus-visible"
                    ? "focusVisible"
                    : state[1]!.toLowerCase() === "active"
                      ? "active"
                      : "hover";
            if (
                !owner ||
                owner[property] ||
                owner.scrollbar ||
                owner.range ||
                owner.pseudo
            )
                return undefined;
            return { ...owner, [property]: true, selector };
        }
        const identifier = "[A-Za-z_][A-Za-z0-9_-]*";
        const tag = "[a-z][a-z0-9-]*";
        const forms: readonly (readonly [
            RegExp,
            (match: RegExpMatchArray) => LoweredUiStyleRule,
        ])[] = [
            [
                new RegExp(
                    `^(${tag})\\s*>\\s*\\.(${identifier})(?:\\.(${identifier}))?$`,
                    "i",
                ),
                (match) => ({
                    kind: "tag-child-class",
                    tag: match[1]!.toLowerCase(),
                    primary: match[2]!,
                    ...(match[3] ? { secondary: match[3] } : {}),
                    hover: false,
                    style,
                    selector,
                }),
            ],
            [
                new RegExp(`^#(${identifier})\\s+\\.(${identifier})$`),
                (match) => ({
                    kind: "id-descendant-class",
                    primary: match[1]!,
                    secondary: match[2]!,
                    hover: false,
                    style,
                    selector,
                }),
            ],
            [
                new RegExp(`^\\.(${identifier})\\s+(${tag})$`, "i"),
                (match) => ({
                    kind: "class-descendant-tag",
                    primary: match[1]!,
                    tag: match[2]!.toLowerCase(),
                    hover: false,
                    style,
                    selector,
                }),
            ],
            [
                new RegExp(`^\\.(${identifier})\\.(${identifier})$`),
                (match) => ({
                    kind: "compound-class",
                    primary: match[1]!,
                    secondary: match[2]!,
                    hover: false,
                    style,
                    selector,
                }),
            ],
            [
                new RegExp(`^(${tag})\\.(${identifier})$`, "i"),
                (match) => ({
                    kind: "tag-class",
                    primary: match[2]!,
                    tag: match[1]!.toLowerCase(),
                    hover: false,
                    style,
                    selector,
                }),
            ],
            [
                new RegExp(`^([.#])(${identifier})$`),
                (match) => ({
                    kind: match[1] === "#" ? "id" : "class",
                    primary: match[2]!,
                    hover: false,
                    style,
                    selector,
                }),
            ],
        ];
        for (const [pattern, build] of forms) {
            const match = selector.match(pattern);
            if (match) return build(match);
        }
        const sequence = parseUiSelectorSequence(selector);
        return sequence
            ? {
                  kind: "sequence",
                  primary: uiSelectorSequenceCss(sequence),
                  sequence,
                  hover: false,
                  style,
                  selector,
              }
            : undefined;
    }
}
