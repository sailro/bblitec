/**
 * Getters of object literals (`{ get size() { return n; } }`), run as the
 * functions they are: the literal holds the getter as a function field
 * (`getterField`) and a read calls it, as a method. One that may also find
 * an object without the getter asks which it has. Storage then holds the
 * literal as it holds one with methods.
 *
 * Any other read of the property (an object the analysis does not follow,
 * a key only the run time knows) finds the property itself: a dynamic
 * object defines the accessor, a boxed native one answers its name.
 *
 * So are the functions of a literal standing for a library collection (a
 * read-only view of a `Map`): what the program asks a `ReadonlyMap` that
 * holds none but such literals, a loop over one included, calls them. And
 * what a part of a collection's methods is asked of (`{ add(mesh): unknown }`)
 * is, where none but collections of one kind are given, their operation.
 */
import ts from "typescript";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { getterField, ITERATOR_FIELD, unview, isCopy } from "./model.js";
import type {
    IrExpression,
    IrLayout,
    IrObjectMember,
    IrProgram,
} from "./model.js";
import { endedChain } from "./optional-links.js";
import { buildStorageFlow } from "./storage-flow.js";
import {
    engineHandleKind,
    isLayout,
    isMapSite,
    isSetSite,
    tellsNoFields,
    type Allocation,
} from "./storage-types.js";
import { readsThis, rewriteFunction, rewriter, walkFunction } from "./walk.js";

type PropertyRead = IrExpression & { readonly kind: "property" };
type LiteralAccessor = IrObjectMember & { readonly kind: "accessor" };

/** The field holding the function that iterates a literal. */
const iteratorOf = (layout: IrLayout) =>
    layout.fields.find(({ name }) => name === ITERATOR_FIELD);

/** The getters a function field can stand for, by their literal: no setter, no `this`, nothing overwriting them after. */
function plainGetters(
    program: IrProgram,
    checker: ts.TypeChecker,
): Map<IrLayout, Map<string, LiteralAccessor>> {
    const found = new Map<IrLayout, Map<string, LiteralAccessor>>();
    // One standing for an engine object is the engine stage's to read
    // (`renderTargetColorWrap`).
    const engineObjects = new Set<IrLayout>();
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "view") {
                const made = unview(value);
                if (
                    made.kind === "object-members" &&
                    engineHandleKind(value.type) !== undefined
                )
                    engineObjects.add(made.layout);
            }
            if (value.kind !== "object-members") return;
            value.members.forEach((member, index) => {
                if (member.kind !== "accessor" || !member.get || member.set)
                    return;
                const { name } = value.layout.fields[member.field]!;
                const overwrites = (each: IrObjectMember): boolean =>
                    each.kind === "keyed" ||
                    (isCopy(each) &&
                        (tellsNoFields(checker, each.value.type) ||
                            checker.getPropertyOfType(each.value.type, name) !==
                                undefined));
                if (
                    readsThis(member.get) ||
                    value.members.slice(index + 1).some(overwrites)
                )
                    return;
                let getters = found.get(value.layout);
                if (!getters) {
                    getters = new Map();
                    found.set(value.layout, getters);
                }
                getters.set(name, member);
            });
        });
    for (const layout of engineObjects) found.delete(layout);
    return found;
}

/** The method of a library collection an operation is (`Map.prototype.get`). */
const COLLECTION_METHOD = /^(?:Map|Set)\.prototype\.(\w+)$/;

/** The library class of a collection an operation is one of, and its methods. */
const COLLECTION_CLASSES: Readonly<Record<string, readonly string[]>> = {
    Map: [
        ...["get", "set", "has", "delete", "clear"],
        ...["forEach", "keys", "values", "entries"],
    ],
    Set: [
        ...["add", "has", "delete", "clear"],
        ...["forEach", "keys", "values", "entries"],
    ],
};
const collectionClass = (held: Allocation): string | undefined =>
    isSetSite(held) ? "Set" : isMapSite(held) && !held.weak ? "Map" : undefined;

/** The calls of a collection's methods through a type of the program's own. */
function partialCalls(program: IrProgram): ReadonlySet<IrExpression> {
    const found = new Set<IrExpression>();
    const names = new Set(Object.values(COLLECTION_CLASSES).flat());
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "call" &&
                value.callee.kind === "method" &&
                names.has(value.callee.name)
            )
                found.add(value);
        });
    return found;
}

/**
 * Turns the program's literal getters into function fields, and the reads
 * that may find one into calls; calls the functions of literals standing
 * for collections.
 */
export function callLiteralMembers(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const getters = plainGetters(program, checker);
    const iterable = program.layouts.some(
        (layout) => layout.kind === "literal" && iteratorOf(layout),
    );
    const partial = partialCalls(program);
    if (getters.size === 0 && !iterable && partial.size === 0) return;
    const { nodes } = buildStorageFlow(program, checker);
    const layoutsAt = (object: IrExpression): readonly IrLayout[] =>
        (nodes.get(object)?.values ?? []).filter(isLayout);
    const getterAt = (layout: IrLayout, name: string) =>
        getters.get(layout)?.get(name);

    /** Whether a place holds none but literals having the field `name`. */
    const allHave = (object: IrExpression, name: string): boolean => {
        const place = nodes.get(object);
        return (
            !!place &&
            !place.unknown &&
            place.values.length > 0 &&
            place.values.every(
                (held) =>
                    isLayout(held) &&
                    held.kind === "literal" &&
                    held.fields.some((field) => field.name === name),
            )
        );
    };
    /** The loops' and the spreads' values that are such literals, each with its iterator's type. */
    const loopedOver = new Map<IrExpression, ts.Type>();
    const loopOver = (value: IrExpression): void => {
        if (!iterable || !allHave(value, ITERATOR_FIELD)) return;
        const type = layoutsAt(value)
            .map(iteratorOf)[0]
            ?.type.getCallSignatures()[0]
            ?.getReturnType();
        if (type) loopedOver.set(value, type);
    };

    // The reads of each name; a store, a delete, a call through the property
    // or a link of a chain going on after it, of objects some of which lack
    // the getter, keeps the accessor of every literal it may find.
    const reads: PropertyRead[] = [];
    /** The reads a chain ends with. */
    const ends = new Set<IrExpression>();
    const keep = (object: IrExpression, name: string): boolean => {
        let kept = false;
        for (const layout of layoutsAt(object))
            if (getters.get(layout)?.delete(name)) kept = true;
        return kept;
    };
    /** Whether every object a read may find has the getter. */
    const alwaysFound = ({ object, name }: PropertyRead): boolean => {
        const place = nodes.get(object);
        return (
            !place?.unknown &&
            (place?.values ?? []).every(
                (held) => isLayout(held) && getterAt(held, name),
            )
        );
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "optional-chain") ends.add(value.value);
                else if (value.kind === "property") reads.push(value);
                else if (value.kind === "array") {
                    for (const each of value.elements)
                        if (each.spread) loopOver(each.value);
                } else if (
                    (value.kind === "assign" ||
                        value.kind === "update" ||
                        value.kind === "delete") &&
                    value.target.kind === "property"
                )
                    keep(value.target.object, value.target.name);
                else if (
                    value.kind === "call" &&
                    value.callee.kind === "method"
                )
                    keep(value.callee.receiver, value.callee.name);
            },
            (statement) => {
                if (statement.kind === "for-of" && !statement.await)
                    loopOver(statement.iterable);
            },
        );
    for (let changed = true; changed;) {
        changed = false;
        for (const read of reads)
            if (
                !ends.has(read) &&
                (read.optional || endedChain(read.object, checker)) &&
                !alwaysFound(read) &&
                keep(read.object, read.name)
            )
                changed = true;
    }

    const functionSymbol = checker.resolveName(
        "Function",
        undefined,
        ts.SymbolFlags.Interface,
        false,
    );
    if (!functionSymbol) return;
    const functionType = checker.getDeclaredTypeOfSymbol(functionSymbol);
    const called = new Set<IrExpression>(
        reads.filter(({ object, name }) =>
            layoutsAt(object).some(
                (layout) => getterAt(layout, name) !== undefined,
            ),
        ),
    );
    const getterCall = (
        { node, type, name, optional }: PropertyRead,
        receiver: IrExpression,
    ): IrExpression => ({
        node,
        type,
        kind: "call",
        callee: {
            kind: "method",
            receiver,
            name: getterField(name),
            optional,
        },
        arguments: [],
        optional: false,
    });
    const created = new CreatedFunctions(program);
    /** `"get name" in object ? object["get name"]() : object.name`. */
    const readEither = (
        value: PropertyRead,
        object: IrExpression,
    ): IrExpression => {
        const { node, type } = value;
        return {
            node,
            type,
            kind: "conditional",
            test: {
                node,
                type: checker.getBooleanType(),
                kind: "binary",
                operator: "in",
                left: {
                    node,
                    type: checker.getStringType(),
                    kind: "constant",
                    value: getterField(value.name),
                },
                right: { ...object },
            },
            then: getterCall(value, { ...object }),
            otherwise: { ...value, object: { ...object }, withoutGetter: true },
        };
    };
    const getterRead = (value: PropertyRead): IrExpression => {
        const object = rewrite.expression(value.object);
        if (alwaysFound(value)) return getterCall(value, object);
        if (unview(object).kind === "local") return readEither(value, object);
        const { node, type } = value;
        const read = created.create("read", node, type);
        const source = created.parameter(read, "source", object.type);
        read.body.statements.push({
            kind: "return",
            value: readEither(value, readLocal(node, source)),
        });
        return {
            node,
            type,
            kind: "call",
            callee: { kind: "function", function: read },
            arguments: [{ value: object, spread: false }],
            optional: false,
        };
    };
    /** A chain ending with a read that may find a getter, or nothing to read it from. */
    const endingRead = (value: PropertyRead): IrExpression => {
        const { node, type } = value;
        const object = rewrite.expression(value.object);
        const from = endedChain(object, checker) ?? object;
        const found = checker.getNullableType(type, ts.TypeFlags.Undefined);
        const read = created.create("read", node, found);
        const source = readLocal(
            node,
            created.parameter(read, "source", from.type),
        );
        const either = readEither({ ...value, optional: false }, source);
        read.body.statements.push(
            {
                kind: "if",
                test: { ...source },
                then: { statements: [{ kind: "return", value: either }] },
            },
            {
                kind: "return",
                value: {
                    node,
                    type: checker.getUndefinedType(),
                    kind: "constant",
                    value: undefined,
                },
            },
        );
        return {
            node,
            type: found,
            kind: "call",
            callee: { kind: "function", function: read },
            arguments: [{ value: from, spread: false }],
            optional: false,
        };
    };
    const functionField = (
        layout: IrLayout,
        member: IrObjectMember,
    ): IrObjectMember => {
        switch (member.kind) {
            case "accessor": {
                const { name } = layout.fields[member.field]!;
                if (getterAt(layout, name) !== member) return member;
                const { get } = member;
                return {
                    kind: "field",
                    field:
                        layout.fields.push({
                            name: getterField(name),
                            type: functionType,
                        }) - 1,
                    value: {
                        kind: "closure",
                        function: get!,
                        node: get!.declaration,
                        type: functionType,
                    },
                };
            }
            default:
                return rewrite.member(member);
        }
    };
    /** The library's own operation a call of a collection's method through another type is. */
    const collectionCall = (value: IrExpression): IrExpression | undefined => {
        if (value.kind !== "call" || value.callee.kind !== "method") return;
        const { receiver, name, optional } = value.callee;
        const place = nodes.get(receiver);
        if (!place || place.unknown || place.primitive) return;
        const [cls, ...others] = new Set(place.values.map(collectionClass));
        if (!cls || others.length > 0) return;
        if (!COLLECTION_CLASSES[cls]!.includes(name)) return;
        return {
            ...value,
            callee: {
                kind: "intrinsic",
                name: `${cls}.prototype.${name}`,
                receiver: rewrite.expression(receiver),
                optional,
            },
            arguments: value.arguments.map((argument) => ({
                ...argument,
                value: rewrite.expression(argument.value),
            })),
        };
    };
    const replace = (value: IrExpression): IrExpression | undefined => {
        const operation = partial.has(value) && collectionCall(value);
        if (operation) return operation;
        if (value.kind === "property" && called.has(value))
            return getterRead(value);
        if (
            value.kind === "optional-chain" &&
            value.value.kind === "property" &&
            called.has(value.value) &&
            !alwaysFound(value.value)
        )
            return endingRead(value.value);
        const iterator = loopedOver.get(value);
        if (iterator) {
            loopedOver.delete(value);
            return {
                node: value.node,
                type: iterator,
                kind: "call",
                callee: {
                    kind: "method",
                    receiver: rewrite.expression(value),
                    name: ITERATOR_FIELD,
                    optional: false,
                },
                arguments: [],
                optional: false,
            };
        }
        if (
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.receiver
        ) {
            const { receiver, optional } = value.callee;
            const name = COLLECTION_METHOD.exec(value.callee.name)?.[1];
            if (iterable && name && allHave(receiver, name))
                return {
                    ...value,
                    callee: {
                        kind: "method",
                        receiver: rewrite.expression(receiver),
                        name,
                        optional,
                    },
                    arguments: value.arguments.map((argument) => ({
                        ...argument,
                        value: rewrite.expression(argument.value),
                    })),
                };
        }
        if (
            value.kind === "object-members" &&
            (getters.get(value.layout)?.size ?? 0) > 0
        )
            return {
                ...value,
                members: value.members.map((member) =>
                    functionField(value.layout, member),
                ),
            };
        return undefined;
    };
    const rewrite = rewriter(replace);
    for (const fn of program.functions) rewriteFunction(fn, replace);
    created.add();
}
