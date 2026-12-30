import ts from "typescript";
import { validateFileAccept } from "../compiler/browser-file.js";
import {
    isUiChildCollection,
    UI_DISABLED_TAGS,
    uiEnumeratedAttributeCpp,
    UI_FORM_VALUE_TAGS,
    UI_IDL_ATTRIBUTES,
    uiInputModeCpp,
    uiTreeReadCpp,
    UI_LINK_TAGS,
    UI_REFLECTED_ATTRIBUTES,
    uiCanvasSizeCpp,
    uiCheckedCpp,
    uiFormValueCpp,
    uiSetFormValueCpp,
    uiSelectedCpp,
    uiCanvasSizeWriteCpp,
    uiDatasetAttribute,
    uiRemoveAttributeCpp,
    uiDatasetValueCpp,
    uiSetAttributeCpp,
    uiSetBooleanAttributeCpp,
    uiHasAttributeCpp,
    uiSetCheckedCpp,
    uiSetSelectedCpp,
    uiSetDeclaredAttributeCpp,
    uiSetInnerHtmlCpp,
    uiSetInnerRmlCpp,
    uiSetTextCpp,
    uiSetTabIndexCpp,
    uiUrlAttributeCpp,
    uiTabIndexCpp,
    uiTabIndexStoreRefusal,
    uiSetDownloadNameCpp,
    uiSetDownloadUrlCpp,
    uiSetFileAcceptCpp,
    uiSetFileInputCpp,
    UI_CANVAS_TAB_INDEX,
    UI_LAYOUT_EXTENTS,
    uiCanvasClientSizeCpp,
    uiLayoutExtentCpp,
    uiGetAttributeCpp,
} from "../compiler/ui-operations.js";
import { declaredInDomLibrary, libraryName } from "../compiler/symbols.js";
import {
    CANVAS_2D_PROPERTIES,
    canvas2DStoreCpp,
} from "../compiler/canvas-2d.js";
import {
    DEGRADED_UI_STYLE_PROPERTIES,
    INERT_UI_STYLE_PROPERTIES,
    PROJECTED_UI_STYLE_PROPERTIES,
    UI_LOWERED_STYLE_VALUES,
    UI_SHORTHAND_RESETS,
    auditsUiStyleValue,
    cssStylePropertyName,
    isCustomStyleProperty,
    nativeUiStyleProperty,
    rewrittenUiStyleValue,
    uiBackgroundShorthandCpp,
    uiGetStylePropertyCpp,
    uiSetStylePropertyCpp,
} from "../compiler/ui-style-properties.js";
import { UI_BORDER_IMAGE_LONGHANDS } from "../ui-border-image.js";
import { doubleLiteral, stringLiteral } from "../cpp-literals.js";
import {
    holdsOnly,
    isNullable,
    presentMembers,
    stringLiteralValues,
} from "../compiler/type-facts.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import { elementInterfaceTag } from "../compiler/dom-targets.js";
import type { IrExpression } from "./model.js";
import { MARKUP_EMPTY } from "./synthetic-intrinsics.js";
import { STORE_SPELLING_KIND } from "./engine-dispatch.js";
import type {
    AuthoredAlternative,
    LoweredAlternative,
    StoreSpelling,
} from "./engine-reach.js";

/** An `innerHTML` store of form controls, as the reach spelled it. */
export type AuthoredSpelling = Extract<
    StoreSpelling,
    { kind: typeof STORE_SPELLING_KIND.authoredAlternatives }
>;
import { spellAuthoredMarkup } from "../compiler/ui-authored-markup.js";
import { STRING_ALTERNATIVE_LIMIT } from "./string-alternatives.js";
import {
    callbackFunction,
    elementCreation,
    generationValue,
    localInitializer,
    objectUrlArgument,
    storedInputTypes,
    unview,
} from "./engine.js";
import { eventReadingListener, passedEventUse } from "./event-records.js";
import { RETAINED_INPUT_TYPES } from "../compiler/ui-authored-markup.js";
import { requireEngineCpp } from "./emit-engine-args.js";
import type { EngineOperand, EngineSpelled } from "./emit-engine.js";
import { refuse, refusalOrigin } from "./refusal.js";

/** Refuses a DOM construct the IR does not spell yet: the browser's work. */
function refuseDom(node: ts.Node, message: string): never {
    return refusalOrigin("browser", () => refuse(node, message));
}

/**
 * What a ui-element handle holds: an element, or one of its views, its
 * style declaration (`element.style`) or its dataset (`element.dataset`),
 * which hold the element. (A class list is a view too, which only its
 * operations take.)
 */
function viewOf(object: EngineOperand): "element" | "style" | "dataset" {
    return domViewOf(object.expression);
}

/**
 * The view of a DOM element an expression is (`viewOf`): one its type
 * names, or an element's `style` or `dataset` read where its type does not
 * name the view (`Element`'s, which the library declares without one).
 */
export function domViewOf(
    expression: IrExpression,
): "element" | "style" | "dataset" {
    const symbol = expression.type.getSymbol();
    const name =
        symbol && declaredInDomLibrary(symbol)
            ? libraryName(symbol)
            : undefined;
    if (name === "CSSStyleDeclaration") return "style";
    if (name === "DOMStringMap") return "dataset";
    const read = unview(expression);
    if (
        name === undefined &&
        read.kind === "property" &&
        (read.name === "style" || read.name === "dataset")
    ) {
        const present = presentMembers(read.object.type);
        if (
            present.length > 0 &&
            present.every(
                (member) =>
                    member.symbol !== undefined &&
                    isUiElementHandleType(member.symbol),
            )
        )
            return read.name;
    }
    return "element";
}

/**
 * The backing dimension a canvas element's `name` is (`width`, `height`),
 * a retained UI canvas's (`uiCanvasSizeCpp`); undefined for another element or property.
 */
function canvasBackingAxis(
    object: EngineOperand,
    name: string,
): "width" | "height" | undefined {
    return (name === "width" || name === "height") && isCanvasElement(object)
        ? name
        : undefined;
}

/** Whether an element handle's declared type is a canvas element. */
function isCanvasElement(object: EngineOperand): boolean {
    return (
        libraryName(object.expression.type.getSymbol()) === "HTMLCanvasElement"
    );
}

/**
 * An element's boolean states: a form control's `checked` and `selected`, and the boolean
 * attributes it reflects on any element (`hidden`), on a form control
 * (`disabled`), on a details element (`open`) or on a video (`loop`), whose
 * media state without a decoder (docs/fidelity.md) is native; each with the
 * tags it requires (none for any element) and the refusal of another.
 */
const ELEMENT_BOOLEANS: ReadonlyMap<string, ElementBoolean> = new Map<
    string,
    ElementBoolean
>([
    [
        "checked",
        {
            tags: ["input"],
            refusal: "UI checked requires an input element.",
            read: uiCheckedCpp,
            write: uiSetCheckedCpp,
        },
    ],
    [
        "selected",
        {
            tags: ["option"],
            refusal: "UI selected requires an option element.",
            read: uiSelectedCpp,
            write: uiSetSelectedCpp,
        },
    ],
    ["hidden", {}],
    [
        "disabled",
        {
            tags: UI_DISABLED_TAGS,
            refusal: "UI disabled requires a supported form control.",
        },
    ],
    [
        "open",
        { tags: ["details"], refusal: "UI open requires a details element." },
    ],
    ["autoplay", { tags: ["video"] }],
    ["controls", { tags: ["video"] }],
    ["loop", { tags: ["video"] }],
    [
        "muted",
        {
            tags: ["video"],
            read: (engine, element) =>
                `bbl::ui_video_muted(${engine}, ${element})`,
            write: (engine, element, on) =>
                `bbl::ui_video_set_muted(${engine}, ${element}, ${on})`,
        },
    ],
    [
        "paused",
        {
            tags: ["video"],
            read: (engine, element) =>
                `bbl::ui_video_paused(${engine}, ${element})`,
        },
    ],
]);

/**
 * One of `ELEMENT_BOOLEANS`: the tags it requires (none: any element) and
 * the refusal of another (none: it is no such boolean of another), and its
 * native read and write where it is no reflected boolean attribute.
 */
type ElementBoolean = (
    | { readonly tags: readonly string[]; readonly refusal?: string }
    | { readonly tags?: undefined; readonly refusal?: undefined }
) & {
    readonly read?: (engine: string, element: string) => string;
    readonly write?: (engine: string, element: string, on: string) => string;
};

/** An element boolean of `name` on an element view, its tags checked (`ELEMENT_BOOLEANS`). */
function elementBoolean(
    view: string,
    name: string,
    object: EngineOperand,
    refuse: (message: string) => never,
): ElementBoolean | undefined {
    if (view !== "element") return undefined;
    const flag = ELEMENT_BOOLEANS.get(name);
    if (!flag?.tags) return flag;
    if (flag.refusal === undefined)
        return declaresTags(object, flag.tags) ? flag : undefined;
    const tag = declaredTag(object);
    if (tag !== undefined && !flag.tags.includes(tag)) refuse(flag.refusal);
    return flag;
}

/**
 * An element's tag: the one it was created with (`createdTag`), or the one its declared HTML
 * interface names (`elementInterfaceTag`) when every present member of
 * its type names the same one.
 */
function declaredTag(object: EngineOperand): string | undefined {
    const tags = declaredTags(object);
    return tags?.size === 1 ? [...tags][0] : undefined;
}

/**
 * The tags an element may be: the one it was created with, or the one each present member
 * of its declared type names; undefined where one names none.
 */
function declaredTags(object: EngineOperand): ReadonlySet<string> | undefined {
    const created = createdTag(object);
    if (created !== undefined)
        return created === null ? undefined : new Set([created]);
    return elementTypeTags(object.expression.type);
}

/**
 * The tags each present member of an element type names; undefined where one
 * names none. A media element held as a UI element is a video: an audio
 * element has a handle of its own.
 */
function elementTypeTags(type: ts.Type): ReadonlySet<string> | undefined {
    const tags = presentMembers(type).map((member) =>
        libraryName(member.getSymbol()) === "HTMLMediaElement"
            ? "video"
            : elementInterfaceTag(member.getSymbol()?.name ?? ""),
    );
    return tags.length > 0 && tags.every((tag) => tag !== undefined)
        ? new Set(tags)
        : undefined;
}

/** The child collection names an indexed DOM read may select. */
export function childCollectionKeys(
    type: ts.Type,
): readonly string[] | undefined {
    const keys = stringLiteralValues(type);
    if (!keys) return undefined;
    const names = [...keys];
    return names.every(isUiChildCollection) ? names : undefined;
}

/** The one tag an element type names (`elementTypeTags`); undefined otherwise. */
export function elementTypeTag(type: ts.Type): string | undefined {
    const tags = elementTypeTags(type);
    return tags?.size === 1 ? [...tags][0] : undefined;
}

/** Whether every tag an element may be is one of `tags` (`declaredTags`). */
function declaresTags(object: EngineOperand, tags: readonly string[]): boolean {
    const declared = declaredTags(object);
    return (
        declared !== undefined &&
        [...declared].every((tag) => tags.includes(tag))
    );
}

/** Whether an element is a video, which has members of its own (`VIDEO_BOOLEANS`, `videoRead`). */
function isVideo(object: EngineOperand): boolean {
    return declaresTags(object, ["video"]);
}

/** A video's member that is no boolean, by its IDL attribute; undefined for another. */
function videoRead(
    engine: string,
    element: string,
    name: string,
    documentUrl: string,
): EngineSpelled | undefined {
    const attribute = UI_IDL_ATTRIBUTES.get(name)?.find((each) =>
        each.tags?.includes("video"),
    );
    switch (attribute?.kind) {
        case "url":
            return {
                cpp: uiUrlAttributeCpp(
                    engine,
                    element,
                    attribute.attribute,
                    documentUrl,
                ),
                primitive: "string",
            };
        case "enumerated":
            return {
                cpp: uiEnumeratedAttributeCpp(engine, element, attribute),
                primitive: "string",
            };
        case "dimension":
            return {
                cpp: `bbl::ui_dimension_attribute(${engine}, ${element}, ${stringLiteral(name)})`,
                primitive: "number",
            };
        case "readback":
            // No source ever loads: the playback position stays at 0, the
            // media never ends and its duration is unknown.
            return attribute.value === "ended"
                ? {
                      cpp: `(static_cast<void>(${element}), false)`,
                      primitive: "boolean",
                  }
                : {
                      cpp: `(static_cast<void>(${element}), ${
                          attribute.value === "currentTime"
                              ? "0.0"
                              : "std::numeric_limits<double>::quiet_NaN()"
                      })`,
                      primitive: "number",
                  };
        default:
            return undefined;
    }
}

/** Whether a created element is a file input: the program stores `type = "file"` on it, or a type generation does not know. */
function createdFileInput(object: EngineOperand): boolean {
    const read = unview(object.expression);
    return (
        createdTag(object) === "input" &&
        read.kind === "local" &&
        storedInputTypes(read.local).some(
            (type) => typeof type !== "string" || type.toLowerCase() === "file",
        )
    );
}

export const IR_WEB_FILES_HEADER = "ir_web_files.hpp";

/**
 * The tag of an element the program creates (`document.createElement`),
 * held by a local: its lower-cased tag, null where generation does not
 * know it; undefined for an element it does not create.
 */
function createdTag(
    object: Pick<EngineOperand, "expression">,
): string | null | undefined {
    const read = unview(object.expression);
    const initializer =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    const creation = initializer && elementCreation(initializer);
    return creation && (creation.tag ?? null);
}

/** Whether an element handle is a canvas's 2D context (`canvas-2d.ts`), which is its canvas's handle. */
function isCanvas2DContext(object: EngineOperand): boolean {
    const present = presentMembers(object.expression.type);
    return (
        present.length > 0 &&
        present.every(
            (member) =>
                libraryName(member.getSymbol()) === "CanvasRenderingContext2D",
        )
    );
}

/** Whether a dataset view is a canvas's, whose dataset is the capture handshake. */
function isCanvasDataset(object: EngineOperand): boolean {
    const view = unview(object.expression);
    const owner = view.kind === "property" ? view.object.type : undefined;
    return libraryName(owner?.getSymbol()) === "HTMLCanvasElement";
}

/**
 * A property read of a retained UI element (a DOM node the program
 * holds), or undefined for another handle's: one of the element's views,
 * or a dataset member, its data attribute's value or undefined.
 */
export function uiElementRead(
    object: EngineOperand,
    name: string,
    engineInput: string | undefined,
    realm: boolean,
    node: ts.Node,
    documentUrl: string,
): EngineSpelled | undefined {
    if (object.handle !== "ui-element") return undefined;
    const engine = requireEngineCpp(engineInput, node);
    const view = viewOf(object);
    // A style property of the reviewed surface (`uiStyleSurfaceRefusal`).
    if (view === "style") {
        const surface = uiStyleSurfaceRefusal(cssStylePropertyName(name));
        if (surface) refuseDom(node, surface);
        return {
            cpp: uiGetStylePropertyCpp(
                engine,
                object.cpp,
                stringLiteral(nativeUiStyleProperty(name)),
            ),
            primitive: "string",
        };
    }
    if (view === "dataset") {
        if (!realm && isCanvasDataset(object))
            refuseDom(node, "A canvas's dataset is not spelled yet.");
        return {
            cpp: `[&]() { auto found = ${uiDatasetValueCpp(engine, object.cpp, stringLiteral(uiDatasetAttribute(name)))}; if (!found.has_value()) return bbl::ir::Value(); return bbl::ir::Value(*found); }()`,
        };
    }
    // The element view from here on.
    if (name === "classList" || name === "style" || name === "dataset")
        return { cpp: object.cpp, handle: "ui-element" };
    // A 2D context's canvas is the handle it holds.
    if (name === "canvas" && isCanvas2DContext(object))
        return { cpp: object.cpp, handle: "ui-element" };
    // Packaged images are synchronously available in native builds.
    if (name === "complete") {
        if (declaresTags(object, ["img"]))
            return {
                cpp: `(static_cast<void>(${object.cpp}), true)`,
                primitive: "boolean",
            };
        if (declaredTags(object) === undefined)
            return {
                cpp: `(bbl::ui_tag_name(${engine}, ${object.cpp}) == "img" ? bbl::ir::Value(true) : bbl::ir::Value())`,
                value: true,
            };
    }
    if (name === "decode") {
        const decodeFn =
            "bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) -> bbl::ir::Value { return bbl::ir::promise_resolve(); })))";
        if (declaresTags(object, ["img"]))
            return {
                cpp: `(static_cast<void>(${object.cpp}), ${decodeFn})`,
                value: true,
            };
        if (declaredTags(object) === undefined)
            return {
                cpp: `(bbl::ui_tag_name(${engine}, ${object.cpp}) == "img" ? ${decodeFn} : bbl::ir::Value())`,
                value: true,
            };
    }
    // A form control's state or a reflected boolean attribute
    // (`ELEMENT_BOOLEANS`).
    const flag = elementBoolean(view, name, object, (message) =>
        refuseDom(node, message),
    );
    if (flag)
        return {
            cpp:
                flag.read?.(engine, object.cpp) ??
                uiHasAttributeCpp(engine, object.cpp, stringLiteral(name)),
            primitive: "boolean",
        };
    const video = isVideo(object)
        ? videoRead(engine, object.cpp, name, documentUrl)
        : undefined;
    if (video) return video;
    if (name === "value" && declaresTags(object, UI_FORM_VALUE_TAGS)) {
        // A created file input's value is not read as a form value.
        if (createdFileInput(object))
            refuseDom(node, "A file input's value is not spelled yet.");
        return {
            cpp: uiFormValueCpp(engine, object.cpp),
            primitive: "string",
        };
    }
    if (name === "valueAsNumber" && declaresTags(object, ["input"]))
        return {
            cpp: `[](const std::string& s) { return s.empty() ? std::numeric_limits<double>::quiet_NaN() : bbl::js::number_from_string(s); }(${uiFormValueCpp(engine, object.cpp)})`,
            primitive: "number",
        };
    if (name === "selectedIndex" && declaresTags(object, ["select"]))
        return {
            cpp: `bbl::ui_get_selected_index(${engine}, ${object.cpp})`,
            primitive: "number",
        };
    if (name === "options" && declaresTags(object, ["select"]))
        return {
            cpp: `bbl::ir::engine_array(bbl::ui_select_options(${engine}, ${object.cpp}))`,
            value: true,
        };
    // A file input's selection (`input_files_value`).
    if (name === "files" && createdTag(object) === "input")
        return {
            bodyHeader: IR_WEB_FILES_HEADER,
            cpp: `bbl::ir::input_files_value(${engine}, ${object.cpp})`,
            value: true,
        };
    // A link's href: its attribute resolved against the document's URL.
    if (name === "href" && declaresTags(object, UI_LINK_TAGS))
        return {
            cpp: uiUrlAttributeCpp(engine, object.cpp, "href", documentUrl),
            primitive: "string",
        };
    // A layout extent: a canvas's client
    // box its window element's.
    const extent = UI_LAYOUT_EXTENTS.get(name);
    if (extent)
        return {
            cpp:
                realm &&
                isCanvasElement(object) &&
                (name === "clientWidth" || name === "clientHeight")
                    ? uiCanvasClientSizeCpp(
                          object.cpp,
                          name === "clientWidth" ? "width" : "height",
                      )
                    : uiLayoutExtentCpp(engine, object.cpp, extent),
            primitive: "number",
        };
    if (name === "tagName" || name === "nodeName")
        return {
            cpp: `bbl::ui_upper_tag_name(${engine}, ${object.cpp})`,
            primitive: "string",
        };
    if (name === "localName")
        return {
            cpp: `bbl::ui_tag_name(${engine}, ${object.cpp})`,
            primitive: "string",
        };
    if (name === "textContent")
        return {
            cpp: `bbl::ui_text_content(${engine}, ${object.cpp})`,
            primitive: "string",
        };
    if (name === MARKUP_EMPTY)
        return {
            cpp: `bbl::ui_markup_empty(${engine}, ${object.cpp})`,
            primitive: "boolean",
        };
    if (name === "type")
        return {
            cpp: `bbl::ui_element_type(${engine}, ${object.cpp})`,
            primitive: "string",
        };
    if (name === "inputMode")
        return {
            cpp: uiInputModeCpp(engine, object.cpp),
            primitive: "string",
        };
    if (name === "isConnected")
        return {
            cpp: `bbl::ui_is_connected(${engine}, ${object.cpp})`,
            primitive: "boolean",
        };
    if (name === "ownerDocument")
        return {
            cpp: `(static_cast<void>(${object.cpp}), bbl::ir::document_object(${engine}))`,
        };
    if (name === "childElementCount")
        return {
            cpp: `bbl::ui_child_count(${engine}, ${object.cpp}, true)`,
            primitive: "number",
        };
    if (isUiChildCollection(name))
        return {
            cpp: `bbl::ir::engine_array(bbl::ui_element_children(${engine}, ${object.cpp}, ${name === "children"}))`,
            value: true,
        };
    if (name === "scrollTop" || name === "scrollLeft")
        return {
            cpp: `bbl::ui_scroll_offset(${engine}, ${object.cpp}, ${name === "scrollLeft" ? "true" : "false"})`,
            primitive: "number",
        };
    if (name === "draggable")
        return {
            cpp: `bbl::ui_get_draggable(${engine}, ${object.cpp})`,
            primitive: "boolean",
        };
    if (name === "spellcheck")
        return {
            cpp: `bbl::ui_get_spellcheck(${engine}, ${object.cpp})`,
            primitive: "boolean",
        };
    if (name === "maxLength")
        return {
            cpp: `bbl::ui_get_max_length(${engine}, ${object.cpp})`,
            primitive: "number",
        };
    if (name === "async")
        return {
            cpp: `bbl::ui_script_async(${engine}, ${object.cpp})`,
            primitive: "boolean",
        };
    // A canvas's tabIndex is its own.
    if (name === "tabIndex")
        return {
            cpp:
                declaredTag(object) === "canvas"
                    ? doubleLiteral(UI_CANVAS_TAB_INDEX)
                    : uiTabIndexCpp(engine, object.cpp),
            primitive: "number",
        };
    // A tree read (`parentNode`): the element, or null.
    const tree = uiTreeReadCpp(engine, object.cpp, name);
    if (tree)
        return {
            cpp: `bbl::ir::optional_engine(${tree})`,
            optionalHandle: { handle: "ui-element", absent: "null" },
        };
    const backing = canvasBackingAxis(object, name);
    if (backing)
        return {
            cpp: uiCanvasSizeCpp(engine, object.cpp, backing),
            primitive: "number",
        };
    // A reflected string attribute, its content attribute's value; an IDL
    // attribute's own getter is not.
    const reflected = UI_REFLECTED_ATTRIBUTES.get(name);
    if (reflected?.readable && !UI_IDL_ATTRIBUTES.has(name)) {
        if (reflected.tags && !declaresTags(object, reflected.tags))
            refuseDom(
                node,
                `UI ${name} requires a <${reflected.tags.join("> or <")}> element.`,
            );
        return {
            cpp: uiGetAttributeCpp(
                engine,
                object.cpp,
                stringLiteral(reflected.attribute),
            ),
            primitive: "string",
        };
    }
    if (name === "naturalWidth" || name === "naturalHeight")
        return {
            cpp: `(bbl::ui_tag_name(${engine}, ${object.cpp}) == "img" ? bbl::ui_image_${name === "naturalWidth" ? "natural_width" : "natural_height"}(${engine}, ${object.cpp}) : 0.0)`,
            primitive: "number",
        };
    if (name === "width" || name === "height")
        return {
            cpp: `(bbl::ui_tag_name(${engine}, ${object.cpp}) == "img" ? bbl::ui_image_${name}(${engine}, ${object.cpp}) : [](const std::string& s) -> double { if (s.empty()) return 0.0; const double n = bbl::js::number_from_string(s); return std::isnan(n) ? 0.0 : n; }(${uiGetAttributeCpp(engine, object.cpp, stringLiteral(name))}))`,
            primitive: "number",
        };
    return refuseDom(
        node,
        `The DOM property ${name} of an element is not spelled yet.`,
    );
}

/** What a store to a retained UI element's property takes. */
export interface UiElementStore {
    readonly object: EngineOperand;
    readonly name: string;
    readonly value: EngineOperand;
    /** Whether the stored value is held as a string. */
    readonly string: boolean;
    /** The C++ naming the program's engine, or `undefined` when engineless. */
    readonly engine: string | undefined;
    /**
     * Whether the program is a realm application, whose canvas's dataset
     * is its document's (the capture waits for its `data-ready`).
     */
    readonly realm: boolean;
    readonly node: ts.Node;
    readonly compound: boolean;
    /** What the reach recorded of the store (`storeSpellings`), which the write narrows. */
    readonly spelling: StoreSpelling | undefined;
    /** The document's URL (`documentUrlCpp`), which an img's absolute src is read against. */
    readonly documentUrl: string;
    /** A link's navigation, installed before a link's href is stored (`linkNavigationInstallCpp`). */
    readonly linkNavigation: (engine: string) => string;
}

/**
 * An `innerHTML` store of markup creating form controls: the elements of
 * the markup the run stores built (`spellAuthoredMarkup`).
 */
export function authoredMarkupCpp(
    engine: string,
    element: string,
    { alternatives, linkNavigation }: AuthoredSpelling,
    text: () => string,
    insertAfter = false,
): string {
    let next = 0;
    const build = (nodes: AuthoredAlternative["nodes"]): string => {
        const statements: string[] = [];
        spellAuthoredMarkup({ cpp: "receiver" }, nodes, {
            engine,
            text: stringLiteral,
            attribute: (_element, _node, _name, value) => value,
            create: (_node, initializer) => {
                const cpp = `markup_element_${next++}`;
                statements.push(`const auto ${cpp} = ${initializer};`);
                return { cpp };
            },
            linkNavigation: () => linkNavigation(engine),
            statement: (code) => statements.push(`${code};`),
            ...(insertAfter ? { insertAfter: true as const } : {}),
        });
        return statements.join(" ");
    };
    const [only] = alternatives;
    const body =
        only && alternatives.length === 1
            ? build(only.nodes)
            : storedArmsCpp(
                  "stored",
                  alternatives.map(({ source, nodes }) => ({
                      source,
                      body: build(nodes),
                  })),
              );
    return only && alternatives.length === 1
        ? `[&](const bbl::UiElementHandle receiver) { ${body} }(${element});`
        : `[&](const bbl::UiElementHandle receiver, const std::string& stored) { ${body} }(${element}, ${text()});`;
}

/**
 * What a store lowered at generation sets: its one string's lowering, or
 * the one of the string the run stores (`text`). The alternatives hold
 * every string the run may store, so no other is reached.
 */
function chosenLoweringCpp(
    alternatives: readonly LoweredAlternative[],
    text: () => string,
): string {
    const [only] = alternatives;
    if (only && alternatives.length === 1) return stringLiteral(only.lowered);
    const arms = storedArmsCpp(
        "stored",
        alternatives.map(({ source, lowered }) => ({
            source,
            body: `return ${stringLiteral(lowered)};`,
        })),
    );
    return `[](const std::string& stored) -> std::string { ${arms} }(${text()})`;
}

/** What each string a store may store does, by the string the run stores (`text`), any other throwing. */
export function storedArmsCpp(
    text: string,
    arms: readonly { readonly source: string; readonly body: string }[],
): string {
    return `${arms
        .map(
            ({ source, body }) =>
                `if (${text} == ${stringLiteral(source)}) { ${body} } else`,
        )
        .join(
            " ",
        )} throw std::logic_error("A stored string is outside the alternatives generation found.");`;
}

/**
 * The native callback of a `load` or `error` handler, the C++ value
 * `listener`: called with its event, unless it is a function known to
 * take none, or no function.
 */
function loadErrorHandlerCallbackCpp(
    handler: IrExpression,
    engine: string,
    refused: (message: string) => never,
): string {
    const fn = callbackFunction(handler);
    return fn?.parameters.length === 0 || unview(handler).kind === "constant"
        ? "bbl::ir::event_listener<std::remove_cvref_t<const bbl::PlatformMouseEvent&>>(listener)"
        : eventReadingListener(
              "pointer",
              passedEventUse("pointer"),
              engine,
              refused,
          );
}

/** `img.onload = fn`, `img.onerror = fn`: the element's one handler of the event, which a value that is no function clears. */
function uiElementLoadErrorHandlerCpp(
    engine: string,
    element: string,
    eventName: "load" | "error",
    handler: string,
    callback: string,
): string {
    return `[&](const bbl::UiElementHandle el, const bbl::ir::Value listener) { bbl::set_dom_pointer_handler(${engine}, bbl::DomEventTarget::node(el), ${stringLiteral(eventName)}, listener.is<bbl::ir::Function>() ? ${callback} : bbl::DomPointerListeners::Callback{}); }(${element}, ${handler})`;
}

/**
 * Single owner for registering an element `load` / `error` DOM listener
 * (`img.addEventListener("load", fn)`) as `callback`, or, without one,
 * removing it.
 */
export function uiElementLoadErrorListenerCpp(
    engine: string,
    elExpr: string,
    eventName: "load" | "error",
    listenerExpr: string,
    callback: string | undefined,
    discardPrefix = "",
): string {
    const eventType = stringLiteral(eventName);
    if (callback === undefined) {
        return `[&](const bbl::UiElementHandle el, const bbl::ir::Value listener) { ${discardPrefix}if (listener.is<bbl::ir::Function>()) static_cast<void>(bbl::off_dom_pointer(${engine}, bbl::DomEventTarget::node(el), ${eventType}, bbl::ir::listener_identity(listener), false)); }(${elExpr}, ${listenerExpr})`;
    }
    return `[&](const bbl::UiElementHandle el, const bbl::ir::Value listener) { ${discardPrefix}if (listener.is<bbl::ir::Function>()) static_cast<void>(bbl::on_dom_pointer(${engine}, bbl::DomEventTarget::node(el), ${eventType}, bbl::ir::listener_identity(listener), ${callback}, false, false, false)); }(${elExpr}, ${listenerExpr})`;
}

/**
 * A store to a retained UI element's property, as a statement, through
 * the UI operations (`ui-operations.ts`): its text, or a
 * string attribute it reflects (checked at run time against the elements
 * declaring it, whose tag the IR does not know). False for another
 * handle's store.
 */
export function uiElementWrite(store: UiElementStore): string | false {
    const { object, name, value, engine: engineInput, node, spelling } = store;
    if (object.handle !== "ui-element") return false;
    const engine = requireEngineCpp(engineInput, node);
    // What the reach recorded of the store: a created `<style>`'s sheet,
    // an audited style, the strings or markups it may store, a host page's
    // link, an img's packaged source.
    const lowered =
        spelling?.kind === STORE_SPELLING_KIND.loweredAlternatives
            ? spelling.alternatives
            : undefined;
    const authored =
        spelling?.kind === STORE_SPELLING_KIND.authoredAlternatives
            ? spelling
            : undefined;
    const imageSource =
        spelling?.kind === STORE_SPELLING_KIND.imageSource
            ? spelling
            : undefined;
    const refused = (message: string): never => refuseDom(node, message);
    if (store.compound)
        refused(
            `A compound store to the DOM property ${name} is not spelled yet.`,
        );
    // A DOMString setter stores the value's ToString; one that may be null
    // or undefined (which `textContent` takes as empty) refuses.
    const text = (): string =>
        store.string
            ? value.cpp
            : // `textContent` is a nullable DOMString: null and undefined store empty text.
              name === "textContent" && value.boxed
              ? `bbl::ir::nullable_dom_string(${value.boxed()})`
              : value.stringified &&
                  !(
                      value.expression.type.flags &
                      (ts.TypeFlags.Any | ts.TypeFlags.Unknown)
                  ) &&
                  !isNullable(value.expression.type)
                ? value.stringified()
                : refused(
                      `A store of a value not held as a string, which may be null or undefined, to the DOM property ${name} is not spelled yet.`,
                  );
    const context = isCanvas2DContext(object)
        ? CANVAS_2D_PROPERTIES.get(name)
        : undefined;
    if (context)
        return `${canvas2DStoreCpp(
            engine,
            object.cpp,
            context,
            context.kind === "string"
                ? text()
                : ((context.kind === "number"
                      ? value.asNumber?.()
                      : holdsOnly(unview(value.expression).type, ["boolean"])
                        ? value.asBoolean?.()
                        : undefined) ??
                      refused(
                          `A store of a value not held as a ${context.kind} to the 2D context property ${name} is not spelled yet.`,
                      )),
        )};`;
    const view = viewOf(object);
    const written = unview(value.expression);
    // `cssText` is the element's style attribute.
    if (view === "style" && name === "cssText")
        return lowered
            ? `${uiSetAttributeCpp(engine, object.cpp, stringLiteral("style"), chosenLoweringCpp(lowered, text))};`
            : refused(
                  `A cssText of strings generation does not know, or of more than ${STRING_ALTERNATIVE_LIMIT} it knows, is not spelled yet.`,
              );
    if (view === "style")
        return uiStyleWrite({
            engine,
            element: object.cpp,
            property: name,
            known:
                written.kind === "constant" && typeof written.value === "string"
                    ? written.value
                    : undefined,
            text,
            important: false,
            audited: spelling?.kind === STORE_SPELLING_KIND.auditedStyle,
            refused,
        });
    if (view === "dataset") {
        if (!store.realm && isCanvasDataset(object))
            refused("A canvas's dataset is not spelled yet.");
        return `${uiSetAttributeCpp(engine, object.cpp, stringLiteral(uiDatasetAttribute(name)), text())};`;
    }
    const backing = view === "element" && canvasBackingAxis(object, name);
    if (backing)
        return `${uiCanvasSizeWriteCpp(
            engine,
            object.cpp,
            backing,
            value.asNumber?.() ??
                refused(
                    `A store of a value not held as a number to a canvas's ${name} is not spelled yet.`,
                ),
        )};`;
    // A form control's state, and the boolean attributes it reflects
    // (`ELEMENT_BOOLEANS`), from a value held as a boolean.
    const flag = elementBoolean(view, name, object, refused);
    if (flag) {
        const on =
            holdsOnly(unview(value.expression).type, ["boolean"]) &&
            value.asBoolean
                ? value.asBoolean()
                : refused(
                      `A store of a value not held as a boolean to the DOM property ${name} is not spelled yet.`,
                  );
        return `${
            flag.write?.(engine, object.cpp, on) ??
            uiSetBooleanAttributeCpp(
                engine,
                object.cpp,
                stringLiteral(name),
                on,
            )
        };`;
    }
    if ((name === "currentTime" || name === "volume") && isVideo(object))
        refused(
            `HTMLVideoElement.${name} writes are not lowered: a video element without a decoder plays nothing.`,
        );
    if ((name === "width" || name === "height") && isVideo(object))
        return `bbl::ui_set_dimension_attribute(${engine}, ${object.cpp}, ${stringLiteral(name)}, ${
            value.asNumber?.() ??
            refused(
                `A store of a value not held as a number to a video's ${name} is not spelled yet.`,
            )
        });`;
    // A download anchor: its object URL
    // (`URL.createObjectURL`'s) and its file name.
    if (
        name === "href" &&
        declaresTags(object, UI_LINK_TAGS) &&
        objectUrlArgument(value.expression)
    )
        return `${uiSetDownloadUrlCpp(engine, object.cpp, `bbl::js::object_url_handle(${text()})`)};`;
    if (name === "download" && declaresTags(object, UI_LINK_TAGS))
        return `${uiSetDownloadNameCpp(engine, object.cpp, text())};`;
    // A created input's type a known one:
    // "file" a file input (`createdFileInput`), whose accept is a known
    // list (`validateFileAccept`); a retained control's its attribute.
    if (name === "type" && createdTag(object) === "input") {
        const type = generationValue(value.expression);
        if (type === "file") return `${uiSetFileInputCpp(engine, object.cpp)};`;
        const retained =
            typeof type === "string" &&
            RETAINED_INPUT_TYPES.has(type.toLowerCase()) &&
            !createdFileInput(object)
                ? type.toLowerCase()
                : refused(
                      "A created input's type other than a known retained one, or changing a file input into another control, is not spelled yet.",
                  );
        return `${uiSetAttributeCpp(engine, object.cpp, stringLiteral("type"), stringLiteral(retained))};`;
    }
    if (name === "accept" && createdTag(object) === "input") {
        const given = generationValue(value.expression);
        if (typeof given === "string") {
            return `${uiSetFileAcceptCpp(engine, object.cpp, stringLiteral(validateFileAccept({ fail: (_node, message) => refused(message) }, given, node)))};`;
        }
        return `${uiSetFileAcceptCpp(engine, object.cpp, text())};`;
    }
    // A link's href: its navigation installed, then its attribute (the
    // reach read the location at run time).
    if (
        name === "href" &&
        (spelling?.kind === STORE_SPELLING_KIND.linkHref ||
            declaresTags(object, UI_LINK_TAGS))
    )
        return `${store.linkNavigation(engine)}; ${uiSetAttributeCpp(engine, object.cpp, stringLiteral("href"), text())};`;
    // A form control's value.
    if (name === "value" && declaresTags(object, UI_FORM_VALUE_TAGS)) {
        if (createdFileInput(object))
            refused("A file input's value is not spelled yet.");
        return `${uiSetFormValueCpp(engine, object.cpp, text())};`;
    }
    if (view === "element" && (name === "scrollTop" || name === "scrollLeft")) {
        const offset =
            value.asNumber?.() ??
            refused(
                `A store of a value not held as a number to the DOM property ${name} is not spelled yet.`,
            );
        return `bbl::ui_set_scroll_offset(${engine}, ${object.cpp}, ${name === "scrollLeft" ? "true" : "false"}, ${offset});`;
    }
    if (view === "element" && (name === "draggable" || name === "spellcheck")) {
        const on =
            value.asBoolean?.() ??
            (value.boxed
                ? `bbl::ir::truthy(${value.boxed()})`
                : refused(
                      `A store of a value not held as a boolean to the DOM property ${name} is not spelled yet.`,
                  ));
        return `${uiSetAttributeCpp(engine, object.cpp, stringLiteral(name), `(${on} ? std::string("true") : std::string("false"))`)};`;
    }
    if (view === "element" && name === "maxLength") {
        const limit =
            value.asNumber?.() ??
            refused(
                "A store of a value not held as a number to the DOM property maxLength is not spelled yet.",
            );
        return `bbl::ui_set_max_length(${engine}, ${object.cpp}, ${limit});`;
    }
    if (view === "element" && name === "async") {
        const on =
            value.asBoolean?.() ??
            (value.boxed
                ? `bbl::ir::truthy(${value.boxed()})`
                : refused(
                      "A store of a value not held as a boolean to the DOM property async is not spelled yet.",
                  ));
        return `bbl::ui_set_script_async(${engine}, ${object.cpp}, ${on});`;
    }
    // A tabIndex: a canvas keeps its own.
    if (view === "element" && name === "tabIndex") {
        const canvas = declaredTag(object) === "canvas";
        const refusal = uiTabIndexStoreRefusal(
            canvas,
            written.kind === "constant" && typeof written.value === "number"
                ? written.value
                : undefined,
        );
        if (refusal) refused(refusal);
        const order =
            value.asNumber?.() ??
            refused(
                "A store of a value not held as a number to the DOM property tabIndex is not spelled yet.",
            );
        return canvas
            ? `static_cast<void>(${order});`
            : `${uiSetTabIndexCpp(engine, object.cpp, order)};`;
    }
    // An img's src: the reach-packaged literal when statically known, else
    // the run-time URL, its path where it is absolute on the document's origin.
    if (name === "src" && declaresTags(object, ["img"]))
        return `${uiSetAttributeCpp(engine, object.cpp, stringLiteral("src"), imageSource?.literal !== undefined ? stringLiteral(imageSource.literal) : `bbl::ui_document_url(${text()}, ${store.documentUrl})`)};`;
    if (name === "innerHTML" && authored !== undefined)
        return authoredMarkupCpp(engine, object.cpp, authored, text);
    if (
        name === "innerHTML" &&
        spelling?.kind === STORE_SPELLING_KIND.runtimeInnerHtml
    )
        return `${uiSetInnerHtmlCpp(engine, object.cpp, text())};`;
    if (name === "innerHTML" && lowered !== undefined)
        return `${uiSetInnerRmlCpp(engine, object.cpp, chosenLoweringCpp(lowered, text))};`;
    if (
        name === "textContent" ||
        name === "innerText" ||
        (name === "text" && declaresTags(object, ["option"]))
    ) {
        const sheet =
            spelling?.kind === STORE_SPELLING_KIND.styleSheet
                ? spelling
                : undefined;
        const write = (element: string, css: string) => {
            if (!sheet) return `${uiSetTextCpp(engine, element, css)};`;
            if (!sheet.dynamic && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(element))
                return `{ const auto bbl_style_el = ${element}; ${[
                    ...sheet.statements(engine, "bbl_style_el"),
                    `${uiSetTextCpp(engine, "bbl_style_el", css)};`,
                ].join(" ")} }`;
            return [
                ...sheet.statements(engine, element),
                `${uiSetTextCpp(engine, element, css)};`,
            ].join(" ");
        };
        if (!sheet?.dynamic) return write(object.cpp, text());
        const dispatch = (element: string) => write(element, "bbl_css");
        const css = text();
        return (
            object.applyStyleSheet?.(dispatch, css) ??
            `[&](const std::string& bbl_css) { ${dispatch(object.cpp)} }(${css});`
        );
    }
    const reflected = UI_REFLECTED_ATTRIBUTES.get(name);
    // An IDL attribute with a setter of its own (a script's or a video's
    // src) where the element may declare it (`uiIdlAttribute`); another
    // element's is its attribute.
    const declared = declaredTags(object);
    const idl = UI_IDL_ATTRIBUTES.get(name)?.some(
        (attribute) =>
            !attribute.tags ||
            attribute.refusedElsewhere ||
            declared === undefined ||
            [...declared].some((tag) => attribute.tags!.includes(tag)),
    );
    // A link's navigation and an input's type lower by what is known of
    // the element; another element's type (a button's) is its attribute.
    if (
        view === "element" &&
        (name === "inputMode" ||
            name === "poster" ||
            name === "preload" ||
            name === "src" ||
            name === "width" ||
            name === "height" ||
            name === "onload" ||
            name === "onerror")
    ) {
        if (name === "onload" || name === "onerror") {
            const listenerCpp = value.boxed
                ? value.boxed()
                : `bbl::ir::Value(${value.cpp})`;
            return `${uiElementLoadErrorHandlerCpp(engine, object.cpp, name === "onload" ? "load" : "error", listenerCpp, loadErrorHandlerCallbackCpp(value.expression, engine, refused))};`;
        }
        const valCpp = store.string
            ? value.cpp
            : value.boxed
              ? `bbl::ir::to_string(${value.boxed()})`
              : `bbl::ir::to_string(bbl::ir::Value(${value.cpp}))`;
        return `${uiSetAttributeCpp(engine, object.cpp, stringLiteral(name === "inputMode" ? "inputmode" : name), valCpp)};`;
    }
    if (
        !reflected ||
        idl ||
        reflected.attribute === "href" ||
        (reflected.attribute === "type" &&
            (declaredTag(object) ?? "input") === "input")
    )
        return refused(
            `A store to the DOM property ${name} of an element is not spelled yet.`,
        );
    const attribute = stringLiteral(reflected.attribute);
    return `${
        reflected.tags
            ? uiSetDeclaredAttributeCpp(
                  engine,
                  object.cpp,
                  reflected.tags.map((tag) => stringLiteral(tag)),
                  stringLiteral(name),
                  attribute,
                  text(),
              )
            : uiSetAttributeCpp(engine, object.cpp, attribute, text())
    };`;
}

/** A style write's input (`uiStyleWrite`). */
export interface UiStyleWriteInput {
    readonly engine: string;
    /** The element's handle. */
    readonly element: string;
    /** As a style declaration names it (`backgroundColor`) or as CSS does (`background-color`). */
    readonly property: string;
    /** The value, when generation knows it. */
    readonly known: string | undefined;
    /** The value's C++, held as a string; refuses another. */
    readonly text: () => string;
    readonly important: boolean;
    /** Whether generation audited its known value (the reach's). */
    readonly audited: boolean;
    readonly refused: (message: string) => never;
}

/**
 * `delete element.dataset.key`: its `data-` attribute removed, as a
 * statement; undefined for another delete.
 */
export function uiElementDelete(
    object: EngineOperand,
    name: string,
    engine: string | undefined,
): string | undefined {
    return object.handle === "ui-element" && viewOf(object) === "dataset"
        ? `${uiRemoveAttributeCpp(requireEngineCpp(engine, object.expression.node), object.cpp, stringLiteral(uiDatasetAttribute(name)))};`
        : undefined;
}

/**
 * Why a style property (its CSS name) refuses by the reviewed retained-UI
 * surface (`auditUiStylePropertyName`), or undefined where it passes.
 */
export function uiStyleSurfaceRefusal(css: string): string | undefined {
    if (isCustomStyleProperty(css)) return undefined;
    if (DEGRADED_UI_STYLE_PROPERTIES.has(css))
        return `The style property ${css}, which the retained UI accepts degraded, is not spelled yet.`;
    if (
        !INERT_UI_STYLE_PROPERTIES.has(css) &&
        !PROJECTED_UI_STYLE_PROPERTIES.has(css)
    )
        return `The style property ${css} is outside the reviewed retained-UI surface.`;
    return undefined;
}

/**
 * A style write, as statements (`ui-style-properties.ts`): a property of the reviewed
 * surface, its value rewritten into RmlUi's grammar when the projection
 * rewrites a known one, a shorthand's omitted longhands reset first. What
 * generation audits or packages, or records as degraded, refuses.
 */
export function uiStyleWrite(input: UiStyleWriteInput): string {
    const {
        engine,
        element: elementCpp,
        property: name,
        known,
        text,
        refused,
    } = input;
    const css = cssStylePropertyName(name);
    const native = nativeUiStyleProperty(name);
    const surface = uiStyleSurfaceRefusal(css);
    if (surface) refused(surface);
    // The PAL flags an important declaration's own properties; a custom
    // property or the background shorthand's longhands it does not.
    if (input.important && (native.startsWith("--") || name === "background"))
        refused(`An important '${name}' declaration is not represented.`);
    if (native === "border-image" || UI_BORDER_IMAGE_LONGHANDS.has(native))
        refused(
            `A style write of ${css}, whose image is packaged, is not spelled yet.`,
        );
    if (
        known !== undefined &&
        known !== "" &&
        auditsUiStyleValue(native) &&
        !input.audited
    )
        refused(
            `A known value of the style property ${css}, which generation audits, is not spelled yet.`,
        );
    const style = (cpp: string): string =>
        uiSetStylePropertyCpp(
            engine,
            elementCpp,
            stringLiteral(native),
            cpp,
            input.important,
        );
    // A value the projection rewrites is rewritten when it is known.
    const spelled =
        known !== undefined && UI_LOWERED_STYLE_VALUES.has(native)
            ? stringLiteral(rewrittenUiStyleValue(native, known))
            : text();
    if (name === "background") {
        const statements = (shorthand: string): string =>
            uiBackgroundShorthandCpp(
                engine,
                elementCpp,
                known,
                shorthand,
                stringLiteral,
            )
                .map((statement) => `${statement};`)
                .join(" ");
        return known === undefined
            ? `[&](const std::string& background) { ${statements("background")} }(${spelled});`
            : statements(spelled);
    }
    // A shorthand resets the longhands it omits, once its value is
    // evaluated, before it sets the ones it names.
    const resets = (UI_SHORTHAND_RESETS.get(name) ?? []).map(
        ([longhand, initial]) =>
            `${uiSetStylePropertyCpp(engine, elementCpp, stringLiteral(nativeUiStyleProperty(longhand)), stringLiteral(initial))};`,
    );
    if (resets.length === 0) return `${style(spelled)};`;
    return known === undefined
        ? `[&](const std::string& value) { ${resets.join(" ")} ${style("value")}; }(${spelled});`
        : `${resets.join(" ")} ${style(spelled)};`;
}
