/**
 * The entries of maps and arrays of pairs a library operation iterates,
 * run as the loops they are: `[...map]`, `Array.from(map)`, `new Map(map)`
 * and `new Map(pairs)` each call a function of their own that reads every
 * entry and stores it, as `Object.fromEntries(pairs)` does into a
 * dictionary, and as `lists.flat()` does with the values of each list. A
 * loop over `list.entries()` counts the values of the list it runs over.
 * Storage then holds each map, array and pair as it holds those a
 * program's own loop fills.
 */
import ts from "typescript";
import { addLiteralLayout } from "./literals.js";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { unview } from "./model.js";
import type {
    IrArgument,
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import {
    arrayElementType,
    fixedTupleElements,
    isTypeReference,
    presentMembers,
    unionMembers,
} from "../compiler/type-facts.js";
import { constantIndex } from "./storage-types.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import { libraryName } from "../compiler/symbols.js";
import { hasEffects } from "./effects.js";
import { unwrittenCalls, type UnwrittenCalls } from "./unwritten-calls.js";
import {
    mayFallThrough,
    nestedBlocks,
    rewriter,
    walkFunction,
} from "./walk.js";

/** The type of a map's entries (`[K, V]`), undefined for another type. */
function mapEntryType(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Type | undefined {
    const name = libraryName(type);
    if (name !== "Map" && name !== "ReadonlyMap") return undefined;
    const entries = checker.getPropertyOfType(type, "entries");
    const iterator =
        entries &&
        checker
            .getTypeOfSymbol(entries)
            .getCallSignatures()[0]
            ?.getReturnType();
    return iterator && isTypeReference(iterator)
        ? checker.getTypeArguments(iterator)[0]
        : undefined;
}

/** What `value` iterates: a map's entries, or an array's pairs. */
function iteratedEntries(
    checker: ts.TypeChecker,
    value: IrExpression,
):
    | {
          readonly source: IrExpression;
          readonly entry: ts.Type;
          readonly parts: readonly ts.Type[];
          readonly map: boolean;
      }
    | undefined {
    const read = unview(value);
    const source =
        read.kind === "call" &&
        read.callee.kind === "intrinsic" &&
        read.callee.name === "Map.prototype.entries" &&
        !read.optional &&
        !read.callee.optional &&
        read.callee.receiver
            ? read.callee.receiver
            : value;
    const entries = mapEntryType(checker, source.type);
    const entry = entries ?? arrayElementType(checker, source.type);
    const parts = entry && fixedTupleElements(checker, entry);
    return entry && parts?.length === 2
        ? { source, entry, parts, map: entries !== undefined }
        : undefined;
}

/** The part of a pair one of `pairs` holds that `value` reads, 0 or 1; undefined where it reads none. */
function pairPart(
    value: IrExpression,
    pairs: ReadonlySet<IrLocal>,
): 0 | 1 | undefined {
    if (value.kind !== "element" || value.optional) return undefined;
    const object = unview(value.object);
    const at = constantIndex(value.index);
    return object.kind === "local" &&
        pairs.has(object.local) &&
        (at === 0 || at === 1)
        ? at
        : undefined;
}

/**
 * The `for...of` locals the program reads only the two parts of, each with
 * the locals that hold its pair: itself, and one its body declares with it
 * (a destructuring's).
 */
function pairLoops(
    program: IrProgram,
): ReadonlyMap<IrLocal, ReadonlySet<IrLocal>> {
    const loops = new Map<IrLocal, IrBlock>();
    const reads = new Map<IrLocal, number>();
    const parts = new Map<IrLocal, number>();
    const count = (counts: Map<IrLocal, number>, local: IrLocal): void => {
        counts.set(local, (counts.get(local) ?? 0) + 1);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "local") count(reads, value.local);
                else if (value.kind === "element") {
                    const object = unview(value.object);
                    if (
                        object.kind === "local" &&
                        pairPart(value, new Set([object.local])) !== undefined
                    )
                        count(parts, object.local);
                }
            },
            (statement) => {
                if (statement.kind === "for-of")
                    loops.set(statement.local, statement.body);
            },
        );
    const plain = (local: IrLocal): boolean =>
        !local.captured && !local.reassigned;
    const partsOnly = (local: IrLocal, aliases: number): boolean =>
        plain(local) &&
        (reads.get(local) ?? 0) === (parts.get(local) ?? 0) + aliases;
    const found = new Map<IrLocal, ReadonlySet<IrLocal>>();
    for (const [local, body] of loops) {
        const aliases = body.statements.flatMap((each) => {
            const read =
                each.kind === "declare" && each.initializer
                    ? unview(each.initializer)
                    : undefined;
            return each.kind === "declare" &&
                read?.kind === "local" &&
                read.local === local
                ? [each.local]
                : [];
        });
        if (
            partsOnly(local, aliases.length) &&
            aliases.every((alias) => partsOnly(alias, 0))
        )
            found.set(local, new Set([local, ...aliases]));
    }
    return found;
}

/** Runs the operations that iterate entries as loops over them. */
export function loopOverEntries(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const created = new CreatedFunctions(program);
    let accessors: UnwrittenCalls | undefined;
    let partLoops: ReturnType<typeof pairLoops> | undefined;
    /**
     * A call of a function that fills `result` with what `store` makes of
     * each value of `source` and its index, given what `given` evaluates
     * once.
     */
    const fill = (
        at: IrExpression,
        result: (source: IrExpression) => IrExpression,
        source: IrExpression,
        element: ts.Type,
        store: (
            result: IrExpression,
            each: IrExpression,
            index: () => IrExpression,
            ...given: IrExpression[]
        ) => IrExpression,
        given: readonly IrExpression[] = [],
        holes?: "skipped",
    ): IrExpression => {
        const fn = created.create("entries", at.node, at.type);
        const read = (local: IrLocal): IrExpression =>
            readLocal(source.node, local);
        const taken = [source, ...given];
        const [iterated, ...others] = taken.map((value, index) =>
            read(
                created.parameter(
                    fn,
                    index === 0 ? "source" : "given",
                    value.type,
                ),
            ),
        );
        const filled = created.local(fn, "filled", at.type);
        const each = created.local(fn, "entry", element);
        let counter: IrLocal | undefined;
        const body: IrBlock = {
            statements: [
                {
                    kind: "expression",
                    value: store(
                        read(filled),
                        read(each),
                        () =>
                            read(
                                (counter ??= created.local(
                                    fn,
                                    "index",
                                    checker.getNumberType(),
                                    true,
                                )),
                            ),
                        ...others,
                    ),
                },
            ],
        };
        fn.body.statements.push({
            kind: "declare",
            local: filled,
            initializer: result(iterated!),
        });
        if (counter) {
            fn.body.statements.push({
                kind: "declare",
                local: counter,
                initializer: {
                    node: source.node,
                    type: counter.type,
                    kind: "constant",
                    value: 0,
                },
            });
            body.statements.push({
                kind: "expression",
                value: {
                    node: source.node,
                    type: counter.type,
                    kind: "update",
                    target: { kind: "local", local: counter },
                    operator: "++",
                    prefix: false,
                },
            });
        }
        fn.body.statements.push(
            {
                kind: "for-of",
                local: each,
                iterable: iterated!,
                body,
                await: false,
                ...(holes ? { skipsHoles: true as const } : {}),
            },
            { kind: "return", value: read(filled) },
        );
        return {
            // The operation's own node is what the loop fills.
            node: source.node,
            type: at.type,
            kind: "call",
            callee: { kind: "function", function: fn },
            arguments: taken.map((value) => ({
                value: rewrite(value),
                spread: false,
            })),
            optional: false,
        };
    };
    /** `fill` with the key and the value of each entry of `source`. */
    const loop = (
        at: IrExpression,
        result: IrExpression,
        {
            source,
            entry,
            parts,
        }: NonNullable<ReturnType<typeof iteratedEntries>>,
        store: (
            result: IrExpression,
            key: IrExpression,
            value: IrExpression,
        ) => IrExpression,
    ): IrExpression =>
        fill(
            at,
            () => result,
            source,
            entry,
            (filled, each) => {
                const part = (index: 0 | 1): IrExpression => ({
                    node: source.node,
                    type: parts[index]!,
                    kind: "element",
                    optional: false,
                    object: each,
                    index: {
                        node: source.node,
                        type: checker.getNumberType(),
                        kind: "constant",
                        value: index,
                    },
                });
                return store(filled, part(0), part(1));
            },
        );
    /** `array.push(value)`, of each value of one that is `spread`, or `flattened` into it, its holes left out. */
    const push = (
        node: ts.Node,
        array: IrExpression,
        value: IrExpression,
        spread: boolean | "flattened",
    ): IrExpression => ({
        node,
        type: checker.getNumberType(),
        kind: "call",
        callee: {
            kind: "intrinsic",
            name: "Array.prototype.push",
            receiver: array,
            optional: false,
        },
        arguments: [
            {
                value,
                spread: spread !== false,
                ...(spread === "flattened"
                    ? { skipsHoles: true as const }
                    : {}),
            },
        ],
        optional: false,
    });
    const arrays = (type: ts.Type | undefined): type is ts.Type =>
        type !== undefined &&
        unionMembers(type).every(
            (each) => checker.isArrayType(each) || checker.isTupleType(each),
        );
    /** Whether a value of `type` is known never to be an array. */
    const single = (type: ts.Type): boolean =>
        unionMembers(type).every(
            (each) =>
                (each.flags &
                    (ts.TypeFlags.Any |
                        ts.TypeFlags.Unknown |
                        ts.TypeFlags.NonPrimitive |
                        ts.TypeFlags.Instantiable)) ===
                    0 && !checker.isArrayLikeType(each),
        );
    /**
     * `value` as the list `flatMap` spreads: itself where it is one, one of
     * itself where it is none, each branch of a choice in turn; undefined
     * where only its run tells.
     */
    const listOf = (
        value: IrExpression,
        fn: IrFunction,
        type: ts.Type,
    ): IrExpression | undefined => {
        const listed = (item: IrExpression): IrExpression => ({
            node: value.node.parent,
            type,
            kind: "array",
            elements: [{ value: item, spread: false }],
            made: type,
        });
        if (arrays(value.type)) return value;
        if (single(value.type)) return listed(value);
        const read = unview(value);
        if (read.kind === "conditional") {
            const then = listOf(read.then, fn, type);
            const otherwise = listOf(read.otherwise, fn, type);
            return then && otherwise && { ...read, type, then, otherwise };
        }
        if (
            read.kind !== "logical" ||
            read.operator !== "??" ||
            !single(read.left.type)
        )
            return undefined;
        const otherwise = listOf(read.right, fn, type);
        if (!otherwise) return undefined;
        const { node } = read.left;
        const held = created.local(fn, "given", read.left.type, true);
        fn.body.statements.unshift({ kind: "declare", local: held });
        const present = checker.getNonNullableType(held.type);
        return {
            node: read.node,
            type,
            kind: "sequence",
            expressions: [
                {
                    node,
                    type: held.type,
                    kind: "assign",
                    target: { kind: "local", local: held },
                    value: read.left,
                },
                {
                    node: read.node,
                    type,
                    kind: "conditional",
                    test: {
                        node,
                        type: checker.getBooleanType(),
                        kind: "binary",
                        operator: "!=",
                        left: readLocal(node, held),
                        right: {
                            node,
                            type: checker.getNullType(),
                            kind: "constant",
                            value: null,
                        },
                    },
                    then: listed({ ...readLocal(node, held), type: present }),
                    otherwise,
                },
            ],
        };
    };
    /** Makes a `flatMap` mapper written in place that gives a value alone too give a list of it. */
    const giveLists = (
        mapper: IrExpression,
        signature: ts.Signature,
        type: ts.Type,
    ): void => {
        const read = unview(mapper);
        if (
            arrays(signature.getReturnType()) ||
            read.kind !== "closure" ||
            read.function.async ||
            read.function.generator ||
            mayFallThrough(read.function.body)
        )
            return;
        const fn = read.function;
        const returns: (IrStatement & { kind: "return" })[] = [];
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (statement.kind === "return") returns.push(statement);
            },
        );
        const lists = returns.map(
            ({ value }) => value && listOf(value, fn, type),
        );
        if (lists.includes(undefined)) return;
        returns.forEach((statement, index) =>
            Object.assign(statement, { value: lists[index] }),
        );
        fn.returnType = type;
    };
    /** `lists.flat()`, whose values one array takes in turn, and the lists `list.flatMap(mapper)` takes. */
    const flatten = (at: IrExpression): IrExpression | undefined => {
        if (
            at.kind !== "call" ||
            at.optional ||
            at.callee.kind !== "intrinsic" ||
            at.callee.optional ||
            !at.callee.receiver
        )
            return undefined;
        const { name, receiver } = at.callee;
        const element = arrayElementType(checker, receiver.type);
        // `lists.flat`: the lists' own node is the array they make.
        const member = ts.isCallExpression(at.node)
            ? at.node.expression
            : at.node;
        const empty: IrExpression = {
            node: at.node,
            type: at.type,
            kind: "array",
            elements: [],
        };
        if (!element) return undefined;
        if (name === "Array.prototype.flat")
            return arrays(element) && at.arguments.length === 0
                ? fill(
                      at,
                      () => empty,
                      receiver,
                      element,
                      (filled, list) => push(member, filled, list, "flattened"),
                      [],
                      "skipped",
                  )
                : undefined;
        const [mapper, ...others] = at.arguments;
        if (
            name !== "Array.prototype.flatMap" ||
            !mapper ||
            mapper.spread ||
            others.length > 0
        )
            return undefined;
        const [signature, ...overloads] = checker.getSignaturesOfType(
            mapper.value.type,
            ts.SignatureKind.Call,
        );
        if (signature && overloads.length === 0)
            giveLists(mapper.value, signature, at.type);
        return undefined;
    };
    /** The arguments a mapper of `signature` takes of each value: the value, and its index where it names one. */
    const mapped = (
        signature: ts.Signature,
        each: IrExpression,
        index: () => IrExpression,
    ): IrArgument[] => [
        { value: each, spread: false },
        ...(signature.parameters.length > 1
            ? [{ value: index(), spread: false }]
            : []),
    ];
    /** Whether a mapper is a function written in place that only computes. */
    const quiet = (mapper: IrExpression): boolean => {
        const read = unview(mapper);
        if (read.kind !== "closure") return false;
        let computes = true;
        walkFunction(read.function, (value) => {
            computes &&= !hasEffects(
                value,
                (accessors ??= unwrittenCalls(program)),
            );
        });
        return computes;
    };
    /**
     * `Float32Array.from(list, mapper)`: one of the list's length, whose
     * elements are the list's, or what the mapper gives of each.
     */
    const typedFrom = (at: IrExpression): IrExpression | undefined => {
        if (
            at.kind !== "call" ||
            at.optional ||
            at.callee.kind !== "intrinsic" ||
            !at.callee.name.endsWith(".from") ||
            at.arguments.some((argument) => argument.spread)
        )
            return undefined;
        const name = at.callee.name.slice(0, -".from".length);
        const [source, mapper, ...others] = at.arguments;
        if (
            !source ||
            others.length > 0 ||
            typedArrayClassElementCpp(name) === undefined
        )
            return undefined;
        const { type } = source.value;
        // An object of a `length` alone is no list the loop iterates.
        const className = checker.isArrayLikeType(type)
            ? "Array"
            : (type.getSymbol()?.getName() ?? "");
        if (
            className !== "Array" &&
            typedArrayClassElementCpp(className) === undefined
        )
            return undefined;
        const element = arrayElementType(checker, type);
        if (!element) return undefined;
        const constructed = (argument: IrExpression): IrExpression => ({
            node: at.node,
            type: at.type,
            kind: "new-intrinsic",
            name,
            arguments: [{ value: argument, spread: false }],
        });
        if (!mapper) return constructed(rewrite(source.value));
        const [signature, ...overloads] = checker.getSignaturesOfType(
            mapper.value.type,
            ts.SignatureKind.Call,
        );
        if (!signature || overloads.length > 0 || signature.typeParameters)
            return undefined;
        const number = checker.getNumberType();
        return fill(
            at,
            (list) =>
                constructed({
                    node: source.value.node,
                    type: number,
                    kind: "property",
                    object: list,
                    name: "length",
                    optional: false,
                }),
            // The values are read before the mapper runs, which may change them.
            quiet(mapper.value)
                ? source.value
                : {
                      node: source.value.node,
                      type,
                      kind: "call",
                      callee: {
                          kind: "intrinsic",
                          name: `${className}.prototype.slice`,
                          receiver: source.value,
                          optional: false,
                      },
                      arguments: [],
                      optional: false,
                  },
            element,
            (filled, each, index, called) => ({
                node: at.node,
                type: number,
                kind: "assign",
                target: {
                    kind: "element",
                    object: filled,
                    index: index(),
                },
                value: {
                    node: mapper.value.node,
                    type: number,
                    kind: "call",
                    callee: { kind: "value", value: called },
                    arguments: mapped(signature, each, index),
                    optional: false,
                },
            }),
            [mapper.value],
        );
    };
    const replace = (at: IrExpression): IrExpression | undefined => {
        if (
            at.kind === "new-intrinsic" &&
            at.name === "Map" &&
            at.arguments.length === 1 &&
            !at.arguments[0]!.spread
        ) {
            const given = at.arguments[0]!.value;
            // A literal's pairs are stored one by one.
            if (unview(given).kind === "array") return undefined;
            const entries = iteratedEntries(checker, given);
            return (
                entries &&
                loop(
                    at,
                    { ...at, arguments: [] },
                    entries,
                    (map, key, value) => ({
                        node: at.node,
                        type: at.type,
                        kind: "call",
                        callee: {
                            kind: "intrinsic",
                            name: "Map.prototype.set",
                            receiver: map,
                            optional: false,
                        },
                        arguments: [
                            { value: key, spread: false },
                            { value, spread: false },
                        ],
                        optional: false,
                    }),
                )
            );
        }
        const made = flatten(at) ?? typedFrom(at);
        if (made) return made;
        if (
            at.kind === "call" &&
            at.callee.kind === "intrinsic" &&
            at.callee.name === "Object.fromEntries" &&
            at.arguments.length === 1 &&
            !at.arguments[0]!.spread
        ) {
            const entries = iteratedEntries(checker, at.arguments[0]!.value);
            const keys = entries && presentMembers(entries.parts[0]!);
            if (
                !keys?.every(
                    ({ flags }) => (flags & ts.TypeFlags.StringLike) !== 0,
                )
            )
                return undefined;
            return loop(
                at,
                {
                    node: at.node,
                    type: at.type,
                    kind: "object",
                    layout: addLiteralLayout(program.layouts, at.node, []),
                    fields: [],
                },
                entries!,
                (dictionary, key, value) => ({
                    node: at.node,
                    type: value.type,
                    kind: "assign",
                    target: {
                        node: at.node,
                        type: value.type,
                        kind: "element",
                        object: dictionary,
                        index: key,
                        optional: false,
                    },
                    value,
                }),
            );
        }
        const [only, ...others] =
            at.kind === "array"
                ? at.elements
                : at.kind === "call" &&
                    at.callee.kind === "intrinsic" &&
                    at.callee.name === "Array.from"
                  ? at.arguments
                  : [];
        if (!only || others.length > 0 || only.spread !== (at.kind === "array"))
            return undefined;
        const entries = iteratedEntries(checker, only.value);
        if (!entries?.map) return undefined;
        return loop(
            at,
            { node: at.node, type: at.type, kind: "array", elements: [] },
            entries,
            (array, key, value) =>
                push(
                    only.value.node,
                    array,
                    {
                        node: ts.isCallExpression(at.node)
                            ? at.node.expression
                            : only.value.node.parent,
                        type: entries.entry,
                        kind: "array",
                        elements: [
                            { value: key, spread: false },
                            { value, spread: false },
                        ],
                        made: entries.entry,
                    },
                    false,
                ),
        );
    };
    /**
     * `for (const pair of list.entries())`, as the loop over the list that
     * counts its values, each run's pair made of the two, or none where the
     * loop only reads its parts.
     */
    const countEntries = (fn: IrFunction, block: IrBlock): void => {
        const statements = block.statements.flatMap(
            (statement): readonly IrStatement[] => {
                for (const inner of nestedBlocks(statement))
                    countEntries(fn, inner);
                if (statement.kind !== "for-of" || statement.await)
                    return [statement];
                const read = unview(statement.iterable);
                if (
                    read.kind !== "call" ||
                    read.optional ||
                    read.callee.kind !== "intrinsic" ||
                    read.callee.name !== "Array.prototype.entries" ||
                    read.callee.optional ||
                    !read.callee.receiver
                )
                    return [statement];
                const { node } = read;
                const list = read.callee.receiver;
                const element = arrayElementType(checker, list.type);
                if (!element) return [statement];
                const number = checker.getNumberType();
                const index = created.local(fn, "index", number, true);
                const each = created.local(fn, "each", element);
                const next: IrExpression = {
                    node,
                    type: number,
                    kind: "update",
                    target: { kind: "local", local: index },
                    operator: "++",
                    prefix: false,
                };
                const pairs = (partLoops ??= pairLoops(program)).get(
                    statement.local,
                );
                let body: readonly IrStatement[];
                if (pairs) {
                    const position = created.local(fn, "position", number);
                    const kept: IrBlock = {
                        statements: statement.body.statements.filter(
                            (each) =>
                                each.kind !== "declare" ||
                                !pairs.has(each.local),
                        ),
                    };
                    rewriter((value) => {
                        const part = pairPart(value, pairs);
                        return part === undefined
                            ? undefined
                            : {
                                  ...readLocal(
                                      value.node,
                                      part === 0 ? position : each,
                                  ),
                                  type: value.type,
                              };
                    }).block(kept);
                    body = [
                        { kind: "declare", local: position, initializer: next },
                        ...kept.statements,
                    ];
                } else
                    body = [
                        {
                            kind: "declare",
                            local: statement.local,
                            initializer: {
                                node,
                                type: statement.local.type,
                                kind: "array",
                                elements: [
                                    { value: next, spread: false },
                                    {
                                        value: readLocal(node, each),
                                        spread: false,
                                    },
                                ],
                                made: statement.local.type,
                            },
                        },
                        ...statement.body.statements,
                    ];
                return [
                    {
                        kind: "declare",
                        local: index,
                        initializer: {
                            node,
                            type: number,
                            kind: "constant",
                            value: 0,
                        },
                    },
                    {
                        ...statement,
                        local: each,
                        iterable: list,
                        body: { statements: [...body] },
                    },
                ];
            },
        );
        block.statements.splice(0, Infinity, ...statements);
    };
    const { expression: rewrite, rewriteOf } = rewriter(replace);
    for (const fn of program.functions) {
        rewriteOf(fn);
        countEntries(fn, fn.body);
    }
    created.add();
}
