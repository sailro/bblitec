import ts from "typescript";
import { validateFileAccept } from "../compiler/browser-file.js";
import {
    UI_DISABLED_TAGS,
    UI_FORM_VALUE_TAGS,
    UI_IDL_ATTRIBUTES,
    UI_REFLECTED_ATTRIBUTES,
    uiCanvasSizeCpp,
    uiCheckedCpp,
    uiFormValueCpp,
    uiSetFormValueCpp,
    uiLinkHrefCpp,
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
    uiSetInnerRmlCpp,
    uiSetTextCpp,
    uiSetTabIndexCpp,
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
import { holdsOnly, isNullable, unionMembers } from "../compiler/type-facts.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import { elementInterfaceTag } from "../compiler/dom-targets.js";
import type { IrExpression } from "./model.js";
import { uiTreeReadCpp } from "../compiler/properties.js";
import type {
    AuthoredAlternative,
    LoweredAlternative,
    StoreSpelling,
} from "./engine-reach.js";

/** An `innerHTML` store of form controls, as the reach spelled it. */
type AuthoredSpelling = Extract<
    StoreSpelling,
    { kind: "authored-alternatives" }
>;
import { spellAuthoredMarkup } from "../compiler/ui-authored-markup.js";
import { STRING_ALTERNATIVE_LIMIT } from "./string-alternatives.js";
import {
    generationValue,
    localInitializer,
    storedInputTypes,
    unview,
} from "./engine.js";
import { RETAINED_INPUT_TYPES } from "../compiler/ui-authored-markup.js";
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
        const present = unionMembers(read.object.type).filter(
            (member) =>
                !(member.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)),
        );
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
 * a retained UI canvas's, as the entry compiler reads and writes it
 * (`uiCanvasSizeCpp`); undefined for another element or property.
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
 * An element's boolean states, as the entry compiler reads and stores
 * them: a form control's `checked` and `selected`, and the boolean
 * attributes it reflects on any element (`hidden`), on a form control
 * (`disabled`) or on a details element (`open`); each with the tags it
 * requires (none for any element) and the refusal of another.
 */
const ELEMENT_BOOLEANS: ReadonlyMap<
    string,
    { readonly tags?: readonly string[]; readonly refusal: string }
> = new Map([
    [
        "checked",
        { tags: ["input"], refusal: "UI checked requires an input element." },
    ],
    [
        "selected",
        {
            tags: ["option"],
            refusal: "UI selected requires an option element.",
        },
    ],
    ["hidden", { refusal: "" }],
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
]);

/**
 * An element's tag, as the entry compiler's `declaredUiTag` knows it: the
 * one it was created with (`createdTag`), or the one its declared HTML
 * interface names (`elementInterfaceTag`) when every present member of
 * its type names the same one.
 */
function declaredTag(object: EngineOperand): string | undefined {
    const tags = declaredTags(object);
    return tags?.size === 1 ? [...tags][0] : undefined;
}

/**
 * The tags an element may be, as the entry compiler's `declaresUiTags`
 * reads them: the one it was created with, or the one each present member
 * of its declared type names; undefined where one names none.
 */
function declaredTags(object: EngineOperand): ReadonlySet<string> | undefined {
    const created = createdTag(object);
    if (created !== undefined)
        return created === null ? undefined : new Set([created]);
    return elementTypeTags(object.expression.type);
}

/** The tags each present member of an element type names; undefined where one names none. */
function elementTypeTags(type: ts.Type): ReadonlySet<string> | undefined {
    const tags = unionMembers(type)
        .filter(
            (member) =>
                !(member.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)),
        )
        .map((member) => elementInterfaceTag(member.getSymbol()?.name ?? ""));
    return tags.length > 0 && tags.every((tag) => tag !== undefined)
        ? new Set(tags)
        : undefined;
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

/**
 * The tag of an element the program creates (`document.createElement`),
 * held by a local: its lower-cased tag, null where generation does not
 * know it; undefined for an element it does not create.
 */
function createdTag(object: EngineOperand): string | null | undefined {
    const read = unview(object.expression);
    const initializer =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    const created = initializer && unview(initializer);
    if (
        created?.kind !== "call" ||
        created.callee.kind !== "intrinsic" ||
        !/^(?:document|Document\.prototype)\.createElement$/.test(
            created.callee.name,
        )
    )
        return undefined;
    const tag =
        created.arguments[0] && generationValue(created.arguments[0].value);
    return typeof tag === "string" ? tag.toLowerCase() : null;
}

/** Whether an element handle is a canvas's 2D context (`canvas-2d.ts`), which is its canvas's handle. */
function isCanvas2DContext(object: EngineOperand): boolean {
    const present = unionMembers(object.expression.type).filter(
        (member) =>
            !(member.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)),
    );
    return (
        present.length > 0 &&
        present.every(
            (member) =>
                libraryName(member.getSymbol()) === "CanvasRenderingContext2D",
        )
    );
}

/** Whether a value is an object URL (`URL.createObjectURL`'s), directly or a local's never reassigned. */
function objectUrlRead(value: IrExpression): boolean {
    const read = unview(value);
    const made =
        read.kind === "local" && !read.local.reassigned
            ? localInitializer(read.local)
            : read;
    const call = made && unview(made);
    return (
        call?.kind === "call" &&
        call.callee.kind === "intrinsic" &&
        call.callee.name === "URL.createObjectURL"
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
    engine: string,
    realm: boolean,
    node: ts.Node,
    documentUrl: string,
): EngineSpelled | undefined {
    if (object.handle !== "ui-element") return undefined;
    const view = viewOf(object);
    if (
        view === "element" &&
        (name === "classList" || name === "style" || name === "dataset")
    )
        return { cpp: object.cpp, handle: "ui-element" };
    // A 2D context's canvas is the handle it holds.
    if (name === "canvas" && isCanvas2DContext(object))
        return { cpp: object.cpp, handle: "ui-element" };
    // A form control's state or a reflected boolean attribute
    // (`ELEMENT_BOOLEANS`), as the entry compiler reads it.
    const flag = view === "element" ? ELEMENT_BOOLEANS.get(name) : undefined;
    if (flag) {
        const tag = declaredTag(object);
        if (tag !== undefined && flag.tags && !flag.tags.includes(tag))
            refuseDom(node, flag.refusal);
        return {
            cpp:
                name === "checked"
                    ? uiCheckedCpp(engine, object.cpp)
                    : name === "selected"
                      ? uiSelectedCpp(engine, object.cpp)
                      : uiHasAttributeCpp(
                            engine,
                            object.cpp,
                            stringLiteral(name),
                        ),
            primitive: "boolean",
        };
    }
    if (
        view === "element" &&
        name === "value" &&
        declaresTags(object, UI_FORM_VALUE_TAGS)
    ) {
        // A created file input's value the entry compiler does not read as
        // a form value.
        if (createdFileInput(object))
            refuseDom(node, "A file input's value is not spelled yet.");
        return {
            cpp: uiFormValueCpp(engine, object.cpp),
            primitive: "string",
        };
    }
    // A file input's selection (`input_files_value`).
    if (
        view === "element" &&
        name === "files" &&
        createdTag(object) === "input"
    )
        return {
            cpp: `bbl::ir::input_files_value(${engine}, ${object.cpp})`,
            value: true,
        };
    // A link's href: its attribute resolved against the document's URL.
    if (
        view === "element" &&
        name === "href" &&
        declaresTags(object, ["a", "area"])
    )
        return {
            cpp: uiLinkHrefCpp(engine, object.cpp, documentUrl),
            primitive: "string",
        };
    // A layout extent, as the entry compiler reads it: a canvas's client
    // box its window element's.
    const extent = view === "element" ? UI_LAYOUT_EXTENTS.get(name) : undefined;
    if (extent)
        return {
            cpp:
                isCanvasElement(object) &&
                (name === "clientWidth" || name === "clientHeight")
                    ? uiCanvasClientSizeCpp(
                          object.cpp,
                          name === "clientWidth" ? "width" : "height",
                      )
                    : uiLayoutExtentCpp(engine, object.cpp, extent),
            primitive: "number",
        };
    // A canvas's tabIndex is its own, as the entry compiler reads it.
    if (view === "element" && name === "tabIndex")
        return {
            cpp:
                declaredTag(object) === "canvas"
                    ? doubleLiteral(UI_CANVAS_TAB_INDEX)
                    : uiTabIndexCpp(engine, object.cpp),
            primitive: "number",
        };
    // A tree read (`parentNode`): the element, or null.
    const tree =
        view === "element"
            ? uiTreeReadCpp(engine, object.cpp, name)
            : undefined;
    if (tree) return { cpp: `bbl::ir::nullable_engine(${tree})` };
    const backing = view === "element" && canvasBackingAxis(object, name);
    if (backing)
        return {
            cpp: uiCanvasSizeCpp(engine, object.cpp, backing),
            primitive: "number",
        };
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
            cpp: `[&]() { auto found = ${uiDatasetValueCpp(engine, object.cpp, stringLiteral(uiDatasetAttribute(name)))}; return found.has_value() ? bbl::ir::Value(std::move(found.value())) : bbl::ir::Value(); }()`,
        };
    }
    // A reflected string attribute, its content attribute's value, as the
    // entry compiler reads it; an IDL attribute's own getter is not.
    const reflected =
        view === "element" ? UI_REFLECTED_ATTRIBUTES.get(name) : undefined;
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
    /** The C++ naming the program's engine. */
    readonly engine: string;
    /**
     * Whether the program is a realm application, whose canvas's dataset
     * is its document's (the capture waits for its `data-ready`).
     */
    readonly realm: boolean;
    readonly node: ts.Node;
    readonly compound: boolean;
    /**
     * Where the element is a created `<style>` and the store its text, the
     * statements that replace its rules with its sheet's (the reach's).
     */
    readonly styleSheet:
        ((engine: string, element: string) => readonly string[]) | undefined;
    /** Where the store is a style declaration's, whether generation audited its known value (the reach's). */
    readonly auditedStyle: boolean;
    /**
     * Where the store is an `innerHTML` or a style's `cssText` of strings
     * generation knows, each it may store and its lowering (the reach's).
     */
    readonly lowered: readonly LoweredAlternative[] | undefined;
    /**
     * Where the store is an `innerHTML` of markup creating form controls,
     * each markup it may store and its element tree (the reach's).
     */
    readonly authored: AuthoredSpelling | undefined;
    /** A link's navigation, installed before a link's href is stored (`linkNavigationInstallCpp`). */
    readonly linkNavigation: (engine: string) => string;
    /** Whether the element is a host page's link the reach found by its id (`link-href`). */
    readonly pageLink: boolean;
    /**
     * Where the store is an img's src whose sources the reach packaged
     * (`image-source`): the lowered source generation knows, if it does.
     */
    readonly imageSource: { readonly literal?: string } | undefined;
}

/**
 * An `innerHTML` store of markup creating form controls: the elements of
 * the markup the run stores built (`spellAuthoredMarkup`), as the entry
 * compiler builds them.
 */
function authoredMarkupCpp(
    engine: string,
    element: string,
    { alternatives, linkNavigation }: AuthoredSpelling,
    text: () => string,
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
        });
        return statements.join(" ");
    };
    const [only] = alternatives;
    const body =
        only && alternatives.length === 1
            ? build(only.nodes)
            : `${alternatives
                  .map(
                      ({ source, nodes }) =>
                          `if (stored == ${stringLiteral(source)}) { ${build(nodes)} return; }`,
                  )
                  .join(
                      " ",
                  )} throw std::logic_error("A stored markup is outside the alternatives generation found.");`;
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
    const arms = alternatives
        .map(
            ({ source, lowered }) =>
                `if (stored == ${stringLiteral(source)}) return ${stringLiteral(lowered)};`,
        )
        .join(" ");
    return `[](const std::string& stored) -> std::string { ${arms} throw std::logic_error("A stored string is outside the alternatives generation found."); }(${text()})`;
}

/**
 * A store to a retained UI element's property, as a statement, through
 * the entry compiler's UI operations (`ui-operations.ts`): its text, or a
 * string attribute it reflects (checked at run time against the elements
 * declaring it, whose tag the IR does not know). False for another
 * handle's store.
 */
export function uiElementWrite(store: UiElementStore): string | false {
    const { object, name, value, engine, node } = store;
    if (object.handle !== "ui-element") return false;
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
    // `cssText` is the element's style attribute (the entry compiler's
    // `compileUiStyleString`).
    if (view === "style" && name === "cssText")
        return store.lowered
            ? `${uiSetAttributeCpp(engine, object.cpp, stringLiteral("style"), chosenLoweringCpp(store.lowered, text))};`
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
            audited: store.auditedStyle,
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
    // A form control's state, and the boolean attributes the entry
    // compiler reflects (`ELEMENT_BOOLEANS`), from a value held as a
    // boolean.
    const flag = view === "element" ? ELEMENT_BOOLEANS.get(name) : undefined;
    if (flag) {
        const tag = declaredTag(object);
        if (tag !== undefined && flag.tags && !flag.tags.includes(tag))
            refused(flag.refusal);
        const on =
            holdsOnly(unview(value.expression).type, ["boolean"]) &&
            value.asBoolean
                ? value.asBoolean()
                : refused(
                      `A store of a value not held as a boolean to the DOM property ${name} is not spelled yet.`,
                  );
        return `${
            name === "checked"
                ? uiSetCheckedCpp(engine, object.cpp, on)
                : name === "selected"
                  ? uiSetSelectedCpp(engine, object.cpp, on)
                  : uiSetBooleanAttributeCpp(
                        engine,
                        object.cpp,
                        stringLiteral(name),
                        on,
                    )
        };`;
    }
    // A download anchor, as the entry compiler stores it: its object URL
    // (`URL.createObjectURL`'s) and its file name.
    if (
        name === "href" &&
        declaresTags(object, ["a", "area"]) &&
        objectUrlRead(value.expression)
    )
        return `${uiSetDownloadUrlCpp(engine, object.cpp, `bbl::ir::object_url_handle(${text()})`)};`;
    if (name === "download" && declaresTags(object, ["a", "area"]))
        return `${uiSetDownloadNameCpp(engine, object.cpp, text())};`;
    // A created input's type a known one, as the entry compiler stores it:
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
        const accept =
            typeof given === "string"
                ? given
                : refused(
                      "A file input's accept is a string generation knows.",
                  );
        return `${uiSetFileAcceptCpp(engine, object.cpp, stringLiteral(validateFileAccept({ fail: (_node, message) => refused(message) }, accept, node)))};`;
    }
    // A link's href: its navigation installed, then its attribute, as the
    // entry compiler stores it (the reach read the location at run time).
    if (
        name === "href" &&
        (store.pageLink || declaresTags(object, ["a", "area"]))
    )
        return `${store.linkNavigation(engine)}; ${uiSetAttributeCpp(engine, object.cpp, stringLiteral("href"), text())};`;
    // A form control's value, as the entry compiler stores it.
    if (name === "value" && declaresTags(object, UI_FORM_VALUE_TAGS)) {
        if (createdFileInput(object))
            refused("A file input's value is not spelled yet.");
        return `${uiSetFormValueCpp(engine, object.cpp, text())};`;
    }
    // A tabIndex, as the entry compiler stores it: a canvas keeps its own.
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
    // An img's src, its sources packaged: the source the run selects, as
    // the entry compiler's `emitUiImageSource` sets it.
    if (name === "src" && declaresTags(object, ["img"]))
        return store.imageSource
            ? `${uiSetAttributeCpp(engine, object.cpp, stringLiteral("src"), store.imageSource.literal === undefined ? text() : stringLiteral(store.imageSource.literal))};`
            : refused(
                  "An img's src is a string generation knows, a choice of them, or a host element's dataset value no source writes, here.",
              );
    if (name === "innerHTML" && store.authored !== undefined)
        return authoredMarkupCpp(engine, object.cpp, store.authored, text);
    if (name === "innerHTML" && store.lowered !== undefined)
        return `${uiSetInnerRmlCpp(engine, object.cpp, chosenLoweringCpp(store.lowered, text))};`;
    if (name === "textContent" || name === "innerText")
        return [
            ...(store.styleSheet?.(engine, object.cpp) ?? []),
            `${uiSetTextCpp(engine, object.cpp, text())};`,
        ].join(" ");
    const reflected = UI_REFLECTED_ATTRIBUTES.get(name);
    // An IDL attribute with a setter of its own (a script's or a video's
    // src) where the element may declare it, as the entry compiler's
    // `uiIdlAttribute` finds it; another element's is its attribute.
    const declared = declaredTags(object);
    const idl = UI_IDL_ATTRIBUTES.get(name)?.some(
        (attribute) =>
            !attribute.tags ||
            attribute.refusedElsewhere ||
            declared === undefined ||
            [...declared].some((tag) => attribute.tags!.includes(tag)),
    );
    // A link's navigation and an input's type are the entry compiler's,
    // by what it knows of the element; another element's type (a button's)
    // is its attribute.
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
    /** Whether generation audited its known value as the entry compiler does (the reach's). */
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
    engine: string,
): string | undefined {
    return object.handle === "ui-element" && viewOf(object) === "dataset"
        ? `${uiRemoveAttributeCpp(engine, object.cpp, stringLiteral(uiDatasetAttribute(name)))};`
        : undefined;
}

/**
 * Why a style property (its CSS name) refuses by the reviewed retained-UI
 * surface (`auditUiStylePropertyName`), or undefined where it passes.
 */
export function uiStyleSurfaceRefusal(css: string): string | undefined {
    if (isCustomStyleProperty(css)) return undefined;
    if (DEGRADED_UI_STYLE_PROPERTIES.has(css))
        return `The style property ${css}, which the entry compiler accepts degraded, is not spelled yet.`;
    if (
        !INERT_UI_STYLE_PROPERTIES.has(css) &&
        !PROJECTED_UI_STYLE_PROPERTIES.has(css)
    )
        return `The style property ${css} is outside the reviewed retained-UI surface.`;
    return undefined;
}

/**
 * A style write, as statements, as the entry compiler
 * writes it (`ui-style-properties.ts`): a property of the reviewed
 * surface, its value rewritten into RmlUi's grammar when the projection
 * rewrites a known one, a shorthand's omitted longhands reset first. What
 * the entry compiler audits or packages at generation, or records as
 * degraded, refuses.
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
            `A known value of the style property ${css}, which the entry compiler audits at generation, is not spelled yet.`,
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
