/**
 * C++ expressions made of statements: a lambda called where it is made. A
 * statement that gives such an expression's value to one place runs its
 * statements itself (`inPlaceStatements`), with no lambda.
 */
import { indent } from "./cpp-literals.js";

/**
 * What the lambda runs: the statements of `run`, then the value it gives, if
 * any, or the branch its `test` takes. `open`: what `run` declares may live as
 * long as the scope around, each a reference to storage that keeps its value or
 * a value whose end does nothing. `nothing`: evaluating the value does nothing;
 * `made`: it names what `run` made, which nothing else reads. `throws`: what it
 * throws, in place of a value.
 */
export type InPlace = { readonly run?: string; readonly open?: boolean } & (
    | {
          readonly value?: string;
          readonly nothing?: boolean;
          readonly made?: boolean;
      }
    | {
          readonly test: string;
          readonly then: InPlace;
          readonly otherwise: InPlace;
      }
    | { readonly throws: string }
);

/** A parameter, and the argument it takes. */
export interface InPlaceParameter {
    readonly type: string;
    readonly name: string;
    readonly argument: string;
}

export interface InPlaceLambda {
    /** The type it returns, none for the one its value has. */
    readonly type?: string | undefined;
    readonly parameters?: readonly InPlaceParameter[];
    /** A body written as statements that return is not taken apart. */
    readonly body: InPlace | string;
}

/** Each lambda `inPlaceCpp` spelled, by its C++, which says all of it. */
const spelled = new Map<string, InPlaceLambda>();

/** Whether nothing runs after `body`: each of its ends returns a value or throws. */
function leaves(body: InPlace): boolean {
    return "test" in body
        ? leaves(body.then) && leaves(body.otherwise)
        : "throws" in body || body.value !== undefined;
}

function returning(body: InPlace): string {
    const run = body.run ? `${body.run} ` : "";
    if ("throws" in body) return `${run}throw ${body.throws};`;
    if (!("test" in body))
        return body.value === undefined ? run : `${run}return ${body.value};`;
    const otherwise = returning(body.otherwise);
    return `${run}if (${body.test}) { ${returning(body.then)} } ${
        leaves(body.then) || !otherwise ? otherwise : `else { ${otherwise} }`
    }`;
}

/** `value` as a `type`, which its text may say already. */
function typed(value: string, type: string): string {
    return type === "void" || value.startsWith(`${type}(`)
        ? value
        : `${type}(${value})`;
}

/** The value of a body that runs no statement, an expression; undefined for another. */
function expression(body: InPlace, type: string): string | undefined {
    if (body.run) return undefined;
    if ("throws" in body) return `throw ${body.throws}`;
    if (!("test" in body))
        return body.value === undefined ? undefined : typed(body.value, type);
    const then = expression(body.then, type);
    const otherwise = expression(body.otherwise, type);
    return then === undefined || otherwise === undefined
        ? undefined
        : `(${body.test} ? ${then} : ${otherwise})`;
}

/** Whether a value `body` gives is a lambda called in place. */
function givesInPlace(body: InPlace): boolean {
    return "test" in body
        ? givesInPlace(body.then) || givesInPlace(body.otherwise)
        : "value" in body &&
              body.value !== undefined &&
              spelled.has(body.value);
}

/** The lambda, called; the conditional expression that gives its value where it runs no statement. */
export function inPlaceCpp(lambda: InPlaceLambda): string {
    const { type, parameters = [], body } = lambda;
    const conditional =
        type === undefined || parameters.length > 0 || typeof body === "string"
            ? undefined
            : expression(body, type);
    if (conditional !== undefined) {
        if (givesInPlace(body as InPlace)) spelled.set(conditional, lambda);
        return conditional;
    }
    const cpp = `[&](${parameters.map((each) => `${each.type} ${each.name}`).join(", ")})${type ? ` -> ${type}` : ""} { ${typeof body === "string" ? body : returning(body)} }(${parameters.map((each) => each.argument).join(", ")})`;
    spelled.set(cpp, lambda);
    return cpp;
}

/** The type `cpp`, a lambda called in place, says it returns. */
export function inPlaceType(cpp: string): string | undefined {
    return spelled.get(cpp)?.type;
}

/**
 * The statements `cpp` runs, where it is a lambda called in place, its value
 * given to `place` (no statement where that is empty): a block, which
 * orders, scopes and ends what it runs as the lambda does. Undefined for
 * another expression. `returns`: `place` returns the value, as the lambda
 * does, so a body written as statements that return is such a block too.
 */
export function inPlaceStatements(
    cpp: string,
    place: (
        value: string,
        given: { readonly nothing?: boolean; readonly made?: boolean },
    ) => string,
    returns = false,
): string[] | undefined {
    const lambda = spelled.get(cpp);
    if (!lambda) return undefined;
    const { type, parameters = [], body } = lambda;
    // An argument naming what a parameter hides, declared, would name itself.
    if (
        parameters.some(({ name }) =>
            parameters.some(({ argument }) =>
                new RegExp(`\\b${name}\\b`).test(argument),
            ),
        )
    )
        return undefined;
    const lines = (each: InPlace): string[] => {
        const run = each.run ? [each.run] : [];
        if ("throws" in each) return [...run, `throw ${each.throws};`];
        if (!("test" in each)) {
            if (each.value === undefined)
                return returns ? [...run, "return;"] : run;
            // A lambda that gives another's value runs it.
            const nested =
                inPlaceType(each.value) === type
                    ? inPlaceStatements(each.value, place, returns)
                    : undefined;
            const placed = place(each.value, each);
            return [...run, ...(nested ?? (placed ? [placed] : []))];
        }
        const then = lines(each.then);
        const otherwise = lines(each.otherwise);
        const [test, first, second] =
            then.length > 0
                ? [each.test, then, otherwise]
                : [`!(${each.test})`, otherwise, []];
        return [
            ...run,
            `if (${test}) {`,
            ...indent(first),
            ...(second.length > 0 ? ["} else {", ...indent(second)] : []),
            "}",
        ];
    };
    if (typeof body === "string" && !returns) return undefined;
    return [
        "{",
        ...indent([
            ...parameters.map(
                (each) => `${each.type} ${each.name} = ${each.argument};`,
            ),
            ...(typeof body === "string" ? [body] : lines(body)),
        ]),
        "}",
    ];
}

/**
 * What declares the value of `cpp`, a lambda called in place, in the scope it
 * stands in: the statements before the declaration, its value and its type.
 * Undefined for another expression, or statements whose declarations must end
 * with it.
 */
export function inPlaceDeclaration(
    cpp: string,
):
    | { readonly run: string; readonly value: string; readonly type: string }
    | undefined {
    const lambda = spelled.get(cpp);
    if (!lambda?.type || lambda.parameters?.length) return undefined;
    const { type, body } = lambda;
    if (typeof body === "string" || (body.run && !body.open)) return undefined;
    const { run = "", ...rest } = body;
    const nested =
        "value" in rest && rest.value !== undefined
            ? inPlaceDeclaration(rest.value)
            : undefined;
    if (nested?.type === type)
        return { ...nested, run: `${run} ${nested.run}`.trim() };
    const value =
        "value" in rest && rest.value !== undefined
            ? rest.value
            : expression(rest, type);
    return value === undefined ? undefined : { run, value, type };
}

/**
 * Whether `cpp` names storage: a variable, a field through references or
 * present optionals, or a binding's checked read. Reading it again gives the
 * same value while nothing is written, and costs loads.
 */
export function namesStorage(cpp: string): boolean {
    return /^(?:\(\*)*\w+(?:\)|(?:->|\.)(?:ref\("[^"]*"\)|\w+\b(?!\()))*$/.test(
        cpp,
    );
}

/** `cpp` with `value` wherever it names the variable `name`: not in a string or a character. */
export function renamed(cpp: string, name: string, value: string): string {
    return cpp.replace(
        new RegExp(
            `R"([^(]*)\\([^]*?\\)\\1"|"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)'|\\b${name}\\b`,
            "g",
        ),
        (found) => (found === name ? value : found),
    );
}

/**
 * `read` of a value it names more than once, writing nothing: of its storage
 * where `argument` names some, else of `name`, a parameter that takes it, of
 * a `type` where `read` names a member template of it.
 */
export function readOften(
    argument: string,
    name: string,
    read: (value: string) => string,
    type = "const auto&",
): string {
    return namesStorage(argument)
        ? `(${read(argument)})`
        : inPlaceCpp({
              parameters: [{ type, name, argument }],
              body: { value: read(name) },
          });
}

/** A value that reads nothing: a number, a boolean, a text or an enumerator, converted or not. */
const LITERAL =
    /^(?:static_cast<[\w:]+>\(|std::string\(|std::string\{)?(?:-?[\d.]+(?:[eE][+-]?\d+)?[fu]?|true|false|"(?:[^"\\]|\\.)*"|\w+(?:::\w+)+)[)}]?$/;

/**
 * The aggregates `recordCpp` makes. Each field of one has an initializer in
 * its declaration: a field left out is that, and no warning.
 */
export const RECORD_TYPES = [
    "bbl::ComputeBindingOptions",
    "bbl::ComputeDispatchOptions",
    "bbl::ComputeDispatchSize",
    "bbl::FogVolumeOptions",
    "bbl::MsaaResolveTaskOptions",
    "bbl::RenderTargetOptions",
    "bbl::RenderTaskOptions",
    "bbl::SsrCompositeTaskOptions",
    "bbl::VolumetricFogDustTaskOptions",
    "bbl::VolumetricFogOptions",
] as const;

/**
 * A new `type`, an aggregate, its `fields` given the values that follow each
 * in the order they are written, which is the order they evaluate in. Where
 * that is not the order `declared` declares them in, only literals move;
 * statements store the values where another would.
 */
export function recordCpp(
    type: (typeof RECORD_TYPES)[number],
    fields: readonly (readonly [name: string, value: string])[],
    declared?: readonly string[],
): string {
    const ordered = declared
        ? [...fields].sort(
              ([a], [b]) => declared.indexOf(a) - declared.indexOf(b),
          )
        : fields;
    const read = fields.filter(([, value]) => !LITERAL.test(value));
    if (
        ordered
            .filter((field) => read.includes(field))
            .some((field, index) => field !== read[index])
    )
        return inPlaceCpp({
            body: {
                run: `${type} record; ${fields.map(([name, value]) => `record.${name} = ${value};`).join(" ")}`,
                value: "record",
                made: true,
            },
        });
    return `${type}{${ordered.map(([name, value]) => `.${name} = ${value}`).join(", ")}}`;
}

/** The most calls a literal chains: each nests the ones before it in the compiler's tree. */
const CHAINED_LITERAL_CALLS = 64;

/**
 * A literal made by `calls` on `maker`, each complete before the next one's
 * arguments evaluate. Undefined where an item has none, or for more calls
 * than a compiler nests well.
 */
export function chainedLiteral(
    maker: string,
    calls: readonly (string | undefined)[],
): string | undefined {
    return calls.length > CHAINED_LITERAL_CALLS || calls.includes(undefined)
        ? undefined
        : `${maker}${calls.join("")}.made()`;
}
