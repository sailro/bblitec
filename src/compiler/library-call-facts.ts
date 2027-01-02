/** What a default-library static or global does with what it is handed. */
export interface LibraryCallFacts {
    /**
     * Every argument only read, or the first written and the rest read;
     * absent when the table does not answer (the readers' default: may write).
     */
    readonly arguments?: "reads" | "writes-first";
    /** Whether the result may be, or hold, an argument. */
    readonly result: "computed" | "holds";
    /** The answer is a conversion of the arguments alone. */
    readonly converts?: true;
}

const reads = (result: LibraryCallFacts["result"]): LibraryCallFacts => ({
    arguments: "reads",
    result,
});
const converts: LibraryCallFacts = {
    arguments: "reads",
    result: "computed",
    converts: true,
};
const writesFirst: LibraryCallFacts = {
    arguments: "writes-first",
    result: "holds",
};

/**
 * The language library's statics and globals, by `libraryCallName`: one
 * table for the argument effects (parameter-effects.ts), what a result holds
 * (kept-values.ts), which answers only convert their arguments
 * (evaluation-order.ts) and which calls keep nothing (ir/storage-flow.ts). A
 * call it does not name may write its arguments and hold them. Methods'
 * result facts are {@link ARGUMENT_HOLDING_METHODS}.
 */
export const LIBRARY_CALL_FACTS: ReadonlyMap<string, LibraryCallFacts> =
    new Map<string, LibraryCallFacts>([
        ["Array.from", reads("holds")],
        ["Array.isArray", reads("computed")],
        ["Array.of", reads("holds")],
        ["ArrayBuffer.isView", reads("holds")],
        ["Atomics.add", writesFirst],
        ["Atomics.and", writesFirst],
        ["Atomics.compareExchange", writesFirst],
        ["Atomics.exchange", writesFirst],
        ["Atomics.load", reads("holds")],
        ["Atomics.or", writesFirst],
        ["Atomics.store", writesFirst],
        ["Atomics.sub", writesFirst],
        ["Atomics.xor", writesFirst],
        ["BigInt", reads("holds")],
        ["Boolean", converts],
        ["console.debug", reads("computed")],
        ["console.error", reads("computed")],
        ["console.info", reads("computed")],
        ["console.log", reads("computed")],
        ["console.warn", reads("computed")],
        ["JSON.parse", { result: "computed" }],
        ["JSON.stringify", reads("computed")],
        ["Number", converts],
        ["Number.isFinite", reads("holds")],
        ["Number.isInteger", reads("holds")],
        ["Number.isNaN", reads("holds")],
        ["Number.isSafeInteger", reads("holds")],
        ["Number.parseFloat", reads("holds")],
        ["Number.parseInt", reads("holds")],
        ["Object.assign", writesFirst],
        ["Object.create", reads("holds")],
        ["Object.defineProperties", writesFirst],
        ["Object.defineProperty", writesFirst],
        ["Object.entries", reads("holds")],
        ["Object.freeze", writesFirst],
        ["Object.fromEntries", reads("holds")],
        ["Object.getOwnPropertyDescriptor", reads("holds")],
        ["Object.getOwnPropertyDescriptors", reads("holds")],
        ["Object.getOwnPropertyNames", reads("computed")],
        ["Object.getOwnPropertySymbols", reads("holds")],
        ["Object.getPrototypeOf", reads("holds")],
        ["Object.hasOwn", reads("computed")],
        ["Object.is", reads("computed")],
        ["Object.isExtensible", reads("holds")],
        ["Object.isFrozen", reads("computed")],
        ["Object.isSealed", reads("holds")],
        ["Object.keys", reads("computed")],
        ["Object.preventExtensions", writesFirst],
        ["Object.prototype.hasOwnProperty", reads("computed")],
        ["Object.prototype.propertyIsEnumerable", reads("computed")],
        ["Object.seal", writesFirst],
        ["Object.setPrototypeOf", writesFirst],
        ["Object.values", reads("holds")],
        ["Promise.all", reads("holds")],
        ["Promise.allSettled", reads("holds")],
        ["Promise.any", reads("holds")],
        ["Promise.race", reads("holds")],
        ["Promise.resolve", reads("holds")],
        ["Reflect.defineProperty", writesFirst],
        ["Reflect.deleteProperty", writesFirst],
        ["Reflect.get", reads("holds")],
        ["Reflect.getOwnPropertyDescriptor", reads("holds")],
        ["Reflect.getPrototypeOf", reads("holds")],
        ["Reflect.has", reads("holds")],
        ["Reflect.isExtensible", reads("holds")],
        ["Reflect.ownKeys", reads("holds")],
        ["Reflect.set", writesFirst],
        ["Reflect.setPrototypeOf", writesFirst],
        ["String", converts],
        ["isFinite", converts],
        ["isNaN", converts],
        ["parseFloat", converts],
        ["parseInt", converts],
        ["reject", reads("holds")],
        ["resolve", reads("holds")],
        ["structuredClone", reads("computed")],
    ]);

/** The platform's calls that take a structured clone of what they are given: what they give back later is no object of it, and none of its functions. */
export const STRUCTURED_CLONE_CALLS: ReadonlySet<string> = new Set([
    "BroadcastChannel.prototype.postMessage",
    "DedicatedWorkerGlobalScope.prototype.postMessage",
    "History.prototype.pushState",
    "History.prototype.replaceState",
    "IDBCursor.prototype.update",
    "IDBObjectStore.prototype.add",
    "IDBObjectStore.prototype.put",
    "MessagePort.prototype.postMessage",
    "Worker.prototype.postMessage",
    "postMessage",
]);

/** The platform's properties that give a structured clone, by the interface declaring them. */
export const STRUCTURED_CLONE_PROPERTIES: ReadonlySet<string> = new Set([
    "History.state",
    "IDBCursor.key",
    "IDBCursor.primaryKey",
    "IDBCursorWithValue.value",
    "IDBRequest.result",
    "MessageEvent.data",
]);

/** What a library container's method does to the container, and to what it is given. */
export interface ContainerMethodFacts {
    /** Whether it leaves the elements as they are, adds what it is given, takes some away or moves them. */
    readonly receiver: "reads" | "stores" | "removes" | "moves";
    /** Its answer is a boolean, a number, a string or none: neither the container, an element nor an iterator of them. */
    readonly computed?: true;
    /** It calls a function it is given. */
    readonly calls?: true;
    /** The storage flow (ir/storage-flow.ts) follows what it answers of the container. */
    readonly followed?: true;
}

const CONTAINER_READ: ContainerMethodFacts = { receiver: "reads" };
const CONTAINER_ELEMENTS: ContainerMethodFacts = {
    receiver: "reads",
    followed: true,
};
const CONTAINER_MOVE: ContainerMethodFacts = {
    receiver: "moves",
    followed: true,
};
const CONTAINER_TAKE: ContainerMethodFacts = {
    receiver: "removes",
    followed: true,
};
const CONTAINER_TEST: ContainerMethodFacts = {
    receiver: "reads",
    computed: true,
};
const CONTAINER_WALK: ContainerMethodFacts = { receiver: "reads", calls: true };
const CONTAINER_STORE: ContainerMethodFacts = { receiver: "stores" };
const CONTAINER_REMOVAL: ContainerMethodFacts = {
    receiver: "removes",
    computed: true,
};

/**
 * The methods of the library's containers, by the intrinsic's name: the one
 * table for which of them change an array's slots, store what they are given
 * or keep nothing of it (`keepsNothing`).
 */
export const CONTAINER_METHOD_FACTS: ReadonlyMap<string, ContainerMethodFacts> =
    new Map<string, ContainerMethodFacts>([
        ["Array.prototype.at", CONTAINER_ELEMENTS],
        ["Array.prototype.concat", CONTAINER_ELEMENTS],
        ["Array.prototype.copyWithin", CONTAINER_MOVE],
        ["Array.prototype.entries", CONTAINER_ELEMENTS],
        ["Array.prototype.every", CONTAINER_WALK],
        ["Array.prototype.fill", CONTAINER_STORE],
        ["Array.prototype.filter", CONTAINER_WALK],
        ["Array.prototype.find", CONTAINER_WALK],
        ["Array.prototype.findIndex", CONTAINER_WALK],
        ["Array.prototype.findLast", CONTAINER_WALK],
        ["Array.prototype.findLastIndex", CONTAINER_WALK],
        ["Array.prototype.flat", CONTAINER_READ],
        ["Array.prototype.flatMap", CONTAINER_WALK],
        ["Array.prototype.forEach", CONTAINER_WALK],
        ["Array.prototype.includes", CONTAINER_TEST],
        ["Array.prototype.indexOf", CONTAINER_TEST],
        ["Array.prototype.join", CONTAINER_TEST],
        ["Array.prototype.keys", CONTAINER_ELEMENTS],
        ["Array.prototype.lastIndexOf", CONTAINER_TEST],
        ["Array.prototype.map", CONTAINER_WALK],
        ["Array.prototype.pop", CONTAINER_TAKE],
        ["Array.prototype.push", CONTAINER_STORE],
        ["Array.prototype.reduce", CONTAINER_WALK],
        ["Array.prototype.reduceRight", CONTAINER_WALK],
        ["Array.prototype.reverse", CONTAINER_MOVE],
        ["Array.prototype.shift", CONTAINER_TAKE],
        ["Array.prototype.slice", CONTAINER_ELEMENTS],
        ["Array.prototype.some", CONTAINER_WALK],
        ["Array.prototype.sort", { receiver: "moves", calls: true }],
        ["Array.prototype.splice", CONTAINER_STORE],
        ["Array.prototype.toLocaleString", CONTAINER_TEST],
        ["Array.prototype.toReversed", CONTAINER_READ],
        ["Array.prototype.toSorted", CONTAINER_WALK],
        ["Array.prototype.toSpliced", CONTAINER_READ],
        ["Array.prototype.toString", CONTAINER_TEST],
        ["Array.prototype.unshift", CONTAINER_STORE],
        ["Array.prototype.values", CONTAINER_ELEMENTS],
        ["Array.prototype.with", CONTAINER_READ],
        ["Map.prototype.clear", CONTAINER_REMOVAL],
        ["Map.prototype.delete", CONTAINER_REMOVAL],
        ["Map.prototype.entries", CONTAINER_ELEMENTS],
        ["Map.prototype.forEach", CONTAINER_WALK],
        ["Map.prototype.get", CONTAINER_ELEMENTS],
        ["Map.prototype.has", CONTAINER_TEST],
        ["Map.prototype.keys", CONTAINER_ELEMENTS],
        ["Map.prototype.set", CONTAINER_STORE],
        ["Map.prototype.values", CONTAINER_ELEMENTS],
        ["Set.prototype.add", CONTAINER_STORE],
        ["Set.prototype.clear", CONTAINER_REMOVAL],
        ["Set.prototype.delete", CONTAINER_REMOVAL],
        ["Set.prototype.entries", CONTAINER_ELEMENTS],
        ["Set.prototype.forEach", CONTAINER_WALK],
        ["Set.prototype.has", CONTAINER_TEST],
        ["Set.prototype.keys", CONTAINER_ELEMENTS],
        ["Set.prototype.values", CONTAINER_ELEMENTS],
        ["WeakMap.prototype.delete", CONTAINER_REMOVAL],
        ["WeakMap.prototype.get", CONTAINER_ELEMENTS],
        ["WeakMap.prototype.has", CONTAINER_TEST],
        ["WeakMap.prototype.set", CONTAINER_STORE],
        ["WeakSet.prototype.add", CONTAINER_STORE],
        ["WeakSet.prototype.delete", CONTAINER_REMOVAL],
        ["WeakSet.prototype.has", CONTAINER_TEST],
    ]);

/** Whether a library operation neither keeps, calls nor changes what it is given. */
export function keepsNothing(name: string): boolean {
    const facts = LIBRARY_CALL_FACTS.get(name);
    const method = CONTAINER_METHOD_FACTS.get(name);
    return (
        (method?.computed === true && !method.calls) ||
        (facts?.arguments === "reads" && facts.result === "computed")
    );
}

/** Whether the storage flow follows all a container's method stores and answers, which calls nothing. */
export function isFollowed(name: string): boolean {
    const method = CONTAINER_METHOD_FACTS.get(name);
    return (
        method !== undefined &&
        (method.receiver === "stores" ||
            method.followed === true ||
            keepsNothing(name))
    );
}

/**
 * Library methods whose result holds an argument: a new array or
 * collection holding it, or the receiver it was stored into. Any other
 * library object's method computes its result.
 */
export const ARGUMENT_HOLDING_METHODS: ReadonlySet<string> = new Set([
    "add",
    "concat",
    "fill",
    "set",
    "toSpliced",
    "with",
]);
