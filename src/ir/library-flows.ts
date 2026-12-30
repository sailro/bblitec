import ts from "typescript";
import { ERROR_CONSTRUCTORS } from "../compiler/error-values.js";
import {
    CONTAINER_METHOD_FACTS,
    LIBRARY_CALL_FACTS,
    STRUCTURED_CLONE_CALLS,
} from "../compiler/library-call-facts.js";
import { declaredInDomLibrary, libraryName } from "../compiler/symbols.js";
import {
    PRIMITIVE_KINDS,
    isArrayOrTupleType,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import { ITERATOR_FIELD } from "./model.js";
import { ARGUMENTS_OBJECT } from "./synthetic-intrinsics.js";
import {
    ELEMENTS,
    EVERY,
    INDEXED,
    KEYS,
    NAMES,
    RECEIVER,
    RESULT,
    SETTLED,
    argumentKey,
    argumentOf,
    type MadeObject,
    type ObjectKind,
    type Place,
    type ValueFlows,
} from "./value-flows.js";
import { LEAF_CLASSES, holdingOf, holdsNoLiteral } from "./value-holdings.js";

/** The most parameters the library function a spread argument may fill names, a last one taking the rest aside. */
const MOST_PARAMETERS = 4;

/** The methods the language and the platform call on the objects holding them. */
const CALLED_METHODS = [
    ITERATOR_FIELD,
    "handleEvent",
    "next",
    "return",
    "toJSON",
    "toString",
    "valueOf",
];

/** What a generator's `next(value)` passes in. */
export const SENT = "@sent";

/** Library owners whose operations hand none of their arguments out. */
const PURE_OWNERS =
    /^(?:Math|Number|String|Boolean|BigInt|Symbol|Date|Intl|JSON|RegExp|console|performance)\b/;
const CONTAINER_METHOD =
    /^(Array|Map|Set|WeakMap|WeakSet)\.prototype\.([A-Za-z]+)$/;
/** The library's names of a function's own methods, by what it calls. */
const FUNCTION_KIND = /^(?:Callable|Newable)Function\./;
const ITERATOR_STEP =
    /^(Async)?\w*(?:Iterator|Generator)\w*\.prototype\.(?:next|return|throw)$/;
/** The library classes a call may be of where no type says whose method it is, and the methods of those that are no collection. */
const UNTYPED_OWNERS = [
    "Array",
    "Map",
    "Set",
    "WeakMap",
    "WeakSet",
    "Function",
    "Iterator",
    "Promise",
    "WeakRef",
];
const VALUE_METHODS: ReadonlySet<string> = new Set([
    "Function.prototype.apply",
    "Function.prototype.bind",
    "Function.prototype.call",
    "Iterator.prototype.next",
    "Iterator.prototype.return",
    "Iterator.prototype.throw",
    "Promise.prototype.catch",
    "Promise.prototype.finally",
    "Promise.prototype.then",
    "WeakRef.prototype.deref",
]);

/** The library's methods of a name that hand out, store or call with what they are given. */
export const untypedMethods = (name: string): readonly string[] =>
    UNTYPED_OWNERS.map((owner) => `${owner}.prototype.${name}`).filter(
        (method) =>
            CONTAINER_METHOD_FACTS.has(method) || VALUE_METHODS.has(method),
    );

/** An argument's place, none for a value holding no object, and whether it is spread. */
export interface Passed {
    readonly held: Place | undefined;
    readonly type: ts.Type;
    readonly spread: boolean;
    /** Whether what holds it is given what its call answers it by (`TakenValues`). */
    readonly taken?: boolean | undefined;
    /** What the source says of it, where a call may read it off the argument itself. */
    readonly form?: () => ArgumentForm;
}

export interface ArgumentForm {
    /** Whether it makes an object of its own. */
    readonly made?: boolean;
    /** The names of an object literal's fields, where it has no other. */
    readonly fields?: readonly string[] | undefined;
    /** The names it may be as a key. */
    readonly names?: readonly string[] | undefined;
    /** The type of each element of a tuple's literal. */
    readonly elements?: readonly ts.Type[] | undefined;
}

const isFunctionType = (type: ts.Type): boolean =>
    type.getCallSignatures().length > 0;

/**
 * What the language's library and the platform do with the objects they are
 * given: what each call stores, hands its callbacks and answers, for code
 * whose flows a walk of its own finds.
 */
export function libraryFlows(flows: ValueFlows) {
    const place = (): Place => flows.place();
    const made = (kind?: ObjectKind): Place =>
        flows.holding(flows.object(kind));
    /** An object the program did not make, which stands for all it holds at any depth. */
    const opaque = (kind?: ObjectKind): Place => {
        const object = made(kind);
        for (const key of [NAMES, SETTLED, KEYS])
            flows.store(object, key, object);
        const held = place();
        flows.flow(object, held);
        return held;
    };
    // Whatever one of the platform's objects holds before a store is another.
    const platform: Place = flows.holding(
        flows.object(undefined, { gives: () => platform }),
    );
    /** One object for all of the classes whose objects hold no other (`LEAF_CLASSES`), but for what the program puts in one untyped. */
    const leaves = made();
    flows.write(leaves);
    /** The places of the hosts' own objects, and of the leaves. */
    const hosts = new Set([platform, leaves]);
    const isHost = (held: Place): boolean => hosts.has(held);
    const flow = (from: Place | undefined, to: Place | undefined): void =>
        flows.flow(from, to);
    const read = (held: Place, key: string): Place => flows.read(held, key);
    /** The objects of the program's a place holds. */
    const programs = new Map<Place, Place>();
    const programsOf = (held: Place): Place => {
        let own = programs.get(held);
        if (!own) {
            own = flows.place((object) => object.host === undefined);
            programs.set(held, own);
            flow(held, own);
        }
        return own;
    };
    const sorted = new Map<string, Map<Place, Place>>();
    /** The objects a place holds of the kinds one name stands for. */
    const sort = (
        held: Place,
        name: string,
        admits: (kind: ObjectKind | undefined) => boolean,
    ): Place => {
        let places = sorted.get(name);
        if (!places) sorted.set(name, (places = new Map<Place, Place>()));
        let own = places.get(held);
        if (!own) {
            own = flows.place(({ kind }) => admits(kind));
            places.set(held, own);
            flow(held, own);
        }
        return own;
    };
    /** Those a method of one of the library's collections may take. */
    const collectionsOf = (held: Place, owner: string): Place =>
        sort(
            held,
            owner,
            (kind) =>
                kind === undefined ||
                kind === owner ||
                (kind === "json" && owner === "Array"),
        );
    /** Those the library iterates. */
    const iterablesOf = (held: Place): Place =>
        sort(held, "iterable", (kind) => kind !== "record");
    const recordsOf = (held: Place): Place =>
        sort(held, "record", (kind) => kind === "record");
    /** The objects of the program's a place holds, and every one in them, at any depth. */
    const insides = new Map<Place, Place>();
    const inside = (held: Place): Place => {
        let all = insides.get(held);
        if (!all) {
            insides.set(held, (all = place()));
            flow(programsOf(held), all);
            for (const key of [EVERY, SETTLED, KEYS])
                flow(programsOf(read(all, key)), all);
        }
        return all;
    };
    const thrown = place();
    /** The errors of each library class: no literal is one, so all of a class are one object. */
    const errors = new Map<string, Place>();
    /** What the program gave the platform, which its properties may give back. */
    const kept = place();
    /** What code the analysis does not follow may change, at any depth. */
    const unknown = flows.object();
    const hidden = flows.place((object) => object.host === undefined);
    flow(flows.holding(unknown), hidden);
    /** A function giving `to` each argument of its calls. */
    const givingTo = (object: MadeObject, to: Place): void => {
        object.given = (key, value) => {
            if (argumentOf(key)) flows.flow(value, to);
        };
    };
    givingTo(unknown, hidden);
    flows.write(hidden);
    for (const key of [EVERY, SETTLED, KEYS, RESULT])
        flows.flow(flows.read(hidden, key), hidden);
    flows.store(hidden, argumentKey(0, true), hidden);

    /** The literals `Object.freeze` takes as they are made: no store changes one. */
    const frozen = new Set<MadeObject>();
    /** The class instances and functions, which are no literal. */
    const others = new Set<MadeObject>(leaves.holds);

    /** What a call of the functions a place holds answers; `answered`, the key of it. */
    const call = (
        callee: Place,
        receiver: Place | undefined,
        given: readonly (Place | undefined)[],
        answered = RESULT,
    ): Place => {
        flows.store(callee, RECEIVER, receiver);
        for (const [index, held] of given.entries())
            flows.store(callee, argumentKey(index), held);
        return read(callee, answered);
    };
    /** Gives the objects of a place the properties of another's (`ValueFlows.copy`), a method the language or the platform calls being one of theirs. */
    const copy = (
        from: Place,
        to: Place,
        names?: readonly string[],
        after?: readonly string[],
    ): void => {
        flows.copy(from, to, names, after);
        for (const name of CALLED_METHODS)
            if (!names || names.includes(name))
                flows.store(read(to, name), RECEIVER, to);
    };
    const run = (
        callee: Place | undefined,
        receiver: Place | undefined,
        given: readonly Passed[],
        answered = RESULT,
    ): Place | undefined => {
        if (!callee) return undefined;
        const spread = given.findIndex((each) => each.spread);
        const named = spread < 0 ? given : given.slice(0, spread);
        for (const each of given.slice(named.length))
            flows.store(
                callee,
                argumentKey(named.length, true),
                each.spread ? iterated(each.held, each.type) : each.held,
            );
        return call(
            callee,
            receiver,
            named.map(({ held }) => held),
            answered,
        );
    };

    /** The value a promise settles to, or the value itself where its type says it is none. */
    const awaited = (
        held: Place | undefined,
        type: ts.Type,
    ): Place | undefined => {
        if (!held) return undefined;
        const promises = unionMembers(type)
            .filter((member) => !PRIMITIVE_KINDS.includes(valueKindOf(member)))
            .map((member) => {
                const name = libraryName(member);
                if (name === "Promise" || name === "PromiseLike") return true;
                return valueKindOf(member) === "unknown" ||
                    member.getProperty("then") !== undefined
                    ? undefined
                    : false;
            });
        if (promises.every((promise) => promise === true))
            return read(held, SETTLED);
        return promises.every((promise) => promise === false)
            ? held
            : settled(held);
    };
    /** What a value gives that may be a promise. */
    const settled = (held: Place): Place =>
        flows.either(held, read(held, SETTLED))!;
    const objectOf = (
        ...held: readonly (readonly [key: string, Place | undefined])[]
    ): Place => {
        const object = made();
        for (const [key, value] of held) flows.store(object, key, value);
        return object;
    };
    const promiseOf = (value: Place | undefined): Place =>
        objectOf([SETTLED, value]);
    const listOf = (...elements: readonly (Place | undefined)[]): Place =>
        objectOf(...elements.map((each) => [ELEMENTS, each] as const));
    const mapEntry = (map: Place): Place =>
        objectOf(["0", read(map, KEYS)], ["1", read(map, INDEXED)]);

    /** What an iteration of a value gives, one by one. */
    const iterated = (
        held: Place | undefined,
        type: ts.Type,
    ): Place | undefined => {
        if (!held) return undefined;
        const kinds = unionMembers(type)
            .filter((member) => {
                const element = member.getNumberIndexType();
                return (
                    !PRIMITIVE_KINDS.includes(valueKindOf(member)) &&
                    !(element && holdsNoLiteral(element))
                );
            })
            .map((member) => {
                const name = libraryName(member) ?? "";
                if (name === "Map" || name === "ReadonlyMap") return "map";
                return isArrayOrTupleType(member) ||
                    name === "Set" ||
                    name === "ReadonlySet" ||
                    /(?:Iterator|Generator)(?:Object)?$/.test(name) ||
                    declaredInDomLibrary(member.getSymbol())
                    ? "elements"
                    : "any";
            });
        if (kinds.length === 0) return undefined;
        // An iterable of the program's own.
        const records = recordsOf(held);
        const iterator = call(read(records, ITERATOR_FIELD), records, []);
        const own = [
            read(iterablesOf(iterator), INDEXED),
            read(call(read(iterator, "next"), iterator, []), "value"),
        ];
        const iterables = iterablesOf(held);
        if (!kinds.every((kind) => kind === "map"))
            own.push(read(iterables, INDEXED));
        if (!kinds.every((kind) => kind === "elements"))
            own.push(mapEntry(iterables));
        return flows.either(...own);
    };

    /** What a library function's parameters take: from a spread argument on, each any of the rest. */
    const spreadOut = (given: readonly Passed[]): readonly Passed[] => {
        const spread = given.findIndex((each) => each.spread);
        if (spread < 0) return given;
        const rest = given.slice(spread);
        const [{ type }] = rest as [Passed];
        const each: Passed = {
            held: flows.either(
                ...rest.map((one) =>
                    one.spread ? iterated(one.held, one.type) : one.held,
                ),
            ),
            type: (rest.length === 1 && type.getNumberIndexType()) || type,
            spread: false,
        };
        return [
            ...given.slice(0, spread),
            ...Array.from<Passed>({ length: MOST_PARAMETERS }).fill(each),
        ];
    };

    /** The function binding others to a receiver and first arguments gives. */
    const bound = (
        callee: Place,
        receiver: Place | undefined,
        given: readonly Passed[],
    ): Place => {
        run(callee, receiver, given);
        const object = flows.object();
        others.add(object);
        flow(read(callee, RESULT), flows.content(object, RESULT));
        const spread = given.some((each) => each.spread);
        object.given = (key, value) => {
            const argument = argumentOf(key);
            if (argument)
                flows.store(
                    callee,
                    argumentKey(
                        argument.index + (spread ? 0 : given.length),
                        spread || argument.onwards,
                    ),
                    value,
                );
        };
        return flows.holding(object);
    };

    const container = (
        name: string,
        owner: string,
        method: string,
        receiver: Place,
        given: readonly Passed[],
    ): Place | undefined => {
        const facts = CONTAINER_METHOD_FACTS.get(name);
        if (!facts) {
            flow(receiver, hidden);
            for (const { held } of given) flow(held, hidden);
            return hidden;
        }
        const array = owner === "Array";
        const elements = read(receiver, INDEXED);
        if (facts.receiver !== "reads") {
            flows.write(receiver);
            // What was at one index may be at another.
            if (array) flows.store(receiver, ELEMENTS, elements);
        }
        const callback = given[0]?.held;
        if (method === "reduce" || method === "reduceRight") {
            const total = place();
            flow(given.length > 1 ? given[1]!.held : elements, total);
            if (callback)
                flow(
                    call(callback, undefined, [
                        total,
                        elements,
                        undefined,
                        receiver,
                    ]),
                    total,
                );
            return total;
        }
        if (facts.calls && callback) {
            // A comparison takes two elements; a walk, a map's key or an index.
            const second = method.toLowerCase().includes("sort")
                ? elements
                : array
                  ? undefined
                  : owner === "Map"
                    ? read(receiver, KEYS)
                    : elements;
            const answer = call(callback, given[1]?.held, [
                elements,
                second,
                receiver,
            ]);
            if (method === "map") return listOf(answer);
            if (method === "flatMap")
                return listOf(answer, read(answer, INDEXED));
        }
        if (facts.computed) return undefined;
        if (owner === "Map" || owner === "WeakMap")
            switch (method) {
                case "get":
                    return elements;
                case "set":
                    flows.store(receiver, KEYS, given[0]?.held);
                    flows.store(receiver, ELEMENTS, given[1]?.held);
                    return receiver;
                case "keys":
                    return listOf(read(receiver, KEYS));
                case "entries":
                    return listOf(mapEntry(receiver));
                case "values":
                    return listOf(elements);
                default:
                    return undefined;
            }
        const taken = given.map(({ held }) => held);
        if (facts.receiver === "stores")
            for (const held of taken) flows.store(receiver, ELEMENTS, held);
        switch (method) {
            case "at":
            case "find":
            case "findLast":
            case "pop":
            case "shift":
                return elements;
            case "entries":
                return listOf(
                    objectOf(
                        ["0", array ? undefined : elements],
                        ["1", elements],
                    ),
                );
            case "flat": {
                const deep = place();
                flow(elements, deep);
                flow(read(deep, INDEXED), deep);
                return listOf(deep);
            }
            case "with":
            case "toSpliced":
                return listOf(elements, ...taken);
            case "concat":
                return listOf(
                    elements,
                    ...taken.flatMap((held) =>
                        held ? [held, read(held, INDEXED)] : [],
                    ),
                );
            case "filter":
            case "slice":
            case "splice":
            case "toReversed":
            case "toSorted":
            case "values":
                return listOf(elements);
            case "keys":
                return array ? undefined : listOf(elements);
            default:
                // `add`, `fill`, `copyWithin`, `reverse` and `sort` answer the receiver.
                return receiver;
        }
    };

    /** What a promise of a result settles to, where its type says no object of the program's does. */
    const hostPromise = (result: ts.Type): Place | undefined => {
        const members = unionMembers(result).map((member) =>
            libraryName(member) === "Promise"
                ? (member as ts.TypeReference).typeArguments?.[0]
                : undefined,
        );
        const [first] = members.map((member) => member && holdingOf(member));
        if (
            !first ||
            first === "plain" ||
            !members.every((member) => member && holdingOf(member) === first)
        )
            return undefined;
        return promiseOf(
            first === "none" ? undefined : first === "leaf" ? leaves : platform,
        );
    };

    /**
     * What a library or platform function no table names does with what it is
     * given: its result and its callbacks may be handed any of it, at any
     * depth, and the platform may keep it, but for what one of a leaf class
     * (`LEAF_CLASSES`) takes.
     */
    const unnamed = (
        all: readonly Passed[],
        result: ts.Type,
        keeps = true,
    ): Place | undefined => {
        const mixed = opaque();
        const callbacks: Passed[] = [];
        for (const each of all) {
            const { held, type } = each;
            if (!held || isHost(held)) continue;
            if (isFunctionType(type)) callbacks.push(each);
            else {
                flow(held, mixed);
                flow(inside(held), mixed);
                if (keeps) flow(programsOf(held), kept);
            }
        }
        const answers = callbacks.map(({ held, type }) =>
            call(
                held!,
                undefined,
                (type.getCallSignatures()[0]?.parameters ?? []).map(
                    () => mixed,
                ),
            ),
        );
        if (holdingOf(result) !== "plain") return undefined;
        const settling = hostPromise(result);
        if (settling) return settling;
        for (const answer of answers) flow(answer, mixed);
        return flows.either(
            mixed,
            objectOf([SETTLED, mixed], [KEYS, mixed], [NAMES, mixed]),
        );
    };

    /** What the objects of a place hold under a key a call is given. */
    const valueNamed = (
        held: Place,
        key: Passed | undefined,
    ): Place | undefined =>
        flows.either(
            ...(key?.form?.().names ?? [EVERY]).map((name) => read(held, name)),
        );

    /** Defines a property of the objects of a place, or one of any name, by a descriptor. */
    const define = (
        target: Place,
        descriptor: Place | undefined,
        name: string | undefined,
    ): void => {
        flows.write(target, name);
        if (!descriptor) return;
        const key = name ?? NAMES;
        flows.store(target, key, read(descriptor, "value"));
        flows.store(target, key, call(read(descriptor, "get"), target, []));
        call(read(descriptor, "set"), target, [read(target, name ?? EVERY)]);
    };

    /** What a library or platform call does with what it is given. */
    const library = (
        name: string,
        receiver: Passed | undefined,
        passed: readonly Passed[],
        result: ts.Type,
    ): Place | undefined => {
        const given = spreadOut(passed);
        const own = receiver?.held;
        const first = given[0];
        const method = CONTAINER_METHOD.exec(name);
        if (method)
            return (
                own &&
                container(
                    name,
                    method[1]!,
                    method[2]!,
                    collectionsOf(own, method[1]!),
                    given,
                )
            );
        const step = ITERATOR_STEP.exec(name);
        if (step && own) {
            flows.store(own, SENT, first?.held);
            const answer = objectOf(["value", read(own, EVERY)]);
            return step[1] ? promiseOf(answer) : answer;
        }
        if (name.endsWith(".from") && LEAF_CLASSES.has(name.slice(0, -5))) {
            const maker = given[1]?.held;
            if (first && maker)
                call(maker, given[2]?.held, [iterated(first.held, first.type)]);
            return undefined;
        }
        switch (name.replace(FUNCTION_KIND, "Function.")) {
            case "Function.prototype.call":
                return run(own, first?.held, given.slice(1));
            case "Function.prototype.apply":
                return run(
                    own,
                    first?.held,
                    given
                        .slice(1, 2)
                        .map((list) => ({ ...list, spread: true })),
                );
            case "Function.prototype.bind":
                return own && bound(own, first?.held, given.slice(1));
            case "Promise.prototype.then":
            case "PromiseLike.prototype.then":
            case "Promise.prototype.catch":
            case "Promise.prototype.finally": {
                if (!own) return undefined;
                const kind = name.slice(name.lastIndexOf(".") + 1);
                const value = read(own, SETTLED);
                const next = promiseOf(
                    kind !== "then" || !first?.held ? value : undefined,
                );
                for (const [index, { held }] of given.entries())
                    if (held) {
                        const answer = call(
                            held,
                            undefined,
                            kind === "finally"
                                ? []
                                : [
                                      kind === "catch" || index > 0
                                          ? thrown
                                          : value,
                                  ],
                        );
                        if (kind !== "finally")
                            flows.store(next, SETTLED, settled(answer));
                    }
                return next;
            }
            case "Promise.resolve":
                return promiseOf(first && awaited(first.held, first.type));
            case "Promise.reject":
                flow(first?.held, thrown);
                return made();
            case "Promise.all": {
                const elements = first?.form?.().elements;
                if (first?.held && elements)
                    return promiseOf(
                        objectOf(
                            ...elements.map(
                                (type, index) =>
                                    [
                                        String(index),
                                        awaited(
                                            read(first.held!, String(index)),
                                            type,
                                        ),
                                    ] as const,
                            ),
                        ),
                    );
                const each = first && iterated(first.held, first.type);
                return promiseOf(listOf(each && settled(each)));
            }
            case "Promise.any":
            case "Promise.race": {
                const each = first && iterated(first.held, first.type);
                return promiseOf(each && settled(each));
            }
            case "Promise.allSettled": {
                const each = first && iterated(first.held, first.type);
                return promiseOf(
                    listOf(
                        objectOf(
                            ["reason", thrown],
                            ["value", each && settled(each)],
                        ),
                    ),
                );
            }
            case "JSON.parse": {
                const parsed = opaque("json");
                const reviver = given[1]?.held;
                if (!reviver) return parsed;
                const revived = call(reviver, parsed, [undefined, parsed]);
                flows.store(parsed, NAMES, revived);
                return flows.either(parsed, revived);
            }
            case "Body.prototype.json":
                return promiseOf(opaque("json"));
            case "WeakRef.prototype.deref":
                return own && read(own, SETTLED);
            case "Array.from": {
                const each = first && iterated(first.held, first.type);
                const maker = given[1]?.held;
                return listOf(
                    maker ? call(maker, given[2]?.held, [each]) : each,
                );
            }
            case ARGUMENTS_OBJECT:
                return listOf(...given.map(({ held }) => held));
            case "Object.values":
                return listOf(first?.held && read(first.held, EVERY));
            case "Object.entries":
                return listOf(
                    first?.held && objectOf(["1", read(first.held, EVERY)]),
                );
            case "Object.fromEntries": {
                const entry = first && iterated(first.held, first.type);
                return objectOf([NAMES, entry && read(entry, "1")]);
            }
            case "Object.defineProperties": {
                const [target, descriptors] = given;
                if (!target?.held || !descriptors?.held) return target?.held;
                const defined = target.held;
                flows.each(descriptors.held, (key, descriptor) =>
                    define(defined, descriptor, key),
                );
                return defined;
            }
            case "Object.defineProperty":
            case "Reflect.defineProperty": {
                const names = given[1]?.form?.().names;
                if (first?.held)
                    for (const key of names ?? [undefined])
                        define(first.held, given[2]?.held, key);
                return name === "Object.defineProperty"
                    ? first?.held
                    : undefined;
            }
            case "Reflect.get":
                return first?.held && valueNamed(first.held, given[1]);
            case "Reflect.set":
                if (first?.held)
                    for (const key of given[1]?.form?.().names ?? [undefined]) {
                        flows.write(first.held, key);
                        flows.store(first.held, key ?? NAMES, given[2]?.held);
                    }
                return undefined;
            case "Reflect.apply":
                return run(
                    first?.held,
                    given[1]?.held,
                    given
                        .slice(2, 3)
                        .map((list) => ({ ...list, spread: true })),
                );
            case "Object.getPrototypeOf":
            case "Reflect.getPrototypeOf":
                // An object holds what its prototype does.
                return first?.held;
            case "Object.setPrototypeOf":
            case "Reflect.setPrototypeOf":
                if (first?.held && given[1]?.held)
                    flows.copy(given[1].held, first.held);
                return name.startsWith("Object") ? first?.held : undefined;
            case "Object.create": {
                const object = made();
                if (first?.held) flows.copy(first.held, object);
                return given[1]?.held
                    ? library(
                          "Object.defineProperties",
                          undefined,
                          [{ ...first!, held: object }, given[1]],
                          result,
                      )
                    : object;
            }
            case "Object.getOwnPropertyDescriptor":
            case "Reflect.getOwnPropertyDescriptor": {
                if (!first?.held) return undefined;
                const value = valueNamed(first.held, given[1]);
                const get = flows.object();
                flow(value, flows.content(get, RESULT));
                return objectOf(["value", value], ["get", flows.holding(get)]);
            }
            case "Object.freeze": {
                if (first?.form?.().made)
                    for (const object of first.held!.holds) frozen.add(object);
                return first?.held;
            }
            case "Object.seal":
            case "Object.preventExtensions":
                return first?.held;
            case "Object.assign": {
                for (const from of given.slice(1)) {
                    const fields = from.form?.().fields;
                    if (fields)
                        for (const field of fields)
                            flows.write(first?.held, field);
                    else flows.write(first?.held);
                    if (from.held && first?.held) copy(from.held, first.held);
                }
                return first?.held;
            }
        }
        if (STRUCTURED_CLONE_CALLS.has(name)) return undefined;
        if (ERROR_CONSTRUCTORS.has(name)) {
            let error = errors.get(name);
            if (!error) errors.set(name, (error = made()));
            holdError(error, name, given);
            return error;
        }
        const facts = LIBRARY_CALL_FACTS.get(name);
        if (facts) {
            if (facts.result === "computed" && facts.arguments === "reads")
                return undefined;
            if (facts.arguments !== "reads")
                for (const { held, type } of given)
                    if (!holdsNoLiteral(type)) flow(held, hidden);
            if (holdingOf(result) !== "plain") return undefined;
            const mixed = place();
            for (const { held } of given) flow(held, mixed);
            flow(read(mixed, EVERY), mixed);
            return flows.either(
                mixed,
                objectOf([NAMES, mixed], [SETTLED, mixed]),
            );
        }
        if (PURE_OWNERS.test(name) || (receiver && !own)) return undefined;
        return unnamed(
            receiver ? [receiver, ...given] : given,
            result,
            !LEAF_CLASSES.has(name.slice(0, name.indexOf("."))),
        );
    };

    /** What a call of a member a program's types do not name does, beside calling one of the program's: the library's methods of that name, or one no table names. */
    const member = (
        name: string,
        receiver: Passed & { readonly held: Place },
        given: readonly Passed[],
        result: ts.Type,
    ): Place | undefined => {
        const methods = untypedMethods(name);
        if (methods.length > 0)
            return flows.either(
                ...methods.map((method) =>
                    library(method, receiver, given, result),
                ),
            );
        const owned = sort(
            programsOf(receiver.held),
            "library",
            (kind) => kind !== "record" && kind !== "json",
        );
        flow(owned, hidden);
        for (const { held } of given) flow(held, hidden);
        return hidden;
    };

    /** What a proxy stands for: its target, and what its handler's traps give. */
    const proxy = (
        target: Place | undefined,
        handler: Place | undefined,
    ): Place => {
        const stands = made();
        const trap = (
            name: string,
            ...given: readonly (Place | undefined)[]
        ): Place | undefined =>
            handler && call(read(handler, name), handler, [target, ...given]);
        flows.store(stands, NAMES, trap("get", undefined, stands));
        trap("set", undefined, read(stands, EVERY), stands);
        const descriptor = trap("getOwnPropertyDescriptor");
        if (descriptor) flows.store(stands, NAMES, read(descriptor, "value"));
        trap(
            "defineProperty",
            undefined,
            objectOf(["value", read(stands, EVERY)]),
        );
        for (const name of ["has", "deleteProperty", "ownKeys"]) trap(name);
        const passedOn = place();
        for (const object of stands.holds) givingTo(object, passedOn);
        const list = listOf(passedOn);
        for (const name of ["apply", "construct"]) {
            const answer = trap(name, undefined, list);
            if (answer) flows.store(stands, RESULT, answer);
        }
        return flows.either(target, stands)!;
    };

    /** Has an error hold what the construction of its library class gives it. */
    const holdError = (
        error: Place,
        name: string,
        given: readonly Passed[],
    ): void => {
        const aggregates = name === "AggregateError";
        const options = given[aggregates ? 2 : 1]?.held;
        if (options) flows.store(error, "cause", read(options, "cause"));
        const [errors] = given;
        if (aggregates && errors)
            flows.store(
                error,
                "errors",
                listOf(iterated(errors.held, errors.type)),
            );
    };

    const construction = (
        name: string,
        passed: readonly Passed[],
        result: ts.Type,
    ): Place | undefined => {
        const given = spreadOut(passed);
        const [first, second] = given;
        switch (name) {
            case "Map":
            case "WeakMap": {
                const entry = first && iterated(first.held, first.type);
                const map = made(name);
                if (entry) {
                    flows.store(map, KEYS, read(entry, "0"));
                    flows.store(map, ELEMENTS, read(entry, "1"));
                }
                return map;
            }
            case "Set":
            case "WeakSet": {
                const set = made(name);
                flows.store(
                    set,
                    ELEMENTS,
                    first && iterated(first.held, first.type),
                );
                return set;
            }
            case "Array":
                return listOf(...given.map(({ held }) => held));
            case "WeakRef":
                return promiseOf(first?.held);
            case "Promise": {
                const value = place();
                if (first?.held) {
                    const resolved = place();
                    flow(settled(resolved), value);
                    const resolve = flows.object();
                    givingTo(resolve, resolved);
                    const reject = flows.object();
                    givingTo(reject, thrown);
                    call(first.held, undefined, [
                        flows.holding(resolve),
                        flows.holding(reject),
                    ]);
                }
                return promiseOf(value);
            }
            case "Proxy":
                return proxy(first?.held, second?.held);
            default:
                if (LEAF_CLASSES.has(name)) return leaves;
                // Its `data` is what the program gives it, no clone.
                if (name === "MessageEvent" && second?.held)
                    flows.store(platform, "data", read(second.held, "data"));
                return library(name, undefined, given, result);
        }
    };

    return {
        awaited,
        call,
        construction,
        copy,
        frozen,
        hidden,
        holdError,
        hosts,
        inside,
        iterated,
        kept,
        leaves,
        library,
        listOf,
        made,
        member,
        objectOf,
        opaque,
        others,
        place,
        platform,
        programsOf,
        promiseOf,
        read,
        run,
        settled,
        thrown,
        unnamed,
    };
}

export type LibraryFlows = ReturnType<typeof libraryFlows>;
