import ts from "typescript";
import {
    BIGINT_ARRAY_KINDS,
    TYPED_ARRAY_KINDS,
} from "../compiler/data-types/typed-arrays.js";
import {
    CONTAINER_METHOD_FACTS,
    LIBRARY_CALL_FACTS,
} from "../compiler/library-call-facts.js";
import { declaredInDomLibrary, libraryName } from "../compiler/symbols.js";
import {
    PRIMITIVE_KINDS,
    holdsOnly,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import { engineOperation } from "../engine-operations.js";
import {
    ITERATOR_FIELD,
    PROXIED_FIELD,
    classMethod,
    engineCallName,
    getterProperty,
    isGlobalObject,
    unview,
    type IrArgument,
    type IrBlock,
    type IrCallee,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrPlace,
    type IrPrivateName,
    type IrProgram,
    type IrStatement,
} from "./model.js";
import { engineHandleKind } from "./storage-types.js";
import {
    ELEMENTS,
    EVERY,
    INDEXED,
    NAMES,
    RECEIVER,
    RESULT,
    ValueFlows,
    argumentKey,
    argumentOf,
    type CopiedNames,
    type MadeObject,
    type Place,
} from "./value-flows.js";

/**
 * Which stores of a program reach which of its literals: each object a
 * program makes flows to the places it is given to (`ValueFlows`), and a
 * store writes those its place may hold.
 *
 * The engine's objects are one object and the platform's another, their
 * hosts. An engine operation reads its arguments but for the fields its
 * descriptor names (`writesFields`), and what it makes holds the fields of
 * its options the type of the result declares. A platform call reads what
 * it is given, and what its result, its callbacks and the platform's own
 * properties of a program's type give may be any of it.
 *
 * A question whose answer takes too long to find has none (`undefined`).
 */
export interface LiteralAliases {
    /**
     * Whether a store may change `value`, what the names of `path` read of
     * the literal `local` holds: a property of the path, or anything of the
     * value, at any depth.
     */
    changes(
        local: IrLocal,
        value: unknown,
        path: readonly string[],
    ): boolean | undefined;
    /** Whether a store may change a property or an element of the object `local` holds itself. */
    changesOwn(local: IrLocal): boolean | undefined;
    /** Whether a store may change the object `local` holds or a plain one it holds, at any depth. */
    changesAny(local: IrLocal): boolean | undefined;
}

/** What a value generation knows in part says of itself. */
export interface PartialValues {
    /** Whether it stands for a primitive only the run knows. */
    readonly isScalar: (value: object) => boolean;
    /** Whether it is a record some of whose fields only the run knows. */
    readonly isPartial: (value: object) => boolean;
}

/** The expressions making an object of their own. */
const LITERALS: ReadonlySet<IrExpression["kind"]> = new Set([
    "object",
    "object-members",
    "array",
]);
/** What a promise settles to, a WeakRef holds. */
const SETTLED = "@value";
/** A map's keys. */
const KEYS = "@key";
/** What a generator's `next(value)` passes in. */
const SENT = "@sent";

/** Library owners whose operations hand none of their arguments out. */
const PURE_OWNERS =
    /^(?:Math|Number|String|Boolean|BigInt|Symbol|Date|Intl|JSON|RegExp|console|performance)\b/;
const CONTAINER_METHOD =
    /^(Array|Map|Set|WeakMap|WeakSet)\.prototype\.([A-Za-z]+)$/;
const ITERATOR_STEP =
    /^(Async)?\w*(?:Iterator|Generator)\w*\.prototype\.(?:next|return|throw)$/;
/** The library classes whose own fields and methods a program class extending them holds no platform object by. */
const DATA_BASES = /^(?:Map|Set|WeakMap|WeakSet|Array|Promise|\w*Error)$/;

/** What a type says of a value: it holds no object, one of the engine or of the platform, or any. */
type Holding = "none" | "engine" | "platform" | "plain";

const LEAF_CLASSES: ReadonlySet<string> = new Set([
    ...TYPED_ARRAY_KINDS.keys(),
    ...BIGINT_ARRAY_KINDS.keys(),
    "ArrayBuffer",
    "SharedArrayBuffer",
    "DataView",
    "Date",
    "RegExp",
]);

const holdings = new WeakMap<ts.Type, Holding>();
function holdingOf(type: ts.Type): Holding {
    let holding = holdings.get(type);
    if (holding === undefined)
        holdings.set(type, (holding = computeHolding(type)));
    return holding;
}
function computeHolding(type: ts.Type): Holding {
    if (holdsOnly(type, PRIMITIVE_KINDS)) return "none";
    const objects = unionMembers(type).filter(
        (member) =>
            !PRIMITIVE_KINDS.includes(valueKindOf(member)) &&
            !LEAF_CLASSES.has(libraryName(member) ?? ""),
    );
    if (objects.length === 0) return "none";
    if (objects.every((member) => engineHandleKind(member) !== undefined))
        return "engine";
    return objects.every(isPlatformObject) ? "platform" : "plain";
}

/** Whether a type is a platform object's: one the platform's library declares a global for, as it does for no dictionary a literal is. */
function isPlatformObject(type: ts.Type): boolean {
    // The global object is a `Window` and what the program declares.
    if (type.isIntersection()) return type.types.some(isPlatformObject);
    const symbol = type.getSymbol();
    return (
        symbol !== undefined &&
        declaredInDomLibrary(symbol) &&
        (symbol.flags & ts.SymbolFlags.Value) !== 0
    );
}

/** The names a key's type allows, where it is a literal type or a union of them. */
function literalKeys(key: IrExpression): readonly string[] | undefined {
    const { kind, value, type } = unview(key) as IrExpression & {
        value?: unknown;
    };
    if (kind === "constant") return [String(value)];
    const members = type.isUnion() ? type.types : [type];
    return members.every(
        (member) => member.isStringLiteral() || member.isNumberLiteral(),
    )
        ? members.map((member) => String(member.value))
        : undefined;
}

/** What a key whose value only the run knows names: an element, or any name. */
const unnamedKey = (type: ts.Type): string =>
    holdsOnly(type, ["number"]) ? ELEMENTS : NAMES;

/** An argument's place, none for a value holding no object, and whether it is spread. */
interface Passed {
    readonly held: Place | undefined;
    readonly type: ts.Type;
    readonly spread: boolean;
}

const isFunctionType = (type: ts.Type): boolean =>
    type.getCallSignatures().length > 0;

export function literalAliases(
    program: IrProgram,
    checker: ts.TypeChecker,
    { isScalar, isPartial }: PartialValues,
): LiteralAliases {
    const flows = new ValueFlows();
    const place = (): Place => flows.place();

    const made = (): Place => flows.holding(flows.object());
    const engine = made();
    const platform = made();
    const hosts = new Set([...engine.holds, ...platform.holds]);
    const isHost = (held: Place): boolean =>
        held === engine || held === platform;
    const thrown = place();
    /** What the program gave the platform, which its properties may give back. */
    const kept = place();
    /** What code the analysis does not follow may change, at any depth. */
    const unknown = flows.object();
    const hidden = flows.holding(unknown);
    /** A function giving `to` each argument of its calls. */
    const givingTo = (object: MadeObject, to: Place): void => {
        to.givenBy.push(object);
        object.given = (key, value) => {
            if (argumentOf(key)) flows.flow(value, to);
        };
    };
    givingTo(unknown, hidden);
    flows.write(hidden);
    flows.flow(flows.read(hidden, EVERY), hidden);
    flows.flow(flows.read(hidden, RESULT), hidden);
    flows.store(hidden, argumentKey(0, true), hidden);

    const locals = new Map<IrLocal, Place | undefined>();
    const functions = new Map<IrFunction, MadeObject>();
    const instances = new Map<IrClass, Place>();
    const constructors = new Map<IrClass, Place>();
    /** The literals `Object.freeze` takes as they are made: no store changes one. */
    const frozen = new Set<MadeObject>();
    /** The class instances and functions, which are no literal. */
    const others = new Set<MadeObject>();

    /** What a place gives where its type is a host object's: whatever flows there, one of the host's own. */
    const typed = (
        type: ts.Type,
        held: () => Place | undefined,
    ): Place | undefined => {
        switch (holdingOf(type)) {
            case "none":
                return undefined;
            case "engine":
                return engine;
            case "platform":
                return platform;
            case "plain":
                return held();
        }
    };
    const flow = (from: Place | undefined, to: Place | undefined): void => {
        if (to && !isHost(to)) flows.flow(from, to);
    };
    const local = (of: IrLocal): Place | undefined => {
        if (!locals.has(of)) locals.set(of, typed(of.type, place));
        return locals.get(of);
    };
    const read = (held: Place, name: string): Place => flows.read(held, name);

    /** What a call of the functions a place holds answers. */
    const call = (
        callee: Place,
        receiver: Place | undefined,
        given: readonly (Place | undefined)[],
    ): Place => {
        flows.store(callee, RECEIVER, receiver);
        for (const [index, held] of given.entries())
            flows.store(callee, argumentKey(index), held);
        return read(callee, RESULT);
    };
    const run = (
        callee: Place | undefined,
        receiver: Place | undefined,
        given: readonly Passed[],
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
        objectOf(["0", read(map, KEYS)], ["1", read(map, EVERY)]);

    /** What an iteration of a value gives, one by one. */
    const iterated = (
        held: Place | undefined,
        type: ts.Type,
    ): Place | undefined => {
        if (!held) return undefined;
        const kinds = unionMembers(type)
            .filter((member) => !PRIMITIVE_KINDS.includes(valueKindOf(member)))
            .map((member) => {
                const name = libraryName(member) ?? "";
                if (name === "Map" || name === "ReadonlyMap") return "map";
                return checker.isArrayType(member) ||
                    checker.isTupleType(member) ||
                    name === "Set" ||
                    name === "ReadonlySet" ||
                    /(?:Iterator|Generator)(?:Object)?$/.test(name) ||
                    declaredInDomLibrary(member.getSymbol())
                    ? "elements"
                    : "any";
            });
        if (kinds.length > 0 && kinds.every((kind) => kind === "map"))
            return mapEntry(held);
        const elements = read(held, EVERY);
        if (kinds.every((kind) => kind === "elements")) return elements;
        // An iterable of the program's own, or one its type does not name.
        const iterator = call(read(held, ITERATOR_FIELD), held, []);
        const step = call(read(iterator, "next"), iterator, []);
        return flows.either(
            elements,
            mapEntry(held),
            read(iterator, EVERY),
            read(step, "value"),
        );
    };

    /** What a call of a function gives, by key. */
    const ofCall = (fn: IrFunction, key: string): Place =>
        flows.content(functionObject(fn), key);
    /** The object a generator's call or an async function's gives. */
    const outcomes = new Map<IrFunction, Place>();
    const outcome = (fn: IrFunction): Place => {
        let held = outcomes.get(fn);
        if (!held) {
            outcomes.set(fn, (held = made()));
            flow(held, ofCall(fn, RESULT));
        }
        return held;
    };
    const receivers = new Map<IrFunction, Place>();
    const receiverOf = (fn: IrFunction): Place => {
        if (fn.owner) return instanceOf(fn.owner);
        let held = receivers.get(fn);
        if (!held) {
            held = place();
            held.givenBy.push(functionObject(fn));
            receivers.set(fn, held);
        }
        return held;
    };
    const functionObject = (fn: IrFunction): MadeObject => {
        const known = functions.get(fn);
        if (known) return known;
        const object = flows.object();
        others.add(object);
        functions.set(fn, object);
        const parameters: (Place | undefined)[] = [];
        let rest: Place | undefined;
        for (const parameter of fn.parameters) {
            const taken = local(parameter.local);
            if (parameter.rest) {
                if (!taken || isHost(taken)) continue;
                const list = flows.object();
                rest = flows.content(list, ELEMENTS);
                rest.givenBy.push(object);
                flow(flows.holding(list), taken);
            } else {
                parameters.push(taken);
                if (taken && !isHost(taken)) taken.givenBy.push(object);
            }
        }
        object.given = (key, value) => {
            const argument = argumentOf(key);
            if (!argument) {
                if (!fn.owner) flow(value, receiverOf(fn));
                return;
            }
            const { index, onwards } = argument;
            for (const taken of parameters.slice(
                index,
                onwards ? undefined : index + 1,
            ))
                flow(value, taken);
            if (onwards || index >= parameters.length) flow(value, rest);
        };
        return object;
    };
    const functionPlaces = new Map<IrFunction, Place>();
    /** A function as a value. */
    const functionValue = (fn: IrFunction): Place => {
        let held = functionPlaces.get(fn);
        if (!held)
            functionPlaces.set(fn, (held = flows.holding(functionObject(fn))));
        return held;
    };

    /** The instances of a class and of those it extends or that extend it. */
    const instanceOf = (cls: IrClass): Place => {
        const known = instances.get(cls);
        if (known) return known;
        const held = cls.base ? instanceOf(cls.base) : made();
        instances.set(cls, held);
        const [object] = held.holds;
        others.add(object!);
        const content = (name: string): Place => flows.declared(object!, name);
        if (cls.libraryBase && !DATA_BASES.test(cls.libraryBase))
            for (const host of platform.holds) {
                flows.link(object!, host);
                flows.link(host, object!);
            }
        for (const [name, method] of cls.methods)
            flow(functionValue(method), content(name));
        for (const [name, accessor] of cls.accessors)
            holdAccessor(content(name), accessor);
        for (const name of cls.privates)
            if (name.static) holdPrivate(constructorValue(cls), name);
            else holdPrivate(held, name);
        for (const method of cls.keyedMethods)
            flows.store(
                method.static ? constructorValue(cls) : held,
                ITERATOR_FIELD,
                functionValue(method.function),
            );
        return held;
    };
    const holdAccessor = (
        held: Place,
        accessor: { readonly get?: IrFunction; readonly set?: IrFunction },
    ): void => {
        if (accessor.get) flow(ofCall(accessor.get, RESULT), held);
        if (accessor.set) flow(held, ofCall(accessor.set, argumentKey(0)));
    };
    const privateKey = (name: IrPrivateName): string =>
        `@${name.class.id}${name.name}`;
    const holdPrivate = (owner: Place, name: IrPrivateName): void => {
        const key = privateKey(name);
        if (name.member.kind === "method")
            flows.store(owner, key, functionValue(name.member.function));
        else if (name.member.kind === "accessor")
            for (const object of owner.holds)
                holdAccessor(flows.content(object, key), name.member);
    };
    /** The function a construction of `cls` runs. */
    const constructorOf = (cls: IrClass | undefined): IrFunction | undefined =>
        cls && (cls.construct ?? constructorOf(cls.base));
    /** A class itself, as a value. */
    const constructorValue = (cls: IrClass): Place => {
        const known = constructors.get(cls);
        if (known) return known;
        const object = flows.object();
        others.add(object);
        const held = flows.holding(object);
        constructors.set(cls, held);
        flow(instanceOf(cls), flows.content(object, RESULT));
        const construct = constructorOf(cls);
        if (construct) {
            const runs = functionObject(construct);
            runs.calledAs.push(object);
            object.given = (key, value) =>
                flow(value, flows.content(runs, key));
        }
        for (const [name, value] of cls.statics) {
            const field = flows.declared(object, name);
            flow(local(value), field);
            flow(field, local(value));
        }
        if (cls.base) flows.copy(constructorValue(cls.base), held);
        return held;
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
        flows.calls(callee, object);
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
        if (facts.receiver !== "reads") flows.write(receiver);
        const array = owner === "Array";
        const elements = read(receiver, EVERY);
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
                return listOf(answer, read(answer, EVERY));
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
        const taken = given.map((each) =>
            each.spread ? iterated(each.held, each.type) : each.held,
        );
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
                flow(read(deep, EVERY), deep);
                return listOf(deep);
            }
            case "with":
            case "toSpliced":
                return listOf(elements, ...taken);
            case "concat":
                return listOf(
                    elements,
                    ...taken.flatMap((held) =>
                        held ? [held, read(held, EVERY)] : [],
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

    /**
     * What a library or platform function no table names does with what it is
     * given: its result and its callbacks may be handed any of it, at any
     * depth, and the platform may keep it.
     */
    const unnamed = (
        all: readonly Passed[],
        result: ts.Type,
    ): Place | undefined => {
        const mixed = place();
        flow(read(mixed, EVERY), mixed);
        const callbacks: Passed[] = [];
        for (const each of all) {
            const { held, type } = each;
            if (!held || isHost(held)) continue;
            if (isFunctionType(type)) callbacks.push(each);
            else {
                flow(held, mixed);
                flow(held, kept);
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
        for (const answer of answers) flow(answer, mixed);
        return flows.either(
            mixed,
            objectOf([SETTLED, mixed], [KEYS, mixed], [NAMES, mixed]),
        );
    };

    /** Whether a platform property gives what the program gave the platform: its declaration names no type of it. */
    const givesBack = (value: IrExpression & { kind: "property" }): boolean => {
        const property = checker.getPropertyOfType(
            checker.getNonNullableType(value.object.type),
            value.name,
        );
        if (!declaredInDomLibrary(property)) return false;
        const { valueDeclaration } = property!;
        const declared =
            valueDeclaration &&
            ts.isPropertySignature(valueDeclaration) &&
            valueDeclaration.type
                ? checker.getTypeFromTypeNode(valueDeclaration.type)
                : value.type;
        return unionMembers(declared).some(
            (member) =>
                valueKindOf(member) === "unknown" ||
                Boolean(member.flags & ts.TypeFlags.TypeParameter),
        );
    };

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
        given: readonly Passed[],
        args: readonly IrArgument[],
        result: ts.Type,
    ): Place | undefined => {
        const own = receiver?.held;
        const first = given[0];
        const method = CONTAINER_METHOD.exec(name);
        if (method)
            return own && container(name, method[1]!, method[2]!, own, given);
        const step = ITERATOR_STEP.exec(name);
        if (step && own) {
            flows.store(own, SENT, first?.held);
            const answer = objectOf(["value", read(own, EVERY)]);
            return step[1] ? promiseOf(answer) : answer;
        }
        switch (name) {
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
            case "Promise.prototype.catch":
            case "Promise.prototype.finally": {
                if (!own) return undefined;
                const kind = name.slice("Promise.prototype.".length);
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
                const list = args[0] && unview(args[0].value);
                if (
                    first?.held &&
                    list?.kind === "array" &&
                    checker.isTupleType(list.type) &&
                    list.elements.every(({ spread }) => !spread)
                )
                    return promiseOf(
                        objectOf(
                            ...list.elements.map(
                                (each, index) =>
                                    [
                                        String(index),
                                        awaited(
                                            read(first.held!, String(index)),
                                            each.value.type,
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
            case "WeakRef.prototype.deref":
                return own && read(own, SETTLED);
            case "Array.from": {
                const each = first && iterated(first.held, first.type);
                const maker = given[1]?.held;
                return listOf(
                    maker ? call(maker, given[2]?.held, [each]) : each,
                );
            }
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
                flows.write(target.held);
                flows.copy(descriptors.held, target.held, { of: "value" });
                define(
                    target.held,
                    objectOf(
                        ...["get", "set"].map(
                            (half) =>
                                [
                                    half,
                                    read(read(descriptors.held!, EVERY), half),
                                ] as const,
                        ),
                    ),
                    undefined,
                );
                return target.held;
            }
            case "Object.defineProperty":
            case "Reflect.defineProperty": {
                const names = args[1] && literalKeys(args[1].value);
                if (first?.held)
                    for (const key of names ?? [undefined])
                        define(first.held, given[2]?.held, key);
                return name === "Object.defineProperty"
                    ? first?.held
                    : undefined;
            }
            case "Object.freeze": {
                const kind = args[0] && unview(args[0].value).kind;
                if (kind && LITERALS.has(kind))
                    for (const object of first!.held!.holds) frozen.add(object);
                return first?.held;
            }
            case "Object.seal":
            case "Object.preventExtensions":
                return first?.held;
            case "Object.assign": {
                for (const [index, source] of args.slice(1).entries()) {
                    const literal = unview(source.value);
                    if (!source.spread && literal.kind === "object")
                        for (const field of literal.layout.fields)
                            flows.write(first?.held, field.name);
                    else flows.write(first?.held);
                    const from = given[index + 1]!;
                    const held = from.spread
                        ? iterated(from.held, from.type)
                        : from.held;
                    if (held && first?.held) flows.copy(held, first.held);
                }
                return first?.held;
            }
        }
        const facts = LIBRARY_CALL_FACTS.get(name);
        if (facts) {
            if (facts.result === "computed" && facts.arguments === "reads")
                return undefined;
            const mixed = place();
            for (const { held } of given) flow(held, mixed);
            flow(read(mixed, EVERY), mixed);
            if (facts.arguments !== "reads") flow(mixed, hidden);
            return flows.either(
                mixed,
                objectOf([NAMES, mixed], [SETTLED, mixed]),
            );
        }
        if (PURE_OWNERS.test(name) || (receiver && !own)) return undefined;
        return unnamed(receiver ? [receiver, ...given] : given, result);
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

    const construction = (
        name: string,
        given: readonly Passed[],
        result: ts.Type,
    ): Place | undefined => {
        const [first, second] = given;
        switch (name) {
            case "Map":
            case "WeakMap": {
                const entry = first && iterated(first.held, first.type);
                return entry
                    ? objectOf(
                          [KEYS, read(entry, "0")],
                          [ELEMENTS, read(entry, "1")],
                      )
                    : made();
            }
            case "Set":
            case "WeakSet":
                return listOf(first && iterated(first.held, first.type));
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
                if (LEAF_CLASSES.has(name)) return undefined;
                return library(name, undefined, given, [], result);
        }
    };

    /** What the function being walked returns to and yields. */
    let current: IrFunction = program.entry;

    const passed = (args: readonly IrArgument[]): Passed[] =>
        args.map(({ value, spread }) => ({
            held: expression(value),
            type: value.type,
            spread,
        }));

    /**
     * What an engine operation makes, a promise of it included, and which
     * fields of its options a read of it gives: those its type declares,
     * a function never read from it.
     */
    const resultOf = (
        type: ts.Type,
    ): {
        readonly held: Place;
        readonly to: Place;
        readonly named?: CopiedNames;
    } => {
        const awaitedType = checker.getAwaitedType(type) ?? type;
        const isObject = holdingOf(awaitedType) === "engine";
        const to = isObject ? engine : made();
        const held = awaitedType === type ? to : promiseOf(to);
        if (!isObject) return { held, to };
        const named = (name: string): boolean => {
            const declared = checker.getPropertyOfType(
                checker.getNonNullableType(awaitedType),
                name,
            );
            return (
                declared !== undefined &&
                holdingOf(checker.getTypeOfSymbol(declared)) === "plain"
            );
        };
        return { held, to, named };
    };

    const callOf = (
        callee: IrCallee,
        args: readonly IrArgument[],
        given: readonly Passed[],
        operation: string | undefined,
        result: ts.Type,
    ): Place | undefined => {
        switch (callee.kind) {
            case "function":
                return run(
                    functionValue(callee.function),
                    callee.receiver && expression(callee.receiver),
                    given,
                );
            case "keyed-method": {
                const receiver = expression(callee.receiver);
                expression(callee.key);
                return (
                    receiver &&
                    run(
                        flows.either(
                            read(receiver, EVERY),
                            read(receiver, ITERATOR_FIELD),
                        ),
                        receiver,
                        given,
                    )
                );
            }
            case "private": {
                const receiver = expression(callee.receiver);
                return (
                    receiver &&
                    run(
                        read(receiver, privateKey(callee.name)),
                        receiver,
                        given,
                    )
                );
            }
            case "super-library":
                unnamed(given, result);
                return undefined;
            case "method": {
                const receiver = expression(callee.receiver);
                return (
                    receiver &&
                    run(read(receiver, callee.name), receiver, given)
                );
            }
            case "value":
                return run(expression(callee.value), undefined, given);
            case "super": {
                const construct = constructorOf(callee.class);
                return (
                    construct && run(functionValue(construct), undefined, given)
                );
            }
            case "super-method": {
                const receiver = expression(callee.receiver);
                const method = classMethod(callee.class, callee.name);
                return method && run(functionValue(method), receiver, given);
            }
            case "intrinsic": {
                const receiver = callee.receiver && {
                    held: expression(callee.receiver),
                    type: callee.receiver.type,
                    spread: false,
                };
                if (operation === undefined)
                    return library(callee.name, receiver, given, args, result);
                const { held, to, named } = resultOf(result);
                const parameters = engineOperation(operation)?.parameters;
                for (const [index, each] of given.entries()) {
                    if (!each.held || isHost(each.held)) continue;
                    const parameter = parameters?.[index];
                    if (parameter?.kind === "bag" && parameter.writesFields)
                        for (const name of parameter.writesFields)
                            flows.write(each.held, name);
                    // A list is no options.
                    if (!named || !checker.isArrayLikeType(each.type))
                        flows.copy(each.held, to, { named });
                }
                return held;
            }
        }
    };

    /** Walks a store's target; `held`, the value stored. */
    const store = (target: IrPlace, held: Place | undefined): void => {
        switch (target.kind) {
            case "local":
            case "static":
                flow(held, local(target.local));
                break;
            case "property": {
                const object = expression(target.object);
                if (!object) break;
                flows.write(object, target.name);
                flows.store(object, target.name, held);
                break;
            }
            case "private": {
                const object = expression(target.object);
                if (object) flows.store(object, privateKey(target.name), held);
                break;
            }
            case "element": {
                const object = expression(target.object);
                expression(target.index);
                if (!object) break;
                for (const name of literalKeys(target.index) ?? [undefined]) {
                    flows.write(object, name);
                    flows.store(
                        object,
                        name ?? unnamedKey(target.index.type),
                        held,
                    );
                }
                break;
            }
        }
    };

    const expression = (value: IrExpression): Place | undefined => {
        const held = flowOf(value);
        // One no flow gives is an object of its own.
        return typed(value.type, () => held ?? made());
    };
    const flowOf = (value: IrExpression): Place | undefined => {
        switch (value.kind) {
            case "constant":
            case "unbound":
            case "regexp":
                return undefined;
            case "local":
                return local(value.local);
            case "this":
                return receiverOf(current);
            case "global": {
                if (isGlobalObject(value)) return platform;
                const facts = LIBRARY_CALL_FACTS.get(value.name);
                return isFunctionType(value.type) &&
                    !(
                        facts?.arguments === "reads" &&
                        facts.result === "computed"
                    )
                    ? hidden
                    : undefined;
            }
            case "class":
                return constructorValue(value.class);
            case "closure":
                return functionValue(value.function);
            case "property": {
                const object = expression(value.object);
                if (!object || holdingOf(value.type) !== "plain")
                    return undefined;
                const held = read(object, value.name);
                return givesBack(value)
                    ? flows.either(held, kept, read(kept, EVERY))
                    : held;
            }
            case "private": {
                const object = expression(value.object);
                return object && read(object, privateKey(value.name));
            }
            case "super-property": {
                const receiver = expression(value.receiver);
                return receiver && read(receiver, value.name);
            }
            case "element": {
                const object = expression(value.object);
                expression(value.index);
                if (!object || holdingOf(value.type) !== "plain")
                    return undefined;
                const names = literalKeys(value.index);
                return names
                    ? flows.either(...names.map((name) => read(object, name)))
                    : read(
                          object,
                          unnamedKey(value.index.type) === ELEMENTS
                              ? INDEXED
                              : EVERY,
                      );
            }
            case "has-private":
                expression(value.object);
                return undefined;
            case "call":
                return callOf(
                    value.callee,
                    value.arguments,
                    passed(value.arguments),
                    engineCallName(value),
                    value.type,
                );
            case "tagged-template": {
                const given: Passed[] = value.values.map((each) => ({
                    held: expression(each),
                    type: each.type,
                    spread: false,
                }));
                if (value.callee.kind === "intrinsic") return undefined;
                return callOf(
                    value.callee,
                    [],
                    [
                        { held: made(), type: value.type, spread: false },
                        ...given,
                    ],
                    undefined,
                    value.type,
                );
            }
            case "new": {
                const construct = constructorOf(value.class);
                const given = passed(value.arguments);
                const instance = instanceOf(value.class);
                if (construct) run(functionValue(construct), instance, given);
                return instance;
            }
            case "construct":
                return run(
                    expression(value.target),
                    undefined,
                    passed(value.arguments),
                );
            case "new-intrinsic":
                return construction(
                    value.name,
                    passed(value.arguments),
                    value.type,
                );
            case "dynamic-import":
                expression(value.specifier);
                return undefined;
            case "object": {
                const object = made();
                const proxied = value.fields.flatMap((field, index) => {
                    const { name } = value.layout.fields[index]!;
                    const held = expression(field);
                    hold(object, name, held);
                    return name === PROXIED_FIELD ? [held] : [];
                });
                return flows.either(object, ...proxied);
            }
            case "object-members": {
                const object = made();
                const proxied: (Place | undefined)[] = [];
                for (const member of value.members)
                    switch (member.kind) {
                        case "field": {
                            const { name } = value.layout.fields[member.field]!;
                            const held = expression(member.value);
                            hold(object, name, held);
                            if (name === PROXIED_FIELD) proxied.push(held);
                            break;
                        }
                        case "accessor": {
                            const { name } = value.layout.fields[member.field]!;
                            for (const each of object.holds)
                                holdAccessor(
                                    flows.declared(each, name),
                                    member,
                                );
                            for (const fn of [member.get, member.set])
                                if (fn) flow(object, ofCall(fn, RECEIVER));
                            break;
                        }
                        case "keyed": {
                            expression(member.key);
                            const held = expression(member.value);
                            for (const name of literalKeys(member.key) ?? [
                                unnamedKey(member.key.type),
                            ])
                                flows.store(object, name, held);
                            break;
                        }
                        default: {
                            const from = expression(member.value);
                            if (from) flows.copy(from, object);
                        }
                    }
                return flows.either(object, ...proxied);
            }
            case "array": {
                const list = made();
                const named =
                    checker.isTupleType(value.made ?? value.type) &&
                    value.elements.every(({ spread }) => !spread);
                for (const [index, each] of value.elements.entries()) {
                    const held = expression(each.value);
                    flows.store(
                        list,
                        named ? String(index) : ELEMENTS,
                        each.spread ? iterated(held, each.value.type) : held,
                    );
                }
                return list;
            }
            case "iterated":
                return listOf(
                    iterated(expression(value.value), value.value.type),
                );
            case "yield": {
                const iterator = outcome(current);
                if (value.value) {
                    const held = expression(value.value);
                    flows.store(
                        iterator,
                        ELEMENTS,
                        value.delegate
                            ? iterated(held, value.value.type)
                            : awaited(held, value.value.type),
                    );
                }
                return read(iterator, SENT);
            }
            case "delete":
                store(value.target, undefined);
                return undefined;
            case "assign": {
                const held = expression(value.value);
                store(value.target, held);
                return held;
            }
            case "update":
                store(value.target, undefined);
                return undefined;
            case "optional-chain":
                return expression(value.value);
            case "view":
                return expression(value.value);
            case "await":
                return awaited(expression(value.value), value.value.type);
            case "unary":
                expression(value.operand);
                return undefined;
            case "binary":
                expression(value.left);
                expression(value.right);
                return undefined;
            case "logical":
                return flows.either(
                    expression(value.left),
                    expression(value.right),
                );
            case "conditional":
                expression(value.test);
                return flows.either(
                    expression(value.then),
                    expression(value.otherwise),
                );
            case "template":
                for (const each of value.values) expression(each);
                return undefined;
            case "sequence": {
                let last: Place | undefined;
                for (const each of value.expressions) last = expression(each);
                return last;
            }
        }
    };
    /** Has a literal hold a field, or what the getter standing for one gives. */
    const hold = (
        object: Place,
        name: string,
        held: Place | undefined,
    ): void => {
        if (!held) return;
        flows.store(object, name, held);
        const got = getterProperty(name);
        if (got !== undefined) flows.store(object, got, call(held, object, []));
    };

    const statement = (value: IrStatement): void => {
        switch (value.kind) {
            case "expression":
                expression(value.value);
                break;
            case "throw":
                flow(expression(value.value), thrown);
                break;
            case "declare":
                if (value.initializer)
                    flow(expression(value.initializer), local(value.local));
                break;
            case "block":
            case "labeled":
                block(value.body);
                break;
            case "if":
                expression(value.test);
                block(value.then);
                if (value.otherwise) block(value.otherwise);
                break;
            case "loop":
                if (value.test) expression(value.test);
                if (value.update) expression(value.update);
                block(value.body);
                break;
            case "for-of": {
                const { type } = value.iterable;
                const each = iterated(expression(value.iterable), type);
                flow(
                    value.await && each ? settled(each) : each,
                    local(value.local),
                );
                block(value.body);
                break;
            }
            case "for-in":
                expression(value.object);
                block(value.body);
                break;
            case "switch":
                expression(value.discriminant);
                for (const clause of value.cases) {
                    if (clause.test) expression(clause.test);
                    block(clause.body);
                }
                break;
            case "return": {
                const held = value.value && expression(value.value);
                if (!held) break;
                const given = current.async
                    ? awaited(held, value.value.type)
                    : held;
                if (current.generator)
                    flows.store(outcome(current), ELEMENTS, given);
                else if (current.async)
                    flows.store(outcome(current), SETTLED, given);
                else flow(given, ofCall(current, RESULT));
                break;
            }
            case "try":
                block(value.body);
                if (value.catchLocal) flow(thrown, local(value.catchLocal));
                if (value.handler) block(value.handler);
                if (value.finalizer) block(value.finalizer);
                break;
            case "break":
            case "continue":
                break;
        }
    };
    const block = (value: IrBlock): void => {
        for (const each of value.statements) statement(each);
    };

    for (const cls of program.classes) constructorValue(cls);
    for (const fn of program.functions) {
        current = fn;
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                flow(expression(parameter.initializer), local(parameter.local));
        block(fn.body);
    }

    // Made now, no question takes back what gives them their values.
    for (const fn of program.functions) if (!fn.owner) receiverOf(fn);

    type Objects = ReadonlySet<MadeObject>;
    /** Whether finding the answer to the current question took too long. */
    let givenUp = false;
    const answer = (changes: () => boolean): boolean | undefined => {
        givenUp = false;
        const answered = changes();
        return givenUp ? undefined : answered;
    };
    const isWritten = (object: MadeObject, name?: string): boolean => {
        if (frozen.has(object)) return false;
        if (!flows.everyPlace(object)) return (givenUp = true);
        return (
            object.writtenAny ||
            (name === undefined
                ? object.written.size > 0
                : object.written.has(name))
        );
    };
    const ownWritten = (held: Objects): boolean =>
        [...held].some((object) => isWritten(object));
    const writes = (held: Objects, name: string): boolean =>
        [...held].some((object) => isWritten(object, name));
    /** What the objects `held` hold under a name; nothing where it is not known. */
    const heldAt = (held: Objects, name: string): Objects => {
        const all = new Set<MadeObject>();
        for (const object of held) {
            const each = flows.everyContent(object, name);
            if (!each) {
                givenUp = true;
                return new Set();
            }
            for (const at of each) all.add(at);
        }
        return all;
    };
    /** Whether a store changes a value generation read off the objects `held`, at any depth. */
    const written = (held: Objects, value: unknown): boolean => {
        if (typeof value !== "object" || value === null || isScalar(value))
            return false;
        const known = Object.entries(value);
        // Generation reads nothing else of a record it knows in part.
        if (isPartial(value) && known.length === 0) return false;
        return (
            held.size === 0 ||
            (isPartial(value)
                ? known.some(([name]) => writes(held, name))
                : ownWritten(held)) ||
            known.some(
                ([name, each]) =>
                    typeof each === "object" &&
                    each !== null &&
                    written(heldAt(held, name), each),
            )
        );
    };
    /** What a local holds; nothing where it is not known, as for one no function of the program had when its flows were read. */
    const objectsOf = (of: IrLocal): Objects => {
        const held = locals.get(of);
        const objects = held && flows.everyObject(held);
        if (held && !objects) givenUp = true;
        return objects ?? new Set();
    };
    return {
        changes: (of, value, path) =>
            answer(() => {
                let held = objectsOf(of);
                for (const [index, name] of path.entries()) {
                    if (held.size === 0 || writes(held, name)) return true;
                    if (index < path.length - 1 || typeof value === "object")
                        held = heldAt(held, name);
                }
                return written(held, value);
            }),
        changesOwn: (of) =>
            answer(() => {
                const held = objectsOf(of);
                return held.size === 0 || ownWritten(held);
            }),
        changesAny: (of) =>
            answer(() => {
                const held = objectsOf(of);
                if (held.size === 0) return holdingOf(of.type) !== "none";
                const visited = new Set<MadeObject>([...hosts, ...others]);
                const stack = [...held];
                for (let next = stack.pop(); next; next = stack.pop()) {
                    if (visited.has(next)) continue;
                    visited.add(next);
                    if (isWritten(next)) return true;
                    const contents = flows.everyContent(next, EVERY);
                    if (!contents) return (givenUp = true);
                    stack.push(...contents);
                }
                return false;
            }),
    };
}
