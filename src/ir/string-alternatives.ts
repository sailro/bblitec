/**
 * The strings an expression may evaluate to, where generation knows them
 * all: what a store lowered at generation (an `innerHTML`'s markup, a
 * style's `cssText`) lowers, one lowering per alternative chosen at run
 * time.
 */
import {
    generationValue,
    literalOf,
    localInitializer,
    passedArguments,
    regExpOf,
    unchangedLocal,
    unview,
    unwrittenField,
    UNKNOWN_AT_GENERATION,
    type GenerationValue,
} from "./engine.js";
import { knownMethodCall } from "./fold.js";
import type { IrExpression, IrFunction, IrLocal, IrProgram } from "./model.js";
import { CompileError } from "../compiler/compile-error.js";
import { walker, walkFunction } from "./walk.js";

/** The array methods that read a list and leave it as it is. */
const READING_ARRAY_METHODS: ReadonlySet<string> = new Set([
    "Array.prototype.join",
    "Array.prototype.map",
    "Array.prototype.forEach",
]);

/** The most alternatives one store lowers. */
export const STRING_ALTERNATIVE_LIMIT = 32;

/**
 * A program's string alternatives: for an expression, every string it may
 * evaluate to, at most `STRING_ALTERNATIVE_LIMIT`; undefined where one
 * is not a string generation knows. A local may hold any value written to
 * it (its initializer, its whole stores, what each call site passes a
 * parameter): the set is never smaller than what a run evaluates.
 */
export function stringAlternatives(
    program: IrProgram,
    /** What a closed builder's call returns at generation, over `values` where given (`closedCallValue`). */
    closed?: (
        expression: IrExpression,
        values?: readonly GenerationValue[],
    ) => unknown,
    limit: number = STRING_ALTERNATIVE_LIMIT,
): (expression: IrExpression) => readonly string[] | undefined {
    const union = (sets: readonly (readonly string[] | undefined)[]) =>
        boundedUnion(sets, limit);
    const combinations = (lists: readonly (readonly GenerationValue[])[]) =>
        boundedCombinations(lists, limit);
    const product = (sets: readonly (readonly string[] | undefined)[]) =>
        boundedProduct(sets, limit);
    /** A closed builder's result, where its run is possible; undefined otherwise. */
    const built = (
        expression: IrExpression,
        values?: readonly GenerationValue[],
    ): unknown => {
        if (!closed) return undefined;
        try {
            const value = closed(expression, values);
            return value === UNKNOWN_AT_GENERATION ? undefined : value;
        } catch (error) {
            // A builder generation cannot run is one it does not know.
            if (error instanceof CompileError) return undefined;
            throw error;
        }
    };
    // Each local's writes; undefined for one written another way, or
    // declared with no value.
    const writes = new Map<IrLocal, IrExpression[] | undefined>();
    const parameters = new Set(
        program.functions.flatMap((fn) =>
            fn.parameters.map((parameter) => parameter.local),
        ),
    );
    const loops = new Map<IrLocal, IrExpression>();
    const write = (local: IrLocal, value: IrExpression | undefined): void => {
        const known = writes.has(local) ? writes.get(local) : [];
        writes.set(local, value && known ? [...known, value] : undefined);
    };
    for (const fn of program.functions)
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                write(parameter.local, parameter.initializer);
    // The array a callback's element parameter walks
    // (`list.map((each) => ...)`), by the parameter.
    const callbackLists = new Map<IrLocal, IrExpression>();
    // A set's added values (`set.add(value)`), and its reads otherwise
    // than as an add's receiver or a spread array element.
    const setAdds = new Map<IrLocal, IrExpression[]>();
    const setReads = new Map<IrLocal, number>();
    const setUses = new Set<IrExpression>();
    // A local's reads that leave the array it holds as it is: an element
    // read, its `length`, a `join`, `map` or `forEach` of it.
    const listReads = new Map<IrLocal, number>();
    const readsList = (holder: IrExpression | undefined): void => {
        const read = holder && unview(holder);
        if (read?.kind === "local")
            listReads.set(read.local, (listReads.get(read.local) ?? 0) + 1);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "element") readsList(expression.object);
                if (
                    expression.kind === "property" &&
                    expression.name === "length"
                )
                    readsList(expression.object);
                if (
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic" &&
                    READING_ARRAY_METHODS.has(expression.callee.name)
                )
                    readsList(expression.callee.receiver);
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "local"
                )
                    write(
                        expression.target.local,
                        expression.operator === undefined
                            ? expression.value
                            : undefined,
                    );
                if (expression.kind === "local")
                    setReads.set(
                        expression.local,
                        (setReads.get(expression.local) ?? 0) + 1,
                    );
                if (
                    expression.kind !== "call" ||
                    expression.callee.kind !== "intrinsic" ||
                    !expression.callee.receiver
                ) {
                    if (expression.kind === "array")
                        for (const element of expression.elements) {
                            const spread = unview(element.value);
                            if (element.spread && spread.kind === "local")
                                setUses.add(spread);
                        }
                    return;
                }
                const receiver = unview(expression.callee.receiver);
                const [first] = expression.arguments;
                if (
                    expression.callee.name === "Set.prototype.add" &&
                    receiver.kind === "local" &&
                    first &&
                    !first.spread
                ) {
                    setUses.add(receiver);
                    setAdds.set(receiver.local, [
                        ...(setAdds.get(receiver.local) ?? []),
                        first.value,
                    ]);
                }
                const callback = first && !first.spread && unview(first.value);
                const [element] =
                    callback && callback.kind === "closure"
                        ? callback.function.parameters
                        : [];
                if (
                    (expression.callee.name === "Array.prototype.map" ||
                        expression.callee.name === "Array.prototype.forEach") &&
                    element &&
                    !element.rest &&
                    !element.local.reassigned
                )
                    callbackLists.set(element.local, receiver);
            },
            (statement) => {
                if (statement.kind === "declare")
                    write(statement.local, statement.initializer);
                if (statement.kind === "for-of" && !statement.await)
                    loops.set(statement.local, statement.iterable);
            },
        );
    /**
     * The elements a `for...of`'s local takes, each in turn, where it
     * walks a read-only array literal (`literalOf`) holding no spread.
     */
    const loopElements = (
        local: IrLocal,
    ): readonly IrExpression[] | undefined => {
        const iterable = loops.get(local);
        const list =
            !local.reassigned && iterable ? literalOf(iterable) : undefined;
        return list?.kind === "array" &&
            !list.elements.some((element) => element.spread)
            ? list.elements.map((element) => element.value)
            : undefined;
    };
    /**
     * The strings a set holds: one never reassigned, made empty, every read
     * of it an add of a value or a spread array element.
     */
    const setStrings = (
        set: IrLocal,
        bound: ReadonlyMap<IrLocal, readonly string[]>,
    ): readonly string[] | undefined => {
        const [made, ...others] = writes.get(set) ?? [];
        const empty = made && unview(made);
        const uses = [...setUses].filter(
            (use) => use.kind === "local" && use.local === set,
        ).length;
        if (
            set.reassigned ||
            others.length > 0 ||
            empty?.kind !== "new-intrinsic" ||
            empty.name !== "Set" ||
            empty.arguments.length > 0 ||
            uses !== setReads.get(set)
        )
            return undefined;
        return union(
            (setAdds.get(set) ?? []).map((value) => strings(value, bound)),
        );
    };
    /**
     * What a local holds from its start, where every read of it leaves the
     * list it holds as it is (`listReads`) and nothing else writes it.
     */
    const heldList = (local: IrLocal): IrExpression | undefined => {
        const [made, ...others] = writes.get(local) ?? [];
        return !local.reassigned &&
            made &&
            others.length === 0 &&
            listReads.get(local) === setReads.get(local)
            ? made
            : undefined;
    };
    /**
     * The strings an array literal's elements may be, a spread set's each;
     * a record field's list, each record's; or the list of strings a closed
     * builder returns (`built`).
     */
    const listStrings = (
        list: IrExpression,
        bound: ReadonlyMap<IrLocal, readonly string[]>,
    ): readonly string[] | undefined => {
        const value = unview(list);
        if (value.kind === "property") {
            const each = records(
                value.object,
                bound,
                unwrittenField(program, value.name),
            );
            return (
                each &&
                union(
                    each.map((record) => {
                        if (record.kind !== "object") return undefined;
                        const index = record.layout.fields.findIndex(
                            (field) => field.name === value.name,
                        );
                        const field = record.fields[index];
                        return field && listStrings(field, bound);
                    }),
                )
            );
        }
        if (value.kind === "call") {
            const result = built(value);
            return Array.isArray(result) &&
                result.every((each) => typeof each === "string")
                ? union([result])
                : undefined;
        }
        // A local holding a list no read changes (`heldList`).
        const held = value.kind === "local" ? heldList(value.local) : undefined;
        if (held) return listStrings(held, bound);
        if (value.kind !== "array") return undefined;
        return union(
            value.elements.map((element) => {
                const read = unview(element.value);
                return element.spread
                    ? read.kind === "local"
                        ? setStrings(read.local, bound)
                        : undefined
                    : strings(element.value, bound);
            }),
        );
    };
    const reading = new Set<IrLocal>();
    const strings = (
        expression: IrExpression,
        bound: ReadonlyMap<IrLocal, readonly string[]>,
    ): readonly string[] | undefined => {
        const value = unview(expression);
        if (value.kind === "local") {
            const local = value.local;
            const held = bound.get(local);
            if (held) return held;
            if (reading.has(local)) return undefined;
            // A loop's local: each element of the literal it walks.
            const elements = loopElements(local);
            if (elements)
                return union(elements.map((each) => strings(each, bound)));
            // A callback's element: each the array it walks may hold.
            const list = callbackLists.get(local);
            if (list) {
                reading.add(local);
                try {
                    return listStrings(list, bound);
                } finally {
                    reading.delete(local);
                }
            }
            // A parameter some call site passes another way holds any value.
            const passed = parameters.has(local) ? passedArguments(local) : [];
            const written = writes.has(local) ? writes.get(local) : [];
            if (!passed || !written || passed.length + written.length === 0)
                return undefined;
            reading.add(local);
            try {
                return union(
                    [...passed, ...written].map((each) =>
                        strings(each, new Map()),
                    ),
                );
            } finally {
                reading.delete(local);
            }
        }
        const known = generationValue(value);
        if (typeof known === "string") return [known];
        // Correlated parameters of one function inside a template/concat:
        // evaluate per call site rather than taking their Cartesian product
        // (avoids unreachable cross-site pairs such as invalid asset URLs).
        if (
            value.kind === "template" ||
            (value.kind === "binary" && value.operator === "+")
        ) {
            const paramLists = new Map<IrLocal, readonly IrExpression[]>();
            let sharedFn: IrFunction | undefined;
            let correlated = true;
            walker((node) => {
                if (!correlated || node.kind !== "local") return;
                const local = node.local;
                if (
                    bound.has(local) ||
                    reading.has(local) ||
                    !parameters.has(local) ||
                    paramLists.has(local)
                )
                    return;
                const passed = passedArguments(local);
                const written = writes.has(local) ? writes.get(local) : [];
                if (!passed || !written || written.length > 0) return;
                if (passed.length === 0) return;
                if (sharedFn && local.function !== sharedFn) {
                    correlated = false;
                    return;
                }
                sharedFn = local.function;
                paramLists.set(local, passed);
            }).expression(value);
            if (correlated && paramLists.size >= 2) {
                const counts = [...paramLists.values()].map(
                    (list) => list.length,
                );
                const siteCount = counts[0]!;
                if (counts.every((n) => n === siteCount)) {
                    const siteResults: (readonly string[] | undefined)[] = [];
                    for (let site = 0; site < siteCount; site++) {
                        const siteBound = new Map(bound);
                        let siteOk = true;
                        for (const [param, args] of paramLists) {
                            reading.add(param);
                            const alts = strings(args[site]!, new Map());
                            reading.delete(param);
                            if (!alts) {
                                siteOk = false;
                                break;
                            }
                            siteBound.set(param, alts);
                        }
                        if (!siteOk) {
                            siteResults.push(undefined);
                            break;
                        }
                        siteResults.push(strings(value, siteBound));
                    }
                    const combined = union(siteResults);
                    if (combined) return combined;
                }
            }
        }
        switch (value.kind) {
            case "binary":
                return value.operator === "+"
                    ? product([
                          strings(value.left, bound),
                          strings(value.right, bound),
                      ])
                    : undefined;
            case "template":
                return product(
                    value.strings.flatMap((text, index) => {
                        const substitution = value.values[index];
                        return substitution
                            ? [[text], strings(substitution, bound)]
                            : [[text]];
                    }),
                );
            case "logical": {
                if (value.operator !== "??" && value.operator !== "||")
                    return undefined;
                const rawLeft = unview(value.left);
                const left =
                    rawLeft.kind === "optional-chain"
                        ? unview(rawLeft.value)
                        : rawLeft;
                const leftNonNull =
                    left.kind === "conditional" &&
                    unview(left.then).kind === "constant" &&
                    ((unview(left.then) as { kind: "constant"; value: unknown })
                        .value === undefined ||
                        (
                            unview(left.then) as {
                                kind: "constant";
                                value: unknown;
                            }
                        ).value === null)
                        ? left.otherwise
                        : left.kind === "conditional" &&
                            unview(left.otherwise).kind === "constant" &&
                            ((
                                unview(left.otherwise) as {
                                    kind: "constant";
                                    value: unknown;
                                }
                            ).value === undefined ||
                                (
                                    unview(left.otherwise) as {
                                        kind: "constant";
                                        value: unknown;
                                    }
                                ).value === null)
                          ? left.then
                          : left;
                const leftStrings = ((): readonly string[] | undefined => {
                    const direct = strings(leftNonNull, bound);
                    if (direct) return direct;
                    const read = unview(leftNonNull);
                    if (
                        read.kind === "constant" &&
                        (read.value === undefined || read.value === null)
                    )
                        return [];
                    if (read.kind === "property") {
                        const each = records(
                            read.object,
                            bound,
                            unwrittenField(program, read.name),
                        );
                        if (each) {
                            return union(
                                each.map((record) => {
                                    if (record.kind === "object") {
                                        const index =
                                            record.layout.fields.findIndex(
                                                (f) => f.name === read.name,
                                            );
                                        if (index < 0) return [];
                                        const field = record.fields[index]!;
                                        const fVal = unview(field);
                                        if (
                                            fVal.kind === "constant" &&
                                            (fVal.value === undefined ||
                                                fVal.value === null)
                                        )
                                            return [];
                                        return strings(field, bound);
                                    }
                                    return undefined;
                                }),
                            );
                        }
                    }
                    return undefined;
                })();
                return union([leftStrings, strings(value.right, bound)]);
            }
            case "conditional":
                return union([
                    strings(value.then, bound),
                    strings(value.otherwise, bound),
                ]);
            // An element of the array a local holds, every read of which
            // leaves it as it is (`listReads`): each string its literal, or
            // the callback mapping a list to it, may make.
            case "element": {
                const holder = unview(value.object);
                const made =
                    holder.kind === "local"
                        ? heldList(holder.local)
                        : undefined;
                if (!made) return undefined;
                const list = unview(made);
                if (list.kind === "array") return listStrings(list, bound);
                const callback =
                    list.kind === "call" &&
                    list.callee.kind === "intrinsic" &&
                    list.callee.name === "Array.prototype.map" &&
                    list.arguments.length === 1
                        ? unview(list.arguments[0]!.value)
                        : undefined;
                const [returned, ...rest] =
                    callback?.kind === "closure"
                        ? callback.function.body.statements
                        : [];
                return returned?.kind === "return" &&
                    returned.value &&
                    rest.length === 0
                    ? strings(returned.value, bound)
                    : undefined;
            }
            // A field of each record literal the object may be.
            case "property": {
                // A field no store writes is the literal's wherever its
                // record is read from a table nothing changes.
                const each = records(
                    value.object,
                    bound,
                    unwrittenField(program, value.name),
                );
                if (!each) {
                    const objs = closedObjects(value.object, bound);
                    if (objs) {
                        const vals = objs.map((obj) => obj[value.name]);
                        if (
                            vals.every(
                                (v): v is string => typeof v === "string",
                            )
                        )
                            return vals;
                    }
                    return undefined;
                }
                return union(
                    each.map((record) => {
                        if (record.kind === "object-members") {
                            for (
                                let i = record.members.length - 1;
                                i >= 0;
                                i--
                            ) {
                                const member = record.members[i]!;
                                if (member.kind === "field") {
                                    if (
                                        record.layout.fields[member.field]
                                            ?.name === value.name
                                    ) {
                                        return strings(member.value, bound);
                                    }
                                } else if (member.kind === "spread") {
                                    const spreadRecords = records(
                                        member.value,
                                        bound,
                                        unwrittenField(program, value.name),
                                    );
                                    if (!spreadRecords) return undefined;
                                    const fromSpread = union(
                                        spreadRecords.map((sr) => {
                                            if (sr.kind !== "object")
                                                return undefined;
                                            const idx =
                                                sr.layout.fields.findIndex(
                                                    (f) =>
                                                        f.name === value.name,
                                                );
                                            const fld = sr.fields[idx];
                                            return fld && strings(fld, bound);
                                        }),
                                    );
                                    if (fromSpread) return fromSpread;
                                } else {
                                    return undefined;
                                }
                            }
                            return undefined;
                        }
                        const index = record.layout.fields.findIndex(
                            (field) => field.name === value.name,
                        );
                        const field = record.fields[index];
                        return field && strings(field, bound);
                    }),
                );
            }
            case "call": {
                // Pure String.prototype methods (e.g. `.replace(/^\/+/, "")`,
                // `.trim()`, `.toLowerCase()`) applied across receiver alternatives.
                if (
                    value.callee.kind === "intrinsic" &&
                    value.callee.name.startsWith("String.prototype.") &&
                    value.callee.receiver &&
                    !value.arguments.some((argument) => argument.spread)
                ) {
                    const method = value.callee.name.slice(
                        "String.prototype.".length,
                    );
                    const receivers = strings(value.callee.receiver, bound);
                    if (receivers) {
                        const argValues = value.arguments.map((arg) =>
                            generationValue(arg.value),
                        );
                        const first =
                            value.arguments[0] &&
                            unview(value.arguments[0].value);
                        const pattern =
                            first?.kind === "regexp"
                                ? regExpOf(first)
                                : undefined;
                        const mapped = receivers.map((text) =>
                            knownMethodCall(text, method, argValues, pattern),
                        );
                        if (
                            mapped.every(
                                (item): item is string =>
                                    typeof item === "string",
                            )
                        )
                            return union([mapped]);
                    }
                }
                // An array literal's join (`[...].join("")`): each element's
                // strings in order, between the separator generation knows.
                if (
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Array.prototype.join" &&
                    value.callee.receiver
                ) {
                    const list = unview(value.callee.receiver);
                    const [separator, ...extra] = value.arguments;
                    const between = separator
                        ? generationValue(separator.value)
                        : ",";
                    if (
                        separator?.spread ||
                        extra.length > 0 ||
                        typeof between !== "string"
                    )
                        return undefined;
                    if (list.kind === "property") {
                        const objs = closedObjects(list.object, bound);
                        if (objs) {
                            const joined = objs.map((obj) => {
                                const arr = obj[list.name];
                                return Array.isArray(arr) &&
                                    arr.every((s) => typeof s === "string")
                                    ? arr.join(between)
                                    : undefined;
                            });
                            if (
                                joined.every(
                                    (s): s is string => typeof s === "string",
                                )
                            )
                                return joined;
                        }
                    }
                    if (
                        list.kind !== "array" ||
                        list.elements.some((element) => element.spread)
                    )
                        return undefined;
                    return product(
                        list.elements.flatMap((element, index) => [
                            ...(index > 0 ? [[between]] : []),
                            strings(element.value, bound),
                        ]),
                    );
                }
                // A closed builder's text.
                const result = built(value);
                if (typeof result === "string") return [result];
                const fns = calledFunctions(value);
                if (!fns || value.arguments.some((argument) => argument.spread))
                    return undefined;
                // Each argument's strings, or the scalar generation knows.
                const passed = value.arguments.map((argument) => {
                    const known = generationValue(argument.value);
                    return known !== UNKNOWN_AT_GENERATION &&
                        known !== undefined &&
                        typeof known !== "object"
                        ? [known]
                        : strings(argument.value, bound);
                });
                if (passed.some((each) => each === undefined)) return undefined;
                const choices =
                    passed as readonly (readonly GenerationValue[])[];
                return union(
                    fns.map((fn) => {
                        // A program function returning one expression of its
                        // parameters: that expression, each bound to its
                        // argument's strings.
                        const [statement, ...rest] = fn.body.statements;
                        if (
                            !fn.async &&
                            !fn.generator &&
                            rest.length === 0 &&
                            statement?.kind === "return" &&
                            statement.value &&
                            fn.parameters.length === choices.length &&
                            fn.parameters.every(
                                (parameter, index) =>
                                    !parameter.rest &&
                                    !parameter.initializer &&
                                    choices[index]!.every(
                                        (each) => typeof each === "string",
                                    ),
                            )
                        )
                            return strings(
                                statement.value,
                                new Map(
                                    fn.parameters.map((parameter, index) => [
                                        parameter.local,
                                        choices[index] as readonly string[],
                                    ]),
                                ),
                            );
                        // A closed builder run once for each choice of its
                        // arguments.
                        if (value.callee.kind !== "function") return undefined;
                        const runs = combinations(choices);
                        const texts = runs?.map((args) => built(value, args));
                        return texts?.every((text) => typeof text === "string")
                            ? texts
                            : undefined;
                    }),
                );
            }
            default:
                return undefined;
        }
    };
    /**
     * The program functions a call may run: its callee, a function literal
     * it calls, or each one a call site passes the parameter it calls;
     * undefined for another call.
     */
    const calledFunctions = (
        call: IrExpression & { kind: "call" },
    ): readonly IrFunction[] | undefined => {
        if (call.callee.kind === "function") return [call.callee.function];
        if (call.callee.kind !== "value") return undefined;
        // A function literal, through the parameters a call site passes one
        // on to.
        const seen = new Set<IrLocal>();
        const literals = (value: IrExpression): IrFunction[] | undefined => {
            const read = unview(value);
            if (read.kind === "closure") return [read.function];
            if (
                read.kind !== "local" ||
                read.local.reassigned ||
                seen.has(read.local)
            )
                return undefined;
            seen.add(read.local);
            const init = localInitializer(read.local);
            if (init) return literals(init);
            const each = passedArguments(read.local)?.map(literals);
            return each &&
                each.length > 0 &&
                each.every((fns) => fns !== undefined)
                ? each.flat()
                : undefined;
        };
        return literals(call.callee.value);
    };
    /**
     * The read-only record literals (`literalOf`) an expression may be: the
     * one it is, any a local is written or a call site passes a parameter,
     * or the entries of one a key reads
     * (`TABLE[key]`), those it may name, every entry where generation does
     * not know it.
     */
    const closedObjects = (
        expression: IrExpression,
        bound: ReadonlyMap<IrLocal, readonly string[]>,
    ): readonly Record<string, unknown>[] | undefined => {
        if (!closed) return undefined;
        let target = unview(expression);
        if (target.kind === "local" && !target.local.reassigned) {
            const init = localInitializer(target.local);
            if (init) target = unview(init);
        }
        if (
            target.kind !== "call" ||
            target.callee.kind !== "function" ||
            target.arguments.some((a) => a.spread)
        )
            return undefined;
        const passed = target.arguments.map((argument) => {
            const known = generationValue(argument.value);
            return known !== UNKNOWN_AT_GENERATION &&
                known !== undefined &&
                typeof known !== "object"
                ? [known]
                : strings(argument.value, bound);
        });
        if (passed.some((each) => each === undefined)) return undefined;
        const runs = combinations(
            passed as readonly (readonly GenerationValue[])[],
        );
        if (!runs || runs.length === 0) return undefined;
        const results = runs.map((args) => built(target, args));
        return results.every(
            (r): r is Record<string, unknown> =>
                typeof r === "object" && r !== null && !Array.isArray(r),
        )
            ? results
            : undefined;
    };
    const records = (
        expression: IrExpression,
        bound: ReadonlyMap<IrLocal, readonly string[]>,
        stableFields = false,
    ): readonly RecordLiteral[] | undefined => {
        const literal = literalOf(expression);
        if (literal) return literal.kind === "object" ? [literal] : undefined;
        const value = unview(expression);
        if (value.kind === "object-members") return [value];
        if (value.kind === "element") {
            const walked = literalOf(value.object);
            const idx = generationValue(value.index);
            if (
                walked?.kind === "array" &&
                !walked.elements.some((element) => element.spread) &&
                typeof idx === "number" &&
                Number.isInteger(idx) &&
                idx >= 0 &&
                idx < walked.elements.length
            ) {
                const elem = literalOf(walked.elements[idx]!.value);
                if (elem?.kind === "object") return [elem];
            }
        }
        if (
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.name === "Array.prototype.find" &&
            value.callee.receiver
        ) {
            const walked = literalOf(value.callee.receiver);
            const each =
                walked?.kind === "array" &&
                !walked.elements.some((element) => element.spread)
                    ? walked.elements.map((element) => literalOf(element.value))
                    : [];
            if (
                each.length > 0 &&
                each.every(
                    (record): record is IrExpression & { kind: "object" } =>
                        record?.kind === "object",
                )
            )
                return each;
        }
        // A loop's local: each record literal of the literal it walks.
        const elements = value.kind === "local" && loopElements(value.local);
        if (elements) {
            const each = elements
                .map((element) => literalOf(element))
                .filter(
                    (record): record is IrExpression & { kind: "object" } =>
                        record?.kind === "object",
                );
            return each.length === elements.length ? each : undefined;
        }
        if (value.kind === "local") {
            const local = value.local;
            // A callback's element: each record literal of the array
            // literal it walks.
            const list = callbackLists.get(local);
            if (list) {
                const walked = literalOf(list);
                const each =
                    walked?.kind === "array" &&
                    !walked.elements.some((element) => element.spread)
                        ? walked.elements.map((element) =>
                              literalOf(element.value),
                          )
                        : [];
                return each.length > 0 &&
                    each.every(
                        (record): record is IrExpression & { kind: "object" } =>
                            record?.kind === "object",
                    )
                    ? each
                    : undefined;
            }
            const passed = parameters.has(local) ? passedArguments(local) : [];
            const written = writes.has(local) ? writes.get(local) : [];
            if (
                !passed ||
                !written ||
                passed.length + written.length === 0 ||
                reading.has(local)
            )
                return undefined;
            reading.add(local);
            try {
                const each = [...passed, ...written].map((source) =>
                    records(source, bound, stableFields),
                );
                return each.some((set) => set === undefined)
                    ? undefined
                    : [...new Set(each.flatMap((set) => set ?? []))];
            } finally {
                reading.delete(local);
            }
        }
        if (value.kind !== "element") return undefined;
        // A table no read changes (`literalOf`), or, for a field no store
        // writes, one never reassigned whose every read leaves it as it is
        // (`unchangedLocal`): its entries are its literal's.
        const holder = unview(value.object);
        const initializer =
            stableFields &&
            holder.kind === "local" &&
            !holder.local.reassigned &&
            unchangedLocal(holder.local)
                ? localInitializer(holder.local)
                : undefined;
        const table =
            literalOf(value.object) ??
            (initializer && unview(initializer).kind === "object"
                ? (unview(initializer) as RecordLiteral)
                : undefined);
        if (table?.kind !== "object") return undefined;
        const keys = strings(value.index, bound);
        const entries = table.layout.fields.flatMap((field, index) =>
            !keys || keys.includes(field.name) ? [table.fields[index]] : [],
        );
        const each = entries.flatMap((entry) => {
            const record = entry && literalOf(entry);
            return record?.kind === "object" ? [record] : [];
        });
        return entries.length > 0 && each.length === entries.length
            ? each
            : undefined;
    };
    return (expression) => strings(expression, new Map());
}

type RecordLiteral = IrExpression &
    ({ kind: "object" } | { kind: "object-members" });

/** Every string of the sets, each once; undefined where one is unknown or past the bound. */
function boundedUnion(
    sets: readonly (readonly string[] | undefined)[],
    limit: number,
): readonly string[] | undefined {
    if (sets.some((set) => set === undefined)) return undefined;
    const all = [...new Set(sets.flatMap((set) => set ?? []))];
    return all.length <= limit ? all : undefined;
}

/** Every choice of one value of each list, in order; undefined past the bound. */
function boundedCombinations(
    lists: readonly (readonly GenerationValue[])[],
    limit: number,
): GenerationValue[][] | undefined {
    let all: GenerationValue[][] = [[]];
    for (const list of lists) {
        all = all.flatMap((head) => list.map((each) => [...head, each]));
        if (all.length > limit) return undefined;
    }
    return all;
}

/** Every concatenation of one string of each set, in order, each once; undefined past the bound. */
function boundedProduct(
    sets: readonly (readonly string[] | undefined)[],
    limit: number,
): readonly string[] | undefined {
    let all: readonly string[] = [""];
    for (const set of sets) {
        if (!set) return undefined;
        all = [
            ...new Set(all.flatMap((head) => set.map((tail) => head + tail))),
        ];
        if (all.length > limit) return undefined;
    }
    return all;
}
