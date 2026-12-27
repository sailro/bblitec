/**
 * Which primitive kinds a value may really be of. The checker takes an
 * assertion's word (`declared as Digest`, a store of `any`): a value read
 * through one may be of a kind its type does not name, which a program
 * validating a saved file or a message tests for. What the program stores,
 * followed from each read back to where its value is made, tells; a value
 * nothing here follows is what its type says.
 */
import ts from "typescript";
import {
    stringLiteralValues,
    untyped,
    valueKinds,
    type ValueKind,
} from "../compiler/type-facts.js";
import {
    EQUALITY_OPERATORS,
    isNullishConstant,
    leavesOut,
    unview,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrProgram,
    type IrStatement,
} from "./model.js";
import { memo } from "./memo.js";
import type { StorageFlowResult } from "./storage-flow.js";
import {
    constantIndex,
    isHosted,
    isJsonSite,
    isLayout,
    storesValue,
    type FlowNode,
} from "./storage-types.js";
import type { TestedReads } from "./tested-reads.js";
import { walkFunction } from "./walk.js";

/** Kinds as bits. Undefined has none: an unchecked read may give it whatever its type (`mayBeUnchecked`). */
const BITS: Readonly<Record<ValueKind, number>> = {
    number: 1,
    string: 2,
    boolean: 4,
    bigint: 8,
    null: 16,
    object: 32,
    symbol: 32,
    undefined: 0,
    void: 0,
    // A type an instantiation decides: what is stored tells.
    unknown: 0,
};
const ANY = 63;

/** What a type says its values are of; `any` and `unknown`, of any. */
function kindsOfType(type: ts.Type): number {
    if (untyped(type)) return ANY;
    let kinds = 0;
    for (const kind of valueKinds(type)) kinds |= BITS[kind];
    return kinds;
}

/** The library operations that tell a value of one kind from one of another. */
const TELLING: ReadonlySet<string> = new Set([
    "Array.isArray",
    "Array.prototype.includes",
    "Array.prototype.indexOf",
    "Map.prototype.get",
    "Map.prototype.has",
    "Number.isFinite",
    "Number.isInteger",
    "Number.isSafeInteger",
    "Object.is",
    "Set.prototype.has",
]);

/** The properties a read names; undefined where only the run time knows them. */
function namesOf(
    read: IrExpression & { kind: "property" | "element" },
): Iterable<string> | undefined {
    if (read.kind === "property") return [read.name];
    const index = constantIndex(read.index);
    return index === undefined
        ? stringLiteralValues(read.index.type)
        : [String(index)];
}

/** Whether each use of a type decides what it says (a type parameter). */
const instantiated = (type: ts.Type): boolean =>
    !untyped(type) && valueKinds(type).has("unknown");

/** A field of a layout's objects. */
interface Slot {
    readonly layout: IrLayout;
    readonly name: string;
}
/** What holds values the program gives it: a variable, what a function returns, a field. */
type Place = IrLocal | IrFunction | Slot;

export interface ValueKinds {
    /** Whether `value` may be of a kind its type does not name. */
    readonly mayStray: (value: IrExpression) => boolean;
    /** Whether the program may tell it is. */
    readonly strays: (value: IrExpression) => boolean;
    /** Whether what the program gives a variable may be. */
    readonly localStrays: (local: IrLocal) => boolean;
    /** What the program gives a variable. */
    readonly given: (local: IrLocal) => readonly IrExpression[];
    /** Whether what a function returns may be. */
    readonly resultStrays: (fn: IrFunction) => boolean;
}

/** What the tests of a program tell, collected as it is walked. */
interface Observations {
    readonly expression: (value: IrExpression) => void;
    readonly statement: (statement: IrStatement) => void;
    /** The kinds told of a value or a place, once the walk is over: `given` is what each place is given. */
    readonly settle: (
        given: (place: Place) => readonly IrExpression[],
    ) => (subject: IrExpression | Place) => number;
}

/**
 * The kinds the program tells from others of each value, by a test of it
 * or of what it is given to: any by `typeof` or a comparison, null by a
 * test of its presence. What only uses a value as its type says takes it
 * checked to be so. `called` gives the functions a call may run.
 */
function createObservations(
    called: (call: IrExpression) => Iterable<IrFunction>,
): Observations {
    const observed = new Map<IrExpression | Place, number>();
    const pendingSlots: [Place, number][] = [];
    /** Whether `subject` was not known to be told `kinds` of. */
    const grows = (subject: IrExpression | Place, kinds: number) => {
        const before = observed.get(subject) ?? 0;
        if ((before | kinds) === before) return false;
        observed.set(subject, before | kinds);
        return true;
    };
    const tell = (place: Place, kinds: number): void => {
        if (grows(place, kinds)) pendingSlots.push([place, kinds]);
    };
    const observe = (value: IrExpression, kinds: number): void => {
        if (kinds === 0 || !grows(value, kinds)) return;
        switch (value.kind) {
            case "view":
                observe(
                    value.value,
                    ts.isNonNullExpression(value.node)
                        ? kinds & ~BITS.null
                        : kinds,
                );
                break;
            case "local":
                tell(value.local, kinds);
                break;
            case "optional-chain":
                observe(value.value, kinds);
                break;
            case "call":
                for (const fn of called(value))
                    if (!fn.async && !fn.generator) tell(fn, kinds);
                break;
            case "logical":
                observe(value.left, kinds);
                observe(value.right, kinds);
                break;
            case "conditional":
                observe(value.then, kinds);
                observe(value.otherwise, kinds);
                break;
            case "assign":
                if (value.operator === undefined) observe(value.value, kinds);
                break;
            case "sequence":
                observe(value.expressions.at(-1)!, kinds);
                break;
            default:
                break;
        }
    };
    // A value tested where it is read is told from any other there, which
    // says nothing of what it is read from.
    const testedHere = new Set<IrExpression | Place>();
    const test = (value: IrExpression, kinds: number): void => {
        observe(value, kinds);
        testedHere.add(value);
    };
    const compare = (one: IrExpression, other: IrExpression): void =>
        test(one, isNullishConstant(other) ? BITS.null : ANY);
    return {
        expression: (value) => {
            if (value.kind === "unary") {
                if (value.operator === "typeof") test(value.operand, ANY);
                else if (value.operator === "!") test(value.operand, BITS.null);
            } else if (value.kind === "binary") {
                if (EQUALITY_OPERATORS.has(value.operator)) {
                    compare(value.left, value.right);
                    compare(value.right, value.left);
                }
            } else if (value.kind === "logical") test(value.left, BITS.null);
            else if (value.kind === "conditional") test(value.test, BITS.null);
            else if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                TELLING.has(value.callee.name)
            )
                for (const each of value.arguments) test(each.value, ANY);
        },
        statement: (statement) => {
            if (statement.kind === "if") test(statement.test, BITS.null);
            else if (statement.kind === "loop" && statement.test)
                test(statement.test, BITS.null);
            else if (statement.kind === "switch")
                test(statement.discriminant, ANY);
        },
        settle: (given) => {
            for (
                let next = pendingSlots.pop();
                next;
                next = pendingSlots.pop()
            ) {
                const [place, kinds] = next;
                for (const value of given(place)) observe(value, kinds);
            }
            return (subject) =>
                testedHere.has(subject) ? ANY : (observed.get(subject) ?? 0);
        },
    };
}

export function createValueKinds(
    program: IrProgram,
    checker: ts.TypeChecker,
    flow: StorageFlowResult,
    tested: TestedReads,
): ValueKinds {
    const { nodes, storesOf, spreads, objectAssigns } = flow;
    const given = new Map<Place, IrExpression[]>();
    const give = (place: Place, value: IrExpression | undefined): void => {
        if (value) memo(given, place, (): IrExpression[] => []).push(value);
    };
    /** The program's functions a call may run, those it knows of. */
    const called = (call: IrExpression): Iterable<IrFunction> =>
        flow.callTargets.get(call) ?? [];
    const pass = (
        fn: IrFunction,
        args: (IrExpression & { kind: "call" })["arguments"],
    ): void => {
        const spread = args.findIndex((each) => each.spread);
        fn.parameters.forEach(({ local, rest }, index) => {
            if (!rest && (spread < 0 || index < spread))
                give(local, args[index]?.value);
        });
    };
    const observations = createObservations(called);
    for (const fn of program.functions) {
        for (const { local, initializer } of fn.parameters)
            give(local, initializer);
        walkFunction(
            fn,
            (value) => {
                observations.expression(value);
                if (
                    value.kind === "assign" &&
                    (value.target.kind === "local" ||
                        value.target.kind === "static") &&
                    // An arithmetic store gives what its type says.
                    storesValue(value)
                )
                    give(value.target.local, value.value);
                else if (value.kind === "call")
                    for (const callee of called(value))
                        pass(callee, value.arguments);
                else if (value.kind === "new" && value.class.construct)
                    pass(value.class.construct, value.arguments);
            },
            (statement) => {
                observations.statement(statement);
                if (statement.kind === "declare")
                    give(statement.local, statement.initializer);
                else if (statement.kind === "return") give(fn, statement.value);
            },
        );
    }
    /** The objects each layout's objects copy properties of, but those `without` says. */
    interface Copy {
        readonly from: FlowNode;
        readonly without: (name: string) => boolean;
    }
    const copies = new Map<IrLayout, Copy[]>();
    const copy = (
        into: IrLayout,
        from: FlowNode | undefined,
        without: (name: string) => boolean,
    ): void => {
        if (from) memo(copies, into, (): Copy[] => []).push({ from, without });
    };
    for (const [{ layout }, sources, member] of spreads)
        for (const source of sources)
            copy(layout, nodes.get(source), (name) => leavesOut(member, name));
    for (const [, target, sources] of objectAssigns)
        for (const layout of target.values)
            if (isLayout(layout))
                for (const source of sources) copy(layout, source, () => false);

    /**
     * The objects an assertion gives each place beside those the flow holds
     * there: one whose fields are of other kinds than the asserted type's is
     * no object of the type to the flow, and is one to the program.
     */
    const asserted = new Map<FlowNode, Set<IrLayout>>();
    const assert = (place: FlowNode, layout: IrLayout): void => {
        const held = memo(asserted, place, () => new Set<IrLayout>());
        if (held.has(layout)) return;
        held.add(layout);
        for (const into of place.targets ?? []) assert(into, layout);
    };
    for (const from of new Set([...nodes.values(), ...flow.fields.values()])) {
        if (from.shape || from.demand) continue;
        const objects = from.values.filter(isLayout);
        for (const into of objects.length > 0 ? (from.targets ?? []) : [])
            if (into.shape?.kind === "object")
                for (const layout of objects)
                    if (
                        (into.demand ?? []).some(({ callable, required }) => {
                            const names = flow.fieldsOf(layout);
                            return (
                                !callable &&
                                required.every((name) => names.includes(name))
                            );
                        }) ||
                        !into.demand
                    )
                        assert(into, layout);
    }

    const slots = new Map<string, Slot>();
    const slot = (layout: IrLayout, name: string): Slot =>
        memo(slots, `${layout.id}.${name}`, () => ({ layout, name }));
    /** A place's kinds so far, and the places they are of. */
    const known = new Map<Place, number>();
    const readers = new Map<Place, Set<Place>>();
    const pending: Place[] = [];
    /** The place whose kinds are being found. */
    let finding: Place | undefined;
    const of = (place: Place): number => {
        if (finding !== undefined)
            memo(readers, place, () => new Set<Place>()).add(finding);
        const kinds = known.get(place);
        if (kinds !== undefined) return kinds;
        known.set(place, 0);
        pending.push(place);
        return 0;
    };
    /** `kinds` of a place of type `declared`, read where tests leave it `read`. */
    const narrowed = (
        kinds: number,
        declared: ts.Type,
        read: ts.Type,
    ): number => kinds & ~(kindsOfType(declared) & ~kindsOfType(read));

    /**
     * Whether a place holds a value no type but an asserted one tells of:
     * `any`, or parsed JSON. Where it is held with objects of the program it
     * is read as one of them, each value checked to be of its field's kind.
     */
    const tellsNothingOf = (place: FlowNode): boolean =>
        (place.unknown !== undefined &&
            !isHosted(place) &&
            untyped(place.unknown.type)) ||
        (place.values.length > 0 && place.values.every(isJsonSite));

    /** Whether `object` is an assertion's view of a value of no type the flow does not follow (`catch`'s). */
    const views = (object: IrExpression): boolean => {
        const viewed = unview(object);
        const place = untyped(viewed.type) ? nodes.get(viewed) : undefined;
        return place?.unknown !== undefined && !isHosted(place);
    };

    /** The kinds property `name` of the objects `place` holds is of, `type` its type where nothing tells. */
    const member = (
        place: FlowNode | undefined,
        name: string,
        type: ts.Type,
    ): number => {
        // An object no assertion gave the place is as its type says.
        let kinds = kindsOfType(type);
        for (const layout of (place && asserted.get(place)) ?? [])
            kinds |= of(slot(layout, name));
        return kinds;
    };
    const fieldKinds = ({ layout, name }: Slot): number => {
        const type = flow.fieldType(layout, name);
        let kinds = 0;
        for (const value of storesOf(layout, name))
            // A field checks a typed value it takes to be of its type.
            if (value)
                kinds |= untyped(value.type)
                    ? kindsOf(value)
                    : kindsOfType(value.type);
        for (const { from, without } of copies.get(layout) ?? [])
            if (!without(name))
                for (const each of from.values)
                    if (isLayout(each)) kinds |= of(slot(each, name));
        // Data read as a type no literal makes holds what it says.
        return layout.data && type ? kinds | kindsOfType(type) : kinds;
    };
    const find = (place: Place): number => {
        if ("layout" in place) return fieldKinds(place);
        const type = "body" in place ? place.returnType : place.type;
        let kinds = 0;
        // The checker matched what the types say, where both say something.
        for (const value of given.get(place) ?? [])
            kinds |=
                untyped(type) || untyped(value.type)
                    ? kindsOf(value)
                    : kindsOf(value) & ~kindsOfType(value.type);
        if ("body" in place) return kinds;
        // What a caller, a loop or a `catch` the walk does not see gives.
        const seen =
            given.has(place) && ts.isVariableDeclaration(place.declaration);
        return untyped(type) && !seen ? ANY : kinds;
    };
    const kindsOf = (value: IrExpression): number => {
        const proven = tested.kinds(value);
        if (proven)
            return [...proven].reduce((all, each) => all | BITS[each], 0);
        switch (value.kind) {
            case "view": {
                const kinds = kindsOf(value.value);
                return ts.isNonNullExpression(value.node)
                    ? kinds & ~BITS.null
                    : kinds;
            }
            case "local": {
                const kinds = of(value.local);
                return untyped(value.type)
                    ? kinds
                    : kindsOfType(value.type) |
                          narrowed(kinds, value.local.type, value.type);
            }
            case "property":
            case "element": {
                const names = namesOf(value);
                const place = nodes.get(value.object);
                const told =
                    !place || !(tellsNothingOf(place) || views(value.object));
                if (!names) return told ? kindsOfType(value.type) : ANY;
                let kinds = 0;
                const owner = checker.getNonNullableType(value.object.type);
                for (const name of names) {
                    const property = checker.getPropertyOfType(owner, name);
                    kinds |= narrowed(
                        told ? member(place, name, value.type) : ANY,
                        property
                            ? checker.getTypeOfSymbol(property)
                            : value.type,
                        value.type,
                    );
                }
                return kinds;
            }
            case "optional-chain":
                return kindsOf(value.value);
            case "call": {
                let kinds = kindsOfType(value.type);
                for (const fn of called(value))
                    if (!(
                        fn.async ||
                        fn.generator ||
                        instantiated(fn.returnType)
                    ))
                        kinds |= of(fn);
                return kinds;
            }
            case "logical": {
                const left = kindsOf(value.left);
                return (
                    // An object is truthy, and an absent value replaced.
                    (value.operator === "&&"
                        ? left & ~BITS.object
                        : left & ~BITS.null) | kindsOf(value.right)
                );
            }
            case "conditional":
                return kindsOf(value.then) | kindsOf(value.otherwise);
            case "assign":
                return value.operator === undefined
                    ? kindsOf(value.value)
                    : kindsOfType(value.type);
            case "sequence":
                return kindsOf(value.expressions.at(-1)!);
            default:
                return kindsOfType(value.type);
        }
    };
    /** Runs `ask` until what the places it reads are of is found. */
    const settled = (ask: () => number): number => {
        const first = ask();
        if (pending.length === 0) return first;
        for (let place = pending.pop(); place !== undefined;) {
            finding = place;
            const kinds = find(place);
            finding = undefined;
            if (kinds !== known.get(place)) {
                known.set(place, kinds);
                pending.push(...(readers.get(place) ?? []));
            }
            place = pending.pop();
        }
        return ask();
    };
    const observed = observations.settle((place) => given.get(place) ?? []);
    const strays = (
        subject: IrExpression | IrLocal | IrFunction,
        ask: () => number,
        type: ts.Type,
    ): boolean => {
        const told = observed(subject) & ~kindsOfType(type);
        return told !== 0 && (settled(ask) & told) !== 0;
    };
    return {
        mayStray: (value) =>
            (settled(() => kindsOf(value)) & ~kindsOfType(value.type)) !== 0,
        strays: (value) => strays(value, () => kindsOf(value), value.type),
        localStrays: (local) => strays(local, () => of(local), local.type),
        given: (local) => given.get(local) ?? [],
        resultStrays: (fn) => strays(fn, () => of(fn), fn.returnType),
    };
}
