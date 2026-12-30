import ts from "typescript";
import {
    BIGINT_ARRAY_KINDS,
    TYPED_ARRAY_KINDS,
} from "../compiler/data-types/typed-arrays.js";
import { declaredIn, libraryName } from "../compiler/symbols.js";
import {
    SCALAR_KINDS,
    holdsOnly,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import { engineHandleKind } from "./storage-types.js";

/** What a type says of a value: it holds no object, one of a class whose objects hold no other (`LEAF_CLASSES`), one of the engine or of the platform, or any. */
export type Holding = "none" | "leaf" | "engine" | "platform" | "plain";

/** The library classes whose objects hold no other. */
export const LEAF_CLASSES: ReadonlySet<string> = new Set([
    ...TYPED_ARRAY_KINDS.keys(),
    ...BIGINT_ARRAY_KINDS.keys(),
    "ArrayBuffer",
    "SharedArrayBuffer",
    "DataView",
    "Date",
    "RegExp",
]);

/** Whether a type says that a value holds no literal of the program's, itself or in it. */
export const holdsNoLiteral = (type: ts.Type): boolean =>
    ["none", "leaf"].includes(holdingOf(type));

const holdings = new WeakMap<ts.Type, Holding>();
export function holdingOf(type: ts.Type): Holding {
    let holding = holdings.get(type);
    if (holding === undefined)
        holdings.set(type, (holding = computeHolding(type)));
    return holding;
}
function computeHolding(type: ts.Type): Holding {
    // What a value is asserted to be to pass anywhere.
    if ((type.flags & ts.TypeFlags.Never) !== 0) return "plain";
    if (holdsOnly(type, SCALAR_KINDS)) return "none";
    const objects = unionMembers(type).filter(
        (member) =>
            !SCALAR_KINDS.includes(valueKindOf(member)) &&
            !LEAF_CLASSES.has(libraryName(member) ?? ""),
    );
    if (objects.length === 0) return "leaf";
    if (objects.every((member) => engineHandleKind(member) !== undefined))
        return "engine";
    return objects.every(isPlatformObject) ? "platform" : "plain";
}

/** Whether a type is a platform object's: one the platform's library declares a global for, as it does for no dictionary a literal is, or extends such a one (`ChildNode`). */
function isPlatformObject(type: ts.Type): boolean {
    // The global object is a `Window` and what the program declares.
    if (type.isIntersection()) return type.types.some(isPlatformObject);
    const symbol = type.getSymbol();
    return (
        symbol !== undefined &&
        declaredIn(symbol, "dom", "webgpu") &&
        ((symbol.flags & ts.SymbolFlags.Value) !== 0 ||
            (type.getBaseTypes()?.some(isPlatformObject) ?? false))
    );
}
