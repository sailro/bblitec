import { splitUiCssList as splitUiSelectorList } from "./ui-css-syntax.js";
export { splitUiCssList as splitUiSelectorList } from "./ui-css-syntax.js";

/** Compound selector chains admitted by the retained CSS projection. The same
 * parsed terms drive native matching, serialization and conservative proofs. */
const UI_SELECTOR_STATES = {
    hover: "Hover",
    active: "Active",
    focus: "Focus",
    "focus-visible": "FocusVisible",
    "focus-within": "FocusWithin",
    disabled: "Disabled",
    checked: "Checked",
} as const;
const UI_SELECTOR_TESTS = {
    tag: "Tag",
    id: "Id",
    class: "Class",
    attribute: "Attribute",
    equals: "Equals",
    ...UI_SELECTOR_STATES,
    "nth-child": "NthChild",
    "nth-last-child": "NthLastChild",
    "nth-of-type": "NthOfType",
    "nth-last-of-type": "NthLastOfType",
    "only-child": "OnlyChild",
    "only-of-type": "OnlyOfType",
    empty: "Empty",
    root: "Root",
    // The element a query runs on; in a stylesheet, the root.
    scope: "Scope",
    not: "Not",
    is: "Is",
    where: "Where",
    has: "Has",
} as const;
type UiSelectorTestKind = keyof typeof UI_SELECTOR_TESTS;
interface UiSelectorTest {
    kind: UiSelectorTestKind;
    name: string;
    value: string;
    /** The quote delimiting an attribute value, when parsing asked for it. */
    quote?: '"' | "'";
    alternatives?: UiSelectorStep[][];
    a?: number;
    b?: number;
}
const UI_SELECTOR_RELATIONS = {
    self: "Self",
    descendant: "Descendant",
    child: "Child",
    next: "Next",
    following: "Following",
} as const;
export interface UiSelectorStep {
    relation: keyof typeof UI_SELECTOR_RELATIONS;
    tests: UiSelectorTest[];
}

export function parseUiSelectorSequence(
    source: string,
    options: { preserveNames?: boolean; quotes?: boolean } = {},
    depth = 0,
): UiSelectorStep[] | undefined {
    if (depth > 64) return undefined;
    const steps: UiSelectorStep[] = [];
    let rest = source.trim();
    let relation: UiSelectorStep["relation"] = "self";
    while (rest) {
        const tests: UiSelectorTest[] = [];
        const tag = /^(\*|[A-Za-z][A-Za-z0-9-]*)/.exec(rest);
        if (tag) {
            if (tag[1]!.toLowerCase().startsWith("bbl-")) return undefined;
            if (tag[1] !== "*")
                tests.push({
                    kind: "tag",
                    name: options.preserveNames
                        ? tag[1]!
                        : tag[1]!.toLowerCase(),
                    value: "",
                });
            rest = rest.slice(tag[0].length);
        }
        while (rest && !/^[\s>+~]/.test(rest)) {
            const simple = /^([.#])([A-Za-z_][A-Za-z0-9_-]*)/.exec(rest);
            const attribute =
                /^\[\s*([A-Za-z_][A-Za-z0-9_-]*)\s*(?:=\s*(?:"([^"\\]*)"|'([^'\\]*)'|([A-Za-z0-9_-]+))\s*)?\]/.exec(
                    rest,
                );
            const state = /^:([a-z][a-z-]*)/.exec(rest);
            if (simple) {
                if (
                    simple[1] === "#" &&
                    tests.some((test) => test.kind === "id")
                )
                    return undefined;
                tests.push({
                    kind: simple[1] === "." ? "class" : "id",
                    name: simple[2]!,
                    value: "",
                });
                rest = rest.slice(simple[0].length);
            } else if (attribute) {
                const value = attribute[2] ?? attribute[3] ?? attribute[4];
                if (value !== undefined && /[\r\n\f\t\0]/.test(value))
                    return undefined;
                const quote =
                    attribute[2] !== undefined
                        ? '"'
                        : attribute[3] !== undefined
                          ? "'"
                          : undefined;
                tests.push({
                    kind: value === undefined ? "attribute" : "equals",
                    name: options.preserveNames
                        ? attribute[1]!
                        : attribute[1]!.toLowerCase(),
                    value: value ?? "",
                    ...(options.quotes && quote ? { quote } : {}),
                });
                rest = rest.slice(attribute[0].length);
            } else if (state) {
                const name = state[1]!;
                rest = rest.slice(state[0].length);
                if (isUiSelectorState(name)) {
                    if (tests.some((test) => test.kind === name))
                        return undefined;
                    tests.push({ kind: name, name: "", value: "" });
                } else if (
                    name === "empty" ||
                    name === "root" ||
                    name === "scope" ||
                    name === "only-child" ||
                    name === "only-of-type"
                ) {
                    tests.push({ kind: name, name: "", value: "" });
                } else if (
                    name === "first-child" ||
                    name === "last-child" ||
                    name === "first-of-type" ||
                    name === "last-of-type"
                ) {
                    const kind =
                        name === "first-child"
                            ? "nth-child"
                            : name === "last-child"
                              ? "nth-last-child"
                              : name === "first-of-type"
                                ? "nth-of-type"
                                : "nth-last-of-type";
                    tests.push({ kind, name: "", value: "", a: 0, b: 1 });
                } else if (isUiSelectorList(name) || isUiNthSelector(name)) {
                    const parameter = uiSelectorFunction(rest);
                    if (!parameter) return undefined;
                    rest = parameter.rest;
                    if (isUiSelectorList(name)) {
                        const alternatives: UiSelectorStep[][] = [];
                        for (const part of splitUiSelectorList(
                            parameter.body,
                        )) {
                            const relative = name === "has";
                            const leadingCombinator =
                                relative && /^[>+~]/.test(part);
                            const sequence = parseUiSelectorSequence(
                                leadingCombinator ? `* ${part}` : part,
                                options,
                                depth + 1,
                            );
                            if (!sequence) return undefined;
                            if (relative) {
                                if (
                                    [...uiSelectorSequenceTests(sequence)].some(
                                        (test) => test.kind === "has",
                                    )
                                )
                                    return undefined;
                                if (leadingCombinator) sequence.shift();
                                else sequence[0]!.relation = "descendant";
                            }
                            alternatives.push(sequence);
                        }
                        tests.push({
                            kind: name,
                            name: "",
                            value: "",
                            alternatives,
                        });
                    } else {
                        const formula = uiNthFormula(parameter.body);
                        if (!formula) return undefined;
                        tests.push({
                            kind: name,
                            name: "",
                            value: "",
                            ...formula,
                        });
                    }
                } else return undefined;
            } else return undefined;
        }
        if (!tag && !tests.length) return undefined;
        steps.push({ relation, tests });
        const whitespace = /^\s+/.exec(rest);
        if (whitespace) rest = rest.slice(whitespace[0].length);
        if (!rest) break;
        const combinator = rest[0];
        if (combinator === ">" || combinator === "+" || combinator === "~") {
            relation =
                combinator === ">"
                    ? "child"
                    : combinator === "+"
                      ? "next"
                      : "following";
            rest = rest.slice(1).trimStart();
            if (!rest) return undefined;
        } else if (whitespace) relation = "descendant";
        else return undefined;
    }
    return steps.length ? steps : undefined;
}

/** One quoted attribute value of a selector template, in source order. */
export interface UiSelectorTemplateValue {
    /** The value as parsed, its runtime texts marked. */
    marked: string;
    quote: '"' | "'";
    /** Static text, or the index of a runtime text. */
    parts: Array<string | number>;
}

/** Private-use marks around a runtime text's index; admitted selectors never spell them. */
const UI_SELECTOR_MARK = /(\d+)/g;

/**
 * A selector list with runtime texts between static `texts`, parsed by the
 * same grammar as a literal selector with each runtime text marked. Each
 * runtime text must lie inside one quoted attribute value, where its
 * characters can be checked at runtime without changing the parse. A
 * string is the refusal.
 */
export function parseUiSelectorTemplate(
    texts: readonly string[],
):
    | { sequences: UiSelectorStep[][]; values: UiSelectorTemplateValue[] }
    | string {
    if (texts.some((text) => /[]/.test(text)))
        return "its static text holds private-use characters U+E000/U+E001";
    const join = (hole: (index: number) => string): string =>
        texts.reduce((source, text, index) =>
            index === 0 ? text : source + hole(index - 1) + text,
        );
    const parse = (source: string): UiSelectorStep[][] | undefined => {
        const sequences = splitUiSelectorList(source).map((part) =>
            parseUiSelectorSequence(part, {
                preserveNames: true,
                quotes: true,
            }),
        );
        return sequences.length &&
            sequences.every((sequence) => sequence !== undefined)
            ? sequences
            : undefined;
    };
    const sequences = parse(join((index) => `${index}`));
    if (!sequences)
        return parse(join(() => "x"))
            ? "runtime text is admitted only inside a quoted attribute value"
            : "it is not admitted by the retained selector grammar";
    const values: UiSelectorTemplateValue[] = [];
    for (const sequence of sequences)
        for (const test of uiSelectorSequenceTests(sequence)) {
            if (/[]/.test(test.name))
                return "runtime text is admitted only inside a quoted attribute value";
            if (!/[]/.test(test.value)) continue;
            if (test.kind !== "equals" || !test.quote)
                return "runtime text is admitted only inside a quoted attribute value";
            values.push({
                marked: test.value,
                quote: test.quote,
                parts: test.value
                    .split(UI_SELECTOR_MARK)
                    .map((part, index) => (index % 2 ? Number(part) : part))
                    .filter((part) => part !== ""),
            });
        }
    return { sequences, values };
}

/** The id a selector names when it is one ID selector (`"#id"`). */
export function uiSelectorId(selector: string): string | undefined {
    const steps = parseUiSelectorSequence(selector);
    const tests = steps?.length === 1 ? steps[0]!.tests : [];
    return tests.length === 1 && tests[0]!.kind === "id"
        ? tests[0]!.name
        : undefined;
}

/**
 * The id `document[method](text)` finds one element by: `getElementById`'s
 * text, or a `querySelector` of one ID selector, which finds the same element.
 */
export function documentLookupId(
    method: string,
    text: string,
): string | undefined {
    if (method === "getElementById") return text;
    return method === "querySelector" ? uiSelectorId(text) : undefined;
}

export function isUiSelectorState(
    value: string,
): value is keyof typeof UI_SELECTOR_STATES {
    return Object.hasOwn(UI_SELECTOR_STATES, value);
}

function isUiSelectorList(
    value: string,
): value is "not" | "is" | "where" | "has" {
    return (
        value === "not" ||
        value === "is" ||
        value === "where" ||
        value === "has"
    );
}

function isUiNthSelector(
    value: string,
): value is
    "nth-child" | "nth-last-child" | "nth-of-type" | "nth-last-of-type" {
    return (
        value === "nth-child" ||
        value === "nth-last-child" ||
        value === "nth-of-type" ||
        value === "nth-last-of-type"
    );
}

function uiSelectorFunction(
    source: string,
): { body: string; rest: string } | undefined {
    if (!source.startsWith("(")) return undefined;
    let depth = 0,
        quote = "";
    for (let index = 0; index < source.length; index++) {
        const token = source[index]!;
        if (token === "\\") {
            index++;
            continue;
        }
        if (quote) {
            if (token === quote) quote = "";
        } else if (token === '"' || token === "'") quote = token;
        else if (token === "(") depth++;
        else if (token === ")" && --depth === 0)
            return {
                body: source.slice(1, index),
                rest: source.slice(index + 1),
            };
    }
    return undefined;
}

function uiNthFormula(source: string): { a: number; b: number } | undefined {
    const value = source.trim().toLowerCase();
    if (value === "even" || value === "odd")
        return { a: 2, b: Number(value === "odd") };
    const match = /^([+-]?(?:\d+)?)n(?:\s*([+-])\s*(\d+))?$/.exec(value);
    const a = match
        ? match[1] === "" || match[1] === "+"
            ? 1
            : match[1] === "-"
              ? -1
              : Number(match[1])
        : 0;
    const b = match
        ? Number(match[3] ?? 0) * (match[2] === "-" ? -1 : 1)
        : /^[+-]?\d+$/.test(value)
          ? Number(value)
          : NaN;
    return Number.isInteger(a) &&
        Number.isInteger(b) &&
        Math.abs(a) <= 0x7fffffff &&
        Math.abs(b) <= 0x7fffffff
        ? { a, b }
        : undefined;
}

export function uiSelectorSequenceCss(
    steps: readonly UiSelectorStep[],
): string {
    return steps
        .map((step) => {
            const prefix = {
                self: "",
                descendant: " ",
                child: " > ",
                next: " + ",
                following: " ~ ",
            }[step.relation];
            const compound = step.tests
                .map((test) => {
                    switch (test.kind) {
                        case "tag":
                            return test.name;
                        case "id":
                            return `#${test.name}`;
                        case "class":
                            return `.${test.name}`;
                        case "attribute":
                            return `[${test.name}]`;
                        case "equals":
                            return `[${test.name}=${test.value.includes('"') ? `'${test.value}'` : `"${test.value}"`}]`;
                        case "not":
                        case "is":
                        case "where":
                        case "has":
                            return `:${test.kind}(${test.alternatives!.map((sequence) => uiSelectorSequenceCss(sequence).trim()).join(", ")})`;
                        case "nth-child":
                        case "nth-last-child":
                        case "nth-of-type":
                        case "nth-last-of-type":
                            return `:${test.kind}(${test.a === 0 ? test.b : `${test.a}n${test.b! < 0 ? test.b : `+${test.b}`}`})`;
                        // A stylesheet has no scoping element: `:scope` is the root.
                        case "scope":
                            return ":root";
                        default:
                            return `:${test.kind}`;
                    }
                })
                .join("");
            return prefix + (compound || "*");
        })
        .join("");
}

export function* uiSelectorSequenceTests(
    steps: readonly UiSelectorStep[],
): Generator<UiSelectorTest> {
    for (const step of steps)
        for (const test of step.tests) {
            yield test;
            for (const alternative of test.alternatives ?? [])
                yield* uiSelectorSequenceTests(alternative);
        }
}

/** Attribute/state conditions and relationships are not unconditional static facts. */
export function uiSelectorSequenceIsConditional(
    steps: readonly UiSelectorStep[],
): boolean {
    return (
        steps.length > 1 ||
        steps.some((step) =>
            step.tests.some(
                (test) => !["tag", "id", "class"].includes(test.kind),
            ),
        )
    );
}

/**
 * A selector sequence as C++. A nested selector list (`:not`, `:is`,
 * `:has`) is its own statement: MSVC's front end is exponential in the
 * nesting depth of one initializer. `capturing` lets those statements read
 * the enclosing function's locals, which `quote` may name.
 */
export function uiSelectorSequenceCpp(
    steps: readonly UiSelectorStep[],
    quote: (value: string) => string,
    capturing = false,
): string {
    const locals: string[] = [];
    const sequence = (steps: readonly UiSelectorStep[]): string =>
        `{${steps
            .map(
                (step) =>
                    `{bbl::UiSelectorRelation::${UI_SELECTOR_RELATIONS[step.relation]}, {${step.tests
                        .map(
                            (test) =>
                                `{bbl::UiSelectorTestKind::${UI_SELECTOR_TESTS[test.kind]}, ${quote(test.name)}, ${quote(test.value)}` +
                                `${test.alternatives || test.a !== undefined ? `, {${(test.alternatives ?? []).map(hoisted).join(", ")}}, ${test.a ?? 0}, ${test.b ?? 0}` : ""}}`,
                        )
                        .join(", ")}}}`,
            )
            .join(", ")}}`;
    const hoisted = (alternative: readonly UiSelectorStep[]): string => {
        const cpp = sequence(alternative);
        const name = `selector_${locals.length}`;
        locals.push(`std::vector<bbl::UiSelectorStep> ${name} = ${cpp};`);
        return `std::move(${name})`;
    };
    const top = sequence(steps);
    return locals.length
        ? `[${capturing ? "&" : ""}] { ${locals.join(" ")} return std::vector<bbl::UiSelectorStep>${top}; }()`
        : top;
}

/**
 * A retained query's literal selector list, each selector parsed as
 * queries parse them (names preserved), or why it is not lowered.
 */
export function uiQuerySelectorList(
    source: string,
): UiSelectorStep[][] | { readonly refusal: string } {
    const sequences: UiSelectorStep[][] = [];
    for (const part of splitUiSelectorList(source)) {
        const sequence = parseUiSelectorSequence(part, { preserveNames: true });
        if (!sequence)
            return {
                refusal: `Retained DOM query selector '${part}' is not lowered.`,
            };
        sequences.push(sequence);
    }
    return sequences.length
        ? sequences
        : { refusal: "Retained DOM query requires a selector." };
}

/** A selector list as the C++ a query takes (`std::vector<std::vector<UiSelectorStep>>`). */
export function uiSelectorListCpp(
    sequences: readonly (readonly UiSelectorStep[])[],
    quote: (value: string) => string,
    capturing = false,
): string {
    return `{${sequences.map((sequence) => uiSelectorSequenceCpp(sequence, quote, capturing)).join(", ")}}`;
}
