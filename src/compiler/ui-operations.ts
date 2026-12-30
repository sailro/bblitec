import { stringLiteral } from "../cpp-literals.js";

/**
 * The retained UI's element operations (`bblite/pal_ui.hpp`): the rules a
 * created element's tag follows and the native call each DOM operation is.
 */

/** The DOM child collections, as a snapshot in tree order. */
export const UI_CHILD_COLLECTIONS: readonly string[] = [
    "children",
    "childNodes",
];

/** Element tree reads and their `bbl::UiTreeRead` arms. */
export const UI_TREE_READS: ReadonlyMap<string, string> = new Map([
    ["parentElement", "Parent"],
    // A retained element's parent node is an element: the document node
    // above the root element is not one the native tree holds.
    ["parentNode", "Parent"],
    ["firstElementChild", "FirstChild"],
    ["lastElementChild", "LastChild"],
    ["previousElementSibling", "PreviousSibling"],
    ["nextElementSibling", "NextSibling"],
    ["firstChild", "FirstNode"],
    ["lastChild", "LastNode"],
    ["previousSibling", "PreviousNode"],
    ["nextSibling", "NextNode"],
]);

/** `element.<name>` of a tree read (`parentNode`): the `std::optional` element; undefined for another member. */
export function uiTreeReadCpp(
    engine: string,
    element: string,
    name: string,
): string | undefined {
    const read = UI_TREE_READS.get(name);
    return (
        read &&
        `bbl::ui_tree_element(${engine}, ${element}, bbl::UiTreeRead::${read})`
    );
}

export function isUiChildCollection(name: string): boolean {
    return UI_CHILD_COLLECTIONS.includes(name);
}

/** Tags the retained projection creates for itself, which a program may not. */
const UI_IMPLEMENTATION_TAGS: ReadonlySet<string> = new Set([
    "bbl-grid-children",
    "bbl-grid-track",
]);

/**
 * Why a program-created element of `tag` refuses, named as `subject`
 * (`Native UI element`), or undefined: a tag is an HTML name the
 * projection does not reserve.
 */
export function uiElementTagRefusal(
    tag: string,
    subject: string,
): string | undefined {
    if (!/^[a-z][a-z0-9-]*$/i.test(tag))
        return `${subject} tag '${tag}' is not valid.`;
    if (UI_IMPLEMENTATION_TAGS.has(tag.toLowerCase()))
        return `${subject} tag '${tag}' is reserved for the retained projection.`;
    return undefined;
}

/** A new element of a (lower-case) tag; an SVG one in the SVG namespace. */
export function uiCreateElementCpp(
    engine: string,
    tag: string,
    svg = false,
): string {
    return `bbl::ui_create_${svg ? "svg_" : ""}element(${engine}, ${tag})`;
}

/** `element.removeAttribute(name)`, and a delete of a dataset entry: `name` its C++ string. */
export function uiRemoveAttributeCpp(
    engine: string,
    element: string,
    name: string,
): string {
    return `bbl::ui_remove_attribute(${engine}, ${element}, ${name})`;
}

/**
 * A native canvas's tabIndex: keyboard input targets the always-focusable
 * SDL surface.
 */
export const UI_CANVAS_TAB_INDEX = 0;

/** `element.tabIndex` of an element other than a canvas (`UI_CANVAS_TAB_INDEX`). */
export function uiTabIndexCpp(engine: string, element: string): string {
    return `bbl::ui_tab_index(${engine}, ${element})`;
}

/** `element.tabIndex = order`, `order` held as a number. */
export function uiSetTabIndexCpp(
    engine: string,
    element: string,
    order: string,
): string {
    return `bbl::ui_set_tab_index(${engine}, ${element}, ${order})`;
}

/**
 * Why a store to an element's tabIndex refuses (`known` its value where
 * generation knows it), or undefined: a canvas keeps its own
 * (`UI_CANVAS_TAB_INDEX`), which a store of it leaves, storing nothing;
 * native sequential focus navigation follows tree order, which a positive
 * one would change.
 */
export function uiTabIndexStoreRefusal(
    canvas: boolean,
    known: number | undefined,
): string | undefined {
    if (canvas)
        return known === UI_CANVAS_TAB_INDEX
            ? undefined
            : "A native canvas keeps tabIndex 0: keyboard focus targets the SDL surface.";
    return known !== undefined && known > 0 && known < 2 ** 31
        ? "Positive tabIndex values are not supported: native sequential focus navigation follows tree order."
        : undefined;
}

/** `parent.replaceChildren()`: every child removed. */
export function uiReplaceChildrenCpp(engine: string, parent: string): string {
    return `bbl::ui_replace_children(${engine}, ${parent})`;
}

/** `parent.appendChild(child)`: the child. */
export function uiAppendChildCpp(
    engine: string,
    parent: string,
    child: string,
): string {
    return `bbl::ui_append_child(${engine}, ${parent}, ${child})`;
}

/** A text node of `text` appended to `parent`. */
export function uiAppendTextCpp(
    engine: string,
    parent: string,
    text: string,
): string {
    return `bbl::ui_append_text(${engine}, ${parent}, ${text})`;
}

/** `element.innerHTML = markup`, its markup lowered to RML: its children replaced. */
export function uiSetInnerRmlCpp(
    engine: string,
    element: string,
    markup: string,
): string {
    return `bbl::ui_set_inner_rml(${engine}, ${element}, ${markup})`;
}

/** `element`'s content parsed from `markup` at run time into retained elements. */
export function uiSetInnerHtmlCpp(
    engine: string,
    element: string,
    markup: string,
): string {
    return `bbl::ui_set_inner_html(${engine}, ${element}, ${markup})`;
}

/** `parent`'s first child node other than `moved` (the nodes a prepend moves): what they go before. */
export function uiFirstChildNodeCpp(
    engine: string,
    parent: string,
    moved: readonly string[],
): string {
    return `bbl::ui_first_child_node(${engine}, ${parent}, {${moved.join(", ")}})`;
}

/** `parent.insertBefore(child, reference)`: the child. */
export function uiInsertChildCpp(
    engine: string,
    parent: string,
    child: string,
    reference: string,
): string {
    return `bbl::ui_insert_child(${engine}, ${parent}, ${child}, ${reference})`;
}

/** A text node of `text` inserted into `parent` before `reference`. */
export function uiInsertTextCpp(
    engine: string,
    parent: string,
    text: string,
    reference: string,
): string {
    return `bbl::ui_insert_text(${engine}, ${parent}, ${text}, ${reference})`;
}

/**
 * The attributes whose write lowers beyond `ui_set_attribute`, by what is
 * known of the element: a file input's
 * (`type`, `accept`, `multiple`, directories), a link's navigation, an
 * image source, a style declaration list, `hidden`.
 */
export const UI_PROJECTED_ATTRIBUTES: ReadonlySet<string> = new Set([
    "type",
    "accept",
    "multiple",
    "webkitdirectory",
    "directory",
    "href",
    "src",
    "poster",
    "style",
    "hidden",
]);

/**
 * A reflected attribute's write on an element whose tag generation does
 * not know: the element checks at run time that it declares the
 * attribute (one of `tags`, as C++ strings) before it writes it.
 */
export function uiSetDeclaredAttributeCpp(
    engine: string,
    element: string,
    tags: readonly string[],
    property: string,
    attribute: string,
    value: string,
): string {
    return `bbl::ui_set_declared_attribute(${engine}, ${element}, {${tags.join(", ")}}, ${property}, ${attribute}, ${value})`;
}

/** A canvas element's backing `width` or `height`, a retained UI canvas's (the primary canvas's included). */
export function uiCanvasSizeCpp(
    engine: string,
    element: string,
    axis: "width" | "height",
): string {
    return `bbl::ui_canvas_${axis}(${engine}, ${element})`;
}

/** Element layout extents and their `bbl::UiClientRect` fields. */
export const UI_LAYOUT_EXTENTS: ReadonlyMap<string, string> = new Map([
    ["offsetWidth", "offset_width"],
    ["offsetHeight", "offset_height"],
    ["clientWidth", "width"],
    ["clientHeight", "height"],
    ["scrollWidth", "scroll_width"],
    ["scrollHeight", "scroll_height"],
]);

/**
 * A layout extent read (`UI_LAYOUT_EXTENTS`): whole CSS pixels of the
 * element's box without its zoom, read as a client rectangle is.
 */
export function uiLayoutExtentCpp(
    engine: string,
    element: string,
    field: string,
): string {
    return `std::round(bbl::ui_get_client_rect(${engine}, ${element}).unzoomed().${field})`;
}

/** A canvas's `clientWidth` or `clientHeight`: the logical box of its window element. */
export function uiCanvasClientSizeCpp(
    element: string,
    axis: "width" | "height",
): string {
    return `bbl::pal::window_element_size(${element}).${axis}`;
}

/** `canvas.width = value` or `canvas.height = value` on a retained UI canvas (`uiCanvasSizeCpp`). */
export function uiCanvasSizeWriteCpp(
    engine: string,
    element: string,
    axis: "width" | "height",
    value: string,
): string {
    return `bbl::ui_canvas_set_${axis}(${engine}, ${element}, ${value})`;
}

/** `element.textContent = text`: its children replaced by the text. */
export function uiSetTextCpp(
    engine: string,
    element: string,
    text: string,
): string {
    return `bbl::ui_set_text(${engine}, ${element}, ${text})`;
}

/** The data attribute a dataset member is (`dataset.fooBar` is `data-foo-bar`). */
export function uiDatasetAttribute(property: string): string {
    return `data-${property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/**
 * Whether writing `dataset[property]` on an element of `tag` opens the
 * window capture's readiness gate: a canvas's `data-ready`, which a
 * window application's capture waits for.
 */
export function opensCanvasReadyGate(
    tag: string | undefined,
    property: string,
): boolean {
    return tag === "canvas" && property === "ready";
}

/** The window realm's document engine: the one a window application's document and its primary canvas live on. */
export const WINDOW_DOCUMENT_ENGINE_CPP = "bbl::pal::window_document_engine()";

/**
 * The document's primary canvas, created on first use under the id the
 * program looks it up by (`id` the C++ of the string), so a lookup by
 * that id finds the element the engine renders into.
 */
export function uiPrimaryCanvasCpp(engine: string, id: string): string {
    return `bbl::ui_primary_canvas(${engine}, ${id})`;
}

/** The window document brought up to date once its host elements are made. */
export const UPDATE_WINDOW_DOCUMENT_CPP = "bbl::pal::update_window_document();";

/** A dataset member's value: its data attribute's, absent where it has none. */
export function uiDatasetValueCpp(
    engine: string,
    element: string,
    attribute: string,
): string {
    return `bbl::ui_dataset_value(${engine}, ${element}, ${attribute})`;
}

/**
 * `root.querySelector(selectors)` (`closest`: `element.closest`): the
 * first element the selector list (`uiSelectorListCpp`) matches, or none.
 * A document's root is `{}`.
 */
export function uiQueryElementCpp(
    engine: string,
    root: string,
    selectors: string,
    closest = false,
): string {
    return `bbl::ui_query_element(${engine}, ${root}, ${selectors}${closest ? ", bbl::UiQueryMode::Closest" : ""})`;
}

/** `root.querySelectorAll(selectors)`: every element the list matches. */
export function uiQueryElementsCpp(
    engine: string,
    root: string,
    selectors: string,
): string {
    return `bbl::ui_query_elements(${engine}, ${root}, ${selectors})`;
}

/** `element.matches(selectors)`. */
export function uiMatchesElementCpp(
    engine: string,
    element: string,
    selectors: string,
): string {
    return `bbl::ui_matches_element(${engine}, ${element}, ${selectors})`;
}

/** A document root: `document.documentElement` (`Html`), `head`, `body`. */
export function uiDocumentRootCpp(
    engine: string,
    part: "Html" | "Head" | "Body",
): string {
    return `bbl::ui_document_root(${engine}, bbl::UiDocumentPart::${part})`;
}

/** `node.remove()`: out of its parent, if it has one. */
export function uiRemoveCpp(engine: string, node: string): string {
    return `bbl::ui_remove(${engine}, ${node})`;
}

/** `parent.removeChild(child)`. */
export function uiRemoveChildCpp(
    engine: string,
    parent: string,
    child: string,
): string {
    return `bbl::ui_remove_child(${engine}, ${parent}, ${child})`;
}

/** `document.getElementById(id)`: the element, or none. */
export function uiFindElementByIdCpp(engine: string, id: string): string {
    return `bbl::ui_find_element_by_id(${engine}, ${id})`;
}

/** `element.focus()` on a retained UI element. */
export function uiFocusCpp(engine: string, element: string): string {
    return `bbl::ui_focus(${engine}, ${element})`;
}

/** `canvas.focus()` on the canvas the engine draws to: the native surface takes keyboard focus. */
export function canvasFocusCpp(engine: string): string {
    return `bbl::focus_canvas(${engine})`;
}

/** `input.type = "file"`: the input a native file picker. */
export function uiSetFileInputCpp(engine: string, element: string): string {
    return `bbl::ui_set_file_input(${engine}, ${element})`;
}

/** A file input's `accept`, its canonical list (`validateFileAccept`) as C++. */
export function uiSetFileAcceptCpp(
    engine: string,
    element: string,
    accept: string,
): string {
    return `bbl::ui_set_file_accept(${engine}, ${element}, ${accept})`;
}

/** A download anchor's `href`, an object URL handle's C++. */
export function uiSetDownloadUrlCpp(
    engine: string,
    element: string,
    url: string,
): string {
    return `bbl::ui_set_download_url(${engine}, ${element}, ${url})`;
}

/** A download anchor's `download` name. */
export function uiSetDownloadNameCpp(
    engine: string,
    element: string,
    name: string,
): string {
    return `bbl::ui_set_download_name(${engine}, ${element}, ${name})`;
}

/** `element.click()`. */
export function uiClickCpp(engine: string, element: string): string {
    return `bbl::ui_click(${engine}, ${element})`;
}

/** `element.hasAttribute(name)`. */
export function uiHasAttributeCpp(
    engine: string,
    element: string,
    name: string,
): string {
    return `bbl::ui_has_attribute(${engine}, ${element}, ${name})`;
}

/** `element.setAttribute(name, value)`. */
export function uiSetAttributeCpp(
    engine: string,
    element: string,
    name: string,
    value: string,
): string {
    return `bbl::ui_set_attribute(${engine}, ${element}, ${name}, ${value})`;
}

/** Why a static class-list token refuses, or undefined for a valid class name. */
export function uiClassNameRefusal(token: string): string | undefined {
    return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(token)
        ? undefined
        : `Native UI class name '${token}' is not valid.`;
}

/**
 * A class-list update. `add` and `remove` run the token list's update
 * steps, setting the token's presence to `enabled`; a `toggle` changes
 * the list only with the class's presence: a forced one to `enabled`, an
 * unforced one (no `enabled`) flipping it and yielding its presence.
 */
export function uiClassCpp(
    engine: string,
    element: string,
    token: string,
    toggle: boolean,
    enabled?: string,
): string {
    const native = toggle ? "ui_toggle_class" : "ui_set_class";
    return `bbl::${native}(${engine}, ${element}, ${token}${enabled === undefined ? "" : `, ${enabled}`})`;
}

/** `input.checked`: an input element's checkedness. */
export function uiCheckedCpp(engine: string, element: string): string {
    return `bbl::ui_get_checked(${engine}, ${element})`;
}

/** `option.selected`: an option element's selectedness. */
export function uiSelectedCpp(engine: string, element: string): string {
    return `bbl::ui_get_selected(${engine}, ${element})`;
}

/** `input.checked = on`. */
export function uiSetCheckedCpp(
    engine: string,
    element: string,
    on: string,
): string {
    return `bbl::ui_set_checked(${engine}, ${element}, ${on})`;
}

/** `option.selected = on`. */
export function uiSetSelectedCpp(
    engine: string,
    element: string,
    on: string,
): string {
    return `bbl::ui_set_selected(${engine}, ${element}, ${on})`;
}

/** A boolean content attribute's presence (`hidden`, `disabled`), `attribute` its C++ string. */
export function uiSetBooleanAttributeCpp(
    engine: string,
    element: string,
    attribute: string,
    on: string,
): string {
    return `bbl::ui_set_boolean_attribute(${engine}, ${element}, ${attribute}, ${on})`;
}

/** The form controls whose `disabled` the native UI honours. */
export const UI_DISABLED_TAGS: readonly string[] = [
    "button",
    "input",
    "textarea",
    "select",
    "option",
];

/** The elements whose `value` is their form value (`uiFormValueCpp`). */
export const UI_FORM_VALUE_TAGS: readonly string[] = [
    "textarea",
    "input",
    "select",
    "option",
    "output",
];

/** A form control's `value` (`UI_FORM_VALUE_TAGS`), a fresh string. */
export function uiFormValueCpp(engine: string, element: string): string {
    return `bbl::ui_get_form_value(${engine}, ${element})`;
}

/** An element's URL attribute (a link's `href`), resolved against the document's URL (`documentUrlCpp`). */
export function uiUrlAttributeCpp(
    engine: string,
    element: string,
    attribute: string,
    documentUrl: string,
): string {
    return `bbl::ui_get_url_attribute(${engine}, ${element}, ${stringLiteral(attribute)}, ${documentUrl})`;
}

/** A store to a form control's `value` (`UI_FORM_VALUE_TAGS`). */
export function uiSetFormValueCpp(
    engine: string,
    element: string,
    value: string,
): string {
    return `bbl::ui_set_form_value(${engine}, ${element}, ${value})`;
}

/** String IDL attributes reflecting one content attribute. */
export interface UiReflectedAttribute {
    attribute: string;
    readable: boolean;
    /** The elements declaring the attribute, when not every HTML element does. */
    tags?: readonly string[];
}

/** The tags of a link, which reflects `href` and navigates when followed. */
export const UI_LINK_TAGS: readonly string[] = ["a", "area"];

/** The string IDL attributes that reflect one content attribute, by property. */
export const UI_REFLECTED_ATTRIBUTES: ReadonlyMap<
    string,
    UiReflectedAttribute
> = new Map<string, UiReflectedAttribute>([
    ["id", { attribute: "id", readable: true }],
    ["className", { attribute: "class", readable: true }],
    ["lang", { attribute: "lang", readable: true }],
    ["title", { attribute: "title", readable: true }],
    // ARIA reflection: the `role` content attribute.
    ["role", { attribute: "role", readable: true }],
    ["inputMode", { attribute: "inputmode", readable: true }],
    ["type", { attribute: "type", readable: false }],
    ...["min", "max", "step", "pattern"].map(
        (name): [string, UiReflectedAttribute] => [
            name,
            { attribute: name, readable: true, tags: ["input"] },
        ],
    ),
    [
        "alt",
        {
            attribute: "alt",
            readable: true,
            tags: ["img", "input", "area"],
        },
    ],
    [
        "placeholder",
        {
            attribute: "placeholder",
            readable: true,
            tags: ["input", "textarea"],
        },
    ],
    ["htmlFor", { attribute: "for", readable: true, tags: ["label"] }],
    [
        "name",
        {
            attribute: "name",
            readable: true,
            tags: [
                "input",
                "button",
                "select",
                "textarea",
                "output",
                "form",
                "fieldset",
                "details",
                "iframe",
                "a",
            ],
        },
    ],
    // A loading hint: its getter is the normalized keyword, not lowered.
    [
        "loading",
        { attribute: "loading", readable: false, tags: ["img", "iframe"] },
    ],
    // Its getter is the URL resolved against the document, not lowered.
    ["href", { attribute: "href", readable: false, tags: UI_LINK_TAGS }],
    // Its getter is the IDL-exposed autofill value, which is not lowered.
    [
        "autocomplete",
        {
            attribute: "autocomplete",
            readable: false,
            tags: ["input", "textarea", "select", "form"],
        },
    ],
]);

/** The `inputmode` attribute (HTML), its missing and invalid states both reading "". */
const UI_INPUT_MODE = {
    kind: "enumerated",
    attribute: "inputmode",
    keywords: [
        "none",
        "text",
        "tel",
        "url",
        "email",
        "numeric",
        "decimal",
        "search",
    ],
} satisfies UiIdlAttribute;

/** An enumerated attribute's read, limited to its keywords in ASCII lowercase. */
export function uiEnumeratedAttributeCpp(
    engine: string,
    element: string,
    {
        attribute,
        keywords,
        missing,
        empty,
    }: Omit<Extract<UiIdlAttribute, { kind: "enumerated" }>, "kind">,
): string {
    const defaults =
        empty !== undefined
            ? [missing ?? "", empty]
            : missing !== undefined
              ? [missing]
              : [];
    return `bbl::ui_get_enumerated_attribute(${[
        engine,
        element,
        stringLiteral(attribute),
        `{${keywords.map((keyword) => stringLiteral(keyword)).join(", ")}}`,
        ...defaults.map((keyword) => stringLiteral(keyword)),
    ].join(", ")})`;
}

/** `inputMode`'s read. */
export function uiInputModeCpp(engine: string, element: string): string {
    return uiEnumeratedAttributeCpp(engine, element, UI_INPUT_MODE);
}

/**
 * Element IDL attributes whose HTML getter or setter is more than plain
 * string reflection, one entry per group of elements declaring them
 * (`tags`, when not every HTML element does). On another element the
 * member has a lowering of its own, or none, unless `refusedElsewhere`.
 * A video has no decoder (docs/fidelity.md): its `muted` is its state,
 * which the `muted` attribute does not reflect, and it reads back a media
 * element whose sources never load.
 */
export type UiIdlAttribute = {
    tags?: readonly string[];
    refusedElsewhere?: true;
} & (
    | { kind: "script-async" }
    /**
     * A URL attribute, read resolved against the document URL. A write
     * fetches a script, an image generation packages, or nothing (a media
     * source no decoder loads).
     */
    | {
          kind: "url";
          attribute: "src" | "poster";
      }
    | { kind: "max-length" }
    | { kind: "draggable" }
    | { kind: "spellcheck" }
    /**
     * An enumerated attribute: `missing` is the keyword of its missing and
     * invalid value default, `empty` of its empty value default.
     */
    | {
          kind: "enumerated";
          attribute: string;
          keywords: readonly string[];
          missing?: string;
          empty?: string;
      }
    | { kind: "scroll"; left: boolean }
    /** An `unsigned long` dimension attribute; an img's getter reads its size. */
    | { kind: "dimension" }
    | { kind: "muted" }
    | { kind: "paused" }
    | { kind: "readback"; value: "ended" | "currentTime" | "duration" }
);

/** A reflected string attribute's read (`element.className`): its content attribute's value. */
export function uiGetAttributeCpp(
    engine: string,
    element: string,
    attribute: string,
): string {
    return `bbl::ui_get_attribute(${engine}, ${element}, ${attribute})`;
}

export const UI_IDL_ATTRIBUTES: ReadonlyMap<string, readonly UiIdlAttribute[]> =
    new Map<string, readonly UiIdlAttribute[]>([
        ["async", [{ kind: "script-async", tags: ["script"] }]],
        [
            "src",
            [
                {
                    kind: "url",
                    attribute: "src",
                    tags: ["script"],
                },
                {
                    kind: "url",
                    attribute: "src",
                    tags: ["video"],
                },
            ],
        ],
        [
            "poster",
            [
                {
                    kind: "url",
                    attribute: "poster",
                    tags: ["video"],
                },
            ],
        ],
        [
            "maxLength",
            [
                {
                    kind: "max-length",
                    tags: ["input", "textarea"],
                    refusedElsewhere: true,
                },
            ],
        ],
        ["draggable", [{ kind: "draggable" }]],
        ["spellcheck", [{ kind: "spellcheck" }]],
        ["inputMode", [UI_INPUT_MODE]],
        [
            "preload",
            [
                // Missing or invalid: Chromium's Metadata state; empty: Automatic.
                {
                    kind: "enumerated",
                    attribute: "preload",
                    keywords: ["none", "metadata", "auto"],
                    missing: "metadata",
                    empty: "auto",
                    tags: ["video"],
                },
            ],
        ],
        ["scrollLeft", [{ kind: "scroll", left: true }]],
        ["scrollTop", [{ kind: "scroll", left: false }]],
        ...["width", "height"].map((property): [string, UiIdlAttribute[]] => [
            property,
            [{ kind: "dimension", tags: ["img", "video"] }],
        ]),
        ["muted", [{ kind: "muted", tags: ["video"] }]],
        ["paused", [{ kind: "paused", tags: ["video"] }]],
        ...(["ended", "currentTime", "duration"] as const).map(
            (value): [string, UiIdlAttribute[]] => [
                value,
                [{ kind: "readback", value, tags: ["video"] }],
            ],
        ),
    ]);
