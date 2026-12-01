/**
 * The run-time case split of a shader material's creation, as the entry
 * compiler's (`compileWithRuntimeCaseSplit`): a `createShaderMaterial`
 * whose sources generation knows only once the few outcomes of its
 * function's parameters are fixed (a boolean, an optional record present
 * or absent, a string of a literal union, a member of a record a
 * parameter names) becomes a selection, at run time, among one creation
 * per outcome, each with the options generation knows under it. The
 * engine reach then reaches each creation as any other, its program
 * composed once per variant.
 */
import type ts from "typescript";
import {
    finiteScalarValues,
    nullability,
    recordObjectType,
} from "../compiler/type-facts.js";
import {
    engineCallName,
    generationValue,
    localsStoredThrough,
    settledTest,
    unview,
    UNKNOWN_AT_GENERATION,
    withPathValues,
    type GenerationValue,
} from "./engine.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import { definesAccessors } from "./effects.js";
import { rewriteFunction, walker } from "./walk.js";

/** At most this many creations, the product of the outcomes, split one call. */
const MAX_ARMS = 16;

/** The options whose values a creation's program is composed from. */
const COMPOSED_OPTIONS: readonly string[] = [
    "vertexSource",
    "fragmentSource",
    "attributes",
];

/** An outcome of a selector: one of its values, or a record present. */
type Outcome = GenerationValue | typeof PRESENT;
const PRESENT = Symbol("present");

/** A finite run-time value a parameter gives: its path below the parameter, a read of it, its outcomes. */
interface Selector {
    readonly parameter: IrLocal;
    readonly path: readonly string[];
    readonly read: IrExpression;
    readonly outcomes: readonly Outcome[];
}

/** Splits each `createShaderMaterial` of the program whose sources its function's parameters select. */
export function splitShaderMaterialCases(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const reads = definesAccessors(program);
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) =>
            engineCallName(expression) === "createShaderMaterial"
                ? splitCreation(fn, expression, checker, reads)
                : undefined,
        );
}

/** `reads`: whether a property read may run a getter's code (`definesAccessors`). */
function splitCreation(
    fn: IrFunction,
    call: IrExpression,
    checker: ts.TypeChecker,
    reads: boolean,
): IrExpression | undefined {
    if (call.kind !== "call" || call.arguments.length !== 1) return undefined;
    const [argument] = call.arguments;
    if (!argument || argument.spread) return undefined;
    const options = unview(argument.value);
    if (options.kind !== "object" || composedKnown(options)) return undefined;
    const selectors = parameterSelectors(fn, checker);
    const arms = outcomeCombinations(selectors);
    if (arms.length < 2 || arms.length > MAX_ARMS) return undefined;
    const creations: IrExpression[] = [];
    for (const arm of arms) {
        const bound = boundParameters(arm);
        const residual = withPathValues(bound, () => {
            const walked = walkedLocals(fn.body, call, reads);
            return (
                walked &&
                withPathValues(walked, () => residualOptions(options, reads))
            );
        });
        if (!residual) return undefined;
        creations.push({
            ...call,
            arguments: [{ spread: false, value: residual }],
        });
    }
    // The last creation is the outcome every test before it excludes.
    let selected = creations[creations.length - 1]!;
    for (let index = arms.length - 2; index >= 0; index--)
        selected = {
            node: call.node,
            type: call.type,
            kind: "conditional",
            test: armTest(arms[index]!, checker),
            then: creations[index]!,
            otherwise: selected,
        };
    return selected;
}

/** Whether generation knows every option a creation's program is composed from. */
function composedKnown(options: IrExpression & { kind: "object" }): boolean {
    return options.layout.fields.every((field, index) => {
        const part = options.fields[index];
        return (
            !COMPOSED_OPTIONS.includes(field.name) ||
            !part ||
            generationValue(part) !== UNKNOWN_AT_GENERATION
        );
    });
}

/**
 * The finite values a function's parameters give: a parameter of a few
 * outcomes itself, or a member read of one, to a depth of two
 * (`opts.tone.warm`).
 */
function parameterSelectors(
    fn: IrFunction,
    checker: ts.TypeChecker,
): Selector[] {
    // A parameter whose every read is a member read's object: nothing
    // stores through it, passes it on or captures it, so a member read at
    // the creation holds what it held at the call.
    const reads = new Map<IrLocal, number>();
    const memberReads = new Map<IrLocal, number>();
    const count = (counts: Map<IrLocal, number>, local: IrLocal) =>
        counts.set(local, (counts.get(local) ?? 0) + 1);
    const storedThrough = localsStoredThrough([fn.body]);
    walker((expression) => {
        if (expression.kind === "local") count(reads, expression.local);
        else if (expression.kind === "property") {
            const object = unview(expression.object);
            if (object.kind === "local") count(memberReads, object.local);
        }
    }).block(fn.body);
    const parameters = new Set(
        fn.parameters
            .filter(
                ({ rest, local }) =>
                    !rest &&
                    !local.reassigned &&
                    !local.captured &&
                    !storedThrough.has(local) &&
                    reads.get(local) === memberReads.get(local),
            )
            .map((parameter) => parameter.local),
    );
    const selectors = new Map<string, Selector>();
    const add = (parameter: IrLocal, path: string[], read: IrExpression) => {
        const key = [
            fn.parameters.findIndex((each) => each.local === parameter),
            ...path,
        ].join(".");
        if (selectors.has(key)) return;
        const outcomes = typeOutcomes(read.type, checker);
        if (outcomes) selectors.set(key, { parameter, path, read, outcomes });
    };
    walker((expression) => {
        const path: string[] = [];
        let at: IrExpression = expression;
        while (at.kind === "property" && !at.optional && path.length < 2) {
            path.unshift(at.name);
            at = unview(at.object);
        }
        if (at.kind === "local" && parameters.has(at.local))
            add(at.local, path, expression);
    }).block(fn.body);
    return [...selectors.values()].sort(
        (left, right) => left.path.length - right.path.length,
    );
}

/** A type's few outcomes: its scalar values, or a record present, and `undefined` or `null` where it admits them. */
function typeOutcomes(
    type: ts.Type,
    checker: ts.TypeChecker,
): readonly Outcome[] | undefined {
    const absent = nullability(type);
    const present = checker.getNonNullableType(type);
    const absences: Outcome[] = [
        ...(absent.undefined ? [undefined] : []),
        ...(absent.null ? [null] : []),
    ];
    const scalars = finiteScalarValues(present);
    if (scalars) return [...scalars, ...absences];
    return absences.length > 0 && recordObjectType(checker, present)
        ? [PRESENT, ...absences]
        : undefined;
}

/** One outcome per selector, the selectors below an absent record taking none. */
type Arm = ReadonlyMap<Selector, Outcome>;

function outcomeCombinations(selectors: readonly Selector[]): Arm[] {
    let arms: Map<Selector, Outcome>[] = [new Map<Selector, Outcome>()];
    for (const selector of selectors) {
        const next: Map<Selector, Outcome>[] = [];
        for (const arm of arms) {
            const ancestorAbsent = [...arm].some(
                ([other, outcome]) =>
                    other.parameter === selector.parameter &&
                    other.path.length < selector.path.length &&
                    other.path.every(
                        (name, index) => selector.path[index] === name,
                    ) &&
                    outcome !== PRESENT,
            );
            if (ancestorAbsent) {
                next.push(arm);
                continue;
            }
            for (const outcome of selector.outcomes)
                next.push(new Map([...arm, [selector, outcome]]));
            if (next.length > MAX_ARMS) return next;
        }
        arms = next;
    }
    return arms;
}

/** Each parameter at the record (or value) an arm fixes its selectors to. */
function boundParameters(arm: Arm): Map<IrLocal, GenerationValue> {
    const values = new Map<IrLocal, GenerationValue>();
    for (const [selector, outcome] of arm) {
        if (selector.path.length === 0) {
            if (outcome !== PRESENT) values.set(selector.parameter, outcome);
            continue;
        }
        const root = values.get(selector.parameter);
        const record: Record<string, GenerationValue> = isRecord(root)
            ? { ...root }
            : {};
        let holder = record;
        for (const name of selector.path.slice(0, -1)) {
            const inner = holder[name];
            const copy: Record<string, GenerationValue> = isRecord(inner)
                ? { ...inner }
                : {};
            holder[name] = copy;
            holder = copy;
        }
        holder[selector.path[selector.path.length - 1]!] =
            outcome === PRESENT ? {} : outcome;
        values.set(selector.parameter, record);
    }
    return values;
}

function isRecord(
    value: GenerationValue | undefined,
): value is { readonly [key: string]: GenerationValue } {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The values the reassigned locals of a function hold where `call` runs,
 * walking its statements before it in order (a declaration, a store, an
 * `if` the bound values settle); a local a statement stores otherwise is
 * unknown there. Undefined when the walk does not reach `call`.
 */
function walkedLocals(
    body: IrBlock,
    call: IrExpression,
    reads: boolean,
): Map<IrLocal, GenerationValue> | undefined {
    const values = new Map<IrLocal, GenerationValue>();
    const set = (local: IrLocal, value: IrExpression): void => {
        const known = withPathValues(values, () => generationValue(value));
        if (known === UNKNOWN_AT_GENERATION) values.delete(local);
        else values.set(local, known);
    };
    const holds = (statement: IrStatement): boolean => {
        let found = false;
        walker((expression) => {
            if (expression === call) found = true;
        }).block({ statements: [statement] });
        return found;
    };
    const forget = (statement: IrStatement): void =>
        walker((expression) => {
            if (
                expression.kind === "assign" &&
                expression.target.kind === "local"
            )
                values.delete(expression.target.local);
        }).block({ statements: [statement] });
    const walk = (block: IrBlock): boolean => {
        for (const statement of block.statements) {
            if (statement.kind === "if") {
                const taken = withPathValues(values, () =>
                    settledTest(statement.test, reads),
                );
                if (taken !== undefined) {
                    const branch = taken ? statement.then : statement.otherwise;
                    if (branch && walk(branch)) return true;
                    continue;
                }
            }
            if (holds(statement)) return true;
            if (
                statement.kind === "declare" &&
                statement.local.reassigned &&
                statement.initializer
            )
                set(statement.local, statement.initializer);
            else if (
                statement.kind === "expression" &&
                statement.value.kind === "assign" &&
                statement.value.target.kind === "local" &&
                statement.value.operator === undefined &&
                statement.value.target.local.reassigned
            )
                set(statement.value.target.local, statement.value.value);
            else forget(statement);
        }
        return false;
    };
    return walk(body) ? values : undefined;
}

/**
 * A creation's options under an arm: the composed options folded to the
 * strings generation knows, a `uniforms` literal's spreads of a settled
 * conditional resolved to the branch's entries, the rest as written;
 * undefined where generation does not know a composed option.
 */
function residualOptions(
    options: IrExpression & { kind: "object" },
    reads: boolean,
): IrExpression | undefined {
    const fields: IrExpression[] = [];
    for (const [index, field] of options.layout.fields.entries()) {
        const part = options.fields[index]!;
        if (COMPOSED_OPTIONS.includes(field.name)) {
            const known = generationValue(part);
            if (known === UNKNOWN_AT_GENERATION) return undefined;
            if (typeof known === "string")
                fields.push({
                    node: part.node,
                    type: part.type,
                    kind: "constant",
                    value: known,
                });
            else fields.push(part);
            continue;
        }
        if (field.name === "uniforms") {
            const entries = residualList(part, reads);
            if (!entries) return undefined;
            fields.push(entries);
            continue;
        }
        fields.push(part);
    }
    return { ...options, fields };
}

/** An array literal with each spread of a conditional the arm settles resolved to its branch's entries. */
function residualList(
    value: IrExpression,
    reads: boolean,
): IrExpression | undefined {
    const list = unview(value);
    if (list.kind !== "array")
        return generationValue(list) === UNKNOWN_AT_GENERATION
            ? undefined
            : value;
    const elements = [];
    for (const element of list.elements) {
        if (!element.spread) {
            elements.push(element);
            continue;
        }
        const spread = unview(element.value);
        const taken =
            spread.kind === "conditional"
                ? settledTest(spread.test, reads)
                : undefined;
        const branch =
            spread.kind === "conditional" && taken !== undefined
                ? unview(taken ? spread.then : spread.otherwise)
                : undefined;
        if (
            branch?.kind !== "array" ||
            branch.elements.some((each) => each.spread)
        )
            return undefined;
        elements.push(...branch.elements);
    }
    return { ...list, elements };
}

/** The test an arm's outcomes pass: each selector's read, rebuilt, compared with its outcome. */
function armTest(arm: Arm, checker: ts.TypeChecker): IrExpression {
    const tests = [...arm].map(([selector, outcome]): IrExpression => {
        const read = rebuiltRead(selector.read);
        const node = selector.read.node;
        const type = checker.getBooleanType();
        return outcome === PRESENT
            ? {
                  node,
                  type,
                  kind: "binary",
                  operator: "!=",
                  left: read,
                  right: {
                      node,
                      type: checker.getNullType(),
                      kind: "constant",
                      value: null,
                  },
              }
            : {
                  node,
                  type,
                  kind: "binary",
                  operator: "===",
                  left: read,
                  right: {
                      node,
                      type: selector.read.type,
                      kind: "constant",
                      value: constantOutcome(outcome),
                  },
              };
    });
    return tests.reduce((left, right) => ({
        node: right.node,
        type: checker.getBooleanType(),
        kind: "logical",
        operator: "&&",
        left,
        right,
    }));
}

/** An outcome a constant holds: a scalar, `null` or `undefined` (`typeOutcomes` gives no other). */
function constantOutcome(
    outcome: GenerationValue,
): string | number | boolean | bigint | null | undefined {
    return typeof outcome === "object" && outcome !== null
        ? undefined
        : outcome;
}

/** A selector's read as a new chain of property reads of its parameter. */
function rebuiltRead(read: IrExpression): IrExpression {
    const at = unview(read);
    return at.kind === "property"
        ? { ...at, object: rebuiltRead(at.object) }
        : { ...at };
}
