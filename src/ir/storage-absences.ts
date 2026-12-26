/**
 * Which absent values a place holds where its type says nothing of them
 * (`any`, `unknown`): null, undefined, both or neither, followed from what
 * the program stores there along the edges of the storage flow. A place whose
 * type tells stops the walk: it holds what the type says, and the undefined of
 * an unchecked read.
 *
 * An assertion (`x!`, `x as T`) checks nothing: an object place given one of a
 * value the program stores as null or undefined holds that too, whatever its
 * type says (`FlowNode.asserted`).
 */
import { absentOf, untyped, type Absent } from "../compiler/type-facts.js";
import ts from "typescript";
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrPrivateName,
} from "./model.js";
import { mayFallThrough } from "./walk.js";
import { isJsonSite, type FlowNode } from "./storage-types.js";

const NULL = 1;
const UNDEFINED = 2;
const BOTH = NULL | UNDEFINED;

const bitsOf = (absent: Absent): number =>
    (absent === "null" || absent === "both" ? NULL : 0) |
    (absent === "undefined" || absent === "both" ? UNDEFINED : 0);

const absentBits = (bits: number): Absent =>
    bits === BOTH
        ? "both"
        : bits === NULL
          ? "null"
          : bits === UNDEFINED
            ? "undefined"
            : "none";

/** The absent values an expression whose type says nothing gives besides those that flow into it. */
function own(value: IrExpression): number {
    switch (value.kind) {
        case "constant":
            return value.value === null
                ? NULL
                : value.value === undefined
                  ? UNDEFINED
                  : 0;
        // What is stored or chosen flows in.
        case "local":
        case "view":
        case "assign":
        case "conditional":
        case "logical":
        case "sequence":
        case "await":
        case "new":
        case "object":
        case "object-members":
        case "array":
        case "closure":
        case "class":
            return 0;
        // A member the object lacks, a result no return gives, the `this` of a plain call.
        case "this":
        case "property":
        case "element":
            return UNDEFINED;
        case "call":
            return value.callee.kind === "intrinsic" ? BOTH : UNDEFINED;
        default:
            return BOTH;
    }
}

/** The absent values a local whose type says nothing holds before any store. */
function declared({ declaration }: IrLocal): number {
    if (!ts.isVariableDeclaration(declaration) || declaration.initializer)
        return 0;
    const { parent } = declaration;
    if (ts.isCatchClause(parent)) return BOTH;
    return ts.isForOfStatement(parent.parent) ||
        ts.isForInStatement(parent.parent)
        ? 0
        : UNDEFINED;
}

/**
 * Finds the absent values of each place of a solved flow (`FlowNode.absent`).
 * `settled`: where each place's awaited value goes; `holes`: the element
 * places of the arrays that keep holes; `stated`: the places of containers
 * and structs with their types, which data no store of the program gives (a
 * message's, a parsed document's) is read as; `elements`: the places of what
 * containers hold, whose assertions are checked where they are stored.
 */
export function followAbsences(
    nodes: ReadonlyMap<IrExpression | IrLocal | IrPrivateName, FlowNode>,
    returns: ReadonlyMap<IrFunction, FlowNode>,
    settled: ReadonlyMap<FlowNode, ReadonlySet<FlowNode>>,
    holes: Iterable<FlowNode>,
    stated: readonly (readonly [FlowNode, ts.Type])[],
    elements: Iterable<FlowNode>,
): void {
    /** What each place holds of `seeds` and what flows into it, as far as `admits` lets it in. */
    const follow = (
        seeds: Iterable<readonly [FlowNode, number]>,
        admits: (place: FlowNode) => number,
    ): ReadonlyMap<FlowNode, number> => {
        const given = new Map<FlowNode, number>();
        const pending: FlowNode[] = [];
        const give = (place: FlowNode, absent: number): void => {
            const before = given.get(place) ?? 0;
            const after = before | (absent & admits(place));
            if (after === before) return;
            given.set(place, after);
            pending.push(place);
        };
        for (const [place, absent] of seeds) give(place, absent);
        for (;;) {
            const place = pending.pop();
            if (!place) return given;
            const absent = given.get(place)!;
            for (const into of place.targets ?? []) give(into, absent);
            for (const into of settled.get(place) ?? []) give(into, absent);
        }
    };
    /** What a place whose type tells admits. */
    const admitted = new Map<FlowNode, number>();
    const seeds: [FlowNode, number][] = [];
    for (const [key, place] of nodes) {
        if (!("type" in key)) continue;
        if (!("kind" in key)) {
            if (!untyped(key.type))
                admitted.set(place, bitsOf(absentOf(key.type)) | UNDEFINED);
            else seeds.push([place, declared(key)]);
            continue;
        }
        if (untyped(key.type)) {
            const absent = place.unknown ? BOTH : own(key);
            if (absent) seeds.push([place, absent]);
            continue;
        }
        const stated = bitsOf(absentOf(key.type));
        const unchecked =
            key.kind === "element" ||
            (key.kind === "local" && absentOf(key.local.type) === "none");
        admitted.set(place, unchecked ? stated | UNDEFINED : stated);
        seeds.push([
            place,
            key.kind === "element" ? stated | UNDEFINED : stated,
        ]);
    }
    for (const [fn, place] of returns)
        if (untyped(fn.returnType) && mayFallThrough(fn.body))
            seeds.push([place, UNDEFINED]);
    for (const place of holes) seeds.push([place, UNDEFINED]);
    const statedAbsent = stated.flatMap(
        ([place, type]): [FlowNode, number][] =>
            untyped(type) ? [] : [[place, bitsOf(absentOf(type))]],
    );
    for (const [place, absent] of follow(
        [...seeds, ...statedAbsent],
        (place) => admitted.get(place) ?? BOTH,
    ))
        place.absent = absentBits(absent);

    /** Each assertion that may hide an absent value, with what it views. */
    const views: (readonly [FlowNode, FlowNode, ts.Type])[] = [];
    for (const [key, place] of nodes)
        if (
            "kind" in key &&
            key.kind === "view" &&
            place.values.length > 0 &&
            !untyped(key.type)
        ) {
            const viewed = nodes.get(key.value);
            if (viewed) views.push([place, viewed, key.type]);
        }
    if (views.length === 0) return;
    // What the program stores, a read's own miss (`list[i]`, `map.get(key)`) aside.
    const stored = follow(
        [
            ...statedAbsent,
            ...[...nodes].flatMap(([key, place]): [FlowNode, number][] =>
                "kind" in key && key.kind === "constant"
                    ? [[place, own(key)]]
                    : "kind" in key && key.kind === "property"
                      ? [
                            [
                                place,
                                untyped(key.type)
                                    ? 0
                                    : bitsOf(absentOf(key.type)),
                            ],
                        ]
                      : [],
            ),
        ],
        () => BOTH,
    );
    const held = new Set(elements);
    const assertions = views.map(
        ([place, viewed, type]): [FlowNode, number] => [
            place,
            (stored.get(viewed) ?? 0) & ~bitsOf(absentOf(type)),
        ],
    );
    for (const [place, absent] of follow(assertions, (place) =>
        held.has(place) ? 0 : BOTH,
    ))
        place.asserted = absentBits(absent);
}

/** The absent values `place`, declared of `type`, may hold: what the type says, or, where it says nothing, those followed there, and those an assertion hides. */
export function absentAt(place: FlowNode | undefined, type: ts.Type): Absent {
    if (!place) return absentOf(type);
    const told = !untyped(type)
        ? absentOf(type)
        : place.unknown || place.values.some(isJsonSite)
          ? "both"
          : (place.absent ?? "none");
    return place.asserted && place.values.length > 0
        ? absentBits(bitsOf(told) | bitsOf(place.asserted))
        : told;
}
