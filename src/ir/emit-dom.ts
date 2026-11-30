import type ts from "typescript";
import {
    UI_IDL_ATTRIBUTES,
    UI_REFLECTED_ATTRIBUTES,
    uiSetAttributeCpp,
    uiSetDeclaredAttributeCpp,
    uiSetTextCpp,
} from "../compiler/ui-operations.js";
import { stringLiteral } from "../cpp-literals.js";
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
    if (name === "classList") return { cpp: object.cpp, handle: "ui-element" };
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
