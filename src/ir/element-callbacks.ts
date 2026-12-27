/** What a library operation does with the callback it calls with each element of what it reads. */
interface ElementCallback {
    /**
     * What becomes of what the callback returns: dropped, tested, compared,
     * an element of the result, a list of them, or what a `reduce`
     * accumulates, which it is given first.
     */
    readonly returns:
        "void" | "truthy" | "number" | "element" | "list" | "accumulator";
    /** What it is given after the element, where that is not its index. */
    readonly second?: "element" | "key";
    /** Whether a native array's method calls it, its first argument, directly. */
    readonly native?: true;
    /**
     * How far the analyses follow an array's elements through it: its
     * `call`; the handle its first parameter takes, an `element`; and the
     * native receiver, which the call keeps `tracked`.
     */
    readonly follows?: "call" | "element" | "tracked";
}

const TESTED_ELEMENT: ElementCallback = {
    returns: "truthy",
    native: true,
    follows: "tracked",
};

/** The library operations calling a callback with each element, and what they do with it. */
export const ELEMENT_CALLBACK_ROLES: ReadonlyMap<string, ElementCallback> =
    new Map<string, ElementCallback>([
        [
            "Array.prototype.forEach",
            { returns: "void", native: true, follows: "tracked" },
        ],
        [
            "Array.prototype.map",
            { returns: "element", native: true, follows: "tracked" },
        ],
        ["Array.prototype.filter", TESTED_ELEMENT],
        ["Array.prototype.some", TESTED_ELEMENT],
        ["Array.prototype.every", TESTED_ELEMENT],
        ["Array.prototype.find", TESTED_ELEMENT],
        ["Array.prototype.findIndex", TESTED_ELEMENT],
        [
            "Array.prototype.flatMap",
            { returns: "list", native: true, follows: "element" },
        ],
        ["Array.prototype.findLast", { returns: "truthy", follows: "call" }],
        [
            "Array.prototype.findLastIndex",
            { returns: "truthy", follows: "call" },
        ],
        [
            "Array.prototype.sort",
            { returns: "number", second: "element", native: true },
        ],
        ["Array.prototype.reduce", { returns: "accumulator", native: true }],
        [
            "Array.prototype.reduceRight",
            { returns: "accumulator", native: true },
        ],
        ["Array.from", { returns: "element" }],
        ["Set.prototype.forEach", { returns: "void", second: "element" }],
        ["Map.prototype.forEach", { returns: "void", second: "key" }],
    ]);
