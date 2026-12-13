/**
 * Rendering, engine, camera, frame-graph, compute, material, shader, light,
 * shadow, texture, and environment operation reach (`src/ir/engine-reach.ts`).
 */
import ts from "typescript";
import { registerSceneTopology } from "../compiler/admissions.js";
import { CompileError } from "../compiler/compile-error.js";
import { assetPathCpp, mirrorPublicDirUrls } from "../compiler/assets.js";
import {
    recordMaterialDraw,
    runsForEveryRenderable,
    storedDiffuseOperand,
} from "../compiler/assignments.js";
import { isPinnedType } from "../compiler/data-types.js";
import { handleCppType } from "../compiler/data-types/handles.js";
import type { HandleKind } from "../compiler/data-types/model.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { packagedModuleUrl } from "../compiler/deployment.js";
import {
    booleanOptions,
    GRID_MATERIAL_OPTIONS_REFUSAL,
    numberOptions,
    reachFoldedGridMaterial,
    tripleOptions,
} from "../compiler/grid-material.js";
import { DDS_ENVIRONMENT_BACKGROUND_OPTIONS } from "../compiler/intrinsics/asset-options.js";
import {
    compressedTextureLoadCpp,
    ddsEnvironmentBackgroundOptionsCpp,
    ddsEnvironmentLoad,
    environmentLoad,
    hdrEnvironmentLoad,
    hdrEnvironmentRefusal,
    imageSkyboxFacesCpp,
    KTX_SUFFIXES_LITERAL,
    ktxContainerCandidates,
    texture2DLoadSpelling,
} from "../compiler/intrinsics/asset.js";
import { COMPUTE_BINDING_SET } from "../compiler/intrinsics/compute-bindings.js";
import { COMPUTE_SHADER } from "../compiler/intrinsics/compute-shader.js";
import { COMPUTE_TASK } from "../compiler/intrinsics/compute-task.js";
import { COMPUTE_TEXTURE_OPTIONS } from "../compiler/intrinsics/compute-texture-options.js";
import { COMPUTE_STORAGE_TEXTURE } from "../compiler/intrinsics/compute-texture.js";
import {
    COMPUTE_UNIFORM_FIELDS_REFUSAL,
    computeUniformLayoutCpp,
} from "../compiler/intrinsics/compute-uniform.js";
import { decideCopyTask } from "../compiler/intrinsics/copy-task-options.js";
import {
    UNIFORM_EFFECT,
    uniformEffectManifest,
} from "../compiler/intrinsics/effect.js";
import {
    ENGINE_OPTIONS,
    ENGINE_OPTIONS_REFUSAL,
    enginePrecisionFeatures,
    enginePrecisionPolicy,
    engineSampleCount,
    renderTargetDimensionCpp,
    windowPixelRatioCapCpp,
} from "../compiler/intrinsics/engine-options.js";
import { resizeEngineCpp } from "../compiler/intrinsics/engine.js";
import { EXTERNAL_TEXTURE } from "../compiler/intrinsics/external-texture.js";
import { decideGeometryRendererTask } from "../compiler/intrinsics/geometry-task-options.js";
import { GEOMETRY_VELOCITY } from "../compiler/intrinsics/geometry-velocity.js";
import {
    checkLineSystemPermutation,
    checkLineThinInstanceFlags,
    LINE_MATERIAL_OPTIONS,
    LINE_MATERIAL_REFUSALS,
    LINE_SYSTEM_SHAPE,
    lineMaterialCreationCpp,
    lineRowsCpp,
    LINES_SHAPE,
    lineSystemCreationCpp,
    lineSystemOwnedOption,
    lineSystemOwnedRefusal,
    lineSystemUpdateCpp,
    ownColorLineMaterialCpp,
} from "../compiler/intrinsics/line.js";
import { recordAt } from "../compiler/record-access.js";
import { decidePbrMaterialOptions } from "../compiler/intrinsics/material-options.js";
import {
    gridUniformWritesCpp,
    walkedPbrContainer,
} from "../compiler/intrinsics/material.js";
import {
    pooledSamplerStateCpp,
    SAMPLER_DESCRIPTOR_REFUSAL,
} from "../compiler/intrinsics/sampler.js";
import {
    decideSsaoTask,
    decideSsaoTemporal,
    recordScenePbrSsaoPlugin,
    SSAO_CALLS,
    ssaoPbrPlugin,
} from "../compiler/intrinsics/ssao-options.js";
import { COMPUTE_STORAGE_BUFFER } from "../compiler/intrinsics/storage-buffer.js";
import { foldedLightmapMeshWalk } from "../compiler/lightmap-mesh-walk.js";
import {
    lineMaterialOwnColor,
    lineMaterialPermutation,
    type ReachedLineMaterial,
    reachLineMaterialProgram,
} from "../compiler/line-material.js";
import {
    LINEAR_DEPTH_OPTIONS,
    linearDepthPlanes,
    reachLinearDepthMaterialProgram,
} from "../compiler/linear-depth-material.js";
import {
    registerNodeMaterial,
    selectedBlockEmitters,
} from "../compiler/node-material.js";
import { RENDER_TARGET_DEPTH_SAMPLING } from "../compiler/render-target-options.js";
import { sceneMaterialCreationCpp } from "../compiler/runtime-construction.js";
import {
    shaderExternalTextureSlot,
    shaderUniformSlot,
} from "../compiler/shader-material.js";
import { recordShadowCasterMaterial } from "../compiler/shadow-caster-material.js";
import {
    recordShadowTaskCasters,
    SHADOW_GENERATOR_FACTORIES,
} from "../compiler/shadow-generator-factories.js";
import {
    packagedAssetLookupCpp,
    packagedAssetTableCpp,
} from "../compiler/static-fetch.js";
import { unwrapExpression } from "../compiler/syntax.js";
import {
    holdsOnly,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import type { ScenePbrLightmapManifest, Value } from "../compiler/types.js";
import {
    knownMaterialFamily,
    shaderVariantFacts,
    type MaterialFamily,
} from "../compiler/values/model.js";
import { doubleLiteral, floatLiteral, stringLiteral } from "../cpp-literals.js";
import {
    alphaToCoverageCpp,
    alphaToCoverageTarget,
    BENT_NORMALS_ORDER_REFUSAL,
    CLUSTERED_LIGHTS,
    copyToTextureTaskCpp,
    DEFAULT_TASK_SCENE_REGISTRATION,
    effectTaskRendererFeature,
    ENGINE_OPERATIONS,
    ENGINE_SIZE_REFUSAL,
    type EngineOperation,
    ENVIRONMENT_ROTATION,
    FRAME_GRAPH_TASK_BUILD,
    frameGraphTaskFeatures,
    geometryRendererTaskCpp,
    nodeMaterialCreation,
    optionalRenderTextureValueCpp,
    ORTHOGRAPHIC_PLANES,
    PBR_ALPHA_CUTOFF_ORDER_REFUSAL,
    PBR_LIGHTMAP_REFUSALS,
    PBR_UNLIT_TINT_REFUSAL,
    proceduralSkyOptionsFromValueCpp,
    processedAreaLightImageCpp,
    REBUILD_MATERIAL_OPTIONS,
    REBUILD_MATERIAL_OPTIONS_REFUSAL,
    recordPbrAlphaCutoff,
    rectAreaLightingCpp,
    rectAreaLtcTables,
    RENDER_TASK_MESH_REFRESH,
    RENDER_TASK_TRANSMISSION,
    renderTargetTextureDimensionsRefusal,
    renderTextureFieldCpp,
    renderTextureValueCpp,
    requiredLimitsCpp,
    RUNTIME_REBUILD_MATERIAL,
    runtimeColor3Lanes,
    runtimeUniformValueCpp,
    sceneContextCreationCpp,
    shaderMaterialCreationCpp,
    shaderUniformByNameCpp,
    SHADOW_ONLY,
    type SpelledField,
    spelledNumber,
    spelledText,
    spellEngineOperation,
    STANDARD_LIGHTMAP_REFUSALS,
    standardEmissiveTexture,
    storageBufferUpdateCpp,
    type TypedArrayElement,
    typedArrayElementCpp,
    typedArrayElementNamed,
} from "../engine-operations.js";
import { imageCodecForFileName } from "../image-codec-manifest.js";
import { gpuSamplerDescriptorMembers } from "../lowering/gpu-schema.js";
import {
    PBR_LAYER_SETTERS,
    PBR_METALLIC_REFLECTANCE,
    PBR_SUBSURFACE,
    pbrLayerArguments,
    pbrLayerOptionNames,
    pbrLayerOptionRefusal,
    pbrSubsurfaceCall,
    type PbrSubsurfaceField,
    staticMaterialValueRefusal,
} from "../pbr-layer-setters.js";
import { areaLightImageSource } from "../pinned-rect-area-lights.js";
import { definesAccessors, hasEffects } from "./effects.js";
import { STORE_SPELLING_KIND } from "./engine-dispatch.js";
import {
    createdPbrMaterialCpp,
    ddsEnvironmentBrdfUrl,
    effectRendererOptions,
    effectWrapperDescriptor,
    environmentOptions,
    hdrEnvironmentOptions,
    localCubemapCall,
    namedTargets,
    nodeMaterialDocument,
    pbrMaterialPlugins,
    pbrMaterialValues,
    pixelsTexture,
    reachedTaskDescriptor,
    renderTargetColorFormatRuntimeCpp,
    renderTargetDescriptor,
    renderTargetSamplesRuntimeCpp,
    type RenderTargetRuntimeSpellings,
    renderTargetSlot,
    renderTextureSlot,
    runTimeTexture2DSettings,
    sceneDefaultRenderTask,
    sceneEnvironment,
    scenePbrMaterialOf,
    sceneShaderMaterial,
    shadowGeneratorCpp,
    type ShadowGeneratorOptions,
    shadowGeneratorOptions,
    spelledTaskDescriptor,
    ssaoGeometryInput,
    storedTexture,
    taskTexture,
    texture2DSettings,
    texturedSkybox,
    textureSlotWrite,
    uniformSlotWrite,
} from "./engine-reach-materials.js";
import { arcRotateProgram } from "./engine-reach-members.js";
import {
    argument,
    type ComputeBindingResource,
    holdsScene,
    type IrEngineCreation,
    knownColor3,
    knownLanes,
    knownList,
    knownSampleCount,
    materialArraysMayChange,
    newScene,
    pinnedEnumArgument,
    preparedCall,
    preparedKey,
    type PreparedKeyValue,
    preparedOnce,
    preparedSpelling,
    type Reached,
    reachFeature,
    type ReachState,
    runsInPlace,
    sceneValue,
    spelledOperand,
    type StorageDataKind,
    type VolumetricFogReachBuilder,
} from "./engine-reach-state.js";
import {
    awaitedCalls,
    generationUrl,
    knownString,
    objectUrlArgument,
    objectUrlHandleCpp,
    patternUrls,
    realmTextureLoadCpp,
    retainedClearColor,
    selectedUrls,
} from "./engine-reach-ui.js";
import {
    closedFields,
    engineConstantName,
    finalObjectField,
    generationDocument,
    generationValue,
    type GenerationValue,
    heldValue,
    isGenerationList,
    isGenerationRecord,
    moduleRelativeAssetUrls,
    numberLanes,
    objectField,
    objectFields,
    possibleExpressions,
    possibleObjectFields,
    programCallee,
    recordLanes,
    UNKNOWN_AT_GENERATION,
    unview,
} from "./engine.js";
import type { IrExpression, IrLocal } from "./model.js";
import { commitRefusals, refuse, trialRefusals } from "./refusal.js";
import { engineHandleKind } from "./storage.js";

/**
 * Extract a named field from a plain object literal or an `object-members`
 * expression (ignoring unrelated spreads; use `collectSpreadFieldArms` for
 * fields inside conditional spreads).
 */
function fogOptionField(
    opts: IrExpression,
    name: string,
): IrExpression | undefined {
    const direct = finalObjectField(opts, name);
    if (direct) return direct;
    const u = unview(opts);
    if (u.kind !== "object-members") return undefined;
    for (let i = u.members.length - 1; i >= 0; --i) {
        const m = u.members[i]!;
        if (m.kind === "field" && u.layout.fields[m.field]?.name === name) {
            return m.value;
        }
    }
    return undefined;
}

/**
 * Collect all static densitySource arms (plus whether the field may be absent)
 * from `enableVolumetricFog` options, supporting plain fields, conditionals,
 * and conditional spreads like `...(cond ? {} : { densitySource: cond2 ? a : b })`.
 */
function collectFogDensityChoices(opts: IrExpression): {
    readonly hasSpreadOrConditional: boolean;
    readonly choices: readonly {
        readonly shader: string | null;
        readonly uniformFloatCount: number;
    }[];
} {
    const out: { shader: string | null; uniformFloatCount: number }[] = [];
    const seen = new Set<string>();
    const addSpec = (shader: string | null, uniformFloatCount: number) => {
        const k = `${uniformFloatCount}:${shader ?? ""}`;
        if (seen.has(k)) return;
        seen.add(k);
        out.push({ shader, uniformFloatCount });
    };
    const collectExpr = (expr: IrExpression): boolean => {
        const u = unview(expr);
        if (u.kind === "conditional") {
            collectExpr(u.then);
            collectExpr(u.otherwise);
            return true;
        }
        if (
            u.kind === "constant" &&
            (u.value === undefined || u.value === null)
        ) {
            addSpec(null, 0);
            return false;
        }
        const resolved = resolveFogDensitySourceSpec(u, false);
        addSpec(resolved.shader, resolved.uniformFloatCount);
        return false;
    };
    const direct = fogOptionField(opts, "densitySource");
    if (direct) {
        const isCond = collectExpr(direct);
        return { hasSpreadOrConditional: isCond, choices: out };
    }
    const u = unview(opts);
    if (u.kind === "object-members") {
        let foundInSpread = false;
        const visitSpreadObj = (expr: IrExpression) => {
            const s = unview(expr);
            if (s.kind === "conditional") {
                visitSpreadObj(s.then);
                visitSpreadObj(s.otherwise);
                return;
            }
            const field = fogOptionField(s, "densitySource");
            if (field) {
                foundInSpread = true;
                collectExpr(field);
            } else {
                addSpec(null, 0);
            }
        };
        for (const m of u.members) {
            if (m.kind === "spread") {
                visitSpreadObj(m.value);
            }
        }
        if (foundInSpread) {
            return { hasSpreadOrConditional: true, choices: out };
        }
    }
    return {
        hasSpreadOrConditional: false,
        choices: [{ shader: null, uniformFloatCount: 0 }],
    };
}

function shadowFilterIndex(filter: "none" | "esm" | "pcf" | "csm"): number {
    return filter === "esm"
        ? 1
        : filter === "pcf"
          ? 2
          : filter === "csm"
            ? 3
            : 0;
}

function fogVariantSelectorCpp(
    variants: NonNullable<VolumetricFogReachBuilder["variantPrograms"]>,
    rayCpp: string,
    temporalCpp: string,
    shadowIdxCpp: string,
    densityIdxCpp: string,
    hasVolumesCpp: string,
): string {
    const cases = variants
        .map(
            (v) =>
                `if (r == ${v.ray ? "true" : "false"} && t == ${v.temporal ? "true" : "false"} && s == ${shadowFilterIndex(v.shadow)}u && d == ${v.densityIndex} && hv == ${v.hasVolumes ? "true" : "false"}) return ${v.programId}u;`,
        )
        .join(" ");
    const fallback = variants[0]?.programId ?? 0;
    return `[&](bool r, bool t, std::uint32_t s, int d, bool hv) -> std::uint32_t { ${cases} return ${fallback}u; }(${rayCpp}, ${temporalCpp}, ${shadowIdxCpp}, ${densityIdxCpp}, ${hasVolumesCpp})`;
}

type FogConstBinding =
    | { readonly kind: "value"; readonly value: unknown }
    | {
          readonly kind: "expr";
          readonly expr: IrExpression;
          readonly env: FogConstEnv;
      };
type FogConstEnv = ReadonlyMap<IrLocal, FogConstBinding>;

const FOG_CONST_UNKNOWN = Symbol("fog-const-unknown");

function callSiteFogEnv(state: ReachState): FogConstEnv {
    const env = new Map<IrLocal, FogConstBinding>();
    for (const [local, expr] of state.callSiteArgExprs) {
        env.set(local, { kind: "expr", expr, env: new Map() });
    }
    return env;
}

function isDefinitelyTruthyFogExpr(
    expr: IrExpression,
    env: FogConstEnv,
    depth = 0,
): boolean {
    if (depth > 16) return false;
    const u = unview(expr);
    if (
        u.kind === "object" ||
        u.kind === "object-members" ||
        u.kind === "array" ||
        u.kind === "new" ||
        u.kind === "new-intrinsic"
    ) {
        return true;
    }
    if (u.kind === "local") {
        const bound = env.get(u.local);
        if (bound?.kind === "expr") {
            return isDefinitelyTruthyFogExpr(bound.expr, bound.env, depth + 1);
        }
        const held = heldValue(u);
        if (held !== u) return isDefinitelyTruthyFogExpr(held, env, depth + 1);
        return false;
    }
    if (u.kind === "property") {
        const owner = resolveReturnedObjectWithEnv(u.object, env, depth + 1);
        const field = objectField(owner.expr, u.name);
        if (field)
            return isDefinitelyTruthyFogExpr(field, owner.env, depth + 1);
        return false;
    }
    if (u.kind === "conditional") {
        const t = evalFogConst(u.test, env, depth + 1);
        if (t !== FOG_CONST_UNKNOWN) {
            return isDefinitelyTruthyFogExpr(
                t ? u.then : u.otherwise,
                env,
                depth + 1,
            );
        }
        if (isDefinitelyTruthyFogExpr(u.test, env, depth + 1)) {
            return isDefinitelyTruthyFogExpr(u.then, env, depth + 1);
        }
        return false;
    }
    if (u.kind === "call") {
        const callee = programCallee(u);
        if (callee) {
            const childEnv = new Map<IrLocal, FogConstBinding>(env);
            for (let i = 0; i < callee.parameters.length; i++) {
                const param = callee.parameters[i]!;
                const arg = u.arguments[i];
                if (arg && !arg.spread) {
                    childEnv.set(param.local, {
                        kind: "expr",
                        expr: arg.value,
                        env,
                    });
                }
            }
            for (const stmt of callee.body.statements) {
                if (stmt.kind === "declare" && stmt.initializer) {
                    childEnv.set(stmt.local, {
                        kind: "expr",
                        expr: stmt.initializer,
                        env: new Map(childEnv),
                    });
                } else if (stmt.kind === "return" && stmt.value) {
                    return isDefinitelyTruthyFogExpr(
                        stmt.value,
                        childEnv,
                        depth + 1,
                    );
                }
            }
        }
    }
    return false;
}

function evalFogConst(
    expr: IrExpression,
    env: FogConstEnv = new Map(),
    depth = 0,
): unknown {
    if (depth > 24) return FOG_CONST_UNKNOWN;
    const u = unview(expr);
    if (u.kind === "constant") return u.value;
    if (u.kind === "local") {
        const bound = env.get(u.local);
        if (bound) {
            return bound.kind === "value"
                ? bound.value
                : evalFogConst(bound.expr, bound.env, depth + 1);
        }
        const gv = generationValue(u);
        if (gv !== UNKNOWN_AT_GENERATION) return gv;
        const held = heldValue(u);
        if (held !== u) return evalFogConst(held, env, depth + 1);
        return FOG_CONST_UNKNOWN;
    }
    if (u.kind === "unary") {
        const operand = evalFogConst(u.operand, env, depth + 1);
        if (operand === FOG_CONST_UNKNOWN) {
            if (
                u.operator === "!" &&
                isDefinitelyTruthyFogExpr(u.operand, env, depth + 1)
            ) {
                return false;
            }
            return FOG_CONST_UNKNOWN;
        }
        if (u.operator === "!") return !operand;
        if (u.operator === "-") return -Number(operand);
        if (u.operator === "+") return +Number(operand);
        return FOG_CONST_UNKNOWN;
    }
    if (u.kind === "binary") {
        const left = evalFogConst(u.left, env, depth + 1);
        const right = evalFogConst(u.right, env, depth + 1);
        if (left === FOG_CONST_UNKNOWN || right === FOG_CONST_UNKNOWN) {
            return FOG_CONST_UNKNOWN;
        }
        switch (u.operator) {
            case "+":
                return typeof left === "string" || typeof right === "string"
                    ? `${String(left)}${String(right)}`
                    : Number(left) + Number(right);
            case "-":
                return Number(left) - Number(right);
            case "*":
                return Number(left) * Number(right);
            case "/":
                return Number(left) / Number(right);
            case "===":
                return left === right;
            case "!==":
                return left !== right;
            case "==":
                return left == right;
            case "!=":
                return left != right;
            case "<":
                return Number(left) < Number(right);
            case "<=":
                return Number(left) <= Number(right);
            case ">":
                return Number(left) > Number(right);
            case ">=":
                return Number(left) >= Number(right);
            default:
                return FOG_CONST_UNKNOWN;
        }
    }
    if (u.kind === "logical") {
        const left = evalFogConst(u.left, env, depth + 1);
        if (left === FOG_CONST_UNKNOWN) return FOG_CONST_UNKNOWN;
        if (u.operator === "&&")
            return left ? evalFogConst(u.right, env, depth + 1) : left;
        if (u.operator === "||")
            return left ? left : evalFogConst(u.right, env, depth + 1);
        if (u.operator === "??")
            return left !== null && left !== undefined
                ? left
                : evalFogConst(u.right, env, depth + 1);
        return FOG_CONST_UNKNOWN;
    }
    if (u.kind === "conditional") {
        const test = evalFogConst(u.test, env, depth + 1);
        if (test !== FOG_CONST_UNKNOWN) {
            return evalFogConst(test ? u.then : u.otherwise, env, depth + 1);
        }
        if (isDefinitelyTruthyFogExpr(u.test, env, depth + 1)) {
            return evalFogConst(u.then, env, depth + 1);
        }
        return FOG_CONST_UNKNOWN;
    }
    if (u.kind === "template") {
        let out = u.strings[0] ?? "";
        for (let i = 0; i < u.values.length; i++) {
            const v = evalFogConst(u.values[i]!, env, depth + 1);
            if (v === FOG_CONST_UNKNOWN) return FOG_CONST_UNKNOWN;
            out += String(v) + (u.strings[i + 1] ?? "");
        }
        return out;
    }
    if (u.kind === "property") {
        const gv = generationValue(u);
        if (gv !== UNKNOWN_AT_GENERATION) return gv;
        const resolvedOwner = resolveReturnedObjectWithEnv(
            u.object,
            env,
            depth + 1,
        );
        const ownerU = unview(resolvedOwner.expr);
        if (
            u.name === "length" &&
            ownerU.kind === "new-intrinsic" &&
            (ownerU.name === "Float32Array" ||
                ownerU.name === "Uint32Array" ||
                ownerU.name === "Int32Array" ||
                ownerU.name === "Uint8Array") &&
            ownerU.arguments[0] &&
            !ownerU.arguments[0].spread
        ) {
            return evalFogConst(
                ownerU.arguments[0].value,
                resolvedOwner.env,
                depth + 1,
            );
        }
        const field = objectField(ownerU, u.name);
        if (field) {
            return evalFogConst(field, resolvedOwner.env, depth + 1);
        }
        if (ownerU.kind === "object") {
            return undefined;
        }
        const ownerVal = evalFogConst(u.object, env, depth + 1);
        if (
            ownerVal !== FOG_CONST_UNKNOWN &&
            ownerVal !== null &&
            typeof ownerVal === "object"
        ) {
            return (ownerVal as Record<string, unknown>)[u.name];
        }
        return FOG_CONST_UNKNOWN;
    }
    if (u.kind === "call") {
        if (
            ((u.callee.kind === "method" && u.callee.name === "toFixed") ||
                (u.callee.kind === "intrinsic" &&
                    u.callee.name === "Number.prototype.toFixed")) &&
            u.callee.receiver &&
            u.arguments[0] &&
            !u.arguments[0].spread
        ) {
            const receiver = evalFogConst(u.callee.receiver, env, depth + 1);
            const digits = evalFogConst(u.arguments[0].value, env, depth + 1);
            if (typeof receiver === "number" && typeof digits === "number") {
                return receiver.toFixed(digits);
            }
        }
        const callee = programCallee(u);
        if (callee) {
            const childEnv = new Map<IrLocal, FogConstBinding>(env);
            for (let i = 0; i < callee.parameters.length; i++) {
                const param = callee.parameters[i]!;
                const arg = u.arguments[i];
                if (arg && !arg.spread) {
                    childEnv.set(param.local, {
                        kind: "expr",
                        expr: arg.value,
                        env,
                    });
                } else {
                    childEnv.set(param.local, {
                        kind: "value",
                        value: undefined,
                    });
                }
            }
            for (const stmt of callee.body.statements) {
                if (stmt.kind === "declare" && stmt.initializer) {
                    childEnv.set(stmt.local, {
                        kind: "expr",
                        expr: stmt.initializer,
                        env: new Map(childEnv),
                    });
                } else if (stmt.kind === "return" && stmt.value) {
                    return evalFogConst(stmt.value, childEnv, depth + 1);
                }
            }
        }
        return FOG_CONST_UNKNOWN;
    }
    if (u.kind === "object" || u.kind === "object-members") {
        return {};
    }
    const gv = generationValue(u);
    return gv !== UNKNOWN_AT_GENERATION ? gv : FOG_CONST_UNKNOWN;
}

/** Unwrap locals, property chains on static object literals, or helper calls returning an object literal, preserving call-site parameter bindings. */
function resolveReturnedObjectWithEnv(
    expr: IrExpression,
    env: FogConstEnv = new Map(),
    depth = 0,
): { readonly expr: IrExpression; readonly env: FogConstEnv } {
    let cur = expr;
    let curEnv = env;
    const seen = new Set<IrExpression>();
    while (!seen.has(cur) && depth < 24) {
        seen.add(cur);
        depth++;
        const unwrapped = unview(cur);
        if (unwrapped.kind === "local") {
            const bound = curEnv.get(unwrapped.local);
            if (bound?.kind === "expr") {
                cur = bound.expr;
                curEnv = bound.env;
                continue;
            }
        }
        const u = heldValue(cur);
        if (u !== cur) {
            cur = u;
            continue;
        }
        if (u.kind === "property") {
            const owner = resolveReturnedObjectWithEnv(u.object, curEnv, depth);
            const field = objectField(owner.expr, u.name);
            if (field) {
                cur = field;
                curEnv = owner.env;
                continue;
            }
            return { expr: u, env: curEnv };
        }
        if (u.kind === "call") {
            const callee = programCallee(u);
            if (callee) {
                const childEnv = new Map<IrLocal, FogConstBinding>(curEnv);
                for (let i = 0; i < callee.parameters.length; i++) {
                    const param = callee.parameters[i]!;
                    const arg = u.arguments[i];
                    if (arg && !arg.spread) {
                        childEnv.set(param.local, {
                            kind: "expr",
                            expr: arg.value,
                            env: curEnv,
                        });
                    } else {
                        childEnv.set(param.local, {
                            kind: "value",
                            value: undefined,
                        });
                    }
                }
                for (const stmt of callee.body.statements) {
                    if (stmt.kind === "declare" && stmt.initializer) {
                        childEnv.set(stmt.local, {
                            kind: "expr",
                            expr: stmt.initializer,
                            env: new Map(childEnv),
                        });
                    } else if (stmt.kind === "return" && stmt.value) {
                        cur = stmt.value;
                        curEnv = childEnv;
                        break;
                    }
                }
                if (cur !== u) continue;
            }
        }
        return { expr: u, env: curEnv };
    }
    return { expr: cur, env: curEnv };
}

/** Unwrap locals, property chains on static object literals, or helper calls returning an object literal. */
function resolveReturnedObject(
    expr: IrExpression,
    _seen = new Set<IrExpression>(),
): IrExpression {
    return resolveReturnedObjectWithEnv(expr).expr;
}

function resolveFogDensitySourceSpec(
    dsField: IrExpression,
    requireFunctionName: boolean,
): {
    readonly shader: string;
    readonly functionName?: string;
    readonly includes?: readonly string[];
    readonly uniformFloatCount: number;
} {
    const knownDs = generationValue(dsField);
    if (
        isGenerationRecord(knownDs) &&
        typeof knownDs.shader === "string" &&
        (!requireFunctionName || typeof knownDs.functionName === "string")
    ) {
        const includes = Array.isArray(knownDs.includes)
            ? knownDs.includes.filter((x): x is string => typeof x === "string")
            : undefined;
        return {
            shader: knownDs.shader,
            ...(typeof knownDs.functionName === "string"
                ? { functionName: knownDs.functionName }
                : {}),
            ...(includes && includes.length > 0 ? { includes } : {}),
            uniformFloatCount:
                typeof knownDs.uniformFloatCount === "number"
                    ? knownDs.uniformFloatCount
                    : 0,
        };
    }
    const { expr: obj, env } = resolveReturnedObjectWithEnv(dsField);
    const shF = objectField(obj, "shader");
    const fnF = objectField(obj, "functionName");
    const incF = objectField(obj, "includes");
    const ufcF = objectField(obj, "uniformFloatCount");
    const shRaw = shF && generationValue(shF);
    const shV =
        typeof shRaw === "string"
            ? shRaw
            : shF
              ? evalFogConst(shF, env)
              : undefined;
    const fnRaw = fnF && generationValue(fnF);
    const fnV =
        typeof fnRaw === "string"
            ? fnRaw
            : fnF
              ? evalFogConst(fnF, env)
              : undefined;
    if (
        typeof shV !== "string" ||
        (requireFunctionName && typeof fnV !== "string")
    ) {
        refuse(
            dsField.node,
            requireFunctionName
                ? "createFogVolume densitySource requires constant shader and functionName."
                : "enableVolumetricFog densitySource.shader must fold to a constant WGSL string.",
        );
    }
    const incV = incF && generationValue(incF);
    const includes = Array.isArray(incV)
        ? incV.filter((x): x is string => typeof x === "string")
        : undefined;
    const ufcRaw = ufcF && generationValue(ufcF);
    const ufcV =
        typeof ufcRaw === "number"
            ? ufcRaw
            : ufcF
              ? evalFogConst(ufcF, env)
              : undefined;
    return {
        shader: shV,
        ...(typeof fnV === "string" ? { functionName: fnV } : {}),
        ...(includes && includes.length > 0 ? { includes } : {}),
        uniformFloatCount: typeof ufcV === "number" ? ufcV : 0,
    };
}

function densityWriteUniformsCpp(
    dsField: SpelledField | undefined,
    uniformFloatCount: number,
): string {
    if (!dsField || uniformFloatCount <= 0) return "";
    const boxed =
        dsField.boxed?.() ??
        dsField.fail(
            "densitySource with writeUniforms must be held as a value.",
        );
    return (
        `{ const bbl::ir::Value ds_val = ${boxed}; ` +
        `const bbl::ir::Value wu_fn = bbl::ir::get(ds_val, "writeUniforms"); ` +
        `if (wu_fn.is<bbl::ir::Function>()) { ` +
        `o.density_write_uniforms = [ds_val, wu_fn](float* out, std::size_t count) { ` +
        `bbl::js::TypedArray<float> arr(count); ` +
        `static_cast<void>(bbl::ir::call(wu_fn, ds_val, bbl::ir::Array<bbl::ir::Value>{bbl::ir::typed_value(arr)})); ` +
        `if (arr.data() && count > 0) std::memcpy(out, arr.data(), count * sizeof(float)); ` +
        `}; } } `
    );
}

function sceneMaterialPreparedKey(
    name: string,
    slot: number,
    atRunTime: boolean,
    ...rest: PreparedKeyValue[]
) {
    return preparedKey(name, atRunTime ? null : slot, atRunTime, ...rest);
}

function shadowOptionsKey(options: ShadowGeneratorOptions): PreparedKeyValue {
    return "known" in options
        ? [
              [...options.known].map(([key, value]) => [
                  key,
                  value === UNKNOWN_AT_GENERATION ? "__unknown__" : value,
              ]),
              options.sizes,
          ]
        : [
              options.sizes,
              shadowOptionsKey(options.then),
              shadowOptionsKey(options.otherwise),
          ];
}

/**
 * `createEngine`'s options, an object literal of values generation knows:
 * its precision policy (`enginePrecisionPolicy`), its sample count
 * (`engineSampleCount`, the manifest's), and what the native engine's
 * creation takes (`EngineCreationOptions`): the window's pixel ratio cap
 * (`windowPixelRatioCapCpp`) and the `requiredLimits` it names, an
 * undefined member requesting nothing; limits generation does not know
 * are read at run time (`IrEngineCreation.limitsAtRunTime`).
 */
export function engineOptions(
    options: IrExpression,
    realm = false,
): {
    precision: ReturnType<typeof enginePrecisionPolicy>;
    samples: 1 | 4 | undefined;
    creation: IrEngineCreation;
} {
    const object = unview(options);
    const names: readonly string[] = ENGINE_OPTIONS;
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createEngine's options are an object literal here.",
        );
    for (const field of object.layout.fields)
        if (!names.includes(field.name))
            refuse(options.node, ENGINE_OPTIONS_REFUSAL);
    const flag = (name: string): boolean => {
        const field = objectField(options, name);
        const value = field && generationValue(field);
        if (field && typeof value !== "boolean")
            refuse(
                field.node,
                `createEngine's ${name} is a boolean generation knows here.`,
            );
        return value === true;
    };
    const number = (
        owner: IrExpression,
        name: string,
        label: string,
    ): number | undefined => {
        const field = objectField(owner, name);
        if (!field) return undefined;
        const value = generationValue(field);
        return typeof value === "number"
            ? value
            : refuse(
                  field.node,
                  `createEngine's ${label} is a number generation knows here.`,
              );
    };
    const precision = enginePrecisionPolicy(
        flag("useHighPrecisionMatrix"),
        flag("useFloatingOrigin"),
        (message) => refuse(options.node, message),
    );
    const msaaField = objectField(options, "msaaSamples");
    const msaaKnown = msaaField ? generationValue(msaaField) : undefined;
    const samplesAtRunTime =
        msaaField !== undefined && typeof msaaKnown !== "number" && realm
            ? (true as const)
            : undefined;
    const sampleCount = samplesAtRunTime
        ? undefined
        : number(options, "msaaSamples", "msaaSamples");
    const samples =
        sampleCount === undefined
            ? undefined
            : engineSampleCount(sampleCount, (message) =>
                  refuse(options.node, message),
              );
    const cap = number(options, "maxDevicePixelRatio", "maxDevicePixelRatio");
    const pixelRatioCap = windowPixelRatioCapCpp(cap, realm);
    if (cap !== undefined && pixelRatioCap === undefined)
        refuse(
            options.node,
            realm
                ? "createEngine's maxDevicePixelRatio must be positive."
                : "createEngine's maxDevicePixelRatio below 1 is applied by an application realm's DOM canvas, which the IR does not reach yet.",
        );
    const limits = objectField(options, "requiredLimits");
    const limitsObject = limits && unview(limits);
    // Limits generation knows, else the ones the run reads off the record
    // its type names, each present.
    const known =
        limitsObject?.kind === "object" &&
        limitsObject.layout.fields.every(({ name }) => {
            const value = generationValue(objectField(limitsObject, name)!);
            return value === undefined || typeof value === "number";
        });
    const requiredLimits =
        limits && known && limitsObject?.kind === "object"
            ? limitsObject.layout.fields.flatMap(({ name }) => {
                  const field = objectField(limits, name);
                  if (field && generationValue(field) === undefined) return [];
                  const value = number(limits, name, `requiredLimits.${name}`);
                  return value === undefined
                      ? []
                      : [[stringLiteral(name), doubleLiteral(value)] as const];
              })
            : [];
    const limitsAtRunTime =
        limits && !known
            ? limits.type
                  .getProperties()
                  .map((property) =>
                      property.flags & ts.SymbolFlags.Optional
                          ? refuse(
                                limits.node,
                                `createEngine's requiredLimits.${property.name} the run may leave absent is not spelled yet.`,
                            )
                          : property.name,
                  )
            : undefined;
    return {
        precision,
        samples,
        creation: {
            ...(pixelRatioCap !== undefined ? { pixelRatioCap } : {}),
            ...(requiredLimits.length > 0
                ? { requiredLimits: requiredLimitsCpp(requiredLimits) }
                : {}),
            ...(limitsAtRunTime ? { limitsAtRunTime } : {}),
            ...(samplesAtRunTime ? { samplesAtRunTime } : {}),
        },
    };
}

/**
 * A line call's options, an object literal generation knows of the names
 * `names` (`refusal` otherwise): each named one's generation value.
 */
function lineOptionValues(
    options: IrExpression,
    names: readonly string[],
    refusal: string,
): (
    name: string,
) => GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined {
    const object = unview(options);
    if (
        object.kind !== "object" ||
        object.layout.fields.some((field) => !names.includes(field.name))
    )
        return refuse(options.node, refusal);
    return (name) => {
        const field = objectField(options, name);
        return field ? generationDocument(field) : undefined;
    };
}

/**
 * A line call's geometry: its rows of `{ x, y, z }` points (`missing`
 * where it names none) and of `{ r, g, b, a }` colours, one per point, as
 * the pin checks.
 */
function lineGeometry(
    options: IrExpression,
    value: ReturnType<typeof lineOptionValues>,
    missing: string,
    points = false,
): {
    /** Its rows generation knows; undefined for rows only the run knows. */
    readonly lines: number[][][] | undefined;
    readonly colors?: number[][][];
} {
    const key = points ? "points" : "lines";
    // Rows only the run knows, without colours (whose counts generation
    // would need), read at run time (`linesCpp`).
    if (value(key) === UNKNOWN_AT_GENERATION) {
        if (value("colors") !== undefined)
            refuse(
                options.node,
                "Line colours need their lines' point counts known at generation.",
            );
        return { lines: undefined };
    }
    // One polyline's points, its one row.
    if (points) {
        const known = value(key);
        const row =
            known === undefined || known === UNKNOWN_AT_GENERATION
                ? undefined
                : knownList(known);
        const lanes = row?.map((point) => recordLanes(point, ["x", "y", "z"]));
        if (!lanes || lanes.some((point) => point === undefined))
            return refuse(options.node, missing);
        return { lines: [lanes as number[][]] };
    }
    const rows = (
        name: string,
        lanes: readonly string[],
    ): number[][][] | undefined => {
        const known = value(name);
        if (known === undefined) return undefined;
        const read = (
            known === UNKNOWN_AT_GENERATION ? undefined : knownList(known)
        )?.map((row) =>
            knownList(row)?.map((point) => recordLanes(point, lanes)),
        );
        if (
            !read ||
            !read.every(
                (row): row is number[][] =>
                    row !== undefined &&
                    row.every((point) => point !== undefined),
            )
        )
            return refuse(
                options.node,
                `A line call's ${name} are rows of { ${lanes.join(", ")} } generation knows here.`,
            );
        return read;
    };
    const lines =
        rows("lines", ["x", "y", "z"]) ?? refuse(options.node, missing);
    const colors = rows("colors", ["r", "g", "b", "a"]);
    if (colors) {
        if (colors.length !== lines.length)
            refuse(
                options.node,
                "Line system data requires one color row per line.",
            );
        if (colors.some((row, index) => row.length !== lines[index]!.length))
            refuse(
                options.node,
                "Line system data requires one color per point.",
            );
    }
    return { lines, ...(colors ? { colors } : {}) };
}

/**
 * A line call's rows of points as the generated flatten reads them: the
 * ones generation knows, else the run's (`bbl::ir::line_rows`, a list of
 * `{ x, y, z }` points, or a list of such lists).
 */
function linesCpp(
    geometry: { readonly lines: number[][][] | undefined },
    options: SpelledField | undefined,
    points: boolean,
    site: ts.Node,
): string {
    if (geometry.lines) return lineRowsCpp("bbl::Vec3", geometry.lines);
    const rows =
        options?.field?.(points ? "points" : "lines") ??
        refuse(site, "A line call's rows are not spelled here.");
    return `bbl::ir::line_rows(${rows.boxed?.() ?? rows.cpp}, ${points})`;
}

/**
 * A line material's flags through the pin's defaults, its thin-instance
 * pair checked; `options` is the
 * call where it names none.
 */
function lineMaterialKnownFlags(
    options: IrExpression,
    value: ReturnType<typeof lineOptionValues>,
): ReachedLineMaterial & {
    useThinInstances: boolean;
    useThinInstanceColors: boolean;
} {
    const flag = (name: string, fallback: boolean): boolean => {
        const known = value(name);
        if (known === undefined) return fallback;
        return typeof known === "boolean"
            ? known
            : refuse(
                  options.node,
                  `A line material's ${name} is a boolean generation knows here.`,
              );
    };
    const color = value("color");
    const colorLanes =
        color === undefined
            ? undefined
            : recordLanes(color, ["r", "g", "b", "a"]);
    if (color !== undefined && !(colorLanes && isRgba(colorLanes)))
        refuse(
            options.node,
            "A line material's color is an { r, g, b, a } generation knows here.",
        );
    const useThinInstances = flag("useThinInstances", false);
    const useThinInstanceColors = flag("useThinInstanceColors", false);
    checkLineThinInstanceFlags(
        useThinInstances,
        useThinInstanceColors,
        (message) => refuse(options.node, message),
    );
    return {
        useVertexColor: flag("useVertexColor", false),
        useVertexAlpha: flag("useVertexAlpha", true),
        useThinInstances,
        useThinInstanceColors,
        ...(colorLanes && isRgba(colorLanes) ? { color: colorLanes } : {}),
        ...(value("depthWrite") === undefined
            ? {}
            : { depthWrite: flag("depthWrite", true) }),
    };
}

/** A line call's `name`, a string generation knows, else `fallback`. */
function lineName(
    options: IrExpression,
    value: ReturnType<typeof lineOptionValues>,
    fallback: string,
): string {
    const name = value("name");
    if (name === undefined) return fallback;
    return typeof name === "string"
        ? name
        : refuse(
              options.node,
              "A line call's name is a string generation knows here.",
          );
}

function isRgba(lanes: number[]): lanes is [number, number, number, number] {
    return lanes.length === 4;
}

/**
 * `createGridMaterial`'s options, an object literal of values generation
 * knows, as the pinned factory takes them: its name, its numbers, its
 * flags and its three-lane values (`reachGridMaterial`'s).
 */
function gridOptions(options: IrExpression): Record<string, unknown> {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createGridMaterial's options are an object literal here.",
        );
    const read: Record<string, unknown> = {};
    for (const field of object.layout.fields) {
        const at = objectField(options, field.name);
        const value = at ? generationValue(at) : undefined;
        const site = at?.node ?? options.node;
        const kind =
            field.name === "name"
                ? "string"
                : (numberOptions as readonly string[]).includes(field.name)
                  ? "number"
                  : (booleanOptions as readonly string[]).includes(field.name)
                    ? "boolean"
                    : (tripleOptions as readonly string[]).includes(field.name)
                      ? "triple"
                      : refuse(options.node, GRID_MATERIAL_OPTIONS_REFUSAL);
        const lanes =
            kind === "triple" && value !== UNKNOWN_AT_GENERATION
                ? numberLanes(value, 3)
                : undefined;
        if (kind === "triple" ? !lanes : typeof value !== kind)
            refuse(
                site,
                `GridMaterial option '${field.name}' is a ${kind === "triple" ? "three-number array" : kind} generation knows here.`,
            );
        read[field.name] = lanes ?? value;
    }
    return read;
}

/**
 * The kinds the types of a storage buffer's data prove (`createStorageBuffer`'s
 * source, `updateStorageBuffer`'s data), added to `kinds`: each possible
 * value's every union member a byte length or a typed array of its
 * element; another refused with `refusal`.
 */
function storageDataKinds(
    data: IrExpression,
    kinds: Set<StorageDataKind>,
    refusal: string,
): void {
    for (const each of possibleExpressions(data) ?? [])
        for (const member of unionMembers(each.type)) {
            const name = member.symbol?.getName();
            const element = typedArrayElementNamed(name);
            if (holdsOnly(member, ["number"])) kinds.add("number");
            else if (element) kinds.add(element);
            else refuse(each.node, refusal);
        }
}

/** A value read at run time as a typed array of one of `kinds` (`bbl::ir::typed_array_of`), `what` naming it in its TypeError. */
function typedArrayOfCpp(
    kinds: readonly TypedArrayElement[],
    value: string,
    what: string,
): string {
    return `bbl::ir::typed_array_of<${kinds.map((kind) => typedArrayElementCpp(kind)).join(", ")}>(${value}, ${stringLiteral(what)})`;
}

/** The resource a binding set's field is (`ComputeBindingResource`); undefined where its type proves none. */
function computeBindingResource(
    value: IrExpression,
): ComputeBindingResource | undefined {
    const handle = (type: ts.Type): HandleKind | undefined => {
        const kind = holdsOnly(type, ["object"])
            ? pinnedHandleKind(type)
            : undefined;
        return kind &&
            (COMPUTE_BINDING_SET.bufferKinds.includes(kind) ||
                COMPUTE_BINDING_SET.resourceKinds.includes(kind))
            ? kind
            : undefined;
    };
    const own = handle(value.type);
    if (own) return { kind: "handle", handle: own };
    const fields = objectFields(value);
    const buffer = fields?.get("buffer");
    const bufferKind = buffer && handle(buffer.type);
    if (
        !fields ||
        !bufferKind ||
        !COMPUTE_BINDING_SET.bufferKinds.includes(bufferKind)
    )
        return undefined;
    const numbers = [...fields.keys()].filter((key) => key !== "buffer");
    return numbers.every(
        (key) =>
            COMPUTE_BINDING_SET.rangeFields.includes(key) &&
            holdsOnly(fields.get(key)!.type, ["number"]),
    )
        ? { kind: "range", buffer: bufferKind, numbers }
        : undefined;
}

/** A proven binding resource read from `value` (`computeBindingResource`), as its native binding input. */
function computeBindingResourceCpp(
    shape: ComputeBindingResource,
    value: string,
): string {
    const unboxed = (kind: HandleKind, held: string) =>
        `bbl::ir::unbox_engine<${handleCppType(kind)}>(${held}, ${stringLiteral(`a ${kind}`)})`;
    if (shape.kind === "handle")
        return COMPUTE_BINDING_SET.bufferKinds.includes(shape.handle)
            ? COMPUTE_BINDING_SET.wholeBufferCpp(unboxed(shape.handle, value))
            : unboxed(shape.handle, value);
    const read = (key: string) =>
        `bbl::ir::get(${value}, ${stringLiteral(key)})`;
    return `bbl::ComputeBufferRange{${COMPUTE_BINDING_SET.bufferReferenceCpp(unboxed(shape.buffer, read("buffer")))}, ${[
        "offset",
        "size",
    ]
        .map((key) =>
            shape.numbers.includes(key)
                ? `std::optional<double>(bbl::ir::to_number(${read(key)}))`
                : "std::optional<double>()",
        )
        .join(", ")}}`;
}

/**
 * A binding resource one of `shapes` proves (`computeBindingResource`):
 * the one, or among engine objects the one `value` holds, the last the
 * selection's exhaustive else.
 */
function computeBindingResourcesCpp(
    shapes: readonly ComputeBindingResource[],
    value: string,
): string {
    const last = shapes.at(-1)!;
    return shapes
        .slice(0, -1)
        .reduceRight(
            (otherwise, shape) =>
                shape.kind === "handle"
                    ? `([&]() { const auto* compute_object = ${value}.get_if<bbl::ir::EngineObject>(); return compute_object != nullptr && compute_object->get_if<${handleCppType(shape.handle)}>() != nullptr; }() ? bbl::ComputeBindingInput(${computeBindingResourceCpp(shape, value)}) : ${otherwise})`
                    : otherwise,
            `bbl::ComputeBindingInput(${computeBindingResourceCpp(last, value)})`,
        );
}

/**
 * Whether a call of an engine operation records nothing at generation but
 * its features: no scene mesh, material, light, prepared argument (but
 * one prepared `anywhere`) or program state of its own (`ordered`). Such a call reaches the same
 * wherever and however often it runs, so the reach takes it whole where it
 * does not follow run order (a loop, a callback, an operand).
 */
export function recordsNothingPerCall(operation: EngineOperation): boolean {
    return (
        operation.inert === true ||
        (!operation.ordered &&
            operation.sceneMesh === undefined &&
            operation.material === undefined &&
            operation.lightKind === undefined &&
            !operation.parameters.some(
                (parameter) =>
                    (parameter.kind === "prepared" && !parameter.anywhere) ||
                    parameter.kind === "absorbed",
            ))
    );
}

/** Spells runtime `{ width, height }` render-target extents from either an inline literal or a boxed size object. */
function renderTargetRuntimeExtent(
    size: SpelledField | undefined,
    site: ts.Node,
): (axis: "width" | "height") => string {
    return (axis) => {
        const direct = size?.field?.(axis)?.number?.();
        if (direct !== undefined) return renderTargetDimensionCpp(direct);
        const canvasField = size?.field?.("canvas");
        const canvasDirect = canvasField?.field?.(axis)?.number?.();
        if (canvasDirect !== undefined)
            return renderTargetDimensionCpp(canvasDirect);
        const boxed = size?.boxed?.();
        if (boxed !== undefined)
            return `([](const bbl::ir::Value& s) -> std::uint32_t { if (bbl::ir::is_engine<bbl::Engine*>(s) || bbl::ir::is_engine<bbl::StoredEngine>(s) || bbl::ir::is_engine<bbl::Surface>(s)) return 0u; bbl::ir::PropertyCache c0; const auto sv = bbl::ir::get(s, "surface", c0); if (!sv.is<bbl::ir::Undefined>() && !sv.is<bbl::ir::Null>()) return 0u; bbl::ir::PropertyCache c1; const auto cv = bbl::ir::get(s, "canvas", c1); bbl::ir::PropertyCache c2; const auto raw = (!cv.is<bbl::ir::Undefined>() && !cv.is<bbl::ir::Null>()) ? bbl::ir::get(cv, ${stringLiteral(axis)}, c2) : bbl::ir::get(s, ${stringLiteral(axis)}, c2); const double n = bbl::ir::to_number(raw); return n > 0.0 ? static_cast<std::uint32_t>(n) : 1u; }(${boxed}))`;
        return refuse(site, `A render target's ${axis} is a number here.`);
    };
}

/** Builds runtime option spellers for `renderTargetDescriptor` (extents, samples, color format). */
function renderTargetRuntimeSpellings(
    bag: SpelledField,
    site: ts.Node,
    allowExtent: boolean,
): RenderTargetRuntimeSpellings {
    const size = bag.field?.("size");
    const samples = bag.field?.("samples");
    const format = bag.field?.("format");
    return {
        ...(allowExtent
            ? { extent: renderTargetRuntimeExtent(size, site) }
            : {}),
        samples: () =>
            renderTargetSamplesRuntimeCpp(
                samples?.boxed?.() ??
                    (samples
                        ? `bbl::ir::Value(${samples.cpp})`
                        : "bbl::ir::Value()"),
            ),
        colorFormat: () =>
            renderTargetColorFormatRuntimeCpp(
                format?.boxed?.() ??
                    (format
                        ? `bbl::ir::Value(${format.cpp})`
                        : "bbl::ir::Value()"),
            ),
    };
}

/** Placeholder runtime spellers used during the reach pass before emission supplies operand C++. */
function renderTargetReachRuntime(
    realm: boolean,
    allowExtent: boolean,
): RenderTargetRuntimeSpellings {
    return {
        ...(allowExtent ? { extent: () => "0u" } : {}),
        ...(realm
            ? {
                  samples: () => "1u",
                  colorFormat: () => "bbl::TextureFormatClass::rgba8_unorm",
              }
            : {}),
    };
}

/** Sentinel returned by `reachRenderOperation` when an operation belongs to scene reach. */
export const UNHANDLED_OPERATION = Symbol("unhandled-operation");

/**
 * Engine, surface, scene, camera, render-target, frame-graph, compute,
 * material, shader, light, shadow, texture, and environment operations.
 */
export function reachRenderOperation(
    state: ReachState,
    name: string,
    call: IrExpression,
    args: readonly (Reached | undefined)[],
    reached: EngineOperation,
    atRunTime: boolean,
): Reached | undefined | typeof UNHANDLED_OPERATION {
    switch (name) {
        case "createSurface":
            return {
                kind: "surface",
                ...(args[0]?.kind === "engine" ? { engine: args[0] } : {}),
            };
        case "setEngineSize":
            return state.facts.realm
                ? undefined
                : refuse(call.node, ENGINE_SIZE_REFUSAL);
        case "createFrameGraphContext":
            return { kind: "frame-graph-context" };
        case "installPbrTracking":
            if (args[0]?.kind !== "material")
                return refuse(
                    call.node,
                    "installPbrTracking takes a material the engine reach knows.",
                );
            state.trackedMaterials.set(
                args[0],
                new Set(state.materialLayers.get(args[0])),
            );
            return undefined;
        case "createEngine": {
            let samples: 1 | 4 | undefined;
            const options = argument(call, 1);
            if (options) {
                const reached = engineOptions(options, state.facts.realm);
                for (const feature of enginePrecisionFeatures(
                    reached.precision,
                ))
                    reachFeature(state, feature, call.node);
                samples = reached.samples;
                state.engineMsaaSamples = reached.samples;
                state.engineCreation = reached.creation;
            }
            return {
                kind: "engine",
                ...(samples !== undefined ? { samples } : {}),
            };
        }
        case "createSceneContext": {
            const choice = sceneDefaultRenderTask(argument(call, 1));
            // An additional surface's samples are its own, the engine's not.
            const samples =
                args[0]?.kind === "surface"
                    ? "4u"
                    : `${args[0]?.kind === "engine" ? (args[0].samples ?? 4) : 4}u`;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, choice ?? null, samples),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const creation = spellEngineOperation(reached, engine, [
                            at(0).cpp,
                        ]);
                        if (choice !== undefined)
                            return sceneContextCreationCpp(
                                creation,
                                { cpp: String(choice), known: choice },
                                samples,
                            );
                        const field = at(1).field?.("defaultRenderTask");
                        const runtimeChoice =
                            field?.boolean?.() ??
                            (() => {
                                const boxedOptions = at(1).boxed?.();
                                return boxedOptions
                                    ? `[&](const bbl::ir::Value& bbl_opts) { if (bbl::ir::is_nullish(bbl_opts)) return true; bbl::ir::PropertyCache bbl_cache; const auto bbl_v = bbl::ir::get(bbl_opts, "defaultRenderTask", bbl_cache); const auto* bbl_b = bbl_v.get_if<bool>(); return !(bbl_b && !*bbl_b); }(${boxedOptions})`
                                    : at(1).fail(
                                          "createSceneContext's defaultRenderTask is not spelled.",
                                      );
                            })();
                        return sceneContextCreationCpp(
                            creation,
                            { cpp: runtimeChoice },
                            samples,
                        );
                    },
                ),
            );
            return newScene(state, args[0]?.kind === "surface");
        }
        // An overlay is a scene of its own, drawing over its base.
        case "createOverlayScene":
            return newScene(state);
        // Its promise settles on an application realm's loop; the snapshot it holds is not represented.
        // The snapshot the native timing state holds, which only an
        // application realm's engine owns.
        case "getRenderTaskGpuTimings":
            if (!state.facts.realm)
                refuse(
                    call.node,
                    "getRenderTaskGpuTimings outside an application realm is not reached.",
                );
            return undefined;
        case "setRenderTaskGpuTimingEnabled": {
            if (!state.facts.realm)
                refuse(
                    call.node,
                    "setRenderTaskGpuTimingEnabled outside an application realm is not reached.",
                );
            return undefined;
        }
        case "setGpuTimingEnabled":
        case "measureRenderTaskOverdrawCost":
            return undefined;
        case "createArcRotateCamera":
        case "createFreeCamera":
        case "createDefaultCamera":
        case "createGeospatialCamera": {
            const camera: Reached = { kind: "camera", factory: name };
            if (name === "createArcRotateCamera")
                state.cameraPrograms.set(
                    camera,
                    arcRotateProgram(call) ?? null,
                );
            return camera;
        }
        case "setGeospatialOrientation":
        case "attachGeospatialControls": {
            const [camera] = args;
            if (
                camera?.kind !== "camera" ||
                camera.factory !== "createGeospatialCamera"
            )
                return refuse(
                    call.node,
                    `${name} requires a GeospatialCamera.`,
                );
            return undefined;
        }
        case "createSolidTexture2D":
            return { kind: "texture", storage: "file" };
        case "createTexture2DFromPixels":
        case "createTexture3DFromPixels": {
            const pixels = pixelsTexture(
                state,
                call,
                name === "createTexture3DFromPixels",
            );
            return {
                kind: "texture",
                storage: "pixels",
                ...(pixels ? { pixels } : {}),
            };
        }
        // The material the task draws the mesh with, recorded on the
        // mesh's profile as a draw.
        case "addMeshToTask": {
            const mesh = args[1];
            const override = argument(call, 2);
            if (!override) return undefined;
            const material =
                unview(override).kind === "object"
                    ? objectField(override, "material")
                    : undefined;
            const drawn = material
                ? state.walk.runtimeValue(material)
                : undefined;
            if (mesh?.kind === "mesh" && drawn?.kind === "material") {
                recordMaterialDraw(
                    { sceneManifest: state.sceneManifest },
                    drawn.value,
                    [mesh.sceneMeshIndex],
                    mesh.sceneMeshIndex,
                );
                if (drawn.value.scenePbrMaterialIndex !== undefined)
                    state.sceneManifest.recordScenePbrMaterialMesh(
                        drawn.value.scenePbrMaterialIndex,
                        mesh.sceneMeshIndex,
                    );
            } else if (state.facts.realm) {
                state.sceneManifest.recordUnknownSceneMaterialAssignment(
                    mesh?.kind === "mesh" ? mesh.sceneMeshIndex : undefined,
                );
            } else {
                return refuse(
                    override.node,
                    "addMeshToTask's mesh and material override are not ones the engine reach knows.",
                );
            }
            reachFeature(
                state,
                "frame-graph:task-material-override",
                call.node,
            );
            return undefined;
        }
        // A no-color view: a Standard material's a slot of its own, a
        // scene-code PBR material's a copy of its record (or a runtime
        // view in a realm when the source is dynamic), a Shader material's
        // a view of its source.
        case "createStandardNoColorMaterialView":
            state.sceneManifest.recordSceneMaterialSlot();
            return {
                kind: "material",
                value: { kind: "material", cpp: "" },
            };
        case "createShaderNoColorMaterialView":
        case "createMaterialView":
            return {
                kind: "material",
                value: { kind: "material", cpp: "" },
            };
        case "createPbrNoColorMaterialView": {
            const [source] = args;
            if (
                state.facts.realm &&
                (source?.kind !== "material" ||
                    source.value.scenePbrMaterialIndex === undefined)
            )
                return {
                    kind: "material",
                    value: { kind: "material", cpp: "" },
                };
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    scenePbrMaterialIndex:
                        state.sceneManifest.recordScenePbrNoColorView(
                            scenePbrMaterialOf(state, name, call, args),
                        ),
                },
            };
        }
        // A stamp on a created PBR material's composition row (the pin's
        // skybox, gamma albedo and soft-transparent-shadow setters).
        case "setPbrSkybox":
        case "setPbrGammaAlbedo":
        case "setPbrSoftTransparentShadow": {
            const index = scenePbrMaterialOf(state, name, call, args);
            if (name === "setPbrSkybox")
                state.sceneManifest.recordScenePbrSkybox(index);
            else if (name === "setPbrGammaAlbedo")
                state.sceneManifest.recordScenePbrGammaAlbedo(index);
            else state.sceneManifest.recordScenePbrSoftTransparentShadow(index);
            return undefined;
        }
        case "setStandardSoftTransparentShadow": {
            if (
                (atRunTime && !runsInPlace(state, call)) ||
                state.registered ||
                state.started
            )
                return refuse(
                    call.node,
                    "setStandardSoftTransparentShadow must run before scene registration.",
                );
            return undefined;
        }
        case "setNodeSoftTransparentShadow": {
            if (
                (atRunTime && !runsInPlace(state, call)) ||
                state.registered ||
                state.started
            )
                return refuse(
                    call.node,
                    "setNodeSoftTransparentShadow must run before scene registration.",
                );
            const index =
                args[0]?.kind === "material"
                    ? args[0].value.nodeMaterialIndex
                    : undefined;
            if (index === undefined)
                return refuse(
                    call.node,
                    "setNodeSoftTransparentShadow takes a node material built by parseNodeMaterialFromSnippet.",
                );
            state.sceneManifest.recordNodeMaterialSoftTransparentShadow(index);
            return undefined;
        }
        case "createRenderTarget":
        case "createMipMappedRenderTarget": {
            const mipmapped = name === "createMipMappedRenderTarget";
            const options = argument(call, 0);
            if (!options)
                return refuse(call.node, `${name} takes its descriptor.`);
            // An extent the run computes (`{ width: canvas.width * k }`):
            // the whole call, its size's lanes read at run time.
            const descriptor = renderTargetDescriptor(
                state,
                options,
                renderTargetReachRuntime(state.facts.realm, true),
                mipmapped,
            );
            if (!descriptor.runTimeDynamic)
                state.prepared.set(options, descriptor.cpp);
            else
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            descriptor.cpp,
                            descriptor.signature.hasColor,
                            descriptor.signature.depthFormat ?? null,
                            descriptor.signature.samples,
                        ),
                        (engine, operands) => {
                            const bag = spelledOperand(call, name, operands)(0);
                            const runTime = renderTargetDescriptor(
                                state,
                                options,
                                renderTargetRuntimeSpellings(
                                    bag,
                                    options.node,
                                    true,
                                ),
                                mipmapped,
                            );
                            return spellEngineOperation(
                                ENGINE_OPERATIONS.createRenderTarget,
                                engine,
                                [runTime.cpp],
                            );
                        },
                    ),
                );
            return {
                kind: "render-target",
                signature: descriptor.signature,
            };
        }
        case "createRenderTargetTexture":
        case "createSurfaceRenderTargetTexture": {
            const options = argument(call, 1);
            if (!options)
                return refuse(call.node, `${name} takes its descriptor.`);
            const surfaceSized = name === "createSurfaceRenderTargetTexture";
            const descriptor = renderTargetDescriptor(
                state,
                options,
                renderTargetReachRuntime(state.facts.realm, !surfaceSized),
            );
            if (descriptor.surfaceSized !== surfaceSized)
                refuse(
                    call.node,
                    renderTargetTextureDimensionsRefusal(name, surfaceSized),
                );
            // The depth provider: `withSampledDepthTexture`, a conditional choosing it, or none.
            const provider = argument(call, 2);
            const providerValue = provider && generationValue(provider);
            const providerExpr = provider && unview(provider);
            const conditionalSampled =
                providerExpr?.kind === "conditional" &&
                ((engineConstantName(providerExpr.then) ===
                    "withSampledDepthTexture" &&
                    (generationValue(providerExpr.otherwise) === undefined ||
                        generationValue(providerExpr.otherwise) === null)) ||
                    (engineConstantName(providerExpr.otherwise) ===
                        "withSampledDepthTexture" &&
                        (generationValue(providerExpr.then) === undefined ||
                            generationValue(providerExpr.then) === null)));
            const sampled =
                provider !== undefined &&
                (engineConstantName(provider) === "withSampledDepthTexture" ||
                    conditionalSampled);
            if (
                provider &&
                !sampled &&
                providerValue !== null &&
                providerValue !== undefined
            )
                refuse(provider.node, RENDER_TARGET_DEPTH_SAMPLING.provider);
            if (
                sampled &&
                !conditionalSampled &&
                (!descriptor.signature.depthFormat ||
                    descriptor.signature.samples !== 1)
            )
                refuse(call.node, RENDER_TARGET_DEPTH_SAMPLING.singleSample);
            if (!descriptor.signature.hasColor && !sampled)
                refuse(call.node, RENDER_TARGET_DEPTH_SAMPLING.colorless);
            if (!descriptor.runTimeDynamic && !conditionalSampled)
                state.prepared.set(
                    options,
                    sampled
                        ? RENDER_TARGET_DEPTH_SAMPLING.cpp(descriptor.cpp)
                        : descriptor.cpp,
                );
            else
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            descriptor.cpp,
                            descriptor.signature.hasColor,
                            descriptor.signature.depthFormat ?? null,
                            descriptor.signature.samples,
                            sampled,
                            conditionalSampled,
                        ),
                        (engine, operands) => {
                            const at = spelledOperand(call, name, operands);
                            const bag = at(1);
                            const runTime = renderTargetDescriptor(
                                state,
                                options,
                                renderTargetRuntimeSpellings(
                                    bag,
                                    options.node,
                                    !surfaceSized,
                                ),
                            );
                            let optsCpp = runTime.cpp;
                            if (conditionalSampled) {
                                optsCpp = `[&]() { auto options = ${runTime.cpp}; options.sampled_depth = (options.has_depth && options.samples == 1u); return options; }()`;
                            } else if (sampled) {
                                optsCpp = RENDER_TARGET_DEPTH_SAMPLING.cpp(
                                    runTime.cpp,
                                );
                            }
                            const targetOp = surfaceSized
                                ? ENGINE_OPERATIONS.createSurfaceRenderTargetTexture
                                : ENGINE_OPERATIONS.createRenderTargetTexture;
                            return spellEngineOperation(targetOp, engine, [
                                at(0).cpp,
                                optsCpp,
                            ]);
                        },
                    ),
                );
            return {
                kind: "render-target-texture",
                signature: descriptor.signature,
            };
        }
        case "setShaderUniform":
        case "setShaderFloat":
        case "setShaderVector3":
        case "setShaderMatrix":
            uniformSlotWrite(state, call, args[0], name);
            return undefined;
        case "setShaderTexture":
            textureSlotWrite(state, call, args[0]);
            return undefined;
        // Its slot from the material's program (`shaderExternalTextureSlot`),
        // bound before the engine starts; `null` unbinds it.
        case "setShaderExternalTexture": {
            const [material] = args;
            const named = argument(call, 1);
            const known = named && generationValue(named);
            const variant =
                material?.kind === "material"
                    ? material.value.shaderVariant
                    : undefined;
            if (variant === undefined || typeof known !== "string")
                return refuse(
                    call.node,
                    "setShaderExternalTexture takes a shader material the engine reach knows and a name generation knows.",
                );
            if (state.started)
                return refuse(call.node, EXTERNAL_TEXTURE.lateBinding);
            const slot = shaderExternalTextureSlot(
                state.sceneManifest,
                variant,
                known,
                call.node,
                (message) => refuse(call.node, message),
            );
            const texture = argument(call, 2);
            const unbound =
                texture !== undefined && generationValue(texture) === null;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, slot, unbound),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return EXTERNAL_TEXTURE.bindCpp(
                            engine,
                            at(0).cpp,
                            slot,
                            unbound ? EXTERNAL_TEXTURE.unbound : at(2).cpp,
                        );
                    },
                ),
            );
            return undefined;
        }
        // Its program from the WGSL and entry point generation knows of
        // each options literal it may be passed (`possibleObjectFields`),
        // recorded by `COMPUTE_SHADER.program`;
        // the artifact the run's WGSL selects among them, its other
        // options read at run time.
        case "createComputeShader": {
            if (!state.facts.realm)
                return refuse(call.node, COMPUTE_SHADER.realmRefusal);
            const options = argument(call, 1);
            const literals = options && possibleObjectFields(options);
            if (!options || !literals)
                return refuse(
                    call.node,
                    "createComputeShader's options are object literals here.",
                );
            // Each walk of the call adds the programs its path passes.
            const site = state.computeShaderSites.get(call) ?? {
                keys: [...literals[0]!.keys()],
                programs: [],
            };
            state.computeShaderSites.set(call, site);
            const { keys, programs } = site;
            for (const fields of literals) {
                if (
                    fields.size !== keys.length ||
                    keys.some((key) => !fields.has(key))
                )
                    return refuse(
                        options.node,
                        "createComputeShader's options name the same fields at every call here.",
                    );
                for (const key of keys)
                    if (
                        key !== "bindings" &&
                        !COMPUTE_SHADER.stringMembers.has(key)
                    )
                        return refuse(
                            options.node,
                            COMPUTE_SHADER.unrepresented(key),
                        );
                const source = fields.get("computeSource");
                const entry = fields.get("entryPoint");
                const knownSource = source && generationValue(source);
                const knownEntry = entry
                    ? generationValue(entry)
                    : COMPUTE_SHADER.defaultEntryPoint();
                if (
                    typeof knownSource !== "string" ||
                    typeof knownEntry !== "string"
                )
                    return refuse(options.node, COMPUTE_SHADER.knownRefusal);
                const program = COMPUTE_SHADER.program(knownSource, knownEntry);
                COMPUTE_SHADER.record(state.sceneManifest, program);
                if (!programs.some((each) => each.name === program.name))
                    programs.push(program);
            }
            // The run's WGSL selects among the programs every path
            // records. Their set is exactly what the call may be passed:
            // every walk reaching the call adds the literals it proves
            // (its path's, or every call site's, `possibleObjectFields`),
            // and one proving none refuses above; so the last one is the
            // selection's exhaustive else.
            const artifact = (): string =>
                `[&]() -> std::string { const std::string compute_entry = compute_options.entry_point.value_or(${stringLiteral(COMPUTE_SHADER.defaultEntryPoint())}); static_cast<void>(compute_entry); ${programs
                    .slice(0, -1)
                    .map(
                        (program) =>
                            `if (compute_options.source == ${stringLiteral(program.source)} && compute_entry == ${stringLiteral(program.entryPoint)}) return ${COMPUTE_SHADER.artifactCpp(program)}; `,
                    )
                    .join(
                        "",
                    )}return ${COMPUTE_SHADER.artifactCpp(programs.at(-1)!)}; }()`;
            preparedOnce(
                state,
                call,
                preparedCall(preparedKey(name, keys), (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const writes = keys.map((key) => {
                        const value =
                            at(1).field?.(key) ??
                            at(1).fail(`its ${key} is not spelled.`);
                        const member = COMPUTE_SHADER.stringMembers.get(key);
                        return member
                            ? `compute_options.${member} = ${spelledText(value, key)}; `
                            : `compute_options.bindings = bbl::ir::engine_handles<bbl::ComputeBindingDeclPtr>(${value.boxed?.() ?? value.fail("its bindings are an array value here.")}, "a compute binding declaration"); `;
                    });
                    return `[&]() { bbl::ComputeShaderOptions compute_options; ${writes.join("")}auto compute_shader = ${COMPUTE_SHADER.createCpp(`bbl::pal::owned_engine(${at(0).cpp})`, "compute_options")}; compute_shader->artifact = ${artifact()}; return compute_shader; }()`;
                }),
            );
            return undefined;
        }
        case "createComputeTask":
            if (!state.facts.realm)
                return refuse(call.node, COMPUTE_TASK.realmRefusal);
            return undefined;
        // A realm engine's buffer: its source each kind its possible
        // values' types prove (a byte length, or a typed array of a
        // class the pin takes), selected at run time among those alone;
        // its options records of the pin's names whose types prove
        // each one's form (`COMPUTE_STORAGE_BUFFER`), read at run time.
        case "createStorageBuffer": {
            if (!state.facts.realm)
                return refuse(call.node, COMPUTE_STORAGE_BUFFER.realmRefusal);
            const source = argument(call, 1);
            // Each walk of the call adds the kinds its path passes.
            const site = state.storageBufferSites.get(call) ?? {
                kinds: new Set<StorageDataKind>(),
                optionKeys: new Set<string>(),
            };
            state.storageBufferSites.set(call, site);
            const { kinds, optionKeys } = site;
            if (source)
                storageDataKinds(
                    source,
                    kinds,
                    "createStorageBuffer's source is a byte length or a Float32Array, Uint32Array, Uint16Array or Uint8Array here.",
                );
            if (!source || kinds.size === 0)
                return refuse(
                    call.node,
                    "createStorageBuffer takes its source.",
                );
            // Its options: none, a label, or records of options.
            const options = argument(call, 2);
            const label =
                options !== undefined && holdsOnly(options.type, ["string"]);
            const literals =
                options && !label ? possibleObjectFields(options) : [];
            if (!literals)
                return refuse(
                    call.node,
                    "createStorageBuffer takes options records generation knows here.",
                );
            for (const fields of literals)
                for (const [key, value] of closedFields(
                    fields,
                    COMPUTE_STORAGE_BUFFER.optionNames,
                    (key, value) =>
                        refuse(
                            value.node,
                            COMPUTE_STORAGE_BUFFER.optionRefusal(key),
                        ),
                )) {
                    if (
                        !holdsOnly(value.type, [
                            key === "label" ? "string" : "boolean",
                        ])
                    )
                        return refuse(
                            value.node,
                            `createStorageBuffer's ${key} is a ${key === "label" ? "string" : "boolean"} here.`,
                        );
                    optionKeys.add(key);
                }
            const sourceCpp = (value: string): string => {
                const typed = [...kinds].filter(
                    (kind): kind is TypedArrayElement => kind !== "number",
                );
                const array = typed.length
                    ? `bbl::storage_buffer_source(${typedArrayOfCpp(typed, value, "createStorageBuffer's source")})`
                    : undefined;
                const number = `bbl::storage_buffer_source(bbl::ir::to_number(${value}))`;
                // The kinds the types prove alone: a number, else the typed arrays.
                return !array
                    ? number
                    : kinds.has("number")
                      ? `(${value}.is<double>() ? ${number} : ${array})`
                      : array;
            };
            const optionsCpp = (value: string): string =>
                label
                    ? `[&] { bbl::StorageBufferOptions compute_options; compute_options.label = bbl::ir::to_string(${value}); return compute_options; }()`
                    : `[&](const bbl::ir::Value& compute_record) { bbl::StorageBufferOptions compute_options; ${[
                          ...optionKeys,
                      ]
                          .map(
                              (key) =>
                                  `{ bbl::ir::PropertyCache compute_cache; const bbl::ir::Value compute_value = bbl::ir::get(compute_record, ${stringLiteral(key)}, compute_cache); if (!compute_value.is<bbl::ir::Undefined>()) compute_options.${key} = ${key === "label" ? "bbl::ir::to_string(compute_value)" : "bbl::ir::truthy(compute_value)"}; } `,
                          )
                          .join("")}return compute_options; }(${value})`;
            preparedOnce(
                state,
                call,
                preparedCall(
                    preparedKey(name, label, options !== undefined),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const boxed = (index: number) =>
                            at(index).boxed?.() ??
                            at(index).fail("it is not held as a value here.");
                        return COMPUTE_STORAGE_BUFFER.createCpp(
                            `bbl::pal::owned_engine(${at(0).cpp})`,
                            `[&](const bbl::ir::Value& compute_source) { return ${sourceCpp("compute_source")}; }(${boxed(1)})`,
                            options
                                ? optionsCpp(boxed(2))
                                : "bbl::StorageBufferOptions{}",
                        );
                    },
                ),
            );
            return undefined;
        }
        // The family of the material the reach knows, or checked on the native
        // material record at run time: its operand still evaluated.
        case "isPbrMaterial":
        case "isStandardMaterial":
        case "isShaderMaterial":
        case "isNodeMaterial": {
            const expected: MaterialFamily =
                name === "isPbrMaterial"
                    ? "pbr"
                    : name === "isStandardMaterial"
                      ? "standard"
                      : name === "isShaderMaterial"
                        ? "shader"
                        : "node";
            const material = args[0];
            const knownFamily =
                material?.kind === "material"
                    ? knownMaterialFamily(material.value)
                    : undefined;
            if (knownFamily !== undefined) {
                const matched = knownFamily === expected;
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(name, matched),
                        (_engine, [operand]) =>
                            `(static_cast<void>(${operand?.cpp ?? ""}), bbl::ir::Value(${matched}))`,
                    ),
                );
                return undefined;
            }
            const predicate =
                expected === "pbr"
                    ? "!m.standard_material && !m.shader_material && !m.node_material"
                    : expected === "standard"
                      ? "m.standard_material"
                      : expected === "shader"
                        ? "m.shader_material"
                        : "m.node_material";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, "runtime"),
                    (engine, [operand]) => {
                        if (operand?.handle === "material") {
                            return `[&](const bbl::MaterialHandle h) -> bbl::ir::Value { if (h.value >= ${engine}.materials.size()) return bbl::ir::Value(false); const auto& m = ${engine}.materials[h.value]; return bbl::ir::Value(${predicate}); }(${operand.cpp})`;
                        }
                        const boxed =
                            operand?.boxed?.() ??
                            operand?.cpp ??
                            "bbl::ir::Value()";
                        return `[&](const bbl::ir::Value& v) -> bbl::ir::Value { const auto h = bbl::ir::engine_handle_if<bbl::MaterialHandle>(v); if (!h || h->value >= ${engine}.materials.size()) return bbl::ir::Value(false); const auto& m = ${engine}.materials[h->value]; return bbl::ir::Value(${predicate}); }(${boxed})`;
                    },
                ),
            );
            return undefined;
        }
        // Its data a typed array of the kinds its type proves, each
        // update at run time as that one.
        case "updateStorageBuffer": {
            const data = argument(call, 2);
            const kinds = new Set<StorageDataKind>();
            const refusal =
                "updateStorageBuffer's data is a Float32Array, Uint32Array, Uint16Array or Uint8Array here.";
            if (data) storageDataKinds(data, kinds, refusal);
            const typed = [...kinds].filter(
                (kind): kind is TypedArrayElement => kind !== "number",
            );
            if (!data || kinds.has("number") || typed.length === 0)
                return refuse(data?.node ?? call.node, refusal);
            preparedOnce(
                state,
                call,
                preparedCall(
                    preparedKey(name, typed, argument(call, 3) !== undefined),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const offset = argument(call, 3)
                            ? (at(3).number?.() ??
                              at(3).fail(
                                  "A storage buffer update's byte offset is a number here.",
                              ))
                            : "0.0";
                        const boxed =
                            at(2).boxed?.() ??
                            at(2).fail("Storage data is held as a value here.");
                        return `std::visit([&](const auto& storage_data) { ${storageBufferUpdateCpp(at(0).cpp, at(1).cpp, "storage_data", offset)}; }, ${typedArrayOfCpp(typed, boxed, "updateStorageBuffer's data")})`;
                    },
                ),
            );
            return undefined;
        }
        // Its resources records whose every field's type proves the
        // resource it is (`computeBindingResource`), the same at every
        // literal it may be passed; each read at run time as that one.
        case "createComputeBindingSet": {
            const resources = argument(call, 1);
            const literals = resources && possibleObjectFields(resources);
            if (!resources || !literals)
                return refuse(
                    call.node,
                    "createComputeBindingSet's resources are object literals here.",
                );
            // Each walk of the call adds the literals its path passes; a
            // binding some literal does not name is read where the run's
            // record has it.
            const site = state.bindingSetSites.get(call) ?? {
                shapes: new Map<string, ComputeBindingResource[]>(),
                partial: new Set<string>(),
                literals: 0,
            };
            state.bindingSetSites.set(call, site);
            const { shapes, partial } = site;
            for (const fields of literals) {
                for (const key of shapes.keys())
                    if (!fields.has(key)) partial.add(key);
                for (const key of fields.keys())
                    if (site.literals > 0 && !shapes.has(key)) partial.add(key);
                site.literals++;
                for (const [key, value] of fields) {
                    const shape = computeBindingResource(value);
                    if (!shape)
                        return refuse(
                            value.node,
                            COMPUTE_BINDING_SET.resourceRefusal(key),
                        );
                    // Several kinds a key may be at its calls are engine
                    // objects the run's value selects among.
                    const known = shapes.get(key) ?? [];
                    if (
                        !known.some(
                            (each) =>
                                JSON.stringify(each) === JSON.stringify(shape),
                        )
                    )
                        known.push(shape);
                    if (
                        known.length > 1 &&
                        known.some((each) => each.kind !== "handle")
                    )
                        return refuse(
                            value.node,
                            `createComputeBindingSet's ${key} is one buffer range, or engine objects, at every call here.`,
                        );
                    shapes.set(key, known);
                }
            }
            preparedOnce(
                state,
                call,
                preparedCall(preparedKey(name), (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const record =
                        at(1).boxed?.() ??
                        at(1).fail(
                            "its resources are not held as a value here.",
                        );
                    const assignments = [...shapes].map(([key, shape]) => {
                        const assign = `{ bbl::ir::PropertyCache compute_cache; const bbl::ir::Value compute_value = bbl::ir::get(compute_record, ${stringLiteral(key)}, compute_cache); ${COMPUTE_BINDING_SET.slotCpp("compute_resources", key)} = ${computeBindingResourcesCpp(shape, "compute_value")}; } `;
                        return partial.has(key)
                            ? `if (bbl::ir::has_own(compute_record, ${stringLiteral(key)})) ${assign}`
                            : assign;
                    });
                    return COMPUTE_BINDING_SET.createCpp(
                        at(0).cpp,
                        `[&](const bbl::ir::Value& compute_record) { bbl::ComputeBindingResources compute_resources; ${assignments.join("")}return compute_resources; }(${record})`,
                    );
                }),
            );
            return undefined;
        }
        // Its options records generation knows the names of (each
        // literal it may be passed, `possibleObjectFields`), as retained
        // options (`COMPUTE_TEXTURE_OPTIONS`):
        // each field read at run time, an undefined one left absent; an
        // access a string generation knows.
        case "createComputeStorageTexture": {
            if (!state.facts.realm)
                return refuse(call.node, COMPUTE_STORAGE_TEXTURE.realmRefusal);
            const options = argument(call, 1);
            const literals = options && possibleObjectFields(options);
            if (!options || !literals)
                return refuse(
                    call.node,
                    "createComputeStorageTexture's options are object literals here.",
                );
            const table = COMPUTE_TEXTURE_OPTIONS;
            // Each walk of the call adds the fields its path passes.
            const site = state.storageTextureSites.get(call) ?? {
                keys: new Set<string>(),
                samplerKeys: new Set<string>(),
            };
            state.storageTextureSites.set(call, site);
            const { keys, samplerKeys } = site;
            for (const fields of literals) {
                for (const key of table.required)
                    if (!fields.has(key))
                        return refuse(options.node, table.requiredRefusal(key));
                for (const [key, value] of fields) {
                    keys.add(key);
                    if (key === "sampler") {
                        const sampler = objectFields(value);
                        if (!sampler)
                            return refuse(
                                value.node,
                                "A compute texture's sampler is an object literal here.",
                            );
                        for (const [mode, setting] of sampler) {
                            if (
                                !table.samplerModes.has(mode) &&
                                mode !== "maxAnisotropy"
                            )
                                return refuse(
                                    value.node,
                                    table.samplerRefusal(mode),
                                );
                            if (
                                !holdsOnly(setting.type, [
                                    mode === "maxAnisotropy"
                                        ? "number"
                                        : "string",
                                ])
                            )
                                return refuse(
                                    setting.node,
                                    `A compute sampler's ${mode} is a ${mode === "maxAnisotropy" ? "number" : "string"} here.`,
                                );
                            samplerKeys.add(mode);
                        }
                    } else if (key === "access") {
                        if (typeof generationValue(value) !== "string")
                            return refuse(
                                value.node,
                                "A compute texture's access is a string generation knows here.",
                            );
                    } else {
                        const form = table.numbers.has(key)
                            ? "number"
                            : table.flags.has(key)
                              ? "boolean"
                              : table.strings.has(key)
                                ? "string"
                                : undefined;
                        if (!form)
                            return refuse(
                                options.node,
                                table.optionRefusal(key),
                            );
                        if (!holdsOnly(value.type, [form]))
                            return refuse(
                                value.node,
                                `A compute texture's ${key} is a ${form} here.`,
                            );
                    }
                }
            }
            // A field of `source` read into `value` (named for its depth), its assignment where it is not undefined.
            const read = (
                source: string,
                key: string,
                assign: (value: string) => string,
                value = "compute_value",
            ) =>
                `{ bbl::ir::PropertyCache ${value}_cache; const bbl::ir::Value ${value} = bbl::ir::get(${source}, ${stringLiteral(key)}, ${value}_cache); if (!${value}.is<bbl::ir::Undefined>()) { ${assign(value)} } } `;
            const assignments = (): string[] =>
                [...keys].map((key) => {
                    const number = table.numbers.get(key);
                    const flag = table.flags.get(key);
                    const text = table.strings.get(key);
                    const source = "compute_record";
                    const options = "compute_options";
                    if (number)
                        return read(
                            source,
                            key,
                            (value) =>
                                `${options}.${number} = bbl::ir::to_number(${value});`,
                        );
                    if (flag)
                        return read(
                            source,
                            key,
                            (value) =>
                                `${options}.${flag} = bbl::ir::truthy(${value});`,
                        );
                    if (text)
                        return read(
                            source,
                            key,
                            (value) =>
                                `${options}.${text} = bbl::ir::to_string(${value});`,
                        );
                    if (key === "access")
                        return read(
                            source,
                            key,
                            (value) =>
                                `${table.accessCpp(options, `bbl::ir::to_string(${value})`)} ${table.accessSuppliedCpp(options)}`,
                        );
                    return read(source, key, (sampler) =>
                        [...samplerKeys]
                            .map((mode) => {
                                const member = table.samplerModes.get(mode);
                                return read(
                                    sampler,
                                    mode,
                                    (value) =>
                                        member
                                            ? table.samplerModeCpp(
                                                  options,
                                                  member,
                                                  `bbl::ir::to_string(${value})`,
                                              )
                                            : table.anisotropyCpp(
                                                  options,
                                                  `bbl::ir::to_number(${value})`,
                                              ),
                                    "compute_sampler_value",
                                );
                            })
                            .join(""),
                    );
                });
            preparedOnce(
                state,
                call,
                preparedCall(preparedKey(name), (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const source =
                        at(1).boxed?.() ??
                        at(1).fail("its options are a value here.");
                    const spelled = `[&](const bbl::ir::Value& compute_record) { bbl::ComputeStorageTextureOptions compute_options; ${assignments().join("")}return compute_options; }(${source})`;
                    return `bbl::ir::promise_boxed(${COMPUTE_STORAGE_TEXTURE.createCpp(`bbl::pal::owned_engine(${at(0).cpp})`, spelled)})`;
                }),
            );
            return undefined;
        }
        // Its fields' names and types generation knows, laid out by
        // `computeUniformLayoutCpp`.
        case "createComputeUniformLayout": {
            const list = argument(call, 0);
            const known = list && generationValue(list);
            const fields =
                known !== undefined &&
                known !== UNKNOWN_AT_GENERATION &&
                isGenerationList(known)
                    ? known.map((field) =>
                          isGenerationRecord(field) &&
                          typeof field.name === "string" &&
                          typeof field.type === "string"
                              ? { name: field.name, type: field.type }
                              : undefined,
                      )
                    : undefined;
            if (!list || !fields || fields.some((field) => !field))
                return refuse(call.node, COMPUTE_UNIFORM_FIELDS_REFUSAL);
            state.prepared.set(
                list,
                computeUniformLayoutCpp(
                    fields.filter((field) => field !== undefined),
                ),
            );
            return undefined;
        }
        // Its target by the object's pinned type: a billboard system, a
        // Sprite2D layer, or a material of the family the reach knows
        // (`alphaToCoverageTarget`); the call spelled for it.
        case "setAlphaToCoverage": {
            const object = argument(call, 0);
            const held = object && pinnedHandleKind(object.type);
            const [material] = args;
            let target: Parameters<typeof alphaToCoverageCpp>[0];
            if (held === "billboard-system") {
                target = "billboard";
                reachFeature(state, "sprite:billboard", call.node);
            } else if (held === "text-renderable") {
                // A text renderable's pipeline is settled before the
                // first attachment and the engine's start.
                if (state.textAttached || state.started)
                    refuse(
                        call.node,
                        "Text pipeline/order changes require definite initialization before text attachment; live pipeline rebinding and list rebuilding are not represented.",
                    );
                target = "text";
                reachFeature(state, "text:data", call.node);
            } else if (held === "sprite-layer") {
                target = "sprite-layer";
                reachFeature(state, "sprite:2d", call.node);
            } else if (material?.kind === "material") {
                target = alphaToCoverageTarget(material.value, (message) =>
                    refuse(call.node, message),
                );
                if (material.value.shaderVariant)
                    state.sceneManifest.reachedShaderProgram(
                        material.value.shaderVariant,
                        call.node,
                    );
            } else if (
                object &&
                isPinnedType(state.checker.getNonNullableType(object.type), [
                    "ShaderMaterial",
                ])
            ) {
                target = "shader";
            } else if (
                object &&
                isPinnedType(state.checker.getNonNullableType(object.type), [
                    "PbrMaterialProps",
                    "StandardMaterialProps",
                ])
            ) {
                target = "record";
            } else
                return refuse(
                    call.node,
                    "setAlphaToCoverage's target is not a billboard system, a Sprite2D layer, a text renderable or a material the engine reach knows.",
                );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, target),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return alphaToCoverageCpp(
                            target,
                            engine,
                            at(0).cpp,
                            at(1).boolean?.() ??
                                at(1).fail(
                                    "the enabled flag is not a boolean here.",
                                ),
                        );
                    },
                    target === "billboard"
                        ? { features: ["sprite:billboard"] }
                        : target === "text"
                          ? { features: ["text:data"] }
                          : target === "sprite-layer"
                            ? { features: ["sprite:2d"] }
                            : undefined,
                ),
            );
            return undefined;
        }
        // A PBR layer (`PBR_LAYER_SETTERS`) on the scene-code PBR
        // material the reach knows: its options an object literal, its
        // switches known, what generation knows of the values recorded,
        // the rest spelled at run time; its texture bound first.
        case "setPbrClearCoat":
        case "setPbrIridescence":
        case "setPbrSheen":
        case "setPbrAnisotropy": {
            const setter = PBR_LAYER_SETTERS[name];
            if (args[0])
                state.materialLayers.set(
                    args[0],
                    new Set([
                        ...(state.materialLayers.get(args[0]) ?? []),
                        name,
                    ]),
                );
            const index = scenePbrMaterialOf(state, name, call, args);
            const options = argument(call, 1);
            const object = options && unview(options);
            if (object?.kind !== "object")
                return refuse(
                    options?.node ?? call.node,
                    `${name}'s options are an object literal here.`,
                );
            const names = pbrLayerOptionNames(setter);
            const fields = new Map(
                object.layout.fields.flatMap((field, at) => {
                    const value = object.fields[at];
                    if (!names.includes(field.name))
                        refuse(object.node, pbrLayerOptionRefusal(setter));
                    return value ? [[field.name, value] as const] : [];
                }),
            );
            const switched = new Set(
                (setter.switches ?? []).flatMap((each) => {
                    const value = fields.get(each.name);
                    const known = value ? generationValue(value) : false;
                    if (typeof known !== "boolean")
                        refuse(value?.node ?? object.node, each.refusal);
                    if (known) reachFeature(state, each.feature, call.node);
                    return known ? [each.name] : [];
                }),
            );
            const texture = setter.texture && fields.get(setter.texture.name);
            const textureCpp =
                texture &&
                storedTexture(
                    state,
                    texture,
                    "file",
                    `${name}'s texture is a texture loaded from a file here.`,
                );
            const flag = fields.get("isEnabled");
            const flagKnown = flag && generationValue(flag);
            const enabled = (spelled: () => string | undefined): string =>
                flag === undefined
                    ? "false"
                    : typeof flagKnown === "boolean"
                      ? String(flagKnown)
                      : (spelled() ??
                        refuse(
                            flag.node,
                            `${name}'s isEnabled is not a boolean here.`,
                        ));
            const layer = (field: (name: string) => SpelledField | undefined) =>
                pbrLayerArguments(
                    setter,
                    () => enabled(() => field("isEnabled")?.boolean?.()),
                    (option) => {
                        const value = fields.get(option);
                        const spec = setter.options.find(
                            (each) => each.name === option,
                        );
                        if (!value || !spec) return undefined;
                        const fail = (kind: string): never =>
                            refuse(
                                value.node,
                                `${name}'s ${option} is not ${kind} here.`,
                            );
                        const count = spec.lanes;
                        const lanes = count && knownLanes(value, count);
                        const number = generationValue(value);
                        const known =
                            lanes ??
                            (!count && typeof number === "number"
                                ? number
                                : undefined);
                        if (known === undefined && spec.staticRefusal)
                            refuse(value.node, spec.staticRefusal);
                        if (!count)
                            return {
                                known,
                                cpp: () =>
                                    typeof known === "number"
                                        ? floatLiteral(known)
                                        : `static_cast<float>(${
                                              field(option)?.number?.() ??
                                              fail("a number")
                                          })`,
                            };
                        return {
                            known,
                            cpp: () =>
                                `bbl::${count === 3 ? "Color3" : "Vec2"}{${(
                                    lanes?.map(floatLiteral) ??
                                    (
                                        field(option)?.lanes?.(count) ??
                                        fail(`${count} numbers`)
                                    ).map(
                                        (lane) => `static_cast<float>(${lane})`,
                                    )
                                ).join(", ")}}`,
                        };
                    },
                );
            const known = layer(() => undefined);
            setter.record(state.sceneManifest, index, {
                isEnabled: flagKnown === true,
                number: known.number,
                color: known.color,
                vec2: known.vec2,
                hasTexture: texture !== undefined,
                switched: (each) => switched.has(each),
            });
            const switchFeatures = (setter.switches ?? [])
                .filter((each) => switched.has(each.name))
                .map((each) => each.feature);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        flag === undefined
                            ? "absent"
                            : typeof flagKnown === "boolean"
                              ? flagKnown
                              : "runtime",
                        [...switched],
                        texture !== undefined,
                        setter.options.map((spec) => [
                            spec.name,
                            spec.lanes === 3
                                ? (known.color(spec.name) ?? null)
                                : spec.lanes === 2
                                  ? (known.vec2(spec.name) ?? null)
                                  : (known.number(spec.name) ?? null),
                        ]),
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const options = (option: string) =>
                            at(1).field?.(option);
                        const set = spellEngineOperation(reached, engine, [
                            at(0).cpp,
                            layer(options).arguments,
                        ]);
                        if (!setter.texture || !texture || !textureCpp)
                            return set;
                        const bound = options(setter.texture.name);
                        return `(${setter.texture.spell(
                            engine,
                            at(0).cpp,
                            textureCpp(
                                bound?.cpp ??
                                    refuse(
                                        texture.node,
                                        `${name}'s texture has no spelling here.`,
                                    ),
                            ),
                        )}, ${set})`;
                    },
                    switchFeatures.length > 0 || texture
                        ? {
                              ...(switchFeatures.length > 0
                                  ? { features: switchFeatures }
                                  : {}),
                              ...(texture ? { textureStorage: "file" } : {}),
                          }
                        : undefined,
                ),
            );
            return undefined;
        }
        // The emissive channels generation knows, on the scene-code PBR
        // material the reach knows.
        case "setPbrEmissive": {
            const target = args[0];
            if (
                (target?.kind !== "material" ||
                    target.value.scenePbrMaterialIndex === undefined) &&
                (state.facts.realm || state.features.has("loader:gltf"))
            ) {
                reachFeature(state, "material:pbr", call.node);
                return undefined;
            }
            const index = scenePbrMaterialOf(state, name, call, args);
            const color = argument(call, 1);
            state.sceneManifest.recordScenePbrEmissive(
                color && knownColor3(color),
                index,
            );
            return undefined;
        }
        // The shadow-only composition of the scene-code PBR material the
        // reach knows, its options generation knows, in run order before
        // registration; the call writes the material's record.
        case "setShadowOnly": {
            if (atRunTime || state.registered || state.started)
                return refuse(call.node, SHADOW_ONLY.order);
            const bag = argument(call, 1);
            const fields = bag
                ? (objectFields(bag) ??
                  refuse(
                      bag.node,
                      "setShadowOnly's options are reached as an object literal only.",
                  ))
                : new Map<string, IrExpression>();
            const number = (key: string): number => {
                const field = fields.get(key);
                const value = field && generationValue(field);
                if (!field) return 1;
                return typeof value === "number"
                    ? value
                    : refuse(
                          field.node,
                          `Shadow-only ${key} is a number generation knows.`,
                      );
            };
            closedFields(fields, SHADOW_ONLY.options, (key, value) =>
                refuse(
                    value.node,
                    `setShadowOnly's option '${key}' is not reached.`,
                ),
            );
            const colorField = fields.get("color");
            const shadowOnly = {
                color: colorField
                    ? (knownColor3(colorField) ??
                      refuse(
                          colorField.node,
                          "Shadow-only color is a colour generation knows.",
                      ))
                    : ([0, 0, 0] as const),
                opacity: number("opacity"),
                falloff: number("falloff"),
            };
            state.sceneManifest.recordScenePbrShadowOnly(
                scenePbrMaterialOf(state, name, call, args),
                shadowOnly,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        shadowOnly.color,
                        shadowOnly.opacity,
                        shadowOnly.falloff,
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return `[&](const auto& material) { ${SHADOW_ONLY.statements(engine, "material", shadowOnly)}; }(${at(0).cpp})`;
                    },
                ),
            );
            return undefined;
        }
        case "enablePbrLocalCubemap":
        case "createPbrLocalEnvironmentProbeSet":
        case "setPbrEnvironment":
        case "setPbrLocalEnvironment":
        case "setPbrLocalEnvironmentProbeSet":
        case "setPbrLocalEnvironmentProbeDebug":
        case "clearPbrLocalEnvironment":
            return localCubemapCall(state, name, call, args, atRunTime);
        // The lightmap extension's registration (`setPbrLightmap` reads it).
        case "enablePbrLightmap":
            state.pbrLightmapEnabled = true;
            return undefined;
        // A lightmap's composition input on the scene-code PBR material
        // the reach knows, or on each loaded material a `scene.meshes`
        // walk's name filter selects (`foldedLightmapMeshWalk`); its
        // level the run's.
        case "setPbrLightmap": {
            if (!state.pbrLightmapEnabled)
                return refuse(call.node, PBR_LIGHTMAP_REFUSALS.order);
            const [material, texture] = args;
            const textureArgument = argument(call, 1);
            if (
                !textureArgument ||
                texture?.kind !== "texture" ||
                texture.storage !== "file"
            )
                return refuse(
                    textureArgument?.node ?? call.node,
                    PBR_LIGHTMAP_REFUSALS.texture,
                );
            const facts = state.textureObjectFacts.get(texture);
            if (facts?.invertY === undefined || facts.uAng === null)
                return refuse(
                    textureArgument.node,
                    "A lightmap texture whose invertY or uAng generation does not know is not reached: both pick the extension's V-flip arm.",
                );
            const bag = argument(call, 2);
            const fields = bag
                ? (objectFields(bag) ??
                  refuse(bag.node, PBR_LIGHTMAP_REFUSALS.options))
                : new Map<string, IrExpression>();
            closedFields(
                fields,
                ["level", "coordIndex", "useAsShadowmap", "gamma"],
                (_key, value) =>
                    refuse(value.node, PBR_LIGHTMAP_REFUSALS.options),
            );
            const known = <T>(
                key: string,
                fallback: T,
                test: (value: unknown) => value is T,
            ): T => {
                const field = fields.get(key);
                if (!field) return fallback;
                const value = generationValue(field);
                return test(value)
                    ? value
                    : refuse(
                          field.node,
                          `A lightmap's ${key} is a value generation knows.`,
                      );
            };
            const coordIndex = known(
                "coordIndex",
                1,
                (value): value is number => typeof value === "number",
            );
            if (coordIndex !== 0 && coordIndex !== 1)
                return refuse(
                    fields.get("coordIndex")?.node ?? call.node,
                    PBR_LIGHTMAP_REFUSALS.coordIndex,
                );
            const isBoolean = (value: unknown): value is boolean =>
                typeof value === "boolean";
            const lightmap: ScenePbrLightmapManifest = {
                coordIndex,
                useAsShadowmap: known("useAsShadowmap", false, isBoolean),
                gamma: known("gamma", false, isBoolean),
                textureInvertY: facts.invertY,
                textureUAng: facts.uAng ?? 0,
            };
            // The material's record takes a copy of the texture.
            state.boundTextures.add(texture);
            if (
                material?.kind === "material" &&
                material.value.scenePbrMaterialIndex !== undefined
            )
                state.sceneManifest.recordScenePbrLightmap(
                    lightmap,
                    scenePbrMaterialOf(state, name, call, args),
                );
            else if (ts.isCallExpression(call.node))
                state.sceneManifest.recordAssetSceneLightmap(
                    foldedLightmapMeshWalk(
                        {
                            checker: state.checker,
                            resolveStaticExpression: unwrapExpression,
                            fail: refuse,
                            holdsScene: (identifier) =>
                                holdsScene(state, identifier),
                        },
                        call.node,
                    ),
                    lightmap,
                    call.node,
                );
            const spellTexture = storedTexture(
                state,
                textureArgument,
                "file",
                PBR_LIGHTMAP_REFUSALS.texture,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, "file"),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const level = at(2).field?.("level");
                        return spellEngineOperation(reached, engine, [
                            at(0).cpp,
                            spellTexture(at(1).cpp),
                            level
                                ? `static_cast<float>(${spelledNumber(level, "A lightmap's level")})`
                                : "1.0f",
                        ]);
                    },
                    { textureStorage: "file" },
                ),
            );
            return undefined;
        }
        // The unlit stamp, its tint a colour generation knows: on the
        // scene-code PBR material the reach knows, or on a loaded
        // material each mesh of a proven walk holds, its container's
        // fact (`walkedPbrContainer`), where the call runs for every
        // mesh (`runsForEveryRenderable`).
        case "setPbrUnlit": {
            const tint = argument(call, 1);
            const color = tint && knownColor3(tint);
            if (tint && !color)
                return refuse(tint.node, PBR_UNLIT_TINT_REFUSAL);
            const [material] = args;
            const walked =
                material?.kind === "material"
                    ? material.value.assetWholeMeshList
                    : undefined;
            const container =
                material?.kind === "material"
                    ? walkedPbrContainer(material.value)
                    : undefined;
            if (container) {
                if (
                    !walked ||
                    !ts.isCallExpression(call.node) ||
                    !runsForEveryRenderable(call.node, walked)
                )
                    return refuse(
                        call.node,
                        "setPbrUnlit on a loaded material stamps its container: a call each mesh of a proven walk in run order takes, directly in the walk's body, is reached; another is not.",
                    );
                state.assetRegistry.recordAssetSceneUnlit(
                    container,
                    color,
                    call.node,
                );
                return undefined;
            }
            state.sceneManifest.recordScenePbrUnlit(
                scenePbrMaterialOf(state, name, call, args),
            );
            return undefined;
        }
        // The alpha-test stamp, read when the scene first builds the
        // material: once in run order, ahead of registration.
        case "setPbrAlphaCutoff": {
            if (atRunTime || state.registered || state.started)
                return refuse(call.node, PBR_ALPHA_CUTOFF_ORDER_REFUSAL);
            const index = scenePbrMaterialOf(state, name, call, args);
            const value = argument(call, 1);
            const cutoff = value && generationValue(value);
            if (!value || typeof cutoff !== "number")
                return refuse(
                    value?.node ?? call.node,
                    "setPbrAlphaCutoff's cutoff is a number generation knows here.",
                );
            recordPbrAlphaCutoff(
                state.sceneManifest,
                index,
                cutoff,
                (message, at) =>
                    refuse(at === "cutoff" ? value.node : call.node, message),
            );
            return undefined;
        }
        // Its options object literals (`PBR_SUBSURFACE`), every value
        // known at generation, the thickness texture a file one.
        case "setPbrSubsurface": {
            const index = scenePbrMaterialOf(state, name, call, args);
            const fieldsOf = (
                value: IrExpression,
                names: readonly string[],
                refusal: string,
            ): ReadonlyMap<string, IrExpression> => {
                const object = unview(value);
                if (object.kind !== "object")
                    return refuse(value.node, refusal);
                return new Map(
                    object.layout.fields.flatMap((field, at) => {
                        const each = object.fields[at];
                        if (!names.includes(field.name))
                            refuse(object.node, refusal);
                        return each ? [[field.name, each] as const] : [];
                    }),
                );
            };
            const options = argument(call, 1);
            if (!options) return refuse(call.node, PBR_SUBSURFACE.refusal);
            const top = fieldsOf(
                options,
                Object.keys(PBR_SUBSURFACE.groups),
                PBR_SUBSURFACE.refusal,
            );
            const groups = new Map(
                Object.entries(PBR_SUBSURFACE.groups).flatMap(
                    ([group, { names, refusal }]) => {
                        const value = top.get(group);
                        return value
                            ? [
                                  [
                                      group,
                                      fieldsOf(value, names, refusal),
                                  ] as const,
                              ]
                            : [];
                    },
                ),
            );
            if (!groups.has("translucency"))
                return refuse(
                    options.node,
                    PBR_SUBSURFACE.translucencyRequired,
                );
            const property = (field: PbrSubsurfaceField) =>
                groups.get(field.group)?.get(field.name);
            const texture = groups.get("thickness")?.get("texture");
            const resolve = {
                number: (field: PbrSubsurfaceField) => {
                    const option = property(field);
                    if (!option) return undefined;
                    const value = generationValue(option);
                    return typeof value === "number" && Number.isFinite(value)
                        ? { value, cpp: floatLiteral(value) }
                        : refuse(
                              option.node,
                              staticMaterialValueRefusal(field.label),
                          );
                },
                color: (field: PbrSubsurfaceField) => {
                    const option = property(field);
                    if (!option) return undefined;
                    const value = knownColor3(option);
                    return value && value.every((lane) => Number.isFinite(lane))
                        ? {
                              value,
                              cpp: `bbl::Color3{${value.map(floatLiteral).join(", ")}}`,
                          }
                        : refuse(
                              option.node,
                              staticMaterialValueRefusal(field.label, true),
                          );
                },
            };
            // The values refuse first, then the thickness map.
            const subsurface = pbrSubsurfaceCall(
                resolve,
                texture !== undefined,
            );
            const textureCpp =
                texture &&
                storedTexture(
                    state,
                    texture,
                    "file",
                    PBR_SUBSURFACE.textureRefusal,
                );
            state.sceneManifest.recordScenePbrSubsurface(
                subsurface.manifest,
                index,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, index, { ...subsurface.manifest }),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const thickness = at(1)
                            .field?.("thickness")
                            ?.field?.("texture");
                        return subsurface.spell(
                            engine,
                            at(0).cpp,
                            textureCpp &&
                                textureCpp(
                                    thickness?.cpp ??
                                        refuse(
                                            call.node,
                                            `${name}'s thickness texture has no spelling here.`,
                                        ),
                                ),
                        );
                    },
                    texture ? { textureStorage: "file" } : undefined,
                ),
            );
            return undefined;
        }
        // Its options an object literal (`PBR_METALLIC_REFLECTANCE`): an
        // option undefined on this path is not passed; each map a file
        // texture, the switch a boolean generation knows, the colour
        // known, or spelled at run time beside a map.
        case "setPbrMetallicReflectance": {
            const index = scenePbrMaterialOf(state, name, call, args);
            const options = argument(call, 1);
            const fields =
                (options && objectFields(options)) ??
                refuse(
                    options?.node ?? call.node,
                    PBR_METALLIC_REFLECTANCE.refusal,
                );
            for (const [option, value] of fields)
                if (
                    !(
                        PBR_METALLIC_REFLECTANCE.options as readonly string[]
                    ).includes(option)
                )
                    refuse(value.node, PBR_METALLIC_REFLECTANCE.refusal);
            const passed = (option: string): IrExpression | undefined => {
                const value = fields.get(option);
                return value && generationValue(value) !== undefined
                    ? value
                    : undefined;
            };
            const map = (option: string) => {
                const value = passed(option);
                return (
                    value &&
                    storedTexture(
                        state,
                        value,
                        "file",
                        PBR_METALLIC_REFLECTANCE.textureRefusal,
                    )
                );
            };
            const texture = map("texture");
            const reflectanceTexture = map("reflectanceTexture");
            const useOnly = passed("useOnlyMetallicFromTexture");
            const useOnlyKnown = useOnly && generationValue(useOnly);
            if (useOnly && typeof useOnlyKnown !== "boolean")
                refuse(useOnly.node, PBR_METALLIC_REFLECTANCE.useOnlyRefusal);
            const colorValue = passed("color");
            const colorObject = colorValue && unview(colorValue);
            if (
                colorValue &&
                (colorObject?.kind !== "array" ||
                    colorObject.elements.length !== 3 ||
                    colorObject.elements.some((element) => element.spread))
            )
                refuse(colorValue.node, PBR_METALLIC_REFLECTANCE.colorRefusal);
            const color = colorValue && knownColor3(colorValue);
            const knownColor =
                color && color.every((lane) => Number.isFinite(lane))
                    ? color
                    : undefined;
            if (colorValue && !knownColor && !texture && !reflectanceTexture)
                refuse(
                    colorValue.node,
                    PBR_METALLIC_REFLECTANCE.colorOnlyRefusal,
                );
            // One spelling for the call: a second path deciding another
            // is not reached.
            if (state.preparedCalls.has(call))
                refuse(
                    call.node,
                    "setPbrMetallicReflectance reached on several paths is not reached yet.",
                );
            state.sceneManifest.recordScenePbrMetallicReflectance(
                {
                    hasColor: colorValue !== undefined,
                    ...(knownColor ? { color: knownColor } : {}),
                    hasMetallicTexture: texture !== undefined,
                    hasReflectanceTexture: reflectanceTexture !== undefined,
                    ...(useOnly
                        ? {
                              useOnlyMetallicFromTexture: useOnlyKnown === true,
                          }
                        : {}),
                },
                index,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        colorValue !== undefined,
                        knownColor ?? null,
                        texture !== undefined,
                        reflectanceTexture !== undefined,
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const field = (option: string) =>
                            at(1).field?.(option) ??
                            refuse(
                                call.node,
                                `${name}'s ${option} has no spelling here.`,
                            );
                        const textureCpp = (
                            option: string,
                            stored: ((cpp: string) => string) | undefined,
                        ): string | undefined => {
                            if (!stored) return undefined;
                            const spelled = field(option);
                            return stored(
                                spelled.optionalHandle?.("texture") ??
                                    spelled.cpp,
                            );
                        };
                        const colorCpp = !colorValue
                            ? undefined
                            : knownColor
                              ? `bbl::Color3{${knownColor.map(floatLiteral).join(", ")}}`
                              : `bbl::Color3{${runtimeColor3Lanes(
                                    field("color"),
                                    () =>
                                        refuse(
                                            colorValue.node,
                                            PBR_METALLIC_REFLECTANCE.colorRefusal,
                                        ),
                                ).join(", ")}}`;
                        return PBR_METALLIC_REFLECTANCE.spell(
                            engine,
                            at(0).cpp,
                            colorCpp,
                            textureCpp("texture", texture),
                            textureCpp(
                                "reflectanceTexture",
                                reflectanceTexture,
                            ),
                        );
                    },
                    texture || reflectanceTexture
                        ? { textureStorage: "file" }
                        : undefined,
                ),
            );
            return undefined;
        }
        // The arrays the material holds, stored again first
        // (`materialArrayRestores`).
        case "markMaterialUboDirty":
            if (materialArraysMayChange(state))
                state.uboRestores.set(
                    call,
                    state.walk.materialArrayRestores(call, args[0]),
                );
            return undefined;
        // Before the engine's start, nothing (the start builds from the
        // final records); its operands run no
        // code, its options are booleans generation knows. After it,
        // or where it may run after it, the material's rows rebuilt
        // (`RUNTIME_REBUILD_MATERIAL`), its completion a promise or
        // undefined.
        case "rebuildMaterial": {
            const options = argument(call, 2);
            const known = options ? generationValue(options) : {};
            if (
                !isGenerationRecord(known) ||
                Object.entries(known).some(
                    ([name, value]) =>
                        !(
                            REBUILD_MATERIAL_OPTIONS as readonly string[]
                        ).includes(name) || typeof value !== "boolean",
                )
            )
                return refuse(
                    options?.node ?? call.node,
                    REBUILD_MATERIAL_OPTIONS_REFUSAL,
                );
            if ((atRunTime && !runsInPlace(state, call)) || state.started) {
                if (known.rebuildFrameGraph === true)
                    return refuse(
                        call.node,
                        RUNTIME_REBUILD_MATERIAL.frameGraphRefusal,
                    );
                if (
                    state.sceneRegistrations.length === 0 &&
                    !state.registered &&
                    !state.facts.realm
                )
                    return refuse(
                        call.node,
                        RUNTIME_REBUILD_MATERIAL.unregisteredRefusal,
                    );
                reachFeature(
                    state,
                    RUNTIME_REBUILD_MATERIAL.feature,
                    call.node,
                );
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            "runtime",
                            known.rebuildViews !== false,
                        ),
                        (engine, operands) => {
                            const at = spelledOperand(
                                call,
                                "rebuildMaterial",
                                operands,
                            );
                            const completion = RUNTIME_REBUILD_MATERIAL.cpp(
                                engine,
                                at(0).cpp,
                                at(1).cpp,
                                known.rebuildViews !== false,
                            );
                            return `[&]() -> bbl::ir::Value { auto completion = ${completion}; return completion.has_value() ? bbl::ir::promise_void(completion.value()) : bbl::ir::Value(); }()`;
                        },
                        { features: [RUNTIME_REBUILD_MATERIAL.feature] },
                    ),
                );
                return undefined;
            }
            const reads = definesAccessors(state.program);
            if (
                call.kind !== "call" ||
                call.arguments.some((each) => hasEffects(each.value, reads))
            )
                return refuse(
                    call.node,
                    "A rebuildMaterial before startEngine whose operands run code is not reached yet.",
                );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, "noop"),
                    () => "bbl::ir::Value()",
                ),
            );
            return undefined;
        }
        // An ArcRotate camera's limits, each a number; a limit typed
        // optional is not spelled.
        case "setCameraLimits": {
            const [camera] = args;
            if (
                camera?.kind === "camera" &&
                camera.factory === "createFreeCamera"
            )
                refuse(
                    call.node,
                    "setCameraLimits requires an ArcRotateCamera.",
                );
            const limits = argument(call, 1);
            const fields = limits && unview(limits);
            if (fields?.kind === "object")
                for (const field of fields.fields)
                    if (
                        generationValue(field) !== undefined &&
                        !holdsOnly(field.type, ["number"])
                    )
                        refuse(
                            field.node,
                            "A camera limit is reached as a number only.",
                        );
            return undefined;
        }
        // A clustered light container, its lights and its addition to a
        // scene, in run order (`CLUSTERED_LIGHTS`).
        case "createClusteredLightContainer":
            return {
                kind: "clustered-light-container",
                state: { hasSpots: false, frozen: false },
            };
        case "createClusteredPointLight":
        case "createClusteredSpotLight":
        case "addClusteredLightContainer": {
            const container =
                name === "addClusteredLightContainer" ? args[1] : args[0];
            if (container?.kind !== "clustered-light-container") {
                if (state.facts.realm) {
                    if (name === "addClusteredLightContainer")
                        state.sceneManifest.reachClusteredContainer(
                            { hasSpots: true, frozen: true },
                            call.node,
                        );
                    return undefined;
                }
                return refuse(
                    call.node,
                    "A clustered light container must be a `createClusteredLightContainer` value.",
                );
            }
            if (name !== "addClusteredLightContainer") {
                if (container.state.frozen && !state.facts.realm)
                    return refuse(call.node, CLUSTERED_LIGHTS.frozenRefusal);
                if (name === "createClusteredSpotLight")
                    container.state.hasSpots = true;
                return undefined;
            }
            if (atRunTime && !state.facts.realm)
                refuse(
                    call.node,
                    "addClusteredLightContainer out of run order is not reached yet: it bakes the layout the lights created before it decide.",
                );
            if (container.state.frozen && !state.facts.realm)
                return refuse(call.node, CLUSTERED_LIGHTS.secondSceneRefusal);
            container.state.frozen = true;
            state.sceneManifest.reachClusteredContainer(
                container.state,
                call.node,
            );
            return undefined;
        }
        case "createPbrMaterial": {
            const { options, runTime, plugins } = pbrMaterialValues(
                state,
                argument(call, 0),
            );
            const decided = decidePbrMaterialOptions(
                state.sceneManifest,
                options,
            );
            const material: Value = {
                kind: "material",
                cpp: "",
                scenePbrMaterialIndex: decided.scenePbrMaterialIndex,
            };
            const attach =
                plugins && pbrMaterialPlugins(state, call, plugins, material);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        decided.scenePbrMaterialIndex,
                        runTime.bindings.map((binding) => binding.field),
                        Object.keys(runTime.textures),
                        plugins?.held ?? null,
                    ),
                    (engine, operands) =>
                        createdPbrMaterialCpp(
                            engine,
                            decided,
                            runTime,
                            operands[0],
                            (struct) =>
                                spellEngineOperation(reached, engine, [struct]),
                            attach,
                        ),
                ),
            );
            return { kind: "material", value: material };
        }
        // A shadow generator of its factory's row, on its light: the
        // options a generated artifact or the record's flag takes are
        // generation's, the rest spelled at run time.
        case "createPcfSpotlightShadowGenerator":
        case "createPcfDirectionalShadowGenerator":
        case "createCsmDirectionalShadowGenerator":
        case "createEsmDirectionalShadowGenerator": {
            const spec = SHADOW_GENERATOR_FACTORIES[name];
            const light = args[1];
            if (!spec || light?.kind !== "light")
                return refuse(
                    call.node,
                    `${name} takes a light the engine reach knows.`,
                );
            if (light.value.lightKind !== spec.lightKind)
                refuse(
                    call.node,
                    `${spec.article} takes a ${spec.lightKind} light, received a ${light.value.lightKind ?? "unknown"} light.`,
                );
            const options = shadowGeneratorOptions(spec, argument(call, 2));
            // The row the generator's recorded resources sit at.
            const esmIndex =
                spec.kind === "esm-directional"
                    ? `${state.sceneManifest.esmGeneratorOrdinal()}u`
                    : undefined;
            const { lightIdentity } = light.value;
            const index = state.sceneManifest.recordShadowGenerator({
                kind: spec.kind,
                // A generator made before its light joins a scene is
                // patched to the light's slot when it does.
                lightIndex: lightIdentity?.sceneLightIndex ?? -1,
                ...(lightIdentity ? { lightIdentity } : {}),
                ...(spec.kind === "esm-directional"
                    ? { esm: options.sizes }
                    : {}),
                site: call.node,
            });
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        index,
                        esmIndex ?? null,
                        shadowOptionsKey(options),
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return shadowGeneratorCpp(
                            spec,
                            options,
                            operands[2],
                            esmIndex,
                            `shadow_options_${index}`,
                            (struct) =>
                                spellEngineOperation(reached, engine, [
                                    "",
                                    at(1).cpp,
                                    struct,
                                ]),
                            (message) => refuse(call.node, message),
                        );
                    },
                ),
            );
            return { kind: "shadow-generator", index };
        }
        // The casters of a generator the reach knows, or of one the run
        // selects (`recordShadowTaskCasters`): an array literal's
        // meshes, or a list the run builds.
        case "setShadowTaskCasterMeshes": {
            const [generator, list] = args;
            const generatorArgument = argument(call, 0);
            const casters = argument(call, 1);
            if (!generatorArgument || !casters)
                return refuse(
                    call.node,
                    "setShadowTaskCasterMeshes takes its generator and its casters.",
                );
            if (
                generator?.kind !== "shadow-generator" &&
                pinnedHandleKind(generatorArgument.type) !== "shadow-generator"
            )
                refuse(
                    generatorArgument.node,
                    "A shadow generator the engine reach does not know.",
                );
            const literal = unview(casters);
            if (literal.kind === "array")
                for (const element of literal.elements)
                    if (
                        !element.spread &&
                        engineHandleKind(element.value.type) !== "mesh"
                    )
                        refuse(
                            element.value.node,
                            "A shadow generator's caster is a mesh here.",
                        );
            recordShadowTaskCasters(
                state.sceneManifest,
                generator?.kind === "shadow-generator"
                    ? generator.index
                    : undefined,
                literal.kind === "array" && list?.kind === "tuple"
                    ? list.values.map((each) =>
                          each?.kind === "mesh"
                              ? each.sceneMeshIndex
                              : undefined,
                      )
                    : undefined,
            );
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name), (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const meshes = at(1);
                    return spellEngineOperation(reached, engine, [
                        at(0).cpp,
                        meshes.elements
                            ? `std::vector<bbl::MeshHandle>{${meshes
                                  .elements()
                                  .map((mesh) => mesh.cpp)
                                  .join(", ")}}`
                            : `std::function<std::vector<bbl::MeshHandle>()>([casters_list = (${meshes.cpp})]() { return bbl::ir::engine_handles<bbl::MeshHandle>(casters_list, "a mesh"); })`,
                    ]);
                }),
            );
            return undefined;
        }
        case "createEffectWrapper": {
            const options = argument(call, 1);
            if (!options)
                return refuse(
                    call.node,
                    "createEffectWrapper takes its descriptor.",
                );
            const index = state.sceneManifest.recordEffect(
                effectWrapperDescriptor(options, state.checker),
            );
            state.prepared.set(options, `${index}u`);
            return undefined;
        }
        // One uniform binding over its fragment (`uniformEffectManifest`).
        case "createUniformEffectWrapper": {
            const options = argument(call, 1);
            const known = options && generationValue(options);
            if (
                !options ||
                !isGenerationRecord(known) ||
                Object.keys(known).some(
                    (key) =>
                        !(UNIFORM_EFFECT.options as readonly string[]).includes(
                            key,
                        ),
                )
            )
                return refuse(
                    options?.node ?? call.node,
                    UNIFORM_EFFECT.optionsRefusal,
                );
            const { name: effectName, fragmentWGSL, uniformByteLength } = known;
            if (
                typeof fragmentWGSL !== "string" ||
                typeof uniformByteLength !== "number" ||
                (effectName !== undefined && typeof effectName !== "string")
            )
                return refuse(options.node, UNIFORM_EFFECT.required);
            const index = state.sceneManifest.recordEffect(
                uniformEffectManifest(
                    effectName,
                    fragmentWGSL,
                    uniformByteLength,
                    (_option, message) => refuse(options.node, message),
                ),
            );
            state.prepared.set(options, `${index}u`);
            return undefined;
        }
        // The pool's sampler: its descriptor generation knows, each
        // member a GPUSamplerDescriptor's.
        case "getOrCreateSampler": {
            const descriptor = argument(call, 1);
            if (!descriptor) return undefined;
            const known = generationValue(descriptor);
            if (!isGenerationRecord(known))
                return refuse(
                    descriptor.node,
                    SAMPLER_DESCRIPTOR_REFUSAL.unknown,
                );
            const given = new Map<string, string | number>();
            for (const [member, value] of Object.entries(known)) {
                if (value === undefined) continue;
                const kind = gpuSamplerDescriptorMembers.get(member)?.kind;
                if (!kind)
                    return refuse(
                        descriptor.node,
                        SAMPLER_DESCRIPTOR_REFUSAL.member(member),
                    );
                if (typeof value !== kind)
                    return refuse(
                        descriptor.node,
                        SAMPLER_DESCRIPTOR_REFUSAL.kind(member, kind),
                    );
                if (typeof value === "string" || typeof value === "number")
                    given.set(member, value);
            }
            state.prepared.set(descriptor, pooledSamplerStateCpp(given));
            return undefined;
        }
        case "createEffectRenderer": {
            const options = argument(call, 2);
            if (options)
                state.prepared.set(options, effectRendererOptions(options));
            return undefined;
        }
        case "createShaderMaterial": {
            const options = argument(call, 0);
            if (!options)
                return refuse(
                    call.node,
                    "createShaderMaterial takes its options.",
                );
            const slot = state.sceneManifest.recordSceneMaterialSlot();
            const {
                name: variant,
                id,
                transmissive,
                runtimeDefaults,
            } = sceneShaderMaterial(
                state.sceneManifest,
                options,
                state.accessorReads,
                state.checker,
                call,
            );
            const creation = (engine: string): string =>
                sceneMaterialCreationCpp(
                    engine,
                    slot,
                    shaderMaterialCreationCpp(engine, `${id}u`, transmissive),
                    atRunTime,
                );
            if (runtimeDefaults.length === 0)
                state.prepared.set(
                    options,
                    preparedSpelling(
                        sceneMaterialPreparedKey(
                            name,
                            slot,
                            atRunTime,
                            id,
                            transmissive,
                        ),
                        creation,
                    ),
                );
            // A default only the run knows is written once the material
            // is made, as the pin's creation stores it.
            else
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        sceneMaterialPreparedKey(
                            name,
                            slot,
                            atRunTime,
                            id,
                            transmissive,
                            runtimeDefaults.map((u) => [
                                u.index,
                                u.spreadIndex ?? -1,
                                u.name,
                                u.lifted,
                                u.components,
                            ]),
                        ),
                        (engine, operands) => {
                            const uniforms = spelledOperand(
                                call,
                                name,
                                operands,
                            )(0).field?.("uniforms");
                            const entries = uniforms?.elements?.();
                            const spreadBindings = new Map<number, string>();
                            const spreadDecls: string[] = [];
                            const writes = runtimeDefaults.map((uniform) => {
                                if (uniform.spreadIndex !== undefined) {
                                    let spreadVar = spreadBindings.get(
                                        uniform.index,
                                    );
                                    if (!spreadVar) {
                                        const spread = uniforms?.elementAt?.(
                                            uniform.index,
                                        );
                                        if (!spread?.boxed)
                                            refuse(
                                                options.node,
                                                `Shader uniform default '${uniform.name}' is not spelled here.`,
                                            );
                                        spreadVar = `spread_${uniform.index}`;
                                        spreadBindings.set(
                                            uniform.index,
                                            spreadVar,
                                        );
                                        spreadDecls.push(
                                            `const auto ${spreadVar} = ${spread.boxed()};`,
                                        );
                                    }
                                    const defExpr = `bbl::ir::get(bbl::ir::element(${spreadVar}, ${uniform.spreadIndex}.0), "defaultValue")`;
                                    const valueCpp =
                                        uniform.components === 1
                                            ? `bbl::ir::to_number(${defExpr})`
                                            : `bbl::ir::tuple_numbers(${defExpr}, ${uniform.components})`;
                                    return `${shaderUniformByNameCpp(
                                        engine,
                                        "material",
                                        stringLiteral(uniform.name),
                                        valueCpp,
                                    )};`;
                                }
                                const entry =
                                    uniforms?.elementAt?.(uniform.index) ??
                                    entries?.[uniform.index];
                                const value =
                                    (uniform.lifted
                                        ? entry
                                        : entry?.field?.("defaultValue")) ??
                                    refuse(
                                        options.node,
                                        `Shader uniform default '${uniform.name}' is not spelled here.`,
                                    );
                                return `${shaderUniformByNameCpp(
                                    engine,
                                    "material",
                                    stringLiteral(uniform.name),
                                    runtimeUniformValueCpp(
                                        value,
                                        uniform.components,
                                    ),
                                )};`;
                            });
                            return `[&]() { const auto material = ${creation(engine)}; ${[...spreadDecls, ...writes].join(" ")} return material; }()`;
                        },
                    ),
                );
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    ...shaderVariantFacts([variant]),
                    ...(atRunTime ? {} : { sceneMaterialSlot: slot }),
                },
            };
        }
        // A material's shadow caster: its composition recorded.
        case "setShadowCasterMaterial": {
            const [material, caster] = args;
            if (material?.kind !== "material" || caster?.kind !== "material") {
                if (state.facts.realm) {
                    state.sceneManifest.recordUnknownSceneMaterialAssignment(
                        undefined,
                    );
                    return undefined;
                }
                return refuse(
                    call.node,
                    "setShadowCasterMaterial takes materials the engine reach knows.",
                );
            }
            recordShadowCasterMaterial(
                state.sceneManifest,
                material.value,
                caster.value,
            );
            return undefined;
        }
        case "createNodeMaterialBlockLoader": {
            const selection = argument(call, 0);
            const blocks = selection && unview(selection);
            if (blocks?.kind !== "array")
                return refuse(
                    selection?.node ?? call.node,
                    "A node block loader requires one selection array.",
                );
            const names = blocks.elements.map((element) => {
                const name =
                    !element.spread && engineConstantName(element.value);
                return name
                    ? name
                    : refuse(
                          element.value.node,
                          "A node block selection must name an exported block descriptor.",
                      );
            });
            return {
                kind: "node-block-loader",
                blockEmitters: selectedBlockEmitters(names, (message) =>
                    refuse(call.node, message),
                ),
            };
        }
        case "parseNodeMaterialFromSnippet": {
            state.sceneManifest.recordSceneMaterialSlot();
            if (generationValue(argument(call, 1) ?? call) !== "")
                refuse(
                    call.node,
                    "A node material snippet id fetches the graph from the snippet server at load; pass the graph through 'json' instead.",
                );
            const material = nodeMaterialDocument(
                state,
                argument(call, 2),
                call.node,
            );
            const index = registerNodeMaterial(state.sceneManifest, material);
            // The textures travel under the names the call keyed them
            // by, the join the pin performs.
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, index, material.textureNames),
                    (engine, [owner, , options]) =>
                        spellEngineOperation(reached, engine, [
                            owner?.cpp ??
                                refuse(call.node, `${name} takes its engine.`),
                            undefined,
                            nodeMaterialCreation(
                                index,
                                material.textureNames
                                    .map(
                                        (texture) =>
                                            `bbl::node_material_texture(${stringLiteral(texture)}, ${
                                                (() => {
                                                    const textures =
                                                        options?.field?.(
                                                            "textures",
                                                        );
                                                    return (
                                                        textures?.field?.(
                                                            texture,
                                                        ) ??
                                                        textures?.entry?.(
                                                            texture,
                                                        )
                                                    );
                                                })()?.cpp ??
                                                refuse(
                                                    call.node,
                                                    `${name}'s texture '${texture}' is not spelled.`,
                                                )
                                            })`,
                                    )
                                    .join(", "),
                            ),
                        ]),
                ),
            );
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    nodeMaterialIndex: index,
                },
            };
        }
        // Generation installs the hooks before it composes; the call,
        // unconditional ahead of registration, is erased.
        case "enableBentNormals":
            if (atRunTime || state.registered || state.started)
                return refuse(call.node, BENT_NORMALS_ORDER_REFUSAL);
            state.generated.add(call);
            return undefined;
        // A PBR material composes its parallax extension from what it
        // holds when drawn: a state write of the material the reach
        // knows, else of every asset's.
        case "setPbrParallaxOcclusion":
            state.sceneManifest.recordPbrStateWrite(
                args[0]?.kind === "material" ? args[0].value : {},
                { parallaxOcclusion: true },
            );
            return undefined;
        // Nothing natively outside an application realm, where the call
        // is erased; in one, the resize its realm engine installed
        // (`resizeEngineCpp`).
        case "resizeEngine":
        case "resizeSurface":
            if (!state.facts.realm) {
                if (resizeEngineCpp("", false) === "")
                    state.generated.add(call);
                return undefined;
            }
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name, "realm"), (_engine, operands) =>
                    resizeEngineCpp(
                        spelledOperand(call, name, operands)(0).cpp,
                        true,
                    ),
                ),
            );
            return undefined;
        // A Standard lightmap, bound ahead of registration: a texture the
        // reach knows loaded from a file, or null; out of run order, only
        // where it runs in place (a loop run order reaches).
        case "setStandardLightmapTexture": {
            if (
                (atRunTime && !runsInPlace(state, call)) ||
                state.registered ||
                state.started
            )
                return refuse(call.node, STANDARD_LIGHTMAP_REFUSALS.order);
            const texture = argument(call, 1);
            const cleared = texture && generationValue(texture) === null;
            const spell =
                texture && !cleared
                    ? storedTexture(
                          state,
                          texture,
                          "file",
                          STANDARD_LIGHTMAP_REFUSALS.texture,
                      )
                    : undefined;
            if (!texture)
                return refuse(call.node, STANDARD_LIGHTMAP_REFUSALS.texture);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, cleared ? "clear" : "file"),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return spellEngineOperation(reached, engine, [
                            at(0).cpp,
                            spell ? spell(at(1).cpp) : "bbl::FileTexture{}",
                        ]);
                    },
                    cleared ? undefined : { textureStorage: "file" },
                ),
            );
            return undefined;
        }
        case "createEffectRenderTask":
        case "createUniformEffectRenderTask": {
            reachFeature(
                state,
                effectTaskRendererFeature(argument(call, 2) !== undefined),
                call.node,
            );
            const options = argument(call, 0);
            retainedClearColor(
                options && objectField(options, "clearColor"),
                false,
                "An effect render task's clear colour generation does not know is not reached yet.",
            );
            return { kind: "effect-task" };
        }
        // A plane emission reads at run time could be null, which the
        // pin derives and a number conversion would not; an omitted
        // half height takes the pin's default, never NaN.
        case "enableOrthographicCamera": {
            const bounds = argument(call, 1);
            if (!bounds) return undefined;
            if (unview(bounds).kind !== "object")
                return refuse(
                    bounds.node,
                    "enableOrthographicCamera's bounds are an object literal here.",
                );
            for (const plane of ORTHOGRAPHIC_PLANES) {
                const value = objectField(bounds, plane);
                const known = value && generationValue(value);
                if (value && known !== null && typeof known !== "number")
                    refuse(
                        value.node,
                        "An orthographic plane generation does not know as a number or null is not reached yet.",
                    );
            }
            const halfHeight = objectField(bounds, "halfHeight");
            if (
                halfHeight &&
                typeof generationValue(halfHeight) !== "number" &&
                valueKindOf(halfHeight.type) !== "number"
            )
                refuse(
                    halfHeight.node,
                    "An orthographic half height that may be undefined is not reached yet.",
                );
            return undefined;
        }
        // Its decoded tables, packaged here; the call spelled over them.
        case "enableRectAreaLights": {
            const tables = rectAreaLtcTables((source) =>
                assetPathCpp(
                    state.assetRegistry.registerAsset(source, "texture").output,
                ),
            );
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name, tables), (_engine, [scene]) =>
                    rectAreaLightingCpp(
                        scene?.cpp ??
                            refuse(
                                call.node,
                                "enableRectAreaLights takes its scene.",
                            ),
                        tables,
                    ),
                ),
            );
            return undefined;
        }
        // A KTX2 image of an object URL, loaded in the window
        // application: the chain generation transcoded from the same
        // bytes in a packaged file (`demandContentImages`).
        case "loadKtx2Texture2D": {
            if (!objectUrlArgument(argument(call, 1)) && !state.facts.realm)
                return refuse(
                    call.node,
                    "loadKtx2Texture2D of a URL other than an object URL is not reached yet.",
                );
            state.assetRegistry.demandContentImages();
            state.heldResults.set(call, "value");
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, argument(call, 2) !== undefined),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const srgb = argument(call, 2)
                            ? (at(2).boolean?.() ??
                              refuse(
                                  call.node,
                                  "loadKtx2Texture2D's srgb is a boolean here.",
                              ))
                            : "false";
                        return realmTextureLoadCpp(
                            `bbl::pal::load_realm_ktx2_texture(${engine}, bbl::js::object_url_ktx2_path(bbl::pal::window_document_engine(), ${objectUrlHandleCpp(call, at(1))}), ${srgb})`,
                        );
                    },
                ),
            );
            return undefined;
        }
        case "cloneTexture2D": {
            const base = args[0]?.kind === "texture" ? args[0] : undefined;
            const transform = argument(call, 1);
            const fields = transform ? objectFields(transform) : undefined;
            if (!fields)
                return refuse(
                    call.node,
                    "cloneTexture2D takes a transform object literal here.",
                );
            const fieldNames = [
                "uScale",
                "vScale",
                "uOffset",
                "vOffset",
                "uAng",
                "invertY",
            ] as const;
            for (const key of fields.keys()) {
                if (!(fieldNames as readonly string[]).includes(key))
                    return refuse(
                        call.node,
                        `cloneTexture2D's transform option '${key}' is not supported yet.`,
                    );
            }
            const present = fieldNames.filter((key) => fields.has(key));
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, ...present),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const opt = (key: string): string => {
                            const field = at(1).field?.(key);
                            if (!field) return "std::nullopt";
                            if (key === "invertY")
                                return (
                                    field.boolean?.() ??
                                    refuse(
                                        call.node,
                                        "cloneTexture2D's invertY must be a boolean.",
                                    )
                                );
                            return (
                                field.number?.() ??
                                refuse(
                                    call.node,
                                    `cloneTexture2D's ${key} must be a number.`,
                                )
                            );
                        };
                        return spellEngineOperation(reached, engine, [
                            at(0).cpp,
                            `${opt("uScale")}, ${opt("vScale")}, ${opt("uOffset")}, ${opt("vOffset")}, ${opt("uAng")}, ${opt("invertY")}`,
                        ]);
                    },
                    base?.storage
                        ? { textureStorage: base.storage }
                        : undefined,
                ),
            );
            return base
                ? {
                      kind: "texture",
                      storage: base.storage,
                  }
                : undefined;
        }
        case "loadTexture2D": {
            // An object URL's image is the bytes the URL holds, loaded
            // in the window application; its options' srgb the run may
            // decide.
            if (objectUrlArgument(argument(call, 1))) {
                const { settings, srgb } = runTimeTexture2DSettings(
                    argument(call, 2),
                    call.node,
                );
                reachFeature(state, "image:packaged-bytes", call.node);
                state.heldResults.set(call, "value");
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            "object-url",
                            { ...settings },
                            srgb !== undefined,
                        ),
                        (engine, operands) => {
                            const at = spelledOperand(call, name, operands);
                            const srgbCpp = srgb
                                ? (at(2).field?.("srgb")?.boolean?.() ??
                                  refuse(
                                      srgb.node,
                                      "loadTexture2D's srgb is a boolean here.",
                                  ))
                                : undefined;
                            return realmTextureLoadCpp(
                                `bbl::pal::load_realm_file_texture(${engine}, ${texture2DLoadSpelling(
                                    `bbl::js::object_url_image(bbl::pal::window_document_engine(), ${objectUrlHandleCpp(call, at(1))})`,
                                    settings,
                                    srgbCpp,
                                )})`,
                            );
                        },
                        {
                            features: ["image:packaged-bytes"],
                            textureStorage: "file",
                        },
                    ),
                );
                return undefined;
            }
            // A URL the run selects among packaged files (`selectedUrls`),
            // each packaged: the load the same on every path, over the
            // run's URL.
            // Else the packaged files a URL framed around what the run
            // fills in may name (`patternUrls`).
            const url = argument(call, 1);
            const urls =
                selectedUrls(state, url) ??
                (url && typeof generationUrl(state, url) !== "string"
                    ? (patternUrls(state, url) ??
                      mirrorPublicDirUrls(state.options, "texture"))
                    : undefined);
            const known = urls ? undefined : knownString(state, call, 1, name);
            const asset =
                known &&
                state.assetRegistry.registerAsset(known.url, "texture");
            const { settings, loaderOptions } = texture2DSettings(
                argument(call, 2),
                call.node,
            );
            // In an application realm, a load an await takes decodes in
            // a native job while the realm runs: the promise the await
            // takes.
            const realmLoad =
                state.facts.realm && awaitedCalls(state).has(call);
            if (realmLoad) state.heldResults.set(call, "value");
            const loadCpp = (engine: string, load: string) =>
                realmLoad
                    ? realmTextureLoadCpp(
                          `bbl::pal::load_realm_file_texture(${engine}, ${load})`,
                      )
                    : spellEngineOperation(reached, engine, [engine, load]);
            if (urls) {
                const table = packagedAssetTableCpp(
                    urls.map((url) => ({
                        key: url,
                        // A URL the module's own names is the
                        // package's file (`packagedModuleUrl`).
                        output: state.assetRegistry.registerAsset(
                            packagedModuleUrl(url),
                            "texture",
                        ).output,
                    })),
                    stringLiteral,
                );
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(name, "table", Boolean(realmLoad), table, {
                            ...settings,
                        }),
                        (engine, operands) =>
                            loadCpp(
                                engine,
                                texture2DLoadSpelling(
                                    packagedAssetLookupCpp(
                                        table,
                                        spelledOperand(
                                            call,
                                            name,
                                            operands,
                                        )(1).text?.() ??
                                            refuse(
                                                call.node,
                                                "loadTexture2D's URL is a string here.",
                                            ),
                                    ),
                                    settings,
                                ),
                            ),
                        { textureStorage: "file" },
                    ),
                );
            } else if (known && asset) {
                const load = texture2DLoadSpelling(
                    assetPathCpp(asset.output),
                    settings,
                );
                if (realmLoad)
                    state.preparedCalls.set(
                        call,
                        preparedCall(
                            preparedKey(name, "realm", load),
                            (engine) => loadCpp(engine, load),
                            { textureStorage: "file" },
                        ),
                    );
                else state.prepared.set(known.value, load);
            }
            const loaded: Reached = {
                kind: "texture",
                storage: "file",
                ...(known && asset && loaderOptions
                    ? {
                          load: {
                              source: known.url.startsWith("data:")
                                  ? known.url
                                  : asset.source,
                              loaderOptions,
                          },
                      }
                    : {}),
            };
            // A loaded texture object's own `invertY` is false, whatever the load decoded.
            state.textureObjectFacts.set(loaded, { invertY: false });
            return loaded;
        }
        // The pin's processor run at generation over the same load
        // (`packagedAreaLightImage`), its levels packaged; a light's
        // `emissionTexture` store takes the image (`storeSpellings`).
        // A file texture's arm or a render texture's.
        case "setStandardEmissiveTexture": {
            const texture = args[1];
            if (
                texture?.kind !== "texture" ||
                (texture.storage !== "file" && texture.storage !== "render")
            )
                return refuse(
                    call.node,
                    "setStandardEmissiveTexture of a texture other than a loaded file's or a render target's is not reached yet.",
                );
            const file = texture.storage === "file";
            const emissiveFeature = standardEmissiveTexture(
                "",
                "",
                "",
                file,
            ).feature;
            reachFeature(state, emissiveFeature, call.node);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, texture.storage),
                    (engine, [material, held]) => {
                        // The IR holds a texture as a `bbl::StoredTexture`: a
                        // file one, or a render target's facade, whose reference
                        // it keeps (`retainedRenderTextureCpp`).
                        const stored = `bbl::StoredTexture{${
                            held?.cpp ??
                            refuse(
                                call.node,
                                "setStandardEmissiveTexture takes its texture.",
                            )
                        }}`;
                        return standardEmissiveTexture(
                            engine,
                            material?.cpp ??
                                refuse(
                                    call.node,
                                    "setStandardEmissiveTexture takes its material.",
                                ),
                            file
                                ? storedDiffuseOperand("file", stored)
                                : `*bbl::stored_render_texture(${stored})`,
                            file,
                        ).cpp;
                    },
                    {
                        features: [emissiveFeature],
                        textureStorage: texture.storage,
                    },
                ),
            );
            return undefined;
        }
        case "processAreaLightTexture": {
            const source = args[1];
            if (source?.kind !== "texture" || !source.load)
                return refuse(
                    call.node,
                    "processAreaLightTexture is reached for a loadTexture2D texture whose source and options generation knows: the processed image is baked from that load.",
                );
            const asset = state.assetRegistry.registerAsset(
                areaLightImageSource(source.load),
                "texture",
            );
            asset.areaLightImage = source.load;
            const path = assetPathCpp(asset.output);
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name, path), (engine) =>
                    processedAreaLightImageCpp(engine, path),
                ),
            );
            state.unstoredAreaLightImages.add(call);
            return { kind: "area-light-image" };
        }
        // The candidate containers, each packaged
        // (`ktxContainerCandidates`).
        case "loadKtxTexture2D": {
            const { url } = knownString(state, call, 1, name);
            const suffixes = argument(call, 2);
            const list = suffixes && unview(suffixes);
            if (list?.kind !== "array")
                return refuse(
                    suffixes?.node ?? call.node,
                    KTX_SUFFIXES_LITERAL,
                );
            const listed = list.elements.map((element) => {
                const suffix = element.spread
                    ? UNKNOWN_AT_GENERATION
                    : generationValue(element.value);
                return typeof suffix === "string"
                    ? suffix
                    : refuse(element.value.node, KTX_SUFFIXES_LITERAL);
            });
            const paths = ktxContainerCandidates(url, listed, (message) =>
                refuse(list.node, message),
            ).map((candidate) =>
                assetPathCpp(
                    state.assetRegistry.registerAsset(candidate, "texture")
                        .output,
                ),
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, paths),
                    (engine) => compressedTextureLoadCpp(engine, paths, false),
                    { textureStorage: "file" },
                ),
            );
            return { kind: "texture", storage: "file" };
        }
        // The `.basis` file generation transcodes, packaged:
        // `basis-loader.ts` sets the texture object's invertY.
        case "loadBasisTexture2D": {
            const { url } = knownString(state, call, 1, name);
            const path = assetPathCpp(
                state.assetRegistry.registerAsset(url, "basis").output,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, path),
                    (engine) => compressedTextureLoadCpp(engine, [path], true),
                    { textureStorage: "file" },
                ),
            );
            const loaded: Reached = { kind: "texture", storage: "file" };
            state.textureObjectFacts.set(loaded, { invertY: true });
            return loaded;
        }
        // A line system of polylines (`createLines`, the pin's one
        // polyline through it, its points the one row), drawn by the
        // line variant its flags settle.
        case "createLineSystem":
        case "createLines": {
            const shape =
                name === "createLines" ? LINES_SHAPE : LINE_SYSTEM_SHAPE;
            const options = argument(call, 1);
            if (!options || unview(options).kind !== "object")
                return refuse(
                    call.node,
                    `${name}'s options are an object literal here.`,
                );
            const value = lineOptionValues(
                options,
                shape.options,
                shape.supported,
            );
            const system = {
                name: lineName(options, value, shape.name),
                ...lineGeometry(options, value, shape.missing, shape.points),
            };
            const context = {
                sceneManifest: state.sceneManifest,
                fail: refuse,
            };
            // A material the call passes owns every option but the
            // geometry's; else the call's own flags make one, its
            // vertex-colour fork the geometry's.
            const supplied = objectField(options, "material");
            const owned =
                supplied &&
                lineSystemOwnedOption([
                    ...(objectFields(options)?.keys() ?? []),
                ]);
            if (owned)
                return refuse(options.node, lineSystemOwnedRefusal(owned));
            const material = supplied && state.walk.boundValue(supplied);
            const variantName = supplied
                ? material?.kind === "material" &&
                  material.value.shaderVariant !== undefined
                    ? material.value.shaderVariant
                    : refuse(supplied.node, LINE_MATERIAL_REFUSALS.material)
                : undefined;
            const variant =
                variantName === undefined
                    ? reachLineMaterialProgram(context, call.node, {
                          ...lineMaterialKnownFlags(options, value),
                          useVertexColor: system.colors !== undefined,
                      })
                    : undefined;
            if (variant) state.sceneManifest.recordSceneMaterialSlot();
            checkLineSystemPermutation(
                lineMaterialPermutation(
                    context,
                    variantName ?? variant!.name,
                    call.node,
                ),
                system.colors !== undefined,
                (message) => refuse((supplied ?? options).node, message),
            );
            const sceneMeshIndex = state.sceneManifest.recordSceneMesh(
                "from-data",
                {
                    hasUv2: false,
                    hasTangents: false,
                    hasColors: system.colors !== undefined,
                },
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        system.name,
                        system.lines ?? null,
                        system.colors ?? null,
                        variant?.id ?? null,
                    ),
                    (_engine, [engine, bag]) => {
                        const owner =
                            engine?.cpp ??
                            refuse(call.node, `${name} takes its engine.`);
                        return lineSystemCreationCpp(
                            owner,
                            stringLiteral(system.name),
                            linesCpp(system, bag, shape.points, call.node),
                            system.colors &&
                                lineRowsCpp("bbl::Vec4", system.colors),
                            variant
                                ? lineMaterialCreationCpp(owner, variant.id)
                                : (bag?.field?.("material")?.cpp ??
                                      refuse(
                                          call.node,
                                          "A line system's material is not spelled here.",
                                      )),
                        );
                    },
                ),
            );
            return { kind: "mesh", sceneMeshIndex };
        }
        // A line material of the permutation its flags settle; one
        // whose colour differs from its program's registered one sets
        // its own uniform, which is not reached yet.
        case "createLineMaterial": {
            const options = argument(call, 0);
            if (options && unview(options).kind !== "object")
                return refuse(options.node, LINE_MATERIAL_REFUSALS.options);
            const value = options
                ? lineOptionValues(
                      options,
                      LINE_MATERIAL_OPTIONS,
                      LINE_MATERIAL_REFUSALS.options,
                  )
                : () => undefined;
            if (options) lineName(options, value, "");
            const flags = lineMaterialKnownFlags(options ?? call, value);
            state.sceneManifest.recordSceneMaterialSlot();
            const context = {
                sceneManifest: state.sceneManifest,
                fail: refuse,
            };
            const variant = reachLineMaterialProgram(context, call.node, flags);
            // A colour other than its program's sets its own uniform.
            const color = lineMaterialOwnColor(
                context,
                variant.name,
                call.node,
                flags.color,
            );
            const slot =
                color &&
                shaderUniformSlot(
                    state.sceneManifest,
                    variant.name,
                    "lineColor",
                    [4],
                    call.node,
                    (message) => refuse(call.node, message),
                );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        variant.id,
                        slot?.offset ?? null,
                        color ?? null,
                    ),
                    (engine) => {
                        const created = lineMaterialCreationCpp(
                            engine,
                            variant.id,
                        );
                        return slot
                            ? ownColorLineMaterialCpp(
                                  engine,
                                  created,
                                  slot.offset,
                                  color,
                              )
                            : created;
                    },
                ),
            );
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    shaderVariant: variant.name,
                },
            };
        }
        // A line system's geometry replaced, rows generation knows.
        case "updateLineSystem": {
            const options = argument(call, 2);
            if (!options)
                return refuse(call.node, LINE_MATERIAL_REFUSALS.update);
            const geometry = lineGeometry(
                options,
                lineOptionValues(
                    options,
                    ["lines", "colors"],
                    LINE_MATERIAL_REFUSALS.update,
                ),
                "A line-system update requires its `lines`.",
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        geometry.lines ?? null,
                        geometry.colors ?? null,
                    ),
                    (engine, operands) =>
                        lineSystemUpdateCpp(
                            engine,
                            spelledOperand(call, name, operands)(1).cpp,
                            linesCpp(
                                geometry,
                                spelledOperand(call, name, operands)(2),
                                false,
                                call.node,
                            ),
                            geometry.colors &&
                                lineRowsCpp("bbl::Vec4", geometry.colors),
                        ),
                ),
            );
            return undefined;
        }
        // The pin's grid, folded from options generation knows.
        case "createGridMaterial": {
            const options = argument(call, 0);
            const slot = state.sceneManifest.recordSceneMaterialSlot();
            const grid = reachFoldedGridMaterial(
                { sceneManifest: state.sceneManifest, fail: refuse },
                call.node,
                options ? gridOptions(options) : {},
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    sceneMaterialPreparedKey(
                        name,
                        slot,
                        atRunTime,
                        grid.id,
                        grid.uniforms.map((u) => [u.offset, u.values]),
                    ),
                    (engine) => {
                        const creation = sceneMaterialCreationCpp(
                            engine,
                            slot,
                            shaderMaterialCreationCpp(
                                engine,
                                `${grid.id}u`,
                                false,
                            ),
                            atRunTime,
                        );
                        const writes = gridUniformWritesCpp(
                            engine,
                            "material",
                            grid,
                        );
                        return writes.length === 0
                            ? creation
                            : `[&]() { const auto material = ${creation}; ${writes.map((write) => `${write};`).join(" ")} return material; }()`;
                    },
                ),
            );
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    ...shaderVariantFacts([grid.name]),
                    ...(atRunTime ? {} : { sceneMaterialSlot: slot }),
                },
            };
        }
        // The pin's linear-depth material, folded from its planes.
        case "createLinearDepthMaterial": {
            const options = argument(call, 0);
            const object = options && unview(options);
            if (options && object?.kind !== "object")
                refuse(
                    options.node,
                    "createLinearDepthMaterial's options are an object literal here.",
                );
            const fields =
                object?.kind === "object" ? object.layout.fields : [];
            if (
                fields.some(
                    (field) => !LINEAR_DEPTH_OPTIONS.includes(field.name),
                )
            )
                refuse(
                    call.node,
                    "Reached linear-depth materials support near and far.",
                );
            const slot = state.sceneManifest.recordSceneMaterialSlot();
            const variant = reachLinearDepthMaterialProgram(
                { sceneManifest: state.sceneManifest, fail: refuse },
                call.node,
                linearDepthPlanes((name) => {
                    const index = fields.findIndex(
                        (field) => field.name === name,
                    );
                    const value =
                        object?.kind === "object"
                            ? object.fields[index]
                            : undefined;
                    if (!value) return undefined;
                    const known = generationValue(value);
                    return {
                        known: typeof known === "number" ? known : undefined,
                        fail: (message) => refuse(value.node, message),
                    };
                }),
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    sceneMaterialPreparedKey(name, slot, atRunTime, variant.id),
                    (engine) =>
                        sceneMaterialCreationCpp(
                            engine,
                            slot,
                            shaderMaterialCreationCpp(
                                engine,
                                `${variant.id}u`,
                                false,
                            ),
                            atRunTime,
                        ),
                ),
            );
            // A pinned factory's program: no scene-local variant for the mesh to record.
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    shaderVariant: variant.name,
                    ...(atRunTime ? {} : { sceneMaterialSlot: slot }),
                },
            };
        }
        // An image skybox's six faces from a base URL and an extension
        // generation knows.
        case "loadSkybox": {
            const { value, url: base } = knownString(state, call, 1, name);
            const { url: extension } = knownString(state, call, 2, name);
            state.prepared.set(
                value,
                imageSkyboxFacesCpp(state.assetRegistry, base, extension),
            );
            return undefined;
        }
        case "loadCubeTexture": {
            const { url: base } = knownString(state, call, 1, name);
            const extArg = argument(call, 2);
            const extension = extArg
                ? knownString(state, call, 2, name).url
                : ".jpg";
            const facesCpp = imageSkyboxFacesCpp(
                state.assetRegistry,
                base,
                extension,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, base, extension),
                    (engine) =>
                        `bbl::load_cube_texture(${engine}, ${facesCpp})`,
                ),
            );
            return undefined;
        }
        case "prefilterCubeTexture": {
            const opts = argument(call, 2);
            const gammaField = opts && objectField(opts, "gammaSpace");
            const gammaValue = gammaField
                ? generationValue(gammaField)
                : undefined;
            const gammaSpace = gammaValue === false ? "false" : "true";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, gammaSpace),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const cube = at(1);
                        const cubeCpp =
                            cube.handle === "cube-texture"
                                ? cube.cpp
                                : (cube.asHandle?.("cube-texture") ??
                                  cube.fail(
                                      "prefilterCubeTexture requires a CubeTexture.",
                                  ));
                        return `bbl::prefilter_cube_texture(${engine}, ${cubeCpp}, ${gammaSpace})`;
                    },
                    { features: ["texture:prefilter-cube"] },
                ),
            );
            return undefined;
        }
        case "createDepthPyramid": {
            const opts =
                argument(call, 1) ??
                refuse(call.node, "createDepthPyramid takes its options.");
            const reduceField = objectField(opts, "reduce");
            const reduceValue = reduceField
                ? generationValue(reduceField)
                : "max";
            const reduceCpp =
                reduceValue === "nearestFarthest"
                    ? "bbl::DepthPyramidReduce::nearest_farthest"
                    : reduceValue === "min"
                      ? "bbl::DepthPyramidReduce::min"
                      : "bbl::DepthPyramidReduce::max";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, reduceCpp),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(1);
                        const wf = bag.field?.("width");
                        const hf = bag.field?.("height");
                        const w = wf
                            ? `static_cast<std::uint32_t>(std::max(1.0, ${spelledNumber(wf, "width")}))`
                            : "1u";
                        const h = hf
                            ? `static_cast<std::uint32_t>(std::max(1.0, ${spelledNumber(hf, "height")}))`
                            : "1u";
                        return `bbl::create_depth_pyramid(${engine}, ${w}, ${h}, ${reduceCpp})`;
                    },
                    { features: ["renderer:depth-pyramid"] },
                ),
            );
            return undefined;
        }
        case "createDepthPyramidTask": {
            const opts =
                argument(call, 2) ??
                refuse(call.node, "createDepthPyramidTask takes its options.");
            for (const feature of frameGraphTaskFeatures(true))
                reachFeature(state, feature, call.node);
            const nameField = objectField(opts, "name");
            const taskName =
                nameField && typeof generationValue(nameField) === "string"
                    ? (generationValue(nameField) as string)
                    : "depth-pyramid";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, taskName),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const scene = at(1).cpp;
                        const bag = at(2);
                        const pyrField = bag.field?.("pyramid");
                        const pyrCpp =
                            pyrField?.handle === "depth-pyramid"
                                ? pyrField.cpp
                                : (pyrField?.asHandle?.("depth-pyramid") ??
                                  bag.fail(
                                      "createDepthPyramidTask requires pyramid.",
                                  ));
                        const srcField = bag.field?.("source");
                        const srcBoxed = srcField?.boxed?.();
                        if (!srcBoxed)
                            bag.fail(
                                "createDepthPyramidTask requires source callback.",
                            );
                        const resolvedSource = renderTextureValueCpp(
                            `bbl::ir::call(${srcBoxed}, bbl::ir::Value(), {})`,
                        );
                        return (
                            `bbl::create_depth_pyramid_task(${engine}, ${scene}, ` +
                            `bbl::DepthPyramidTaskOptions{${stringLiteral(taskName)}, ${pyrCpp}, ${resolvedSource}})`
                        );
                    },
                    { features: ["renderer:depth-pyramid"] },
                ),
            );
            return undefined;
        }
        case "createScreenSpaceReflectionTask": {
            const opts =
                argument(call, 0) ??
                refuse(
                    call.node,
                    "createScreenSpaceReflectionTask takes its descriptor.",
                );
            for (const feature of frameGraphTaskFeatures(true))
                reachFeature(state, feature, call.node);
            const sourceExpr = objectField(opts, "sourceTexture");
            const normalExpr = objectField(opts, "normalTexture");
            const reflExpr = objectField(opts, "reflectivityTexture");
            if (sourceExpr)
                renderTextureSlot(
                    state,
                    sourceExpr,
                    "createScreenSpaceReflectionTask sourceTexture",
                    { sampling: "color" },
                );
            if (normalExpr)
                renderTextureSlot(
                    state,
                    normalExpr,
                    "createScreenSpaceReflectionTask normalTexture",
                    { sampling: "color" },
                );
            if (reflExpr)
                renderTextureSlot(
                    state,
                    reflExpr,
                    "createScreenSpaceReflectionTask reflectivityTexture",
                    { sampling: "color" },
                );
            const nameField = objectField(opts, "name");
            const taskName =
                nameField && typeof generationValue(nameField) === "string"
                    ? (generationValue(nameField) as string)
                    : "screen-space-reflections";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, taskName),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(0);
                        const scene = at(2).cpp;
                        const texCpp = (field: string): string => {
                            const f = bag.field?.(field);
                            if (!f)
                                return bag.fail(
                                    `createScreenSpaceReflectionTask requires ${field}.`,
                                );
                            const rt = f.renderTexture?.();
                            if (rt) return rt;
                            if (f.handle === "render-target")
                                return renderTextureFieldCpp(f);
                            const boxed = f.boxed?.();
                            if (boxed) return renderTextureValueCpp(boxed);
                            return f.fail(
                                `createScreenSpaceReflectionTask ${field} is not a render texture.`,
                            );
                        };
                        const optNum = (field: string, fallback: string) => {
                            const f = bag.field?.(field);
                            return f ? spelledNumber(f, field) : fallback;
                        };
                        const pyrField = bag.field?.("depthPyramid");
                        const pyrCpp =
                            pyrField?.handle === "depth-pyramid"
                                ? pyrField.cpp
                                : (pyrField?.asHandle?.("depth-pyramid") ??
                                  bag.fail(
                                      "createScreenSpaceReflectionTask requires depthPyramid.",
                                  ));
                        const camField = bag.field?.("camera");
                        const camCpp =
                            camField?.handle === "camera"
                                ? camField.cpp
                                : (camField?.asHandle?.("camera") ??
                                  bag.fail(
                                      "createScreenSpaceReflectionTask requires camera.",
                                  ));
                        const maxRoughness = optNum("maxRoughness", "0.6");
                        const roughnessFadeStart = bag.field?.(
                            "roughnessFadeStart",
                        )
                            ? spelledNumber(
                                  bag.field("roughnessFadeStart")!,
                                  "roughnessFadeStart",
                              )
                            : `std::min(0.4, ${maxRoughness})`;
                        let envCubeCpp = "bbl::CubeTextureHandle{}";
                        let useSceneEnvCpp = "false";
                        const ef = bag.field?.("environment");
                        if (ef) {
                            if (ef.handle === "cube-texture") {
                                envCubeCpp = ef.cpp;
                            } else if (ef.handle === "gpu-environment") {
                                useSceneEnvCpp = "true";
                            } else if (ef.asHandle?.("cube-texture")) {
                                envCubeCpp = ef.asHandle("cube-texture")!;
                            }
                        }
                        return (
                            `bbl::create_ssr_task(${engine}, ${scene}, bbl::SsrTaskOptions{` +
                            `${stringLiteral(taskName)}, ${texCpp("sourceTexture")}, ` +
                            `${pyrCpp}, ${texCpp("normalTexture")}, ${texCpp("reflectivityTexture")}, ` +
                            `${camCpp}, bbl::RenderTargetHandle{}, true, ` +
                            `${optNum("maxDistance", "100.0")}, ` +
                            `${optNum("maxSteps", "128.0")}, ` +
                            `${optNum("thickness", "0.1")}, ` +
                            `${optNum("bias", "0.0")}, ` +
                            `${optNum("edgeFade", "0.05")}, ` +
                            `${maxRoughness}, ${roughnessFadeStart}, ` +
                            `${optNum("minReflectance", "0.0")}, ` +
                            `${optNum("roughnessBlur", "1.0")}, ` +
                            `${envCubeCpp}, ${useSceneEnvCpp}, ` +
                            `${optNum("environmentIntensity", "1.0")}, ` +
                            `${optNum("environmentRotationY", "0.0")}, false, 0.5})`
                        );
                    },
                    { features: ["renderer:ssr"] },
                ),
            );
            return { kind: "ssr-task" };
        }
        case "enableScreenSpaceReflectionReducedResolution": {
            reachFeature(state, "renderer:ssr", call.node);
            return { kind: "ssr-reduced-resolution" };
        }
        case "createGenerateMipMapsTask": {
            const opts =
                argument(call, 0) ??
                refuse(
                    call.node,
                    "createGenerateMipMapsTask takes its config.",
                );
            for (const feature of frameGraphTaskFeatures(true))
                reachFeature(state, feature, call.node);
            const nameField = objectField(opts, "name");
            const taskName =
                nameField && typeof generationValue(nameField) === "string"
                    ? (generationValue(nameField) as string)
                    : "generate-mipmaps";
            const filterField = objectField(opts, "filter");
            const tentFilter =
                filterField !== undefined &&
                engineConstantName(filterField) === "tentMipmapFilter";
            if (filterField) state.consumedOptions.add(filterField);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, taskName, tentFilter),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(0);
                        const scene = at(2).cpp;
                        const targetField = bag.field?.("targetTexture");
                        const targetCpp =
                            targetField?.handle === "render-target"
                                ? targetField.cpp
                                : (targetField?.asHandle?.("render-target") ??
                                  bag.fail(
                                      "createGenerateMipMapsTask requires targetTexture.",
                                  ));
                        return (
                            `bbl::create_generate_mipmaps_task(${engine}, ${scene}, ` +
                            `bbl::GenerateMipMapsTaskOptions{${stringLiteral(taskName)}, ${targetCpp}, ${tentFilter ? "true" : "false"}})`
                        );
                    },
                    { features: ["renderer:ssr"] },
                ),
            );
            return undefined;
        }
        case "createScreenSpaceReflectionCompositeTask": {
            const opts =
                argument(call, 0) ??
                refuse(
                    call.node,
                    "createScreenSpaceReflectionCompositeTask takes its config.",
                );
            for (const feature of frameGraphTaskFeatures(true))
                reachFeature(state, feature, call.node);
            const colorExpr = objectField(opts, "colorTexture");
            const specExpr = objectField(opts, "specularTexture");
            if (colorExpr)
                renderTextureSlot(
                    state,
                    colorExpr,
                    "createScreenSpaceReflectionCompositeTask colorTexture",
                    { sampling: "color" },
                );
            if (specExpr)
                renderTextureSlot(
                    state,
                    specExpr,
                    "createScreenSpaceReflectionCompositeTask specularTexture",
                    { sampling: "color" },
                );
            const nameField = objectField(opts, "name");
            const taskName =
                nameField && typeof generationValue(nameField) === "string"
                    ? (generationValue(nameField) as string)
                    : "screen-space-reflection-composite";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, taskName),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(0);
                        const scene = at(2).cpp;
                        const reflField = bag.field?.("reflections");
                        const reflCpp =
                            reflField?.handle === "task"
                                ? reflField.cpp
                                : (reflField?.asHandle?.("task") ??
                                  bag.fail(
                                      "createScreenSpaceReflectionCompositeTask requires reflections.",
                                  ));
                        const texCpp = (field: string): string => {
                            const f = bag.field?.(field);
                            if (!f)
                                return bag.fail(
                                    `createScreenSpaceReflectionCompositeTask requires ${field}.`,
                                );
                            const rt = f.renderTexture?.();
                            if (rt) return rt;
                            if (f.handle === "render-target")
                                return renderTextureFieldCpp(f);
                            const boxed = f.boxed?.();
                            if (boxed) return renderTextureValueCpp(boxed);
                            return f.fail(
                                `createScreenSpaceReflectionCompositeTask ${field} is not a render texture.`,
                            );
                        };
                        const colorField = bag.field?.("colorTexture");
                        const colorCpp = colorField
                            ? texCpp("colorTexture")
                            : `${recordAt(`${engine}.frame_tasks`, reflCpp)}.ssr.source_texture`;
                        const specCpp = texCpp("specularTexture");
                        const strengthField = bag.field?.("strength");
                        const strengthCpp = strengthField
                            ? spelledNumber(strengthField, "strength")
                            : "1.0";
                        return (
                            `bbl::create_ssr_composite_task(${engine}, ${scene}, [&]() { ` +
                            `bbl::SsrCompositeTaskOptions o; ` +
                            `o.name = ${stringLiteral(taskName)}; ` +
                            `o.reflections_task = ${reflCpp}; ` +
                            `o.color_texture = ${colorCpp}; ` +
                            `o.specular_texture = ${specCpp}; ` +
                            `o.strength = ${strengthCpp}; ` +
                            `return o; }())`
                        );
                    },
                    { features: ["renderer:ssr"] },
                ),
            );
            return { kind: "ssr-composite-task" };
        }
        case "enableVolumetricFog": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(
                state,
                "material:pbr-linear-image-processing",
                call.node,
            );
            const engineArg = args[1];
            const samples =
                engineArg?.kind === "engine" ? (engineArg.samples ?? 4) : 4;
            const opts =
                argument(call, 2) ??
                refuse(call.node, "enableVolumetricFog takes its options.");
            const densityCollected = collectFogDensityChoices(opts);
            const densityChoices = densityCollected.choices;
            const singleDensity =
                densityChoices.length === 1 ? densityChoices[0]! : undefined;
            const densitySourceField = fogOptionField(opts, "densitySource");
            const densityShader: string | null = singleDensity?.shader ?? null;
            const densityUniformFloatCount =
                singleDensity?.uniformFloatCount ?? 0;
            if (
                densitySourceField &&
                singleDensity &&
                densityUniformFloatCount === 0
            ) {
                state.consumedOptions.add(densitySourceField);
            }
            const depthMapField = fogOptionField(opts, "depthMapping");
            let depthMapping: VolumetricFogReachBuilder["depthMapping"] = {
                kind: "power",
                exponent: 2,
            };
            if (depthMapField) {
                const knownDm = generationValue(depthMapField);
                if (
                    isGenerationRecord(knownDm) &&
                    (knownDm.kind === "linear" ||
                        knownDm.kind === "log" ||
                        knownDm.kind === "power")
                ) {
                    depthMapping = {
                        kind: knownDm.kind,
                        ...(typeof knownDm.exponent === "number"
                            ? { exponent: knownDm.exponent }
                            : {}),
                        ...(typeof knownDm.offset === "number"
                            ? { offset: knownDm.offset }
                            : {}),
                    };
                } else {
                    const obj = resolveReturnedObject(depthMapField);
                    const kindF = objectField(obj, "kind");
                    const expF = objectField(obj, "exponent");
                    const offF = objectField(obj, "offset");
                    const kindV = kindF && generationValue(kindF);
                    if (
                        kindV !== "linear" &&
                        kindV !== "log" &&
                        kindV !== "power"
                    ) {
                        refuse(
                            depthMapField.node,
                            "enableVolumetricFog depthMapping must fold to a constant { kind: 'linear' | 'log' | 'power' }.",
                        );
                    }
                    const expV = expF && generationValue(expF);
                    const offV = offF && generationValue(offF);
                    depthMapping = {
                        kind: kindV,
                        ...(typeof expV === "number" ? { exponent: expV } : {}),
                        ...(typeof offV === "number" ? { offset: offV } : {}),
                    };
                }
                state.consumedOptions.add(depthMapField);
            }
            const rayDistField = fogOptionField(opts, "rayDistanceSampling");
            const rayDistKnown =
                rayDistField !== undefined
                    ? generationValue(rayDistField)
                    : false;
            const rayDistanceChoices: readonly boolean[] =
                typeof rayDistKnown === "boolean"
                    ? [rayDistKnown]
                    : [false, true];
            const rayDistanceSampling = rayDistKnown === true;

            const temporalField = fogOptionField(opts, "temporalReprojection");
            const temporalKnown =
                temporalField !== undefined
                    ? generationValue(temporalField)
                    : false;
            const temporalChoices: readonly boolean[] =
                typeof temporalKnown === "boolean"
                    ? [temporalKnown]
                    : [false, true];
            const temporalReprojection = temporalKnown === true;

            const sunField = fogOptionField(opts, "sun");
            const sunReached = sunField
                ? state.walk.runtimeValue(sunField)
                : undefined;
            let sunShadowType: "none" | "esm" | "pcf" | "csm" = "none";
            let sunShadowChoices: readonly ("none" | "esm" | "pcf" | "csm")[] =
                ["none"];
            if (sunReached?.kind === "light") {
                const identity = sunReached.value.lightIdentity;
                const recorded = identity
                    ? state.sceneManifest.shadowFiltersForLight(identity)
                    : [];
                if (recorded.length > 1) {
                    sunShadowType = recorded[0]!;
                    sunShadowChoices = ["none", ...recorded];
                } else if (recorded.length === 1) {
                    sunShadowType = recorded[0]!;
                    sunShadowChoices =
                        identity?.shadowGeneratorIndex !== undefined
                            ? [recorded[0]!]
                            : ["none", recorded[0]!];
                } else if (identity?.shadowGeneratorIndex !== undefined) {
                    sunShadowType = state.sceneManifest.shadowGeneratorFilter(
                        identity.shadowGeneratorIndex,
                    );
                    sunShadowChoices = [sunShadowType];
                }
            }
            const builder: VolumetricFogReachBuilder = {
                programId: -1,
                depthMapping,
                rayDistanceSampling,
                temporalReprojection,
                densityShader,
                densityUniformFloatCount,
                densitySampleExpression: null,
                densityMaskCount: 0,
                sunShadowType,
                ...(sunReached?.kind === "light" &&
                sunReached.value.lightIdentity
                    ? { sunIdentity: sunReached.value.lightIdentity }
                    : {}),
                selfShadow: false,
                farField: false,
                shadowControls: false,
                ...(args[0]?.kind === "scene"
                    ? { sceneValue: args[0].value }
                    : {}),
                mediumTerms: [],
                volumes: null,
                selectedLights: null,
                clusteredLights: null,
                samples,
                ...(rayDistanceChoices.length > 1
                    ? { rayDistanceChoices }
                    : {}),
                ...(temporalChoices.length > 1 ? { temporalChoices } : {}),
                ...(sunShadowChoices.length > 1 ? { sunShadowChoices } : {}),
                ...(densityChoices.length > 1 ? { densityChoices } : {}),
            };
            state.volumetricFogs.push(builder);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        state.volumetricFogs.length - 1,
                        rayDistanceChoices.join(","),
                        temporalChoices.join(","),
                        sunShadowChoices.join(","),
                        densityChoices.length,
                        samples,
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const scene = at(0).cpp;
                        const rootBag = at(2);
                        const dmKindCpp =
                            builder.depthMapping.kind === "linear"
                                ? "bbl::VolumetricFogDepthMappingKind::linear"
                                : builder.depthMapping.kind === "log"
                                  ? "bbl::VolumetricFogDepthMappingKind::log"
                                  : "bbl::VolumetricFogDepthMappingKind::power";
                        const dmExpCpp = floatLiteral(
                            builder.depthMapping.exponent ?? 2,
                        );
                        const dmOffsetCpp = floatLiteral(
                            builder.depthMapping.offset ?? 0,
                        );

                        const spellArm = (bag: SpelledField): string => {
                            if (bag.arms) {
                                const cond =
                                    bag.arms.condition.boolean?.() ??
                                    `bbl::ir::truthy(${bag.arms.condition.boxed?.() ?? bag.arms.condition.cpp})`;
                                return `(${cond} ? ${spellArm(bag.arms.then)} : ${spellArm(bag.arms.otherwise)})`;
                            }
                            const getField = (field: string) =>
                                bag.field?.(field);
                            const optNum = (
                                field: string,
                                fallback: string,
                            ) => {
                                const f = getField(field);
                                return f ? spelledNumber(f, field) : fallback;
                            };
                            const optBool = (
                                field: string,
                                fallback: string,
                            ) => {
                                const f = getField(field);
                                return f
                                    ? (f.boolean?.() ??
                                          f.fail(
                                              `enableVolumetricFog ${field} must be boolean.`,
                                          ))
                                    : fallback;
                            };
                            const optColor3 = (
                                field: string,
                                fallback: string,
                            ) => {
                                const f = getField(field);
                                if (!f) return fallback;
                                const expr = fogOptionField(opts, field);
                                const known = expr && knownColor3(expr);
                                if (known) {
                                    return `bbl::Color3{${known.map(floatLiteral).join(", ")}}`;
                                }
                                return `bbl::Color3{${runtimeColor3Lanes(
                                    f,
                                    () =>
                                        f.fail(
                                            `enableVolumetricFog ${field} must be a 3-component color.`,
                                        ),
                                ).join(", ")}}`;
                            };
                            const sunOpt = getField("sun");
                            const sunCpp = sunOpt
                                ? (sunOpt.optionalHandle?.("light") ??
                                  (sunOpt.handle === "light"
                                      ? `std::optional<bbl::LightHandle>{${sunOpt.cpp}}`
                                      : `std::optional<bbl::LightHandle>{${sunOpt.asHandle?.("light") ?? sunOpt.fail("enableVolumetricFog sun must be a light handle.")}}`))
                                : "std::nullopt";
                            const rayCpp =
                                rayDistanceChoices.length > 1
                                    ? optBool("rayDistanceSampling", "false")
                                    : builder.rayDistanceSampling
                                      ? "true"
                                      : "false";
                            const tempCpp =
                                temporalChoices.length > 1
                                    ? optBool("temporalReprojection", "false")
                                    : builder.temporalReprojection
                                      ? "true"
                                      : "false";

                            if (!builder.variantPrograms) {
                                return (
                                    `[&]() { ` +
                                    `bbl::VolumetricFogOptions o; ` +
                                    `o.program_id = ${builder.programId}u; ` +
                                    `o.density = ${optNum("density", "0.0")}; ` +
                                    `o.height = ${optNum("height", "0.0")}; ` +
                                    `o.height_falloff = ${optNum("heightFalloff", "0.0")}; ` +
                                    `o.max_density = ${optNum("maxDensity", "1.0")}; ` +
                                    `o.albedo = ${optColor3("albedo", "bbl::Color3{1.0f, 1.0f, 1.0f}")}; ` +
                                    `o.ambient_radiance = ${optColor3("ambientRadiance", "bbl::Color3{0.1f, 0.1f, 0.1f}")}; ` +
                                    `o.sun = ${sunCpp}; ` +
                                    `o.sun_radiance_scale = ${optNum("sunRadianceScale", "1.0")}; ` +
                                    `o.shadows_enabled = ${optBool("shadowsEnabled", "true")}; ` +
                                    `o.anisotropy = ${optNum("anisotropy", "0.0")}; ` +
                                    `o.max_distance = ${optNum("maxDistance", "100.0")}; ` +
                                    `o.tile_size = ${optNum("tileSize", "16.0")}; ` +
                                    `o.depth_slices = ${optNum("depthSlices", "64.0")}; ` +
                                    `o.depth_mapping_kind = ${dmKindCpp}; ` +
                                    `o.depth_mapping_exponent = ${dmExpCpp}; ` +
                                    `o.depth_mapping_offset = ${dmOffsetCpp}; ` +
                                    `o.ray_distance_sampling = ${rayCpp}; ` +
                                    `o.temporal_reprojection = ${tempCpp}; ` +
                                    `o.temporal_history_weight = ${optNum("temporalHistoryWeight", "0.9")}; ` +
                                    `o.density_uniform_float_count = ${builder.densityUniformFloatCount}u; ` +
                                    densityWriteUniformsCpp(
                                        getField("densitySource"),
                                        builder.densityUniformFloatCount,
                                    ) +
                                    `return o; }()`
                                );
                            }

                            const dsField = getField("densitySource");
                            const dsMatchCases = densityChoices
                                .map((c, idx) =>
                                    c.shader === null
                                        ? ""
                                        : `if (ds_shader == ${stringLiteral(c.shader)}) { density_idx = ${idx}; o.density_uniform_float_count = ${c.uniformFloatCount}u; }`,
                                )
                                .filter(Boolean)
                                .join(" else ");
                            const dsDispatchCpp = dsField
                                ? `int density_idx = -1; ` +
                                  `o.density_uniform_float_count = 0u; ` +
                                  `{ const bbl::ir::Value ds_val = ${dsField.boxed?.() ?? dsField.cpp}; ` +
                                  `if (!bbl::ir::is_nullish(ds_val)) { ` +
                                  `const std::string ds_shader = bbl::ir::to_string(bbl::ir::get(ds_val, "shader")); ` +
                                  `${dsMatchCases} ` +
                                  `if (o.density_uniform_float_count > 0u) { ` +
                                  `const bbl::ir::Value wu_fn = bbl::ir::get(ds_val, "writeUniforms"); ` +
                                  `if (wu_fn.is<bbl::ir::Function>()) { ` +
                                  `o.density_write_uniforms = [ds_val, wu_fn](float* out, std::size_t count) { ` +
                                  `bbl::js::TypedArray<float> arr(count); ` +
                                  `static_cast<void>(bbl::ir::call(wu_fn, ds_val, bbl::ir::Array<bbl::ir::Value>{bbl::ir::typed_value(arr)})); ` +
                                  `if (arr.data() && count > 0) std::memcpy(out, arr.data(), count * sizeof(float)); ` +
                                  `}; } } } } `
                                : `int density_idx = -1; o.density_uniform_float_count = 0u; `;
                            const programSelectCpp = fogVariantSelectorCpp(
                                builder.variantPrograms,
                                "o.ray_distance_sampling",
                                "o.temporal_reprojection",
                                `bbl::light_shadow_filter_index(${engine}, o.sun)`,
                                "density_idx",
                                "false",
                            );
                            return (
                                `[&]() { ` +
                                `bbl::VolumetricFogOptions o; ` +
                                `o.density = ${optNum("density", "0.0")}; ` +
                                `o.height = ${optNum("height", "0.0")}; ` +
                                `o.height_falloff = ${optNum("heightFalloff", "0.0")}; ` +
                                `o.max_density = ${optNum("maxDensity", "1.0")}; ` +
                                `o.albedo = ${optColor3("albedo", "bbl::Color3{1.0f, 1.0f, 1.0f}")}; ` +
                                `o.ambient_radiance = ${optColor3("ambientRadiance", "bbl::Color3{0.1f, 0.1f, 0.1f}")}; ` +
                                `o.sun = ${sunCpp}; ` +
                                `o.sun_radiance_scale = ${optNum("sunRadianceScale", "1.0")}; ` +
                                `o.shadows_enabled = ${optBool("shadowsEnabled", "true")}; ` +
                                `o.anisotropy = ${optNum("anisotropy", "0.0")}; ` +
                                `o.max_distance = ${optNum("maxDistance", "100.0")}; ` +
                                `o.tile_size = ${optNum("tileSize", "16.0")}; ` +
                                `o.depth_slices = ${optNum("depthSlices", "64.0")}; ` +
                                `o.depth_mapping_kind = ${dmKindCpp}; ` +
                                `o.depth_mapping_exponent = ${dmExpCpp}; ` +
                                `o.depth_mapping_offset = ${dmOffsetCpp}; ` +
                                `o.ray_distance_sampling = ${rayCpp}; ` +
                                `o.temporal_reprojection = ${tempCpp}; ` +
                                `o.temporal_history_weight = ${optNum("temporalHistoryWeight", "0.9")}; ` +
                                dsDispatchCpp +
                                `o.program_id = ${programSelectCpp}; ` +
                                `return o; }()`
                            );
                        };
                        return `bbl::enable_volumetric_fog(${engine}, ${scene}, ${spellArm(rootBag)})`;
                    },
                    {
                        features: [
                            "renderer:volumetric-fog",
                            "material:pbr-linear-image-processing",
                        ],
                    },
                ),
            );
            return { kind: "volumetric-fog", builder };
        }
        case "enableVolumetricFogColorField":
        case "enableVolumetricFogEmissionField": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    `${name} requires a VolumetricFog handle from enableVolumetricFog.`,
                );
            }
            const fieldArg =
                argument(call, 1) ??
                refuse(call.node, `${name} takes its field options.`);
            const isColor = name === "enableVolumetricFogColorField";
            let shader: string | undefined;
            let uniformFloatCount = 0;
            const knownField = generationValue(fieldArg);
            if (isGenerationRecord(knownField)) {
                if (typeof knownField.shader === "string")
                    shader = knownField.shader;
                if (typeof knownField.uniformFloatCount === "number")
                    uniformFloatCount = knownField.uniformFloatCount;
            } else {
                const { expr: obj, env } = resolveReturnedObjectWithEnv(
                    fieldArg,
                    callSiteFogEnv(state),
                );
                const shF = objectField(obj, "shader");
                const shRaw = shF && generationValue(shF);
                const shV =
                    typeof shRaw === "string"
                        ? shRaw
                        : shF
                          ? evalFogConst(shF, env)
                          : undefined;
                if (typeof shV === "string") shader = shV;
                const ufcF = objectField(obj, "uniformFloatCount");
                const ufcRaw = ufcF && generationValue(ufcF);
                const ufcV =
                    typeof ufcRaw === "number"
                        ? ufcRaw
                        : ufcF
                          ? evalFogConst(ufcF, env)
                          : undefined;
                if (typeof ufcV === "number") uniformFloatCount = ufcV;
            }
            if (!shader) {
                refuse(
                    fieldArg.node,
                    `${name} field.shader must fold to a constant WGSL string.`,
                );
            }
            if (uniformFloatCount === 0) {
                state.consumedOptions.add(fieldArg);
            }
            const key = isColor ? "fog-color-field" : "fog-emission-field";
            if (!fogArg.builder.mediumTerms.some((t) => t.key === key)) {
                fogArg.builder.mediumTerms.push(
                    isColor
                        ? {
                              key,
                              label: "colour field",
                              uniformName: "fogColorUniforms",
                              uniformFloatCount,
                              shader,
                              tint: "fogColorAt(mediumPosition)",
                          }
                        : {
                              key,
                              label: "emission field",
                              uniformName: "fogEmissionUniforms",
                              uniformFloatCount,
                              shader,
                              emission: "fogEmissionAt(mediumPosition,cell.a)",
                          },
                );
            }
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, key),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const fieldOperand = operands[1];
                        let writeCbCpp = "{}";
                        if (uniformFloatCount > 0 && fieldOperand) {
                            const wuField =
                                fieldOperand.field?.("writeUniforms");
                            const boxed =
                                wuField?.boxed?.() ?? fieldOperand.boxed?.();
                            if (wuField && wuField.boxed) {
                                writeCbCpp =
                                    `[&]() -> std::function<void(float*, std::size_t)> { ` +
                                    `const bbl::ir::Value wu_fn = ${wuField.boxed()}; ` +
                                    `if (wu_fn.is<bbl::ir::Function>()) { ` +
                                    `return [wu_fn](float* out, std::size_t count) { ` +
                                    `bbl::js::TypedArray<float> arr(count); ` +
                                    `static_cast<void>(bbl::ir::call(wu_fn, bbl::ir::Value(), bbl::ir::Array<bbl::ir::Value>{bbl::ir::typed_value(arr)})); ` +
                                    `if (arr.data() && count > 0) std::memcpy(out, arr.data(), count * sizeof(float)); ` +
                                    `}; } return {}; }()`;
                            } else if (boxed) {
                                writeCbCpp =
                                    `[&]() -> std::function<void(float*, std::size_t)> { ` +
                                    `const bbl::ir::Value f_val = ${boxed}; ` +
                                    `const bbl::ir::Value wu_fn = bbl::ir::get(f_val, "writeUniforms"); ` +
                                    `if (wu_fn.is<bbl::ir::Function>()) { ` +
                                    `return [f_val, wu_fn](float* out, std::size_t count) { ` +
                                    `bbl::js::TypedArray<float> arr(count); ` +
                                    `static_cast<void>(bbl::ir::call(wu_fn, f_val, bbl::ir::Array<bbl::ir::Value>{bbl::ir::typed_value(arr)})); ` +
                                    `if (arr.data() && count > 0) std::memcpy(out, arr.data(), count * sizeof(float)); ` +
                                    `}; } return {}; }()`;
                            }
                        }
                        const ufcField =
                            fieldOperand?.field?.("uniformFloatCount");
                        const ufcCpp = ufcField
                            ? `static_cast<std::uint32_t>(${spelledNumber(ufcField, "uniformFloatCount")})`
                            : `${uniformFloatCount}u`;
                        return isColor
                            ? `bbl::enable_volumetric_fog_color_field(${engine}, ${fogCpp}, ${ufcCpp}, ${writeCbCpp})`
                            : `bbl::enable_volumetric_fog_emission_field(${engine}, ${fogCpp}, ${ufcCpp}, ${writeCbCpp})`;
                    },
                    { features: ["renderer:volumetric-fog"] },
                ),
            );
            return undefined;
        }
        case "enableVolumetricFogShadowControls": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogShadowControls requires a VolumetricFog handle.",
                );
            }
            fogArg.builder.shadowControls = true;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const bag = operands[1];
                        const darkF = bag?.field?.("shadowDarkening");
                        const hardF = bag?.field?.("shadowHardness");
                        const intF = bag?.field?.("shadowedRayIntensity");
                        const darkCpp = darkF
                            ? spelledNumber(darkF, "shadowDarkening")
                            : "0.0";
                        const hardCpp = hardF
                            ? spelledNumber(hardF, "shadowHardness")
                            : "0.0";
                        const intCpp = intF
                            ? spelledNumber(intF, "shadowedRayIntensity")
                            : "1.0";
                        return `bbl::enable_volumetric_fog_shadow_controls(${engine}, ${fogCpp}, ${darkCpp}, ${hardCpp}, ${intCpp})`;
                    },
                    { features: ["renderer:volumetric-fog"] },
                ),
            );
            return { kind: "volumetric-fog-shadow-controls" };
        }
        case "enableVolumetricFogEnvironmentAmbient": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogEnvironmentAmbient requires a VolumetricFog handle.",
                );
            }
            if (
                !fogArg.builder.mediumTerms.some(
                    (t) => t.key === "fog-environment-ambient",
                )
            ) {
                fogArg.builder.mediumTerms.push({
                    key: "fog-environment-ambient",
                    label: "environment ambient",
                    uniformName: "fogEnvironmentSh",
                    uniformFloatCount: 36,
                    shader: "",
                    ambient: "fogEnvironmentAmbient(mediumRay)",
                });
            }
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const bag = operands[1];
                        const intensityField = bag?.field?.("intensity");
                        const intensityCpp = intensityField
                            ? spelledNumber(intensityField, "intensity")
                            : "1.0";
                        return `bbl::enable_volumetric_fog_environment_ambient(${engine}, ${fogCpp}, ${intensityCpp})`;
                    },
                    { features: ["renderer:volumetric-fog"] },
                ),
            );
            return { kind: "volumetric-fog-environment-ambient" };
        }
        case "enableVolumetricFogFarField": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogFarField requires a VolumetricFog handle.",
                );
            }
            fogArg.builder.farField = true;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const bag = operands[1];
                        const maxOpField = bag?.field?.("maxOpacity");
                        const skyDistField = bag?.field?.("skyDistance");
                        const maxOpCpp = maxOpField
                            ? spelledNumber(maxOpField, "maxOpacity")
                            : "1.0";
                        const skyDistCpp = skyDistField
                            ? spelledNumber(skyDistField, "skyDistance")
                            : "std::numeric_limits<double>::infinity()";
                        return `bbl::enable_volumetric_fog_far_field(${engine}, ${fogCpp}, ${maxOpCpp}, ${skyDistCpp})`;
                    },
                    { features: ["renderer:volumetric-fog"] },
                ),
            );
            return { kind: "volumetric-fog-far-field" };
        }
        case "enableVolumetricFogSelfShadowing": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(
                state,
                "renderer:volumetric-fog-self-shadow",
                call.node,
            );
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogSelfShadowing requires a VolumetricFog handle.",
                );
            }
            fogArg.builder.selfShadow = true;
            const opts = argument(call, 1);
            const surfacesField = opts && objectField(opts, "surfaces");
            const surfacesRaw =
                surfacesField !== undefined
                    ? generationValue(surfacesField)
                    : undefined;
            const surfacesVal =
                typeof surfacesRaw === "boolean"
                    ? surfacesRaw
                    : surfacesField !== undefined
                      ? evalFogConst(surfacesField, callSiteFogEnv(state))
                      : false;
            const surfaces = surfacesVal === true;
            if (surfaces) {
                state.sceneManifest.recordVolumetricFogSelfShadowSurfaces();
            }
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const bag = operands[1];
                        const resField = bag?.field?.("resolution");
                        const extField = bag?.field?.("extent");
                        const strField = bag?.field?.("strength");
                        const surfField = bag?.field?.("surfaces");
                        const resCpp = resField
                            ? `static_cast<std::uint32_t>(${spelledNumber(resField, "resolution")})`
                            : "64u";
                        const extCpp = extField
                            ? spelledNumber(extField, "extent")
                            : "40.0";
                        const strCpp = strField
                            ? spelledNumber(strField, "strength")
                            : "1.0";
                        const surfCpp = surfField
                            ? (surfField.boolean?.() ??
                              (surfField.boxed
                                  ? `bbl::ir::truthy(${surfField.boxed()})`
                                  : surfField.cpp))
                            : "false";
                        return `bbl::enable_volumetric_fog_self_shadowing(${engine}, ${fogCpp}, ${resCpp}, ${extCpp}, ${strCpp}, ${surfCpp})`;
                    },
                    {
                        features: [
                            "renderer:volumetric-fog",
                            "renderer:volumetric-fog-self-shadow",
                        ],
                    },
                ),
            );
            return { kind: "volumetric-fog-self-shadow" };
        }
        case "createFogVolumeNoiseData": {
            reachFeature(state, "renderer:volumetric-fog-volumes", call.node);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(0);
                        const optNum = (field: string, fallback: string) => {
                            const f = bag.field?.(field);
                            return f ? spelledNumber(f, field) : fallback;
                        };
                        return (
                            `bbl::ir::typed_value(bbl::create_fog_volume_noise_data(` +
                            `static_cast<std::uint32_t>(${optNum("size", "32.0")}), ` +
                            `static_cast<std::uint32_t>(${optNum("frequency", "4.0")}), ` +
                            `static_cast<std::uint32_t>(${optNum("octaves", "3.0")}), ` +
                            `${optNum("contrast", "1.5")}, ` +
                            `static_cast<std::uint32_t>(${optNum("seed", "1.0")})))`
                        );
                    },
                    { features: ["renderer:volumetric-fog-volumes"] },
                ),
            );
            return undefined;
        }
        case "createFogVolumeDensityTexture": {
            reachFeature(state, "renderer:volumetric-fog-volumes", call.node);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const engCpp = at(0).cpp;
                        const bag = at(1);
                        const w = bag.field?.("width");
                        const h = bag.field?.("height");
                        const d = bag.field?.("depth");
                        const data = bag.field?.("data");
                        if (!w || !h || !d || !data) {
                            refuse(
                                call.node,
                                "createFogVolumeDensityTexture requires width, height, depth, and data.",
                            );
                        }
                        return (
                            `bbl::StoredTexture(bbl::create_fog_volume_density_texture(${engCpp}, ` +
                            `static_cast<std::uint32_t>(${spelledNumber(w, "width")}), ` +
                            `static_cast<std::uint32_t>(${spelledNumber(h, "height")}), ` +
                            `static_cast<std::uint32_t>(${spelledNumber(d, "depth")}), ` +
                            `bbl::ir::u8_array(${data.cpp}, "fog volume density data")))`
                        );
                    },
                    { features: ["renderer:volumetric-fog-volumes"] },
                ),
            );
            return { kind: "texture", storage: "pixels" };
        }
        case "createFogVolume": {
            reachFeature(state, "renderer:volumetric-fog-volumes", call.node);
            const opts =
                argument(call, 0) ??
                refuse(call.node, "createFogVolume takes its options.");
            const maskField = finalObjectField(opts, "densityMask");
            let maskKey: Reached | string | undefined;
            if (maskField) {
                const texField = finalObjectField(maskField, "texture");
                const texRead = texField && unview(texField);
                if (texRead?.kind === "local") {
                    maskKey =
                        state.values.get(texRead.local) ?? texRead.local.name;
                } else if (texField) {
                    maskKey = `mask@${texField.node.pos}`;
                }
            }
            const dsField = finalObjectField(opts, "densitySource");
            let densitySource:
                | {
                      readonly shader: string;
                      readonly functionName: string;
                      readonly includes?: readonly string[];
                      readonly uniformFloatCount: number;
                  }
                | undefined;
            if (dsField) {
                const resolved = resolveFogDensitySourceSpec(dsField, true);
                densitySource = {
                    shader: resolved.shader,
                    functionName: resolved.functionName!,
                    ...(resolved.includes
                        ? { includes: resolved.includes }
                        : {}),
                    uniformFloatCount: resolved.uniformFloatCount,
                };
                if (densitySource.uniformFloatCount === 0) {
                    state.consumedOptions.add(dsField);
                }
            }
            const hasMask = maskField !== undefined;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        hasMask,
                        densitySource?.functionName ?? "",
                        densitySource?.uniformFloatCount ?? 0,
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(0);
                        if (!bag.field) {
                            const boxedBag = bag.boxed?.() ?? bag.cpp;
                            return (
                                `bbl::create_fog_volume(${engine}, [&]() { ` +
                                `bbl::FogVolumeOptions o; ` +
                                `bbl::populate_fog_volume_options_from_value(o, ${boxedBag}); ` +
                                `o.density_source_name = ${JSON.stringify(densitySource?.functionName ?? "")}; ` +
                                `o.density_uniform_float_count = ${densitySource?.uniformFloatCount ?? 0}u; ` +
                                densityWriteUniformsCpp(
                                    bag.copied?.field("densitySource"),
                                    densitySource?.uniformFloatCount ?? 0,
                                ) +
                                `return o; }())`
                            );
                        }
                        const optStr = (field: string, fallback: string) => {
                            const f = bag.field?.(field);
                            return f
                                ? (f.text?.() ??
                                      f.fail(
                                          `createFogVolume ${field} must be a string.`,
                                      ))
                                : fallback;
                        };
                        const optNum = (field: string, fallback: string) => {
                            const f = bag.field?.(field);
                            return f ? spelledNumber(f, field) : fallback;
                        };
                        const optBool = (field: string, fallback: string) => {
                            const f = bag.field?.(field);
                            return f
                                ? (f.boolean?.() ??
                                      f.fail(
                                          `createFogVolume ${field} must be boolean.`,
                                      ))
                                : fallback;
                        };
                        const optVec3 = (
                            field: string,
                            fallback: string,
                            typeName: "bbl::Vec3" | "bbl::Color3",
                        ) => {
                            const f = bag.field?.(field);
                            if (!f) return fallback;
                            const expr = objectField(opts, field);
                            const known = expr && knownColor3(expr);
                            if (known) {
                                return `${typeName}{${known.map(floatLiteral).join(", ")}}`;
                            }
                            return `${typeName}{${runtimeColor3Lanes(f, () =>
                                f.fail(
                                    `createFogVolume ${field} must be a 3-tuple.`,
                                ),
                            ).join(", ")}}`;
                        };
                        const maxD = bag.field?.("maxDensity");
                        const densityCpp = optNum("density", "0.0");
                        const maxDensityCpp = maxD
                            ? spelledNumber(maxD, "maxDensity")
                            : densityCpp;
                        const fadeField = bag.field?.("distanceFade");
                        const fadeCpp = fadeField
                            ? `bbl::set_fog_volume_options_distance_fade(o, ${fadeField.cpp});`
                            : "";
                        const boundsField = bag.field?.("bounds");
                        let boundsCpp = "";
                        if (boundsField) {
                            const minF = boundsField.field?.("min");
                            const maxF = boundsField.field?.("max");
                            if (minF && maxF) {
                                boundsCpp =
                                    `o.has_bounds = true; ` +
                                    `o.bounds_min = bbl::Vec3{${runtimeColor3Lanes(minF, () => minF.fail("FogVolume bounds.min must be a 3-tuple.")).join(", ")}}; ` +
                                    `o.bounds_max = bbl::Vec3{${runtimeColor3Lanes(maxF, () => maxF.fail("FogVolume bounds.max must be a 3-tuple.")).join(", ")}};`;
                            }
                        }
                        const maskBag = bag.field?.("densityMask");
                        let maskCpp = "";
                        if (maskBag) {
                            const texF = maskBag.field?.("texture");
                            if (!texF) {
                                return maskBag.fail(
                                    "createFogVolume densityMask requires texture.",
                                );
                            }
                            const tilF = maskBag.field?.("tiling");
                            const offF = maskBag.field?.("offset");
                            const tilCpp = tilF
                                ? `bbl::Vec3{${runtimeColor3Lanes(tilF, () => tilF.fail("densityMask.tiling must be a 3-tuple.")).join(", ")}}`
                                : "bbl::Vec3{1.0f, 1.0f, 1.0f}";
                            const offCpp = offF
                                ? `bbl::Vec3{${runtimeColor3Lanes(offF, () => offF.fail("densityMask.offset must be a 3-tuple.")).join(", ")}}`
                                : "bbl::Vec3{0.0f, 0.0f, 0.0f}";
                            const texCpp =
                                texF.handle === "texture"
                                    ? texF.cpp
                                    : (texF.asHandle?.("texture") ??
                                      texF.fail(
                                          "densityMask.texture must be a Texture3D.",
                                      ));
                            maskCpp =
                                `o.density_mask_texture = ${texCpp}; ` +
                                `o.density_mask_tiling = ${tilCpp}; ` +
                                `o.density_mask_offset = ${offCpp};`;
                        }
                        return (
                            `bbl::create_fog_volume(${engine}, [&]() { ` +
                            `bbl::FogVolumeOptions o; ` +
                            `o.name = ${optStr("name", 'std::string("fog-volume")')}; ` +
                            `o.shape = ${optStr("shape", 'std::string("box")')}; ` +
                            `o.size = ${optVec3("size", "bbl::Vec3{1.0f, 1.0f, 1.0f}", "bbl::Vec3")}; ` +
                            `o.space = ${optStr("space", 'std::string("world")')}; ` +
                            `o.enabled = ${optBool("enabled", "true")}; ` +
                            `o.density = ${densityCpp}; ` +
                            `o.max_density = ${maxDensityCpp}; ` +
                            `o.albedo = ${optVec3("albedo", "bbl::Color3{1.0f, 1.0f, 1.0f}", "bbl::Color3")}; ` +
                            `o.height = ${optNum("height", "0.0")}; ` +
                            `o.height_falloff = ${optNum("heightFalloff", "0.0")}; ` +
                            `o.edge_fade = ${optNum("edgeFade", "0.0")}; ` +
                            `o.blend_mode = ${optStr("blendMode", 'std::string("additive")')}; ` +
                            `${boundsCpp} ${fadeCpp} ${maskCpp} ` +
                            `o.density_source_name = ${JSON.stringify(densitySource?.functionName ?? "")}; ` +
                            `o.density_uniform_float_count = ${densitySource?.uniformFloatCount ?? 0}u; ` +
                            densityWriteUniformsCpp(
                                bag.field?.("densitySource"),
                                densitySource?.uniformFloatCount ?? 0,
                            ) +
                            `return o; }())`
                        );
                    },
                    { features: ["renderer:volumetric-fog-volumes"] },
                ),
            );
            return {
                kind: "fog-volume",
                ...(maskKey !== undefined ? { maskKey } : {}),
                ...(densitySource !== undefined ? { densitySource } : {}),
            };
        }
        case "enableVolumetricFogVolumes": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(state, "renderer:volumetric-fog-volumes", call.node);
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogVolumes requires a VolumetricFog handle.",
                );
            }
            const volsArg =
                argument(call, 1) ??
                refuse(
                    call.node,
                    "enableVolumetricFogVolumes takes a volumes array.",
                );
            const volsExpr = unview(volsArg);
            const reachedVols: Extract<Reached, { kind: "fog-volume" }>[] = [];
            if (volsExpr.kind === "array") {
                for (const el of volsExpr.elements) {
                    if (el.spread) {
                        refuse(
                            volsArg.node,
                            "enableVolumetricFogVolumes does not support spread elements yet.",
                        );
                    }
                    const r = state.walk.runtimeValue(el.value);
                    if (r?.kind === "fog-volume") reachedVols.push(r);
                    else
                        refuse(
                            el.value.node,
                            "enableVolumetricFogVolumes elements must be known FogVolume handles.",
                        );
                }
            } else {
                refuse(
                    volsArg.node,
                    "enableVolumetricFogVolumes requires an array literal of known FogVolume handles.",
                );
            }
            const masks = new Set<Reached | string>();
            const sources: {
                shader: string;
                functionName: string;
                includes?: readonly string[];
                uniformFloatCount: number;
            }[] = [];
            for (const v of reachedVols) {
                if (v.maskKey !== undefined) masks.add(v.maskKey);
                if (v.densitySource) sources.push(v.densitySource);
            }
            fogArg.builder.volumes = {
                count: reachedVols.length,
                maskCount: masks.size,
                sources,
            };
            fogArg.builder.densityMaskCount = masks.size;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, reachedVols.length, masks.size),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const volsCpp = at(1).cpp;
                        const enableCall = `bbl::enable_volumetric_fog_volumes(${engine}, ${fogCpp}, bbl::ir::engine_handles<bbl::FogVolumeHandle>(${volsCpp}, "a fog volume"))`;
                        if (!fogArg.builder.variantPrograms) {
                            return enableCall;
                        }
                        const selectVolsCpp = fogVariantSelectorCpp(
                            fogArg.builder.variantPrograms,
                            "fog_rec.ray_distance_sampling",
                            "fog_rec.temporal_reprojection",
                            `bbl::light_shadow_filter_index(${engine}, fog_rec.sun)`,
                            "-1",
                            "true",
                        );
                        return `[&]() { const auto fog_h = ${fogCpp}; bbl::enable_volumetric_fog_volumes(${engine}, fog_h, bbl::ir::engine_handles<bbl::FogVolumeHandle>(${volsCpp}, "a fog volume")); const auto& fog_rec = bbl::handle_at(${engine}.volumetric_fogs, fog_h); bbl::set_volumetric_fog_program_id(${engine}, fog_h, ${selectVolsCpp}); }()`;
                    },
                    {
                        features: [
                            "renderer:volumetric-fog",
                            "renderer:volumetric-fog-volumes",
                        ],
                    },
                ),
            );
            return undefined;
        }
        case "enableVolumetricFogLights": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(state, "renderer:volumetric-fog-lights", call.node);
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogLights requires a VolumetricFog handle.",
                );
            }
            const lightsArg =
                argument(call, 1) ??
                refuse(
                    call.node,
                    "enableVolumetricFogLights takes a lights array.",
                );
            const lightsExpr = unview(lightsArg);
            const selectedLights: Array<{
                readonly kind: "directional" | "point" | "spot" | "hemispheric";
                readonly falloff: "standard" | "physical";
                readonly shadowType: "none" | "esm" | "pcf" | "csm";
            }> = [];
            if (lightsExpr.kind !== "array") {
                refuse(
                    lightsArg.node,
                    "enableVolumetricFogLights requires an array literal of light entries.",
                );
            }
            for (const el of lightsExpr.elements) {
                if (el.spread) {
                    refuse(
                        lightsArg.node,
                        "enableVolumetricFogLights does not support spread elements yet.",
                    );
                }
                const lightField = objectField(el.value, "light");
                const lightReached = lightField
                    ? state.walk.runtimeValue(lightField)
                    : undefined;
                if (lightReached?.kind !== "light") {
                    refuse(
                        el.value.node,
                        "enableVolumetricFogLights entry.light must be a known light handle.",
                    );
                }
                const kind = lightReached.value.lightKind;
                if (
                    kind !== "directional" &&
                    kind !== "point" &&
                    kind !== "spot" &&
                    kind !== "hemispheric"
                ) {
                    refuse(
                        el.value.node,
                        `enableVolumetricFogLights does not support light kind '${kind ?? "unknown"}'.`,
                    );
                }
                const falloffField = objectField(el.value, "falloff");
                const falloffVal =
                    falloffField && generationValue(falloffField);
                const falloff =
                    falloffVal === "physical" ? "physical" : "standard";
                const sgIndex =
                    lightReached.value.lightIdentity?.shadowGeneratorIndex;
                const shadowsField = objectField(el.value, "shadows");
                const shadowsVal = shadowsField
                    ? generationValue(shadowsField)
                    : undefined;
                const shadowsEnabled =
                    typeof shadowsVal === "boolean"
                        ? shadowsVal
                        : sgIndex !== undefined;
                const shadowType: "none" | "esm" | "pcf" | "csm" =
                    shadowsEnabled && sgIndex !== undefined
                        ? state.sceneManifest.shadowGeneratorFilter(sgIndex)
                        : "none";
                selectedLights.push({ kind, falloff, shadowType });
            }
            fogArg.builder.selectedLights = selectedLights;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        selectedLights
                            .map(
                                (s) => `${s.kind}:${s.falloff}:${s.shadowType}`,
                            )
                            .join(","),
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const lightsCpp = at(1).cpp;
                        return (
                            `bbl::enable_volumetric_fog_lights(${engine}, ${fogCpp}, ` +
                            `[&](const bbl::ir::Value& arr) { ` +
                            `const auto* list = arr.get_if<bbl::ir::Array<bbl::ir::Value>>(); ` +
                            `std::vector<bbl::VolumetricFogLightEntry> entries; ` +
                            `if (list) { ` +
                            `entries.reserve(list->size()); ` +
                            `for (const auto& item : *list) { ` +
                            `bbl::VolumetricFogLightEntry e{}; ` +
                            `e.light = bbl::ir::unbox_engine<bbl::LightHandle>(bbl::ir::get(item, "light"), "a volumetric fog light"); ` +
                            `const auto rs = bbl::ir::get(item, "radianceScale"); ` +
                            `e.radiance_scale = bbl::ir::is_nullish(rs) ? 1.0 : bbl::ir::to_number(rs); ` +
                            `const auto sh = bbl::ir::get(item, "shadows"); ` +
                            `e.has_explicit_shadows = !bbl::ir::is_nullish(sh); ` +
                            `e.shadows = e.has_explicit_shadows ? bbl::ir::truthy(sh) : false; ` +
                            `const auto fo = bbl::ir::get(item, "falloff"); ` +
                            `e.falloff_physical = !bbl::ir::is_nullish(fo) && bbl::ir::to_string(fo) == "physical"; ` +
                            `entries.push_back(e); ` +
                            `} } return entries; }(${lightsCpp}))`
                        );
                    },
                    {
                        features: [
                            "renderer:volumetric-fog",
                            "renderer:volumetric-fog-lights",
                        ],
                    },
                ),
            );
            return undefined;
        }
        case "enableVolumetricFogClusteredLights": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(state, "renderer:volumetric-fog-clustered", call.node);
            reachFeature(state, "light:clustered", call.node);
            const fogArg = args[0];
            const containerArg = args[1];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogClusteredLights requires a VolumetricFog handle.",
                );
            }
            if (containerArg?.kind !== "clustered-light-container") {
                refuse(
                    call.node,
                    "enableVolumetricFogClusteredLights requires a clustered light container.",
                );
            }
            const optsArg = argument(call, 2);
            const falloffField = optsArg && objectField(optsArg, "falloff");
            const falloffVal = falloffField && generationValue(falloffField);
            const falloff: "gltf" | "standard" =
                falloffVal === "standard" ? "standard" : "gltf";
            fogArg.builder.clusteredLights = {
                hasSpots: containerArg.state.hasSpots,
                falloff,
            };
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, containerArg.state.hasSpots, falloff),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const containerCpp = at(1).cpp;
                        const optsOp = operands[2];
                        const rsField = optsOp?.field?.("radianceScale");
                        const rsCpp = rsField
                            ? spelledNumber(rsField, "radianceScale")
                            : "1.0";
                        return `bbl::enable_volumetric_fog_clustered_lights(${engine}, ${fogCpp}, ${containerCpp}, ${rsCpp}, ${falloff === "standard" ? "true" : "false"})`;
                    },
                    {
                        features: [
                            "renderer:volumetric-fog",
                            "renderer:volumetric-fog-clustered",
                            "light:clustered",
                        ],
                    },
                ),
            );
            return undefined;
        }
        case "enableVolumetricFogTransparency": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(
                state,
                "renderer:volumetric-fog-transparency",
                call.node,
            );
            const fogArg = args[0];
            if (fogArg?.kind !== "volumetric-fog") {
                refuse(
                    call.node,
                    "enableVolumetricFogTransparency requires a VolumetricFog handle.",
                );
            }
            state.sceneManifest.recordVolumetricFogTransparency();
            return undefined;
        }
        case "enablePcfReceiverPlaneBias": {
            reachFeature(state, "shadow:pcf", call.node);
            reachFeature(state, "shadow:pcf-receiver-plane-bias", call.node);
            const genArg = args[0];
            if (genArg?.kind !== "shadow-generator") {
                refuse(
                    call.node,
                    "enablePcfReceiverPlaneBias requires a PCF shadow generator handle.",
                );
            }
            state.sceneManifest.recordShadowGeneratorReceiverPlaneBias(
                genArg.index,
            );
            return undefined;
        }
        case "splitLinearSceneTasks": {
            reachFeature(state, "frame-graph:resources", call.node);
            reachFeature(state, "renderer:volumetric-fog", call.node);
            return { kind: "linear-scene-tasks" };
        }
        case "createMsaaResolveTask": {
            for (const feature of frameGraphTaskFeatures(true))
                reachFeature(state, feature, call.node);
            const opts =
                argument(call, 0) ??
                refuse(call.node, "createMsaaResolveTask takes its config.");
            if (objectField(opts, "depth"))
                reachFeature(state, "frame-graph:depth-resolve", call.node);
            const srcField = objectField(opts, "sourceTexture");
            if (srcField)
                renderTargetSlot(
                    state,
                    srcField,
                    "createMsaaResolveTask sourceTexture",
                );
            const nameField = objectField(opts, "name");
            const taskName =
                nameField && typeof generationValue(nameField) === "string"
                    ? (generationValue(nameField) as string)
                    : "msaa-resolve";
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, taskName),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const bag = at(0);
                        const scene = operands[2]?.cpp ?? "bbl::Scene{}";
                        const srcF = bag.field?.("sourceTexture");
                        const srcCpp =
                            srcF?.handle === "render-target"
                                ? srcF.cpp
                                : (srcF?.asHandle?.("render-target") ??
                                  bag.fail(
                                      "createMsaaResolveTask requires sourceTexture.",
                                  ));
                        const nameF = bag.field?.("name");
                        const nameCpp = nameF
                            ? (nameF.text?.() ??
                              (nameF.boxed
                                  ? `bbl::ir::to_string(${nameF.boxed()})`
                                  : stringLiteral(taskName)))
                            : stringLiteral(taskName);
                        const depthF = bag.field?.("depth");
                        const depthCpp = depthF
                            ? (depthF.boolean?.() ??
                              (depthF.boxed
                                  ? `bbl::ir::truthy(${depthF.boxed()})`
                                  : depthF.cpp))
                            : "false";
                        return (
                            `bbl::create_msaa_resolve_task(${engine}, ${scene}, [&]() { ` +
                            `bbl::MsaaResolveTaskOptions o; ` +
                            `o.name = ${nameCpp}; ` +
                            `o.source_texture = ${srcCpp}; ` +
                            `o.resolve_depth = ${depthCpp}; ` +
                            `return o; }())`
                        );
                    },
                    { features: ["frame-graph:resources"] },
                ),
            );
            return { kind: "msaa-resolve-task" };
        }
        case "createVolumetricFogDustTask": {
            reachFeature(state, "renderer:volumetric-fog", call.node);
            reachFeature(state, "frame-graph:resources", call.node);
            state.sceneManifest.recordVolumetricFogDust();
            const fogArg = args[0];
            if (fogArg?.kind === "volumetric-fog") {
                fogArg.builder.dust = true;
            }
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const fogCpp = at(0).cpp;
                        const bag = operands[1];
                        const nameF = bag?.field?.("name");
                        const nameCpp = nameF
                            ? (nameF.text?.() ??
                              (nameF.boxed
                                  ? `bbl::ir::to_string(${nameF.boxed()})`
                                  : stringLiteral("volumetric-fog-dust")))
                            : stringLiteral("volumetric-fog-dust");
                        const optNum = (field: string, fallback: string) => {
                            const f = bag?.field?.(field);
                            return f ? spelledNumber(f, field) : fallback;
                        };
                        const driftF = bag?.field?.("drift");
                        const driftCpp = driftF
                            ? `const bbl::ir::Value dv = ${driftF.boxed?.() ?? driftF.cpp}; ` +
                              `if (!bbl::ir::is_nullish(dv)) { ` +
                              `o.drift = {bbl::ir::to_number(bbl::ir::get(dv, "0")), ` +
                              `bbl::ir::to_number(bbl::ir::get(dv, "1")), ` +
                              `bbl::ir::to_number(bbl::ir::get(dv, "2"))}; } `
                            : "";
                        return (
                            `bbl::create_volumetric_fog_dust_task(${engine}, [&]() { ` +
                            `bbl::VolumetricFogDustTaskOptions o; ` +
                            `o.name = ${nameCpp}; ` +
                            `o.fog = ${fogCpp}; ` +
                            `o.count = ${optNum("count", "16384.0")}; ` +
                            `o.radius = ${optNum("radius", "8.0")}; ` +
                            `o.size = ${optNum("size", "0.003")}; ` +
                            `o.intensity = ${optNum("intensity", "8.0")}; ` +
                            driftCpp +
                            `o.turbulence = ${optNum("turbulence", "0.05")}; ` +
                            `o.twinkle = ${optNum("twinkle", "0.6")}; ` +
                            `o.time_scale = ${optNum("timeScale", "1.0")}; ` +
                            `o.time = ${optNum("time", "0.0")}; ` +
                            `return o; }())`
                        );
                    },
                    {
                        features: [
                            "renderer:volumetric-fog",
                            "frame-graph:resources",
                        ],
                    },
                ),
            );
            return { kind: "volumetric-fog-dust-task" };
        }
        case "enableLightCookie": {
            reachFeature(state, "light:cookie", call.node);
            state.sceneManifest.recordLightCookies();
            if (args[0]?.kind === "scene") {
                state.lightCookieScenes.add(args[0].value);
            } else {
                state.hasUnknownLightCookieScene = true;
            }
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const sceneCpp = at(0).cpp;
                        const lightCpp = at(1).cpp;
                        const bag = at(2);
                        const boxed = bag.boxed?.() ?? bag.cpp;
                        return (
                            `bbl::enable_light_cookie(${engine}, ${sceneCpp}, ${lightCpp}, [&]() { ` +
                            `bbl::LightCookieOptions o; ` +
                            `const bbl::ir::Value b = ${boxed}; ` +
                            `const auto read_v3 = [](const bbl::ir::Value& v, bbl::Vec3d fb) -> bbl::Vec3d { ` +
                            `if (bbl::ir::is_nullish(v)) return fb; ` +
                            `return bbl::Vec3d{bbl::ir::to_number(bbl::ir::get(v, "0")), bbl::ir::to_number(bbl::ir::get(v, "1")), bbl::ir::to_number(bbl::ir::get(v, "2"))}; }; ` +
                            `const auto tex = bbl::ir::get(b, "texture"); ` +
                            `if (const auto th = bbl::ir::engine_handle_if<bbl::StoredTexture>(tex)) o.texture = *th; ` +
                            `o.position = read_v3(bbl::ir::get(b, "position"), o.position); ` +
                            `o.right = read_v3(bbl::ir::get(b, "right"), o.right); ` +
                            `o.up = read_v3(bbl::ir::get(b, "up"), o.up); ` +
                            `const auto uv = bbl::ir::get(b, "uvRect"); ` +
                            `if (!bbl::ir::is_nullish(uv)) { ` +
                            `o.uv_rect = {bbl::ir::to_number(bbl::ir::get(uv, "0")), bbl::ir::to_number(bbl::ir::get(uv, "1")), bbl::ir::to_number(bbl::ir::get(uv, "2")), bbl::ir::to_number(bbl::ir::get(uv, "3"))}; } ` +
                            `const auto col = bbl::ir::get(b, "color"); ` +
                            `if (!bbl::ir::is_nullish(col)) { ` +
                            `o.color = bbl::Color3{static_cast<float>(bbl::ir::to_number(bbl::ir::get(col, "0"))), static_cast<float>(bbl::ir::to_number(bbl::ir::get(col, "1"))), static_cast<float>(bbl::ir::to_number(bbl::ir::get(col, "2")))}; } ` +
                            `const auto gs = bbl::ir::get(b, "gammaSpace"); ` +
                            `if (!gs.is<bbl::ir::Undefined>()) o.gamma_space = bbl::ir::truthy(gs); ` +
                            `return o; }())`
                        );
                    },
                    {},
                ),
            );
            return { kind: "light-cookie" };
        }
        // Its options, each a value generation knows; its skybox
        // refuses after a rotation.
        case "addDdsEnvironmentBackground": {
            texturedSkybox(
                state,
                args[0],
                call.node,
                ENVIRONMENT_ROTATION.laterSkyboxRefusal,
            );
            const options = argument(call, 1);
            const object = options && unview(options);
            if (!options || object?.kind !== "object")
                return refuse(
                    call.node,
                    "addDdsEnvironmentBackground's options are an object literal here.",
                );
            const names: readonly string[] =
                DDS_ENVIRONMENT_BACKGROUND_OPTIONS.names;
            if (
                object.layout.fields.some(
                    (field) => !names.includes(field.name),
                )
            )
                refuse(
                    options.node,
                    DDS_ENVIRONMENT_BACKGROUND_OPTIONS.refusal,
                );
            const known = (name: string) => {
                const field = objectField(options, name);
                return field && generationValue(field);
            };
            const text = (name: string): string => {
                const value = known(name);
                return typeof value === "string"
                    ? value
                    : refuse(
                          options.node,
                          value === undefined
                              ? DDS_ENVIRONMENT_BACKGROUND_OPTIONS.required(
                                    name,
                                )
                              : `addDdsEnvironmentBackground's ${name} is a string generation knows here.`,
                      );
            };
            const size = known("skyboxSize");
            const noise = known("enableNoise");
            if (noise !== undefined && typeof noise !== "boolean")
                refuse(
                    options.node,
                    "addDdsEnvironmentBackground's enableNoise is a boolean generation knows here.",
                );
            state.prepared.set(
                options,
                ddsEnvironmentBackgroundOptionsCpp(state.assetRegistry, {
                    groundTextureUrl: text("groundTextureUrl"),
                    skyboxUrl: text("skyboxUrl"),
                    skyboxSize:
                        typeof size === "number"
                            ? doubleLiteral(size)
                            : refuse(
                                  options.node,
                                  size === undefined
                                      ? DDS_ENVIRONMENT_BACKGROUND_OPTIONS.required(
                                            "skyboxSize",
                                        )
                                      : "addDdsEnvironmentBackground's skyboxSize is a number generation knows here.",
                              ),
                    enableNoise:
                        typeof noise === "boolean"
                            ? noise
                            : DDS_ENVIRONMENT_BACKGROUND_OPTIONS.enableNoise,
                }),
            );
            return undefined;
        }
        case "loadHdrEnvironment": {
            const urlArg = argument(call, 1);
            const { value, url } =
                args[1]?.kind === "fetched-url" && urlArg
                    ? { value: urlArg, url: args[1].url }
                    : knownString(state, call, 1, name);
            const options = argument(call, 2);
            const known = hdrEnvironmentOptions(options, call.node);
            const refusal = hdrEnvironmentRefusal(known);
            if (refusal)
                refuse(
                    (refusal.site === "faceSize" && options
                        ? objectField(options, "faceSize")
                        : undefined
                    )?.node ??
                        options?.node ??
                        call.node,
                    refusal.message,
                );
            if (known.useCubemapSkybox)
                texturedSkybox(
                    state,
                    args[0],
                    call.node,
                    ENVIRONMENT_ROTATION.laterHdrSkyboxRefusal,
                );
            const load = hdrEnvironmentLoad(state.assetRegistry, url, known);
            for (const feature of load.features)
                reachFeature(state, feature, call.node);
            state.prepared.set(value, load.options);
            return undefined;
        }
        case "loadDdsEnvironment": {
            const { value, url } = knownString(state, call, 1, name);
            const load = ddsEnvironmentLoad(
                state.assetRegistry,
                url,
                ddsEnvironmentBrdfUrl(argument(call, 2), call.node),
            );
            for (const feature of load.features)
                reachFeature(state, feature, call.node);
            state.prepared.set(value, load.options);
            return undefined;
        }
        // The options a value at run time, their brdf a URL generation
        // knows and packages.
        case "loadProceduralSkyEnvironment": {
            const options = argument(call, 1);
            const brdf = options && finalObjectField(options, "brdfUrl");
            const url = brdf && generationValue(brdf);
            if (typeof url !== "string")
                return refuse(
                    options?.node ?? call.node,
                    "loadProceduralSkyEnvironment's brdfUrl is a URL generation knows, which nothing after it replaces, here.",
                );
            const brdfPath = assetPathCpp(
                state.assetRegistry.registerAsset(url, "texture").output,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, brdfPath),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const boxed =
                            at(1).boxed?.() ??
                            at(1).fail(
                                "Procedural sky options are held as a value here.",
                            );
                        return `bbl::ir::promise_boxed(bbl::load_procedural_sky_environment(${at(0).cpp}, ${proceduralSkyOptionsFromValueCpp(boxed)}, ${brdfPath}))`;
                    },
                ),
            );
            return undefined;
        }
        case "loadEnvironment": {
            const urlArg = argument(call, 1);
            let knownUrl:
                GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined;
            if (urlArg) {
                let compileError: CompileError | undefined;
                const trial = trialRefusals(() => {
                    try {
                        return generationUrl(state, urlArg);
                    } catch (error) {
                        if (error instanceof CompileError) {
                            compileError = error;
                            return UNKNOWN_AT_GENERATION;
                        }
                        throw error;
                    }
                });
                if (
                    compileError === undefined &&
                    trial.refusals.length === 0 &&
                    !trial.stopped
                ) {
                    knownUrl = trial.value;
                } else if (
                    (mirrorPublicDirUrls(state.options, "env")?.length ?? 0) > 0
                ) {
                    knownUrl = undefined;
                } else if (compileError !== undefined) {
                    throw compileError;
                } else {
                    knownUrl = commitRefusals(trial);
                }
            }
            let dynamicEnvUrls: readonly string[] | undefined;
            if (typeof knownUrl !== "string") {
                if (urlArg) {
                    const selTrial = trialRefusals(() => {
                        try {
                            return selectedUrls(state, urlArg);
                        } catch (error) {
                            if (error instanceof CompileError) return undefined;
                            throw error;
                        }
                    });
                    if (
                        selTrial.refusals.length === 0 &&
                        !selTrial.stopped &&
                        selTrial.value &&
                        selTrial.value.length > 0
                    ) {
                        dynamicEnvUrls = selTrial.value;
                    }
                }
                dynamicEnvUrls ??= mirrorPublicDirUrls(state.options, "env");
            }
            const url =
                typeof knownUrl === "string"
                    ? knownUrl
                    : dynamicEnvUrls && dynamicEnvUrls.length > 0
                      ? dynamicEnvUrls[0]!
                      : knownString(state, call, 1, name).url;
            const value = urlArg!;
            // A brdfUrl only the run knows (a worker's message's): one
            // of the packaged files it may select (`selectedUrls`), else
            // of those the module-relative asset helper names
            // (`moduleRelativeAssetUrls`), else packaged publicDir textures.
            const options = argument(call, 2);
            const brdf = options && finalObjectField(options, "brdfUrl");
            const brdfUrls =
                brdf && typeof generationValue(brdf) !== "string"
                    ? (() => {
                          const selected = selectedUrls(state, brdf);
                          if (selected && selected.length > 0) return selected;
                          const moduleUrls = moduleRelativeAssetUrls(
                              state.program,
                          ).filter(
                              (each) =>
                                  imageCodecForFileName(each) !== undefined,
                          );
                          if (moduleUrls.length > 0) return moduleUrls;
                          return (
                              mirrorPublicDirUrls(state.options, "texture") ??
                              []
                          );
                      })()
                    : undefined;
            const known = environmentOptions(
                options,
                call.node,
                brdfUrls !== undefined,
            );
            const load = environmentLoad(state.assetRegistry, url, known);
            for (const feature of load.features)
                reachFeature(state, feature, call.node);
            if (load.hasEnvironmentSkybox)
                texturedSkybox(
                    state,
                    args[0],
                    call.node,
                    ENVIRONMENT_ROTATION.laterSkyboxRefusal,
                );
            if (brdfUrls || dynamicEnvUrls) {
                if (brdfUrls && brdfUrls.length === 0)
                    refuse(
                        brdf!.node,
                        "loadEnvironment's brdfUrl selects no packaged file here.",
                    );
                const brdfTable = brdfUrls
                    ? packagedAssetTableCpp(
                          brdfUrls.map((each) => ({
                              key: each,
                              output: state.assetRegistry.registerAsset(
                                  packagedModuleUrl(each),
                                  "texture",
                              ).output,
                          })),
                          stringLiteral,
                      )
                    : undefined;
                const envTable = dynamicEnvUrls
                    ? packagedAssetTableCpp(
                          dynamicEnvUrls.map((each) => ({
                              key: each,
                              output: state.assetRegistry.registerAsset(
                                  packagedModuleUrl(each),
                                  "environment",
                              ).output,
                          })),
                          stringLiteral,
                      )
                    : undefined;
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            url,
                            envTable ?? null,
                            brdfTable ?? null,
                            known.groundTextureUrl,
                            known.skyboxUrl,
                            known.skyboxSize,
                            known.brdfUrl,
                            known.skipSkybox,
                            known.skipGround,
                        ),
                        (engine, operands) => {
                            const at = spelledOperand(call, name, operands);
                            const selectedBrdf = brdfTable
                                ? (at(2).field?.("brdfUrl")?.text?.() ??
                                  refuse(
                                      call.node,
                                      "loadEnvironment's brdfUrl is a string here.",
                                  ))
                                : undefined;
                            const selectedEnv = envTable
                                ? (at(1).text?.() ??
                                  refuse(
                                      call.node,
                                      "loadEnvironment's url is a string here.",
                                  ))
                                : undefined;
                            return spellEngineOperation(reached, engine, [
                                at(0).cpp,
                                environmentLoad(state.assetRegistry, url, {
                                    ...known,
                                    ...(envTable && selectedEnv
                                        ? {
                                              environmentPathCpp:
                                                  packagedAssetLookupCpp(
                                                      envTable,
                                                      selectedEnv,
                                                  ),
                                          }
                                        : {}),
                                    ...(brdfTable && selectedBrdf
                                        ? {
                                              brdfPathCpp:
                                                  packagedAssetLookupCpp(
                                                      brdfTable,
                                                      selectedBrdf,
                                                  ),
                                          }
                                        : {}),
                                }).initializer,
                            ]);
                        },
                        { features: load.features },
                    ),
                );
                return {
                    kind: "environment",
                    source: load.environmentAsset.source,
                    call,
                    initializer: load.initializer,
                };
            }
            state.prepared.set(value, load.initializer);
            return {
                kind: "environment",
                source: load.environmentAsset.source,
                call,
                initializer: load.initializer,
            };
        }
        // The scene's Y rotation, in run order: refused where a visible
        // textured skybox loaded before it (`ENVIRONMENT_ROTATION`).
        case "setEnvironmentRotation": {
            const environment = sceneEnvironment(state, args[0], call.node);
            if (environment.textured)
                refuse(call.node, ENVIRONMENT_ROTATION.texturedSkyboxRefusal);
            environment.rotated = true;
            return undefined;
        }
        // The velocity of a geometry task's views, which composition reads
        // at registration (`GEOMETRY_VELOCITY`).
        case "enableGeometryVelocity": {
            const [task] = args;
            if (task?.kind !== "geometry-task")
                return refuse(
                    call.node,
                    "enableGeometryVelocity requires a createGeometryRendererTask task.",
                );
            const options = argument(call, 1);
            const known = options ? generationValue(options) : {};
            if (
                !isGenerationRecord(known) ||
                Object.keys(known).some((name) => name !== "previousDepth") ||
                (known.previousDepth !== undefined &&
                    typeof known.previousDepth !== "boolean")
            )
                return refuse(
                    options?.node ?? call.node,
                    "enableGeometryVelocity's options are an object generation knows, of a boolean previousDepth.",
                );
            const previousDepth = known.previousDepth === true;
            const refusal = GEOMETRY_VELOCITY.refusal(
                task.manifest,
                previousDepth,
            );
            if (refusal) return refuse(call.node, refusal);
            if (state.registered || state.started)
                return refuse(call.node, GEOMETRY_VELOCITY.lateRefusal);
            state.sceneManifest.recordGeometryVelocity(
                task.manifest,
                previousDepth,
                call.node,
            );
            reachFeature(state, GEOMETRY_VELOCITY.feature, call.node);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, previousDepth),
                    (engine, [operand]) =>
                        GEOMETRY_VELOCITY.cpp(
                            engine,
                            operand?.cpp ??
                                refuse(
                                    call.node,
                                    "enableGeometryVelocity takes its task.",
                                ),
                            previousDepth,
                        ),
                    { features: [GEOMETRY_VELOCITY.feature] },
                ),
            );
            return undefined;
        }
        case "createGeometryRendererTask": {
            const options =
                argument(call, 0) ??
                refuse(
                    call.node,
                    "createGeometryRendererTask takes its descriptor.",
                );
            const descriptor = reachedTaskDescriptor(options, (value, name) =>
                pinnedEnumArgument(state, value, name),
            );
            const decided = decideGeometryRendererTask(
                descriptor,
                state.sceneManifest.geometryOutputTasks.length,
            );
            state.sceneManifest.recordGeometryOutputTask(decided.manifest);
            const target = objectField(options, "targetTexture");
            if (target)
                renderTargetSlot(
                    state,
                    target,
                    "A geometry renderer task's targetTexture",
                );
            const targets = namedTargets(state, options, descriptor);
            const samples = knownSampleCount(
                state,
                objectField(options, "samples"),
                options.node,
            );
            const hasMeshes = objectField(options, "meshes") !== undefined;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        decided.manifest.shaderIndex,
                        decided.manifest.attachments,
                        decided.manifest.emitColor,
                        [...targets],
                        samples,
                        hasMeshes,
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const base = decided.cpp(
                            spelledTaskDescriptor(at(0), targets, {
                                sampleCount: () => `${samples}u`,
                            }),
                        );
                        const optsCpp = hasMeshes
                            ? `[&]() { auto o = ${base}; o.meshes = bbl::ir::unbox_mesh_array(${
                                  at(0).field?.("meshes")?.boxed?.() ??
                                  at(0).fail(
                                      "Geometry renderer task meshes must be an array.",
                                  )
                              }); return o; }()`
                            : base;
                        return geometryRendererTaskCpp(
                            engine,
                            at(2).cpp,
                            optsCpp,
                        );
                    },
                ),
            );
            return { kind: "geometry-task", manifest: decided.manifest };
        }
        // An SSAO task (`decideSsaoTask`): its depth a geometry task's, its normal a
        // geometry attachment the creation passes; its camera, textures
        // and engine spelled at run time.
        case "createSsaoTask": {
            const options =
                argument(call, 0) ??
                refuse(call.node, "createSsaoTask takes its descriptor.");
            if (!argument(call, 2))
                refuse(
                    call.node,
                    "createSsaoTask without a scene is not supported: the AO frame function reads the scene renderer's camera matrices.",
                );
            for (const feature of frameGraphTaskFeatures(true))
                reachFeature(state, feature, call.node);
            reachFeature(state, "renderer:ssao", call.node);
            const descriptor = reachedTaskDescriptor(options, (value, name) =>
                pinnedEnumArgument(state, value, name),
            );
            const temporal = decideSsaoTemporal(descriptor);
            // `velocityTexture`, a geometry attachment the factory samples.
            const temporalOptions = objectField(options, "temporal");
            const velocity =
                temporal.velocity && temporalOptions
                    ? objectField(temporalOptions, "velocityTexture")
                    : undefined;
            const velocityInput =
                velocity &&
                ssaoGeometryInput(
                    state,
                    velocity,
                    "createSsaoTask temporal.velocityTexture",
                    false,
                ).attachment;
            const depth =
                objectField(options, "depthTexture") ??
                refuse(options.node, "createSsaoTask requires a depthTexture.");
            if (
                pinnedHandleKind(depth.type) === "render-target" &&
                !taskTexture(state, depth)
            )
                refuse(
                    depth.node,
                    "createSsaoTask depthTexture as a scene render target is not lowered; pass a geometry renderer task's geometryDepthTexture.",
                );
            renderTextureSlot(state, depth, "createSsaoTask depthTexture", {
                sources: ["geometry-depth"],
            });
            const normal = objectField(options, "normalTexture");
            const normalInput =
                normal &&
                ssaoGeometryInput(
                    state,
                    normal,
                    "createSsaoTask normalTexture",
                    true,
                );
            if (!objectField(options, "camera"))
                refuse(options.node, "createSsaoTask requires a camera.");
            const manifest = decideSsaoTask(
                descriptor,
                {
                    ...(normalInput ? { normal: normalInput } : {}),
                    temporal,
                    ...(velocityInput ? { velocity: velocityInput } : {}),
                },
                state.sceneManifest.ssaoTasks.length,
            );
            state.sceneManifest.recordSsaoTask(manifest);
            if (normalInput && !normalInput.known)
                state.sceneManifest.recordSsaoLiveSetting("normal", manifest);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        manifest.taskIndex,
                        normalInput ? normalInput.known : null,
                        velocityInput !== undefined,
                        temporal.runTimeHistorySamples,
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const spelled = spelledTaskDescriptor(at(0), new Set());
                        const normalField = () =>
                            at(0).field?.("normalTexture") ??
                            at(0).fail(
                                "The task's normalTexture is not spelled.",
                            );
                        const temporalBag = () =>
                            at(0).field?.("temporal") ??
                            at(0).fail("The task's temporal is not spelled.");
                        return SSAO_CALLS.task(
                            manifest.taskIndex,
                            engine,
                            spelled.texture("depthTexture", "sampled"),
                            !normalInput
                                ? "std::nullopt"
                                : normalInput.known
                                  ? spelled.texture("normalTexture", "sampled")
                                  : optionalRenderTextureValueCpp(
                                        normalField().boxed?.() ??
                                            normalField().fail(
                                                "The task's normalTexture is not held as a value.",
                                            ),
                                    ),
                            spelled.camera("camera"),
                            velocityInput
                                ? spelledTaskDescriptor(
                                      temporalBag(),
                                      new Set(),
                                  ).texture("velocityTexture", "sampled")
                                : "std::nullopt",
                            temporal.runTimeHistorySamples
                                ? spelled.number("temporal", "historySamples")
                                : "std::nullopt",
                        );
                    },
                    { features: ["renderer:ssao"] },
                ),
            );
            return { kind: "ssao-task", manifest };
        }
        case "enableSsaoHalfResolution":
        case "enableSsaoMotionPruning": {
            const [task] = args;
            if (task?.kind !== "ssao-task")
                return refuse(
                    call.node,
                    `${name} requires a createSsaoTask task.`,
                );
            const record =
                name === "enableSsaoHalfResolution"
                    ? "half-resolution"
                    : "motion-pruning";
            state.sceneManifest.recordSsaoEnabler(record, task.manifest);
            return {
                kind: `ssao-${record}`,
                manifest: task.manifest,
            };
        }
        case "enableSsaoTaa": {
            const [task] = args;
            if (task?.kind !== "ssao-task")
                return refuse(
                    call.node,
                    "enableSsaoTaa requires a createSsaoTask task.",
                );
            state.sceneManifest.recordSsaoEnabler("taa", task.manifest);
            return undefined;
        }
        case "resetSsaoTemporal":
            if (args[0]?.kind !== "ssao-temporal")
                refuse(
                    call.node,
                    "resetSsaoTemporal requires a createSsaoTask task's temporal settings.",
                );
            return undefined;
        // The pin's plugin appended to the scene's PBR materials so far
        // and every asset's (`recordScenePbrSsaoPlugin`).
        case "enablePbrSsao": {
            if (args[1]?.kind !== "ssao-task")
                return refuse(
                    call.node,
                    "enablePbrSsao requires a createSsaoTask task.",
                );
            const list = argument(call, 2);
            if (list)
                refuse(
                    list.node,
                    "enablePbrSsao's material list is not reached by the IR pipeline yet.",
                );
            const { plugin, binding } = ssaoPbrPlugin((message) =>
                refuse(call.node, message),
            );
            const id = state.sceneManifest.pbrPluginId(plugin);
            recordScenePbrSsaoPlugin(state.sceneManifest, id);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, binding, id),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return `bbl::ir::promise_void(${SSAO_CALLS.pbr(engine, at(0).cpp, at(1).cpp, "std::nullopt", binding, id)})`;
                    },
                ),
            );
            return undefined;
        }
        case "waitForGpuIdle":
            if (!state.facts.realm)
                refuse(
                    call.node,
                    "GPU completion requires a realm-owned engine.",
                );
            return undefined;
        case "createCopyToTextureTask": {
            const options =
                argument(call, 0) ??
                refuse(
                    call.node,
                    "createCopyToTextureTask takes its descriptor.",
                );
            const descriptor = reachedTaskDescriptor(options, (value, name) =>
                pinnedEnumArgument(state, value, name),
            );
            const decided = decideCopyTask(descriptor);
            state.sceneManifest.recordCopyTask(decided.name);
            const source = objectField(options, "sourceTexture");
            if (source)
                renderTextureSlot(state, source, "Frame-graph sourceTexture", {
                    sampling: "any",
                });
            const targets = namedTargets(state, options, descriptor);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        decided.computedName ? null : decided.name,
                        decided.hasViewport,
                        decided.owning,
                        [...targets],
                    ),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return copyToTextureTaskCpp(
                            engine,
                            at(2).cpp,
                            decided.cpp(
                                spelledTaskDescriptor(at(0), targets),
                                engine,
                            ),
                        );
                    },
                ),
            );
            return { kind: "copy-task" };
        }
        // A task of the kinds its record lowers (`FRAME_GRAPH_TASK_BUILD`).
        case "buildFrameGraphTask": {
            const kind = args[1]?.kind;
            return kind === "render-task" ||
                kind === "effect-task" ||
                kind === "copy-task" ||
                kind === "ssao-task"
                ? undefined
                : refuse(call.node, FRAME_GRAPH_TASK_BUILD.refusal);
        }
        // A render task's depth is a geometry task's own, or a render
        // target's, its resolve target a render target
        // (`compileRenderTaskOptions`).
        case "createRenderTask": {
            const options = argument(call, 0);
            const depth = options && objectField(options, "depth");
            if (depth)
                renderTextureSlot(state, depth, "Render task depth", {
                    sources: ["geometry-depth"],
                });
            const resolve = options && objectField(options, "rst");
            if (resolve)
                renderTargetSlot(state, resolve, "A render task's rst");
            const bag = args[0];
            const target =
                bag?.kind === "record" ? bag.fields.get("rt") : undefined;
            return {
                kind: "render-task",
                singleSample:
                    target?.kind === "render-target" &&
                    target.signature.samples === 1,
            };
        }
        // A retained render task's (`RENDER_TASK_MESH_REFRESH`).
        case "enableRenderTaskMeshRefresh": {
            const taskArg = argument(call, 0);
            if (
                args[0]?.kind === "render-task" ||
                (state.facts.realm &&
                    taskArg &&
                    isPinnedType(
                        state.checker.getNonNullableType(taskArg.type),
                        ["RenderTask"],
                    ))
            )
                return undefined;
            return refuse(
                call.node,
                RENDER_TASK_MESH_REFRESH.renderTaskRefusal,
            );
        }
        // A render task's own grab in the pin's raw mode
        // (`RENDER_TASK_TRANSMISSION`): `linear: false` generation knows.
        case "enableRenderTaskTransmission": {
            const taskArg = argument(call, 0);
            const knownTask =
                args[0]?.kind === "render-task" ? args[0] : undefined;
            if (
                !knownTask &&
                !(
                    state.facts.realm &&
                    taskArg &&
                    isPinnedType(
                        state.checker.getNonNullableType(taskArg.type),
                        ["RenderTask"],
                    )
                )
            )
                return refuse(
                    call.node,
                    RENDER_TASK_TRANSMISSION.renderTaskRefusal,
                );
            const options = argument(call, 2);
            const object = options && unview(options);
            if (object && object.kind !== "object")
                refuse(
                    object.node,
                    "Render-task transmission's options are an object literal here.",
                );
            if (object?.kind === "object")
                for (const field of object.layout.fields)
                    if (
                        !(
                            RENDER_TASK_TRANSMISSION.options as readonly string[]
                        ).includes(field.name)
                    )
                        refuse(
                            object.node,
                            RENDER_TASK_TRANSMISSION.optionsRefusal,
                        );
            const linear = options && objectField(options, "linear");
            if (!linear || generationValue(linear) !== false)
                refuse(
                    linear?.node ?? call.node,
                    RENDER_TASK_TRANSMISSION.linearRefusal,
                );
            if (!knownTask || !knownTask.singleSample)
                reachFeature(
                    state,
                    RENDER_TASK_TRANSMISSION.multisampledFeature,
                    call.node,
                );
            return undefined;
        }
        case "registerScene":
            // A scene presenting into an additional surface registers
            // through its default render task.
            if (args[0]?.kind === "scene" && args[0].surface) {
                for (const feature of DEFAULT_TASK_SCENE_REGISTRATION.features)
                    reachFeature(state, feature, call.node);
                state.storeSpellings.set(call, {
                    kind: STORE_SPELLING_KIND.defaultTaskSceneRegistration,
                });
            } else state.sceneRegistrations.push(call);
            if (!atRunTime) state.registered = true;
            registerSceneTopology(
                state.registeredTopologies,
                sceneValue(args[0]),
            );
            return undefined;
        case "registerSceneWithShadowSupport":
            if (!atRunTime) state.registered = true;
            registerSceneTopology(
                state.registeredTopologies,
                sceneValue(args[0]),
            );
            return undefined;
        case "startEngine":
            state.started = true;
            return undefined;
        default:
            return UNHANDLED_OPERATION;
    }
}
