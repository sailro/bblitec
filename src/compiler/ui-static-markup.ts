/**
 * Static markup an element's `innerHTML` receives, lowered to the RML its
 * retained element holds (`bbl::ui_set_inner_rml`), as both pipelines
 * lower it: the browser's tree for the markup, its tags and attributes
 * bounded to the retained subset, each element numbered (`data-bbl-node`)
 * so a query of the markup finds it (`bbl::ui_query_markup`).
 */
import type { Feature } from "./types.js";
import { EmissionMap, EmissionSet } from "./emission-transaction.js";
import {
    parseHtmlFragment,
    type HtmlFragmentNode,
} from "../host-page-parser.js";
import {
    supportedUiSvgKeyword,
    supportedUiSvgPaint,
} from "../ui-svg-presentation.js";
import { isUiMetadataAttribute } from "./ui-authored-markup.js";

/** The spelling that opens a runtime value's placeholder in a markup source. */
export const UI_MARKUP_HOLE_PREFIX = "__BBLITE_UI_MARKUP_";

/** Any placeholder in a markup source. */
export const UI_MARKUP_HOLE_PATTERN = `${UI_MARKUP_HOLE_PREFIX}\\d+__`;

/** The placeholder a runtime value takes in a markup source, by its order. */
export function uiMarkupHole(index: number): string {
    return `${UI_MARKUP_HOLE_PREFIX}${index}__`;
}

/** A markup text's fixed chunks and placeholder orders, in order. */
export function uiMarkupChunks(text: string): (string | number)[] {
    return text
        .split(new RegExp(`(${UI_MARKUP_HOLE_PATTERN})`))
        .filter(Boolean)
        .map((chunk) => uiMarkupHoleIndex(chunk) ?? chunk);
}

/** The order of the runtime value whose placeholder `text` is as a whole. */
export function uiMarkupHoleIndex(text: string): number | undefined {
    const hole = new RegExp(`^${UI_MARKUP_HOLE_PREFIX}(\\d+)__$`).exec(text);
    return hole ? Number(hole[1]) : undefined;
}

/** One element of lowered markup: its number, tag, classes and attributes. */
export interface UiStaticMarkupNode {
    id: number;
    tag: string;
    classes: ReadonlySet<string>;
    attributes: ReadonlyMap<string, string>;
    children: UiStaticMarkupNode[];
}

/** A lowered element as a query of its markup names it. */
export type UiMarkupElement = Pick<UiStaticMarkupNode, "id" | "tag">;

/** What a markup lowering takes from its pipeline. */
export interface UiStaticMarkupContext {
    /** The number of the markup's first element. */
    readonly firstId: number;
    /** Refuses the markup (`message` follows "Native UI innerHTML "). */
    fail(message: string): never;
    registerImageSource(source: string): void;
    /** An attribute's value as the retained element holds it (`lowerUiAttributeLiteral`). */
    lowerUiAttributeLiteral(name: string, value: string): string;
    reachFeature(feature: Feature): void;
    /** Where given, admits a runtime operand as a whole img `src` and collects its hole index; elsewhere attribute values are static. */
    readonly imageSources?: Set<number>;
}

/** Static markup lowered: its RML, its elements' tree, and the number after its last element. */
export interface UiStaticMarkup {
    readonly rml: string;
    readonly roots: readonly UiStaticMarkupNode[];
    readonly nextId: number;
}

/** Lowers `value`, markup an `innerHTML` store writes (`UiStaticMarkup`). */
export function lowerUiStaticMarkup(
    value: string,
    context: UiStaticMarkupContext,
): UiStaticMarkup {
    const fail = (message: string): never => context.fail(message);
    const imageSources = context.imageSources;
    const roots: UiStaticMarkupNode[] = [];
    let nextMarkupNodeId = context.firstId;
    interface SvgPaint {
        usesCurrentColor: boolean;
        usesLiteralPaint: boolean;
        fill: string;
        stroke: string;
    }
    const escapeAttribute = (text: string): string =>
        text
            .replaceAll("&", "&amp;")
            .replaceAll('"', "&quot;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;");
    const escapeText = (text: string): string =>
        text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
    const pathData =
        /^(?:(?:[MmLlHhVvCcSsQqTtAaZz])|(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|[\s,])*$/;
    const svgAttributeSchemas: Record<
        "svg" | "path" | "rect" | "image",
        {
            allowed: ReadonlySet<string>;
            numeric: ReadonlySet<string>;
        }
    > = {
        svg: {
            allowed: new EmissionSet([
                "viewbox",
                "fill",
                "stroke",
                "stroke-width",
                "stroke-linecap",
                "stroke-linejoin",
                "width",
                "height",
                "xmlns",
                "preserveaspectratio",
            ]),
            numeric: new EmissionSet(["width", "height", "stroke-width"]),
        },
        path: {
            allowed: new EmissionSet([
                "d",
                "fill",
                "stroke",
                "stroke-width",
                "stroke-linecap",
                "stroke-linejoin",
            ]),
            numeric: new EmissionSet(["stroke-width"]),
        },
        rect: {
            allowed: new EmissionSet([
                "x",
                "y",
                "width",
                "height",
                "rx",
                "ry",
                "fill",
                "stroke",
                "stroke-width",
            ]),
            numeric: new EmissionSet([
                "x",
                "y",
                "width",
                "height",
                "rx",
                "ry",
                "stroke-width",
            ]),
        },
        // A packaged raster drawn at its viewport rectangle; the PAL
        // inlines it for RmlUi's SVG plugin.
        image: {
            allowed: new EmissionSet([
                "href",
                "x",
                "y",
                "width",
                "height",
                "preserveaspectratio",
            ]),
            numeric: new EmissionSet(["x", "y", "width", "height"]),
        },
    };
    const markupHole = new RegExp(UI_MARKUP_HOLE_PATTERN, "i");
    // The browser's tree for the markup; a runtime operand stands in it as
    // a text placeholder, which may sit only where text does.
    const lowerNodes = (
        nodes: readonly HtmlFragmentNode[],
        parent: UiStaticMarkupNode | undefined,
        svgPaint: SvgPaint | undefined,
    ): string =>
        nodes.map((node) => lowerNode(node, parent, svgPaint)).join("");
    const lowerNode = (
        node: HtmlFragmentNode,
        parent: UiStaticMarkupNode | undefined,
        insideSvgPaint: SvgPaint | undefined,
    ): string => {
        const insideSvg = insideSvgPaint !== undefined;
        if ("comment" in node) {
            // Keep the source so comment-only markup still refuses DOM
            // traversal: the retained tree has no comment-node records.
            return `<!--${escapeAttribute(node.comment)}-->`;
        }
        if (node.tag === undefined) {
            if (insideSvg && node.text.trim().length > 0)
                fail("does not support text inside <svg>.");
            if (new RegExp(`</?${UI_MARKUP_HOLE_PATTERN}`).test(node.text))
                fail("requires a static tag name.");
            return escapeText(node.text);
        }
        const tag = node.tag.toLowerCase();
        // Controls own state only as retained elements (`emitUiAuthoredMarkup`).
        if (
            !insideSvg &&
            ["input", "select", "option", "textarea"].includes(tag)
        )
            fail(
                `form control <${tag}> requires static markup assigned to innerHTML.`,
            );
        const svgPaint: SvgPaint | undefined =
            tag === "svg"
                ? {
                      usesCurrentColor: false,
                      usesLiteralPaint: false,
                      fill: "black",
                      stroke: "none",
                  }
                : insideSvgPaint;
        if (
            (!insideSvg &&
                !/^(?:div|span|h1|h2|p|button|b|strong|a|label|img|svg)$/.test(
                    tag,
                )) ||
            (insideSvg && !/^(?:path|rect|image)$/.test(tag))
        ) {
            fail(`tag '<${tag}>' is outside the bounded HTML/SVG subset.`);
        }
        const attributes = Object.entries(node.attributes ?? {}).map(
            ([name, attributeValue]) => ({ name, value: attributeValue }),
        );
        const classes = new EmissionSet<string>();
        const attributeNames = new EmissionSet<string>();
        const loweredAttributes: Array<{ name: string; value: string }> = [];
        const validateSharedSvgAttribute = (
            name: string,
            lowerName: string,
            value: string,
        ): string => {
            if (
                (lowerName === "fill" || lowerName === "stroke") &&
                !supportedUiSvgPaint(value)
            ) {
                fail(
                    `attribute '${name}' on <${tag}> has an unsupported color.`,
                );
            }
            if (supportedUiSvgKeyword(lowerName, value) === false) {
                fail(`attribute '${lowerName}' has an unsupported value.`);
            }
            return value.toLowerCase() === "currentcolor" ? "white" : value;
        };
        let percentageViewport = false;
        for (const attribute of attributes) {
            const name = attribute.name;
            const lowerName = name.toLowerCase();
            attributeNames.add(lowerName);
            if (markupHole.test(name))
                fail(`requires static attribute names on <${tag}>.`);
            const imageHole =
                tag === "img" && lowerName === "src"
                    ? uiMarkupHoleIndex(attribute.value)
                    : undefined;
            if (imageHole !== undefined && imageSources)
                imageSources.add(imageHole);
            else if (attribute.value.includes(UI_MARKUP_HOLE_PREFIX)) {
                fail(
                    tag === "img" && lowerName === "src"
                        ? "requires an img src that is static or one runtime operand as a whole."
                        : `requires static attribute '${name}' on <${tag}>.`,
                );
            }
            let attributeValue = attribute.value;
            // A root viewport may be a percentage of its CSS box.
            const viewportPercentage =
                tag === "svg" &&
                (lowerName === "width" || lowerName === "height") &&
                /^(?:\d+(?:\.\d*)?|\.\d+)%$/.test(attributeValue.trim());
            percentageViewport ||= viewportPercentage;
            if (!insideSvg && tag !== "svg") {
                const allowed = new EmissionSet([
                    "class",
                    "style",
                    "id",
                    "role",
                    "hidden",
                    "draggable",
                    ...(tag === "button" ? ["type", "disabled"] : []),
                    ...(tag === "a" ? ["href", "target", "rel"] : []),
                    ...(tag === "img"
                        ? [
                              "src",
                              "alt",
                              "width",
                              "height",
                              "fetchpriority",
                              "loading",
                          ]
                        : []),
                ]);
                if (
                    !allowed.has(lowerName) &&
                    !isUiMetadataAttribute(lowerName)
                ) {
                    fail(`attribute '${name}' is not supported on <${tag}>.`);
                }
                if (tag === "img" && lowerName === "src") {
                    if (!imageHole) context.registerImageSource(attributeValue);
                } else if (
                    tag === "img" &&
                    (lowerName === "width" || lowerName === "height") &&
                    !/^\d+$/.test(attributeValue)
                ) {
                    fail(`<img> ${lowerName} requires a nonnegative integer.`);
                } else if (lowerName === "class") {
                    for (const className of attributeValue
                        .split(/\s+/)
                        .filter(Boolean)) {
                        if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(className)) {
                            fail(`class '${className}' is not valid.`);
                        }
                        classes.add(className);
                    }
                } else if (lowerName === "hidden") {
                    attributeValue = context.lowerUiAttributeLiteral(
                        lowerName,
                        attributeValue,
                    );
                } else if (
                    lowerName === "draggable" &&
                    attributeValue.toLowerCase() !== "false"
                ) {
                    fail(
                        "draggable supports only 'false'; authored drags are unavailable.",
                    );
                } else if (
                    lowerName === "fetchpriority" &&
                    !/^(?:auto|high|low)$/i.test(attributeValue)
                ) {
                    fail("<img> fetchpriority requires auto, high or low.");
                } else if (lowerName === "style") {
                    attributeValue = context.lowerUiAttributeLiteral(
                        "style",
                        attributeValue,
                    );
                    if (/^(?:div|h1|h2|p)$/.test(tag)) {
                        attributeValue = `display:block;${attributeValue}`;
                    }
                } else if (
                    lowerName === "type" &&
                    attributeValue.toLowerCase() !== "button"
                ) {
                    fail("<button> supports only type='button'.");
                } else if (
                    lowerName === "href" &&
                    !/^https:\/\//i.test(attributeValue)
                ) {
                    fail("<a> requires a static HTTPS href.");
                } else if (
                    lowerName === "target" &&
                    attributeValue !== "_blank"
                ) {
                    fail("<a> supports only target='_blank'.");
                } else if (
                    lowerName === "rel" &&
                    attributeValue !== "noopener"
                ) {
                    fail("<a> supports only rel='noopener'.");
                }
            } else {
                const svgTag = tag as keyof typeof svgAttributeSchemas;
                const schema = svgAttributeSchemas[svgTag];
                if (
                    !schema.allowed.has(lowerName) &&
                    !isUiMetadataAttribute(lowerName)
                ) {
                    fail(`attribute '${name}' is not supported on <${tag}>.`);
                }
                if (
                    schema.numeric.has(lowerName) &&
                    !numeric.test(attributeValue) &&
                    !viewportPercentage
                ) {
                    fail(`attribute '${name}' on <${tag}> must be numeric.`);
                }
                if (
                    tag === "path" &&
                    lowerName === "d" &&
                    !pathData.test(attributeValue)
                ) {
                    fail("attribute 'd' contains unsupported SVG path data.");
                }
                if (
                    tag === "svg" &&
                    lowerName === "viewbox" &&
                    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)){3}$/.test(
                        attributeValue.trim(),
                    )
                ) {
                    fail("attribute 'viewBox' must contain four numbers.");
                }
                if (
                    tag === "svg" &&
                    lowerName === "xmlns" &&
                    attributeValue !== "http://www.w3.org/2000/svg"
                ) {
                    fail("attribute 'xmlns' has an unsupported value.");
                }
                if (tag === "image" && lowerName === "href") {
                    if (!/^[^:?#&"<>\\]+\.(?:png|jpe?g)$/i.test(attributeValue))
                        fail(
                            "<image> href requires a packaged PNG or JPEG path.",
                        );
                    context.registerImageSource(attributeValue);
                }
                if (
                    (tag === "image" || tag === "svg") &&
                    lowerName === "preserveaspectratio" &&
                    !/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(
                        attributeValue.trim(),
                    )
                ) {
                    fail(
                        `<${tag}> preserveAspectRatio requires none or an alignment with meet or slice.`,
                    );
                }
                if (
                    tag === "image" &&
                    (lowerName === "width" || lowerName === "height") &&
                    Number(attributeValue) < 0
                ) {
                    fail(`<image> ${lowerName} must be nonnegative.`);
                }
            }
            if (tag === "svg" || tag === "path" || tag === "rect") {
                attributeValue = validateSharedSvgAttribute(
                    name,
                    lowerName,
                    attributeValue,
                );
            }
            if (
                tag === "svg" &&
                svgPaint &&
                (lowerName === "fill" || lowerName === "stroke")
            ) {
                svgPaint[lowerName] = attribute.value.trim().toLowerCase();
            }
            loweredAttributes.push({
                // The PAL replaces a packaged image reference with its data,
                // and requires an author size where a percentage viewport
                // stood (RmlUi would read it as pixels).
                name: viewportPercentage
                    ? `data-bbl-viewport-${lowerName}`
                    : lowerName === "viewbox"
                      ? "viewBox"
                      : lowerName === "preserveaspectratio"
                        ? "preserveAspectRatio"
                        : tag === "image" && lowerName === "href"
                          ? "data-bbl-href"
                          : lowerName,
                value: attributeValue,
            });
        }
        // The rasterized document stretches to the root's box: exact only
        // when a percentage viewport does not letterbox its viewBox.
        if (
            percentageViewport &&
            attributes
                .find(
                    (attribute) =>
                        attribute.name.toLowerCase() === "preserveaspectratio",
                )
                ?.value.trim() !== "none"
        )
            fail(
                "a percentage viewport requires preserveAspectRatio none: the viewBox stretches to the box.",
            );
        // currentColor tints the whole rasterized SVG, an image included.
        if (tag === "image" && svgPaint) {
            svgPaint.usesLiteralPaint = true;
            if (svgPaint.usesCurrentColor)
                fail(
                    "cannot mix currentColor with an <image> because whole-image tinting would recolor it.",
                );
        }
        if ((tag === "path" || tag === "rect") && svgPaint) {
            const declaredPaint = (name: "fill" | "stroke"): string =>
                attributes
                    .find((attribute) => attribute.name.toLowerCase() === name)
                    ?.value.trim()
                    .toLowerCase() ?? svgPaint[name];
            for (const paint of [
                declaredPaint("fill"),
                declaredPaint("stroke"),
            ]) {
                if (paint === "none") continue;
                if (paint === "currentcolor") {
                    svgPaint.usesCurrentColor = true;
                } else {
                    svgPaint.usesLiteralPaint = true;
                }
            }
            if (svgPaint.usesCurrentColor && svgPaint.usesLiteralPaint) {
                fail(
                    "cannot mix currentColor with literal SVG paints (including the implicit default fill:black) because whole-image tinting would recolor the other paint; 'none' is non-paint.",
                );
            }
        }
        if (tag === "path" && !attributeNames.has("d")) {
            fail("<path> requires static path data in attribute 'd'.");
        }
        // x and y default to 0; a rect without a size draws nothing.
        if (
            tag === "rect" &&
            !["width", "height"].every((name) => attributeNames.has(name))
        ) {
            fail("<rect> requires static width and height.");
        }
        if (
            tag === "image" &&
            !["href", "width", "height"].every((name) =>
                attributeNames.has(name),
            )
        ) {
            fail("<image> requires a static href, width and height.");
        }
        const lowered: UiStaticMarkupNode = {
            id: nextMarkupNodeId++,
            tag,
            classes,
            attributes: new EmissionMap(
                loweredAttributes.map(({ name, value }) => [
                    name.toLowerCase(),
                    value,
                ]),
            ),
            children: [],
        };
        if (parent) parent.children.push(lowered);
        else roots.push(lowered);
        if (tag === "svg") context.reachFeature("ui:inline-svg");
        if (tag === "image") context.reachFeature("ui:svg-image");
        const children = lowerNodes(node.children ?? [], lowered, svgPaint);
        const renderedAttributes = loweredAttributes
            .map(
                ({ name, value: attributeValue }) =>
                    ` ${name}="${escapeAttribute(attributeValue)}"`,
            )
            .join("");
        const currentColor =
            tag === "svg" && svgPaint?.usesCurrentColor
                ? ' data-bbl-current-color="true"'
                : "";
        const opening = `<${tag}${renderedAttributes} data-bbl-node="${lowered.id}"`;
        // Void elements and SVG shapes close themselves, as RML spells them.
        if (
            tag === "img" ||
            tag === "path" ||
            tag === "rect" ||
            tag === "image"
        )
            return `${opening}/>${children}`;
        return `${opening}${currentColor}>${children}</${tag}>`;
    };
    const output = lowerNodes(parseHtmlFragment(value), undefined, undefined);
    return { rml: output, roots, nextId: nextMarkupNodeId };
}

/** A query of lowered markup: one class, an attribute's (an id's) value, or a tag. */
export interface UiMarkupQuery {
    readonly kind: "class" | "attribute" | "tag";
    readonly name: string;
    readonly value: string;
}

/** The markup query a selector is (`.name`, `#id`, `[name="value"]`, `tag`), if it is one. */
export function uiMarkupQuery(
    selector: string,
    id: string | undefined,
): UiMarkupQuery | undefined {
    if (/^\.([A-Za-z_][A-Za-z0-9_-]*)$/.test(selector))
        return { kind: "class", name: selector.slice(1), value: "" };
    if (id !== undefined) return { kind: "attribute", name: "id", value: id };
    const matched = selector.match(
        /^\[([A-Za-z_:][A-Za-z0-9_:.-]*)=["']([^"']*)["']\]$/,
    );
    if (matched)
        return {
            kind: "attribute",
            name: matched[1]!.toLowerCase(),
            value: matched[2]!,
        };
    return /^[A-Za-z][A-Za-z0-9-]*$/.test(selector)
        ? { kind: "tag", name: selector.toLowerCase(), value: "" }
        : undefined;
}

/** Whether a lowered element matches a markup query. */
export function uiMarkupMatches(
    node: UiStaticMarkupNode,
    query: UiMarkupQuery,
): boolean {
    return query.kind === "class"
        ? node.classes.has(query.name)
        : query.kind === "tag"
          ? node.tag === query.name
          : node.attributes.get(query.name) === query.value;
}

/** The elements of lowered markup, depth first. */
export function uiMarkupElements(
    roots: readonly UiStaticMarkupNode[],
): UiStaticMarkupNode[] {
    return roots.flatMap((root) => [root, ...uiMarkupElements(root.children)]);
}

/** The retained element of a lowered element of `owner`'s markup. */
/**
 * A query of markup a run chooses among alternatives: the first
 * (`ui_query_markup_first`, a `std::optional`) or every
 * (`ui_query_markup_all`) of the markup's `nodes` present under `owner`
 * that `query` matches.
 */
export function uiQueryMarkupAmongCpp(
    engine: string,
    owner: string,
    nodes: readonly UiMarkupElement[],
    query: UiMarkupQuery,
    all: boolean,
    cppString: (text: string) => string,
): string {
    const kind =
        query.kind === "class"
            ? "Class"
            : query.kind === "tag"
              ? "Tag"
              : "Equals";
    return `bbl::ui_query_markup_${all ? "all" : "first"}(${engine}, ${owner}, {${nodes.map((node) => `{${node.id}u, ${cppString(node.tag)}}`).join(", ")}}, {bbl::UiSelectorTestKind::${kind}, ${cppString(query.name)}, ${cppString(query.value)}})`;
}

export function uiQueryMarkupCpp(
    engine: string,
    owner: string,
    node: UiMarkupElement,
    cppString: (text: string) => string,
): string {
    return `bbl::ui_query_markup(${engine}, ${owner}, ${node.id}u, ${cppString(node.tag)})`;
}
