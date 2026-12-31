/**
 * The locals an array's empty slot may be given to: a loop's over it, the
 * element parameter of a callback its methods call, and one that takes what an
 * index reads of an array made of holes. Each array the program may
 * leave an empty slot in (a store past its end, a length it is given,
 * `new Array(n)`) gives its own along the edges of the storage flow: a hole,
 * which most callbacks pass over, or the undefined a copy makes of it.
 *
 * A local so given is held as one that may be undefined, which costs what
 * holds a number apart from undefined. A store counted by a loop, or at the
 * length, most often fills an array in order: a local that takes its elements
 * is held so only where the program asks whether it is undefined.
 */
import ts from "typescript";
import { unionMembers } from "../compiler/type-facts.js";
import {
    assertedPresent,
    isNullishConstant,
    unview,
    type IrArgument,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrProgram,
} from "./model.js";
import { boundedStores } from "./bounded-stores.js";
import { runsOnlyItself } from "./effects.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
import {
    constantIndex,
    isArraySite,
    isFunction,
    isLayout,
    keepsHoles,
    type Allocation,
    type ArraySite,
    type FlowNode,
} from "./storage-types.js";
import { unwrittenCalls } from "./unwritten-calls.js";
import { walker, walkFunction } from "./walk.js";

const HOLE = 1;
const UNDEFINED = 2;
/** The same, of an array the program most likely fills in order. */
const UNLIKELY = 2;
const LIKELY_SLOTS = HOLE | UNDEFINED;
/** What a read by index gives of a hole of an array made of them. */
const READ = 16;

/** The searches, which visit an array's holes, and a slot its callback removes, as undefined. */
const SEARCHES: ReadonlySet<string> = new Set(
    ["find", "findIndex", "findLast", "findLastIndex"].map(
        (name) => `Array.prototype.${name}`,
    ),
);
/** The methods that remove slots of the array they are called on. */
const REMOVALS: ReadonlySet<string> = new Set(
    ["pop", "shift", "splice"].map((name) => `Array.prototype.${name}`),
);
/** The library functions that set or remove what properties they are told to of the object they are given first. */
const PROPERTY_WRITES =
    /^(?:Object\.(?:assign|definePropert(?:y|ies))|Reflect\.(?:set|defineProperty|deleteProperty))$/;
/** The methods whose array keeps the holes of the one they read. */
const KEEPS_HOLES: ReadonlySet<string> = new Set(["slice", "concat", "splice"]);

/** What an array made at `site` holds of the empty slots `given` it. */
function kept({ node }: ArraySite, given: number): number {
    const method =
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression)
            ? node.expression.name.text
            : undefined;
    if (method !== undefined && KEEPS_HOLES.has(method)) return given;
    const every = given | (given << 1);
    return every & (UNDEFINED | (UNDEFINED << UNLIKELY));
}

/**
 * The slots a store at `index` of an array made at `site` may leave empty:
 * those before it, unlikely where a variable or a length counts it, or in a
 * literal's own length, which something `shortened`.
 */
function leftBy(
    index: IrExpression,
    { node }: ArraySite,
    shortened: boolean,
): number {
    const at = constantIndex(index);
    if (at === 0) return 0;
    if (
        at !== undefined &&
        ts.isArrayLiteralExpression(node) &&
        !node.elements.some(ts.isSpreadElement)
    )
        return at > node.elements.length
            ? HOLE
            : shortened
              ? HOLE << UNLIKELY
              : 0;
    let counted = at !== undefined;
    walker((value) => {
        counted ||=
            value.kind === "local"
                ? value.local.reassigned
                : value.kind === "update" ||
                  (value.kind === "property" && value.name === "length");
    }).expression(index);
    return counted ? HOLE << UNLIKELY : HOLE;
}

/** Whether a value of `type`, no union, may be a function. */
function mayBeCalled(type: ts.Type): boolean {
    return (
        (type.flags &
            (ts.TypeFlags.Any |
                ts.TypeFlags.Unknown |
                ts.TypeFlags.Instantiable)) !==
            0 || type.getCallSignatures().length > 0
    );
}

/** The methods of a function that call it on their first argument, or make one that does. */
const CALLS_ON: ReadonlySet<string> = new Set(["call", "apply", "bind"]);
/** The library calls that call their callback on the argument after it. */
const CALLS_BACK_ON =
    /^(?:\w+\.prototype\.(?:forEach|map|flatMap|filter|some|every|find|findIndex|findLast|findLastIndex)|\w+\.from)$/;

/** The function a call calls on a `this` it is given, and that `this`: `f` and `self` of `f.call(self)`, and of `xs.map(f, self)`. */
function calledOn(
    value: IrExpression & { readonly kind: "call" },
): readonly [IrExpression, IrArgument | undefined] | undefined {
    const { callee, arguments: given } = value;
    switch (callee.kind) {
        case "method":
            return CALLS_ON.has(callee.name)
                ? [callee.receiver, given[0]]
                : undefined;
        case "keyed-method":
            return unionMembers(callee.receiver.type).some(mayBeCalled)
                ? [callee.receiver, given[0]]
                : undefined;
        case "intrinsic": {
            const { name, receiver } = callee;
            if (receiver && CALLS_ON.has(name.slice(name.lastIndexOf(".") + 1)))
                return [receiver, given[0]];
            if (name === "Reflect.apply" && given[0])
                return [given[0].value, given[1]];
            if (!CALLS_BACK_ON.test(name)) return undefined;
            const at = name.endsWith(".from") ? 1 : 0;
            const spread = given.find((each) => each.spread);
            if (spread) return [spread.value, spread];
            return given.length > at + 1
                ? [given[at]!.value, given[at + 1]]
                : undefined;
        }
        default:
            return undefined;
    }
}

/** Whether `value` is an instance of a class derived from the library's Array, whose elements nothing follows. */
function isDerivedArray(value: Allocation): boolean {
    if (!isLayout(value)) return false;
    for (let cls = value.class; cls; cls = cls.base)
        if (cls.libraryBase === "Array") return true;
    return false;
}

/** The arrays `place` holds, where all it may hold is known and made in the program. */
export function followedArrays(
    place: FlowNode | undefined,
): readonly ArraySite[] | undefined {
    if (
        !place ||
        place.unknown !== undefined ||
        place.foreign ||
        place.keyed ||
        place.values.some(isDerivedArray)
    )
        return undefined;
    const arrays = place.values.filter(isArraySite);
    return arrays.length > 0 ? arrays : undefined;
}

/** The operands of a test of truth `value` is. */
function tests(value: IrExpression): readonly IrExpression[] {
    switch (value.kind) {
        case "unary":
            return value.operator === "!" ? [value.operand] : [];
        case "conditional":
            return [value.test];
        case "logical":
            return value.operator === "??" ? [] : [value.left];
        default:
            return [];
    }
}

/** What the program does with the empty slots its arrays give. */
export interface EmptySlots {
    /** The locals one may be given to, which tell it from an element. */
    readonly locals: ReadonlySet<IrLocal>;
    /**
     * The reads the program asserts present (`names[i]!`) of an array made
     * of holes that give the undefined they find: what takes it holds it.
     */
    readonly unasserted: ReadonlySet<IrExpression>;
    /** The arrays proved to have none, ever. */
    readonly dense: ReadonlySet<ArraySite>;
    /** The callbacks of a search that may shorten the array it runs over, whose slots it then visits as undefined. */
    readonly shortening: ReadonlySet<IrFunction>;
}

interface LocalUses {
    /** The locals some read of which takes undefined as a value: it is no `x.y`, which refuses it itself. */
    readonly observed: ReadonlySet<IrLocal>;
    /** The locals the program asks whether they are undefined of. */
    readonly asked: ReadonlySet<IrLocal>;
    /** The elements asserted present that are no receiver, which refuses undefined itself. */
    readonly asserted: ReadonlySet<IrExpression>;
}

function localUses(program: IrProgram): LocalUses {
    const reads: (IrExpression & { readonly kind: "local" })[] = [];
    const plain = new Set<IrExpression>();
    const asserted: IrExpression[] = [];
    const asked = new Set<IrLocal>();
    const ask = (value: IrExpression): void => {
        const read = unview(value);
        if (read.kind === "local") asked.add(read.local);
    };
    /** A test of a value's truth, false of an object's none too, and of NaN. */
    const askTruth = (value: IrExpression): void => {
        const { flags } = value.type;
        if (flags & (ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike))
            ask(value);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                tests(value).forEach(askTruth);
                switch (value.kind) {
                    case "local":
                        reads.push(value);
                        break;
                    case "view":
                        if (
                            assertedPresent(value) &&
                            value.value.kind === "element"
                        )
                            asserted.push(value);
                        break;
                    case "property":
                    case "element":
                        if (value.optional) ask(value.object);
                        else plain.add(value.object);
                        break;
                    case "call": {
                        const { callee } = value;
                        if (!("receiver" in callee) || !callee.receiver) break;
                        if ("optional" in callee && callee.optional)
                            ask(callee.receiver);
                        else plain.add(callee.receiver);
                        break;
                    }
                    case "logical":
                        if (value.operator === "??") ask(value.left);
                        break;
                    case "unary":
                        if (value.operator === "typeof") ask(value.operand);
                        break;
                    case "binary":
                        if (isNullishConstant(value.right)) ask(value.left);
                        if (isNullishConstant(value.left)) ask(value.right);
                        break;
                    case "template":
                        value.values.forEach(ask);
                        break;
                }
            },
            (statement) => {
                if (statement.kind === "if") askTruth(statement.test);
            },
        );
    return {
        observed: new Set(
            reads.filter((read) => !plain.has(read)).map(({ local }) => local),
        ),
        asked,
        asserted: new Set(asserted.filter((read) => !plain.has(read))),
    };
}

/**
 * What the program does with the empty slots its arrays give.
 * `released`: the arrays given to code or to values the flow does not
 * follow; `mapped`: the elements of each array `map` reads, with those of the
 * array it makes; `numericLocals`: those read as numbers alone, undefined as
 * NaN.
 */
export function emptySlots(
    program: IrProgram,
    nodes: ReadonlyMap<object, FlowNode>,
    sites: Iterable<ArraySite>,
    released: readonly ArraySite[],
    mapped: readonly (readonly [FlowNode, FlowNode])[],
    numericLocals: ReadonlySet<IrLocal>,
): EmptySlots {
    const siteOf = new Map<FlowNode, ArraySite>();
    const slots = new Map<FlowNode, number>();
    const pending: FlowNode[] = [];
    const give = (place: FlowNode, empty: number): void => {
        const before = slots.get(place) ?? 0;
        if ((before | empty) === before) return;
        slots.set(place, before | empty);
        pending.push(place);
    };
    for (const site of sites) siteOf.set(site.element, site);
    /** The arrays the program stores elements in by index. */
    const stored = new Set<ArraySite>();
    /** The arrays something may take slots from. */
    const shortened = new Set<ArraySite>();
    /** The arrays written in ways the analysis does not follow. */
    const unproved = new Set<ArraySite>();
    const arraysOf = (value: IrExpression): readonly ArraySite[] =>
        nodes.get(value)?.values.filter(isArraySite) ?? [];
    /** What is done to the arrays may leave any of its slots empty. */
    const unfollowed = (arrays: readonly ArraySite[]): void => {
        for (const each of arrays) {
            unproved.add(each);
            give(each.element, HOLE << UNLIKELY);
        }
    };
    unfollowed(released);
    /** The element stores, which leave slots empty by what may shorten their array. */
    const stores: (readonly [IrExpression, readonly ArraySite[]])[] = [];
    /** Whether `value` reads a method that removes slots, by its name or by one the run time chooses, of what may be an array. */
    const readsRemoval = (value: IrExpression): boolean => {
        if (value.kind !== "property" && value.kind !== "element") return false;
        const named =
            value.kind === "property"
                ? REMOVALS.has(`Array.prototype.${value.name}`)
                : !(value.index.type.flags & ts.TypeFlags.NumberLike);
        const place = nodes.get(value.object);
        return (
            named &&
            unionMembers(value.type).some(mayBeCalled) &&
            !(
                place &&
                !place.unknown &&
                !place.foreign &&
                place.values.length > 0 &&
                place.values.every(isLayout)
            )
        );
    };
    const functionsOf = (value: IrExpression): readonly IrFunction[] =>
        nodes.get(value)?.values.filter(isFunction) ?? [];
    /** The places a method that removes slots is read into, as a value (`const { pop } = xs`). */
    const removals: FlowNode[] = [];
    /** The calls that choose their function's `this` (`calledOn`). */
    const choosing: (readonly [IrExpression, IrArgument | undefined])[] = [];
    /** Whether a method that removes slots may be called on any array. */
    let anyShortened = false;
    /** Whether something in the program may take slots from an array of `site`. */
    const mayShorten = (site: ArraySite): boolean =>
        anyShortened || shortened.has(site) || unproved.has(site);
    /** The searches: the callback, the local it takes the element by, and the array. */
    const searches: (readonly [IrFunction, IrLocal, IrExpression])[] = [];
    const localOf = new Map<FlowNode, IrLocal>();
    for (const fn of program.functions)
        for (const local of [
            ...fn.parameters.map((parameter) => parameter.local),
            ...fn.locals,
        ]) {
            const place = nodes.get(local);
            if (place) localOf.set(place, local);
        }
    /** What each local that takes an element was given of the empty slots it takes. */
    const given = new Map<IrLocal, number>();
    const taking = new Map<FlowNode, readonly [IrLocal, number]>();
    const take = (local: IrLocal, empty: number): void => {
        given.set(local, (given.get(local) ?? 0) | empty);
    };
    /** `local` is given the elements of `array`, and of its slots those `empty` says. */
    const takes = (
        local: IrLocal,
        empty: number,
        array: IrExpression | undefined,
    ): void => {
        // An array that is not followed may have any.
        if (!array || !followedArrays(nodes.get(array)))
            take(local, empty << UNLIKELY);
        const place = nodes.get(local);
        if (!place) return;
        const every = (taking.get(place)?.[1] ?? 0) | empty;
        taking.set(place, [local, every | (every << UNLIKELY)]);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "assign" || value.kind === "update") {
                    const { target } = value;
                    if (target.kind === "element") {
                        const arrays = arraysOf(target.object);
                        arrays.forEach((each) => stored.add(each));
                        if (arrays.length > 0)
                            stores.push([target.index, arrays]);
                    } else if (
                        target.kind === "property" &&
                        target.name === "length"
                    ) {
                        // A length counted at run time most often drops the
                        // end of a list; one of 0 adds no slot.
                        const length =
                            value.kind === "assign" &&
                            value.operator === undefined
                                ? constantIndex(value.value)
                                : undefined;
                        for (const each of arraysOf(target.object)) {
                            shortened.add(each);
                            if (length !== 0)
                                give(
                                    each.element,
                                    length === undefined
                                        ? HOLE << UNLIKELY
                                        : HOLE,
                                );
                        }
                    }
                    return;
                }
                if (value.kind === "delete") {
                    for (const each of arraysOf(value.target.object))
                        give(each.element, HOLE);
                    return;
                }
                if (readsRemoval(value)) {
                    const place = nodes.get(value);
                    if (place) removals.push(place);
                }
                if (value.kind !== "call") return;
                const called = calledOn(value);
                if (called) choosing.push(called);
                if (value.callee.kind !== "intrinsic") {
                    if ("receiver" in value.callee && value.callee.receiver)
                        unfollowed(arraysOf(value.callee.receiver));
                    return;
                }
                const { name, receiver } = value.callee;
                if (REMOVALS.has(name) && receiver)
                    arraysOf(receiver).forEach((each) => shortened.add(each));
                if (PROPERTY_WRITES.test(name) && value.arguments[0])
                    unfollowed(arraysOf(value.arguments[0].value));
                // `Array.from` of an object of a length alone.
                if (name === "Array.from" && value.arguments.length === 1) {
                    const from = value.arguments[0]!.value;
                    if (
                        !(from.type.flags & ts.TypeFlags.StringLike) &&
                        !nodes.get(from)?.values.some((each) => !isLayout(each))
                    )
                        arraysOf(value).forEach((each) =>
                            give(each.element, UNDEFINED),
                        );
                }
                const role = ELEMENT_CALLBACK_ROLES.get(name);
                const callback = value.arguments[0]?.value;
                // A sort's comparator is given no undefined.
                if (!role?.native || role.returns === "number" || !callback)
                    return;
                for (const each of functionsOf(callback)) {
                    const local =
                        each.parameters[role.returns === "accumulator" ? 1 : 0]
                            ?.local;
                    if (!local) continue;
                    const search = SEARCHES.has(name);
                    takes(local, search ? LIKELY_SLOTS : UNDEFINED, receiver);
                    if (search && receiver)
                        searches.push([each, local, receiver]);
                }
            },
            (statement) => {
                if (statement.kind === "for-of" && !statement.skipsHoles)
                    takes(statement.local, LIKELY_SLOTS, statement.iterable);
            },
        );
    // A method that removes slots taken as a value takes them from the array
    // it is then called on: any call may be given one but those whose
    // function is known to be the program's.
    const holding = new Set(removals);
    for (const place of holding)
        for (const into of place.targets ?? []) holding.add(into);
    for (const [called, self] of choosing) {
        const place = nodes.get(called);
        // One no value reaches is never called.
        if (
            !place ||
            (!holding.has(place) &&
                place.unknown === undefined &&
                !place.foreign &&
                place.values.every(
                    (each) => isFunction(each) || isLayout(each),
                ))
        )
            continue;
        if (!self || isNullishConstant(self.value)) continue;
        const on = nodes.get(self.value);
        arraysOf(self.value).forEach((each) => shortened.add(each));
        // One the flow does not follow is of the arrays `released`.
        anyShortened ||=
            self.spread || !on || on.values.some(isFunction) || holding.has(on);
    }
    const bounded = boundedStores(program);
    for (const [index, arrays] of stores)
        for (const each of arrays)
            if (!bounded.has(index) || mayShorten(each))
                give(each.element, leftBy(index, each, mayShorten(each)));
    /** The callbacks of a search that may take slots from the array it runs over. */
    const shortening = new Set<IrFunction>();
    const { accessors } = unwrittenCalls(program);
    for (const [callback, local, array] of searches) {
        const arrays = arraysOf(array);
        if (
            (arrays.length > 0 && !arrays.some(mayShorten)) ||
            runsOnlyItself(callback, accessors)
        )
            continue;
        shortening.add(callback);
        take(local, HOLE);
    }
    for (const site of siteOf.values())
        // An array made of holes that is stored in is most likely filled.
        if (keepsHoles(site))
            give(site.element, stored.has(site) ? HOLE << UNLIKELY : HOLE);
    // A mapped array has a hole where the one it reads has.
    const mappedTo = new Map<FlowNode, FlowNode[]>();
    for (const [from, to] of mapped) {
        const known = mappedTo.get(from);
        if (known) known.push(to);
        else mappedTo.set(from, [to]);
    }
    const holes = HOLE | (HOLE << UNLIKELY);
    for (let place = pending.pop(); place; place = pending.pop()) {
        const empty = slots.get(place)!;
        for (const to of mappedTo.get(place) ?? []) give(to, empty & holes);
        const own = siteOf.get(place);
        const read = own ? (keepsHoles(own) ? READ : 0) : empty & READ;
        for (const into of place.targets ?? []) {
            const taker = taking.get(into);
            const site = siteOf.get(into);
            const local = localOf.get(into);
            if (taker) take(taker[0], empty & taker[1]);
            else if (site) give(into, kept(site, empty & ~READ));
            else if (into.read) give(into, read);
            else if (local) {
                take(local, read);
                give(into, empty);
            } else give(into, empty & ~READ);
        }
    }
    const { observed, asked, asserted } = localUses(program);
    const locals = new Set(
        [...given]
            .filter(
                ([local, empty]) =>
                    // A number read as one takes undefined as NaN.
                    !numericLocals.has(local) &&
                    (empty & LIKELY_SLOTS ||
                    (empty & READ &&
                        !(local.type.flags & ts.TypeFlags.NumberLike))
                        ? observed
                        : asked
                    ).has(local),
            )
            .map(([local]) => local),
    );
    /** The locals what `place` holds is given to, through the expressions it is the value of. */
    const takenBy = (
        place: FlowNode,
        seen = new Set<FlowNode>(),
    ): readonly IrLocal[] => {
        if (seen.has(place)) return [];
        seen.add(place);
        return [...(place.targets ?? [])].flatMap((into) => {
            const local = localOf.get(into);
            return local ? [local] : into.read ? takenBy(into, seen) : [];
        });
    };
    /** Whether an asserted read gives the undefined it finds: a number most often fills its array, and is read fast. */
    const givesUndefined = (read: IrExpression): boolean => {
        const place = nodes.get(read);
        if (!place || !((slots.get(place) ?? 0) & READ)) return false;
        const takers = takenBy(place);
        return takers.length > 0
            ? takers.some((local) => locals.has(local))
            : (read.type.flags &
                  (ts.TypeFlags.StringLike |
                      ts.TypeFlags.BooleanLike |
                      ts.TypeFlags.BigIntLike)) !==
                  0;
    };
    return {
        locals,
        unasserted: new Set([...asserted].filter(givesUndefined)),
        dense: new Set(
            [...siteOf.values()].filter((site) => !slots.get(site.element)),
        ),
        shortening,
    };
}
