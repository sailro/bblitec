import ts from "typescript";
import { ERROR_CONSTRUCTORS } from "../compiler/error-values.js";
import { STRUCTURED_CLONE_PROPERTIES } from "../compiler/library-call-facts.js";
import {
    declaredInDefaultLibrary,
    declaredInDomLibrary,
    libraryName,
    prototypeMethodName,
} from "../compiler/symbols.js";
import {
    closedPropertyNames,
    holdsOnly,
    isArrayOrTupleType,
    mayBeFunction,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import { engineFlows } from "./engine-flows.js";
import { makerOf } from "./fold.js";
import {
    SENT,
    libraryFlows,
    untypedMethods,
    type ArgumentForm,
    type Passed,
} from "./library-flows.js";
import { holdingOf, holdsNoLiteral } from "./value-holdings.js";
import { someExpression, walker, walkFunction } from "./walk.js";
import {
    ITERATOR_FIELD,
    PROXIED_FIELD,
    classMethod,
    engineCallName,
    engineOperationName,
    fieldsSetAfter,
    getterProperty,
    isGlobalObject,
    localInitializer,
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
import {
    ELEMENTS,
    EVERY,
    INDEXED,
    NAMES,
    MADE_RESULT,
    NOT_FINITE,
    PASSED_ON,
    RECEIVER,
    RESULT,
    SETTLED,
    ValueFlows,
    argumentKey,
    argumentOf,
    type MadeObject,
    type ObjectKind,
    type Place,
} from "./value-flows.js";

/**
 * Which stores of a program reach which of its literals: each object a
 * program makes flows to the places it is given to (`ValueFlows`), and a
 * store writes those its place may hold.
 *
 * The engine's objects are one object and the platform's another, their
 * hosts. An engine operation does with its arguments what its pinned body
 * does (`engineHolds`): it writes some, and keeps some, which its objects
 * then hold under the same names. A platform call reads what
 * it is given, and what its result, its callbacks and the platform's own
 * properties of a program's type give may be any of it.
 */
export interface LiteralAliases {
    /**
     * Whether a store may change `value`, what the names of `path` read of
     * the literal `local` holds: a property of the path, or anything of the
     * value, at any depth. `whole`: all of the literal generation knows,
     * which says which one of those the local may hold it is (`makerOf`).
     */
    changes(
        local: IrLocal,
        value: unknown,
        path: readonly string[],
        whole?: unknown,
    ): boolean;
    /** Whether a store may change a property or an element of the object `local` holds itself. */
    changesOwn(local: IrLocal): boolean;
    /**
     * Whether a store other than the engine's to an element of what one of
     * its own objects holds may: the native ones hold a copy, which theirs write.
     */
    changesApart(local: IrLocal): boolean;
    /**
     * Whether a store may change the object `local` holds or a plain one it
     * holds, at any depth: `"not finite"` where it only replaces their
     * numbers not finite.
     */
    changesAny(local: IrLocal): boolean | "not finite";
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
/** The library classes whose own fields and methods a program class extending them holds no platform object by. */
const DATA_BASES = /^(?:Map|Set|WeakMap|WeakSet|Array|Promise|\w*Error)$/;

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

/** Whether two expressions read one local, which holds one value. */
function isSameConstant(one: IrExpression, other: IrExpression): boolean {
    const [read, again] = [unview(one), unview(other)];
    return (
        read.kind === "local" &&
        again.kind === "local" &&
        read.local === again.local &&
        !read.local.reassigned
    );
}

/** Whether an expression reads a local nothing reassigns. */
const isLocal = (expression: IrExpression, local: IrLocal): boolean => {
    const read = unview(expression);
    return read.kind === "local" && read.local === local && !local.reassigned;
};

/** Whether a value, or a constant it reads, is read under a key. */
function readsKey(
    value: IrExpression,
    key: IrLocal,
    seen = new Set<IrLocal>(),
): boolean {
    let reads = false;
    walker((read) => {
        if (read.kind === "element") reads ||= isLocal(read.index, key);
        if (reads || read.kind !== "local" || seen.has(read.local)) return;
        seen.add(read.local);
        const from = localInitializer(read.local);
        reads = from !== undefined && readsKey(from, key, seen);
    }).expression(value);
    return reads;
}

/** A store under a constant key. */
interface KeyedStore {
    readonly key: IrLocal;
    readonly target: IrPlace & { readonly kind: "element" };
    readonly value: IrExpression;
    readonly takes: TakenValues;
}

/** The reads of an object's value under a store's key which the store may take as it is, each with the object. */
interface TakenValues {
    readonly values: ReadonlyMap<IrExpression, IrExpression>;
    /** Those a call of a function answers its own argument by. */
    readonly given: ReadonlyMap<IrExpression, IrExpression>;
    /** Whether the store takes no other value. */
    readonly alone: boolean;
}

/** A store under a constant naming a property only the run knows, where its value is read under it too. */
function keyedStore(
    store: IrExpression & { kind: "assign" },
): KeyedStore | undefined {
    const { target, value } = store;
    if (store.operator !== undefined || target.kind !== "element")
        return undefined;
    const key = unview(target.index);
    return key.kind === "local" &&
        !key.local.reassigned &&
        unnamedKey(target.index.type) === NAMES &&
        !literalKeys(target.index) &&
        readsKey(value, key.local)
        ? {
              key: key.local,
              target,
              value,
              takes: takenValues(value, key.local),
          }
        : undefined;
}

/** The parameter of a function an expression reads as its call gives it, -1 for another. */
const passedParameter = (fn: IrFunction, read: IrExpression): number =>
    read.kind === "local" && !read.local.reassigned
        ? fn.parameters.findIndex(
              ({ local, initializer, rest }) =>
                  local === read.local && !initializer && !rest,
          )
        : -1;

const passedArguments = new WeakMap<IrFunction, ReadonlySet<number>>();
/** The arguments a call of a function may answer as they are given. */
function passedOn(fn: IrFunction): ReadonlySet<number> {
    const known = passedArguments.get(fn);
    if (known) return known;
    const found = new Set<number>();
    const answered = (value: IrExpression): void => {
        const read = unview(value);
        if (read.kind === "conditional") {
            answered(read.then);
            answered(read.otherwise);
            return;
        }
        const parameter = passedParameter(fn, read);
        if (parameter >= 0) found.add(parameter);
    };
    if (!fn.async && !fn.generator)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (statement.kind === "return" && statement.value)
                    answered(statement.value);
            },
        );
    passedArguments.set(fn, found);
    return found;
}

function takenValues(value: IrExpression, key: IrLocal): TakenValues {
    const values = new Map<IrExpression, IrExpression>();
    const given = new Map<IrExpression, IrExpression>();
    /** Whether an expression only reads an object's value under the key, one of `among`. */
    const isTaken = (
        read: IrExpression,
        among: Map<IrExpression, IrExpression>,
    ): boolean => {
        const from = read.kind === "local" && localInitializer(read.local);
        const element = from ? unview(from) : read;
        if (element.kind !== "element" || !isLocal(element.index, key))
            return false;
        among.set(read, element.object);
        return true;
    };
    const takesOnly = (each: IrExpression): boolean => {
        const read = unview(each);
        const branches =
            read.kind === "conditional"
                ? [read.then, read.otherwise]
                : read.kind === "logical"
                  ? [read.left, read.right]
                  : [];
        if (branches.length > 0) return branches.map(takesOnly).every(Boolean);
        if (
            read.kind === "call" &&
            read.callee.kind === "function" &&
            !read.arguments.some(({ spread }) => spread)
        )
            for (const index of passedOn(read.callee.function)) {
                const argument = read.arguments[index];
                if (argument) isTaken(unview(argument.value), given);
            }
        return isTaken(read, values);
    };
    const alone = takesOnly(value);
    return { values, given, alone };
}

/** The locals a test that holds finds a number not finite in (`!Number.isFinite(child)`). */
function foundNotFinite(test: IrExpression): readonly IrLocal[] {
    const value = unview(test);
    if (value.kind === "logical" && value.operator === "&&")
        return [value.left, value.right].flatMap(foundNotFinite);
    const tested =
        value.kind === "unary" && value.operator === "!"
            ? unview(value.operand)
            : undefined;
    if (
        tested?.kind !== "call" ||
        tested.callee.kind !== "intrinsic" ||
        tested.callee.name !== "Number.isFinite"
    )
        return [];
    const [argument] = tested.arguments;
    const read = argument && unview(argument.value);
    return read?.kind === "local" &&
        !read.local.reassigned &&
        holdsOnly(read.type, ["number"])
        ? [read.local]
        : [];
}

/** What the source says of an argument. */
function formOf(value: IrExpression): ArgumentForm {
    const literal = unview(value);
    return {
        made: LITERALS.has(literal.kind),
        fields:
            literal.kind === "object"
                ? literal.layout.fields.map(({ name }) => name)
                : undefined,
        names: literalKeys(value),
        elements:
            literal.kind === "array" &&
            isArrayOrTupleType(literal.type) &&
            literal.elements.every(({ spread }) => !spread)
                ? literal.elements.map((each) => each.value.type)
                : undefined,
    };
}

/** Whether a type says nothing of the values it may be of. */
const isUntyped = (type: ts.Type): boolean =>
    unionMembers(type).some(
        (member) =>
            valueKindOf(member) === "unknown" ||
            Boolean(member.flags & ts.TypeFlags.TypeParameter),
    );

/** Whether a test found the value of a local to be a view of bytes (`ArrayBuffer.isView`), which no object of the program's is. */
const isFoundView = (read: IrExpression): boolean =>
    read.kind === "local" &&
    read.type !== read.local.type &&
    unionMembers(read.type).every((member) =>
        (member.isIntersection() ? member.types : [member]).some(
            (each) => libraryName(each) === "ArrayBufferView",
        ),
    );

/** The key of a class's `prototype`, which no copy of the class takes. */
const PROTOTYPE = "@prototype";
/** What an instance gives as its `constructor`: its class. */
const CONSTRUCTOR = "@constructor";
/** What the names a class or an instance answers beside its own properties are held under. */
const INHERITED: ReadonlyMap<string, string> = new Map([
    ["prototype", PROTOTYPE],
    ["constructor", CONSTRUCTOR],
]);

/** What a key whose value only the run knows names: an element, or any name. */
const unnamedKey = (type: ts.Type): string =>
    holdsOnly(type, ["number"]) ? ELEMENTS : NAMES;

export function literalAliases(
    program: IrProgram,
    checker: ts.TypeChecker,
    { isScalar, isPartial }: PartialValues,
): LiteralAliases {
    const flows = new ValueFlows();
    const model = libraryFlows(flows);
    const {
        awaited,
        call,
        construction,
        copy,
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
        opaque,
        others,
        programsOf,
        place,
        platform,
        promiseOf,
        read,
        run,
        settled,
        thrown,
        unnamed,
    } = model;
    const pinned = engineFlows(flows, model);
    /** What the program knows as the engine's: the objects it makes, and the literals given as such. */
    const engine = place();
    flows.flow(pinned.made, engine);
    hosts.add(engine);
    const objects = new Set([...engine.holds, ...platform.holds]);
    const isHost = (held: Place): boolean => hosts.has(held);
    const locals = new Map<IrLocal, Place | undefined>();
    const functions = new Map<IrFunction, MadeObject>();
    const instances = new Map<IrClass, Place>();
    const constructors = new Map<IrClass, Place>();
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
            case "leaf":
                return leaves;
            case "plain":
                return held();
        }
    };
    const flow = (from: Place | undefined, to: Place | undefined): void => {
        if (to && !isHost(to)) flows.flow(from, to);
    };
    /** The objects given to what a type says holds none, which a read of such a value as an object may give. */
    const mistyped = place();
    const local = (of: IrLocal): Place => {
        if (!locals.has(of)) locals.set(of, typed(of.type, place));
        return locals.get(of) ?? mistyped;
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
    /** The `this` of a function: what its calls give it and, of a class's, its instances. */
    const receiverOf = (fn: IrFunction): Place => {
        let held = receivers.get(fn);
        if (!held) {
            const { owner } = fn;
            // A call through a place several classes' instances reach gives each its own.
            held = owner
                ? flows.place((object) => !isInstance(object))
                : place();
            flow(ofCall(fn, RECEIVER), held);
            if (owner) held = flows.either(instanceOf(owner), held)!;
            receivers.set(fn, held);
        }
        return held;
    };
    /** An object a construction makes, which is no literal. */
    const instanceMade = (): Place => {
        const held = made("record");
        for (const object of held.holds) others.add(object);
        return held;
    };
    /** Whether the program constructs or completes a function that is no class, which has a prototype of its own then. */
    const prototypes = someExpression(
        program,
        (each) =>
            each.kind === "construct" ||
            (each.kind === "property" &&
                each.name === "prototype" &&
                unview(each.object).kind !== "class"),
    );
    const functionObject = (fn: IrFunction): MadeObject => {
        const known = functions.get(fn);
        if (known) return known;
        const object = flows.object("record");
        others.add(object);
        functions.set(fn, object);
        if (prototypes) {
            const prototype = instanceMade();
            flow(prototype, flows.content(object, PROTOTYPE));
            flows.store(prototype, CONSTRUCTOR, flows.holding(object));
        }
        const parameters: (Place | undefined)[] = [];
        let rest: Place | undefined;
        for (const parameter of fn.parameters) {
            const taken = local(parameter.local);
            if (parameter.rest) {
                if (isHost(taken)) continue;
                const list = flows.object("Array");
                rest = flows.content(list, ELEMENTS);
                flow(flows.holding(list), taken);
            } else parameters.push(taken);
        }
        object.given = (key, value) => {
            const argument = argumentOf(key);
            if (!argument) return;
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

    /** The instances of the program's classes. */
    const ofClasses = new Set<MadeObject>();
    const isInstance = (object: MadeObject): boolean => ofClasses.has(object);
    /** The instances of a class and of those it extends or that extend it. */
    const instanceOf = (cls: IrClass): Place => {
        const known = instances.get(cls);
        if (known) return known;
        const held = cls.base
            ? instanceOf(cls.base)
            : made(cls.libraryBase ? undefined : "record");
        instances.set(cls, held);
        const [object] = held.holds;
        others.add(object!);
        ofClasses.add(object!);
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
        const object = flows.object("record");
        others.add(object);
        const held = flows.holding(object);
        constructors.set(cls, held);
        const instance = instanceOf(cls);
        flow(instance, flows.content(object, RESULT));
        // A constructor may answer another object than its own, `super()` too.
        for (let each: IrClass | undefined = cls; each; each = each.base)
            if (each.construct) flow(ofCall(each.construct, RESULT), instance);
        flows.store(held, PROTOTYPE, instance);
        flows.store(instance, CONSTRUCTOR, held);
        const construct = constructorOf(cls);
        const runs = construct && functionObject(construct);
        object.given = (key, value) => {
            if (runs) flow(value, flows.content(runs, key));
        };
        for (const [name, value] of cls.statics) {
            const field = flows.declared(object, name);
            if (holdingOf(value.type) === "none") continue;
            flow(local(value), field);
            flow(field, local(value));
        }
        if (cls.base) flows.copy(constructorValue(cls.base), held);
        return held;
    };

    /** Whether a platform property gives what the program gave the platform: its declaration names no type of it. */
    const givesBack = (value: IrExpression & { kind: "property" }): boolean => {
        const property = checker.getPropertyOfType(
            checker.getNonNullableType(value.object.type),
            value.name,
        );
        if (!declaredInDomLibrary(property)) return false;
        const { valueDeclaration } = property!;
        const owner = valueDeclaration?.parent;
        if (
            owner &&
            ts.isInterfaceDeclaration(owner) &&
            STRUCTURED_CLONE_PROPERTIES.has(`${owner.name.text}.${value.name}`)
        )
            return false;
        const declared =
            valueDeclaration &&
            ts.isPropertySignature(valueDeclaration) &&
            valueDeclaration.type
                ? checker.getTypeFromTypeNode(valueDeclaration.type)
                : value.type;
        return isUntyped(declared);
    };

    /** What the objects of a place hold under a name. */
    const readNamed = (object: Place, name: string): Place => {
        const inherited = INHERITED.get(name);
        return inherited
            ? flows.either(read(object, name), read(object, inherited))!
            : read(object, name);
    };
    /** What they give under a name only the run knows. */
    const readAny = (object: Place): Place =>
        flows.either(
            read(object, EVERY),
            ...[...INHERITED.values()].map((key) => read(object, key)),
        )!;

    /**
     * Has the objects of a place hold a value under a key: a function there
     * is one the language and the platform call on them as well
     * (`toJSON`, `valueOf`, an iterator's `return`, `handleEvent`).
     */
    const hold = (
        object: Place,
        key: string,
        held: Place | undefined,
        type: ts.Type,
    ): void => {
        if (!held) return;
        flows.store(object, key, held);
        if (mayBeFunction(type)) flows.store(held, RECEIVER, object);
    };

    /** What the function being walked returns to and yields. */
    let current: IrFunction = program.entry;
    /** The store under a constant key being walked, the name the key is taken to be, none for one only the run knows, and what is read by it. */
    let named:
        | (Pick<KeyedStore, "key" | "takes"> & {
              readonly name: string | undefined;
              readonly read: Set<Place>;
          })
        | undefined;

    const passed = (args: readonly IrArgument[]): Passed[] =>
        args.map(({ value, spread }) => ({
            held: expression(value),
            type: value.type,
            spread,
            taken: named?.takes.given.has(unview(value)),
            form: () => formOf(value),
        }));

    /** What an operation of the engine's does with what it is given. */
    const engineCall = (
        name: string,
        given: readonly Passed[],
    ): Place | undefined => {
        const held = pinned.operation(name);
        return held && run(held, undefined, given);
    };

    const isDeclaredMember = (type: ts.Type, name: string): boolean =>
        unionMembers(checker.getNonNullableType(type)).every(
            (member) =>
                checker.getPropertyOfType(
                    member,
                    getterProperty(name) ?? name,
                ) !== undefined,
        );

    const callOf = (
        callee: IrCallee,
        given: readonly Passed[],
        operated: string | undefined,
        result: ts.Type,
    ): Place | undefined => {
        switch (callee.kind) {
            case "function": {
                const { function: fn, receiver } = callee;
                const passed = given.some(({ spread }) => spread)
                    ? []
                    : [...passedOn(fn)];
                // It answers the argument of this call, no other's.
                const answered = passed.filter((index) => !given[index]?.taken);
                return flows.either(
                    run(
                        functionValue(fn),
                        receiver && expression(receiver),
                        given,
                        passed.length > 0 ? MADE_RESULT : RESULT,
                    ),
                    ...answered.map((index) => given[index]?.held),
                );
            }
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
                if (ERROR_CONSTRUCTORS.has(callee.name))
                    holdError(receiverOf(current), callee.name, given);
                else unnamed(given, result);
                return undefined;
            case "method": {
                const receiver = expression(callee.receiver);
                if (!receiver) return undefined;
                const own = run(
                    readNamed(receiver, callee.name),
                    receiver,
                    given,
                );
                if (callee.name === ITERATOR_FIELD)
                    return flows.either(
                        own,
                        listOf(iterated(receiver, callee.receiver.type)),
                    );
                // The checker names no member: it may be a library object's.
                return isDeclaredMember(callee.receiver.type, callee.name)
                    ? own
                    : flows.either(
                          own,
                          member(
                              callee.name,
                              {
                                  held: receiver,
                                  type: callee.receiver.type,
                                  spread: false,
                              },
                              given,
                              result,
                          ),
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
                return operated === undefined
                    ? library(callee.name, receiver, given, result)
                    : engineCall(operated, given);
            }
        }
    };

    const libraryFunctions = new Map<string, Place | undefined>();
    /** A library's, the platform's or the engine's function as a value: a call of it does what one of its name does. */
    const libraryFunction = (
        name: string,
        type: ts.Type,
    ): Place | undefined => {
        if (libraryFunctions.has(name)) return libraryFunctions.get(name);
        const operated = engineOperationName(name);
        if (operated !== undefined) return pinned.operation(operated);
        const [called] = type.getCallSignatures();
        const signature = called ?? type.getConstructSignatures()[0];
        const isMethod = name.includes(".prototype.");
        libraryFunctions.set(name, undefined);
        if (!signature && !isMethod) return undefined;
        const untyped = checker.getAnyType();
        const taken = signature?.parameters.map((parameter): Passed => {
            const { valueDeclaration } = parameter;
            const spread =
                valueDeclaration !== undefined &&
                ts.isParameter(valueDeclaration) &&
                valueDeclaration.dotDotDotToken !== undefined;
            return {
                held: spread ? listOf(place()) : place(),
                type: checker.getTypeOfSymbol(parameter),
                spread,
            };
        }) ?? [{ held: listOf(place()), type: untyped, spread: true }];
        const receiver = place();
        const object = flows.object("record");
        others.add(object);
        object.given = (key, value) => {
            const argument = argumentOf(key);
            if (!argument) return flow(value, receiver);
            for (const [index, { held, spread }] of taken.entries())
                if (spread) flows.store(held!, ELEMENTS, value);
                else if (
                    argument.index === index ||
                    (argument.onwards && argument.index < index)
                )
                    flow(value, held);
        };
        const result = signature?.getReturnType() ?? untyped;
        flow(
            called || isMethod
                ? library(
                      name,
                      isMethod
                          ? { held: receiver, type: untyped, spread: false }
                          : undefined,
                      taken,
                      result,
                  )
                : construction(name, taken, result),
            flows.content(object, RESULT),
        );
        const held = flows.holding(object);
        libraryFunctions.set(name, held);
        return held;
    };

    /** The library's methods a property read of an object gives (`all.push.apply(all, more)`). */
    const methodsRead = (
        type: ts.Type,
        name: string,
        result: ts.Type,
    ): readonly (Place | undefined)[] => {
        const of = checker.getNonNullableType(type);
        const property = checker.getPropertyOfType(of, name);
        if (!property)
            return isDeclaredMember(of, name)
                ? []
                : untypedMethods(name).map((method) =>
                      libraryFunction(method, result),
                  );
        const owner = property.valueDeclaration?.parent;
        return owner &&
            ts.isInterfaceDeclaration(owner) &&
            declaredInDefaultLibrary(property) &&
            result.getCallSignatures().length > 0
            ? [libraryFunction(prototypeMethodName(owner, name), result)]
            : [];
    };

    /** The locals the block being walked runs with a number in that is not finite. */
    const notFinite = new Set<IrLocal>();
    /**
     * Whether an element store replaces only a number not finite: it writes
     * where a constant tested to hold one was read (`const child =
     * record[key]; if (!Number.isFinite(child)) record[key] = 0`). A store
     * between the two that changes what is there is one of its own.
     */
    const mends = (target: IrPlace & { kind: "element" }): boolean =>
        [...notFinite].some((tested) => {
            const from = localInitializer(tested);
            const read = from && unview(from);
            return (
                read?.kind === "element" &&
                isSameConstant(read.object, target.object) &&
                isSameConstant(read.index, target.index)
            );
        });

    /** Walks a store's target; `held`, the value stored, of `type`. */
    const store = (
        target: IrPlace,
        held: Place | undefined,
        type: ts.Type,
    ): void => {
        switch (target.kind) {
            case "local":
            case "static":
                flow(held, local(target.local));
                break;
            case "property": {
                const object = expression(target.object);
                if (!object) break;
                flows.write(object, target.name);
                hold(object, target.name, held, type);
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
                const written = mends(target) ? NOT_FINITE : undefined;
                for (const name of literalKeys(target.index) ?? [undefined]) {
                    flows.write(object, written ?? name);
                    hold(
                        object,
                        name ?? unnamedKey(target.index.type),
                        held,
                        type,
                    );
                }
                break;
            }
        }
    };

    /**
     * Walks a store under a constant key whose value may be read under the
     * same (`to[key] = merged(to[key], from[key])`): its target holds all
     * that each object it takes a value of does, and what the others give
     * for each name read there, and once for those only the run knows.
     */
    const storeEach = ({ key, target, value, takes }: KeyedStore): void => {
        const object = expression(target.object);
        if (!object) {
            expression(value);
            return;
        }
        flows.write(object, mends(target) ? NOT_FINITE : undefined);
        const read = new Set<Place>();
        const within = current;
        const storeAs = (name: string | undefined): void => {
            const outside = [current, named] as const;
            current = within;
            named = { key, takes, name, read };
            hold(object, name ?? NAMES, expression(value), value.type);
            [current, named] = outside;
        };
        storeAs(undefined);
        for (const from of [
            ...takes.values.values(),
            ...takes.given.values(),
        ]) {
            const taken = expression(from);
            if (taken) copy(taken, object);
        }
        if (takes.alone) return;
        const names = new Set<string>();
        for (const from of [...read])
            flows.each(from, (name) => {
                if (name === undefined || names.has(name)) return;
                names.add(name);
                storeAs(name);
            });
    };

    /** The objects each literal of the source makes, one for each copy of the code it is in. */
    const literals = new Map<ts.Node, MadeObject[]>();
    const literal = ({ node }: IrExpression, kind: ObjectKind): Place => {
        const place = made(kind);
        const all = literals.get(node);
        if (all) all.push(...place.holds);
        else literals.set(node, [...place.holds]);
        return place;
    };
    /** Whether a literal is given the type of one of the engine's objects, which it is then made as. */
    const becomesEngine = (value: IrExpression): boolean => {
        if (!LITERALS.has(unview(value).kind)) return false;
        const { node, type } = value;
        const wanted =
            holdingOf(type) === "plain" && ts.isExpression(node)
                ? checker.getContextualType(node)
                : type;
        return wanted !== undefined && holdingOf(wanted) === "engine";
    };
    /** Whether the source says that a value of a type of the program's own is a host's (`record as unknown as Date`). */
    const saysHosts = (value: IrExpression): boolean => {
        if (value.kind !== "view") return false;
        const read = unview(value);
        return (
            holdingOf(read.type) === "plain" &&
            !isUntyped(read.type) &&
            !isFoundView(read)
        );
    };
    const expression = (value: IrExpression): Place | undefined => {
        const held = flowOf(value);
        if (named?.takes.values.has(value)) return place();
        // One no flow gives is an object of its own.
        const own = typed(value.type, () => held ?? opaque());
        if (!own && value.kind !== "call") flow(held, mistyped);
        if (held && own && own !== held) {
            if (becomesEngine(value)) flows.flow(programsOf(held), engine);
            else if (saysHosts(value)) flows.flow(programsOf(held), own);
        }
        return own;
    };
    const flowOf = (value: IrExpression): Place | undefined => {
        switch (value.kind) {
            case "constant":
            case "unbound":
            case "regexp":
                return undefined;
            case "local": {
                const under = named;
                const from = under && localInitializer(value.local);
                return from && readsKey(from, under.key)
                    ? expression(from)
                    : local(value.local);
            }
            case "this":
                return receiverOf(current);
            case "global": {
                if (isGlobalObject(value)) return platform;
                return libraryFunction(value.name, value.type);
            }
            case "class":
                return constructorValue(value.class);
            case "closure":
                return functionValue(value.function);
            case "property": {
                const object = expression(value.object);
                if (!object || holdingOf(value.type) !== "plain")
                    return undefined;
                const held = flows.either(
                    readNamed(object, value.name),
                    ...methodsRead(value.object.type, value.name, value.type),
                );
                return givesBack(value)
                    ? flows.either(held, kept, read(inside(kept), EVERY))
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
                const under = named;
                if (under && isLocal(value.index, under.key)) {
                    under.read.add(object);
                    return under.name === undefined
                        ? flows.either(
                              read(object, NAMES),
                              read(object, ELEMENTS),
                          )
                        : read(object, under.name);
                }
                const names = literalKeys(value.index);
                return names
                    ? flows.either(
                          ...names.map((name) => readNamed(object, name)),
                      )
                    : unnamedKey(value.index.type) === ELEMENTS
                      ? read(object, INDEXED)
                      : readAny(object);
            }
            case "has-private":
                expression(value.object);
                return undefined;
            case "call":
                return callOf(
                    value.callee,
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
                else if (ERROR_CONSTRUCTORS.has(value.class.libraryBase ?? ""))
                    holdError(instance, value.class.libraryBase!, given);
                return instance;
            }
            case "construct": {
                // A class answers its instance, a function the object it is
                // run on, its prototype's, or another it returns.
                const target = expression(value.target);
                const given = passed(value.arguments);
                if (!target) return undefined;
                const instance = instanceMade();
                copy(readNamed(target, "prototype"), instance);
                flows.store(instance, CONSTRUCTOR, target);
                return flows.either(instance, run(target, instance, given));
            }
            case "new-intrinsic":
                return construction(
                    value.name,
                    passed(value.arguments),
                    value.type,
                );
            case "dynamic-import":
                expression(value.specifier);
                return promiseOf(hidden);
            case "object": {
                const object = literal(value, "record");
                const proxied = value.fields.flatMap((field, index) => {
                    const { name } = value.layout.fields[index]!;
                    const held = expression(field);
                    holdField(object, name, held, field.type);
                    return name === PROXIED_FIELD ? [held] : [];
                });
                return flows.either(object, ...proxied);
            }
            case "object-members": {
                const object = literal(value, "record");
                const proxied: (Place | undefined)[] = [];
                for (const [index, member] of value.members.entries())
                    switch (member.kind) {
                        case "field": {
                            const { name } = value.layout.fields[member.field]!;
                            const held = expression(member.value);
                            holdField(object, name, held, member.value.type);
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
                                hold(object, name, held, member.value.type);
                            break;
                        }
                        default: {
                            const from = expression(member.value);
                            if (from)
                                copy(
                                    from,
                                    object,
                                    closedPropertyNames(
                                        checker,
                                        member.value.type,
                                    ),
                                    [...fieldsSetAfter(value, index)],
                                );
                        }
                    }
                return flows.either(object, ...proxied);
            }
            case "array": {
                const list = literal(value, "Array");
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
                store(value.target, undefined, value.type);
                return undefined;
            case "assign": {
                const held = expression(value.value);
                store(value.target, held, value.value.type);
                return held;
            }
            case "update":
                store(value.target, undefined, value.type);
                return undefined;
            case "optional-chain":
                return expression(value.value);
            case "view": {
                const { value: viewed } = value;
                if (
                    viewed.kind === "constant" ||
                    holdingOf(viewed.type) !== "none" ||
                    holdingOf(value.type) === "none"
                )
                    return expression(viewed);
                return flows.either(
                    expression({ ...viewed, type: value.type }),
                    mistyped,
                );
            }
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
    const holdField = (
        object: Place,
        name: string,
        held: Place | undefined,
        type: ts.Type,
    ): void => {
        if (!held) return;
        hold(object, name, held, type);
        const got = getterProperty(name);
        if (got !== undefined) flows.store(object, got, call(held, object, []));
    };

    /** What a function answers beside the arguments it passes on. */
    const answer = (value: IrExpression): Place | undefined => {
        const read = unview(value);
        if (read.kind === "conditional") {
            expression(read.test);
            return flows.either(answer(read.then), answer(read.otherwise));
        }
        const parameter = passedParameter(current, read);
        if (parameter < 0) return expression(value);
        flow(
            local(current.parameters[parameter]!.local),
            ofCall(current, PASSED_ON),
        );
        return undefined;
    };

    const statement = (value: IrStatement): void => {
        switch (value.kind) {
            case "expression": {
                const keyed =
                    value.value.kind === "assign" && keyedStore(value.value);
                if (keyed) storeEach(keyed);
                else expression(value.value);
                break;
            }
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
            case "if": {
                expression(value.test);
                const found = foundNotFinite(value.test).filter(
                    (tested) => !notFinite.has(tested),
                );
                for (const tested of found) notFinite.add(tested);
                block(value.then);
                for (const tested of found) notFinite.delete(tested);
                if (value.otherwise) block(value.otherwise);
                break;
            }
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
                if (!value.value) break;
                if (!current.async && !current.generator) {
                    flow(answer(value.value), ofCall(current, RESULT));
                    break;
                }
                const held = expression(value.value);
                if (!held) break;
                const given = current.async
                    ? awaited(held, value.value.type)
                    : held;
                if (current.generator)
                    flows.store(outcome(current), ELEMENTS, given);
                else flows.store(outcome(current), SETTLED, given);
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

    return answers(flows, {
        locals,
        literals,
        frozen: model.frozen,
        hosted: [objects, others],
        isScalar,
        isPartial,
    });
}

type Objects = ReadonlySet<MadeObject>;

/** What the flows found of a program answer; apart from the walk that finds them, which nothing then keeps. */
function answers(
    flows: ValueFlows,
    {
        locals,
        literals,
        frozen,
        hosted,
        isScalar,
        isPartial,
    }: PartialValues & {
        readonly locals: ReadonlyMap<IrLocal, Place | undefined>;
        /** The objects each literal of the source makes. */
        readonly literals: ReadonlyMap<ts.Node, readonly MadeObject[]>;
        readonly frozen: Objects;
        /** The objects of the engine and the platform, which finding the flows adds to. */
        readonly hosted: readonly Objects[];
    },
): LiteralAliases {
    const isWritten = (object: MadeObject, name?: string): boolean =>
        !frozen.has(object) && flows.isWritten(object, name);
    const ownWritten = (held: Objects): boolean =>
        [...held].some((object) => isWritten(object));
    const writes = (held: Objects, name: string): boolean =>
        [...held].some((object) => isWritten(object, name));
    /** Whether a store may replace a number not finite among `values`, which the objects `held` hold. */
    const isMended = (held: Objects, values: readonly unknown[]): boolean =>
        values.some(
            (value) => typeof value === "number" && !Number.isFinite(value),
        ) && writes(held, NOT_FINITE);
    /** What the objects `held` hold under a name. */
    const heldAt = (held: Objects, name: string): Objects => {
        const all = new Set<MadeObject>();
        for (const object of held)
            for (const each of flows.everyContent(object, name)) all.add(each);
        return all;
    };
    /** Those of the objects `held` that a value generation knows may be: the ones its literal makes. */
    const madeOf = (held: Objects, value: unknown): Objects => {
        const maker =
            typeof value === "object" && value !== null && makerOf(value);
        const own = ((maker && literals.get(maker)) || []).filter((object) =>
            held.has(object),
        );
        return own.length > 0 ? new Set(own) : held;
    };
    /** Whether a store changes a value generation read off the objects `all`, at any depth. */
    const written = (all: Objects, value: unknown): boolean => {
        if (typeof value !== "object" || value === null || isScalar(value))
            return false;
        const held = madeOf(all, value);
        const known = Object.entries(value);
        // Generation reads nothing else of a record it knows in part.
        if (isPartial(value) && known.length === 0) return false;
        return (
            held.size === 0 ||
            (isPartial(value)
                ? known.some(([name]) => writes(held, name))
                : ownWritten(held)) ||
            isMended(held, Object.values(value)) ||
            known.some(
                ([name, each]) =>
                    typeof each === "object" &&
                    each !== null &&
                    written(heldAt(held, name), each),
            )
        );
    };
    /** What a local holds; nothing for one no function of the program had when its flows were read. */
    const objectsOf = (of: IrLocal): Objects => {
        const held = locals.get(of);
        return held ? flows.everyObject(held) : new Set();
    };
    return {
        changes: (of, value, path, whole) => {
            let held = madeOf(objectsOf(of), whole);
            for (const [index, name] of path.entries()) {
                if (held.size === 0 || writes(held, name)) return true;
                const read = index === path.length - 1 ? value : undefined;
                if (isMended(held, [read])) return true;
                if (index < path.length - 1 || typeof value === "object")
                    held = heldAt(held, name);
            }
            return written(held, value);
        },
        changesOwn: (of) => {
            const held = objectsOf(of);
            return (
                held.size === 0 || ownWritten(held) || writes(held, NOT_FINITE)
            );
        },
        changesApart: (of) => {
            const held = objectsOf(of);
            return (
                held.size === 0 ||
                [...held].some(
                    (object) =>
                        !frozen.has(object) && flows.isWrittenApart(object),
                )
            );
        },
        changesAny: (of) => {
            const held = objectsOf(of);
            if (held.size === 0) return !holdsNoLiteral(of.type);
            const visited = new Set<MadeObject>();
            const stack = [...held];
            let mended = false;
            for (let next = stack.pop(); next; next = stack.pop()) {
                if (visited.has(next) || hosted.some((each) => each.has(next)))
                    continue;
                visited.add(next);
                if (isWritten(next)) return true;
                mended ||= isWritten(next, NOT_FINITE);
                stack.push(...flows.everyContent(next, EVERY));
            }
            return mended && "not finite";
        },
    };
}
