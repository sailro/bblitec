import type ts from "typescript";
import {
    UI_IDL_ATTRIBUTES,
    UI_REFLECTED_ATTRIBUTES,
    uiSetAttributeCpp,
    uiSetDeclaredAttributeCpp,
    uiSetTextCpp,
} from "../compiler/ui-operations.js";
import { declaredInDomLibrary, libraryName } from "../compiler/symbols.js";
import {
    DEGRADED_UI_STYLE_PROPERTIES,
    INERT_UI_STYLE_PROPERTIES,
    PROJECTED_UI_STYLE_PROPERTIES,
    UI_LOWERED_STYLE_VALUES,
    UI_SHORTHAND_RESETS,
    auditsUiStyleValue,
    cssStylePropertyName,
    nativeUiStyleProperty,
    rewrittenUiStyleValue,
    uiBackgroundShorthandCpp,
    uiSetStylePropertyCpp,
} from "../compiler/ui-style-properties.js";
import { UI_BORDER_IMAGE_LONGHANDS } from "../ui-border-image.js";
import { stringLiteral } from "../cpp-literals.js";
import { unview } from "./engine.js";
import type { EngineOperand, EngineSpelled } from "./emit-engine.js";
import { refuse, refusalOrigin } from "./refusal.js";

/** Refuses a DOM construct the IR does not spell yet: the browser's work. */
function refuseDom(node: ts.Node, message: string): never {
    return refusalOrigin("browser", () => refuse(node, message));
}

/**
 * A property read of a retained UI element (a DOM node the program
 * holds), or undefined for another handle's. An element's `classList` is
 * the element itself: the class list's operations take it.
 */
export function uiElementRead(
    object: EngineOperand,
    name: string,
    node: ts.Node,
): EngineSpelled | undefined {
    if (object.handle !== "ui-element") return undefined;
    // An element's class list and style declaration are the element.
    if (
        !isStyleDeclaration(object) &&
        (name === "classList" || name === "style")
    )
        return { cpp: object.cpp, handle: "ui-element" };
    return refuseDom(
        node,
        `The DOM property ${name} of ${isStyleDeclaration(object) ? "a style declaration" : "an element"} is not spelled yet.`,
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
    readonly node: ts.Node;
    readonly compound: boolean;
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
    const text = (): string =>
        store.string
            ? value.cpp
            : refused(
                  `A store of a value not held as a string to the DOM property ${name} is not spelled yet.`,
              );
    if (isStyleDeclaration(object)) return styleWrite(store, text, refused);
    if (name === "textContent" || name === "innerText")
        return `${uiSetTextCpp(engine, object.cpp, text())};`;
    const reflected = UI_REFLECTED_ATTRIBUTES.get(name);
    // A link's navigation and an input's type are the entry compiler's,
    // by what it knows of the element.
    if (
        !reflected ||
        UI_IDL_ATTRIBUTES.has(name) ||
        reflected.attribute === "href" ||
        reflected.attribute === "type"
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

/** Whether a ui-element handle is an element's style declaration (`element.style`). */
function isStyleDeclaration(object: EngineOperand): boolean {
    const symbol = object.expression.type.getSymbol();
    return (
        symbol !== undefined &&
        declaredInDomLibrary(symbol) &&
        libraryName(symbol) === "CSSStyleDeclaration"
    );
}

/**
 * `element.style.<property> = value`, as the entry compiler writes it
 * (`ui-style-properties.ts`): a property of the reviewed surface, its
 * value rewritten into RmlUi's grammar when the projection rewrites a
 * known one, a shorthand's omitted longhands reset first. What the entry
 * compiler audits or packages at generation, or records as degraded,
 * refuses.
 */
function styleWrite(
    store: UiElementStore,
    text: () => string,
    refused: (message: string) => never,
): string {
    const { object, name, value, engine } = store;
    const css = cssStylePropertyName(name);
    const native = nativeUiStyleProperty(name);
    if (DEGRADED_UI_STYLE_PROPERTIES.has(css))
        refused(
            `The style property ${css}, which the entry compiler accepts degraded, is not spelled yet.`,
        );
    if (
        !INERT_UI_STYLE_PROPERTIES.has(css) &&
        !PROJECTED_UI_STYLE_PROPERTIES.has(css)
    )
        refused(
            `The style property ${css} is outside the reviewed retained-UI surface.`,
        );
    if (native === "border-image" || UI_BORDER_IMAGE_LONGHANDS.has(native))
        refused(
            `A style write of ${css}, whose image is packaged, is not spelled yet.`,
        );
    const written = unview(value.expression);
    const known =
        written.kind === "constant" && typeof written.value === "string"
            ? written.value
            : undefined;
    if (known !== undefined && known !== "" && auditsUiStyleValue(native))
        refused(
            `A known value of the style property ${css}, which the entry compiler audits at generation, is not spelled yet.`,
        );
    const style = (cpp: string): string =>
        uiSetStylePropertyCpp(engine, object.cpp, stringLiteral(native), cpp);
    // A value the projection rewrites is rewritten when it is known.
    const spelled =
        known !== undefined && UI_LOWERED_STYLE_VALUES.has(native)
            ? stringLiteral(rewrittenUiStyleValue(native, known))
            : text();
    if (name === "background") {
        const statements = (shorthand: string): string =>
            uiBackgroundShorthandCpp(
                engine,
                object.cpp,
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
            `${uiSetStylePropertyCpp(engine, object.cpp, stringLiteral(nativeUiStyleProperty(longhand)), stringLiteral(initial))};`,
    );
    if (resets.length === 0) return `${style(spelled)};`;
    return known === undefined
        ? `[&](const std::string& value) { ${resets.join(" ")} ${style("value")}; }(${spelled});`
        : `${resets.join(" ")} ${style(spelled)};`;
}
