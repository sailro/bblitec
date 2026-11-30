import type ts from "typescript";
import type { EngineOperand, EngineSpelled } from "./emit-engine.js";
import { refuse, refusalOrigin } from "./refusal.js";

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
    return refusalOrigin("browser", () =>
        refuse(
            node,
            `The DOM property ${name} of an element is not spelled yet.`,
        ),
    );
}

/** A property store on a retained UI element, which refuses; false for another handle's. */
export function uiElementWrite(
    object: EngineOperand,
    name: string,
    node: ts.Node,
): false {
    if (object.handle !== "ui-element") return false;
    return refusalOrigin("browser", () =>
        refuse(
            node,
            `A store to the DOM property ${name} of an element is not spelled yet.`,
        ),
    );
}
