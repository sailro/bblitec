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
import ts from "typescript";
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
    isPartialRecord,
    knownLoopElements,
    localCalledFunctions,
    localInitializer,
    localsStoredThrough,
    markPartialRecord,
    markPresentScalar,
    objectField,
    passedArguments,
    pathMember,
    settledTest,
    unview,
    UNKNOWN_AT_GENERATION,
    withPathValues,
    type GenerationValue,
} from "./engine.js";
import { runtimeProfileConstructionIntrinsics } from "../compiler/runtime-construction.js";
import {
    closedGenerationValue,
    formattedLiftedHoleValue,
    liftedBuilderVariants,
    liftedTemplateStageVariants,
    liftedUniformName,
    liftShaderStageExpression,
    liftVariantWgslHoles,
    registerLiftedUniform,
    shaderSourceValue,
    withReachingExpressions,
    type LiftedBuilderVariant,
    type LiftedStageVariant,
} from "./shader-builders.js";
import type { ShaderStage } from "../shader-ir.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import { accessorNames, hasEffects, type AccessorReads } from "./effects.js";
import {
    rewriteFunction,
    rewriter,
    substituteLocals,
    walker,
    walkFunction,
} from "./walk.js";

/** At most this many creations, the product of the outcomes, split one call. */
const MAX_ARMS = 16;

/** At most this many call sites or per-site arms may specialize a single material helper or call-site-paired split. */
const MAX_CALL_SITE_ARMS = 512;

/** Total arm ceiling across all call sites of one multi-site material factory. */
const MAX_TOTAL_CALL_SITE_ARMS = 1024;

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
        paths: [
            ["vertexSource"],
            ["fragmentSource"],
            ["attributes"],
            ["blendMode"],
            ["depthWrite"],
            ["depthBias"],
            ["depthBiasSlopeScale"],
            ["backFaceCulling"],
            ["needAlphaBlending"],
            ["depthOnlyFragment"],
            ["storageBuffers"],
            ["samplers"],
        ],
        ignored: ["name"],
    },
    createEffectWrapper: {
        paths: [["fragmentWGSL"]],
        ignored: ["name"],
    },
};

/** An outcome of a selector: one of its values, a record present, or a non-nullish scalar present. */
type Outcome = GenerationValue | typeof PRESENT | typeof PRESENT_SCALAR;
const PRESENT = Symbol("present");
const PRESENT_SCALAR = Symbol("present-scalar");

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
    readonly callValues?: readonly Outcome[];
    /** When set, binds this expression directly via `withPathValues`'s expression map (e.g. a boolean comparison arg). */
    readonly expression?: IrExpression;
    /**
     * When set on a `[true, false]` selector whose original type was `boolean | undefined`,
     * `"truthy"` treats `undefined` as `false` (`read !== true`), and `"not-false"` treats
     * `undefined` as `true` (`read !== false`).
     */
    readonly optionalBooleanMode?: "truthy" | "not-false";
    /** True when the final property along `path` is required and non-undefined on its non-nullish parent type. */
    readonly requiredOnPresent?: boolean;
}

/**
 * Splits each creation whose composed option paths or prepared arguments
 * generation knows per outcome of selectors in scope (loop elements,
 * call-site primitives, callback elements, or finite parameter values).
 */
/** The active program's layout table during `splitCreationCases`, so synthetic layouts register cleanly. */
let activeProgramLayouts: IrLayout[] | undefined;

function registerSyntheticLayout(
    site: ts.Node,
    fields: readonly { readonly name: string; readonly type: ts.Type }[],
): IrLayout {
    const layout: IrLayout = {
        id: activeProgramLayouts ? activeProgramLayouts.length : -1,
        kind: "literal",
        site,
        fields: [...fields],
    };
    activeProgramLayouts?.push(layout);
    return layout;
}

export function splitCreationCases(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    activeProgramLayouts = program.layouts;
    try {
        splitCallSites(program, checker, "direct");
        const reads = accessorNames(program);
        const storedThrough = localsStoredThrough(
            program.functions.map((fn) => fn.body),
        );
        const walked = walkedLists(program);
        const catalog = closedInterfaceCatalog(program, checker);
        const wrappers = shaderMaterialWrappers(program);
        const wrapperCallers = oneHopWrapperFunctions(program, wrappers);
        const loopSelectorCache = new Map<
            IrStatement & { kind: "for-of" },
            Selector | undefined
        >();
        const depsCache = new Map<
            IrFunction,
            ReadonlyMap<IrLocal, readonly IrExpression[]>
        >();
        // First pass: split direct engine creations, calls to options-forwarding
        // material wrappers, and calls to 1-hop wrapper helpers whose arguments
        // depend on finite selectors in scope.
        for (const fn of program.functions) {
            const loops = enclosingLoops(fn.body);
            const declared = declaredCreations(fn.body);
            const splitHandles = new Map<IrLocal, readonly Arm[]>();
            const calls = callSelectors(fn, checker);
            const callbacks = callbackSelectors(fn, walked);
            let parameters: readonly Selector[] | undefined;
            rewriteFunction(fn, (expression) => {
                const target = creationTarget(
                    expression,
                    wrappers,
                    wrapperCallers,
                );
                let split: Split | undefined;
                if (target && target.prepared.length > 0) {
                    const enclosing = loops.get(expression);
                    const loopSels =
                        enclosing && enclosing.length > 0
                            ? loopSelectors(
                                  enclosing,
                                  storedThrough,
                                  loopSelectorCache,
                              )
                            : [];
                    const paramSels =
                        target.composed || target.isHelper
                            ? (parameters ??= parameterSelectors(
                                  fn,
                                  checker,
                                  storedThrough,
                                  catalog,
                              ))
                            : [];
                    const groups: (readonly Selector[])[] = [];
                    if (loopSels.length > 0) groups.push(loopSels);
                    if (calls.length > 0) groups.push(calls);
                    if (callbacks.length > 0) groups.push(callbacks);
                    if (paramSels.length > 0) groups.push(paramSels);
                    if (groups.length > 0)
                        split = splitPathCreation(
                            fn,
                            expression,
                            target.prepared,
                            {
                                checker,
                                reads,
                                depsCache,
                                ...(target.composed
                                    ? { composed: target.composed }
                                    : {}),
                                ...(target.isHelper
                                    ? { helperCall: true }
                                    : {}),
                                selectors: mergeSelectors(groups),
                            },
                        );
                }
                split ??= handleSplit(expression, splitHandles);
                if (!split) return undefined;
                const local = declared.get(expression);
                if (local && split.arms.length > 1)
                    splitHandles.set(local, split.arms);
                return selection(
                    expression,
                    split.arms,
                    split.creations,
                    checker,
                );
            });
        }
        // Specialize local helper closures that forward constant option records
        // into multi-creation shader factories (e.g. resolving conditional spreads
        // before per-call-site specialization of the factory).
        specializeFactoryCallers(program, checker, reads, wrappers);
        // Second pass: specialize directly-called functions (and their immediate
        // local closures) whose remaining shader/effect/wrapper creations still
        // depend on per-call-site option objects or parameters.
        splitCreationsByCallSites(
            program,
            checker,
            reads,
            storedThrough,
            catalog,
            wrappers,
            wrapperCallers,
            depsCache,
        );
        // Specialize any remaining `createShaderMaterial` calls whose stages
        // contain guarded or symbolic shader builders (e.g. after helper inlining).
        splitGuardedShaderStages(program, checker, reads);
        // Now split options-forwarding wrappers (e.g. `createSilhouetteMaterial`)
        // across all their specialized call sites.
        const forwardingSites = splitCallSites(program, checker, "forwarding");
        // Finally, specialize `createShaderMaterial` creations whose options come
        // from a WeakMap recipe registry populated by a call-site-split wrapper.
        splitWeakMapRecipeCreations(program, checker, reads, forwardingSites);
    } finally {
        activeProgramLayouts = undefined;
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
interface ForwardedCallSiteInfo {
    readonly siteParam: IrLocal;
    readonly origParams: readonly IrLocal[];
    readonly calls: readonly (IrExpression & { kind: "call" })[];
}

function splitCallSites(
    program: IrProgram,
    checker: ts.TypeChecker,
    mode: "direct" | "forwarding" = "direct",
): Map<IrFunction, ForwardedCallSiteInfo> {
    const info = new Map<IrFunction, ForwardedCallSiteInfo>();
    let sites = new Map([
        ...directCalls(program),
        ...localCalledFunctions(program),
    ]);
    const candidates = [...sites.keys()];
    const taken = takenAsMaterial(program);
    let next =
        Math.max(
            0,
            ...program.functions.flatMap((fn) => [
                ...fn.locals.map((local) => local.id),
                ...fn.parameters.map((parameter) => parameter.local.id),
            ]),
        ) + 1;
    for (const fn of candidates) {
        const calls = sites.get(fn);
        if (!calls) continue;
        if (
            fn.async ||
            fn.generator ||
            calls.length < 2 ||
            calls.length > MAX_CALL_SITE_ARMS ||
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
        const forwardsOptions = creations.some((creation) =>
            optionsForwardsParameter(creation, fn),
        );
        if (mode === "direct" && forwardsOptions) continue;
        if (mode === "forwarding" && !forwardsOptions) continue;
        if (
            mode === "direct" &&
            creations.some((creation) => {
                if (creation.kind !== "call") return false;
                const name = engineCallName(creation);
                const composed = name ? COMPOSED_OPTIONS[name] : undefined;
                if (!composed) return false;
                const optionsArg = creation.arguments[0];
                const options = optionsArg && unview(optionsArg.value);
                return (
                    (options?.kind === "object" ||
                        options?.kind === "object-members") &&
                    !composedKnown(options, composed.paths, checker)
                );
            })
        )
            continue;
        if (!forwardsOptions && calls.length > MAX_ARMS) continue;
        const setters = materialSetters(fn, creations);
        if (
            !forwardsOptions &&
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
        if (forwardsOptions) {
            info.set(fn, {
                siteParam: site,
                origParams: parameters,
                calls: calls.filter(
                    (c): c is IrExpression & { kind: "call" } =>
                        c.kind === "call",
                ),
            });
        }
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
                    const copy: IrExpression =
                        expression.kind === "call"
                            ? {
                                  ...expression,
                                  arguments: expression.arguments.map(
                                      (arg) => ({
                                          ...arg,
                                          value: { ...arg.value },
                                      }),
                                  ),
                              }
                            : { ...expression };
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
        sites = new Map([
            ...directCalls(program),
            ...localCalledFunctions(program),
        ]);
    }
    return info;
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

/** Whether a `createShaderMaterial(options)` call forwards a parameter of `fn` directly as its options. */
function optionsForwardsParameter(
    creation: IrExpression,
    fn: IrFunction,
): boolean {
    if (
        creation.kind !== "call" ||
        engineCallName(creation) !== "createShaderMaterial"
    )
        return false;
    const options = creation.arguments[0];
    if (!options || options.spread) return false;
    const raw = unview(options.value);
    return (
        raw.kind === "local" &&
        fn.parameters.some((each) => each.local === raw.local)
    );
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

function possibleConstantOutcomes(
    expr: IrExpression,
    checker: ts.TypeChecker,
    depth = 0,
): readonly (string | number | boolean | null | undefined)[] | undefined {
    const known = closedGenerationValue(expr, checker);
    if (isPrimitive(known) || known === undefined || known === null)
        return [known];
    if (depth >= 4) return undefined;
    const at = unview(expr);
    if (at.kind === "conditional") {
        const left = possibleConstantOutcomes(at.then, checker, depth + 1);
        const right = possibleConstantOutcomes(
            at.otherwise,
            checker,
            depth + 1,
        );
        if (left && right) {
            const combined = [...new Set([...left, ...right])];
            if (combined.length <= MAX_ARMS) return combined;
        }
    }
    return undefined;
}

/**
 * A parameter of a function the program only calls directly, never
 * reassigned, to which every call site passes a primitive (or conditional
 * of primitives) generation knows (`passedArguments`): one outcome per
 * distinct primitive.
 */
function callSelectors(fn: IrFunction, checker: ts.TypeChecker): Selector[] {
    return fn.parameters.flatMap(({ local, rest }) => {
        const passed =
            rest || local.reassigned ? undefined : passedArguments(local);
        const perSite = passed?.map((arg) =>
            possibleConstantOutcomes(arg, checker),
        );
        if (!perSite || perSite.some((v) => v === undefined)) return [];
        const outcomes = [...new Set(perSite.flatMap((v) => v!))];
        if (outcomes.length < 2 || outcomes.length > MAX_ARMS) return [];
        const exact = perSite.every((v) => v!.length === 1)
            ? perSite.map((v) => v![0]!)
            : undefined;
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
                      ...(exact ? { callValues: exact } : {}),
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
    readonly reads: AccessorReads;
    readonly selectors: readonly Selector[];
    readonly depsCache: Map<
        IrFunction,
        ReadonlyMap<IrLocal, readonly IrExpression[]>
    >;
    readonly composed?: ComposedOptions;
    readonly helperCall?: boolean;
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
            (options?.kind !== "object" &&
                options?.kind !== "object-members") ||
            composedKnown(options, split.composed.paths, split.checker)
        )
            return undefined;
        const ignored = split.composed.ignored ?? [];
        const seeds: IrExpression[] = [];
        if (options.kind === "object") {
            for (const [index, field] of options.layout.fields.entries()) {
                const part = options.fields[index];
                if (part && !ignored.includes(field.name)) seeds.push(part);
            }
        } else {
            for (const member of options.members) {
                if (member.kind === "spread") seeds.push(member.value);
                else if (member.kind === "field") {
                    const name = options.layout.fields[member.field]?.name;
                    if (name && !ignored.includes(name))
                        seeds.push(member.value);
                }
            }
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
    } else if (split.helperCall) {
        const seeds: IrExpression[] = [];
        let anyUnknown = false;
        for (const index of prepared) {
            const argument = call.arguments[index];
            if (!argument) continue;
            if (
                closedGenerationValue(argument.value, split.checker) ===
                UNKNOWN_AT_GENERATION
            ) {
                anyUnknown = true;
                seeds.push(argument.value);
            }
        }
        if (!anyUnknown) return undefined;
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
    const hasCallSitePaired = relevant.some(
        (selector) => selector.callValues !== undefined,
    );
    const armLimit = hasCallSitePaired ? MAX_CALL_SITE_ARMS : MAX_ARMS;
    const combinations = outcomeCombinations(relevant, armLimit);
    if (combinations.length > armLimit) return undefined;
    // Only the outcomes under which the creation runs: the last arm takes
    // the others, which never reach it.
    const arms: Arm[] = [];
    const creations: IrExpression[] = [];
    for (const arm of combinations) {
        const built = withPathValues(
            boundParameters(arm),
            () => {
                if (!runsUnder(fn.body, call, split.reads)) return null;
                const walked = walkedLocals(
                    fn.body,
                    call,
                    split.reads,
                    split.checker,
                );
                if (!walked) return null;
                return withPathValues(walked, () =>
                    call.arguments.map((argument, index) => {
                        if (!prepared.includes(index)) return argument;
                        const paths =
                            split.composed && index === prepared[0]
                                ? split.composed.paths
                                : undefined;
                        const value = split.helperCall
                            ? residualHelperArgument(
                                  argument.value,
                                  split.reads,
                                  split.checker,
                              )
                            : residualValue(
                                  argument.value,
                                  split.reads,
                                  split.checker,
                                  paths,
                              );
                        return value && { spread: false, value };
                    }),
                );
            },
            undefined,
            boundExpressions(arm),
        );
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
                    addDeps(statement.local, statement.iterable, []);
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
/** Non-reassigned aliases `const a = param` or `const a = param.prop` inside `fn.body`. */
function localParamAliases(
    fn: IrFunction,
    paramSet: ReadonlySet<IrLocal>,
): Map<
    IrLocal,
    {
        readonly param: IrLocal;
        readonly path: readonly string[];
        readonly base: IrExpression;
    }
> {
    const aliasOf = new Map<
        IrLocal,
        {
            readonly param: IrLocal;
            readonly path: readonly string[];
            readonly base: IrExpression;
        }
    >();
    walker(
        () => {},
        (statement) => {
            if (
                statement.kind !== "declare" ||
                statement.local.reassigned ||
                !statement.initializer
            )
                return;
            const init = unview(statement.initializer);
            if (init.kind === "local" && paramSet.has(init.local)) {
                aliasOf.set(statement.local, {
                    param: init.local,
                    path: [],
                    base: init,
                });
            } else if (
                init.kind === "property" &&
                !init.optional &&
                unview(init.object).kind === "local"
            ) {
                const obj = unview(init.object);
                if (obj.kind === "local" && paramSet.has(obj.local)) {
                    aliasOf.set(statement.local, {
                        param: obj.local,
                        path: [init.name],
                        base: obj,
                    });
                }
            }
        },
    ).block(fn.body);
    return aliasOf;
}

/**
 * For non-reassigned local object literals `const k = { ..., f: opts.x, ...(c ? { g: opts.y } : {}) }`,
 * maps `k -> Map<fieldName, { param, path, baseNode }>` for fields forwarded from a parameter path.
 */
function localObjectForwardedFields(
    fn: IrFunction,
    paramSet: ReadonlySet<IrLocal>,
    aliasOf: ReadonlyMap<
        IrLocal,
        {
            readonly param: IrLocal;
            readonly path: readonly string[];
            readonly base: IrExpression;
        }
    >,
): Map<
    IrLocal,
    Map<
        string,
        {
            readonly param: IrLocal;
            readonly path: readonly string[];
            readonly baseNode: ts.Node;
        }
    >
> {
    const resolveExprPath = (
        expr: IrExpression,
    ):
        | {
              readonly param: IrLocal;
              readonly path: readonly string[];
              readonly baseNode: ts.Node;
          }
        | undefined => {
        let cur = unview(expr);
        if (cur.kind === "logical" && cur.operator === "??")
            cur = unview(cur.left);
        const path: string[] = [];
        while (cur.kind === "property" && !cur.optional && path.length < 2) {
            path.unshift(cur.name);
            cur = unview(cur.object);
        }
        if (cur.kind !== "local") return undefined;
        if (paramSet.has(cur.local))
            return { param: cur.local, path, baseNode: cur.node };
        const alias = aliasOf.get(cur.local);
        if (alias && alias.path.length + path.length <= 2) {
            return {
                param: alias.param,
                path: [...alias.path, ...path],
                baseNode: alias.base.node,
            };
        }
        return undefined;
    };
    const collectFields = (
        expr: IrExpression,
        out: Map<
            string,
            {
                readonly param: IrLocal;
                readonly path: readonly string[];
                readonly baseNode: ts.Node;
            }
        >,
        depth = 0,
    ): void => {
        if (depth > 2) return;
        const at = unview(expr);
        if (at.kind === "object") {
            for (let i = 0; i < at.layout.fields.length; i++) {
                const target = resolveExprPath(at.fields[i]!);
                if (target) out.set(at.layout.fields[i]!.name, target);
            }
        } else if (at.kind === "object-members") {
            for (const member of at.members) {
                if (member.kind === "field") {
                    const target = resolveExprPath(member.value);
                    if (target)
                        out.set(at.layout.fields[member.field]!.name, target);
                } else if (member.kind === "spread") {
                    const sp = unview(member.value);
                    if (sp.kind === "conditional") {
                        collectFields(sp.then, out, depth + 1);
                        collectFields(sp.otherwise, out, depth + 1);
                    } else {
                        collectFields(sp, out, depth + 1);
                    }
                }
            }
        }
    };
    const map = new Map<
        IrLocal,
        Map<
            string,
            {
                readonly param: IrLocal;
                readonly path: readonly string[];
                readonly baseNode: ts.Node;
            }
        >
    >();
    walker(
        () => {},
        (statement) => {
            if (
                statement.kind !== "declare" ||
                statement.local.reassigned ||
                !statement.initializer
            )
                return;
            const at = unview(statement.initializer);
            if (at.kind !== "object" && at.kind !== "object-members") return;
            const fields = new Map<
                string,
                {
                    readonly param: IrLocal;
                    readonly path: readonly string[];
                    readonly baseNode: ts.Node;
                }
            >();
            collectFields(at, fields);
            if (fields.size > 0) map.set(statement.local, fields);
        },
    ).block(fn.body);
    return map;
}

/**
 * For non-reassigned local object literals `const k = { ..., f: expr, ...(cond ? { g: expr } : {}) }`,
 * maps `k -> Map<fieldName, IrExpression[]>` (the field initializer expressions and any enclosing
 * conditional spread tests) so `referencedSelectors` only expands fields a helper actually reads.
 */
function localObjectFieldExpressions(fn: IrFunction): Map<
    IrLocal,
    {
        readonly fields: Map<string, IrExpression[]>;
        readonly spreadLocals: readonly IrLocal[];
    }
> {
    const push = (
        out: Map<string, IrExpression[]>,
        name: string,
        exprs: readonly IrExpression[],
    ): void => {
        let list = out.get(name);
        if (!list) out.set(name, (list = []));
        list.push(...exprs);
    };
    const collect = (
        expr: IrExpression,
        guards: readonly IrExpression[],
        out: Map<string, IrExpression[]>,
        spreadLocals: IrLocal[],
        depth = 0,
    ): boolean => {
        if (depth > 2) return false;
        const at = unview(expr);
        if (at.kind === "object") {
            for (let i = 0; i < at.layout.fields.length; i++) {
                push(out, at.layout.fields[i]!.name, [
                    ...guards,
                    at.fields[i]!,
                ]);
            }
            return true;
        }
        if (at.kind === "object-members") {
            for (const member of at.members) {
                if (member.kind === "field") {
                    push(out, at.layout.fields[member.field]!.name, [
                        ...guards,
                        member.value,
                    ]);
                } else if (member.kind === "spread") {
                    const sp = unview(member.value);
                    if (sp.kind === "conditional") {
                        const nextGuards = [...guards, sp.test];
                        if (
                            !collect(
                                sp.then,
                                nextGuards,
                                out,
                                spreadLocals,
                                depth + 1,
                            ) ||
                            !collect(
                                sp.otherwise,
                                nextGuards,
                                out,
                                spreadLocals,
                                depth + 1,
                            )
                        )
                            return false;
                    } else if (sp.kind === "local" && guards.length === 0) {
                        spreadLocals.push(sp.local);
                    } else if (
                        !(
                            sp.kind === "constant" &&
                            (sp.value === null || sp.value === undefined)
                        ) &&
                        !collect(sp, guards, out, spreadLocals, depth + 1)
                    ) {
                        return false;
                    }
                } else {
                    return false;
                }
            }
            return true;
        }
        return false;
    };
    const map = new Map<
        IrLocal,
        {
            readonly fields: Map<string, IrExpression[]>;
            readonly spreadLocals: readonly IrLocal[];
        }
    >();
    walker(
        () => {},
        (statement) => {
            if (
                statement.kind !== "declare" ||
                statement.local.reassigned ||
                !statement.initializer
            )
                return;
            const at = unview(statement.initializer);
            if (at.kind !== "object" && at.kind !== "object-members") return;
            const fields = new Map<string, IrExpression[]>();
            const spreadLocals: IrLocal[] = [];
            if (
                collect(at, [], fields, spreadLocals) &&
                (fields.size > 0 || spreadLocals.length > 0)
            )
                map.set(statement.local, { fields, spreadLocals });
        },
    ).block(fn.body);
    return map;
}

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
    const selectorParams = new Set(selectors.map((s) => s.parameter));
    const aliasOf = localParamAliases(fn, selectorParams);
    const forwardedObjects = localObjectForwardedFields(
        fn,
        selectorParams,
        aliasOf,
    );
    const fieldExprs = localObjectFieldExpressions(fn);
    const locals = new Set<IrLocal>();
    const reads = new Map<IrLocal, Set<string>>();
    const recordRead = (local: IrLocal, key: string): void => {
        const set = reads.get(local);
        if (set) set.add(key);
        else reads.set(local, new Set([key]));
    };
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
    const scan = (root: IrExpression): void => {
        const narrowForwardedArgs = new Set<IrExpression>();
        walker((expression) => {
            // When a local/property/forwarded object is passed to a pure program helper,
            // record the property paths that helper reads on its parameter.
            if (
                expression.kind === "call" &&
                !expression.arguments.some((arg) => arg.spread)
            ) {
                const callee = resolveDirectCallee(expression);
                if (callee && !callee.async && !callee.generator) {
                    for (let i = 0; i < expression.arguments.length; i++) {
                        const rawArg = expression.arguments[i]!.value;
                        const arg = unview(rawArg);
                        const param = callee.parameters[i];
                        if (!param || param.rest) continue;
                        const subPaths = helperParamPropertyPaths(
                            callee,
                            param.local,
                        );
                        if (arg.kind === "local") {
                            const fwd = forwardedObjects.get(arg.local);
                            const fExprs = fieldExprs.get(arg.local);
                            if (fwd || fExprs) {
                                for (const subPath of subPaths) {
                                    const fieldName = subPath[0]!;
                                    const entry = fwd?.get(fieldName);
                                    if (entry) {
                                        const fullPath = [
                                            ...entry.path,
                                            ...subPath.slice(1),
                                        ];
                                        if (fullPath.length <= 2)
                                            recordRead(
                                                entry.param,
                                                fullPath.join("."),
                                            );
                                    }
                                    const exprs = fExprs?.fields.get(fieldName);
                                    if (exprs) {
                                        for (const ex of exprs) enqueue(ex);
                                    } else if (fExprs) {
                                        for (const spLocal of fExprs.spreadLocals) {
                                            locals.add(spLocal);
                                            recordRead(
                                                spLocal,
                                                subPath.join("."),
                                            );
                                            const spAlias =
                                                aliasOf.get(spLocal);
                                            if (
                                                spAlias &&
                                                spAlias.path.length +
                                                    subPath.length <=
                                                    2
                                            ) {
                                                locals.add(spAlias.param);
                                                recordRead(
                                                    spAlias.param,
                                                    [
                                                        ...spAlias.path,
                                                        ...subPath,
                                                    ].join("."),
                                                );
                                            }
                                        }
                                    }
                                }
                                if (fExprs && subPaths.length > 0) {
                                    narrowForwardedArgs.add(rawArg);
                                    narrowForwardedArgs.add(arg);
                                }
                            }
                            const alias = aliasOf.get(arg.local);
                            const baseLocal = alias ? alias.param : arg.local;
                            const prefix = alias ? alias.path : [];
                            for (const subPath of subPaths) {
                                const fullPath = [...prefix, ...subPath];
                                if (fullPath.length <= 2)
                                    recordRead(baseLocal, fullPath.join("."));
                            }
                        } else if (
                            arg.kind === "property" &&
                            !arg.optional &&
                            unview(arg.object).kind === "local"
                        ) {
                            const obj = unview(arg.object);
                            if (obj.kind === "local") {
                                const alias = aliasOf.get(obj.local);
                                const baseLocal = alias
                                    ? alias.param
                                    : obj.local;
                                const prefix = alias
                                    ? [...alias.path, arg.name]
                                    : [arg.name];
                                for (const subPath of subPaths) {
                                    const fullPath = [...prefix, ...subPath];
                                    if (fullPath.length <= 2)
                                        recordRead(
                                            baseLocal,
                                            fullPath.join("."),
                                        );
                                }
                            }
                        }
                    }
                }
            }
            if (expression.kind === "closure") {
                for (const cap of expression.function.captures) {
                    locals.add(cap);
                    if (!expanded.has(cap)) {
                        expanded.add(cap);
                        const capDeps = deps.get(cap);
                        if (capDeps) for (const dep of capDeps) enqueue(dep);
                    }
                }
                walker((inner) => {
                    const innerChain = inner.kind === "optional-chain";
                    const innerPath: string[] = [];
                    let innerAt: IrExpression = innerChain
                        ? unview(inner.value)
                        : inner;
                    while (
                        innerAt.kind === "property" &&
                        (innerChain || !innerAt.optional) &&
                        innerPath.length < 2
                    ) {
                        innerPath.unshift(innerAt.name);
                        innerAt = unview(innerAt.object);
                    }
                    if (innerAt.kind !== "local") return;
                    locals.add(innerAt.local);
                    recordRead(innerAt.local, innerPath.join("."));
                    const capAlias = aliasOf.get(innerAt.local);
                    if (
                        capAlias &&
                        capAlias.path.length + innerPath.length <= 2
                    ) {
                        locals.add(capAlias.param);
                        recordRead(
                            capAlias.param,
                            [...capAlias.path, ...innerPath].join("."),
                        );
                    }
                }).block(expression.function.body);
                return;
            }
            const isChain = expression.kind === "optional-chain";
            const path: string[] = [];
            let at: IrExpression = isChain
                ? unview(expression.value)
                : expression;
            while (
                at.kind === "property" &&
                (isChain || !at.optional) &&
                path.length < 2
            ) {
                path.unshift(at.name);
                at = unview(at.object);
            }
            if (at.kind !== "local") return;
            locals.add(at.local);
            recordRead(at.local, path.join("."));
            const alias = aliasOf.get(at.local);
            if (alias && alias.path.length + path.length <= 2) {
                locals.add(alias.param);
                recordRead(alias.param, [...alias.path, ...path].join("."));
            }
            if (path.length === 0 && narrowForwardedArgs.has(expression))
                return;
            if (path.length >= 1) {
                const fExprs = fieldExprs.get(at.local);
                if (fExprs) {
                    narrowForwardedArgs.add(at);
                    const exprs = fExprs.fields.get(path[0]!);
                    if (exprs) {
                        for (const ex of exprs) enqueue(ex);
                    } else {
                        for (const spLocal of fExprs.spreadLocals) {
                            locals.add(spLocal);
                            recordRead(spLocal, path.join("."));
                            const spAlias = aliasOf.get(spLocal);
                            if (
                                spAlias &&
                                spAlias.path.length + path.length <= 2
                            ) {
                                locals.add(spAlias.param);
                                recordRead(
                                    spAlias.param,
                                    [...spAlias.path, ...path].join("."),
                                );
                            }
                        }
                    }
                    return;
                }
            }
            if (!expanded.has(at.local)) {
                expanded.add(at.local);
                const localDeps = deps.get(at.local);
                if (localDeps) for (const dep of localDeps) enqueue(dep);
            }
        }).expression(root);
    };
    while (queue.length > 0) scan(queue.pop()!);
    return selectors.filter((selector) =>
        selector.expression
            ? seenExprs.has(selector.expression) ||
              [...seenExprs].some((root) => {
                  let hit = false;
                  walker((each) => {
                      if (each === selector.expression) hit = true;
                  }).expression(root);
                  return hit;
              })
            : selector.bound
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
function runsUnder(
    body: IrBlock,
    call: IrExpression,
    reads: AccessorReads,
): boolean {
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
function knownParts(value: IrExpression, reads: AccessorReads): number {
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
    reads: AccessorReads,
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
        if (resolved.kind === "constant" && resolved.value === known)
            return resolved;
        return generationValueToIr(known, resolved.node, checker) ?? resolved;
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
    const at = unview(value);
    if (
        known !== UNKNOWN_AT_GENERATION &&
        isGenerationList(known) &&
        at.kind !== "array"
    ) {
        const materialized = generationValueToIr(known, value.node, checker);
        if (materialized) return { ...materialized, type: value.type };
    }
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
            const resolved = residualMembers(at, reads, checker, composed);
            return (
                resolved && {
                    ...at,
                    layout: resolved.layout,
                    members: resolved.members,
                }
            );
        }
        case "array": {
            const elements = [];
            for (const element of at.elements) {
                if (element.spread) {
                    const knownSpread = shaderSourceValue(
                        element.value,
                        checker,
                    );
                    if (isGenerationList(knownSpread)) {
                        const converted = knownSpread.map((item) =>
                            generationValueToIr(
                                item,
                                element.value.node,
                                checker,
                            ),
                        );
                        if (converted.every((item) => item !== undefined)) {
                            for (const item of converted)
                                elements.push({ spread: false, value: item });
                            continue;
                        }
                    }
                    const inlinedSpread = expandSpreadArrayCall(
                        element.value,
                        reads,
                        checker,
                    );
                    if (inlinedSpread) {
                        for (const item of inlinedSpread)
                            elements.push({ spread: false, value: item });
                        continue;
                    }
                    const sp = unview(element.value);
                    if (
                        sp.kind === "local" &&
                        !sp.local.reassigned &&
                        !sp.local.captured
                    ) {
                        const init = localInitializer(sp.local);
                        const initResolved = init
                            ? residualValue(init, reads, checker)
                            : undefined;
                        const initArr = initResolved
                            ? unview(initResolved)
                            : undefined;
                        if (
                            initArr?.kind === "array" &&
                            initArr.elements.every(
                                (each) =>
                                    !hasEffects(each.value, false) ||
                                    (each.spread &&
                                        isPureArrayReturnCall(each.value)),
                            )
                        ) {
                            elements.push(...initArr.elements);
                            continue;
                        }
                    }
                }
                const resolved = residualValue(element.value, reads, checker);
                if (!resolved) return undefined;
                // A spread of a literal it resolves is the literal's elements.
                const spread = element.spread ? unview(resolved) : undefined;
                if (spread?.kind === "array") elements.push(...spread.elements);
                else elements.push({ spread: element.spread, value: resolved });
            }
            return { ...at, elements };
        }
        default:
            return value;
    }
}

/** Materializes a `GenerationValue` (primitive, list, or plain record) into an IR literal expression. */
function generationValueToIr(
    value: GenerationValue,
    node: ts.Node,
    checker: ts.TypeChecker,
): IrExpression | undefined {
    if (value === undefined)
        return {
            node,
            type: checker.getUndefinedType(),
            kind: "constant",
            value: undefined,
        };
    if (value === null)
        return {
            node,
            type: checker.getNullType(),
            kind: "constant",
            value: null,
        };
    if (typeof value === "string")
        return { node, type: checker.getStringType(), kind: "constant", value };
    if (typeof value === "number")
        return { node, type: checker.getNumberType(), kind: "constant", value };
    if (typeof value === "boolean")
        return {
            node,
            type: checker.getBooleanType(),
            kind: "constant",
            value,
        };
    if (isGenerationList(value)) {
        const elements: {
            readonly spread: false;
            readonly value: IrExpression;
        }[] = [];
        for (const item of value) {
            const ir = generationValueToIr(item, node, checker);
            if (!ir) return undefined;
            elements.push({ spread: false, value: ir });
        }
        return {
            node,
            type: checker.getAnyType(),
            kind: "array",
            elements,
        };
    }
    if (isGenerationRecord(value)) {
        const entries = Object.entries(value);
        const fields: IrExpression[] = [];
        const layoutFields: {
            readonly name: string;
            readonly type: ts.Type;
        }[] = [];
        for (const [name, entry] of entries) {
            const ir = generationValueToIr(entry, node, checker);
            if (!ir) return undefined;
            layoutFields.push({ name, type: ir.type });
            fields.push(ir);
        }
        return {
            node,
            type: checker.getAnyType(),
            kind: "object",
            layout: registerSyntheticLayout(node, layoutFields),
            fields,
        };
    }
    return undefined;
}

/**
 * An object literal's members with each spread resolved to the data
 * members of the literal it spreads (`residualValue`), appending any fields
 * introduced by spreads onto a cloned layout; undefined where a spread does
 * not resolve to an object literal.
 */
/**
 * Whether `expr` is a pure direct call to a single-return function returning a
 * non-spread array literal of effect-free elements (captures allowed because
 * the call itself is preserved, not inlined).
 */
function isPureArrayReturnCall(expr: IrExpression): boolean {
    const at = unview(expr);
    if (
        at.kind !== "call" ||
        at.arguments.some((a) => a.spread || hasEffects(a.value, false))
    )
        return false;
    const callee = resolveDirectCallee(at);
    if (
        !callee ||
        callee.async ||
        callee.generator ||
        callee.body.statements.length !== 1
    )
        return false;
    const stmt = callee.body.statements[0]!;
    if (stmt.kind !== "return" || !stmt.value) return false;
    const ret = unview(stmt.value);
    return (
        ret.kind === "array" &&
        ret.elements.every((el) => !el.spread && !hasEffects(el.value, false))
    );
}

/**
 * Whether `expr` is a direct call to a pure single-return function returning a
 * fixed-shape non-spread array literal (e.g. uniform-declaration builders whose
 * structure does not branch on their runtime arguments).
 */
function fixedShapeArrayReturn(expr: IrExpression):
    | {
          readonly fn: IrFunction;
          readonly array: IrExpression & { kind: "array" };
      }
    | undefined {
    const at = unview(expr);
    if (at.kind !== "call" || at.arguments.some((a) => a.spread))
        return undefined;
    const callee = resolveDirectCallee(at);
    if (
        !callee ||
        callee.async ||
        callee.generator ||
        callee.parameters.some((p) => p.rest) ||
        callee.captures.length > 0 ||
        callee.body.statements.length !== 1
    )
        return undefined;
    const stmt = callee.body.statements[0]!;
    if (stmt.kind !== "return" || !stmt.value) return undefined;
    const ret = unview(stmt.value);
    if (ret.kind !== "array" || ret.elements.some((el) => el.spread))
        return undefined;
    return { fn: callee, array: ret };
}

/**
 * Expands `...callee(args)` inside an array literal when `callee` is a pure
 * single-return function returning a fixed-shape array literal, substituting
 * `callee`'s parameters with the call's arguments.
 */
function expandSpreadArrayCall(
    expr: IrExpression,
    reads: AccessorReads,
    checker: ts.TypeChecker,
): readonly IrExpression[] | undefined {
    const at = unview(expr);
    if (at.kind !== "call") return undefined;
    const found = fixedShapeArrayReturn(at);
    if (!found) return undefined;
    const subs = new Map<IrLocal, IrExpression>();
    for (let i = 0; i < found.fn.parameters.length; i++) {
        const param = found.fn.parameters[i]!;
        const passed = at.arguments[i]?.value;
        if (passed) {
            subs.set(param.local, passed);
        } else if (param.initializer) {
            subs.set(param.local, substituteLocals(param.initializer, subs));
        } else {
            subs.set(param.local, {
                node: at.node,
                type: checker.getUndefinedType(),
                kind: "constant",
                value: undefined,
            });
        }
    }
    const out: IrExpression[] = [];
    for (const el of found.array.elements) {
        const substituted = substituteLocals(el.value, subs);
        const resolved = residualValue(substituted, reads, checker);
        if (!resolved) return undefined;
        out.push(resolved);
    }
    return out;
}

function residualMembers(
    object: IrExpression & { kind: "object-members" },
    reads: AccessorReads,
    checker: ts.TypeChecker,
    composed?: readonly (readonly string[])[],
    keepUnsettledSpreads = false,
):
    | {
          readonly layout: (IrExpression & {
              kind: "object-members";
          })["layout"];
          readonly members: (IrExpression & {
              kind: "object-members";
          })["members"];
      }
    | undefined {
    const layoutFields = [...object.layout.fields];
    const members: (IrExpression & {
        kind: "object-members";
    })["members"][number][] = [];
    const field = (name: string, value: IrExpression): boolean => {
        let index = layoutFields.findIndex((each) => each.name === name);
        const nested = nestedComposed(composed, name);
        const resolved = nested
            ? residualValue(value, reads, checker, nested)
            : value;
        if (!resolved) return false;
        if (index < 0) {
            index = layoutFields.length;
            layoutFields.push({ name, type: resolved.type });
        }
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
        if (at?.kind !== "object-members") {
            if (keepUnsettledSpreads && spread) {
                members.push({ kind: "spread", value: spread });
                continue;
            }
            return undefined;
        }
        for (const inner of at.members) {
            if (inner.kind === "field") {
                if (!field(at.layout.fields[inner.field]!.name, inner.value))
                    return undefined;
            } else if (keepUnsettledSpreads) {
                members.push(inner);
            } else {
                return undefined;
            }
        }
    }
    const layout =
        layoutFields.length === object.layout.fields.length
            ? object.layout
            : registerSyntheticLayout(object.layout.site, layoutFields);
    return { layout, members };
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
        if (object.kind === "object") {
            const index = object.layout.fields.findIndex(
                (field) => field.name === name,
            );
            const field = index >= 0 ? object.fields[index] : undefined;
            if (!field) return undefined;
            current = field;
        } else if (object.kind === "object-members") {
            let found: IrExpression | undefined;
            for (const member of object.members) {
                if (member.kind === "spread") return undefined;
                if (
                    member.kind === "field" &&
                    object.layout.fields[member.field]?.name === name
                )
                    found = member.value;
            }
            if (!found) return undefined;
            current = found;
        } else {
            return undefined;
        }
    }
    return current;
}

/** Whether generation knows every composed option path present on `options`. */
function composedKnown(
    options: IrExpression,
    paths: readonly (readonly string[])[],
    checker: ts.TypeChecker,
): boolean {
    const root = unview(options);
    if (
        root.kind === "object-members" &&
        root.members.some((member) => member.kind === "spread")
    )
        return false;
    return paths.every((path) => {
        const part = optionAtPath(options, path);
        return (
            !part || shaderSourceValue(part, checker) !== UNKNOWN_AT_GENERATION
        );
    });
}

/**
 * Look up a single property `name` in an argument expression (unwrapping
 * non-reassigned locals and skipping unrelated spreads on `object-members`),
 * returning the field expression, `undefined` when definitely absent, or
 * `UNKNOWN_AT_GENERATION` when the object's shape cannot be determined statically.
 */
function callArgProperty(
    expr: IrExpression,
    name: string,
    depth = 0,
): IrExpression | undefined | typeof UNKNOWN_AT_GENERATION {
    if (depth > 4) return UNKNOWN_AT_GENERATION;
    const at = unview(expr);
    if (at.kind === "constant" && (at.value === undefined || at.value === null))
        return undefined;
    if (at.kind === "local" && !at.local.reassigned) {
        const init = localInitializer(at.local);
        return init
            ? callArgProperty(init, name, depth + 1)
            : UNKNOWN_AT_GENERATION;
    }
    if (at.kind === "call" && !at.arguments.some((a) => a.spread)) {
        const callee = resolveDirectCallee(at);
        if (
            callee &&
            !callee.async &&
            !callee.generator &&
            callee.body.statements.length === 1 &&
            callee.body.statements[0]!.kind === "return" &&
            callee.body.statements[0].value
        )
            return callArgProperty(
                callee.body.statements[0].value,
                name,
                depth + 1,
            );
    }
    if (at.kind === "object") {
        const index = at.layout.fields.findIndex((f) => f.name === name);
        return index >= 0 ? at.fields[index] : undefined;
    }
    if (at.kind === "object-members") {
        for (let i = at.members.length - 1; i >= 0; i--) {
            const member = at.members[i]!;
            if (member.kind === "field") {
                if (at.layout.fields[member.field]!.name === name)
                    return member.value;
                continue;
            }
            if (member.kind !== "spread") return UNKNOWN_AT_GENERATION;
            const spread = unview(member.value);
            if (spread.kind === "conditional") {
                const test = generationValue(spread.test);
                if (test !== UNKNOWN_AT_GENERATION) {
                    const hit = callArgProperty(
                        test ? spread.then : spread.otherwise,
                        name,
                        depth + 1,
                    );
                    if (hit !== undefined) return hit;
                    continue;
                }
                // Unknown condition: safe to skip only if NEITHER branch can set `name`.
                const thenHit = callArgProperty(spread.then, name, depth + 1);
                const elseHit = callArgProperty(
                    spread.otherwise,
                    name,
                    depth + 1,
                );
                if (thenHit === undefined && elseHit === undefined) continue;
                return UNKNOWN_AT_GENERATION;
            }
            const hit = callArgProperty(spread, name, depth + 1);
            if (hit !== undefined) return hit;
        }
        return undefined;
    }
    return UNKNOWN_AT_GENERATION;
}

/**
 * Per-call-site outcomes for `(parameter, path)` when every call site of `fn`
 * passes an object literal (or `undefined`) whose `path` resolves statically.
 * Pairing these `callValues` in `outcomeCombinations` collapses wide option
 * bags from $2^k$ Cartesian products to the actual call-site combinations.
 */
function isRequiredOnPresent(
    parameterType: ts.Type,
    path: readonly string[],
    checker: ts.TypeChecker,
): boolean {
    if (path.length === 0) return false;
    let owner = checker.getNonNullableType(parameterType);
    for (let i = 0; i < path.length; i++) {
        if (
            (owner.flags & ts.TypeFlags.Object) === 0 ||
            checker.isArrayType(owner) ||
            checker.isTupleType(owner)
        )
            return false;
        const prop = owner.getProperty(path[i]!);
        if (!prop) return false;
        const propType = checker.getTypeOfSymbol(prop);
        if (i === path.length - 1) {
            return (
                (prop.flags & ts.SymbolFlags.Optional) === 0 &&
                !nullability(propType).undefined
            );
        }
        owner = checker.getNonNullableType(propType);
    }
    return false;
}

function callSitePathOutcomes(
    parameter: IrLocal,
    path: readonly string[],
    allowPresent: boolean,
    checker: ts.TypeChecker,
    allowRoot = false,
): readonly Outcome[] | undefined {
    if (path.length === 0 && !allowRoot) return undefined;
    const passed = passedArguments(parameter);
    if (!passed || passed.length === 0) return undefined;
    const results: Outcome[] = [];
    for (const arg of passed) {
        let current: IrExpression | undefined | typeof UNKNOWN_AT_GENERATION =
            arg;
        for (const segment of path) {
            if (!current || current === UNKNOWN_AT_GENERATION) break;
            current = callArgProperty(current, segment);
        }
        if (current === UNKNOWN_AT_GENERATION) return undefined;
        if (current === undefined) {
            results.push(undefined);
            continue;
        }
        const known = closedGenerationValue(current, checker);
        if (
            known === undefined ||
            known === null ||
            typeof known === "boolean" ||
            typeof known === "number" ||
            typeof known === "string"
        ) {
            results.push(known);
            continue;
        }
        if (allowPresent) {
            const unwrapped = unview(current);
            if (
                unwrapped.kind === "object" ||
                unwrapped.kind === "object-members"
            ) {
                results.push(PRESENT);
                continue;
            }
            const nonNull = nullability(current.type);
            if (
                !nonNull.undefined &&
                !nonNull.null &&
                recordObjectType(checker, current.type)
            ) {
                results.push(PRESENT);
                continue;
            }
        }
        return undefined;
    }
    return results;
}

function optionalBooleanModeOf(
    fn: IrFunction,
    parameter: IrLocal,
    path: readonly string[],
    aliasOf?: ReadonlyMap<
        IrLocal,
        {
            readonly param: IrLocal;
            readonly path: readonly string[];
            readonly base: IrExpression;
        }
    >,
): "truthy" | "not-false" | undefined {
    const unwrapRead = (expr: IrExpression): IrExpression => {
        let at = unview(expr);
        while (at.kind === "optional-chain") at = unview(at.value);
        return at;
    };
    const matches = (expr: IrExpression): boolean => {
        const parts: string[] = [];
        let at = unwrapRead(expr);
        while (at.kind === "property") {
            parts.unshift(at.name);
            at = unview(at.object);
        }
        if (at.kind !== "local") return false;
        if (
            at.local === parameter &&
            parts.length === path.length &&
            parts.every((name, i) => path[i] === name)
        )
            return true;
        const alias = aliasOf?.get(at.local);
        if (alias && alias.param === parameter) {
            const full = [...alias.path, ...parts];
            return (
                full.length === path.length &&
                full.every((name, i) => path[i] === name)
            );
        }
        return false;
    };
    const truthyReads = new Set<IrExpression>();
    const notFalseReads = new Set<IrExpression>();
    const allReads = new Set<IrExpression>();
    const markTruthy = (e: IrExpression): void => {
        if (matches(e)) truthyReads.add(unwrapRead(e));
    };
    const markNotFalse = (e: IrExpression): void => {
        if (matches(e)) notFalseReads.add(unwrapRead(e));
    };
    const markLogicalOperandsTruthy = (e: IrExpression): void => {
        const at = unview(e);
        if (
            at.kind === "logical" &&
            (at.operator === "&&" || at.operator === "||")
        ) {
            markLogicalOperandsTruthy(at.left);
            markLogicalOperandsTruthy(at.right);
            return;
        }
        if (at.kind === "unary" && at.operator === "!") {
            markLogicalOperandsTruthy(at.operand);
            return;
        }
        markTruthy(at);
    };
    walker(
        (expression) => {
            if (matches(expression)) allReads.add(unwrapRead(expression));
            if (expression.kind === "conditional")
                markLogicalOperandsTruthy(expression.test);
            else if (expression.kind === "unary" && expression.operator === "!")
                markLogicalOperandsTruthy(expression.operand);
            else if (
                expression.kind === "logical" &&
                (expression.operator === "&&" || expression.operator === "||")
            ) {
                markTruthy(expression.left);
            } else if (
                expression.kind === "logical" &&
                expression.operator === "??"
            ) {
                const right = unview(expression.right);
                if (right.kind === "constant" && right.value === false)
                    markTruthy(expression.left);
                else if (right.kind === "constant" && right.value === true)
                    markNotFalse(expression.left);
            } else if (
                expression.kind === "binary" &&
                (expression.operator === "===" || expression.operator === "!==")
            ) {
                const left = unview(expression.left);
                const right = unview(expression.right);
                if (right.kind === "constant" && right.value === true)
                    markTruthy(expression.left);
                else if (left.kind === "constant" && left.value === true)
                    markTruthy(expression.right);
                else if (right.kind === "constant" && right.value === false)
                    markNotFalse(expression.left);
                else if (left.kind === "constant" && left.value === false)
                    markNotFalse(expression.right);
            } else if (
                expression.kind === "call" &&
                expression.callee.kind === "intrinsic" &&
                expression.callee.name === "Boolean" &&
                expression.arguments.length === 1 &&
                !expression.arguments[0]!.spread
            ) {
                markLogicalOperandsTruthy(expression.arguments[0]!.value);
            }
        },
        (statement) => {
            if (statement.kind === "if")
                markLogicalOperandsTruthy(statement.test);
        },
    ).block(fn.body);
    if (allReads.size === 0) return undefined;
    if ([...allReads].every((r) => truthyReads.has(r))) return "truthy";
    if ([...allReads].every((r) => notFalseReads.has(r))) return "not-false";
    return undefined;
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
    catalog?: ClosedInterfaceCatalog,
): Selector[] {
    // A parameter whose every read is a member read's object: nothing
    // stores through it, passes it on or captures it, so a member read at
    // the creation holds what it held at the call.
    const reads = new Map<IrLocal, number>();
    const memberReads = new Map<IrLocal, number>();
    const helperArgReads = new Map<IrLocal, number>();
    const helperCalls: {
        readonly local: IrLocal;
        readonly prefix: readonly string[];
        readonly callee: IrFunction;
        readonly param: IrLocal;
        readonly argExpr: IrExpression;
    }[] = [];
    const count = (counts: Map<IrLocal, number>, local: IrLocal) =>
        counts.set(local, (counts.get(local) ?? 0) + 1);
    const paramSet = new Set([
        ...fn.parameters.filter(({ rest }) => !rest).map((p) => p.local),
        ...fn.captures.filter((local) => !local.reassigned),
    ]);
    const aliasOf = localParamAliases(fn, paramSet);
    const forwardedObjects = localObjectForwardedFields(fn, paramSet, aliasOf);
    walker((expression) => {
        if (expression.kind === "local") count(reads, expression.local);
        else if (expression.kind === "property") {
            const object = unview(expression.object);
            if (object.kind === "local") count(memberReads, object.local);
        } else if (
            expression.kind === "call" &&
            !expression.arguments.some((a) => a.spread)
        ) {
            const callee = resolveDirectCallee(expression);
            if (callee && !callee.async && !callee.generator) {
                for (let i = 0; i < expression.arguments.length; i++) {
                    const arg = unview(expression.arguments[i]!.value);
                    const param = callee.parameters[i];
                    if (
                        !param ||
                        param.rest ||
                        param.local.reassigned ||
                        storedThrough.has(param.local)
                    )
                        continue;
                    if (arg.kind === "local") {
                        count(helperArgReads, arg.local);
                        helperCalls.push({
                            local: arg.local,
                            prefix: [],
                            callee,
                            param: param.local,
                            argExpr: arg,
                        });
                    } else if (
                        arg.kind === "property" &&
                        !arg.optional &&
                        unview(arg.object).kind === "local"
                    ) {
                        const obj = unview(arg.object);
                        if (obj.kind === "local") {
                            helperCalls.push({
                                local: obj.local,
                                prefix: [arg.name],
                                callee,
                                param: param.local,
                                argExpr: obj,
                            });
                        }
                    }
                }
            }
        }
    }).block(fn.body);
    // A destructuring temp `const tmp = param` whose only reads are member reads
    // does not disqualify `param` from being member-only.
    for (const [alias, target] of aliasOf) {
        if (
            target.path.length === 0 &&
            reads.get(alias) === (memberReads.get(alias) ?? 0)
        )
            count(memberReads, target.param);
    }
    // Collect string literals directly compared against each plain `string`
    // parameter (`param === "a"` / `param !== "a"`), so functions dispatching on
    // a finite set of string modes split cleanly without needing a literal union.
    const comparedStrings = new Map<IrLocal, Set<string>>();
    const firstParamRead = new Map<IrLocal, IrExpression>();
    walker((expression) => {
        if (
            expression.kind === "local" &&
            !firstParamRead.has(expression.local)
        )
            firstParamRead.set(expression.local, expression);
        if (
            expression.kind !== "binary" ||
            (expression.operator !== "===" && expression.operator !== "!==")
        )
            return;
        const left = unview(expression.left);
        const right = unview(expression.right);
        const record = (local: IrLocal, other: IrExpression) => {
            if (other.kind !== "constant" || typeof other.value !== "string")
                return;
            let set = comparedStrings.get(local);
            if (!set) comparedStrings.set(local, (set = new Set()));
            set.add(other.value);
        };
        if (left.kind === "local") record(left.local, right);
        else if (right.kind === "local") record(right.local, left);
    }).block(fn.body);
    const candidateLocals: IrLocal[] = [
        ...fn.parameters
            .filter(({ rest }) => !rest)
            .map((parameter) => parameter.local),
        ...fn.captures.filter((local) => !local.reassigned),
    ];
    const parameters = new Set(
        candidateLocals.filter(
            (local) =>
                !local.reassigned &&
                !storedThrough.has(local) &&
                (reads.get(local) ===
                    (memberReads.get(local) ?? 0) +
                        (helperArgReads.get(local) ?? 0) ||
                    passedArguments(local) !== undefined ||
                    finiteScalarValues(
                        checker.getNonNullableType(local.type),
                    ) !== undefined ||
                    catalog?.has(typeSymbol(local.type, checker)!) === true ||
                    ((checker.getNonNullableType(local.type).flags &
                        ts.TypeFlags.String) !==
                        0 &&
                        (comparedStrings.get(local)?.size ?? 0) > 0 &&
                        (comparedStrings.get(local)?.size ?? 0) < MAX_ARMS)),
        ),
    );
    const selectors = new Map<string, Selector>();
    const add = (parameter: IrLocal, path: string[], read: IrExpression) => {
        const key = [parameter.id, ...path].join(".");
        if (selectors.has(key)) return;
        const requiredOnPresent = isRequiredOnPresent(
            parameter.type,
            path,
            checker,
        );
        const outcomes = typeOutcomes(read.type, checker);
        if (outcomes) {
            const siteOutcomes = callSitePathOutcomes(
                parameter,
                path,
                outcomes.includes(PRESENT),
                checker,
                true,
            );
            if (siteOutcomes) {
                selectors.set(key, {
                    parameter,
                    path,
                    read,
                    outcomes: [...new Set(siteOutcomes)],
                    callValues: siteOutcomes,
                    ...(requiredOnPresent ? { requiredOnPresent } : {}),
                });
                return;
            }
            if (
                outcomes.length === 3 &&
                outcomes.includes(true) &&
                outcomes.includes(false) &&
                outcomes.includes(undefined) &&
                (helperArgReads.get(parameter) ?? 0) === 0
            ) {
                const mode = optionalBooleanModeOf(
                    fn,
                    parameter,
                    path,
                    aliasOf,
                );
                if (mode) {
                    selectors.set(key, {
                        parameter,
                        path,
                        read,
                        outcomes: [true, false],
                        optionalBooleanMode: mode,
                        ...(requiredOnPresent ? { requiredOnPresent } : {}),
                    });
                    return;
                }
            }
            selectors.set(key, {
                parameter,
                path,
                read,
                outcomes,
                ...(requiredOnPresent ? { requiredOnPresent } : {}),
            });
            return;
        }
        const siteOutcomes = callSitePathOutcomes(
            parameter,
            path,
            false,
            checker,
        );
        if (siteOutcomes && siteOutcomes.every((v) => v !== PRESENT)) {
            const unique = [...new Set(siteOutcomes)];
            if (unique.length >= 1 && unique.length <= MAX_ARMS) {
                selectors.set(key, {
                    parameter,
                    path,
                    read,
                    outcomes: unique,
                    callValues: siteOutcomes,
                    ...(requiredOnPresent ? { requiredOnPresent } : {}),
                });
                return;
            }
        }
        if (path.length === 0) {
            const sym = typeSymbol(parameter.type, checker);
            const entry = sym ? catalog?.get(sym) : undefined;
            if (entry) {
                const base = firstParamRead.get(parameter) ?? read;
                const propRead: IrExpression = {
                    node: base.node,
                    type:
                        typeof entry.entries[0]!.key === "number"
                            ? checker.getNumberType()
                            : checker.getStringType(),
                    kind: "property",
                    object: base,
                    name: entry.discriminant,
                    optional: false,
                };
                selectors.set(key, {
                    parameter,
                    path: [entry.discriminant],
                    read: propRead,
                    outcomes: entry.entries.map((each) => each.key),
                    bound: new Map(
                        entry.entries.map((each) => [each.key, each.value]),
                    ),
                });
                return;
            }
            const compared = comparedStrings.get(parameter);
            if (compared && compared.size > 0 && compared.size < MAX_ARMS) {
                const sentinel = "\0__other__";
                const list: Outcome[] = [...compared];
                if (!compared.has(sentinel)) list.push(sentinel);
                selectors.set(key, {
                    parameter,
                    path,
                    read: firstParamRead.get(parameter) ?? read,
                    outcomes: list,
                });
            }
        }
    };
    const synthesizeRead = (
        local: IrLocal,
        path: readonly string[],
        node: ts.Node,
        leafType: ts.Type,
        baseNode: ts.Node,
    ): IrExpression => {
        let synth: IrExpression = {
            kind: "local",
            local,
            node: baseNode,
            type: local.type,
        };
        for (let i = 0; i < path.length; i++) {
            const segment = path[i]!;
            const isLast = i === path.length - 1;
            synth = {
                kind: "property",
                object: synth,
                name: segment,
                optional: false,
                node,
                type: isLast ? leafType : checker.getAnyType(),
            };
        }
        return synth;
    };
    walker((expression) => {
        const isChain = expression.kind === "optional-chain";
        const path: string[] = [];
        let at: IrExpression = isChain ? unview(expression.value) : expression;
        while (
            at.kind === "property" &&
            (isChain || !at.optional) &&
            path.length < 2
        ) {
            path.unshift(at.name);
            at = unview(at.object);
        }
        if (at.kind === "local") {
            if (parameters.has(at.local)) {
                add(at.local, path, expression);
            } else if (path.length > 0) {
                const alias = aliasOf.get(at.local);
                if (
                    alias &&
                    parameters.has(alias.param) &&
                    alias.path.length + path.length <= 2
                ) {
                    const fullPath = [...alias.path, ...path];
                    add(
                        alias.param,
                        fullPath,
                        synthesizeRead(
                            alias.param,
                            fullPath,
                            expression.node,
                            expression.type,
                            alias.base.node,
                        ),
                    );
                }
            }
        }
    }).block(fn.body);
    // Also synthesize member selectors for parameters (or parameter properties/aliases/forwarded literals)
    // passed into direct pure helpers (e.g. `grassVertexShaderSource(k)`, `glbSwayVertexPrelude(opts.sway, ...)`).
    for (const { local, prefix, callee, param, argExpr } of helperCalls) {
        const fwd =
            prefix.length === 0 ? forwardedObjects.get(local) : undefined;
        if (fwd) {
            for (const { path, read: calleeRead } of helperParamPropertyReads(
                callee,
                param,
            )) {
                const entry = fwd.get(path[0]!);
                if (!entry || !parameters.has(entry.param)) continue;
                const fullPath = [...entry.path, ...path.slice(1)];
                if (fullPath.length > 2) continue;
                add(
                    entry.param,
                    fullPath,
                    synthesizeRead(
                        entry.param,
                        fullPath,
                        calleeRead.node,
                        calleeRead.type,
                        entry.baseNode,
                    ),
                );
            }
            continue;
        }
        let targetLocal = local;
        let fullPrefix = [...prefix];
        if (!parameters.has(targetLocal)) {
            const alias = aliasOf.get(targetLocal);
            if (!alias || !parameters.has(alias.param)) continue;
            targetLocal = alias.param;
            fullPrefix = [...alias.path, ...fullPrefix];
        }
        for (const { path, read: calleeRead } of helperParamPropertyReads(
            callee,
            param,
        )) {
            const fullPath = [...fullPrefix, ...path];
            if (fullPath.length > 2) continue;
            add(
                targetLocal,
                fullPath,
                synthesizeRead(
                    targetLocal,
                    fullPath,
                    calleeRead.node,
                    calleeRead.type,
                    argExpr.node,
                ),
            );
        }
    }
    // Also detect nullable scalar parameter properties tested against `undefined`
    // (e.g. `const seedTone = opts.instanceSeedTone; seedTone !== undefined`),
    // offering a `[PRESENT_SCALAR, undefined]` presence split.
    walker((expression) => {
        if (
            expression.kind !== "binary" ||
            (expression.operator !== "===" && expression.operator !== "!==")
        )
            return;
        const left = unview(expression.left);
        const right = unview(expression.right);
        const target =
            right.kind === "constant" && right.value === undefined
                ? left
                : left.kind === "constant" && left.value === undefined
                  ? right
                  : undefined;
        if (!target) return;
        let paramLocal: IrLocal | undefined;
        let paramPath: string[] = [];
        let baseNode: ts.Node = target.node;
        if (target.kind === "local") {
            const alias = aliasOf.get(target.local);
            if (alias && alias.path.length > 0 && parameters.has(alias.param)) {
                paramLocal = alias.param;
                paramPath = [...alias.path];
                baseNode = alias.base.node;
            }
        } else if (
            target.kind === "property" &&
            !target.optional &&
            unview(target.object).kind === "local"
        ) {
            const obj = unview(target.object);
            if (obj.kind === "local" && parameters.has(obj.local)) {
                paramLocal = obj.local;
                paramPath = [target.name];
                baseNode = obj.node;
            }
        }
        if (!paramLocal || paramPath.length === 0) return;
        const key = [paramLocal.id, ...paramPath].join(".");
        if (selectors.has(key)) return;
        const absent = nullability(target.type);
        const present = checker.getNonNullableType(target.type);
        if (
            absent.undefined &&
            !absent.null &&
            ((present.flags & ts.TypeFlags.NumberLike) !== 0 ||
                (present.flags & ts.TypeFlags.StringLike) !== 0)
        ) {
            selectors.set(key, {
                parameter: paramLocal,
                path: paramPath,
                read: synthesizeRead(
                    paramLocal,
                    paramPath,
                    target.node,
                    target.type,
                    baseNode,
                ),
                outcomes: [PRESENT_SCALAR, undefined],
            });
        }
    }).block(fn.body);
    // Also collect boolean comparison expressions passed directly as arguments
    // to direct program helpers or initializing a non-reassigned local
    // (e.g. `(opts.spatialJitterRadiusPx ?? 0) > 0`, `const alphaTested = (opts.alphaCutoff ?? 0) > 0`).
    let exprIndex = 0;
    const seenExprNodes = new Set<IrExpression>();
    const maybeAddComparison = (val: IrExpression): void => {
        if (
            seenExprNodes.has(val) ||
            val.kind !== "binary" ||
            (val.operator !== ">" &&
                val.operator !== ">=" &&
                val.operator !== "<" &&
                val.operator !== "<=")
        )
            return;
        if (generationValue(val) !== UNKNOWN_AT_GENERATION) return;
        let param: IrLocal | undefined;
        walker((inner) => {
            if (!param && inner.kind === "local" && parameters.has(inner.local))
                param = inner.local;
        }).expression(val);
        if (!param) return;
        seenExprNodes.add(val);
        selectors.set(`__expr_${exprIndex++}`, {
            parameter: param,
            path: [`__expr_${exprIndex}`],
            read: val,
            outcomes: [true, false],
            expression: val,
        });
    };
    walker(
        (expression) => {
            if (
                expression.kind !== "call" ||
                expression.arguments.some((a) => a.spread)
            )
                return;
            const callee = resolveDirectCallee(expression);
            if (!callee || callee.async || callee.generator) return;
            for (const arg of expression.arguments)
                maybeAddComparison(unview(arg.value));
        },
        (statement) => {
            if (
                statement.kind === "declare" &&
                !statement.local.reassigned &&
                statement.initializer
            )
                maybeAddComparison(unview(statement.initializer));
        },
    ).block(fn.body);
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
    if (present.isUnion()) {
        const unionScalars: Outcome[] = [];
        let hasRecord = false;
        let allSupported = true;
        for (const member of present.types) {
            const memberScalars = finiteScalarValues(member);
            if (memberScalars) {
                for (const s of memberScalars)
                    if (!unionScalars.includes(s)) unionScalars.push(s);
            } else if (recordObjectType(checker, member)) {
                hasRecord = true;
            } else {
                allSupported = false;
                break;
            }
        }
        if (
            allSupported &&
            hasRecord &&
            unionScalars.length > 0 &&
            unionScalars.length <= 8
        )
            return [...unionScalars, PRESENT, ...absences];
    }
    return absences.length > 0 && recordObjectType(checker, present)
        ? [PRESENT, ...absences]
        : undefined;
}

/** One outcome per selector, the selectors below an absent record taking none. */
type Arm = ReadonlyMap<Selector, Outcome>;

function outcomeCombinations(
    selectors: readonly Selector[],
    limit = MAX_ARMS,
    prebound?: ReadonlyMap<IrLocal, GenerationValue>,
): Arm[] {
    let arms: Map<Selector, Outcome>[] = [new Map<Selector, Outcome>()];
    for (const selector of selectors) {
        const next: Map<Selector, Outcome>[] = [];
        const parentPresentInPrebound =
            selector.requiredOnPresent === true &&
            selector.path.length > 0 &&
            prebound !== undefined &&
            (() => {
                let cur: GenerationValue | undefined = prebound.get(
                    selector.parameter,
                );
                for (const seg of selector.path.slice(0, -1)) {
                    if (!isGenerationRecord(cur) || !Object.hasOwn(cur, seg))
                        return false;
                    cur = cur[seg];
                }
                return cur !== null && cur !== undefined;
            })();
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
            const parentPresent =
                parentPresentInPrebound ||
                (selector.requiredOnPresent &&
                    selector.path.length > 0 &&
                    [...arm].some(
                        ([other, outcome]) =>
                            other.parameter === selector.parameter &&
                            other.path.length === selector.path.length - 1 &&
                            other.path.every(
                                (name, index) => selector.path[index] === name,
                            ) &&
                            outcome === PRESENT,
                    ));
            for (const outcome of selector.outcomes) {
                if (parentPresent && outcome === undefined) continue;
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
            if (next.length > limit) return next;
        }
        arms = next;
    }
    return arms;
}

/** Each parameter at the record (or value) an arm fixes its selectors to. */
function boundParameters(arm: Arm): Map<IrLocal, GenerationValue> {
    const values = new Map<IrLocal, GenerationValue>();
    for (const [selector, outcome] of arm) {
        if (selector.expression) continue;
        if (selector.bound) {
            values.set(selector.parameter, selector.bound.get(outcome));
            continue;
        }
        if (selector.path.length === 0) {
            values.set(
                selector.parameter,
                outcome === PRESENT
                    ? markPartialRecord({})
                    : outcome === PRESENT_SCALAR
                      ? markPresentScalar()
                      : outcome,
            );
            continue;
        }
        const root = values.get(selector.parameter);
        const record: Record<string, GenerationValue> = markPartialRecord(
            isGenerationRecord(root) ? { ...root } : {},
        );
        let holder = record;
        for (const name of selector.path.slice(0, -1)) {
            const inner = holder[name];
            const copy: Record<string, GenerationValue> = markPartialRecord(
                isGenerationRecord(inner) ? { ...inner } : {},
            );
            holder[name] = copy;
            holder = copy;
        }
        holder[selector.path[selector.path.length - 1]!] =
            outcome === PRESENT
                ? markPartialRecord({})
                : outcome === PRESENT_SCALAR
                  ? markPresentScalar()
                  : outcome;
        values.set(selector.parameter, record);
    }
    return values;
}

/** Expression-keyed selector bindings in `arm` (e.g. boolean comparison arguments). */
function boundExpressions(arm: Arm): Map<IrExpression, GenerationValue> {
    const values = new Map<IrExpression, GenerationValue>();
    for (const [selector, outcome] of arm) {
        if (
            selector.expression &&
            outcome !== PRESENT &&
            outcome !== PRESENT_SCALAR
        )
            values.set(selector.expression, outcome);
    }
    return values;
}

/** Resolves a direct call to its target `IrFunction` (declared function or non-reassigned closure local). */
function resolveDirectCallee(
    call: IrExpression & { kind: "call" },
): IrFunction | undefined {
    if (call.callee.kind === "function") return call.callee.function;
    if (call.callee.kind === "value") {
        const target = unview(call.callee.value);
        if (target.kind === "closure") return target.function;
        if (target.kind === "local" && !target.local.reassigned) {
            const init = localInitializer(target.local);
            const unwrapped = init && unview(init);
            if (unwrapped?.kind === "closure") return unwrapped.function;
        }
    }
    return undefined;
}

/** Property paths (depth 1-2) read on `param` inside `callee.body` (and 1-hop pure sub-helpers). */
function helperParamPropertyReads(
    callee: IrFunction,
    param: IrLocal,
    depth = 0,
): { readonly path: string[]; readonly read: IrExpression }[] {
    const seen = new Set<string>();
    const out: { readonly path: string[]; readonly read: IrExpression }[] = [];
    const push = (path: string[], read: IrExpression) => {
        if (path.length === 0 || path.length > 2) return;
        const key = path.join(".");
        if (!seen.has(key)) {
            seen.add(key);
            out.push({ path, read });
        }
    };
    const paramPathOf = (expr: IrExpression): string[] | undefined => {
        let cur = unview(expr);
        if (cur.kind === "logical" && cur.operator === "??")
            cur = unview(cur.left);
        const isChain = cur.kind === "optional-chain";
        if (cur.kind === "optional-chain") cur = unview(cur.value);
        const path: string[] = [];
        while (
            cur.kind === "property" &&
            (isChain || !cur.optional) &&
            path.length < 2
        ) {
            path.unshift(cur.name);
            cur = unview(cur.object);
        }
        return cur.kind === "local" && cur.local === param ? path : undefined;
    };
    walker((expression) => {
        const isChain = expression.kind === "optional-chain";
        const path: string[] = [];
        let at: IrExpression = isChain ? unview(expression.value) : expression;
        while (
            at.kind === "property" &&
            (isChain || !at.optional) &&
            path.length < 2
        ) {
            path.unshift(at.name);
            at = unview(at.object);
        }
        if (at.kind === "local" && at.local === param && path.length > 0)
            push(path, expression);
        if (
            depth < 1 &&
            expression.kind === "call" &&
            !expression.arguments.some((a) => a.spread)
        ) {
            const innerCallee = resolveDirectCallee(expression);
            if (
                innerCallee &&
                innerCallee !== callee &&
                !innerCallee.async &&
                !innerCallee.generator
            ) {
                for (let i = 0; i < expression.arguments.length; i++) {
                    const innerParam = innerCallee.parameters[i];
                    if (!innerParam || innerParam.rest) continue;
                    const prefix = paramPathOf(expression.arguments[i]!.value);
                    if (!prefix || prefix.length >= 2) continue;
                    for (const sub of helperParamPropertyReads(
                        innerCallee,
                        innerParam.local,
                        depth + 1,
                    )) {
                        push([...prefix, ...sub.path], sub.read);
                    }
                }
            }
        }
    }).block(callee.body);
    return out;
}

function helperParamPropertyPaths(
    callee: IrFunction,
    param: IrLocal,
): string[][] {
    return helperParamPropertyReads(callee, param).map((each) => each.path);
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
    reads: AccessorReads,
    checker: ts.TypeChecker,
    outExprs?: Map<IrLocal, IrExpression>,
): Map<IrLocal, GenerationValue> | undefined {
    const values = new Map<IrLocal, GenerationValue>();
    const set = (local: IrLocal, value: IrExpression): void => {
        outExprs?.set(local, value);
        const known = withPathValues(values, () =>
            closedGenerationValue(value, checker),
        );
        if (known !== UNKNOWN_AT_GENERATION) {
            values.set(local, known);
            return;
        }
        const partial = withPathValues(values, () =>
            partialGenerationValue(value, local.type, checker),
        );
        if (partial !== UNKNOWN_AT_GENERATION) values.set(local, partial);
        else values.delete(local);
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
            ) {
                values.delete(expression.target.local);
                outExprs?.delete(expression.target.local);
            }
        }).block({ statements: [statement] });
    const walk = (block: IrBlock): "found" | "dead" | "continue" => {
        for (const statement of block.statements) {
            if (statement.kind === "if") {
                const taken = withPathValues(values, () =>
                    settledTest(statement.test, reads),
                );
                if (taken !== undefined) {
                    const branch = taken ? statement.then : statement.otherwise;
                    if (branch) {
                        const result = walk(branch);
                        if (result !== "continue") return result;
                    }
                    continue;
                }
            }
            if (holds(statement)) return "found";
            if (statement.kind === "throw" || statement.kind === "return")
                return "dead";
            if (statement.kind === "block") {
                const result = walk(statement.body);
                if (result !== "continue") return result;
                continue;
            }
            if (statement.kind === "declare" && statement.initializer)
                set(statement.local, statement.initializer);
            else if (
                statement.kind === "expression" &&
                statement.value.kind === "assign" &&
                statement.value.target.kind === "local" &&
                statement.value.operator === undefined &&
                statement.value.target.local.reassigned
            )
                set(statement.value.target.local, statement.value.value);
            else if (
                statement.kind === "expression" &&
                statement.value.kind === "call" &&
                statement.value.callee.kind === "intrinsic" &&
                statement.value.callee.name === "Array.prototype.push" &&
                statement.value.callee.receiver &&
                !statement.value.arguments.some((a) => a.spread)
            ) {
                const target = unview(statement.value.callee.receiver);
                if (target.kind === "local") {
                    const current = values.get(target.local);
                    if (isGenerationList(current)) {
                        const next = [...current];
                        let ok = true;
                        for (const arg of statement.value.arguments) {
                            const v = withPathValues(values, () =>
                                closedGenerationValue(arg.value, checker),
                            );
                            if (v === UNKNOWN_AT_GENERATION) {
                                ok = false;
                                break;
                            }
                            next.push(v);
                        }
                        if (ok) values.set(target.local, next);
                        else values.delete(target.local);
                    }
                }
            } else forget(statement);
        }
        return "continue";
    };
    return walk(body) === "found" ? values : undefined;
}

/** The test an arm's outcomes pass: each selector's read, rebuilt, compared with its outcome. */
function armTest(arm: Arm, checker: ts.TypeChecker): IrExpression {
    const tests = [...arm].map(([selector, outcome]): IrExpression => {
        const read = rebuiltRead(selector.read);
        const node = selector.read.node;
        const type = checker.getBooleanType();
        if (outcome === PRESENT || outcome === PRESENT_SCALAR) {
            const nonNullTest: IrExpression = {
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
            };
            if (outcome === PRESENT_SCALAR) return nonNullTest;
            const hasScalars = selector.outcomes.some(
                (other) =>
                    other !== PRESENT &&
                    other !== PRESENT_SCALAR &&
                    other !== undefined &&
                    other !== null,
            );
            if (!hasScalars) return nonNullTest;
            return {
                node,
                type,
                kind: "logical",
                operator: "&&",
                left: {
                    node,
                    type,
                    kind: "binary",
                    operator: "===",
                    left: {
                        node,
                        type: checker.getStringType(),
                        kind: "unary",
                        operator: "typeof",
                        operand: rebuiltRead(selector.read),
                    },
                    right: {
                        node,
                        type: checker.getStringType(),
                        kind: "constant",
                        value: "object",
                    },
                },
                right: nonNullTest,
            };
        }
        if (selector.optionalBooleanMode === "truthy" && outcome === false) {
            return {
                node,
                type,
                kind: "binary",
                operator: "!==",
                left: read,
                right: {
                    node,
                    type: checker.getBooleanType(),
                    kind: "constant",
                    value: true,
                },
            };
        }
        if (selector.optionalBooleanMode === "not-false" && outcome === true) {
            return {
                node,
                type,
                kind: "binary",
                operator: "!==",
                left: read,
                right: {
                    node,
                    type: checker.getBooleanType(),
                    kind: "constant",
                    value: false,
                },
            };
        }
        return {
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

/** A selector's read as a fresh cloned expression tree for an arm test. */
function rebuiltRead(read: IrExpression): IrExpression {
    const at = unview(read);
    if (at.kind === "optional-chain")
        return { ...at, value: rebuiltRead(at.value) };
    if (at.kind === "property")
        return { ...at, object: rebuiltRead(at.object) };
    if (at.kind === "binary")
        return {
            ...at,
            left: rebuiltRead(at.left),
            right: rebuiltRead(at.right),
        };
    if (at.kind === "logical")
        return {
            ...at,
            left: rebuiltRead(at.left),
            right: rebuiltRead(at.right),
        };
    if (at.kind === "unary") return { ...at, operand: rebuiltRead(at.operand) };
    return { ...at };
}

/** A closed interface/type alias whose only constructed instances in the program are a small set of constant records. */
type ClosedInterfaceCatalog = ReadonlyMap<
    ts.Symbol,
    {
        readonly discriminant: string;
        readonly entries: readonly {
            readonly key: string | number;
            readonly value: Record<string, GenerationValue>;
        }[];
    }
>;

function typeSymbol(
    type: ts.Type,
    checker: ts.TypeChecker,
): ts.Symbol | undefined {
    const nonNull = checker.getNonNullableType(type);
    return nonNull.aliasSymbol ?? nonNull.symbol;
}

/**
 * Discovers closed constant-descriptor interfaces (where every constructed
 * instance of that interface type in the program folds to a plain record
 * with a unique primitive key field, e.g. `key`, `id`, `kind`, `name`).
 */
function closedInterfaceCatalog(
    program: IrProgram,
    checker: ts.TypeChecker,
): ClosedInterfaceCatalog {
    const candidates = new Map<ts.Symbol, Record<string, GenerationValue>[]>();
    const disqualified = new Set<ts.Symbol>();
    for (const fn of program.functions) {
        walker(
            (expression) => {
                if (
                    expression.kind !== "object" &&
                    expression.kind !== "object-members"
                )
                    return;
                const sym = typeSymbol(expression.type, checker);
                if (!sym || disqualified.has(sym)) return;
                if (
                    closedGenerationValue(expression, checker) ===
                    UNKNOWN_AT_GENERATION
                )
                    disqualified.add(sym);
            },
            (statement) => {
                if (
                    statement.kind !== "declare" ||
                    statement.local.reassigned ||
                    !statement.initializer
                )
                    return;
                const nonNull = checker.getNonNullableType(
                    statement.local.type,
                );
                if (!recordObjectType(checker, nonNull)) return;
                const sym = nonNull.aliasSymbol ?? nonNull.symbol;
                if (!sym || disqualified.has(sym)) return;
                const val = closedGenerationValue(
                    statement.initializer,
                    checker,
                );
                if (!isGenerationRecord(val)) return;
                let list = candidates.get(sym);
                if (!list) candidates.set(sym, (list = []));
                list.push(val);
            },
        ).block(fn.body);
    }
    const catalog = new Map<
        ts.Symbol,
        {
            readonly discriminant: string;
            readonly entries: readonly {
                readonly key: string | number;
                readonly value: Record<string, GenerationValue>;
            }[];
        }
    >();
    const preferred = ["key", "id", "kind", "name"];
    for (const [sym, rawList] of candidates) {
        if (disqualified.has(sym)) continue;
        const uniqueByJson = new Map<string, Record<string, GenerationValue>>();
        for (const rec of rawList) {
            const json = JSON.stringify(rec);
            if (!uniqueByJson.has(json)) uniqueByJson.set(json, rec);
        }
        const list = [...uniqueByJson.values()];
        if (list.length < 1 || list.length > MAX_ARMS) continue;
        const firstKeys = Object.keys(list[0]!);
        const orderedKeys = [
            ...preferred.filter((k) => firstKeys.includes(k)),
            ...firstKeys.filter((k) => !preferred.includes(k)),
        ];
        for (const field of orderedKeys) {
            const seen = new Set<string | number>();
            let ok = true;
            const entries: {
                readonly key: string | number;
                readonly value: Record<string, GenerationValue>;
            }[] = [];
            for (const rec of list) {
                const v = rec[field];
                if (typeof v !== "string" && typeof v !== "number") {
                    ok = false;
                    break;
                }
                if (seen.has(v)) {
                    ok = false;
                    break;
                }
                seen.add(v);
                entries.push({ key: v, value: rec });
            }
            if (ok) {
                catalog.set(sym, { discriminant: field, entries });
                break;
            }
        }
    }
    return catalog;
}

/** Functions that directly forward one of their parameters to `createShaderMaterial(param)`. */
function shaderMaterialWrappers(program: IrProgram): Map<IrFunction, number> {
    const wrappers = new Map<IrFunction, number>();
    for (const fn of program.functions) {
        if (fn.async || fn.generator) continue;
        for (const creation of returnedCreations(fn)) {
            if (!optionsForwardsParameter(creation, fn)) continue;
            if (creation.kind !== "call") continue;
            const raw = unview(creation.arguments[0]!.value);
            if (raw.kind !== "local") continue;
            const idx = fn.parameters.findIndex((p) => p.local === raw.local);
            if (idx >= 0) wrappers.set(fn, idx);
        }
    }
    return wrappers;
}

/** Non-async functions whose body directly invokes a `ShaderMaterialWrapper` (1 hop). */
function oneHopWrapperFunctions(
    program: IrProgram,
    wrappers: ReadonlyMap<IrFunction, number>,
): Set<IrFunction> {
    const helpers = new Set<IrFunction>();
    if (wrappers.size === 0) return helpers;
    for (const fn of program.functions) {
        if (fn.async || fn.generator || wrappers.has(fn)) continue;
        let hits = false;
        walker((expression) => {
            if (hits || expression.kind !== "call") return;
            const callee = resolveDirectCallee(expression);
            if (callee && wrappers.has(callee)) hits = true;
        }).block(fn.body);
        if (hits) helpers.add(fn);
    }
    return helpers;
}

function creationTarget(
    expression: IrExpression,
    wrappers: ReadonlyMap<IrFunction, number>,
    wrapperCallers: ReadonlySet<IrFunction>,
):
    | {
          readonly prepared: readonly number[];
          readonly composed?: ComposedOptions;
          readonly isHelper: boolean;
      }
    | undefined {
    const name = engineCallName(expression);
    if (name) {
        const prepared = preparedIndices(name);
        const composed = COMPOSED_OPTIONS[name];
        return prepared.length > 0
            ? {
                  prepared,
                  ...(composed ? { composed } : {}),
                  isHelper: false,
              }
            : undefined;
    }
    if (
        expression.kind === "call" &&
        !expression.arguments.some((a) => a.spread)
    ) {
        const callee = resolveDirectCallee(expression);
        if (callee && wrappers.has(callee)) {
            const composed = COMPOSED_OPTIONS["createShaderMaterial"]!;
            return {
                prepared: [wrappers.get(callee)!],
                composed,
                isHelper: false,
            };
        }
        if (callee && wrapperCallers.has(callee)) {
            return {
                prepared: expression.arguments.map((_, index) => index),
                isHelper: true,
            };
        }
    }
    return undefined;
}

/** Resolves compile-time fields inside an argument passed to a 1-hop material wrapper helper. */
function residualHelperArgument(
    value: IrExpression,
    reads: AccessorReads,
    checker: ts.TypeChecker,
): IrExpression {
    const at = unview(value);
    if (at.kind === "object") {
        const fields = at.fields.map((field) =>
            residualHelperArgument(field, reads, checker),
        );
        return { ...at, fields };
    }
    const known = shaderSourceValue(value, checker);
    if (known !== UNKNOWN_AT_GENERATION) {
        const ir = generationValueToIr(known, value.node, checker);
        if (ir) return ir;
    }
    if (at.kind === "object-members") {
        const resolved = residualMembers(at, reads, checker, undefined, true);
        if (resolved) {
            return {
                ...at,
                layout: resolved.layout,
                members: resolved.members.map((member) =>
                    member.kind === "field"
                        ? {
                              ...member,
                              value: residualHelperArgument(
                                  member.value,
                                  reads,
                                  checker,
                              ),
                          }
                        : member,
                ),
            };
        }
    }
    if (at.kind === "array") {
        const resolved = residualValue(at, reads, checker);
        if (resolved) return resolved;
    }
    return residualValue(value, reads, checker) ?? value;
}

/** The closed property names an object literal (or closed interface type / nullish) may introduce, or undefined if open. */
function closedObjectKeys(
    expr: IrExpression,
    checker?: ts.TypeChecker,
    depth = 0,
): readonly string[] | undefined {
    if (depth > 4) return undefined;
    const at = unview(expr);
    if (at.kind === "constant" && (at.value === null || at.value === undefined))
        return [];
    if (at.kind === "local" && !at.local.reassigned) {
        const init = localInitializer(at.local);
        if (init) {
            const fromInit = closedObjectKeys(init, checker, depth + 1);
            if (fromInit) return fromInit;
        }
    }
    if (at.kind === "conditional") {
        const left = closedObjectKeys(at.then, checker, depth + 1);
        const right = closedObjectKeys(at.otherwise, checker, depth + 1);
        return left && right ? [...new Set([...left, ...right])] : undefined;
    }
    if (at.kind === "object") return at.layout.fields.map((f) => f.name);
    if (at.kind === "object-members") {
        const keys: string[] = [];
        for (const member of at.members) {
            if (member.kind === "field") {
                const name = at.layout.fields[member.field]?.name;
                if (name) keys.push(name);
            } else if (member.kind === "spread") {
                const spreadKeys = closedObjectKeys(
                    member.value,
                    checker,
                    depth + 1,
                );
                if (!spreadKeys) return undefined;
                keys.push(...spreadKeys);
            } else {
                return undefined;
            }
        }
        return [...new Set(keys)];
    }
    if (checker) {
        const nonNull = checker.getNonNullableType(at.type);
        if (
            (nonNull.flags & ts.TypeFlags.Object) !== 0 &&
            !checker.isArrayType(nonNull) &&
            !checker.isTupleType(nonNull) &&
            checker.getIndexTypeOfType(nonNull, ts.IndexKind.String) ===
                undefined &&
            checker.getIndexTypeOfType(nonNull, ts.IndexKind.Number) ===
                undefined &&
            checker.getSignaturesOfType(nonNull, ts.SignatureKind.Call)
                .length === 0
        ) {
            const props = checker.getPropertiesOfType(nonNull);
            if (props.length > 0) return props.map((p) => p.name);
        }
    }
    return undefined;
}

/** Recursively merges two bound-local maps without dropping sibling fields of partial records. */
function mergeBoundMaps(
    base: ReadonlyMap<IrLocal, GenerationValue>,
    extra: ReadonlyMap<IrLocal, GenerationValue>,
): Map<IrLocal, GenerationValue> {
    const mergeValues = (
        a: GenerationValue,
        b: GenerationValue,
    ): GenerationValue => {
        if (isGenerationRecord(a) && isGenerationRecord(b)) {
            const out: Record<string, GenerationValue> = { ...a };
            for (const [k, v] of Object.entries(b)) {
                out[k] = Object.hasOwn(out, k) ? mergeValues(out[k], v) : v;
            }
            return isPartialRecord(a) || isPartialRecord(b)
                ? markPartialRecord(out)
                : out;
        }
        return b;
    };
    const merged = new Map(base);
    for (const [local, value] of extra) {
        merged.set(
            local,
            merged.has(local) ? mergeValues(merged.get(local), value) : value,
        );
    }
    return merged;
}

/**
 * Evaluates as much of `expr` as generation knows, returning a partial record
 * (`markPartialRecord`) when an object literal mixes compile-time and runtime
 * fields (or a non-nullable object/closure value whose presence is known).
 */
function partialGenerationValue(
    expr: IrExpression,
    targetType: ts.Type | undefined,
    checker: ts.TypeChecker,
    depth = 0,
    seen: ReadonlySet<IrLocal> = new Set(),
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const known = closedGenerationValue(expr, checker);
    if (known !== UNKNOWN_AT_GENERATION) return known;
    if (depth > 6) return UNKNOWN_AT_GENERATION;
    const at = unview(expr);
    const onPath = pathMember(at);
    if (onPath) return onPath.value;
    if (at.kind === "local" && !at.local.reassigned && !seen.has(at.local)) {
        const init = localInitializer(at.local);
        if (init) {
            const nextSeen = new Set(seen);
            nextSeen.add(at.local);
            const resolved = partialGenerationValue(
                init,
                targetType ?? at.local.type,
                checker,
                depth + 1,
                nextSeen,
            );
            if (resolved !== UNKNOWN_AT_GENERATION) return resolved;
        }
    }
    if (at.kind === "logical" && at.operator === "??") {
        const left = partialGenerationValue(
            at.left,
            targetType,
            checker,
            depth + 1,
            seen,
        );
        if (left !== UNKNOWN_AT_GENERATION) {
            return left === null || left === undefined
                ? partialGenerationValue(
                      at.right,
                      targetType,
                      checker,
                      depth + 1,
                      seen,
                  )
                : left;
        }
        const right = partialGenerationValue(
            at.right,
            targetType,
            checker,
            depth + 1,
            seen,
        );
        if (
            right !== UNKNOWN_AT_GENERATION &&
            (typeof right === "number" || typeof right === "string")
        )
            return markPresentScalar();
    }
    if (at.kind === "logical" && at.operator === "&&") {
        const left = partialGenerationValue(
            at.left,
            undefined,
            checker,
            depth + 1,
            seen,
        );
        if (left !== UNKNOWN_AT_GENERATION) {
            return isPartialRecord(left) || Boolean(left)
                ? partialGenerationValue(
                      at.right,
                      targetType,
                      checker,
                      depth + 1,
                      seen,
                  )
                : left;
        }
    }
    if (at.kind === "conditional") {
        const taken = settledTest(at.test, false);
        if (taken !== undefined) {
            return partialGenerationValue(
                taken ? at.then : at.otherwise,
                targetType,
                checker,
                depth + 1,
                seen,
            );
        }
    }
    if (
        at.kind === "call" &&
        at.callee.kind === "intrinsic" &&
        at.callee.name === "Object.freeze" &&
        at.arguments.length === 1 &&
        !at.arguments[0]!.spread
    ) {
        return partialGenerationValue(
            at.arguments[0]!.value,
            targetType,
            checker,
            depth + 1,
            seen,
        );
    }
    if (at.kind === "call" && !at.arguments.some((a) => a.spread)) {
        const callee = resolveDirectCallee(at);
        if (
            callee &&
            !callee.async &&
            !callee.generator &&
            !callee.parameters.some((p) => p.rest) &&
            callee.body.statements.length > 0 &&
            callee.body.statements.length <= 16
        ) {
            const callBound = new Map<IrLocal, GenerationValue>();
            for (let i = 0; i < callee.parameters.length; i++) {
                const param = callee.parameters[i]!;
                const arg = at.arguments[i]?.value;
                if (arg) {
                    const v = partialGenerationValue(
                        arg,
                        param.local.type,
                        checker,
                        depth + 1,
                        seen,
                    );
                    if (v !== UNKNOWN_AT_GENERATION)
                        callBound.set(param.local, v);
                } else if (param.initializer) {
                    const v = withPathValues(callBound, () =>
                        partialGenerationValue(
                            param.initializer!,
                            param.local.type,
                            checker,
                            depth + 1,
                            seen,
                        ),
                    );
                    if (v !== UNKNOWN_AT_GENERATION)
                        callBound.set(param.local, v);
                } else {
                    callBound.set(param.local, undefined);
                }
            }
            const evalCalleeBlock = (
                block: IrBlock,
            ):
                | {
                      readonly returned: true;
                      readonly value:
                          GenerationValue | typeof UNKNOWN_AT_GENERATION;
                  }
                | { readonly returned: false }
                | undefined => {
                for (const stmt of block.statements) {
                    if (stmt.kind === "return") {
                        return {
                            returned: true,
                            value: stmt.value
                                ? withPathValues(callBound, () =>
                                      partialGenerationValue(
                                          stmt.value!,
                                          targetType ?? expr.type,
                                          checker,
                                          depth + 1,
                                          seen,
                                      ),
                                  )
                                : undefined,
                        };
                    }
                    if (stmt.kind === "if") {
                        const taken = withPathValues(callBound, () =>
                            settledTest(stmt.test, false),
                        );
                        if (taken === undefined) return undefined;
                        const branch = taken ? stmt.then : stmt.otherwise;
                        if (branch) {
                            const r = evalCalleeBlock(branch);
                            if (!r || r.returned) return r;
                        }
                        continue;
                    }
                    if (stmt.kind === "block") {
                        const r = evalCalleeBlock(stmt.body);
                        if (!r || r.returned) return r;
                        continue;
                    }
                    if (
                        stmt.kind === "declare" &&
                        !stmt.local.reassigned &&
                        stmt.initializer
                    ) {
                        const v = withPathValues(callBound, () =>
                            partialGenerationValue(
                                stmt.initializer!,
                                stmt.local.type,
                                checker,
                                depth + 1,
                                seen,
                            ),
                        );
                        if (v !== UNKNOWN_AT_GENERATION)
                            callBound.set(stmt.local, v);
                        continue;
                    }
                    return undefined;
                }
                return { returned: false };
            };
            const res = evalCalleeBlock(callee.body);
            if (res?.returned && res.value !== UNKNOWN_AT_GENERATION)
                return res.value;
        }
    }
    const fillOmitted = (
        out: Record<string, GenerationValue>,
        type: ts.Type | undefined,
        maybeSet?: ReadonlySet<string>,
    ): void => {
        if (!type) return;
        const nonNull = checker.getNonNullableType(type);
        if (
            (nonNull.flags & ts.TypeFlags.Object) === 0 ||
            checker.isArrayType(nonNull) ||
            checker.isTupleType(nonNull)
        )
            return;
        for (const prop of checker.getPropertiesOfType(nonNull)) {
            if (!Object.hasOwn(out, prop.name) && !maybeSet?.has(prop.name))
                out[prop.name] = undefined;
        }
    };
    if (at.kind === "object") {
        const out: Record<string, GenerationValue> = {};
        const presentKeys = new Set<string>();
        let hasUnknown = false;
        for (const [index, field] of at.layout.fields.entries()) {
            presentKeys.add(field.name);
            const v = partialGenerationValue(
                at.fields[index]!,
                field.type,
                checker,
                depth + 1,
                seen,
            );
            if (v !== UNKNOWN_AT_GENERATION) out[field.name] = v;
            else hasUnknown = true;
        }
        fillOmitted(out, targetType ?? expr.type, presentKeys);
        return hasUnknown ? markPartialRecord(out) : out;
    }
    if (at.kind === "object-members") {
        const out: Record<string, GenerationValue> = {};
        const maybeSetKeys = new Set<string>();
        let hasUnknownSpread = false;
        let hasUnknownField = false;
        for (const member of at.members) {
            if (member.kind === "field") {
                const fieldDef = at.layout.fields[member.field]!;
                maybeSetKeys.delete(fieldDef.name);
                const v = partialGenerationValue(
                    member.value,
                    fieldDef.type,
                    checker,
                    depth + 1,
                    seen,
                );
                if (v !== UNKNOWN_AT_GENERATION) out[fieldDef.name] = v;
                else {
                    delete out[fieldDef.name];
                    maybeSetKeys.add(fieldDef.name);
                    hasUnknownField = true;
                }
            } else if (member.kind === "spread") {
                const spread = unview(member.value);
                if (spread.kind === "conditional") {
                    const testVal = closedGenerationValue(spread.test, checker);
                    const taken =
                        testVal !== UNKNOWN_AT_GENERATION
                            ? Boolean(testVal)
                            : settledTest(spread.test, false);
                    if (taken !== undefined) {
                        const branch = taken ? spread.then : spread.otherwise;
                        const bv = partialGenerationValue(
                            branch,
                            undefined,
                            checker,
                            depth + 1,
                            seen,
                        );
                        if (isGenerationRecord(bv)) {
                            Object.assign(out, bv);
                            for (const k of Object.keys(bv))
                                maybeSetKeys.delete(k);
                            if (isPartialRecord(bv)) {
                                const keys = closedObjectKeys(branch, checker);
                                if (keys) {
                                    for (const k of keys) {
                                        if (!Object.hasOwn(bv, k)) {
                                            delete out[k];
                                            maybeSetKeys.add(k);
                                        }
                                    }
                                    hasUnknownField = true;
                                } else {
                                    hasUnknownSpread = true;
                                }
                            }
                        } else if (bv !== null && bv !== undefined) {
                            const keys = closedObjectKeys(branch, checker);
                            if (keys) {
                                for (const k of keys) {
                                    delete out[k];
                                    maybeSetKeys.add(k);
                                }
                                hasUnknownField = true;
                            } else {
                                hasUnknownSpread = true;
                            }
                        }
                        continue;
                    }
                    const branchKeys = closedObjectKeys(spread, checker);
                    if (branchKeys) {
                        for (const k of branchKeys) {
                            delete out[k];
                            maybeSetKeys.add(k);
                        }
                        hasUnknownField = true;
                    } else {
                        hasUnknownSpread = true;
                    }
                    continue;
                }
                const sv = partialGenerationValue(
                    member.value,
                    undefined,
                    checker,
                    depth + 1,
                    seen,
                );
                if (isGenerationRecord(sv)) {
                    Object.assign(out, sv);
                    for (const k of Object.keys(sv)) maybeSetKeys.delete(k);
                    if (isPartialRecord(sv)) {
                        const keys = closedObjectKeys(member.value, checker);
                        if (keys) {
                            for (const k of keys) {
                                if (!Object.hasOwn(sv, k)) {
                                    delete out[k];
                                    maybeSetKeys.add(k);
                                }
                            }
                            hasUnknownField = true;
                        } else {
                            hasUnknownSpread = true;
                        }
                    }
                } else if (sv !== null && sv !== undefined) {
                    const keys = closedObjectKeys(member.value, checker);
                    if (keys) {
                        for (const k of keys) {
                            delete out[k];
                            maybeSetKeys.add(k);
                        }
                        hasUnknownField = true;
                    } else {
                        hasUnknownSpread = true;
                    }
                }
            } else {
                hasUnknownSpread = true;
            }
        }
        if (!hasUnknownSpread)
            fillOmitted(out, targetType ?? expr.type, maybeSetKeys);
        return hasUnknownSpread || hasUnknownField
            ? markPartialRecord(out)
            : out;
    }
    if (at.kind === "closure") return markPartialRecord({});
    const abs = nullability(expr.type);
    const nonNull = checker.getNonNullableType(expr.type);
    if (
        !abs.undefined &&
        !abs.null &&
        (nonNull.flags & ts.TypeFlags.Object) !== 0 &&
        !checker.isArrayType(nonNull) &&
        !checker.isTupleType(nonNull)
    ) {
        return markPartialRecord({});
    }
    return UNKNOWN_AT_GENERATION;
}

/** Immediate never-reassigned local closures declared in `fn.body`. */
function immediateLocalClosures(
    fn: IrFunction,
): { readonly fn: IrFunction; readonly declExpr: IrExpression }[] {
    const result: {
        readonly fn: IrFunction;
        readonly declExpr: IrExpression;
    }[] = [];
    walker(
        () => undefined,
        (statement) => {
            if (
                statement.kind !== "declare" ||
                statement.local.reassigned ||
                !statement.initializer
            )
                return;
            const init = unview(statement.initializer);
            if (
                init.kind === "closure" &&
                !init.function.async &&
                !init.function.generator
            ) {
                result.push({
                    fn: init.function,
                    declExpr: statement.initializer,
                });
            }
        },
    ).block(fn.body);
    return result;
}

/**
 * Resolves `createShaderMaterial` options under the active `pathValues`,
 * falling back to `liftShaderStageExpression` for `vertexSource`/`fragmentSource`
 * when a stage formats run-time numbers or partial-record numeric lanes into WGSL.
 */
function residualShaderMaterialOptions(
    optionsExpr: IrExpression,
    reads: AccessorReads,
    checker: ts.TypeChecker,
    paths: readonly (readonly string[])[],
): IrExpression | undefined {
    const direct = residualValue(optionsExpr, reads, checker, paths);
    if (direct) return direct;
    const at = unview(optionsExpr);
    if (at.kind !== "object" && at.kind !== "object-members") return undefined;
    const liftedUniformValues: IrExpression[] = [];
    const resolveField = (
        name: string,
        fieldValue: IrExpression,
    ): IrExpression | undefined => {
        const nested = nestedComposed(paths, name);
        const resolved = residualValue(fieldValue, reads, checker, nested);
        if (resolved) return resolved;
        if (name === "vertexSource" || name === "fragmentSource") {
            const stage: ShaderStage =
                name === "vertexSource" ? "vertex" : "fragment";
            const lifted = liftShaderStageExpression(
                fieldValue,
                stage,
                checker,
            );
            if (lifted) {
                liftedUniformValues.push(...lifted.values);
                return {
                    node: fieldValue.node,
                    type: checker.getStringType(),
                    kind: "constant",
                    value: lifted.source,
                };
            }
        }
        return undefined;
    };
    const appendLiftedUniforms = (
        uniformsExpr: IrExpression | undefined,
    ): IrExpression | undefined => {
        if (liftedUniformValues.length === 0) return uniformsExpr;
        const list = uniformsExpr && unview(uniformsExpr);
        if (list?.kind !== "array") return undefined;
        return {
            ...list,
            elements: [
                ...list.elements,
                ...liftedUniformValues.map((value) => ({
                    spread: false,
                    value,
                })),
            ],
        };
    };
    if (at.kind === "object") {
        const fields: IrExpression[] = [];
        let uniformsIndex = -1;
        for (let i = 0; i < at.layout.fields.length; i++) {
            const name = at.layout.fields[i]!.name;
            if (name === "uniforms") uniformsIndex = i;
            const v = resolveField(name, at.fields[i]!);
            if (!v) return undefined;
            fields.push(v);
        }
        if (liftedUniformValues.length > 0) {
            if (uniformsIndex < 0) return undefined;
            const nextUniforms = appendLiftedUniforms(fields[uniformsIndex]);
            if (!nextUniforms) return undefined;
            fields[uniformsIndex] = nextUniforms;
        }
        const rebuilt: IrExpression = { ...at, fields };
        return optionsExpr.kind === "view"
            ? { ...optionsExpr, value: rebuilt }
            : rebuilt;
    }
    const base = residualMembers(at, reads, checker);
    if (!base) return undefined;
    const members: (IrExpression & {
        kind: "object-members";
    })["members"][number][] = [];
    let uniformsMemberIdx = -1;
    for (const member of base.members) {
        if (member.kind !== "field") return undefined;
        const name = base.layout.fields[member.field]!.name;
        const v = resolveField(name, member.value);
        if (!v) return undefined;
        if (name === "uniforms") uniformsMemberIdx = members.length;
        members.push({ ...member, value: v });
    }
    if (liftedUniformValues.length > 0) {
        if (uniformsMemberIdx < 0) return undefined;
        const um = members[uniformsMemberIdx]!;
        if (um.kind !== "field") return undefined;
        const nextUniforms = appendLiftedUniforms(um.value);
        if (!nextUniforms) return undefined;
        members[uniformsMemberIdx] = { ...um, value: nextUniforms };
    }
    const rebuilt: IrExpression = { ...at, layout: base.layout, members };
    return optionsExpr.kind === "view"
        ? { ...optionsExpr, value: rebuilt }
        : rebuilt;
}

/**
 * Like `residualShaderMaterialOptions`, but also handles multi-variant guarded
 * shader builders in `vertexSource` / `fragmentSource` (e.g. `deckVertexSource(cfg)`
 * or `swayPrelude` with `ampJitter > 0`), returning a conditional selection of
 * concrete `createShaderMaterial` calls.
 */
function residualShaderMaterialCallVariants(
    call: IrExpression & { kind: "call" },
    reads: AccessorReads,
    checker: ts.TypeChecker,
    paths: readonly (readonly string[])[],
    maxVariants = 8,
): IrExpression | undefined {
    const optionsExpr = call.arguments[0]?.value;
    if (!optionsExpr) return undefined;
    const single = residualShaderMaterialOptions(
        optionsExpr,
        reads,
        checker,
        paths,
    );
    if (single) {
        const nextArgs = [...call.arguments];
        nextArgs[0] = { spread: false, value: single };
        return { ...call, arguments: nextArgs };
    }
    const at = unview(optionsExpr);
    if (at.kind !== "object" && at.kind !== "object-members") return undefined;

    const baseMembers =
        at.kind === "object-members"
            ? residualMembers(at, reads, checker)
            : undefined;
    if (at.kind === "object-members" && !baseMembers) return undefined;

    const fieldEntries: {
        readonly name: string;
        readonly value: IrExpression;
    }[] =
        at.kind === "object"
            ? at.layout.fields.map((f, i) => ({
                  name: f.name,
                  value: at.fields[i]!,
              }))
            : baseMembers!.members.flatMap((m) =>
                  m.kind === "field"
                      ? [
                            {
                                name: baseMembers!.layout.fields[m.field]!.name,
                                value: m.value,
                            },
                        ]
                      : [],
              );
    if (
        at.kind === "object-members" &&
        fieldEntries.length !== baseMembers!.members.length
    )
        return undefined;

    const stageVariants = new Map<string, readonly LiftedStageVariant[]>();
    const resolvedStatic = new Map<string, IrExpression>();
    let totalVariants = 1;
    for (const { name, value } of fieldEntries) {
        const nested = nestedComposed(paths, name);
        const resolved = residualValue(value, reads, checker, nested);
        if (resolved) {
            resolvedStatic.set(name, resolved);
            continue;
        }
        if (name === "vertexSource" || name === "fragmentSource") {
            const stage: ShaderStage =
                name === "vertexSource" ? "vertex" : "fragment";
            const variants = liftedTemplateStageVariants(
                value,
                stage,
                checker,
                maxVariants,
            );
            if (
                variants &&
                variants.length > 0 &&
                totalVariants * variants.length <= maxVariants
            ) {
                stageVariants.set(name, variants);
                totalVariants *= variants.length;
                continue;
            }
        }
        return undefined;
    }
    if (stageVariants.size === 0) return undefined;

    const stageNames = [...stageVariants.keys()];
    interface Combo {
        readonly guards: readonly {
            readonly test: IrExpression;
            readonly truthy: boolean;
        }[];
        readonly stages: ReadonlyMap<string, LiftedStageVariant>;
    }
    let combos: Combo[] = [{ guards: [], stages: new Map() }];
    for (const name of stageNames) {
        const list = stageVariants.get(name)!;
        const next: Combo[] = [];
        for (const c of combos) {
            for (const v of list) {
                const stages = new Map(c.stages);
                stages.set(name, v);
                next.push({ guards: [...c.guards, ...v.guards], stages });
            }
        }
        combos = next;
    }

    const creations: {
        readonly guards: readonly {
            readonly test: IrExpression;
            readonly truthy: boolean;
        }[];
        readonly creation: IrExpression;
    }[] = [];
    for (const combo of combos) {
        const liftedValues: IrExpression[] = [];
        for (const v of combo.stages.values()) liftedValues.push(...v.values);
        const buildField = (
            name: string,
            orig: IrExpression,
        ): IrExpression | undefined => {
            const sv = combo.stages.get(name);
            if (sv)
                return {
                    node: orig.node,
                    type: checker.getStringType(),
                    kind: "constant",
                    value: sv.source,
                };
            const base = resolvedStatic.get(name)!;
            if (name === "uniforms" && liftedValues.length > 0) {
                const list = unview(base);
                if (list.kind !== "array") return undefined;
                return {
                    ...list,
                    elements: [
                        ...list.elements,
                        ...liftedValues.map((value) => ({
                            spread: false,
                            value,
                        })),
                    ],
                };
            }
            return base;
        };
        let nextOpt: IrExpression;
        if (at.kind === "object") {
            const fields: IrExpression[] = [];
            for (let i = 0; i < at.layout.fields.length; i++) {
                const f = buildField(at.layout.fields[i]!.name, at.fields[i]!);
                if (!f) return undefined;
                fields.push(f);
            }
            nextOpt = { ...at, fields };
        } else {
            const members: (IrExpression & {
                kind: "object-members";
            })["members"][number][] = [];
            for (const m of baseMembers!.members) {
                if (m.kind !== "field") return undefined;
                const f = buildField(
                    baseMembers!.layout.fields[m.field]!.name,
                    m.value,
                );
                if (!f) return undefined;
                members.push({ ...m, value: f });
            }
            nextOpt = { ...at, layout: baseMembers!.layout, members };
        }
        const nextOptArg =
            optionsExpr.kind === "view"
                ? { ...optionsExpr, value: nextOpt }
                : nextOpt;
        const nextArgs = [...call.arguments];
        nextArgs[0] = { spread: false, value: nextOptArg };
        creations.push({
            guards: combo.guards,
            creation: { ...call, arguments: nextArgs },
        });
    }
    if (creations.length === 0) return undefined;
    if (creations.length === 1 && creations[0]!.guards.length === 0)
        return creations[0]!.creation;

    const guardExpr = (
        guards: readonly {
            readonly test: IrExpression;
            readonly truthy: boolean;
        }[],
    ): IrExpression => {
        const parts = guards.map((g): IrExpression => {
            const t = rebuiltRead(g.test);
            return g.truthy
                ? t
                : {
                      node: g.test.node,
                      type: checker.getBooleanType(),
                      kind: "unary",
                      operator: "!",
                      operand: t,
                  };
        });
        return parts.reduce((left, right) => ({
            node: right.node,
            type: checker.getBooleanType(),
            kind: "logical",
            operator: "&&",
            left,
            right,
        }));
    };
    let chain = creations[creations.length - 1]!.creation;
    for (let i = creations.length - 2; i >= 0; i--) {
        const entry = creations[i]!;
        chain = {
            node: call.node,
            type: call.type,
            kind: "conditional",
            test: guardExpr(entry.guards),
            then: entry.creation,
            otherwise: chain,
        };
    }
    return chain;
}

/**
 * Specializes any remaining unresolved `createShaderMaterial` calls whose
 * vertex/fragment stages contain guarded or symbolic shader builders
 * (e.g. after helper inlining into a caller).
 */
function splitGuardedShaderStages(
    program: IrProgram,
    checker: ts.TypeChecker,
    reads: AccessorReads,
): void {
    const composed = COMPOSED_OPTIONS["createShaderMaterial"]!;
    for (const fn of program.functions) {
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "createShaderMaterial" ||
                expression.arguments.length === 0 ||
                expression.arguments[0]!.spread
            )
                return undefined;
            const optionsAt = unview(expression.arguments[0]!.value);
            if (
                (optionsAt.kind !== "object" &&
                    optionsAt.kind !== "object-members") ||
                composedKnown(optionsAt, composed.paths, checker)
            )
                return undefined;
            const walkedExprs = new Map<IrLocal, IrExpression>();
            const walked = walkedLocals(
                fn.body,
                expression,
                reads,
                checker,
                walkedExprs,
            );
            if (!walked) return undefined;
            return withPathValues(walked, () =>
                withReachingExpressions(walkedExprs, () =>
                    residualShaderMaterialCallVariants(
                        expression,
                        reads,
                        checker,
                        composed.paths,
                    ),
                ),
            );
        });
    }
}

/**
 * Specializes local helper closures (called 2..8 times with partial/constant
 * arguments) that invoke a multi-creation shader material factory with
 * conditional option spreads depending on their parameters, so the factory's
 * call-site pass sees each concrete caller configuration directly.
 */
function specializeFactoryCallers(
    program: IrProgram,
    checker: ts.TypeChecker,
    reads: AccessorReads,
    wrappers: ReadonlyMap<IrFunction, number>,
): void {
    const composed = COMPOSED_OPTIONS["createShaderMaterial"]!;
    const factories = new Set<IrFunction>();
    for (const fn of program.functions) {
        if (wrappers.has(fn) || fn.generator) continue;
        let hasUnresolved = false;
        walker((expression) => {
            if (hasUnresolved || expression.kind !== "call") return;
            if (engineCallName(expression) !== "createShaderMaterial") return;
            const optArg = expression.arguments[0];
            const opt =
                optArg && !optArg.spread ? unview(optArg.value) : undefined;
            if (
                (opt?.kind === "object" || opt?.kind === "object-members") &&
                !composedKnown(opt, composed.paths, checker)
            )
                hasUnresolved = true;
        }).block(fn.body);
        if (hasUnresolved) factories.add(fn);
    }
    if (factories.size === 0) return;

    let nextId =
        Math.max(
            0,
            ...program.functions.flatMap((fn) => [
                ...fn.locals.map((local) => local.id),
                ...fn.parameters.map((parameter) => parameter.local.id),
            ]),
        ) + 1;
    const numberType = checker.getNumberType();

    for (const [fn, calls] of localCalledFunctions(program)) {
        if (
            fn.async ||
            fn.generator ||
            factories.has(fn) ||
            wrappers.has(fn) ||
            calls.length < 2 ||
            calls.length > 8 ||
            fn.parameters.some((p) => p.rest) ||
            calls.some(
                (c) =>
                    c.kind !== "call" ||
                    c.arguments.some((a) => a.spread) ||
                    c.arguments.length > fn.parameters.length,
            )
        )
            continue;

        const siteBounds = calls.map((call) => {
            const bound = new Map<IrLocal, GenerationValue>();
            if (call.kind !== "call") return bound;
            for (let j = 0; j < fn.parameters.length; j++) {
                const param = fn.parameters[j]!;
                const passed = call.arguments[j]?.value;
                if (passed) {
                    const v = partialGenerationValue(
                        passed,
                        param.local.type,
                        checker,
                    );
                    if (v !== UNKNOWN_AT_GENERATION) bound.set(param.local, v);
                } else if (param.initializer) {
                    const v = withPathValues(bound, () =>
                        partialGenerationValue(
                            param.initializer!,
                            param.local.type,
                            checker,
                        ),
                    );
                    if (v !== UNKNOWN_AT_GENERATION) bound.set(param.local, v);
                } else {
                    bound.set(param.local, undefined);
                }
            }
            return bound;
        });
        if (!siteBounds.some((b) => b.size > 0)) continue;

        const factoryCalls: (IrExpression & { kind: "call" })[] = [];
        walker((expression) => {
            if (
                expression.kind !== "call" ||
                expression.arguments.some((a) => a.spread)
            )
                return;
            const callee = resolveDirectCallee(expression);
            if (!callee || !factories.has(callee)) return;
            const hasSettledSpread = expression.arguments.some((arg) => {
                const at = unview(arg.value);
                if (at.kind !== "object-members") return false;
                return at.members.some(
                    (m) =>
                        m.kind === "spread" &&
                        unview(m.value).kind === "conditional" &&
                        siteBounds.some((b) =>
                            withPathValues(
                                b,
                                () =>
                                    settledTest(
                                        (
                                            unview(m.value) as IrExpression & {
                                                kind: "conditional";
                                            }
                                        ).test,
                                        reads,
                                    ) !== undefined,
                            ),
                        ),
                );
            });
            if (hasSettledSpread) factoryCalls.push(expression);
        }).block(fn.body);
        if (factoryCalls.length === 0) continue;

        const realSiteParam: IrLocal = {
            id: nextId++,
            name: "callSite",
            type: numberType,
            declaration: fn.declaration,
            function: fn,
            captured: false,
            reassigned: false,
        };
        const siteSelector: Selector = {
            parameter: realSiteParam,
            path: [],
            read: {
                kind: "local",
                local: realSiteParam,
                node: fn.declaration,
                type: numberType,
            },
            outcomes: calls.map((_, i) => i),
        };
        const replacements = new Map<IrExpression, IrExpression>();
        for (const fCall of factoryCalls) {
            const arms: Map<Selector, Outcome>[] = [];
            const creations: IrExpression[] = [];
            for (let siteIndex = 0; siteIndex < calls.length; siteIndex++) {
                const bound = siteBounds[siteIndex]!;
                const nextArgs = withPathValues(bound, () =>
                    fCall.arguments.map((arg) => {
                        const at = unview(arg.value);
                        if (
                            at.kind === "object" ||
                            at.kind === "object-members"
                        )
                            return {
                                spread: false as const,
                                value: residualHelperArgument(
                                    arg.value,
                                    reads,
                                    checker,
                                ),
                            };
                        return arg;
                    }),
                );
                arms.push(new Map([[siteSelector, siteIndex]]));
                creations.push({ ...fCall, arguments: nextArgs });
            }
            replacements.set(fCall, selection(fCall, arms, creations, checker));
        }

        const index = new Map(calls.map((c, i) => [c, i]));
        const origParamCount = fn.parameters.length;
        for (const caller of program.functions) {
            rewriteFunction(caller, (expression) => {
                const at = index.get(expression);
                if (at === undefined || expression.kind !== "call")
                    return undefined;
                const omitted = origParamCount - expression.arguments.length;
                return {
                    ...expression,
                    arguments: [
                        ...expression.arguments,
                        ...Array.from({ length: omitted }, () => ({
                            spread: false as const,
                            value: {
                                kind: "constant" as const,
                                value: undefined,
                                node: expression.node,
                                type: checker.getUndefinedType(),
                            },
                        })),
                        {
                            spread: false as const,
                            value: {
                                kind: "constant" as const,
                                value: at,
                                node: expression.node,
                                type: numberType,
                            },
                        },
                    ],
                };
            });
        }
        fn.parameters.push({ local: realSiteParam, rest: false });
        rewriteFunction(fn, (expression) => replacements.get(expression));
    }
}

/**
 * Specializes directly-called functions (and their immediate local closures)
 * whose shader/effect/wrapper creations still have unknown composed options
 * by binding each call site's known/partial arguments and selecting on a
 * synthetic `callSite` index parameter.
 */
function splitCreationsByCallSites(
    program: IrProgram,
    checker: ts.TypeChecker,
    reads: AccessorReads,
    storedThrough: ReadonlySet<IrLocal>,
    catalog: ClosedInterfaceCatalog,
    wrappers: ReadonlyMap<IrFunction, number>,
    wrapperCallers: ReadonlySet<IrFunction>,
    depsCache: Map<IrFunction, ReadonlyMap<IrLocal, readonly IrExpression[]>>,
): void {
    let nextId =
        Math.max(
            0,
            ...program.functions.flatMap((fn) => [
                ...fn.locals.map((local) => local.id),
                ...fn.parameters.map((parameter) => parameter.local.id),
            ]),
        ) + 1;

    for (let pass = 0; pass < 2; pass++) {
        let changed = false;
        let sites = new Map([
            ...directCalls(program),
            ...localCalledFunctions(program),
        ]);
        const candidates = [...sites.keys()];
        for (const fn of candidates) {
            const calls = sites.get(fn);
            if (!calls) continue;
            if (
                fn.generator ||
                wrappers.has(fn) ||
                calls.length === 0 ||
                calls.length > MAX_CALL_SITE_ARMS ||
                fn.parameters.some((p) => p.rest) ||
                calls.some(
                    (c) =>
                        c.kind !== "call" ||
                        c.arguments.some((a) => a.spread) ||
                        c.arguments.length > fn.parameters.length,
                )
            ) {
                continue;
            }

            const owners: {
                readonly ownerFn: IrFunction;
                readonly outerDecl?: IrExpression;
            }[] = [
                { ownerFn: fn },
                ...immediateLocalClosures(fn).map((c) => ({
                    ownerFn: c.fn,
                    outerDecl: c.declExpr,
                })),
            ];

            const unresolved: {
                readonly ownerFn: IrFunction;
                readonly outerDecl?: IrExpression;
                readonly call: IrExpression & { kind: "call" };
                readonly target: NonNullable<ReturnType<typeof creationTarget>>;
            }[] = [];

            for (const { ownerFn, outerDecl } of owners) {
                walker((expression) => {
                    if (expression.kind !== "call") return;
                    const target = creationTarget(
                        expression,
                        wrappers,
                        wrapperCallers,
                    );
                    if (!target) return;
                    if (target.composed) {
                        const optionsArg =
                            expression.arguments[target.prepared[0]!];
                        const options = optionsArg && unview(optionsArg.value);
                        if (
                            (options?.kind !== "object" &&
                                options?.kind !== "object-members") ||
                            composedKnown(
                                options,
                                target.composed.paths,
                                checker,
                            )
                        )
                            return;
                        unresolved.push({
                            ownerFn,
                            ...(outerDecl ? { outerDecl } : {}),
                            call: expression,
                            target,
                        });
                    } else if (target.isHelper) {
                        const anyUnknown = target.prepared.some((idx) => {
                            const arg = expression.arguments[idx];
                            return (
                                arg !== undefined &&
                                closedGenerationValue(arg.value, checker) ===
                                    UNKNOWN_AT_GENERATION
                            );
                        });
                        if (anyUnknown)
                            unresolved.push({
                                ownerFn,
                                ...(outerDecl ? { outerDecl } : {}),
                                call: expression,
                                target,
                            });
                    }
                }).block(ownerFn.body);
            }
            if (unresolved.length === 0) continue;

            const siteBounds: Map<IrLocal, GenerationValue>[] = calls.map(
                (call) => {
                    const bound = new Map<IrLocal, GenerationValue>();
                    if (call.kind !== "call") return bound;
                    for (let j = 0; j < fn.parameters.length; j++) {
                        const param = fn.parameters[j]!;
                        const passed = call.arguments[j]?.value;
                        if (passed) {
                            const v = partialGenerationValue(
                                passed,
                                param.local.type,
                                checker,
                            );
                            if (v !== UNKNOWN_AT_GENERATION)
                                bound.set(param.local, v);
                        } else if (param.initializer) {
                            const v = withPathValues(bound, () =>
                                partialGenerationValue(
                                    param.initializer!,
                                    param.local.type,
                                    checker,
                                ),
                            );
                            if (v !== UNKNOWN_AT_GENERATION)
                                bound.set(param.local, v);
                        } else {
                            bound.set(param.local, undefined);
                        }
                    }
                    return bound;
                },
            );

            const ownerReplacements = new Map<
                IrFunction,
                Map<
                    IrExpression,
                    {
                        readonly arms: readonly Arm[];
                        readonly creations: readonly IrExpression[];
                    }
                >
            >();

            const numberType = checker.getNumberType();
            const sitePlaceholder: IrLocal = {
                id: -1,
                name: "callSite",
                type: numberType,
                declaration: fn.declaration,
                function: fn,
                captured: false,
                reassigned: false,
            };
            const siteSelector: Selector = {
                parameter: sitePlaceholder,
                path: [],
                read: {
                    kind: "local",
                    local: sitePlaceholder,
                    node: fn.declaration,
                    type: numberType,
                },
                outcomes: calls.map((_, i) => i),
            };

            interface LiftedSiteDispatch {
                readonly variantOutcomes: readonly number[];
                readonly variants: readonly LiftedBuilderVariant[];
                readonly maxHoles: number;
            }
            const siteDispatches = new Map<number, LiftedSiteDispatch>();
            let nextSiteOutcome = calls.length;
            const liftedPlaceholders: IrLocal[] = [];
            const ensureLiftedPlaceholder = (slot: number): IrLocal => {
                while (liftedPlaceholders.length <= slot) {
                    const idx = liftedPlaceholders.length;
                    liftedPlaceholders.push({
                        id: -(idx + 2),
                        name: `liftedUniform_${idx}`,
                        type: numberType,
                        declaration: fn.declaration,
                        function: fn,
                        captured: false,
                        reassigned: false,
                    });
                }
                return liftedPlaceholders[slot]!;
            };
            let needsSiteParam = false;

            const findLiftedSiteField = (
                siteCall: IrExpression,
            ):
                | {
                      readonly param: IrLocal;
                      readonly field: string | undefined;
                      readonly variants: readonly LiftedBuilderVariant[];
                  }
                | undefined => {
                if (siteCall.kind !== "call") return undefined;
                for (let j = 0; j < fn.parameters.length; j++) {
                    const passed = siteCall.arguments[j]?.value;
                    if (!passed) continue;
                    const param = fn.parameters[j]!.local;
                    const direct = liftedBuilderVariants(passed, checker);
                    if (direct)
                        return { param, field: undefined, variants: direct };
                    const at = unview(passed);
                    if (at.kind === "object") {
                        for (let f = 0; f < at.layout.fields.length; f++) {
                            const variants = liftedBuilderVariants(
                                at.fields[f]!,
                                checker,
                            );
                            if (variants)
                                return {
                                    param,
                                    field: at.layout.fields[f]!.name,
                                    variants,
                                };
                        }
                    } else if (at.kind === "object-members") {
                        for (const member of at.members) {
                            if (member.kind !== "field") continue;
                            const variants = liftedBuilderVariants(
                                member.value,
                                checker,
                            );
                            if (variants)
                                return {
                                    param,
                                    field: at.layout.fields[member.field]!.name,
                                    variants,
                                };
                        }
                    }
                }
                return undefined;
            };

            const patchBuiltShaderVariant = (
                built0: IrExpression,
                built1: IrExpression,
                variant: LiftedBuilderVariant,
            ): IrExpression | undefined => {
                if (variant.holes.length === 0) return built0;
                if (
                    built0.kind !== "call" ||
                    built1.kind !== "call" ||
                    built0.arguments.length === 0 ||
                    built1.arguments.length === 0
                )
                    return undefined;
                const optArg0 = built0.arguments[0]!.value;
                const optArg1 = built1.arguments[0]!.value;
                const opt0 = unview(optArg0);
                const opt1 = unview(optArg1);
                if (
                    (opt0.kind !== "object" &&
                        opt0.kind !== "object-members") ||
                    (opt1.kind !== "object" && opt1.kind !== "object-members")
                )
                    return undefined;

                const getFieldExpr = (
                    obj: IrExpression & { kind: "object" | "object-members" },
                    name: string,
                ): IrExpression | undefined => {
                    if (obj.kind === "object") {
                        const idx = obj.layout.fields.findIndex(
                            (f) => f.name === name,
                        );
                        return idx >= 0 ? obj.fields[idx] : undefined;
                    }
                    let found: IrExpression | undefined;
                    for (const m of obj.members) {
                        if (
                            m.kind === "field" &&
                            obj.layout.fields[m.field]?.name === name
                        )
                            found = m.value;
                    }
                    return found;
                };

                const uniformsExpr = getFieldExpr(opt0, "uniforms");
                const uniformsList = uniformsExpr && unview(uniformsExpr);
                if (uniformsList?.kind !== "array") return undefined;

                const countExisting = (stage: ShaderStage): number => {
                    const prefix = `bblDynamic${stage === "vertex" ? "Vertex" : "Fragment"}`;
                    let count = 0;
                    for (const el of uniformsList.elements) {
                        const n = liftedUniformName(el.value);
                        if (n?.startsWith(prefix)) count++;
                    }
                    return count;
                };

                const stageEntries: readonly (readonly [
                    ShaderStage,
                    string,
                ])[] = [
                    ["vertex", "vertexSource"],
                    ["fragment", "fragmentSource"],
                ];
                const replacedSources = new Map<string, string>();
                const appendedUniforms: IrExpression[] = [];

                for (const [stage, fieldName] of stageEntries) {
                    const f0 = getFieldExpr(opt0, fieldName);
                    const f1 = getFieldExpr(opt1, fieldName);
                    const s0 = f0 ? unview(f0) : undefined;
                    const s1 = f1 ? unview(f1) : undefined;
                    if (
                        s0?.kind !== "constant" ||
                        typeof s0.value !== "string" ||
                        s1?.kind !== "constant" ||
                        typeof s1.value !== "string"
                    )
                        continue;
                    if (s0.value === s1.value) continue;
                    const lifted = liftVariantWgslHoles(
                        stage,
                        s0.value,
                        s1.value,
                        variant.holes,
                        countExisting(stage),
                    );
                    if (!lifted) return undefined;
                    replacedSources.set(fieldName, lifted.source);
                    for (let k = 0; k < lifted.holeIndices.length; k++) {
                        const slot = lifted.holeIndices[k]!;
                        const placeholder = ensureLiftedPlaceholder(slot);
                        const readExpr: IrExpression = {
                            node: built0.node,
                            type: numberType,
                            kind: "local",
                            local: placeholder,
                        };
                        registerLiftedUniform(
                            readExpr,
                            lifted.uniformNames[k]!,
                        );
                        appendedUniforms.push(readExpr);
                    }
                }
                if (replacedSources.size === 0) return undefined;

                const nextUniforms: IrExpression = {
                    ...uniformsList,
                    elements: [
                        ...uniformsList.elements,
                        ...appendedUniforms.map((value) => ({
                            spread: false,
                            value,
                        })),
                    ],
                };
                let nextOpt: IrExpression;
                if (opt0.kind === "object") {
                    const nextFields = opt0.fields.map((field, idx) => {
                        const name = opt0.layout.fields[idx]!.name;
                        const rep = replacedSources.get(name);
                        if (rep !== undefined) {
                            return {
                                node: field.node,
                                type: checker.getStringType(),
                                kind: "constant" as const,
                                value: rep,
                            };
                        }
                        if (name === "uniforms") return nextUniforms;
                        return field;
                    });
                    nextOpt = { ...opt0, fields: nextFields };
                } else {
                    const nextMembers = opt0.members.map((m) => {
                        if (m.kind !== "field") return m;
                        const name = opt0.layout.fields[m.field]!.name;
                        const rep = replacedSources.get(name);
                        if (rep !== undefined) {
                            return {
                                ...m,
                                value: {
                                    node: m.value.node,
                                    type: checker.getStringType(),
                                    kind: "constant" as const,
                                    value: rep,
                                },
                            };
                        }
                        if (name === "uniforms")
                            return { ...m, value: nextUniforms };
                        return m;
                    });
                    nextOpt = { ...opt0, members: nextMembers };
                }
                const nextOptArg =
                    optArg0.kind === "view"
                        ? { ...optArg0, value: nextOpt }
                        : nextOpt;
                const nextArgs = [...built0.arguments];
                nextArgs[0] = { spread: false, value: nextOptArg };
                return { ...built0, arguments: nextArgs };
            };

            for (const { ownerFn, outerDecl, call, target } of unresolved) {
                const ownerParamSet = new Set([
                    ...ownerFn.parameters.map((p) => p.local),
                    ...(ownerFn !== fn ? ownerFn.captures : []),
                ]);
                const allLocalSels = parameterSelectors(
                    ownerFn,
                    checker,
                    storedThrough,
                    catalog,
                ).filter((s) => ownerParamSet.has(s.parameter));
                const seedArgs: IrExpression[] = [];
                if (target.composed) {
                    const optionsArg = call.arguments[target.prepared[0]!];
                    const options = optionsArg && unview(optionsArg.value);
                    const composedTop = new Set(
                        target.composed.paths.map((p) => p[0]!),
                    );
                    const pushField = (
                        name: string | undefined,
                        value: IrExpression,
                    ) => {
                        if (name && composedTop.has(name)) {
                            seedArgs.push(value);
                        } else if (name === "uniforms") {
                            const u = unview(value);
                            if (u.kind === "array") {
                                for (const el of u.elements)
                                    if (
                                        el.spread &&
                                        !fixedShapeArrayReturn(el.value)
                                    )
                                        seedArgs.push(el.value);
                            } else {
                                seedArgs.push(value);
                            }
                        }
                    };
                    if (options?.kind === "object") {
                        for (let i = 0; i < options.layout.fields.length; i++)
                            pushField(
                                options.layout.fields[i]?.name,
                                options.fields[i]!,
                            );
                    } else if (options?.kind === "object-members") {
                        for (const member of options.members) {
                            if (member.kind === "spread")
                                seedArgs.push(member.value);
                            else if (member.kind === "field")
                                pushField(
                                    options.layout.fields[member.field]?.name,
                                    member.value,
                                );
                        }
                    } else if (optionsArg) {
                        seedArgs.push(optionsArg.value);
                    }
                    for (const i of target.prepared.slice(1)) {
                        const a = call.arguments[i]?.value;
                        if (a) seedArgs.push(a);
                    }
                } else {
                    for (const i of target.prepared) {
                        const a = call.arguments[i]?.value;
                        if (a) seedArgs.push(a);
                    }
                }
                const localParamSels = referencedSelectors(
                    ownerFn,
                    seedArgs,
                    allLocalSels,
                    depsCache,
                );

                const arms: Map<Selector, Outcome>[] = [];
                const creations: IrExpression[] = [];
                let allSitesOk = true;
                const localDispatches = new Map<number, LiftedSiteDispatch>();

                const tryBuild = (
                    bound: ReadonlyMap<IrLocal, GenerationValue>,
                    exprBound?: ReadonlyMap<IrExpression, GenerationValue>,
                ): IrExpression | null | undefined =>
                    withPathValues(
                        bound,
                        () => {
                            let outerWalked:
                                Map<IrLocal, GenerationValue> | undefined;
                            if (outerDecl) {
                                outerWalked = walkedLocals(
                                    fn.body,
                                    outerDecl,
                                    reads,
                                    checker,
                                );
                                if (!outerWalked) return null;
                            }
                            const runInner = ():
                                IrExpression | null | undefined => {
                                if (!runsUnder(ownerFn.body, call, reads))
                                    return null;
                                const walkedExprs = new Map<
                                    IrLocal,
                                    IrExpression
                                >();
                                const walked = walkedLocals(
                                    ownerFn.body,
                                    call,
                                    reads,
                                    checker,
                                    walkedExprs,
                                );
                                if (!walked) return null;
                                const builtArgs = withPathValues(walked, () =>
                                    withReachingExpressions(walkedExprs, () =>
                                        call.arguments.map(
                                            (argument, index) => {
                                                if (
                                                    !target.prepared.includes(
                                                        index,
                                                    )
                                                ) {
                                                    if (
                                                        !engineCallName(call) &&
                                                        target.composed
                                                    ) {
                                                        const argAt = unview(
                                                            argument.value,
                                                        );
                                                        if (
                                                            argAt.kind ===
                                                                "object" ||
                                                            argAt.kind ===
                                                                "object-members"
                                                        ) {
                                                            return {
                                                                spread: false,
                                                                value: residualHelperArgument(
                                                                    argument.value,
                                                                    reads,
                                                                    checker,
                                                                ),
                                                            };
                                                        }
                                                    }
                                                    return argument;
                                                }
                                                if (target.isHelper) {
                                                    return {
                                                        spread: false,
                                                        value: residualHelperArgument(
                                                            argument.value,
                                                            reads,
                                                            checker,
                                                        ),
                                                    };
                                                }
                                                const paths =
                                                    target.composed &&
                                                    index === target.prepared[0]
                                                        ? target.composed.paths
                                                        : undefined;
                                                const value =
                                                    paths &&
                                                    engineCallName(call) ===
                                                        "createShaderMaterial"
                                                        ? residualShaderMaterialOptions(
                                                              argument.value,
                                                              reads,
                                                              checker,
                                                              paths,
                                                          )
                                                        : residualValue(
                                                              argument.value,
                                                              reads,
                                                              checker,
                                                              paths,
                                                          );
                                                return (
                                                    value && {
                                                        spread: false,
                                                        value,
                                                    }
                                                );
                                            },
                                        ),
                                    ),
                                );
                                if (builtArgs.some((a) => !a)) {
                                    if (
                                        target.composed &&
                                        engineCallName(call) ===
                                            "createShaderMaterial"
                                    ) {
                                        const variantBuilt = withPathValues(
                                            walked,
                                            () =>
                                                withReachingExpressions(
                                                    walkedExprs,
                                                    () =>
                                                        residualShaderMaterialCallVariants(
                                                            call,
                                                            reads,
                                                            checker,
                                                            target.composed!
                                                                .paths,
                                                        ),
                                                ),
                                        );
                                        return variantBuilt;
                                    }
                                    return undefined;
                                }
                                return {
                                    ...call,
                                    arguments: builtArgs.filter(
                                        (a) => a !== undefined,
                                    ),
                                };
                            };
                            return outerWalked
                                ? withPathValues(outerWalked, runInner)
                                : runInner();
                        },
                        undefined,
                        exprBound,
                    );

                for (let siteIndex = 0; siteIndex < calls.length; siteIndex++) {
                    const siteBound = siteBounds[siteIndex]!;
                    const direct = tryBuild(siteBound);
                    if (direct === null) continue;
                    if (direct !== undefined) {
                        arms.push(new Map([[siteSelector, siteIndex]]));
                        creations.push(direct);
                        continue;
                    }
                    // Try lifting a runtime shader builder argument (e.g. `vertexSource: deckVertexSource(cfg)`)
                    // into guarded static WGSL variants + lifted runtime uniform parameters.
                    const liftedSite =
                        target.composed &&
                        engineCallName(call) === "createShaderMaterial"
                            ? findLiftedSiteField(calls[siteIndex]!)
                            : undefined;
                    if (liftedSite) {
                        const existingDispatch =
                            siteDispatches.get(siteIndex) ??
                            localDispatches.get(siteIndex);
                        const variantOutcomes =
                            existingDispatch?.variantOutcomes ??
                            liftedSite.variants.map((_, vi) =>
                                vi === 0 ? siteIndex : nextSiteOutcome++,
                            );
                        let liftOk = true;
                        const variantArms: Map<Selector, Outcome>[] = [];
                        const variantCreations: IrExpression[] = [];
                        let maxHoles = 0;
                        for (
                            let vi = 0;
                            vi < liftedSite.variants.length;
                            vi++
                        ) {
                            const variant = liftedSite.variants[vi]!;
                            maxHoles = Math.max(maxHoles, variant.holes.length);
                            const bindSource = (
                                text: string,
                            ): Map<IrLocal, GenerationValue> => {
                                const patch = new Map<
                                    IrLocal,
                                    GenerationValue
                                >();
                                patch.set(
                                    liftedSite.param,
                                    liftedSite.field !== undefined
                                        ? markPartialRecord({
                                              [liftedSite.field]: text,
                                          })
                                        : text,
                                );
                                return mergeBoundMaps(siteBound, patch);
                            };
                            const built0 = tryBuild(bindSource(variant.run0));
                            if (built0 === null) continue;
                            if (built0 === undefined) {
                                liftOk = false;
                                break;
                            }
                            const built1 =
                                variant.holes.length > 0
                                    ? tryBuild(bindSource(variant.run1))
                                    : built0;
                            if (!built1) {
                                liftOk = false;
                                break;
                            }
                            const patched = patchBuiltShaderVariant(
                                built0,
                                built1,
                                variant,
                            );
                            if (!patched) {
                                liftOk = false;
                                break;
                            }
                            variantArms.push(
                                new Map([[siteSelector, variantOutcomes[vi]!]]),
                            );
                            variantCreations.push(patched);
                        }
                        if (liftOk && variantArms.length > 0) {
                            localDispatches.set(siteIndex, {
                                variantOutcomes,
                                variants: liftedSite.variants,
                                maxHoles,
                            });
                            arms.push(...variantArms);
                            creations.push(...variantCreations);
                            continue;
                        }
                    }
                    // Site alone left local selectors unbound (e.g. `alwaysOnTop`
                    // in a nested closure, or a closed-interface parameter like `lane`).
                    const remainingSels = localParamSels.filter((s) => {
                        if (s.expression) {
                            return withPathValues(
                                siteBound,
                                () =>
                                    closedGenerationValue(s.read, checker) ===
                                    UNKNOWN_AT_GENERATION,
                            );
                        }
                        // Skip descendant selectors whose ancestor path is already absent (`null`/`undefined`).
                        if (s.path.length > 1) {
                            let cur: GenerationValue | undefined =
                                siteBound.get(s.parameter);
                            for (let d = 0; d < s.path.length - 1; d++) {
                                if (cur === null || cur === undefined)
                                    return false;
                                if (!isGenerationRecord(cur)) break;
                                if (!Object.hasOwn(cur, s.path[d]!)) {
                                    if (!isPartialRecord(cur)) return false;
                                    break;
                                }
                                cur = cur[s.path[d]!];
                                if (cur === null || cur === undefined)
                                    return false;
                            }
                        }
                        return withPathValues(siteBound, () => {
                            if (
                                closedGenerationValue(s.read, checker) !==
                                UNKNOWN_AT_GENERATION
                            )
                                return false;
                            const onPath = pathMember(s.read);
                            if (
                                onPath &&
                                isPartialRecord(onPath.value) &&
                                s.outcomes.includes(PRESENT)
                            )
                                return false;
                            return true;
                        });
                    });
                    if (remainingSels.length === 0) {
                        allSitesOk = false;
                        break;
                    }
                    const subArmLimit =
                        calls.length >= 2 || siteBound.size > 0
                            ? MAX_CALL_SITE_ARMS
                            : MAX_ARMS;
                    const subArmCandidateLimit =
                        calls.length >= 2 || siteBound.size > 0
                            ? subArmLimit * 4
                            : subArmLimit;
                    const subArms = outcomeCombinations(
                        remainingSels,
                        subArmCandidateLimit,
                        siteBound,
                    );
                    if (subArms.length > subArmCandidateLimit) {
                        allSitesOk = false;
                        break;
                    }
                    let siteSubOk = true;
                    let siteLiveArms = 0;
                    for (const subArm of subArms) {
                        const merged = mergeBoundMaps(
                            siteBound,
                            boundParameters(subArm),
                        );
                        const built = tryBuild(
                            merged,
                            boundExpressions(subArm),
                        );
                        if (built === null) continue;
                        if (built === undefined) {
                            siteSubOk = false;
                            break;
                        }
                        const fullArm = new Map<Selector, Outcome>([
                            [siteSelector, siteIndex],
                            ...subArm,
                        ]);
                        arms.push(fullArm);
                        creations.push(built);
                        siteLiveArms++;
                        if (
                            siteLiveArms > subArmLimit ||
                            arms.length > MAX_TOTAL_CALL_SITE_ARMS
                        ) {
                            siteSubOk = false;
                            break;
                        }
                    }
                    if (!siteSubOk) {
                        allSitesOk = false;
                        break;
                    }
                }

                if (
                    !allSitesOk ||
                    arms.length === 0 ||
                    arms.length > MAX_TOTAL_CALL_SITE_ARMS
                ) {
                    continue;
                }

                for (const [si, d] of localDispatches)
                    siteDispatches.set(si, d);

                // Materialize the single creation when there is only 1 call site, 1 arm, and no lifted params.
                if (
                    arms.length === 1 &&
                    calls.length === 1 &&
                    localDispatches.size === 0
                ) {
                    let map = ownerReplacements.get(ownerFn);
                    if (!map) {
                        map = new Map();
                        ownerReplacements.set(ownerFn, map);
                    }
                    map.set(call, { arms: [], creations });
                    continue;
                }

                needsSiteParam = true;
                let map = ownerReplacements.get(ownerFn);
                if (!map) {
                    map = new Map();
                    ownerReplacements.set(ownerFn, map);
                }
                map.set(call, { arms, creations });
            }

            if (ownerReplacements.size === 0) continue;

            // Allocate real synthetic parameters (`callSite` + any lifted uniform slots)
            // and rewrite every caller of `fn` once.
            let realSiteParam: IrLocal | undefined;
            const realLiftedParams: IrLocal[] = [];
            const maxLiftedSlots = [...siteDispatches.values()].reduce(
                (max, d) => Math.max(max, d.maxHoles),
                0,
            );
            if (needsSiteParam || maxLiftedSlots > 0) {
                if (needsSiteParam) {
                    realSiteParam = {
                        id: nextId++,
                        name: "callSite",
                        type: numberType,
                        declaration: fn.declaration,
                        function: fn,
                        captured: false,
                        reassigned: false,
                    };
                }
                for (let slot = 0; slot < maxLiftedSlots; slot++) {
                    realLiftedParams.push({
                        id: nextId++,
                        name: `liftedUniform_${slot}`,
                        type: numberType,
                        declaration: fn.declaration,
                        function: fn,
                        captured: false,
                        reassigned: false,
                    });
                }

                const buildGuardCondition = (
                    guards: LiftedBuilderVariant["guards"],
                    node: ts.Node,
                ): IrExpression => {
                    const parts = guards.map((g): IrExpression => {
                        const test = rebuiltRead(g.test);
                        return g.truthy
                            ? test
                            : {
                                  node,
                                  type: checker.getBooleanType(),
                                  kind: "unary",
                                  operator: "!",
                                  operand: test,
                              };
                    });
                    return parts.reduce((left, right) => ({
                        node,
                        type: checker.getBooleanType(),
                        kind: "logical",
                        operator: "&&",
                        left,
                        right,
                    }));
                };

                const buildDispatchSelect = (
                    dispatch: LiftedSiteDispatch,
                    node: ts.Node,
                    valueOf: (variantIndex: number) => IrExpression,
                ): IrExpression => {
                    let result = valueOf(dispatch.variants.length - 1);
                    for (let vi = dispatch.variants.length - 2; vi >= 0; vi--) {
                        const guards = dispatch.variants[vi]!.guards;
                        result = {
                            node,
                            type: numberType,
                            kind: "conditional",
                            test: buildGuardCondition(guards, node),
                            then: valueOf(vi),
                            otherwise: result,
                        };
                    }
                    return result;
                };

                const index = new Map(calls.map((call, at) => [call, at]));
                const origParamCount = fn.parameters.length;
                for (const caller of program.functions) {
                    rewriteFunction(caller, (expression) => {
                        const at = index.get(expression);
                        if (at === undefined || expression.kind !== "call")
                            return undefined;
                        const omitted =
                            origParamCount - expression.arguments.length;
                        const extraArgs: {
                            readonly spread: false;
                            readonly value: IrExpression;
                        }[] = [];
                        const dispatch = siteDispatches.get(at);
                        if (realSiteParam) {
                            const siteArg: IrExpression = dispatch
                                ? buildDispatchSelect(
                                      dispatch,
                                      expression.node,
                                      (vi) => ({
                                          kind: "constant",
                                          value: dispatch.variantOutcomes[vi]!,
                                          node: expression.node,
                                          type: numberType,
                                      }),
                                  )
                                : {
                                      kind: "constant",
                                      value: at,
                                      node: expression.node,
                                      type: numberType,
                                  };
                            extraArgs.push({ spread: false, value: siteArg });
                        }
                        for (let slot = 0; slot < maxLiftedSlots; slot++) {
                            const zeroExpr: IrExpression = {
                                kind: "constant",
                                value: 0,
                                node: expression.node,
                                type: numberType,
                            };
                            const slotArg: IrExpression = dispatch
                                ? buildDispatchSelect(
                                      dispatch,
                                      expression.node,
                                      (vi) => {
                                          const hole =
                                              dispatch.variants[vi]!.holes[
                                                  slot
                                              ];
                                          return hole
                                              ? formattedLiftedHoleValue(
                                                    hole,
                                                    checker,
                                                )
                                              : zeroExpr;
                                      },
                                  )
                                : zeroExpr;
                            extraArgs.push({ spread: false, value: slotArg });
                        }
                        for (const extra of extraArgs) {
                            walker((e) => {
                                if (
                                    e.kind === "local" &&
                                    e.local.function !== caller &&
                                    !caller.captures.includes(e.local)
                                ) {
                                    e.local.captured = true;
                                    caller.captures.push(e.local);
                                }
                            }).expression(extra.value);
                        }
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
                                ...extraArgs,
                            ],
                        };
                    });
                }
                if (realSiteParam)
                    fn.parameters.push({ local: realSiteParam, rest: false });
                for (const lp of realLiftedParams)
                    fn.parameters.push({ local: lp, rest: false });
            }

            const liftedReplacementMap = new Map<IrLocal, IrLocal>();
            for (let slot = 0; slot < realLiftedParams.length; slot++) {
                const ph = liftedPlaceholders[slot];
                if (ph) liftedReplacementMap.set(ph, realLiftedParams[slot]!);
            }
            const realSiteSelector: Selector | undefined = realSiteParam
                ? {
                      parameter: realSiteParam,
                      path: [],
                      read: {
                          kind: "local",
                          local: realSiteParam,
                          node: fn.declaration,
                          type: numberType,
                      },
                      outcomes: Array.from(
                          { length: nextSiteOutcome },
                          (_, i) => i,
                      ),
                  }
                : undefined;

            const finalizeCreation = (
                ownerFn: IrFunction,
                creation: IrExpression,
            ): IrExpression => {
                if (liftedReplacementMap.size === 0) return creation;
                return rewriter((node) => {
                    if (node.kind === "local") {
                        const real = liftedReplacementMap.get(node.local);
                        if (real) {
                            if (
                                ownerFn !== fn &&
                                !ownerFn.captures.includes(real)
                            ) {
                                real.captured = true;
                                ownerFn.captures.push(real);
                            }
                            const next: IrExpression = {
                                ...node,
                                local: real,
                            };
                            const uname = liftedUniformName(node);
                            if (uname !== undefined)
                                registerLiftedUniform(next, uname);
                            return next;
                        }
                    }
                    return undefined;
                }).expression(creation);
            };

            for (const [ownerFn, map] of ownerReplacements) {
                if (
                    realSiteParam &&
                    ownerFn !== fn &&
                    !ownerFn.captures.includes(realSiteParam)
                ) {
                    realSiteParam.captured = true;
                    ownerFn.captures.push(realSiteParam);
                }
                const declared = declaredCreations(ownerFn.body);
                const splitHandles = new Map<IrLocal, readonly Arm[]>();
                rewriteFunction(ownerFn, (expression) => {
                    const rep = map.get(expression);
                    if (rep) {
                        changed = true;
                        const finalCreations = rep.creations.map((c) =>
                            finalizeCreation(ownerFn, c),
                        );
                        if (rep.arms.length === 0) return finalCreations[0]!;
                        const fixedArms = rep.arms.map((arm) => {
                            const out = new Map<Selector, Outcome>();
                            for (const [sel, outcome] of arm) {
                                out.set(
                                    sel === siteSelector && realSiteSelector
                                        ? realSiteSelector
                                        : sel,
                                    outcome,
                                );
                            }
                            return out;
                        });
                        const local = declared.get(expression);
                        if (local && fixedArms.length > 1)
                            splitHandles.set(local, fixedArms);
                        return selection(
                            expression,
                            fixedArms,
                            finalCreations,
                            checker,
                        );
                    }
                    const hs = handleSplit(expression, splitHandles);
                    if (!hs) return undefined;
                    changed = true;
                    return selection(
                        expression,
                        hs.arms,
                        hs.creations,
                        checker,
                    );
                });
            }
            sites = new Map([
                ...directCalls(program),
                ...localCalledFunctions(program),
            ]);
        }
        if (!changed) break;
    }
}

/**
 * Rewrites `recipeLocal.<prop>` (for object spreads) and
 * `recipeLocal.<prop>.<subProp>` (for nested fields like `recipe.options.uniforms`)
 * inside a `createShaderMaterial` options expression for a specific WeakMap recipe site.
 */
function substituteRecipeAccesses(
    expr: IrExpression,
    recipeLocal: IrLocal,
    recipeFields: ReadonlyMap<string, IrExpression>,
    checker: ts.TypeChecker,
): IrExpression {
    const unwrapRecipeContainer = (e: IrExpression): IrExpression => {
        const at = unview(e);
        if (at.kind === "local" && !at.local.reassigned) {
            const init = localInitializer(at.local);
            if (init) return unwrapRecipeContainer(init);
        }
        return e;
    };
    const sub = (e: IrExpression): IrExpression => {
        const at = unview(e);
        if (at.kind === "property") {
            const obj = unview(at.object);
            if (obj.kind === "local" && obj.local === recipeLocal) {
                const rep = recipeFields.get(at.name);
                if (rep) return { ...unwrapRecipeContainer(rep) };
            }
            if (obj.kind === "property") {
                const inner = unview(obj.object);
                if (
                    inner.kind === "local" &&
                    inner.local === recipeLocal &&
                    at.name !== "name"
                ) {
                    const rawContainer = recipeFields.get(obj.name);
                    if (rawContainer) {
                        const container = unwrapRecipeContainer(rawContainer);
                        const field = objectField(container, at.name);
                        if (field) return { ...field };
                        const cAt = unview(container);
                        const closed =
                            cAt.kind === "object" ||
                            (cAt.kind === "object-members" &&
                                cAt.members.every((m) => m.kind === "field"));
                        if (closed) {
                            return {
                                node: e.node,
                                type: checker.getUndefinedType(),
                                kind: "constant",
                                value: undefined,
                            };
                        }
                    }
                }
            }
        }
        switch (e.kind) {
            case "view":
                return { ...e, value: sub(e.value) };
            case "property":
                return { ...e, object: sub(e.object) };
            case "optional-chain":
                return { ...e, value: sub(e.value) };
            case "element":
                return { ...e, object: sub(e.object), index: sub(e.index) };
            case "unary":
                return { ...e, operand: sub(e.operand) };
            case "binary":
                return { ...e, left: sub(e.left), right: sub(e.right) };
            case "logical":
                return { ...e, left: sub(e.left), right: sub(e.right) };
            case "conditional":
                return {
                    ...e,
                    test: sub(e.test),
                    then: sub(e.then),
                    otherwise: sub(e.otherwise),
                };
            case "array":
                return {
                    ...e,
                    elements: e.elements.map((el) => ({
                        ...el,
                        value: sub(el.value),
                    })),
                };
            case "object":
                return { ...e, fields: e.fields.map((f) => sub(f)) };
            case "object-members":
                return {
                    ...e,
                    members: e.members.map((m) =>
                        m.kind === "field"
                            ? { ...m, value: sub(m.value) }
                            : m.kind === "spread"
                              ? { ...m, value: sub(m.value) }
                              : m,
                    ),
                };
            case "template":
                return { ...e, values: e.values.map((v) => sub(v)) };
            case "tagged-template":
                return {
                    ...e,
                    callee:
                        e.callee.kind === "intrinsic" && e.callee.receiver
                            ? { ...e.callee, receiver: sub(e.callee.receiver) }
                            : e.callee.kind === "value"
                              ? { ...e.callee, value: sub(e.callee.value) }
                              : e.callee,
                    values: e.values.map((v) => sub(v)),
                };
            case "call":
                return {
                    ...e,
                    callee:
                        e.callee.kind === "intrinsic" && e.callee.receiver
                            ? { ...e.callee, receiver: sub(e.callee.receiver) }
                            : e.callee.kind === "value"
                              ? { ...e.callee, value: sub(e.callee.value) }
                              : e.callee,
                    arguments: e.arguments.map((a) => ({
                        ...a,
                        value: sub(a.value),
                    })),
                };
            default:
                return { ...e };
        }
    };
    return sub(expr);
}

/**
 * Resolves a never-reassigned local initialized from `weakMap.get(key)`
 * (directly or through a single-return getter helper) to `(weakMap, key)`.
 */
function weakMapLookupOf(
    local: IrLocal,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
): { readonly mapLocal: IrLocal; readonly keyExpr: IrExpression } | undefined {
    if (local.reassigned) return undefined;
    const init = localInitializer(local);
    if (!init) return undefined;
    const call = unview(init);
    if (call.kind !== "call" || call.arguments.some((a) => a.spread))
        return undefined;
    if (
        call.callee.kind === "intrinsic" &&
        call.callee.name === "WeakMap.prototype.get" &&
        call.callee.receiver &&
        call.arguments.length === 1
    ) {
        const recv = unview(call.callee.receiver);
        if (recv.kind === "local" && weakMaps.has(recv.local)) {
            return { mapLocal: recv.local, keyExpr: call.arguments[0]!.value };
        }
    }
    const getter = resolveDirectCallee(call);
    if (
        getter &&
        !getter.async &&
        !getter.generator &&
        getter.parameters.length === 1 &&
        !getter.parameters[0]!.rest &&
        call.arguments.length === 1 &&
        getter.body.statements.length === 1 &&
        getter.body.statements[0]!.kind === "return" &&
        getter.body.statements[0].value
    ) {
        const ret = unview(getter.body.statements[0].value);
        if (
            ret.kind === "call" &&
            ret.callee.kind === "intrinsic" &&
            ret.callee.name === "WeakMap.prototype.get" &&
            ret.callee.receiver &&
            ret.arguments.length === 1 &&
            !ret.arguments[0]!.spread
        ) {
            const recv = unview(ret.callee.receiver);
            const arg = unview(ret.arguments[0]!.value);
            if (
                recv.kind === "local" &&
                weakMaps.has(recv.local) &&
                arg.kind === "local" &&
                arg.local === getter.parameters[0]!.local
            ) {
                return {
                    mapLocal: recv.local,
                    keyExpr: call.arguments[0]!.value,
                };
            }
        }
    }
    return undefined;
}

/**
 * Specializes `createShaderMaterial` creations whose options come from a
 * module-scope `WeakMap` recipe registry populated exclusively inside a
 * call-site-split material wrapper (`forwardingSites`).
 */
function splitWeakMapRecipeCreations(
    program: IrProgram,
    checker: ts.TypeChecker,
    reads: AccessorReads,
    forwardingSites: ReadonlyMap<IrFunction, ForwardedCallSiteInfo>,
): void {
    // 1. Collect module-scope WeakMap locals declared in `program.entry`.
    const weakMaps = new Map<IrLocal, IrExpression>();
    for (const stmt of program.entry.body.statements) {
        if (
            stmt.kind !== "declare" ||
            stmt.local.reassigned ||
            !stmt.initializer
        )
            continue;
        const init = unview(stmt.initializer);
        if (
            ((init.kind === "new-intrinsic" && init.name === "WeakMap") ||
                (init.kind === "call" &&
                    init.callee.kind === "intrinsic" &&
                    init.callee.name === "WeakMap")) &&
            init.arguments.length === 0
        ) {
            weakMaps.set(stmt.local, stmt.initializer);
        }
    }
    if (weakMaps.size === 0) return;

    // 2. Collect all `WeakMap.prototype.set` calls per WeakMap local.
    interface SetSite {
        readonly fn: IrFunction;
        readonly call: IrExpression & { kind: "call" };
        readonly keyExpr: IrExpression;
        readonly valueExpr: IrExpression;
    }
    const setsByMap = new Map<IrLocal, SetSite[]>();
    for (const fn of program.functions) {
        walker((expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                expression.callee.name !== "WeakMap.prototype.set" ||
                !expression.callee.receiver ||
                expression.arguments.length !== 2 ||
                expression.arguments.some((a) => a.spread)
            )
                return;
            const recv = unview(expression.callee.receiver);
            if (recv.kind !== "local" || !weakMaps.has(recv.local)) return;
            let list = setsByMap.get(recv.local);
            if (!list) setsByMap.set(recv.local, (list = []));
            list.push({
                fn,
                call: expression,
                keyExpr: expression.arguments[0]!.value,
                valueExpr: expression.arguments[1]!.value,
            });
        }).block(fn.body);
    }

    let nextId =
        Math.max(
            0,
            ...program.functions.flatMap((fn) => [
                ...fn.locals.map((local) => local.id),
                ...fn.parameters.map((parameter) => parameter.local.id),
            ]),
        ) + 1;

    interface SiteStamp {
        readonly setSite: SetSite;
        readonly siteValue: IrExpression;
    }
    const siteMaps = new Map<IrLocal, IrLocal>();
    const ensureSiteMap = (
        mapLocal: IrLocal,
        stamps: readonly SiteStamp[],
    ): IrLocal => {
        const existing = siteMaps.get(mapLocal);
        if (existing) return existing;
        const mapInit = weakMaps.get(mapLocal)!;
        const siteMapLocal: IrLocal = {
            id: nextId++,
            name: `${mapLocal.name}_site`,
            type: mapLocal.type,
            declaration: mapLocal.declaration,
            function: program.entry,
            captured: true,
            reassigned: false,
        };
        program.entry.locals.push(siteMapLocal);
        const declIdx = program.entry.body.statements.findIndex(
            (s) => s.kind === "declare" && s.local === mapLocal,
        );
        const siteDecl: IrStatement = {
            kind: "declare",
            local: siteMapLocal,
            initializer: { ...mapInit },
        };
        if (declIdx >= 0)
            program.entry.body.statements.splice(declIdx + 1, 0, siteDecl);
        else program.entry.body.statements.unshift(siteDecl);

        for (const { setSite, siteValue } of stamps) {
            if (!setSite.fn.captures.includes(siteMapLocal))
                setSite.fn.captures.push(siteMapLocal);
            const recordCall: IrExpression = {
                node: setSite.call.node,
                type: checker.getAnyType(),
                kind: "call",
                callee: {
                    kind: "intrinsic",
                    name: "WeakMap.prototype.set",
                    receiver: {
                        node: setSite.call.node,
                        type: mapLocal.type,
                        kind: "local",
                        local: siteMapLocal,
                    },
                    optional: false,
                },
                optional: false,
                arguments: [
                    { spread: false, value: rebuiltRead(setSite.keyExpr) },
                    { spread: false, value: siteValue },
                ],
            };
            const insertAfterSet = (block: IrBlock): void => {
                for (let i = 0; i < block.statements.length; i++) {
                    const stmt = block.statements[i]!;
                    if (
                        stmt.kind === "expression" &&
                        unview(stmt.value) === setSite.call
                    ) {
                        block.statements.splice(i + 1, 0, {
                            kind: "expression",
                            value: recordCall,
                        });
                        return;
                    }
                    if (stmt.kind === "if") {
                        insertAfterSet(stmt.then);
                        if (stmt.otherwise) insertAfterSet(stmt.otherwise);
                    } else if (
                        stmt.kind === "block" ||
                        stmt.kind === "labeled"
                    ) {
                        insertAfterSet(stmt.body);
                    }
                }
            };
            insertAfterSet(setSite.fn.body);
        }
        siteMaps.set(mapLocal, siteMapLocal);
        return siteMapLocal;
    };

    const composed = COMPOSED_OPTIONS["createShaderMaterial"]!;

    // 3. Find unresolved `createShaderMaterial` calls reading from a WeakMap recipe local.
    for (const fn of program.functions) {
        const replacements = new Map<
            IrExpression,
            {
                readonly siteLocal: IrLocal;
                readonly mapLocal: IrLocal;
                readonly keyExpr: IrExpression;
                readonly stamps: readonly SiteStamp[];
                readonly arms: readonly Arm[];
                readonly creations: readonly IrExpression[];
            }
        >();

        walker((expression) => {
            if (
                expression.kind !== "call" ||
                engineCallName(expression) !== "createShaderMaterial" ||
                expression.arguments.length === 0 ||
                expression.arguments[0]!.spread
            )
                return;
            const optionsArg = expression.arguments[0]!.value;
            const optionsAt = unview(optionsArg);
            if (
                (optionsAt.kind !== "object" &&
                    optionsAt.kind !== "object-members") ||
                composedKnown(optionsAt, composed.paths, checker)
            )
                return;
            // Find a recipe local referenced inside `optionsArg`.
            let recipeMatch:
                | {
                      readonly recipeLocal: IrLocal;
                      readonly mapLocal: IrLocal;
                      readonly keyExpr: IrExpression;
                  }
                | undefined;
            walker((inner) => {
                if (recipeMatch || inner.kind !== "local") return;
                const found = weakMapLookupOf(inner.local, weakMaps);
                if (found) recipeMatch = { recipeLocal: inner.local, ...found };
            }).expression(optionsArg);
            if (!recipeMatch) return;

            const setSites = setsByMap.get(recipeMatch.mapLocal);
            if (!setSites || setSites.length === 0) return;

            interface RecipeEntry {
                readonly recipeExpr: IrExpression;
                readonly bound: Map<IrLocal, GenerationValue>;
            }
            const entries: RecipeEntry[] = [];
            const stamps: SiteStamp[] = [];

            if (setSites.length === 1 && forwardingSites.has(setSites[0]!.fn)) {
                const setSite = setSites[0]!;
                const fwd = forwardingSites.get(setSite.fn)!;
                if (fwd.calls.length === 0) return;
                stamps.push({
                    setSite,
                    siteValue: {
                        node: setSite.call.node,
                        type: checker.getNumberType(),
                        kind: "local",
                        local: fwd.siteParam,
                    },
                });
                for (let i = 0; i < fwd.calls.length; i++) {
                    const siteCall = fwd.calls[i]!;
                    const argMap = new Map<IrLocal, IrExpression>();
                    const bound = new Map<IrLocal, GenerationValue>();
                    for (let j = 0; j < fwd.origParams.length; j++) {
                        const param = fwd.origParams[j]!;
                        const passed = siteCall.arguments[j]?.value;
                        if (passed) {
                            argMap.set(param, passed);
                            const v = partialGenerationValue(
                                passed,
                                param.type,
                                checker,
                            );
                            if (v !== UNKNOWN_AT_GENERATION)
                                bound.set(param, v);
                        } else {
                            argMap.set(param, {
                                node: siteCall.node,
                                type: checker.getUndefinedType(),
                                kind: "constant",
                                value: undefined,
                            });
                            bound.set(param, undefined);
                        }
                    }
                    entries.push({
                        recipeExpr: substituteLocals(setSite.valueExpr, argMap),
                        bound,
                    });
                }
            } else if (
                setSites.length <= MAX_CALL_SITE_ARMS &&
                setSites.every((s) => !forwardingSites.has(s.fn))
            ) {
                for (let i = 0; i < setSites.length; i++) {
                    const setSite = setSites[i]!;
                    stamps.push({
                        setSite,
                        siteValue: {
                            node: setSite.call.node,
                            type: checker.getNumberType(),
                            kind: "constant",
                            value: i,
                        },
                    });
                    entries.push({
                        recipeExpr: setSite.valueExpr,
                        bound: new Map(),
                    });
                }
            } else {
                return;
            }

            // Build one concrete `createShaderMaterial` arm per recipe entry.
            const siteLocal: IrLocal = {
                id: nextId++,
                name: "recipeSite",
                type: checker.getAnyType(),
                declaration: fn.declaration,
                function: fn,
                captured: false,
                reassigned: false,
            };
            const siteSelector: Selector = {
                parameter: siteLocal,
                path: [],
                read: {
                    node: expression.node,
                    type: checker.getAnyType(),
                    kind: "local",
                    local: siteLocal,
                },
                outcomes: entries.map((_, i) => i),
            };
            const arms: Arm[] = [];
            const creations: IrExpression[] = [];
            let allOk = true;

            const neededRecipeKeys = new Set<string>();
            walker((inner) => {
                if (inner.kind === "property") {
                    const obj = unview(inner.object);
                    if (
                        obj.kind === "local" &&
                        obj.local === recipeMatch!.recipeLocal
                    )
                        neededRecipeKeys.add(inner.name);
                }
            }).expression(optionsArg);
            const spreadBranchKeys = (
                expr: IrExpression,
            ): readonly string[] | undefined => {
                const a = unview(expr);
                if (a.kind === "object")
                    return a.layout.fields.map((f) => f.name);
                if (
                    a.kind === "object-members" &&
                    a.members.every((m) => m.kind === "field")
                )
                    return a.members.map(
                        (m) =>
                            a.layout.fields[(m as { field: number }).field]!
                                .name,
                    );
                if (
                    a.kind === "constant" &&
                    (a.value === null || a.value === undefined)
                )
                    return [];
                return undefined;
            };

            for (let i = 0; i < entries.length; i++) {
                const { recipeExpr, bound } = entries[i]!;
                const recipeFields = withPathValues(bound, () => {
                    const at = unview(recipeExpr);
                    const fields = new Map<string, IrExpression>();
                    if (at.kind === "object") {
                        for (const [idx, f] of at.layout.fields.entries())
                            fields.set(f.name, at.fields[idx]!);
                        return fields;
                    }
                    if (at.kind !== "object-members") return undefined;
                    const collectObject = (obj: IrExpression): boolean => {
                        const o = unview(obj);
                        if (
                            o.kind === "constant" &&
                            (o.value === null || o.value === undefined)
                        )
                            return true;
                        if (o.kind === "object") {
                            for (const [idx, f] of o.layout.fields.entries())
                                fields.set(f.name, o.fields[idx]!);
                            return true;
                        }
                        if (o.kind === "object-members") {
                            for (const member of o.members) {
                                if (member.kind === "field") {
                                    fields.set(
                                        o.layout.fields[member.field]!.name,
                                        member.value,
                                    );
                                } else if (member.kind === "spread") {
                                    const resolved = residualValue(
                                        member.value,
                                        reads,
                                        checker,
                                    );
                                    if (resolved && collectObject(resolved))
                                        continue;
                                    const sp = unview(member.value);
                                    if (sp.kind === "conditional") {
                                        const kThen = spreadBranchKeys(sp.then);
                                        const kElse = spreadBranchKeys(
                                            sp.otherwise,
                                        );
                                        if (
                                            kThen &&
                                            kElse &&
                                            kThen.every(
                                                (k) => !neededRecipeKeys.has(k),
                                            ) &&
                                            kElse.every(
                                                (k) => !neededRecipeKeys.has(k),
                                            )
                                        )
                                            continue;
                                    }
                                    return false;
                                } else {
                                    return false;
                                }
                            }
                            return true;
                        }
                        return false;
                    };
                    return collectObject(at) ? fields : undefined;
                });
                if (!recipeFields) {
                    allOk = false;
                    break;
                }
                const recipePartialObj: Record<string, GenerationValue> = {};
                for (const [k, v] of recipeFields) {
                    const pv = withPathValues(bound, () =>
                        partialGenerationValue(v, undefined, checker),
                    );
                    if (pv !== UNKNOWN_AT_GENERATION) recipePartialObj[k] = pv;
                }
                // Explicitly mark absent fields of the recipe type as `undefined`.
                const recipeNonNull = checker.getNonNullableType(
                    recipeMatch.recipeLocal.type,
                );
                if ((recipeNonNull.flags & ts.TypeFlags.Object) !== 0) {
                    for (const prop of checker.getPropertiesOfType(
                        recipeNonNull,
                    )) {
                        if (!Object.hasOwn(recipePartialObj, prop.name))
                            recipePartialObj[prop.name] = undefined;
                    }
                }
                const recipePartial = markPartialRecord(recipePartialObj);
                const rewrittenOptions = substituteRecipeAccesses(
                    optionsArg,
                    recipeMatch.recipeLocal,
                    recipeFields,
                    checker,
                );
                const resolvedOptions = withPathValues(
                    new Map([[recipeMatch.recipeLocal, recipePartial]]),
                    () =>
                        residualValue(
                            rewrittenOptions,
                            reads,
                            checker,
                            composed.paths,
                        ),
                );
                if (
                    !resolvedOptions ||
                    !composedKnown(resolvedOptions, composed.paths, checker)
                ) {
                    allOk = false;
                    break;
                }
                arms.push(new Map([[siteSelector, i]]));
                creations.push({
                    ...expression,
                    arguments: [{ spread: false, value: resolvedOptions }],
                });
            }

            if (!allOk || arms.length === 0) return;
            replacements.set(expression, {
                siteLocal,
                mapLocal: recipeMatch.mapLocal,
                keyExpr: recipeMatch.keyExpr,
                stamps,
                arms,
                creations,
            });
        }).block(fn.body);

        if (replacements.size === 0) continue;

        for (const [targetExpr, rep] of replacements) {
            const siteMapLocal = ensureSiteMap(rep.mapLocal, rep.stamps);
            if (!fn.captures.includes(siteMapLocal))
                fn.captures.push(siteMapLocal);
            fn.locals.push(rep.siteLocal);
            const lookupDecl: IrStatement = {
                kind: "declare",
                local: rep.siteLocal,
                initializer: {
                    node: targetExpr.node,
                    type: checker.getAnyType(),
                    kind: "call",
                    callee: {
                        kind: "intrinsic",
                        name: "WeakMap.prototype.get",
                        receiver: {
                            node: targetExpr.node,
                            type: rep.mapLocal.type,
                            kind: "local",
                            local: siteMapLocal,
                        },
                        optional: false,
                    },
                    optional: false,
                    arguments: [
                        { spread: false, value: rebuiltRead(rep.keyExpr) },
                    ],
                },
            };
            const insertBeforeTarget = (block: IrBlock): boolean => {
                for (let i = 0; i < block.statements.length; i++) {
                    const stmt = block.statements[i]!;
                    let contains = false;
                    walker((e) => {
                        if (e === targetExpr) contains = true;
                    }).block({ statements: [stmt] });
                    if (!contains) continue;
                    if (stmt.kind === "if") {
                        if (insertBeforeTarget(stmt.then)) return true;
                        if (
                            stmt.otherwise &&
                            insertBeforeTarget(stmt.otherwise)
                        )
                            return true;
                    } else if (
                        stmt.kind === "block" ||
                        stmt.kind === "labeled"
                    ) {
                        if (insertBeforeTarget(stmt.body)) return true;
                    } else if (
                        stmt.kind === "loop" ||
                        stmt.kind === "for-of" ||
                        stmt.kind === "for-in"
                    ) {
                        if (insertBeforeTarget(stmt.body)) return true;
                    }
                    block.statements.splice(i, 0, lookupDecl);
                    return true;
                }
                return false;
            };
            insertBeforeTarget(fn.body);
        }

        rewriteFunction(fn, (expression) => {
            const rep = replacements.get(expression);
            if (!rep) return undefined;
            return selection(expression, rep.arms, rep.creations, checker);
        });
    }
}
