import ts from "typescript";
import { LoweredSource, LoweringContext } from "../context.js";
import { gltfLoaderCpp } from "../templates/gltf-loader-cpp.js";
import { lowerGltfAccessorShape } from "./accessor-shape.js";
import { gltfFeatureRegistry } from "./feature-registry.js";
import { lowerGltfHierarchy } from "./hierarchy.js";
import { lowerGltfParserJson } from "./parser-json.js";
import { lowerGltfMaterialAssembly } from "./material-assembly.js";
import { lowerGltfMaterialTextures } from "./material-textures.js";
import { lowerGltfMaterialProperties } from "./material-properties.js";
import { lowerGltfInverseBindMatrices } from "./skin-data.js";
import { lowerGltfAnimationNodeRest } from "./animation-node-rest.js";
import { gltfAnimationPoseStorageCpp } from "./animation-pose-storage.js";
import { lowerGltfAnimationPlayback } from "./animation-playback.js";
import {
    lowerGltfAnimationPose,
    lowerGltfAnimationRootFlip,
} from "./animation-pose.js";
import { lowerGltfAnimationEvaluator } from "./animation-evaluator.js";
import { lowerGltfAnimationBoneOverrides } from "./animation-bone-overrides.js";
import { lowerGltfAnimationGroupFactory } from "./animation-group-factory.js";
import { lowerGltfSkeletonPose } from "./skeleton-pose.js";
import { lowerGltfWeightedAnimationPasses } from "./weighted-animation-passes.js";
import { lowerGltfWeightedAnimationRuntime } from "./weighted-animation-runtime.js";
import { lowerGltfWeightedAnimationTargets } from "./weighted-animation-targets.js";
import { lowerGltfAnimationPointerWriters } from "./animation-pointer-writers.js";
import { gltfWeightedAnimationTransportCpp } from "./weighted-animation-transport.js";
import { lowerGltfAnimationMask } from "./animation-mask.js";
import { gltfAnimationPointerRuntimeCpp } from "./animation-pointer-runtime.js";
import { gltfAnimationPointerOwnersCpp } from "./animation-pointer-owners.js";
import { LightLowerer } from "../light-lowerer.js";
import { lowerGltfVatPlayback } from "./vat-playback.js";
import { gltfDeformationStateCpp } from "./deformation-state.js";
import { gltfAnimationBindingsCpp } from "./animation-bindings.js";
import { lowerAccessorNormalizationCpp } from "./accessor-normalization.js";

import { lowerGltfFactorBake } from "./factor-bake.js";
import { gltfIblLoadingCpp } from "./ibl.js";
import {
    lowerGltfAssetSceneSetup,
    gltfAssetSceneSetupOrder,
} from "./asset-scene-setup.js";
import { lowerGltfGaussianSplatSetup } from "./gaussian-splat-setup.js";
import { lowerRootedWorldCpp } from "./matrix-leaves.js";
import { pinnedRootScaling } from "./shared.js";
import { gltfMatrixReaderCpp } from "./local-matrix.js";
import { gltfAnimatedLightCpp } from "./animation-runtime.js";
import { lowerBoneControl } from "./bone-control.js";
import { gltfCamerasCpp } from "./cameras.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import { pinnedHeader } from "../pinned-header.js";
import type { GltfContainerProfile } from "../resource-profiles.js";

/**
 * What a scene's assets and reached features decide about the emitted
 * loader. Named rather than positional: the list grows with every asset
 * axis, and a caller that mis-counts booleans emits a loader for another
 * scene's shape.
 */
export interface GltfLoaderOptions {
    /** The scene reached `enableAnimationBlending` (the weighted mixer). */
    animationBlending?: boolean;
    /** The scene reached `setAnimationAdditive` (the additive arm). */
    animationAdditive?: boolean;
    /** The scene bakes a mesh's animation into a texture. Three writes in
     *  this loader exist only for the bake -- the per-record `skinned`
     *  flag the first-skinned search reads, the pose pass's skip for an
     *  already-baked mesh, and the clip duration `bakeVat` sizes rows
     *  from -- and none of the other scenes carrying this loader read
     *  any of them. */
    vat?: boolean;
    /**
     * A detailed pick draws this file's meshes through the pin's deform
     * vertex projection, which is the SKINNED arm alone: an animated
     * mesh with no skin moves through its world and draws the affine arm.
     * That is the second reader of the per-record `skinned` flag, and the
     * reason this widens the `vat`-only write above rather than replacing
     * it.
     */
    deformPicking?: boolean;
    /** `computeDeformedPositionToRef` skins through `mesh.skeleton`: the third reader. */
    deformedPosition?: boolean;
    /** A composed skeleton variant carries the palette, lifting the
     *  transcribed 64-matrix cap. */
    pinnedSkeletonPalette?: boolean;
    /**
     * Scene code writes a SceneNode transform (`scene:node-transforms`), so
     * a static primitive's record also stands for its glTF node: the node's
     * own TRS under its parent's world, with primitive-bearing parent nodes
     * linked as mesh parents.
     */
    nodeTransforms?: boolean;
    /** Scene code reads the original public albedo Texture2D producer. */
    sourceTextureReads?: boolean;
    /** Hydrate source collector permutations observed on the pinned hierarchy. */
    sourceMeshWalks?: boolean;
    nonTrianglePrimitives?: boolean;
    /**
     * The asset carries Gaussian-splat clouds: packaging ran the pinned
     * `KHR_gaussian_splatting` hooks, so the document names row buffers
     * instead of the POINTS primitives they came from.
     */
    gaussianSplats?: boolean;
    /** The scene assigns an AnimationGroupMask to one of this file's groups. */
    animationMask?: boolean;
    nodeVisibility?: boolean;
    /**
     * An asset carries `KHR_interactivity` graphs, so the loader records
     * the per-node tables the generated flow graph's accessors and pointer
     * bridge read, and chains the container's flow-graph attach onto its
     * scene setup.
     */
    interactivity?: boolean;
    animationPointer?: boolean;
    /** An asset registers punctual lights, which follow their nodes as a clip moves them. */
    punctualLights?: boolean;
    animationPointerMaterials?: boolean;
    /**
     * Any reached asset carries images the packager transcoded to a KTX1
     * container (`KHR_texture_basisu`). The loader then parses them through
     * the pin's own `parseKtx1` instead of handing bytes to an image codec.
     */
    compressedImages?: boolean;
    /** The scene reached `selectVariant`: a packaged document names its asset's selection. */
    materialVariants?: boolean;
    /** The scene reached `enableGltfCameras` (the `_camera` feature). */
    gltfCameras?: boolean;
    /** Retain authored tangent streams through the opt-in source loader feature. */
    cpuTangents?: boolean;
    /** Source CPU array identity is observable through the geometry API. */
    cpuGeometry?: boolean;
    /**
     * The scene reached `enableBoneControl`, so the loader builds the
     * skeletons the pin's own opt-in chunk builds and carries its eager
     * bake. Every other scene emits a loader with none of it.
     */
    boneControl?: boolean;
    /** Containers load in a generation-unknown order (`GltfContainerProfile`). */
    containerProfiles?: readonly GltfContainerProfile[];
}

export class GltfLowerer {
    public constructor(private readonly context: LoweringContext) {}

    public lowerGlbParser(): LoweredSource {
        const modulePath = "src/loader-gltf/gltf-glb-parser.ts";
        const symbolName = "parseGlbContainer";
        const { file, declaration } = this.context.functionDeclaration(
            modulePath,
            symbolName,
        );
        const context = this.context;
        const shape = (node: ts.Expression, expected: string): boolean =>
            context.expressionMatchesShape(node, expected);
        // The buffer views and the parsed document are native library values;
        // every offset, length, tag and refusal is the pin's own statement.
        const body = lowerPinnedBody(file, declaration.body!.statements, {
            bindings: new Map(),
            calls: new Map(),
            expression(node, lowerer) {
                if (
                    !ts.isCallExpression(node) ||
                    !shape(node.expression, "view.getUint32")
                )
                    return undefined;
                const [offset, littleEndian] = node.arguments;
                if (
                    node.arguments.length !== 2 ||
                    littleEndian!.kind !== ts.SyntaxKind.TrueKeyword
                )
                    context.contractError(
                        node,
                        "Expected a little-endian GLB word read.",
                    );
                return `static_cast<double>(view.get_uint32(static_cast<std::size_t>(${lowerer.expression(offset!)}), true))`;
            },
            statement(statement, lowerer, indent) {
                if (ts.isReturnStatement(statement)) {
                    if (
                        !statement.expression ||
                        !shape(statement.expression, "{ json, binChunk }")
                    )
                        context.contractError(
                            statement,
                            "Expected the parsed GLB document and binary chunk.",
                        );
                    return [
                        `${indent}return {std::move(json), binChunk.byte_offset(), binChunk.byte_length()};`,
                    ];
                }
                if (!ts.isVariableStatement(statement)) return undefined;
                const [variable] = statement.declarationList.declarations;
                const name = variable!.name.getText(file);
                const value = context.unwrapExpression(variable!.initializer!);
                /** `offset + 8, length` of a chunk's view over the file. */
                const chunk = (view: ts.Expression): string => {
                    if (
                        !ts.isNewExpression(view) ||
                        view.arguments?.length !== 3 ||
                        !shape(view.arguments[0]!, "buffer")
                    )
                        return context.contractError(
                            view,
                            "Expected a GLB chunk view over the file buffer.",
                        );
                    return `buffer, ${view.arguments
                        .slice(1)
                        .map(
                            (argument) =>
                                `static_cast<std::size_t>(${lowerer.expression(argument)})`,
                        )
                        .join(", ")}`;
                };
                switch (name) {
                    case "view":
                        context.assertExpressionShape(
                            value,
                            "new DV(buffer)",
                            "GLB file view",
                        );
                        return [`${indent}const ts::DataView view(buffer);`];
                    case "jsonStr": {
                        if (
                            !ts.isCallExpression(value) ||
                            !shape(
                                value.expression,
                                "new TextDecoder().decode",
                            ) ||
                            value.arguments.length !== 1
                        )
                            return context.contractError(
                                value,
                                "Expected the GLB JSON chunk to be decoded as text.",
                            );
                        return [
                            `${indent}const std::string jsonStr = js::text_decode(js::make_text_decoder(false, false), ts::DataView(${chunk(value.arguments[0]!)}));`,
                        ];
                    }
                    case "json":
                        context.assertExpressionShape(
                            value,
                            "JSON.parse(jsonStr)",
                            "GLB document parse",
                        );
                        return [
                            `${indent}ts::JsonValue json = ts::json_parse(jsonStr);`,
                        ];
                    case "binChunk":
                        return [
                            `${indent}const ts::DataView binChunk(${chunk(value)});`,
                        ];
                    default:
                        return undefined;
                }
            },
        });
        return {
            modulePath,
            symbolName,
            header: pinnedHeader(
                ["<bblite/ts_runtime.hpp>", "", "<cstddef>"],
                `
struct ParsedGlbContainer {
    ts::JsonValue json;
    std::size_t bin_offset = 0;
    std::size_t bin_length = 0;
};

ParsedGlbContainer parse_glb_container(const ts::ArrayBuffer& buffer);
`,
            ),
            source: `// ${this.context.provenance(modulePath, symbolName)}
#include <bblite/upstream/gltf_glb_parser.hpp>
#include <bblite/js_text_codec.hpp>

#include <stdexcept>
#include <string>
#include <utility>

namespace bbl::upstream {

ParsedGlbContainer parse_glb_container(const ts::ArrayBuffer& buffer) {
${body}
}

} // namespace bbl::upstream
`,
        };
    }

    /** Source loader bodies and their native storage adapters. */
    public lowerLoaderAdapter(options: GltfLoaderOptions = {}): LoweredSource {
        const { result, cited } = this.context.citing(() =>
            this.loaderAdapter(options),
        );
        return { ...result, cited };
    }

    private loaderAdapter(options: GltfLoaderOptions): LoweredSource {
        // The loader keeps each primitive's lanes as the file stores them:
        // `buildTightGltfMesh` uploads the source positions, normals and
        // tangents untransformed, and the node world reaches the vertex stage
        // as `mesh.world`.
        {
            const { declaration } = this.context.functionDeclaration(
                "src/loader-gltf/load-gltf.ts",
                "buildTightGltfMesh",
            );
            const data = declaration.parameters[1]?.name;
            const uploadsSource = (buffer: string, lane: string): boolean =>
                data !== undefined &&
                ts.isIdentifier(data) &&
                this.context.hasNode(declaration, (node) => {
                    if (
                        !ts.isPropertyAssignment(node) ||
                        !ts.isIdentifier(node.name) ||
                        node.name.text !== buffer
                    )
                        return false;
                    const call = this.context.unwrapExpression(
                        node.initializer,
                    );
                    const direct = ts.isConditionalExpression(call)
                        ? this.context.unwrapExpression(call.whenTrue)
                        : call;
                    if (
                        !ts.isCallExpression(direct) ||
                        !ts.isIdentifier(direct.expression) ||
                        direct.expression.text !== "createMappedBuffer"
                    )
                        return false;
                    const argument = direct.arguments[1];
                    if (!argument) return false;
                    const source = this.context.unwrapExpression(argument);
                    return (
                        ts.isPropertyAccessExpression(source) &&
                        ts.isIdentifier(source.expression) &&
                        source.expression.text === data.text &&
                        source.name.text === lane
                    );
                });
            for (const [buffer, lane] of [
                ["positionBuffer", "_positions"],
                ["normalBuffer", "_normals"],
                ["tangentBuffer", "_tangents"],
            ] as const) {
                if (!uploadsSource(buffer, lane)) {
                    this.context.contractError(
                        declaration,
                        `Expected the glTF ${buffer} to upload source ${lane} without transformation.`,
                    );
                }
            }
        }
        const modulePath = "src/loader-gltf/load-gltf.ts";
        const symbolName = "loadGltf";
        if (options.cpuTangents) {
            const tangentModule =
                "src/loader-gltf/gltf-feature-cpu-tangents.ts";
            const enable = this.context.functionDeclaration(
                tangentModule,
                "enableGltfCpuTangents",
            );
            this.context.assertFunctionBodyShape(
                enable.declaration,
                `{
                if (!enabled) {
                    enabled = true;
                    _registerEnabledGltfFeature((json) => json.meshes?.some((mesh: any) => mesh.primitives?.some((primitive: any) => primitive.attributes?.TANGENT !== undefined)), feature);
                }
            }`,
                "CPU tangent feature registration and authored-attribute predicate",
            );
            const feature = this.context.sourceFile(tangentModule);
            const apply = this.context.findNodes(
                feature,
                (node): node is ts.MethodDeclaration =>
                    ts.isMethodDeclaration(node) &&
                    ts.isIdentifier(node.name) &&
                    node.name.text === "applyMesh",
            )[0];
            if (!apply)
                this.context.contractError(
                    feature,
                    "Expected CPU tangent feature mesh hook.",
                );
            const applyFunction = ts.factory.createFunctionDeclaration(
                undefined,
                undefined,
                "applyMesh",
                undefined,
                apply.parameters,
                apply.type,
                apply.body,
            );
            this.context.assertFunctionBodyShape(
                applyFunction,
                `{
                mesh._cpuTangents = meshData._tangents;
                return Promise.resolve();
            }`,
                "CPU tangent feature retained stream",
            );
        }
        const { declaration } = this.context.functionDeclaration(
            modulePath,
            symbolName,
        );
        for (const call of ["fetchGltfAsset", "loadGltfFeatures"]) {
            if (!this.context.hasCall(declaration, call)) {
                this.context.contractError(
                    declaration,
                    `Expected glTF loader call '${call}'.`,
                );
            }
        }
        const animationModule = "src/loader-gltf/gltf-animation.ts";
        for (const importedName of [
            "INTERP_CUBICSPLINE",
            "PATH_TRANSLATION",
            "PATH_ROTATION",
            "PATH_WEIGHTS",
        ]) {
            if (!this.context.hasNamedImport(animationModule, importedName)) {
                this.context.contractError(
                    this.context.sourceFile(animationModule),
                    `Expected glTF animation import '${importedName}'.`,
                );
            }
        }
        const { declaration: extractSkin } = this.context.functionDeclaration(
            animationModule,
            "extractSkin",
        );
        if (
            !this.context.hasNode(
                extractSkin,
                (node) =>
                    ts.isIdentifier(node) &&
                    node.text === "inverseBindMatrices",
            )
        ) {
            this.context.contractError(
                extractSkin,
                "Expected inverse-bind-matrix extraction.",
            );
        }
        this.context.functionDeclaration(
            animationModule,
            "computeBoneTextureData",
        );

        const skeletonModule = "src/loader-gltf/gltf-feature-skeleton.ts";
        const skeletonFile = this.context.sourceFile(skeletonModule);
        for (const call of ["computeBoneTextureData", "createSkeleton"]) {
            if (
                !this.context.hasNode(
                    skeletonFile,
                    (node) =>
                        ts.isCallExpression(node) &&
                        ((ts.isIdentifier(node.expression) &&
                            node.expression.text === call) ||
                            (ts.isPropertyAccessExpression(node.expression) &&
                                node.expression.name.text === call)),
                )
            ) {
                this.context.contractError(
                    skeletonFile,
                    `Expected glTF skeleton call '${call}'.`,
                );
            }
        }
        const quantization = this.context.sourceFile(
            "src/loader-gltf/gltf-ext-quantization.ts",
        );
        const accessorNormalization =
            lowerAccessorNormalizationCpp(quantization);
        const accessorShape = lowerGltfAccessorShape(this.context);
        const featureRegistry = gltfFeatureRegistry(this.context);
        const factorBake = lowerGltfFactorBake(
            this.context.sourceFile("src/math/color.ts"),
        );
        const parserFile = this.context.sourceFile(
            "src/loader-gltf/gltf-parser.ts",
        );
        const matrixLocal = gltfMatrixReaderCpp();
        const rootedWorld = lowerRootedWorldCpp(parserFile);
        // The edit starts at the root the pin folds (`AssetRecord::root_scaling`).
        const rootEditStart = `\n    asset.root_scaling = Vec3d{${pinnedRootScaling(parserFile).join(", ")}};`;
        const gltfCameras = options.gltfCameras
            ? gltfCamerasCpp()
            : { parentWriter: "", loading: "", poseRefresh: "" };
        const boneControl = options.boneControl
            ? lowerBoneControl(this.context)
            : { loading: "", entryPoints: "" };
        return {
            modulePath,
            symbolName,
            header: "",
            source: gltfLoaderCpp(
                this.context.provenance(modulePath, symbolName),
                {
                    animationStorage: gltfAnimationPoseStorageCpp(),
                    animationMask: options.animationMask
                        ? lowerGltfAnimationMask(this.context)
                        : "",
                    animationPlayback:
                        lowerGltfAnimationPlayback(
                            this.context,
                            options.animationBlending === true,
                        ) +
                        (options.vat ? lowerGltfVatPlayback(this.context) : ""),
                    animationPose: lowerGltfAnimationPose(this.context),
                    animationEvaluator: lowerGltfAnimationEvaluator(
                        this.context,
                    ),
                    animationRootFlip: lowerGltfAnimationRootFlip(this.context),
                    animationBoneOverrides: lowerGltfAnimationBoneOverrides(
                        this.context,
                        { visibilityOnly: true },
                    ),
                    animationFactory:
                        lowerGltfAnimationGroupFactory(this.context) +
                        (options.boneControl
                            ? lowerGltfSkeletonPose(this.context)
                            : ""),
                    animationWeighted: options.animationBlending
                        ? lowerGltfWeightedAnimationRuntime(this.context) +
                          lowerGltfWeightedAnimationPasses(this.context) +
                          lowerGltfWeightedAnimationTargets(this.context)
                        : "",
                    animationWeightedTransport: options.animationBlending
                        ? gltfWeightedAnimationTransportCpp(
                              lowerGltfAnimationRootFlip(
                                  this.context,
                                  "src/animation/weighted-gltf-mixer.ts",
                              ),
                          )
                        : {
                              types: "",
                              dispatcher:
                                  "bool update_weighted_gltf_animation_groups(Engine&,PropertyAnimationManagerRecord&,double){return false;}",
                          },
                    animationPointers: options.animationPointer
                        ? lowerGltfAnimationPointerWriters(this.context)
                              .source +
                          gltfAnimationPointerOwnersCpp +
                          gltfAnimationPointerRuntimeCpp()
                        : "",
                    spotLightAngle: new LightLowerer(
                        this.context,
                    ).lowerSpotCone().refresh,
                    accessorNormalization,
                    accessorShape,
                    hierarchy: lowerGltfHierarchy(this.context),
                    parserJson: lowerGltfParserJson(this.context),
                    inverseBindMatrices: lowerGltfInverseBindMatrices(
                        this.context,
                    ),
                    animationNodeRest: lowerGltfAnimationNodeRest(this.context),
                    deformationState: gltfDeformationStateCpp(options),
                    animationBindings: gltfAnimationBindingsCpp(),
                    materialAssembly: lowerGltfMaterialAssembly(this.context),
                    materialTextures: lowerGltfMaterialTextures(this.context),
                    materialProperties: lowerGltfMaterialProperties(
                        this.context,
                        featureRegistry,
                    ).source,
                    iblLoading: gltfIblLoadingCpp(),
                    assetSceneSetup: lowerGltfAssetSceneSetup(this.context),
                    gaussianSplatSetup: options.gaussianSplats
                        ? lowerGltfGaussianSplatSetup(this.context)
                        : "",
                    assetSceneSetupOrder: gltfAssetSceneSetupOrder(
                        this.context,
                        options.gaussianSplats === true,
                        options.interactivity === true,
                        featureRegistry,
                    ),
                    factorBake,
                    matrixLocal,
                    rootedWorld,
                    rootEditStart,
                    gltfCameraParentWriter: gltfCameras.parentWriter,
                    gltfCameraLoading: gltfCameras.loading,
                    gltfCameraPoseRefresh: gltfCameras.poseRefresh,
                    boneControlLoading: boneControl.loading,
                    boneControlEntryPoints: boneControl.entryPoints,
                    animatedLight:
                        options.punctualLights && !options.nodeTransforms
                            ? gltfAnimatedLightCpp(this.context)
                            : undefined,
                },
                options,
            ),
        };
    }
}
