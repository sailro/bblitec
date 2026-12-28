import {
    deformPickingHeader,
    type DeformPickingShader,
    pickDiscardHeader,
    type PickDiscardShader,
    vatPickingHeader,
    type VatPickingShader,
} from "./pinned-picking-shaders.js";
import { CppDefinitions, type CppModule } from "./cpp-definitions.js";
import { renderLoweredSourceUnits } from "./compiler/lowered-source-units.js";
import { nodeHierarchyFeatures } from "./compiler/output-projection.js";
import { createHash } from "node:crypto";
import type { ComposedEsmShadow } from "./pinned-esm-shadow.js";
import type {
    PinnedDepthPyramidShaders,
    PinnedPrefilterCubeShaders,
    PinnedSsrShaders,
    PinnedThinInstanceCullShaders,
} from "./pinned-ssr.js";
import type { ComposedVolumetricFogProgram } from "./pinned-volumetric-fog.js";
import { lowerLocalCubemap } from "./lowering/local-cubemap-lowerer.js";
import { lowerShaderExternalTextures } from "./lowering/shader-external-texture.js";
import type { ShaderModuleDeclaration } from "./shader-composition.js";
import {
    reflectWgslBindingStruct,
    reflectWgslModule,
    sameWgslMembers,
    wgslEntryPoints,
} from "./shader-ir.js";
import {
    SPLAT_CONTAINERS,
    type SplatContainerKind,
} from "./compiler/assets.js";
import { CameraLowerer } from "./lowering/camera-lowerer.js";
import { TextLowerer } from "./lowering/text-lowerer.js";
import { TextLayoutLowerer } from "./lowering/text-layout-lowerer.js";
import {
    compiledTextDataSource,
    TextDataUpdateLowerer,
    textRecordsHeader,
} from "./lowering/text-data-update-lowerer.js";
import { TextGpuLowerer } from "./lowering/text-gpu-lowerer.js";
import {
    pinnedRawShaderImports,
    runtimeWgslModules,
} from "./lowering/library-shaders.js";
import {
    SPLAT_STREAM_LIBRARY,
    SPLAT_STREAM_SHADER_MODULES,
} from "./lowering/splat-stream-library.js";
import {
    MESH_LOD_LIBRARY,
    MESH_LOD_SHADER_MODULES,
} from "./lowering/mesh-lod-library.js";
import { pinnedMaxLights } from "./lowering/pinned-max-lights.js";
import {
    LIBRARY_PRELUDE_HEADER,
    libraryPreludeHeader,
    loweredLibraryHeader,
} from "./lowering/library-runtime.js";
import {
    audioLibraryRoots,
    staticSoundLibraryHeader,
} from "./lowering/static-sound-library.js";
import { fogVolumeHeader } from "./lowering/fog-volume-lowerer.js";
import { SceneUboLowerer } from "./lowering/scene-ubo-lowerer.js";
import {
    prefilterCubeParamsHeader,
    ssrUniformsHeader,
} from "./lowering/ssr-uniforms-lowerer.js";
import { thinInstanceCullHeader } from "./lowering/thin-instance-cull-lowerer.js";
import { transparentOrderHeader } from "./lowering/transparent-order-lowerer.js";
import { assertExternalRenderableContracts } from "./lowering/external-renderable-contract.js";
import {
    assertGpsPassContracts,
    gpsPassPolicy,
} from "./lowering/gps-pass-contract.js";
import { TextRendererLowerer } from "./lowering/text-renderer-lowerer.js";
import { TextWeightLowerer } from "./lowering/text-weight-lowerer.js";
import { cameraChangeKeyHeader } from "./lowering/camera-change-key-lowerer.js";
import type { CompiledTextData } from "./pinned-text-data.js";
import type { ComposedTextPipeline } from "./pinned-text-pipeline.js";
import {
    textPipelineHeader,
    textPipelineStem,
} from "./pinned-text-pipeline-cpp.js";
import { GeospatialCameraLowerer } from "./lowering/geospatial-camera-lowerer.js";
import {
    LoweredSource,
    LoweringContext,
    sharedPinnedContext,
    pinnedContextOver,
} from "./lowering/context.js";
import { EnvironmentLowerer } from "./lowering/environment-lowerer.js";
import { lowerProceduralSkyAtmosphere } from "./lowering/procedural-sky-atmosphere.js";
import { lowerProceduralSkyLoader } from "./lowering/procedural-sky-loader.js";
import { lowerProceduralSkyUpdate } from "./lowering/procedural-sky-update.js";
import { proceduralSkyGpuSource } from "./lowering/procedural-sky-gpu.js";
import { EngineLowerer } from "./lowering/engine-lowerer.js";
import { lowerDeviceRecovery } from "./lowering/device-recovery-lowerer.js";
import { lowerEngineDisposal } from "./lowering/engine-dispose-lowerer.js";
import { lowerGpuRetirement } from "./lowering/gpu-retirement-lowerer.js";
import {
    lowerThinInstanceApi,
    lowerThinInstanceSync,
    thinInstanceHeader,
} from "./lowering/thin-instance-lowerer.js";
import { lowerGpuTaskTiming } from "./lowering/gpu-task-timing-lowerer.js";
import { lowerScreenshotReadback } from "./lowering/screenshot-readback-lowerer.js";
import { lowerComputeTexture } from "./lowering/compute-texture-lowerer.js";
import { lowerComputeTextureMipmaps } from "./lowering/compute-texture-mipmaps-lowerer.js";
import { lowerStorageBuffer } from "./lowering/storage-buffer-lowerer.js";
import { lowerStorageReadback } from "./lowering/storage-readback-lowerer.js";
import { lowerComputeTask } from "./lowering/compute-task-lowerer.js";
import { lowerComputeTaskExecution } from "./lowering/compute-task-execution-lowerer.js";
import { lowerComputeFrameGraph } from "./lowering/compute-frame-graph-lowerer.js";
import { lowerManagedResources } from "./lowering/managed-resource-lowerer.js";
import { lowerComputeUniformArena } from "./lowering/compute-uniform-arena-lowerer.js";
import { lowerComputeUniformWriter } from "./lowering/compute-uniform-writer-lowerer.js";
import { lowerComputeBindingDecl } from "./lowering/compute-binding-decl-lowerer.js";
import type { CompiledComputeProgram, Feature } from "./compiler/types.js";
import { lowerComputeShader } from "./lowering/compute-shader-lowerer.js";
import { lowerComputeBindings } from "./lowering/compute-bindings-lowerer.js";
import { lowerComputeBufferBinding } from "./lowering/compute-buffer-binding-lowerer.js";
import { lowerComputeBindingResolvers } from "./lowering/compute-binding-resolvers.js";
import { lowerComputeOneShot } from "./lowering/compute-one-shot-lowerer.js";
import { lowerFramePostSubmitSource } from "./lowering/frame-post-submit-lowerer.js";
import { lowerComputeDispatch } from "./lowering/compute-dispatch-lowerer.js";
import { lowerUniformBuffer } from "./lowering/uniform-buffer-lowerer.js";
import { lowerConfigurableCameraControls } from "./lowering/configurable-camera-controls.js";
import { lowerClusteredLights } from "./lowering/clustered-light-runtime.js";
import { LightLowerer, lowerLightHierarchy } from "./lowering/light-lowerer.js";
import { RectAreaLightLowerer } from "./lowering/rect-area-light-lowerer.js";
import { reachedRectAreaLightings } from "./pinned-rect-area-lights.js";
import { lightParameterHeader } from "./lowering/light-parameters.js";
import { SceneLowerer } from "./lowering/scene-lowerer.js";
import { FrameGraphContextLowerer } from "./lowering/frame-graph-context-lowerer.js";
import { RenderTargetLowerer } from "./lowering/render-target-lowerer.js";
import { GltfLowerer } from "./lowering/gltf-lowerer.js";
import { BabylonLowerer } from "./lowering/babylon-lowerer.js";
import { FactoryLowerer } from "./lowering/factory-lowerer.js";
import { CompressedTextureLowerer } from "./lowering/compressed-texture-lowerer.js";
import { LineLowerer } from "./lowering/line-lowerer.js";
import { PhysicsLowerer } from "./lowering/physics-lowerer.js";
import {
    physicsDebugCatalogPath,
    renderPhysicsDebugCatalog,
} from "./physics-debug-catalog.js";
import { characterControllerHeader } from "./lowering/character-controller-runtime.js";
import { NavigationLowerer } from "./lowering/navigation-lowerer.js";
import { navigationLibraryHeader } from "./lowering/navigation-library.js";
import { PickingLowerer } from "./lowering/picking-lowerer.js";
import { GizmoLowerer } from "./lowering/gizmo-lowerer.js";
import { TubeLowerer } from "./lowering/factory/tube.js";
import { pinnedDepthStateHeader } from "./lowering/pinned-depth-state.js";
import {
    esmBlurStem,
    esmShadowHeader,
    csmShadowHeader,
    pinnedShadowHeader,
    shadowFactorySource,
} from "./lowering/shadow-lowerer.js";
import { csmStaticCacheHeader } from "./lowering/csm-static-cache.js";
import { pinnedSurfaceHeader } from "./lowering/pinned-surface.js";
import { lowerLightCookies } from "./lowering/light-cookie-lowerer.js";
import { pinnedWorldTransformHeader } from "./lowering/pinned-world-transform.js";
import {
    pinnedTaskTransmissionHeader,
    pinnedTextureHeader,
} from "./lowering/pinned-texture.js";
import {
    pinnedDepthResolveHeader,
    pinnedDepthResolveModule,
} from "./lowering/pinned-depth-resolve.js";
import { pinnedRgbdHeader } from "./lowering/pinned-rgbd.js";
import { pinnedMatrixHeader } from "./lowering/pinned-matrix.js";
import { pinnedMat4InvertHeader } from "./lowering/pinned-mat4-invert.js";
import { pinnedInverseImageProcessingHeader } from "./lowering/pinned-inverse-image-processing.js";
import { pinnedNormalizeVec3Header } from "./lowering/pinned-normalize-vec3.js";
import { morphTargetsHeader } from "./lowering/morph-targets-lowerer.js";
import { pinnedQuaternionHeader } from "./lowering/pinned-euler-proxy.js";
import { pinnedMat4CreateHeader } from "./lowering/pinned-mat4-create.js";
import { pinnedLookDirectionHeader } from "./lowering/pinned-look-direction.js";
import { RendererLowerer } from "./lowering/renderer-lowerer.js";
import type {
    GltfContainerProfile,
    MeshProfileTable,
} from "./lowering/resource-profiles.js";
import { BillboardLowerer } from "./lowering/billboard-lowerer.js";
import {
    NodeParticleLowerer,
    expandedSystems,
    nodeParticleKey,
    type NodeParticleRegistrationEmit,
    type NodeParticleSprite2DEmit,
    type NodeParticleSystemEmit,
} from "./lowering/node-particle-lowerer.js";
import { SpriteLowerer } from "./lowering/sprite-lowerer.js";
import { SpriteAnimationLowerer } from "./lowering/sprite-animation-lowerer.js";
import {
    pinnedSplatShShader,
    pinnedSplatShader,
} from "./shader-builtins-splat.js";
import type { PinnedSplatShModule } from "./pinned-splat-fragments.js";
import {
    GeometryOutputLowerer,
    type TaskRecordOptions,
} from "./lowering/geometry-output-lowerer.js";
import { renderTaskRemovalHeader } from "./lowering/render-task-removal.js";
import { meshFeaturesHeader } from "./lowering/mesh-attribute-features.js";
import { lowerMeshOpacity } from "./lowering/mesh-opacity.js";
import { lowerParallaxOcclusionUnit } from "./lowering/parallax-occlusion.js";
import { lowerMaterialRebuild } from "./lowering/material-rebuild.js";
import { backgroundFactories } from "./pinned-background-factories.js";
import { subtreeVisibilityHeader } from "./lowering/subtree-visibility.js";
import { SplatLowerer } from "./lowering/splat-lowerer.js";
import { PostProcessLowerer } from "./lowering/post-process-lowerer.js";
import {
    ScreenSpaceLowerer,
    screenSpaceShadersHeader,
    type ScreenSpacePlanRow,
    type ScreenSpaceStageRow,
    type ScreenSpaceLoweringInput,
} from "./lowering/screen-space-lowerer.js";
import { FlowGraphLowerer } from "./lowering/flow-graph-lowerer.js";
import {
    SsaoLowerer,
    type SsaoLoweringInput,
} from "./lowering/ssao-lowerer.js";
import { GeometryVelocityLowerer } from "./lowering/geometry-velocity-lowerer.js";
import {
    GEOMETRY_DEFORMATION_VELOCITY_MODULE,
    GEOMETRY_VELOCITY_MODULE,
    PBR_GEOMETRY_VELOCITY_MODULE,
} from "./pinned-geometry-velocity.js";
import type { FlowGraphAssetPrograms } from "./pinned-flow-graph.js";
import type {
    ComposedScreenSpaceStage,
    ComposedScreenSpaceTask,
} from "./pinned-screen-space.js";
import type { ScreenSpaceTaskManifest } from "./compiler/types.js";
import { lightKindFacts, reachedLightKinds } from "./compiler/types.js";
import { AnimationLowerer } from "./lowering/animation-lowerer.js";
import { VatLowerer } from "./lowering/vat-lowerer.js";
import { SkeletonLowerer } from "./lowering/skeleton-lowerer.js";
import { sharedUpstreamStore, UpstreamSourceStore } from "./upstream-source.js";
import type {
    EffectManifest,
    SpriteCustomShaderManifest,
} from "./compiler/types.js";
import { nodeShadowInputs, shadowCapabilities } from "./shadow-capabilities.js";
import {
    refusalReachedFrom,
    refuseGeneration,
    refuseUnsupportedCombinations,
} from "./generation-refusal.js";
import {
    EffectLowerer,
    type EffectFactoryOptions,
    UniformEffectLowerer,
    effectStageStems,
} from "./lowering/effect-lowerer.js";
import { pinnedEffectVariantsHeader } from "./pinned-effect-cpp.js";
import {
    compiledShaderArtifactExtensions,
    GeneratedTree,
} from "./generated-tree.js";
import {
    reachedGeneratedSources,
    reachesSharedSpriteAtlasHeader,
    reachesTransparentOrderHeader,
} from "./generated-sources.js";
import {
    materialTextureSlotsHeader,
    meshUniformsBlock,
    lightUniformsBlock,
    pinnedPbrVariantsHeader,
    type PbrMaterialStateRow,
    type RuntimeGltfPbrProfile,
    pinnedSharedVariantDecls,
    lightKindsHeader,
    pinnedStandardVariantsHeader,
    sceneUniformsStruct,
    widestMeshUniformsFragment,
} from "./pinned-pbr-variant-cpp.js";
import { lowerExportGltf } from "./lowering/export-gltf.js";
import { lowerGltfRuntimeLoader } from "./lowering/gltf-runtime-loader.js";
import { composedMaterialCapabilities } from "./composed-material-capabilities.js";
import type { PinnedVariantManifestEntry } from "./pinned-pbr-variant-output.js";
import {
    pinnedNodeVariantsHeader,
    nodeCasterStageStems,
    nodeGeometryVariants,
    nodeVariantsUseMorphStorage,
    type NodeVariantManifestEntry,
} from "./pinned-node-material-cpp.js";
import {
    pinnedStandardSupportBlock,
    type PinnedStandardSelector,
    type PinnedStandardVariantManifestEntry,
    type StandardSceneComposition,
} from "./pinned-standard-variants.js";
import type { MaterialPluginSamplerManifest } from "./pinned-material-plugins.js";
import type {
    ComposedComposite,
    ComposedPostProcess,
} from "./pinned-post-process.js";

/** The features whose programs lower a pinned library over the shared runtime. */
const LOWERED_LIBRARY_FEATURES: readonly Feature[] = [
    "loader:splat-stream",
    "loader:mesh-lod",
];

/** The pin's frozen MAX_LIGHTS, read for the activation inventory's
 *  max-lights refusal row so it records the constant's value beside
 *  the checked count. */
export function readPinnedMaxLights(): number {
    return pinnedMaxLights(sharedPinnedContext());
}

/**
 * The word offset `lights-ubo.ts` writes a mesh's light indices from, read so
 * the mirrored mesh block is checked against the pin's own constant.
 */
function meshLightIndexWordOffset(context: LoweringContext): number {
    return context.pinnedNumber(
        "src/render/mesh-light-selection.ts",
        "MSH_LIGHT_INDEX_WORD_OFFSET",
    );
}

/**
 * The byte count `shader/scene-uniforms-size.ts` publishes for the scene block.
 * Read rather than assumed, so the mirrored layout is checked against the pin's
 * own allocation.
 */
function sceneUboBytes(context: LoweringContext): number {
    return context.pinnedNumber(
        "src/shader/scene-uniforms-size.ts",
        "SCENE_UBO_BYTES",
    );
}

/**
 * Whether the program's task preloads decide its Standard velocity views'
 * previous pose at run time: it carries the deformation velocity state and
 * composes Standard variants.
 */
function standardVelocityPreload(
    features: readonly string[],
    options: UpstreamEmitOptions,
): boolean {
    return (
        features.includes("renderer:geometry-velocity") &&
        (options.pinnedStandardVariants ?? []).length > 0
    );
}

/** The fragment declaring the one mesh mirror both composed families bind. */
function sharedMeshUniformsFragment(options: UpstreamEmitOptions): string {
    return widestMeshUniformsFragment(
        [
            ...(options.pinnedVariants ?? []),
            ...(options.pinnedStandardVariants ?? []),
        ].map((variant) => variant.fragmentWgsl),
    );
}

/**
 * The pinned per-pass blocks, hoisted into whichever family header is emitted
 * first.
 *
 * All three composed families declare the same scene and lights blocks, and
 * the two material families also share the mesh block. Whichever header a
 * scene emits carries them; a TU never sees two copies, because the capability
 * defines gate the includes. `meshFragmentWgsl` is the composed fragment whose
 * `MeshUniforms` declaration is widest — absent for the node family, which
 * declares its own mesh block instead.
 *
 * The shared variant declarations — the binding-kind enumeration, the two
 * reflected row structs, the pin's own receive bit — hoist on the same
 * condition but not from here: they are referenced by the header's own
 * tables, so they belong inside it while these sit after its namespace.
 * `hoistsSharedDeclarations` is that one condition, so the two cannot
 * disagree about which header carries them.
 */
function sharedPinnedMirrors(
    context: LoweringContext,
    features: readonly string[],
    meshFragmentWgsl?: string,
): string {
    const reachedKinds = reachedLightKinds(features);
    return `
// ---------------------------------------------------------------------------
// The shared pinned per-pass blocks, hoisted for a scene whose earlier family
// headers are not emitted.
#include <bblite/runtime.hpp>
${
    reachedKinds.length > 0
        ? "#include <bblite/upstream/light_matrix.hpp>\n"
        : ""
}
namespace bbl::upstream {

using bbl::LightRecord;
using bbl::LightKind;

${sceneUniformsStruct(
    new RendererLowerer(context).compiledSceneUniformsWgsl(),
    sceneUboBytes(context),
)}

${lightUniformsBlock(context, pinnedMaxLights(context), reachedKinds)}
${
    meshFragmentWgsl === undefined
        ? ""
        : `
${meshUniformsBlock(meshFragmentWgsl, meshLightIndexWordOffset(context))}
`
}
} // namespace bbl::upstream
`;
}
import type {
    CompiledShaderProgram,
    GeometryOutputTaskManifest,
    PostProcessTaskManifest,
} from "./compiler/types.js";
import { blitVertexWgsl, depthCopyWgsl } from "./shader-builtins-utility.js";
import {
    pinnedImageProcessingModules,
    pinnedMipBlitModule,
    pinnedMultisampledTaskTransmissionModules,
    pinnedTaskTransmissionModules,
    pinnedTransmissionModules,
    type PinnedUtilityModule,
} from "./pinned-utility-passes.js";
import type { PinnedBackgroundArm } from "./pinned-background-modules.js";
import { pinnedBackgroundsHeader } from "./lowering/pinned-background-lowerer.js";
import { uiDrawWgsl, uiFilterFragmentWgsl } from "./shader-builtins-ui.js";

/**
 * What a scene reached, as the emitters need to see it. Named once
 * because the entry function only forwards it: restating the shape at
 * both ends meant every new capability was declared twice.
 */
export interface UpstreamEmitOptions {
    /** At least one admitted source collector needs its observed glTF order. */
    sourceMeshWalks?: boolean;
    /** The pinned audio functions the program calls (the manifest's record). */
    audioLibraryRoots?: readonly string[];
    textPipelines?: readonly ComposedTextPipeline[];
    textData?: readonly CompiledTextData[];
    idDiagnostics: boolean;
    /** Static `_buildSurface` sample count selected by scene engine options. */
    msaaSamples?: 1 | 4;
    /**
     * feature -> "file:line" of the first scene-source call site that
     * reached it, from the manifest's `featureSites` record. Threaded here
     * so the generation-time refusals below can name the scene call site
     * that pulled the owning feature in; optional, and refusal text is
     * unchanged when a caller does not pass it.
     */
    featureSites?: Readonly<Record<string, string>>;
    /**
     * The largest per-asset `KHR_lights_punctual` light-node count. The pin
     * grows `MAX_LIGHTS` past its constant at run time (`setMaxLights` in
     * `gltf-feature-lights-punctual.ts`); this port freezes the constant and
     * the native writers stop at it, so a count beyond it must refuse at
     * generation rather than silently unlight the excess.
     */
    assetLightNodes?: { count: number; asset: string };
    shaderPrograms: CompiledShaderProgram[];
    computePrograms?: readonly CompiledComputeProgram[];
    /**
     * Every WGSL text a MeshLoD program's renderables compose at run time
     * (`meshLoDShaderVariants`), required with `loader:mesh-lod`.
     */
    meshLoDShaders?: readonly string[];
    /**
     * Every WGSL text the splat stream's point renderer builds at run time
     * (`gpsShaderVariants`), required with `loader:splat-stream`.
     */
    gpsShaders?: readonly string[];
    geometryOutputTasks: GeometryOutputTaskManifest[];
    /**
     * The post-process passes a scene reached, in reach order. Each carries
     * the pinned factory and the options that reach its composed stage; the
     * stage itself arrives already composed, in `postProcessShaders`.
     */
    postProcessTasks: readonly PostProcessTaskManifest[];
    /**
     * One composed module per reached pass, indexed by `shaderIndex`, with
     * the layout its bind group declares. The pin's own `getShaderModule`
     * produced each, so nothing about them is restated here.
     */
    postProcessShaders: readonly ComposedPostProcess[];
    /**
     * The two modules a GPU pick draws through, composed by running the
     * pin's own builders. `cloud` is absent when no Gaussian cloud can be
     * picked, which is the same condition that loaded one.
     */
    pickingShaders?: {
        mesh: string;
        /** The advanced pipeline's affine thin-instance arm. */
        thin?: string;
        detailed?: string;
        /** The advanced pipeline's detailed thin-instance arm. */
        detailedThin?: string;
        /** Per-mesh projection arms, each composed for basic and reached detailed picks. */
        deform?: readonly DeformPickingShader[];
        /** VAT projection arms: regular, then thin over a texture or storage. */
        vat?: readonly VatPickingShader[];
        /** Each reached `discard` rule's modules, in the order the PALs select them. */
        discard?: readonly PickDiscardShader[];
        cloud?: string;
        billboard?: { facing: string; axisLocked?: string };
    };
    /**
     * What each reached composite's own factory built, in reach order. Its
     * passes are numbered after every plain pass, so one table indexes both.
     */
    postProcessComposites: readonly ComposedComposite[];
    /**
     * Each reached screen-space effect with what running its factory
     * built, in reach order. Their history-copy and composite passes are
     * numbered after every composite's, in the same post-process table;
     * their producer and resolve stages have a table of their own.
     */
    screenSpaceTasks?: readonly {
        manifest: ScreenSpaceTaskManifest;
        composed: ComposedScreenSpaceTask;
    }[];
    /** Each reached `createSsaoTask` with what running its factory built. */
    ssaoTasks?: readonly SsaoLoweringInput[];
    gpuDeformation: boolean;
    morphStorage: boolean;
    nonTrianglePrimitives: boolean;
    /** Any loaded glTF carries packaged Gaussian-splat clouds. */
    gaussianSplats: boolean;
    /** Any loaded glTF carries packaged KTX1 containers as its images. */
    compressedImages: boolean;
    /**
     * A mesh's `visible` lane is read at all: the renderer's plan skip and
     * the camera's bounds skip. Raised by an asset's KHR_node_visibility OR
     * by scene code writing the flag, because either one needs those two
     * readers.
     */
    nodeVisibility: boolean;
    /**
     * The KHR_node_visibility EXTENSION, which is the loader's half alone.
     * Kept apart from the merged flag above so a scene that writes
     * `mesh.visible` and also loads a glTF asset without the extension does
     * not emit the per-node cascade walk for an extension no asset carries.
     */
    gltfNodeVisibility: boolean;
    /**
     * An asset carries `KHR_interactivity` graphs: the loader records the
     * node and material tables the generated flow graph resolves its
     * pointers against, and chains the container's attach onto its scene
     * setup. `flowGraphs` is what generation parsed through the pin, per
     * packaged asset, and is what the flow-graph lowering emits.
     */
    gltfInteractivity?: boolean;
    flowGraphs?: readonly FlowGraphAssetPrograms[];
    /**
     * The sprite-family custom fragment bodies scene code built, at most one
     * per family. Generation composes each into the pin's own builder; the
     * body itself is scene data, which is why it arrives rather than being
     * read out of the pin.
     */
    spriteCustomShaders: readonly SpriteCustomShaderManifest[];
    /** Every `createEffectWrapper` descriptor, in reach order. */
    effects: readonly EffectManifest[];
    /**
     * The Gaussian-splat module the pin's own `applyGsFragments` composed
     * for this scene's shader plugins. Present only when a `loadSplat` call
     * passed some; without it the stock packaged WGSL is split as it always
     * was, which is what keeps a plugin-free splat scene byte-identical.
     */
    splatShaderModule?: string;
    /**
     * The pin's background arms this scene reached, as their factories built
     * and drew them at generation (`composePinnedBackgroundModules`): the
     * modules deploy whole and `pinned_backgrounds.hpp` carries the rest.
     */
    pinnedBackgrounds?: readonly PinnedBackgroundArm[];
    /**
     * The spherical-harmonic pipeline this scene's packaged cloud reached.
     *
     * `attachParsedSplat` forks on the PARSE result rather than on anything
     * the scene wrote, so the asset alone decides — the shape
     * `gaussianSplats` and `compressedImages` take. Present only when a
     * packaged container came back carrying harmonics, and one degree per
     * scene because generation deploys one splat stage pair.
     */
    splatSh?: PinnedSplatShModule;
    /**
     * The Euler rotation each pinned container loader writes on every cloud
     * it attaches, observed by running that loader over this scene's own
     * container and keyed by the asset kind it packaged.
     *
     * A kind is present exactly when a container of it was packaged, which is
     * what supplies the constant the matching generated entry point applies:
     * that rotation is the one thing `load_spz` and `load_sog` do that
     * `load_splat` does not, and it is a value the pin wrote rather than one
     * this port chose. Keyed rather than one lane per loader because a scene
     * reaching one must not apply the other's observation, and a scene
     * reaching both carries two.
     */
    splatContainerRotations?: ReadonlyMap<
        SplatContainerKind,
        readonly [number, number, number]
    >;
    /**
     * What each ESM shadow generator's own factory built, in reach order.
     *
     * Present only when a scene reaches one; the resources and both blur
     * stages are read by running the pinned factory, so this carries its
     * answers rather than a description of them.
     */
    esmShadows?: readonly ComposedEsmShadow[];
    depthPyramidShaders?: PinnedDepthPyramidShaders;
    prefilterCubeShader?: PinnedPrefilterCubeShaders;
    thinInstanceCullShaders?: PinnedThinInstanceCullShaders;
    ssrShaders?: PinnedSsrShaders;
    volumetricFogPrograms?: readonly ComposedVolumetricFogProgram[];
    lightCookieBlitWgsl?: string;
    /**
     * Whether a layer or system draws with the stock program. A scene whose
     * every one opts into a custom shader never loads it, so it is not
     * composed here either.
     */
    /**
     * Whether a layer or system SCENE CODE built draws with the stock
     * program. The node-particle bridges answer for their own layers, which
     * this emitter derives from the pin's pass table.
     */
    /**
     * Whether scene code built a standalone SpriteRenderer. Optional only for
     * older programmatic emitter callers; the compiler/CLI always supplies it.
     */
    pureSpriteVertex?: boolean;
    plainSpriteLayer: boolean;
    plainBillboardSystem: boolean;

    animationPointer: boolean;
    animationPointerMaterials: boolean;
    /**
     * The transmission renderer (`BBLITE_RENDERER_TRANSMISSION`): the scene
     * reaches scene transmission, or a composed variant carries the pin's
     * refraction fragment -- `sceneTransmission` in asset-feature-join.ts.
     */
    transmission: boolean;
    /** The `KHR_materials_variants` a scene selected, or "" when unreached. */
    selectedMaterialVariant: string;
    standardLightLists: boolean;
    imageBasedLighting: boolean;
    gpuInstancing: boolean;
    /**
     * The mesh carries a per-instance RGBA stream (`setThinInstanceColors`)
     * and a material reads it, which widens the instance vertex layout by
     * the lane the pin's own thin-instance module appends.
     */
    gpuInstanceColors: boolean;
    punctualLights: boolean;
    /**
     * The arms the scene's composed PBR variants carry -- the union of
     * `PinnedRenderableVariant.arms` over every composed variant, glTF and
     * scene-code alike (`unionArms`). The capability defines and the
     * texture-slot rows are derived from these, so an arm the pin composes
     * is an arm the build carries, and nothing else is.
     */
    clearcoat: boolean;
    sheen: boolean;
    /**
     * The pin's own composed PBR variants. Emitted into the deployed shader
     * directory so the offline path compiles them for SDL_GPU and Dawn reads
     * them at startup, which is what the transcribed per-scene fragment is
     * being replaced with.
     */
    pinnedVariants?: readonly PinnedVariantManifestEntry[];
    /**
     * The pin's own composed Standard variants — the Standard mirror of
     * `pinnedVariants`, emitted as `standard_variants.hpp` plus the composed
     * stages. Absent only when the scene reaches no Standard material,
     * which also skips the header.
     */
    pinnedStandardVariants?: readonly PinnedStandardVariantManifestEntry[];
    /**
     * The selector rows for `pinnedStandardVariants`: how a native draw's
     * record-derived feature word and mesh bits resolve a variant index.
     * Emitted with the variants into `standard_variants.hpp`.
     */
    pinnedStandardSelectors?: readonly PinnedStandardSelector[];
    /**
     * The Standard family's mesh-feature bits per runtime mesh handle —
     * unlike `renderableMeshFeatures` it also covers `.babylon` renderables
     * (one row per loader-created record, zero bits) so the handle indexing
     * matches the runtime's creation order in loader scenes.
     */
    standardRenderableMeshFeatures?: readonly number[];
    /** The Standard fallback for meshes created past the static table. */
    standardRuntimeMeshFeatures?: number;
    /**
     * The composed texture and sampler binding names each registered
     * Standard plugin list declares, by the compiler's own 1-based index.
     * Absent for a scene whose plugins declare no samplers.
     */
    standardPluginBindings?: readonly (readonly MaterialPluginSamplerManifest[])[];
    /**
     * The Standard composition's executed area context bits per installed
     * lighting, and `writeStdMaterialData`'s reached extension writers
     * (`StandardSceneComposition`).
     */
    standardAreaMaterialFeatures?: StandardSceneComposition["areaMaterialFeatures"];
    standardExtensionWriters?: StandardSceneComposition["extensionWriters"];
    /**
     * The pin's own composed node graphs — one module per graph, emitted as
     * `node_variants.hpp` plus the two stages each deploys under. Absent when
     * the scene reaches no node material.
     */
    nodeVariants?: readonly NodeVariantManifestEntry[];
    /**
     * The frozen node-particle systems generation baked, each with the asset
     * its texture packaged under. Present only when the scene reached one.
     */
    nodeParticles?: readonly NodeParticleSystemEmit[];
    /** The pure-2D bindings a node-particle scene registered. */
    nodeParticleSprite2d?: readonly NodeParticleSprite2DEmit[];
    /** The 3D registrations, as the systems each call actually walked. */
    nodeParticleRegistrations?: readonly NodeParticleRegistrationEmit[];
    /** The runtime material-handle count the variant gate checks. */
    pinnedMaterialCount?: number;
    scenePbrMaterialIndices?: readonly number[];
    /** The composed rows the program's PBR material writes select. */
    pbrMaterialStateRows?: readonly PbrMaterialStateRow[];
    /** Composed PBR rows for runtime-loaded glTF materials (`loader:gltf-runtime`). */
    runtimeGltfPbrProfiles?: readonly RuntimeGltfPbrProfile[];
    /** The mesh attribute bits per runtime mesh handle, creation-ordered. */
    renderableMeshFeatures?: readonly number[];
    meshProfiles?: MeshProfileTable;
    /** Each glTF document's profile bases when its loads are profiled. */
    gltfContainerProfiles?: readonly GltfContainerProfile[];
    /**
     * Whether those bits carry the pin's own skeleton bit anywhere, so a
     * composed skeleton stage exists and the palette rides its per-bone
     * texture rather than the transcribed 64-matrix uniform array.
     */
    pinnedSkeletonPalette?: boolean;
    /** The bits for meshes created past the static table, when one value
     *  covers every scene-code builder; undefined refuses them. */
    runtimeMeshFeatures?: number;
    iridescence: boolean;
    /** A composed variant replaces metallic-roughness with spec-gloss. */
    specularGlossiness: boolean;
    /** A composed variant refracts with the pin's chromatic dispersion. */
    dispersion: boolean;
    /** A composed variant binds the dedicated uv2 occlusion pair. */
    occlusionUv2: boolean;
}

/**
 * What each composed-shader family names its stages, and whether its groups
 * and bindings are the pin's own.
 *
 * The generator knows both facts; a file name does not. `composition.json`
 * carries them so `src/compile-shaders.ts` reads a declaration instead of
 * inferring from a filename prefix -- the ladder that grew a rung per family.
 */
const SHADER_FAMILIES = {
    compute: { vertex: "", fragment: "", pinnedBindings: true },
    /** Babylon Lite's own composed material variants name both stages main. */
    variant: { vertex: "main", fragment: "main", pinnedBindings: true },
    /** One module per pass, both stages in it, each naming itself. */
    postProcess: {
        vertex: "postProcessVertex",
        fragment: "postProcessFragment",
        pinnedBindings: true,
    },
    /** A node graph, likewise one module carrying both stages. */
    node: { vertex: "vs_main", fragment: "fs_main", pinnedBindings: true },
    /**
     * A pinned module deployed whole -- the Gaussian-splat module, the
     * utility passes, the background arms, the sprite and billboard
     * programs -- each stage entering where the module declares it does
     * (`wholeModuleShader`).
     */
    pinnedModule: { vertex: "", fragment: "", pinnedBindings: true },
    /**
     * A screen-space producer or temporal resolve: the pin's own module in
     * its own group scheme, naming its stages per module rather than per
     * family, so each deployed row declares its own entry points.
     */
    screenSpace: { vertex: "", fragment: "", pinnedBindings: true },
    /**
     * The two modules a GPU pick draws through: the mesh candidates', and
     * the Gaussian cloud's. Both are the pin's own compositions and both
     * name their stages the way its splat module does, but they are their
     * own family because they bind their own groups -- a pick has no
     * material and no scene block, only the sheared view projection and
     * the per-candidate id.
     */
    picking: { vertex: "vs", fragment: "fs", pinnedBindings: true },
    /**
     * A fullscreen effect: the pin's own vertex stage concatenated with the
     * caller's fragment, in one module carrying both entry points.
     */
    effect: {
        vertex: "effectFullscreenVertex",
        fragment: "effectFragment",
        pinnedBindings: true,
    },
    /**
     * Everything this repository authors or specializes: the scene vertex
     * stage, the blit, depth-only and diagnostic stages, and the retained-UI
     * modules.
     */
    owned: {
        vertex: "mainVertex",
        fragment: "mainFragment",
        pinnedBindings: false,
    },
} as const;

type ShaderFamily = keyof typeof SHADER_FAMILIES;

/** A reached sprite permutation, and the suffix its programs' stems take. */
interface SpriteProgramPermutation {
    suffix: string;
    uvScroll: boolean;
    depthHosted: boolean;
}

/** The independently reached pure-2D/depth and base/UV-scroll rows. */
function spritePermutations(options: {
    pure: boolean;
    depthHosted: boolean;
    uvScroll: boolean;
}): SpriteProgramPermutation[] {
    const permutations: SpriteProgramPermutation[] = [];
    const add = (
        suffix: string,
        uvScroll: boolean,
        depthHosted: boolean,
    ): void => {
        permutations.push({ suffix, uvScroll, depthHosted });
    };
    if (options.pure) {
        add("", false, false);
    }
    if (options.depthHosted) {
        add("_depth", false, true);
    }
    if (options.uvScroll && options.pure) {
        add("_uvscroll", true, false);
    }
    if (options.uvScroll && options.depthHosted) {
        add("_depth_uvscroll", true, true);
    }
    return permutations;
}

/**
 * A sprite program's stem: the stock program (0) or a custom one (its
 * 1-based index), under a permutation. `sprite_program_stem`
 * (pal_gpu_sprites.hpp) names the same file from a layer's record.
 */
function spriteProgramStem(
    program: number,
    permutation: SpriteProgramPermutation,
): string {
    const base =
        program === 0
            ? "sprite"
            : program === 1
              ? "sprite_custom"
              : `sprite_custom_${program}`;
    return `${base}${permutation.suffix}`;
}
/** Extra pinned origins implemented by the consolidated sprite_2d.cpp. */
const spriteCoreAdditionalProvenance = [
    {
        modulePath: "src/sprite/sprite-scene.ts",
        symbolName: "addDepthHostedSpriteLayerToScene",
    },
    {
        modulePath: "src/sprite/sprite-renderable.ts",
        symbolName: "buildSpriteRenderable",
    },
    {
        modulePath: "src/render/alpha-to-coverage.ts",
        symbolName: "setAlphaToCoverage",
    },
] as const;

/** The optional single-slot material maps, each keyed on its composed binding. */
export function metallicReflectanceCapabilityDefines(
    pbrBindingNames: ReadonlySet<string>,
): string {
    return (
        `#define BBLITE_MATERIAL_TRANSMISSION_MAP ${
            pbrBindingNames.has("refractionMapTexture") ? 1 : 0
        }\n` +
        `#define BBLITE_MATERIAL_THICKNESS_MAP ${
            pbrBindingNames.has("thicknessTexture_") ? 1 : 0
        }\n` +
        `#define BBLITE_MATERIAL_METALLIC_REFLECTANCE_MAP ${
            pbrBindingNames.has("metallicReflectanceMap") ? 1 : 0
        }\n` +
        `#define BBLITE_MATERIAL_REFLECTANCE_MAP ${
            pbrBindingNames.has("reflectanceMap") ? 1 : 0
        }\n` +
        `#define BBLITE_MATERIAL_ANISOTROPY_MAP ${pbrBindingNames.has("anisotropyTexture_") ? 1 : 0}\n` +
        `#define BBLITE_MATERIAL_TRANSLUCENCY_COLOR_MAP ${pbrBindingNames.has("translucencyColorTexture_") ? 1 : 0}\n` +
        `#define BBLITE_MATERIAL_TRANSLUCENCY_INTENSITY_MAP ${pbrBindingNames.has("translucencyIntensityTexture_") ? 1 : 0}`
    );
}

/** The declaration one emitted module carries into `composition.json`. */
function shaderDeclaration(
    output: string,
    family: ShaderFamily,
    entryPoint?: string,
): Pick<ShaderModuleDeclaration, "entryPoint" | "pinnedBindings"> {
    const entry = SHADER_FAMILIES[family];
    const familyEntry = output.includes(".vert.")
        ? entry.vertex
        : entry.fragment;
    if (!entryPoint && !familyEntry) {
        refuseGeneration(
            output,
            `Shader family '${family}' names no entry point for ${output}; ` +
                "the module must declare its own.",
        );
    }
    return {
        entryPoint: entryPoint ?? familyEntry,
        pinnedBindings: entry.pinnedBindings,
    };
}

export interface ComposedShader {
    output: string;
    data: string;
    /** Defaults to the repository-owned shader family. */
    family?: ShaderFamily;
    /** Additional entry-point stems compiled from this deployed module. */
    alsoStages?: ShaderModuleDeclaration["alsoStages"];
    constants?: ShaderModuleDeclaration["constants"];
    namedConstants?: ShaderModuleDeclaration["namedConstants"];
    entryPoint?: string;
    positionFirst?: boolean;
}

/** The one entry point a module declares for `stage`, read off the module. */
function moduleEntryPoint(
    wgsl: string,
    stage: "vertex" | "fragment",
    what: string,
): string {
    const entries = wgslEntryPoints(reflectWgslModule(wgsl), stage);
    if (entries.length !== 1) {
        refuseGeneration(
            what,
            `Pinned ${what} declares ${entries.length} ${stage} entry ` +
                "points; a deployed module names one per stage.",
        );
    }
    return entries[0]!.name;
}

/**
 * One stage's module, deployed whole under its own stem: a pinned factory
 * that hands WebGPU a separate module per stage deploys each at the stage
 * its stem names, entering where the module declares it does.
 */
function pinnedStageShader(
    stem: string,
    stage: "vertex" | "fragment",
    wgsl: string,
    provenance: string,
): ComposedShader {
    return {
        output: `upstream/shaders/${stem}.native.wgsl`,
        data: `// ${provenance}
${wgsl}`,
        family: "pinnedModule",
        entryPoint: moduleEntryPoint(wgsl, stage, stem),
    };
}

/**
 * A pinned module deployed whole, as the pin hands it to WebGPU: the
 * fragment stem carries the module and the vertex stem compiles from it, and
 * each stage enters where the module itself declares it does. The compiler
 * keeps, per stage, only what that entry point reads, so nothing is split or
 * renamed here.
 */
function wholeModuleShader(
    stem: string,
    wgsl: string,
    provenance: string,
): ComposedShader {
    return {
        output: `upstream/shaders/${stem}.frag.native.wgsl`,
        data: `// ${provenance}\n${wgsl}`,
        family: "pinnedModule",
        entryPoint: moduleEntryPoint(wgsl, "fragment", stem),
        alsoStages: [
            {
                stem: `${stem}.vert`,
                entryPoint: moduleEntryPoint(wgsl, "vertex", stem),
            },
        ],
    };
}

/**
 * A billboard module binds the pin's per-pass scene block at group 0
 * binding 0, which both backends fill from the mirrored `SceneUniforms`;
 * a module declaring any other layout there refuses generation.
 */
function assertBillboardSceneBlock(
    stem: string,
    wgsl: string,
    sceneWgsl: string,
): void {
    const declared = reflectWgslBindingStruct(wgsl, {
        group: 0,
        binding: 0,
        name: "scene",
    });
    const mirrored = reflectWgslBindingStruct(sceneWgsl, {
        group: 0,
        binding: 0,
        name: "scene",
    });
    if (
        !declared ||
        !mirrored ||
        declared.members.length === 0 ||
        declared.members.length > mirrored.members.length ||
        !sameWgslMembers(
            declared.members,
            mirrored.members.slice(0, declared.members.length),
        )
    ) {
        refuseGeneration(
            stem,
            `Pinned ${stem} no longer binds the pin's scene block as ` +
                "`scene` at @group(0) @binding(0).",
        );
    }
}

class GeneratedSourceWriter {
    private readonly units = new Map<string, string[]>();
    private readonly variantHeaders: string[] = [];
    private readonly variantDefinitions: string[] = [];
    /** Native sources this run wrote, checked against the reached table. */
    /** The generated-source table's answer for the feature set `emit` runs. */
    private reachedSources: ReadonlySet<string> = new Set();

    public constructor(
        private readonly tree: GeneratedTree,
        private readonly store: UpstreamSourceStore,
    ) {}

    public emit(features: string[], options: UpstreamEmitOptions): string[] {
        const context = pinnedContextOver(this.store);
        const generated: Array<{ modulePath: string; symbolName: string }> = [];
        // The generated-source table is the one statement of which units a
        // feature set reaches; each emitter below states only how its unit
        // is lowered, and lowers it only when the table reaches it.
        this.reachedSources = new Set(reachedGeneratedSources(features));
        const reachedSources = this.reachedSources;
        const emitReached = (
            source: string,
            lower: () => LoweredSource,
            header?: string,
        ): void => this.emitReached(source, lower, generated, header);
        // Which programs a node-particle system draws is the pin's answer
        // twice over: the blend mode comes from the graph's own SystemBlock
        // (so from the bake), and how many passes that mode draws comes from
        // `createParticleBlend`'s own arms. Deriving both here keeps the
        // shader set and the emitted C++ reading one table.
        const particlePrograms = nodeParticleProgramSet(
            context,
            options.nodeParticles ?? [],
            options.nodeParticleSprite2d ?? [],
            options.nodeParticleRegistrations ?? [],
        );
        const transmission = options.transmission;
        // `buildRenderTarget` allocates `_colorTexture` where it sets
        // `_colorView`, so an identity read records both.
        const colorViewState =
            features.includes("frame-graph:color-view-state") ||
            features.includes("frame-graph:color-texture-identity");
        // Every binding-derived material capability -- a composed Standard
        // variant binding the pin's 2D reflection pair (`rT`) or bump pair
        // (`bT`), a PBR variant binding a lightmap or metallic-reflectance
        // map -- is exactly the condition under which the record's texture
        // needs a mesh slot, so each is read off the composed set rather
        // than being a separate reach signal.
        const composedMaterials = composedMaterialCapabilities(
            options.pinnedVariants ?? [],
            options.pinnedStandardVariants ?? [],
        );
        const pbrBindingNames = composedMaterials.pbrBindingNames;
        const rectAreaLightings = reachedRectAreaLightings(features);
        // The shadow family's five defines, derived once: they are not
        // independent, and every `#if` nesting decision in both PALs rests
        // on the containment between them.
        const nodeVariantList = options.nodeVariants ?? [];
        // Computed ONCE: the same list decides the capability define, the
        // render plan's node arm, the emitted table and the deployed
        // modules, and four derivations of it are four places to
        // desynchronise.
        const nodeGeometryViewList = nodeGeometryVariants(nodeVariantList);
        // A graph can contain MorphTargetsBlock even when no currently
        // attached mesh carries targets. The pin still binds its lazily
        // created zero-target pair, so the PAL buffer lifetime must compile
        // from the graph metadata independently of asset/source morphs.
        const gpuMorphStorage =
            options.morphStorage ||
            nodeVariantsUseMorphStorage(nodeVariantList);
        const shadowInputs = {
            features,
            standardVariants: (options.pinnedStandardVariants ?? []).length,
            pbrVariants: (options.pinnedVariants ?? []).length,
            ...nodeShadowInputs(nodeVariantList),
        };
        // Every combination of reached units generation refuses, in one
        // table; each row names the unit to drop and the site reaching it.
        refuseUnsupportedCombinations(
            {
                features,
                shadows: shadowInputs,
                nodeGeometryViews: nodeGeometryViewList.length,
            },
            options.featureSites,
        );
        const shadows = shadowCapabilities(shadowInputs);
        const nodeEsmCasters = shadowInputs.nodeEsmCasters > 0;
        const nodePcfCasters = (shadowInputs.nodePcfCasters ?? 0) > 0;
        this.emitRenderCapabilities(
            transmission,
            features,
            options,
            gpuMorphStorage,
            composedMaterials,
            pbrBindingNames,
            shadows,
            nodeGeometryViewList,
        );
        // The pin's own depth convention, read from its declaration rather
        // than typed here. Emitted for every scene: a sprite-only scene
        // registers no SceneContext and so has no render plan, but its
        // billboard pass draws under the same convention.
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_depth_state.hpp",
            pinnedDepthStateHeader(context),
        );
        // The pinned default sample count, the same way: the one inline
        // definition of `preferred_sample_count()`, for every scene shape —
        // the render plan's TU no longer defines it, and an effect-only
        // scene compiles no render plan at all.
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_surface.hpp",
            pinnedSurfaceHeader(context, options.msaaSamples ?? 4),
        );
        // The pinned TRS composition and the pin's own mirrored-basis
        // determinant. Always emitted, because the consumers sit on both
        // sides of the generated/PAL boundary: every render plan composes
        // its mesh worlds through it, and both geometry loaders read it.
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_world_transform.hpp",
            pinnedWorldTransformHeader(context),
        );
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_matrix.hpp",
            pinnedMatrixHeader(context),
        );
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_scene_pack.hpp",
            new SceneUboLowerer(context).packingHeader(),
        );
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_texture.hpp",
            pinnedTextureHeader(context),
        );
        if (features.includes("frame-graph:render-task-transmission"))
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_task_transmission.hpp",
                pinnedTaskTransmissionHeader(context),
            );
        if (features.includes("frame-graph:depth-resolve"))
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_depth_resolve.hpp",
                pinnedDepthResolveHeader(context),
            );
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_rgbd.hpp",
            pinnedRgbdHeader(context),
        );
        // The pin's own inverse image processing, translated whole from its
        // declaration and cross-checked against the forward curve, so the
        // linear-frame clear color both backends build calls a generated
        // function instead of a float-width PAL transcription.
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_inverse_image_processing.hpp",
            pinnedInverseImageProcessingHeader(context),
        );
        // The pin's tuple normalization, where a scene calls it or the
        // detailed pick's own two bodies import it. Gated rather than
        // always emitted because nothing else reaches it, and the header
        // is what its consumers on both sides of the split include.
        // The pin's deltas packing, where the morph storage the two render
        // backends upload compiles at all (`BBLITE_GPU_MORPH_STORAGE`).
        if (gpuMorphStorage) {
            this.tree.write(
                "upstream/include/bblite/upstream/morph_targets.hpp",
                morphTargetsHeader(context),
            );
        }
        if (features.includes("math:normalize-vec3")) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_normalize_vec3.hpp",
                pinnedNormalizeVec3Header(context),
            );
        }
        if (features.includes("math:quaternion")) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_quaternion.hpp",
                pinnedQuaternionHeader(context),
            );
        }
        if (
            features.includes("math:mat4-invert") ||
            features.includes("renderer:ssr")
        ) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_mat4_invert.hpp",
                pinnedMat4InvertHeader(context),
            );
        }
        if (features.includes("renderer:ssr")) {
            this.tree.write(
                "upstream/include/bblite/upstream/ssr_uniforms.hpp",
                ssrUniformsHeader(context),
            );
        }
        if (
            features.includes("renderer:ssr") ||
            features.includes("texture:prefilter-cube")
        ) {
            this.tree.write(
                "upstream/include/bblite/upstream/prefilter_cube_params.hpp",
                prefilterCubeParamsHeader(context),
            );
        }
        this.tree.write(
            "upstream/include/bblite/upstream/thin_instance_cull.hpp",
            thinInstanceCullHeader(context),
        );
        if (features.includes("renderer:volumetric-fog")) {
            this.tree.write(
                "upstream/include/bblite/upstream/fog_volume.hpp",
                fogVolumeHeader(context),
            );
        }
        if (features.includes("picking:ray")) {
            this.tree.write(
                "upstream/include/bblite/upstream/picking_ray.hpp",
                new PickingLowerer(context).rayHeader(),
            );
        }
        if (features.includes("math:mat4-create")) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_mat4_create.hpp",
                pinnedMat4CreateHeader(context),
            );
        }
        // The public look-direction quaternion and the private basis fold it
        // delegates to, both translated from the pin only where scene code
        // reaches that public helper.
        if (features.includes("math:look-direction")) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_look_direction.hpp",
                pinnedLookDirectionHeader(context),
            );
        }
        // The texture-slot table both render backends execute. Emitted for
        // every scene beside the capability defines above (the base slots
        // serve the Standard family too, so it cannot ride pbr_variants.hpp,
        // which a scene with no glTF materials does not emit); the scene's
        // composed variants are the cross-check that every pinned binding
        // name is served.
        this.writeVariantModule(
            "upstream/include/bblite/upstream/material_texture_slots.hpp",
            materialTextureSlotsHeader(
                {
                    transmission,
                    transmissionMap: composedMaterials.transmissionMap,
                    thicknessMap: composedMaterials.thicknessMap,
                    clearcoat: options.clearcoat,
                    sheen: options.sheen,
                    iridescence: options.iridescence,
                    lightmap: composedMaterials.lightmap,
                    bentNormal: composedMaterials.bentNormal,
                    metallicReflectanceMap:
                        composedMaterials.metallicReflectanceMap,
                    reflectanceMap: composedMaterials.reflectanceMap,
                    anisotropyMap: composedMaterials.anisotropyMap,
                    translucencyColorMap:
                        composedMaterials.translucencyColorMap,
                    translucencyIntensityMap:
                        composedMaterials.translucencyIntensityMap,
                    specularGlossiness: options.specularGlossiness,
                    occlusionUv2: options.occlusionUv2,
                    standardBump: composedMaterials.standardBump,
                    standardReflection: composedMaterials.standardReflection,
                    parallaxOcclusion: composedMaterials.parallaxOcclusion,
                    clusteredLights: pbrBindingNames.has("clusteredLights"),
                    vat: pbrBindingNames.has("vatSampler"),
                    vatInstances: pbrBindingNames.has("vatInstanceTex"),
                    ...(rectAreaLightings ? { rectAreaLightings } : {}),
                },
                options.pinnedVariants ?? [],
                "src/pinned-pbr-variant-cpp.ts materialTextureSlotsHeader",
            ),
        );

        emitReached("upstream/src/engine.cpp", () =>
            new EngineLowerer(context).lowerCore(
                features.includes("platform:workers"),
                features.includes("backend:sdl"),
                features.includes("renderer:scene")
                    ? options.meshProfiles
                    : undefined,
            ),
        );
        emitReached("upstream/src/gpu_task_timing.cpp", () =>
            lowerGpuTaskTiming(context),
        );
        emitReached("upstream/src/screenshot_readback.cpp", () => {
            // The scene renderer services the queue; no other renderer would.
            if (!features.includes("renderer:scene"))
                refuseGeneration(
                    "engine:screenshot",
                    "captureScreenshot is serviced by the scene renderer; this program renders without one.",
                );
            return lowerScreenshotReadback(context);
        });
        emitReached("upstream/src/gpu_retirement.cpp", () =>
            lowerGpuRetirement(context),
        );
        this.tree.write(
            "upstream/include/bblite/upstream/thin_instance_sync.hpp",
            thinInstanceHeader(context),
        );
        emitReached("upstream/src/thin_instance_api.cpp", () => ({
            modulePath: "src/mesh/thin-instance.ts",
            symbolName:
                "setThinInstances,setThinInstanceCount,setThinInstanceDrawCount,enableThinInstanceDynamicDrawCount",
            header: "",
            source: `#include <bblite/runtime.hpp>
#include <bblite/thin_instance.hpp>
namespace bbl {
${lowerThinInstanceApi(context, features)}
}
`,
        }));
        emitReached("upstream/src/thin_instance_sync.cpp", () => ({
            modulePath: "src/mesh/thin-instance-gpu.ts",
            symbolName:
                "syncThinInstanceGpuData,syncThinInstanceDrawArgs,syncThinInstanceForDraw",
            header: "",
            source: `#include <bblite/runtime.hpp>
#include <bblite/gpu.hpp>
#include <bblite/pal_source_gpu.hpp>
#include <bblite/upstream/thin_instance_sync.hpp>
namespace bbl {
${lowerThinInstanceSync(context)}
}
`,
        }));
        emitReached("upstream/src/compute_texture.cpp", () =>
            lowerComputeTexture(context),
        );
        emitReached("upstream/src/compute_task.cpp", () =>
            lowerComputeTask(
                context,
                features.includes("compute:task-execution"),
            ),
        );
        if (features.includes("light:parameters"))
            this.tree.write(
                "upstream/include/bblite/upstream/light_parameters.hpp",
                lightParameterHeader(
                    context,
                    reachedLightKinds(features),
                    features.includes("light:hierarchy"),
                ),
            );
        if (this.reaches("upstream/src/procedural_sky_atmosphere.cpp")) {
            const atmosphere = lowerProceduralSkyAtmosphere(context);
            this.tree.write(
                "upstream/include/bblite/upstream/procedural_sky_atmosphere.hpp",
                atmosphere.header,
            );
            this.writeSource(
                "upstream/src/procedural_sky_atmosphere.cpp",
                atmosphere,
                generated,
            );
        }
        emitReached("upstream/src/procedural_sky_loader.cpp", () =>
            lowerProceduralSkyLoader(
                context,
                "make_procedural_sky_descriptor()",
                proceduralSkyGpuSource(context).source,
            ),
        );
        emitReached("upstream/src/procedural_sky_update.cpp", () =>
            lowerProceduralSkyUpdate(context),
        );
        emitReached("upstream/src/compute_texture_mipmaps.cpp", () =>
            lowerComputeTextureMipmaps(context),
        );
        emitReached("upstream/src/compute_task_execution.cpp", () =>
            lowerComputeTaskExecution(context),
        );
        emitReached("upstream/src/compute_frame_graph.cpp", () =>
            lowerComputeFrameGraph(context),
        );
        emitReached("upstream/src/compute_dispatch.cpp", () =>
            lowerComputeDispatch(context),
        );
        emitReached("upstream/src/managed_resources.cpp", () =>
            lowerManagedResources(context),
        );
        emitReached("upstream/src/compute_uniform_arena.cpp", () =>
            lowerComputeUniformArena(context),
        );
        emitReached("upstream/src/compute_uniform_writer.cpp", () =>
            lowerComputeUniformWriter(context),
        );
        emitReached("upstream/src/compute_binding_decl.cpp", () =>
            lowerComputeBindingDecl(context),
        );
        emitReached("upstream/src/compute_shader.cpp", () =>
            lowerComputeShader(context),
        );
        emitReached("upstream/src/compute_bindings.cpp", () =>
            lowerComputeBindings(context),
        );
        emitReached("upstream/src/compute_buffer_binding.cpp", () =>
            lowerComputeBufferBinding(context),
        );
        emitReached("upstream/src/compute_binding_resolvers.cpp", () =>
            lowerComputeBindingResolvers(context),
        );
        emitReached("upstream/src/compute_one_shot.cpp", () =>
            lowerComputeOneShot(context),
        );
        emitReached("upstream/src/frame_post_submit.cpp", () =>
            lowerFramePostSubmitSource(context),
        );
        emitReached("upstream/src/uniform_buffer.cpp", () =>
            lowerUniformBuffer(context),
        );
        emitReached("upstream/src/storage_buffer.cpp", () =>
            lowerStorageBuffer(
                context,
                features.includes("compute:storage-readback"),
            ),
        );
        emitReached("upstream/src/storage_readback.cpp", () =>
            lowerStorageReadback(context),
        );
        emitReached("upstream/src/camera_configurable_free.cpp", () =>
            lowerConfigurableCameraControls(context),
        );
        emitReached("upstream/src/device_recovery.cpp", () =>
            lowerDeviceRecovery(context, options.gpuInstancing),
        );
        emitReached("upstream/src/engine_dispose.cpp", () =>
            lowerEngineDisposal(context),
        );
        // `_removeMeshFromRenderTask`: scene removal (always reached) and
        // removeMeshFromTask both call it.
        this.tree.write(
            "upstream/include/bblite/upstream/render_task_removal.hpp",
            renderTaskRemovalHeader(context),
        );
        // `_computeMeshFeatures` and `_meshTangentFeature`: the variant key,
        // the thin binding capture and the PBR lazy caps all call them.
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_mesh_features.hpp",
            meshFeaturesHeader(context),
        );
        // `setSubtreeVisible` over the scene and glTF node graphs.
        this.tree.write(
            "upstream/include/bblite/upstream/subtree_visibility.hpp",
            subtreeVisibilityHeader(context),
        );
        emitReached("upstream/src/scene_core.cpp", () =>
            new SceneLowerer(context).lowerCore({
                fog: features.includes("renderer:fog"),
                clipPlane: features.includes("renderer:clip-plane"),
                parenting: features.includes("mesh:parenting"),
                visibility: features.includes("mesh:visible"),
                geometryAccess: features.includes("mesh:geometry-access"),
                animationManagers:
                    features.includes("animation:managed-groups") ||
                    features.includes("animation:property"),
                transformNodes: features.includes("mesh:transform-node"),
                sceneNodeTransforms: nodeHierarchyFeatures(features).retained,
                mirroredMeshes: features.includes("mesh:mirrored"),
                worldMatrixProviders: features.includes(
                    "mesh:world-matrix-provider",
                ),
                lightChildren: features.includes("light:hierarchy"),
                lightingValidation: reachedLightKinds(features).some(
                    (kind) => lightKindFacts[kind].validatesLighting,
                ),
                rectAreaLighting: features.includes("light:rect-area-lighting"),
                vat: features.includes("mesh:vat"),
                text: features.includes("text:renderable"),
                nodeMaterials: nodeVariantList.length > 0,
                pbrMaterials: (options.pinnedVariants ?? []).length > 0,
                pbrSceneHooks:
                    features.includes("loader:gltf") ||
                    features.includes("material:shader") ||
                    features.includes("mesh:thin-instances"),
                gltfSceneHooks: features.includes("loader:gltf"),
                thinBindings: options.gpuInstancing,
                meshGpuDisposal: features.includes("mesh:dispose-gpu"),
                taskBuild: features.includes("frame-graph:task-build"),
                ssaoTasks: features.includes("renderer:ssao"),
                effectTasks: features.includes("effect:task"),
                liveTaskAdd: features.includes("frame-graph:live-task-add"),
                colorViewState,
                taskRemoval: features.includes("frame-graph:task-removal"),
                taskDisposal: features.includes("frame-graph:task-disposal"),
                taskMethodSlots: features.includes(
                    "frame-graph:task-method-slots",
                ),
                deformedPosition: features.includes("mesh:deformed-position"),
                csmStaticCache: features.includes("shadow:csm-static-cache"),
                sceneTransmission: features.includes("renderer:transmission"),
                overlayScenes: features.includes("scene:overlay"),
                meshOpacity: features.includes("mesh:opacity"),
                geometryTaskPreload: standardVelocityPreload(features, options),
            }),
        );
        emitReached(
            "upstream/src/mesh_opacity.cpp",
            () => lowerMeshOpacity(context),
            "upstream/include/bblite/upstream/mesh_opacity.hpp",
        );
        emitReached(
            "upstream/src/parallax_occlusion.cpp",
            () => lowerParallaxOcclusionUnit(context),
            "upstream/include/bblite/upstream/parallax_occlusion.hpp",
        );
        emitReached("upstream/src/material_rebuild.cpp", () =>
            lowerMaterialRebuild(context),
        );
        this.emitTextData(features, context, options, generated);
        emitReached("upstream/src/frame_graph_resources.cpp", () =>
            new RenderTargetLowerer(context, {
                surface: features.includes("frame-graph:surface-target"),
                disposal: features.includes("frame-graph:target-disposal"),
                colorView: colorViewState,
                colorTexture: features.includes(
                    "frame-graph:color-texture-identity",
                ),
            }).lower(),
        );
        emitReached("upstream/src/frame_graph_context.cpp", () =>
            new FrameGraphContextLowerer(context).lower(),
        );

        this.emitCameras(features, context, generated);
        emitReached("upstream/src/camera_default.cpp", () =>
            new CameraLowerer(context).lowerDefaultFactory(
                options.nodeVisibility,
            ),
        );
        emitReached("upstream/src/camera_orthographic.cpp", () =>
            new CameraLowerer(context).lowerOrthographic(),
        );
        emitReached("upstream/src/image_skybox.cpp", () =>
            new EnvironmentLowerer(context).lowerImageSkyboxAdapter(),
        );
        this.emitEnvironment(features, context, generated);
        this.emitLights(context, generated);
        emitReached("upstream/src/light_hemispheric.cpp", () =>
            new LightLowerer(
                context,
                features.includes("light:hierarchy"),
            ).lowerFactory(),
        );
        emitReached("upstream/src/light_directional.cpp", () =>
            new LightLowerer(
                context,
                features.includes("light:hierarchy"),
            ).lowerDirectionalFactory(),
        );
        emitReached("upstream/src/light_point.cpp", () =>
            new LightLowerer(
                context,
                features.includes("light:hierarchy"),
            ).lowerPointFactory(),
        );
        emitReached("upstream/src/light_spot.cpp", () =>
            new LightLowerer(
                context,
                features.includes("light:hierarchy"),
            ).lowerSpotFactory(),
        );
        emitReached("upstream/src/light_rect_area.cpp", () =>
            new RectAreaLightLowerer(
                context,
                features.includes("light:rect-area-emission"),
                features.includes("light:hierarchy"),
                (options.nodeVariants ?? []).map(
                    (variant) => variant.composed.usesLightsUbo,
                ),
            ).lower(),
        );
        emitReached("upstream/src/light_validation.cpp", () =>
            new LightLowerer(context).lowerLightingValidation(
                reachedLightKinds(features),
            ),
        );
        emitReached("upstream/src/light_hierarchy.cpp", () =>
            lowerLightHierarchy(context),
        );
        emitReached(
            "upstream/src/clustered_light.cpp",
            () => lowerClusteredLights(context),
            "upstream/include/bblite/upstream/clustered_light.hpp",
        );
        emitReached(
            "upstream/src/light_cookie.cpp",
            () =>
                lowerLightCookies(
                    context,
                    features.includes("renderer:floating-origin"),
                ),
            "upstream/include/bblite/upstream/light_cookie.hpp",
        );
        this.emitAnimationGroups(features, context, generated);
        this.emitAnimationProperty(features, context, options, generated);
        emitReached("upstream/src/vat.cpp", () =>
            new VatLowerer(context).lower({
                instances: features.includes("mesh:vat-instances"),
                baked: features.includes("animation:gltf-groups"),
                time: features.includes("mesh:vat-time"),
                instanceStorage: features.includes("mesh:vat-instance-storage"),
                prepared: features.includes("mesh:vat-prepared"),
            }),
        );
        emitReached("upstream/src/skeleton.cpp", () =>
            new SkeletonLowerer(context).lower(),
        );
        this.emitLoaderGltf(features, context, generated, options);
        emitReached("upstream/src/babylon_loader.cpp", () =>
            new BabylonLowerer(context).lowerLoaderAdapter(
                options.standardLightLists,
                features.includes("camera:free"),
            ),
        );
        // Every WGSL module this run emits, whichever renderer produced it.
        const composedShaders: ComposedShader[] = (
            options.computePrograms ?? []
        ).map((program) => ({
            output: `upstream/shaders/${program.name}.comp.native.wgsl`,
            data: program.source,
            entryPoint: program.entryPoint,
            family: "compute",
        }));
        if (features.includes("environment:procedural-sky"))
            composedShaders.push({
                output: "upstream/shaders/procedural-sky.comp.native.wgsl",
                data: proceduralSkyGpuSource(context).wgsl,
                entryPoint: "main",
                family: "compute",
            });
        if (
            features.includes("renderer:depth-pyramid") &&
            options.depthPyramidShaders
        ) {
            const provenance = context.provenance(
                "src/frame-graph/depth-pyramid.ts",
                "createDepthPyramid",
            );
            const dp = options.depthPyramidShaders;
            composedShaders.push(
                wholeModuleShader("depth-pyramid-copy", dp.copy, provenance),
                wholeModuleShader(
                    "depth-pyramid-reduce-min",
                    dp.reduceMin,
                    provenance,
                ),
                wholeModuleShader(
                    "depth-pyramid-reduce-max",
                    dp.reduceMax,
                    provenance,
                ),
                wholeModuleShader(
                    "depth-pyramid-reduce-nf-depth",
                    dp.reduceNfDepth,
                    provenance,
                ),
                wholeModuleShader(
                    "depth-pyramid-reduce-nf",
                    dp.reduceNf,
                    provenance,
                ),
            );
        }
        if (
            features.includes("texture:prefilter-cube") &&
            options.prefilterCubeShader
        ) {
            const provenance = context.provenance(
                "src/texture/prefilter-cube-texture.ts",
                "prefilterCubeTexture",
            );
            composedShaders.push(
                {
                    output: "upstream/shaders/prefilter-cube.comp.native.wgsl",
                    data: `// ${provenance}\n${options.prefilterCubeShader.array}`,
                    entryPoint: "prefilterMain",
                    family: "compute",
                },
                {
                    output: "upstream/shaders/prefilter-cube-face.comp.native.wgsl",
                    data: `// ${provenance}\n${options.prefilterCubeShader.face}`,
                    entryPoint: "prefilterMain",
                    family: "compute",
                },
            );
        }
        if (
            features.includes("mesh:thin-instance-gpu-culling") &&
            options.thinInstanceCullShaders
        ) {
            const provenance = context.provenance(
                "src/mesh/thin-instance-gpu-culling.ts",
                "prepareTiCull",
            );
            composedShaders.push(
                {
                    output: "upstream/shaders/thin-instance-cull.comp.native.wgsl",
                    data: `// ${provenance}\n${options.thinInstanceCullShaders.noColor}`,
                    entryPoint: "main",
                    family: "compute",
                },
                {
                    output: "upstream/shaders/thin-instance-cull-color.comp.native.wgsl",
                    data: `// ${provenance}\n${options.thinInstanceCullShaders.color}`,
                    entryPoint: "mainColor",
                    family: "compute",
                },
            );
        }
        if (features.includes("renderer:ssr") && options.ssrShaders) {
            const ssrProv = context.provenance(
                "src/post-process/screen-space-reflection-wgsl.ts",
                "screenSpaceReflectionWGSL",
            );
            const filterProv = context.provenance(
                "src/post-process/screen-space-reflection-wgsl.ts",
                "screenSpaceReflectionFilterWGSL",
            );
            const upsampleProv = context.provenance(
                "src/post-process/screen-space-reflections-reduced-resolution.ts",
                "screenSpaceReflectionUpsampleWGSL",
            );
            const compositeProv = context.provenance(
                "src/post-process/screen-space-reflection-composite.ts",
                "screenSpaceReflectionCompositeWGSL",
            );
            const tentProv = context.provenance(
                "src/texture/tent-mipmaps.ts",
                "TENT_SHADER",
            );
            const s = options.ssrShaders;
            composedShaders.push(
                {
                    output: "upstream/shaders/ssr-trace.frag.native.wgsl",
                    data: `// ${ssrProv}\n${s.trace}`,
                    family: "pinnedModule",
                    entryPoint: "ssrFragment",
                    alsoStages: [
                        { stem: "ssr-trace.vert", entryPoint: "ssrVertex" },
                        {
                            stem: "ssr-resolve.frag",
                            entryPoint: "ssrResolveFragment",
                        },
                    ],
                },
                wholeModuleShader("ssr-filter", s.filter, filterProv),
                wholeModuleShader("ssr-upsample", s.upsample, upsampleProv),
                wholeModuleShader("ssr-composite", s.composite, compositeProv),
                {
                    output: "upstream/shaders/tent-mipmap.frag.native.wgsl",
                    data: `// ${tentProv}\n${s.tentMipmap}`,
                    family: "pinnedModule",
                    entryPoint: "fs",
                    alsoStages: [
                        { stem: "tent-mipmap.vert", entryPoint: "vs" },
                        { stem: "tent-mipmap-pair.frag", entryPoint: "fsPair" },
                    ],
                },
            );
        }
        if (
            features.includes("renderer:volumetric-fog") &&
            options.volumetricFogPrograms
        ) {
            const fogProv = context.provenance(
                "src/volumetric-fog/volumetric-fog-wgsl.ts",
                "fogInjectWgsl",
            );
            const temporalProv = context.provenance(
                "src/volumetric-fog/volumetric-fog-temporal.ts",
                "temporalWgsl",
            );
            const integrateProv = context.provenance(
                "src/volumetric-fog/volumetric-fog-wgsl.ts",
                "fogIntegrateWgsl",
            );
            const compositeProv = context.provenance(
                "src/volumetric-fog/volumetric-fog-wgsl.ts",
                "fogCompositeWgsl",
            );
            const selfShadowProv = context.provenance(
                "src/volumetric-fog/volumetric-fog-self-shadow.ts",
                "marchWgsl",
            );
            for (const program of options.volumetricFogPrograms) {
                const prefix = `volumetric-fog-${program.id}`;
                composedShaders.push(
                    {
                        output: `upstream/shaders/${prefix}-inject.comp.native.wgsl`,
                        data: `// ${fogProv}\n${program.injectWgsl}`,
                        entryPoint: "main",
                        family: "compute",
                    },
                    {
                        output: `upstream/shaders/${prefix}-integrate.comp.native.wgsl`,
                        data: `// ${integrateProv}\n${program.integrateWgsl}`,
                        entryPoint: "main",
                        family: "compute",
                    },
                    wholeModuleShader(
                        `${prefix}-composite`,
                        program.compositeWgsl,
                        compositeProv,
                    ),
                );
                if (program.temporalWgsl) {
                    composedShaders.push({
                        output: `upstream/shaders/${prefix}-temporal.comp.native.wgsl`,
                        data: `// ${temporalProv}\n${program.temporalWgsl}`,
                        entryPoint: "main",
                        family: "compute",
                    });
                }
                if (program.selfShadowWgsl) {
                    composedShaders.push({
                        output: `upstream/shaders/${prefix}-self-shadow.comp.native.wgsl`,
                        data: `// ${selfShadowProv}\n${program.selfShadowWgsl}`,
                        entryPoint: "main",
                        family: "compute",
                    });
                }
                if (program.dustCullWgsl && program.dustDrawWgsl) {
                    const dustProv = context.provenance(
                        "src/volumetric-fog/volumetric-fog-dust.ts",
                        "createVolumetricFogDustTask",
                    );
                    composedShaders.push(
                        {
                            output: `upstream/shaders/${prefix}-dust-cull.comp.native.wgsl`,
                            data: `// ${dustProv}\n${program.dustCullWgsl}`,
                            entryPoint: "cull",
                            family: "compute",
                        },
                        {
                            output: `upstream/shaders/${prefix}-dust-clamp.comp.native.wgsl`,
                            data: `// ${dustProv}\n${program.dustCullWgsl}`,
                            entryPoint: "clampCount",
                            family: "compute",
                        },
                        wholeModuleShader(
                            `${prefix}-dust-draw`,
                            program.dustDrawWgsl,
                            dustProv,
                        ),
                    );
                }
            }
        }
        if (options.lightCookieBlitWgsl) {
            const cookieProv = context.provenance(
                "src/light/light-cookie.ts",
                "enableLightCookie",
            );
            composedShaders.push(
                wholeModuleShader(
                    "light-cookie-blit",
                    options.lightCookieBlitWgsl,
                    cookieProv,
                ),
            );
        }
        if (features.includes("ui:rml")) {
            composedShaders.push(
                {
                    output: "upstream/shaders/ui-filter.vert.native.wgsl",
                    data: blitVertexWgsl(),
                },
                {
                    output: "upstream/shaders/ui-filter.frag.native.wgsl",
                    data: uiFilterFragmentWgsl(),
                },
            );
        }
        // The retained-UI draw module, one file with three entry points: the
        // textured fragment's stem carries it. Every consumer of the UI
        // recorder draws through it -- a scene's documents and a Window's.
        if (
            features.includes("ui:rml") ||
            features.includes("platform:window")
        ) {
            composedShaders.push({
                output: "upstream/shaders/ui-texture.frag.native.wgsl",
                data: uiDrawWgsl(),
                entryPoint: "fs_texture",
                alsoStages: [
                    { stem: "ui-color.frag", entryPoint: "fs_color" },
                    { stem: "ui.vert", entryPoint: "vs" },
                ],
            });
        }
        if (
            features.includes("text:renderable") ||
            features.includes("renderer:text")
        ) {
            const pipelines = options.textPipelines ?? [];
            this.tree.write(
                "upstream/include/bblite/upstream_text_gpu.hpp",
                new TextGpuLowerer(context).header(),
            );
            if (features.includes("text:renderable")) {
                this.tree.write(
                    "upstream/include/bblite/upstream/camera_change_key.hpp",
                    cameraChangeKeyHeader(context),
                );
                this.tree.write(
                    "upstream/include/bblite/upstream_text_renderable.hpp",
                    new TextLowerer(context).renderableHeader(),
                );
            }
            if (features.includes("renderer:text"))
                this.tree.write(
                    "upstream/include/bblite/upstream_text_renderer.hpp",
                    new TextRendererLowerer(context).header(),
                );
            this.tree.write(
                "upstream/include/bblite/upstream_text_pipeline.hpp",
                textPipelineHeader(pipelines),
            );
            for (const [index, pipeline] of pipelines.entries())
                for (const stage of ["vertex", "fragment"] as const) {
                    composedShaders.push({
                        output: `upstream/shaders/${textPipelineStem(index, stage)}.native.wgsl`,
                        data: pipeline.descriptor[stage].module.code,
                        family: "screenSpace",
                        entryPoint: pipeline.descriptor[stage].entryPoint,
                        constants:
                            stage === "vertex"
                                ? pipeline.vertexConstants
                                : pipeline.fragmentConstants,
                    });
                }
        }
        // The camera and scene-node functions every lowered library's
        // records call, once per program.
        if (
            LOWERED_LIBRARY_FEATURES.some((feature) =>
                features.includes(feature),
            )
        )
            this.tree.write(
                `upstream/include/${LIBRARY_PRELUDE_HEADER}`,
                libraryPreludeHeader(context),
            );
        // The splat stream's run-time WGSL: SDL_GPU loads each stage by the
        // stem the module text and entry point name.
        if (features.includes("loader:splat-stream")) {
            if (!options.gpsShaders)
                throw new Error(
                    "A splat stream program's point renderer WGSL is derived before emission (gpsShaderVariants).",
                );
            for (const module of runtimeWgslModules([
                ...pinnedRawShaderImports(context, SPLAT_STREAM_SHADER_MODULES),
                ...options.gpsShaders.map((code) => ({
                    code,
                    source: "gaussian point splatting",
                })),
            ]))
                composedShaders.push({ ...module, family: "pinnedModule" });
            this.tree.write(
                "upstream/include/bblite/upstream_splat_stream.hpp",
                loweredLibraryHeader(context, SPLAT_STREAM_LIBRARY),
            );
            this.tree.write(
                "upstream/include/bblite/upstream/gps_pass_policy.hpp",
                gpsPassPolicy(context),
            );
            // Device instrumentation is a transport adapter; changes to its contract refuse.
            assertGpsPassContracts(context);
        }
        // MeshLoD's run-time WGSL: its GPU selection's module and every
        // text its renderables compose.
        if (features.includes("loader:mesh-lod")) {
            if (!options.meshLoDShaders)
                throw new Error(
                    "A MeshLoD program's composed WGSL is derived before emission (meshLoDShaderVariants).",
                );
            for (const module of runtimeWgslModules([
                ...pinnedRawShaderImports(context, MESH_LOD_SHADER_MODULES),
                ...options.meshLoDShaders.map((code) => ({
                    code,
                    source: "composeMeshLoDWgsl",
                })),
            ]))
                composedShaders.push({ ...module, family: "pinnedModule" });
            this.tree.write(
                "upstream/include/bblite/upstream_mesh_lod.hpp",
                loweredLibraryHeader(context, MESH_LOD_LIBRARY),
            );
        }
        // The pin's audio family over the Web Audio PAL: the functions the
        // program calls, each with what it reaches, in the family's order.
        if (features.includes("audio:pinned-engine"))
            this.tree.write(
                "upstream/include/bblite/upstream_static_sound.hpp",
                staticSoundLibraryHeader(
                    context,
                    audioLibraryRoots(options.audioLibraryRoots),
                ),
            );
        // The transparent bucket's comparator and sort distance, shared by
        // `renderer_plan.cpp` (`sort_transparent_draws`) and
        // `pal_transparent_order.hpp` (billboards / external renderables).
        if (
            reachesTransparentOrderHeader(features) ||
            features.includes("renderer:scene") ||
            this.reaches("upstream/src/renderer_plan.cpp")
        )
            this.tree.write(
                "upstream/include/bblite/upstream/transparent_order.hpp",
                transparentOrderHeader(context),
            );
        // The scene pass transcribes the pin's render-task protocol for
        // external renderables; a pinned change to it refuses generation.
        if (features.includes("renderer:external-renderables"))
            assertExternalRenderableContracts(context);
        // The pin's utility modules, each deployed whole under its stem pair.
        const deployUtility = (module: PinnedUtilityModule): void => {
            const shader = wholeModuleShader(
                module.stem,
                module.wgsl,
                context.provenance(module.modulePath, module.symbolName),
            );
            if (composedShaders.some((entry) => entry.output === shader.output))
                return;
            composedShaders.push(shader);
            generated.push({
                modulePath: module.modulePath,
                symbolName: module.symbolName,
            });
        };
        // The pinned mip generator's blit, deployed once however many
        // drivers reach it: the scene renderer for every scene, and the
        // sprite renderer for an atlas the pinned loader gave a chain.
        const deployMipBlit = (): void => deployUtility(pinnedMipBlitModule());
        if (features.includes("compute:texture-mipmaps")) deployMipBlit();
        this.emitEffectWrapper(context, options, composedShaders, generated, {
            disposal: features.includes("effect:wrapper-disposal"),
            taskBuild: features.includes("frame-graph:task-build"),
            taskDisposal: features.includes("frame-graph:task-disposal"),
            taskMethodSlots: features.includes("frame-graph:task-method-slots"),
            taskScissor: features.includes("effect:task-scissor"),
        });
        this.emitLoaderSplat(
            features,
            context,
            options,
            generated,
            composedShaders,
        );
        this.emitSpriteAtlasHeader(features, context);
        emitReached(
            "upstream/src/sprite_animation.cpp",
            () =>
                new SpriteAnimationLowerer(context).lowerSpriteAnimation(
                    features.includes("sprite:billboard"),
                ),
            "upstream/include/bblite/upstream/sprite_animation.hpp",
        );
        this.emitSprite2d(
            features,
            context,
            options,
            particlePrograms,
            generated,
            deployMipBlit,
            composedShaders,
        );
        const nodeParticles = options.nodeParticles ?? [];
        // Gated on the FEATURE the source table declares this file for, not
        // on "the scene built a set": `particle:node` is reached by the draw
        // and registration calls, so a scene that builds a set and never
        // draws one would otherwise emit a file the table does not declare
        // and refuse generation. No corpus scene does that today.
        this.emitParticleNode(context, nodeParticles, options, generated);
        this.emitSpriteBillboard(
            features,
            context,
            options,
            generated,
            composedShaders,
            particlePrograms,
        );
        this.emitRendererScene(
            features,
            context,
            options,
            nodeGeometryViewList,
            generated,
            transmission,
            composedShaders,
            deployUtility,
            deployMipBlit,
        );
        this.emitRendererGeometryOutput(context, generated, {
            thinBindings: options.gpuInstancing,
            meshRemoval: features.includes("frame-graph:task-mesh-removal"),
            refreshedOverrides:
                features.includes("frame-graph:task-mesh-refresh") &&
                features.includes("frame-graph:task-material-override"),
            taskDisposal: features.includes("frame-graph:task-disposal"),
            meshOpacity: features.includes("mesh:opacity"),
        });
        if (features.includes("renderer:geometry-velocity")) {
            this.writeVariantModule(
                "upstream/include/bblite/upstream/geometry_velocity.hpp",
                new GeometryVelocityLowerer(context).header(
                    standardVelocityPreload(features, options),
                ),
            );
            generated.push(
                {
                    modulePath: GEOMETRY_VELOCITY_MODULE,
                    symbolName: "enableGeometryVelocity",
                },
                {
                    modulePath: PBR_GEOMETRY_VELOCITY_MODULE,
                    symbolName: "createPbrGeometryVelocity",
                },
                {
                    modulePath: GEOMETRY_DEFORMATION_VELOCITY_MODULE,
                    symbolName: "createGeometryDeformationVelocity",
                },
            );
        }
        this.emitRendererPostProcess(
            features,
            options,
            context,
            generated,
            composedShaders,
        );
        this.emitSsao(options, context, generated, composedShaders);
        const factories = new FactoryLowerer(context);
        emitReached("upstream/src/material_standard.cpp", () =>
            factories.lowerStandardMaterialFactory(),
        );
        emitReached("upstream/src/material_pbr.cpp", () =>
            factories.lowerPbrMaterialFactory({
                alphaCutoff: features.includes("material:pbr-alpha-cutoff"),
            }),
        );
        emitReached("upstream/src/local_cubemap.cpp", () =>
            lowerLocalCubemap(context),
        );
        emitReached("upstream/src/texture_file.cpp", () =>
            factories.lowerFileTextureFactory(),
        );
        emitReached("upstream/src/texture_pixels.cpp", () =>
            factories.lowerPixelsTextureFactory({
                writes: features.includes("texture:pixels-writes"),
                volumes: features.includes("texture:pixels-3d"),
            }),
        );
        emitReached("upstream/src/material_shader.cpp", () =>
            factories.lowerShaderMaterialFactory({
                rangeUpdates: features.includes(
                    "material:shader-uniform-ranges",
                ),
                declarationLists: features.includes(
                    "material:shader-declaration-lists",
                ),
                creationLanes: features.includes(
                    "material:shader-uniform-creation-lanes",
                ),
                views: this.reaches("upstream/src/material_views.cpp"),
                slotMaps: features.includes("material:shader-slot-maps"),
            }),
        );
        emitReached("upstream/src/material_shader_external.cpp", () =>
            lowerShaderExternalTextures(context),
        );
        emitReached("upstream/src/material_node.cpp", () =>
            factories.lowerNodeMaterialFactory(),
        );
        {
            const setters = {
                diffuse: features.includes(
                    "material:standard-diffuse-render-texture",
                ),
                emissive: features.includes(
                    "material:standard-emissive-render-texture",
                ),
                pixels: features.includes(
                    "material:standard-diffuse-pixels-texture",
                ),
                solid: features.includes(
                    "material:standard-diffuse-solid-texture",
                ),
                diffuseFile: features.includes(
                    "material:standard-diffuse-file-texture",
                ),
                emissiveFile: features.includes(
                    "material:standard-emissive-file-texture",
                ),
                lightmapFile: features.includes("material:standard-lightmap"),
                bumpFile: features.includes("material:standard-bump"),
                uvTransform: features.includes(
                    "material:standard-uv-transform",
                ),
                plugins: features.includes("material:plugin-index"),
                pluginTextures: features.includes("material:plugin-textures"),
            };
            if (Object.values(setters).some(Boolean)) {
                this.writeSource(
                    "upstream/src/material_texture_setters.cpp",
                    factories.lowerStandardMaterialSetters(setters),
                    generated,
                );
            }
        }
        emitReached(
            "upstream/src/compressed_texture.cpp",
            () =>
                new CompressedTextureLowerer(context).lower(
                    features.includes("texture:ktx2"),
                ),
            "upstream/include/bblite/upstream/compressed_texture.hpp",
        );
        emitReached("upstream/src/material_views.cpp", () =>
            factories.lowerNoColorMaterialViews(
                features.includes("shadow:esm"),
                nodeEsmCasters,
                nodePcfCasters,
                features.includes("material:view-gpu-release"),
                features.includes("material:shader-view"),
                this.reaches("upstream/src/material_shader.cpp"),
            ),
        );
        this.emitMeshFactories(features, factories, generated);
        emitReached("upstream/src/mesh_lines.cpp", () =>
            new LineLowerer(context).lowerLineSystem(),
        );
        // The rigid-body family. Everything emitted is `havok.ts`'s own
        // semantics; the solver behind it is the PAL's, which is the seam
        // the pin itself draws by taking `hknp` as a parameter.
        this.emitPhysicsWorld(features, context, generated);
        if (features.includes("physics:character-controller")) {
            this.tree.write(
                "upstream/include/bblite/upstream/character_controller.hpp",
                characterControllerHeader(
                    context,
                    features.includes("physics:thin-instances"),
                ),
            );
        }
        emitReached("upstream/src/mesh_tube.cpp", () =>
            new TubeLowerer(context).lowerTube(
                features.includes("mesh:extrude"),
            ),
        );
        // The shadow family. The pinned math is a header both backends
        // execute; the factories build the same depth-only render task the
        // pin's own `ensurePcfShadowTaskState` builds.
        this.emitShadows(
            features,
            context,
            nodeEsmCasters,
            nodePcfCasters,
            generated,
        );
        this.emitShadowEsm(
            features,
            options,
            context,
            composedShaders,
            generated,
        );
        emitReached(
            "upstream/src/navigation.cpp",
            () =>
                new NavigationLowerer(context).lowerNavigation(
                    features.includes("navigation:arm-dispatch")
                        ? ["solo", "tileCache"]
                        : features.includes("navigation:tile-cache")
                          ? ["tileCache"]
                          : ["solo"],
                    features.includes("renderer:scene"),
                ),
            "upstream/include/bblite/upstream/navigation.hpp",
        );
        // The wrapper JavaScript that runs over Recast/Detour objects, as
        // the templates the navigation PAL instantiates.
        if (this.reaches("upstream/src/navigation.cpp")) {
            this.tree.write(
                "upstream/include/bblite/upstream/navigation_library.hpp",
                navigationLibraryHeader(
                    features.includes("navigation:tile-cache"),
                ),
            );
        }
        emitReached("upstream/src/gizmo.cpp", () =>
            new GizmoLowerer(context, features).lower(),
        );
        // An interactive asset joins the feature at generation; a scene may
        // also reach it from source (`enableFlowGraphPointerPicking`) with
        // no interactive asset, in which case the bridge finds no receiver.
        // What cannot happen is a parsed asset table without the unit that
        // attaches it.
        if (
            (options.flowGraphs?.length ?? 0) > 0 &&
            !features.includes("flow-graph:interactivity")
        ) {
            refuseGeneration(
                "flow-graph:interactivity",
                "A KHR_interactivity asset was parsed without reaching flow-graph:interactivity.",
            );
        }
        emitReached(
            "upstream/src/flow_graph.cpp",
            () =>
                new FlowGraphLowerer(context, options.flowGraphs ?? []).lower(),
            "upstream/include/bblite/upstream/flow_graph.hpp",
        );
        this.emitPickingGpu(
            features,
            context,
            generated,
            options,
            composedShaders,
        );

        // The pin grows MAX_LIGHTS at run time when an asset carries more
        // punctual light nodes (`gltf-feature-lights-punctual.ts`,
        // `setMaxLights`). The constant is frozen here and the native light
        // writers stop at it, so the excess would render silently unlit —
        // refuse at generation, naming the asset and both counts.
        this.emitAssetLightNodes(options, context);

        // The pin's composed variants join the deployed shader set. They need
        // no specialization: the pinned Tint consumes their own
        // `@group`/`@binding` scheme unchanged for every offline target, and
        // the HLSL register normalization already re-addresses them for
        // SDL_GPU's dense convention.
        // The declarations both composed material families read: one
        // reflection, one row shape, one header with its own guard, so
        // no family's presence decides where another finds them -- the node
        // graphs' receiver rows are the same shape in the graph's own group
        // 1, and read through the same per-row builders.
        this.emitSharedVariantBindings(
            options,
            nodeVariantList,
            context,
            features,
        );
        this.emitPbrVariants(options, context, features);
        for (const variant of options.pinnedVariants ?? []) {
            composedShaders.push({
                output: `upstream/shaders/variant-${variant.vertex.replace(".wgsl", ".native.wgsl")}`,
                data: variant.vertexWgsl,
                family: "variant",
            });
            composedShaders.push({
                output: `upstream/shaders/variant-${variant.fragment.replace(".wgsl", ".native.wgsl")}`,
                data: variant.fragmentWgsl,
                family: "variant",
            });
        }
        // The Standard family's pinned variants, mirroring the PBR flow
        // above. The header carries the composed tables and lowered UBO
        // writers; the appended support block carries the selector and the
        // record-derived halves of its key; and for a scene with no PBR
        // variants the shared scene/lights/mesh mirrors are hoisted in too,
        // since they otherwise ride pbr_variants.hpp.
        this.emitStandardVariants(options, context, features, composedShaders);
        this.emitNodeVariants(
            options,
            context,
            features,
            nodeGeometryViewList,
            composedShaders,
        );
        this.emitComposedShaders(composedShaders);
        emitReached("upstream/src/variant_data.cpp", () => ({
            header: "",
            source:
                this.variantHeaders
                    .map((path) => `#include <${path}>\n`)
                    .join("") + this.variantDefinitions.join("\n"),
            modulePath: "src/cpp-definitions.ts",
            symbolName: "CppDefinitions",
        }));

        // The table in generated-sources.ts decides which sources a feature
        // set reaches, and the manifest and CMake feature list are built
        // from it. Checking the emission against it in both directions is
        // what keeps them from drifting: a source emitted but not declared
        // never reaches the build, and one declared but not emitted fails
        // the configure with a missing file.
        const missing = [...reachedSources].filter(
            (source) => !this.units.has(source),
        );
        const undeclared = [...this.units.keys()].filter(
            (source) => !reachedSources.has(source),
        );
        this.validateDeclaredSources(missing, undeclared);

        this.tree.write(
            "upstream/provenance.json",
            `${JSON.stringify({ package: this.store.pin, generated }, null, 2)}\n`,
        );
        return [...reachedSources].flatMap((source) => this.units.get(source)!);
    }

    private writeVariantModule(
        relativeHeader: string,
        ...parts: (CppModule | string)[]
    ): void {
        this.tree.write(
            relativeHeader,
            parts
                .map((part) => (typeof part === "string" ? part : part.header))
                .join(""),
        );
        this.variantHeaders.push(
            relativeHeader.slice("upstream/include/".length),
        );
        for (const part of parts) {
            if (typeof part !== "string")
                this.variantDefinitions.push(part.definitions);
        }
    }

    private writeSource(
        relativeSource: string,
        lowered: LoweredSource,
        generated: Array<{ modulePath: string; symbolName: string }>,
        relativeHeader?: string,
    ): void {
        const units: string[] = [];
        for (const [path, source] of renderLoweredSourceUnits(
            relativeSource,
            lowered.source,
        )) {
            this.tree.write(path, source);
            if (path.endsWith(".cpp")) units.push(path);
        }
        this.units.set(relativeSource, units);
        if (relativeHeader && lowered.header) {
            this.tree.write(relativeHeader, lowered.header);
        }
        generated.push({
            modulePath: lowered.modulePath,
            symbolName: lowered.symbolName,
        });
    }

    /** Whether the generated-source table reaches one unit. */
    private reaches(relativeSource: string): boolean {
        return this.reachedSources.has(relativeSource);
    }

    /**
     * Lower and write one unit when the generated-source table reaches it.
     * The table is the one statement of which units a feature set reaches;
     * every emitter states only how its unit is lowered.
     */
    private emitReached(
        relativeSource: string,
        lower: () => LoweredSource,
        generated: Array<{ modulePath: string; symbolName: string }>,
        relativeHeader?: string,
    ): void {
        if (this.reaches(relativeSource))
            this.writeSource(
                relativeSource,
                lower(),
                generated,
                relativeHeader,
            );
    }

    private emitRenderCapabilities(
        transmission: boolean,
        features: string[],
        options: UpstreamEmitOptions,
        gpuMorphStorage: boolean,
        composedMaterials: ReturnType<typeof composedMaterialCapabilities>,
        pbrBindingNames: ReadonlySet<string>,
        shadows: ReturnType<typeof shadowCapabilities>,
        nodeGeometryViewList: ReturnType<typeof nodeGeometryVariants>,
    ): void {
        // Every PAL names light kinds (selection, capture), so the table's
        // spelling is emitted for every scene, lit or not.
        this.tree.write(
            "upstream/include/bblite/upstream/light_kinds.hpp",
            lightKindsHeader(),
        );
        this.tree.write(
            "upstream/include/bblite/upstream/render_capabilities.hpp",
            `#pragma once

#define BBLITE_RENDERER_TRANSMISSION ${transmission ? 1 : 0}

// Large-world rendering. This port bakes a mesh's TRS into its vertices,
// which at far-from-origin coordinates quantizes them before anything can
// recover the remainder -- so a floating-origin scene keeps LOCAL vertices,
// as the pin always does, and reaches the vertex stage through an
// eye-relative world matrix instead. The offset is the active camera's
// world translation, subtracted in double before the single float store.
#define BBLITE_FLOATING_ORIGIN ${
                features.includes("renderer:floating-origin") ? 1 : 0
            }

#define BBLITE_GPU_DEFORMATION ${options.gpuDeformation ? 1 : 0}
// The pin's projection is deployed only when a pick can reach a live pose.
#define BBLITE_DEFORM_PICKING ${options.pickingShaders?.deform?.length ? 1 : 0}
#define BBLITE_GPU_MORPH_STORAGE ${gpuMorphStorage ? 1 : 0}
// Storage lifetime is compiled only when a deployed projection reads morphs.
#define BBLITE_DEFORM_PICKING_MORPH ${options.pickingShaders?.deform?.some((variant) => variant.morph) ? 1 : 0}
// A baked mesh picks through its VAT pose where a GPU pick reaches one.
#define BBLITE_VAT_PICKING ${options.pickingShaders?.vat?.length ? 1 : 0}
// A pick reaching a \`discard\` rule draws through the rule's composed modules.
#define BBLITE_PICK_DISCARD ${options.pickingShaders?.discard?.length ? 1 : 0}
#define BBLITE_GPU_INSTANCING ${options.gpuInstancing ? 1 : 0}
#define BBLITE_GPU_INSTANCE_COLORS ${options.gpuInstanceColors ? 1 : 0}
// Baked vertex animation. Reached at bakeVat, which is the pin's own
// dynamic-import trigger for the whole chunk: a scene that never bakes
// compiles neither the bake nor the per-mesh VAT texture behind it.
// The instanced half is separate because only a scene that ALSO thin-
// instances the baked mesh allocates the per-instance params texture.
#define BBLITE_VAT ${features.includes("mesh:vat") ? 1 : 0}
#define BBLITE_VAT_INSTANCES ${features.includes("mesh:vat-instances") ? 1 : 0}
#define BBLITE_MATERIAL_CLEARCOAT ${options.clearcoat ? 1 : 0}
#define BBLITE_MATERIAL_SHEEN ${options.sheen ? 1 : 0}
#define BBLITE_MATERIAL_IRIDESCENCE ${options.iridescence ? 1 : 0}
// The lightmap slot serves composed PBR lmTexture and Standard lT bindings.
#define BBLITE_MATERIAL_LIGHTMAP ${composedMaterials.lightmap ? 1 : 0}
#define BBLITE_MATERIAL_BENT_NORMAL ${composedMaterials.bentNormal ? 1 : 0}
${metallicReflectanceCapabilityDefines(pbrBindingNames)}
#define BBLITE_MATERIAL_SPEC_GLOSS ${options.specularGlossiness ? 1 : 0}
#define BBLITE_MATERIAL_OCCLUSION_UV2 ${options.occlusionUv2 ? 1 : 0}
#define BBLITE_MATERIAL_STANDARD_BUMP ${composedMaterials.standardBump ? 1 : 0}

#define BBLITE_MATERIAL_STANDARD_REFLECTION ${composedMaterials.standardReflection ? 1 : 0}
// The parallax occlusion height slot, and the Standard extension's own block.
#define BBLITE_MATERIAL_PARALLAX_OCCLUSION ${composedMaterials.parallaxOcclusion ? 1 : 0}
#define BBLITE_MATERIAL_STANDARD_PARALLAX ${composedMaterials.standardParallaxParams ? 1 : 0}
// The shadow family: the generator's own resources and the composed
// receiver arms. Reached by the scene's own generator factory, which is
// where upstream keeps its shadow scheduling code out of an ordinary
// bundle too -- but every define is a CONJUNCTION of that reach with a
// composed family, because the receiver fragment is composed per family
// and a scene composing no variant of a family compiles none of its
// shadow code even having reached a generator. The reach alone gates only
// the generator records, through BBLITE_HAS_SHADOWS (feature-macros.ts).
// The ESM generator's own half: four textures and a separable blur. A
// CONJUNCTION for the same reason the define below is -- every site that
// reads it is Standard-family code (the caster's own material view, the
// receiver's group-2 rows), so a scene reaching the filter with no Standard
// variant compiles none of it.
#define BBLITE_SHADOWS_ESM ${shadows.esm ? 1 : 0}
#define BBLITE_STANDARD_SHADOWS ${shadows.standard ? 1 : 0}
// The PBR family's own half of the receiver, gated the same way: both
// families wrap one pinned shadow core, so a scene reaching the filter
// compiles the receiver code for whichever families composed a variant.
#define BBLITE_PBR_SHADOWS ${shadows.pbr ? 1 : 0}
// The node family's half. Not a receiver bind path like the two above: a
// node receiver's three bindings per light continue the GRAPH's own group 1
// and its factor is mixed by the meshU.receivesShadow lane, so what this
// gates is the generator half below and the caster's second module.
#define BBLITE_NODE_SHADOWS ${shadows.node ? 1 : 0}
// The GENERATOR half, which is family-free: the maps, the samplers, the
// receiver UBOs, the caster pass, the standard-Z depth state and their
// release path exist whenever a scene reaches a generator AND some family
// composes a receiver to sample it. Written as the UNION of the family
// defines rather than as a third expression over the same inputs, so the
// containment every #if nesting decision depends on is syntactic rather
// than three derivations happening to agree -- and a family added above
// joins by appearing here.
#define BBLITE_SHADOW_RECEIVERS \
    (BBLITE_STANDARD_SHADOWS || BBLITE_PBR_SHADOWS || BBLITE_NODE_SHADOWS)
// The pin's background renderables, drawn from pinned_backgrounds.hpp's
// arm table: the ground, the DDS, .env and solid skyboxes and the image
// skybox a scene reached.
#define BBLITE_PINNED_BACKGROUNDS ${(options.pinnedBackgrounds?.length ?? 0) > 0 ? 1 : 0}
// The pin's TAA task: a composed post-process composite whose jitter,
// history and scene-UBO blocks frame_graph_post_process.hpp carries.
#define BBLITE_HAS_TAA ${
                options.postProcessComposites.some(
                    (composite) => composite.taa !== undefined,
                )
                    ? 1
                    : 0
            }

// A Gaussian cloud whose packaged container carried spherical harmonics.
// The pin's own fork is on the PARSE result (attachParsedSplat tests
// parsed.sh && parsed.shDegree > 0) and pulls in a second pipeline module
// entirely: the SH one binds N more rgba32uint payload textures the VERTEX
// stage textureLoads, and its UBO carries the eye position the view
// direction is built from. Degree zero is a cloud with none, which is
// every other splat scene -- and then not one byte of this compiles.
#define BBLITE_SPLAT_SH ${options.splatSh?.degree ?? 0}
// The payloads that degree's layout appends at binding 6, from the pin's
// own SH_TEXTURE_COUNT table rather than a ceiling division retyped here.
#define BBLITE_SPLAT_SH_TEXTURES ${options.splatSh?.textureCount ?? 0}

// Presence gates; runtime counts come from the external variant tables.
#define BBLITE_PBR_VARIANTS ${(options.pinnedVariants?.length ?? 0) > 0 ? 1 : 0}
#define BBLITE_LOCAL_CUBEMAP ${features.includes("material:local-cubemap") ? 1 : 0}
// A scene can draw under area lighting: the per-scene area lane of every
// variant key, and the two LTC texture-sampler pairs its composed PBR and
// Standard variants bind from the decoded tables.
#define BBLITE_RECT_AREA_LIGHTS ${reachedRectAreaLightings(features) ? 1 : 0}
// A scene can draw under the textured area lighting: the emission array,
// sampler and slot block, bound from the scene's emission snapshot.
#define BBLITE_RECT_AREA_EMISSION ${reachedRectAreaLightings(features)?.includes("textured") ? 1 : 0}

// The Standard family's composed variants, the same way. Zero until the
// scene composes them, which also skips standard_variants.hpp.
#define BBLITE_STANDARD_VARIANTS ${
                (options.pinnedStandardVariants?.length ?? 0) > 0 ? 1 : 0
            }
#define BBLITE_STANDARD_PLUGIN_TEXTURES ${
                options.standardPluginBindings?.some((list) => list.length > 0)
                    ? 1
                    : 0
            }
// The Standard skeleton hook standard_variants.hpp carries, and the colour
// alpha feature word renderer_plan.hpp carries: each is emitted exactly when
// its define is 1.
#define BBLITE_STANDARD_SKELETON ${
                features.includes("material:standard-skeleton") &&
                (options.pinnedStandardVariants?.length ?? 0) > 0
                    ? 1
                    : 0
            }
#define BBLITE_STANDARD_VERTEX_ALPHA ${
                features.includes("renderer:scene") &&
                features.includes("mesh:vertex-alpha")
                    ? 1
                    : 0
            }

// The node graphs the pin's own emitter compiled for this scene. Zero
// until one is parsed, which also skips node_variants.hpp.
#define BBLITE_NODE_VARIANTS ${(options.nodeVariants?.length ?? 0) > 0 ? 1 : 0}

// The geometry-output views those graphs composed, one per (graph, task).
// A third module of the same graph, emitted from its own
// GeometryTextureOutputBlock terminal, so its vertex inputs, texture pairs
// and uniform block are the geometry emit's own. Zero until a node graph
// meets a geometry-renderer task, which also skips the whole
// node_geometry_variants table inside node_variants.hpp -- so both PALs
// gate their MRT arm on this rather than on the graph count.
#define BBLITE_NODE_GEOMETRY_VARIANTS ${nodeGeometryViewList.length > 0 ? 1 : 0}

// Whether any draw goes through Babylon Lite's own group scheme: group 0
// the per-pass scene and lights blocks, group 1 the per-draw ones. The
// three composed families share that frame state, so the code building it
// is reached by their disjunction rather than by any one of them.
#define BBLITE_PINNED_MATERIALS (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 || BBLITE_NODE_VARIANTS > 0)

// The two material families alone: the thin-instance arm and the geometry
// contract. A node graph binds the frame state above and resolves its
// textures through the same scene-owned pairs, but reaches none of this, so
// the two are separate questions and a reader can tell which one an #if is
// asking.
#define BBLITE_PINNED_MATERIAL_VARIANTS (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0)

// Which families draw into a geometry-output task. All three compose an MRT
// arm, but each does so only where its own variants exist, so the geometry
// pass's shared frame state -- the task's view-projection and the gpUniforms
// block built from it -- is reached by their disjunction.
#define BBLITE_GEOMETRY_TASK_FAMILIES (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 || BBLITE_NODE_GEOMETRY_VARIANTS > 0)
`,
        );
    }

    private emitTextData(
        features: string[],
        context: LoweringContext,
        options: UpstreamEmitOptions,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        if (features.includes("text:data")) {
            this.tree.write(
                "upstream/include/bblite/upstream_text_records.hpp",
                textRecordsHeader(context),
            );
            this.tree.write(
                "upstream/include/bblite/upstream_text.hpp",
                new TextLowerer(context).header(),
            );
            if (features.includes("text:layout")) {
                this.tree.write(
                    "upstream/include/bblite/upstream_text_layout.hpp",
                    new TextLayoutLowerer(context).header(),
                );
                this.tree.write(
                    "upstream/include/bblite/upstream_text_update.hpp",
                    new TextDataUpdateLowerer(context).header(),
                );
                if (features.includes("text:weight"))
                    this.tree.write(
                        "upstream/include/bblite/upstream_text_weight.hpp",
                        new TextWeightLowerer(context).header(),
                    );
            }
            this.writeSource(
                "upstream/src/text_data.cpp",
                {
                    modulePath: "src/text/default-text-data.ts",
                    symbolName: "createDefaultTextData",
                    header: "#pragma once\n#include <bblite/text.hpp>\nnamespace bbl { TextData create_compiled_text_data(std::uint32_t index); }\n",
                    source: compiledTextDataSource(
                        context,
                        options.textData ?? [],
                        features.includes("text:layout"),
                    ),
                },
                generated,
                "upstream/include/bblite/upstream/text_data.hpp",
            );
        }
    }

    private emitCameras(
        features: string[],
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        // One lowerer for the camera units, built on first use.
        let cameraLowerer: CameraLowerer | undefined;
        const cameras = (): CameraLowerer =>
            (cameraLowerer ??= new CameraLowerer(context));
        this.emitReached(
            "upstream/src/camera_math.cpp",
            () =>
                cameras().lowerCameraMath(
                    features.includes("loader:gltf-cameras"),
                    features.includes("renderer:high-precision-matrix"),
                    features.includes("camera:geospatial"),
                ),
            generated,
            "upstream/include/bblite/upstream/camera_math.hpp",
        );
        this.emitReached(
            "upstream/src/camera_arc_rotate.cpp",
            () => cameras().lowerArcRotateOnlyFactory(),
            generated,
        );
        this.emitReached(
            "upstream/src/camera_geospatial.cpp",
            () => new GeospatialCameraLowerer(context).lower(),
            generated,
            "upstream/include/bblite/upstream/camera_geospatial.hpp",
        );
        this.emitReached(
            "upstream/src/camera_controls.cpp",
            () => cameras().lowerControls(),
            generated,
            "upstream/include/bblite/upstream/camera_controls.hpp",
        );
        this.emitReached(
            "upstream/src/camera_free.cpp",
            () => cameras().lowerFreeFactory(),
            generated,
        );
    }

    private emitEnvironment(
        features: string[],
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        // One lowerer for the environment units, built on first use.
        let environmentLowerer: EnvironmentLowerer | undefined;
        const environment = (): EnvironmentLowerer =>
            (environmentLowerer ??= new EnvironmentLowerer(context));
        this.emitReached(
            "upstream/src/env_parse.cpp",
            () => environment().lowerParser(),
            generated,
            "upstream/include/bblite/upstream/env_parse.hpp",
        );
        if (
            this.reaches("upstream/src/environment.cpp") ||
            this.reaches("upstream/src/environment_hdr.cpp")
        ) {
            this.tree.write(
                "upstream/include/bblite/upstream/environment_defaults.hpp",
                environment().lowerDefaultsHeader(),
            );
        }
        // One unit for both entry points into the pinned background
        // builders: they share the world-bounds walk, `computeSceneSize`
        // and the DDS header, so which functions it carries follows the
        // features rather than upstream's own file boundary.
        this.emitReached(
            "upstream/src/environment.cpp",
            () =>
                environment().lowerLoaderAdapter({
                    loadEnvironment: features.includes("environment:env"),
                    ddsBackground: features.includes(
                        "background:dds-environment",
                    ),
                }),
            generated,
        );
        this.emitReached(
            "upstream/src/environment_hdr.cpp",
            () => environment().lowerHdrLoaderAdapter(),
            generated,
        );
        this.emitReached(
            "upstream/src/environment_dds.cpp",
            () => environment().lowerDdsLoaderAdapter(),
            generated,
        );
    }

    private emitLights(
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        this.emitReached(
            "upstream/src/light_matrix.cpp",
            () => new LightLowerer(context).lowerMatrix(),
            generated,
            "upstream/include/bblite/upstream/light_matrix.hpp",
        );
    }

    private emitAnimationGroups(
        features: string[],
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        this.emitReached(
            "upstream/src/animation_group.cpp",
            () =>
                new AnimationLowerer(context).lowerGroupOperations({
                    additive: features.includes("animation:gltf-additive"),
                    groupTime: features.includes("animation:gltf-group-time"),
                    groupSpeed: features.includes("animation:gltf-group-speed"),
                    groupMask: features.includes("animation:gltf-group-mask"),
                }),
            generated,
        );
    }

    private emitAnimationProperty(
        features: string[],
        context: LoweringContext,
        options: UpstreamEmitOptions,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        this.emitReached(
            "upstream/src/animation_property.cpp",
            () =>
                new AnimationLowerer(context).lowerPropertyAnimation({
                    gltfLoaderAvailable: features.includes("loader:gltf"),
                    cameraVersions:
                        features.includes("camera:world-matrix-version") ||
                        options.postProcessComposites.some(
                            (composite) =>
                                composite.intrinsic ===
                                "createTaaPostProcessTask",
                        ),
                    blending: features.includes("animation:property-blending"),
                    weightFades: features.includes("animation:weight-fades"),
                    managedGroups: features.includes(
                        "animation:managed-groups",
                    ),
                }),
            generated,
        );
    }

    private emitLoaderGltf(
        features: string[],
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
        options: UpstreamEmitOptions,
    ): void {
        if (this.reaches("upstream/src/gltf_glb_parser.cpp")) {
            const gltf = new GltfLowerer(context);
            this.writeSource(
                "upstream/src/gltf_glb_parser.cpp",
                gltf.lowerGlbParser(),
                generated,
                "upstream/include/bblite/upstream/gltf_glb_parser.hpp",
            );
        }
        if (this.reaches("upstream/src/gltf_loader.cpp")) {
            const gltf = new GltfLowerer(context);
            this.writeSource(
                "upstream/src/gltf_loader.cpp",
                gltf.lowerLoaderAdapter({
                    sourceTextureReads: features.includes(
                        "material:source-texture-read",
                    ),
                    sourceMeshWalks: options.sourceMeshWalks ?? false,
                    animationBlending: features.includes(
                        "animation:gltf-blending",
                    ),
                    animationAdditive: features.includes(
                        "animation:gltf-additive",
                    ),
                    vat: features.includes("mesh:vat"),
                    deformPicking:
                        (options.pickingShaders?.deform?.length ?? 0) > 0,
                    deformedPosition: features.includes(
                        "mesh:deformed-position",
                    ),
                    pinnedSkeletonPalette:
                        options.pinnedSkeletonPalette ?? false,
                    nodeTransforms: nodeHierarchyFeatures(features).retained,
                    nonTrianglePrimitives: options.nonTrianglePrimitives,
                    gaussianSplats: options.gaussianSplats,
                    compressedImages: options.compressedImages,
                    animationMask: features.includes(
                        "animation:gltf-group-mask",
                    ),
                    nodeVisibility: options.gltfNodeVisibility,
                    interactivity: options.gltfInteractivity ?? false,
                    animationPointer: options.animationPointer,
                    animationPointerMaterials:
                        options.animationPointerMaterials,
                    selectedMaterialVariant: options.selectedMaterialVariant,
                    gltfCameras: features.includes("loader:gltf-cameras"),
                    cpuTangents: features.includes("loader:gltf-cpu-tangents"),
                    cpuGeometry: features.includes("mesh:geometry-access"),
                    boneControl: features.includes("loader:gltf-bone-control"),
                    ...(options.gltfContainerProfiles
                        ? { containerProfiles: options.gltfContainerProfiles }
                        : {}),
                }),
                generated,
            );
            generated.push({
                modulePath: "src/loader-gltf/gltf-sampler-desc.ts",
                symbolName: "gltfTexSamplerDesc",
            });
            generated.push(
                {
                    modulePath: "src/animation/evaluate.ts",
                    symbolName: "normalizeQuat4",
                },
                {
                    modulePath: "src/animation/evaluate.ts",
                    symbolName: "quatSlerp",
                },
                {
                    modulePath: "src/animation/evaluate.ts",
                    symbolName: "evaluateSampler",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-quantization.ts",
                    symbolName: "readComponent",
                },
                {
                    modulePath: "src/loader-gltf/gltf-color-normalize.ts",
                    symbolName: "normalizeColorToVec4",
                },
                {
                    modulePath: "src/loader-gltf/ibl-env-assembly.ts",
                    symbolName: "polynomialToPreScaledHarmonics",
                },
                {
                    modulePath:
                        "src/loader-gltf/gltf-ext-lights-image-based.ts",
                    symbolName: "applyAsset",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-dielectric.ts",
                    symbolName: "applyMaterial",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-iridescence.ts",
                    symbolName: "applyMaterial",
                },
                {
                    modulePath: "src/math/multiply-mat4-into-buffer.ts",
                    symbolName: "multiplyMat4IntoBuffer",
                },
                {
                    modulePath: "src/math/compose-mat4-into-buffer.ts",
                    symbolName: "composeMat4IntoBuffer",
                },
                {
                    modulePath: "src/loader-gltf/gltf-parser.ts",
                    symbolName: "GLTF_ROOT",
                },
                {
                    modulePath:
                        "src/loader-gltf/gltf-ext-lights-image-based.ts",
                    symbolName: "irradianceCoefficientsToPolynomial",
                },
                {
                    modulePath:
                        "src/loader-gltf/gltf-ext-lights-image-based.ts",
                    symbolName: "envYawFromQuaternion",
                },
                {
                    modulePath: "src/loader-gltf/ibl-env-assembly.ts",
                    symbolName: "generateBrdfLut",
                },
                {
                    modulePath:
                        "src/loader-gltf/gltf-feature-lights-punctual.ts",
                    symbolName: "applyAsset",
                },
                {
                    modulePath: "src/light/spot-light.ts",
                    symbolName: "createSpotLight",
                },
                {
                    modulePath: "src/loader-gltf/gltf-parser.ts",
                    symbolName: "computeNodeWorldMatrix",
                },
                {
                    modulePath: "src/loader-gltf/gltf-material.ts",
                    symbolName: "assembleMaterial",
                },
                {
                    modulePath: "src/loader-gltf/gltf-pbr-builder.ts",
                    symbolName:
                        "uploadBaseColorFactorTexture,uploadOrmFactorTexture",
                },
                {
                    modulePath: "src/math/color.ts",
                    symbolName: "linearToSrgbByte",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-uv-transform.ts",
                    symbolName: "wrapTexture",
                },
                {
                    modulePath:
                        "src/material/pbr/fragments/uv-transform-fragment.ts",
                    symbolName: "writeOne",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-clearcoat.ts",
                    symbolName: "applyMaterial",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-sheen.ts",
                    symbolName: "applyMaterial",
                },
                {
                    modulePath: "src/loader-gltf/gltf-ext-emissive-strength.ts",
                    symbolName: "applyMaterial",
                },
            );
        }
        if (this.reaches("upstream/src/gltf_runtime_loader.cpp")) {
            this.writeSource(
                "upstream/src/gltf_runtime_loader.cpp",
                lowerGltfRuntimeLoader(context),
                generated,
            );
        }
        if (this.reaches("upstream/src/export_gltf.cpp")) {
            this.writeSource(
                "upstream/src/export_gltf.cpp",
                lowerExportGltf(context),
                generated,
            );
        }
    }

    private emitEffectWrapper(
        context: LoweringContext,
        options: UpstreamEmitOptions,
        composedShaders: ComposedShader[],
        generated: { modulePath: string; symbolName: string }[],
        factory: EffectFactoryOptions,
    ): void {
        if (this.reaches("upstream/src/effect_renderer.cpp")) {
            // One module per descriptor, both entry points in it: the pin
            // builds one shader module and names a stage in each half of
            // the pipeline descriptor. The text deploys ONCE, under the
            // fragment stem the Dawn renderer loads the module by, and
            // declares the vertex stem beside it -- the shader compiler
            // still runs once per stem, so SDL_GPU keeps both compiled
            // stems, each with its own register compaction and `.slots`
            // sidecar.
            const effects = new EffectLowerer(context);
            const uniformEffects = options.effects.some(
                (effect) => effect.family === "uniform-effect",
            )
                ? new UniformEffectLowerer(context)
                : undefined;
            const provenances = new Set<string>();
            for (const [index, effect] of options.effects.entries()) {
                const lowerer =
                    effect.family === "uniform-effect"
                        ? uniformEffects!
                        : effects;
                const provenance = lowerer.provenance();
                provenances.add(provenance);
                const wgsl = lowerer.composeModule(effect.fragment);
                const stems = effectStageStems(index);
                composedShaders.push({
                    output: `upstream/shaders/${stems.fragmentStem}.native.wgsl`,
                    data: `// ${provenance}
${wgsl}`,
                    family: "effect",
                    alsoStages: [
                        {
                            stem: stems.vertexStem,
                            entryPoint: SHADER_FAMILIES.effect.vertex,
                        },
                    ],
                });
            }
            const provenance = [...provenances].join(" ");
            this.writeVariantModule(
                "upstream/include/bblite/upstream/effect_variants.hpp",
                pinnedEffectVariantsHeader(provenance, options.effects),
            );
            this.writeSource(
                "upstream/src/effect_renderer.cpp",
                effects.lowerFactory(factory),
                generated,
            );
        }
    }

    private emitLoaderSplat(
        features: string[],
        context: LoweringContext,
        options: UpstreamEmitOptions,
        generated: { modulePath: string; symbolName: string }[],
        composedShaders: ComposedShader[],
    ): void {
        if (this.reaches("upstream/src/splat_loader.cpp")) {
            const splats = new SplatLowerer(
                context,
                options.splatSh?.degree ?? 0,
            );
            const bakesTransform = features.includes("loader:splat-bake");
            this.writeSource(
                "upstream/src/splat_geometry.cpp",
                splats.lowerGeometry(),
                generated,
                "upstream/include/bblite/upstream/splat_geometry.hpp",
            );
            this.writeSource(
                "upstream/src/splat_sort.cpp",
                splats.lowerSort(),
                generated,
                "upstream/include/bblite/upstream/splat_sort.hpp",
            );
            this.writeSource(
                "upstream/src/splat_loader.cpp",
                splats.lowerLoader({
                    retainRows:
                        bakesTransform ||
                        features.includes("loader:splat-data"),
                    // The container entry points emit only where the scene
                    // reached them, on the same feature each call site does
                    // -- the definition and the call it satisfies cannot
                    // disagree. So membership here IS reachedness. Each
                    // rotation comes from that container's packaging run, and
                    // a reached call without one refuses in the lowering.
                    containers: new Map(
                        [...SPLAT_CONTAINERS.values()]
                            .filter((container) =>
                                features.includes(container.feature),
                            )
                            .map((container) => [
                                container.kind,
                                options.splatContainerRotations?.get(
                                    container.kind,
                                ),
                            ]),
                    ),
                }),
                generated,
            );
            this.emitReached(
                "upstream/src/splat_harmonics.cpp",
                () => splats.lowerHarmonics(),
                generated,
                "upstream/include/bblite/upstream/splat_harmonics.hpp",
            );
            this.emitReached(
                "upstream/src/splat_bake.cpp",
                () => splats.lowerBake(),
                generated,
                "upstream/include/bblite/upstream/splat_bake.hpp",
            );
            // The pin's own module, deployed whole. The stock provenance
            // names the pipeline that ships the WGSL, not a composer --
            // nothing there composes; the SH arm names the builder that
            // WROTE the module, because for a cloud carrying harmonics there
            // is no literal to ship.
            const splatShaderModulePath = options.splatSh
                ? "src/mesh/GaussianSplatting/gaussian-splatting-pipeline-sh.ts"
                : "src/mesh/GaussianSplatting/gaussian-splatting-pipeline.ts";
            const splatShaderSymbol = options.splatSh
                ? "buildShShaderSource"
                : "WGSL";
            const provenance = context.provenance(
                splatShaderModulePath,
                splatShaderSymbol,
            );
            composedShaders.push(
                wholeModuleShader(
                    "splat",
                    options.splatSh
                        ? pinnedSplatShShader(options.splatSh)
                        : pinnedSplatShader(options.splatShaderModule),
                    provenance,
                ),
            );
            generated.push({
                modulePath: splatShaderModulePath,
                symbolName: splatShaderSymbol,
            });
        }
    }

    private emitSpriteAtlasHeader(
        features: string[],
        context: LoweringContext,
    ): void {
        if (
            !features.includes("sprite:2d") &&
            reachesSharedSpriteAtlasHeader(features)
        ) {
            // The shared atlas header without the 2D layer's own
            // translation unit: a scene reaching billboards or node
            // particles resolves a frame through it and compiles no sprite
            // layer. `sprite:2d` writes the pair through `writeSource`
            // below, so this arm covers only the header-alone case.
            this.tree.write(
                "upstream/include/bblite/upstream/sprite_layer.hpp",
                new SpriteLowerer(context).lowerCore().header,
            );
        }
    }

    private emitSprite2d(
        features: string[],
        context: LoweringContext,
        options: UpstreamEmitOptions,
        particlePrograms: {
            billboardParticle: boolean;
            billboardMultiply: boolean;
            plainSprite: boolean;
            sprite2dMultiply: boolean;
        },
        generated: { modulePath: string; symbolName: string }[],
        deployMipBlit: () => void,
        composedShaders: ComposedShader[],
    ): void {
        if (this.reaches("upstream/src/sprite_2d.cpp")) {
            const sprites = new SpriteLowerer(context);
            // A pure-2D particle bridge in an exact Multiply mode draws
            // the pin's OWN custom fragment, so it enters the same composer
            // the scene's own descriptor would. The composer takes one
            // custom program index 1, so a scene that also builds its own
            // descriptors still refuses here: the node-particle bridge does
            // not travel through the scene compiler that assigns their ids.
            const sceneCustoms = options.spriteCustomShaders.filter(
                (entry) => entry.family === "sprite",
            );
            if (particlePrograms.sprite2dMultiply && sceneCustoms.length > 0) {
                refuseGeneration(
                    "sprite:custom-shader",
                    "A scene-code Sprite2D custom shader and an exact " +
                        "node-particle Multiply bridge both compose the " +
                        "custom sprite program index.",
                    options.featureSites,
                );
            }
            const customs = particlePrograms.sprite2dMultiply
                ? [
                      {
                          family: "sprite" as const,
                          fragment: new NodeParticleLowerer(
                              context,
                          ).sprite2dMultiplyFragment(),
                          extraTextures: [],
                      },
                  ]
                : sceneCustoms;
            this.writeSource(
                "upstream/src/sprite_2d.cpp",
                sprites.lowerCore(features.includes("sprite:2d-y-sort")),
                generated,
                "upstream/include/bblite/upstream/sprite_layer.hpp",
            );
            generated.push(...spriteCoreAdditionalProvenance);
            if (features.includes("renderer:sprite")) {
                // Dawn's sprite layers fill the mip chain of an atlas the
                // pinned loader gave one -- a node-particle texture block's
                // -- with the same pinned blit the scene renderer deploys.
                // A pure-2D scene has no renderer block to deploy it, so it
                // deploys here; the renderer block below skips a second copy.
                deployMipBlit();
                // Each program is the module the pin composes for a layer's
                // permutation, deployed whole: both of its stages compile
                // from it, so a custom program carries its own vertex stage
                // and every stage of a pipeline shares one module's groups.
                const provenance = context.provenance(
                    "src/sprite/sprite-pipeline.ts",
                    "makeSpriteWgsl",
                );
                const customProvenance = context.provenance(
                    "src/sprite/sprite-custom-shader.ts",
                    "makeCustomSpriteWgsl",
                );
                const permutations = spritePermutations({
                    pure:
                        options.pureSpriteVertex !== false ||
                        particlePrograms.plainSprite ||
                        particlePrograms.sprite2dMultiply,
                    depthHosted: features.includes("sprite:2d-depth-host"),
                    uvScroll: features.includes("sprite:uv-scroll"),
                });
                for (const permutation of permutations) {
                    const reached = {
                        hasDepth: permutation.depthHosted,
                        uvScroll: permutation.uvScroll,
                    };
                    // The stock program, only where a plain layer draws
                    // with it: a scene whose every layer opts into a custom
                    // shader compiles none.
                    if (
                        options.plainSpriteLayer ||
                        particlePrograms.plainSprite
                    ) {
                        composedShaders.push(
                            wholeModuleShader(
                                spriteProgramStem(0, permutation),
                                sprites.module(reached),
                                provenance,
                            ),
                        );
                    }
                    // The pin composes one module per descriptor, from the
                    // same prologue with the caller's body spliced in, so a
                    // custom program is a module of its own per permutation.
                    for (const [customIndex, custom] of customs.entries()) {
                        composedShaders.push(
                            wholeModuleShader(
                                spriteProgramStem(customIndex + 1, permutation),
                                sprites.module(reached, custom),
                                customProvenance,
                            ),
                        );
                    }
                }
                if (customs.length > 0) {
                    generated.push({
                        modulePath: "src/sprite/sprite-custom-shader.ts",
                        symbolName: "makeCustomSpriteWgsl",
                    });
                }
                generated.push({
                    modulePath: "src/sprite/sprite-pipeline.ts",
                    symbolName: "makeSpriteWgsl,buildSpriteLayerUbo",
                });
            }
        }
    }

    private emitParticleNode(
        context: LoweringContext,
        nodeParticles: readonly NodeParticleSystemEmit[],
        options: UpstreamEmitOptions,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        if (this.reaches("upstream/src/node_particles.cpp")) {
            // The frozen bake and the two pinned functions that turn it into
            // the billboard family's own calls.
            this.writeSource(
                "upstream/src/node_particles.cpp",
                new NodeParticleLowerer(context).lower(
                    nodeParticles,
                    options.nodeParticleSprite2d ?? [],
                    options.nodeParticleRegistrations ?? [],
                    refusalReachedFrom(options.featureSites, "particle:node"),
                ),
                generated,
                "upstream/include/bblite/upstream/node_particles.hpp",
            );
        }
    }

    private emitSpriteBillboard(
        features: string[],
        context: LoweringContext,
        options: UpstreamEmitOptions,
        generated: { modulePath: string; symbolName: string }[],
        composedShaders: ComposedShader[],
        particlePrograms: {
            billboardParticle: boolean;
            billboardMultiply: boolean;
            plainSprite: boolean;
            sprite2dMultiply: boolean;
        },
    ): void {
        if (this.reaches("upstream/src/billboard_system.cpp")) {
            const billboards = new BillboardLowerer(context);
            const customBillboard = options.spriteCustomShaders.find(
                (entry) => entry.family === "billboard",
            );
            // A billboard program binds the pin's per-pass scene block, so
            // a scene whose composed families emit no header to carry the
            // shared per-pass mirrors has them hoisted here, as a
            // Standard-only scene hoists them into its own header.
            const core = billboards.lowerCore();
            const hoistsSharedMirrors =
                (options.pinnedVariants ?? []).length === 0 &&
                (options.pinnedStandardVariants ?? []).length === 0 &&
                (options.nodeVariants ?? []).length === 0;
            this.writeSource(
                "upstream/src/billboard_system.cpp",
                hoistsSharedMirrors
                    ? {
                          ...core,
                          header: `${core.header}${sharedPinnedMirrors(context, features)}`,
                      }
                    : core,
                generated,
                "upstream/include/bblite/upstream/billboard_system.hpp",
            );
            // Each program is the module the pin composes for a system,
            // deployed whole: the pin's scene group at 0, the system's own
            // at 1. `billboard_draw_plan` (pal_gpu_sprites.hpp) names the
            // same stems from a system's record.
            const sceneWgsl = new RendererLowerer(
                context,
            ).compiledSceneUniformsWgsl();
            const pushBillboardProgram = (
                stem: string,
                wgsl: string,
                module: { modulePath: string; symbolName: string },
            ): void => {
                assertBillboardSceneBlock(stem, wgsl, sceneWgsl);
                composedShaders.push(
                    wholeModuleShader(
                        stem,
                        wgsl,
                        context.provenance(
                            module.modulePath,
                            module.symbolName,
                        ),
                    ),
                );
                if (
                    !generated.some(
                        (entry) => entry.symbolName === module.symbolName,
                    )
                )
                    generated.push(module);
            };
            const stock = {
                modulePath: "src/sprite/billboard-pipeline.ts",
                symbolName: "makeBillboardWgsl",
            };
            const axisLocked = features.includes(
                "sprite:billboard-axis-locked",
            );
            const cutout = features.includes("sprite:billboard-cutout");
            // The stock facing program, only where a plain billboard system draws
            // with it; the axis-locked and cutout arms where scene code reached
            // them. A cutout system with alpha-to-coverage draws the
            // transparent arm, which the pin's composer also emits for it.
            if (options.plainBillboardSystem) {
                pushBillboardProgram(
                    "billboard",
                    billboards.module("facing", "transparent"),
                    stock,
                );
            }
            if (axisLocked) {
                pushBillboardProgram(
                    "billboard_axis_locked",
                    billboards.module("axis-locked", "transparent"),
                    stock,
                );
            }
            if (cutout) {
                pushBillboardProgram(
                    "billboard_cutout",
                    billboards.module("facing", "cutout"),
                    stock,
                );
            }
            if (axisLocked && cutout) {
                pushBillboardProgram(
                    "billboard_axis_locked_cutout",
                    billboards.module("axis-locked", "cutout"),
                    stock,
                );
            }
            // The pin's custom composer takes the system's orientation, so
            // each reached orientation has its own custom module.
            if (customBillboard) {
                const custom = {
                    modulePath: "src/sprite/billboard-custom-shader.ts",
                    symbolName: "makeCustomBillboardWgsl",
                };
                pushBillboardProgram(
                    "billboard_custom",
                    billboards.module("facing", "transparent", customBillboard),
                    custom,
                );
                if (axisLocked) {
                    pushBillboardProgram(
                        "billboard_custom_axis_locked",
                        billboards.module(
                            "axis-locked",
                            "transparent",
                            customBillboard,
                        ),
                        custom,
                    );
                }
            }
            // Particle billboard shaders from `particle-shader.ts#makeParticleWgsl`:
            // ordinary particle blends and mode 4's second (Add) pass draw
            // `billboard_particle` (`multiply = false`); Multiply and mode 4's
            // primary pass draw `billboard_particle_multiply` (`multiply = true`).
            const particleShader = {
                modulePath: "src/particle/particle-shader.ts",
                symbolName: "makeParticleWgsl",
            };
            if (particlePrograms.billboardParticle) {
                pushBillboardProgram(
                    "billboard_particle",
                    billboards.particleFacingModule(false),
                    particleShader,
                );
            }
            if (particlePrograms.billboardMultiply) {
                pushBillboardProgram(
                    "billboard_particle_multiply",
                    billboards.particleFacingModule(true),
                    particleShader,
                );
            }
            generated.push({
                modulePath: "src/sprite/billboard-pipeline.ts",
                symbolName: "makeBillboardBasisWgsl,buildBillboardSystemUbo",
            });
        }
    }

    private emitRendererScene(
        features: string[],
        context: LoweringContext,
        options: UpstreamEmitOptions,
        nodeGeometryViewList: ReturnType<typeof nodeGeometryVariants>,
        generated: { modulePath: string; symbolName: string }[],
        transmission: boolean,
        composedShaders: ComposedShader[],
        deployUtility: (module: PinnedUtilityModule) => void,
        deployMipBlit: () => void,
    ): void {
        if (features.includes("renderer:scene")) {
            const renderer = new RendererLowerer(context);
            // Only the GPU cull runs an instance stage: without it no staged
            // variant is tabled or compiled.
            const thinInstanceGpuCulling = features.includes(
                "mesh:thin-instance-gpu-culling",
            );
            this.writeSource(
                "upstream/src/renderer_plan.cpp",
                renderer.lowerRenderPlan({
                    standardVertexAlpha: features.includes("mesh:vertex-alpha"),
                    meshOpacity: features.includes("mesh:opacity"),
                    standardVertexColors: features.includes(
                        "material:standard-vertex-colors",
                    ),
                    ...(options.meshProfiles
                        ? { meshProfiles: options.meshProfiles }
                        : {}),
                    floatingOrigin: features.includes(
                        "renderer:floating-origin",
                    ),
                    fog: features.includes("renderer:fog"),
                    picking: features.includes("picking:gpu"),
                    environmentRotation: options.imageBasedLighting,
                    gpuInstancing: options.gpuInstancing,
                    punctualLights: options.punctualLights,
                    nodeVisibility: options.nodeVisibility,
                    mirroredMeshes: features.includes("mesh:mirrored"),
                    worldMatrixProviders: features.includes(
                        "mesh:world-matrix-provider",
                    ),
                    lightParents: features.includes("light:hierarchy"),
                    transformNodes: features.includes("mesh:transform-node"),
                    // Whether a geometry task's draw list admits the node
                    // family. Keyed on the composed views rather than on
                    // the graph count: a scene with node materials and no
                    // geometry task composes none, and a draw list carrying
                    // a node draw a task has no module for is a refusal
                    // both backends would have to make at the encode.
                    nodeGeometryViews: nodeGeometryViewList.length > 0,
                    orthographicCamera: features.includes(
                        "camera:orthographic",
                    ),
                    publicCameraMatrices: features.includes(
                        "camera:view-projection",
                    ),
                    shaderPrograms: options.shaderPrograms,
                    shaderDeclarationLists: features.includes(
                        "material:shader-declaration-lists",
                    ),
                    thinInstanceGpuCulling,
                }),
                generated,
                "upstream/include/bblite/upstream/renderer_plan.hpp",
            );
            const shaders = renderer.lowerShaders({
                transmission: transmission,
                fog: features.includes("renderer:fog"),
                shaderPrograms: options.shaderPrograms,
                idDiagnostics: options.idDiagnostics,
                geometryOutputTasks: options.geometryOutputTasks,
                frameGraph: features.includes("renderer:geometry-output"),
                gpuDeformation: options.gpuDeformation,
                morphStorage: options.morphStorage,
                gpuInstancing: options.gpuInstancing,
                thinInstanceGpuCulling,
            });
            // Every module `lowerShaders` returns is one this repository
            // authors or specializes -- the PBR vertex stage, the grid, the
            // blit -- so they take the default family. The pin's own
            // composed variants are pushed from their own sites below.
            composedShaders.push(...shaders);
            this.emitPinnedBackgrounds(options, context, composedShaders);
            // The pin's utility passes, deployed like every other pinned
            // shader instead of living as C++ strings invisible to shader
            // provenance: the mip-generator blit for every renderer scene
            // (the Dawn mip generator; SDL_GPU's API owns mip generation),
            // and the transmission grab and trailing image processing, in
            // both of the pin's arms, wherever transmission compiles.
            deployMipBlit();
            // Only a render target of these resources has a sampled depth.
            if (this.reaches("upstream/src/frame_graph_resources.cpp"))
                composedShaders.push(
                    wholeModuleShader(
                        "depth-copy",
                        depthCopyWgsl(),
                        "The PAL's copy of a sampled depth attachment.",
                    ),
                );
            if (transmission) {
                for (const module of pinnedTransmissionModules())
                    deployUtility(module);
            } else if (features.includes("renderer:volumetric-fog")) {
                for (const module of pinnedImageProcessingModules())
                    deployUtility(module);
            }
            if (features.includes("frame-graph:render-task-transmission"))
                for (const module of pinnedTaskTransmissionModules())
                    deployUtility(module);
            if (features.includes("frame-graph:multisampled-task-transmission"))
                for (const module of pinnedMultisampledTaskTransmissionModules())
                    deployUtility(module);
            if (features.includes("frame-graph:depth-resolve"))
                deployUtility(pinnedDepthResolveModule());
            if (options.shaderPrograms.length > 0) {
                this.tree.write(
                    "upstream/shaders/shader-material-reflection.json",
                    `${JSON.stringify(
                        renderer.shaderMaterialReflections(
                            options.shaderPrograms,
                        ),
                        null,
                        2,
                    )}\n`,
                );
            }
            this.tree.write(
                "upstream/renderer-fidelity.json",
                `${JSON.stringify(renderer.fidelityManifest(), null, 2)}\n`,
            );
            generated.push(
                {
                    modulePath: "src/material/pbr/pbr-template.ts",
                    symbolName: "createPbrTemplate",
                },
                {
                    modulePath: "src/material/pbr/pbr-template-ext.ts",
                    symbolName: "baseColorMod",
                },
                {
                    modulePath: "src/material/pbr/fragments/ibl-fragment.ts",
                    symbolName: "makeIblCalculation",
                },
                {
                    modulePath: "src/frame-graph/scene-uniforms-pack.ts",
                    symbolName: "_packSceneUniforms",
                },
                {
                    modulePath: backgroundFactories.ground.modulePath,
                    symbolName: backgroundFactories.ground.factory,
                },
                {
                    modulePath: backgroundFactories.ddsSkybox.modulePath,
                    symbolName: backgroundFactories.ddsSkybox.factory,
                },
                {
                    modulePath: "src/loader-env/rgbd-decode.ts",
                    symbolName: "uploadCubemapRGBD",
                },
            );
            if (features.includes("environment:hdr")) {
                generated.push(
                    {
                        modulePath: "src/loader-hdr/hdr-parser.ts",
                        symbolName: "parseRGBE,computeSHFromEquirect",
                    },
                    {
                        modulePath: "src/loader-hdr/hdr-ibl-pipeline.ts",
                        symbolName: "equirectToCubemapGPU,prefilterHdrCubemap",
                    },
                    {
                        modulePath: backgroundFactories.hdrSkybox.modulePath,
                        symbolName: backgroundFactories.hdrSkybox.factory,
                    },
                );
            }
        } else if (this.reaches("upstream/src/renderer_plan.cpp")) {
            // Public camera caches can be reached before a scene renderer.
            // Emit their source without pulling renderer shaders or PAL.
            this.writeSource(
                "upstream/src/renderer_plan.cpp",
                new RendererLowerer(context).lowerRenderPlan({
                    publicCameraMatrices: features.includes(
                        "camera:view-projection",
                    ),
                    orthographicCamera: features.includes(
                        "camera:orthographic",
                    ),
                    shaderDeclarationLists: features.includes(
                        "material:shader-declaration-lists",
                    ),
                }),
                generated,
                "upstream/include/bblite/upstream/renderer_plan.hpp",
            );
        }
    }

    private emitRendererGeometryOutput(
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
        taskRecords: TaskRecordOptions,
    ): void {
        if (this.reaches("upstream/src/frame_graph_geometry.cpp")) {
            this.writeSource(
                "upstream/src/frame_graph_geometry.cpp",
                new GeometryOutputLowerer(context).lowerTaskRecords(
                    taskRecords,
                ),
                generated,
                "upstream/include/bblite/upstream/frame_graph_geometry.hpp",
            );
            generated.push(
                {
                    modulePath:
                        "src/material/pbr/pbr-geometry-output-shader.ts",
                    symbolName: "attachmentExpr",
                },
                {
                    modulePath: "src/frame-graph/copy-to-texture-task.ts",
                    symbolName: "createCopyToTextureTask",
                },
            );
        }
    }

    /**
     * The SSAO tasks: their frame function, their plan table and each
     * program's module, deployed under its stem with the constants the pin
     * built its pipeline with.
     */
    private emitSsao(
        options: UpstreamEmitOptions,
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
        composedShaders: ComposedShader[],
    ): void {
        if (!this.reaches("upstream/src/frame_graph_ssao.cpp")) return;
        const tasks = options.ssaoTasks ?? [];
        if (tasks.length === 0) {
            refuseGeneration(
                "renderer:ssao",
                "renderer:ssao was reached without a composed createSsaoTask.",
            );
        }
        const lowerer = new SsaoLowerer(context, tasks);
        this.writeSource(
            "upstream/src/frame_graph_ssao.cpp",
            lowerer.lowerTaskRecords(),
            generated,
            "upstream/include/bblite/upstream/frame_graph_ssao.hpp",
        );
        this.writeVariantModule(
            "upstream/include/bblite/upstream/ssao_plan.hpp",
            lowerer.planHeader(),
        );
        composedShaders.push(...lowerer.shaderModules());
    }

    private emitRendererPostProcess(
        features: string[],
        options: UpstreamEmitOptions,
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
        composedShaders: ComposedShader[],
    ): void {
        if (this.reaches("upstream/src/frame_graph_post_process.cpp")) {
            // One stage table over every kind of pass: the plain effects in
            // reach order, then each composite's own chain, then each
            // screen-space task's history copy and composite. A pass is a
            // pass once composed, so the deployed modules and the layout
            // table do not distinguish where it came from.
            const postProcessStages: ComposedPostProcess[] = [
                ...options.postProcessShaders,
                ...options.postProcessComposites.flatMap((composite) =>
                    composite.passes.map((pass) => ({
                        wgsl: pass.wgsl,
                        uniformByteLength: pass.uniformByteLength,
                        uniformBinding: pass.uniformBinding,
                    })),
                ),
            ];
            // The screen-space effects' dedicated stages, deduplicated by
            // text and entry points like every other module: two
            // contact-shadow tasks share one producer, ambient occlusion's
            // two blur passes share one stage, and the scalar effects share
            // the temporal owner's scalar resolve.
            const screenSpaceStages: ScreenSpaceStageRow[] = [];
            const screenSpaceStage = (
                stage: ComposedScreenSpaceStage,
            ): number => {
                const found = screenSpaceStages.findIndex(
                    (candidate) =>
                        candidate.wgsl === stage.wgsl &&
                        candidate.vertexEntry === stage.vertexEntry &&
                        candidate.fragmentEntry === stage.fragmentEntry &&
                        candidate.targetFormat === stage.targetFormat,
                );
                if (found >= 0) return found;
                screenSpaceStages.push({
                    wgsl: stage.wgsl,
                    stem: `screenspace-${screenSpaceStages.length}`,
                    vertexEntry: stage.vertexEntry,
                    fragmentEntry: stage.fragmentEntry,
                    uniformBytes: stage.uniformBytes,
                    targetFormat: stage.targetFormat,
                    bindings: stage.bindings,
                });
                return screenSpaceStages.length - 1;
            };
            // Each task's frame plan: its dedicated passes over those rows.
            const screenSpacePlans: ScreenSpacePlanRow[] = [];
            const screenSpaceInputs: ScreenSpaceLoweringInput[] = [];
            for (const task of options.screenSpaceTasks ?? []) {
                const historyCopyShader = postProcessStages.length;
                postProcessStages.push(task.composed.historyCopy);
                let compositeShader: number | undefined;
                if (task.composed.composite) {
                    compositeShader = postProcessStages.length;
                    postProcessStages.push(task.composed.composite);
                }
                screenSpacePlans.push({
                    passes: task.composed.passes.map((pass) => ({
                        stage: screenSpaceStage(pass.stage),
                        target: pass.target,
                        textures: pass.textures,
                    })),
                    intermediateCount: task.composed.intermediates.length,
                });
                screenSpaceInputs.push({
                    manifest: task.manifest,
                    composed: task.composed,
                    plan: screenSpacePlans.length - 1,
                    historyCopyShader,
                    compositeShader,
                });
            }
            const screenSpace =
                screenSpaceInputs.length > 0
                    ? new ScreenSpaceLowerer(context, screenSpaceInputs)
                    : undefined;
            this.writeSource(
                "upstream/src/frame_graph_post_process.cpp",
                new PostProcessLowerer(
                    context,
                    options.postProcessTasks,
                    options.postProcessComposites,
                    options.featureSites,
                    screenSpace?.compositeWriters(),
                ).lowerTaskRecords(),
                generated,
                "upstream/include/bblite/upstream/frame_graph_post_process.hpp",
            );
            if (screenSpace) {
                if (!features.includes("renderer:screen-space")) {
                    refuseGeneration(
                        "renderer:screen-space",
                        "A screen-space task was composed without reaching " +
                            "renderer:screen-space.",
                    );
                }
                this.writeSource(
                    "upstream/src/frame_graph_screen_space.cpp",
                    screenSpace.lowerTaskRecords(),
                    generated,
                    "upstream/include/bblite/upstream/frame_graph_screen_space.hpp",
                );
                const screenSpaceProvenance = context.provenance(
                    "src/post-process/screen-space-temporal.ts",
                    "createScreenSpaceTemporalOwner",
                );
                for (const stage of screenSpaceStages) {
                    composedShaders.push({
                        output: `upstream/shaders/${stage.stem}.frag.native.wgsl`,
                        data: `// ${screenSpaceProvenance}
${stage.wgsl}`,
                        family: "screenSpace",
                        entryPoint: stage.fragmentEntry,
                        alsoStages: [
                            {
                                stem: `${stage.stem}.vert`,
                                entryPoint: stage.vertexEntry,
                            },
                        ],
                    });
                }
                this.writeVariantModule(
                    "upstream/include/bblite/upstream/screen_space_shaders.hpp",
                    screenSpaceShadersHeader(
                        screenSpaceProvenance,
                        screenSpaceStages,
                        screenSpacePlans,
                    ),
                );
            }
            // Both stages of a pass live in one composed module: the pin
            // builds one shader module and names a stage in each half of
            // the pipeline descriptor. The text deploys ONCE, under the
            // fragment stem the Dawn backend loads, and declares the
            // vertex stem beside it — Tint still takes one entry point
            // per compile, so the shader compiler runs twice over this
            // one file and SDL_GPU keeps both compiled stems, each with
            // its own register compaction and `.slots` sidecar. The text
            // is the pin's own, in the pin's own groups, which is why the
            // register remap treats it exactly like a composed variant.
            //
            // A module is identified by that text rather than by the pass
            // that reached it: two blur passes differing only in
            // `direction` -- a uniform, not a define -- compose the same
            // text, and deploying it twice would compile it twice and
            // build a second pipeline from it. Each pass keeps its own
            // record either way; only the module is shared.
            const postProcessProvenance = context.provenance(
                "src/frame-graph/post-process-task.ts",
                "getShaderModule",
            );
            const postProcessModules = new Map<string, number>();
            for (const composed of postProcessStages) {
                if (postProcessModules.has(composed.wgsl)) continue;
                const index = postProcessModules.size;
                postProcessModules.set(composed.wgsl, index);
                composedShaders.push({
                    output: `upstream/shaders/postprocess-${index}.frag.native.wgsl`,
                    data: `// ${postProcessProvenance}
${composed.wgsl}`,
                    family: "postProcess",
                    alsoStages: [
                        {
                            stem: `postprocess-${index}.vert`,
                            entryPoint: SHADER_FAMILIES.postProcess.vertex,
                        },
                    ],
                });
            }
            this.writeVariantModule(
                "upstream/include/bblite/upstream/post_process_shaders.hpp",
                postProcessShadersHeader(
                    postProcessProvenance,
                    postProcessStages,
                    postProcessModules,
                ),
            );
        }
    }

    private emitMeshFactories(
        features: string[],
        factories: FactoryLowerer,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        this.emitReached(
            "upstream/src/mesh_factories.cpp",
            () => factories.lowerMeshFactories(features),
            generated,
        );
    }

    private emitPhysicsWorld(
        features: string[],
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        if (this.reaches("upstream/src/physics.cpp")) {
            this.writeSource(
                "upstream/src/physics.cpp",
                new PhysicsLowerer(context).lowerPhysics({
                    queries: features.includes("physics:queries"),
                    container: features.includes("physics:container"),
                    viewer: features.includes("physics:viewer"),
                    constraints: features.includes("physics:constraints"),
                    heightfield: features.includes("physics:heightfield"),
                    trigger: features.includes("physics:trigger"),
                    floatingOrigin: features.includes(
                        "physics:floating-origin",
                    ),
                    thinInstances: features.includes("physics:thin-instances"),
                }),
                generated,
                "upstream/include/bblite/upstream/physics.hpp",
            );
            if (features.includes("physics:viewer")) {
                this.writeSource(
                    physicsDebugCatalogPath,
                    {
                        modulePath: "src/physics/havok.ts",
                        symbolName: "getPhysicsBodyDebugGeometry",
                        header: "",
                        source: renderPhysicsDebugCatalog([]),
                    },
                    generated,
                );
            }
        }
    }

    private emitShadows(
        features: string[],
        context: LoweringContext,
        nodeEsmCasters: boolean,
        nodePcfCasters: boolean,
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        if (this.reaches("upstream/src/shadow.cpp")) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_shadow.hpp",
                pinnedShadowHeader(context, features),
            );
            if (features.includes("shadow:csm")) {
                this.tree.write(
                    "upstream/include/bblite/upstream/csm_shadow.hpp",
                    csmShadowHeader(context),
                );
            }
            if (features.includes("shadow:csm-static-cache")) {
                this.tree.write(
                    "upstream/include/bblite/upstream/csm_static_cache.hpp",
                    csmStaticCacheHeader(context),
                );
            }
            this.writeSource(
                "upstream/src/shadow.cpp",
                shadowFactorySource(
                    context,
                    features,
                    nodeEsmCasters,
                    nodePcfCasters,
                ),
                generated,
            );
        }
    }

    private emitShadowEsm(
        features: string[],
        options: UpstreamEmitOptions,
        context: LoweringContext,
        composedShaders: ComposedShader[],
        generated: { modulePath: string; symbolName: string }[],
    ): void {
        if (features.includes("shadow:esm")) {
            // What each generator's own factory built. The two blur stages
            // deploy like any other composed pair -- each is one module
            // naming `main`, which is the variant family's shape -- and the
            // resource table beside them carries the descriptors the same
            // recording produced.
            const esmShadows = options.esmShadows ?? [];
            const provenance = context.provenance(
                "src/shadow/esm-directional-shadow-generator.ts",
                "createEsmDirectionalShadowGenerator",
            );
            for (const [index, shadow] of esmShadows.entries()) {
                composedShaders.push(
                    {
                        output: `upstream/shaders/${esmBlurStem(
                            index,
                        )}.vert.native.wgsl`,
                        data: `// ${provenance}
${shadow.blurVertexWgsl}`,
                        family: "variant",
                    },
                    {
                        output: `upstream/shaders/${esmBlurStem(
                            index,
                        )}.frag.native.wgsl`,
                        data: `// ${provenance}
${shadow.blurFragmentWgsl}`,
                        family: "variant",
                    },
                );
            }
            this.tree.write(
                "upstream/include/bblite/upstream/esm_shadow.hpp",
                esmShadowHeader(provenance, esmShadows),
            );
            generated.push({
                modulePath: "src/shadow/esm-directional-shadow-generator.ts",
                symbolName: "createEsmDirectionalShadowGenerator",
            });
        }
    }

    private emitPickingGpu(
        features: string[],
        context: LoweringContext,
        generated: { modulePath: string; symbolName: string }[],
        options: UpstreamEmitOptions,
        composedShaders: ComposedShader[],
    ): void {
        if (this.reaches("upstream/src/picking.cpp")) {
            this.tree.write(
                "upstream/include/bblite/upstream/picking_math.hpp",
                new PickingLowerer(context).mathHeader(
                    features.includes("loader:splat"),
                ),
            );
            this.writeSource(
                "upstream/src/picking.cpp",
                new PickingLowerer(context).lower(
                    features.includes("picking:billboard"),
                    features.includes("picking:detailed"),
                    features.includes("gizmo:pointer-drag"),
                ),
                generated,
            );
            // Both modules carry both stages, so each is written once per
            // stage suffix and the toolchain compiles it at the entry point
            // the family declares -- the same shape a post-process module
            // takes. A cloud module is emitted only where a cloud can be
            // picked; the pin registers that contributor from
            // `attachGaussianSplattingMesh`, so the feature that loaded the
            // cloud is what decides.
            const pickingProvenance = context.provenance(
                "src/picking/picking-shader.ts",
                "pickingShaderSource",
            );
            const cloudPickingProvenance = context.provenance(
                "src/picking/gs-picking-pipeline.ts",
                "buildPickingWgsl",
            );
            const meshPickingWgsl = options.pickingShaders?.mesh;
            if (meshPickingWgsl === undefined) {
                refuseGeneration(
                    "picking:gpu",
                    "A scene reaching picking:gpu must arrive with the " +
                        "pin's composed picking module.",
                    options.featureSites,
                );
            }
            const thinPickingWgsl = options.pickingShaders?.thin;
            if (options.gpuInstancing && thinPickingWgsl === undefined) {
                refuseGeneration(
                    "picking:gpu",
                    "A picking scene with thin-instanced candidates must " +
                        "arrive with the pin's composed advanced picking module.",
                    options.featureSites,
                );
            }
            const detailedPickingProvenance = context.provenance(
                "src/picking/picking-detailed-pipeline.ts",
                "shader",
            );
            const detailedPickingWgsl = options.pickingShaders?.detailed;
            if (
                features.includes("picking:detailed") &&
                detailedPickingWgsl === undefined
            ) {
                refuseGeneration(
                    "picking:detailed",
                    "A scene reaching picking:detailed must arrive with " +
                        "the pin's composed detailed picking module.",
                    options.featureSites,
                );
            }
            const detailedThinPickingWgsl =
                options.pickingShaders?.detailedThin;
            if (
                options.gpuInstancing &&
                features.includes("picking:detailed") &&
                detailedThinPickingWgsl === undefined
            ) {
                refuseGeneration(
                    "picking:detailed",
                    "A detailed picking scene with thin-instanced candidates " +
                        "must arrive with the pin's composed detailed thin-instance module.",
                    options.featureSites,
                );
            }
            const cloudPickingWgsl = options.pickingShaders?.cloud;
            const billboardPickingProvenance = context.provenance(
                "src/picking/billboard-pick-pipeline.ts",
                "makeBillboardPickWgsl",
            );
            const billboardPickingWgsl = options.pickingShaders?.billboard;
            if (
                features.includes("picking:billboard") &&
                billboardPickingWgsl === undefined
            ) {
                refuseGeneration(
                    "picking:billboard",
                    "A scene reaching picking:billboard must arrive with " +
                        "the pin's composed billboard picking module.",
                    options.featureSites,
                );
            }
            for (const stage of ["vert", "frag"] as const) {
                composedShaders.push({
                    output: `upstream/shaders/picking.${stage}.native.wgsl`,
                    data: `// ${pickingProvenance}\n${meshPickingWgsl}`,
                    family: "picking",
                });
                if (thinPickingWgsl !== undefined) {
                    composedShaders.push({
                        output:
                            `upstream/shaders/picking-thin.${stage}` +
                            ".native.wgsl",
                        data:
                            `// ${context.provenance(
                                "src/picking/picking-advanced-shader.ts",
                                "pickingThinInstanceShaderSource",
                            )}\n` + thinPickingWgsl,
                        family: "picking",
                    });
                }
                if (detailedPickingWgsl !== undefined) {
                    composedShaders.push({
                        output:
                            `upstream/shaders/picking-detailed.${stage}` +
                            ".native.wgsl",
                        data:
                            `// ${detailedPickingProvenance}
` + detailedPickingWgsl,
                        family: "picking",
                    });
                }
                if (detailedThinPickingWgsl !== undefined) {
                    composedShaders.push({
                        output:
                            `upstream/shaders/picking-thin-detailed.${stage}` +
                            ".native.wgsl",
                        data:
                            `// ${context.provenance(
                                "src/picking/picking-advanced-shader.ts",
                                "pickingThinInstanceShaderSource",
                            )}\n` + detailedThinPickingWgsl,
                        family: "picking",
                    });
                }
                if (cloudPickingWgsl !== undefined) {
                    composedShaders.push({
                        output:
                            `upstream/shaders/picking-splat.${stage}` +
                            ".native.wgsl",
                        data:
                            `// ${cloudPickingProvenance}\n` + cloudPickingWgsl,
                        family: "picking",
                    });
                }
                if (billboardPickingWgsl !== undefined) {
                    composedShaders.push({
                        output:
                            `upstream/shaders/picking-billboard.${stage}` +
                            ".native.wgsl",
                        data:
                            `// ${billboardPickingProvenance}\n` +
                            billboardPickingWgsl.facing,
                        family: "picking",
                    });
                }
            }
            // Deformation changes only the vertex stage; each mode keeps
            // the affine pipeline's fragment and target layout.
            const deformVariants = options.pickingShaders?.deform ?? [];
            if (deformVariants.length > 0) {
                this.tree.write(
                    "upstream/include/bblite/upstream/picking_projection.hpp",
                    deformPickingHeader(deformVariants),
                );
            }
            for (const [index, variant] of deformVariants.entries()) {
                for (const [mode, wgsl] of [
                    ["", variant.mesh],
                    ["-detailed", variant.detailed],
                ] as const) {
                    if (wgsl === undefined) continue;
                    composedShaders.push({
                        output: `upstream/shaders/picking${mode}-deform-${index}.vert.native.wgsl`,
                        data: `// ${context.provenance(
                            "src/picking/deform-picking-projection.ts",
                            "getDeformPickingProjection",
                        )}\n${wgsl}`,
                        family: "picking",
                    });
                }
            }
            // Each VAT arm is a whole advanced module: its vertex stage
            // projects through the bake, its fragment is the advanced one.
            const vatVariants = options.pickingShaders?.vat ?? [];
            if (vatVariants.length > 0) {
                this.tree.write(
                    "upstream/include/bblite/upstream/picking_vat_projection.hpp",
                    vatPickingHeader(vatVariants),
                );
            }
            for (const [index, variant] of vatVariants.entries()) {
                for (const stage of ["vert", "frag"] as const) {
                    composedShaders.push({
                        output: `upstream/shaders/picking-vat-${index}.${stage}.native.wgsl`,
                        data: `// ${context.provenance(
                            "src/picking/vat-picking-pipeline.ts",
                            "getVatPickingProjection",
                        )}\n${variant.module}`,
                        family: "picking",
                    });
                    if (variant.detailedModule !== undefined) {
                        composedShaders.push({
                            output: `upstream/shaders/picking-vat-detailed-${index}.${stage}.native.wgsl`,
                            data: `// ${context.provenance(
                                "src/picking/vat-picking-pipeline.ts",
                                "getVatPickingProjection",
                            )}\n${variant.detailedModule}`,
                            family: "picking",
                        });
                    }
                }
            }
            // Each `discard` rule is a whole module per pipeline it
            // reaches, selected natively by the rule's key.
            const discardVariants = options.pickingShaders?.discard ?? [];
            if (discardVariants.length > 0) {
                this.tree.write(
                    "upstream/include/bblite/upstream/picking_discard.hpp",
                    pickDiscardHeader(discardVariants),
                );
            }
            for (const variant of discardVariants) {
                for (const {
                    stem,
                    wgsl,
                    advanced,
                    detailed,
                } of variant.pipelines) {
                    const [module, builder] = advanced
                        ? [
                              "src/picking/picking-advanced-shader.ts",
                              "pickingShaderVariantSource",
                          ]
                        : detailed
                          ? [
                                "src/picking/picking-detailed-pipeline.ts",
                                "shader",
                            ]
                          : [
                                "src/picking/picking-shader.ts",
                                "pickingShaderSource",
                            ];
                    for (const stage of ["vert", "frag"] as const) {
                        composedShaders.push({
                            output: `upstream/shaders/${stem}.${stage}.native.wgsl`,
                            data: `// ${context.provenance(module, builder)}
${wgsl}`,
                            family: "picking",
                        });
                    }
                }
            }
            // The pin's `makeBillboardPickWgsl` forks only in `basis()`,
            // which `vs` calls and `fs` does not -- so the second
            // orientation costs one VERTEX stage and shares the first's
            // fragment, exactly as the visible billboard pair does.
            if (billboardPickingWgsl?.axisLocked !== undefined) {
                composedShaders.push({
                    output:
                        "upstream/shaders/" +
                        "picking-billboard-axis-locked.vert.native.wgsl",
                    data:
                        `// ${billboardPickingProvenance}\n` +
                        billboardPickingWgsl.axisLocked,
                    family: "picking",
                });
            }
            generated.push({
                modulePath: "src/picking/picking-shader.ts",
                symbolName: "pickingShaderSource",
            });
            if (billboardPickingWgsl !== undefined) {
                generated.push({
                    modulePath: "src/picking/billboard-pick-pipeline.ts",
                    symbolName: "makeBillboardPickWgsl",
                });
            }
        }
    }

    private emitAssetLightNodes(
        options: UpstreamEmitOptions,
        context: LoweringContext,
    ): void {
        if (options.assetLightNodes !== undefined) {
            const maxLights = pinnedMaxLights(context);
            if (options.assetLightNodes.count > maxLights) {
                // Keyed on the loader feature: the site named is the
                // loadAsset call that brought the asset in.
                refuseGeneration(
                    "loader:gltf",
                    `Asset ${options.assetLightNodes.asset} carries ` +
                        `${options.assetLightNodes.count} KHR_lights_punctual ` +
                        `light nodes, but the pinned MAX_LIGHTS is ` +
                        `${maxLights} and this port freezes it where the pin ` +
                        `grows the lights buffer (setMaxLights). Lights past ` +
                        `the constant would not shade; integrate the grown ` +
                        `constant or reduce the asset's light nodes.`,
                    options.featureSites,
                );
            }
        }
    }

    /**
     * The pin's background arms: each stage module deployed whole under its
     * own stem, and the arm table with the lowered builders beside it. Two
     * arms of one factory share their vertex module, which is the pin's
     * same text.
     */
    private emitPinnedBackgrounds(
        options: UpstreamEmitOptions,
        context: LoweringContext,
        composedShaders: ComposedShader[],
    ): void {
        const arms = options.pinnedBackgrounds ?? [];
        if (arms.length === 0) return;
        // Every arm binds the pin's scene group, whose block and lights
        // mirrors a composed material family carries. A scene drawing a
        // background with no composed family has no scene-block mirror.
        if (
            (options.pinnedVariants ?? []).length === 0 &&
            (options.pinnedStandardVariants ?? []).length === 0 &&
            (options.nodeVariants ?? []).length === 0
        ) {
            refuseGeneration(
                arms[0]!.symbolName,
                "A pinned background arm binds the pin's scene block, which " +
                    "only a composed PBR, Standard or node material mirrors; " +
                    "a scene drawing a background with none of them is not wired.",
                options.featureSites,
            );
        }
        const deployed = new Map<string, string>();
        for (const arm of arms) {
            const provenance = context.provenance(
                arm.modulePath,
                arm.symbolName,
                "its own composed modules, executed at generation",
            );
            for (const [stage, module] of [
                ["vertex", arm.vertex],
                ["fragment", arm.fragment],
            ] as const) {
                const previous = deployed.get(module.stem);
                if (previous !== undefined) {
                    if (previous !== module.wgsl) {
                        refuseGeneration(
                            arm.symbolName,
                            `Pinned ${arm.symbolName} composes two different ${module.stem} modules.`,
                        );
                    }
                    continue;
                }
                deployed.set(module.stem, module.wgsl);
                composedShaders.push(
                    pinnedStageShader(
                        module.stem,
                        stage,
                        module.wgsl,
                        provenance,
                    ),
                );
            }
        }
        this.tree.write(
            "upstream/include/bblite/upstream/pinned_backgrounds.hpp",
            pinnedBackgroundsHeader(context, arms),
        );
    }

    private emitSharedVariantBindings(
        options: UpstreamEmitOptions,
        nodeVariantList: readonly NodeVariantManifestEntry[],
        context: LoweringContext,
        features: readonly string[],
    ): void {
        if (
            (options.pinnedVariants ?? []).length > 0 ||
            (options.pinnedStandardVariants ?? []).length > 0 ||
            nodeVariantList.length > 0 ||
            (options.pinnedBackgrounds ?? []).length > 0
        ) {
            this.tree.write(
                "upstream/include/bblite/upstream/pinned_variant_bindings.hpp",
                pinnedSharedVariantDecls(
                    context,
                    "src/pinned-pbr-variant-cpp.ts pinnedSharedVariantDecls",
                    reachedRectAreaLightings(features),
                    features.includes("light:cookie"),
                ),
            );
        }
    }

    private emitPbrVariants(
        options: UpstreamEmitOptions,
        context: LoweringContext,
        features: string[],
    ): void {
        if ((options.pinnedVariants ?? []).length > 0) {
            this.writeVariantModule(
                "upstream/include/bblite/upstream/pbr_variants.hpp",
                pinnedPbrVariantsHeader(
                    context,
                    new RendererLowerer(context).compiledSceneUniformsWgsl(),
                    sceneUboBytes(context),
                    meshLightIndexWordOffset(context),
                    pinnedMaxLights(context),
                    "src/pinned-pbr-variant-cpp.ts pinnedPbrVariantsHeader",
                    options.pinnedVariants!,
                    reachedLightKinds(features),
                    options.renderableMeshFeatures ?? [],
                    options.runtimeMeshFeatures,
                    options.pinnedMaterialCount,
                    options.scenePbrMaterialIndices,
                    reachedRectAreaLightings(features),
                    options.pbrMaterialStateRows,
                    sharedMeshUniformsFragment(options),
                    options.runtimeGltfPbrProfiles,
                ),
            );
        }
    }

    private emitStandardVariants(
        options: UpstreamEmitOptions,
        context: LoweringContext,
        features: string[],
        composedShaders: ComposedShader[],
    ): void {
        if ((options.pinnedStandardVariants ?? []).length > 0) {
            const rectAreaLightings = reachedRectAreaLightings(features);
            // The per-pass mirrors ride whichever family header comes
            // first; the shared variant declarations are their own header,
            // so only this one is a hoist decision now.
            const hoistsSharedDeclarations =
                (options.pinnedVariants ?? []).length === 0;
            const sharedMirrors = hoistsSharedDeclarations
                ? sharedPinnedMirrors(
                      context,
                      features,
                      sharedMeshUniformsFragment(options),
                  )
                : "";
            this.writeVariantModule(
                "upstream/include/bblite/upstream/standard_variants.hpp",
                pinnedStandardVariantsHeader(
                    context,
                    "src/pinned-pbr-variant-cpp.ts " +
                        "pinnedStandardVariantsHeader",
                    options.pinnedStandardVariants!,
                    features.includes("material:standard-uv-offset"),
                    options.standardExtensionWriters ?? [],
                ),
                sharedMirrors,
                pinnedStandardSupportBlock(context, {
                    ...(rectAreaLightings
                        ? {
                              rectAreaLighting: {
                                  lightings: rectAreaLightings,
                                  materialFeatures:
                                      options.standardAreaMaterialFeatures ??
                                      {},
                              },
                          }
                        : {}),
                    skeleton: features.includes("material:standard-skeleton"),
                    vertexAlpha:
                        features.includes("mesh:vertex-alpha") &&
                        features.includes("material:standard-vertex-colors"),
                    uvOffset: features.includes("material:standard-uv-offset"),
                    selectors: options.pinnedStandardSelectors ?? [],
                    uvTransform: features.includes(
                        "material:standard-uv-transform",
                    ),
                    plugins: features.includes("material:plugins"),
                    parallax: features.includes("material:parallax-occlusion"),
                    renderableMeshFeatures:
                        options.standardRenderableMeshFeatures ?? [],
                    runtimeMeshFeatures: options.standardRuntimeMeshFeatures,
                    ...(options.standardPluginBindings
                        ? { pluginBindings: options.standardPluginBindings }
                        : {}),
                }),
            );
            for (const variant of options.pinnedStandardVariants!) {
                // Deployed under the `variant-` prefix so
                // src/compile-shaders.ts takes its pinned-variant arm
                // (Babylon's own `main` entry points, the register remap,
                // the `.slots` sidecar) exactly as it does for the PBR
                // stages.
                composedShaders.push({
                    output: `upstream/shaders/variant-std-${variant.vertex.replace(
                        ".wgsl",
                        ".native.wgsl",
                    )}`,
                    data: variant.vertexWgsl,
                    family: "variant",
                });
                composedShaders.push({
                    output: `upstream/shaders/variant-std-${variant.fragment.replace(
                        ".wgsl",
                        ".native.wgsl",
                    )}`,
                    data: variant.fragmentWgsl,
                    family: "variant",
                });
            }
        }
    }

    private emitNodeVariants(
        options: UpstreamEmitOptions,
        context: LoweringContext,
        features: string[],
        nodeGeometryViewList: ReturnType<typeof nodeGeometryVariants>,
        composedShaders: ComposedShader[],
    ): void {
        if ((options.nodeVariants ?? []).length > 0) {
            // A node graph declares its own mesh block, but the per-pass
            // scene and lights blocks are the same ones the other two
            // composed families read, so a node-only scene hoists them here
            // exactly as a Standard-only scene hoists them into its own
            // header.
            const sharedNodeMirrors =
                (options.pinnedVariants ?? []).length > 0 ||
                (options.pinnedStandardVariants ?? []).length > 0
                    ? ""
                    : sharedPinnedMirrors(context, features);
            this.writeVariantModule(
                "upstream/include/bblite/upstream/node_variants.hpp",
                pinnedNodeVariantsHeader(
                    "src/pinned-node-material-cpp.ts " +
                        "pinnedNodeVariantsHeader",
                    options.nodeVariants!,
                    nodeGeometryViewList,
                ),
                sharedNodeMirrors,
            );
            for (const variant of options.nodeVariants!) {
                // One module carries both stages and deploys ONCE, under
                // the fragment stem both PALs load the module by, with
                // the vertex stem declared beside it -- the shader
                // compiler still runs once per stem, so SDL_GPU keeps
                // both compiled stems, each with its own register
                // compaction and `.slots` sidecar. The `node-` prefix is
                // what makes src/compile-shaders.ts take the pin's
                // own group scheme through the register remap.
                composedShaders.push({
                    output: `upstream/shaders/${variant.fragmentStem}.native.wgsl`,
                    data: variant.composed.wgsl,
                    family: "node",
                    alsoStages: [
                        {
                            stem: variant.vertexStem,
                            entryPoint: SHADER_FAMILIES.node.vertex,
                        },
                    ],
                });
                // Each composed caster (PCF and/or ESM) is an additional
                // module of the same graph, deployed under its own stem.
                for (const caster of [
                    variant.composed.pcfCaster,
                    variant.composed.esmCaster,
                ]) {
                    if (!caster) continue;
                    const stems = nodeCasterStageStems(
                        variant.index,
                        caster.kind,
                    );
                    composedShaders.push({
                        output: `upstream/shaders/${stems.fragmentStem}.native.wgsl`,
                        data: caster.wgsl,
                        family: "node",
                        alsoStages: [
                            {
                                stem: stems.vertexStem,
                                entryPoint: SHADER_FAMILIES.node.vertex,
                            },
                        ],
                    });
                }
            }
            // A geometry view is a third module of the same graph, one per
            // task it is drawn in, and deploys exactly as the other two do.
            for (const geometry of nodeGeometryViewList) {
                composedShaders.push({
                    output: `upstream/shaders/${geometry.fragmentStem}.native.wgsl`,
                    data: geometry.composed.wgsl,
                    family: "node",
                    alsoStages: [
                        {
                            stem: geometry.vertexStem,
                            entryPoint: SHADER_FAMILIES.node.vertex,
                        },
                    ],
                });
            }
        }
    }

    private emitComposedShaders(composedShaders: ComposedShader[]): void {
        if (composedShaders.length > 0) {
            const distinctShaders = new Map<
                string,
                (typeof composedShaders)[number]
            >();
            for (const shader of composedShaders) {
                const previous = distinctShaders.get(shader.output);
                if (previous && previous.data !== shader.data) {
                    refuseGeneration(
                        shader.output,
                        `Generated shader path '${shader.output}' has conflicting contents.`,
                    );
                }
                distinctShaders.set(shader.output, shader);
            }
            for (const shader of distinctShaders.values()) {
                this.tree.write(shader.output, shader.data);
                // A declared extra stem's offline artifacts have no WGSL
                // of their own; record them as this run's so the prune
                // keeps them exactly as long as their module lives.
                const directory = shader.output.slice(
                    0,
                    shader.output.lastIndexOf("/") + 1,
                );
                for (const stage of shader.alsoStages ?? []) {
                    for (const extension of compiledShaderArtifactExtensions) {
                        this.tree.keep(`${directory}${stage.stem}${extension}`);
                    }
                }
            }
            this.tree.write(
                "upstream/shaders/composition.json",
                `${JSON.stringify(
                    {
                        modules: [...distinctShaders.values()]
                            .filter(({ output }) => output.endsWith(".wgsl"))
                            .map(
                                ({
                                    output,
                                    data,
                                    family,
                                    alsoStages,
                                    entryPoint,
                                    constants,
                                    namedConstants,
                                    positionFirst,
                                }): ShaderModuleDeclaration & {
                                    sha256: string;
                                } => ({
                                    output,
                                    sha256: createHash("sha256")
                                        .update(data)
                                        .digest("hex"),
                                    ...shaderDeclaration(
                                        output,
                                        family ?? "owned",
                                        entryPoint,
                                    ),
                                    ...(alsoStages ? { alsoStages } : {}),
                                    ...(constants ? { constants } : {}),
                                    ...(namedConstants?.length
                                        ? { namedConstants }
                                        : {}),
                                    ...(positionFirst === undefined
                                        ? {}
                                        : { positionFirst }),
                                }),
                            ),
                    },
                    null,
                    2,
                )}\n`,
            );
        }
    }

    private validateDeclaredSources(
        missing: string[],
        undeclared: string[],
    ): void {
        if (missing.length > 0 || undeclared.length > 0) {
            refuseGeneration(
                "src/generated-sources.ts",
                "Generated source table disagrees with what was emitted" +
                    (missing.length > 0
                        ? `; declared but not emitted: ${missing.join(", ")}`
                        : "") +
                    (undeclared.length > 0
                        ? `; emitted but not declared: ${undeclared.join(", ")}`
                        : "") +
                    ". Update src/generated-sources.ts alongside the emitter.",
            );
        }
    }
}

/** What a program that composes nothing beyond its features emits with (fixtures). */
export const DEFAULT_UPSTREAM_EMIT_OPTIONS: UpstreamEmitOptions = {
    idDiagnostics: false,
    shaderPrograms: [],
    spriteCustomShaders: [],
    effects: [],
    pureSpriteVertex: true,
    plainSpriteLayer: true,
    plainBillboardSystem: true,
    geometryOutputTasks: [],
    postProcessTasks: [],
    postProcessShaders: [],
    postProcessComposites: [],
    gpuDeformation: false,
    morphStorage: false,
    nonTrianglePrimitives: false,
    gaussianSplats: false,
    compressedImages: false,
    nodeVisibility: false,
    gltfNodeVisibility: false,
    animationPointer: false,
    animationPointerMaterials: false,
    transmission: false,
    selectedMaterialVariant: "",
    standardLightLists: false,
    imageBasedLighting: false,
    gpuInstancing: false,
    gpuInstanceColors: false,
    punctualLights: false,
    clearcoat: false,
    sheen: false,
    iridescence: false,
    specularGlossiness: false,
    dispersion: false,
    occlusionUv2: false,
};

export function emitUpstreamGenerated(
    outputRoot: string,
    features: string[],
    options: UpstreamEmitOptions = DEFAULT_UPSTREAM_EMIT_OPTIONS,
    tree = new GeneratedTree(outputRoot),
): string[] {
    return new GeneratedSourceWriter(tree, sharedUpstreamStore()).emit(
        features,
        options,
    );
}

/**
 * Which programs a scene's node-particle systems draw.
 *
 * The blend mode is the graph's, so it arrives with the bake; how many
 * passes that mode draws is `createParticleBlend`'s, so it is read off the
 * pin. Mode 4 draws BOTH the private Multiply program and the stock one,
 * because its second pass is a stock Add over the same instances.
 */
function nodeParticleProgramSet(
    context: LoweringContext,
    systems: readonly NodeParticleSystemEmit[],
    sprite2d: readonly NodeParticleSprite2DEmit[],
    registrations: readonly NodeParticleRegistrationEmit[],
): {
    billboardParticle: boolean;
    billboardMultiply: boolean;
    plainSprite: boolean;
    sprite2dMultiply: boolean;
} {
    const result = {
        billboardParticle: false,
        billboardMultiply: false,
        plainSprite: false,
        sprite2dMultiply: false,
    };
    if (systems.length === 0) return result;
    const passesByMode = new NodeParticleLowerer(
        context,
    ).particlePassesByMode();
    const modeOf = new Map(
        systems.map((system) => [
            nodeParticleKey(system.bake),
            system.bake.blendMode,
        ]),
    );
    const bridged = expandedSystems(
        sprite2d.filter((binding) => binding.exact),
    );
    // A pure-2D binding's layers, then every system the billboard family
    // draws -- which is anything a bridge did not take.
    for (const binding of sprite2d) {
        for (const entry of binding.systems) {
            const key = nodeParticleKey(entry);
            const passes = bridged.has(key)
                ? (passesByMode.get(modeOf.get(key) ?? -1) ?? 0)
                : 0;
            if (passes >= 1) result.sprite2dMultiply = true;
            if (passes !== 1) result.plainSprite = true;
        }
    }
    const drawn = expandedSystems(sprite2d);
    const registeredSystems = expandedSystems(registrations);
    for (const system of systems) {
        const key = nodeParticleKey(system.bake);
        if (drawn.has(key) && !registeredSystems.has(key)) continue;
        const passes = system.exactBlend
            ? (passesByMode.get(system.bake.blendMode) ?? 0)
            : 0;
        if (passes >= 1) result.billboardMultiply = true;
        if (passes !== 1) result.billboardParticle = true;
    }
    return result;
}

/**
 * The layout each reached post-process stage declares.
 *
 * Both backends need it before they can build a bind group, and the values
 * come from the pin's own composition — `_shader.uniformByteLength` and the
 * binding `getUniformBinding` derived — rather than from reading the WGSL
 * back. SDL_GPU still binds by the `.slots` sidecar the compaction wrote;
 * this says whether a block exists at all and how large it is.
 */
function postProcessShadersHeader(
    provenance: string,
    shaders: readonly ComposedPostProcess[],
    modules: ReadonlyMap<string, number>,
): CppModule {
    const cpp = new CppDefinitions();
    const rows = shaders
        .map(
            (shader) =>
                `    PostProcessShaderInfo{${shader.uniformByteLength}u, ` +
                `${shader.uniformBinding}u, ` +
                `${modules.get(shader.wgsl)!}u},`,
        )
        .join("\n");
    return cpp.finish(`// ${provenance}
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>

namespace bbl::upstream {

struct PostProcessShaderInfo {
    /** The block's size, rounded by the pin's own align16. */
    std::uint32_t uniform_byte_length = 0;
    /** The binding the pin's own getUniformBinding gives it. */
    std::uint32_t uniform_binding = 0;
    /**
     * The deployed module this pass loads, shared with every other pass whose
     * composed text came out identical.
     */
    std::uint32_t module_index = 0;
};

${cpp.table("PostProcessShaderInfo", "post_process_shader_infos", shaders.length, rows)}

} // namespace bbl::upstream
`);
}
