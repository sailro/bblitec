/**
 * The run-time case split of an engine creation, as the entry compiler's
 * (`compileWithRuntimeCaseSplit`, and its per-element and per-call
 * specialization): a creation becomes a selection, at run time, among one
 * creation per outcome, each with the arguments generation knows under it,
 * which the engine reach reaches as any other.
 *
 * - A `createShaderMaterial` whose sources generation knows only once the
 *   few outcomes of its function's parameters are fixed (a boolean, an
 *   optional record present or absent, a string of a literal union, a
 *   member of a record a parameter names): its program composed once per
 *   variant.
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
import { shaderSourceValue } from "./shader-builders.js";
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

/** The options whose values a creation's program is composed from. */
const COMPOSED_OPTIONS: readonly string[] = [
    "vertexSource",
    "fragmentSource",
    "attributes",
];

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
}

/**
 * Splits each `createShaderMaterial` of the program whose sources its
 * function's parameters select, and each creation whose prepared arguments
 * generation knows per element of a loop or per call of its function.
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
    for (const fn of program.functions) {
        const loops = enclosingLoops(fn.body);
        const declared = declaredCreations(fn.body);
        const splitHandles = new Map<IrLocal, readonly Arm[]>();
        rewriteFunction(fn, (expression) => {
            const name = engineCallName(expression);
            if (!name) return undefined;
            if (name === "createShaderMaterial")
                return splitCreation(fn, expression, checker, reads);
            const prepared = preparedIndices(name);
            const split =
                (prepared.length > 0
                    ? splitPathCreation(fn, expression, prepared, {
                          checker,
                          reads,
                          selectors: [
                              ...loopSelectors(
                                  loops.get(expression) ?? [],
                                  storedThrough,
                              ),
                              ...callSelectors(fn),
                              ...callbackSelectors(fn, walked),
                          ],
                      })
                    : undefined) ?? handleSplit(expression, splitHandles);
            if (!split) return undefined;
            const local = declared.get(expression);
            if (local) splitHandles.set(local, split.arms);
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
 * what each call passes (a prepared argument reading its parameters): the
 * entry compiler inlines each call, so each result is a material of its
 * own, which a setter stamps alone. The function takes its call site's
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
    if (options.kind !== "object" || composedKnown(options, checker))
        return undefined;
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
                withPathValues(walked, () =>
                    residualOptions(options, reads, checker),
                )
            );
        });
        if (!residual) return undefined;
        creations.push({
            ...call,
            arguments: [{ spread: false, value: residual }],
        });
    }
    return selection(call, arms, creations, checker);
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
): Selector[] {
    return loops.flatMap((loop) => {
        const elements = knownLoopElements(loop, storedThrough);
        if (!elements || elements.length < 2 || loop.local.reassigned)
            return [];
        const selector = elementSelector(loop.local, elements, loop.body);
        return selector ? [selector] : [];
    });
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
                : isRecord(element)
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
        return read ? [{ parameter: local, path: [], read, outcomes }] : [];
    });
}

function isPrimitive(value: unknown): value is string | number | boolean {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
    );
}

/** What a path creation's split reads: the checker, whether reads may run getters, and the selectors in scope. */
interface PathSplit {
    readonly checker: ts.TypeChecker;
    readonly reads: boolean;
    readonly selectors: readonly Selector[];
}

/**
 * A creation whose prepared arguments generation knows more of under each
 * outcome of a selector in scope: one creation per combination of those
 * selectors' outcomes, its prepared arguments as generation knows them
 * there (`residualValue`). Undefined for a creation no selector adds to,
 * or one of more than `MAX_ARMS` creations.
 */
function splitPathCreation(
    fn: IrFunction,
    call: IrExpression,
    prepared: readonly number[],
    split: PathSplit,
): Split | undefined {
    if (call.kind !== "call" || call.arguments.some((each) => each.spread))
        return undefined;
    const known = (): number =>
        prepared.reduce((sum, index) => {
            const argument = call.arguments[index];
            return (
                sum + (argument ? knownParts(argument.value, split.reads) : 0)
            );
        }, 0);
    const unbound = known();
    const relevant = split.selectors.filter((selector) =>
        selector.outcomes.every(
            (outcome) =>
                withPathValues(
                    boundParameters(new Map([[selector, outcome]])),
                    known,
                ) > unbound,
        ),
    );
    if (relevant.length === 0) return undefined;
    const combinations = outcomeCombinations(relevant);
    if (combinations.length > MAX_ARMS) return undefined;
    // Only the outcomes under which the creation runs: the last arm takes
    // the others, which never reach it.
    const arms = combinations.filter((arm) =>
        withPathValues(boundParameters(arm), () =>
            runsUnder(fn.body, call, split.reads),
        ),
    );
    if (arms.length === 0) return undefined;
    const creations: IrExpression[] = [];
    for (const arm of arms) {
        const residual = withPathValues(boundParameters(arm), () => {
            const walked = walkedLocals(fn.body, call, split.reads);
            return (
                walked &&
                withPathValues(walked, () =>
                    call.arguments.map((argument, index) => {
                        if (!prepared.includes(index)) return argument;
                        const value = residualValue(
                            argument.value,
                            split.reads,
                            split.checker,
                        );
                        return value && { spread: false, value };
                    }),
                )
            );
        });
        if (!residual || residual.some((argument) => !argument))
            return undefined;
        creations.push({
            ...call,
            arguments: residual.filter((argument) => argument !== undefined),
        });
    }
    return { arms, creations };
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
 * primitive, or a list of primitives, it knows as a literal; a literal's
 * fields and elements so; a conditional it settles as its branch; an
 * object literal's spreads of literals (or of conditionals it settles
 * choosing one, or null or undefined) as their members. Undefined for a
 * spread it cannot resolve so.
 */
function residualValue(
    value: IrExpression,
    reads: boolean,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    const known = generationValue(value);
    if (isPrimitive(known) || known === null)
        return value.kind === "constant"
            ? value
            : {
                  node: value.node,
                  type: value.type,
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
                ? value
                : residualValue(taken ? at.then : at.otherwise, reads, checker);
        }
        case "object": {
            const fields = at.fields.map((field) =>
                residualValue(field, reads, checker),
            );
            return fields.every((field) => field !== undefined)
                ? { ...at, fields }
                : undefined;
        }
        case "object-members": {
            const members = residualMembers(at, reads, checker);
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
): (IrExpression & { kind: "object-members" })["members"] | undefined {
    const members: (IrExpression & {
        kind: "object-members";
    })["members"][number][] = [];
    const field = (name: string, value: IrExpression): boolean => {
        const index = object.layout.fields.findIndex(
            (each) => each.name === name,
        );
        if (index < 0) return false;
        members.push({ kind: "field", field: index, value });
        return true;
    };
    for (const member of object.members) {
        if (member.kind === "field") {
            const value = residualValue(member.value, reads, checker);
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

/** Whether generation knows every option a creation's program is composed from. */
function composedKnown(
    options: IrExpression & { kind: "object" },
    checker: ts.TypeChecker,
): boolean {
    return options.layout.fields.every((field, index) => {
        const part = options.fields[index];
        return (
            !COMPOSED_OPTIONS.includes(field.name) ||
            !part ||
            shaderSourceValue(part, checker) !== UNKNOWN_AT_GENERATION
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
        if (selector.bound) {
            values.set(selector.parameter, selector.bound.get(outcome));
            continue;
        }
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
 * strings generation knows (a closed builder's text, `shaderSourceValue`),
 * a `uniforms` literal's spreads of a settled conditional resolved to the
 * branch's entries, a primitive the arm settles folded to it (a flag a
 * mode decides), the rest as written; undefined where generation does not
 * know a composed option.
 */
function residualOptions(
    options: IrExpression & { kind: "object" },
    reads: boolean,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    const fields: IrExpression[] = [];
    for (const [index, field] of options.layout.fields.entries()) {
        const part = options.fields[index]!;
        if (COMPOSED_OPTIONS.includes(field.name)) {
            const known = shaderSourceValue(part, checker);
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
        const known = generationValue(part);
        fields.push(
            isPrimitive(known) && part.kind !== "constant"
                ? {
                      node: part.node,
                      type: part.type,
                      kind: "constant",
                      value: known,
                  }
                : part,
        );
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
