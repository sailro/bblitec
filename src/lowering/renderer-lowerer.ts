import { resolve } from "node:path";
import { backgroundFactories } from "../pinned-background-factories.js";
import ts from "typescript";
import { materialShadowReceiverCpp } from "./material-shadow-receiver.js";
import { CameraLowerer } from "./camera-lowerer.js";
import { lowerCameraMatrixCaches } from "./camera-matrix-cache.js";
import { SceneUboLowerer } from "./scene-ubo-lowerer.js";
import { cameraChangeKeyHeader } from "./camera-change-key-lowerer.js";
import {
    lowerShaderSystemCache,
    lowerShaderSystemDependencyConstants,
    lowerShaderSystemMatrixRouting,
    lowerShaderSystemWriter,
    lowerShaderSystemBlockFinish,
    lowerShaderPacketCameraInitialization,
    shaderSystemLayouts,
} from "./shader-system-cache.js";
import { renderTaskShaderPacketOwnersCpp } from "./render-task-mesh-refresh.js";
import { lowerShaderBindingUpdate } from "./shader-binding-update.js";
import {
    lowerThinInstanceBindingCreation,
    lowerThinInstanceBindingUpdate,
} from "./thin-instance-binding-update.js";
import { LightLowerer } from "./light-lowerer.js";
import { nativeBlendFactor } from "./pinned-blend-table.js";
import { doubleLiteral as dvalue, stringLiteral } from "../cpp-literals.js";
import { RendererFidelityManifest } from "../fidelity.js";
import type {
    CompiledShaderProgram,
    GeometryOutputTaskManifest,
} from "../compiler/types.js";
import {
    emitNativeInstanceStage,
    emitNativeNoDiscardFragment,
    emitNativeWgslProgram,
    specializeNoDiscardFragment,
    stripDeadBlendFragment,
    type NativeInstanceStage,
    type NoDiscardSpecialization,
} from "../shader-wgsl-emitter.js";
import {
    pinnedShaderDefineText,
    shaderPipelineModule,
} from "./pinned-shader-defines.js";
import {
    lowerWgslShaderProgram,
    readsSkinningAttributes,
    shaderSystemMatrixEnumerator,
    shaderSystemMatrixTable,
} from "../shader-ir.js";
import type {
    ShaderIrProgram,
    ShaderProgramReflection,
    ShaderSystemMatrix,
} from "../shader-ir.js";
import {
    composeStandaloneWgsl,
    shaderSamplerDeclarations,
    shaderUniformSlots,
    shaderUniformValueLayout,
} from "../shader-material-programs.js";
import {
    blitFragmentWgsl,
    blitVertexWgsl,
    depthOnlyFragmentWgsl,
    diagnosticClusterFragmentWgsl,
    diagnosticIdFragmentWgsl,
} from "../shader-builtins-utility.js";
import { diagnosticVertexWgsl } from "../shader-builtins-standard.js";
import {
    extractPackagedStringLiteral,
    extractPackagedTemplateLiteral,
    readPinnedLibraryModule,
} from "../pinned-shader-composer.js";
import { LoweredSource, LoweringContext, nullishDefault } from "./context.js";
import { pinnedInstanceAttributesCpp } from "./thin-instance-attributes.js";
import {
    lowerObjectComponents,
    lowerPinnedFunction,
} from "./pinned-function-lowerer.js";

import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import { packagedWgsl } from "../pinned-wgsl-build.js";
import {
    meshProfileBeginCpp,
    type MeshProfileTable,
} from "./resource-profiles.js";
import { lowerStandardMeshAlpha } from "./standard-mesh-alpha.js";
import { lowerRenderBucket } from "./render-bucket.js";
import {
    lowerPipelineFrontFaces,
    renderPipelineClockwiseCpp,
} from "./pipeline-front-face.js";
import {
    geometryTaskCameraCpp,
    renderTaskPassCpp,
    passCameraViewportCpp,
    transparentDrawSkipCpp,
    transparentSortSkipCpp,
} from "./render-task-pass.js";
import { nativeDepthCompare } from "./pinned-depth-state.js";
import { recordAt } from "../compiler/record-access.js";
import { checksInstanceLayout } from "../compiler/shader-material.js";
import { unwrapExpression } from "../compiler/syntax.js";
import { finalReturn } from "../compiler/loop-control.js";

/**
 * The pinned fog falloff's own component reads, paired with the scene field
 * each one packs from. `WGSL_FOG` names its inputs -- `let fogMode =
 * scene.vFogInfos.x;` and so on -- so the {mode, start, end, density} order of
 * every native `fogInfos` vec4 is the pin's contract, not a convention. The
 * table is the single source for both halves: the assert requires the pin to
 * still read each name from its component, and the packing emission below
 * writes the stores in table order, so a pin retune fails generation instead
 * of shading with a silently transposed vec4.
 */
const pinnedFogInfoComponentReads: ReadonlyArray<
    readonly [component: string, pinnedName: string, packedStore: string]
> = [
    ["x", "fogMode", "scene.fog_mode"],
    ["y", "fogStart", "scene.fog_start"],
    ["z", "fogEnd", "scene.fog_end"],
    ["w", "fogDensity", "scene.fog_density"],
];

function assertPinnedFogInfosOrder(): void {
    const fog = extractPackagedTemplateLiteral(
        readPinnedLibraryModule("shader/wgsl-fog.js"),
        "WGSL_FOG",
    );
    for (const [component, pinnedName] of pinnedFogInfoComponentReads) {
        if (
            !fog.includes(
                packagedWgsl`let ${pinnedName} = scene.vFogInfos.${component};`,
            )
        ) {
            throw new Error(
                `Pinned WGSL_FOG no longer reads ${pinnedName} from vFogInfos.${component}; retune the native fogInfos packing to the pin's component order.`,
            );
        }
    }
}

interface LoweredShaderSource {
    readonly expr: string;
    readonly isConstexprView: boolean;
}

// Construct each shader variant (and any multi-chunk WGSL source) lazily on
// first lookup via function-local statics: C++20 guarantees thread-safe
// initialization, unused variants never allocate at startup, and each variant
// stays in its own tiny function so optimizer/exception-cleanup graphs stay
// small.
function shaderTablesCpp(
    sources: readonly LoweredShaderSource[],
    variants: readonly string[],
): string {
    if (variants.length === 0) {
        return `    (void)variant;
    throw std::runtime_error("Unknown shader variant id.");`;
    }
    const batchSize = 16;
    const noinline =
        Math.max(sources.length, variants.length) > batchSize
            ? "BBLITE_NOINLINE "
            : "";
    const parts: string[] = [];
    if (sources.length > 0) {
        const sourceMethods = sources.map((source, index) =>
            source.isConstexprView
                ? `        static std::string_view get_${index}() { static constexpr std::string_view value = ${source.expr}; return value; }`
                : `        ${noinline}static std::string_view get_${index}() { static const std::string value = ${source.expr}; return value; }`,
        );
        const sourceRefs = sources.map(
            (_, index) => `        &ShaderSources::get_${index},`,
        );
        parts.push(`    struct ShaderSources {
${sourceMethods.join("\n")}
    };
    static constexpr std::array<std::string_view (*)(), ${sources.length}> shader_sources{{
${sourceRefs.join("\n")}
    }};`);
    }
    const variantMethods = variants.map(
        (
            row,
            index,
        ) => `        ${noinline}static const ShaderVariantInfo& get_${index}() {
            static const ShaderVariantInfo info = ${row};
            return info;
        }`,
    );
    const variantRefs = variants.map(
        (_, index) => `        &ShaderVariants::get_${index},`,
    );
    parts.push(`    struct ShaderVariants {
${variantMethods.join("\n")}
    };
    static constexpr std::array<const ShaderVariantInfo& (*)(), ${variants.length}> shader_variants{{
${variantRefs.join("\n")}
    }};
    if (variant >= shader_variants.size()) {
        throw std::runtime_error("Unknown shader variant id.");
    }
    return shader_variants[variant]();`);
    return parts.join("\n");
}

const renderTaskModule = "src/frame-graph/render-task-base.ts";

// Markers a fidelity record names, spelled once.
const IBL_SPECULAR_OCCLUSION = packagedWgsl`let seo = clamp`;
const BRDF_LUT_COORDINATES = packagedWgsl`vec2<f32>(NdotV, roughness)`;
const ENVIRONMENT_CUBEMAP_ROTATION = packagedWgsl`let R = rotateY(R_raw`;
const PBR_SKYBOX_VIEW_RAY = packagedWgsl`let R = input.worldPos - scene.vEyePosition.xyz`;
const CLEARCOAT_IBL_CONSERVATION = packagedWgsl`let ccConservation_ibl = 1.0 - ccFresnelIBL * ccInt_ibl;`;
// A JavaScript string the pin interpolates into its template unminified,
// so it keeps its source spacing in the package: a plain literal.
const SHEEN_ALBEDO_SCALING = "sheenAlbedoScaling = 1.0 - shMax * shBrdf.b;";
const pbrTemplateModule = "src/material/pbr/pbr-template.ts";
const pbrHelperCoreModule = "src/material/node/blocks/pbr-mr-helper-core.ts";
const iblFragmentModule = "src/material/pbr/fragments/ibl-fragment.ts";
const iblSkyboxModule = "src/material/pbr/fragments/ibl-skybox-wgsl.ts";
const refractionModule =
    "src/material/pbr/fragments/refraction-rtt-fragment.ts";
const dispersionWgslModule =
    "src/material/pbr/fragments/refraction-dispersion-wgsl.ts";
const clearcoatFragmentModule =
    "src/material/pbr/fragments/clearcoat-fragment.ts";
const sheenFragmentModule = "src/material/pbr/fragments/sheen-fragment.ts";
const iridescenceFragmentModule =
    "src/material/pbr/fragments/iridescence-fragment.ts";
const dielectricLoaderModule = "src/loader-gltf/gltf-ext-dielectric.ts";
const transmissionFrameGraphModule = "src/frame-graph/transmission.ts";
const linearRenderTaskExecuteModule =
    "src/frame-graph/linear-render-task-execute.ts";
const sceneUniformsModule = "src/frame-graph/scene-uniforms-pack.ts";
const orthoMatrixModule =
    "src/math/write-ortho-off-center-mat4-lh-into-buffer.ts";
const perspectiveMatrixModule =
    "src/math/write-perspective-mat4-lh-into-buffer.ts";
const cameraModule = "src/camera/camera.ts";
const cameraViewportModule = "src/camera/viewport.ts";
const rgbdDecodeModule = "src/loader-env/rgbd-decode.ts";
const surfaceModule = "src/engine/surface.ts";
const sceneUniformsSourceModule = "src/shader/scene-uniforms.ts";
const thinInstanceCullModule = "src/mesh/thin-instance-gpu-culling.ts";

interface LoweredShader {
    output: string;
    data: string;
    positionFirst?: boolean;
    /** A compute module names its family and its entry point. */
    family?: "compute";
    entryPoint?: string;
}

/** The `mesh.renderOrder ?? …` opaque and transparent arms of one module. */
function orderArmsOf(file: ts.SourceFile): {
    opaque: number[];
    transparent: number[];
} {
    const opaque: number[] = [];
    const transparent: number[] = [];
    const numeric = (expression: ts.Expression): number => {
        const node = unwrapExpression(expression);
        if (!ts.isNumericLiteral(node)) {
            throw new Error(
                `Pinned ${file.fileName} order stamp is not a ` +
                    `numeric constant: ${expression.getText(file)}.`,
            );
        }
        return Number(node.text);
    };
    const collectFallbacks = (root: ts.Expression): void => {
        const visit = (node: ts.Node): void => {
            ts.forEachChild(node, visit);
            if (
                !ts.isBinaryExpression(node) ||
                node.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken
            ) {
                return;
            }
            const read = unwrapExpression(node.left);
            if (
                !(
                    ts.isPropertyAccessExpression(read) ||
                    ts.isPropertyAccessChain(read)
                ) ||
                read.name.text !== "renderOrder"
            ) {
                throw new Error(
                    `Pinned ${file.fileName} order stamp no longer ` +
                        "substitutes mesh.renderOrder (the record " +
                        "transports none).",
                );
            }
            const fallback = unwrapExpression(node.right);
            if (ts.isConditionalExpression(fallback)) {
                // `transparent ? a : b` — the transparent arm is whenTrue and
                // the opaque arm is whenFalse; both arms must be constants.
                transparent.push(numeric(fallback.whenTrue));
                opaque.push(numeric(fallback.whenFalse));
                return;
            }
            // A plain fallback is an opaque arm: the pin merges only
            // opaque shader packets (`order = Math.min(order, ...)`), so a
            // plain transparent stamp would split the arms and refuse.
            opaque.push(numeric(fallback));
        };
        visit(root);
    };
    // The value an `order` stamp takes: a renderable's property, a local's
    // initializer, or an assignment to that local.
    const orderValue = (node: ts.Node): ts.Expression | undefined =>
        ts.isPropertyAssignment(node) ||
        (ts.isVariableDeclaration(node) && node.initializer)
            ? ts.isIdentifier(node.name) && node.name.text === "order"
                ? node.initializer
                : undefined
            : ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isIdentifier(node.left) &&
                node.left.text === "order"
              ? node.right
              : undefined;
    const visit = (node: ts.Node): void => {
        ts.forEachChild(node, visit);
        const value = orderValue(node);
        if (value) collectFallbacks(value);
    };
    visit(file);
    return { opaque, transparent };
}

/**
 * The pinned per-family order stamps behind the adopted buildBindings
 * opaque sort: every renderable module that can reach the native draw
 * lists stamps `mesh.renderOrder ?? <arm>`, and the non-transparent
 * arms must agree on one constant for the pinned stable sort to be
 * the identity on the emitted opaque list. A missing substitution or
 * arms that disagree refuse generation — the moment the retired pipeline
 * grouping question has to be reopened.
 */
export function lowerOpaqueOrderStamp(files: readonly ts.SourceFile[]): string {
    const opaqueArms: number[] = [];
    for (const file of files) {
        const { opaque } = orderArmsOf(file);
        if (opaque.length === 0) {
            throw new Error(
                `Pinned ${file.fileName} no longer stamps an opaque ` +
                    "renderable order.",
            );
        }
        opaqueArms.push(...opaque);
    }
    const first = opaqueArms[0]!;
    if (opaqueArms.some((arm) => arm !== first)) {
        throw new Error(
            "Pinned renderable modules no longer stamp one shared " +
                "opaque order; the adopted buildBindings sort is no " +
                "longer the identity on the emitted opaque list.",
        );
    }
    return String(first);
}

/**
 * The pinned transparent `mesh.renderOrder ?? (transparent ? <arm> : ...)`
 * stamp of one renderable module. Refuses if the module stops stamping a
 * numeric transparent order or splits it across different constants.
 */
export function lowerTransparentOrderStamp(file: ts.SourceFile): string {
    const { transparent } = orderArmsOf(file);
    if (transparent.length === 0) {
        throw new Error(
            `Pinned ${file.fileName} no longer stamps a transparent ` +
                "renderable order.",
        );
    }
    const first = transparent[0]!;
    if (transparent.some((arm) => arm !== first)) {
        throw new Error(
            `Pinned ${file.fileName} no longer stamps one shared ` +
                "transparent renderable order.",
        );
    }
    return String(first);
}

interface PinnedShaderMaterialDefaults {
    readonly depthBias: number;
    readonly depthBiasSlopeScale: number;
    readonly depthOnlyFragment: boolean;
}

interface PinnedCullModes {
    readonly doubleSided: string;
    readonly singleSided: string;
}

interface PinnedDrawListRules {
    readonly transparentBucketPredicate: string;
    readonly transmissivePredicate: string;
    readonly cullModes: PinnedCullModes;
    readonly sortCenterIndices: readonly [number, number, number];
}

function pinnedBooleanLiteral(
    context: LoweringContext,
    expression: ts.Expression,
    file: ts.SourceFile,
): boolean {
    const unwrapped = unwrapExpression(expression);
    if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (unwrapped.kind === ts.SyntaxKind.FalseKeyword) return false;
    return context.contractError(
        unwrapped,
        `Expected boolean literal, found '${unwrapped.getText(file)}'.`,
    );
}

/**
 * ShaderMaterial's depth-bias and depth-only-fragment defaults, read directly
 * from `createShaderMaterial`'s `options.<field> ?? <default>` assignments.
 */
function extractShaderMaterialDefaults(
    context: LoweringContext,
): PinnedShaderMaterialDefaults {
    const modulePath = "src/material/shader/shader-material.ts";
    const file = context.sourceFile(modulePath);
    const optionDefault = (name: string): ts.Expression => {
        const matches = context.findNodes(
            file,
            (node): node is ts.PropertyAssignment =>
                ts.isPropertyAssignment(node) &&
                context.propertyName(node.name) === name,
        );
        if (matches.length !== 1) {
            return context.contractError(
                file,
                `Expected ${modulePath} to assign '${name}' once, found ${matches.length}.`,
            );
        }
        const assignment = matches[0]!;
        const fallback = nullishDefault(assignment.initializer);
        if (
            !fallback ||
            !context.expressionMatchesShape(fallback.left, `options.${name}`)
        ) {
            return context.contractError(
                assignment,
                `Expected ${modulePath} '${name}' to default via 'options.${name} ?? <default>'.`,
            );
        }
        return fallback.right;
    };
    const depthBias = context.numericValue(optionDefault("depthBias"), file);
    if (!Number.isInteger(depthBias)) {
        context.contractError(
            file,
            `Expected integer depthBias default in ${modulePath}, found ${depthBias}.`,
        );
    }
    const depthBiasSlopeScale = context.numericValue(
        optionDefault("depthBiasSlopeScale"),
        file,
    );
    const depthOnlyFragment = pinnedBooleanLiteral(
        context,
        optionDefault("depthOnlyFragment"),
        file,
    );
    return { depthBias, depthBiasSlopeScale, depthOnlyFragment };
}

/**
 * `item.transmissive` lowered directly from glTF dielectric's
 * `const needsTransmission = !!eTx && (...)` expression.
 */
function lowerTransmissivePredicate(context: LoweringContext): string {
    const file = context.sourceFile(dielectricLoaderModule);
    const initializer = unwrapExpression(
        context.variableInitializer(file, "needsTransmission"),
    );
    if (
        !ts.isBinaryExpression(initializer) ||
        initializer.operatorToken.kind !==
            ts.SyntaxKind.AmpersandAmpersandToken ||
        !context.expressionMatchesShape(initializer.left, "!!eTx")
    ) {
        return context.contractError(
            initializer,
            "Expected pinned needsTransmission to guard on '!!eTx && (...)'.",
        );
    }
    return new PinnedNumericLowerer(file, {
        bindings: new Map<string, PinnedBinding>([
            [
                "intensity",
                {
                    cpp: "static_cast<double>(material.transmission_factor)",
                    type: "scalar",
                },
            ],
            [
                "eTx.transmissionTexture",
                {
                    cpp: "material.transmission_texture",
                    type: "opaque",
                    absentCpp: "material.transmission_texture.bytes.empty()",
                },
            ],
        ]),
        calls: new Map(),
    }).expression(initializer.right);
}

function nativeCullMode(
    context: LoweringContext,
    expression: ts.Expression,
    file: ts.SourceFile,
): string {
    const mode = context.stringValue(expression, file);
    if (mode === "none") return "RenderCullMode::none";
    if (mode === "back") return "RenderCullMode::back";
    return context.contractError(
        expression,
        `Unsupported pinned GPUCullMode '${mode}'.`,
    );
}

/**
 * Lower the double-sided / single-sided cull mode mapping from all three
 * pinned pipeline builders and verify they agree.
 */
function lowerCullModes(context: LoweringContext): PinnedCullModes {
    const families = [
        {
            modulePath: "src/material/pbr/pbr-pipeline.ts",
            condition: "hasDoubleSided",
            trueIsDoubleSided: true,
        },
        {
            modulePath: "src/material/standard/standard-pipeline.ts",
            condition: "features & DOUBLE_SIDED",
            trueIsDoubleSided: true,
        },
        {
            modulePath: shaderPipelineModule,
            condition: "material.backFaceCulling",
            trueIsDoubleSided: false,
        },
    ] as const;
    let agreed: PinnedCullModes | undefined;
    for (const family of families) {
        const file = context.sourceFile(family.modulePath);
        const matches = context.findNodes(
            file,
            (node): node is ts.PropertyAssignment =>
                ts.isPropertyAssignment(node) &&
                context.propertyName(node.name) === "cullMode",
        );
        if (matches.length !== 1) {
            return context.contractError(
                file,
                `Expected ${family.modulePath} to state one cullMode fork, found ${matches.length}.`,
            );
        }
        const initializer = unwrapExpression(matches[0]!.initializer);
        if (!ts.isConditionalExpression(initializer)) {
            return context.contractError(
                initializer,
                `Expected ${family.modulePath} cullMode to be a conditional fork.`,
            );
        }
        context.assertExpressionShape(
            initializer.condition,
            family.condition,
            `${family.modulePath} cullMode condition`,
        );
        const whenTrue = nativeCullMode(context, initializer.whenTrue, file);
        const whenFalse = nativeCullMode(context, initializer.whenFalse, file);
        const current: PinnedCullModes = family.trueIsDoubleSided
            ? { doubleSided: whenTrue, singleSided: whenFalse }
            : { doubleSided: whenFalse, singleSided: whenTrue };
        if (
            agreed &&
            (agreed.doubleSided !== current.doubleSided ||
                agreed.singleSided !== current.singleSided)
        ) {
            return context.contractError(
                initializer,
                `Pinned ${family.modulePath} cullMode (${current.doubleSided} / ${current.singleSided}) ` +
                    `diverged from the other families (${agreed.doubleSided} / ${agreed.singleSided}).`,
            );
        }
        agreed = current;
    }
    return agreed!;
}

function worldMatrixTupleIndices(
    context: LoweringContext,
    file: ts.SourceFile,
    expression: ts.Expression,
): [number, number, number] {
    const array = unwrapExpression(expression);
    if (!ts.isArrayLiteralExpression(array) || array.elements.length !== 3) {
        return context.contractError(
            array,
            `Expected 3-element sortCenter tuple in ${file.fileName}.`,
        );
    }
    const indices = array.elements.map((element) => {
        const access = unwrapExpression(element);
        if (
            !ts.isElementAccessExpression(access) ||
            !context.expressionMatchesShape(
                access.expression,
                "mesh.worldMatrix",
            )
        ) {
            return context.contractError(
                access,
                `Expected mesh.worldMatrix[i] in ${file.fileName} sortCenter, found '${access.getText(file)}'.`,
            );
        }
        const index = context.numericValue(access.argumentExpression, file);
        if (!Number.isInteger(index) || index < 0 || index >= 16) {
            return context.contractError(
                access,
                `Expected worldMatrix index in 0..15 in ${file.fileName}, found ${index}.`,
            );
        }
        return index;
    });
    return [indices[0]!, indices[1]!, indices[2]!];
}

/**
 * Extract the three `mesh.worldMatrix[...]` indices stamped as `sortCenter`
 * in both PBR and Standard renderables and verify both families agree.
 */
function lowerSortCenterIndices(
    context: LoweringContext,
): readonly [number, number, number] {
    const pbrFile = context.sourceFile("src/material/pbr/pbr-renderable.ts");
    const pbrInit = unwrapExpression(
        context.variableInitializer(pbrFile, "sortCenter"),
    );
    if (
        !ts.isConditionalExpression(pbrInit) ||
        unwrapExpression(pbrInit.whenFalse).kind !== ts.SyntaxKind.NullKeyword
    ) {
        return context.contractError(
            pbrInit,
            "Expected PBR sortCenter to be '<cond> ? [mesh.worldMatrix[...]] : null'.",
        );
    }
    context.assertExpressionShape(
        pbrInit.condition,
        "isTransparent || needsTaskRefraction",
        "PBR sortCenter predicate",
    );
    const pbrIndices = worldMatrixTupleIndices(
        context,
        pbrFile,
        pbrInit.whenTrue,
    );

    const stdFile = context.sourceFile(
        "src/material/standard/standard-renderable.ts",
    );
    const stdInit = context.variableInitializer(stdFile, "sortCenter");
    const stdIndices = worldMatrixTupleIndices(context, stdFile, stdInit);

    if (
        pbrIndices[0] !== stdIndices[0] ||
        pbrIndices[1] !== stdIndices[1] ||
        pbrIndices[2] !== stdIndices[2]
    ) {
        return context.contractError(
            stdInit,
            `Standard sortCenter indices [${stdIndices.join(", ")}] diverged from PBR [${pbrIndices.join(", ")}].`,
        );
    }
    return pbrIndices;
}

/**
 * Lower `_buildBindings`'s transparent bucket fork predicate directly from
 * `render-task-base.ts`.
 */
function lowerTransparentBucketPredicate(
    context: LoweringContext,
    bucketFork: ts.IfStatement,
): string {
    return new PinnedNumericLowerer(context.sourceFile(renderTaskModule), {
        bindings: new Map<string, PinnedBinding>([
            [
                "renderable.isTransparent",
                {
                    cpp: "item.bucket == RenderBucket::alpha_blend",
                    type: "bool",
                },
            ],
            [
                "renderable._transmissive",
                {
                    cpp: "item.transmissive",
                    type: "bool",
                },
            ],
        ]),
        calls: new Map(),
    }).expression(bucketFork.expression);
}

/**
 * The compiled scene-uniform WGSL per resolved module path. The pinned file
 * cannot change within a process, and `compiledSceneUniformsWgsl` is asked
 * for by every family that binds the scene block, so the read and the parse
 * happen once.
 */
const compiledSceneUniformsWgslCache = new Map<string, string>();

/** One draw-reachable shader program as a scene's tables and modules read it. */
interface LoweredShaderProgram {
    readonly program: ShaderIrProgram;
    readonly noDiscard: NoDiscardSpecialization | undefined;
    /** The instance-stage split, once asked for; `split` is undefined where the program keeps its one vertex stage. */
    instanceStage?: { readonly split: NativeInstanceStage | undefined };
}

export class RendererLowerer {
    /** Each program's lowering, keyed by program object identity: the variant table, the shader modules and the reflection read one. */
    private readonly loweredPrograms = new WeakMap<
        CompiledShaderProgram,
        LoweredShaderProgram
    >();

    public constructor(
        private readonly context: LoweringContext,
        /** The scene reaches `setAlphaToCoverage` on a shader material (`material:shader-alpha-to-coverage`). */
        private readonly shaderAlphaToCoverage = false,
    ) {}

    /** The text of one of the pinned cull module's WGSL constants, through the constants it splices. */
    private pinnedCullWgsl(name: string): string {
        const file = this.context.sourceFile(thinInstanceCullModule);
        const initializer = this.context.moduleScopeConstant(file, name);
        if (!initializer)
            return this.context.contractError(
                file,
                `Expected ${thinInstanceCullModule} to declare ${name}.`,
            );
        const value = this.context.unwrapExpression(initializer);
        if (!ts.isTemplateExpression(value))
            return this.context.stringValue(value, file);
        return (
            value.head.text +
            value.templateSpans
                .map((span) => {
                    const spliced = this.context.unwrapExpression(
                        span.expression,
                    );
                    return (
                        (ts.isIdentifier(spliced)
                            ? this.pinnedCullWgsl(spliced.text)
                            : this.context.stringValue(spliced, file)) +
                        span.literal.text
                    );
                })
                .join("")
        );
    }

    /** A program's native stages and its discard-free specialization. */
    private loweredProgram(
        source: CompiledShaderProgram,
    ): LoweredShaderProgram {
        let lowered = this.loweredPrograms.get(source);
        if (!lowered) {
            const program = stripDeadBlendFragment(
                lowerWgslShaderProgram(source),
                source.blend,
                this.shaderAlphaToCoverage,
            );
            lowered = {
                program,
                noDiscard: specializeNoDiscardFragment(
                    program,
                    source.defines ?? [],
                ),
            };
            this.loweredPrograms.set(source, lowered);
        }
        return lowered;
    }

    /**
     * A thin-instance program's vertex stage split for the instance cull
     * pass (`shader-instance-stage.ts`), composed with the pinned cull
     * module; undefined for a program that keeps its one vertex stage.
     */
    private instanceStage(
        source: CompiledShaderProgram,
    ): NativeInstanceStage | undefined {
        const lowered = this.loweredProgram(source);
        if (!lowered.instanceStage) {
            const stage = emitNativeInstanceStage(
                lowered.program,
                pinnedShaderDefineText(this.context, source.defines ?? []),
                source.topology === undefined,
                (colors) =>
                    this.pinnedCullWgsl(
                        colors ? "CULL_WGSL_COLOR" : "CULL_WGSL_NO_COLOR",
                    ),
            );
            lowered.instanceStage = {
                split: "refusal" in stage ? undefined : stage,
            };
        }
        return lowered.instanceStage.split;
    }

    public lowerRenderPlan(
        options: {
            standardVertexAlpha?: boolean;
            standardVertexColors?: boolean;
            meshProfiles?: MeshProfileTable;
            fog?: boolean;
            environmentRotation?: boolean;
            gpuInstancing?: boolean;
            punctualLights?: boolean;
            nodeVisibility?: boolean;
            /** The scene reaches `createGpuPicker`. */
            picking?: boolean;
            /** The scene reaches `enableMirroredMeshes`. */
            mirroredMeshes?: boolean;
            /** The scene reaches `setMeshOpacity`. */
            meshOpacity?: boolean;
            /** A mesh parent can be an IWorldMatrixProvider record. */
            worldMatrixProviders?: boolean;
            /** A mesh parent can be a light (`light:hierarchy`). */
            lightParents?: boolean;
            /** The scene reaches `createTransformNode`. */
            transformNodes?: boolean;
            /**
             * The scene composed a node-material geometry-output view.
             *
             * Only then does a geometry task's draw list admit the node family:
             * a graph a task draws with no composed view has no module to draw
             * with, so the list would carry a draw both PALs must refuse.
             */
            nodeGeometryViews?: boolean;
            orthographicCamera?: boolean;
            publicCameraMatrices?: boolean;
            shaderPrograms?: CompiledShaderProgram[];
            /** The scene reads a ShaderMaterial's declaration lists. */
            shaderDeclarationLists?: boolean;
            /** The scene reaches `mesh:thin-instance-gpu-culling`: its cull runs the instance stages. */
            thinInstanceGpuCulling?: boolean;
            /**
             * The engine's floating-origin mode.
             *
             * It reaches the view matrix and nothing else here: the pin's own
             * `getViewMatrix` forks on it, so the emission takes whichever arm
             * the engine asked for rather than one of the two.
             */
            floatingOrigin?: boolean;
        } = {},
    ): LoweredSource {
        this.assertRenderPlanPins();
        const reachedShaderPrograms = options.shaderPrograms ?? [];
        const shaderDefaults = extractShaderMaterialDefaults(this.context);
        const { shaderVariantCount, shaderTables } = this.loweredShaderVariants(
            reachedShaderPrograms,
            options.shaderDeclarationLists === true,
            shaderDefaults,
            options.thinInstanceGpuCulling === true,
        );
        // The camera matrix chain the source below emits comes from the
        // pinned writers themselves: the multiply and both projection
        // writers are translated whole from their own ASTs, and the view
        // transpose's emission is derived from the pinned store map. The
        // reverse-Z convention the projection rows carry is anchored
        // beside its clear-value half in `pinned-depth-state.ts`.
        const drawListRules = this.lowerPinnedDrawListRules();
        this.assertPinnedLightSlotPacking();
        this.assertPinnedAffectsMesh();
        const renderOrderStamps = this.provedRenderOrderStamps();
        // Emitted from the compiler's own table so the generated enum's
        // order and the enumerators the variant rows name cannot disagree.
        const systemMatrixEnumerators = shaderSystemMatrixTable
            .map(({ enumerator }) => "    " + enumerator + ",")
            .join("\n");
        const linearToneMapping = this.pinnedLinearToneMappingFlag();
        const viewMatrixBody = this.pinnedViewMatrixBody(
            options.floatingOrigin === true,
        );
        if (options.fog) {
            // PBR and Standard fog ride the PAL's pinned scene block; its
            // {mode, start, end, density} packing is the same WGSL_FOG
            // contract, asserted here so a pin retune fails generation.
            assertPinnedFogInfosOrder();
        }
        // The projection writers, translated whole from their pinned
        // declarations. `near`/`far` are spelled `near_plane`/`far_plane`
        // because Windows headers define the bare names away.
        const perspectiveWriter = lowerPinnedFunction(
            this.context,
            perspectiveMatrixModule,
            "writePerspectiveMat4LHIntoBuffer",
            [
                { pinned: "out", kind: "mat4", cpp: "out" },
                { pinned: "fov", kind: "number", cpp: "fov" },
                { pinned: "aspect", kind: "number", cpp: "aspect" },
                { pinned: "near", kind: "number", cpp: "near_plane" },
                { pinned: "far", kind: "number", cpp: "far_plane" },
            ],
            {
                cppName: "mat4_perspective_lh_to_ref",
                returns: "void",
                calls: new Map(),
            },
        );
        const orthoWriter = options.orthographicCamera
            ? lowerPinnedFunction(
                  this.context,
                  orthoMatrixModule,
                  "writeOrthoOffCenterMat4LHIntoBuffer",
                  [
                      { pinned: "out", kind: "mat4", cpp: "out" },
                      { pinned: "left", kind: "number", cpp: "left" },
                      { pinned: "right", kind: "number", cpp: "right" },
                      { pinned: "bottom", kind: "number", cpp: "bottom" },
                      { pinned: "top", kind: "number", cpp: "top" },
                      { pinned: "near", kind: "number", cpp: "near_plane" },
                      { pinned: "far", kind: "number", cpp: "far_plane" },
                  ],
                  {
                      cppName: "mat4_ortho_off_center_lh_to_ref",
                      returns: "void",
                      calls: new Map(),
                  },
              )
            : "";
        const cameraViewport = this.lowerCameraViewport();
        // Under multi-light the pinned lights block owns every light past
        // the primary slot, so the legacy capture block keeps its second
        // analytic slot empty there exactly as the retired uploader did.
        const secondAnalyticLightFill = options.punctualLights
            ? ""
            : `    if (scene.lights.size() > 1) {
        write_pbr_light(
            scene.lights[1],
            result.light_direction_2,
            result.light_color_2,
            result.ground_color_2);
    }
`;

        return {
            modulePath: renderTaskModule,
            symbolName: "_buildBindings",
            header: this.renderPlanHeaderCpp(
                options,
                systemMatrixEnumerators,
                linearToneMapping,
                shaderVariantCount,
                drawListRules.cullModes,
                shaderDefaults,
            ),
            source: this.renderPlanSourceCpp(options, {
                viewMatrixBody,
                renderOrderStamps,
                drawListRules,
                shaderVariantCount,
                shaderTables,
                secondAnalyticLightFill,
                perspectiveWriter,
                orthoWriter,
                cameraViewport,
            }),
        };
    }

    /**
     * The two readers of `camera.viewport`, both lowered from their own
     * pinned declarations.
     *
     * `getEffectiveAspectRatio` is what a split-screen camera changes about
     * the projection: the render target's ratio scaled by the viewport's
     * own. Every projection this renderer builds goes through it, which is
     * what makes a camera without a viewport identical to what it was --
     * the pin's `v ? v.width / v.height : 1` is a literal 1 there.
     *
     * `resolveCameraViewport` is the pixel rectangle the pass sets. The
     * render task writes the same four expressions inline without the
     * clamps, so the two agree exactly inside the unit square, which is
     * where the compiler's own refusal keeps a reached viewport
     * (`assignments.ts` says so at the write).
     *
     * `clamp01` is the module's own helper and is lowered beside them
     * rather than restated, so a pin that widens the clamp widens this.
     */
    private lowerCameraViewport(): string {
        const clamp01 = lowerPinnedFunction(
            this.context,
            cameraViewportModule,
            "clamp01",
            [{ pinned: "value", kind: "number", cpp: "value" }],
            {
                cppName: "clamp01",
                returns: "double",
                calls: new Map(),
            },
        );
        // `camera?.viewport`, as the record's own optional. Bound by the
        // SOURCE TEXT the two bodies read it through, so the `const v =`
        // each opens with aliases this rather than copying a double -- and
        // the members answer what the pin's own `??`/ternary answers when
        // the camera has none: `FULL_VIEWPORT`.
        // One binding under both spellings, which states the real claim:
        // `?? FULL_VIEWPORT` binds identically BECAUSE the members already
        // carry the whole-target answers, so the pin's two ways of asking
        // for the same lane cannot drift apart here.
        //
        // And those answers are READ off `FULL_VIEWPORT` rather than typed
        // here: they are a pinned constant, and a second copy would agree
        // until upstream moved it, at which point nothing would notice --
        // the lowered resolver would simply resolve a different rectangle.
        const viewportFile = this.context.sourceFile(cameraViewportModule);
        const fullViewport = this.context.moduleScopeConstant(
            viewportFile,
            "FULL_VIEWPORT",
        );
        if (!fullViewport || !ts.isObjectLiteralExpression(fullViewport)) {
            this.context.contractError(
                viewportFile,
                `Expected ${cameraViewportModule} to declare FULL_VIEWPORT ` +
                    "as an object literal: it is what a camera with no " +
                    "viewport resolves through.",
            );
        }
        const wholeTarget = (name: string): string =>
            dvalue(
                this.context.numericValue(
                    this.context.propertyInitializer(fullViewport, name),
                    viewportFile,
                ),
            );
        const viewportBinding: PinnedBinding = {
            cpp: "camera.viewport",
            type: "scalar",
            absentCpp: "!camera.viewport.has_value()",
            optional: {
                present: "camera.viewport.has_value()",
                members: new Map(
                    (["x", "y", "width", "height"] as const).map((name) => [
                        name,
                        {
                            cpp: `camera.viewport->${name}`,
                            absent: wholeTarget(name),
                        },
                    ]),
                ),
            },
        };
        const viewport = new Map<string, PinnedBinding>([
            ["camera?.viewport", viewportBinding],
            ["camera?.viewport ?? FULL_VIEWPORT", viewportBinding],
        ]);
        const cameraParameter = {
            pinned: "camera",
            kind: "record" as const,
            cpp: "camera",
            cppType: "CameraRecord",
            annotation: "Camera | null | undefined",
            binding: { cpp: "camera", type: "scalar" as const },
        };
        const effectiveAspect = lowerPinnedFunction(
            this.context,
            cameraModule,
            "getEffectiveAspectRatio",
            [
                cameraParameter,
                { pinned: "targetWidth", kind: "number", cpp: "target_width" },
                {
                    pinned: "targetHeight",
                    kind: "number",
                    cpp: "target_height",
                },
            ],
            {
                cppName: "effective_aspect_ratio",
                returns: "double",
                calls: new Map(),
                memberBindings: viewport,
            },
        );
        const resolveViewport = lowerPinnedFunction(
            this.context,
            cameraViewportModule,
            "resolveCameraViewport",
            [
                cameraParameter,
                { pinned: "targetWidth", kind: "number", cpp: "target_width" },
                {
                    pinned: "targetHeight",
                    kind: "number",
                    cpp: "target_height",
                },
            ],
            {
                cppName: "resolve_camera_viewport",
                calls: new Map([
                    [
                        "clamp01",
                        (args: readonly string[]) => `clamp01(${args[0]})`,
                    ],
                ]),
                memberBindings: viewport,
                returns: {
                    type: "PixelViewport",
                    value: (lowerer, expression) => {
                        if (!expression) {
                            return this.context.contractError(
                                this.context.functionDeclaration(
                                    cameraViewportModule,
                                    "resolveCameraViewport",
                                ).declaration,
                                "Expected the pinned viewport resolver to " +
                                    "return its rectangle.",
                            );
                        }
                        // `bbl::PixelViewport`, the one this port already
                        // has: the pin documents its own as integer
                        // render-target pixels and every lane comes out of
                        // `Math.floor`/`Math.ceil`/`Math.max`, which is why
                        // the copy-task and post-process resolvers already
                        // return it. A second struct under this namespace
                        // would shadow it for any translation unit that saw
                        // this header first, and those two resolvers name
                        // the type unqualified from inside `bbl::upstream`.
                        const lanes = lowerObjectComponents(
                            this.context,
                            lowerer,
                            expression,
                            ["x", "y", "width", "height"],
                        ).map((lane) => `static_cast<std::int32_t>(${lane})`);
                        return `PixelViewport{${lanes.join(", ")}}`;
                    },
                },
            },
        );
        // `clamp01` is the pinned module's own private helper and stays
        // private here: only `resolveCameraViewport` calls it, and the
        // header declares the two functions the backends read.
        return (
            `namespace {\n${clamp01}\n} // namespace\n\n` +
            `${effectiveAspect}\n\n${resolveViewport}`
        );
    }

    /**
     * The render-plan preconditions: the adopted render-task symbols must
     * still exist, and GPU instancing requires its composed matrix pins.
     */
    private assertRenderPlanPins(): void {
        for (const symbol of [
            "_buildBindings",
            "sortTransparentBindings",
            "drawList",
        ]) {
            this.context.functionDeclaration(renderTaskModule, symbol);
        }
        // The mesh world is composed from these on EVERY plan -- every
        // draw's mesh block reads it -- so the assertion is unconditional.
        // (multiplyMat4IntoBuffer needs no entry: the multiply writer resolves
        // its declaration on every plan.)
        this.context.functionDeclaration(
            "src/math/compose-mat4-into-buffer.ts",
            "composeMat4IntoBuffer",
        );
        this.context.functionDeclaration(
            "src/math/quat-euler.ts",
            "eulerXYZToQuatTuple",
        );
        this.context.functionDeclaration(
            "src/scene/world-matrix-state.ts",
            "composeTrsLocalMatrix",
        );
    }

    /**
     * The expression a pinned `.sort(...)` orders by. The pin names its
     * comparators (`compareTransparentBindings`, `compareBindingOrder`):
     * module-level functions of the render-task module whose whole body is
     * one return, which is what the shape assertions read.
     */
    private pinnedComparatorBody(sort: ts.CallExpression): ts.Expression {
        const comparator = sort.arguments[0];
        if (!comparator || !ts.isIdentifier(comparator)) {
            this.context.contractError(
                sort,
                "Expected the pinned sort to name its comparator.",
            );
        }
        const { declaration } = this.context.functionOf(comparator);
        const statement = declaration.body?.statements[0];
        if (
            declaration.body?.statements.length !== 1 ||
            !statement ||
            !ts.isReturnStatement(statement) ||
            !statement.expression
        ) {
            this.context.contractError(
                declaration,
                `Expected the pinned comparator ${comparator.text} to be one return.`,
            );
        }
        return statement.expression;
    }

    /**
     * The per-scene shader-variant metadata: pipeline state from the
     * pinned shader-pipeline mapping and the reflected per-stage uniform
     * blocks, projected once into the table the emitted
     * `shader_variants` array is rendered from.
     */
    private loweredShaderVariants(
        reachedShaderPrograms: readonly CompiledShaderProgram[],
        /** The table carries what a declaration-list read needs. */
        shaderDeclarationLists: boolean,
        shaderDefaults: PinnedShaderMaterialDefaults,
        /** The scene's cull runs the instance stages. */
        thinInstanceGpuCulling: boolean,
    ) {
        const systemLayout = shaderSystemLayouts(this.context);
        const shaderVariantTable = reachedShaderPrograms.map((program) => {
            const lowered =
                program.drawReachable === false
                    ? undefined
                    : this.loweredProgram(program);
            const noDiscard = lowered?.noDiscard;
            const reflection = lowered?.program.reflection;
            const samplerDeclarations = shaderSamplerDeclarations(program);
            // Canonical custom-uniform value layout: declaration
            // order, sized by component count. The material record
            // stores this flat vector; per-stage gathers map it into
            // the reflected vec4-slot block layout.
            const valueLayout = shaderUniformValueLayout(program.uniforms);
            let valueCount = 0;
            for (const entry of valueLayout.values()) {
                valueCount = entry.offset + entry.count;
            }
            const defaults = new Array<number>(valueCount).fill(0);
            for (const entry of program.uniformDefaults) {
                const offset = valueLayout.get(entry.name)?.offset;
                if (offset === undefined) continue;
                entry.values.forEach((value, index) => {
                    defaults[offset + index] = value;
                });
            }
            const stageBlock = (stage: "vertex" | "fragment") => {
                const block = reflection?.uniformBlocks.find(
                    (candidate) => candidate.stage === stage,
                );
                if (!block) {
                    return {
                        present: false,
                        systemUniforms: [] as {
                            name: ShaderSystemMatrix;
                            floatOffset: number;
                        }[],
                        floatSize: 0,
                        gather: [] as number[][],
                    };
                }
                return {
                    present: true,
                    systemUniforms: block.systemMatrices.map((name, index) => ({
                        name,
                        floatOffset: block.systemOffsets[index]! / 4,
                    })),
                    floatSize: block.size / 4,
                    gather: block.members.map((member) => [
                        member.offset / 4,
                        valueLayout.get(member.name)?.offset ?? 0,
                        member.size / 4,
                    ]),
                };
            };
            return {
                name: program.name,
                drawReachable: program.drawReachable !== false,
                samplers: samplerDeclarations.map(({ name }) => name),
                samplerDeclarations,
                externalTextures: program.externalTextures?.length ?? 0,
                storageBuffers: (
                    reflection?.storageBuffers ??
                    program.storageBuffers.map((buffer) => ({
                        ...buffer,
                        vertex: false,
                        fragment: false,
                    }))
                ).map((buffer) => ({
                    ...buffer,
                    type:
                        program.storageBuffers.find(
                            (decl) => decl.name === buffer.name,
                        )?.type ?? "array<vec4<f32>>",
                })),
                topology: program.topology ?? "triangle-list",
                instanceColors:
                    program.useThinInstanceColors === true ||
                    (reflection?.attributes.some(
                        (attribute) => attribute.name === "instanceColor",
                    ) ??
                        false),
                thinInstances:
                    program.useThinInstances === true ||
                    (reflection?.attributes.some(
                        (attribute) => attribute.name === "world0",
                    ) ??
                        false),
                runtimeInstanceLayoutCheck: checksInstanceLayout(program),
                thinInstanceColorOption: program.thinInstanceColorOption,
                alphaBlending: program.needAlphaBlending,
                additiveBlending: program.blendMode === "additive",
                blend: program.blend,
                alphaTesting: program.needAlphaTesting,
                backFaceCulling: program.backFaceCulling,
                depthWrite: program.depthWrite,
                depthCompare: program.depthCompare,
                depthBias: program.depthBias,
                depthBiasSlopeScale: program.depthBiasSlopeScale,
                depthOnlyFragment: program.depthOnlyFragment,
                noDiscard,
                instanceStage:
                    lowered && thinInstanceGpuCulling
                        ? this.instanceStage(program)
                        : undefined,
                valueCount,
                defaults,
                liftedUniforms: program.liftedUniforms ?? 0,
                attributes: program.attributes,
                vertexSource: program.vertexSource,
                fragmentSource: program.fragmentSource,
                uniformSlots: shaderUniformSlots(program.uniforms).map(
                    (slot) => ({
                        ...slot,
                        defaults:
                            program.uniformDefaults.find(
                                (entry) => entry.name === slot.name,
                            )?.values ?? [],
                    }),
                ),
                vertex: stageBlock("vertex"),
                fragment: stageBlock("fragment"),
                system: systemLayout([
                    ...new Set([
                        ...program.uniforms,
                        ...(reflection?.uniformBlocks.flatMap(
                            (block) => block.systemMatrices,
                        ) ?? []),
                    ]),
                ]),
            };
        });
        const floatLiteral = (value: number): string =>
            this.context.floatLiteral(value);
        const stageBlockLiteral = (block: {
            present: boolean;
            systemUniforms: readonly {
                name: ShaderSystemMatrix;
                floatOffset: number;
            }[];
            floatSize: number;
            gather: number[][];
        }): string =>
            `ShaderVariantStageBlock{${block.present}, {${block.systemUniforms
                .map(
                    ({ name, floatOffset }) =>
                        `{ShaderSystemMatrix::${shaderSystemMatrixEnumerator(name)}, ${floatOffset}u}`,
                )
                .join(", ")}}, ${block.floatSize}u, {${block.gather
                .map(
                    ([blockOffset, valueOffset, count]) =>
                        `{${blockOffset}u, ${valueOffset}u, ${count}u}`,
                )
                .join(", ")}}}`;
        const instanceStageLiteral = ({
            plan,
            colors,
            attributeLocations,
            bindings,
            computeEntryPoint,
        }: NativeInstanceStage): string =>
            `ShaderInstanceStageInfo{${plan.payloadCount}, ${colors}, ${attributeLocations.length}, {{${attributeLocations.join(", ")}}}, ${bindings.group}u, ${bindings.uniformBlock}u, ${bindings.records}u, ${bindings.firstSampler}u, ${bindings.firstStorage}u, "${computeEntryPoint}"}`;
        const sourcePool = new Map<string, number>();
        const internSource = (text: string): number => {
            const existing = sourcePool.get(text);
            if (existing !== undefined) return existing;
            const id = sourcePool.size;
            sourcePool.set(text, id);
            return id;
        };
        const loweredSource = (text: string): LoweredShaderSource => {
            const chunkSize = 12000;
            if (text.length <= chunkSize) {
                return {
                    expr: stringLiteral(text),
                    isConstexprView: !text.includes("\u0000"),
                };
            }
            const parts: string[] = [];
            for (let offset = 0; offset < text.length; offset += chunkSize)
                parts.push(
                    stringLiteral(text.slice(offset, offset + chunkSize)),
                );
            return {
                expr: `(std::string(${parts[0]!})${parts
                    .slice(1)
                    .map((part) => ` + ${part}`)
                    .join("")})`,
                isConstexprView: false,
            };
        };
        const shaderVariantEntries = shaderVariantTable.map(
            (info) =>
                `ShaderVariantInfo{
        "${info.name}",
        ${info.drawReachable},
        ShaderTopology::${info.topology === "line-list" ? "line_list" : "triangle_list"},
        ${info.instanceColors},
        ${info.thinInstances},
        ${info.runtimeInstanceLayoutCheck},
        ${info.alphaBlending},
        ${info.additiveBlending},
        ${info.blend ? `BlendFactors{${info.blend.map((factor) => `BlendFactor::${nativeBlendFactor(factor)}`).join(", ")}}` : "std::nullopt"},
        ${info.alphaTesting},
        ${info.backFaceCulling},
        ${info.depthWrite},
        ${info.depthCompare === undefined ? "std::nullopt" : `DepthCompare::${nativeDepthCompare(info.depthCompare)}`},
        ${info.valueCount}u,
        {${info.defaults.map(floatLiteral).join(", ")}},
        ${stageBlockLiteral(info.vertex)},
        ${stageBlockLiteral(info.fragment)},
        {${info.samplers.map((name) => `"${name}"`).join(", ")}},
        {${info.samplerDeclarations
            .map(
                (decl) =>
                    `ShaderSamplerShape{ShaderSamplerSampleType::${decl.sampleType === "depth" ? "depth" : decl.sampleType === "unfilterable-float" ? "unfilterable_float" : "float_sample"}, ShaderSamplerViewDimension::${decl.viewDimension === "2d-array" ? "texture_2d_array" : "texture_2d"}, ${decl.comparison}, ${stringLiteral(decl.sampleType ?? "float")}, ${stringLiteral(decl.viewDimension ?? "2d")}}`,
            )
            .join(", ")}},
        {${info.storageBuffers
            .map(
                (buffer) =>
                    `ShaderStorageBufferInfo{"${buffer.name}", ${stringLiteral(buffer.type)}, ${buffer.vertex}, ${buffer.fragment}}`,
            )
            .join(", ")}},
        ${info.externalTextures}u,
        {${info.uniformSlots.map((slot) => `ShaderUniformInfo{"${slot.name}", "${slot.type}", ${slot.offset === undefined ? "bbl::invalid_handle" : `${slot.offset}u`}, ${slot.count}u, {${slot.defaults.map(floatLiteral).join(", ")}}}`).join(", ")}},
${
    shaderDeclarationLists
        ? `        ${info.liftedUniforms}u,
        {${info.attributes.map((name) => `"${name}"`).join(", ")}},
        shader_sources[${internSource(info.vertexSource)}u](),
        shader_sources[${internSource(info.fragmentSource)}u](),
`
        : ""
}        ${info.thinInstanceColorOption === undefined ? "js::Nullable<double>{}" : `js::Nullable<double>{${info.thinInstanceColorOption ? "1.0" : "0.0"}}`},
        {${info.system.map((bits) => `${bits}u`).join(", ")}},
${
    info.depthBias === undefined &&
    info.depthBiasSlopeScale === undefined &&
    info.depthOnlyFragment === undefined &&
    info.noDiscard === undefined &&
    info.instanceStage === undefined
        ? ""
        : `        ${info.depthBias ?? shaderDefaults.depthBias}, ${floatLiteral(info.depthBiasSlopeScale ?? shaderDefaults.depthBiasSlopeScale)}, ${info.depthOnlyFragment ?? shaderDefaults.depthOnlyFragment},${
              info.noDiscard === undefined && info.instanceStage === undefined
                  ? ""
                  : `
        ${info.noDiscard !== undefined},
        static_cast<std::uint8_t>(${info.noDiscard?.guards.length ?? 0}u),
        std::array<NoDiscardGuard, 8>{${
            !info.noDiscard || info.noDiscard.guards.length === 0
                ? ""
                : `{${info.noDiscard.guards
                      .map(
                          (guard) =>
                              `NoDiscardGuard{static_cast<std::uint16_t>(${guard.byteOffset}u), static_cast<std::uint8_t>(NoDiscardGuardOp::${guard.op}), static_cast<std::uint8_t>(${guard.clause}u), ${floatLiteral(guard.value)}, static_cast<std::uint8_t>(NoDiscardGuardSource::${guard.source ?? "uniform"}), static_cast<std::uint8_t>(${guard.storageSlot ?? 0}u)}`,
                      )
                      .join(", ")}}`
        }},${
            info.instanceStage === undefined
                ? ""
                : `
        ${instanceStageLiteral(info.instanceStage)},`
        }`
          }\n`
}\
    }`,
        );
        return {
            shaderVariantCount: shaderVariantEntries.length,
            shaderTables: shaderTablesCpp(
                [...sourcePool.keys()].map(loweredSource),
                shaderVariantEntries,
            ),
        };
    }

    // The adopted buildBindings order stamps: prove every reachable
    // family still stamps one shared non-transparent order (so the
    // emitted opaque lists can stay in append order; see order_draw_lists)
    // and lower PBR and Standard's transparent stamps directly from AST.
    private provedRenderOrderStamps(): {
        opaque: string;
        pbrTransparent: string;
        standardTransparent: string;
    } {
        const pbrRenderable = this.context.sourceFile(
            "src/material/pbr/pbr-renderable.ts",
        );
        const standardRenderable = this.context.sourceFile(
            "src/material/standard/standard-renderable.ts",
        );
        const opaque = lowerOpaqueOrderStamp([
            pbrRenderable,
            this.context.sourceFile(
                "src/material/pbr/pbr-geometry-renderable.ts",
            ),
            standardRenderable,
            this.context.sourceFile(
                "src/material/standard/standard-geometry-renderable.ts",
            ),
            this.context.sourceFile("src/material/shader/shader-renderable.ts"),
            this.context.sourceFile(
                "src/material/shader/shader-thin-instance.ts",
            ),
        ]);
        return {
            opaque,
            pbrTransparent: lowerTransparentOrderStamp(pbrRenderable),
            standardTransparent: lowerTransparentOrderStamp(standardRenderable),
        };
    }

    /** The emitted renderer_plan.hpp, verbatim from the adopted plan. */
    private renderPlanHeaderCpp(
        options: {
            standardVertexAlpha?: boolean;
            standardVertexColors?: boolean;
            meshProfiles?: MeshProfileTable;
            gpuInstancing?: boolean;
            floatingOrigin?: boolean;
            picking?: boolean;
            mirroredMeshes?: boolean;
            /** A mesh parent can be an IWorldMatrixProvider record. */
            worldMatrixProviders?: boolean;
            /** A mesh parent can be a light (`light:hierarchy`). */
            lightParents?: boolean;
            /** The scene reaches `createTransformNode`. */
            transformNodes?: boolean;
            publicCameraMatrices?: boolean;
            /** The scene reaches `setMeshOpacity`. */
            meshOpacity?: boolean;
            /** The scene reads a ShaderMaterial's declaration lists. */
            shaderDeclarationLists?: boolean;
        },
        systemMatrixEnumerators: string,
        linearToneMapping: number,
        shaderVariantCount: number,
        cullModes: PinnedCullModes,
        shaderDefaults: PinnedShaderMaterialDefaults,
    ): string {
        const frontFaces = lowerPipelineFrontFaces(
            this.context,
            options.mirroredMeshes === true,
        );
        return `#pragma once

#include <bblite/runtime.hpp>
${options.standardVertexAlpha ? "#include <bblite/js_data.hpp>\n" : ""}\
// preferred_sample_count() lives in the always-emitted pinned_surface.hpp
// (an effect-only scene compiles no render plan); included here so every
// TU that renders through the plan still sees the one definition.
#include <bblite/upstream/pinned_surface.hpp>
// CameraMatrixScalar: the width the camera's world is kept at, which the
// view transpose below reads it back in.
#include <bblite/upstream/camera_math.hpp>
#include <bblite/features/shader_external_textures.hpp>

#include <array>
#include <optional>
#include <span>
#include <vector>

${options.publicCameraMatrices ? new SceneUboLowerer(this.context).cacheHeader() : cameraChangeKeyHeader(this.context)}
namespace bbl::upstream {${options.standardVertexAlpha ? lowerStandardMeshAlpha(this.context, options.standardVertexColors) : ""}

${renderTaskPassCpp(this.context)}
${materialShadowReceiverCpp(this.context)}

inline constexpr bool public_camera_matrix_caches = ${options.publicCameraMatrices === true};
template<class Source, class Engine, class Scene, class Camera, class CameraKey, class WriteFull>
void write_retained_pass_scene_ubo(Source& source, const Engine& engine, const Scene& scene,
    Camera* camera, CameraKey&& camera_key, WriteFull&& write_full) {
${options.publicCameraMatrices ? "    write_pass_scene_ubo(source, engine, scene, camera, camera_key, write_full);" : "    (void)engine; (void)scene; (void)camera_key;\n    if (!pass_scene_block_skips(camera)) write_full(source, 0.0);"}
}

${geometryTaskCameraCpp(this.context)}

${passCameraViewportCpp(this.context)}

// ${this.context.provenance(linearRenderTaskExecuteModule, "installLinearRenderTaskExecution")}
// The value the pin writes over toneMappingEnabled while a transmission
// scene's retargeted linear pass runs. Every image-processing tail is gated
// on the scene block's vImageInfos.w >= 0.0, and this is the one write that
// closes it, leaving the processing to the trailing task.
inline constexpr float pinned_linear_tone_mapping = ${this.context.floatLiteral(linearToneMapping)};

enum class RenderMaterialKind {
    pbr,
    standard,
    shader,
    node,
};

enum class RenderBucket {
    opaque,
    alpha_mask,
    alpha_blend,
};

enum class RenderCullMode {
    back,
    none,
};

// The fixed-function arm a draw's pipeline is built at: the family, the
// blend state, the cull mode and, for the pin's glTF primitive modes, the
// topology. The winding is the pipeline kind's other axis.
enum class RenderPipelineArm {
    pbr_opaque_back,
    pbr_opaque_none,
    pbr_transparent_back,
    pbr_transparent_none,
    // The pin's own primitive state for a non-triangle mode: cull none for
    // every one of them (points and lines have no faces to cull), so the
    // blend state is the only other axis.
    pbr_opaque_points,
    pbr_opaque_lines,
    pbr_opaque_line_strip,
    pbr_transparent_points,
    pbr_transparent_lines,
    pbr_transparent_line_strip,
    standard_opaque_back,
    standard_opaque_none,
    standard_transparent_back,
    standard_transparent_none,
    shader,
    shader_a2c,
    node_opaque_back,
    node_opaque_none,
    node_transparent_back,
    node_transparent_none,
};

/**
 * How many arms the enum above names.
 *
 * A backend keys its pipeline cache by variant, kind and a handful of
 * per-pass flags, and the multiplier that separates the variant from the
 * kind has to be at least this. Emitted beside the enum so an arm added
 * here widens every key rather than silently colliding with one.
 */
inline constexpr std::size_t render_pipeline_arm_count =
    static_cast<std::size_t>(RenderPipelineArm::node_transparent_none) + 1;

/** A draw's pipeline: its fixed-function arm and its front face, two independent axes. */
struct RenderPipelineKind {
    RenderPipelineArm arm = RenderPipelineArm::pbr_opaque_back;
    bool clockwise_front_face = false;
    friend constexpr auto operator<=>(const RenderPipelineKind&, const RenderPipelineKind&) = default;
};

${renderPipelineClockwiseCpp(frontFaces)}

enum class RenderStage {
    skybox,
    opaque,
    transparent,
    ground,
};

struct RenderItem {
    MeshHandle mesh{};
    std::uint32_t geometry = invalid_handle;
    MaterialHandle material{};
    SourceMaterialDrawGuard material_guard = nullptr;
    ShaderPacketSystemOwner shader_packet{};
${options.gpuInstancing ? "    ThinMaterialBindingOwner thin_binding{};\n" : ""}\
    // The forward renderable the item was published from (SourceMaterialDraw::identity),
    // zero for an item no source output publishes.
    std::uint64_t source_identity = 0;
    // The material's \`build_generation\` the item was planned under: a
    // \`rebuildMaterial\` replaces the renderable, so the row uploads afresh.
    std::uint64_t material_build = 0;
    bool material_override = false;
    RenderMaterialKind material_kind = RenderMaterialKind::pbr;
    RenderBucket bucket = RenderBucket::opaque;
    RenderCullMode cull_mode = ${cullModes.singleSided};
    // The geometry's own primitive mode, carried per draw because that is
    // where the pin carries it: gltf-feature-primitive.ts stamps a
    // GPUPrimitiveState on the mesh and the PBR pipeline path spreads it
    // over its triangle-list default.
    MeshTopology topology = MeshTopology::triangles;
    std::uint32_t shader_variant = 0;
    // The mesh's winding mark: its geometry is wound against the
    // procedural convention (the pin's \`_primitiveFeatures\` bit 11). Each
    // family's pipeline front face follows from it
    // (\`render_pipeline_clockwise\`).
    bool reverse_winding = false;
    bool alpha_to_coverage = false;
    bool transmissive = false;
${
    options.meshOpacity
        ? `    // The installed mesh-feature encoders' bits the binding resolved: the
    // render plan's at its build, an explicit task entry's when the task
    // resolved it (\`RenderTaskMesh::mesh_feature_extra\`). The bucket and
    // both PALs' variant keys read them here rather than off the record.
    std::uint32_t mesh_feature_extra = 0;
`
        : ""
}\
    // The pin's direct bucket: a shader material declaring external
    // textures rebinds them per draw, after the opaque bundle replays.
    bool direct = false;
    bool skybox_mode = false;
${
    options.picking
        ? `    // Whether the scene holds the mesh, which its picker draws; a task can draw others.
    bool scene_member = true;
`
        : ""
}\
    double order = 0.0;
};

struct RenderDrawCommand {
    std::uint32_t item_index = invalid_handle;
    RenderItem item{};
    RenderPipelineKind pipeline{};
    float sort_distance = 0.0f;
};

struct RenderDrawList {
    std::vector<RenderDrawCommand> commands;
    // updateBindings precedes draw visibility filtering in render-task-base.ts.
    std::vector<RenderDrawCommand> binding_updates;
    // Transparent bindings survive a bare visibility write between frames.
    std::vector<RenderDrawCommand> visibility_candidates;
};

struct RenderDrawLists {
    RenderDrawList opaque;
    RenderDrawList transparent;
};

struct RenderPlan {
    std::vector<RenderItem> items;
    // GPU rows for explicit tasks follow the scene's own renderable rows.
    std::size_t auxiliary_item_count = 0;
    [[nodiscard]] std::span<const RenderItem> scene_items() const {
        return std::span<const RenderItem>{items}.first(items.size() - auxiliary_item_count);
    }
    RenderDrawLists draw_lists;
    std::array<RenderStage, 4> stages{
        RenderStage::skybox,
        RenderStage::opaque,
        RenderStage::transparent,
        RenderStage::ground,
    };
};

struct RenderFeatures {
    bool standard_material = false;
    bool no_color_material = false;
    bool shader_material = false;
    bool node_material = false;
    // Reached depth-target uses, independent of a variant's uniform blocks.
    std::vector<bool> shader_shadow_variants;
};

// Generated per-scene shader-variant metadata: pipeline state from the
// pinned shader-pipeline mapping and the reflected per-stage uniform
// blocks, with reflected offsets for system members and gathers from the
// material's flat custom-value storage.
// Which matrix each system slot carries, emitted from
// shaderSystemMatrixTable so this order and the compiler's cannot
// disagree. The pin lets a caller name any of nine system uniforms; these
// are the ones a reached scene can declare (all but alphaCutoff),
// and they head the block in the order the caller declared
// them.
enum class ShaderSystemMatrix : std::uint8_t {
${systemMatrixEnumerators}
};

struct ShaderSystemUniform {
    ShaderSystemMatrix source;
    std::uint32_t float_offset;
};

struct ShaderVariantStageBlock {
    bool present = false;
    std::vector<ShaderSystemUniform> system_uniforms;
    std::uint32_t float_size = 0;
    // {block float offset, value float offset, float count}
    std::vector<std::array<std::uint32_t, 3>> gather;
};

// The pin's own material._topology, defaulted to "triangle-list": a
// material states the primitive its pipeline is built at, and the line
// family is the one reached material that names a second one.
enum class ShaderTopology : std::uint8_t {
    triangle_list,
    line_list,
};

enum class ShaderSamplerSampleType : std::uint8_t {
    float_sample,
    unfilterable_float,
    depth,
};

enum class ShaderSamplerViewDimension : std::uint8_t {
    texture_2d,
    texture_2d_array,
};

struct ShaderSamplerShape {
    ShaderSamplerSampleType sample_type =
        ShaderSamplerSampleType::float_sample;
    ShaderSamplerViewDimension view_dimension =
        ShaderSamplerViewDimension::texture_2d;
    bool comparison = false;
    const char* sample_type_name = "float";
    const char* view_dimension_name = "2d";
};

struct ShaderStorageBufferInfo {
    const char* name = "";
    const char* type = "";
    bool vertex = false;
    bool fragment = false;
};

struct ShaderUniformInfo {
    const char* name;
    const char* type;
    std::uint32_t offset;
    std::uint32_t count;
    std::vector<float> defaults;
};

enum class NoDiscardGuardOp : std::uint8_t {
    gt = 0,
    ge = 1,
    lt = 2,
    le = 3,
    ne = 4,
    eq = 5,
};

enum class NoDiscardGuardSource : std::uint8_t {
    uniform = 0,
    storage_scalar = 1,
    storage_all = 2,
};

struct NoDiscardGuard {
    std::uint16_t byte_offset = 0;
    std::uint8_t op = 0;
    std::uint8_t clause = 0;
    float value = 0.0f;
    std::uint8_t source = 0;
    std::uint8_t storage_slot = 0;
};

// A thin-instance variant whose vertex stage splits (shader-instance-stage.ts):
// the instance cull pass also evaluates, once per instance, what the vertex
// stage derives from the instance alone, drops an instance that stage would
// collapse to a point, and writes the values per-vertex work reads as payload
// records; <name>.staged.vert reads them back as instance-rate attributes.
struct ShaderInstanceStageInfo {
    // How many vec4 records one instance carries; zero for a variant that
    // keeps its one vertex stage.
    std::uint8_t payload_count = 0;
    // Whether <name>.inst.comp copies the instances' colour records.
    bool colors = false;
    // The locations <name>.staged.vert declares: the variant's own, then
    // one per payload record.
    std::uint8_t attribute_count = 0;
    std::array<std::uint8_t, 16> attribute_locations{};
    // Where the instance stage's own resources sit in <name>.inst.comp:
    // the vertex stage's uniform block, the payload records, then declared
    // sampler n's texture at first_sampler_binding + 2n with its sampler one
    // after, and declared storage buffer m at first_storage_binding + m.
    std::uint32_t resource_group = 0;
    std::uint32_t uniform_binding = 0;
    std::uint32_t records_binding = 0;
    std::uint32_t first_sampler_binding = 0;
    std::uint32_t first_storage_binding = 0;
    const char* compute_entry = "";
};

struct ShaderVariantInfo {
    const char* name = "";
    bool draw_reachable = true;
    ShaderTopology topology = ShaderTopology::triangle_list;
    // The material reads the mesh's per-instance RGBA stream, so its
    // pipeline declares the lane the pin's own thin-instance module
    // appends and its draws bind that buffer.
    bool instance_colors = false;
    bool thin_instances = false;
    bool runtime_instance_layout_check = false;
    bool alpha_blending = false;
    bool additive_blending = false;
    std::optional<BlendFactors> blend;
    bool alpha_testing = false;
    bool back_face_culling = true;
    bool depth_write = true;
    std::optional<DepthCompare> depth_compare;
    std::uint32_t value_count = 0;
    std::vector<float> defaults;
    ShaderVariantStageBlock vertex;
    ShaderVariantStageBlock fragment;
    // The material's declared sampler names, in the order its samplers
    // option gave them and then its externalTextures -- which is the order
    // the setters index and the material record stores. The compiled stage
    // may keep fewer, at its own dense registers, so a backend that binds by
    // register looks the surviving name up here.
    std::vector<const char*> samplers;
    std::vector<ShaderSamplerShape> sampler_shapes;
    std::vector<ShaderStorageBufferInfo> storage_buffers;
    // How many trailing samplers are the material's externalTextures: the
    // slots setShaderExternalTexture fills with a video's frame.
    std::uint32_t external_textures = 0;
    std::vector<ShaderUniformInfo> uniform_slots;
${
    options.shaderDeclarationLists
        ? `    // How many trailing uniform_slots are source numbers lifted into
    // uniforms; the material's uniformDecls holds the slots before them.
    std::uint32_t lifted_uniforms = 0;
    // The material's attributes option, in its order.
    std::vector<const char*> attributes;
    std::string_view vertex_source;
    std::string_view fragment_source;
`
        : ""
}    js::Nullable<double> thin_instance_color_option;
    // The declared system uniforms' dependency bits, in their layout's order
    // (shader-system-dependencies.ts).
    std::vector<std::uint32_t> system_dependencies;
    std::int32_t depth_bias = ${shaderDefaults.depthBias};
    float depth_bias_slope_scale = ${this.context.floatLiteral(shaderDefaults.depthBiasSlopeScale)};
    bool depth_only_fragment = ${shaderDefaults.depthOnlyFragment};
    bool has_no_discard_variant = false;
    std::uint8_t no_discard_guard_count = 0;
    std::array<NoDiscardGuard, 8> no_discard_guards{};
    ShaderInstanceStageInfo instance_stage{};
};

constexpr std::uint32_t shader_variant_count() {
    return ${shaderVariantCount}u;
}
const ShaderVariantInfo& shader_variant_info(std::uint32_t variant);

inline void require_shader_instance_layout(const RenderItem& item, const Engine& engine) {
    if (item.material_kind != RenderMaterialKind::shader) return;
    const auto& info = shader_variant_info(item.shader_variant);
    if (!info.runtime_instance_layout_check) return;
    const auto& mesh = ${recordAt("engine.meshes", "item.mesh")};
    const bool has_pool = ${options.gpuInstancing ? "item.thin_binding ? static_cast<bool>(item.thin_binding->pool) : " : ""}static_cast<bool>(mesh.thin_instances);
    const bool has_colors = ${options.gpuInstancing ? "item.thin_binding ? item.thin_binding->shader_has_color : " : ""}(mesh.thin_instances && mesh.thin_instances->colors.has_value() && info.thin_instance_color_option.value_or(1.0) != 0.0);
    // A colour pool the program has no lane for is never read: the pin's
    // appended lane goes unused, so only a missing pool or colours refuse.
    if (has_pool != info.thin_instances || (has_pool && info.instance_colors && !has_colors)) {
        throw std::runtime_error(std::string("Shader material '") + info.name +
            "' cannot draw with this thin-instance layout; its matrix and color lanes differ from the compiled program.");
    }
}

#if BBLITE_SHADER_EXTERNAL_TEXTURES
// The bind-time checks the pin runs whenever a shader packet binds its
// external textures (material_shader_external.cpp).
void require_shader_external_textures(const Engine& engine, const RenderPlan& plan);
#endif

struct PbrUniforms {
    std::array<float, 4> light_direction{};
    std::array<float, 4> light_color{};
    std::array<float, 4> ground_color{};
    std::array<float, 4> light_direction_2{};
    std::array<float, 4> light_color_2{};
    std::array<float, 4> ground_color_2{};
    std::array<float, 4> camera_position{};
    std::array<float, 4> camera_forward_near{};
    std::array<float, 4> view_right{};
    std::array<float, 4> view_up{};
    std::array<float, 4> view_forward{};
    std::array<float, 4> base_color_factor{};
    std::array<float, 4> emissive_factor{};
    std::array<float, 4> material_factors{};
    std::array<float, 4> environment_factors{};
    std::array<float, 4> material_options{};
    std::array<float, 4> normal_options{};
    std::array<float, 4> image_processing_options{};
    std::array<std::array<float, 4>, 9> spherical_harmonics{};
};

${options.meshProfiles ? "void begin_scene_mesh_profile(Engine& engine, std::uint32_t profile);\n" : ""}\
RenderPlan build_render_plan(const Scene& scene, const Engine& engine);
RenderFeatures build_render_features(
    const Scene& scene,
    const Engine& engine);
RenderDrawLists build_render_draw_lists(
    std::span<const RenderItem> items,
    const Engine& engine);
RenderDrawLists build_render_task_draw_lists(
    const RenderPlan& plan,
    const Engine& engine,
    const FrameTaskRecord& task);
struct CameraBasis {
    Vec3 eye;
    Vec3 forward;
    Vec3 right;
    Vec3 up;
};
CameraBasis camera_basis(const CameraRecord& camera);
/** The transparent list's per-frame refresh: its visible candidates, sorted
 *  back to front under the pass camera (\`sortTransparentBindings\`), which
 *  a camera-less pass skips as the pin's own early return does. */
void sort_transparent_draws(
    RenderDrawList& transparent,
    const Engine& engine,
    const CameraRecord* camera);
RenderItem bind_render_item(
    RenderItem item,
    const Engine& engine,
    MaterialHandle material);
RenderPipelineKind render_pipeline_kind(const RenderItem& item);
// The aspect ratio is a JavaScript number in
// src/camera/camera.ts getEffectiveAspectRatio, and the pinned
// projection writer divides by it before its single float32 store.
/** The render-target ratio a camera's viewport scales, which is the ratio
 *  every projection below is built at. A camera with no viewport takes the
 *  pin's own literal 1 and reads exactly as it did. */
double effective_aspect_ratio(
    const CameraRecord& camera,
    double target_width,
    double target_height);
${lowerShaderSystemDependencyConstants(this.context)}
${lowerShaderSystemMatrixRouting(this.context)}
${lowerShaderSystemCache(this.context)}
${lowerShaderBindingUpdate(this.context)}
${lowerThinInstanceBindingUpdate(this.context)}
/** The pixel rectangle a scene pass sets its viewport and scissor to. */
PixelViewport resolve_camera_viewport(
    const CameraRecord& camera,
    double target_width,
    double target_height);
/** The perspective projection alone, which the splat stage reads beside the
 *  view and the skybox builds its own view-projection from. */
std::array<float, 16> build_projection(
    const CameraRecord& camera,
    double aspect);
/** The projection the scene's own view-projection is built from -- the same
 *  arm, so a shader material declaring the projection system uniform reads
 *  the factor of that product rather than a second answer to it. */
std::array<float, 16> build_scene_projection(
    const CameraRecord& camera,
    double aspect);
std::array<float, 16> build_view_projection(
    const CameraRecord& camera,
    double aspect);
// The pin's scene.view, from the camera's own world matrix. Declared because
// the pinned PBR variants read it out of the scene block a PAL fills, where the
// transcribed fragment never needed it.
std::array<float, 16> build_view_matrix(
    const std::array<CameraMatrixScalar, 16>& camera_world);
std::array<float, 16> build_camera_view_matrix(const CameraRecord& camera);
${lowerShaderSystemWriter(this.context)}
${lowerShaderSystemBlockFinish(this.context)}js::F32Array get_camera_view_matrix(const CameraRecord& camera);
js::F32Array get_camera_projection_matrix(const CameraRecord& camera, double aspectRatio);
js::F32Array get_camera_view_projection_matrix(const CameraRecord& camera, double aspectRatio);
// One mesh's local matrix, from the pin's own composeTrsLocalMatrix: the
// always-emitted pinned_world_transform.hpp composition (trs_matrix) over
// the mesh record, kept as a plain function so a fixture can stand in for
// it.
std::array<float, 16> mesh_local_matrix(const MeshRecord& mesh);
// One mesh's \`worldMatrix\`: its own composition under its parent chain.
//
// world-matrix-state.ts resolves a node's world as parent.worldMatrix
// times local, recursively. A mesh's parent is a mesh, a transform node or
// the node world its loader recorded (\`parent_world\`, the imported root's
// live edit on its left); a factory mesh with none is its own local matrix.
std::array<float, 16> mesh_world_matrix(
    const Engine& engine,
    const MeshRecord& mesh);
// The same world at the composition's own double width, for a consumer
// that subtracts an eye before narrowing.
std::array<double, 16> mesh_world_matrix_f64(
    const Engine& engine,
    const MeshRecord& mesh);
// The corresponding world matrix for the parent kind setParent accepts.
std::array<float, 16> transform_node_world(
    const Engine& engine,
    TransformNodeHandle node);

${
    options.mirroredMeshes
        ? `// The mirrored-mesh watcher, run once per frame on an opted-in scene.
//
// std-mirrored-support.ts compares each mesh's live world determinant
// against the sign its renderable was built at and enqueues a material
// swap when the sign flips, because frontFace is baked into the pipeline
// object. Returns whether any mesh flipped, which is this port's
// equivalent of that queue: the caller rebuilds the render plan, which is
// where a pipeline is chosen.
bool refresh_mirrored_meshes(Scene& scene, Engine& engine);`
        : ""
}\
${
    options.floatingOrigin
        ? `// A mesh's world matrix, eye-relative: the camera's world translation is
// subtracted from the double composition before the single float store,
// the precision-recovery trick of pack-mat4-with-offset.ts.
std::array<float, 16> mesh_world_eye_relative(
    const Engine& engine,
    const MeshRecord& mesh,
    Vec3d eye);`
        : ""
}\
${options.gpuInstancing ? pinnedInstanceAttributesCpp(this.context) : ""}\
${
    options.picking
        ? `// src/picking/gpu-picker.ts: the picker walks the scene's meshes and
// takes the ones whose pickable flag is not false. One definition, because
// both backends' pick passes ask it, and because the pin's own predicate has
// arms this port has not reached yet -- a supplied pickFilter, and
// picking-ignore.ts's PickIgnore set -- which belong beside this one rather
// than in two hand-written guards.
//
// It reads the RECORD, not the render item: upstream re-walks scene.meshes on
// every pickAsync, so a flag written after the last membership change still
// reaches the next pick. A copy taken when the plan was built would freeze it.
bool pick_candidate(const MeshRecord& mesh);
`
        : ""
}// scene-node.ts visible: undefined or true draws, false skips. One
// definition, because the draw-list seam and both backends' depth-only task
// path ask it -- that path consumes no draw list, so it cannot inherit the
// seam's answer. The seam re-runs on the visibility epoch (setMeshVisible's
// bump), which is what makes an epoch write land the same frame while a
// bare field write waits for the next rebuild.
bool mesh_draws(const MeshRecord& mesh);
bool render_item_material_draws(const RenderItem& item, const Engine& engine);
bool render_item_draws_now(const RenderItem& item, const Engine& engine);
// src/render/mesh-light-selection.ts lightAffectsMesh: a light applies to the meshes its
// includedOnlyMeshIds names, or to every mesh its excludedMeshIds does
// not. One definition, because both the Standard slot writer and the pinned
// per-draw mesh block need the same per-mesh light set.
bool light_affects_mesh(
    const LightRecord& light,
    MeshHandle mesh);
// src/render/mesh-light-selection.ts writeMeshLightSelection's walk: how many
// of the scene's lights affect a mesh, and the pin's type of the last one --
// the single light when only one does. The PBR variant key and the group
// widening's light paths walk it alike.
struct MeshLightSelection {
    std::uint32_t count = 0;
    std::string_view single_type;
};
MeshLightSelection mesh_light_selection(
    const Engine& engine,
    const Scene& scene,
    MeshHandle mesh);
PbrUniforms build_pbr_uniforms(
    const Scene& scene,
    const Engine& engine,
    const CameraRecord& camera,
    const RenderItem& item);

} // namespace bbl::upstream
`;
    }

    /** The emitted renderer_plan.cpp, verbatim from the adopted plan. */
    private renderPlanSourceCpp(
        options: {
            shaderPrograms?: CompiledShaderProgram[];
            standardVertexAlpha?: boolean;
            standardVertexColors?: boolean;
            meshProfiles?: MeshProfileTable;
            nodeVisibility?: boolean;
            orthographicCamera?: boolean;
            publicCameraMatrices?: boolean;
            gpuInstancing?: boolean;
            environmentRotation?: boolean;
            floatingOrigin?: boolean;
            picking?: boolean;
            mirroredMeshes?: boolean;
            /** The scene reaches `setMeshOpacity`. */
            meshOpacity?: boolean;
            /** A mesh parent can be an IWorldMatrixProvider record. */
            worldMatrixProviders?: boolean;
            /** A mesh parent can be a light (`light:hierarchy`). */
            lightParents?: boolean;
            /** The scene reaches `createTransformNode`. */
            transformNodes?: boolean;
            /** The scene composed a node-material geometry-output view. */
            nodeGeometryViews?: boolean;
        },
        inputs: {
            viewMatrixBody: string;
            renderOrderStamps: {
                opaque: string;
                pbrTransparent: string;
                standardTransparent: string;
            };
            drawListRules: PinnedDrawListRules;
            shaderVariantCount: number;
            shaderTables: string;
            secondAnalyticLightFill: string;
            perspectiveWriter: string;
            orthoWriter: string;
            cameraViewport: string;
        },
    ): string {
        const {
            viewMatrixBody,
            renderOrderStamps,
            drawListRules,
            shaderVariantCount,
            shaderTables,
            secondAnalyticLightFill,
            perspectiveWriter,
            orthoWriter,
            cameraViewport,
        } = inputs;
        const transparentSortSkip = transparentSortSkipCpp(this.context);
        return `// ${this.context.provenance(
            renderTaskModule,
            "_buildBindings",
            `${renderTaskModule}#sortTransparentBindings`,
        )}
#include <bblite/upstream/renderer_plan.hpp>
#include <bblite/js_data.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/camera_math.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/light_kinds.hpp>
#include <bblite/upstream/transparent_order.hpp>
// The Standard bucket reads the lowered feature word; the PBR header goes
// first because the Standard one hoists the shared mirrors only without it.
#if BBLITE_PBR_VARIANTS > 0
#include <bblite/upstream/pbr_variants.hpp>
#endif
#if BBLITE_STANDARD_VARIANTS > 0
#include <bblite/upstream/standard_variants.hpp>
#endif
${options.lightParents ? "#include <bblite/upstream/light_matrix.hpp>\n" : ""}\
${options.meshOpacity ? "#include <bblite/upstream/mesh_opacity.hpp>\n" : ""}\
${options.gpuInstancing ? "#include <bblite/upstream/pinned_mesh_features.hpp>\n#if BBLITE_NODE_VARIANTS > 0\n#include <bblite/upstream/node_variants.hpp>\n#endif\n" : ""}\

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <stdexcept>
#include <iterator>

${options.publicCameraMatrices ? lowerCameraMatrixCaches(this.context, options.orthographicCamera === true) : ""}
${options.gpuInstancing ? `namespace bbl {\n${lowerThinInstanceBindingCreation(this.context)}\n}\n` : ""}
namespace bbl::upstream {

// src/camera/camera.ts getViewMatrix: the rotation is the transpose of
// the world matrix's basis and the translation is that basis applied to
// the negated eye, computed from the float32 world matrix in JavaScript
// doubles and stored once into the float32 view cache.
//
// Outside the anonymous namespace because a PAL binding the pinned PBR
// variants fills the pin's own scene block, which carries scene.view.
std::array<float, 16> build_view_matrix(
    const std::array<CameraMatrixScalar, 16>& world) {
${viewMatrixBody}\
    return view;
}

std::array<float, 16> build_camera_view_matrix(const CameraRecord& camera) {
${
    options.publicCameraMatrices
        ? `    const auto values = get_camera_view_matrix(camera);
    std::array<float, 16> result{};
    std::copy_n(values.begin(), 16, result.begin());
    return result;`
        : "    return build_view_matrix(camera_world_matrix(camera));"
}
}

RenderItem bind_render_item(
    RenderItem item,
    const Engine& engine,
    MaterialHandle material_handle) {
    item.material = material_handle;
    if (material_handle.value >= engine.materials.size()) {
        return item;
    }
    const MaterialRecord& material = ${recordAt("engine.materials", "material_handle")};
    item.material_build = material.build_generation;
    item.material_kind = material.shader_material
            ? RenderMaterialKind::shader
            : material.node_material
            ? RenderMaterialKind::node
            : material.standard_material
            ? RenderMaterialKind::standard
            : RenderMaterialKind::pbr;
${lowerRenderBucket(this.context, options)}
    item.cull_mode = material.double_sided
        ? ${drawListRules.cullModes.doubleSided}
        : ${drawListRules.cullModes.singleSided};
    item.shader_variant = material.shader_variant;
    item.direct = material.shader_material &&
        shader_variant_info(material.shader_variant).external_textures > 0;
    item.alpha_to_coverage = material.alpha_to_coverage;
    item.transmissive = ${drawListRules.transmissivePredicate};
    item.skybox_mode = material.skybox_mode;
    return item;
}

namespace {

RenderPipelineArm render_pipeline_arm(const RenderItem& item) {
    const bool transparent =
        item.bucket == RenderBucket::alpha_blend;
    const bool double_sided =
        item.cull_mode == RenderCullMode::none;
    switch (item.material_kind) {
        case RenderMaterialKind::pbr:
            // buildPrimitiveState resolves the whole fixed-function
            // state from the topology index alone, so for a non-triangle
            // primitive the material's cull mode does not reach the
            // pipeline: points and lines have no faces to cull.
            switch (item.topology) {
                case MeshTopology::points:
                    return transparent
                        ? RenderPipelineArm::pbr_transparent_points
                        : RenderPipelineArm::pbr_opaque_points;
                case MeshTopology::lines:
                    return transparent
                        ? RenderPipelineArm::pbr_transparent_lines
                        : RenderPipelineArm::pbr_opaque_lines;
                case MeshTopology::line_strip:
                    return transparent
                        ? RenderPipelineArm::pbr_transparent_line_strip
                        : RenderPipelineArm::pbr_opaque_line_strip;
                case MeshTopology::triangles:
                    break;
            }
            if (transparent) {
                return double_sided
                    ? RenderPipelineArm::pbr_transparent_none
                    : RenderPipelineArm::pbr_transparent_back;
            }
            return double_sided
                ? RenderPipelineArm::pbr_opaque_none
                : RenderPipelineArm::pbr_opaque_back;
        case RenderMaterialKind::standard:
            if (transparent) {
                return double_sided
                    ? RenderPipelineArm::standard_transparent_none
                    : RenderPipelineArm::standard_transparent_back;
            }
            return double_sided
                ? RenderPipelineArm::standard_opaque_none
                : RenderPipelineArm::standard_opaque_back;
        case RenderMaterialKind::shader:
            return item.alpha_to_coverage
                ? RenderPipelineArm::shader_a2c
                : RenderPipelineArm::shader;
        // A node graph's blend state is its own. parseNodeMaterialFromSnippet
        // stores the graph-derived alpha-combine mode on the material, so the
        // ordinary bucket axis selects the matching fixed-function arm.
        case RenderMaterialKind::node:
            if (transparent) {
                return double_sided
                    ? RenderPipelineArm::node_transparent_none
                    : RenderPipelineArm::node_transparent_back;
            }
            return double_sided
                ? RenderPipelineArm::node_opaque_none
                : RenderPipelineArm::node_opaque_back;
    }
    return RenderPipelineArm::pbr_opaque_back;
}

} // namespace

RenderPipelineKind render_pipeline_kind(const RenderItem& item) {
    return RenderPipelineKind{
        render_pipeline_arm(item),
        render_pipeline_clockwise(item.material_kind, item.reverse_winding),
    };
}

namespace {

void append_draw(
    RenderDrawLists& result,
    std::uint32_t item_index,
    const RenderItem& item,
    const Engine& engine) {
${options.shaderPrograms?.some(checksInstanceLayout) ? "    require_shader_instance_layout(item, engine);\n" : ""}\
    // Opaque lists are the pin's cached render bundles: visibility is read when a bundle
    // is RECORDED, and the two writers differ by design. setMeshVisible
    // bumps the visibility epoch, which the backends answer by re-running
    // this build -- a hide or show lands that frame. A bare visible
    // field write bumps nothing and waits for the next rebuild, the pin's
    // documented deferral, measured by the regression-mesh-flags gate.
    // Never filtered when choosing pick candidates (see pick_candidate
    // above): a hidden mesh stays a pick candidate, so it stays in the
    // plan and drops only from the lists.
    RenderDrawCommand command;
    command.item_index = item_index;
    command.item = item;
    command.pipeline = render_pipeline_kind(item);
    RenderDrawList& list =
        ${drawListRules.transparentBucketPredicate}
            ? result.transparent
            : result.opaque;
    if (&list == &result.transparent) {
        // render-task.ts drawList reads transparent visibility every frame.
        list.visibility_candidates.push_back(command);
    }
    list.binding_updates.push_back(command);
    if (!mesh_draws(${recordAt("engine.meshes", "item.mesh")})) {
        return;
    }
    const auto& mesh = ${recordAt("engine.meshes", "item.mesh")};
    if (!(mesh.thin_instances && mesh.thin_instances->gpu_culling_enabled) && !render_item_material_draws(item, engine)) return;
    list.commands.push_back(command);
}

// pin-adopted(opaque-order): buildBindings orders the opaque and direct
// buckets by renderable.order and the pass draws the direct one after the
// opaque bundle. Equal defaults preserve the source _renderables walk
// through stable_sort; an explicit Mesh.renderOrder moves only the draws the
// source asked it to move.
void order_draw_lists(RenderDrawLists& lists) {
    const auto before = [](const RenderDrawCommand& left, const RenderDrawCommand& right) {
            if (left.item.direct != right.item.direct) return right.item.direct;
            return left.item.order < right.item.order;
        };
    std::stable_sort(lists.opaque.commands.begin(), lists.opaque.commands.end(), before);
    std::stable_sort(lists.opaque.binding_updates.begin(), lists.opaque.binding_updates.end(), before);
}

double default_render_order(const RenderItem& item) {
    if (
        item.bucket != RenderBucket::alpha_blend &&
        !item.transmissive) {
        return ${renderOrderStamps.opaque}.0;
    }
    return item.material_kind == RenderMaterialKind::standard
        ? ${renderOrderStamps.standardTransparent}.0
        : ${renderOrderStamps.pbrTransparent}.0;
}

} // namespace

void include_material_features(
    RenderFeatures& features,
    const Engine& engine,
    MaterialHandle handle,
    bool shadow_pass = false) {
    if (handle.value >= engine.materials.size()) return;
    const MaterialRecord& material = ${recordAt("engine.materials", "handle")};
    features.standard_material |= material.standard_material;
    features.no_color_material |= material.no_color && !shadow_pass;
    features.shader_material |= material.shader_material;
    features.node_material |= material.node_material;
    if (shadow_pass && material.shader_material) {
        features.shader_shadow_variants.at(material.shader_variant) = true;
    }
}

RenderFeatures build_render_features(
    const Scene& scene,
    const Engine& engine) {
    RenderFeatures result;
    result.shader_shadow_variants.resize(shader_variant_count());
    for (const MeshHandle handle : scene.meshes) {
        if (handle.value < engine.meshes.size()) {
            include_material_features(
                result,
                engine,
                ${recordAt("engine.meshes", "handle")}.material);
        }
    }
    for (const FrameTaskRecord& task : engine.frame_tasks) {
        for (const RenderTaskMesh& entry : task.render_meshes) {
            include_material_features(
                result, engine, render_task_mesh_material(engine, entry),
                task.render.shadow_generator.value != invalid_handle);
        }
    }
    return result;
}

const ShaderVariantInfo& shader_variant_info(std::uint32_t variant) {
${shaderTables}
}

RenderDrawLists build_render_draw_lists(
    std::span<const RenderItem> items,
    const Engine& engine) {
    RenderDrawLists result;
    result.opaque.commands.reserve(items.size());
    result.transparent.commands.reserve(items.size());
    for (std::size_t index = 0; index < items.size(); ++index) {
        append_draw(
            result,
            static_cast<std::uint32_t>(index),
            bind_render_item(
                items[index],
                engine,
                items[index].material),
            engine);
    }
    order_draw_lists(result);
    return result;
}

${shaderVariantCount || options.gpuInstancing ? renderTaskShaderPacketOwnersCpp(this.context, options.gpuInstancing) : ""}
RenderDrawLists build_render_task_draw_lists(
    const RenderPlan& plan,
    const Engine& engine,
    const FrameTaskRecord& task) {
    const auto items = std::span<const RenderItem>{plan.items};
    if (task.kind == FrameTaskKind::geometry) {
        RenderDrawLists result;
        result.opaque.commands.reserve(items.size());
        result.transparent.commands.reserve(items.size());
        for (std::size_t index = 0; index < plan.scene_items().size(); ++index) {
            const RenderItem item = bind_render_item(
                items[index],
                engine,
                items[index].material);
            if (
                item.material_kind != RenderMaterialKind::pbr &&
${
    options.nodeGeometryViews
        ? `                // \`resolveMaterialFamily\` admits the node family to a
                // geometry task beside the other two, and this scene
                // composed a geometry view for every graph a task draws.
                item.material_kind != RenderMaterialKind::node &&
`
        : ""
}\
                item.material_kind != RenderMaterialKind::standard) {
                continue;
            }
            append_draw(
                result,
                static_cast<std::uint32_t>(index),
                item,
                engine);
        }
        order_draw_lists(result);
        return result;
    }
    if (task.kind != FrameTaskKind::render) {
        return build_render_draw_lists(plan.scene_items(), engine);
    }
    if (task.render_meshes.empty()) {
        return task.render.auto_mirror
            ? build_render_draw_lists(plan.scene_items(), engine)
            : RenderDrawLists{};
    }
    RenderDrawLists result;
    result.opaque.commands.reserve(task.render_meshes.size());
    result.transparent.commands.reserve(task.render_meshes.size());
${shaderVariantCount || options.gpuInstancing ? `    const auto packet_owners = prepare_render_task_shader_packets(task${options.gpuInstancing ? ", engine" : ""});` : ""}
${
    options.meshOpacity
        ? `    // An entry the task has not resolved yet resolves at this first build.
    resolve_render_task_mesh_extras(engine, task);
`
        : ""
}\
    for (std::size_t entry_index = 0; entry_index < task.render_meshes.size(); ++entry_index) {
        const RenderTaskMesh& entry = task.render_meshes[entry_index];
        const auto material = render_task_mesh_material(engine, entry);
        if (material.value == invalid_handle) continue;
        const auto found = std::find_if(
            items.begin(),
            items.end(),
            [&](const RenderItem& item) {
                return item.mesh == entry.mesh;
            });
        if (found == items.end()) {
            // A queued explicit task mesh retired by removeFromScene before task
            // recording has released its geometry, so build_render_plan omits its
            // GPU row until onBeforeRender detaches it with removeMeshFromTask.
            const auto* mesh = current_mesh_record(engine, entry.mesh);
            if (mesh && mesh->retired) {
                continue;
            }
            throw std::runtime_error("Explicit render task mesh has no native GPU row.");
        }
        const std::uint32_t item_index =
            static_cast<std::uint32_t>(
                std::distance(items.begin(), found));
${
    options.meshOpacity
        ? `        // The entry draws the binding its task resolved; one that follows
        // its mesh (\`enableRenderTaskMeshRefresh\`, no override) rebinds
        // with the scene's generation, which a crossing of 1 moves.
        RenderItem source = *found;
        source.mesh_feature_extra = entry.follows_material
            ? pinned_mesh_feature_extra(${recordAt("engine.meshes", "entry.mesh")})
            : *entry.mesh_feature_extra;
        auto overridden = bind_render_item(source, engine, material);`
        : "        auto overridden = bind_render_item(*found, engine, material);"
}
        overridden.material_override = true;
${shaderVariantCount || options.gpuInstancing ? `        overridden.shader_packet = packet_owners[entry_index]${options.gpuInstancing ? ".shader_packet" : ""};` : ""}
${options.gpuInstancing ? "        overridden.thin_binding = packet_owners[entry_index].thin_binding;" : ""}
        append_draw(
            result,
            item_index,
            overridden,
            engine);
    }
    order_draw_lists(result);
${shaderVariantCount || options.gpuInstancing ? "    publish_render_task_shader_packets(task, packet_owners);" : ""}
    return result;
}

// The view basis every camera-facing computation starts from: the eye the
// pinned ArcRotate formula puts the camera at, and the orthonormal frame
// looking at its target. Written once because a camera feature that
// changes it -- an orthographic volume, a different up axis -- has to
// change it everywhere at once.
// The eye is read out of the pinned camera world matrix (src/camera/camera.ts
// getCameraPosition reads column 3), and the frame out of the pinned view
// matrix: whatever the handedness, its rows are the world directions of
// the view space every shader sees (+X right, +Y up, +Z forward), so these
// are the same float32 values every pinned consumer sees.
CameraBasis camera_basis(const CameraRecord& camera) {
    const std::array<CameraMatrixScalar, 16> world =
        camera_world_matrix(camera);
    const std::array<float, 16> view = build_view_matrix(world);
    const auto row = [&](std::size_t index) {
        return Vec3{view[index], view[4 + index], view[8 + index]};
    };
    return CameraBasis{
        Vec3{
            static_cast<float>(world[12]),
            static_cast<float>(world[13]),
            static_cast<float>(world[14]),
        },
        row(2),
        row(0),
        row(1),
    };
}

void sort_transparent_draws(
    RenderDrawList& transparent,
    const Engine& engine,
    const CameraRecord* camera) {
    auto& commands = transparent.visibility_candidates;
    // sortTransparentBindings' own early return.
    if (!(${transparentSortSkip})) {
        const std::array<float, 16> view = build_camera_view_matrix(*camera);
        for (RenderDrawCommand& command : commands) {
            if (command.item.mesh.value >= engine.meshes.size()) {
                command.sort_distance = static_cast<float>(
                    transparent_sort_distance(nullptr, view));
                continue;
            }
            const MeshRecord& mesh = ${recordAt("engine.meshes", "command.item.mesh")};
            // pin-adopted(sort-center): both pinned families store sortCenter =
            // worldMatrix[12..14] (pbr-renderable.ts / standard-renderable.ts),
            // the draw world's translation -- never the bounds center.
            const std::array<float, 16> world = mesh_world_matrix(engine, mesh);
            const std::array<double, 3> center{
                static_cast<double>(world[${drawListRules.sortCenterIndices[0]}]),
                static_cast<double>(world[${drawListRules.sortCenterIndices[1]}]),
                static_cast<double>(world[${drawListRules.sortCenterIndices[2]}]),
            };
            // The pinned view-space depth of that center.
            command.sort_distance = static_cast<float>(
                transparent_sort_distance(&center, view));
        }
        struct SortBinding {
            double distance;
            double order;
        };
        std::stable_sort(
            commands.begin(),
            commands.end(),
            [](const RenderDrawCommand& left, const RenderDrawCommand& right) {
                return compare_transparent_order(
                           SortBinding{
                               static_cast<double>(left.sort_distance),
                               left.item.order,
                           },
                           SortBinding{
                               static_cast<double>(right.sort_distance),
                               right.item.order,
                           }) < 0.0;
            });
    }
    // The pin's drawList skips a hidden mesh at the draw; this list is this
    // port's per-frame answer to it, refreshed whether or not it sorted.
    transparent.commands.clear();
    for (const RenderDrawCommand& command : commands) {
        if (${options.meshOpacity ? `!(${transparentDrawSkipCpp(this.context, recordAt("engine.meshes", "command.item.mesh"))})` : `mesh_draws(${recordAt("engine.meshes", "command.item.mesh")})`} && render_item_material_draws(command.item, engine)) {
            transparent.commands.push_back(command);
        }
    }
    // Mesh.renderOnTop draws after every other transparent mesh.
    std::stable_partition(
        transparent.commands.begin(),
        transparent.commands.end(),
        [&engine](const RenderDrawCommand& command) {
            return !${recordAt("engine.meshes", "command.item.mesh")}.render_on_top;
        });
}

${options.meshProfiles ? meshProfileBeginCpp : ""}\

RenderPlan build_render_plan(const Scene& scene, const Engine& engine) {
    RenderPlan result;
    result.items.reserve(scene.meshes.size());
    const auto append_item = [&](MeshHandle handle, MaterialHandle material, SourceMaterialDrawGuard guard) {
        if (handle.value >= engine.meshes.size()) {
            return;
        }
        const MeshRecord& mesh = ${recordAt("engine.meshes", "handle")};
        if (mesh.geometry >= engine.geometries.size()) {
            return;
        }
        RenderItem item;
        item.mesh = handle;
        item.geometry = mesh.geometry;
        item.reverse_winding =
            mesh.clockwise_front_face;
        item.topology = engine.geometries[mesh.geometry].topology;
${options.meshOpacity ? "        item.mesh_feature_extra = pinned_mesh_feature_extra(mesh);\n" : ""}\
        RenderItem bound =
            bind_render_item(item, engine, material);
        if (bound.material_kind == RenderMaterialKind::pbr && mesh.primitive_override) {
            const auto& primitive = *mesh.primitive_override;
            bound.topology = primitive.topology;
            if (primitive.cull_none) bound.cull_mode = *primitive.cull_none ? RenderCullMode::none : RenderCullMode::back;
            if (primitive.clockwise_front_face) bound.reverse_winding = *primitive.clockwise_front_face;
        }
        bound.material_guard = guard;
        bound.order = mesh.has_render_order
            ? mesh.render_order
            : default_render_order(bound);
        result.items.push_back(bound);
    };
    if (scene.state->source_material_publication) {
        for (const auto& output : scene.state->material_outputs) {
            const auto previous_size = result.items.size();
            append_item(output->mesh, output->material, output->guard);
            if (result.items.size() == previous_size) continue;
            auto& item = result.items.back();
            item.source_identity = output->identity;
${options.gpuInstancing ? "            item.thin_binding = output->thin_binding;" : ""}
${
    options.publicCameraMatrices
        ? `            if (item.material_kind == RenderMaterialKind::shader) {
                if (!output->shader_packet) output->shader_packet = std::make_shared<std::shared_ptr<ShaderPacketSystemState>>();
                item.shader_packet = output->shader_packet;
            }`
        : ""
}
        }
    } else {
        for (const auto handle : scene.meshes) {
            if (handle.value < engine.meshes.size()) append_item(handle, ${recordAt("engine.meshes", "handle")}.material, nullptr);
        }
    }
    // resolvePendingTaskMeshes rebuilds queued mesh/material pairs independently
    // of scene membership. These rows supply native geometry storage only;
    // each task's existing packet owner still supplies its renderable state.
    const std::size_t scene_item_count = result.items.size();
    std::vector<bool> stored;
    const auto append_storage = [&](MeshHandle mesh, MaterialHandle material) {
        if (stored.empty()) {
            stored.resize(engine.meshes.size());
            for (const RenderItem& item : result.items) stored[item.mesh.value] = true;
        }
        if (mesh.value >= stored.size() || stored[mesh.value]) return;
        stored[mesh.value] = true;
        append_item(mesh, material, nullptr);
    };
    for (const auto task_handle : scene.frame_passes()) {
        const auto& task = ${recordAt("engine.frame_tasks", "task_handle")};
        if (task.kind != FrameTaskKind::render) continue;
        for (const auto& entry : task.render_meshes) {
            const auto material = render_task_mesh_material(engine, entry);
            if (material.value != invalid_handle) append_storage(entry.mesh, material);
        }
    }
${
    options.picking
        ? `    // src/picking/gpu-picker.ts draws every mesh of the scene, one without a
    // material included, and none a task alone draws.
    for (const MeshHandle mesh : scene.meshes) append_storage(mesh, MaterialHandle{});
    if (result.items.size() > scene_item_count) {
        std::vector<bool> member(engine.meshes.size());
        for (const MeshHandle mesh : scene.meshes) member[mesh.value] = true;
        for (std::size_t index = scene_item_count; index < result.items.size(); ++index)
            result.items[index].scene_member = member[result.items[index].mesh.value];
    }
`
        : ""
}\
    result.auxiliary_item_count = result.items.size() - scene_item_count;
    result.draw_lists =
        build_render_draw_lists(result.scene_items(), engine);
    return result;
}

// The pinned perspective writer, translated whole below. It maps
// near -> 1 and far -> 0 and the engine compares greater-equal
// (src/engine/render-target.ts REVERSE_DEPTH_COMPARE), which is the one
// convention every pinned family renders under, so it is the one this
// renderer writes -- for the scene's own view and for the skybox's alike.
//
// Ahead of them, src/camera/camera.ts getEffectiveAspectRatio and
// src/camera/viewport.ts resolveCameraViewport, translated whole: the two
// places a camera's normalized viewport is read. A camera without one takes
// the pin's own whole-target answer in both, which is why every projection
// below is built through the first unconditionally.
${cameraViewport}

${perspectiveWriter}
${
    orthoWriter
        ? `
${orthoWriter}
`
        : ""
}\

std::array<float, 16> build_projection(
    const CameraRecord& camera,
    double aspect) {
    // The pinned writer stores only the five perspective lanes and relies
    // on an already-zero target, which the fresh array provides.
    std::array<float, 16> projection{};
    mat4_perspective_lh_to_ref(
        projection,
        camera.fov,
        aspect,
        camera.near_plane,
        camera.far_plane);
    return projection;
}

std::array<float, 16> build_scene_projection(
    const CameraRecord& camera,
    double aspect) {
${
    options.publicCameraMatrices
        ? `    const auto values = get_camera_projection_matrix(camera, aspect);
    std::array<float, 16> result{};
    std::copy_n(values.begin(), 16, result.begin());
    return result;
}
`
        : `
${
    options.orthographicCamera
        ? `    if (camera.orthographic) {
        std::array<float, 16> projection{};
${new CameraLowerer(this.context).lowerOrthographicProjection()}
        return projection;
    }
`
        : ""
}\
    return build_projection(camera, aspect);
}
`
}

std::array<float, 16> build_view_projection(
    const CameraRecord& camera,
    double aspect) {
${
    options.publicCameraMatrices
        ? `    const auto values = get_camera_view_projection_matrix(camera, aspect);
    std::array<float, 16> result{};
    std::copy_n(values.begin(), 16, result.begin());
    return result;`
        : `
    const std::array<float, 16> view =
        build_view_matrix(camera_world_matrix(camera));
    return matrix_product(build_scene_projection(camera, aspect), view);
`
}
}

// Internal matrix consumers read the same cached storage as the public getter.
std::array<float, 16> transform_node_world(
    const Engine& engine,
    TransformNodeHandle node) {
    if (node.value >= engine.transform_nodes.size()) {
        return std::array<float, 16>{
            1.0f, 0.0f, 0.0f, 0.0f,
            0.0f, 1.0f, 0.0f, 0.0f,
            0.0f, 0.0f, 1.0f, 0.0f,
            0.0f, 0.0f, 0.0f, 1.0f};
    }
    const auto view = transform_node_world_view(engine, node);
    std::array<float, 16> result{};
    std::copy_n(view.begin(), 16, result.begin());
    return result;
}

// The root a record composes under when no mesh or transform node parents
// it: the node world a loader recorded, with the imported root's live edit
// on its left, or nothing at all for a factory mesh.
std::optional<std::array<float, 16>> mesh_root_world(const MeshRecord& mesh) {
    if (outer_transform_is_identity(mesh)) return mesh.parent_world;
    const std::array<float, 16> outer = outer_transform_matrix(mesh);
    return mesh.parent_world ? matrix_product(outer, *mesh.parent_world) : outer;
}

std::array<float, 16> mesh_world_matrix(
    const Engine& engine,
    const MeshRecord& mesh) {
    std::array<float, 16> local = mesh_local_matrix(mesh);
    if (mesh.parent.value < engine.meshes.size()) {
        return matrix_product(
            mesh_world_matrix(engine, ${recordAt("engine.meshes", "mesh.parent")}),
            local);
    }
    if (mesh.transform_parent.value < engine.transform_nodes.size()) {
        return matrix_product(
            transform_node_world(engine, mesh.transform_parent),
            local);
    }
    if (mesh.provider_world) {
        // Before the first poll the provider is read live.
        return matrix_product(
            mesh.provider_world_snapshot ? *mesh.provider_world_snapshot : mesh.provider_world(),
            local);
    }${
        options.lightParents
            ? `
    if (mesh.light_parent.value < engine.lights.size()) {
        // A light is a tagged host: its child composes the light's world
        // as it is now, and the light's own writes push the invalidation.
        return matrix_product(
            light_world_matrix(${recordAt("engine.lights", "mesh.light_parent")}),
            local);
    }`
            : ""
    }
    const std::optional<std::array<float, 16>> root = mesh_root_world(mesh);
    return root ? matrix_product(*root, local) : local;
}

${
    options.mirroredMeshes
        ? `bool refresh_mirrored_meshes(Scene& scene, Engine& engine) {
    bool flipped = false;
    for (const MeshHandle handle : scene.meshes) {
        if (handle.value >= engine.meshes.size()) continue;
        MeshRecord& mesh = ${recordAt("engine.meshes", "handle")};
        // The pin compares the live determinant to its authored sign. A
        // loader reconciled its indices and front face against the world it
        // loaded, and recorded the baseline that world's handedness XORs
        // back to that state, so an imported mesh keeps its winding and a
        // procedural one still flips.
        const bool transform_mirrored =
            pinned_mat4_determinant3(mesh_world_matrix(engine, mesh)) < 0.0;
        const bool clockwise_front_face =
            mesh.authored_clockwise_front_face != transform_mirrored;
        if (
            mesh.mirrored_seen &&
            mesh.clockwise_front_face == clockwise_front_face) {
            continue;
        }
        // The winding itself is not the watcher's: the pin's mesh-feature
        // hook sets it from the live determinant every time a renderable
        // composes, so a mesh mirrored BEFORE its renderable was built
        // carries it from the first frame. What the watcher adds is the
        // rebuild, and only a mesh it has already seen can have flipped.
        const bool seen = mesh.mirrored_seen;
        mesh.clockwise_front_face = clockwise_front_face;
        mesh.mirrored_seen = true;
        if (seen) flipped = true;
    }
    return flipped;
}
`
        : ""
}std::array<float, 16> mesh_local_matrix(const MeshRecord& mesh) {
    return trs_matrix(mesh);
}

// The same world at the composition's own double width: the record's TRS in
// double under its loaded parent world, the imported root's outer transform
// on the left through the pinned writer's F64 arm. A mesh under a mesh or a
// transform node reads the stored f32 chain. Shadow fitting and
// floating-origin packing share it, and both subtract an eye from the result
// before narrowing.
std::array<double, 16> mesh_world_matrix_f64(
    const Engine& engine,
    const MeshRecord& mesh) {
    std::array<double, 16> world{};
    if (
        mesh.parent.value < engine.meshes.size() ||
        mesh.transform_parent.value < engine.transform_nodes.size() ||
        mesh.provider_world) {
        const std::array<float, 16> parented = mesh_world_matrix(engine, mesh);
        std::copy(parented.begin(), parented.end(), world.begin());
        return world;
    }
    const std::array<double, 16> local = trs_local_matrix(mesh);
    if (!mesh.parent_world) return outer_transform_product(mesh, local);
    std::array<double, 16> root{};
    std::copy(mesh.parent_world->begin(), mesh.parent_world->end(), root.begin());
    root = outer_transform_product(mesh, root);
    mat4_multiply_into_f64(world, 0, root, 0, local, 0);
    return world;
}

${
    options.floatingOrigin
        ? `// The eye-relative world of one mesh, declared above.
//
// packMat4IntoF32WithOffset over the double composition: the offset is the
// active camera's world translation, taken off the same matrix the view
// transpose reads, and large - large = small runs at full double width
// before the single float store rounds the small remainder.
std::array<float, 16> mesh_world_eye_relative(
    const Engine& engine,
    const MeshRecord& mesh,
    Vec3d eye) {
    std::array<double, 16> world = mesh_world_matrix_f64(engine, mesh);
    world[12] -= eye.x;
    world[13] -= eye.y;
    world[14] -= eye.z;
    return narrow_mat4(world);
}

`
        : ""
}\
${
    options.picking
        ? `// src/picking/gpu-picker.ts: mesh.pickable !== false, where an
// unwritten flag is pickable -- which the record's flag projects.
bool pick_candidate(const MeshRecord& mesh) {
    return mesh.pickable;
}

`
        : ""
}// scene-node.ts visible, written by scene code and materialized per mesh by
// the KHR_node_visibility loader and the animation pointer, exactly as the
    // pinned setSubtreeVisible materializes it per node. Instance count belongs
    // to draw encoding; zero-count bindings still synchronize before visibility.
    bool mesh_draws(const MeshRecord& mesh) {
        return mesh.visible;
    }

bool render_item_material_draws(const RenderItem& item, const Engine& engine) {
    return !item.material_guard || item.material_guard(${recordAt("engine.meshes", "item.mesh")}.material, item.material, item.material_override);
}

bool render_item_draws_now(const RenderItem& item, const Engine& engine) {
    if (!item.material_guard || item.material_override) return true;
    // Ordinary opaque commands replay the source bundle. Direct and transparent
    // bindings evaluate their captured-material guard on every source draw.
    const auto& mesh = ${recordAt("engine.meshes", "item.mesh")};
    return (item.bucket != RenderBucket::alpha_blend && !item.transmissive &&
        !(mesh.thin_instances && mesh.thin_instances->gpu_culling_enabled)) || render_item_material_draws(item, engine);
}

// src/render/mesh-light-selection.ts lightAffectsMesh.
bool light_affects_mesh(
    const LightRecord& light,
    MeshHandle mesh) {
    if (light.included_meshes.empty()) {
        return std::find(
                   light.excluded_meshes.begin(),
                   light.excluded_meshes.end(),
                   mesh) == light.excluded_meshes.end();
    }
    return std::find(
               light.included_meshes.begin(),
               light.included_meshes.end(),
               mesh) != light.included_meshes.end();
}

// src/render/mesh-light-selection.ts writeMeshLightSelection's walk.
MeshLightSelection mesh_light_selection(
    const Engine& engine,
    const Scene& scene,
    MeshHandle mesh) {
    MeshLightSelection selection;
    for (const LightHandle handle : scene.lights) {
        const LightRecord* light = handle_find(engine.lights, handle);
        if (!light || !light_affects_mesh(*light, mesh)) continue;
        ++selection.count;
        selection.single_type = pinned_light_type(light->kind);
    }
    return selection;
}

PbrUniforms build_pbr_uniforms(
    const Scene& scene,
    const Engine& engine,
    const CameraRecord& camera,
    const RenderItem& item) {
    PbrUniforms result;
    result.light_direction[1] = 1.0f;
    // Analytic light kinds encode in light_direction.w: 0 hemispheric,
    // 1 point, 2 directional (src/material/pbr/fragments/
    // singlelight-directional-wgsl.ts drives the directional block).
    const auto write_pbr_light =
        [&engine](
            const LightHandle handle,
            std::array<float, 4>& light_direction,
            std::array<float, 4>& light_color,
            std::array<float, 4>& ground_color) {
        if (handle.value >= engine.lights.size()) {
            return;
        }
        const LightRecord& light = ${recordAt("engine.lights", "handle")};
        const auto light_world = light_world_matrix(light);
        std::array<float, 3> world_direction{};
${new LightLowerer(this.context).lowerDirectionBody("world_direction", "0", "light_world", "light.direction")}
        const Vec3 direction{world_direction[0], world_direction[1], world_direction[2]};
        // The kind tag this struct encodes -- 0 hemispheric, 1 point,
        // 2 directional -- is the retired transcribed fragment's own, and it
        // has no spot: that fragment is gone and every PBR draw now binds the
        // pin's own lights block, which the capture dumps beside this one
        // with the cone in it. So a spot writes its direction and colour,
        // which this layout CAN say, and tags itself -1, which is no kind at
        // all rather than a neighbour's.
        light_direction =
            light.kind == LightKind::point
                ? std::array<float, 4>{
                      light_world[12],
                      light_world[13],
                      light_world[14],
                      1.0f,
                  }
                : std::array<float, 4>{
                      direction.x,
                      direction.y,
                      direction.z,
                      light.kind == LightKind::directional
                          ? 2.0f
                          : light.kind == LightKind::spot
                              ? -1.0f
                              : 0.0f,
                  };
        light_color = {
            static_cast<float>(light.diffuse_color.r),
            static_cast<float>(light.diffuse_color.g),
            static_cast<float>(light.diffuse_color.b),
            static_cast<float>(light.intensity),
        };
        ground_color = {
            light.ground_color.r,
            light.ground_color.g,
            light.ground_color.b,
            light.kind == LightKind::point ? light.range : 0.0f,
        };
    };
    if (!scene.lights.empty()) {
        write_pbr_light(
            scene.lights.front(),
            result.light_direction,
            result.light_color,
            result.ground_color);
    }
${secondAnalyticLightFill}    const CameraBasis basis = camera_basis(camera);
    const Vec3& eye = basis.eye;
    const Vec3& forward = basis.forward;
    const Vec3& right = basis.right;
    const Vec3& up = basis.up;
    result.camera_position = {
        eye.x,
        eye.y,
        eye.z,
        static_cast<float>(camera.far_plane),
    };
    result.camera_forward_near = {
        forward.x,
        forward.y,
        forward.z,
        static_cast<float>(camera.near_plane),
    };
    result.view_right = {right.x, right.y, right.z, 0.0f};
    result.view_up = {up.x, up.y, up.z, 0.0f};
    result.view_forward = {forward.x, forward.y, forward.z, 0.0f};
    result.base_color_factor = {1.0f, 1.0f, 1.0f, 1.0f};
    result.material_factors = {
        1.0f,
        1.0f,
        0.0f,
        scene.environment.has_irradiance ? 1.0f : 0.0f,
    };
    result.environment_factors = {
        scene.environment.exposure,
        scene.environment.contrast,
        scene.environment.lod_generation_scale,
        scene.environment.tone_mapping_enabled ? 1.0f : 0.0f,
    };
    result.image_processing_options[0] =
        scene.transmission_enabled ? 1.0f : 0.0f;
${
    options.environmentRotation
        ? `    result.image_processing_options[1] =
        scene.environment.rotation_y;
`
        : ""
}\
    if (item.material.value < engine.materials.size()) {
        const MaterialRecord& material = ${recordAt("engine.materials", "item.material")};
        result.base_color_factor = {
            material.base_color_factor.r,
            material.base_color_factor.g,
            material.base_color_factor.b,
            material.base_color_factor.a,
        };
        result.emissive_factor = {
            material.emissive_factor.r,
            material.emissive_factor.g,
            material.emissive_factor.b,
            material.specular_aa ? 1.0f : 0.0f,
        };
        result.material_factors[0] = material.metallic_factor;
        result.material_factors[1] = material.roughness_factor;
        result.material_factors[2] = material.has_occlusion_texture
            ? material.occlusion_strength
            : 0.0f;
        result.material_factors[3] =
            scene.environment.has_irradiance
                ? material.environment_intensity
                : 0.0f;
        result.light_color[3] *= material.direct_intensity;
        // The pinned extra-light terms multiply material.directIntensity
        // explicitly (src/material/pbr/fragments/multilight-wgsl.ts), so
        // the second analytic slot folds it into its intensity scalar
        // exactly like the primary slot.
        result.light_color_2[3] *= material.direct_intensity;
        result.material_options[2] = material.unlit ? 1.0f : 0.0f;
        result.material_options[3] = material.double_sided ? 1.0f : 0.0f;
        result.normal_options[1] =
            material.normal_texture.bytes.empty() ? 0.0f : 1.0f;
        const float dielectric_ratio =
            (material.index_of_refraction - 1.0f) /
            (material.index_of_refraction + 1.0f);
        result.normal_options[2] =
            material.has_ior
                ? dielectric_ratio * dielectric_ratio
                : material.reflectance;
        result.normal_options[3] = material.normal_texture_scale;
        if (
            item.geometry < engine.geometries.size() &&
            !engine.geometries[item.geometry].has_tangents &&
            !material.normal_texture.bytes.empty()) {
            result.normal_options[0] = 1.0f;
        }
        result.material_options[0] =
            material.alpha_mode == MaterialAlphaMode::blend
                ? 2.0f
                : material.alpha_mode == MaterialAlphaMode::mask
                    ? 1.0f
                    : 0.0f;
        result.material_options[1] = material.alpha_cutoff;
    }
    for (std::size_t index = 0; index < scene.environment.spherical_harmonics.size(); ++index) {
        result.spherical_harmonics[index] = {
            scene.environment.spherical_harmonics[index].r,
            scene.environment.spherical_harmonics[index].g,
            scene.environment.spherical_harmonics[index].b,
            0.0f,
        };
    }
    return result;
}

} // namespace bbl::upstream

namespace bbl {
${options.publicCameraMatrices ? lowerShaderPacketCameraInitialization(this.context) : "void initialize_shader_packet_camera_cache(const Scene&, const MaterialRecord&) {}"}
} // namespace bbl
`;
    }

    public lowerShaders(
        options: {
            transmission?: boolean;
            fog?: boolean;
            shaderPrograms: CompiledShaderProgram[];
            idDiagnostics: boolean;
            geometryOutputTasks: GeometryOutputTaskManifest[];
            frameGraph?: boolean;
            gpuDeformation?: boolean;
            morphStorage?: boolean;
            gpuInstancing?: boolean;
            /** The scene reaches `mesh:thin-instance-gpu-culling`: its cull runs the instance stages. */
            thinInstanceGpuCulling?: boolean;
        } = {
            transmission: true,
            shaderPrograms: [],
            idDiagnostics: true,
            geometryOutputTasks: [],
            gpuDeformation: false,
            morphStorage: false,
            gpuInstancing: false,
        },
    ): LoweredShader[] {
        this.assertPinnedRestatedContracts(options);
        const result: LoweredShader[] = [];
        if (options.fog) {
            const unportedFogSurfaces: readonly (readonly [
                boolean | undefined,
                string,
            ])[] = [
                [options.transmission, "transmission"],
                [options.geometryOutputTasks.length > 0, "geometry outputs"],
            ];
            for (const [reached, label] of unportedFogSurfaces) {
                if (reached) {
                    throw new Error(
                        `Scene fog is currently ported for PBR and Standard surfaces; ${label} with fog are not supported yet.`,
                    );
                }
            }
        }
        if (options.idDiagnostics) {
            result.push(
                {
                    output: "upstream/shaders/diagnostic.vert.native.wgsl",
                    data: diagnosticVertexWgsl(
                        options.gpuDeformation,
                        options.gpuInstancing,
                        options.morphStorage,
                        this.context,
                    ),
                },
                {
                    output: "upstream/shaders/diagnostic-id.frag.native.wgsl",
                    data: diagnosticIdFragmentWgsl(),
                },
                {
                    output: "upstream/shaders/diagnostic-cluster.frag.native.wgsl",
                    data: diagnosticClusterFragmentWgsl(),
                },
            );
        }
        if (options.frameGraph || options.geometryOutputTasks.length > 0) {
            result.push(
                {
                    output: "upstream/shaders/blit.vert.native.wgsl",
                    data: blitVertexWgsl(this.context),
                },
                {
                    output: "upstream/shaders/blit.frag.native.wgsl",
                    data: blitFragmentWgsl(this.context),
                },
                {
                    output: "upstream/shaders/depth-only.frag.native.wgsl",
                    data: depthOnlyFragmentWgsl(),
                },
            );
        }
        const sceneUniformsWgsl =
            options.shaderPrograms.length > 0
                ? this.compiledSceneUniformsWgsl()
                : "";
        for (const source of options.shaderPrograms) {
            if (source.drawReachable === false) continue;
            const name = source.name;
            // The skinning lanes are the deformation stage's: geometry
            // without them has no joints or weights to read.
            if (
                !options.gpuDeformation &&
                readsSkinningAttributes(source.attributes)
            )
                throw new Error(
                    `Shader material '${name}' reads joints or weights, which only skinned geometry (GPU deformation) carries.`,
                );
            const { program, noDiscard } = this.loweredProgram(source);
            // D3D12 links separately compiled signatures by register. Both
            // stages must put position after locations when the fragment
            // does not declare it, including flat-only fragment inputs.
            const fragmentInputs =
                program.fragment.entryPoint.parameters.flatMap((parameter) =>
                    parameter.attribute
                        ? [parameter]
                        : (program.fragment.structs.find(
                              (structure) => structure.name === parameter.type,
                          )?.members ?? []),
                );
            const positionFirst = fragmentInputs.some(
                ({ attribute }) =>
                    attribute?.kind === "builtin" &&
                    attribute.value === "position",
            );
            // The prelude's `defines` lines come from the pin's own
            // builder; everything else in it this port re-addresses.
            const defineText = pinnedShaderDefineText(
                this.context,
                source.defines ?? [],
            );
            const instanceStage = options.thinInstanceGpuCulling
                ? this.instanceStage(source)
                : undefined;
            result.push(
                {
                    output: `upstream/shaders/${name}.vert.wgsl`,
                    data:
                        `// ${this.context.provenance(shaderPipelineModule, "buildShaderPrelude")}\n` +
                        composeStandaloneWgsl(
                            source,
                            sceneUniformsWgsl,
                            "vertex",
                            defineText,
                        ),
                },
                {
                    output: `upstream/shaders/${name}.frag.wgsl`,
                    data:
                        `// ${this.context.provenance(shaderPipelineModule, "buildShaderPrelude")}\n` +
                        composeStandaloneWgsl(
                            source,
                            sceneUniformsWgsl,
                            "fragment",
                            defineText,
                        ),
                },
                {
                    output: `upstream/shaders/${name}.vert.native.wgsl`,
                    positionFirst,
                    data: emitNativeWgslProgram(program, "vertex", defineText),
                },
                {
                    output: `upstream/shaders/${name}.frag.native.wgsl`,
                    positionFirst,
                    data: emitNativeWgslProgram(
                        program,
                        "fragment",
                        defineText,
                    ),
                },
                ...(noDiscard
                    ? [
                          {
                              output: `upstream/shaders/${name}.nodiscard.frag.native.wgsl`,
                              positionFirst,
                              data: emitNativeNoDiscardFragment(
                                  noDiscard,
                                  defineText,
                              ),
                          },
                      ]
                    : []),
                ...(instanceStage
                    ? [
                          {
                              output: `upstream/shaders/${name}.staged.vert.native.wgsl`,
                              positionFirst,
                              data: instanceStage.vertex,
                          },
                          {
                              output: `upstream/shaders/${name}.inst.comp.native.wgsl`,
                              family: "compute" as const,
                              entryPoint: instanceStage.computeEntryPoint,
                              data: `// ${this.context.provenance(thinInstanceCullModule, "prepareTiCull")}\n${instanceStage.compute}`,
                          },
                      ]
                    : []),
            );
        }
        return result;
    }

    /**
     * The pinned facts this port restates rather than reads, asserted before
     * any file is rendered so a pin that changes one refuses generation by
     * name. The shader formulas need no rows: every stage that carries one is
     * composed from the pin's own text.
     *
     * - Both PALs draw a fixed skybox/opaque/transparent/ground stage
     *   sequence that mirrors the background renderables' order stamps.
     * - The DDS packager reads the skybox cube as the rgba16float texels
     *   `loadDdsCube` uploads.
     * - Both PALs copy scene colour before the first transmissive draw, the
     *   grab `executePassWithTransmission` performs.
     * - The custom-shader composer re-addresses the pin's prelude bindings
     *   and splices the scene-uniform block the pin imports.
     */
    private assertPinnedRestatedContracts(options: {
        shaderPrograms: CompiledShaderProgram[];
    }): void {
        if (options.shaderPrograms.length > 0) {
            const { declaration } = this.context.functionDeclaration(
                sceneUniformsModule,
                "_packSceneUniforms",
            );
            this.context.assertStatementShapes(
                declaration,
                declaration.body!.statements.slice(0, 7),
                `data.fill(0);
                 const viewProj = getViewProjectionMatrix(camera, aspect);
                 const viewMat = getViewMatrix(camera);
                 const wm = camera.worldMatrix;
                 packMat4IntoF32(data, viewProj, 0);
                 packMat4IntoF32(data, viewMat, 16);
                 if (eng.useFloatingOrigin) {
                     data[32] = 0; data[33] = 0; data[34] = 0;
                 } else {
                     data[32] = wm[12]!; data[33] = wm[13]!; data[34] = wm[14]!;
                 }`,
                "Shader scene camera fields",
            );
        }
        const orderStamps = (scope: ts.Node) =>
            this.context.findNodes(
                scope,
                (node): node is ts.PropertyAssignment =>
                    ts.isPropertyAssignment(node) &&
                    ts.isIdentifier(node.name) &&
                    node.name.text === "order",
            );
        // A factory that returns a shared Renderable shell (the cubemap
        // skyboxes' `createCubemapSkyboxRenderable`), directly or through
        // the local it returns, stamps through it.
        const stampScope = (
            factory: ts.FunctionDeclaration,
        ): ts.FunctionDeclaration => {
            if (orderStamps(factory).length) return factory;
            const returned = finalReturn(factory.body)?.expression;
            const shell =
                returned && ts.isIdentifier(returned)
                    ? this.context.initializerOf(returned)
                    : returned;
            return shell &&
                ts.isCallExpression(shell) &&
                ts.isIdentifier(shell.expression)
                ? this.context.functionOf(shell.expression).declaration
                : factory;
        };
        for (const [{ modulePath, factory }, order] of [
            [backgroundFactories.ddsSkybox, 0],
            [backgroundFactories.hdrSkybox, 0],
            [backgroundFactories.ground, 200],
        ] as const) {
            const declaration = stampScope(
                this.context.functionDeclaration(modulePath, factory)
                    .declaration,
            );
            const [stamp, ...others] = orderStamps(declaration);
            if (
                !stamp ||
                others.length ||
                this.context.numericValue(
                    stamp.initializer,
                    stamp.getSourceFile(),
                ) !== order
            ) {
                this.context.contractError(
                    declaration,
                    `Expected ${factory} to stamp order ${order}, which the native background stage sequence mirrors.`,
                );
            }
        }
        const ddsCube = this.context.functionDeclaration(
            backgroundFactories.ddsSkybox.modulePath,
            "loadDdsCube",
        );
        const ddsFormat = this.context.variableInitializer(
            ddsCube.declaration,
            "fmt",
        );
        if (
            this.context.stringValue(ddsFormat, ddsCube.file) !== "rgba16float"
        ) {
            this.context.contractError(
                ddsFormat,
                "Expected loadDdsCube to upload rgba16float texels, which the DDS packager reads.",
            );
        }
        const transmissionPass = this.context.functionDeclaration(
            transmissionFrameGraphModule,
            "executePassWithTransmission",
        );
        if (
            !this.context.hasCall(
                transmissionPass.declaration,
                "updateTransmissionTexture",
            )
        ) {
            this.context.contractError(
                transmissionPass.declaration,
                "Expected executePassWithTransmission to grab scene colour before a transmissive draw.",
            );
        }
        if (options.shaderPrograms.length === 0) return;
        const { declaration: preludeDecl } = this.context.functionDeclaration(
            shaderPipelineModule,
            "buildShaderPrelude",
        );
        const preludeText = preludeDecl.getText(preludeDecl.getSourceFile());
        for (const marker of [
            packagedWgsl`@group(1) @binding(0) var<uniform> shaderSystem`,
            packagedWgsl`@group(1) @binding(1) var<uniform> shaderUniforms`,
            // The template's own placeholders, kept as above.
            packagedWgsl`@location(\${i}) \${attr}: \${vbSupport?._wgslType(material, attr) ?? _attributeInfo(attr)._type}`,
        ]) {
            if (!preludeText.includes(marker)) {
                throw new Error(
                    `Pinned custom shader composition changed: ${marker}.`,
                );
            }
        }
        const sceneUniformsFile = this.context.sourceFile(
            sceneUniformsSourceModule,
        );
        const hasSceneUniformsImport = sceneUniformsFile.statements.some(
            (statement) =>
                ts.isImportDeclaration(statement) &&
                statement.importClause?.name?.text === "sceneUniformsWgsl" &&
                ts.isStringLiteral(statement.moduleSpecifier) &&
                statement.moduleSpecifier.text ===
                    "../../shaders/scene-uniforms.wgsl?raw",
        );
        if (!hasSceneUniformsImport) {
            throw new Error("Pinned scene uniform WGSL import changed.");
        }
    }

    public compiledSceneUniformsWgsl(): string {
        const path = resolve(
            this.context.store.packageRoot,
            "lib/shader/scene-uniforms.js",
        );
        const cached = compiledSceneUniformsWgslCache.get(path);
        if (cached !== undefined) {
            return cached;
        }
        const text = extractPackagedStringLiteral(
            readPinnedLibraryModule("shader/scene-uniforms.js"),
            "SCENE_UBO_WGSL",
        );
        compiledSceneUniformsWgslCache.set(path, text);
        return text;
    }

    public shaderMaterialReflections(
        programs: CompiledShaderProgram[],
    ): ShaderProgramReflection[] {
        return programs
            .filter((program) => program.drawReachable !== false)
            .map((program) => this.loweredProgram(program).program.reflection);
    }

    public fidelityManifest(): RendererFidelityManifest {
        return {
            sourceLanguage: "WGSL",
            emittedSources: ["HLSL", "MSL"],
            compiledArtifacts: ["DXIL", "SPIR-V"],
            bindingContract: {
                vertexUniformSpace: 1,
                sampledTextureSpace: 2,
                fragmentUniformSpace: 3,
            },
            textureContract: {
                materialTextures: "texture-format",
                environment: "linear-rgba16f",
                brdfLut: "linear-rgba16f",
            },
            invariants: [
                {
                    id: "surface-msaa",
                    upstreamModule: surfaceModule,
                    upstreamMarker: "Defaults to `4`.",
                    nativeBehavior:
                        "SDL_GPU requests 4x MSAA and resolves into the single-sample presentation or capture target.",
                    validation: ["edge MAD attribution"],
                },
                {
                    id: "pbr-skybox-mode",
                    upstreamModule: iblSkyboxModule,
                    upstreamMarker: PBR_SKYBOX_VIEW_RAY,
                    nativeBehavior:
                        "Skybox-mode PBR materials sample the environment along the camera-to-fragment ray with a dedicated unbiased skyboxAlphaG LOD and omit diffuse irradiance.",
                    validation: ["skybox gate parity"],
                },
                {
                    id: "scene-color-transmission",
                    upstreamModule: transmissionFrameGraphModule,
                    upstreamMarker: "updateTransmissionTexture(state, engine)",
                    nativeBehavior:
                        "PAL renders linear RGBA16F scene color, copies completed opaque color and its pinned mip chain before the first transmissive draw, then applies image processing once to the final visible output.",
                    validation: ["scene-color gate parity"],
                },
                {
                    id: "ior-fresnel",
                    upstreamModule: dielectricLoaderModule,
                    upstreamMarker: "((ior - 1) / (ior + 1)) ** 2 / 0.04",
                    nativeBehavior:
                        "KHR_materials_ior maps to dielectric F0=((ior-1)/(ior+1))^2 and the transmitted lobe uses the Fresnel complement.",
                    validation: ["IOR gate parity"],
                },
                {
                    id: "volume-beer-lambert",
                    upstreamModule: refractionModule,
                    upstreamMarker: packagedWgsl`let ab=exp(material.volumeParams.rgb*th)`,
                    nativeBehavior:
                        "KHR_materials_volume attenuation uses exp(log(attenuationColor)/attenuationDistance * thickness).",
                    validation: ["volume gate parity"],
                },
                {
                    id: "clearcoat-layer",
                    upstreamModule: clearcoatFragmentModule,
                    upstreamMarker: CLEARCOAT_IBL_CONSERVATION,
                    nativeBehavior:
                        "KHR_materials_clearcoat adds a GGX/Kelemen direct lobe and a Jones analytical IBL lobe, attenuates the base layer by 1-F(ccF0)*intensity, and keeps the glTF loader's disabled F0 remap.",
                    validation: ["scene 28 GPU parity"],
                },
                {
                    id: "sheen-layer",
                    upstreamModule: sheenFragmentModule,
                    upstreamMarker: SHEEN_ALBEDO_SCALING,
                    nativeBehavior:
                        "KHR_materials_sheen uses the Charlie distribution with Ashikhmin visibility, samples the BRDF LUT blue channel at sheen roughness, and scales the base layer by 1-maxSheenColor*brdf.b.",
                    validation: ["scene 29 GPU parity"],
                },
                {
                    id: "iridescence-thin-film",
                    upstreamModule: iridescenceFragmentModule,
                    upstreamMarker: packagedWgsl`let opd=2.0*iridescenceIor*thickness*cosTheta2;`,
                    nativeBehavior:
                        "KHR_materials_iridescence evaluates Babylon's thin-film airy summation in XYZ and blends the result into base F0 by the iridescence intensity.",
                    validation: ["scene 178 GPU parity"],
                },
                {
                    id: "dispersion-chromatic-refraction",
                    upstreamModule: dispersionWgslModule,
                    upstreamMarker: packagedWgsl`let spread=0.04*material.volumeParams.w*(realIOR-1.0);`,
                    nativeBehavior:
                        "KHR_materials_dispersion splits the refracted scene-color ray into per-RGB etas using Babylon's 20/dispersion Abbe strength.",
                    validation: ["scene 212 GPU parity"],
                },
                {
                    id: "ggx-smith",
                    upstreamModule: pbrTemplateModule,
                    upstreamMarker: "roughness*roughness+0.0005; 0.5/(gl+gv)",
                    nativeBehavior:
                        "GGX distribution and Smith correlated geometry use Babylon alphaG conventions.",
                    validation: ["GPU parity"],
                },
                {
                    id: "ibl-energy-conservation",
                    upstreamModule: iblFragmentModule,
                    upstreamMarker: "getEnergyConservationFactor",
                    nativeBehavior:
                        "BRDF LUT reflectance is multiplied by Babylon's energy-conservation factor.",
                    validation: ["GPU parity"],
                },
                {
                    id: "ibl-horizon-occlusion",
                    upstreamModule: iblFragmentModule,
                    upstreamMarker: "environmentHorizonOcclusion",
                    nativeBehavior:
                        "Normal-mapped IBL squares Babylon's saturated reflection-to-geometric-normal horizon term.",
                    validation: ["Scene 1 diagnostics"],
                },
                {
                    id: "ibl-specular-occlusion",
                    upstreamModule: iblFragmentModule,
                    upstreamMarker: IBL_SPECULAR_OCCLUSION,
                    nativeBehavior:
                        "Specular environment reflectance uses Babylon's NdotV and ambient-occlusion polynomial.",
                    validation: ["Scene 1 diagnostics"],
                },
                {
                    id: "environment-lod",
                    upstreamModule: sceneUniformsModule,
                    upstreamMarker: "lodGenerationScale ?? 0.8",
                    nativeBehavior:
                        "Cubemap mip selection uses log2(cubemapDim * alphaG) with the environment's pinned lodGenerationScale.",
                    validation: ["generated uniform tests"],
                },
                {
                    id: "brdf-lut-coordinates",
                    upstreamModule: iblFragmentModule,
                    upstreamMarker: BRDF_LUT_COORDINATES,
                    nativeBehavior:
                        "The BRDF LUT is sampled with NdotV on X and perceptual roughness on Y.",
                    validation: ["CPU/GPU visual parity"],
                },
                {
                    id: "environment-cubemap-orientation",
                    upstreamModule: iblFragmentModule,
                    upstreamMarker: ENVIRONMENT_CUBEMAP_ROTATION,
                    nativeBehavior:
                        "Reflection and irradiance directions use Babylon's Y-axis environment rotation before cubemap sampling.",
                    validation: ["Scenes 1 and 8 parity"],
                },
                {
                    id: "rgbd-cubemap-y-flip",
                    upstreamModule: rgbdDecodeModule,
                    upstreamMarker: "select(g.y,d.y-1u-g.y,f)",
                    nativeBehavior:
                        "RGBD cubemap rows are vertically reversed during SDL_GPU upload.",
                    validation: ["Scene 1 foreground parity"],
                },
                {
                    id: "image-processing",
                    upstreamModule: pbrHelperCoreModule,
                    upstreamMarker: "1.590579",
                    nativeBehavior:
                        "Exposure, exponential tone mapping, gamma, and contrast follow Babylon constants and order.",
                    validation: ["GPU parity"],
                },
                {
                    id: "hdr-cubemap-skybox",
                    upstreamModule: backgroundFactories.hdrSkybox.modulePath,
                    upstreamMarker: backgroundFactories.hdrSkybox.factory,
                    nativeBehavior:
                        "Compiled HDR RGBA16F cubemap mip zero is reused for the generated cubemap skybox with exposure, gamma, and contrast.",
                    validation: ["scene 8 GPU parity"],
                },
                {
                    id: "solid-skybox",
                    upstreamModule: backgroundFactories.solidSkybox.modulePath,
                    upstreamMarker: backgroundFactories.solidSkybox.factory,
                    nativeBehavior:
                        "The clear-colour skybox an .env scene reaches without a DDS or HDR skybox is drawn as the pin's own cube, with its infinite-distance vertex stage and unconditional dither taken from the packaged WGSL.",
                    validation: [
                        "packaged WGSL extraction",
                        "scene 7 background attribution",
                    ],
                },
            ],
        };
    }

    /**
     * The pinned per-mesh light predicate, whole. The emitted
     * `light_affects_mesh` is a representation translation — the pin keys
     * Sets of string mesh ids where the records key index vectors — so it
     * cannot be lowered by the numeric translator, and each arm's fold is
     * justified against the body asserted here: the object-identity sets
     * (`excludedMeshes`, `includedOnlyMeshes`) are written by no lowered
     * API -- a light write outside the supported members refuses -- so
     * `isExcluded` folds to false and their arm away; a native mesh index
     * is always a present id, so the pin's `!!meshId` conjunct folds to
     * true and its `!meshId` disjunct folds to false, leaving exactly the
     * two membership tests the emission carries, in the pinned precedence
     * (included wins when it is non-empty). The id is the mesh's own.
     */
    private assertPinnedAffectsMesh(): void {
        this.context.assertFunctionContract(
            "src/render/mesh-light-selection.ts",
            "lightAffectsMesh",
            `export function lightAffectsMesh(light: LightBase, mesh: Mesh): boolean {
                const isExcluded = light.excludedMeshes?.has(mesh);
                const includedMeshes = light.includedOnlyMeshes;
                if (includedMeshes?.size) {
                    return includedMeshes.has(mesh) && !isExcluded;
                }
                const meshId = mesh.id;
                const includedIds = light.includedOnlyMeshIds;
                return isExcluded ? false : includedIds?.size ? !!meshId && includedIds.has(meshId) : !meshId || !light.excludedMeshIds?.has(meshId);
            }`,
            "Pinned lightAffectsMesh membership arms",
        );
    }

    /** A literal element read `base[<n>]`, or a contract error. */
    private pinnedElementIndex(
        expression: ts.Expression,
        base: string,
    ): number {
        const unwrapped = this.context.unwrapExpression(expression);
        if (
            ts.isElementAccessExpression(unwrapped) &&
            ts.isIdentifier(unwrapped.expression) &&
            unwrapped.expression.text === base &&
            ts.isNumericLiteral(unwrapped.argumentExpression)
        ) {
            return Number(unwrapped.argumentExpression.text);
        }
        return this.context.contractError(
            expression,
            `Expected an indexed read of '${base}'.`,
        );
    }

    /**
     * The view-transpose body, derived from the pinned getViewMatrix store
     * map: which world component each view cell copies, and which three
     * world components each translation row folds against the eye. The
     * emitted double-then-store-once shape is the native contract; the
     * indices and the store kinds are the pin's, so a moved store changes
     * the emission and any other shape fails generation.
     */
    private pinnedViewMatrixBody(floatingOrigin: boolean): string {
        const { file, declaration } = this.context.functionDeclaration(
            "src/camera/camera.ts",
            "getViewMatrix",
        );
        const worldSource = this.context.unwrapExpression(
            this.context.variableInitializer(declaration, "w"),
        );
        if (
            this.context.propertyPath(worldSource)?.join(".") !==
            "camera.worldMatrix"
        ) {
            this.context.contractError(
                worldSource,
                "Expected the pinned view transpose to read the camera world matrix.",
            );
        }
        const eyeNames = ["cx", "cy", "cz"] as const;
        const eyeIndices: number[] = [];
        for (const name of eyeNames) {
            const initializer = this.context.unwrapExpression(
                this.context.variableInitializer(declaration, name),
            );
            if (
                !ts.isConditionalExpression(initializer) ||
                this.context.numericValue(initializer.whenTrue, file) !== 0
            ) {
                this.context.contractError(
                    initializer,
                    `Expected the pinned eye component ${name} to zero under floating origin and read the world translation otherwise.`,
                );
            }
            eyeIndices.push(
                this.pinnedElementIndex(initializer.whenFalse, "w"),
            );
        }
        const stores = this.context.pinnedElementStores(declaration, "v");
        const lines = new Map<number, string>();
        // A right-handed build mirrors Z after the transpose: `v[i] = -v[i]`
        // negates a cell already stored, in the pin's order.
        let negations = "";
        for (const store of stores) {
            const index = this.context.numericValue(
                store.left.argumentExpression,
                file,
            );
            const rhs = this.context.unwrapExpression(store.right);
            if (lines.has(index)) {
                if (
                    !ts.isPrefixUnaryExpression(rhs) ||
                    rhs.operator !== ts.SyntaxKind.MinusToken ||
                    this.pinnedElementIndex(rhs.operand, "v") !== index
                ) {
                    this.context.contractError(
                        store.left,
                        `Pinned getViewMatrix stores v[${index}] twice.`,
                    );
                }
                negations += `    view[${index}] = -view[${index}];\n`;
                continue;
            }
            if (ts.isNumericLiteral(rhs)) {
                const value = Number(rhs.text);
                if (value !== 0 && value !== 1) {
                    this.context.contractError(
                        rhs,
                        "Expected a 0 or 1 view-matrix constant.",
                    );
                }
                lines.set(
                    index,
                    `    view[${index}] = ${this.context.floatLiteral(value)};\n`,
                );
                continue;
            }
            if (
                ts.isElementAccessExpression(rhs) ||
                ts.isNonNullExpression(rhs)
            ) {
                // The Float32Array store rounds; a double-precision camera
                // world (floating origin) converts explicitly.
                lines.set(
                    index,
                    `    view[${index}] = static_cast<float>(world[${this.pinnedElementIndex(rhs, "w")}]);\n`,
                );
                continue;
            }
            // The translation rows: -(w[a] * cx + w[b] * cy + w[c] * cz).
            if (
                !ts.isPrefixUnaryExpression(rhs) ||
                rhs.operator !== ts.SyntaxKind.MinusToken
            ) {
                this.context.contractError(
                    rhs,
                    "Expected a negated eye dot for the view translation.",
                );
            }
            const dot = this.context.unwrapExpression(rhs.operand);
            const products: ts.Expression[] = [];
            let cursor: ts.Expression = dot;
            while (
                ts.isBinaryExpression(cursor) &&
                cursor.operatorToken.kind === ts.SyntaxKind.PlusToken
            ) {
                products.unshift(cursor.right);
                cursor = this.context.unwrapExpression(cursor.left);
            }
            products.unshift(cursor);
            if (products.length !== eyeNames.length) {
                this.context.contractError(
                    dot,
                    "Expected a three-term eye dot for the view translation.",
                );
            }
            const worldTerms = products.map((product, term) => {
                const unwrapped = this.context.unwrapExpression(product);
                if (
                    !ts.isBinaryExpression(unwrapped) ||
                    unwrapped.operatorToken.kind !==
                        ts.SyntaxKind.AsteriskToken ||
                    this.context.propertyPath(unwrapped.right)?.join(".") !==
                        eyeNames[term]
                ) {
                    this.context.contractError(
                        product,
                        `Expected the view translation term ${term} to multiply ${eyeNames[term]}.`,
                    );
                }
                return this.pinnedElementIndex(unwrapped.left, "w");
            });
            lines.set(
                index,
                `    view[${index}] = static_cast<float>(\n` +
                    `        -(static_cast<double>(world[${worldTerms[0]}]) * cx +\n` +
                    `          static_cast<double>(world[${worldTerms[1]}]) * cy +\n` +
                    `          static_cast<double>(world[${worldTerms[2]}]) * cz));\n`,
            );
        }
        // The pin's own `useFO ? 0 : w[n]`: under floating origin the eye
        // sits at the origin of the eye-relative frame, which is the same
        // frame the mesh worlds were packed into, so the view translation
        // is zero rather than a subtraction that would bias it twice.
        const eye = (name: string, index: number): string =>
            floatingOrigin
                ? `    const double ${name} = 0.0;\n`
                : `    const double ${name} = ` +
                  `static_cast<double>(world[${index}]);\n`;
        let body =
            eye("cx", eyeIndices[0]!) +
            eye("cy", eyeIndices[1]!) +
            eye("cz", eyeIndices[2]!) +
            "    std::array<float, 16> view{};\n";
        for (let index = 0; index < 16; index++) {
            const line = lines.get(index);
            if (!line) {
                this.context.contractError(
                    declaration,
                    `Pinned getViewMatrix no longer stores v[${index}].`,
                );
            }
            body += line;
        }
        if (lines.size !== 16) {
            this.context.contractError(
                declaration,
                `Pinned getViewMatrix gained or lost stores (${lines.size} of 16); the emission no longer covers it.`,
            );
        }
        return body + negations;
    }

    /**
     * Anchors for the emitted draw-list rules: `append_draw`'s transparent
     * predicate is the pinned buildBindings fork, the bucket order sorts are
     * the pinned comparators, and the per-family transparency, order and
     * transmissive stamps plus the cull forks behind
     * `render_pipeline_arm` are each paired with the pinned line they
     * transcribe, so a pin retune fails generation at the rule that moved.
     *
     * The pinned direct bucket (`r._direct`) is the tail of the native
     * opaque list: `order_draw_lists` sorts direct draws after the others,
     * as the pass replays the opaque bundle before drawing them. Both shader
     * renderables set it exactly when the material declares external
     * textures, asserted below.
     *
     * `order_draw_lists` adopts the pinned buildBindings rule: opaque and
     * direct draws sort by `renderable.order` alone, and because every
     * reachable family stamps one shared non-transparent order (proven by
     * `lowerOpaqueOrderStamp` on each generation) the emitted lists stay
     * in append order with nothing to reorder.
     *
     * `sort_transparent_draws` adopts the pinned sort center: both pinned
     * mesh families store `sortCenter` = the world-matrix translation
     * (`pbr-renderable.ts` / `standard-renderable.ts`, anchored below),
     * read off `mesh_world_matrix` — the retired scaled-rotated bounds
     * center was an invention of this port.
     */
    private lowerPinnedDrawListRules(): PinnedDrawListRules {
        const { file: renderTaskFile, declaration: buildBindings } =
            this.context.functionDeclaration(
                renderTaskModule,
                "_buildBindings",
            );
        const bucketFork = this.context.findNodes(
            buildBindings,
            (node): node is ts.IfStatement =>
                ts.isIfStatement(node) && node.elseStatement !== undefined,
        )[0];
        if (!bucketFork) {
            this.context.contractError(
                buildBindings,
                "Expected the pinned bucket fork.",
            );
        }
        const transparentBucketPredicate = lowerTransparentBucketPredicate(
            this.context,
            bucketFork,
        );
        const bucketStore = (
            statement: ts.Statement | undefined,
            expected: string,
        ): void => {
            const push = statement
                ? this.context.findNodes(
                      statement,
                      (node): node is ts.ExpressionStatement =>
                          ts.isExpressionStatement(node),
                  )[0]
                : undefined;
            if (!push) {
                this.context.contractError(
                    bucketFork,
                    `Expected the pinned bucket store '${expected}'.`,
                );
            }
            this.context.assertExpressionShape(
                push.expression,
                expected,
                "Pinned bucket store",
            );
        };
        bucketStore(bucketFork.thenStatement, "transparent.push(binding)");
        const directFork = bucketFork.elseStatement;
        if (!directFork || !ts.isIfStatement(directFork)) {
            this.context.contractError(
                bucketFork,
                "Expected the pinned direct bucket fork.",
            );
        }
        this.context.assertExpressionShape(
            directFork.expression,
            "renderable._direct",
            "Pinned direct bucket predicate",
        );
        bucketStore(directFork.thenStatement, "direct.push(binding)");
        bucketStore(directFork.elseStatement, "opaque.push(binding)");
        // `RenderItem::direct` is the shader material's declared external
        // textures: the resolver's `active` and the thin-instance slot count
        // both read that.
        const shaderRenderableFile = this.context.sourceFile(
            "src/material/shader/shader-renderable.ts",
        );
        this.context.expectShapeCount(
            shaderRenderableFile,
            "_externalTextureResolver?.active(material) ?? false",
            "Pinned shader renderable direct flag",
        );
        this.context.expectShapeCount(
            this.context.sourceFile(
                "src/material/shader/shader-thin-instance.ts",
            ),
            "!!material._externalTextureSlots?.size",
            "Pinned thin-instance shader direct flag",
        );
        const orderSorts = this.context.findNodes(
            buildBindings,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                node.expression.name.text === "sort",
        );
        const sortedBuckets = ["opaque", "direct"] as const;
        if (orderSorts.length !== sortedBuckets.length) {
            this.context.contractError(
                buildBindings,
                `Pinned buildBindings sorts ${orderSorts.length} lists ` +
                    `(${sortedBuckets.length} expected).`,
            );
        }
        orderSorts.forEach((sort, index) => {
            const receiver = ts.isPropertyAccessExpression(sort.expression)
                ? this.context
                      .propertyPath(sort.expression.expression)
                      ?.join(".")
                : undefined;
            if (receiver !== sortedBuckets[index]) {
                this.context.contractError(
                    sort,
                    `Expected the pinned ${sortedBuckets[index]} order sort.`,
                );
            }
            this.context.assertExpressionShape(
                this.pinnedComparatorBody(sort),
                "a.renderable.order - b.renderable.order",
                "Pinned bucket order comparator",
            );
        });

        // Directly lowered draw-list and pipeline contracts.
        const transmissivePredicate = lowerTransmissivePredicate(this.context);
        const cullModes = lowerCullModes(this.context);
        const sortCenterIndices = lowerSortCenterIndices(this.context);

        // Structured AST anchors for the remaining fixed-function / stamp
        // contracts across the render task, material families, and glTF
        // primitive topology loader.
        this.context.expectShapeCount(
            renderTaskFile,
            "drawList(pass, task._transparentBindings, eng, true)",
            "Pinned transparent draws execute each frame",
        );
        const { declaration: drawListDecl } = this.context.functionDeclaration(
            renderTaskModule,
            "drawList",
        );
        // `_skipColorDraw` is mesh opacity's zero-opacity flag: a build
        // reaching `setMeshOpacity` lowers the whole predicate into the
        // transparent refresh (`transparentDrawSkipCpp`), and in any other
        // build nothing writes the flag.
        if (
            !this.context.hasNode(
                drawListDecl,
                (node) =>
                    ts.isIfStatement(node) &&
                    this.context.expressionMatchesShape(
                        node.expression,
                        "mesh && (mesh.visible === false || (transparent && mesh._skipColorDraw))",
                    ),
            )
        ) {
            this.context.contractError(
                drawListDecl,
                "Expected the pinned draw-time visibility predicate in drawList.",
            );
        }

        const pbrRenderableFile = this.context.sourceFile(
            "src/material/pbr/pbr-renderable.ts",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(
                pbrRenderableFile,
                "isTransparent",
            ),
            "(features2 & (PBR2_NO_COLOR_OUTPUT | PBR2_ESM_SHADOW_OUTPUT)) === 0 && (features & PBR_HAS_ALPHA_BLEND) !== 0",
            "Pinned PBR transparency stamp",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(
                pbrRenderableFile,
                "needsTaskRefraction",
            ),
            "!!mat._transmissive && (features2 & PBR2_HAS_REFRACTION) !== 0",
            "Pinned PBR transmissive-draw predicate",
        );
        if (
            !this.context.hasNode(
                pbrRenderableFile,
                (node) =>
                    ts.isPropertyAssignment(node) &&
                    this.context.propertyName(node.name) === "_transmissive" &&
                    this.context.expressionMatchesShape(
                        node.initializer,
                        "needsTaskRefraction",
                    ),
            )
        ) {
            this.context.contractError(
                pbrRenderableFile,
                "Expected the pinned PBR _transmissive renderable stamp.",
            );
        }
        this.context.expectShapeCount(
            this.context.sourceFile("src/material/pbr/set-transmission.ts"),
            "mat._transmissive = true",
            "Pinned transmission material stamp",
        );

        // `colorAlphaBlend` reaches the stamp as the word's
        // `MATERIAL_ALPHA_BLEND`. Its thin-instance RGBA arm is unreachable
        // here -- `pinned-standard-variants.ts` refuses
        // `MSH_HAS_INSTANCE_COLOR` outright.
        const standardRenderableFile = this.context.sourceFile(
            "src/material/standard/standard-renderable.ts",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(
                standardRenderableFile,
                "isTransparent",
            ),
            "!shadowOutput && ((features & (HAS_OPACITY_TEXTURE | MATERIAL_ALPHA_BLEND)) !== 0 || mat.alpha < 1)",
            "Pinned Standard transparency stamp",
        );
        if (
            !this.context.hasNode(
                shaderRenderableFile,
                (node) =>
                    ts.isIfStatement(node) &&
                    this.context.expressionMatchesShape(
                        node.expression,
                        "material.needAlphaBlending",
                    ),
            )
        ) {
            this.context.contractError(
                shaderRenderableFile,
                "Expected the pinned shader-material transparency stamp.",
            );
        }

        const shaderPipelineFile =
            this.context.sourceFile(shaderPipelineModule);
        this.context.assertExpressionShape(
            this.context.variableInitializer(
                shaderPipelineFile,
                "wantsFragment",
            ),
            "!!sig._colorFormat || material.depthOnlyFragment",
            "Pinned shader-material depth-only fragment selection",
        );
        for (const [shape, label] of [
            [
                'fragModule ? { fragment: { module: fragModule, entryPoint: "mainFragment", targets: colorTarget ? [colorTarget] : [] } } : {}',
                "shader-material colourless fragment targets",
            ],
            [
                "material.depthBias ? { depthBias: material.depthBias } : {}",
                "shader-material depth bias forwarding",
            ],
            [
                "material.depthBiasSlopeScale ? { depthBiasSlopeScale: material.depthBiasSlopeScale } : {}",
                "shader-material slope bias forwarding",
            ],
        ] as const) {
            if (
                !this.context.hasNode(
                    shaderPipelineFile,
                    (node) =>
                        ts.isSpreadAssignment(node) &&
                        this.context.expressionMatchesShape(
                            node.expression,
                            shape,
                        ),
                )
            ) {
                this.context.contractError(
                    shaderPipelineFile,
                    `Pinned Babylon Lite ${label} changed.`,
                );
            }
        }

        const gltfPrimitiveFile = this.context.sourceFile(
            "src/loader-gltf/gltf-feature-primitive.ts",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(gltfPrimitiveFile, "mirrored"),
            "mat4Determinant3(meshData._worldMatrix) > 0",
            "Pinned mirrored-winding predicate",
        );
        this.context.expectShapeCount(
            gltfPrimitiveFile,
            'prim.frontFace = "cw"',
            "Pinned clockwise front face",
        );
        // The topology half of the same feature. `buildPrimitiveState` is the
        // one place upstream states what a non-triangle primitive draws as,
        // and this port restates that table in four: the loader's mode gate,
        // the pipeline-kind switch, and each backend's enum translation.
        this.context.assertExpressionShape(
            this.context.variableInitializer(gltfPrimitiveFile, "topo"),
            "mode === 0 ? 1 : mode & 1 ? (mode + 3) >> 1 : undefined",
            "Pinned glTF primitive mode to topology index",
        );
        const pbrTopologyFile = this.context.sourceFile(
            "src/material/pbr/pbr-primitive-topology.ts",
        );
        if (
            !this.context.hasNode(
                pbrTopologyFile,
                (node) =>
                    ts.isPropertyAssignment(node) &&
                    this.context.propertyName(node.name) === "topology" &&
                    this.context.expressionMatchesShape(
                        node.initializer,
                        'topo === 1 ? "point-list" : topo === 2 ? "line-list" : topo === 3 ? "line-strip" : "triangle-strip"',
                    ),
            )
        ) {
            this.context.contractError(
                pbrTopologyFile,
                "Pinned topology index to WebGPU topology changed.",
            );
        }
        this.context.expectShapeCount(
            pbrTopologyFile,
            'prim.stripIndexFormat = indexU32 ? "uint32" : "uint16"',
            "Pinned strip index format",
        );

        return {
            transparentBucketPredicate,
            transmissivePredicate,
            cullModes,
            sortCenterIndices,
        };
    }

    /**
     * Anchors for the light-slot packing contract behind the emitted
     * `light_affects_mesh` (its `lightAffectsMesh` fork is anchored by
     * `assertPinnedAffectsMesh`, here only its call on `mesh.id`), and the
     * two pinned packing loops whose slot arithmetic the PALs walk
     * against it — `writeMeshLightSelection` (per-mesh indices from
     * `MSH_LIGHT_INDEX_WORD_OFFSET`, count at word 16) and `fillLightsData`
     * (entries at `headerFloats + count * LIGHT_ENTRY_FLOATS`). Both loops
     * advance their slot cursor only for `_writeLightUbo` lights and stop at
     * `MAX_LIGHTS`; that shared walk is the invariant that keeps a mesh's
     * packed indices aligned with the UBO slots, so any retune of either
     * loop fails generation here before a PAL can walk them differently.
     */
    private assertPinnedLightSlotPacking(): void {
        const lightSelectionModule = "src/render/mesh-light-selection.ts";
        const { declaration: selection } = this.context.functionDeclaration(
            lightSelectionModule,
            "writeMeshLightSelection",
        );
        const selectionGuards: ReadonlyArray<readonly [string, string]> = [
            ["pi >= MAX_LIGHTS", "Pinned light-slot cursor break"],
            ["!light._writeLightUbo", "Pinned light-slot eligibility skip"],
            [
                "lightAffectsMesh(light, mesh)",
                "Pinned per-mesh light test on the mesh's own id",
            ],
            ["u32", "Pinned light-index write guard"],
            ["u32", "Pinned light-count write guard"],
        ];
        const selectionIfs = this.context.findNodes(
            selection,
            (node): node is ts.IfStatement => ts.isIfStatement(node),
        );
        if (selectionIfs.length !== selectionGuards.length) {
            this.context.contractError(
                selection,
                `Pinned writeMeshLightSelection has ${selectionIfs.length} ` +
                    `guards (${selectionGuards.length} expected).`,
            );
        }
        selectionIfs.forEach((guard, index) => {
            this.context.assertExpressionShape(
                guard.expression,
                selectionGuards[index]![0],
                selectionGuards[index]![1],
            );
        });
        const selectionStores = this.context.pinnedElementStores(
            selection,
            "u32",
        );
        const expectedSelectionStores: ReadonlyArray<
            readonly [offset: string, value: string, label: string]
        > = [
            [
                "MSH_LIGHT_INDEX_WORD_OFFSET + count",
                "pi",
                "Pinned per-mesh light index store",
            ],
            ["16", "count", "Pinned per-mesh light count store"],
            [
                "MSH_LIGHT_INDEX_WORD_OFFSET + i",
                "0",
                "Pinned light index zero fill",
            ],
        ];
        if (selectionStores.length !== expectedSelectionStores.length) {
            this.context.contractError(
                selection,
                `Pinned writeMeshLightSelection stores ${selectionStores.length} ` +
                    `words (${expectedSelectionStores.length} expected).`,
            );
        }
        selectionStores.forEach((store, index) => {
            const [offset, value, label] = expectedSelectionStores[index]!;
            this.context.assertExpressionShape(
                store.left.argumentExpression,
                offset,
                `${label} offset`,
            );
            this.context.assertExpressionShape(store.right, value, label);
        });
        const selectionReturn = this.context.findNodes(
            selection,
            (node): node is ts.ReturnStatement => ts.isReturnStatement(node),
        )[0];
        if (!selectionReturn?.expression) {
            this.context.contractError(
                selection,
                "Expected the pinned selection encoding.",
            );
        }
        this.context.assertExpressionShape(
            selectionReturn.expression,
            "count === 1 ? single + 1 : -count",
            "Pinned single-light encoding",
        );

        const { declaration: fill } = this.context.functionDeclaration(
            "src/render/scene-lights-ubo.ts",
            "fillLightsData",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(fill, "headerFloats"),
            "4",
            "Pinned lights-UBO header size",
        );
        const fillGuards: ReadonlyArray<readonly [string, string]> = [
            ["count >= MAX_LIGHTS", "Pinned lights-UBO slot break"],
            ["!light._writeLightUbo", "Pinned lights-UBO eligibility skip"],
        ];
        const fillIfs = this.context.findNodes(
            fill,
            (node): node is ts.IfStatement => ts.isIfStatement(node),
        );
        if (fillIfs.length !== fillGuards.length) {
            this.context.contractError(
                fill,
                `Pinned fillLightsData has ${fillIfs.length} guards ` +
                    `(${fillGuards.length} expected).`,
            );
        }
        fillIfs.forEach((guard, index) => {
            this.context.assertExpressionShape(
                guard.expression,
                fillGuards[index]![0],
                fillGuards[index]![1],
            );
        });
        const slotWrite = this.context.findNodes(
            fill,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                node.expression.name.text === "_writeLightUbo",
        )[0];
        if (!slotWrite) {
            this.context.contractError(
                fill,
                "Expected the pinned light-entry write.",
            );
        }
        this.context.assertExpressionShape(
            slotWrite,
            "light._writeLightUbo(data, headerFloats + count * LIGHT_ENTRY_FLOATS)",
            "Pinned light-entry slot arithmetic",
        );
        const countStores = this.context.pinnedElementStores(fill, "_countU32");
        const headerStores = this.context.pinnedElementStores(fill, "data");
        if (countStores.length !== 1 || headerStores.length !== 1) {
            this.context.contractError(
                fill,
                "Expected the pinned count bit-pattern stores.",
            );
        }
        this.context.assertExpressionShape(
            countStores[0]!.left.argumentExpression,
            "0",
            "Pinned count word offset",
        );
        this.context.assertExpressionShape(
            countStores[0]!.right,
            "count",
            "Pinned count word value",
        );
        this.context.assertExpressionShape(
            headerStores[0]!.left.argumentExpression,
            "0",
            "Pinned count float slot",
        );
        this.context.assertExpressionShape(
            headerStores[0]!.right,
            "_countF32[0]",
            "Pinned count bit pattern",
        );
    }

    /**
     * What `executeRenderTaskLinear` writes over `toneMappingEnabled` while
     * the retargeted linear pass runs.
     *
     * The value itself is the contract: every image-processing tail upstream
     * is gated on `scene.vImageInfos.w >= 0.0`, and this assignment is the
     * only thing that ever puts a negative there. Reading it keeps the port
     * from asserting a sign the pin could change.
     */
    private pinnedLinearToneMappingFlag(): number {
        const file = this.context.sourceFile(linearRenderTaskExecuteModule);
        // Scoped to the one function that retargets the pass, not the
        // module: a second negative write elsewhere in the module
        // would otherwise be able to answer for this one, and walking the
        // whole file costs 44x what walking the declaration does.
        const linearPass = this.context.functionDeclaration(
            linearRenderTaskExecuteModule,
            "installLinearRenderTaskExecution",
        ).declaration;
        const modeInit = this.context.variableInitializer(linearPass, "mode");
        const fallback =
            ts.isBinaryExpression(modeInit) &&
            modeInit.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
                ? this.context.unwrapExpression(modeInit.right)
                : undefined;
        const assignsMode = this.context.findNodes(
            linearPass,
            (node): node is ts.BinaryExpression =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(node.left) &&
                node.left.name.text === "toneMappingEnabled" &&
                ts.isIdentifier(node.right) &&
                node.right.text === "mode",
        )[0];
        if (
            !assignsMode ||
            !fallback ||
            !ts.isPrefixUnaryExpression(fallback) ||
            fallback.operator !== ts.SyntaxKind.MinusToken
        ) {
            this.context.contractError(
                file,
                "Pinned transmission no longer writes a negative " +
                    "toneMappingEnabled for the linear pass.",
            );
        }
        return -this.context.numericValue(fallback.operand, file);
    }
}
