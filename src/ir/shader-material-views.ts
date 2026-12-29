/**
 * Lowers `ShaderMaterial` view derivations (`createMaterialView(source, { features: 0 })`
 * followed by `Object.defineProperties` / `Object.defineProperty` redefining shader
 * program properties on the view) into compile-time derived shader variants dispatched
 * via `bbl::derive_shader_material_view`.
 */
import { types } from "node:util";
import ts from "typescript";
import {
    runApplicationModel,
    type ExecutedArgument,
    type ExecutedFunctionContext,
    type ExecutedTarget,
} from "../compiler/executed-application-function.js";
import {
    checkShaderSamplerCount,
    reachSceneShaderProgram,
    reserveSamplerPair,
    shaderSamplerSampleType,
    shaderSamplerViewDimension,
    shaderStorageBufferDeclaration,
    typedShaderUniform,
    type SceneShaderProgramOptions,
} from "../compiler/shader-material.js";
import {
    type CompiledShaderProgram,
    type CompiledShaderSampler,
    type CompiledShaderStorageBuffer,
} from "../compiler/types.js";
import { shaderVariantsOf } from "../compiler/values/model.js";
import { isGenerationScalar } from "./fold.js";
import {
    isShaderSystemMatrix,
    lowerWgslShaderProgram,
    reflectWgslModule,
    reflectWgslStruct,
    shaderSystemUniformType,
    wgslAttributeInteger,
    wgslEntryPoints,
} from "../shader-ir.js";
import { wgslVector, type WgslTypeShape } from "../wgsl-layout.js";
import { stringLiteral } from "../cpp-literals.js";
import { engineHandleKind } from "./storage-types.js";
import {
    type ReachState,
    type ShaderViewDerivation,
    type ShaderViewDerivationEntry,
    type ShaderViewRuntimeUniform,
} from "./engine-reach-state.js";
import { knownBlendState } from "./engine-reach-materials.js";
import {
    engineCallName,
    generationValue,
    localInitializer,
    objectField,
    unview,
    readsAsDeclared,
    UNKNOWN_AT_GENERATION,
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
import { closedGenerationValue } from "./shader-builders.js";
import { substituteLocals, walker } from "./walk.js";

/** Canonicalizes a parsed WGSL type shape so `vec3f` matches `vec3<f32>`. */
function canonicalWgslType(type: WgslTypeShape): string {
    const vector = wgslVector(type);
    if (vector) return `vec${vector.components}<${vector.element}>`;
    if (type.arguments.length === 0) return type.name;
    return `${type.name}<${type.arguments.map((arg) => (typeof arg === "number" ? String(arg) : canonicalWgslType(arg))).join(",")}>`;
}

/** Extracts `@location(N)` -> canonical WGSL type from a WGSL struct declaration. */
function structLocations(
    source: string,
    structName: string,
): Map<number, string> | undefined {
    const decl = reflectWgslStruct(source, structName);
    if (!decl) return undefined;
    const out = new Map<number, string>();
    for (const member of decl.members) {
        const location = wgslAttributeInteger(member.attributes, "location");
        if (location !== undefined)
            out.set(location, canonicalWgslType(member.type.shape));
    }
    return out;
}

/** Extracts the `@vertex` entry point's output `@location(N)` map. */
function vertexOutputLocations(source: string): Map<number, string> {
    const out = new Map<number, string>();
    const module = reflectWgslModule(source);
    const entry = wgslEntryPoints(module, "vertex")[0];
    if (entry?.returnType) {
        const directLocation = wgslAttributeInteger(
            entry.returnAttributes,
            "location",
        );
        if (directLocation !== undefined) {
            out.set(directLocation, canonicalWgslType(entry.returnType.shape));
            return out;
        }
        const structLocs = structLocations(source, entry.returnType.shape.name);
        if (structLocs) return structLocs;
    }
    return out;
}

/** Extracts the `@fragment` entry point's required `@location(N)` input map. */
function fragmentInputLocations(source: string): Map<number, string> {
    const out = new Map<number, string>();
    const module = reflectWgslModule(source);
    const entry = wgslEntryPoints(module, "fragment")[0];
    if (!entry) return out;
    for (const param of entry.parameters) {
        if (param.attributes.some((attr) => attr.name === "builtin")) continue;
        const location = wgslAttributeInteger(param.attributes, "location");
        if (location !== undefined) {
            out.set(location, canonicalWgslType(param.type.shape));
            continue;
        }
        const structLocs = structLocations(source, param.type.shape.name);
        if (structLocs) {
            for (const [loc, type] of structLocs) out.set(loc, type);
        }
    }
    return out;
}

/** Whether `vertexSource` supplies every `@location(N)` varying type `fragmentSource` reads. */
function stagesAreVaryingCompatible(
    vertexSource: string,
    fragmentSource: string,
): boolean {
    let required: Map<number, string>;
    let supplied: Map<number, string>;
    try {
        required = fragmentInputLocations(fragmentSource);
        if (required.size === 0) return true;
        supplied = vertexOutputLocations(vertexSource);
    } catch {
        return false;
    }
    for (const [loc, type] of required) {
        const provided = supplied.get(loc);
        if (provided !== type) return false;
    }
    return true;
}

/** The calls redefining one view: `Object.defineProperty` and `Object.defineProperties` of it. */
interface ViewDefinitions {
    /** Each call, with the function holding it: the view's own, or a helper it is passed to. */
    readonly calls: ReadonlyMap<IrExpression, IrFunction>;
    /** The calls passing the view to each helper. */
    readonly passes: ReadonlyMap<IrFunction, ReadonlySet<IrExpression>>;
}

/** What redefines `viewLocal` in `fn` and in the helpers it is passed to, up to two calls deep. */
function viewDefinitions(fn: IrFunction, viewLocal: IrLocal): ViewDefinitions {
    const calls = new Map<IrExpression, IrFunction>();
    const passes = new Map<IrFunction, Set<IrExpression>>();
    const collect = (
        targetFn: IrFunction,
        targetLocal: IrLocal,
        depth: number,
    ): void => {
        walker((expr) => {
            if (expr.kind !== "call") return;
            if (
                expr.callee.kind === "intrinsic" &&
                (expr.callee.name === "Object.defineProperties" ||
                    expr.callee.name === "Object.defineProperty") &&
                expr.arguments.length >= 2 &&
                !expr.arguments[0]!.spread
            ) {
                const target = unview(expr.arguments[0]!.value);
                if (target.kind === "local" && target.local === targetLocal)
                    calls.set(expr, targetFn);
                return;
            }
            if (depth > 0 && expr.callee.kind === "function") {
                const callee = expr.callee.function;
                for (
                    let i = 0;
                    i < expr.arguments.length && i < callee.parameters.length;
                    i++
                ) {
                    const arg = expr.arguments[i]!;
                    if (arg.spread) break;
                    const v = unview(arg.value);
                    if (v.kind === "local" && v.local === targetLocal) {
                        let passing = passes.get(callee);
                        if (!passing) passes.set(callee, (passing = new Set()));
                        passing.add(expr);
                        collect(callee, callee.parameters[i]!.local, depth - 1);
                    }
                }
            }
        }).block(targetFn.body);
    };
    collect(fn, viewLocal, 2);
    return { calls, passes };
}

/**
 * The definitions on the views of `derived`, which their derived programs hold
 * (`ShaderViewDerivation`). A helper another object reaches keeps its own.
 */
function heldDefinitions(
    state: ReachState,
    derived: readonly ViewDerivingCandidate[],
): IrExpression[] {
    const passes = new Map<IrFunction, Set<IrExpression>>();
    for (const { definitions } of derived)
        for (const [helper, sites] of definitions.passes) {
            const all = passes.get(helper) ?? new Set();
            for (const site of sites) all.add(site);
            passes.set(helper, all);
        }
    const viewFunctions = new Set(derived.map(({ fn }) => fn));
    const viewsOnly = (fn: IrFunction, seen: Set<IrFunction>): boolean =>
        viewFunctions.has(fn) ||
        seen.has(fn) ||
        ((!state.referenced.has(fn) || state.calledDirectly.has(fn)) &&
            (state.callSites.get(fn) ?? []).every((site) => {
                const caller = findEnclosingFunction(state, site);
                return (
                    passes.get(fn)?.has(site) &&
                    caller !== undefined &&
                    viewsOnly(caller, new Set(seen).add(fn))
                );
            }));
    return derived.flatMap(({ definitions }) =>
        [...definitions.calls]
            .filter(([, holder]) => viewsOnly(holder, new Set()))
            .map(([call]) => call),
    );
}

interface ViewDerivingCandidate {
    readonly fn: IrFunction;
    readonly viewLocal: IrLocal;
    readonly sourceParamIndex: number;
    readonly definitions: ViewDefinitions;
}

function findViewDerivingFunctions(state: ReachState): ViewDerivingCandidate[] {
    const candidates: ViewDerivingCandidate[] = [];
    for (const fn of state.program.functions) {
        if (fn === state.program.entry) continue;
        if (!ts.isFunctionLike(fn.declaration)) continue;
        let viewLocal: IrLocal | undefined;
        let sourceParamIndex = -1;
        walker((expr) => {
            if (viewLocal) return;
            if (engineCallName(expr) !== "createMaterialView") return;
            if (expr.kind !== "call" || expr.arguments.length < 1) return;
            const srcArg = unview(expr.arguments[0]!.value);
            const paramIdx = traceLocalParam(fn, srcArg);
            if (paramIdx < 0) return;
            sourceParamIndex = paramIdx;
            // Find the local initialized with this `createMaterialView` call.
            for (const local of fn.locals) {
                const init = localInitializer(local);
                if (init && unview(init) === expr) {
                    viewLocal = local;
                    break;
                }
            }
        }).block(fn.body);
        if (!viewLocal || sourceParamIndex < 0) continue;
        const definitions = viewDefinitions(fn, viewLocal);
        if (definitions.calls.size === 0) continue;
        // Must return `viewLocal` in at least one return statement.
        let returnsView = false;
        walker(
            () => {},
            (stmt) => {
                if (stmt.kind === "return" && stmt.value) {
                    const v = unview(stmt.value);
                    if (v.kind === "local" && v.local === viewLocal)
                        returnsView = true;
                }
            },
        ).block(fn.body);
        if (!returnsView) continue;
        candidates.push({ fn, viewLocal, sourceParamIndex, definitions });
    }
    return candidates;
}

/** Resolves all constant scalar values an expression can evaluate to across call sites (up to 3 hops). */
function resolvePossibleScalars(
    state: ReachState,
    expr: IrExpression,
    ownerFn: IrFunction,
    depth: number,
): Array<number | string | boolean> | undefined {
    const v = unview(expr);
    const known = closedGenerationValue(v, state.checker);
    if (isGenerationScalar(known)) {
        return [known];
    }
    if (depth <= 0) return undefined;
    // Parameter of `ownerFn` -> collect values from every call site of `ownerFn`.
    if (v.kind === "local") {
        const paramIdx = ownerFn.parameters.findIndex(
            (p) => p.local === v.local,
        );
        if (paramIdx >= 0) {
            const sites = state.callSites.get(ownerFn) ?? [];
            const out: Array<number | string | boolean> = [];
            for (const site of sites) {
                if (site.kind !== "call") continue;
                const arg = site.arguments[paramIdx];
                if (!arg) {
                    const def = ownerFn.parameters[paramIdx]!.initializer;
                    if (def) {
                        const d = resolvePossibleScalars(
                            state,
                            def,
                            ownerFn,
                            depth - 1,
                        );
                        if (d) out.push(...d);
                    }
                    continue;
                }
                if (arg.spread) return undefined;
                const callerFn = findEnclosingFunction(state, site);
                if (!callerFn) return undefined;
                const vals = resolvePossibleScalars(
                    state,
                    arg.value,
                    callerFn,
                    depth - 1,
                );
                if (!vals) return undefined;
                out.push(...vals);
            }
            return out.length > 0 ? [...new Set(out)] : undefined;
        }
        const init = localInitializer(v.local);
        if (init && !v.local.reassigned) {
            return resolvePossibleScalars(state, init, ownerFn, depth - 1);
        }
    }
    // Property read on a parameter (`params.depthRange`) -> look at object literal fields at call sites.
    if (v.kind === "property") {
        const obj = unview(v.object);
        if (obj.kind === "local") {
            const paramIdx = ownerFn.parameters.findIndex(
                (p) => p.local === obj.local,
            );
            if (paramIdx >= 0) {
                const sites = state.callSites.get(ownerFn) ?? [];
                const out: Array<number | string | boolean> = [];
                for (const site of sites) {
                    if (site.kind !== "call") continue;
                    const arg = site.arguments[paramIdx];
                    if (!arg || arg.spread) return undefined;
                    const callerFn = findEnclosingFunction(state, site);
                    if (!callerFn) return undefined;
                    const fieldExpr = objectField(arg.value, v.name);
                    if (!fieldExpr) return undefined;
                    const vals = resolvePossibleScalars(
                        state,
                        fieldExpr,
                        callerFn,
                        depth - 1,
                    );
                    if (!vals) return undefined;
                    out.push(...vals);
                }
                return out.length > 0 ? [...new Set(out)] : undefined;
            }
        }
    }
    return undefined;
}

const enclosingFnCache = new WeakMap<
    ReachState,
    Map<IrExpression, IrFunction>
>();

function findEnclosingFunction(
    state: ReachState,
    target: IrExpression,
): IrFunction | undefined {
    let map = enclosingFnCache.get(state);
    if (!map) {
        map = new Map();
        for (const fn of state.program.functions) {
            walker((e) => {
                map!.set(e, fn);
            }).block(fn.body);
        }
        enclosingFnCache.set(state, map);
    }
    return map.get(target);
}

/** A module-scope `WeakMap.prototype.set(key, value)` call site. */
export interface WeakMapSetSite {
    readonly fn: IrFunction;
    readonly mapLocal: IrLocal;
    readonly call: IrExpression & { kind: "call" };
    readonly keyExpr: IrExpression;
    readonly valueExpr: IrExpression;
}

/** Module-scope `const m = new WeakMap()` locals declared in `program.entry`. */
export function moduleScopeWeakMaps(
    program: ReachState["program"],
): Map<IrLocal, IrExpression> {
    const map = new Map<IrLocal, IrExpression>();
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
            map.set(stmt.local, stmt.initializer);
        }
    }
    return map;
}

/** All two-argument `WeakMap.prototype.set` calls targeting a local in `weakMaps`. */
export function weakMapSetSites(
    program: ReachState["program"],
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
): WeakMapSetSite[] {
    const sites: WeakMapSetSite[] = [];
    if (weakMaps.size === 0) return sites;
    for (const fn of program.functions) {
        walker((expr) => {
            if (
                expr.kind !== "call" ||
                expr.callee.kind !== "intrinsic" ||
                expr.callee.name !== "WeakMap.prototype.set" ||
                !expr.callee.receiver ||
                expr.arguments.length !== 2 ||
                expr.arguments.some((a) => a.spread)
            )
                return;
            const recv = unview(expr.callee.receiver);
            if (recv.kind !== "local" || !weakMaps.has(recv.local)) return;
            sites.push({
                fn,
                mapLocal: recv.local,
                call: expr,
                keyExpr: expr.arguments[0]!.value,
                valueExpr: expr.arguments[1]!.value,
            });
        }).block(fn.body);
    }
    return sites;
}

function unwrapViewAwait(expr: IrExpression): IrExpression {
    let cur = unview(expr);
    while (cur.kind === "await") cur = unview(cur.value);
    return cur;
}

/** Traces `expr` through non-reassigned local aliases inside `fn` to a non-reassigned parameter index, or -1. */
function traceLocalParam(fn: IrFunction, expr: IrExpression): number {
    let current = unwrapViewAwait(expr);
    for (let hop = 0; hop < 4 && current.kind === "local"; hop++) {
        if (current.local.reassigned) break;
        const paramIdx = fn.parameters.findIndex(
            (p) =>
                p.local ===
                (current as { kind: "local"; local: IrLocal }).local,
        );
        if (paramIdx >= 0) return paramIdx;
        const init = localInitializer(current.local);
        if (!init) break;
        current = unwrapViewAwait(init);
    }
    return -1;
}

/** Resolves all expressions an object property `objExpr.<fieldName>` may evaluate to. */
function resolveObjectFieldExprs(
    objExpr: IrExpression,
    fieldName: string,
    depth: number,
    seen: Set<IrExpression>,
): IrExpression[] {
    const obj = unwrapViewAwait(objExpr);
    if (depth <= 0 || seen.has(obj)) return [];
    seen.add(obj);
    const direct = objectField(obj, fieldName);
    if (direct) return [direct];
    if (obj.kind === "conditional") {
        return [
            ...resolveObjectFieldExprs(obj.then, fieldName, depth - 1, seen),
            ...resolveObjectFieldExprs(
                obj.otherwise,
                fieldName,
                depth - 1,
                seen,
            ),
        ];
    }
    if (obj.kind === "local" && !obj.local.reassigned) {
        const init = localInitializer(obj.local);
        if (init && readsAsDeclared(obj.local, undefined, fieldName))
            return resolveObjectFieldExprs(init, fieldName, depth - 1, seen);
    }
    if (obj.kind === "call" && obj.callee.kind === "function") {
        const callee = obj.callee.function;
        if (!callee.async && !callee.generator) {
            const out: IrExpression[] = [];
            walker(
                () => {},
                (stmt) => {
                    if (stmt.kind === "return" && stmt.value) {
                        out.push(
                            ...resolveObjectFieldExprs(
                                stmt.value,
                                fieldName,
                                depth - 1,
                                seen,
                            ),
                        );
                    }
                },
            ).block(callee.body);
            return out;
        }
    }
    return [];
}

/** Purely resolves every reached shader variant name that `expr` may evaluate to. */
function resolveMaterialVariants(
    state: ReachState,
    expr: IrExpression,
    depth: number,
    seen: Set<IrExpression>,
): Set<string> {
    const out = new Set<string>();
    const addVariants = (names: Iterable<string> | undefined): void => {
        if (!names) return;
        for (const name of names) out.add(name);
    };
    const read = unwrapViewAwait(expr);
    addVariants(state.materialExprVariants.get(expr));
    addVariants(state.materialExprVariants.get(read));
    const atRun = state.atRunTime.get(read);
    if (atRun?.kind === "material") addVariants(shaderVariantsOf(atRun.value));
    if (out.size > 0 || depth <= 0 || seen.has(read)) return out;
    seen.add(read);

    if (read.kind === "conditional") {
        addVariants(resolveMaterialVariants(state, read.then, depth, seen));
        addVariants(
            resolveMaterialVariants(state, read.otherwise, depth, seen),
        );
        return out;
    }
    if (read.kind === "logical") {
        if (read.operator === "??" || read.operator === "||") {
            addVariants(resolveMaterialVariants(state, read.left, depth, seen));
        }
        addVariants(resolveMaterialVariants(state, read.right, depth, seen));
        return out;
    }
    if (read.kind === "sequence" && read.expressions.length > 0) {
        addVariants(
            resolveMaterialVariants(
                state,
                read.expressions[read.expressions.length - 1]!,
                depth,
                seen,
            ),
        );
        return out;
    }
    if (read.kind === "local") {
        const init = localInitializer(read.local);
        if (init) {
            addVariants(resolveMaterialVariants(state, init, depth - 1, seen));
        }
        if (read.local.reassigned) {
            walker((e) => {
                if (
                    e.kind === "assign" &&
                    e.target.kind === "local" &&
                    e.target.local === read.local
                ) {
                    addVariants(
                        resolveMaterialVariants(
                            state,
                            e.value,
                            depth - 1,
                            seen,
                        ),
                    );
                }
            }).block(read.local.function.body);
        }
        const ownerFn = read.local.function;
        const paramIdx = ownerFn.parameters.findIndex(
            (p) => p.local === read.local,
        );
        if (paramIdx >= 0) {
            const sites = state.callSites.get(ownerFn) ?? [];
            for (const site of sites) {
                if (site.kind !== "call") continue;
                const arg = site.arguments[paramIdx];
                if (arg && !arg.spread) {
                    addVariants(
                        resolveMaterialVariants(
                            state,
                            arg.value,
                            depth - 1,
                            seen,
                        ),
                    );
                } else if (ownerFn.parameters[paramIdx]?.initializer) {
                    addVariants(
                        resolveMaterialVariants(
                            state,
                            ownerFn.parameters[paramIdx].initializer,
                            depth - 1,
                            seen,
                        ),
                    );
                }
            }
        }
        return out;
    }
    if (read.kind === "property") {
        const fieldExprs = resolveObjectFieldExprs(
            read.object,
            read.name,
            depth,
            new Set(),
        );
        for (const fieldExpr of fieldExprs) {
            addVariants(
                resolveMaterialVariants(state, fieldExpr, depth - 1, seen),
            );
        }
        if (out.size === 0) {
            const bound = state.walk.boundValue(read);
            if (bound?.kind === "material")
                addVariants(shaderVariantsOf(bound.value));
        }
        return out;
    }
    if (read.kind === "call" && read.callee.kind === "function") {
        const callee = read.callee.function;
        if (!callee.async && !callee.generator) {
            walker(
                () => {},
                (stmt) => {
                    if (stmt.kind === "return" && stmt.value) {
                        addVariants(
                            resolveMaterialVariants(
                                state,
                                stmt.value,
                                depth - 1,
                                seen,
                            ),
                        );
                    }
                },
            ).block(callee.body);
        }
    }
    return out;
}

/** Resolves a WeakMap entry value expression, falling back to partial object fields if needed. */
function resolveWeakMapValue(
    expr: IrExpression,
    checker: ts.TypeChecker,
    depth: number,
): unknown {
    let resolved = closedGenerationValue(expr, checker);
    if (resolved === UNKNOWN_AT_GENERATION) {
        resolved = generationValue(expr);
    }
    if (resolved !== UNKNOWN_AT_GENERATION) return resolved;
    if (depth <= 0) return UNKNOWN_AT_GENERATION;
    const read = unview(expr);
    if (read.kind === "local" && !read.local.reassigned) {
        const init = localInitializer(read.local);
        if (init) return resolveWeakMapValue(init, checker, depth - 1);
    }
    if (read.kind === "object") {
        const out: Record<string, unknown> = {};
        let count = 0;
        for (let i = 0; i < read.layout.fields.length; i++) {
            const field = read.layout.fields[i]!;
            const valExpr = read.fields[i];
            if (!valExpr) continue;
            const fieldVal = resolveWeakMapValue(valExpr, checker, depth - 1);
            if (fieldVal !== UNKNOWN_AT_GENERATION) {
                out[field.name] = fieldVal;
                count++;
            }
        }
        return count > 0 ? out : UNKNOWN_AT_GENERATION;
    }
    if (read.kind === "object-members") {
        const out: Record<string, unknown> = {};
        let count = 0;
        for (const member of read.members) {
            if (member.kind !== "field") continue;
            const field = read.layout.fields[member.field];
            if (!field) continue;
            const fieldVal = resolveWeakMapValue(
                member.value,
                checker,
                depth - 1,
            );
            if (fieldVal !== UNKNOWN_AT_GENERATION) {
                out[field.name] = fieldVal;
                count++;
            }
        }
        return count > 0 ? out : UNKNOWN_AT_GENERATION;
    }
    return UNKNOWN_AT_GENERATION;
}

/** Collects `WeakMap` side tables keyed by `ShaderMaterial`: declaration -> (variantId -> distinct values). */
function collectShaderWeakMapTables(
    state: ReachState,
    variantIdByName: ReadonlyMap<string, number>,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
): Map<ts.Declaration, Map<number, unknown[]>> {
    const tables = new Map<ts.Declaration, Map<number, unknown[]>>();
    const seenKeys = new Map<ts.Declaration, Map<number, Set<string>>>();
    if (weakMaps.size === 0) return tables;

    const recordEntry = (
        mapLocal: IrLocal,
        variantNames: Iterable<string>,
        resolved: unknown,
    ): void => {
        const decl = mapLocal.declaration as ts.Declaration | undefined;
        if (!decl) return;
        let valueKey: string;
        try {
            valueKey = JSON.stringify(resolved) ?? String(resolved);
        } catch {
            valueKey = String(resolved);
        }
        let table = tables.get(decl);
        if (!table) {
            table = new Map();
            tables.set(decl, table);
        }
        let declSeen = seenKeys.get(decl);
        if (!declSeen) {
            declSeen = new Map();
            seenKeys.set(decl, declSeen);
        }
        for (const name of variantNames) {
            const id = variantIdByName.get(name);
            if (id === undefined) continue;
            let idSeen = declSeen.get(id);
            if (!idSeen) {
                idSeen = new Set();
                declSeen.set(id, idSeen);
            }
            if (idSeen.has(valueKey)) continue;
            idSeen.add(valueKey);
            let list = table.get(id);
            if (!list) {
                list = [];
                table.set(id, list);
            }
            list.push(resolved);
        }
    };

    const traceSet = (
        mapLocal: IrLocal,
        fn: IrFunction | undefined,
        keyExpr: IrExpression,
        valueExpr: IrExpression,
        depth: number,
        visitedFns: Set<IrFunction>,
    ): void => {
        const keyParamIndex = fn ? traceLocalParam(fn, keyExpr) : -1;
        if (fn && keyParamIndex >= 0 && depth > 0 && !visitedFns.has(fn)) {
            const nextVisited = new Set(visitedFns);
            nextVisited.add(fn);
            // Inline a non-reassigned local value declared inside `fn` before parameter substitution.
            let bodyValue = valueExpr;
            const unviewedVal = unview(bodyValue);
            if (
                unviewedVal.kind === "local" &&
                !unviewedVal.local.reassigned &&
                unviewedVal.local.function === fn &&
                !fn.parameters.some((p) => p.local === unviewedVal.local)
            ) {
                const init = localInitializer(unviewedVal.local);
                if (init) bodyValue = init;
            }
            const sites = state.callSites.get(fn) ?? [];
            for (const callSite of sites) {
                if (callSite.kind !== "call") continue;
                const matSiteArg = callSite.arguments[keyParamIndex];
                if (!matSiteArg || matSiteArg.spread) continue;
                const subs = new Map<IrLocal, IrExpression>();
                for (let i = 0; i < fn.parameters.length; i++) {
                    if (i === keyParamIndex) continue;
                    const param = fn.parameters[i]!;
                    const arg = callSite.arguments[i];
                    const explicitUndefined =
                        arg &&
                        !arg.spread &&
                        param.initializer !== undefined &&
                        closedGenerationValue(arg.value, state.checker) ===
                            undefined;
                    if (arg && !arg.spread && !explicitUndefined) {
                        subs.set(param.local, arg.value);
                    } else if (param.initializer) {
                        subs.set(
                            param.local,
                            subs.size > 0
                                ? substituteLocals(param.initializer, subs)
                                : param.initializer,
                        );
                    }
                }
                const nextValue =
                    subs.size > 0
                        ? substituteLocals(bodyValue, subs)
                        : bodyValue;
                const callerFn = findEnclosingFunction(state, callSite);
                traceSet(
                    mapLocal,
                    callerFn,
                    matSiteArg.value,
                    nextValue,
                    depth - 1,
                    nextVisited,
                );
            }
            return;
        }
        const variants = resolveMaterialVariants(state, keyExpr, 4, new Set());
        if (variants.size === 0) return;
        const resolved = resolveWeakMapValue(valueExpr, state.checker, 4);
        if (resolved === UNKNOWN_AT_GENERATION) return;
        recordEntry(mapLocal, variants, resolved);
    };

    for (const setSite of weakMapSetSites(state.program, weakMaps)) {
        traceSet(
            setSite.mapLocal,
            setSite.fn,
            setSite.keyExpr,
            setSite.valueExpr,
            4,
            new Set(),
        );
    }
    return tables;
}

/** Finds all module-scope WeakMap declarations reachable from `fn` (directly or via helpers). */
function findReferencedWeakMapDecls(
    fn: IrFunction,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
): Set<ts.Declaration> {
    const referenced = new Set<ts.Declaration>();
    if (weakMaps.size === 0) return referenced;
    const visited = new Set<IrFunction>();
    const visit = (targetFn: IrFunction, depth: number): void => {
        if (depth < 0 || visited.has(targetFn)) return;
        visited.add(targetFn);
        walker((expr) => {
            if (expr.kind === "local" && weakMaps.has(expr.local)) {
                const decl = expr.local.declaration as
                    ts.Declaration | undefined;
                if (decl) referenced.add(decl);
            } else if (
                depth > 0 &&
                expr.kind === "call" &&
                expr.callee.kind === "function"
            ) {
                visit(expr.callee.function, depth - 1);
            }
        }).block(targetFn.body);
    };
    visit(fn, 6);
    return referenced;
}

/** Whether `stmt` can exit its enclosing block/function via `return`, `break`, or `continue`. */
function statementMayJumpOut(stmt: IrStatement): boolean {
    let jumps = false;
    walker(
        () => {},
        (s) => {
            if (
                s.kind === "return" ||
                s.kind === "break" ||
                s.kind === "continue"
            ) {
                jumps = true;
            }
        },
    ).block({ statements: [stmt] });
    return jumps;
}

/** Visits every expression in `fn`, including parameter default initializers and `fn.body`. */
function walkFunctionExpressions(
    fn: IrFunction,
    visit: (expr: IrExpression) => void,
): void {
    const w = walker(visit);
    for (const param of fn.parameters) {
        if (param.initializer) w.expression(param.initializer);
    }
    w.block(fn.body);
}

/** Whether `expr` references `targetLocal` anywhere. */
function expressionReferencesLocal(
    expr: IrExpression,
    targetLocal: IrLocal,
): boolean {
    let referenced = false;
    walker((e) => {
        if (e.kind === "local" && e.local === targetLocal) {
            referenced = true;
        }
    }).expression(expr);
    return referenced;
}

/** Whether `stmt` references `targetLocal` anywhere. */
function statementReferencesLocal(
    stmt: IrStatement,
    targetLocal: IrLocal,
): boolean {
    let referenced = false;
    walker((expr) => {
        if (expr.kind === "local" && expr.local === targetLocal) {
            referenced = true;
        }
    }).block({ statements: [stmt] });
    return referenced;
}

/**
 * Whether every reference to `targetLocal` in `stmt` is strictly a non-escaping read:
 * either the object of a `.property` access (`local.samplerDecls`) or the sole argument
 * of `allowedWeakMap.has(local)`. Rejects any other call, assignment, or escape.
 */
function statementOnlyNonEscapingReads(
    stmt: IrStatement,
    targetLocal: IrLocal,
    allowedWeakMap: IrLocal,
): boolean {
    if (targetLocal.captured) return false;
    const allowedExprs = new Set<IrExpression>();
    walker((expr) => {
        if (expr.kind === "property") {
            const obj = unview(expr.object);
            if (obj.kind === "local" && obj.local === targetLocal) {
                allowedExprs.add(obj);
            }
        } else if (
            expr.kind === "call" &&
            expr.callee.kind === "intrinsic" &&
            expr.callee.name === "WeakMap.prototype.has" &&
            expr.callee.receiver &&
            expr.arguments.length === 1 &&
            !expr.arguments[0]!.spread
        ) {
            const recv = unview(expr.callee.receiver);
            const arg = unview(expr.arguments[0]!.value);
            if (
                recv.kind === "local" &&
                recv.local === allowedWeakMap &&
                arg.kind === "local" &&
                arg.local === targetLocal
            ) {
                allowedExprs.add(arg);
            }
        }
    }).block({ statements: [stmt] });
    let ok = true;
    walker((expr) => {
        if (
            expr.kind === "local" &&
            expr.local === targetLocal &&
            !allowedExprs.has(expr)
        ) {
            ok = false;
        }
    }).block({ statements: [stmt] });
    return ok;
}

/** Module-scope WeakMaps that are only read/written via direct `.get`/`.has`/`.set` (never `.delete`d or escaped). */
function nonDeletingWeakMaps(
    program: IrProgram,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
): Set<IrLocal> {
    const safe = new Set<IrLocal>(weakMaps.keys());
    if (safe.size === 0) return safe;
    const directReadWriteExprs = new Set<IrExpression>();
    for (const fn of program.functions) {
        walkFunctionExpressions(fn, (expr) => {
            if (
                expr.kind === "call" &&
                expr.callee.kind === "intrinsic" &&
                (expr.callee.name === "WeakMap.prototype.get" ||
                    expr.callee.name === "WeakMap.prototype.has" ||
                    expr.callee.name === "WeakMap.prototype.set") &&
                expr.callee.receiver
            ) {
                const recv = unview(expr.callee.receiver);
                if (recv.kind === "local" && safe.has(recv.local)) {
                    directReadWriteExprs.add(recv);
                }
            }
        });
    }
    for (const fn of program.functions) {
        walkFunctionExpressions(fn, (expr) => {
            if (
                expr.kind === "local" &&
                safe.has(expr.local) &&
                !directReadWriteExprs.has(expr)
            ) {
                safe.delete(expr.local);
            }
        });
    }
    return safe;
}

/**
 * Whether `expr` unconditionally registers the target material in `mapLocal`
 * along every evaluation path, without referencing or escaping `guardLocal`
 * in any branch test, earlier sequence item, or non-key argument.
 */
function expressionUnconditionallyRegisters(
    expr: IrExpression,
    mapLocal: IrLocal,
    guardLocal: IrLocal,
    matchesKey: (keyExpr: IrExpression) => boolean,
    depth: number,
    visited: Set<IrFunction>,
): boolean {
    const cur = unview(expr);
    if (cur.kind === "conditional") {
        return (
            !expressionReferencesLocal(cur.test, guardLocal) &&
            expressionUnconditionallyRegisters(
                cur.then,
                mapLocal,
                guardLocal,
                matchesKey,
                depth,
                visited,
            ) &&
            expressionUnconditionallyRegisters(
                cur.otherwise,
                mapLocal,
                guardLocal,
                matchesKey,
                depth,
                visited,
            )
        );
    }
    if (cur.kind === "sequence") {
        for (const item of cur.expressions) {
            if (
                expressionUnconditionallyRegisters(
                    item,
                    mapLocal,
                    guardLocal,
                    matchesKey,
                    depth,
                    visited,
                )
            ) {
                return true;
            }
            if (expressionReferencesLocal(item, guardLocal)) {
                return false;
            }
        }
        return false;
    }
    if (
        cur.kind === "call" &&
        cur.callee.kind === "intrinsic" &&
        cur.callee.name === "WeakMap.prototype.set" &&
        cur.callee.receiver &&
        cur.arguments.length === 2 &&
        !cur.arguments.some((a) => a.spread)
    ) {
        const recv = unview(cur.callee.receiver);
        return (
            recv.kind === "local" &&
            recv.local === mapLocal &&
            matchesKey(cur.arguments[0]!.value) &&
            !expressionReferencesLocal(cur.arguments[1]!.value, guardLocal)
        );
    }
    if (
        depth > 0 &&
        cur.kind === "call" &&
        cur.callee.kind === "function" &&
        !cur.arguments.some((a) => a.spread)
    ) {
        const callee = cur.callee.function;
        for (
            let argIdx = 0;
            argIdx < cur.arguments.length && argIdx < callee.parameters.length;
            argIdx++
        ) {
            if (
                matchesKey(cur.arguments[argIdx]!.value) &&
                cur.arguments.every(
                    (arg, j) =>
                        j === argIdx ||
                        !expressionReferencesLocal(arg.value, guardLocal),
                ) &&
                functionUnconditionallyRegisters(
                    callee,
                    argIdx,
                    mapLocal,
                    depth - 1,
                    visited,
                )
            ) {
                return true;
            }
        }
    }
    return false;
}

/** Whether `fn` unconditionally calls `mapLocal.set(param[paramIndex], ...)` before any normal return, escape, or observable use of the parameter. */
function functionUnconditionallyRegisters(
    fn: IrFunction,
    paramIndex: number,
    mapLocal: IrLocal,
    depth: number,
    visited: Set<IrFunction>,
): boolean {
    if (fn.async || fn.generator || depth < 0 || visited.has(fn)) return false;
    const param = fn.parameters[paramIndex];
    if (!param || param.rest || param.local.reassigned || param.local.captured)
        return false;
    if (
        fn.parameters.some(
            (p) =>
                p.initializer !== undefined &&
                expressionReferencesLocal(p.initializer, param.local),
        )
    ) {
        return false;
    }
    const nextVisited = new Set(visited);
    nextVisited.add(fn);
    const matchesParam = (keyExpr: IrExpression): boolean =>
        traceLocalParam(fn, keyExpr) === paramIndex;
    for (const stmt of fn.body.statements) {
        if (
            stmt.kind === "expression" &&
            expressionUnconditionallyRegisters(
                stmt.value,
                mapLocal,
                param.local,
                matchesParam,
                depth,
                nextVisited,
            )
        ) {
            return true;
        }
        if (
            statementMayJumpOut(stmt) ||
            !statementOnlyNonEscapingReads(stmt, param.local, mapLocal)
        ) {
            return false;
        }
    }
    return false;
}

/** Whether `expr` aliases `targetLocal` via non-reassigned locals. */
function isAliasOfLocal(expr: IrExpression, targetLocal: IrLocal): boolean {
    let cur = unwrapViewAwait(expr);
    for (let hop = 0; hop < 4 && cur.kind === "local"; hop++) {
        if (cur.local === targetLocal) return true;
        if (cur.local.reassigned) break;
        const init = localInitializer(cur.local);
        if (!init) break;
        cur = unwrapViewAwait(init);
    }
    return false;
}

/** Whether `stmts[startIndex + 1..]` unconditionally registers `targetLocal` in `mapLocal` before any jump, observation, or escape of `targetLocal`. */
function blockUnconditionallyRegistersLocalAfter(
    stmts: readonly IrStatement[],
    startIndex: number,
    targetLocal: IrLocal,
    mapLocal: IrLocal,
): boolean {
    const matchesTarget = (keyExpr: IrExpression): boolean =>
        isAliasOfLocal(keyExpr, targetLocal);
    for (let i = startIndex + 1; i < stmts.length; i++) {
        const stmt = stmts[i]!;
        if (
            stmt.kind === "expression" &&
            expressionUnconditionallyRegisters(
                stmt.value,
                mapLocal,
                targetLocal,
                matchesTarget,
                3,
                new Set(),
            )
        ) {
            return true;
        }
        if (
            statementMayJumpOut(stmt) ||
            statementReferencesLocal(stmt, targetLocal)
        ) {
            return false;
        }
    }
    return false;
}

interface ShaderCreationSite {
    readonly block: IrBlock;
    readonly stmtIndex: number;
    readonly matLocal: IrLocal | undefined;
}

/** Collects every `(weakMapDecl -> Set<variantId>)` where every creation of `variantId` unconditionally populates the WeakMap. */
function collectUnconditionalWeakMapVariants(
    state: ReachState,
    variantIdByName: ReadonlyMap<string, number>,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
    weakMapTables: ReadonlyMap<ts.Declaration, ReadonlyMap<number, unknown[]>>,
): Map<ts.Declaration, Set<number>> {
    const out = new Map<ts.Declaration, Set<number>>();
    if (weakMaps.size === 0 || weakMapTables.size === 0) return out;
    const safeMaps = nonDeletingWeakMaps(state.program, weakMaps);
    if (safeMaps.size === 0) return out;

    const mapLocalByDecl = new Map<ts.Declaration, IrLocal>();
    for (const mapLocal of safeMaps) {
        const decl = mapLocal.declaration as ts.Declaration | undefined;
        if (decl) mapLocalByDecl.set(decl, mapLocal);
    }

    // Collect every `createShaderMaterial` expression per variantId together with its direct `declare` site (if any).
    const sitesByVariant = new Map<number, ShaderCreationSite[]>();
    const directDeclSite = new Map<
        IrExpression,
        { block: IrBlock; stmtIndex: number; matLocal: IrLocal }
    >();

    const recordDirectInit = (
        expr: IrExpression,
        block: IrBlock,
        stmtIndex: number,
        matLocal: IrLocal,
    ): void => {
        const cur = unview(expr);
        if (engineCallName(cur) === "createShaderMaterial") {
            directDeclSite.set(cur, { block, stmtIndex, matLocal });
            return;
        }
        if (cur.kind === "conditional") {
            recordDirectInit(cur.then, block, stmtIndex, matLocal);
            recordDirectInit(cur.otherwise, block, stmtIndex, matLocal);
            return;
        }
        if (cur.kind === "sequence" && cur.expressions.length > 0) {
            recordDirectInit(
                cur.expressions[cur.expressions.length - 1]!,
                block,
                stmtIndex,
                matLocal,
            );
        }
    };

    const recordDirectDecls = (block: IrBlock): void => {
        for (let i = 0; i < block.statements.length; i++) {
            const stmt = block.statements[i]!;
            if (stmt.kind === "declare" && stmt.initializer) {
                recordDirectInit(stmt.initializer, block, i, stmt.local);
            }
            if (stmt.kind === "block") recordDirectDecls(stmt.body);
            else if (stmt.kind === "if") {
                recordDirectDecls(stmt.then);
                if (stmt.otherwise) recordDirectDecls(stmt.otherwise);
            } else if (stmt.kind === "loop" || stmt.kind === "for-of") {
                recordDirectDecls(stmt.body);
            } else if (stmt.kind === "try") {
                recordDirectDecls(stmt.body);
                if (stmt.handler) recordDirectDecls(stmt.handler);
                if (stmt.finalizer) recordDirectDecls(stmt.finalizer);
            } else if (stmt.kind === "switch") {
                for (const c of stmt.cases) recordDirectDecls(c.body);
            }
        }
    };

    for (const fn of state.program.functions) {
        recordDirectDecls(fn.body);
        walkFunctionExpressions(fn, (expr) => {
            if (engineCallName(expr) !== "createShaderMaterial") return;
            const variants = new Set<string>();
            const recorded = state.materialExprVariants.get(expr);
            if (recorded) for (const n of recorded) variants.add(n);
            const runtime = state.atRunTime.get(expr);
            if (runtime?.kind === "material") {
                const runVariants = shaderVariantsOf(runtime.value);
                if (runVariants) {
                    for (const n of runVariants) variants.add(n);
                }
            }
            if (variants.size === 0) return;
            const direct = directDeclSite.get(expr);
            const site: ShaderCreationSite = direct
                ? {
                      block: direct.block,
                      stmtIndex: direct.stmtIndex,
                      matLocal:
                          !direct.matLocal.reassigned &&
                          !direct.matLocal.captured
                              ? direct.matLocal
                              : undefined,
                  }
                : {
                      block: fn.body,
                      stmtIndex: -1,
                      matLocal: undefined,
                  };
            for (const name of variants) {
                const id = variantIdByName.get(name);
                if (id === undefined) continue;
                let list = sitesByVariant.get(id);
                if (!list) {
                    list = [];
                    sitesByVariant.set(id, list);
                }
                list.push(site);
            }
        });
    }

    for (const [decl, table] of weakMapTables) {
        const mapLocal = mapLocalByDecl.get(decl);
        if (!mapLocal) continue;
        const alwaysSet = new Set<number>();
        for (const [variantId, values] of table) {
            if (values.length === 0) continue;
            const sites = sitesByVariant.get(variantId);
            if (!sites || sites.length === 0) continue;
            const allRegistered = sites.every(
                (site) =>
                    site.matLocal !== undefined &&
                    blockUnconditionallyRegistersLocalAfter(
                        site.block.statements,
                        site.stmtIndex,
                        site.matLocal,
                        mapLocal,
                    ),
            );
            if (allRegistered) alwaysSet.add(variantId);
        }
        if (alwaysSet.size > 0) out.set(decl, alwaysSet);
    }
    return out;
}

/** Recognizes a pure 1-statement wrapper `return weakMap.get(param)` / `return weakMap.has(param)`. */
export function pureWeakMapLookupWrapper(
    callee: IrFunction,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
):
    | {
          readonly map: IrLocal;
          readonly decl: ts.Declaration;
          readonly kind: "get" | "has";
          readonly paramIndex: number;
      }
    | undefined {
    if (
        callee.async ||
        callee.generator ||
        callee.body.statements.length !== 1
    ) {
        return undefined;
    }
    const only = callee.body.statements[0]!;
    if (only.kind !== "return" || !only.value) return undefined;
    const expr = unview(only.value);
    if (
        expr.kind !== "call" ||
        expr.callee.kind !== "intrinsic" ||
        (expr.callee.name !== "WeakMap.prototype.get" &&
            expr.callee.name !== "WeakMap.prototype.has") ||
        !expr.callee.receiver ||
        expr.arguments.length !== 1 ||
        expr.arguments[0]!.spread
    ) {
        return undefined;
    }
    const recv = unview(expr.callee.receiver);
    if (recv.kind !== "local" || !weakMaps.has(recv.local)) return undefined;
    const paramIndex = traceLocalParam(callee, expr.arguments[0]!.value);
    if (paramIndex < 0 || callee.parameters[paramIndex]?.rest) return undefined;
    const decl = recv.local.declaration as ts.Declaration | undefined;
    if (!decl) return undefined;
    return {
        map: recv.local,
        decl,
        kind: expr.callee.name === "WeakMap.prototype.has" ? "has" : "get",
        paramIndex,
    };
}

interface WeakMapLookupLocal {
    readonly local: IrLocal;
    readonly kind: "get" | "has";
}

/** Finds top-level non-reassigned locals in `fn` holding `weakMap.get(source)` / `weakMap.has(source)` (directly or via a pure 1-statement wrapper) before any `return viewLocal`. */
function findWeakMapLookupLocals(
    fn: IrFunction,
    viewLocal: IrLocal,
    sourceParamIndex: number,
    weakMaps: ReadonlyMap<IrLocal, IrExpression>,
): Map<ts.Declaration, WeakMapLookupLocal> {
    const lookups = new Map<ts.Declaration, WeakMapLookupLocal>();
    if (weakMaps.size === 0) return lookups;
    for (const stmt of fn.body.statements) {
        let returnsView = false;
        walker(
            () => {},
            (s) => {
                if (s.kind === "return" && s.value) {
                    const v = unview(s.value);
                    if (v.kind === "local" && v.local === viewLocal) {
                        returnsView = true;
                    }
                }
            },
        ).block({ statements: [stmt] });
        if (returnsView) break;
        if (
            stmt.kind !== "declare" ||
            stmt.local.reassigned ||
            !stmt.initializer
        )
            continue;
        const init = unview(stmt.initializer);
        if (init.kind !== "call") continue;
        if (
            init.callee.kind === "intrinsic" &&
            (init.callee.name === "WeakMap.prototype.get" ||
                init.callee.name === "WeakMap.prototype.has") &&
            init.callee.receiver &&
            init.arguments.length === 1 &&
            !init.arguments[0]!.spread
        ) {
            const recv = unview(init.callee.receiver);
            if (recv.kind !== "local" || !weakMaps.has(recv.local)) continue;
            if (
                traceLocalParam(fn, init.arguments[0]!.value) !==
                sourceParamIndex
            )
                continue;
            const decl = recv.local.declaration as ts.Declaration | undefined;
            if (decl && !lookups.has(decl)) {
                lookups.set(decl, {
                    local: stmt.local,
                    kind:
                        init.callee.name === "WeakMap.prototype.has"
                            ? "has"
                            : "get",
                });
            }
            continue;
        }
        if (
            init.callee.kind === "function" &&
            !init.arguments.some((a) => a.spread)
        ) {
            const wrapper = pureWeakMapLookupWrapper(
                init.callee.function,
                weakMaps,
            );
            if (
                wrapper &&
                wrapper.paramIndex < init.arguments.length &&
                traceLocalParam(
                    fn,
                    init.arguments[wrapper.paramIndex]!.value,
                ) === sourceParamIndex &&
                !lookups.has(wrapper.decl)
            ) {
                lookups.set(wrapper.decl, {
                    local: stmt.local,
                    kind: wrapper.kind,
                });
            }
        }
    }
    return lookups;
}

/** A declared uniform's `defaultValue`, as its option gave it. */
function uniformDefaultValue({
    values,
    form,
}: CompiledShaderProgram["uniformDefaults"][number]):
    number | number[] | Float32Array {
    if (form === "float32") return new Float32Array(values);
    return form === undefined && values.length === 1 ? values[0]! : [...values];
}

/** Builds a runtime-faithful plain `ShaderMaterial` stand-in object for a recorded shader variant. */
function buildSourceMaterialStandIn(
    variantId: number,
    program: CompiledShaderProgram,
): Record<string, unknown> {
    const declaredUniformCount =
        program.uniforms.length - (program.liftedUniforms ?? 0);
    interface UniformDecl {
        name: string;
        type: string;
        defaultValue?: number | number[] | Float32Array;
    }
    const uniformDecls: UniformDecl[] = [];
    const uniformValues = new Map<
        string,
        { decl: UniformDecl; value: Float32Array }
    >();
    for (let i = 0; i < declaredUniformCount; i++) {
        const sig = program.uniforms[i]!;
        const colon = sig.indexOf(":");
        if (colon < 0) {
            uniformDecls.push({
                name: sig,
                type: isShaderSystemMatrix(sig)
                    ? shaderSystemUniformType(sig)
                    : "mat4x4<f32>",
            });
            continue;
        }
        const name = sig.slice(0, colon);
        const type = sig.slice(colon + 1);
        const def = program.uniformDefaults.find((d) => d.name === name);
        const decl: UniformDecl = {
            name,
            type,
            ...(def ? { defaultValue: uniformDefaultValue(def) } : {}),
        };
        uniformDecls.push(decl);
        uniformValues.set(name, {
            decl,
            value: new Float32Array(def ? def.values : [0]),
        });
    }
    const samplerDecls = program.samplerDeclarations.map((s) => ({
        name: s.name,
        ...(s.sampleType !== undefined ? { sampleType: s.sampleType } : {}),
        ...(s.viewDimension !== undefined
            ? { viewDimension: s.viewDimension }
            : {}),
        ...(s.comparison !== undefined ? { comparison: s.comparison } : {}),
    }));
    const textureSlots = new Map<string, { decl: unknown; current: unknown }>();
    for (const decl of samplerDecls) {
        textureSlots.set(decl.name, { decl, current: null });
    }
    const storageBufferDecls = program.storageBuffers.map((s) => ({
        name: s.name,
        type: s.type,
    }));
    const storageBufferSlots = new Map<
        string,
        { decl: unknown; current: unknown }
    >();
    for (const decl of storageBufferDecls) {
        storageBufferSlots.set(decl.name, { decl, current: null });
    }
    return {
        __bblVariantId: variantId,
        name: program.name,
        vertexSource: program.vertexSource,
        fragmentSource: program.fragmentSource,
        attributes: [...program.attributes],
        uniformDecls,
        samplerDecls,
        storageBufferDecls,
        needAlphaBlending: program.needAlphaBlending,
        blendMode: program.blendMode,
        needAlphaTesting: program.needAlphaTesting,
        backFaceCulling: program.backFaceCulling,
        depthWrite: program.depthWrite,
        depthOnlyFragment: program.depthOnlyFragment ?? false,
        _uniformValues: uniformValues,
        _textureSlots: textureSlots,
        _storageBufferSlots: storageBufferSlots,
        _uniformVersion: 0,
        _resourceVersion: 0,
        _uboVersion: 0,
    };
}

function ownDescriptorValue(
    obj: object,
    key: string,
): { present: boolean; value: unknown } {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (!desc) return { present: false, value: undefined };
    if ("value" in desc) return { present: true, value: desc.value };
    if (desc.get) return { present: true, value: desc.get.call(obj) };
    return { present: true, value: undefined };
}

/** The properties of a view its derived program is made of. */
const viewProgramKeys: ReadonlySet<string> = new Set([
    "vertexSource",
    "fragmentSource",
    "attributes",
    "uniformDecls",
    "samplerDecls",
    "storageBufferDecls",
    "depthOnlyFragment",
    "blend",
    "transmissive",
    "needAlphaBlending",
    "needAlphaTesting",
    "backFaceCulling",
    "depthWrite",
]);

/**
 * The properties of a view its native record holds of itself: its slots, laid
 * out for its program (`bind_shader_view_slots`), its revisions and the
 * pipeline state the pin caches on a material.
 */
const viewStateKeys: ReadonlySet<string> = new Set([
    "_uniformValues",
    "_textureSlots",
    "_storageBufferSlots",
    "_uniformVersion",
    "_resourceVersion",
    "_uboVersion",
    "_shaderDevice",
    "_shaderBindings",
    "_shaderCustomUbo",
    "_shaderCustomSpec",
    "_shaderCustomData",
    "_shaderCustomVersion",
]);

/**
 * Converts a derived view object's own properties over `base` into
 * `SceneShaderProgramOptions`; "unchanged" where the view changes none of
 * them. Throws where the view defines a property of neither, or its stages do
 * not lower: `lowers` holds that answer per
 * serialized options, for the pass, the combinations of one view repeating
 * the same options.
 */
function buildDerivedProgramOptions(
    base: CompiledShaderProgram,
    view: object,
    lowers: Map<string, boolean>,
): { options: SceneShaderProgramOptions; transmissive: boolean } | "unchanged" {
    const ownVertex = ownDescriptorValue(view, "vertexSource");
    const ownFragment = ownDescriptorValue(view, "fragmentSource");
    const ownAttributes = ownDescriptorValue(view, "attributes");
    const ownUniformDecls = ownDescriptorValue(view, "uniformDecls");
    const ownSamplerDecls = ownDescriptorValue(view, "samplerDecls");
    const ownStorageDecls = ownDescriptorValue(view, "storageBufferDecls");
    const ownDepthOnly = ownDescriptorValue(view, "depthOnlyFragment");
    const ownBlend = ownDescriptorValue(view, "blend");
    const ownTransmissive = ownDescriptorValue(view, "transmissive");
    const ownNeedAlphaBlending = ownDescriptorValue(view, "needAlphaBlending");
    const ownNeedAlphaTesting = ownDescriptorValue(view, "needAlphaTesting");
    const ownBackFaceCulling = ownDescriptorValue(view, "backFaceCulling");
    const ownDepthWrite = ownDescriptorValue(view, "depthWrite");

    const own = Object.getOwnPropertyNames(view);
    for (const key of own)
        if (!viewProgramKeys.has(key) && !viewStateKeys.has(key))
            throw new Error(`A view's program holds no property '${key}'.`);
    if (!own.some((key) => viewProgramKeys.has(key))) return "unchanged";

    const vertexSource =
        ownVertex.present && typeof ownVertex.value === "string"
            ? ownVertex.value
            : base.vertexSource;
    const fragmentSource =
        ownFragment.present && typeof ownFragment.value === "string"
            ? ownFragment.value
            : base.fragmentSource;

    if (!stagesAreVaryingCompatible(vertexSource, fragmentSource))
        throw new Error("The view's stages do not share their varyings.");

    const attributes =
        ownAttributes.present && Array.isArray(ownAttributes.value)
            ? ownAttributes.value.filter(
                  (a): a is string => typeof a === "string",
              )
            : [...base.attributes];

    let uniforms = [...base.uniforms];
    let uniformDefaults = [...base.uniformDefaults];
    let liftedUniforms = base.liftedUniforms;
    if (ownUniformDecls.present && Array.isArray(ownUniformDecls.value)) {
        const nextUniforms: string[] = [];
        const nextDefaults: CompiledShaderProgram["uniformDefaults"][number][] =
            [];
        const baseDefaultByName = new Map(
            base.uniformDefaults.map((d) => [d.name, d] as const),
        );
        const fail = (msg: string): never => {
            throw new Error(msg);
        };
        for (const item of ownUniformDecls.value) {
            if (!item || typeof item !== "object") continue;
            const rec = item as Record<string, unknown>;
            const uName = rec.name;
            const uType = rec.type;
            if (typeof uName !== "string" || typeof uType !== "string")
                continue;
            const rawDef = rec.defaultValue;
            const hasDef = rawDef !== undefined;
            const { signature, components } = typedShaderUniform(
                uName,
                uType,
                hasDef,
                fail,
            );
            nextUniforms.push(signature);
            if (hasDef) {
                const values =
                    typeof rawDef === "number"
                        ? [rawDef]
                        : Array.isArray(rawDef)
                          ? rawDef.map(Number)
                          : ArrayBuffer.isView(rawDef)
                            ? Array.from(rawDef as Float32Array)
                            : [];
                if (values.length === components) {
                    nextDefaults.push({
                        name: uName,
                        values,
                        ...(ArrayBuffer.isView(rawDef)
                            ? { form: "float32" as const }
                            : components === 1 && Array.isArray(rawDef)
                              ? { form: "list" as const }
                              : {}),
                    });
                }
            } else {
                const inherited = baseDefaultByName.get(uName);
                if (inherited) nextDefaults.push(inherited);
            }
        }
        // Preserve any trailing lifted uniforms from `base` still referenced by either stage.
        if ((base.liftedUniforms ?? 0) > 0) {
            const liftedStart =
                base.uniforms.length - (base.liftedUniforms ?? 0);
            const declaredNames = new Set(
                nextUniforms.map((s) =>
                    s.includes(":") ? s.slice(0, s.indexOf(":")) : s,
                ),
            );
            let preservedLifted = 0;
            for (let i = liftedStart; i < base.uniforms.length; i++) {
                const sig = base.uniforms[i]!;
                const colon = sig.indexOf(":");
                const uName = colon > 0 ? sig.slice(0, colon) : sig;
                if (declaredNames.has(uName)) continue;
                if (
                    !vertexSource.includes(uName) &&
                    !fragmentSource.includes(uName)
                )
                    continue;
                nextUniforms.push(sig);
                if (colon > 0) {
                    const inherited = baseDefaultByName.get(uName);
                    if (inherited) nextDefaults.push(inherited);
                }
                preservedLifted++;
            }
            liftedUniforms = preservedLifted > 0 ? preservedLifted : undefined;
        } else {
            liftedUniforms = undefined;
        }
        uniforms = nextUniforms;
        uniformDefaults = nextDefaults;
    }

    const usedNames = new Set<string>();
    let samplerDeclarations: CompiledShaderSampler[] = [
        ...base.samplerDeclarations,
    ];
    if (ownSamplerDecls.present && Array.isArray(ownSamplerDecls.value)) {
        const fail = (msg: string): never => {
            throw new Error(msg);
        };
        const nextSamplers: CompiledShaderSampler[] = [];
        for (const item of ownSamplerDecls.value) {
            if (!item || typeof item !== "object") continue;
            const rec = item as Record<string, unknown>;
            if (typeof rec.name !== "string") continue;
            reserveSamplerPair("sampler", rec.name, usedNames, fail);
            nextSamplers.push({
                name: rec.name,
                sampleType:
                    typeof rec.sampleType === "string"
                        ? shaderSamplerSampleType(rec.sampleType, fail)
                        : "float",
                viewDimension:
                    typeof rec.viewDimension === "string"
                        ? shaderSamplerViewDimension(rec.viewDimension, fail)
                        : "2d",
                comparison: rec.comparison === true,
            });
        }
        checkShaderSamplerCount(nextSamplers.length, fail);
        samplerDeclarations = nextSamplers;
    }

    let storageBuffers: CompiledShaderStorageBuffer[] = [
        ...base.storageBuffers,
    ];
    if (ownStorageDecls.present && Array.isArray(ownStorageDecls.value)) {
        const fail = (msg: string): never => {
            throw new Error(msg);
        };
        const nextStorage: CompiledShaderStorageBuffer[] = [];
        for (const item of ownStorageDecls.value) {
            if (!item || typeof item !== "object") continue;
            const rec = item as Record<string, unknown>;
            if (typeof rec.name !== "string" || typeof rec.type !== "string")
                continue;
            nextStorage.push(
                shaderStorageBufferDeclaration(
                    rec.name,
                    rec.type,
                    usedNames,
                    fail,
                    fail,
                ),
            );
        }
        storageBuffers = nextStorage;
    }

    let blend: CompiledShaderProgram["blend"] = base.blend;
    let needAlphaBlending =
        ownNeedAlphaBlending.present &&
        typeof ownNeedAlphaBlending.value === "boolean"
            ? ownNeedAlphaBlending.value
            : base.needAlphaBlending;
    if (ownBlend.present && ownBlend.value !== undefined) {
        const fail = (msg: string): never => {
            throw new Error(msg);
        };
        blend = knownBlendState(ownBlend.value as GenerationValue, fail);
        if (!ownNeedAlphaBlending.present) needAlphaBlending = true;
    }

    const needAlphaTesting =
        ownNeedAlphaTesting.present &&
        typeof ownNeedAlphaTesting.value === "boolean"
            ? ownNeedAlphaTesting.value
            : base.needAlphaTesting;
    const backFaceCulling =
        ownBackFaceCulling.present &&
        typeof ownBackFaceCulling.value === "boolean"
            ? ownBackFaceCulling.value
            : base.backFaceCulling;
    const depthWrite =
        ownDepthWrite.present && typeof ownDepthWrite.value === "boolean"
            ? ownDepthWrite.value
            : base.depthWrite;

    const depthOnlyFragment =
        ownDepthOnly.present && typeof ownDepthOnly.value === "boolean"
            ? ownDepthOnly.value
            : base.depthOnlyFragment;

    const transmissive =
        ownTransmissive.present && typeof ownTransmissive.value === "boolean"
            ? ownTransmissive.value
            : false;

    const options: SceneShaderProgramOptions = {
        vertexSource,
        fragmentSource,
        attributes,
        uniforms,
        ...(liftedUniforms !== undefined && liftedUniforms > 0
            ? { liftedUniforms }
            : {}),
        uniformDefaults,
        samplers: samplerDeclarations.map((s) => s.name),
        samplerDeclarations,
        ...(base.externalTextures && base.externalTextures.length > 0
            ? { externalTextures: [...base.externalTextures] }
            : {}),
        storageBuffers,
        defines: [...base.defines],
        needAlphaBlending,
        blendMode: base.blendMode,
        ...(blend ? { blend } : {}),
        needAlphaTesting,
        backFaceCulling,
        depthWrite,
        ...(base.depthCompare !== undefined
            ? { depthCompare: base.depthCompare }
            : {}),
        ...(depthOnlyFragment !== undefined ? { depthOnlyFragment } : {}),
        ...(base.thinInstanceColorOption !== undefined
            ? { thinInstanceColorOption: base.thinInstanceColorOption }
            : {}),
        ...(base.useThinInstances !== undefined
            ? { useThinInstances: base.useThinInstances }
            : {}),
        ...(base.useThinInstanceColors !== undefined
            ? { useThinInstanceColors: base.useThinInstanceColors }
            : {}),
        ...(base.runtimeInstanceLayoutCheck !== undefined
            ? { runtimeInstanceLayoutCheck: base.runtimeInstanceLayoutCheck }
            : {}),
        ...(base.topology !== undefined ? { topology: base.topology } : {}),
        ...(base.depthBias !== undefined ? { depthBias: base.depthBias } : {}),
        ...(base.depthBiasSlopeScale !== undefined
            ? { depthBiasSlopeScale: base.depthBiasSlopeScale }
            : {}),
    };
    const key = JSON.stringify(options);
    let valid = lowers.get(key);
    if (valid === undefined) {
        try {
            lowerWgslShaderProgram({ name: "derived", ...options });
            valid = true;
        } catch {
            valid = false;
        }
        lowers.set(key, valid);
    }
    if (!valid) throw new Error("The view's stages do not lower.");
    return { options, transmissive };
}

/** Extracts any own uniform values added to `view._uniformValues` that vary with `runtimeParamLocal`. */
function detectRuntimeUniforms(
    baseUniformNames: ReadonlySet<string>,
    view1: object,
    view2: object,
    runtimeParamLocal: IrLocal,
): ShaderViewRuntimeUniform[] {
    const desc1 = ownDescriptorValue(view1, "_uniformValues");
    const desc2 = ownDescriptorValue(view2, "_uniformValues");
    if (
        !desc1.present ||
        !desc2.present ||
        !types.isMap(desc1.value) ||
        !types.isMap(desc2.value)
    ) {
        return [];
    }
    const map1 = desc1.value as ReadonlyMap<unknown, unknown>;
    const map2 = desc2.value as ReadonlyMap<unknown, unknown>;
    const out: ShaderViewRuntimeUniform[] = [];
    for (const [name, slot1] of map1.entries()) {
        if (typeof name !== "string" || baseUniformNames.has(name)) continue;
        const slot2 = map2.get(name);
        if (
            !slot1 ||
            !slot2 ||
            typeof slot1 !== "object" ||
            typeof slot2 !== "object"
        )
            continue;
        const v1 = (slot1 as { value?: ArrayLike<number> }).value;
        const v2 = (slot2 as { value?: ArrayLike<number> }).value;
        if (!v1 || !v2 || v1.length !== v2.length || v1.length === 0) continue;
        const lanes: Array<
            { kind: "const"; value: number } | { kind: "param"; local: IrLocal }
        > = [];
        let usesParam = false;
        let valid = true;
        for (let i = 0; i < v1.length; i++) {
            const a = Number(v1[i]);
            const b = Number(v2[i]);
            if (a === 1 && b === 2) {
                lanes.push({ kind: "param", local: runtimeParamLocal });
                usesParam = true;
            } else if (a === b && Number.isFinite(a)) {
                lanes.push({ kind: "const", value: a });
            } else {
                valid = false;
                break;
            }
        }
        if (usesParam && valid) {
            out.push({ name, lanes });
        }
    }
    return out;
}

/** Extracts any own uniform values added to `view._uniformValues` whose values differ from `defaults`. */
function detectConstantUniformOverrides(
    baseUniformNames: ReadonlySet<string>,
    defaults: ReadonlyArray<{
        readonly name: string;
        readonly values: readonly number[];
    }>,
    view: object,
    alreadyCovered: ReadonlySet<string>,
): ShaderViewRuntimeUniform[] {
    const desc = ownDescriptorValue(view, "_uniformValues");
    if (!desc.present || !types.isMap(desc.value)) return [];
    const defaultByName = new Map(defaults.map((d) => [d.name, d.values]));
    const map = desc.value as ReadonlyMap<unknown, unknown>;
    const out: ShaderViewRuntimeUniform[] = [];
    for (const [name, slot] of map.entries()) {
        if (
            typeof name !== "string" ||
            baseUniformNames.has(name) ||
            alreadyCovered.has(name)
        )
            continue;
        if (!slot || typeof slot !== "object") continue;
        const val = (slot as { value?: ArrayLike<number> }).value;
        if (!val || val.length === 0) continue;
        const nums: number[] = [];
        let finite = true;
        for (let i = 0; i < val.length; i++) {
            const n = Number(val[i]);
            if (!Number.isFinite(n)) {
                finite = false;
                break;
            }
            nums.push(n);
        }
        if (!finite) continue;
        const def = defaultByName.get(name);
        const matchesDefault =
            def !== undefined &&
            def.length === nums.length &&
            def.every((d, i) => d === nums[i]);
        if (!matchesDefault) {
            out.push({
                name,
                lanes: nums.map((value) => ({ kind: "const", value })),
            });
        }
    }
    return out;
}

/**
 * Discovers all `ShaderMaterial` view-deriving functions in `state.program`,
 * evaluates them per base shader variant, records derived shader programs in
 * `state.sceneManifest`, and stores the dispatch tables in `state.shaderViewDerivations`.
 */
export function lowerShaderMaterialViews(state: ReachState): void {
    if (!state.features.has("material:shader-view")) return;
    const candidates = findViewDerivingFunctions(state);
    if (candidates.length === 0) return;

    const basePrograms = state.sceneManifest.reachedShaderPrograms.slice();
    if (basePrograms.length === 0) return;
    const derivedOptionsLower = new Map<string, boolean>();

    const variantIdByName = new Map<string, number>();
    for (let i = 0; i < basePrograms.length; i++) {
        variantIdByName.set(basePrograms[i]!.name, i);
    }
    const weakMaps = moduleScopeWeakMaps(state.program);
    const weakMapTables = collectShaderWeakMapTables(
        state,
        variantIdByName,
        weakMaps,
    );
    const unconditionalWeakMaps = collectUnconditionalWeakMapVariants(
        state,
        variantIdByName,
        weakMaps,
        weakMapTables,
    );
    const sourceFiles = state.compilerProgram.getSourceFiles();

    const derived: ViewDerivingCandidate[] = [];
    for (const candidate of candidates) {
        const { fn, viewLocal, sourceParamIndex } = candidate;
        const referencedWeakMaps = findReferencedWeakMapDecls(fn, weakMaps);
        const weakMapLookupLocals = findWeakMapLookupLocals(
            fn,
            viewLocal,
            sourceParamIndex,
            weakMaps,
        );
        const paramCount = fn.parameters.length;
        const discreteParams: Array<{
            readonly index: number;
            readonly local: IrLocal;
            readonly values: readonly (number | string | boolean)[];
        }> = [];
        const runtimeNumberParams: number[] = [];
        const opaqueParams = new Set<number>();

        for (let i = 0; i < paramCount; i++) {
            if (i === sourceParamIndex) continue;
            const param = fn.parameters[i]!;
            const handleKind = engineHandleKind(param.local.type);
            if (handleKind !== undefined) {
                opaqueParams.add(i);
                continue;
            }
            const possible = resolvePossibleScalars(
                state,
                {
                    kind: "local",
                    local: param.local,
                    type: param.local.type,
                    node: param.local.declaration,
                },
                fn,
                3,
            );
            if (possible && possible.length > 0 && possible.length <= 8) {
                discreteParams.push({
                    index: i,
                    local: param.local,
                    values: possible,
                });
            } else if (
                (state.checker.getNonNullableType(param.local.type).flags &
                    ts.TypeFlags.NumberLike) !==
                0
            ) {
                runtimeNumberParams.push(i);
            } else {
                opaqueParams.add(i);
            }
        }

        // Cartesian product of discrete parameter values (bounded).
        const combos: Array<Map<number, number | string | boolean>> = [
            new Map<number, number | string | boolean>(),
        ];
        for (const dp of discreteParams) {
            const next: Array<Map<number, number | string | boolean>> = [];
            for (const existing of combos) {
                for (const val of dp.values) {
                    const copy = new Map(existing);
                    copy.set(dp.index, val);
                    next.push(copy);
                }
            }
            combos.length = 0;
            combos.push(...next);
        }

        const entries: ShaderViewDerivationEntry[] = [];
        const target = fn.declaration as ExecutedTarget;

        const runForVariant = (
            baseId: number,
            combo: ReadonlyMap<number, number | string | boolean>,
            runtimeOverrides: ReadonlyMap<number, number>,
            weakMapEntries: ReadonlyMap<ts.Declaration, unknown>,
        ):
            | {
                  view: object;
                  base: CompiledShaderProgram;
                  sourceObj: Record<string, unknown>;
              }
            | undefined => {
            const base = basePrograms[baseId]!;
            const sourceObj = buildSourceMaterialStandIn(baseId, base);
            const args: (ExecutedArgument | undefined)[] = [];
            const standIns = new Map<number, unknown>();
            for (let i = 0; i < paramCount; i++) {
                if (i === sourceParamIndex) {
                    standIns.set(i, sourceObj);
                    args.push(undefined);
                } else if (opaqueParams.has(i)) {
                    standIns.set(i, {});
                    args.push(undefined);
                } else if (runtimeOverrides.has(i)) {
                    args.push(runtimeOverrides.get(i));
                } else if (combo.has(i)) {
                    args.push(combo.get(i));
                } else {
                    args.push(undefined);
                }
            }
            const context: ExecutedFunctionContext = {
                checker: state.checker,
                sourceFiles,
                model: true,
                fail: (_node, message) => {
                    throw new Error(message);
                },
                foldEnclosing: () => undefined,
                standInArguments: standIns,
                pinnedStandIn: (name) => {
                    if (name === "createMaterialView") {
                        return (src: object): object =>
                            Object.create(src) as object;
                    }
                    if (name === "isShaderMaterial") {
                        return (m: unknown) =>
                            Boolean(
                                m &&
                                typeof m === "object" &&
                                "__bblVariantId" in m,
                            );
                    }
                    if (name === "isStandardMaterial") {
                        return () => false;
                    }
                    return undefined;
                },
                declarationStandIn: (decl) => {
                    if (!weakMapTables.has(decl)) return undefined;
                    const wm = new WeakMap<object, unknown>();
                    if (weakMapEntries.has(decl)) {
                        wm.set(sourceObj, weakMapEntries.get(decl));
                    }
                    return wm;
                },
            };
            try {
                const res = runApplicationModel(
                    context,
                    target,
                    args,
                    `ShaderMaterial view '${fn.name}'`,
                );
                if (
                    !res.value ||
                    typeof res.value !== "object" ||
                    Object.getPrototypeOf(res.value) !== sourceObj
                ) {
                    return undefined;
                }
                return { view: res.value, base, sourceObj };
            } catch {
                return undefined;
            }
        };

        interface EvaluatedOutcome {
            readonly derived: {
                readonly options: SceneShaderProgramOptions;
                readonly transmissive: boolean;
            };
            readonly runtimeUniforms: ShaderViewRuntimeUniform[];
            readonly fingerprint: string;
        }

        type FollowedView =
            /** A view that defines nothing its program reads. */
            | { readonly kind: "unchanged" }
            | { readonly kind: "derived"; readonly outcome: EvaluatedOutcome };
        type EvaluatedViewResult =
            | { readonly kind: "no-view" }
            /** A view whose definitions generation cannot derive a program from. */
            | { readonly kind: "unfollowed" }
            | FollowedView;
        const followed = (
            result: EvaluatedViewResult | undefined,
        ): result is FollowedView =>
            result?.kind === "unchanged" || result?.kind === "derived";

        const sameEvaluatedViewResult = (
            a: EvaluatedViewResult,
            b: EvaluatedViewResult,
        ): boolean =>
            a.kind === b.kind &&
            (a.kind !== "derived" ||
                (b.kind === "derived" &&
                    a.outcome.fingerprint === b.outcome.fingerprint));

        const evaluateOutcome = (
            baseId: number,
            combo: ReadonlyMap<number, number | string | boolean>,
            weakMapEntries: ReadonlyMap<ts.Declaration, unknown>,
        ): EvaluatedViewResult => {
            const run1Overrides = new Map<number, number>();
            for (const idx of runtimeNumberParams) run1Overrides.set(idx, 1);
            const run1 = runForVariant(
                baseId,
                combo,
                run1Overrides,
                weakMapEntries,
            );
            if (!run1) return { kind: "no-view" };
            let derived: ReturnType<typeof buildDerivedProgramOptions>;
            try {
                derived = buildDerivedProgramOptions(
                    run1.base,
                    run1.view,
                    derivedOptionsLower,
                );
            } catch {
                return { kind: "unfollowed" };
            }
            if (derived === "unchanged") return { kind: "unchanged" };

            const baseUniformNames = new Set(
                run1.base.uniforms.map((s) =>
                    s.includes(":") ? s.slice(0, s.indexOf(":")) : s,
                ),
            );
            let runtimeUniforms: ShaderViewRuntimeUniform[] = [];
            if (runtimeNumberParams.length === 1) {
                const rtIdx = runtimeNumberParams[0]!;
                const run2Overrides = new Map<number, number>([[rtIdx, 2]]);
                const run2 = runForVariant(
                    baseId,
                    combo,
                    run2Overrides,
                    weakMapEntries,
                );
                if (run2) {
                    runtimeUniforms = detectRuntimeUniforms(
                        baseUniformNames,
                        run1.view,
                        run2.view,
                        fn.parameters[rtIdx]!.local,
                    );
                }
            }
            const coveredUniforms = new Set(runtimeUniforms.map((u) => u.name));
            const constOverrides = detectConstantUniformOverrides(
                baseUniformNames,
                derived.options.uniformDefaults,
                run1.view,
                coveredUniforms,
            );
            if (constOverrides.length > 0) {
                runtimeUniforms = [...runtimeUniforms, ...constOverrides];
            }
            const fingerprint = JSON.stringify({
                options: derived.options,
                transmissive: derived.transmissive,
                runtimeUniforms: runtimeUniforms.map((u) => ({
                    name: u.name,
                    lanes: u.lanes.map((lane) =>
                        lane.kind === "param"
                            ? { kind: "param", id: lane.local.id }
                            : lane,
                    ),
                })),
            });
            return {
                kind: "derived",
                outcome: { derived, runtimeUniforms, fingerprint },
            };
        };

        const registerOutcome = (
            baseId: number,
            result: FollowedView,
            guards: ShaderViewDerivationEntry["discreteGuards"],
        ): void => {
            if (result.kind === "unchanged") {
                entries.push({
                    sourceVariantId: baseId,
                    discreteGuards: guards,
                    runtimeUniforms: [],
                });
                return;
            }
            const { outcome } = result;
            let reached: { name: string; id: number };
            try {
                reached = reachSceneShaderProgram(
                    { sceneManifest: state.sceneManifest },
                    undefined,
                    outcome.derived.options,
                    fn.declaration,
                    {
                        name: (m) => {
                            throw new Error(m);
                        },
                        uniforms: (m) => {
                            throw new Error(m);
                        },
                    },
                );
            } catch {
                return;
            }
            // A view the program sets to cover is named by its source's program.
            if (
                state.sceneManifest.coversShaderProgram(
                    basePrograms[baseId]!.name,
                )
            )
                state.sceneManifest.coverShaderPrograms([reached.name]);
            entries.push({
                sourceVariantId: baseId,
                derived: {
                    variantId: reached.id,
                    transmissive: outcome.derived.transmissive,
                },
                discreteGuards: guards,
                runtimeUniforms: outcome.runtimeUniforms,
            });
        };

        const emptyWeakMapEntries = new Map<ts.Declaration, unknown>();

        for (const combo of combos) {
            const baseGuards = discreteParams
                .filter((dp) => dp.values.length > 1)
                .map((dp) => ({
                    paramIndex: dp.index,
                    local: dp.local,
                    value: combo.get(dp.index)!,
                }));

            for (let baseId = 0; baseId < basePrograms.length; baseId++) {
                const matchingTables: Array<{
                    readonly decl: ts.Declaration;
                    readonly values: readonly unknown[];
                }> = [];
                for (const [decl, table] of weakMapTables) {
                    if (!referencedWeakMaps.has(decl)) continue;
                    const values = table.get(baseId);
                    if (values && values.length > 0) {
                        matchingTables.push({ decl, values });
                    }
                }

                if (matchingTables.length === 0) {
                    const evaluated = evaluateOutcome(
                        baseId,
                        combo,
                        emptyWeakMapEntries,
                    );
                    if (followed(evaluated)) {
                        registerOutcome(baseId, evaluated, baseGuards);
                    }
                    continue;
                }

                // Evaluate the bounded Cartesian combination of every participating
                // WeakMap's presence/absence and recorded values, guarding every
                // participating table that affects the outcome at `return view`.
                const MAX_WEAKMAP_TABLES = 4;
                const MAX_WEAKMAP_EVALUATIONS = 64;
                if (matchingTables.length > MAX_WEAKMAP_TABLES) continue;
                let totalEvaluations = 1;
                for (const table of matchingTables) {
                    totalEvaluations *= table.values.length + 1;
                    if (totalEvaluations > MAX_WEAKMAP_EVALUATIONS) break;
                }
                if (totalEvaluations > MAX_WEAKMAP_EVALUATIONS) continue;

                const maskCount = 1 << matchingTables.length;
                let requiredMask = 0;
                for (let i = 0; i < matchingTables.length; i++) {
                    if (
                        unconditionalWeakMaps
                            .get(matchingTables[i]!.decl)
                            ?.has(baseId)
                    ) {
                        requiredMask |= 1 << i;
                    }
                }
                const maskOutcomes: EvaluatedViewResult[] = [];
                let hasConflict = false;

                for (let mask = 0; mask < maskCount; mask++) {
                    if ((mask & requiredMask) !== requiredMask) {
                        maskOutcomes.push({ kind: "no-view" });
                        continue;
                    }
                    const presentIndices: number[] = [];
                    for (let i = 0; i < matchingTables.length; i++) {
                        if ((mask & (1 << i)) !== 0) presentIndices.push(i);
                    }
                    const maskState: {
                        result: EvaluatedViewResult | undefined;
                        conflict: boolean;
                    } = { result: undefined, conflict: false };
                    const entryMap = new Map<ts.Declaration, unknown>();

                    const visitValues = (pos: number): void => {
                        if (maskState.conflict) return;
                        if (pos === presentIndices.length) {
                            const evaluated = evaluateOutcome(
                                baseId,
                                combo,
                                entryMap,
                            );
                            if (!maskState.result) {
                                maskState.result = evaluated;
                            } else if (
                                !sameEvaluatedViewResult(
                                    maskState.result,
                                    evaluated,
                                )
                            ) {
                                maskState.conflict = true;
                            }
                            return;
                        }
                        const table = matchingTables[presentIndices[pos]!]!;
                        for (const val of table.values) {
                            entryMap.set(table.decl, val);
                            visitValues(pos + 1);
                            if (maskState.conflict) return;
                        }
                        entryMap.delete(table.decl);
                    };

                    visitValues(0);
                    if (maskState.conflict || !maskState.result) {
                        hasConflict = true;
                        break;
                    }
                    maskOutcomes.push(maskState.result);
                }

                if (hasConflict) {
                    // Registered with conflicting WeakMap payloads for the same variant
                    // and presence state; do not emit a guessed case.
                    continue;
                }
                if (!maskOutcomes.some(followed)) {
                    continue;
                }

                const guardLocals: Array<IrLocal | undefined> =
                    matchingTables.map((t) => {
                        const lookup = weakMapLookupLocals.get(t.decl);
                        if (!lookup) return undefined;
                        if (
                            lookup.kind === "get" &&
                            !t.values.every((v) => Boolean(v))
                        ) {
                            return undefined;
                        }
                        return lookup.local;
                    });

                interface GuardBucket {
                    readonly bits: readonly boolean[];
                    readonly result: FollowedView;
                }

                const partitionByGuards = (
                    guardIndices: readonly number[],
                ): GuardBucket[] | undefined => {
                    const bucketCount = 1 << guardIndices.length;
                    const buckets: GuardBucket[] = [];
                    // Emit all-true combinations before false combinations so single-guard
                    // chains spell `if (local == true) ... else if (local == false) ...`.
                    for (let assign = bucketCount - 1; assign >= 0; assign--) {
                        let bucketOutcome: EvaluatedViewResult | undefined;
                        for (let mask = 0; mask < maskCount; mask++) {
                            let matches = true;
                            for (let g = 0; g < guardIndices.length; g++) {
                                const maskBit =
                                    (mask & (1 << guardIndices[g]!)) !== 0;
                                const assignBit =
                                    (assign &
                                        (1 <<
                                            (guardIndices.length - 1 - g))) !==
                                    0;
                                if (maskBit !== assignBit) {
                                    matches = false;
                                    break;
                                }
                            }
                            if (!matches) continue;
                            const m = maskOutcomes[mask]!;
                            if (m.kind === "no-view") continue;
                            if (!bucketOutcome) {
                                bucketOutcome = m;
                            } else if (
                                !sameEvaluatedViewResult(bucketOutcome, m)
                            ) {
                                return undefined;
                            }
                        }
                        if (followed(bucketOutcome)) {
                            const bits: boolean[] = [];
                            for (let g = 0; g < guardIndices.length; g++) {
                                bits.push(
                                    (assign &
                                        (1 <<
                                            (guardIndices.length - 1 - g))) !==
                                        0,
                                );
                            }
                            buckets.push({
                                bits,
                                result: bucketOutcome,
                            });
                        }
                    }
                    return buckets;
                };

                const guardableIndices: number[] = [];
                for (let i = 0; i < matchingTables.length; i++) {
                    if (guardLocals[i]) guardableIndices.push(i);
                }

                const pickSubset = (
                    size: number,
                    start: number,
                    current: number[],
                ):
                    | {
                          readonly guards: readonly number[];
                          readonly buckets: readonly GuardBucket[];
                      }
                    | undefined => {
                    if (current.length === size) {
                        const buckets = partitionByGuards(current);
                        return buckets
                            ? { guards: current.slice(), buckets }
                            : undefined;
                    }
                    for (
                        let i = start;
                        i <= guardableIndices.length - (size - current.length);
                        i++
                    ) {
                        current.push(guardableIndices[i]!);
                        const found = pickSubset(size, i + 1, current);
                        current.pop();
                        if (found) return found;
                    }
                    return undefined;
                };

                let chosen:
                    | {
                          readonly guards: readonly number[];
                          readonly buckets: readonly GuardBucket[];
                      }
                    | undefined;
                for (
                    let size = 0;
                    size <= guardableIndices.length && !chosen;
                    size++
                ) {
                    chosen = pickSubset(size, 0, []);
                }

                if (!chosen) {
                    // Outcome depends on a WeakMap without a usable runtime lookup local;
                    // skip cleanly rather than conflating or omitting guards.
                    continue;
                }

                for (const bucket of chosen.buckets) {
                    const guards: ShaderViewDerivationEntry["discreteGuards"] =
                        [
                            ...baseGuards,
                            ...chosen.guards.map((tableIdx, g) => ({
                                paramIndex: -1,
                                local: guardLocals[tableIdx]!,
                                value: bucket.bits[g]!,
                            })),
                        ];
                    registerOutcome(baseId, bucket.result, guards);
                }
            }
        }

        if (entries.some((entry) => entry.derived)) {
            state.shaderViewDerivations.set(fn, { viewLocal, entries });
            derived.push(candidate);
        }
    }
    for (const definition of heldDefinitions(state, derived))
        state.heldViewDefinitions.add(definition);
}

/**
 * Emits C++ statements deriving `view` before `return` in the view-deriving
 * function `maker`: a source material whose view generation did not follow
 * refuses.
 */
export function spellShaderViewDerivationCpp(
    maker: string,
    derivation: ShaderViewDerivation,
    engineCpp: string,
    viewCpp: string,
    paramAs: (local: IrLocal, want: "number" | "boolean" | "string") => string,
): string[] {
    // Partition entries by the set of guarded locals first so each distinct
    // guard set gets its own independent `switch` or `if / else if` chain.
    const chains = new Map<
        string,
        Map<
            string,
            {
                guards: ShaderViewDerivationEntry["discreteGuards"];
                cases: ShaderViewDerivationEntry[];
            }
        >
    >();
    for (const entry of derivation.entries) {
        const guardSetKey = entry.discreteGuards
            .map((g) => `${g.paramIndex}:${g.local.id}`)
            .join(",");
        let groups = chains.get(guardSetKey);
        if (!groups) {
            groups = new Map();
            chains.set(guardSetKey, groups);
        }
        const valueKey = entry.discreteGuards
            .map(
                (g) =>
                    `${g.paramIndex}:${g.local.id}=${JSON.stringify(g.value)}`,
            )
            .join("&&");
        let group = groups.get(valueKey);
        if (!group) {
            group = { guards: entry.discreteGuards, cases: [] };
            groups.set(valueKey, group);
        }
        group.cases.push(entry);
    }

    const lines: string[] = [];
    lines.push(
        `{ const std::uint32_t bbl_view_src = bbl::shader_material_view_variant(${engineCpp}, ${viewCpp});`,
        "bool bbl_view_followed = false;",
    );
    for (const groups of chains.values()) {
        let firstGroup = true;
        for (const { guards, cases } of groups.values()) {
            if (guards.length > 0) {
                const cond = guards
                    .map((g) => {
                        const expr =
                            typeof g.value === "number"
                                ? `${paramAs(g.local, "number")} == ${Number.isInteger(g.value) ? `${g.value}.0` : String(g.value)}`
                                : typeof g.value === "boolean"
                                  ? `${paramAs(g.local, "boolean")} == ${g.value ? "true" : "false"}`
                                  : `${paramAs(g.local, "string")} == std::string(${stringLiteral(g.value)})`;
                        return guards.length > 1 ? `(${expr})` : expr;
                    })
                    .join(" && ");
                lines.push(`${firstGroup ? "if" : "else if"} (${cond}) {`);
            }
            lines.push("switch (bbl_view_src) {");
            for (const c of cases) {
                const extraUniforms = c.runtimeUniforms
                    .map((u) => {
                        const laneExprs = u.lanes.map((lane) =>
                            lane.kind === "param"
                                ? paramAs(lane.local, "number")
                                : Number.isInteger(lane.value)
                                  ? `${lane.value}.0`
                                  : String(lane.value),
                        );
                        return `bbl::set_shader_uniform(${engineCpp}, ${viewCpp}, ${stringLiteral(u.name)}, std::array<double, ${laneExprs.length}>{${laneExprs.join(", ")}});`;
                    })
                    .join(" ");
                lines.push(
                    `case ${c.sourceVariantId}u:${c.derived ? ` bbl::derive_shader_material_view(${engineCpp}, ${viewCpp}, ${c.derived.variantId}u, ${c.derived.transmissive});` : ""}${extraUniforms ? ` ${extraUniforms}` : ""} bbl_view_followed = true; break;`,
                );
            }
            lines.push("default: break; }");
            if (guards.length > 0) lines.push("}");
            firstGroup = false;
        }
    }
    lines.push(
        `if (!bbl_view_followed) bbl::refuse_shader_material_view(${engineCpp}, ${viewCpp}, ${stringLiteral(maker)});`,
        "}",
    );
    return lines;
}
