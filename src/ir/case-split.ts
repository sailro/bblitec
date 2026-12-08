/**
 * The run-time case split of an engine creation (with its per-element and
 * per-call specialization): a creation becomes a selection, at run time, among one
 * creation per outcome, each with the arguments generation knows under it,
 * which the engine reach reaches as any other.
 *
 * - A creation with composed option paths (`createShaderMaterial`'s sources
 *   and attributes) whose values generation knows only once selectors in
 *   scope are fixed (a function's parameters — boolean, optional record
 *   present or absent, literal union, or member of a record a parameter
 *   names — as well as loop, call, and callback selectors): its program
 *   composed once per variant.
 * - A creation taking an argument the engine reach prepares, part of which
 *   generation knows only per element of a `for...of` over values it knows
 *   (`knownLoopElements`), or per primitive the call sites of its function
 *   pass a parameter (`passedArguments`): one creation per element or per
 *   primitive, so each spells the same on every path the reach walks it
 *   (`PathSpellings`). An engine call taking the local such a creation
 *   is declared into is split over the same outcomes, each the same call:
 *   its spelling may read what the handle's creation decided (a processed
 *   image baked from a load's file).
 */
import type ts from "typescript";
import { engineOperation } from "../engine-operations.js";
import {
    finiteScalarValues,
    nullability,
    recordObjectType,
} from "../compiler/type-facts.js";
import {
    directCalls,
    engineCallName,
    generationValue,
    isGenerationList,
    isGenerationRecord,
    knownLoopElements,
    localCalledFunctions,
    localsStoredThrough,
    objectField,
    passedArguments,
    settledTest,
    unview,
    UNKNOWN_AT_GENERATION,
    withPathValues,
    type GenerationValue,
} from "./engine.js";
import { runtimeProfileConstructionIntrinsics } from "../compiler/runtime-construction.js";
import { liftedUniformName, shaderSourceValue } from "./shader-builders.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import { definesAccessors } from "./effects.js";
import { rewriteFunction, walker, walkFunction } from "./walk.js";

/** At most this many creations, the product of the outcomes, split one call. */
const MAX_ARMS = 16;

/**
 * Option paths below a creation's prepared options object whose values
 * compose its program (each resolved through `shaderSourceValue` on every
 * arm), and top-level option fields that do not drive a split on their own.
 */
interface ComposedOptions {
    readonly paths: readonly (readonly string[])[];
    readonly ignored?: readonly string[];
}

/** The composed option paths by engine operation name. */
const COMPOSED_OPTIONS: Readonly<Record<string, ComposedOptions>> = {
    createShaderMaterial: {
        paths: [["vertexSource"], ["fragmentSource"], ["attributes"]],
        ignored: ["name"],
    },
};

/** An outcome of a selector: one of its values, or a record present. */
type Outcome = GenerationValue | typeof PRESENT;
const PRESENT = Symbol("present");

/**
 * A finite run-time value a parameter (or a loop's local) gives: its path
 * below the local, a read of it, its outcomes; with `bound`, the value
 * each outcome binds the local to whole (a loop's element).
 */
interface Selector {
    readonly parameter: IrLocal;
    readonly path: readonly string[];
    readonly read: IrExpression;
    readonly outcomes: readonly Outcome[];
    readonly bound?: ReadonlyMap<Outcome, GenerationValue>;
    /** Per-call-site values for a call-site parameter selector, used to prune unreachable Cartesian pairs. */
    readonly callValues?: readonly GenerationValue[];
}

/**
 * Splits each creation whose composed option paths or prepared arguments
 * generation knows per outcome of selectors in scope (loop elements,
 * call-site primitives, callback elements, or finite parameter values).
 */
export function splitCreationCases(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    splitCallSites(program, checker);
    const reads = definesAccessors(program);
    const storedThrough = localsStoredThrough(
        program.functions.map((fn) => fn.body),
    );
    const walked = walkedLists(program);
    const loopSelectorCache = new Map<
        IrStatement & { kind: "for-of" },
        Selector | undefined
    >();
    const depsCache = new Map<
        IrFunction,
        ReadonlyMap<IrLocal, readonly IrExpression[]>
    >();
    for (const fn of program.functions) {
        const loops = enclosingLoops(fn.body);
        const declared = declaredCreations(fn.body);
        const splitHandles = new Map<IrLocal, readonly Arm[]>();
        const calls = callSelectors(fn);
        const callbacks = callbackSelectors(fn, walked);
        let parameters: readonly Selector[] | undefined;
        rewriteFunction(fn, (expression) => {
            const name = engineCallName(expression);
            if (!name) return undefined;
            const prepared = preparedIndices(name);
            const composed = COMPOSED_OPTIONS[name];
            let split: Split | undefined;
            if (prepared.length > 0) {
                const enclosing = loops.get(expression);
                const loopSels =
                    enclosing && enclosing.length > 0
                        ? loopSelectors(
                              enclosing,
                              storedThrough,
                              loopSelectorCache,
                          )
                        : [];
                const paramSels = composed
                    ? (parameters ??= parameterSelectors(
                          fn,
                          checker,
                          storedThrough,
                      ))
                    : [];
                const groups: (readonly Selector[])[] = [];
                if (loopSels.length > 0) groups.push(loopSels);
                if (calls.length > 0) groups.push(calls);
                if (callbacks.length > 0) groups.push(callbacks);
                if (paramSels.length > 0) groups.push(paramSels);
                if (groups.length > 0)
                    split = splitPathCreation(fn, expression, prepared, {
                        checker,
                        reads,
                        depsCache,
                        ...(composed ? { composed } : {}),
                        selectors: mergeSelectors(groups),
                    });
            }
            split ??= handleSplit(expression, splitHandles);
            if (!split) return undefined;
            const local = declared.get(expression);
            if (local && split.arms.length > 1)
                splitHandles.set(local, split.arms);
            return selection(expression, split.arms, split.creations, checker);
        });
    }
}

/** The selections `splitCallSites` made: one creation per call site of their function. */
const callSiteSelections = new WeakSet<IrExpression>();

/** What each call site passes the parameters of a creation's function, by the creation `splitCallSites` made for the site. */
const siteArguments = new WeakMap<
    IrExpression,
    ReadonlyMap<IrLocal, IrExpression>
>();

/**
 * The argument the call site a creation was made for (`splitCallSites`)
 * passes a parameter of its function; undefined for another creation, or
 * a parameter the site leaves out.
 */
export function callSiteArgument(
    creation: IrExpression,
    parameter: IrLocal,
): IrExpression | undefined {
    return siteArguments.get(creation)?.get(parameter);
}

/** Whether an expression is a selection of one creation per call site of its function (`splitCallSites`). */
export function selectsPerCallSite(expression: IrExpression): boolean {
    return callSiteSelections.has(expression);
}

/**
 * A function making a material at run time that it returns, called at
 * several sites, where an engine call outside it takes one call's result
 * as its material (a setter), or a setter in it takes the material with
 * what each call passes (a prepared argument reading its parameters): each
 * result is a material of its own, which a setter stamps alone. The function takes its call site's
 * index as a parameter of its own, and each creation it returns, and each
 * setter in it taking one, becomes one per site, selected by that index.
 */
function splitCallSites(program: IrProgram, checker: ts.TypeChecker): void {
    const sites = new Map([
        ...directCalls(program),
        ...localCalledFunctions(program),
    ]);
    const taken = takenAsMaterial(program);
    let next =
        Math.max(
            0,
            ...program.functions.flatMap((fn) => [
                ...fn.locals.map((local) => local.id),
                ...fn.parameters.map((parameter) => parameter.local.id),
            ]),
        ) + 1;
    for (const [fn, calls] of sites) {
        if (
            fn.async ||
            fn.generator ||
            calls.length < 2 ||
            calls.length > MAX_ARMS ||
            fn.parameters.some((each) => each.rest || each.initializer) ||
            calls.some(
                (call) =>
                    call.kind !== "call" ||
                    call.arguments.some((each) => each.spread) ||
                    call.arguments.length > fn.parameters.length,
            )
        )
            continue;
        const creations = returnedCreations(fn);
        if (creations.length === 0) continue;
        const setters = materialSetters(fn, creations);
        if (
            !calls.some((call) => taken.has(call)) &&
            !setters.some((setter) => readsParameters(setter, fn)) &&
            !creations.some((creation) => pluginsReadParameters(creation, fn))
        )
            continue;
        const number = checker.getNumberType();
        const site: IrLocal = {
            id: next++,
            name: "callSite",
            type: number,
            declaration: fn.declaration,
            function: fn,
            captured: false,
            reassigned: false,
        };
        const arms = outcomeCombinations([
            {
                parameter: site,
                path: [],
                read: {
                    kind: "local",
                    local: site,
                    node: fn.declaration,
                    type: number,
                },
                outcomes: calls.map((_, index) => index),
            },
        ]);
        // Each call passes its index, after an undefined for each
        // parameter it leaves out.
        const index = new Map(calls.map((call, at) => [call, at]));
        const parameters = fn.parameters.map((each) => each.local);
        for (const caller of program.functions)
            rewriteFunction(caller, (expression) => {
                const at = index.get(expression);
                if (at === undefined || expression.kind !== "call")
                    return undefined;
                const omitted =
                    fn.parameters.length - expression.arguments.length;
                return {
                    ...expression,
                    arguments: [
                        ...expression.arguments,
                        ...Array.from({ length: omitted }, () => ({
                            spread: false,
                            value: {
                                kind: "constant" as const,
                                value: undefined,
                                node: expression.node,
                                type: checker.getUndefinedType(),
                            },
                        })),
                        {
                            spread: false,
                            value: {
                                kind: "constant",
                                value: at,
                                node: expression.node,
                                type: number,
                            },
                        },
                    ],
                };
            });
        fn.parameters.push({ local: site, rest: false });
        rewriteFunction(fn, (expression) => {
            if (
                !creations.includes(expression) &&
                !setters.includes(expression)
            )
                return undefined;
            const selected = selection(
                expression,
                arms,
                arms.map((_, at) => {
                    const copy = { ...expression };
                    const call = calls[at];
                    if (call?.kind === "call")
                        siteArguments.set(
                            copy,
                            new Map(
                                parameters.flatMap((parameter, position) => {
                                    const passed = call.arguments[position];
                                    return passed
                                        ? [[parameter, passed.value]]
                                        : [];
                                }),
                            ),
                        );
                    return copy;
                }),
                checker,
            );
            callSiteSelections.add(selected);
            return selected;
        });
    }
}

/** The calls of program functions whose result an engine call takes as its material (a setter's first argument), directly or through a local never reassigned. */
function takenAsMaterial(program: IrProgram): Set<IrExpression> {
    const declaredWith = new Map<IrLocal, IrExpression>();
    const materials: IrExpression[] = [];
    for (const fn of program.functions)
        walker(
            (expression) => {
                const name = engineCallName(expression);
                const first = engineOperation(name ?? "")?.parameters[0];
                const argument =
                    expression.kind === "call"
                        ? expression.arguments[0]
                        : undefined;
                if (
                    first?.kind === "handle" &&
                    first.handle === "material" &&
                    argument &&
                    !argument.spread
                )
                    materials.push(unview(argument.value));
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    !statement.local.reassigned
                )
                    declaredWith.set(
                        statement.local,
                        unview(statement.initializer),
                    );
            },
        ).block(fn.body);
    return new Set(
        materials.flatMap((material) => {
            const call =
                material.kind === "local"
                    ? declaredWith.get(material.local)
                    : material;
            return call?.kind === "call" ? [call] : [];
        }),
    );
}

/** The engine calls of a function taking one of `creations` as their material (a setter's first argument), directly or through a local declared with it. */
function materialSetters(
    fn: IrFunction,
    creations: readonly IrExpression[],
): IrExpression[] {
    const declaredWith = new Map<IrLocal, IrExpression>();
    const setters: IrExpression[] = [];
    walker(
        (expression) => {
            const first = engineOperation(engineCallName(expression) ?? "")
                ?.parameters[0];
            const argument =
                expression.kind === "call"
                    ? expression.arguments[0]
                    : undefined;
            if (
                first?.kind !== "handle" ||
                first.handle !== "material" ||
                !argument ||
                argument.spread
            )
                return;
            const material = unview(argument.value);
            const created =
                material.kind === "local"
                    ? declaredWith.get(material.local)
                    : material;
            if (created && creations.includes(created))
                setters.push(expression);
        },
        (statement) => {
            if (
                statement.kind === "declare" &&
                statement.initializer &&
                !statement.local.reassigned
            )
                declaredWith.set(
                    statement.local,
                    unview(statement.initializer),
                );
        },
    ).block(fn.body);
    return setters;
}

/**
 * Whether a creation's `plugins` option reads a parameter of `fn`: a list
 * generation folds (`materialPluginFold`), so each call site's own.
 */
function pluginsReadParameters(
    creation: IrExpression,
    fn: IrFunction,
): boolean {
    const options =
        creation.kind === "call" ? creation.arguments[0] : undefined;
    const plugins =
        options && !options.spread
            ? objectField(options.value, "plugins")
            : undefined;
    return plugins !== undefined && readsParameter(plugins, fn);
}

/** Whether an engine call's prepared arguments read a parameter of `fn`: what each call passes. */
function readsParameters(call: IrExpression, fn: IrFunction): boolean {
    if (call.kind !== "call") return false;
    return preparedIndices(engineCallName(call) ?? "").some((index) => {
        const argument = call.arguments[index];
        return argument !== undefined && readsParameter(argument.value, fn);
    });
}

/** Whether an expression reads a parameter of `fn`. */
function readsParameter(expression: IrExpression, fn: IrFunction): boolean {
    const parameters = new Set(fn.parameters.map((each) => each.local));
    let reads = false;
    walker((each) => {
        if (each.kind === "local" && parameters.has(each.local)) reads = true;
    }).expression(expression);
    return reads;
}

/** The creations of a material at run time a function returns, directly or through a local of its own never reassigned. */
function returnedCreations(fn: IrFunction): IrExpression[] {
    const declaredWith = new Map<IrLocal, IrExpression>();
    const returned: IrExpression[] = [];
    walker(
        () => undefined,
        (statement) => {
            if (
                statement.kind === "declare" &&
                statement.initializer &&
                !statement.local.reassigned
            )
                declaredWith.set(
                    statement.local,
                    unview(statement.initializer),
                );
            if (statement.kind === "return" && statement.value)
                returned.push(unview(statement.value));
        },
    ).block(fn.body);
    return returned.flatMap((value) => {
        const creation =
            value.kind === "local" ? declaredWith.get(value.local) : value;
        const name = creation && engineCallName(creation);
        return creation &&
            name !== undefined &&
            runtimeProfileConstructionIntrinsics.has(name) &&
            engineOperation(name)?.result === "material"
            ? [creation]
            : [];
    });
}

/** A creation split over its arms: one creation per arm. */
interface Split {
    readonly arms: readonly Arm[];
    readonly creations: readonly IrExpression[];
}

/** Each engine call a never-reassigned local of a block is declared with (awaited or not), by the call. */
function declaredCreations(body: IrBlock): Map<IrExpression, IrLocal> {
    const declared = new Map<IrExpression, IrLocal>();
    walker(
        () => undefined,
        (statement) => {
            if (
                statement.kind !== "declare" ||
                statement.local.reassigned ||
                !statement.initializer
            )
                return;
            const value = unview(statement.initializer);
            const call = value.kind === "await" ? unview(value.value) : value;
            if (engineCallName(call)) declared.set(call, statement.local);
        },
    ).block(body);
    return declared;
}

/**
 * An engine call taking, as an argument, a local a split creation was
 * declared into (`splitHandles`): the same call per arm of that split.
 */
function handleSplit(
    call: IrExpression,
    splitHandles: ReadonlyMap<IrLocal, readonly Arm[]>,
): Split | undefined {
    if (call.kind !== "call" || call.arguments.some((each) => each.spread))
        return undefined;
    for (const argument of call.arguments) {
        const value = unview(argument.value);
        const arms = value.kind === "local" && splitHandles.get(value.local);
        if (arms) return { arms, creations: arms.map(() => ({ ...call })) };
    }
    return undefined;
}

/** The creations selected by their arms' tests, the last the outcome every test before it excludes. */
function selection(
    call: IrExpression,
    arms: readonly Arm[],
    creations: readonly IrExpression[],
    checker: ts.TypeChecker,
): IrExpression {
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

/** The arguments of an engine operation the engine reach prepares. */
function preparedIndices(name: string): number[] {
    return (engineOperation(name)?.parameters ?? []).flatMap(
        (parameter, index) => (parameter.kind === "prepared" ? [index] : []),
    );
}

/** Each expression of a block, by the `for...of` statements enclosing it, outermost first. */
function enclosingLoops(
    body: IrBlock,
): Map<IrExpression, (IrStatement & { kind: "for-of" })[]> {
    const loops = new Map<IrExpression, (IrStatement & { kind: "for-of" })[]>();
    walker(
        () => undefined,
        (statement) => {
            if (statement.kind !== "for-of") return;
            walker((expression) => {
                const enclosing = loops.get(expression) ?? [];
                enclosing.push(statement);
                loops.set(expression, enclosing);
            }).block(statement.body);
        },
    ).block(body);
    return loops;
}

/**
 * A loop's local over elements generation knows (`knownLoopElements`):
 * one outcome per element, the local bound to it, told apart at run time
 * by the element itself (distinct primitives) or by its first member read
 * in the body whose primitive values are distinct across the elements.
 */
function loopSelectors(
    loops: readonly (IrStatement & { kind: "for-of" })[],
    storedThrough: ReadonlySet<IrLocal>,
    cache: Map<IrStatement & { kind: "for-of" }, Selector | undefined>,
): Selector[] {
    const result: Selector[] = [];
    for (const loop of loops) {
        let selector: Selector | undefined;
        if (cache.has(loop)) {
            selector = cache.get(loop);
        } else {
            const elements = knownLoopElements(loop, storedThrough);
            selector =
                elements && elements.length >= 2 && !loop.local.reassigned
                    ? elementSelector(loop.local, elements, loop.body)
                    : undefined;
            cache.set(loop, selector);
        }
        if (selector) result.push(selector);
    }
    return result;
}

/**
 * A list's callback's element parameter (`list.map((each) => ...)`), over
 * the elements generation knows the list holds: as a loop's local
 * (`elementSelector`).
 */
function callbackSelectors(
    fn: IrFunction,
    walked: ReadonlyMap<IrFunction, IrExpression>,
): Selector[] {
    const list = walked.get(fn);
    const elements = list && generationValue(list);
    const [element] = fn.parameters;
    if (
        !element ||
        element.rest ||
        element.local.reassigned ||
        !isGenerationList(elements) ||
        elements.length < 2
    )
        return [];
    const selector = elementSelector(element.local, elements, fn.body);
    return selector ? [selector] : [];
}

/** The lists whose `map` or `forEach` each function literal is the callback of, by its function. */
function walkedLists(program: IrProgram): Map<IrFunction, IrExpression> {
    const lists = new Map<IrFunction, IrExpression>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                (expression.callee.name !== "Array.prototype.map" &&
                    expression.callee.name !== "Array.prototype.forEach") ||
                !expression.callee.receiver
            )
                return;
            const [first] = expression.arguments;
            const callback =
                first && !first.spread ? unview(first.value) : undefined;
            if (callback?.kind === "closure")
                lists.set(callback.function, expression.callee.receiver);
        });
    return lists;
}

/**
 * A local taking each of `elements` in turn: the first read in `body` of
 * it, or of a member of it, whose primitive values are distinct across the
 * elements.
 */
function elementSelector(
    local: IrLocal,
    elements: readonly GenerationValue[],
    body: IrBlock,
): Selector | undefined {
    let selector: Selector | undefined;
    walker((expression) => {
        if (selector) return;
        const read = unview(expression);
        const owner =
            read.kind === "property" && !read.optional
                ? unview(read.object)
                : undefined;
        const path =
            read.kind === "local" && read.local === local
                ? []
                : read.kind === "property" &&
                    owner?.kind === "local" &&
                    owner.local === local
                  ? [read.name]
                  : undefined;
        if (!path) return;
        const outcomes = elements.map((element) =>
            path.length === 0
                ? element
                : isGenerationRecord(element)
                  ? element[path[0]!]
                  : undefined,
        );
        if (
            outcomes.every(isPrimitive) &&
            new Set(outcomes).size === outcomes.length
        )
            selector = {
                parameter: local,
                path,
                read: expression,
                outcomes,
                bound: new Map(
                    outcomes.map((outcome, index) => [
                        outcome,
                        elements[index]!,
                    ]),
                ),
            };
    }).block(body);
    return selector;
}

/**
 * A parameter of a function the program only calls directly, never
 * reassigned, to which every call site passes a primitive generation knows
 * (`passedArguments`): one outcome per distinct primitive.
 */
function callSelectors(fn: IrFunction): Selector[] {
    return fn.parameters.flatMap(({ local, rest }) => {
        const passed =
            rest || local.reassigned ? undefined : passedArguments(local);
        const values = passed?.map(generationValue);
        if (!values || !values.every(isPrimitive)) return [];
        const outcomes = [...new Set(values)];
        if (outcomes.length < 2) return [];
        let read: IrExpression | undefined;
        walker((expression) => {
            if (
                !read &&
                expression.kind === "local" &&
                expression.local === local
            )
                read = expression;
        }).block(fn.body);
        return read
            ? [
                  {
                      parameter: local,
                      path: [],
                      read,
                      outcomes,
                      callValues: values,
                  },
              ]
            : [];
    });
}

function isPrimitive(value: unknown): value is string | number | boolean {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
}

/**
 * Combines selector groups in priority order, dropping duplicates on the same
 * `(parameter, path)` and any selector on a local already bound whole by an
 * earlier `bound` selector (a loop or callback element).
 */
function mergeSelectors(groups: readonly (readonly Selector[])[]): Selector[] {
    const merged: Selector[] = [];
    const boundLocals = new Set<IrLocal>();
    const seenPaths = new Map<IrLocal, Set<string>>();
    for (const group of groups) {
        for (const selector of group) {
            if (boundLocals.has(selector.parameter)) continue;
            const key = selector.path.join(".");
            const paths = seenPaths.get(selector.parameter);
            if (paths?.has(key)) continue;
            if (selector.bound) boundLocals.add(selector.parameter);
            if (paths) paths.add(key);
            else seenPaths.set(selector.parameter, new Set([key]));
            merged.push(selector);
        }
    }
    return merged;
}

/**
 * What a path creation's split reads: the checker, whether reads may run
 * getters, the selectors in scope, and any composed option paths that must
 * resolve at generation on every arm.
 */
interface PathSplit {
    readonly checker: ts.TypeChecker;
    readonly reads: boolean;
    readonly selectors: readonly Selector[];
    readonly depsCache: Map<
        IrFunction,
        ReadonlyMap<IrLocal, readonly IrExpression[]>
    >;
    readonly composed?: ComposedOptions;
}

/**
 * A creation whose composed option paths or prepared arguments generation
 * knows under each outcome of selectors in scope: one creation per reachable
 * combination of those selectors' outcomes, its prepared arguments as
 * generation knows them there (`residualValue`). Undefined when composed
 * options are already known, no selector applies, any reachable arm fails to
 * resolve, or combinations exceed `MAX_ARMS`.
 */
function splitPathCreation(
    fn: IrFunction,
    call: IrExpression,
    prepared: readonly number[],
    split: PathSplit,
): Split | undefined {
    if (call.kind !== "call" || call.arguments.some((each) => each.spread))
        return undefined;
    let relevant: Selector[];
    if (split.composed) {
        const optionsArg = call.arguments[prepared[0]!];
        const options = optionsArg && unview(optionsArg.value);
        if (
            options?.kind !== "object" ||
            composedKnown(options, split.composed.paths, split.checker)
        )
            return undefined;
        const ignored = split.composed.ignored ?? [];
        const seeds: IrExpression[] = [];
        for (const [index, field] of options.layout.fields.entries()) {
            const part = options.fields[index];
            if (part && !ignored.includes(field.name)) seeds.push(part);
        }
        for (const index of prepared.slice(1)) {
            const argument = call.arguments[index];
            if (argument) seeds.push(argument.value);
        }
        relevant = referencedSelectors(
            fn,
            seeds,
            split.selectors,
            split.depsCache,
        );
    } else {
        const known = (): number =>
            prepared.reduce((sum, index) => {
                const argument = call.arguments[index];
                return (
                    sum +
                    (argument ? knownParts(argument.value, split.reads) : 0)
                );
            }, 0);
        const unbound = known();
        relevant = split.selectors.filter((selector) =>
            selector.outcomes.every(
                (outcome) =>
                    withPathValues(
                        boundParameters(new Map([[selector, outcome]])),
                        known,
                    ) > unbound,
            ),
        );
    }
    if (relevant.length === 0) return undefined;
    const combinations = outcomeCombinations(relevant);
    if (combinations.length > MAX_ARMS) return undefined;
    // Only the outcomes under which the creation runs: the last arm takes
    // the others, which never reach it.
    const arms: Arm[] = [];
    const creations: IrExpression[] = [];
    for (const arm of combinations) {
        const built = withPathValues(boundParameters(arm), () => {
            if (!runsUnder(fn.body, call, split.reads)) return null;
            const walked = walkedLocals(fn.body, call, split.reads);
            if (!walked) return null;
            return withPathValues(walked, () =>
                call.arguments.map((argument, index) => {
                    if (!prepared.includes(index)) return argument;
                    const paths =
                        index === prepared[0]
                            ? split.composed?.paths
                            : undefined;
                    const value = residualValue(
                        argument.value,
                        split.reads,
                        split.checker,
                        paths,
                    );
                    return value && { spread: false, value };
                }),
            );
        });
        // `null`: the creation cannot run under this arm.
        if (built === null) continue;
        if (built.some((argument) => !argument)) return undefined;
        arms.push(arm);
        creations.push({
            ...call,
            arguments: built.filter((argument) => argument !== undefined),
        });
    }
    if (arms.length === 0) return undefined;
    return { arms, creations };
}

/**
 * The locals declared or assigned in `fn`, mapped to the value expressions and
 * enclosing control-flow guard expressions that influence each local.
 */
function functionLocalDeps(
    fn: IrFunction,
): ReadonlyMap<IrLocal, readonly IrExpression[]> {
    const deps = new Map<IrLocal, IrExpression[]>();
    const addDeps = (
        local: IrLocal,
        value: IrExpression,
        guards: readonly IrExpression[],
    ): void => {
        const list = deps.get(local);
        if (list) list.push(value, ...guards);
        else deps.set(local, [value, ...guards]);
    };
    for (const parameter of fn.parameters)
        if (parameter.initializer)
            addDeps(parameter.local, parameter.initializer, []);
    const recordAssigns = (
        root: IrExpression,
        guards: readonly IrExpression[],
    ): void =>
        walker((expression) => {
            if (
                expression.kind === "assign" &&
                expression.target.kind === "local"
            )
                addDeps(expression.target.local, expression.value, guards);
        }).expression(root);
    const recordBlock = (
        block: IrBlock,
        guards: readonly IrExpression[],
    ): void => {
        for (const statement of block.statements) {
            switch (statement.kind) {
                case "declare":
                    if (statement.initializer) {
                        addDeps(statement.local, statement.initializer, guards);
                        recordAssigns(statement.initializer, guards);
                    }
                    break;
                case "expression":
                case "throw":
                    recordAssigns(statement.value, guards);
                    break;
                case "return":
                    if (statement.value) recordAssigns(statement.value, guards);
                    break;
                case "if": {
                    recordAssigns(statement.test, guards);
                    const next = [...guards, statement.test];
                    recordBlock(statement.then, next);
                    if (statement.otherwise)
                        recordBlock(statement.otherwise, next);
                    break;
                }
                case "block":
                case "labeled":
                    recordBlock(statement.body, guards);
                    break;
                case "loop": {
                    if (statement.test) recordAssigns(statement.test, guards);
                    if (statement.update)
                        recordAssigns(statement.update, guards);
                    recordBlock(
                        statement.body,
                        statement.test ? [...guards, statement.test] : guards,
                    );
                    break;
                }
                case "for-of":
                    addDeps(statement.local, statement.iterable, guards);
                    recordAssigns(statement.iterable, guards);
                    recordBlock(statement.body, guards);
                    break;
                case "for-in":
                    addDeps(statement.local, statement.object, guards);
                    recordAssigns(statement.object, guards);
                    recordBlock(statement.body, guards);
                    break;
                case "switch":
                    recordAssigns(statement.discriminant, guards);
                    for (const clause of statement.cases)
                        recordBlock(clause.body, [
                            ...guards,
                            statement.discriminant,
                            ...(clause.test ? [clause.test] : []),
                        ]);
                    break;
                case "try":
                    recordBlock(statement.body, guards);
                    if (statement.handler)
                        recordBlock(statement.handler, guards);
                    if (statement.finalizer)
                        recordBlock(statement.finalizer, guards);
                    break;
                case "break":
                case "continue":
                    break;
            }
        }
    };
    recordBlock(fn.body, []);
    return deps;
}

/**
 * The selectors from `selectors` that can influence `seeds` directly, through
 * locals declared or assigned in `fn`, or through control-flow tests guarding
 * those writes. Preserves `selectors` order (ancestor paths before descendants).
 */
function referencedSelectors(
    fn: IrFunction,
    seeds: readonly IrExpression[],
    selectors: readonly Selector[],
    depsCache: Map<IrFunction, ReadonlyMap<IrLocal, readonly IrExpression[]>>,
): Selector[] {
    if (selectors.length === 0) return [];
    let deps = depsCache.get(fn);
    if (!deps) {
        deps = functionLocalDeps(fn);
        depsCache.set(fn, deps);
    }
    const locals = new Set<IrLocal>();
    const reads = new Map<IrLocal, Set<string>>();
    const expanded = new Set<IrLocal>();
    const seenExprs = new Set<IrExpression>();
    const queue: IrExpression[] = [];
    const enqueue = (expression: IrExpression): void => {
        if (!seenExprs.has(expression)) {
            seenExprs.add(expression);
            queue.push(expression);
        }
    };
    for (const seed of seeds) enqueue(seed);
    const scan = (root: IrExpression): void =>
        walker((expression) => {
            const path: string[] = [];
            let at: IrExpression = expression;
            while (at.kind === "property" && !at.optional && path.length < 2) {
                path.unshift(at.name);
                at = unview(at.object);
            }
            if (at.kind !== "local") return;
            locals.add(at.local);
            const key = path.join(".");
            const set = reads.get(at.local);
            if (set) set.add(key);
            else reads.set(at.local, new Set([key]));
            if (!expanded.has(at.local)) {
                expanded.add(at.local);
                const localDeps = deps.get(at.local);
                if (localDeps) for (const dep of localDeps) enqueue(dep);
            }
        }).expression(root);
    while (queue.length > 0) scan(queue.pop()!);
    return selectors.filter((selector) =>
        selector.bound
            ? locals.has(selector.parameter)
            : reads.get(selector.parameter)?.has(selector.path.join(".")) ===
              true,
    );
}

/**
 * Whether `call` may run under the current path values: no conditional
 * enclosing it in `body` settles its test (`settledTest`) to the branch
 * not holding it.
 */
function runsUnder(body: IrBlock, call: IrExpression, reads: boolean): boolean {
    const holds = (branch: IrExpression): boolean => {
        let found = false;
        walker((expression) => {
            if (expression === call) found = true;
        }).expression(branch);
        return found;
    };
    let runs = true;
    walker((expression) => {
        if (!runs || expression.kind !== "conditional") return;
        const inThen = holds(expression.then);
        if (!inThen && !holds(expression.otherwise)) return;
        const taken = settledTest(expression.test, reads);
        if (taken !== undefined && taken !== inThen) runs = false;
    }).block(body);
    return runs;
}

/**
 * How many parts of an argument generation knows: the argument whole, or
 * the fields and elements of its literal, a conditional (a spread's) whose
 * test it settles counting with its branch's.
 */
function knownParts(value: IrExpression, reads: boolean): number {
    const at = unview(value);
    const spread = (member: IrExpression): number => knownParts(member, reads);
    // A literal's parts count one by one, known whole or in part, so a
    // binding that completes it counts its parts.
    if (
        generationValue(value) !== UNKNOWN_AT_GENERATION &&
        at.kind !== "object" &&
        at.kind !== "object-members" &&
        at.kind !== "array"
    )
        return 1;
    switch (at.kind) {
        case "object":
            return at.fields.reduce((sum, field) => sum + spread(field), 0);
        case "object-members":
            return at.members.reduce(
                (sum, member) =>
                    sum +
                    (member.kind === "field" || member.kind === "spread"
                        ? spread(member.value)
                        : 0),
                0,
            );
        case "array":
            return at.elements.reduce(
                (sum, element) => sum + spread(element.value),
                0,
            );
        case "conditional": {
            const taken = settledTest(at.test, reads);
            return taken === undefined
                ? 0
                : 1 + spread(taken ? at.then : at.otherwise);
        }
        default:
            return 0;
    }
}

/**
 * An argument as generation knows it under the current path values: a
 * primitive, `null`, `undefined`, or list of primitives it knows as a
 * literal; a literal's fields and elements so; a conditional it settles as
 * its branch; an object literal's spreads of literals (or of conditionals it
 * settles choosing one, or null or undefined) as their members; a composed
 * option path resolved through `shaderSourceValue`. Undefined for a spread or
 * composed option it cannot resolve so.
 */
function residualValue(
    value: IrExpression,
    reads: boolean,
    checker: ts.TypeChecker,
    composed?: readonly (readonly string[])[],
): IrExpression | undefined {
    // Preserve lifted uniform expressions: their identity keys `liftedUniformName`.
    if (liftedUniformName(value) !== undefined) return value;
    if (composed?.some((path) => path.length === 0)) {
        const resolved = residualValue(value, reads, checker);
        if (!resolved) return undefined;
        const known = shaderSourceValue(resolved, checker);
        if (known === UNKNOWN_AT_GENERATION) return undefined;
        return typeof known === "string" && resolved.kind !== "constant"
            ? {
                  node: resolved.node,
                  type: resolved.type,
                  kind: "constant",
                  value: known,
              }
            : resolved;
    }
    const known = generationValue(value);
    if (isPrimitive(known) || known === null || known === undefined)
        return value.kind === "constant"
            ? value
            : {
                  node: value.node,
                  type:
                      known === undefined
                          ? checker.getUndefinedType()
                          : value.type,
                  kind: "constant",
                  value: known,
              };
    if (
        known !== UNKNOWN_AT_GENERATION &&
        isGenerationList(known) &&
        known.every(isPrimitive)
    )
        return {
            node: value.node,
            type: value.type,
            kind: "array",
            elements: known.map((element) => ({
                spread: false,
                value: {
                    node: value.node,
                    type:
                        typeof element === "number"
                            ? checker.getNumberType()
                            : typeof element === "string"
                              ? checker.getStringType()
                              : checker.getBooleanType(),
                    kind: "constant",
                    value: element,
                },
            })),
        };
    const at = unview(value);
    switch (at.kind) {
        case "conditional": {
            const taken = settledTest(at.test, reads);
            return taken === undefined
                ? composed && composed.length > 0
                    ? undefined
                    : value
                : residualValue(
                      taken ? at.then : at.otherwise,
                      reads,
                      checker,
                      composed,
                  );
        }
        case "object": {
            const fields = at.fields.map((field, index) => {
                const name = at.layout.fields[index]?.name;
                const nested = name
                    ? nestedComposed(composed, name)
                    : undefined;
                return residualValue(field, reads, checker, nested);
            });
            return fields.every((field) => field !== undefined)
                ? { ...at, fields }
                : undefined;
        }
        case "object-members": {
            const members = residualMembers(at, reads, checker, composed);
            return members && { ...at, members };
        }
        case "array": {
            const elements = [];
            for (const element of at.elements) {
                const resolved = residualValue(element.value, reads, checker);
                if (!resolved) return undefined;
                // A spread of a literal it resolves is the literal's elements.
                const spread = element.spread ? unview(resolved) : undefined;
                if (
                    spread?.kind === "array" &&
                    spread.elements.every((each) => !each.spread)
                )
                    elements.push(...spread.elements);
                else elements.push({ spread: element.spread, value: resolved });
            }
            return { ...at, elements };
        }
        default:
            return value;
    }
}

/**
 * An object literal's members with each spread resolved to the data
 * members of the literal it spreads (`residualValue`), each placed at the
 * outer layout's field of its name; undefined where a spread does not
 * resolve to one, or names a field the outer layout has not.
 */
function residualMembers(
    object: IrExpression & { kind: "object-members" },
    reads: boolean,
    checker: ts.TypeChecker,
    composed?: readonly (readonly string[])[],
): (IrExpression & { kind: "object-members" })["members"] | undefined {
    const members: (IrExpression & {
        kind: "object-members";
    })["members"][number][] = [];
    const field = (name: string, value: IrExpression): boolean => {
        const index = object.layout.fields.findIndex(
            (each) => each.name === name,
        );
        if (index < 0) return false;
        const nested = nestedComposed(composed, name);
        const resolved = nested
            ? residualValue(value, reads, checker, nested)
            : value;
        if (!resolved) return false;
        members.push({ kind: "field", field: index, value: resolved });
        return true;
    };
    for (const member of object.members) {
        if (member.kind === "field") {
            const name = object.layout.fields[member.field]?.name;
            const nested = name ? nestedComposed(composed, name) : undefined;
            const value = residualValue(member.value, reads, checker, nested);
            if (!value) return undefined;
            members.push({ ...member, value });
            continue;
        }
        if (member.kind !== "spread") return undefined;
        const spread = residualValue(member.value, reads, checker);
        const at = spread && unview(spread);
        if (
            at?.kind === "constant" &&
            (at.value === null || at.value === undefined)
        )
            continue;
        if (at?.kind === "object") {
            for (const [index, each] of at.layout.fields.entries())
                if (!field(each.name, at.fields[index]!)) return undefined;
            continue;
        }
        if (at?.kind !== "object-members") return undefined;
        for (const inner of at.members)
            if (
                inner.kind !== "field" ||
                !field(at.layout.fields[inner.field]!.name, inner.value)
            )
                return undefined;
    }
    return members;
}

/** Composed option sub-paths below field `name`, or undefined if none match. */
function nestedComposed(
    composed: readonly (readonly string[])[] | undefined,
    name: string,
): readonly (readonly string[])[] | undefined {
    if (!composed) return undefined;
    const nested = composed
        .filter((path) => path[0] === name)
        .map((path) => path.slice(1));
    return nested.length > 0 ? nested : undefined;
}

/** The expression at `path` inside an object literal, if each link is one. */
function optionAtPath(
    root: IrExpression,
    path: readonly string[],
): IrExpression | undefined {
    let current = root;
    for (const name of path) {
        const object = unview(current);
        if (object.kind !== "object") return undefined;
        const index = object.layout.fields.findIndex(
            (field) => field.name === name,
        );
        const field = index >= 0 ? object.fields[index] : undefined;
        if (!field) return undefined;
        current = field;
    }
    return current;
}

/** Whether generation knows every composed option path present on `options`. */
function composedKnown(
    options: IrExpression,
    paths: readonly (readonly string[])[],
    checker: ts.TypeChecker,
): boolean {
    return paths.every((path) => {
        const part = optionAtPath(options, path);
        return (
            !part || shaderSourceValue(part, checker) !== UNKNOWN_AT_GENERATION
        );
    });
}

/**
 * The finite values a function's parameters give: a parameter of a few
 * outcomes itself, or a member read of one, to a depth of two
 * (`opts.tone.warm`). A parameter of a few primitive values may be read
 * whole and passed on (a mode a builder takes): no read changes it.
 */
function parameterSelectors(
    fn: IrFunction,
    checker: ts.TypeChecker,
    storedThrough: ReadonlySet<IrLocal>,
): Selector[] {
    // A parameter whose every read is a member read's object: nothing
    // stores through it, passes it on or captures it, so a member read at
    // the creation holds what it held at the call.
    const reads = new Map<IrLocal, number>();
    const memberReads = new Map<IrLocal, number>();
    const count = (counts: Map<IrLocal, number>, local: IrLocal) =>
        counts.set(local, (counts.get(local) ?? 0) + 1);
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
                    (reads.get(local) === memberReads.get(local) ||
                        finiteScalarValues(
                            checker.getNonNullableType(local.type),
                        ) !== undefined),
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
            const paired = selector.callValues
                ? [...arm].filter(
                      ([other]) =>
                          other.callValues?.length ===
                          selector.callValues!.length,
                  )
                : [];
            for (const outcome of selector.outcomes) {
                if (
                    paired.length > 0 &&
                    !selector.callValues!.some(
                        (value, site) =>
                            value === outcome &&
                            paired.every(
                                ([other, otherOutcome]) =>
                                    other.callValues![site] === otherOutcome,
                            ),
                    )
                )
                    continue;
                next.push(new Map([...arm, [selector, outcome]]));
            }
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
        if (selector.bound) {
            values.set(selector.parameter, selector.bound.get(outcome));
            continue;
        }
        if (selector.path.length === 0) {
            if (outcome !== PRESENT) values.set(selector.parameter, outcome);
            continue;
        }
        const root = values.get(selector.parameter);
        const record: Record<string, GenerationValue> = isGenerationRecord(root)
            ? { ...root }
            : {};
        let holder = record;
        for (const name of selector.path.slice(0, -1)) {
            const inner = holder[name];
            const copy: Record<string, GenerationValue> = isGenerationRecord(
                inner,
            )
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
