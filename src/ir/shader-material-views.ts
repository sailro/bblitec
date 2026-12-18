/**
 * Lowers `ShaderMaterial` view derivations (`createMaterialView(source, { features: 0 })`
 * followed by `Object.defineProperties` / `Object.defineProperty` redefining shader
 * program properties on the view) into compile-time derived shader variants dispatched
 * via `bbl::derive_shader_material_view`.
 */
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
import {
    reflectWgslModule,
    reflectWgslStruct,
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
    UNKNOWN_AT_GENERATION,
    type GenerationValue,
} from "./engine.js";
import type { IrExpression, IrFunction, IrLocal } from "./model.js";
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

/** Whether `fn` calls `Object.defineProperty` / `Object.defineProperties` on `local` (directly or via 1-hop helper). */
function definesOnView(fn: IrFunction, viewLocal: IrLocal): boolean {
    let found = false;
    const checkBlock = (
        targetFn: IrFunction,
        targetLocal: IrLocal,
        depth: number,
    ): void => {
        walker((expr) => {
            if (found || expr.kind !== "call") return;
            if (
                expr.callee.kind === "intrinsic" &&
                (expr.callee.name === "Object.defineProperties" ||
                    expr.callee.name === "Object.defineProperty") &&
                expr.arguments.length >= 2 &&
                !expr.arguments[0]!.spread
            ) {
                const target = unview(expr.arguments[0]!.value);
                if (target.kind === "local" && target.local === targetLocal) {
                    found = true;
                }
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
                        checkBlock(
                            callee,
                            callee.parameters[i]!.local,
                            depth - 1,
                        );
                    }
                }
            }
        }).block(targetFn.body);
    };
    checkBlock(fn, viewLocal, 2);
    return found;
}

interface ViewDerivingCandidate {
    readonly fn: IrFunction;
    readonly viewLocal: IrLocal;
    readonly sourceParamIndex: number;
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
            // Resolve `const src = material as ShaderMaterial;` -> parameter index.
            let current: IrExpression = srcArg;
            for (let hop = 0; hop < 4 && current.kind === "local"; hop++) {
                const paramIdx = fn.parameters.findIndex(
                    (p) =>
                        p.local ===
                        (current as { kind: "local"; local: IrLocal }).local,
                );
                if (paramIdx >= 0) {
                    sourceParamIndex = paramIdx;
                    break;
                }
                const init = localInitializer(current.local);
                if (!init) break;
                current = unview(init);
            }
            if (sourceParamIndex < 0) return;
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
        if (!definesOnView(fn, viewLocal)) continue;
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
        candidates.push({ fn, viewLocal, sourceParamIndex });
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
    if (
        typeof known === "number" ||
        typeof known === "string" ||
        typeof known === "boolean"
    ) {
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

/** Collects `WeakMap` side tables keyed by `ShaderMaterial`: declaration -> (variantId -> value). */
function collectShaderWeakMapTables(
    state: ReachState,
    variantIdByName: ReadonlyMap<string, number>,
): Map<ts.Declaration, Map<number, unknown>> {
    const tables = new Map<ts.Declaration, Map<number, unknown>>();
    const weakMaps = moduleScopeWeakMaps(state.program);
    if (weakMaps.size === 0) return tables;

    const recordEntry = (
        mapLocal: IrLocal,
        variantNames: Iterable<string>,
        valueExpr: IrExpression,
        substitutions?: ReadonlyMap<IrLocal, IrExpression>,
    ): void => {
        const decl = mapLocal.declaration as ts.Declaration | undefined;
        if (!decl) return;
        const expr =
            substitutions && substitutions.size > 0
                ? substituteLocals(valueExpr, substitutions)
                : valueExpr;
        let resolved = closedGenerationValue(expr, state.checker);
        if (resolved === UNKNOWN_AT_GENERATION) {
            resolved = generationValue(expr);
        }
        if (resolved === UNKNOWN_AT_GENERATION) return;
        let table = tables.get(decl);
        if (!table) {
            table = new Map();
            tables.set(decl, table);
        }
        for (const name of variantNames) {
            const id = variantIdByName.get(name);
            if (id !== undefined) table.set(id, resolved);
        }
    };

    for (const setSite of weakMapSetSites(state.program, weakMaps)) {
        const { fn, mapLocal, keyExpr: keyArg, valueExpr: valArg } = setSite;
        // Case 1: direct `weakMap.set(material, value)` where `material` has recorded variants.
        const directVariants = state.materialExprVariants.get(keyArg);
        if (directVariants && directVariants.size > 0) {
            recordEntry(mapLocal, directVariants, valArg);
            continue;
        }
        // Case 2: 1-hop registration helper `registerX(material, ...)` calling `weakMap.set(param, val)`.
        const keyUnviewed = unview(keyArg);
        if (keyUnviewed.kind !== "local") continue;
        const keyParamIndex = fn.parameters.findIndex(
            (p) => p.local === keyUnviewed.local,
        );
        if (keyParamIndex < 0) continue;
        const sites = state.callSites.get(fn) ?? [];
        for (const callSite of sites) {
            if (callSite.kind !== "call") continue;
            const matSiteArg = callSite.arguments[keyParamIndex];
            if (!matSiteArg || matSiteArg.spread) continue;
            const variants = state.materialExprVariants.get(matSiteArg.value);
            if (!variants || variants.size === 0) continue;
            const subs = new Map<IrLocal, IrExpression>();
            for (let i = 0; i < fn.parameters.length; i++) {
                if (i === keyParamIndex) continue;
                const param = fn.parameters[i]!;
                const arg = callSite.arguments[i];
                if (arg && !arg.spread) {
                    subs.set(param.local, arg.value);
                } else if (param.initializer) {
                    subs.set(param.local, param.initializer);
                }
            }
            recordEntry(mapLocal, variants, valArg, subs);
        }
    }
    return tables;
}

/** Builds a runtime-faithful plain `ShaderMaterial` stand-in object for a recorded shader variant. */
function buildSourceMaterialStandIn(
    variantId: number,
    program: CompiledShaderProgram,
): Record<string, unknown> {
    const declaredUniformCount =
        program.uniforms.length - (program.liftedUniforms ?? 0);
    const uniformDecls: Array<{ name: string; type: string }> = [];
    const uniformValues = new Map<
        string,
        { decl: { name: string; type: string }; value: Float32Array }
    >();
    for (let i = 0; i < declaredUniformCount; i++) {
        const sig = program.uniforms[i]!;
        const colon = sig.indexOf(":");
        if (colon < 0) {
            uniformDecls.push({ name: sig, type: "mat4x4<f32>" });
            continue;
        }
        const name = sig.slice(0, colon);
        const type = sig.slice(colon + 1);
        const decl = { name, type };
        uniformDecls.push(decl);
        const def = program.uniformDefaults.find((d) => d.name === name);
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
        needAlphaTesting: program.needAlphaTesting,
        backFaceCulling: program.backFaceCulling,
        depthWrite: program.depthWrite,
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
    return { present: true, value: desc.value };
}

/** Converts a derived view object's own properties over `base` into `SceneShaderProgramOptions`. */
function buildDerivedProgramOptions(
    base: CompiledShaderProgram,
    view: object,
): { options: SceneShaderProgramOptions; transmissive: boolean } | undefined {
    const ownVertex = ownDescriptorValue(view, "vertexSource");
    const ownFragment = ownDescriptorValue(view, "fragmentSource");
    const ownAttributes = ownDescriptorValue(view, "attributes");
    const ownUniformDecls = ownDescriptorValue(view, "uniformDecls");
    const ownSamplerDecls = ownDescriptorValue(view, "samplerDecls");
    const ownStorageDecls = ownDescriptorValue(view, "storageBufferDecls");
    const ownDepthOnly = ownDescriptorValue(view, "depthOnlyFragment");
    const ownBlend = ownDescriptorValue(view, "blend");
    const ownTransmissive = ownDescriptorValue(view, "transmissive");

    if (
        !ownVertex.present &&
        !ownFragment.present &&
        !ownAttributes.present &&
        !ownUniformDecls.present &&
        !ownSamplerDecls.present &&
        !ownStorageDecls.present &&
        !ownDepthOnly.present &&
        !ownBlend.present &&
        !ownTransmissive.present
    ) {
        return undefined;
    }

    const vertexSource =
        ownVertex.present && typeof ownVertex.value === "string"
            ? ownVertex.value
            : base.vertexSource;
    const fragmentSource =
        ownFragment.present && typeof ownFragment.value === "string"
            ? ownFragment.value
            : base.fragmentSource;

    if (!stagesAreVaryingCompatible(vertexSource, fragmentSource)) {
        return undefined;
    }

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
                    nextDefaults.push({ name: uName, values });
                }
            } else {
                const inherited = baseDefaultByName.get(uName);
                if (inherited) nextDefaults.push(inherited);
            }
        }
        // Preserve any trailing lifted uniforms from `base` if `vertexSource` wasn't replaced.
        if (!ownVertex.present && (base.liftedUniforms ?? 0) > 0) {
            const liftedStart =
                base.uniforms.length - (base.liftedUniforms ?? 0);
            for (let i = liftedStart; i < base.uniforms.length; i++) {
                const sig = base.uniforms[i]!;
                nextUniforms.push(sig);
                const colon = sig.indexOf(":");
                if (colon > 0) {
                    const inherited = baseDefaultByName.get(
                        sig.slice(0, colon),
                    );
                    if (inherited) nextDefaults.push(inherited);
                }
            }
            liftedUniforms = base.liftedUniforms;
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
    let needAlphaBlending = base.needAlphaBlending;
    if (ownBlend.present && ownBlend.value !== undefined) {
        const fail = (msg: string): never => {
            throw new Error(msg);
        };
        blend = knownBlendState(ownBlend.value as GenerationValue, fail);
        needAlphaBlending = true;
    }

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
        needAlphaTesting: base.needAlphaTesting,
        backFaceCulling: base.backFaceCulling,
        depthWrite: base.depthWrite,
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
        !(desc1.value instanceof Map) ||
        !(desc2.value instanceof Map)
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
        for (let i = 0; i < v1.length; i++) {
            const a = Number(v1[i]);
            const b = Number(v2[i]);
            if (a === 1 && b === 2) {
                lanes.push({ kind: "param", local: runtimeParamLocal });
                usesParam = true;
            } else {
                lanes.push({ kind: "const", value: a });
            }
        }
        if (usesParam) {
            out.push({ name, lanes });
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

    const variantIdByName = new Map<string, number>();
    for (let i = 0; i < basePrograms.length; i++) {
        variantIdByName.set(basePrograms[i]!.name, i);
    }
    const weakMapTables = collectShaderWeakMapTables(state, variantIdByName);
    const sourceFiles = state.compilerProgram.getSourceFiles();

    for (const candidate of candidates) {
        const { fn, viewLocal, sourceParamIndex } = candidate;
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
                    const table = weakMapTables.get(decl);
                    if (!table) return undefined;
                    const wm = new WeakMap<object, unknown>();
                    if (table.has(baseId)) {
                        wm.set(sourceObj, table.get(baseId));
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

        for (const combo of combos) {
            for (let baseId = 0; baseId < basePrograms.length; baseId++) {
                const run1Overrides = new Map<number, number>();
                for (const idx of runtimeNumberParams)
                    run1Overrides.set(idx, 1);
                const run1 = runForVariant(baseId, combo, run1Overrides);
                if (!run1) continue;
                let derived:
                    | {
                          options: SceneShaderProgramOptions;
                          transmissive: boolean;
                      }
                    | undefined;
                try {
                    derived = buildDerivedProgramOptions(run1.base, run1.view);
                } catch {
                    continue;
                }
                if (!derived) continue;

                let runtimeUniforms: ShaderViewRuntimeUniform[] = [];
                if (runtimeNumberParams.length === 1) {
                    const rtIdx = runtimeNumberParams[0]!;
                    const run2Overrides = new Map<number, number>([[rtIdx, 2]]);
                    const run2 = runForVariant(baseId, combo, run2Overrides);
                    if (run2) {
                        const baseUniformNames = new Set(
                            run1.base.uniforms.map((s) =>
                                s.includes(":")
                                    ? s.slice(0, s.indexOf(":"))
                                    : s,
                            ),
                        );
                        runtimeUniforms = detectRuntimeUniforms(
                            baseUniformNames,
                            run1.view,
                            run2.view,
                            fn.parameters[rtIdx]!.local,
                        );
                    }
                }

                let reached: { name: string; id: number };
                try {
                    reached = reachSceneShaderProgram(
                        { sceneManifest: state.sceneManifest },
                        undefined,
                        derived.options,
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
                    continue;
                }
                entries.push({
                    sourceVariantId: baseId,
                    derivedVariantId: reached.id,
                    transmissive: derived.transmissive,
                    discreteGuards: discreteParams
                        .filter((dp) => dp.values.length > 1)
                        .map((dp) => ({
                            paramIndex: dp.index,
                            local: dp.local,
                            value: combo.get(dp.index)!,
                        })),
                    runtimeUniforms,
                });
            }
        }

        if (entries.length > 0) {
            const derivation: ShaderViewDerivation = {
                viewLocal,
                entries,
            };
            state.shaderViewDerivations.set(fn, derivation);
        }
    }
}

/** Emits C++ statements deriving `view` before `return` in a view-deriving function. */
export function spellShaderViewDerivationCpp(
    derivation: ShaderViewDerivation,
    engineCpp: string,
    viewCpp: string,
    paramAs: (local: IrLocal, want: "number" | "boolean" | "string") => string,
): string[] {
    // Group entries by discrete guard signature so each guard arm gets one `switch`.
    const groups = new Map<
        string,
        {
            guards: ShaderViewDerivationEntry["discreteGuards"];
            cases: ShaderViewDerivationEntry[];
        }
    >();
    for (const entry of derivation.entries) {
        const key = entry.discreteGuards
            .map((g) => `${g.paramIndex}=${JSON.stringify(g.value)}`)
            .join("&&");
        let group = groups.get(key);
        if (!group) {
            group = { guards: entry.discreteGuards, cases: [] };
            groups.set(key, group);
        }
        group.cases.push(entry);
    }

    const lines: string[] = [];
    lines.push(
        `{ const std::uint32_t bbl_view_src = bbl::shader_material_view_variant(${engineCpp}, ${viewCpp});`,
    );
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
                `case ${c.sourceVariantId}u: bbl::derive_shader_material_view(${engineCpp}, ${viewCpp}, ${c.derivedVariantId}u, ${c.transmissive ? "true" : "false"});${extraUniforms ? ` ${extraUniforms}` : ""} break;`,
            );
        }
        lines.push("default: break; }");
        if (guards.length > 0) lines.push("}");
        firstGroup = false;
    }
    lines.push("}");
    return lines;
}
