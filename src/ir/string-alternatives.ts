/**
 * The strings an expression may evaluate to, where generation knows them
 * all: what a store lowered at generation (an `innerHTML`'s markup, a
 * style's `cssText`) lowers, one lowering per alternative chosen at run
 * time (the entry compiler's closed markup alternatives).
 */
import {
    generationValue,
    literalOf,
    passedArguments,
    unview,
} from "./engine.js";
import type { IrExpression, IrLocal, IrProgram } from "./model.js";
import { walkFunction } from "./walk.js";

/** The most alternatives one store lowers (the entry compiler's bound). */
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
): (expression: IrExpression) => readonly string[] | undefined {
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
        walkFunction(
            fn,
            (expression) => {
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
            case "conditional":
                return union([
                    strings(value.then, bound),
                    strings(value.otherwise, bound),
                ]);
            // A field of each record literal the object may be.
            case "property": {
                const each = records(value.object, bound);
                return (
                    each &&
                    union(
                        each.map((record) => {
                            const index = record.layout.fields.findIndex(
                                (field) => field.name === value.name,
                            );
                            const field = record.fields[index];
                            return field && strings(field, bound);
                        }),
                    )
                );
            }
            case "call": {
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
                        list.kind !== "array" ||
                        list.elements.some((element) => element.spread) ||
                        separator?.spread ||
                        extra.length > 0 ||
                        typeof between !== "string"
                    )
                        return undefined;
                    return product(
                        list.elements.flatMap((element, index) => [
                            ...(index > 0 ? [[between]] : []),
                            strings(element.value, bound),
                        ]),
                    );
                }
                // A program function returning one expression of its parameters.
                const fn =
                    value.callee.kind === "function"
                        ? value.callee.function
                        : undefined;
                const [statement, ...rest] = fn?.body.statements ?? [];
                if (
                    !fn ||
                    fn.async ||
                    fn.generator ||
                    rest.length > 0 ||
                    statement?.kind !== "return" ||
                    !statement.value ||
                    fn.parameters.some(
                        (parameter) => parameter.rest || parameter.initializer,
                    ) ||
                    value.arguments.some((argument) => argument.spread) ||
                    value.arguments.length !== fn.parameters.length
                )
                    return undefined;
                const arguments_ = new Map<IrLocal, readonly string[]>();
                for (const [index, parameter] of fn.parameters.entries()) {
                    const passed = strings(
                        value.arguments[index]!.value,
                        bound,
                    );
                    if (!passed) return undefined;
                    arguments_.set(parameter.local, passed);
                }
                return strings(statement.value, arguments_);
            }
            default:
                return undefined;
        }
    };
    /**
     * The read-only record literals (`literalOf`) an expression may be: the
     * one it is, any a local is written or a call site passes a parameter,
     * or the entries of one a key reads
     * (`TABLE[key]`), those it may name, every entry where generation does
     * not know it.
     */
    const records = (
        expression: IrExpression,
        bound: ReadonlyMap<IrLocal, readonly string[]>,
    ): readonly RecordLiteral[] | undefined => {
        const literal = literalOf(expression);
        if (literal) return literal.kind === "object" ? [literal] : undefined;
        const value = unview(expression);
        // A loop's local: each record literal of the literal it walks.
        const elements = value.kind === "local" && loopElements(value.local);
        if (elements) {
            const each = elements
                .map((element) => literalOf(element))
                .filter(
                    (record): record is RecordLiteral =>
                        record?.kind === "object",
                );
            return each.length === elements.length ? each : undefined;
        }
        if (value.kind === "local") {
            const local = value.local;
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
                    records(source, bound),
                );
                return each.some((set) => set === undefined)
                    ? undefined
                    : [...new Set(each.flatMap((set) => set ?? []))];
            } finally {
                reading.delete(local);
            }
        }
        if (value.kind !== "element") return undefined;
        const table = literalOf(value.object);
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

type RecordLiteral = IrExpression & { kind: "object" };

/** Every string of the sets, each once; undefined where one is unknown or past the bound. */
function union(
    sets: readonly (readonly string[] | undefined)[],
): readonly string[] | undefined {
    if (sets.some((set) => set === undefined)) return undefined;
    const all = [...new Set(sets.flatMap((set) => set ?? []))];
    return all.length <= STRING_ALTERNATIVE_LIMIT ? all : undefined;
}

/** Every concatenation of one string of each set, in order, each once; undefined past the bound. */
function product(
    sets: readonly (readonly string[] | undefined)[],
): readonly string[] | undefined {
    let all: readonly string[] = [""];
    for (const set of sets) {
        if (!set) return undefined;
        all = [
            ...new Set(all.flatMap((head) => set.map((tail) => head + tail))),
        ];
        if (all.length > STRING_ALTERNATIVE_LIMIT) return undefined;
    }
    return all;
}
