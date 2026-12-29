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

/**
 * Which stores of a program reach which of its literals: the objects a
 * program makes, in classes of those one place may hold (a union-find over
 * every flow of a value), each class with the class its objects hold under
 * each name and the names a store writes. Two objects one place may hold are
 * of one class, so a store through any alias marks the literal's own.
 *
 * The engine's objects are of one class and the platform's of another, their
 * hosts: no literal is one, so a place that may hold one of them beside
 * others is not of its class, but shares with it what it holds by name. An
 * engine operation reads its arguments but for the fields its descriptor
 * names (`writesFields`), and what it makes holds the fields of its options
 * the type of the result declares. A platform call reads what it is given,
 * and what its result, its callbacks and the platform's own properties of a
 * program's type give may be any of it.
 */
export interface LiteralAliases {
    /**
     * Whether a store may change `value`, what the names of `path` read of
     * the literal `local` holds: a property of the path, or anything of the
     * value, at any depth.
     */
    changes(local: IrLocal, value: unknown, path: readonly string[]): boolean;
    /** Whether a store may change a property or an element of the object `local` holds itself. */
    changesOwn(local: IrLocal): boolean;
    /** Whether a store may change the object `local` holds or a plain one it holds, at any depth. */
    changesAny(local: IrLocal): boolean;
}

/** What a value generation knows in part says of itself. */
export interface PartialValues {
    /** Whether it stands for a primitive only the run knows. */
    readonly isScalar: (value: object) => boolean;
    /** Whether it is a record some of whose fields only the run knows. */
    readonly isPartial: (value: object) => boolean;
}

/** The objects one place may hold. */
interface AliasClass {
    /** The class this one was merged into. */
    parent?: AliasClass;
    /** What the objects hold by name; names of `@` are no property's. */
    fields?: Map<string, AliasClass>;
    /** What they hold under a key only the run knows, which every property shares then. */
    elements?: AliasClass;
    /** The hosts whose objects are among them: what both hold under one name is one class. */
    hosts?: Set<AliasClass>;
    /** Whether a name only the run knows reads them, a host's among them too. */
    keyed?: boolean;
    /** The names a store writes. */
    written?: Set<string>;
    /** Whether a store may write any name. */
    writtenAny?: boolean;
    /** Whether code the analysis does not follow may change the objects, and all they hold. */
    opaque?: boolean;
    /** Whether they are a class's instances. */
    instances?: boolean;
    /** What a call of the functions takes and gives. */
    signature?: Signature;
}

interface Signature {
    readonly parameters: AliasClass[];
    /** What each argument past `parameters` is, where a rest parameter or a spread takes them. */
    rest?: AliasClass;
    readonly receiver: AliasClass;
    readonly result: AliasClass;
    /** The signature this one was merged into. */
    mergedInto?: Signature;
}

/** What a promise settles to, a WeakRef holds. */
const SETTLED = "@value";
/** A map's keys. */
const KEYS = "@key";
/** What a generator's `next(value)` passes in. */
const SENT = "@sent";

/** What a host's objects hold by index. */
const ITEMS = "@item";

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
    const symbol = type.getSymbol();
    return (
        symbol !== undefined &&
        declaredInDomLibrary(symbol) &&
        (symbol.flags & ts.SymbolFlags.Value) !== 0
    );
}

/** The names a key's type allows, where it is a literal type or a union of them. */
function literalKeys(type: ts.Type): readonly string[] | undefined {
    const members = type.isUnion() ? type.types : [type];
    return members.every(
        (member) => member.isStringLiteral() || member.isNumberLiteral(),
    )
        ? members.map((member) => String(member.value))
        : undefined;
}

/** An argument's class, none for a value holding no object, and whether it is spread. */
interface Passed {
    readonly held: AliasClass | undefined;
    readonly type: ts.Type;
    readonly spread: boolean;
}

export function literalAliases(
    program: IrProgram,
    checker: ts.TypeChecker,
    { isScalar, isPartial }: PartialValues,
): LiteralAliases {
    const engine: AliasClass = {};
    const platform: AliasClass = {};
    /** What the program gave the platform, which its properties may give back. */
    const kept: AliasClass = {};
    const isHost = (held: AliasClass): boolean =>
        held === engine || held === platform;
    const thrown: AliasClass = {};
    const locals = new Map<IrLocal, AliasClass | undefined>();
    const functions = new Map<IrFunction, AliasClass>();
    const instances = new Map<IrClass, AliasClass>();
    const constructors = new Map<IrClass, AliasClass>();
    /** The objects whose properties another takes, those by name alone where `named`. */
    const copies: {
        readonly from: AliasClass;
        readonly to: AliasClass;
        readonly named?: (name: string) => boolean;
    }[] = [];
    /** The properties a descriptor gives an object, one of a name or, where `all`, one by each of its own. */
    const definitions: {
        readonly target: AliasClass;
        readonly descriptor: AliasClass;
        readonly name?: string | undefined;
        readonly all?: true;
    }[] = [];
    /** Counts what merges and new fields change, for the copies' fixpoint. */
    let changes = 0;

    const find = (held: AliasClass): AliasClass => {
        let root = held;
        while (root.parent) root = root.parent;
        for (let at = held; at.parent;) {
            const next = at.parent;
            at.parent = root;
            at = next;
        }
        return root;
    };

    const merges: [AliasClass, AliasClass][] = [];
    let merging = false;
    /** Merges two classes, and what they hold under each name. */
    const merge = (
        one: AliasClass | undefined,
        other: AliasClass | undefined,
    ): void => {
        if (!one || !other || one === other) return;
        merges.push([one, other]);
        if (merging) return;
        merging = true;
        for (let next = merges.pop(); next; next = merges.pop())
            mergeRoots(find(next[0]), find(next[1]));
        merging = false;
    };
    /** Has the objects of a host be among those of a class. */
    const admit = (held: AliasClass, host: AliasClass): void => {
        if (held.hosts?.has(host)) return;
        (held.hosts ??= new Set()).add(host);
        changes++;
        shareWithHosts(held, held.fields?.keys() ?? []);
        shareKeysWithHosts(held);
    };
    const shareWithHosts = (
        held: AliasClass,
        names: Iterable<string>,
    ): void => {
        if (!held.hosts) return;
        for (const name of [...names])
            if (!name.startsWith("@"))
                for (const host of held.hosts)
                    merge(
                        held.elements ?? held.fields?.get(name),
                        property(host, name),
                    );
    };
    const shareKeysWithHosts = (held: AliasClass): void => {
        if (!held.hosts || !held.keyed) return;
        for (const host of held.hosts) merge(held.elements, keyed(host));
    };
    const mergeRoots = (into: AliasClass, from: AliasClass): void => {
        if (into === from) return;
        if (isHost(from)) [into, from] = [from, into];
        if (isHost(into)) {
            // A value of both is one of neither's: a cast the run refuses.
            if (!isHost(from)) admit(from, into);
            return;
        }
        if ((from.fields?.size ?? 0) > (into.fields?.size ?? 0))
            [into, from] = [from, into];
        changes++;
        from.parent = into;
        if (from.writtenAny) into.writtenAny = true;
        if (from.opaque) into.opaque = true;
        if (from.instances) into.instances = true;
        if (from.keyed) into.keyed = true;
        for (const host of from.hosts ?? [])
            (into.hosts ??= new Set()).add(host);
        const names = into.hosts && [
            ...(into.fields?.keys() ?? []),
            ...(from.fields?.keys() ?? []),
        ];
        if (from.written)
            if (into.written)
                for (const name of from.written) into.written.add(name);
            else into.written = from.written;
        if (from.fields)
            if (into.fields)
                for (const [name, held] of from.fields) {
                    const own = into.fields.get(name);
                    if (own) merge(own, held);
                    else into.fields.set(name, held);
                }
            else into.fields = from.fields;
        if (from.elements)
            if (into.elements) merge(into.elements, from.elements);
            else into.elements = from.elements;
        shareProperties(into);
        if (names) shareWithHosts(into, names);
        shareKeysWithHosts(into);
        if (from.signature)
            if (into.signature) mergeSignatures(into.signature, from.signature);
            else into.signature = from.signature;
        delete from.fields;
        delete from.elements;
        delete from.written;
        delete from.hosts;
        delete from.signature;
    };
    /** A key only the run knows may be any property's: those of a class read so are one class. */
    const shareProperties = (held: AliasClass): void => {
        const { elements, fields } = held;
        if (!elements || !fields) return;
        // Taken out first: a merge may merge `held` itself.
        const own = [...fields].filter(([name]) => !name.startsWith("@"));
        for (const [name] of own) fields.delete(name);
        for (const [, field] of own) merge(elements, field);
    };
    const mergeSignatures = (into: Signature, from: Signature): void => {
        from.mergedInto = into;
        merge(into.receiver, from.receiver);
        merge(into.result, from.result);
        for (const [index, parameter] of from.parameters.entries())
            merge(parameterAt(into, index), parameter);
        if (from.rest) restFrom(into, from.parameters.length, from.rest);
    };

    const property = (of: AliasClass, name: string): AliasClass => {
        const held = find(of);
        if (held.elements && !name.startsWith("@")) {
            shareWithHosts(held, [name]);
            return find(find(held).elements!);
        }
        const own = (held.fields ??= new Map()).get(name);
        if (own) return find(own);
        const made: AliasClass = {};
        held.fields.set(name, made);
        changes++;
        shareWithHosts(held, [name]);
        return find(made);
    };
    /** What a class's objects hold by index, or under any name. */
    const element = (of: AliasClass): AliasClass =>
        isHost(find(of)) ? property(of, ITEMS) : elementsOf(of);
    /** What they hold under a name only the run knows. */
    const keyed = (of: AliasClass): AliasClass => {
        const elements = elementsOf(of);
        const held = find(of);
        if (!held.keyed) {
            held.keyed = true;
            shareKeysWithHosts(held);
        }
        return find(elements);
    };
    const elementsOf = (of: AliasClass): AliasClass => {
        const held = find(of);
        if (!held.elements) {
            held.elements = {};
            changes++;
            shareProperties(held);
        }
        return find(find(held).elements!);
    };
    const signature = (of: AliasClass): Signature =>
        (find(of).signature ??= {
            parameters: [],
            receiver: {},
            result: {},
        });
    const parameterAt = (given: Signature, index: number): AliasClass => {
        const of = currentSignature(given);
        while (of.parameters.length <= index) {
            if (of.rest) return of.rest;
            of.parameters.push({});
        }
        return of.parameters[index]!;
    };
    /** A signature through those it was merged into. */
    const currentSignature = (of: Signature): Signature =>
        of.mergedInto ? currentSignature(of.mergedInto) : of;
    /** Has every argument from `index` on be of the class `held`. */
    const restFrom = (
        given: Signature,
        index: number,
        held: AliasClass,
    ): void => {
        const of = currentSignature(given);
        const { rest } = of;
        of.rest ??= held;
        const taken = of.parameters.slice(index);
        merge(rest, held);
        for (const parameter of taken) merge(parameter, held);
    };

    const write = (of: AliasClass | undefined, name?: string): void => {
        if (!of) return;
        const held = find(of);
        if (name === undefined) held.writtenAny = true;
        else (held.written ??= new Set()).add(name);
    };
    /** The objects code the analysis does not follow may change. */
    const hidden: AliasClass[] = [];
    const hide = (of: AliasClass | undefined): void => {
        if (of) hidden.push(of);
    };

    /** The class of a value of a type, `held` where a flow gives it one. */
    const typed = (
        type: ts.Type,
        held?: AliasClass,
    ): AliasClass | undefined => {
        const holding = holdingOf(type);
        if (holding === "none") return undefined;
        if (holding === "plain") return held ?? {};
        // Whatever flows here, the value is the host's own.
        return holding === "engine" ? engine : platform;
    };
    const local = (of: IrLocal): AliasClass | undefined => {
        if (!locals.has(of)) locals.set(of, typed(of.type));
        return locals.get(of);
    };

    /** The value a promise settles to, or the value itself where its type says it is none. */
    const awaited = (
        held: AliasClass | undefined,
        type: ts.Type,
    ): AliasClass | undefined => {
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
            return property(held, SETTLED);
        return promises.every((promise) => promise === false)
            ? held
            : settled(held);
    };
    /** A value that may be a promise of what it stands for. */
    const settled = (held: AliasClass): AliasClass => {
        merge(held, property(held, SETTLED));
        return find(held);
    };
    const promiseOf = (value: AliasClass | undefined): AliasClass => {
        const promise: AliasClass = {};
        if (value) merge(property(promise, SETTLED), value);
        return promise;
    };
    const listOf = (elements: AliasClass | undefined): AliasClass =>
        elements ? { elements } : {};
    const entryOf = (key: AliasClass, value: AliasClass): AliasClass => ({
        fields: new Map([
            ["0", key],
            ["1", value],
        ]),
    });
    const mapEntry = (map: AliasClass): AliasClass =>
        entryOf(property(map, KEYS), element(map));

    /** What an iteration of a value gives, one by one. */
    const iterated = (
        held: AliasClass | undefined,
        type: ts.Type,
    ): AliasClass | undefined => {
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
        const elements = element(held);
        if (kinds.every((kind) => kind === "elements")) return elements;
        // An iterable of the program's own, or one its type does not name.
        merge(elements, mapEntry(held));
        const iterator = signature(property(held, ITERATOR_FIELD)).result;
        merge(elements, element(iterator));
        merge(
            elements,
            property(signature(property(iterator, "next")).result, "value"),
        );
        return find(elements);
    };

    const functionClass = (fn: IrFunction): AliasClass => {
        const known = functions.get(fn);
        if (known) return known;
        const receiver = fn.owner ? instanceClass(fn.owner) : {};
        // Its class's instances hold it.
        const held = functions.get(fn);
        if (held) return held;
        const parameters: AliasClass[] = [];
        let rest: AliasClass | undefined;
        for (const parameter of fn.parameters) {
            const taken = local(parameter.local) ?? {};
            if (parameter.rest) rest = element(taken);
            else parameters.push(taken);
        }
        const made: AliasClass = {
            signature: {
                parameters,
                ...(rest && { rest }),
                receiver,
                result: {},
            },
        };
        functions.set(fn, made);
        return made;
    };
    /** The instances of a class and of those it extends or that extend it. */
    const instanceClass = (cls: IrClass): AliasClass => {
        const known = instances.get(cls);
        if (known) return known;
        const made: AliasClass = cls.base
            ? instanceClass(cls.base)
            : { instances: true };
        instances.set(cls, made);
        if (cls.libraryBase && !DATA_BASES.test(cls.libraryBase))
            merge(made, platform);
        for (const [name, method] of cls.methods)
            merge(property(made, name), functionClass(method));
        for (const [name, accessor] of cls.accessors)
            holdAccessor(property(made, name), accessor);
        for (const name of cls.privates)
            holdPrivate(name.static ? constructorClass(cls) : made, name);
        for (const method of cls.keyedMethods) {
            const owner = method.static ? constructorClass(cls) : made;
            merge(
                property(owner, ITERATOR_FIELD),
                functionClass(method.function),
            );
        }
        return made;
    };
    const holdAccessor = (
        held: AliasClass,
        accessor: { readonly get?: IrFunction; readonly set?: IrFunction },
    ): void => {
        if (accessor.get)
            merge(held, signature(functionClass(accessor.get)).result);
        if (accessor.set)
            merge(held, parameterAt(signature(functionClass(accessor.set)), 0));
    };
    const privateKey = (name: IrPrivateName): string =>
        `@${name.class.id}${name.name}`;
    const holdPrivate = (owner: AliasClass, name: IrPrivateName): void => {
        const held = property(owner, privateKey(name));
        if (name.member.kind === "method")
            merge(held, functionClass(name.member.function));
        else if (name.member.kind === "accessor")
            holdAccessor(held, name.member);
    };
    /** The function a construction of `cls` runs. */
    const constructorOf = (cls: IrClass | undefined): IrFunction | undefined =>
        cls && (cls.construct ?? constructorOf(cls.base));
    /** A class itself, as a value. */
    const constructorClass = (cls: IrClass): AliasClass => {
        const known = constructors.get(cls);
        if (known) return known;
        const result = instanceClass(cls);
        const construct = constructorOf(cls);
        const runs = construct && signature(functionClass(construct));
        // Its instances' class may ask for it.
        const held = constructors.get(cls);
        if (held) return held;
        const made: AliasClass = {
            signature: {
                parameters: [...(runs?.parameters ?? [])],
                ...(runs?.rest && { rest: runs.rest }),
                receiver: {},
                result,
            },
        };
        constructors.set(cls, made);
        for (const [name, value] of cls.statics)
            merge(property(made, name), local(value));
        if (cls.base)
            copies.push({
                from: constructorClass(cls.base),
                to: made,
            });
        return made;
    };

    const pass = (into: Signature, given: readonly Passed[]): void => {
        for (const [index, argument] of given.entries()) {
            if (argument.spread) {
                const rest: AliasClass = {};
                for (const later of given.slice(index))
                    merge(
                        rest,
                        later.spread
                            ? iterated(later.held, later.type)
                            : later.held,
                    );
                restFrom(into, index, rest);
                return;
            }
            const parameter = parameterAt(into, index);
            merge(parameter, argument.held);
        }
    };
    const run = (
        called: AliasClass | undefined,
        receiver: AliasClass | undefined,
        given: readonly Passed[],
    ): AliasClass | undefined => {
        if (!called) return undefined;
        const of = signature(called);
        merge(of.receiver, receiver);
        pass(of, given);
        return of.result;
    };
    /** Every value given, and what is made of them, as one. */
    const blend = (given: readonly Passed[]): AliasClass => {
        const mixed: AliasClass = {};
        for (const { held } of given) merge(mixed, held);
        merge(mixed, element(mixed));
        return find(mixed);
    };

    const container = (
        name: string,
        owner: string,
        method: string,
        receiver: AliasClass,
        type: ts.Type,
        given: readonly Passed[],
    ): AliasClass | undefined => {
        const facts = CONTAINER_METHOD_FACTS.get(name);
        if (!facts) {
            const all = [{ held: receiver, type, spread: false }, ...given];
            hide(blend(all));
            return receiver;
        }
        if (facts.receiver !== "reads") write(receiver);
        const array = owner === "Array";
        const callback = given[0]?.held;
        if (method === "reduce" || method === "reduceRight") {
            const total = given[1]?.held ?? element(receiver);
            const of = callback && signature(callback);
            if (of) {
                merge(parameterAt(of, 0), total);
                merge(parameterAt(of, 1), element(receiver));
                merge(parameterAt(of, 3), receiver);
                merge(of.result, total);
            }
            return total;
        }
        if (facts.calls && callback) {
            const of = signature(callback);
            merge(parameterAt(of, 0), element(receiver));
            // A comparison takes two elements; a walk, a map's key or an index.
            if (method.toLowerCase().includes("sort"))
                merge(parameterAt(of, 1), element(receiver));
            else {
                if (!array)
                    merge(
                        parameterAt(of, 1),
                        owner === "Map"
                            ? property(receiver, KEYS)
                            : element(receiver),
                    );
                merge(parameterAt(of, 2), receiver);
            }
            merge(of.receiver, given[1]?.held);
            if (method === "map") return listOf(of.result);
            if (method === "flatMap") {
                merge(of.result, element(of.result));
                return listOf(of.result);
            }
        }
        if (facts.computed) return undefined;
        if (owner === "Map" || owner === "WeakMap")
            switch (method) {
                case "get":
                    return element(receiver);
                case "set":
                    merge(property(receiver, KEYS), given[0]?.held);
                    if (given[1]?.held) merge(element(receiver), given[1].held);
                    return receiver;
                case "keys":
                    return listOf(property(receiver, KEYS));
                case "entries":
                    return listOf(mapEntry(receiver));
                case "values":
                    return listOf(element(receiver));
                default:
                    return undefined;
            }
        if (facts.receiver === "stores" || method === "concat")
            for (const each of given) {
                if (!each.held) continue;
                const list = method === "concat" || each.spread;
                if (list) merge(element(receiver), element(each.held));
                if (!each.spread && !(list && checker.isArrayType(each.type)))
                    merge(element(receiver), each.held);
            }
        switch (method) {
            case "at":
            case "find":
            case "findLast":
            case "pop":
            case "shift":
                return element(receiver);
            case "entries":
                return listOf(
                    entryOf(array ? {} : element(receiver), element(receiver)),
                );
            case "flat":
                merge(element(receiver), element(element(receiver)));
                return listOf(element(receiver));
            case "with":
            case "toSpliced":
                for (const each of given)
                    merge(
                        element(receiver),
                        each.spread
                            ? iterated(each.held, each.type)
                            : each.held,
                    );
                return listOf(element(receiver));
            case "concat":
            case "filter":
            case "slice":
            case "splice":
            case "toReversed":
            case "toSorted":
            case "values":
                return listOf(element(receiver));
            case "keys":
                return array ? undefined : listOf(element(receiver));
            default:
                // `add`, `fill`, `copyWithin`, `reverse` and `sort` answer the receiver.
                return receiver;
        }
    };

    /**
     * What a library or platform function no table names does with what it is
     * given: its result and its callbacks may be handed any of it, and the
     * platform may keep it.
     */
    const unnamed = (
        all: readonly Passed[],
        result: ts.Type,
    ): AliasClass | undefined => {
        const isFunction = (type: ts.Type): boolean =>
            type.getCallSignatures().length > 0;
        const data = all.filter(
            ({ held, type }) =>
                held && !isHost(find(held)) && !isFunction(type),
        );
        const gives = holdingOf(result) === "plain";
        const callbacks = all.filter(
            ({ held, type }) => held && isFunction(type),
        );
        if (data.length === 0 && !gives) return undefined;
        const mixed: AliasClass =
            gives || callbacks.length > 0 ? blend(data) : {};
        for (const { held, type } of callbacks) {
            const of = signature(held!);
            if (data.length > 0)
                for (const [index] of (
                    type.getCallSignatures()[0]?.parameters ?? []
                ).entries()) {
                    const parameter = parameterAt(of, index);
                    if (!isHost(find(parameter))) merge(parameter, mixed);
                }
            if (gives) merge(mixed, of.result);
        }
        for (const { held } of data) merge(kept, held);
        return gives ? settled(mixed) : undefined;
    };

    /** What a library or platform call does with what it is given. */
    const library = (
        name: string,
        receiver: Passed | undefined,
        given: readonly Passed[],
        args: readonly IrArgument[],
        result: ts.Type,
    ): AliasClass | undefined => {
        const own = receiver?.held;
        const first = given[0];
        const method = CONTAINER_METHOD.exec(name);
        if (method)
            return own
                ? container(
                      name,
                      method[1]!,
                      method[2]!,
                      own,
                      receiver.type,
                      given,
                  )
                : undefined;
        const step = ITERATOR_STEP.exec(name);
        if (step && own) {
            if (first?.held) merge(property(own, SENT), first.held);
            const result: AliasClass = {
                fields: new Map([["value", element(own)]]),
            };
            return step[1] ? promiseOf(result) : result;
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
                if (own) {
                    const of = signature(own);
                    merge(of.receiver, first?.held);
                    if (given.length < 2) return own;
                    const all: AliasClass = {};
                    for (const each of given.slice(1)) merge(all, each.held);
                    restFrom(of, 0, all);
                }
                return own;
            case "Promise.prototype.then":
            case "Promise.prototype.catch":
            case "Promise.prototype.finally": {
                if (!own) return undefined;
                const next: AliasClass = {};
                const value = property(next, SETTLED);
                const caught = name === "Promise.prototype.catch";
                if (name !== "Promise.prototype.then" || !first?.held)
                    merge(value, property(own, SETTLED));
                if (name === "Promise.prototype.finally") return next;
                for (const [index, handler] of given.entries()) {
                    if (!handler.held) continue;
                    const of = signature(handler.held);
                    merge(
                        parameterAt(of, 0),
                        caught || index > 0 ? thrown : property(own, SETTLED),
                    );
                    merge(value, settled(of.result));
                }
                return next;
            }
            case "Promise.resolve":
                return promiseOf(first && awaited(first.held, first.type));
            case "Promise.reject":
                merge(thrown, first?.held);
                return {};
            case "Promise.all": {
                const list = args[0] && unview(args[0].value);
                if (
                    first?.held &&
                    list?.kind === "array" &&
                    checker.isTupleType(list.type) &&
                    list.elements.every(({ spread }) => !spread)
                ) {
                    const all: AliasClass = {};
                    for (const [index, each] of list.elements.entries()) {
                        const held = awaited(
                            property(first.held, String(index)),
                            each.value.type,
                        );
                        merge(property(all, String(index)), held);
                    }
                    return promiseOf(all);
                }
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
                const outcome: AliasClass = {
                    fields: new Map([["reason", thrown]]),
                };
                if (each) merge(property(outcome, "value"), settled(each));
                return promiseOf(listOf(outcome));
            }
            case "WeakRef.prototype.deref":
                return own && property(own, SETTLED);
            case "Array.from": {
                if (!first?.held) {
                    const made = given[1]?.held;
                    return listOf(made && signature(made).result);
                }
                const each = iterated(first.held, first.type);
                const made = given[1]?.held;
                if (!made) return listOf(each);
                merge(parameterAt(signature(made), 0), each);
                return listOf(signature(made).result);
            }
            case "Object.values":
                return listOf(first?.held && element(first.held));
            case "Object.entries":
                return listOf(first?.held && entryOf({}, element(first.held)));
            case "Object.fromEntries": {
                const entry = first && iterated(first.held, first.type);
                return listOf(entry && property(entry, "1"));
            }
            case "Object.defineProperties":
                if (first?.held && given[1]?.held)
                    definitions.push({
                        target: first.held,
                        descriptor: given[1].held,
                        all: true,
                    });
                return first?.held;
            case "Object.defineProperty":
            case "Reflect.defineProperty": {
                const names = args[1] && literalKeys(args[1].value.type);
                if (first?.held && given[2]?.held)
                    for (const key of names ?? [undefined])
                        definitions.push({
                            target: first.held,
                            descriptor: given[2].held,
                            name: key,
                        });
                return name === "Object.defineProperty"
                    ? first?.held
                    : undefined;
            }
            case "Object.freeze":
            case "Object.seal":
            case "Object.preventExtensions":
                return first?.held;
            case "Object.assign": {
                for (const [index, source] of args.slice(1).entries()) {
                    const literal = unview(source.value);
                    if (!source.spread && literal.kind === "object")
                        for (const field of literal.layout.fields)
                            write(first?.held, field.name);
                    else write(first?.held);
                    const from = given[index + 1]!;
                    const held = from.spread
                        ? iterated(from.held, from.type)
                        : from.held;
                    if (held && first?.held)
                        copies.push({
                            from: held,
                            to: first.held,
                        });
                }
                return first?.held;
            }
        }
        const facts = LIBRARY_CALL_FACTS.get(name);
        if (facts) {
            if (facts.result === "computed" && facts.arguments === "reads")
                return undefined;
            if (!given.some(({ held }) => held)) return undefined;
            const mixed = blend(given);
            if (facts.arguments !== "reads") hide(mixed);
            return mixed;
        }
        if (PURE_OWNERS.test(name) || (receiver && !own)) return undefined;
        return unnamed(receiver ? [receiver, ...given] : given, result);
    };

    const construction = (
        name: string,
        given: readonly Passed[],
        result: ts.Type,
    ): AliasClass | undefined => {
        const [first, second] = given;
        switch (name) {
            case "Map":
            case "WeakMap": {
                const entry = first && iterated(first.held, first.type);
                const made: AliasClass = {};
                if (entry) {
                    merge(property(made, KEYS), property(entry, "0"));
                    merge(element(made), property(entry, "1"));
                }
                return made;
            }
            case "Set":
            case "WeakSet":
                return listOf(first && iterated(first.held, first.type));
            case "Array": {
                const made: AliasClass = {};
                for (const { held } of given) merge(element(made), held);
                return made;
            }
            case "WeakRef":
                return promiseOf(first?.held);
            case "Promise": {
                const made: AliasClass = {};
                if (first?.held) {
                    const executor = signature(first.held);
                    const resolve = signature(parameterAt(executor, 0));
                    const reject = signature(parameterAt(executor, 1));
                    merge(
                        property(made, SETTLED),
                        settled(parameterAt(resolve, 0)),
                    );
                    merge(thrown, parameterAt(reject, 0));
                }
                return made;
            }
            case "Proxy":
                hide(first?.held);
                hide(second?.held);
                return first?.held;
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

    const call = (
        callee: IrCallee,
        args: readonly IrArgument[],
        given: readonly Passed[],
        operation: string | undefined,
        result: ts.Type,
    ): AliasClass | undefined => {
        switch (callee.kind) {
            case "function":
                return run(
                    functionClass(callee.function),
                    callee.receiver && expression(callee.receiver),
                    given,
                );
            case "keyed-method": {
                const receiver = expression(callee.receiver);
                expression(callee.key);
                if (!receiver) return undefined;
                merge(element(receiver), property(receiver, ITERATOR_FIELD));
                return run(element(receiver), receiver, given);
            }
            case "private": {
                const receiver = expression(callee.receiver);
                return (
                    receiver &&
                    run(
                        property(receiver, privateKey(callee.name)),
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
                    run(property(receiver, callee.name), receiver, given)
                );
            }
            case "value":
                return run(expression(callee.value), undefined, given);
            case "super": {
                const construct = constructorOf(callee.class);
                return (
                    construct && run(functionClass(construct), undefined, given)
                );
            }
            case "super-method": {
                const receiver = expression(callee.receiver);
                const method = classMethod(callee.class, callee.name);
                return method && run(functionClass(method), receiver, given);
            }
            case "intrinsic": {
                const receiver = callee.receiver && {
                    held: expression(callee.receiver),
                    type: callee.receiver.type,
                    spread: false,
                };
                if (operation === undefined)
                    return library(callee.name, receiver, given, args, result);
                const made = resultOf(result);
                const parameters = engineOperation(operation)?.parameters;
                for (const [index, { held }] of given.entries()) {
                    if (!held || isHost(find(held))) continue;
                    const parameter = parameters?.[index];
                    if (parameter?.kind === "bag" && parameter.writesFields)
                        for (const name of parameter.writesFields)
                            write(held, name);
                    copies.push({ from: held, ...made });
                }
                return made.held;
            }
        }
    };

    /**
     * What an engine operation makes, a promise of it included, and which
     * fields of its options a read of it gives: those its type declares,
     * a function never read from it.
     */
    const resultOf = (
        type: ts.Type,
    ): {
        readonly held: AliasClass;
        readonly to: AliasClass;
        readonly named: (name: string) => boolean;
    } => {
        const made = checker.getAwaitedType(type) ?? type;
        const isObject = holdingOf(made) === "engine";
        const to: AliasClass = isObject ? engine : {};
        return {
            held: made === type ? to : promiseOf(to),
            to,
            named: (name) => {
                if (!isObject) return true;
                const declared = checker.getPropertyOfType(
                    checker.getNonNullableType(made),
                    name,
                );
                return (
                    declared !== undefined &&
                    holdingOf(checker.getTypeOfSymbol(declared)) === "plain"
                );
            },
        };
    };

    /** Walks a store's target; `held`, the value stored. */
    const store = (target: IrPlace, held: AliasClass | undefined): void => {
        switch (target.kind) {
            case "local":
            case "static":
                merge(local(target.local), held);
                break;
            case "property": {
                const object = expression(target.object);
                write(object, target.name);
                if (object && held) merge(property(object, target.name), held);
                break;
            }
            case "private": {
                const object = expression(target.object);
                if (object && held)
                    merge(property(object, privateKey(target.name)), held);
                break;
            }
            case "element": {
                const object = expression(target.object);
                expression(target.index);
                const names = literalKeys(target.index.type);
                for (const name of names ?? [undefined]) write(object, name);
                if (object && held)
                    merge(at(object, target.object, target.index), held);
                break;
            }
        }
    };

    /** What an object holds under a key. */
    const at = (
        held: AliasClass,
        object: IrExpression,
        index: IrExpression,
    ): AliasClass => {
        const names = literalKeys(index.type);
        const name = names?.length === 1 ? names[0] : undefined;
        if (name !== undefined && !checker.isArrayType(object.type))
            return property(held, name);
        return holdsOnly(index.type, ["number"]) ? element(held) : keyed(held);
    };

    const expression = (value: IrExpression): AliasClass | undefined => {
        const held = flowOf(value);
        return typed(value.type, held);
    };
    const flowOf = (value: IrExpression): AliasClass | undefined => {
        switch (value.kind) {
            case "constant":
            case "unbound":
            case "regexp":
                return undefined;
            case "local":
                return local(value.local);
            case "this":
                return current.owner
                    ? instanceClass(current.owner)
                    : signature(functionClass(current)).receiver;
            case "global": {
                if (isGlobalObject(value)) return platform;
                const facts = LIBRARY_CALL_FACTS.get(value.name);
                const made: AliasClass = {};
                if (
                    value.type.getCallSignatures().length > 0 &&
                    !(
                        facts?.arguments === "reads" &&
                        facts.result === "computed"
                    )
                )
                    hide(made);
                return made;
            }
            case "class":
                return constructorClass(value.class);
            case "closure":
                return functionClass(value.function);
            case "property": {
                const object = expression(value.object);
                if (!object || holdingOf(value.type) === "none")
                    return undefined;
                const held = property(object, value.name);
                if (
                    holdingOf(value.type) === "plain" &&
                    value.type.getCallSignatures().length === 0 &&
                    declaredInDomLibrary(
                        checker.getPropertyOfType(
                            checker.getNonNullableType(value.object.type),
                            value.name,
                        ),
                    )
                ) {
                    merge(held, kept);
                    merge(held, element(kept));
                }
                return find(held);
            }
            case "private": {
                const object = expression(value.object);
                return object && property(object, privateKey(value.name));
            }
            case "super-property": {
                const receiver = expression(value.receiver);
                return receiver && property(receiver, value.name);
            }
            case "element": {
                const object = expression(value.object);
                expression(value.index);
                return object && holdingOf(value.type) !== "none"
                    ? at(object, value.object, value.index)
                    : undefined;
            }
            case "has-private":
                expression(value.object);
                return undefined;
            case "call":
                return call(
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
                return call(
                    value.callee,
                    [],
                    [{ held: {}, type: value.type, spread: false }, ...given],
                    undefined,
                    value.type,
                );
            }
            case "new": {
                const construct = constructorOf(value.class);
                const given = passed(value.arguments);
                const made = instanceClass(value.class);
                if (construct) run(functionClass(construct), made, given);
                return made;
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
                const made: AliasClass = {};
                for (const [index, field] of value.fields.entries())
                    hold(
                        made,
                        value.layout.fields[index]!.name,
                        expression(field),
                    );
                return made;
            }
            case "object-members": {
                const made: AliasClass = {};
                for (const member of value.members)
                    switch (member.kind) {
                        case "field":
                            hold(
                                made,
                                value.layout.fields[member.field]!.name,
                                expression(member.value),
                            );
                            break;
                        case "accessor":
                            holdAccessor(
                                property(
                                    made,
                                    value.layout.fields[member.field]!.name,
                                ),
                                member,
                            );
                            for (const fn of [member.get, member.set])
                                if (fn)
                                    merge(
                                        signature(functionClass(fn)).receiver,
                                        made,
                                    );
                            break;
                        case "keyed": {
                            expression(member.key);
                            const held = expression(member.value);
                            if (held) merge(at(made, value, member.key), held);
                            break;
                        }
                        default: {
                            const from = expression(member.value);
                            if (from) copies.push({ from, to: made });
                        }
                    }
                return made;
            }
            case "array": {
                const made: AliasClass = {};
                const named =
                    checker.isTupleType(value.made ?? value.type) &&
                    value.elements.every(({ spread }) => !spread);
                for (const [index, each] of value.elements.entries()) {
                    const held = expression(each.value);
                    const taken = each.spread
                        ? iterated(held, each.value.type)
                        : held;
                    if (taken)
                        merge(
                            named
                                ? property(made, String(index))
                                : element(made),
                            taken,
                        );
                }
                return made;
            }
            case "iterated":
                return listOf(
                    iterated(expression(value.value), value.value.type),
                );
            case "yield": {
                const iterator = signature(functionClass(current)).result;
                if (value.value) {
                    const held = expression(value.value);
                    const given = value.delegate
                        ? iterated(held, value.value.type)
                        : awaited(held, value.value.type);
                    if (given) merge(element(iterator), given);
                }
                return property(iterator, SENT);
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
                return either(expression(value.left), expression(value.right));
            case "conditional":
                expression(value.test);
                return either(
                    expression(value.then),
                    expression(value.otherwise),
                );
            case "template":
                for (const each of value.values) expression(each);
                return undefined;
            case "sequence": {
                let last: AliasClass | undefined;
                for (const each of value.expressions) last = expression(each);
                return last;
            }
        }
    };
    const either = (
        one: AliasClass | undefined,
        other: AliasClass | undefined,
    ): AliasClass | undefined => {
        merge(one, other);
        return one ?? other;
    };
    /** A literal's field, a getter's function and a proxied object standing for what reads of the object give. */
    const hold = (
        made: AliasClass,
        name: string,
        held: AliasClass | undefined,
    ): void => {
        if (!held) return;
        merge(property(made, name), held);
        const got = getterProperty(name);
        if (got !== undefined) {
            merge(property(made, got), signature(held).result);
            merge(signature(held).receiver, made);
        }
        if (name === PROXIED_FIELD) merge(made, held);
    };

    /** Defines the property `name` of an object, or one of any name, by a descriptor. */
    const define = (
        target: AliasClass,
        descriptor: AliasClass,
        name: string | undefined,
    ): void => {
        write(target, name);
        const { elements, fields } = find(descriptor);
        const value = elements ?? fields?.get("value");
        const get = elements ?? fields?.get("get");
        const set = elements ?? fields?.get("set");
        if (!value && !get && !set) return;
        const held =
            name === undefined ? keyed(target) : property(target, name);
        merge(held, value);
        for (const accessor of [get, set])
            if (accessor) merge(signature(accessor).receiver, target);
        if (get) merge(held, signature(get).result);
        if (set) merge(held, parameterAt(signature(set), 0));
    };

    const statement = (value: IrStatement): void => {
        switch (value.kind) {
            case "expression":
                expression(value.value);
                break;
            case "throw":
                merge(thrown, expression(value.value));
                break;
            case "declare":
                if (value.initializer)
                    merge(local(value.local), expression(value.initializer));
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
                merge(
                    local(value.local),
                    value.await && each ? settled(each) : each,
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
                const { result } = signature(functionClass(current));
                const given = current.async
                    ? awaited(held, value.value.type)
                    : held;
                merge(
                    current.generator
                        ? element(result)
                        : current.async
                          ? property(result, SETTLED)
                          : result,
                    given,
                );
                break;
            }
            case "try":
                block(value.body);
                if (value.catchLocal) merge(local(value.catchLocal), thrown);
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

    for (const cls of program.classes) {
        instanceClass(cls);
        constructorClass(cls);
    }
    for (const fn of program.functions) {
        current = fn;
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                merge(
                    local(parameter.local),
                    expression(parameter.initializer),
                );
        block(fn.body);
    }
    for (let before = -1; before !== changes;) {
        before = changes;
        for (const { from, to, named } of copies) {
            const source = find(from);
            if (source === find(to)) continue;
            if (source.elements && (!named || source.keyed))
                merge(keyed(to), source.elements);
            for (const [name, held] of [...(find(from).fields ?? [])])
                if (
                    (!name.startsWith("@") || name === ITERATOR_FIELD) &&
                    (!named || named(name))
                )
                    merge(property(to, name), held);
        }
        for (const { target, descriptor, name, all } of definitions)
            if (all) {
                const { elements, fields } = find(descriptor);
                if (elements) define(target, elements, undefined);
                for (const [key, held] of [...(fields ?? [])])
                    if (!key.startsWith("@")) define(target, held, key);
            } else define(target, descriptor, name);
    }
    // Code not followed may change what it holds at any depth.
    const reached = new Set<AliasClass>();
    for (let next = hidden.pop(); next; next = hidden.pop()) {
        const held = find(next);
        if (reached.has(held)) continue;
        reached.add(held);
        held.opaque = true;
        hidden.push(...(held.fields?.values() ?? []));
        if (held.elements) hidden.push(held.elements);
        if (held.signature) {
            const { parameters, rest, receiver, result } = held.signature;
            hidden.push(...parameters, receiver, result);
            if (rest) hidden.push(rest);
        }
    }

    const ownWritten = (held: AliasClass): boolean =>
        held.writtenAny === true ||
        held.opaque === true ||
        (held.written?.size ?? 0) > 0;
    const writes = (held: AliasClass, name: string): boolean =>
        held.writtenAny === true ||
        held.opaque === true ||
        held.written?.has(name) === true;
    const heldAt = (held: AliasClass, name: string): AliasClass | undefined => {
        const next = held.elements ?? held.fields?.get(name);
        return next && find(next);
    };
    /** Whether a store changes a value generation read off the objects `held`, at any depth. */
    const written = (held: AliasClass | undefined, value: unknown): boolean => {
        if (typeof value !== "object" || value === null || isScalar(value))
            return false;
        const known = Object.entries(value);
        // Generation reads nothing else of a record it knows in part.
        if (isPartial(value) && known.length === 0) return false;
        return (
            !held ||
            (isPartial(value)
                ? known.some(([name]) => writes(held, name))
                : ownWritten(held)) ||
            known.some(([name, each]) => written(heldAt(held, name), each))
        );
    };
    /** What a local holds; undefined for one no function of the program had when its flows were read. */
    const rootOf = (of: IrLocal): AliasClass | undefined => {
        const held = locals.get(of);
        return held && find(held);
    };
    return {
        changes(of, value, path) {
            let held = rootOf(of);
            for (const [index, name] of path.entries()) {
                if (!held || writes(held, name)) return true;
                held = heldAt(held, name);
                if (!held && index < path.length - 1) return true;
            }
            return written(held, value);
        },
        changesOwn(of) {
            const held = rootOf(of);
            return !held || ownWritten(held);
        },
        changesAny(of) {
            const held = rootOf(of);
            if (!held) return holdingOf(of.type) !== "none";
            const visited = new Set<AliasClass>([find(engine), find(platform)]);
            const stack = [held];
            for (let next = stack.pop(); next; next = stack.pop()) {
                const root = find(next);
                if (visited.has(root) || root.instances) continue;
                visited.add(root);
                if (ownWritten(root)) return true;
                if (root.elements) stack.push(root.elements);
                for (const [name, field] of root.fields ?? [])
                    if (!name.startsWith("@")) stack.push(field);
            }
            return false;
        },
    };
}
