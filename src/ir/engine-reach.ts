import {
    handleCppType,
    type EngineObjectKind,
} from "../compiler/data-types/handles.js";
import type { HandleKind } from "../compiler/data-types/model.js";
import { sceneNodeTransformDescriptor } from "../scene-node-transform-descriptor.js";
import { navMeshBuildArm } from "../navigation-shapes.js";
import { resolve as resolvePath } from "node:path";
import ts from "typescript";
import { imageCodecForFileName } from "../image-codec-manifest.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import { parseHtmlFragments } from "../host-page-parser.js";
import { uiSelectorId } from "../ui-selector.js";
import { lowerThinInstanceUploadBody } from "../compiler/thin-instance-upload.js";
import { thinInstanceUploadOf } from "./thin-instance-uploads.js";
import {
    lowerUiStaticMarkup,
    uiMarkupChunks,
    uiMarkupElements,
    uiMarkupHole,
    uiMarkupMatches,
    uiMarkupQuery,
    type UiMarkupElement,
    type UiStaticMarkupContext,
    type UiMarkupQuery,
    type UiStaticMarkupNode,
} from "../compiler/ui-static-markup.js";
import {
    createsFormControls,
    parseAuthoredMarkup,
    type UiAuthoredMarkupNode,
} from "../compiler/ui-authored-markup.js";
import { linksThisContext } from "../compiler/host-ui.js";
import { recordShadowCasterMaterial } from "../compiler/shadow-caster-material.js";
import { linkNavigationInstallCpp } from "../compiler/window-events.js";
import { RuntimeSearchParamsRequired } from "../compiler/search-params.js";
import {
    stringAlternatives,
    STRING_ALTERNATIVE_LIMIT,
} from "./string-alternatives.js";
import { CompilerSymbols } from "../compiler/symbols.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import {
    childPush,
    childrenMutation,
    readsOnlyAnsweredSceneNodes,
} from "./scene-node-reads.js";
import { callSiteArgument, selectsPerCallSite } from "./case-split.js";
import {
    CSG_OUTPUT,
    CSG_OUTPUT_MESH,
    CSG2_OUTPUT,
    CSG2_READY_REFUSAL,
    CSG2_SOLID_REFUSAL,
    CSG2_SOURCE_REFUSAL,
    csg2MaterialSlot,
    csgSourceCall,
    csgSourceMesh,
} from "../compiler/csg-sources.js";
import { bakedGeometryCpp, bakedMeshAsset } from "../compiler/baked-mesh.js";
import { csgBooleanNames, type CsgSolidPlan } from "../pinned-csg.js";
import { csg2BooleanNames, type Csg2SolidPlan } from "../pinned-csg2.js";
import {
    decideSsaoTask,
    decideSsaoTemporal,
    recordScenePbrSsaoPlugin,
    SSAO_COMPUTED_KEY_STORE,
    SSAO_OUTPUT_TEXTURE,
    SSAO_RECORD_FIELDS,
    ssaoNormalAttachmentConflict,
    ssaoWriteRefusal,
    writtenSsaoSetting,
    type SsaoRecord,
    type SsaoRecordField,
    SSAO_CALLS,
    ssaoPbrPlugin,
} from "../compiler/intrinsics/ssao-options.js";
import {
    appendedMaterialPlugins,
    foldMaterialPluginList,
    MATERIAL_PLUGIN_FAMILY_REFUSAL,
    materialPluginFamily,
    recordMaterialPluginList,
} from "../compiler/material-plugin.js";
import {
    materialPluginFold,
    pluginListAttachCpp,
    pluginSite,
    runTimePluginMembers,
    type PluginSite,
    type RunTimePluginMember,
} from "./material-plugins.js";
import {
    enclosingWalk,
    foldedLightmapMeshWalk,
    iteratesSceneMeshes,
} from "../compiler/lightmap-mesh-walk.js";
import {
    arrayElementType,
    fixedTupleElements,
    holdsOnly,
    isNullable,
    presentMembers,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import {
    demandMeshWalk,
    isRecursiveImportedMeshWalk,
    loaderFlattenedContainerRefusal,
    recursiveMeshFlattenFill,
    sourceMeshFlattenWalk,
} from "../compiler/handle-collections.js";
import type { CompiledMeshWalk } from "../gltf-mesh-walks.js";
import {
    assetPathCpp,
    registerUiImageAsset,
    executedModuleReference,
    resolveBundledAsset,
    splatContainerByLoader,
    type ExecutedModuleReferenceContext,
} from "../compiler/assets.js";
import { isSupportedFunction, unwrapExpression } from "../compiler/syntax.js";
import {
    PHYSICS_DEBUG_EXTRACTION_REFUSAL,
    physicsViewerColor,
    physicsViewerCpp,
    reachPhysicsViewerMaterialProgram,
    recordPhysicsDebugMesh,
    showPhysicsBodyCpp,
    SHOWN_BODY_DISCARDED_REFUSAL,
} from "../compiler/physics-viewer-material.js";
import {
    LINEAR_DEPTH_OPTIONS,
    linearDepthPlanes,
    reachLinearDepthMaterialProgram,
} from "../compiler/linear-depth-material.js";
import {
    closedSwitchBlockEmitters,
    PINNED_GEOMETRY_BLOCK_LOADER,
    nodeShadowLight,
    registerNodeMaterial,
    selectedBlockEmitters,
} from "../compiler/node-material.js";
import { compileAdaptations } from "../compiler/adaptations.js";
import type { CompileAdaptation } from "../fidelity.js";
import { reachFeatureIn } from "../compiler/feature-reach.js";
import { ApplicationRealmRequired } from "../compiler/worker-modules.js";
import { featureRequiresApplicationRealm } from "../feature-activation.js";
import {
    packagedAssetLookupCpp,
    packagedAssetTableCpp,
    packagedDirectory,
    packagedFetchCandidate,
    packagedFetchCpp,
    packagedFetchedFile,
    packagedResponseEntries,
    packagedResponsesRegistrationCpp,
} from "../compiler/static-fetch.js";
import {
    packagedBodyText,
    parsedDocument,
    writeDocumentMember,
} from "../compiler/static-document.js";
import { loweredLibraryUrlSources } from "../lowered-library-operations.js";
import { packagedModuleUrl } from "../compiler/deployment.js";
import { packagedFiles } from "../compiler/asset-url-domain.js";
import { decodedAudioCodecs } from "../compiler/audio-surface.js";
import { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import { domInstanceOfCpp } from "../compiler/dom-targets.js";
import { compositeScalarAccessors } from "../lowering/post-process-accessors.js";
import {
    constructAtRunTime,
    runtimeProfileConstructionIntrinsics,
    sceneMaterialCreationCpp,
} from "../compiler/runtime-construction.js";
import type {
    AssetMeshWalk,
    CompileAsset,
    CompiledBlendState,
    CompiledNodeMaterial,
    CompiledShaderSampler,
    CompiledShaderUniformDefault,
    Feature,
    GeometryOutputTaskManifest,
    NodeShadowLight,
    ScenePbrLightmapManifest,
    SsaoTaskManifest,
    GeometryTextureTypeName,
    PixelsTextureSource,
    PostProcessCompositeManifest,
    Value,
} from "../compiler/types.js";

/** A render target descriptor's signature, which the passes that render into it read. */
type RenderTargetSignature = NonNullable<Value["renderTargetSignature"]>;
import {
    engineOperation,
    ENGINE_OPERATIONS,
    ENVIRONMENT_ROTATION,
    type EngineArgument,
    type EngineOperation,
    nodeMaterialCreation,
    type PreparedCall,
    type PreparedSpelling,
    PHYSICS_CHILD_PLACEMENT_REFUSAL,
    EFFECT_CLEAR_COLOR_DEFAULT,
    isSubtreeNodeKind,
    subtreeVisibleCpp,
    effectRendererOptionsCpp,
    shaderStoredTextureCpp,
    shaderUniformSlotWriteCpp,
    shaderUniformByNameCpp,
    runtimeColor3Lanes,
    runtimeUniformValueCpp,
    uniformComponentsFromBag,
    shaderMaterialCreationCpp,
    sprite2DLayerOptionsCpp,
    billboardSystemOptionsCpp,
    recordSceneLight,
    babylonLoadOptionsCpp,
    alphaToCoverageCpp,
    alphaToCoverageTarget,
    scenePbrMaterialIndexOf,
    SHADER_UNIFORM_WRITE_LANES,
    STANDARD_LIGHTMAP_REFUSALS,
    PBR_LIGHTMAP_REFUSALS,
    SHADOW_ONLY,
    BONE_CONTROL,
    BENT_NORMALS_ORDER_REFUSAL,
    SPRITE_CUSTOM_SHADER_FAMILIES,
    spriteCustomShaderCpp,
    spriteCustomShaderFields,
    spriteCustomShaderOptionRefusal,
    spriteCustomShaderProgram,
    spriteCustomShaderRefusals,
    PBR_ALPHA_CUTOFF_ORDER_REFUSAL,
    PBR_UNLIT_TINT_REFUSAL,
    recordPbrAlphaCutoff,
    physicsContainerShapeCpp,
    physicsMeshShapeCpp,
    physicsPrimitiveShapeCpp,
    madeMaterialFacts,
    requiredLimitsCpp,
    copyToTextureTaskCpp,
    postProcessOutputTargetCpp,
    frameGraphTaskFeatures,
    geometryRendererTaskCpp,
    renderTextureFieldCpp,
    optionalRenderTextureValueCpp,
    clearColorCpp,
    ORTHOGRAPHIC_PLANES,
    PHYSICS_CONSTRAINT_LIMIT,
    PHYSICS_CONSTRAINT_OPTIONS,
    PHYSICS_CONSTRAINT_REFUSALS,
    PHYSICS_CONSTRAINT_VECTORS,
    postProcessCompositeCpp,
    postProcessTaskCpp,
    sceneContextCreationCpp,
    thinInstanceGpuCullingDefault,
    SPLAT_DATA_UPDATE,
    VAT_HANDLE,
    GPU_ERROR_LISTENER,
    spelledNumber,
    spelledText,
    nullablePhysicsFieldCpp,
    retainedMeshFromDataCpp,
    runtimeStreamsMeshCpp,
    standardEmissiveTexture,
    processedAreaLightImageCpp,
    PROPERTY_GROUP_OPERATIONS,
    FRAME_GRAPH_CONTEXT,
    FRAME_GRAPH_TASK_BUILD,
    FRAME_GRAPH_CONTEXT_TASK_OPERATIONS,
    effectTaskRendererFeature,
    SCREEN_SPACE_TASK,
    renderTargetTextureDimensionsRefusal,
    conditionalTestCpp,
    ANIMATION_ADDITIVE,
    gltfAnimationGroupOnly,
    gltfLoadCpp,
    CLUSTERED_LIGHTS,
    POLYHEDRON,
    ANIMATION_GROUP_MASK_FEATURE,
    animationMaskInclude,
    animationFadeTargetCpp,
    crossFadeAnimationGroupsCpp,
    LIGHT_PARENT_FEATURE,
    PARENT_STORE,
    SET_PARENT,
    CHILD_PUSH,
    SPRITE_DEPTH_HOST_REFUSAL,
    SPRITE_RENDERER_DEPTH_REFUSAL,
    REBUILD_MATERIAL_OPTIONS,
    REBUILD_MATERIAL_OPTIONS_REFUSAL,
    RUNTIME_REBUILD_MATERIAL,
    SCENE_REMOVAL,
    SCENE_SKELETON,
    rectAreaLightingCpp,
    rectAreaLtcTables,
    type EngineCreationOptions,
    type SpelledField,
    RENDER_TASK_TRANSMISSION,
    RENDER_TASK_MESH_REFRESH,
    SURFACE_SCENE_REGISTRATION,
    DEFAULT_RENDER_TASK_READ,
    TYPED_ARRAY_ELEMENTS,
    typedArrayElementNamed,
    type TypedArrayElement,
    THIN_INSTANCE_UPDATES,
    proceduralSkyOptionsFromValueCpp,
    storageBufferUpdateCpp,
    PIXELS_TEXTURE_UPLOAD,
    ENGINE_SIZE_REFUSAL,
} from "../engine-operations.js";
import {
    NODE_INPUT_REFUSALS,
    NODE_INPUTS_FEATURE,
} from "../compiler/node-input-surface.js";
import { eventParameterUse, eventReaderRefusal } from "./event-records.js";
import {
    engineCallName,
    detachCall,
    generationValue,
    callbackFunction,
    engineConstantName,
    generationDocument,
    isDecodedDocument,
    isDocumentPart,
    objectField,
    finalObjectField,
    possibleExpressions,
    possibleObjectFields,
    literalOf,
    isReadOnlyLiteral,
    isWindowNavigation,
    localInitializer,
    heldValue,
    moduleRelativeAssetUrls,
    iteratedList,
    loopIterable,
    unchangedField,
    unwrittenField,
    constructorField,
    unchangedLocal,
    rewriteBlocks,
    programCallee,
    isFetchedGltfData,
    isGeneratedGltfData,
    bakedVideoOf,
    settledNullish,
    settledTest,
    type KnownTruthiness,
    assignedValueRead,
    localCalledFunctions,
    passedFieldCalledFunctions,
    pixelsTextureUpload,
    nestedBlocks,
    withPathValues,
    literalRead,
    withoutPathValues,
    holdsPathValue,
    isGenerationList,
    localsStoredThrough,
    programRoots,
    reachedFunctions,
    unsettledAwait,
    unview,
    possibleValues,
    UNKNOWN_AT_GENERATION,
    irPrimaryCanvasContext,
    knownLoopElements,
    objectFields,
    returnedLast,
    conditionalOptionLiteral,
    type OptionLiteral,
    type EngineFacts,
    type GenerationValue,
    type IrEntryOptions,
    passedArguments,
    engineStore,
    functionsRunningEngine,
} from "./engine.js";
import { executedUrlReference } from "../compiler/executed-url-function.js";
import { bakedTextureCreation } from "../compiler/browser-texture-function.js";
import type { BakedTextureCalls } from "./browser-textures.js";
import type { BakedReadbacks } from "./canvas-readbacks.js";
import {
    evaluatedOnceCpp,
    functionCppName,
    STORED_ENGINE_CPP,
} from "./emit-cpp.js";
import { resizeEngineCpp } from "../compiler/intrinsics/engine.js";
import { HIERARCHY_POOL_ROOT_REFUSAL } from "../compiler/intrinsics/mesh.js";
import { GLTF_CPU_TANGENTS_ORDER_REFUSAL } from "../compiler/intrinsics/asset.js";
import {
    isLibraryNodeHandle,
    LIBRARY_NODE_PARENT,
} from "../compiler/lowered-record-surface.js";
import { domViewOf, elementTypeTag } from "./emit-dom.js";
import { WINDOW_DOCUMENT_ENGINE_CPP } from "../compiler/ui-operations.js";
import {
    hostDatasetSource,
    hostUiCpp,
    hostUiTags,
    surfaceCanvasBindingCpp,
} from "../compiler/host-ui.js";
import { engineCanvasIds } from "../compiler/browser-erasure.js";
import { AssetRegistry } from "../compiler/asset-registry.js";
import { configureDecoderBase } from "../compiler/asset-decoders.js";
import { GEOMETRY_VELOCITY } from "../compiler/intrinsics/geometry-velocity.js";
import {
    pooledSamplerStateCpp,
    SAMPLER_DESCRIPTOR_REFUSAL,
} from "../compiler/intrinsics/sampler.js";
import { gpuSamplerDescriptorMembers } from "../lowering/gpu-schema.js";
import {
    BABYLON_LOAD_OPTIONS,
    BABYLON_LOAD_OPTIONS_REFUSAL,
    compressedTextureLoadCpp,
    defaultTexture2DLoadSettings,
    ddsEnvironmentBackgroundOptionsCpp,
    ddsEnvironmentLoad,
    environmentLoad,
    hdrEnvironmentLoad,
    hdrEnvironmentRefusal,
    KTX_SUFFIXES_LITERAL,
    ktxContainerCandidates,
    imageSkyboxFacesCpp,
    NO_ENVIRONMENT_OPTIONS,
    registerBabylonLoad,
    gltfEntitiesSoleRoot,
    ENTITIES_LIST_REFUSALS,
    registerGltfContainer,
    rawGltfDataRefusal,
    generatedGltfExternalRefusal,
    rawGltfExternalResource,
    sceneSplatFragmentManifest,
    SPLAT_FRAGMENT_STRINGS,
    texture2DLoadSpelling,
    textureAddressMode,
    textureFilter,
    type Texture2DLoadSettings,
    type EnvironmentLoadOptions,
    type GltfContainerContext,
} from "../compiler/intrinsics/asset.js";
import {
    NATIVE_NODE_PARTICLES,
    requireParticleBakeWritable,
    observeFrozenParticleColumn,
    observeFrozenParticleCount,
    PARTICLE_ALIVE_GUARD,
    particleAliveGuardApplies,
    recordParticleAliveGuard,
    recordParticleBufferWrite,
    recordParticleSystemPush,
} from "../compiler/particle-buffer.js";
import { EXTERNAL_TEXTURE } from "../compiler/intrinsics/external-texture.js";
import {
    COMPUTE_UNIFORM_FIELDS_REFUSAL,
    computeUniformLayoutCpp,
} from "../compiler/intrinsics/compute-uniform.js";
import {
    COMPUTE_SHADER,
    type ComputeProgram,
} from "../compiler/intrinsics/compute-shader.js";
import { COMPUTE_TASK } from "../compiler/intrinsics/compute-task.js";
import { COMPUTE_BINDING_SET } from "../compiler/intrinsics/compute-bindings.js";
import { COMPUTE_STORAGE_TEXTURE } from "../compiler/intrinsics/compute-texture.js";
import { COMPUTE_TEXTURE_OPTIONS } from "../compiler/intrinsics/compute-texture-options.js";
import { COMPUTE_STORAGE_BUFFER } from "../compiler/intrinsics/storage-buffer.js";
import { SPRITE_ATLAS_FROM_FRAMES } from "../compiler/intrinsics/sprite.js";
import { BAKED_VIDEO } from "../compiler/executed-video-function.js";
import {
    frozenParticleSheetFields,
    PARTICLE_SHEET_INDICES,
    PARTICLE_SHEET_SIZES,
    recordFrozenParticleSheet,
} from "../compiler/particle-sheet.js";
import {
    UNIFORM_EFFECT,
    uniformEffectManifest,
} from "../compiler/intrinsics/effect.js";
import {
    LOCAL_CUBEMAP,
    localCubemapMaxCandidates,
    localCubemapOptions,
    localCubemapPacket,
} from "../compiler/intrinsics/local-cubemap.js";
import type {
    LocalCubemapJson,
    LocalCubemapPlan,
} from "../pinned-local-cubemap.js";
import { isSplatFragmentExport } from "../pinned-splat-fragments.js";
import {
    propertyAnimationClip,
    propertyAnimationGroupCpp,
    propertyAnimationGroupOptions,
    propertyAnimationTargetsCpp,
    type AnimationDocument,
    type PropertyAnimationClip,
} from "../compiler/property-animation.js";
import type { SplatFragmentManifest } from "../compiler/types.js";
import { registerSceneTopology } from "../compiler/admissions.js";
import {
    AGGREGATE_OPTIONS,
    expectPinnedBodyEnumArgument,
    PHYSICS_AGGREGATE_OPTIONS_REFUSAL,
    PHYSICS_SHAPE_OPTIONS,
    PHYSICS_SHAPE_REFUSAL,
    physicsAggregateOptionsCpp,
    physicsShapeArm,
    physicsShapeTypeMember,
} from "../compiler/intrinsics/physics.js";
import {
    nullablePhysicsLaneCpp,
    physicsShapeParametersCpp,
    SHAPE_PARAMETERS,
} from "../physics-shape-parameters.js";
import {
    DDS_ENVIRONMENT_BACKGROUND_OPTIONS,
    DDS_ENVIRONMENT_OPTION_NAMES,
    ENVIRONMENT_OPTION_NAMES,
    HDR_ENVIRONMENT_OPTION_NAMES,
    NO_HDR_ENVIRONMENT_OPTIONS,
    type HdrEnvironmentLoadOptions,
} from "../compiler/intrinsics/asset-options.js";
import {
    FRAME_GRAPH_TRANSMISSION,
    frameGraphTransmissionStore,
    gltfGroupFieldStore,
    materialFieldHolds,
    materialValueFamily,
    recordMaterialDraw,
    recordDiffuseTextureStore,
    recordMaterialFieldStore,
    recordMeshMaterialStore,
    recordReceiveShadowsStore,
    materialRecordField,
    meshRecordField,
    materialRecordProperties,
    materialTypeFamily,
    standardDiffuseTexture,
    storedDiffuseOperand,
    LIGHT_VECTOR_COMPONENT_FEATURE,
    lightVectorAxis,
    pbrTextureSlotProp,
    pbrTextureSlotTargetRefusal,
    recordPbrTextureSlotWrite,
    materialColorArray,
    recordMaterialColorArrayStore,
    runsForEveryRenderable,
} from "../compiler/assignments.js";
import type { PbrTextureSlot } from "../compiler/pbr-texture-slots.js";
import {
    carriedMaterialFacts,
    enginePathRead,
    helperDataRead,
    helperNumberRead,
    helperPromiseRead,
    helperHandleRead,
} from "../compiler/properties.js";
import { blendStateOf } from "../compiler/blend-state.js";
import {
    ENGINE_OPTIONS,
    ENGINE_OPTIONS_REFUSAL,
    enginePrecisionFeatures,
    enginePrecisionPolicy,
    engineSampleCount,
    compileRenderTextureValue,
    windowPixelRatioCapCpp,
    renderTargetDimensionCpp,
    type RenderTextureSlot,
} from "../compiler/intrinsics/engine-options.js";
import { decideCopyTask } from "../compiler/intrinsics/copy-task-options.js";
import {
    decideGeometryRendererTask,
    geometryTaskTexture,
    type TaskTexture,
} from "../compiler/intrinsics/geometry-task-options.js";
import {
    pinnedEnumMemberNamed,
    STATIC_NUMBER_REFUSAL,
} from "../compiler/option-helpers.js";
import { reachThinInstanceGpuCulling } from "../compiler/intrinsics/mesh.js";
import {
    effectBindingKeyCpp,
    effectBindings,
    effectWrapperRecord,
    type EffectBindingEntry,
} from "../compiler/intrinsics/effect.js";
import {
    reachSceneShaderProgram,
    checkShaderExternalTextureCount,
    checkShaderStorageBufferCount,
    shaderStorageBufferDeclaration,
    checkShaderSamplerCount,
    reserveSamplerPair,
    shaderExternalTextureSlot,
    shaderTextureSlot,
    reserveShaderDefine,
    shaderSamplerSampleType,
    shaderSamplerViewDimension,
    shaderDepthBias,
    shaderUniformSlot,
    shaderDepthCompare,
    sortShaderDefines,
    typedShaderUniform,
    validateShaderAttributes,
} from "../compiler/shader-material.js";
import { keepsShaderCreations } from "../compiler/shader-derivations.js";
import {
    knownPbrMaterial,
    shaderVariantFacts,
    shaderVariantsOf,
    UNKNOWN_MATERIAL_FAMILY,
} from "../compiler/values/model.js";
import {
    booleanOptions,
    GRID_MATERIAL_OPTIONS_REFUSAL,
    numberOptions,
    reachFoldedGridMaterial,
    tripleOptions,
} from "../compiler/grid-material.js";
import {
    gridUniformWritesCpp,
    walkedPbrContainer,
} from "../compiler/intrinsics/material.js";
import {
    checkLineSystemPermutation,
    checkLineThinInstanceFlags,
    LINE_SYSTEM_SHAPE,
    LINES_SHAPE,
    lineRowsCpp,
    lineSystemCreationCpp,
    lineMaterialCreationCpp,
    ownColorLineMaterialCpp,
    lineSystemUpdateCpp,
    lineSystemOwnedOption,
    lineSystemOwnedRefusal,
    LINE_MATERIAL_OPTIONS,
    LINE_MATERIAL_REFUSALS,
} from "../compiler/intrinsics/line.js";
import {
    lineMaterialPermutation,
    reachLineMaterialProgram,
    lineMaterialOwnColor,
    type ReachedLineMaterial,
} from "../compiler/line-material.js";
import {
    blendDescriptorFeature,
    blendModeCpp,
    pinnedDefaultBlendCpp,
    spriteDepthMode,
    spriteAtlasAddressMode,
    spriteAtlasLoadOptionsCpp,
    spriteAtlasSampling,
    type SpriteAtlasLoadOptions,
} from "../compiler/intrinsics/sprite.js";
import {
    pixelsAssetSource,
    spriteAtlasAssetSource,
} from "../executed-module-assets.js";
import {
    billboardSystemDefaults,
    loadSpriteAtlasDefaults,
    sprite2DLayerDefaults,
} from "../lowering/pinned-factory-defaults.js";
import {
    decidePbrMaterialOptions,
    type DecidedPbrMaterialOptions,
    PBR_MATERIAL_OPTION_NAMES,
    PBR_WHITE_FALLBACK_CPP,
    pbrMaterialOptionsCpp,
    pbrMaterialSettings,
    type PbrMaterialOptionValues,
    type PbrSlotTextures,
} from "../compiler/intrinsics/material-options.js";
import { tableEntry } from "../compiler/table-options.js";
import {
    decidePostProcessComposite,
    decidePostProcessTask,
    type TaskDescriptor,
    type TaskSpellings,
} from "../compiler/intrinsics/post-process-options.js";
import { decideScreenSpaceTask } from "../compiler/intrinsics/screen-space-options.js";
import { VAT_BONE_CAPTURE_FIELDS } from "../compiler/intrinsics/vat.js";
import { texture2DParts } from "../compiler/data-sinks/resources.js";
import {
    CONDITIONAL_OPTIONS,
    selectConditionalOptions,
} from "../conditional-options.js";
import { isScreenSpaceIntrinsic } from "../pinned-screen-space.js";
import type { PinnedOptionKind } from "../compiler/intrinsics/pinned-options.js";
import type {
    PostProcessOptionValue,
    ScreenSpaceTaskManifest,
} from "../compiler/types.js";
import {
    postProcessComposite,
    postProcessEffect,
    postProcessParamSlot,
} from "../post-process-effects.js";
import {
    recordShadowTaskCasters,
    SHADOW_GENERATOR_FACTORIES,
    shadowGeneratorOptionCpp,
    type ShadowGeneratorFactory,
    type ShadowOptionSource,
} from "../compiler/shadow-generator-factories.js";
import { positiveCountLiteral } from "../compiler/option-helpers.js";
import { writable } from "../compiler/emission-transaction.js";
import {
    RENDER_TARGET_DEPTH_SAMPLING,
    RENDER_TARGET_OPTION_NAMES,
    RENDER_TARGET_OPTIONS_REFUSAL,
    renderTargetColorFormat,
    renderTargetDepthCompare,
    renderTargetDepthFormat,
    renderTargetOptionsCpp,
} from "../compiler/render-target-options.js";
import { parseBlendExport } from "../lowering/pinned-blend-table.js";
import { pinnedDepthClearValue } from "../lowering/pinned-depth-state.js";
import { sharedPinnedContext } from "../lowering/context.js";
import {
    loadTexture2DOptionFields,
    pinnedAddressMode,
    pinnedTextureFilter,
    pixelsTextureNamedOptions,
    pixelsTextureOptionsCpp,
} from "../pinned-address-modes.js";
import type { Texture2DOptions } from "@babylonjs/lite";
import {
    areaLightImageSource,
    type AreaLightImageRequest,
} from "../pinned-rect-area-lights.js";
import { doubleLiteral, floatLiteral, stringLiteral } from "../cpp-literals.js";
import {
    PBR_LAYER_SETTERS,
    PBR_METALLIC_REFLECTANCE,
    PBR_SUBSURFACE,
    PBR_TRACKED_LAYER_FIELDS,
    type PbrLayerSetterName,
    pbrSubsurfaceCall,
    type Color3Lanes,
    type Vec2Lanes,
    staticMaterialValueRefusal,
    type PbrSubsurfaceField,
    pbrLayerArguments,
    pbrLayerOptionNames,
} from "../pbr-layer-setters.js";
import {
    soleClassMethod,
    type IrBlock,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrPlace,
    type IrProgram,
    type IrStatement,
} from "./model.js";
import {
    commitRefusals,
    IrRefusal,
    refuse,
    refusalUnit,
    statementUnit,
    trialRefusals,
} from "./refusal.js";
import { rewriteFunction, walkFunction, walker } from "./walk.js";
import { closedCallValue, liftedUniformName } from "./shader-builders.js";
import {
    engineHandleKind,
    helperReadHandle,
    presentEngineHandleKind,
} from "./storage.js";
import {
    recordAnimationPaths,
    recordAnimationTargetCpp,
} from "./record-animation.js";
import { definesAccessors, hasEffects } from "./effects.js";
import { UiStyleLowering } from "../compiler/ui-style-lowering.js";
import {
    INTRINSIC_FEATURES,
    intrinsicCallFeatures,
    IR_DOCUMENT_ROOTS,
} from "./intrinsics.js";
import {
    nodeParticleColumnWidths,
    type NodeParticleCamera,
    type NodeParticleColumn,
    type NodeParticleGraphSource,
} from "../pinned-node-particle.js";
import {
    PARTICLE_BUILD_OPTIONS,
    PARTICLE_2D_BRIDGE_REFUSALS,
    PARTICLE_BUILD_OPTIONS_REFUSAL,
    PARTICLE_SCALARS,
    particleBillboardCpp,
    particleBillboardSyncCpp,
    particleRegistrationCpp,
    recordParticleBillboard,
    recordParticleBillboardSync,
    recordParticleBlendModes,
    recordParticleRegistration,
    recordParticleSprite2D,
    particleSprite2DCpp,
    sprite2dDefaults,
    SPRITE2D_OPTIONS,
    type ParticleSprite2DOptions,
    recordParticleScalar,
    recordParticleStep,
    recordParticleTexture,
    requireOneParticleKind,
    type ParticleScalar,
} from "../compiler/intrinsics/particle.js";
import { pinnedDefaultFlag } from "../lowering/pinned-material-defaults.js";
import {
    TEXTURE_UV_PROPERTIES,
    TEXTURE_UV_REFUSALS,
} from "../lowering/standard-uv-transform-lowerer.js";
import {
    isTextLayoutNumber,
    loadTextFont,
    promoteLiveTextData,
    recordTextData,
    staticTextLayoutOptions,
    textDataCreationCpp,
} from "../compiler/intrinsics/text.js";
import type { StaticTextLayout } from "../pinned-text-data.js";
import {
    isDeterministicRandomRead,
    recordDeterministicRandomArrow,
    recordDeterministicRandomRestore,
} from "../compiler/deterministic-random.js";
import {
    libraryGlobal,
    libraryName,
    valueSymbolOf,
} from "../compiler/symbols.js";
import {
    auditsUiStyleValue,
    nativeUiStyleProperty,
} from "../compiler/ui-style-properties.js";
import {
    counterWrite,
    staticIndexLoopIterations,
    staticIndexLoopShape,
} from "../compiler/counted-loops.js";
import { MAX_STATIC_ITERATIONS } from "../compiler/static-expansion.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import { vectorLanes } from "./emit-engine.js";

/**
 * What an IR engine program reaches: its features (with their first sites)
 * and its scene composition, recorded through the entry compiler's owners
 * (`reachFeatureIn`, `SceneManifestRecorder`, `AssetRegistry`,
 * `compileAdaptations`) as the program runs its engine operations, in
 * order. The operations' facts
 * (features, scene mesh kinds, material families, light kinds) and scene
 * rules (`recordSceneLight`, `recordMeshMaterial`) are the shared engine
 * operations' (`src/engine-operations.ts`), which the entry compiler's
 * intrinsics follow too.
 */
export interface EngineReach {
    readonly features: Set<Feature>;
    readonly featureSites: Map<Feature, string>;
    readonly sceneManifest: SceneManifestRecorder;
    /** The assets the program packages, by registry key. */
    readonly assets: ReadonlyMap<string, CompileAsset>;
    readonly assetPayloads: Map<string, string>;
    /** The spellings of the operations' `prepared` arguments. */
    readonly prepared: ReadonlyMap<IrExpression, PreparedSpelling>;
    /**
     * The functions passed as callbacks the engine calls (each frame, or at
     * a scene's disposal), which the reach walked as running at a time and
     * a count generation does not know (`recordsNothingPerCall`):
     * emission spells no other as one.
     */
    readonly callbacks: ReadonlySet<IrFunction>;
    /** The calls whose whole spelling the reach prepared (`PreparedCall`). */
    readonly preparedCalls: ReadonlyMap<IrExpression, PreparedCall>;
    /**
     * The engine object a prepared call returns where its row names none
     * and the program holds this call's result (a `loadEnvironment` a
     * local cubemap copies from, `holdEnvironment`).
     */
    readonly heldResults: ReadonlyMap<IrExpression, EngineObjectKind | "value">;
    /**
     * The meshes constructed out of run order, by call: the runtime
     * profile each draws through (`runtimeMeshCreationCpp`).
     */
    readonly runtimeMeshes: ReadonlyMap<IrExpression, number>;
    /**
     * What emission spells a store the reach records from, by the store:
     * the diffuse texture's storage, whether a `receiveShadows`
     * mesh has a scene profile. Keyed by the store, not its value: a value
     * stays the program's (`prepared` would take it as generation's).
     */
    readonly storeSpellings: ReadonlyMap<IrExpression, StoreSpelling>;
    /**
     * The render textures tasks publish (`geomTask.geometryDepthTexture`),
     * by the read: emission spells one only where a texture slot
     * takes it (`EngineOperand.renderTexture`), as no program value holds
     * its native reference.
     */
    readonly taskTextures: ReadonlyMap<IrExpression, TaskTexture>;
    /**
     * The render targets tasks publish (a pass's `outputTexture`), by the
     * read: their location over the engine and the task's handle.
     */
    readonly taskTargets: ReadonlyMap<IrExpression, TaskTarget>;
    /** The engine's sample count `createEngine` names, the manifest's (`engineMsaaSamples`). */
    readonly engineMsaaSamples: 1 | 4 | undefined;
    /** What `createEngine`'s options set of the native engine's creation. */
    readonly engineCreation: IrEngineCreation;
    /**
     * The host page's markup and surface binding (`hostUiCpp`): a realm's,
     * before its entry; a scene engine's, once it is created.
     */
    readonly hostUi: readonly string[];
    /** Whether the engine's surface is a canvas element of its host page. */
    readonly pageSurface: boolean;
    /** The functions only prepared arguments reach (`absorbedFunctions`), which emission spells none of. */
    readonly absorbed: ReadonlySet<IrFunction>;
    /**
     * The parameters typed as any scene node every call passes one kind of
     * node (`sceneNodeKinds`), which emission reads as that node's handle.
     */
    readonly nodeParameterKinds: ReadonlyMap<
        IrLocal,
        "mesh" | "transform-node"
    >;
    /**
     * The parameters of an object type naming no engine object that every
     * call passes one kind of engine object, which emission reads as that
     * object.
     */
    readonly passedHandleParameters: ReadonlyMap<
        IrLocal,
        NonNullable<ReturnType<typeof engineHandleKind>>
    >;
    /** The stores by a key of several names, each name's (`keyedStore`), which emission selects by the key. */
    readonly keyedStores: ReadonlyMap<IrExpression, readonly KeyedStore[]>;
    /** Whether a live pure-2D binding draws from the seeded JS generator (`seed_random`, `js_data.hpp`). */
    readonly jsRandomReached: boolean;
    /** The program's adaptations for its ordered features. */
    adaptations(features: readonly Feature[]): CompileAdaptation[];
}

/**
 * The spellings the reach records by node, which emission spells once:
 * a node walked on several paths (a loop's iterations, a function's calls)
 * spells the same on each (`same`, its spelling compared), or refuses;
 * where a spelling cannot be compared, a second record refuses.
 */
/** A packaged fetch's response at generation (`documentValue`): its file's text. */
class FetchedText {
    constructor(readonly text: string) {}
}

class PathSpellings<K, V> extends Map<K, V> {
    constructor(
        private readonly site: (key: K) => ts.Node,
        private readonly spelled?: (value: V, key: K) => string,
    ) {
        super();
    }

    override set(key: K, value: V): this {
        const recorded = this.get(key);
        if (
            recorded !== undefined &&
            recorded !== value &&
            (!this.spelled ||
                this.spelled(recorded, key) !== this.spelled(value, key))
        )
            refuse(
                this.site(key),
                "An engine operation the reach walks on several paths (a loop's iterations, a function's calls), spelled differently on them, is not reached yet.",
            );
        return super.set(key, value);
    }
}

/**
 * A prepared call spelled over placeholders of its operands (`probedOperand`):
 * what generation decided of it, which two paths compare. One that refuses
 * over them compares with none.
 */
/** The feature an engine object's property read its property rule spells reaches. */
function helperReadFeature(
    owner: EngineObjectKind,
    name: string,
): Feature | undefined {
    return (
        helperHandleRead(owner, name, "", "") ??
        helperDataRead(owner, name, "", "") ??
        helperNumberRead(owner, name, "", "") ??
        helperPromiseRead(owner, name, "", "")
    )?.feature;
}

function probedCall(spell: PreparedCall, call: IrExpression): string {
    try {
        return spell(
            "engine",
            call.kind === "call"
                ? call.arguments.map((each, index) =>
                      probedOperand(each.value, `$${index}`),
                  )
                : [],
        );
    } catch (error) {
        if (!(error instanceof IrRefusal)) throw error;
        return `\0${unprobed++}`;
    }
}
let unprobed = 0;

/** An operand as a placeholder of its run-time spelling, shaped as its literal. */
function probedOperand(value: IrExpression, cpp: string): SpelledField {
    const read = unview(value);
    const fields = objectFields(value);
    return {
        cpp,
        number: () => `${cpp}:number`,
        boolean: () => `${cpp}:boolean`,
        text: () => `${cpp}:text`,
        typedArray: (element) => `${cpp}:${element}`,
        lanes: (count) =>
            Array.from({ length: count }, (_, index) => `${cpp}[${index}]`),
        fail: (message) => refuse(value.node, message),
        ...(read.kind === "array"
            ? {
                  elements: () =>
                      read.elements.map((element, index) =>
                          probedOperand(element.value, `${cpp}[${index}]`),
                      ),
              }
            : {}),
        ...(fields
            ? {
                  names: [...fields.keys()],
                  field: (name: string) => {
                      const field = fields.get(name);
                      return field && probedOperand(field, `${cpp}.${name}`);
                  },
              }
            : {}),
    };
}

/**
 * A load that reads its asset at generation: an asset the program's
 * public root does not hold (a page entry's, compiled without its page)
 * refuses at the load.
 */
function readingAsset<T>(site: ts.Node, read: () => T): T {
    try {
        return read();
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
        )
            refuse(
                site,
                "An asset a load reads at generation is not in the program's public root.",
            );
        throw error;
    }
}

/** A counted loop: its counter, its literal start and the count generation knows. */
interface CountedLoop {
    readonly counter: IrLocal;
    readonly start: number;
    readonly iterations: number;
}

/** What the reach knows of a value an engine operation made. */
type Reached =
    | { readonly kind: "engine" }
    /** An additional surface (`createSurface`), whose scenes sample at its own count. */
    | { readonly kind: "surface" }
    /** A scene node `cloneTransformNode` made. */
    | { readonly kind: "node-clone" }
    /** A custom-shader descriptor of its family (`spriteCustomShaderProgram`). */
    | {
          readonly kind: "sprite-custom-shader";
          readonly family: "sprite" | "billboard";
      }
    | {
          readonly kind: "scene";
          readonly value: Value;
          camera?: Reached;
          /** Whether it presents into an additional surface (`createSceneContext(surface)`). */
          readonly surface?: true;
      }
    /** A camera, by the factory that made it. */
    | { readonly kind: "camera"; readonly factory: string }
    | { readonly kind: "light"; readonly value: Value }
    /** A shadow generator, by its record (`SceneManifest.recordShadowGenerator`). */
    | { readonly kind: "shadow-generator"; readonly index: number }
    /** A post-process pass or composite, by its factory's name; a composite by its record too. */
    | {
          readonly kind: "post-process-task";
          readonly intrinsic: string;
          readonly composite?: PostProcessCompositeManifest;
      }
    /** A screen-space effect task, by its record (`decideScreenSpaceTask`). */
    | {
          readonly kind: "screen-space-task";
          readonly manifest: ScreenSpaceTaskManifest;
      }
    /** A geometry renderer task, by what it was asked to write. */
    | {
          readonly kind: "geometry-task";
          readonly manifest: GeometryOutputTaskManifest;
      }
    /** A `createSsaoTask` task, and the settings records it publishes (`SSAO_REACHED_RECORDS`). */
    | {
          readonly kind: keyof typeof SSAO_REACHED_RECORDS;
          readonly manifest: SsaoTaskManifest;
      }
    | { readonly kind: "mesh"; readonly sceneMeshIndex: number }
    /**
     * A scene's meshes, a run-time list, and one of them: a mesh no scene
     * record names, whose material is a loaded asset's
     * (`carriedMaterialFacts`). A proven walk's list holds its container's
     * meshes (`walk`); an element a loop over the walk's call itself
     * binds is every one of them in turn (`whole`, `assetWholeMeshList`).
     */
    | { readonly kind: "runtime-meshes"; readonly walk?: AssetMeshWalk }
    /**
     * A pool over a node clone's hierarchy (`createHierarchyInstancePool`):
     * its meshes, a loaded hierarchy's, are `runtime-meshes`.
     */
    | { readonly kind: "hierarchy-pool" }
    | {
          readonly kind: "runtime-mesh";
          readonly walk?: AssetMeshWalk;
          readonly whole?: true;
          /** The scene meshes it may be, where the run chooses among them. */
          readonly meshes?: readonly number[];
      }
    | { readonly kind: "material"; readonly value: Value }
    /**
     * A `loadEnvironment` result: its `.env` source, which a local cubemap
     * packs, and its call and options, whose load holds it where a local
     * cubemap copies from it (`heldEnvironment`).
     */
    | {
          readonly kind: "environment";
          readonly source: string;
          readonly call: IrExpression;
          readonly initializer: string;
      }
    /** A local-cubemap probe set: the plan its creation packed. */
    | { readonly kind: "pbr-local-probe-set"; readonly plan: LocalCubemapPlan }
    /** A frame-graph context (`createFrameGraphContext`), which its `frameGraph` is too. */
    | { readonly kind: "frame-graph-context" }
    /** A node material's block selection, the emitters generation composes (`selectedBlockEmitters`). */
    | {
          readonly kind: "node-block-loader";
          readonly blockEmitters: NonNullable<
              CompiledNodeMaterial["blockEmitters"]
          >;
      }
    /** A loaded container: a glTF one's packaged asset, whose generation facts the program's calls record. */
    | {
          readonly kind: "asset";
          readonly asset?: CompileAsset;
          /** The container among its document's (`recordGltfContainerLoad`). */
          readonly container?: number;
      }
    | {
          readonly kind: "texture";
          /** `stored`: a `bbl::StoredTexture` of either alternative, a loaded material's (`helperHandleRead`). */
          readonly storage: "file" | "pixels" | "render" | "stored";
          /** A pixels texture's baked producer and static size (`pixelsTexture`), which a particle system's atlas takes. */
          readonly pixels?: PixelsTextureSource;
          /** A file load whose source and options generation knows, which `processAreaLightTexture` replays. */
          readonly load?: AreaLightImageRequest;
      }
    /** `processAreaLightTexture`'s image. */
    | { readonly kind: "area-light-image" }
    /** A property animation clip generation consumed (`propertyAnimationClip`). */
    | { readonly kind: "animation-clip"; readonly clip: PropertyAnimationClip }
    /** A property animation group. */
    | { readonly kind: "property-animation-group" }
    /**
     * A clustered light container: whether a spot was created in it (the
     * composition's layout) and whether a scene's addition froze it, which
     * run order settles (`CLUSTERED_LIGHTS`).
     */
    | {
          readonly kind: "clustered-light-container";
          readonly state: { hasSpots: boolean; frozen: boolean };
      }
    /** `createMorphTargets`' result, which a mesh's `morphTargets` store attaches. */
    | { readonly kind: "morph-targets" }
    /** `createSkeleton`'s result, which a mesh's `skeleton` store attaches. */
    | { readonly kind: "scene-skeleton" }
    /** An animation group mask generation folded: its target names and mode. */
    | {
          readonly kind: "animation-group-mask";
          readonly names: readonly string[];
          readonly include: boolean;
      }
    /** `createRenderTargetTexture`'s result: its descriptor's signature. */
    | {
          readonly kind: "render-target-texture";
          readonly signature: RenderTargetSignature;
      }
    /** A render target, its descriptor's signature. */
    | {
          readonly kind: "render-target";
          readonly signature: RenderTargetSignature;
      }
    | { readonly kind: "sprite-layer"; readonly depth: string }
    /** `createRenderTask`'s task: whether its target is proven single-sample. */
    | { readonly kind: "render-task"; readonly singleSample: boolean }
    /** An effect render task's or a copy task's, which `buildFrameGraphTask` records again. */
    | { readonly kind: "effect-task" | "copy-task" }
    /** A scene's `imageProcessing`. */
    | { readonly kind: "image-processing" }
    /** A node-particle graph, a set generation builds, its systems, one of them. */
    | {
          readonly kind: "particle-graph";
          readonly graph: NodeParticleGraphSource;
      }
    /** A native set's emitter provider (`withNodeParticleEmitterProvider`): the build options it carries. */
    | {
          readonly kind: "particle-provider";
          readonly options: {
              readonly emitter: readonly [number, number, number];
              readonly textureBaseUrl?: string;
          };
      }
    | { readonly kind: "particle-set"; readonly set: number }
    | { readonly kind: "particle-systems"; readonly set: number }
    | {
          readonly kind: "particle-system";
          readonly set: number;
          readonly system: number;
      }
    /** A system's `buffer`: the frozen columns of that set and system. */
    | {
          readonly kind: "particle-buffer";
          readonly set: number;
          readonly system: number;
      }
    /** A physics debug viewer: its line material's variant (`reachPhysicsViewerMaterialProgram`) and its scene. */
    | {
          readonly kind: "physics-viewer";
          readonly variant: string;
          readonly scene: Reached | undefined;
      }
    /** A glTF container's `animationGroups`, and one of them: the engine's glTF groups, never a property group. */
    | { readonly kind: "gltf-animation-groups" | "gltf-animation-group" }
    /** A glTF container's `entities`, and one of them, by its container's asset and load (`container`). */
    | {
          readonly kind: "asset-entities" | "asset-entity";
          readonly asset?: CompileAsset;
          readonly container?: number;
      }
    /** A font `loadFont` loaded at generation (`loadTextFont`). */
    | {
          readonly kind: "text-font";
          readonly font: Exclude<ReturnType<typeof loadTextFont>, string>;
      }
    /** A pure-2D binding (`recordParticleSprite2D`), its request; a live one's bridges the scene names. */
    | {
          readonly kind: "particle-2d-binding";
          readonly request: number;
          readonly live: boolean;
      }
    /** A live binding's `bridges`, and one of them by index. */
    | { readonly kind: "particle-2d-bridges"; readonly request: number }
    | {
          readonly kind: "particle-2d-bridge";
          readonly request: number;
          readonly bridge: number;
      }
    /** A CSG solid of either version: generation's plan (`csg-sources.ts`), which an output's bake replays. */
    | { readonly kind: "csg-solid"; readonly plan: CsgSolidPlan }
    | { readonly kind: "csg2-solid"; readonly plan: Csg2SolidPlan }
    /** An array literal's elements (what `await Promise.all([...])` settles into). */
    | {
          readonly kind: "tuple";
          readonly values: readonly (Reached | undefined)[];
      }
    /** An object literal's fields, by name. */
    | {
          readonly kind: "record";
          readonly fields: ReadonlyMap<string, Reached | undefined>;
      }
    /**
     * The one instance of a program class its constructor, followed in
     * run order, made: the fields that constructor stored, by name.
     */
    | {
          readonly kind: "instance";
          readonly owner: IrClass;
          readonly fields: ReadonlyMap<string, Reached | undefined>;
      };

/** The operations on a mesh's thin-instance pool, which take a mesh the engine reach knows. */
const THIN_INSTANCE_OPERATIONS: ReadonlySet<string> = new Set([
    "setThinInstances",
    "setThinInstanceColors",
    "setThinInstanceCount",
    "setThinInstanceMatrix",
    "flushThinInstances",
    "enableThinInstanceGpuCulling",
    "addThinInstance",
    "removeThinInstance",
]);

/** The intrinsics creating an element of a tag. */
const CREATE_ELEMENT: readonly string[] = [
    "document.createElement",
    "Document.prototype.createElement",
];

/**
 * The tag, in lower case, of the element a local never reassigned holds
 * from its creation (`const sheet = document.createElement("style")`);
 * undefined for another value.
 */
function createdElementTag(expression: IrExpression): string | undefined {
    const read = unview(expression);
    const created =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    return created && creationTag(created);
}

/** The tag, in lower case, an element creation (`document.createElement("style")`) names. */
function creationTag(expression: IrExpression): string | undefined {
    const call = unview(expression);
    if (
        call.kind !== "call" ||
        call.callee.kind !== "intrinsic" ||
        !CREATE_ELEMENT.includes(call.callee.name)
    )
        return undefined;
    const [tag] = call.arguments;
    const known = tag && !tag.spread ? unview(tag.value) : undefined;
    return known?.kind === "constant" && typeof known.value === "string"
        ? known.value.toLowerCase()
        : undefined;
}

/**
 * The tag of the element a field holds where every store of a field of
 * that name, anywhere in the program, is a plain store of a creation of it
 * (`this._style = document.createElement("style")`) or of no element
 * (`null`, `undefined`), whose text store throws as the browser's does;
 * undefined otherwise.
 */
function fieldElementTag(program: IrProgram, name: string): string | undefined {
    const tags = new Set<string | undefined>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                (expression.kind === "assign" ||
                    expression.kind === "update") &&
                expression.target.kind === "property" &&
                expression.target.name === name
            ) {
                const stored =
                    expression.kind === "assign" &&
                    expression.operator === undefined
                        ? unview(expression.value)
                        : undefined;
                if (
                    stored?.kind === "constant" &&
                    (stored.value === null || stored.value === undefined)
                )
                    return;
                tags.add(
                    expression.kind === "assign" &&
                        expression.operator === undefined
                        ? creationTag(expression.value)
                        : undefined,
                );
            }
        });
    const [tag, ...others] = tags;
    return others.length === 0 ? tag : undefined;
}

/** Whether a value of `type` is an element, where it may be absent too (a store to it stores to the element, or throws). */
function isUiElement(checker: ts.TypeChecker, type: ts.Type): boolean {
    const symbol = checker.getNonNullableType(type).symbol;
    return symbol !== undefined && isUiElementHandleType(symbol);
}

/**
 * Whether an element's subtree is all retained elements, which a run-time
 * query walks: the element a never-reassigned local holds from its
 * creation, a local or a field whose every store creates one (or stores
 * none), or a page element (`pageElementId`), where every element whose
 * markup is lowered (`holders`), or the element a query finds it in, is
 * known, not it, and not inside it or inside an element other than these.
 * Its parents follow the program's child insertions (`CHILD_INSERTIONS`),
 * each element they insert, and each they insert into other than a
 * document root.
 */
function retainedSubtrees(
    program: IrProgram,
    checker: ts.TypeChecker,
    holders: readonly IrExpression[],
): (element: IrExpression) => boolean {
    type Identity = IrLocal | ts.Symbol;
    const fieldSymbol = (
        object: IrExpression,
        name: string,
    ): ts.Symbol | undefined => {
        const type = checker.getNonNullableType(object.type);
        return (
            type.isTypeParameter() ? (type.getConstraint() ?? type) : type
        ).getProperty(name);
    };
    // A field's or a local's every store creates an element or stores none.
    const created = new Map<Identity, boolean>();
    const store = (holder: Identity, value: IrExpression | undefined) => {
        const stored = value && unview(value);
        const creates =
            stored === undefined ||
            (stored.kind === "constant" &&
                (stored.value === null || stored.value === undefined)) ||
            creationTag(stored) !== undefined;
        created.set(holder, (created.get(holder) ?? true) && creates);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind !== "assign" &&
                    expression.kind !== "update"
                )
                    return;
                const target = expression.target;
                const holder =
                    target.kind === "local"
                        ? target.local
                        : target.kind === "property"
                          ? fieldSymbol(target.object, target.name)
                          : undefined;
                if (!holder) return;
                if (
                    expression.kind === "assign" &&
                    expression.operator === undefined
                )
                    store(holder, expression.value);
                else created.set(holder, false);
            },
            (statement) => {
                if (statement.kind === "declare")
                    store(statement.local, statement.initializer);
            },
        );
    const identity = (element: IrExpression): Identity | undefined => {
        const read = unview(element);
        if (read.kind === "local")
            return (!read.local.reassigned &&
                createdElementTag(read) !== undefined) ||
                created.get(read.local)
                ? read.local
                : undefined;
        const symbol =
            read.kind === "property"
                ? fieldSymbol(read.object, read.name)
                : undefined;
        return symbol && created.get(symbol) ? symbol : undefined;
    };
    // Each element's parents, "unknown" for one other than such an element
    // or a document root.
    const parents = new Map<Identity, Set<Identity | "unknown">>();
    let unknown = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                !CHILD_INSERTIONS.has(expression.callee.name)
            )
                return;
            const receiver = expression.callee.receiver;
            const into = receiver && unview(receiver);
            const documentRoot =
                into?.kind === "global" && IR_DOCUMENT_ROOTS.has(into.name);
            const parent = documentRoot
                ? undefined
                : receiver && identity(receiver);
            for (const argument of expression.arguments) {
                if (!isUiElement(checker, argument.value.type)) continue;
                const child = !argument.spread && identity(argument.value);
                if (!child) unknown = true;
                else if (!documentRoot)
                    parents.set(
                        child,
                        (parents.get(child) ?? new Set()).add(
                            parent ?? "unknown",
                        ),
                    );
            }
        });
    // A holder a query finds is inside the element it queries.
    const holderIdentities = holders.map((holder) => {
        const read = unview(holder);
        return read.kind === "call" &&
            read.callee.kind === "intrinsic" &&
            ELEMENT_QUERIES.has(read.callee.name) &&
            read.callee.receiver
            ? identity(read.callee.receiver)
            : identity(holder);
    });
    return (element) => {
        if (unknown) return false;
        const root = identity(element);
        if (!root && pageElementId(element) === undefined) return false;
        for (const holder of holderIdentities) {
            if (!holder) return false;
            const seen = new Set<Identity | "unknown">([holder]);
            for (const each of seen) {
                if (each === root || each === "unknown") return false;
                for (const parent of parents.get(each) ?? []) seen.add(parent);
            }
        }
        return true;
    };
}

/** What emission spells a recorded store from (`EngineReach.storeSpellings`). */
export type StoreSpelling =
    | {
          readonly kind: "diffuse-texture";
          readonly storage: Parameters<typeof standardDiffuseTexture>[0];
      }
    | { readonly kind: "receive-shadows"; readonly profiled: boolean }
    /**
     * A PBR texture prop's slot (`pbrTextureSlotProp`) on a loaded material;
     * with `view`, on any material, through its PBR view, a Standard record
     * ignoring it, as upstream.
     */
    | {
          readonly kind: "pbr-texture";
          readonly slot: PbrTextureSlot;
          readonly view?: true;
      }
    /** A plain post-process effect's settable option, its parameter slot. */
    | { readonly kind: "post-process-param"; readonly slot: number }
    /** A host page's link's `href`, whatever the element's declared type. */
    | { readonly kind: "link-href" }
    /** A composite's scalar, through its generated accessor (`compositeScalarCpp`). */
    | {
          readonly kind: "composite-scalar";
          readonly compositeIndex: number;
      }
    /** A frozen system's column the run writes (`nodeParticleColumnWriteCpp`). */
    | {
          readonly kind: "particle-column";
          readonly set: number;
          readonly system: number;
          readonly column: string;
          readonly index: number;
      }
    /** A frozen system's live count or capacity, read whole (`FROZEN_PARTICLE_READS.countCpp`). */
    | {
          readonly kind: "particle-frozen-count";
          readonly set: number;
          readonly system: number;
          readonly field: "alive" | "capacity";
      }
    /** A frozen system's column element, its index read at run time (`FROZEN_PARTICLE_READS.columnCpp`). */
    | {
          readonly kind: "particle-frozen-column";
          readonly set: number;
          readonly system: number;
          readonly column: string;
      }
    /** A frozen system's sprite sheet the run stores (`frozenParticleSheetCpp`), its cell indices `indices`. */
    | {
          readonly kind: "particle-sheet";
          readonly set: number;
          readonly system: number;
          readonly width: number;
          readonly height: number;
          readonly indices: IrExpression;
      }
    /** A live pure-2D bridge's simulated count, read whole (`particleSprite2DAliveCpp`). */
    | {
          readonly kind: "particle-2d-alive";
          readonly request: number;
          readonly bridge: number;
      }
    /** A live pure-2D bridge's origin lane (`particleSprite2DOriginCpp`). */
    | {
          readonly kind: "particle-2d-origin";
          readonly request: number;
          readonly bridge: number;
          readonly axis: 0 | 1;
      }
    /** `Math.random`'s override where native sets draw from it, or the built-in generator back (`restore`). */
    | { readonly kind: "random-override"; readonly restore: boolean }
    /** A native node-particle set's system scalar (`NATIVE_NODE_PARTICLES.scalarCpp`). */
    | {
          readonly kind: "native-particle-scalar";
          readonly set: number;
          readonly system: number;
          readonly name: string;
      }
    /** A screen-space task's setting (`SCREEN_SPACE_TASK.setting`). */
    | {
          readonly kind: "screen-space-setting";
          readonly field: string;
          readonly value: "boolean" | "number";
      }
    /** An SSAO record's setting (`SSAO_RECORD_FIELDS`), read or stored. */
    | {
          readonly kind: "ssao-setting";
          readonly record: SsaoRecord;
          readonly field: SsaoRecordField;
      }
    /**
     * An SSAO task's normal input: read, or stored as none, an attachment,
     * or a choice only run time makes between one and none.
     */
    | {
          readonly kind: "ssao-normal";
          readonly input: "read" | "none" | "attachment" | "choice";
      }
    /** A style declaration's store of a known value the entry compiler audits, audited. */
    | { readonly kind: "audited-style" }
    /** A glTF group's `mask` store of a mask generation folded. */
    | {
          readonly kind: "animation-group-mask";
          readonly names: readonly string[];
          readonly include: boolean;
      }
    /** A rect area light's `emissionTexture` store of the image `processAreaLightTexture` made. */
    | { readonly kind: "area-light-emission" }
    /** A glTF container's `entities`, its synthetic root alone (`gltfEntitiesSoleRoot`), read as a list. */
    | { readonly kind: "asset-entities" }
    /** A scene node's `name`, which the engine answers (`scene_node_name_value`). */
    | { readonly kind: "scene-node-name" }
    /** A material store a recursive walk makes only on a mesh (`recursiveMeshWalkStore`), on that mesh (`scene_node_mesh`). */
    | { readonly kind: "walked-mesh-material" }
    /** The `entities` a proven recursive fill loops over (`recursiveMeshFlattenFill`): its list filled from the container's packaged walk (`walk`, `demandMeshWalk`) in the loop's place. */
    | { readonly kind: "mesh-walk-fill"; readonly walk: number }
    /** A tracked material's PBR layer field (`PBR_TRACKED_LAYER_FIELDS`), its record field. */
    | { readonly kind: "tracked-layer-field"; readonly field: string }
    /** A `Texture2D`'s UV transform property (`TEXTURE_UV_PROPERTIES`): its record field, and its value when generation settles it (`invertY`). */
    | {
          readonly kind: "texture-uv";
          readonly record: string;
          readonly known?: boolean;
      }
    /** A material's `plugins` list folded at generation: the signature or index its attach names (`recordMaterialPluginList`). */
    | {
          readonly kind: "material-plugins";
          readonly signature: number;
          readonly members: readonly RunTimePluginMember[];
      }
    /** `setAttribute("style", known)`: its declarations, lowered at generation. */
    | { readonly kind: "style-attribute"; readonly declarations: string }
    /** An img's src store whose sources the reach packaged, its lowered source where generation knows it. */
    | { readonly kind: "image-source"; readonly literal?: string }
    /** A created `<style>` element's text: the statements that replace its rules with its sheet's. */
    | {
          readonly kind: "style-sheet";
          readonly statements: (
              engine: string,
              element: string,
          ) => readonly string[];
      }
    /** `registerScene` of a scene presenting into an additional surface (`SURFACE_SCENE_REGISTRATION`). */
    | { readonly kind: "surface-scene-registration" }
    /**
     * A store of strings generation knows, lowered at generation (an
     * `innerHTML`'s markup, `lowerUiStaticMarkup`; a style's `cssText`,
     * `lowerUiAttributeLiteral`): each string it may store and its
     * lowering, the one its run stores chosen at run time where there are
     * several (`stringAlternatives`).
     */
    | {
          readonly kind: "lowered-alternatives";
          readonly alternatives: readonly LoweredAlternative[];
      }
    /**
     * An `innerHTML` store of flat markup (`uiMarkupForm`'s): its known
     * text lowered at generation with a hole for each run-time operand,
     * each operand's text escaped into its hole at run time
     * (`ui_escape_rml`), as the entry compiler spells it.
     */
    | {
          readonly kind: "lowered-flat";
          /**
           * Whether it is a style's `cssText` (`lowerUiStyleTemplate`):
           * each operand's text joined in as it is, the element's style
           * attribute.
           */
          readonly style?: true;
          /** The lowering's fixed text and its holes, by operand order. */
          readonly chunks: readonly (string | number)[];
          readonly substitutions: readonly IrExpression[];
      }
    /**
     * An `innerHTML` store of markup creating form controls, which builds
     * retained elements (`spellAuthoredMarkup`): each markup it may store
     * and its element tree.
     */
    | {
          readonly kind: "authored-alternatives";
          readonly alternatives: readonly AuthoredAlternative[];
          /** The engine's link navigation, run before the first link (`linkNavigationInstallCpp`). */
          readonly linkNavigation: (engine: string) => string;
      }
    /**
     * A query of an element's known markup: the lowered elements it finds,
     * in document order; where a run chooses the markup, every element of
     * its alternatives, which `query` tests at run time.
     */
    | {
          readonly kind: "markup-query";
          readonly nodes: readonly UiMarkupElement[];
          readonly query?: UiMarkupQuery;
      }
    /** A run-time fetch's packaged candidates, spelled over the URL it selects by (`packagedFetchCpp`). */
    | {
          readonly kind: "packaged-fetch";
          readonly cpp: (selected: string) => string;
      };

/** A query of an element's known markup (`StoreSpelling`). */
export type MarkupQuerySpelling = Extract<
    StoreSpelling,
    { kind: "markup-query" }
>;

/** A markup an `innerHTML` store may store, and the element tree it creates. */
export interface AuthoredAlternative {
    readonly source: string;
    readonly nodes: readonly UiAuthoredMarkupNode[];
}

/** A string a store may store, and its lowering. */
export interface LoweredAlternative {
    readonly source: string;
    readonly lowered: string;
}

/** The library operations that change an element's children: its markup is then not all it holds. */
const CHILD_CHANGES: ReadonlySet<string> = new Set([
    "Node.prototype.appendChild",
    "Node.prototype.insertBefore",
    "Node.prototype.removeChild",
    "Node.prototype.replaceChild",
    "ParentNode.prototype.append",
    "ParentNode.prototype.prepend",
    "ParentNode.prototype.replaceChildren",
    "Element.prototype.insertAdjacentElement",
    "Element.prototype.insertAdjacentHTML",
    "Element.prototype.insertAdjacentText",
    "Element.prototype.setHTMLUnsafe",
]);

/** The library operations that insert their arguments as children: an element passed to one stays itself. */
const CHILD_INSERTIONS: ReadonlySet<string> = new Set([
    "Node.prototype.appendChild",
    "Node.prototype.insertBefore",
    "ParentNode.prototype.append",
    "ParentNode.prototype.prepend",
    "ParentNode.prototype.replaceChildren",
]);

/** The element queries a run-time walk of the retained tree answers (`ui_query_element`). */
const ELEMENT_QUERIES: ReadonlySet<string> = new Set([
    "ParentNode.prototype.querySelector",
    "ParentNode.prototype.querySelectorAll",
]);

/**
 * The element tree an `innerHTML` store of form controls creates
 * (`parseAuthoredMarkup`, the entry compiler's), each attribute lowered
 * as the entry compiler lowers it (`lowerUiAttributeLiteral`). A link of
 * this browsing context navigates, as `location.assign` does: in a window
 * application, whose page then reads its location at run time
 * (`RuntimeSearchParamsRequired`, which lowers the program again).
 */
function authoredMarkupNodes(
    html: string,
    context: UiStaticMarkupContext,
    location: { readonly realm: boolean; readonly runtime: boolean },
): UiAuthoredMarkupNode[] {
    const lower = (node: UiAuthoredMarkupNode): UiAuthoredMarkupNode => {
        if (node.kind !== "element") return node;
        const attributes = Object.fromEntries(
            node.attributes.map(({ name, value }) => [name, value]),
        );
        if (
            node.tag === "a" &&
            attributes.href !== undefined &&
            linksThisContext(attributes)
        ) {
            if (!location.realm)
                context.fail(
                    "with a link, which navigates the window, outside a window application is not reached yet.",
                );
            if (!location.runtime) throw new RuntimeSearchParamsRequired(true);
        }
        return {
            ...node,
            attributes: node.attributes.map(({ name, value }) => ({
                name,
                value: context.lowerUiAttributeLiteral(name, value),
            })),
            children: node.children.map(lower),
        };
    };
    return parseAuthoredMarkup(html, (message) => context.fail(message)).map(
        lower,
    );
}

/**
 * The id of a page element an expression looks up by a literal id
 * (`document.getElementById("id")`), in place or through the local, never
 * reassigned, it initializes, or through a helper returning the element
 * its parameter's id looks up (`element("id")`); undefined for another
 * expression.
 */
function pageElementId(expression: IrExpression): string | undefined {
    const lookup = heldValue(expression);
    if (lookup.kind !== "call" || lookup.arguments.some((each) => each.spread))
        return undefined;
    const helper = programCallee(lookup);
    const returned = helper && returnedLast(helper);
    const found = returned ? heldValue(returned.returned) : lookup;
    if (
        found.kind !== "call" ||
        found.callee.kind !== "intrinsic" ||
        (found.callee.name !== "document.getElementById" &&
            found.callee.name !== "Document.prototype.getElementById") ||
        found.arguments.length !== 1
    )
        return undefined;
    const argument = unview(found.arguments[0]!.value);
    const parameter =
        helper && argument.kind === "local"
            ? helper.parameters.findIndex(
                  (each) => each.local === argument.local && !each.rest,
              )
            : -1;
    const id = generationValue(
        helper ? (lookup.arguments[parameter]?.value ?? argument) : argument,
    );
    return typeof id === "string" && (!helper || parameter >= 0)
        ? id
        : undefined;
}

/**
 * Each `innerHTML` store of markup generation knows, lowered as the entry
 * compiler lowers it (`lowerUiStaticMarkup`), its elements numbered per
 * owner: the local holding an element from its creation, never
 * reassigned. A query of such an owner whose one store is all the content
 * the program gives it finds the markup's elements at generation
 * (`bbl::ui_query_markup`), as the entry compiler finds them: they are not
 * in the retained tree a run-time query walks, which answers only a query
 * of a created element no such markup may be inside (`retainedSubtrees`);
 * another element query refuses in a program storing markup. A link's
 * href or a store to the window's location navigates: the page then reads
 * its location at run time.
 */
function reachInnerMarkup(
    program: IrProgram,
    {
        checker,
        storeSpellings,
        lowering,
        location,
    }: {
        readonly checker: ts.TypeChecker;
        readonly storeSpellings: PathSpellings<IrExpression, StoreSpelling>;
        readonly lowering: (
            store: IrExpression,
            firstId: number,
        ) => UiStaticMarkupContext;
        /**
         * Whether the program is a window application, and reads its
         * location at run time; a link's navigation, where it does.
         */
        readonly location: {
            readonly realm: boolean;
            readonly runtime: boolean;
            readonly linkNavigation: (engine: string) => string;
            /** The host page's elements that have an id: each id's tag (`hostUiTags`). */
            readonly hostTags: ReadonlyMap<string, string>;
        };
    },
): void {
    const stores: (IrExpression & { kind: "assign" })[] = [];
    /** A navigation of the window: in a window application, whose page then reads its location at run time. */
    const navigates = (site: ts.Node): void => {
        if (!location.realm)
            refuse(
                site,
                "A navigation of the window (a link's href, a store to its location, location.assign) outside a window application is not reached yet.",
            );
        if (!location.runtime) throw new RuntimeSearchParamsRequired(true);
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (isWindowNavigation(expression, checker))
                navigates(expression.node);
            if (
                expression.kind !== "assign" ||
                expression.target.kind !== "property"
            )
                return;
            if (
                expression.target.name === "innerHTML" &&
                isUiElement(checker, expression.target.object.type)
            )
                stores.push(expression);
            // A host page's link looked up by its id is a link whatever its
            // declared type (`link-href`): its href store navigates.
            if (
                expression.target.name === "href" &&
                ["a", "area"].includes(
                    location.hostTags.get(
                        pageElementId(expression.target.object) ?? "",
                    ) ?? "",
                )
            ) {
                storeSpellings.set(expression, { kind: "link-href" });
                navigates(expression.node);
            }
        });
    if (stores.length === 0) return;
    // A flat markup a store builds, as the entry compiler's
    // `uiMarkupForm` takes it.
    const flatMarkup = (value: IrExpression) => flatString(value, uiMarkupHole);
    // Each store's markup: the one generation knows, else every markup it
    // may store (`stringAlternatives`).
    const alternativesOf = stringAlternatives(program);
    const markups = new Map(
        stores.map((store) => {
            const markup = generationValue(store.value);
            return [
                store,
                store.operator !== undefined
                    ? undefined
                    : typeof markup === "string"
                      ? [markup]
                      : alternativesOf(store.value),
            ] as const;
        }),
    );
    const flats = new Map(
        stores.flatMap((store) => {
            const flat =
                markups.get(store) === undefined && store.operator === undefined
                    ? flatMarkup(store.value)
                    : undefined;
            return flat ? [[store, flat] as const] : [];
        }),
    );
    // One browser session parses every known markup.
    parseHtmlFragments([
        ...[...markups.values()].flatMap((each) => each ?? []),
        ...[...flats.values()].map((flat) => flat.source),
    ]);
    const ownerOf = (object: IrExpression): IrLocal | undefined => {
        const read = unview(object);
        return read.kind === "local" &&
            !read.local.reassigned &&
            createdElementTag(read) !== undefined
            ? read.local
            : undefined;
    };
    // The owners whose markup creates form controls: retained elements,
    // which a run-time query walks.
    const authored = new Set<IrLocal>();
    // The elements whose markup is lowered, not retained.
    const loweredHolders: IrExpression[] = [];
    const owners = new Map<
        IrLocal,
        {
            stores: number;
            nextId: number;
            roots: readonly UiStaticMarkupNode[];
            /** Whether a run chooses its markup among several. */
            chosen: boolean;
        }
    >();
    for (const store of stores)
        refusalUnit(
            store.node,
            () => {
                if (store.target.kind !== "property") return;
                const flat = flats.get(store);
                const owner = ownerOf(store.target.object);
                if (flat && !createsFormControls(flat.source)) {
                    const known = owner && owners.get(owner);
                    const lowered = lowerUiStaticMarkup(
                        flat.source,
                        lowering(store, known?.nextId ?? 0),
                    );
                    if (owner)
                        owners.set(owner, {
                            stores: (known?.stores ?? 0) + 1,
                            nextId: lowered.nextId,
                            roots: [...lowered.roots],
                            chosen: false,
                        });
                    loweredHolders.push(store.target.object);
                    storeSpellings.set(store, {
                        kind: "lowered-flat",
                        chunks: uiMarkupChunks(lowered.rml),
                        substitutions: flat.substitutions,
                    });
                    return;
                }
                const markup =
                    markups.get(store) ??
                    refuse(
                        store.value.node,
                        `An innerHTML store of markup generation does not know, or of more than ${STRING_ALTERNATIVE_LIMIT} markups it knows, is not reached yet.`,
                    );
                if (markup.some(createsFormControls)) {
                    storeSpellings.set(store, {
                        kind: "authored-alternatives",
                        linkNavigation: location.linkNavigation,
                        alternatives: markup.map((html) => ({
                            source: html,
                            nodes: authoredMarkupNodes(
                                html,
                                lowering(store, 0),
                                location,
                            ),
                        })),
                    });
                    if (owner) authored.add(owner);
                    return;
                }
                const known = owner && owners.get(owner);
                // Each alternative's elements numbered after the previous one's.
                let nextId = known?.nextId ?? 0;
                const roots: UiStaticMarkupNode[] = [];
                const alternatives = markup.map((html) => {
                    const lowered = lowerUiStaticMarkup(
                        html,
                        lowering(store, nextId),
                    );
                    nextId = lowered.nextId;
                    roots.push(...lowered.roots);
                    return { source: html, lowered: lowered.rml };
                });
                if (owner)
                    owners.set(owner, {
                        stores: (known?.stores ?? 0) + 1,
                        nextId,
                        roots,
                        chosen: alternatives.length > 1,
                    });
                loweredHolders.push(store.target.object);
                storeSpellings.set(store, {
                    kind: "lowered-alternatives",
                    alternatives,
                });
            },
            () => undefined,
        );
    // Where each owner is given other content, or held where it may be
    // given some.
    const changed = new Map<IrLocal, { fn: IrFunction; node: ts.Node }[]>();
    let walked: IrFunction | undefined;
    const escapes = (value: IrExpression | undefined): void => {
        const owner = value && ownerOf(value);
        if (owner && walked)
            changed.set(owner, [
                ...(changed.get(owner) ?? []),
                { fn: walked, node: value.node },
            ]);
    };
    // An object literal's field holds an owner where the program may get
    // it back: a read of an element through a field of its name, or
    // through a key of an object other than an array.
    const fields: { name: string; value: IrExpression; fn: IrFunction }[] = [];
    const elementFieldReads = new Set<string>();
    let elementKeyReads = false;
    // Whether a query still sees an owner's markup: nothing changes the
    // owner, or every change comes after it in the function declaring the
    // owner, outside a loop the owner outlives.
    const unchangedAt = (owner: IrLocal, fn: IrFunction, query: ts.Node) => {
        const sites = changed.get(owner) ?? [];
        if (sites.length === 0) return true;
        if (fn !== owner.function) return false;
        const loop = ts.findAncestor(
            query,
            (node) =>
                node === fn.declaration || ts.isIterationStatement(node, false),
        );
        if (
            loop &&
            loop !== fn.declaration &&
            (owner.declaration.pos < loop.pos ||
                owner.declaration.end > loop.end)
        )
            return false;
        return sites.every(
            (site) => site.fn === fn && site.node.getStart() >= query.getEnd(),
        );
    };
    for (const fn of program.functions) {
        walked = fn;
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "assign") {
                    escapes(expression.value);
                    if (
                        expression.target.kind === "property" &&
                        ["textContent", "innerText", "outerHTML"].includes(
                            expression.target.name,
                        )
                    )
                        escapes(expression.target.object);
                } else if (expression.kind === "call") {
                    const callee = expression.callee;
                    const name =
                        callee.kind === "intrinsic" ? callee.name : undefined;
                    if (
                        name &&
                        CHILD_CHANGES.has(name) &&
                        callee.kind === "intrinsic"
                    )
                        escapes(callee.receiver);
                    if (!name || !CHILD_INSERTIONS.has(name))
                        for (const argument of expression.arguments)
                            escapes(argument.value);
                } else if (expression.kind === "array")
                    for (const element of expression.elements)
                        escapes(element.value);
                else if (
                    expression.kind === "new" ||
                    expression.kind === "new-intrinsic"
                )
                    for (const argument of expression.arguments)
                        escapes(argument.value);
                else if (expression.kind === "object")
                    expression.fields.forEach((value, index) =>
                        fields.push({
                            name: expression.layout.fields[index]!.name,
                            value,
                            fn,
                        }),
                    );
                else if (
                    expression.kind === "property" &&
                    isUiElement(checker, expression.type)
                )
                    elementFieldReads.add(expression.name);
                else if (
                    expression.kind === "element" &&
                    isUiElement(checker, expression.type) &&
                    !checker.isArrayLikeType(
                        checker.getNonNullableType(expression.object.type),
                    )
                )
                    elementKeyReads = true;
            },
            (statement) => {
                if (statement.kind === "declare")
                    escapes(statement.initializer);
                else if (statement.kind === "return") escapes(statement.value);
            },
        );
    }
    for (const field of fields)
        if (elementKeyReads || elementFieldReads.has(field.name)) {
            walked = field.fn;
            escapes(field.value);
        }
    let retainedSubtree: ((element: IrExpression) => boolean) | undefined;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                !ELEMENT_QUERIES.has(expression.callee.name)
            )
                return;
            const call = expression;
            const name = expression.callee.name;
            refusalUnit(
                call.node,
                () => {
                    const owner =
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.receiver
                            ? ownerOf(expression.callee.receiver)
                            : undefined;
                    // A query of retained elements walks them at run time.
                    if (owner && authored.has(owner)) return;
                    const markup = owner && owners.get(owner);
                    if (
                        !markup &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.receiver &&
                        (retainedSubtree ??= retainedSubtrees(
                            program,
                            checker,
                            loweredHolders,
                        ))(expression.callee.receiver)
                    )
                        return;
                    if (!markup)
                        refuse(
                            call.node,
                            "An element query in a program storing innerHTML markup, other than of the local holding an element created with known markup or of a created element no such markup may be inside, is not reached yet: the markup's elements are not in the retained tree a run-time query walks.",
                        );
                    if (
                        markup.stores !== 1 ||
                        !unchangedAt(owner, fn, call.node)
                    )
                        refuse(
                            call.node,
                            "Retained UI markup queries require innerHTML owned directly by the queried root.",
                        );
                    const [argument] = call.arguments;
                    const selector =
                        argument && !argument.spread
                            ? generationValue(argument.value)
                            : undefined;
                    if (typeof selector !== "string")
                        refuse(
                            call.node,
                            "A query selector generation does not know is not reached yet.",
                        );
                    const query = uiMarkupQuery(
                        selector,
                        uiSelectorId(selector),
                    );
                    if (!query)
                        refuse(
                            call.node,
                            `Retained UI querySelector selector '${selector}' is not lowered.`,
                        );
                    const nodes = uiMarkupElements(markup.roots).filter(
                        (node) => uiMarkupMatches(node, query),
                    );
                    const all = name.endsWith("All");
                    if (!all && nodes.length === 0)
                        refuse(
                            call.node,
                            `Retained UI querySelector('${selector}') requires a matching node in a complete static innerHTML subtree.`,
                        );
                    storeSpellings.set(
                        call,
                        markup.chosen
                            ? {
                                  kind: "markup-query",
                                  nodes: uiMarkupElements(markup.roots),
                                  query,
                              }
                            : {
                                  kind: "markup-query",
                                  nodes: all ? nodes : nodes.slice(0, 1),
                              },
                    );
                },
                () => undefined,
            );
        });
}

/**
 * What the engine reach records of a program. A function it follows per
 * call that the program also calls out of run order (`mixed`) is walked
 * out of run order at every call: the reach runs again with it
 * `unordered`, the refusals of the attempt dropped.
 */
export function engineReach(
    program: IrProgram,
    facts: EngineFacts,
    sourceFile: ts.SourceFile,
    options: IrEntryOptions,
    checker: ts.TypeChecker,
    compilerProgram: ts.Program,
    bakedTextures: BakedTextureCalls,
    bakedReadbacks: BakedReadbacks,
): EngineReach {
    const unorderedFunctions = new Set<IrFunction>();
    for (;;) {
        const mixed: IrFunction[] = [];
        const trial = trialRefusals(() =>
            reachOnce(
                program,
                facts,
                sourceFile,
                options,
                checker,
                compilerProgram,
                unorderedFunctions,
                mixed,
                bakedTextures,
                bakedReadbacks,
            ),
        );
        if (mixed.length === 0) {
            const reach = commitRefusals(trial);
            if (!reach) throw new Error("The engine reach stopped unrefused.");
            return reach;
        }
        for (const fn of mixed) unorderedFunctions.add(fn);
    }
}

function reachOnce(
    program: IrProgram,
    facts: EngineFacts,
    sourceFile: ts.SourceFile,
    options: IrEntryOptions,
    checker: ts.TypeChecker,
    compilerProgram: ts.Program,
    unorderedFunctions: ReadonlySet<IrFunction>,
    mixed: IrFunction[],
    bakedTextures: BakedTextureCalls,
    bakedReadbacks: BakedReadbacks,
): EngineReach {
    const fileName = options.fileName;
    const features = new Set<Feature>(["core"]);
    const featureSites = new Map<Feature, string>();
    const assets = new Map<string, CompileAsset>();
    const assetPayloads = new Map<string, string>();
    // Each spelling one per node, the same on every path the reach walks
    // it on (`walkIterations`, a function followed per call).
    const prepared = new PathSpellings<IrExpression, PreparedSpelling>(
        (each) => each.node,
        (spelling) =>
            typeof spelling === "string" ? spelling : spelling("engine"),
    );
    const heldResults = new Map<IrExpression, EngineObjectKind | "value">();
    const preparedCalls = new PathSpellings<IrExpression, PreparedCall>(
        (each) => each.node,
        probedCall,
    );
    const runtimeMeshes = new Map<IrExpression, number>();
    const storeSpellings = new PathSpellings<IrExpression, StoreSpelling>(
        (each) => each.node,
        (spelling) => JSON.stringify(spelling),
    );
    /** The PBR layer setters run on each material, in run order. */
    const materialLayers = new WeakMap<Reached, Set<PbrLayerSetterName>>();
    /** The layers `installPbrTracking` wrapped on each material it tracked: those set before it. */
    const trackedMaterials = new WeakMap<
        Reached,
        ReadonlySet<PbrLayerSetterName>
    >();
    const taskTextures = new Map<IrExpression, TaskTexture>();
    const taskTargets = new Map<IrExpression, TaskTarget>();
    const keyedStores = new Map<IrExpression, readonly KeyedStore[]>();
    /** Whether a live pure-2D binding draws from the seeded JS generator (the entry compiler's `reachJsRandom`). */
    let jsRandomReached = false;
    /**
     * `bridge.originPx[axis] = value` on a live binding's bridge, wherever
     * it runs: the mapping the generated registrar's per-frame sync reads
     * (`particleSprite2DOriginCpp`), its bridge read at generation alone.
     * Whether the store is one.
     */
    const particle2DOriginStore = (
        stored: IrExpression & { kind: "assign" },
        reachedOwner: (owner: IrExpression) => Reached | undefined,
    ): boolean => {
        if (stored.target.kind !== "element") return false;
        const origin = unview(stored.target.object);
        if (origin.kind !== "property" || origin.name !== "originPx")
            return false;
        const bridge = reachedOwner(origin.object);
        if (bridge?.kind !== "particle-2d-bridge") return false;
        if (stored.operator !== undefined)
            refuse(stored.node, PARTICLE_2D_BRIDGE_REFUSALS.operator);
        const axis = generationValue(stored.target.index);
        if (axis !== 0 && axis !== 1)
            return refuse(
                stored.target.index.node,
                PARTICLE_2D_BRIDGE_REFUSALS.axis,
            );
        runtimeConsumed.add(stored.target.object);
        storeSpellings.set(stored, {
            kind: "particle-2d-origin",
            request: bridge.request,
            bridge: bridge.bridge,
            axis,
        });
        return true;
    };
    /**
     * A particle buffer's read the run performs, wherever it runs, read
     * whole off what generation alone holds: a frozen system's live count
     * or capacity (`observeFrozenParticleCount`) or a column's element
     * (`observeFrozenParticleColumn`), its index read at run time; or
     * `bridge.system.buffer.alive` on a live binding's bridge, the
     * simulated count the generated registrar keeps
     * (`particleSprite2DAliveCpp`). Whether the read is one.
     */
    const particleBufferRead = (
        read: IrExpression,
        reachedOwner: (owner: IrExpression) => Reached | undefined,
    ): boolean => {
        const column =
            read.kind === "element" ? unview(read.object) : undefined;
        const columnBuffer =
            column?.kind === "property" &&
            Object.hasOwn(nodeParticleColumnWidths, column.name)
                ? reachedOwner(column.object)
                : undefined;
        if (
            read.kind === "element" &&
            column?.kind === "property" &&
            columnBuffer?.kind === "particle-buffer" &&
            !sceneManifest.reachedNodeParticles.sets[columnBuffer.set]?.native
        ) {
            const owner = {
                set: columnBuffer.set,
                system: columnBuffer.system,
            };
            observeFrozenParticleColumn(
                particleBake,
                owner,
                column.name as NodeParticleColumn,
                read.node,
            );
            reachedOwner(read.index);
            runtimeConsumed.add(read.object);
            storeSpellings.set(read, {
                kind: "particle-frozen-column",
                ...owner,
                column: column.name,
            });
            return true;
        }
        if (
            read.kind !== "property" ||
            (read.name !== "alive" && read.name !== "capacity")
        )
            return false;
        const counted = reachedOwner(read.object);
        if (
            counted?.kind === "particle-buffer" &&
            !sceneManifest.reachedNodeParticles.sets[counted.set]?.native
        ) {
            const owner = { set: counted.set, system: counted.system };
            observeFrozenParticleCount(
                particleBake,
                owner,
                read.name,
                read.node,
            );
            runtimeConsumed.add(read.object);
            storeSpellings.set(read, {
                kind: "particle-frozen-count",
                ...owner,
                field: read.name,
            });
            return true;
        }
        if (read.name !== "alive") return false;
        const buffer = unview(read.object);
        if (buffer.kind !== "property" || buffer.name !== "buffer")
            return false;
        const system = unview(buffer.object);
        if (system.kind !== "property" || system.name !== "system")
            return false;
        const bridge = reachedOwner(system.object);
        if (bridge?.kind !== "particle-2d-bridge") return false;
        runtimeConsumed.add(read.object);
        storeSpellings.set(read, {
            kind: "particle-2d-alive",
            request: bridge.request,
            bridge: bridge.bridge,
        });
        return true;
    };
    /**
     * Whether a value is one only generation holds (a parsed graph, a set a
     * bake built, a CSG2 solid, a live binding and its bridges): a local
     * holding it, declared with it or written with it, is generation's
     * alone (`generationLocals`).
     */
    const heldByGeneration = (reached: Reached | undefined): boolean =>
        reached?.kind === "particle-graph" ||
        reached?.kind === "particle-set" ||
        reached?.kind === "particle-system" ||
        reached?.kind === "particle-buffer" ||
        reached?.kind === "animation-clip" ||
        reached?.kind === "text-font" ||
        reached?.kind === "node-block-loader" ||
        reached?.kind === "csg-solid" ||
        reached?.kind === "csg2-solid" ||
        (reached?.kind === "particle-2d-binding" && reached.live) ||
        reached?.kind === "particle-2d-bridge";
    /** The writes of a local only generation holds (`heldByGeneration`), which erasure drops but for the operation the run still performs. */
    const generationAssigns = new Set<IrExpression>();
    /**
     * What every walk of a compute creation's call proves of what it is
     * passed (each path may pass other literals), which its spelling reads.
     */
    const computeShaderSites = new Map<
        IrExpression,
        {
            readonly keys: readonly string[];
            readonly programs: ComputeProgram[];
        }
    >();
    const storageBufferSites = new Map<
        IrExpression,
        {
            readonly kinds: Set<StorageDataKind>;
            readonly optionKeys: Set<string>;
        }
    >();
    const bindingSetSites = new Map<
        IrExpression,
        {
            readonly shapes: Map<string, ComputeBindingResource[]>;
            readonly partial: Set<string>;
            literals: number;
        }
    >();
    const storageTextureSites = new Map<
        IrExpression,
        { readonly keys: Set<string>; readonly samplerKeys: Set<string> }
    >();
    /**
     * A compute creation's spelling, recorded at its call's first walk: it
     * reads what every walk adds to its site, so each path spells the same.
     */
    const preparedOnce = (call: IrExpression, spell: PreparedCall): void => {
        if (!preparedCalls.has(call)) preparedCalls.set(call, spell);
    };
    /** The video producers the engine stage folded, by name (`createBakedVideo`'s operand). */
    const bakedVideoProducers = new Set<string>();
    /** Whether run order passed `initializeCsg2Async`. */
    let csg2Ready = false;
    /** The CSG2 solids `disposeCsg2` disposed. */
    const disposedSolids = new WeakSet<Reached>();
    /** A CSG2 solid an operation takes: generation's plan, live. */
    const liveSolid = (
        value: Reached | undefined,
        call: IrExpression,
    ): Reached & { kind: "csg2-solid" } =>
        value?.kind === "csg2-solid" && !disposedSolids.has(value)
            ? value
            : refuse(call.node, CSG2_SOLID_REFUSAL);
    /**
     * The CSG source mesh an argument names (`csgSourceCall`,
     * `csgSourceMesh`): the builder call proved unchanged, its options
     * read as the numbers generation knows.
     */
    const csgSource = (mesh: IrExpression) => {
        const named = unview(mesh);
        if (!ts.isIdentifier(named.node) && !ts.isCallExpression(named.node))
            return undefined;
        const builder = csgSourceCall(
            {
                unwrap: unwrapExpression,
                valueSymbol: (node) => valueSymbolOf(checker, node),
            },
            named.node,
        );
        const call =
            named.kind === "call"
                ? named
                : named.kind === "local" && !named.local.reassigned
                  ? localInitializer(named.local)
                  : undefined;
        const made = call && unview(call);
        if (!builder || !made || made.node !== builder) return undefined;
        const options = argument(made, 1);
        const read = options && unview(options);
        const number = (value: IrExpression): number | undefined => {
            const known = generationValue(value);
            return typeof known === "number" ? known : undefined;
        };
        return csgSourceMesh(
            engineCallName(made),
            !read
                ? { kind: "absent" }
                : read.kind === "object"
                  ? {
                        kind: "bag",
                        option: (name) => {
                            const field = objectField(read, name);
                            return field ? number(field) : "absent";
                        },
                    }
                  : { kind: "scalar", value: number(read) },
        );
    };
    /**
     * A CSG output call of either version (`createMeshFromCsg`:
     * `CSG_OUTPUT`; `createMeshFromCsg2` / `createMeshesFromCsg2`:
     * `CSG2_OUTPUT`): the solid's plan baked (`output.bake`), each output
     * a scene mesh from its packaged streams (`CSG_OUTPUT_MESH`) with its
     * slot's Standard material, spelled in output order.
     */
    const csgMeshes = (
        call: IrExpression,
        partitioned: boolean,
        args: readonly (Reached | undefined)[],
        output: {
            readonly defaultName: string;
            readonly nameRefusal: string;
            readonly bake: (
                name: string,
                materialCount: number | undefined,
                fail: (message: string) => never,
            ) => readonly {
                readonly name: string;
                readonly materialSlot?: number | undefined;
                readonly geometry: Parameters<typeof bakedMeshAsset>[1];
            }[];
        },
    ): Reached => {
        const fail = (message: string): never => refuse(call.node, message);
        const list = partitioned ? args[2] : undefined;
        if (partitioned && list?.kind !== "tuple")
            fail(CSG2_OUTPUT.materialListRefusal);
        const materials = (list?.kind === "tuple" ? list.values : []).map(
            (material) =>
                material?.kind === "material" && material.value.standardMaterial
                    ? material
                    : fail(CSG2_OUTPUT.standardRefusal),
        );
        const nameArgument = argument(call, partitioned ? 3 : 2);
        const known = nameArgument
            ? generationValue(nameArgument)
            : output.defaultName;
        const name =
            typeof known === "string" ? known : fail(output.nameRefusal);
        const outputs = output
            .bake(name, partitioned ? materials.length : undefined, fail)
            .map((baked) => {
                const material =
                    baked.materialSlot === undefined
                        ? undefined
                        : materials[baked.materialSlot];
                if (partitioned && !material)
                    fail(CSG2_OUTPUT.absentSlotRefusal);
                return {
                    name: baked.name,
                    slot: material ? baked.materialSlot : undefined,
                    asset: bakedMeshAsset(assetRegistry, baked.geometry),
                    sceneMeshIndex: CSG_OUTPUT_MESH.record(
                        sceneManifest,
                        material?.value,
                    ),
                };
            });
        preparedCalls.set(call, (engine, operands) => {
            const at = spelledOperand(call, "createMeshesFromCsg2", operands);
            const spelled = partitioned ? at(2).elements?.() : undefined;
            const meshes = outputs.map((output) => {
                const material =
                    output.slot === undefined
                        ? undefined
                        : (spelled?.[output.slot]?.cpp ??
                          fail(CSG2_OUTPUT.materialListRefusal));
                return `[&]() { const auto geometry = ${bakedGeometryCpp(output.asset)}; auto mesh = ${CSG_OUTPUT_MESH.meshCpp(engine, output.name, { positions: "geometry.positions", normals: "geometry.normals", indices: "geometry.indices", uvs: "geometry.uvs" })};${material ? ` ${CSG_OUTPUT_MESH.materialCpp(engine, "mesh", material)}` : ""} return mesh; }()`;
            });
            return partitioned
                ? `bbl::ir::engine_array(bbl::js::Array<bbl::MeshHandle>{${meshes.join(", ")}})`
                : meshes[0]!;
        });
        const meshes = outputs.map((output): Reached => ({
            kind: "mesh",
            sceneMeshIndex: output.sceneMeshIndex,
        }));
        return partitioned ? { kind: "tuple", values: meshes } : meshes[0]!;
    };
    /**
     * A store by a computed key (`SSAO_COMPUTED_KEY_STORE`): one named store
     * per name, each recorded as the property store it is, which emission
     * selects by the key at run time (`keyedStores`). Undefined for another
     * store, which emission refuses.
     */
    const keyedStore = (
        value: IrExpression,
    ): readonly KeyedStore[] | undefined => {
        if (keyedStores.has(value)) return keyedStores.get(value);
        if (
            value.kind !== "assign" ||
            value.operator !== undefined ||
            value.target.kind !== "element" ||
            (engineHandleKind(value.target.object.type) === undefined &&
                pinnedResourceValueKind(value.target.object.type) === undefined)
        )
            return undefined;
        const { object, index } = value.target;
        const receiver = unview(object);
        const store = SSAO_COMPUTED_KEY_STORE.names(
            {
                record: ssaoReachedRecord(runtimeValue(object))?.record,
                byName: receiver.kind === "local",
            },
            () => {
                const known = generationValue(index);
                return {
                    known: typeof known === "string" ? known : undefined,
                    type: index.type,
                };
            },
            (message) => refuse(index.node, message),
        );
        if (!store) return undefined;
        const stores = store.names.map((name): KeyedStore => ({
            ...value,
            target: { kind: "property", object, name },
        }));
        keyedStores.set(value, stores);
        return stores;
    };
    let engineMsaaSamples: 1 | 4 | undefined;
    let engineCreation: IrEngineCreation = {};
    /**
     * What generation consumes whole (a node-particle build or step, the
     * Math.random seed of a bake, a block loader's function): the
     * statements holding them, the locals holding what they made and the
     * loops unrolled for them, which the reach erases once it has walked
     * the program.
     */
    const generated = new Set<IrExpression>();
    const generationLocals = new Set<IrLocal>();
    /**
     * The option values generation consumes whole, which no run spells (a
     * node material's block loader): the program functions only they
     * reach are absorbed (`absorbedFunctions`).
     */
    const consumedOptions = new Set<IrExpression>();
    /** The stores each `markMaterialUboDirty` makes again first (`materialArrayRestores`). */
    const uboRestores = new Map<IrExpression, IrExpression[]>();
    const restoredMarks = new Set<IrExpression>();
    const unrolled = new Set<IrStatement>();
    /**
     * A uniform setter (`SHADER_UNIFORM_WRITE_LANES`) on a shader material
     * the reach knows, by a name generation knows: the write to the slot
     * generation resolves (`shaderUniformSlot`), as the entry compiler
     * writes it. Any other write stays by name, which the native runtime
     * resolves.
     */
    const uniformSlotWrite = (
        call: IrExpression,
        material: Reached | undefined,
        setter: keyof typeof SHADER_UNIFORM_WRITE_LANES,
    ): void => {
        const name = argument(call, 1);
        const known = name && generationValue(name);
        if (material?.kind !== "material") return;
        const variant = material.value.shaderVariant;
        if (variant === undefined || typeof known !== "string") return;
        const slot = shaderUniformSlot(
            sceneManifest,
            variant,
            known,
            SHADER_UNIFORM_WRITE_LANES[setter],
            call.node,
            (message) => refuse(call.node, message),
        );
        const sceneMaterialSlot = material.value.sceneMaterialSlot;
        // Lanes generation knows: an array literal's, or a Float32Array's
        // built from one, which stores each lane at float precision.
        const given = argument(call, 2);
        const read = given && unview(given);
        const source =
            read?.kind === "new-intrinsic" &&
            read.name === "Float32Array" &&
            read.arguments.length === 1 &&
            !read.arguments[0]!.spread
                ? read.arguments[0]!.value
                : read;
        const knownValue = source && generationValue(source);
        const lanes =
            slot.count > 1 &&
            isGenerationList(knownValue) &&
            knownValue.length === slot.count &&
            knownValue.every((lane) => typeof lane === "number")
                ? knownValue.map((lane) => floatLiteral(Number(lane)))
                : undefined;
        // A value typed as a tuple of exactly the uniform's lanes, read lane
        // by lane at run time.
        const typedLanes =
            slot.count > 1 &&
            given !== undefined &&
            fixedTupleElements(checker, checker.getNonNullableType(given.type))
                ?.length === slot.count;
        preparedCalls.set(call, (engine, [target, , value]) =>
            shaderUniformSlotWriteCpp(
                engine,
                target?.cpp ?? "",
                sceneMaterialSlot,
                slot.offset,
                lanes ??
                    (value
                        ? typedLanes && !value.elements
                            ? (
                                  value.lanes?.(slot.count) ??
                                  value.fail(
                                      `${setter}'s value is not held as an array here.`,
                                  )
                              ).map((lane) => `static_cast<float>(${lane})`)
                            : uniformComponentsFromBag(value, slot.count)
                        : refuse(call.node, `${setter} takes a value.`)),
            ),
        );
    };
    /**
     * `setShaderTexture` on a shader material whose program the reach
     * knows, by a name generation knows: the sampler slot its program
     * declares the name at (`shaderTextureSlot`), the entry compiler's;
     * otherwise the operation's run-time lookup by name.
     */
    const textureSlotWrite = (
        call: IrExpression,
        material: Reached | undefined,
    ): void => {
        const name = argument(call, 1);
        const known = name && generationValue(name);
        if (material?.kind !== "material") return;
        const variant = material.value.shaderVariant;
        if (variant === undefined || typeof known !== "string") return;
        const slot = shaderTextureSlot(
            sceneManifest,
            variant,
            known,
            call.node,
            (message) => refuse(call.node, message),
        );
        preparedCalls.set(call, (engine, [target, , texture]) =>
            shaderStoredTextureCpp(
                engine,
                target?.cpp ?? "",
                `${slot}u`,
                texture?.cpp ??
                    refuse(call.node, "setShaderTexture takes a texture."),
            ),
        );
    };
    /**
     * The sources an img's src store may select (the entry compiler's
     * `uiImageSourceCandidates`): a string generation knows, each arm's of
     * a choice, or a host element's dataset value no source writes
     * (`hostDatasetSource`); undefined otherwise.
     */
    const imageSources = (
        value: IrExpression,
    ): readonly string[] | undefined => {
        const known = generationValue(value);
        if (typeof known === "string") return [known];
        const read = unview(value);
        if (read.kind === "conditional") {
            const then = imageSources(read.then);
            const otherwise = imageSources(read.otherwise);
            return then && otherwise ? [...then, ...otherwise] : undefined;
        }
        if (read.kind !== "property") return undefined;
        const dataset = unview(read.object);
        const id =
            dataset.kind === "property" && dataset.name === "dataset"
                ? pageElementId(dataset.object)
                : undefined;
        const source =
            id === undefined
                ? undefined
                : hostDatasetSource(
                      {
                          checker,
                          unwrap: unwrapExpression,
                          sourceFiles: () => compilerProgram.getSourceFiles(),
                          options,
                      },
                      id,
                      read.name,
                  );
        return source === undefined ? undefined : [source];
    };
    /**
     * `setSubtreeVisible` on a scene node other than a mesh: the subtree's
     * call, whose kind the node's pinned type settles; its visibility a
     * boolean the native call takes as it is.
     */
    const subtreeVisible = (call: IrExpression): void => {
        const node = argument(call, 0);
        const visible = argument(call, 1);
        if (!node || !visible) return;
        if (!holdsOnly(visible.type, ["boolean"]))
            refuse(
                visible.node,
                "setSubtreeVisible's visibility is reached as a boolean only.",
            );
        // A mesh, or a scene node: a union of them (`Mesh | SceneNode`)
        // is a scene node, whose subtree the pin's call takes as well.
        const kinds = unionMembers(checker.getNonNullableType(node.type)).map(
            pinnedHandleKind,
        );
        if (kinds.every((kind) => kind === "mesh")) return;
        if (
            !kinds.every(
                (kind) =>
                    kind !== undefined &&
                    (kind === "mesh" || isSubtreeNodeKind(kind)),
            )
        )
            refuse(
                node.node,
                "setSubtreeVisible takes a mesh or a scene node the engine reach knows.",
            );
        reachFeature("scene:node-transforms", call.node);
        preparedCalls.set(call, (engine, [target, flag]) =>
            subtreeVisibleCpp(
                engine,
                (target?.handle
                    ? target.cpp
                    : target?.asHandle?.("scene-node")) ??
                    refuse(
                        call.node,
                        "setSubtreeVisible takes a scene node here.",
                    ),
                flag?.cpp ?? "",
                true,
            ),
        );
    };
    let registered = false;
    /** Whether run order reached `enablePbrLightmap` (`PBR_LIGHTMAP_REFUSALS.order`). */
    let pbrLightmapEnabled = false;
    /** Whether an identifier holds a scene, by its type (a lightmap walk's `scene.meshes`). */
    const holdsScene = (identifier: ts.Identifier): boolean =>
        engineHandleKind(checker.getTypeAtLocation(identifier)) === "scene";
    /** The `registerScene` calls, which a page canvas surface registers through the default render task. */
    const sceneRegistrations: ts.Node[] = [];
    let started = false;
    /** What the node-particle bake's records read: the IR decides run order itself. */
    const particleBake = {
        get sceneManifest() {
            return sceneManifest;
        },
        fail: (node: ts.Node, message: string): never => refuse(node, message),
        isRuntimeResourceConstruction: () => false,
    };
    /**
     * A node-particle graph: a JSON document generation knows, or a scene
     * module's export (or zero-argument factory) generation runs.
     */
    const particleGraph = (source: IrExpression): NodeParticleGraphSource => {
        const document = generationDocument(source);
        if (document !== UNKNOWN_AT_GENERATION) {
            const graph: unknown =
                typeof document === "string" ? JSON.parse(document) : document;
            if (!isPlainRecord(graph))
                return refuse(
                    source.node,
                    "A node-particle graph is a JSON object.",
                );
            return { kind: "literal", graph };
        }
        const read = unview(source);
        // A factory's arguments, the static JSON generation knows of each
        // (the entry compiler's `staticArgumentJson`); a URL a producer
        // draws travels as the producer, which the driver runs in the same
        // page before the build (`executedUrlLocal`).
        const urlArguments: {
            index: number;
            module: string;
            exportName: string;
        }[] = [];
        const args =
            read.kind === "call"
                ? read.arguments.map((argument, index) => {
                      const produced =
                          !argument.spread && executedUrlLocal(argument.value);
                      if (produced) {
                          urlArguments.push({ index, ...produced.reference });
                          return null;
                      }
                      return argument.spread
                          ? UNKNOWN_AT_GENERATION
                          : generationValue(argument.value);
                  })
                : undefined;
        const reference =
            read.kind === "call"
                ? args?.every((each) => each !== UNKNOWN_AT_GENERATION)
                    ? executedModule(read)
                    : undefined
                : ts.isExpression(read.node)
                  ? executedModuleReference(moduleReferences, read.node)
                  : undefined;
        if (!reference)
            return refuse(
                source.node,
                "A node-particle graph must be a static JSON literal or a module export this compiler can run at generation.",
            );
        // A produced URL is generation's alone: so is the call passing it.
        if (urlArguments.length > 0) consumedOptions.add(source);
        return {
            kind: "module",
            module: reference.module,
            exportName: reference.exportName,
            ...(args ? { args } : {}),
            ...(urlArguments.length > 0 ? { urlArguments } : {}),
        };
    };
    /**
     * A local a bounded URL producer's call initializes (`const url = await
     * producer()`, `executedUrlReference`): the producer, which the bake
     * driver runs; the local is generation's, its call and a revocation of
     * it erased (`executedUrlUses`).
     */
    const executedUrlLocal = (
        value: IrExpression,
    ):
        | {
              local: IrLocal;
              reference: {
                  readonly module: string;
                  readonly exportName: string;
              };
          }
        | undefined => {
        const read = unview(value);
        if (read.kind !== "local" || read.local.reassigned) return undefined;
        const initializer = localInitializer(read.local);
        const held = initializer && unview(initializer);
        const call = held?.kind === "await" ? unview(held.value) : held;
        if (
            call?.kind !== "call" ||
            !ts.isCallExpression(call.node) ||
            !ts.isIdentifier(call.node.expression)
        )
            return undefined;
        const reference = executedUrlReference(
            checker,
            call.node,
            call.node.expression,
        );
        if (typeof reference === "string") return refuse(call.node, reference);
        if (!reference) return undefined;
        generationLocals.add(read.local);
        return { local: read.local, reference };
    };
    /** A build's emitter and texture base URL, values generation knows. */
    const particleBuildOptions = (
        options: IrExpression | undefined,
    ): {
        emitter: readonly [number, number, number];
        textureBaseUrl?: string;
    } => {
        const object = options && unview(options);
        if (!options) return { emitter: [0, 0, 0] };
        if (object?.kind !== "object")
            return refuse(
                options.node,
                "A node-particle build's options are an object literal here.",
            );
        if (
            object.layout.fields.some(
                (field) => !PARTICLE_BUILD_OPTIONS.includes(field.name),
            )
        )
            refuse(options.node, PARTICLE_BUILD_OPTIONS_REFUSAL);
        const emitter = objectField(options, "emitter");
        const lanes = emitter && vectorLanes(generationValue(emitter));
        if (emitter && lanes?.length !== 3)
            refuse(
                emitter.node,
                "A node-particle build's emitter is an { x, y, z } generation knows.",
            );
        const base = objectField(options, "textureBaseUrl");
        const url = base && generationValue(base);
        if (base && typeof url !== "string")
            refuse(
                base.node,
                "A node-particle build's textureBaseUrl is a string generation knows.",
            );
        const [x = 0, y = 0, z = 0] = lanes ?? [];
        return {
            emitter: [x, y, z],
            ...(typeof url === "string" ? { textureBaseUrl: url } : {}),
        };
    };
    /** Whether the program creates a property animation group. */
    let propertyGroups = false;
    /** The scene value a reached operand is; undefined for another. */
    const sceneValue = (scene: Reached | undefined): Value | undefined =>
        scene?.kind === "scene" ? scene.value : undefined;
    /** Each registered scene's light topology, in registration order (`registerSceneTopology`). */
    const registeredTopologies: Array<Value["sceneTopologyState"]> = [];
    /**
     * How deep the reach walks code out of run order (`reachUnordered`):
     * there a record may be one of several the run makes (a mesh's
     * material in a loop's branches), which the manifest keeps together.
     */
    let unorderedDepth = 0;
    const sceneManifest = new SceneManifestRecorder({
        fail: (node, message) => refuse(node, message),
        failAtFile: (message) => refuse(sourceFile, message),
        refuseLoweredSite: (site, message) => refuse(site, message),
        hasFeature: (feature) => features.has(feature),
        hasRegisteredScene: () => registered,
        isInFrameCallback: () => false,
        isRuntimeCallback: () => false,
        isInRuntimeControlFlow: () => unorderedDepth > 0,
        sourceFile,
        admissions: { temporalRegisteredScenes: registeredTopologies },
        assets,
        engineLifecycle: { engineHasStarted: () => started },
    });

    /** Whether a text renderable was attached: its pipeline is settled from then on. */
    let textAttached = false;
    /**
     * Whether an operation of the program reached a feature only an
     * application realm holds (the realm frame's own `REALM_FEATURES`
     * aside): the entry compiler runs it as a window application too.
     */
    let operationRealm = false;
    let realmFrame = false;
    const reachFeature = (feature: Feature, site: ts.Node): void => {
        if (!realmFrame && featureRequiresApplicationRealm(feature))
            operationRealm = true;
        try {
            reachFeatureIn(
                { features, featureSites },
                {
                    // A realm program runs in an application realm.
                    workers: facts.realm,
                    entry: sourceFile,
                    entryName: fileName,
                    fail: (node, message) =>
                        refuse(node ?? sourceFile, message),
                },
                feature,
                site,
            );
        } catch (error) {
            // The entry compiler compiles again as a realm; the IR decides
            // whether a program is one (`EngineFacts.realm`) and refuses.
            if (!(error instanceof ApplicationRealmRequired)) throw error;
            refuse(
                site,
                `An operation reaching ${feature}, which only an application realm holds, in a program that is not one is not reached.`,
            );
        }
    };
    const fail = (node: ts.Node, message: string): never =>
        refuse(node, message);
    const assetContext = {
        assets,
        assetOutputs: new Map(),
        assetPayloads,
        cppString: stringLiteral,
        fail,
        options,
        hasFeature: (feature: Feature) => features.has(feature),
        isInRuntimeControlFlow: () => false,
        reachFeature: (feature: Feature, site: ts.Node | string | undefined) =>
            reachFeature(feature, typeof site === "object" ? site : sourceFile),
        sceneManifest,
        definiteCollectionMutation: () => true,
        features,
        frameCallbackDepth: 0,
        runtimeControlFlowDepth: 0,
    };
    const assetRegistry = new AssetRegistry(assetContext);
    /** What the text records read of the compilation (`TextRecordContext`). */
    // A font's URL resolves against the program's public root as a glTF's
    // does: the options carry it.
    const textRecords = {
        assetRegistry,
        assetPayloads,
        sceneManifest,
        options: { ...options, fileName },
    };
    const gltf: GltfContainerContext = {
        assetRegistry,
        assetPayloads,
        options,
        fail,
        reachFeature,
    };
    /** The retained style lowering the entry compiler's UI lowers with (`UiStyleLowering`). */
    const uiStyles = new UiStyleLowering({
        assetRegistry,
        // A refusal of the host page's markup is the entry's.
        attributeRefusalsTo: (_site, materialize) => materialize(),
        cppString: stringLiteral,
        fail,
        failAtFile: (message) => refuse(sourceFile, message),
        options: options.hostPage ? { hostPage: options.hostPage } : {},
        reachFeature,
        sourceFile,
    });
    const values = new Map<IrLocal, Reached>();
    /** Whether a property read may run a getter's code (`definesAccessors`). */
    const accessorReads = definesAccessors(program);
    /** The scenes the program creates, in run order. */
    const scenes: (Reached & { kind: "scene" })[] = [];
    /** A scene the program creates (`createSceneContext`, `createOverlayScene`). */
    const newScene = (surface = false): Reached => {
        const scene: Reached & { kind: "scene" } = {
            kind: "scene",
            value: {
                kind: "scene",
                cpp: `scene${scenes.length}`,
                sceneTopologyState: { lights: [] },
            },
            ...(surface ? { surface: true as const } : {}),
        };
        scenes.push(scene);
        return scene;
    };
    /** What `executedModuleReference` reads: the program's symbols and its file. */
    const moduleReferences: ExecutedModuleReferenceContext = {
        symbols: new CompilerSymbols(checker),
        options,
        unwrap: (expression) => unwrapExpression(expression),
        fail: (node, message) => refuse(node, message),
    };
    /** The module export a zero-argument call of a scene module names, which generation runs. */
    const executedModule = (call: IrExpression) =>
        ts.isCallExpression(call.node)
            ? executedModuleReference(moduleReferences, call.node.expression)
            : undefined;
    /**
     * A sprite atlas: drawn by a scene module's zero-argument export, which
     * generation runs and bakes, or an image at a URL generation knows.
     */
    const spriteAtlasAsset = (source: IrExpression): CompileAsset => {
        // The factory call first, as the entry compiler's
        // `registerSpriteAtlasAsset` takes it: also where generation folded
        // the call to the data URL it returns (`foldBrowserGeneratedStrings`).
        const drawn = unview(source);
        const reference = executedModule(drawn);
        if (reference) {
            if (
                ts.isCallExpression(drawn.node) &&
                drawn.node.arguments.length !== 0
            )
                refuse(
                    drawn.node,
                    "A drawn sprite atlas factory takes no arguments.",
                );
            return assetRegistry.registerAsset(
                spriteAtlasAssetSource(reference.module, reference.exportName),
                "sprite-atlas",
            );
        }
        const url = generationValue(source);
        if (typeof url === "string")
            return assetRegistry.registerAsset(url, "texture");
        return refuse(
            source.node,
            "loadSpriteAtlas takes a URL generation knows or a scene module's atlas factory.",
        );
    };
    /**
     * `createTexture2DFromPixels`'s pixels, a scene module's zero-argument
     * producer generation runs and bakes (`pixelsAssetSource`), prepared
     * as its packaged path, or a run-time Uint8Array, which engine emission
     * spells (`pixels`); and its sampler and sRGB options generation
     * knows, prepared as the entry compiler spells them.
     */
    const pixelsTexture = (
        call: IrExpression,
    ): PixelsTextureSource | undefined => {
        const pixels = argument(call, 1);
        if (!pixels)
            return refuse(
                call.node,
                "createTexture2DFromPixels takes its pixels.",
            );
        const produced = unview(pixels);
        // A zero-argument producer generation runs; one taking arguments
        // runs with the program, as its run-time pixels.
        const reference =
            produced.kind === "call" && produced.arguments.length === 0
                ? executedModule(produced)
                : undefined;
        // A baked producer's source and the size generation knows, which a
        // particle system's atlas partitions by (the entry compiler's
        // `pixelsTexture` record); run-time pixels carry none.
        let baked: { source: string; output: string } | undefined;
        if (produced.kind === "call" && reference) {
            const asset = assetRegistry.registerAsset(
                pixelsAssetSource(reference.module, reference.exportName),
                "pixels",
            );
            prepared.set(pixels, assetPathCpp(asset.output));
            baked = asset;
        } else if (
            libraryName(checker.getNonNullableType(pixels.type)) !==
            "Uint8Array"
        )
            refuse(
                pixels.node,
                "createTexture2DFromPixels takes a scene module's pixel producer generation runs or a Uint8Array.",
            );
        const [width, height] = [2, 3].map((index) => {
            const size = argument(call, index);
            return size && generationValue(size);
        });
        const source = (
            named: Record<string, string>,
        ): PixelsTextureSource | undefined =>
            baked && typeof width === "number" && typeof height === "number"
                ? {
                      source: baked.source,
                      asset: stringLiteral(baked.output),
                      width,
                      height,
                      options: named,
                  }
                : undefined;
        const options = argument(call, 4);
        if (!options) return source({});
        const known = generationValue(options);
        if (known === null || typeof known !== "object" || Array.isArray(known))
            return refuse(
                options.node,
                "createTexture2DFromPixels's options are not an object generation knows here.",
            );
        const fail = (message: string): never => refuse(options.node, message);
        const named = pixelsTextureNamedOptions(
            Object.entries(known).map(
                ([field, value]) =>
                    [
                        field,
                        typeof value === "string" || typeof value === "boolean"
                            ? value
                            : undefined,
                    ] as const,
            ),
            fail,
            "createTexture2DFromPixels",
        );
        prepared.set(options, pixelsTextureOptionsCpp(named, fail));
        return source(named);
    };
    /**
     * A render attachment's `samples`, 1 where it names none: the engine's
     * own (`engine.msaaSamples`) or a count of 1 or 4 generation knows.
     */
    const knownSampleCount = (
        value: IrExpression | undefined,
        site: ts.Node,
    ): 1 | 4 => {
        const count = value ? generationValue(value) : 1;
        return count === 1 || count === 4
            ? count
            : refuse(
                  value?.node ?? site,
                  "A render attachment's sample count is 1 or 4 generation knows here.",
              );
    };
    /**
     * A post-process pass's or composite's `outputTexture` read on what
     * the reach knows of its owner, recorded for emission (`taskTargets`).
     */
    const taskTargetRead = (
        owner: Reached | undefined,
        read: IrExpression & { kind: "property" },
    ): void => {
        if (
            owner?.kind === "post-process-task" &&
            read.name === "outputTexture"
        )
            taskTargets.set(read, postProcessOutputTargetCpp);
        // A screen-space task's output or stable target (`SCREEN_SPACE_TASK`).
        const intrinsic =
            owner?.kind === "screen-space-task"
                ? owner.manifest.intrinsic
                : undefined;
        if (
            intrinsic &&
            SCREEN_SPACE_TASK.targetCpp("", intrinsic, "", read.name)
        )
            taskTargets.set(
                read,
                (engine, task) =>
                    SCREEN_SPACE_TASK.targetCpp(
                        engine,
                        intrinsic,
                        task,
                        read.name,
                    ) ?? refuse(read.node, `${read.name} is no target here.`),
            );
    };
    /**
     * A composite's scalar a program reads or writes at `site`, where the
     * entry compiler finds its accessor pair (`compositeScalarAccessors`):
     * recorded, its accessor spelled there; false for another member.
     */
    const compositeScalar = (
        composite: PostProcessCompositeManifest,
        name: string,
        site: IrExpression,
    ): boolean => {
        if (
            !compositeScalarAccessors(composite.intrinsic, [name]).some(
                (accessor) => accessor.property === name,
            )
        )
            return false;
        sceneManifest.recordCompositeScalarAccess(composite, name);
        storeSpellings.set(site, {
            kind: "composite-scalar",
            compositeIndex: composite.compositeIndex,
        });
        return true;
    };
    /** A slot's value read out of run order: a render target a task publishes is recorded (`taskTargetRead`). */
    const slotTarget = (value: IrExpression): void => {
        const read = unview(value);
        if (read.kind === "property")
            taskTargetRead(runtimeValue(read.object), read);
    };
    /**
     * The render texture a task publishes that a slot's value reads
     * (`geomTask.geometryDepthTexture`), recorded for emission to spell
     * there (`taskTextures`); undefined for another value.
     */
    const taskTexture = (value: IrExpression): TaskTexture | undefined => {
        const read = unview(value);
        const owner =
            read.kind === "property" ? runtimeValue(read.object) : undefined;
        const texture =
            read.kind !== "property"
                ? undefined
                : owner?.kind === "geometry-task"
                  ? geometryTaskTexture(owner.manifest, read.name, (message) =>
                        refuse(read.node, message),
                    )
                  : owner?.kind === "ssao-task" && read.name === "outputTexture"
                    ? SSAO_OUTPUT_TEXTURE
                    : undefined;
        if (texture) taskTextures.set(read, texture);
        return texture;
    };
    /**
     * An SSAO input a geometry renderer task's attachment fills (a normal or
     * velocity input), checked as a colour slot; with `choice`, a choice
     * only run time makes between one and none (`checked ? normals :
     * undefined`), as the entry compiler's `compileNormalInput` takes it.
     */
    const ssaoGeometryInput = (
        value: IrExpression,
        what: string,
        choice: boolean,
    ): { attachment: GeometryTextureTypeName; known: boolean } => {
        const read = unview(value);
        const absent = (arm: IrExpression) => {
            const known = generationValue(arm);
            return known === undefined || known === null;
        };
        const arm =
            choice &&
            read.kind === "conditional" &&
            absent(read.then) !== absent(read.otherwise)
                ? absent(read.then)
                    ? read.otherwise
                    : read.then
                : undefined;
        const input = arm ?? value;
        const attachment =
            taskTexture(input)?.facts.geometryAttachment ??
            refuse(
                input.node,
                `${what} must be a geometry renderer task's attachment.`,
            );
        renderTextureSlot(input, what, {
            sampling: "color",
            sources: ["geometry"],
        });
        return { attachment, known: arm === undefined };
    };
    /**
     * A render-texture slot's value (`describe`), checked as the entry
     * compiler's `compileRenderTextureValue` checks it: a render target, or
     * a texture a task publishes (`taskTextures`).
     */
    const renderTextureSlot = (
        value: IrExpression,
        describe: string,
        slot: RenderTextureSlot,
    ): void => {
        slotTarget(value);
        const texture = taskTexture(value);
        if (!texture && pinnedHandleKind(value.type) !== "render-target")
            refuse(
                value.node,
                `${describe} is a render target or a texture a task publishes here.`,
            );
        compileRenderTextureValue(
            { fail: (node, message) => refuse(node, message) },
            value.node,
            texture
                ? { kind: "render-texture", cpp: "", ...texture.facts }
                : { kind: "render-target", cpp: "" },
            describe,
            slot,
        );
    };
    /** A slot taking a render target (`describe`): a texture a task publishes is none. */
    const renderTargetSlot = (value: IrExpression, describe: string): void => {
        slotTarget(value);
        if (
            pinnedHandleKind(value.type) !== "render-target" ||
            taskTexture(value)
        )
            refuse(value.node, `${describe} is a render target.`);
    };
    /** The render-target options of a task descriptor that name a target, a task's texture none. */
    const namedTargets = (
        options: IrExpression,
        descriptor: TaskDescriptor,
    ): ReadonlySet<string> =>
        new Set(
            descriptor.names.filter((each) => {
                const value = objectField(options, each);
                if (value) slotTarget(value);
                return (
                    value !== undefined &&
                    pinnedHandleKind(value.type) === "render-target" &&
                    !taskTexture(value) &&
                    descriptor.namesTarget(each)
                );
            }),
        );
    /**
     * A render target's descriptor generation knows, as the entry compiler
     * spells it (`renderTargetOptionsCpp` over the shared tables): fixed
     * extents or the engine's surface, and a sample count of 1 or 4 generation knows, a colour format
     * named or the engine's own (`engine.format`), a depth format.
     */
    const renderTargetDescriptor = (
        bag: IrExpression,
        /**
         * A `{ width, height }` lane generation does not know, spelled at
         * run time (`renderTargetDimensionCpp`); refused without it.
         */
        runTimeExtent?: (name: "width" | "height") => string,
    ): {
        cpp: string;
        signature: RenderTargetSignature;
        surfaceSized: boolean;
        runTimeSized: boolean;
    } => {
        const object = unview(bag);
        if (object.kind !== "object")
            return refuse(
                bag.node,
                "A render target's descriptor is not an object literal here.",
            );
        for (const option of object.layout.fields)
            if (!RENDER_TARGET_OPTION_NAMES.includes(option.name))
                refuse(bag.node, RENDER_TARGET_OPTIONS_REFUSAL);
        const tables = {
            fail: (node: ts.Node, message: string) => refuse(node, message),
        };
        const field = (name: string) => objectField(bag, name);
        const text = (name: string) => {
            const value = field(name);
            if (!value) return undefined;
            const known = generationValue(value);
            if (typeof known !== "string")
                refuse(
                    value.node,
                    `A render target's ${name} is a string generation knows here.`,
                );
            return { key: known, node: value.node };
        };
        const compare = text("depthCompare");
        const clear = field("depthClearValue");
        if (
            clear &&
            generationValue(clear) !==
                pinnedDepthClearValue(sharedPinnedContext())
        )
            refuse(
                clear.node,
                "Render targets require the pinned default depthClearValue.",
            );
        const count = knownSampleCount(field("samples"), bag.node);
        const size = field("size");
        const sized = size && unview(size);
        const fixed =
            sized?.kind === "object" &&
            sized.layout.fields.every(
                (each) => each.name === "width" || each.name === "height",
            );
        // The engine itself sizes a target to its surface: no extents of
        // its own, as the entry compiler's `renderTargetSize` reads it.
        const surfaceSized =
            sized?.kind === "local" &&
            values.get(sized.local)?.kind === "engine";
        let runTimeSized = false;
        const extent = (name: "width" | "height"): string => {
            if (surfaceSized) return "0u";
            const lane = fixed && size ? objectField(size, name) : undefined;
            const value = lane && generationValue(lane);
            if (
                lane &&
                value === UNKNOWN_AT_GENERATION &&
                runTimeExtent &&
                holdsOnly(lane.type, ["number"])
            ) {
                runTimeSized = true;
                return runTimeExtent(name);
            }
            if (
                typeof value !== "number" ||
                !Number.isInteger(value) ||
                value <= 0 ||
                value > 0xffff_ffff
            )
                return refuse(
                    size?.node ?? bag.node,
                    "A render target's size is { width, height } generation knows here.",
                );
            return `${value}u`;
        };
        const format = field("format");
        const read = format && unview(format);
        const owner =
            read?.kind === "property" && read.name === "format"
                ? unview(read.object)
                : undefined;
        const surfaceFormat =
            owner?.kind === "local" &&
            values.get(owner.local)?.kind === "engine";
        const color = format && !surfaceFormat ? text("format") : undefined;
        const depth = text("dFormat");
        return {
            cpp: renderTargetOptionsCpp({
                samples: `${count}u`,
                hasColor: format !== undefined,
                hasDepth: depth !== undefined,
                width: extent("width"),
                height: extent("height"),
                depthCompare:
                    compare &&
                    tableEntry(
                        tables,
                        renderTargetDepthCompare(),
                        compare.key,
                        compare.node,
                    ),
                colorFormat:
                    color &&
                    tableEntry(
                        tables,
                        renderTargetColorFormat,
                        color.key,
                        color.node,
                    ),
                depthFormat:
                    depth &&
                    tableEntry(
                        tables,
                        renderTargetDepthFormat,
                        depth.key,
                        depth.node,
                    ),
            }),
            signature: {
                hasColor: format !== undefined,
                ...(depth ? { depthFormat: depth.key } : {}),
                samples: count,
            },
            surfaceSized,
            // Read after \`cpp\` spelled the extents.
            runTimeSized,
        };
    };
    /**
     * A post-process pass or composite of the pin's effect tables, as the
     * entry compiler decides it (`decidePostProcessTask`,
     * `decidePostProcessComposite`): recorded in reach order, its
     * descriptor's textures, target and camera spelled at run time.
     */
    const postProcessCall = (name: string, call: IrExpression): Reached => {
        if (postProcessEffect(name)?.internal)
            refuse(
                call.node,
                `'${name}' is a composite's own pass, not a scene entry point.`,
            );
        const options =
            argument(call, 0) ??
            refuse(call.node, `${name} takes its descriptor.`);
        for (const feature of frameGraphTaskFeatures(
            argument(call, 2) !== undefined,
        ))
            reachFeature(feature, call.node);
        const descriptor = reachedTaskDescriptor(options, pinnedEnumArgument);
        for (const texture of ["sourceTexture", ...postProcessTextures(name)]) {
            const value = objectField(options, texture);
            if (value)
                renderTextureSlot(value, `Frame-graph ${texture}`, {
                    sampling: "color",
                });
        }
        const targets = namedTargets(options, descriptor);
        const spellings = (operands: readonly SpelledField[]) =>
            spelledTaskDescriptor(
                spelledOperand(call, name, operands)(0),
                targets,
            );
        if (postProcessEffect(name)) {
            const decided = decidePostProcessTask(
                descriptor,
                name,
                sceneManifest.postProcessTasks.length,
            );
            sceneManifest.recordPostProcessTask(decided.manifest);
            preparedCalls.set(call, (engine, operands) =>
                postProcessTaskCpp(engine, decided.cpp(spellings(operands))),
            );
            return { kind: "post-process-task", intrinsic: name };
        }
        const decided = decidePostProcessComposite(
            descriptor,
            name,
            sceneManifest.postProcessComposites.length,
        );
        sceneManifest.recordPostProcessComposite(decided.manifest, call.node);
        preparedCalls.set(call, (engine, operands) =>
            postProcessCompositeCpp(
                engine,
                decided.manifest.compositeIndex,
                decided.cpp(spellings(operands)),
            ),
        );
        return {
            kind: "post-process-task",
            intrinsic: name,
            composite: decided.manifest,
        };
    };
    /**
     * A screen-space effect task, as the entry compiler decides it
     * (`decideScreenSpaceTask`): recorded in reach order, its textures,
     * camera and light spelled at run time.
     */
    const screenSpaceCall = (name: string, call: IrExpression): Reached => {
        const options =
            argument(call, 0) ??
            refuse(call.node, `${name} takes its descriptor.`);
        if (argument(call, 2) === undefined)
            refuse(
                call.node,
                `${name} without a scene is not supported: ${SCREEN_SPACE_TASK.sceneRequired}`,
            );
        for (const feature of frameGraphTaskFeatures(true))
            reachFeature(feature, call.node);
        reachFeature(SCREEN_SPACE_TASK.feature, call.node);
        for (const texture of [
            "sourceTexture",
            "depthTexture",
            "targetTexture",
        ]) {
            const value = objectField(options, texture);
            if (value) renderTargetSlot(value, `${name}'s ${texture}`);
        }
        const descriptor = reachedTaskDescriptor(options, pinnedEnumArgument);
        const targets = namedTargets(options, descriptor);
        const decided = decideScreenSpaceTask(
            descriptor,
            name,
            sceneManifest.screenSpaceTasks.length,
        );
        sceneManifest.recordScreenSpaceTask(decided.manifest);
        preparedCalls.set(call, (engine, operands) =>
            SCREEN_SPACE_TASK.cpp(
                engine,
                decided.manifest.taskIndex,
                decided.cpp(
                    spelledTaskDescriptor(
                        spelledOperand(call, name, operands)(0),
                        targets,
                    ),
                ),
            ),
        );
        return { kind: "screen-space-task", manifest: decided.manifest };
    };
    let pbrMaterialCalls = 0;
    /**
     * `createPbrMaterial`'s props: the values generation knows, and the
     * ones emission evaluates at run time (`PbrRunTimeProps`): the textures,
     * the program's own, attached after creation, and an array literal's
     * base colour channels. The props the emission does not finish yet
     * refuse.
     */
    const pbrMaterialValues = (
        props: IrExpression | undefined,
    ): {
        options: PbrMaterialOptionValues;
        runTime: PbrRunTimeProps;
        plugins?: { readonly list: IrExpression; readonly held: string };
    } => {
        // No props are the empty props, as the entry compiler reads them.
        const fields =
            props === undefined
                ? new Map<string, IrExpression>()
                : (objectFields(props) ??
                  refuse(
                      props.node,
                      "createPbrMaterial's props are not an object literal here.",
                  ));
        const field = (name: string) => fields.get(name);
        for (const [option, value] of fields) {
            if (
                !(PBR_MATERIAL_OPTION_NAMES as readonly string[]).includes(
                    option,
                )
            )
                refuse(
                    value.node,
                    `createPbrMaterial has no reached option '${option}'.`,
                );
        }
        // Locals of the creation's own block, one set per call.
        const prefix = `pbr_props_${pbrMaterialCalls++}`;
        const bindings: PbrRunTimeProps["bindings"] = [];
        const textures: PbrSlotTextures = {
            baseColor: undefined,
            orm: undefined,
            normal: undefined,
        };
        const slots = [
            ["baseColorTexture", "baseColor"],
            ["ormTexture", "orm"],
            ["normalTexture", "normal"],
        ] as const;
        for (const [name, slot] of slots) {
            const texture = field(name);
            if (!texture) continue;
            // The slot takes the texture whole, whatever made it
            // (`set_pbr_texture`); an absent one is the pin's white.
            if (pinnedHandleKind(texture.type) !== "texture")
                refuse(
                    texture.node,
                    `createPbrMaterial's ${name} is a texture here.`,
                );
            const local = `${prefix}_${name}`;
            bindings.push({
                field: name,
                statement: (value) => `const auto& ${local} = ${value.cpp};`,
            });
            textures[slot] = local;
        }
        const number = (name: string) => {
            const value = field(name);
            if (!value) return undefined;
            const known = generationValue(value);
            if (typeof known !== "number" || !Number.isFinite(known))
                return refuse(
                    value.node,
                    `createPbrMaterial's ${name} is a finite number generation knows here.`,
                );
            return { cpp: floatLiteral(known), value: known };
        };
        // A uniform the material's block reads (`decidePbrMaterialOptions`):
        // generation's number, or one bound at run time from its field, which
        // the composition row then leaves to the pin's default, as the entry
        // compiler's.
        const uniform = (name: string) => {
            const value = field(name);
            if (!value) return undefined;
            const known = generationValue(value);
            if (typeof known === "number" && Number.isFinite(known))
                return { cpp: floatLiteral(known), value: known };
            if (
                known !== UNKNOWN_AT_GENERATION ||
                !holdsOnly(value.type, ["number"])
            )
                return refuse(
                    value.node,
                    `createPbrMaterial's ${name} is a finite number here.`,
                );
            const local = `${prefix}_${name}`;
            bindings.push({
                field: name,
                statement: (spelled) =>
                    `const double ${local} = ${spelled.number?.() ?? spelled.fail(`createPbrMaterial's ${name} is not held as a number here.`)};`,
            });
            return { cpp: `static_cast<float>(${local})`, value: undefined };
        };
        const flag = (name: string) => {
            const value = field(name);
            if (!value) return undefined;
            const known = generationValue(value);
            if (typeof known !== "boolean")
                return refuse(
                    value.node,
                    `createPbrMaterial's ${name} is a boolean generation knows here.`,
                );
            return known;
        };
        const doubleSided = flag("doubleSided");
        const environmentIntensity = number("environmentIntensity");
        const normalTextureScale = number("normalTextureScale");
        const baseColorFactor = pbrBaseColorFactor(
            field("baseColorFactor"),
            prefix,
            bindings,
        );
        const options: PbrMaterialOptionValues = {
            hasBaseColorTexture: field("baseColorTexture") !== undefined,
            ...(field("normalTexture")
                ? {
                      normalTexture: normalTextureScale
                          ? { scale: normalTextureScale.cpp }
                          : {},
                  }
                : {}),
            ...(baseColorFactor ? { baseColorFactor } : {}),
            metallicFactor: uniform("metallicFactor"),
            roughnessFactor: uniform("roughnessFactor"),
            directIntensity: uniform("directIntensity"),
            environmentIntensity,
            // The props' own number, which the material keeps for a read.
            environmentIntensityProperty:
                environmentIntensity &&
                doubleLiteral(environmentIntensity.value),
            alpha: number("alpha"),
            alphaBlend: flag("alphaBlend") ?? false,
            reflectance: uniform("reflectance"),
            occlusionStrength: number("occlusionStrength"),
            metallicF0Factor: number("_metallicF0Factor"),
            doubleSided:
                doubleSided === undefined
                    ? undefined
                    : doubleSided
                      ? "true"
                      : "false",
            enableSpecularAA: flag("enableSpecularAA") ?? false,
            usePhysicalLightFalloff: flag("usePhysicalLightFalloff") ?? true,
        };
        // The plugin list, held for its plugins' run-time members.
        const list = field("plugins");
        const held = `${prefix}_plugins`;
        if (list)
            bindings.push({
                field: "plugins",
                statement: (value) =>
                    evaluatedOnceCpp(
                        "const bbl::ir::Value",
                        held,
                        value.boxed?.() ??
                            value.fail(
                                "createPbrMaterial's plugins are not held as a value here.",
                            ),
                    ),
            });
        return {
            options,
            runTime: { bindings, textures },
            ...(list ? { plugins: { list, held } } : {}),
        };
    };
    /**
     * `createPbrMaterial`'s `plugins`, an array literal of plugin objects
     * the program's values name (`pluginSite`), the parameters of the
     * creation's function at what its call site passes
     * (`callSiteArgument`): the list folded at generation and recorded on
     * the material's row; after creation, its signature attached, then
     * each plugin's textures and uniform writer, the plugin object's own,
     * in the pin's plugin order. Returns that attach.
     */
    const pbrMaterialPlugins = (
        call: IrExpression,
        plugins: { readonly list: IrExpression; readonly held: string },
        material: Value,
    ): ((engine: string, created: string) => string) => {
        const { list, held } = plugins;
        const array = unview(list);
        if (
            array.kind !== "array" ||
            array.elements.some((each) => each.spread)
        )
            return refuse(
                list.node,
                "createPbrMaterial's plugins are an array literal here.",
            );
        const sites = new Map<ts.Node, PluginSite>();
        for (const element of array.elements) {
            const site = pluginSite(element.value, (parameter) =>
                callSiteArgument(call, parameter),
            );
            if (!site)
                return refuse(
                    element.value.node,
                    "A plugin other than an object literal the program's values name is not reached yet.",
                );
            sites.set(
                unwrapExpression(element.value.node as ts.Expression),
                site,
            );
        }
        const folded = foldMaterialPluginList(
            materialPluginFold(checker, compilerProgram, list.node, sites),
            list.node as ts.Expression,
            "pbr",
        );
        const signature = recordMaterialPluginList(
            sceneManifest,
            material,
            folded,
        );
        reachFeature("material:plugin-index", list.node);
        const members = runTimePluginMembers(folded);
        if (members.some((member) => member.samplers.length > 0))
            reachFeature("material:plugin-textures", list.node);
        return (engine, created) =>
            pluginListAttachCpp(engine, created, signature, members, held);
    };
    /**
     * A node material's graph from its options: an inline JSON string, or
     * the module export generation runs (`executedModuleReference`); its
     * `textures`, an object literal of Texture2D storage keyed by the
     * binding names the graph reads them under; its `blockLoader`
     * (`nodeBlockEmitters`), which generation consumes; its shadow
     * generators (`nodeMaterialShadowLights`). Any other option refuses.
     */
    /**
     * The value a local holds where `read` reads it, from its declaration
     * on in the block declaring it (`documentValue`): a fetched response
     * or a primitive it never reassigns holds its initializer's; another
     * follows the plain assignments of the local and the direct member
     * writes of a parsed record, under conditions generation knows, up to
     * the statement holding the read. `UNKNOWN_AT_GENERATION` where
     * another statement writes or reads it.
     */
    const localDocument = (
        read: IrExpression & { kind: "local" },
        env: ReadonlyMap<IrLocal, unknown>,
    ): unknown => {
        const { local } = read;
        if (local.captured) return UNKNOWN_AT_GENERATION;
        const declaring = (
            block: IrBlock,
        ): { block: IrBlock; index: number } | undefined => {
            for (const [index, statement] of block.statements.entries()) {
                if (statement.kind === "declare" && statement.local === local)
                    return { block, index };
                for (const nested of nestedBlocks(statement)) {
                    const found = declaring(nested);
                    if (found) return found;
                }
            }
            return undefined;
        };
        const found = declaring(local.function.body);
        const declaration = found?.block.statements[found.index];
        if (declaration?.kind !== "declare" || !declaration.initializer)
            return UNKNOWN_AT_GENERATION;
        let result = documentValue(declaration.initializer, env);
        if (
            result === UNKNOWN_AT_GENERATION ||
            (!local.reassigned &&
                (result instanceof FetchedText ||
                    typeof result !== "object" ||
                    result === null))
        )
            return result;
        const holds = (statement: IrStatement): boolean => {
            let held = false;
            walker((value) => {
                if (value === read) held = true;
            }).block({ statements: [statement] });
            return held;
        };
        const touches = (statement: IrStatement, reads: boolean): boolean => {
            let touched = false;
            walker((value) => {
                if (
                    (reads &&
                        value.kind === "local" &&
                        value.local === local) ||
                    ((value.kind === "assign" || value.kind === "update") &&
                        value.target.kind === "local" &&
                        value.target.local === local)
                )
                    touched = true;
            }).block({ statements: [statement] });
            return touched;
        };
        const refers = (statement: IrStatement): boolean =>
            touches(statement, true);
        let reached = false;
        const follow = (statements: readonly IrStatement[]): boolean => {
            for (const statement of statements) {
                if (reached) return true;
                if (statement.kind === "block") {
                    if (!follow(statement.body.statements)) return false;
                    continue;
                }
                if (statement.kind === "if" && refers(statement)) {
                    const test = documentValue(statement.test, env);
                    if (
                        test === UNKNOWN_AT_GENERATION ||
                        test instanceof FetchedText
                    )
                        return false;
                    const branch = test ? statement.then : statement.otherwise;
                    if (branch && !follow(branch.statements)) return false;
                    continue;
                }
                if (holds(statement)) {
                    reached = true;
                    return true;
                }
                const assignment =
                    statement.kind === "expression" &&
                    statement.value.kind === "assign" &&
                    statement.value.operator === undefined
                        ? statement.value
                        : undefined;
                if (
                    assignment?.target.kind === "local" &&
                    assignment.target.local === local
                ) {
                    result = documentValue(assignment.value, env);
                    if (result === UNKNOWN_AT_GENERATION) return false;
                    continue;
                }
                const owner =
                    assignment?.target.kind === "property"
                        ? unview(assignment.target.object)
                        : undefined;
                if (
                    assignment?.target.kind === "property" &&
                    owner?.kind === "local" &&
                    owner.local === local
                ) {
                    const member = documentValue(assignment.value, env);
                    if (
                        member === UNKNOWN_AT_GENERATION ||
                        !writeDocumentMember(
                            result,
                            assignment.target.name,
                            member,
                        )
                    )
                        return false;
                    continue;
                }
                // A primitive has no alias a read could change it through.
                if (
                    touches(
                        statement,
                        typeof result === "object" && result !== null,
                    )
                )
                    return false;
            }
            return true;
        };
        return follow(found!.block.statements.slice(found!.index + 1))
            ? result
            : UNKNOWN_AT_GENERATION;
    };

    /**
     * What a value is at generation as a document sink reads it
     * (`staticDocument`), in a function whose parameters `env` binds:
     * a fetch of a packaged URL (`FetchedText`), its `text()`, JSON
     * parsed and stringified, an await of a program function's last
     * returned value, a local's value (`localDocument`), or what
     * `generationValue` knows.
     */
    const documentValue = (
        expression: IrExpression,
        env: ReadonlyMap<IrLocal, unknown>,
    ): unknown => {
        const value = unview(expression);
        if (value.kind === "local")
            return env.has(value.local)
                ? env.get(value.local)
                : localDocument(value, env);
        if (value.kind === "await") return documentValue(value.value, env);
        if (
            value.kind !== "call" ||
            value.arguments.some((each) => each.spread)
        )
            return generationValue(expression);
        const args = value.arguments.map((each) => each.value);
        const only = (): unknown =>
            args.length === 1
                ? documentValue(args[0]!, env)
                : UNKNOWN_AT_GENERATION;
        const { callee } = value;
        if (callee.kind === "intrinsic")
            switch (callee.name) {
                case "fetch": {
                    const url = only();
                    if (typeof url !== "string") return UNKNOWN_AT_GENERATION;
                    const candidate = packagedFetchCandidate(
                        { assetRegistry, options },
                        url,
                    );
                    return candidate.output
                        ? new FetchedText(
                              packagedBodyText(
                                  options,
                                  candidate.logicalSource,
                              ),
                          )
                        : UNKNOWN_AT_GENERATION;
                }
                case "Body.prototype.text": {
                    const response =
                        callee.receiver && args.length === 0
                            ? documentValue(callee.receiver, env)
                            : undefined;
                    return response instanceof FetchedText
                        ? response.text
                        : UNKNOWN_AT_GENERATION;
                }
                case "JSON.parse": {
                    const text = only();
                    return typeof text === "string"
                        ? parsedDocument(text, (message) =>
                              refuse(value.node, message),
                          )
                        : UNKNOWN_AT_GENERATION;
                }
                case "JSON.stringify": {
                    const document = only();
                    return document === UNKNOWN_AT_GENERATION ||
                        document instanceof FetchedText
                        ? UNKNOWN_AT_GENERATION
                        : JSON.stringify(document);
                }
                default:
                    return generationValue(expression);
            }
        // What generation knows of a call reading no bound parameter, else
        // a function returning once, at its end.
        let bindsRead = false;
        walker((each) => {
            if (each.kind === "local" && env.has(each.local)) bindsRead = true;
        }).expression(value);
        const known = bindsRead
            ? UNKNOWN_AT_GENERATION
            : generationUrl(expression);
        if (known !== UNKNOWN_AT_GENERATION) return known;
        const called = programCallee(value);
        const last = called?.body.statements.at(-1);
        let returns = 0;
        if (called)
            walker(
                () => undefined,
                (statement) => {
                    if (statement.kind === "return") returns++;
                },
            ).block(called.body);
        if (
            !called ||
            called.generator ||
            returns !== 1 ||
            last?.kind !== "return" ||
            !last.value ||
            called.parameters.some((parameter) => parameter.rest)
        )
            return generationValue(expression);
        const bound = new Map<IrLocal, unknown>(
            called.parameters.map((parameter, index) => [
                parameter.local,
                args[index]
                    ? documentValue(args[index], env)
                    : UNKNOWN_AT_GENERATION,
            ]),
        );
        return documentValue(last.value, bound);
    };

    /**
     * The document a graph option is at generation, as the entry
     * compiler's `staticDocumentText` proves it: what `generationDocument`
     * knows, or packaged text with the local JSON edits generation follows
     * (`documentValue`). The run still fetches, parses and writes;
     * generation reads only the bytes the pinned compiler must see.
     */
    const staticDocument = (source: IrExpression): unknown => {
        const known = generationDocument(source);
        if (known !== UNKNOWN_AT_GENERATION) return known;
        const document = documentValue(source, new Map());
        return document instanceof FetchedText
            ? UNKNOWN_AT_GENERATION
            : document;
    };

    const nodeMaterialDocument = (
        bag: IrExpression | undefined,
        site: ts.Node,
    ): CompiledNodeMaterial => {
        const object = bag && unview(bag);
        if (object?.kind !== "object")
            return refuse(
                bag?.node ?? site,
                "A node material requires its graph through an inline 'json' option.",
            );
        let json: IrExpression | undefined;
        let hasInstances: boolean | undefined;
        let blockLoader: Pick<
            CompiledNodeMaterial,
            "blockEmitters" | "pinnedBlockLoader"
        > = {};
        let shadowGenerators: IrExpression | undefined;
        let shadowLightIndices: IrExpression | undefined;
        const textureNames: string[] = [];
        for (const [index, field] of object.layout.fields.entries()) {
            const value = object.fields[index];
            if (!value) continue;
            if (field.name === "json") json = value;
            else if (field.name === "textures")
                textureNames.push(...nodeMaterialTextureNames(value));
            else if (field.name === "blockLoader") {
                blockLoader = nodeBlockLoader(value);
                consumedOptions.add(value);
            } else if (field.name === "shadowGenerators")
                shadowGenerators = value;
            else if (field.name === "shadowLightIndices")
                shadowLightIndices = value;
            else if (field.name === "hasInstances") {
                const known = generationValue(value);
                if (typeof known !== "boolean")
                    refuse(
                        value.node,
                        "A node material's hasInstances flag is a static boolean.",
                    );
                hasInstances = known;
            } else
                refuse(
                    value.node,
                    `A node material's '${field.name}' option is not reached yet.`,
                );
        }
        if (!json)
            return refuse(
                object.node,
                "A node material requires its graph through 'json'.",
            );
        const common = {
            textureNames,
            shadowLights: nodeMaterialShadowLights(
                shadowGenerators,
                shadowLightIndices,
            ),
            ...blockLoader,
            ...(hasInstances === undefined ? {} : { hasInstances }),
        };
        const document = staticDocument(json);
        const graph: unknown =
            typeof document === "string" ? JSON.parse(document) : document;
        if (graph !== UNKNOWN_AT_GENERATION) {
            // Generation reads the graph: a document it decoded included.
            consumedOptions.add(json);
            if (!isPlainRecord(graph))
                refuse(
                    json.node,
                    "A node material JSON document must be an object.",
                );
            return { kind: "literal", graph, ...common };
        }
        const reference = ts.isExpression(json.node)
            ? executedModuleReference(moduleReferences, json.node)
            : undefined;
        if (!reference)
            return refuse(
                json.node,
                "A node material graph must be a static JSON string or a module export this compiler can run at generation.",
            );
        return { kind: "module", ...reference, ...common };
    };

    /**
     * A node material's `shadowGenerators`, an array literal of the
     * generators the reach knows, each paired with its light's slot
     * (`nodeShadowLight`), checked against the `shadowLightIndices` a
     * call names.
     */
    const nodeMaterialShadowLights = (
        generators: IrExpression | undefined,
        indices: IrExpression | undefined,
    ): NodeShadowLight[] => {
        if (!generators) {
            if (indices)
                refuse(
                    indices.node,
                    "A node material's shadowLightIndices names the lights of its shadowGenerators, which this call does not pass.",
                );
            return [];
        }
        // The literal itself, or the one a path binds a parameter to.
        const list = literalOf(generators) ?? unview(generators);
        if (
            list.kind !== "array" ||
            list.elements.some((element) => element.spread)
        )
            return refuse(
                generators.node,
                "A node material's shadowGenerators requires a generation-known generator list.",
            );
        const known = indices && generationValue(indices);
        const named =
            known === undefined || known === UNKNOWN_AT_GENERATION
                ? undefined
                : knownList(known);
        if (indices && named?.length !== list.elements.length)
            refuse(
                indices.node,
                "A node material's shadowLightIndices must name one light per shadow generator.",
            );
        return list.elements.map((element, position) => {
            const generator = runtimeValue(element.value);
            if (generator?.kind !== "shadow-generator")
                return refuse(
                    element.value.node,
                    "A node material's shadowGenerators takes the generator a filter factory returned.",
                );
            const lightIndex = named?.[position];
            if (lightIndex !== undefined && typeof lightIndex !== "number")
                refuse(
                    indices?.node ?? generators.node,
                    "A node material's shadowLightIndices are compile-time numbers: the composed fragment names its bindings by the light's slot.",
                );
            return nodeShadowLight(
                sceneManifest,
                generator.index,
                generators.node,
                lightIndex,
                (message) => refuse(indices?.node ?? generators.node, message),
            );
        });
    };
    /**
     * A node material's `blockLoader`: the pin's geometry loader
     * (`PINNED_GEOMETRY_BLOCK_LOADER`, which owns its registry fallback), a
     * selection `createNodeMaterialBlockLoader` made, or a program function
     * that is a closed switch over pinned block modules
     * (`closedSwitchBlockEmitters`), as the entry compiler reads it.
     */
    const nodeBlockLoader = (
        loader: IrExpression,
    ): Pick<CompiledNodeMaterial, "blockEmitters" | "pinnedBlockLoader"> => {
        if (
            ts.isIdentifier(loader.node) &&
            moduleReferences.symbols.babylonImportName(loader.node) ===
                PINNED_GEOMETRY_BLOCK_LOADER
        )
            return { pinnedBlockLoader: "geometry" };
        const selection = runtimeValue(loader);
        if (selection?.kind === "node-block-loader")
            return { blockEmitters: selection.blockEmitters };
        const declaration = callbackFunction(loader)?.declaration;
        if (declaration && isSupportedFunction(declaration)) {
            // The local a function declaration binds goes with it: only
            // generation reads it (`eraseGenerated`).
            const read = unview(loader);
            if (read.kind === "local") generationLocals.add(read.local);
            return {
                blockEmitters: closedSwitchBlockEmitters(
                    checker,
                    declaration,
                    refuse,
                ),
            };
        }
        return refuse(
            loader.node,
            "A node material's blockLoader is a selection createNodeMaterialBlockLoader made or a closed switch over pinned block modules.",
        );
    };
    /**
     * A node material's `textures`: an object literal's names, each a
     * texture held as Texture2D storage, as the entry compiler admits them;
     * pixel buffers and render attachments refuse.
     */
    const nodeMaterialTextureNames = (textures: IrExpression): string[] => {
        // The literal itself, or the one the path binds a parameter to.
        const object = literalOf(textures) ?? unview(textures);
        const record =
            object.kind === "object" ? undefined : runtimeValue(textures);
        if (record?.kind === "record" && recordEntries.get(record.fields)?.open)
            return refuse(
                textures.node,
                "A node material's textures record a store at a key generation does not know fills.",
            );
        if (record?.kind === "record")
            return [...record.fields].map(([name, texture]) =>
                recordEntries.get(record.fields)?.unset.has(name)
                    ? refuse(
                          textures.node,
                          `A node material's texture '${name}' a run may leave unset.`,
                      )
                    : texture?.kind === "texture" && texture.storage === "file"
                      ? name
                      : refuse(
                            textures.node,
                            "Reached node-material textures come from loadTexture2D or createSolidTexture2D.",
                        ),
            );
        if (object.kind !== "object")
            return refuse(
                textures.node,
                "A node material's 'textures' value must be a static record of named texture properties.",
            );
        return object.layout.fields.map((field, index) => {
            const texture = object.fields[index];
            const reached = texture && runtimeValue(texture);
            if (
                !texture ||
                pinnedHandleKind(texture.type) !== "texture" ||
                (reached?.kind === "texture" && reached.storage !== "file")
            )
                refuse(
                    texture?.node ?? textures.node,
                    "Reached node-material textures come from loadTexture2D or createSolidTexture2D.",
                );
            return field.name;
        });
    };
    /**
     * Per scene, in run order: whether a visible textured environment
     * skybox loaded, and whether its rotation was set
     * (`ENVIRONMENT_ROTATION`, which each refuses where the other came
     * first).
     */
    const environments = new Map<
        unknown,
        { textured: boolean; rotated: boolean }
    >();
    const sceneEnvironment = (
        scene: Reached | undefined,
        node: ts.Node,
    ): { textured: boolean; rotated: boolean } => {
        if (scene?.kind !== "scene")
            return refuse(node, "A scene the engine reach does not know.");
        const known = environments.get(scene.value);
        if (known) return known;
        const fresh = { textured: false, rotated: false };
        environments.set(scene.value, fresh);
        return fresh;
    };
    /** A visible textured environment skybox a scene loads: refused after its rotation. */
    const texturedSkybox = (
        scene: Reached | undefined,
        node: ts.Node,
        refusal: string,
    ): void => {
        const environment = sceneEnvironment(scene, node);
        if (environment.rotated) refuse(node, refusal);
        environment.textured = true;
    };
    /**
     * The walks the reach is in, innermost last: run order, one of the
     * paths a repeated walk takes (a function followed per call, a loop's
     * iteration), one walk out of run order. Out of run order, what runs
     * there runs in a block (`blocks`), unless a conditional selects it.
     */
    const walks: {
        readonly id: number;
        readonly blocks?: ReadonlyMap<IrExpression, IrBlock>;
        readonly conditional?: ReadonlySet<IrExpression>;
    }[] = [{ id: 0 }];
    let walkCount = 0;
    const blockIds = new Map<IrBlock, number>();
    /** Runs `run` as a walk of its own; out of run order, over `unordered`. */
    const inWalk = <T>(run: () => T, unordered?: IrBlock): T => {
        const blocks = new Map<IrExpression, IrBlock>();
        const conditional = new Set<IrExpression>();
        const mark = (expression: IrExpression): void =>
            walker((each) => {
                conditional.add(each);
            }).expression(expression);
        // Each expression in the innermost block it runs directly in.
        const visit = (block: IrBlock): void => {
            if (!blockIds.has(block)) blockIds.set(block, blockIds.size);
            for (const statement of block.statements) {
                walker((expression) => {
                    blocks.set(expression, block);
                    if (expression.kind === "conditional") {
                        mark(expression.then);
                        mark(expression.otherwise);
                    } else if (expression.kind === "logical")
                        mark(expression.right);
                }).block({ statements: [statement] });
                for (const nested of nestedBlocks(statement)) visit(nested);
            }
        };
        if (unordered) visit(unordered);
        walks.push({
            id: ++walkCount,
            ...(unordered ? { blocks, conditional } : {}),
        });
        try {
            return run();
        } finally {
            walks.pop();
        }
    };
    /** Where an expression runs: its walk, and out of run order its block; undefined under a conditional. */
    const runsWhere = (expression: IrExpression): string | undefined => {
        const walk = walks.at(-1)!;
        if (walk.conditional?.has(expression)) return undefined;
        const block = walk.blocks?.get(expression);
        return `${walk.id}:${block ? blockIds.get(block) : ""}`;
    };
    /**
     * The PBR records of materials constructed at run time (`constructAt`):
     * one runtime profile every material the creation makes shares, by
     * where their creation runs (`runsWhere`).
     */
    const profiledPbrMaterials = new Map<number, Set<string | undefined>>();
    /** The profiled PBR materials a creation on one path made, each with where it ran. */
    const madeWhere = new WeakMap<Reached, string | undefined>();
    /**
     * Where a creation of a profiled PBR material runs; on a path, the
     * material it made there, which carries where (`madeWhere`).
     */
    const profiledCreationRuns = (
        made: Reached | undefined,
        call: IrExpression,
    ): Reached | undefined => {
        const index =
            made?.kind === "material"
                ? made.value.scenePbrMaterialIndex
                : undefined;
        const runs =
            index === undefined ? undefined : profiledPbrMaterials.get(index);
        if (!made || !runs) return made;
        const where = runsWhere(call);
        runs.add(where);
        const instance = { ...made };
        madeWhere.set(instance, where);
        return instance;
    };
    /** The setters on profiled PBR materials, by setter and record: where each runs. */
    const profiledStamps = new Map<
        string,
        { index: number; node: ts.Node; runs: Set<string | undefined> }
    >();
    /**
     * The scene-code PBR material a setter's first argument is
     * (`scenePbrMaterialIndexOf`). One constructed at run time shares its
     * record with every material its creation makes, which the setter
     * stamps: where it runs is checked against where they are made
     * (`profiledStamps`).
     */
    const scenePbrMaterialOf = (
        name: string,
        call: IrExpression,
        args: readonly (Reached | undefined)[],
    ): number => {
        const [material] = args;
        const index = scenePbrMaterialIndexOf(
            material?.kind === "material" ? material.value : {},
            name,
            (message) => refuse(call.node, message),
        );
        if (profiledPbrMaterials.has(index)) {
            const key = `${name}\0${index}`;
            const stamp = profiledStamps.get(key) ?? {
                index,
                node: call.node,
                runs: new Set(),
            };
            // A material one path made is that path's; any other, the
            // setter's own walk.
            stamp.runs.add(
                material && madeWhere.has(material)
                    ? madeWhere.get(material)
                    : runsWhere(call),
            );
            profiledStamps.set(key, stamp);
        }
        return index;
    };
    /** A tuple's `count` lanes, when generation knows them all. */
    const knownLanes = (
        value: IrExpression,
        count: 2 | 3,
    ): Color3Lanes | Vec2Lanes | undefined => {
        const known = generationValue(value);
        if (!isGenerationList(known) || known.length !== count)
            return undefined;
        const lanes = known.filter((lane) => typeof lane === "number");
        if (lanes.length !== count) return undefined;
        const [first = 0, second = 0, third = 0] = lanes;
        return count === 3 ? [first, second, third] : [first, second];
    };
    /** A linear-RGB tuple's lanes, when generation knows all three. */
    const knownColor3 = (value: IrExpression): Color3Lanes | undefined => {
        const lanes = knownLanes(value, 3);
        return lanes?.length === 3 ? lanes : undefined;
    };
    /**
     * A texture a native slot takes as a `bbl::FileTexture` or a
     * `bbl::PixelsTexture`: the reach knows it is of that storage; its
     * spelling the alternative the `bbl::StoredTexture` the IR holds it in
     * holds (`storedDiffuseOperand`).
     */
    const storedTexture = (
        texture: IrExpression,
        storage: "file" | "pixels",
        refusal: string,
    ): ((cpp: string) => string) => {
        const reached = runtimeValue(texture);
        // An optional option's (`texture?: Texture2D`) where it is passed.
        if (
            !presentMembers(texture.type).every(
                (member) => pinnedHandleKind(member) === "texture",
            ) ||
            reached?.kind !== "texture" ||
            reached.storage !== storage
        )
            refuse(texture.node, refusal);
        return (cpp) =>
            storedDiffuseOperand(storage, `bbl::StoredTexture{${cpp}}`);
    };
    /** The argument at `index` of an engine call, when it is passed. */
    const argument = (
        call: IrExpression,
        index: number,
    ): IrExpression | undefined =>
        call.kind === "call" ? call.arguments[index]?.value : undefined;
    /** A string argument generation knows (a URL). */
    /** The member of the pinned `enumName` an argument names, by name or by the value generation knows. */
    const pinnedEnumArgument = (
        value: IrExpression,
        enumName: string,
    ): string | undefined => {
        const known = generationValue(value);
        const member = ts.isExpression(value.node)
            ? pinnedEnumMemberNamed(
                  moduleReferences.symbols,
                  value.node,
                  enumName,
                  typeof known === "number" ? known : undefined,
              )
            : undefined;
        // A read of a literal the path holds (`entry.type` of a list's
        // element): the member its field names (`literalRead`).
        const read = member === undefined ? literalRead(value) : undefined;
        return member ?? (read && pinnedEnumArgument(read, enumName));
    };
    /**
     * The URLs a fetch of a known prefix and a run-time name ending it may
     * request (`fetch(BASE + name)`, `${BASE}/${name}`): each file of the
     * local directory the prefix names (`packagedDirectory`), as the entry
     * compiler packages it; undefined for another URL.
     */
    const directoryUrls = (
        url: IrExpression,
        node: ts.Node,
    ): readonly string[] | undefined => {
        // Through a local never reassigned, its initializer.
        const read = unview(url);
        const value =
            read.kind === "local" && !read.local.reassigned
                ? unview(localInitializer(read.local) ?? read)
                : read;
        let prefix: string | undefined;
        if (value.kind === "binary" && value.operator === "+") {
            const head = generationValue(value.left);
            if (typeof head === "string") prefix = head;
        } else if (value.kind === "template") {
            let head = value.strings[0] ?? "";
            for (const [index, substitution] of value.values.entries()) {
                const known = generationValue(substitution);
                if (typeof known === "string") {
                    head += known + (value.strings[index + 1] ?? "");
                    continue;
                }
                if (
                    index === value.values.length - 1 &&
                    (value.strings[index + 1] ?? "") === ""
                )
                    prefix = head;
                break;
            }
        }
        if (prefix === undefined) return undefined;
        const found = packagedDirectory({ options }, prefix, () => true);
        if (!found) return undefined;
        if ("refusal" in found) return refuse(node, found.refusal);
        return found.files.map((file) => file.logicalSource);
    };
    /**
     * The packaged files a URL whose unknown parts the known ones frame
     * may name (`${BASE}/${name}.png`): those of the one directory its
     * known prefix names matching the frame (`packagedFiles`, the entry
     * compiler's); undefined for another URL.
     */
    const patternUrls = (url: IrExpression): readonly string[] | undefined => {
        const read = unview(url);
        const value =
            read.kind === "local" && !read.local.reassigned
                ? unview(localInitializer(read.local) ?? read)
                : read;
        if (value.kind !== "template") return undefined;
        const parts: (string | undefined)[] = [value.strings[0] ?? ""];
        for (const [index, each] of value.values.entries()) {
            const known = generationValue(each);
            parts.push(
                typeof known === "string" || typeof known === "number"
                    ? String(known)
                    : undefined,
                value.strings[index + 1] ?? "",
            );
        }
        return parts.includes(undefined)
            ? packagedFiles({ options, fail: refuse }, url.node, parts)
            : undefined;
    };
    /** The strings an expression may be (`stringAlternatives`), made once. */
    let alternatives: ReturnType<typeof stringAlternatives> | undefined;
    const stringsOf = (expression: IrExpression) =>
        (alternatives ??= stringAlternatives(program, (call, values) =>
            closedCallValue(call, checker, values),
        ))(expression);
    /**
     * The packaged URLs a texture load's URL selects among at run time: the
     * strings it may be (`stringsOf`), where generation knows no one on
     * every path. Undefined for a URL generation knows, or one it does not
     * know among.
     */
    const selectedUrls = (
        url: IrExpression | undefined,
    ): readonly string[] | undefined =>
        url && typeof withoutPathValues(() => generationValue(url)) !== "string"
            ? stringsOf(url)
            : undefined;
    /** The calls an await takes whole, found once. */
    let awaited: Set<IrExpression> | undefined;
    const awaitedCalls = (): Set<IrExpression> => {
        if (awaited) return awaited;
        const found = new Set<IrExpression>();
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                if (expression.kind === "await")
                    found.add(unview(expression.value));
            });
        return (awaited = found);
    };
    /**
     * What generation knows of a value, else a closed builder's text over
     * the arguments it knows (`closedCallValue`: a URL helper's), a URL
     * the module's own names as the package does (`packagedModuleUrl`).
     */
    const generationUrl = (
        value: IrExpression,
    ): GenerationValue | typeof UNKNOWN_AT_GENERATION => {
        const generated = generationValue(value);
        const built =
            generated === UNKNOWN_AT_GENERATION
                ? closedCallValue(value, checker)
                : generated;
        return typeof built === "string" ? packagedModuleUrl(built) : generated;
    };
    const knownString = (call: IrExpression, index: number, name: string) => {
        const value = argument(call, index);
        const known = value && generationUrl(value);
        if (!value || typeof known !== "string")
            return refuse(
                value?.node ?? call.node,
                `${name} takes a URL generation knows here.`,
            );
        return { value, url: known };
    };

    /** Whether the program calls an engine operation making a mesh of its own. */
    let ownMeshes: boolean | undefined;
    const makesOwnMeshes = (): boolean =>
        (ownMeshes ??= program.functions.some((fn) => {
            let makes = false;
            walkFunction(fn, (each) => {
                const made = engineOperation(engineCallName(each) ?? "");
                if (made?.sceneMesh !== undefined || made?.result === "mesh")
                    makes = true;
            });
            return makes;
        }));
    /**
     * Whether a sprite layer the program creates may have depth: its
     * options name a `depth` other than a known "none".
     */
    let depth: boolean | undefined;
    const depthLayers = (): boolean =>
        (depth ??= program.functions.some((fn) => {
            let found = false;
            walkFunction(fn, (each) => {
                if (engineCallName(each) !== "createSprite2DLayer") return;
                const options = argument(each, 1);
                const field = options && objectField(options, "depth");
                if (
                    !options ||
                    unview(options).kind !== "object" ||
                    (field && generationValue(field) !== "none")
                )
                    found = true;
            });
            return found;
        }));
    /**
     * Whether the program attaches a thin-instance pool (`setThinInstances`):
     * a pool operation on a mesh only the run knows (one a runtime record
     * selects) then names a mesh owning one, as the entry compiler takes it
     * (`recordThinInstanceColorMesh`).
     */
    let pools: boolean | undefined;
    const attachesPools = (): boolean =>
        (pools ??= program.functions.some((fn) => {
            let attaches = false;
            walkFunction(fn, (each) => {
                if (engineCallName(each) === "setThinInstances")
                    attaches = true;
            });
            return attaches;
        }));
    /**
     * An engine operation, its arguments reached first; `atRunTime` where
     * the reach does not walk it once in run order (`constructAt`).
     */
    /** The scene mesh each clone out of run order records (`recordMeshClone`), by its call. */
    const runTimeClones = new Map<IrExpression, number>();
    /**
     * Whether a mesh is a local of a synchronous function, never
     * reassigned, an engine operation made, read in that function: the
     * read runs in the segment that made the mesh, before any frame
     * draws it (the entry compiler's `creationInSegment`).
     */
    const madeInSegment = (mesh: IrExpression | undefined): boolean => {
        const read = mesh && unview(mesh);
        if (
            read?.kind !== "local" ||
            read.local.reassigned ||
            read.local.captured
        )
            return false;
        const fn = read.local.function;
        const made = localInitializer(read.local);
        if (fn.async || fn.generator || !made) return false;
        return engineCallName(unview(made)) !== undefined;
    };
    /** `enablePbrLocalCubemap`'s candidate count, once it ran. */
    let localCubemapCandidates: number | undefined;
    /**
     * A local cubemap's options as its plan packs them
     * (`localCubemapOptions`), each `loadEnvironment` result in them the
     * index of its environment, which `environments` lists in first-seen
     * order and `paths` locates among the call's operands.
     */
    const localCubemapJson = (
        value: IrExpression,
        environments: (Reached & { kind: "environment" })[],
        paths: (readonly (string | number)[])[],
        path: readonly (string | number)[],
    ): LocalCubemapJson => {
        const bound = boundValue(value);
        if (bound?.kind === "environment") {
            const index = environments.indexOf(bound);
            if (index >= 0) return index;
            environments.push(bound);
            paths.push(path);
            return environments.length - 1;
        }
        const fields = objectFields(value);
        if (fields)
            return Object.fromEntries(
                [...fields].map(([key, field]) => [
                    key,
                    localCubemapJson(field, environments, paths, [
                        ...path,
                        key,
                    ]),
                ]),
            );
        const read = unview(value);
        if (
            read.kind === "array" &&
            read.elements.every((each) => !each.spread)
        )
            return read.elements.map((element, index) =>
                localCubemapJson(element.value, environments, paths, [
                    ...path,
                    index,
                ]),
            );
        return (
            generationJson(generationValue(value)) ??
            refuse(value.node, LOCAL_CUBEMAP.static())
        );
    };
    /**
     * The local-cubemap family (`LOCAL_CUBEMAP`, the entry compiler's
     * rules): static calls before registration, each plan packed at
     * generation into the packet a material record or a probe set holds,
     * loaded over the states its environments' loads hold
     * (`bbl::ir::held_environment`).
     */
    const localCubemapCall = (
        name: string,
        call: IrExpression,
        args: readonly (Reached | undefined)[],
        atRunTime: boolean,
    ): Reached | undefined => {
        if (atRunTime || registered || started)
            return refuse(call.node, LOCAL_CUBEMAP.order);
        const failAt =
            (node: ts.Node) =>
            (message: string): never =>
                refuse(node, message);
        if (name === "enablePbrLocalCubemap") {
            const options = argument(call, 0);
            localCubemapCandidates = localCubemapMaxCandidates(
                options ? localCubemapJson(options, [], [], []) : {},
                localCubemapCandidates,
                failAt(call.node),
            );
            return undefined;
        }
        const maxCandidates =
            localCubemapCandidates ?? refuse(call.node, LOCAL_CUBEMAP.enabled);
        if (name === "setPbrLocalEnvironmentProbeDebug") {
            const [set] = args;
            const enabled = argument(call, 1);
            const known = enabled && generationValue(enabled);
            if (
                set?.kind !== "pbr-local-probe-set" ||
                typeof known !== "boolean"
            )
                return refuse(call.node, LOCAL_CUBEMAP.debug);
            // The set's packet carries its flag: a change packs it anew over
            // the set's environments, which this call does not name.
            if ((set.plan.debug ?? false) !== known)
                return refuse(
                    call.node,
                    "A probe set's debug change re-packs the set over its probes' environments, which the engine reach does not spell at this call.",
                );
            return undefined;
        }
        if (name === "createPbrLocalEnvironmentProbeSet") {
            if (args[0]?.kind !== "scene")
                return refuse(
                    call.node,
                    "createPbrLocalEnvironmentProbeSet takes a scene the engine reach knows.",
                );
        } else {
            const index = scenePbrMaterialOf(name, call, args);
            sceneManifest.recordScenePbrLocalCubemap(
                index,
                name === "clearPbrLocalEnvironment" ? undefined : maxCandidates,
            );
            if (name === "clearPbrLocalEnvironment") return undefined;
            if (name === "setPbrLocalEnvironmentProbeSet")
                return args[1]?.kind === "pbr-local-probe-set"
                    ? undefined
                    : refuse(
                          call.node,
                          "setPbrLocalEnvironmentProbeSet takes a probe set the engine reach knows.",
                      );
        }
        const environments: (Reached & { kind: "environment" })[] = [];
        const paths: (readonly (string | number)[])[] = [];
        if (name !== "createPbrLocalEnvironmentProbeSet") {
            const environment = args[1];
            if (environment?.kind !== "environment")
                return refuse(call.node, LOCAL_CUBEMAP.environment);
            environments.push(environment);
            paths.push([1]);
        }
        const optionIndex = LOCAL_CUBEMAP.optionArgument(name);
        const optionArgument =
            optionIndex === undefined ? undefined : argument(call, optionIndex);
        const plan: LocalCubemapPlan = {
            kind: LOCAL_CUBEMAP.planKind(name),
            maxCandidates,
            entryFileName: fileName,
            options:
                optionArgument && optionIndex !== undefined
                    ? localCubemapOptions(
                          name,
                          localCubemapJson(
                              optionArgument,
                              environments,
                              paths,
                              [optionIndex],
                          ),
                          failAt(optionArgument.node),
                      )
                    : {},
            environments: environments.map((environment) => environment.source),
        };
        for (const environment of environments) holdEnvironment(environment);
        const packet = localCubemapPacket(
            assetRegistry,
            plan,
            failAt(call.node),
        );
        const spell = engineOperation(name)!.spell;
        preparedCalls.set(call, (engine, operands) => {
            const at = spelledOperand(call, name, operands);
            const states = paths.map(([operand, ...keys]) => {
                const field = keys.reduce<SpelledField | undefined>(
                    (current, key) =>
                        typeof key === "number"
                            ? current?.elements?.()[key]
                            : current?.field?.(key),
                    at(Number(operand)),
                );
                return `bbl::ir::held_environment(${
                    field?.cpp ??
                    refuse(
                        call.node,
                        "A local cubemap's environment is not spelled where its options hold it.",
                    )
                })`;
            });
            return spell(engine, [at(0).cpp, packet(states)]);
        });
        return name === "createPbrLocalEnvironmentProbeSet"
            ? { kind: "pbr-local-probe-set", plan }
            : undefined;
    };
    /**
     * The load of an environment a local cubemap copies from, which holds
     * its result by the scene's environment identity
     * (`bbl::ir::hold_environment`): the pin's `EnvironmentTextures` is
     * held as that identity.
     */
    const holdEnvironment = (
        environment: Reached & { kind: "environment" },
    ): void => {
        if (preparedCalls.has(environment.call)) return;
        heldResults.set(environment.call, "gpu-environment");
        preparedCalls.set(environment.call, (engine, [scene]) => {
            const load = ENGINE_OPERATIONS.loadEnvironment.spell(engine, [
                "scene",
                environment.initializer,
            ]);
            return `[&](auto&& scene) { return bbl::ir::hold_environment(scene, ${load}); }(${
                scene?.cpp ??
                refuse(
                    environment.call.node,
                    "loadEnvironment takes its scene.",
                )
            })`;
        });
    };
    /**
     * A browser texture producer's texture (`bakeBrowserTextureCalls`),
     * packaged and made as the entry compiler binds it
     * (`bakedTextureCreation`).
     */
    const bakedTexture = (call: IrExpression): Reached => {
        const texture =
            bakedTextures.textures.get(call) ??
            refuse(call.node, "A browser texture the IR did not bake.");
        const creation = bakedTextureCreation(
            texture,
            assetRegistry,
            (message) => refuse(call.node, message),
        );
        reachFeature(creation.feature, call.node);
        preparedCalls.set(call, (_engine, [engine]) =>
            creation.cpp(
                engine?.cpp ??
                    refuse(
                        call.node,
                        "A baked browser texture takes its engine.",
                    ),
            ),
        );
        return creation.pixels
            ? {
                  kind: "texture",
                  storage: "pixels",
                  pixels: {
                      ...creation.pixels,
                      asset: stringLiteral(creation.pixels.asset),
                  },
              }
            : { kind: "texture", storage: "file" };
    };
    /**
     * A baked Canvas2D readback (`bakeCanvasReadbackCalls`): its pixels
     * packaged, and the images its producer's directory held packaged at
     * their logical paths, which a retained style may name at run time
     * (`registerUiImageAsset`), as the entry compiler packages them.
     */
    const bakedPixels = (call: IrExpression): undefined => {
        const baked =
            bakedReadbacks.calls.get(call) ??
            refuse(call.node, "A Canvas2D readback the IR did not bake.");
        for (const image of baked.images)
            registerUiImageAsset(assetContext, image.source, image.logicalPath);
        const asset = assetRegistry.registerAsset(
            `data:application/octet-stream;base64,${Buffer.from(baked.pixels).toString("base64")}`,
            "pixels",
        );
        preparedCalls.set(
            call,
            () => `bbl::ir::baked_image_data(${assetPathCpp(asset.output)})`,
        );
        return undefined;
    };
    /**
     * An application's thin-instance upload helper's call
     * (`foldThinInstanceUploads`): the pin's upload of the pool the mesh
     * holds, as the entry compiler lowers the helper
     * (`lowerThinInstanceUploadBody`).
     */
    const thinInstanceUpload = (
        call: IrExpression,
        mesh: Reached | undefined,
    ): undefined => {
        const upload =
            thinInstanceUploadOf(call) ??
            refuse(call.node, "A thin-instance upload the IR did not fold.");
        // A mesh the reach knows records its pool; one only the run knows
        // holds a pool the program attached (`attachesPools`), else the
        // upload throws, as the helper's read of its absent pool does.
        if (mesh === undefined ? !attachesPools() : mesh.kind !== "mesh")
            return refuse(
                call.node,
                "A thin-instance upload takes a mesh the engine reach knows, or one of a program attaching pools.",
            );
        for (const feature of THIN_INSTANCE_UPDATES.features)
            reachFeature(feature, call.node);
        if (mesh?.kind === "mesh")
            sceneManifest.recordThinInstanceMesh(mesh.sceneMeshIndex);
        preparedCalls.set(call, (engine, [owner, matrices, count]) => {
            const lowered = lowerThinInstanceUploadBody(
                upload.declaration,
                upload.parameters,
                engine,
                "upload_mesh",
                "upload_matrices",
                "upload_count",
                "upload_pool",
            );
            const typed =
                matrices?.typedArray?.("f32", "uploadThinInstanceMatrices") ??
                refuse(
                    call.node,
                    "A thin-instance upload's matrices are a Float32Array.",
                );
            return `[&](const bbl::MeshHandle upload_mesh, const bbl::js::F32Array& upload_matrices, double upload_count) { if (!bbl::handle_at(${engine}.meshes, upload_mesh).thin_instances) throw bbl::js::NamedError("TypeError", "A mesh without a thin-instance pool has no upload."); ${lowered}; }(${owner?.cpp ?? ""}, ${typed}, ${count?.number?.() ?? count?.cpp ?? ""})`;
        });
        return undefined;
    };
    /**
     * A lowered library's URL sources (`LIBRARY_URL_SOURCES`): the strings
     * a run may pass, each packaged file it selects registered with the
     * realm before the call, so the library's requests read the package; an
     * absolute HTTP(S) URL no package holds is fetched over HTTP.
     */
    const libraryUrlSources = (
        name: string,
        call: IrExpression,
        reached: EngineOperation,
    ): void => {
        for (const [index, source] of loweredLibraryUrlSources(name) ?? []) {
            const url = argument(call, index);
            if (!url) continue;
            const known = generationValue(url);
            const urls = holdsOnly(url.type, ["string"])
                ? typeof known === "string"
                    ? [known]
                    : (selectedUrls(url) ??
                      patternUrls(url) ??
                      directoryUrls(url, url.node))
                : undefined;
            if (!urls) return refuse(url.node, source.refusal);
            // A URL a module built against its own (a closed builder's
            // `new URL(path, import.meta.url)`) as the package names it; its
            // response keyed by the URL the run requests.
            const candidates = urls
                .map((requested) => ({
                    requested,
                    named: packagedModuleUrl(requested),
                }))
                .filter(({ named }) => source.accepts(named))
                .map(({ requested, named }) => ({
                    logicalSource: requested,
                    output: packagedFetchCandidate(
                        { assetRegistry, options },
                        named,
                    ).output,
                }))
                .filter((candidate) => candidate.output !== "");
            if (candidates.length === 0) {
                if (
                    urls.every((each) =>
                        /^https?:\/\//i.test(packagedModuleUrl(each)),
                    )
                )
                    continue;
                return refuse(url.node, source.refusal);
            }
            reachFeature("platform:packaged-fetch", call.node);
            const context = { cppString: stringLiteral, options };
            const entries = packagedResponseEntries(context, candidates);
            const registration = `[] { static const std::array<bbl::pal::PackagedFetchEntry, ${entries.length}> table{{${entries.join(", ")}}}; static thread_local const bool registered = ${packagedResponsesRegistrationCpp(context, "table")}; return registered; }()`;
            const spell =
                reached.spellOperands ??
                refuse(call.node, `${name} is spelled over its operands.`);
            preparedCalls.set(
                call,
                (engine, operands) =>
                    `(static_cast<void>(${registration}), ${spell(engine, operands)})`,
            );
        }
    };
    const operation = (
        name: string,
        call: IrExpression,
        args: readonly (Reached | undefined)[],
        atRunTime = false,
    ): Reached | undefined => {
        if (name === "bakedBrowserTexture") return bakedTexture(call);
        if (name === "bakedCanvasPixels") return bakedPixels(call);
        if (name === "uploadThinInstanceMatrices")
            return thinInstanceUpload(call, args[0]);
        const reached = engineOperation(name);
        if (!reached) return refuseUnknownOperation(name, call);
        libraryUrlSources(name, call, reached);
        // A group operation on a property group runs the property one in
        // place of the glTF one its row spells (`PROPERTY_GROUP_OPERATIONS`).
        const propertyVariant =
            args[0]?.kind === "property-animation-group"
                ? PROPERTY_GROUP_OPERATIONS[name]
                : undefined;
        // A task add on a frame-graph context runs the context's, which
        // builds no default render task (`FRAME_GRAPH_CONTEXT_TASK_OPERATIONS`).
        const contextVariant =
            args[0]?.kind === "frame-graph-context"
                ? FRAME_GRAPH_CONTEXT_TASK_OPERATIONS[name]
                : undefined;
        for (const feature of (propertyVariant ?? contextVariant)?.features ??
            reached.features)
            reachFeature(feature, call.node);
        if (reached.audioLibraryRoot)
            sceneManifest.recordAudioLibraryRoot(name);
        if (contextVariant)
            preparedCalls.set(call, (engine, [context, task]) =>
                task?.handle === "task"
                    ? contextVariant.spell(engine, [
                          context?.cpp ?? "",
                          task.cpp,
                      ])
                    : refuse(
                          call.node,
                          `${name} adds a render task to a frame-graph context here.`,
                      ),
            );
        if (propertyVariant)
            preparedCalls.set(call, (engine, [group, ...operands]) =>
                propertyVariant.spell(engine, [
                    group?.cpp ?? refuse(call.node, `${name} takes its group.`),
                    ...operands.map(
                        (operand) =>
                            operand.number?.() ??
                            refuse(
                                call.node,
                                `${name}'s operand is a number here.`,
                            ),
                    ),
                ]),
            );
        reachCallbacks(name, call, reached);
        // A step generation consumes whole, or an inert call, spells
        // nothing at run time.
        if (reached.generation || reached.inert) generated.add(call);
        // A height map's packaged texture, which the ground displaces by.
        if (name === "createGroundFromHeightMap") {
            const { value, url } = knownString(call, 1, name);
            prepared.set(
                value,
                stringLiteral(
                    assetRegistry.registerAsset(url, "texture").output,
                ),
            );
        }
        // A scene mesh's clone, or a loaded one's, a mesh of its own
        // (`EngineOperation.cloneOf`, the entry compiler's rule); a mesh
        // the program types as one where the reach knows none, a clone of
        // any thin-instance owner. Out of run order, one record for the
        // site, a clone of any owner, as the entry compiler records a
        // callback's.
        const clonedArgument =
            reached.cloneOf === undefined
                ? undefined
                : argument(call, reached.cloneOf);
        const cloned =
            reached.cloneOf === undefined ? undefined : args[reached.cloneOf];
        if (
            cloned?.kind === "mesh" ||
            (cloned?.kind === "runtime-mesh" && !cloned.whole) ||
            (cloned === undefined &&
                clonedArgument !== undefined &&
                pinnedHandleKind(clonedArgument.type) === "mesh")
        ) {
            if (!atRunTime)
                return {
                    kind: "mesh",
                    sceneMeshIndex: sceneManifest.recordMeshClone(
                        cloned?.kind === "mesh"
                            ? cloned.sceneMeshIndex
                            : undefined,
                    ),
                };
            let sceneMeshIndex = runTimeClones.get(call);
            if (sceneMeshIndex === undefined)
                runTimeClones.set(
                    call,
                    (sceneMeshIndex = sceneManifest.recordMeshClone(undefined)),
                );
            return { kind: "mesh", sceneMeshIndex };
        }
        if (reached.sceneMesh !== undefined)
            return {
                kind: "mesh",
                sceneMeshIndex: sceneManifest.recordSceneMesh(
                    reached.sceneMesh,
                    reached.sceneMeshStreams,
                ),
            };
        if (reached.material) {
            sceneManifest.recordSceneMaterialSlot();
            return {
                kind: "material",
                value: {
                    kind: "material",
                    cpp: "",
                    ...madeMaterialFacts(reached.material),
                },
            };
        }
        if (reached.lightKind !== undefined)
            return {
                kind: "light",
                value: {
                    kind: "light",
                    cpp: "",
                    lightKind: reached.lightKind,
                    lightIdentity: {},
                },
            };
        if (postProcessEffect(name) || postProcessComposite(name))
            return postProcessCall(name, call);
        if (isScreenSpaceIntrinsic(name)) return screenSpaceCall(name, call);
        switch (name) {
            case "createSurface":
                return { kind: "surface" };
            case "setEngineSize":
                return facts.realm
                    ? undefined
                    : refuse(call.node, ENGINE_SIZE_REFUSAL);
            case "cloneTransformNode":
                return { kind: "node-clone" };
            // A pool over a node clone's hierarchy; its meshes the pool's,
            // which generation does not know (`recordThinInstanceMesh`).
            case "createHierarchyInstancePool":
                if (args[0]?.kind !== "node-clone")
                    return refuse(call.node, HIERARCHY_POOL_ROOT_REFUSAL);
                sceneManifest.recordThinInstanceMesh(undefined);
                return { kind: "hierarchy-pool" };
            case "createFrameGraphContext":
                return { kind: "frame-graph-context" };
            case "createMorphTargets":
                return { kind: "morph-targets" };
            case "createSkeleton":
                return { kind: "scene-skeleton" };
            case "installPbrTracking":
                if (args[0]?.kind !== "material")
                    return refuse(
                        call.node,
                        "installPbrTracking takes a material the engine reach knows.",
                    );
                trackedMaterials.set(
                    args[0],
                    new Set(materialLayers.get(args[0])),
                );
                return undefined;
            case "createEngine": {
                const options = argument(call, 1);
                if (options) {
                    const reached = engineOptions(options);
                    for (const feature of enginePrecisionFeatures(
                        reached.precision,
                    ))
                        reachFeature(feature, call.node);
                    engineMsaaSamples = reached.samples;
                    engineCreation = reached.creation;
                }
                return { kind: "engine" };
            }
            // The build arm its options' gates select (`navMeshBuildArm`):
            // a gate generation does not know leaves the arm to the run.
            case "createNavMesh": {
                const options = argument(call, 2);
                const fields =
                    (options && objectFields(options)) ??
                    refuse(
                        call.node,
                        "createNavMesh's options are an object literal here.",
                    );
                const gate = (name: string): number | undefined => {
                    const value = fields.get(name);
                    if (!value) return 0;
                    const known = generationValue(value);
                    return typeof known === "number" ? known : undefined;
                };
                const arm = navMeshBuildArm({
                    obstacles: gate("maxObstacles"),
                    tiles: gate("tileSize"),
                    tileSize: fields.has("tileSize"),
                    connections: () => fields.has("offMeshConnections"),
                });
                if ("refusal" in arm)
                    refuse(
                        (fields.get(arm.at) ?? options ?? call).node,
                        arm.refusal,
                    );
                for (const feature of arm.features)
                    reachFeature(feature, call.node);
                return undefined;
            }
            case "createSceneContext": {
                const choice = sceneDefaultRenderTask(argument(call, 1));
                // An additional surface's samples are its own, the engine's not.
                const samples =
                    args[0]?.kind === "surface"
                        ? "4u"
                        : `${engineMsaaSamples ?? 4}u`;
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const creation = reached.spell(engine, [at(0).cpp]);
                    if (choice !== undefined)
                        return sceneContextCreationCpp(
                            creation,
                            { cpp: String(choice), known: choice },
                            samples,
                        );
                    const field = at(1).field?.("defaultRenderTask");
                    return sceneContextCreationCpp(
                        creation,
                        {
                            cpp:
                                field?.boolean?.() ??
                                at(1).fail(
                                    "createSceneContext's defaultRenderTask is not spelled.",
                                ),
                        },
                        samples,
                    );
                });
                return newScene(args[0]?.kind === "surface");
            }
            // An overlay is a scene of its own, drawing over its base.
            case "createOverlayScene":
                return newScene();
            // Its promise settles on an application realm's loop, as the
            // entry compiler's; the snapshot it holds is not represented.
            // The snapshot the native timing state holds, which only an
            // application realm's engine owns (the entry compiler's).
            case "getRenderTaskGpuTimings":
                if (!facts.realm)
                    refuse(
                        call.node,
                        "getRenderTaskGpuTimings outside an application realm is not reached.",
                    );
                return undefined;
            case "setRenderTaskGpuTimingEnabled":
                if (!facts.realm)
                    refuse(
                        call.node,
                        "setRenderTaskGpuTimingEnabled outside an application realm is not reached.",
                    );
                if (!discardedCalls.has(call))
                    refuse(
                        call.node,
                        "The GPU timing snapshot setRenderTaskGpuTimingEnabled resolves to, read, is not reached yet.",
                    );
                return undefined;
            case "createArcRotateCamera":
            case "createFreeCamera":
            case "createDefaultCamera":
            case "createGeospatialCamera": {
                const camera: Reached = { kind: "camera", factory: name };
                if (name === "createArcRotateCamera")
                    cameraPrograms.set(camera, arcRotateProgram(call) ?? null);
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
            // The loader's bone-control chunk, which a load before it would
            // not take (`BONE_CONTROL.order`).
            case "enableBoneControl":
                if (atRunTime || assetRegistry.gltfAlreadyLoaded())
                    refuse(call.node, BONE_CONTROL.order);
                return undefined;
            // The loader's camera activation, in run order as the entry
            // compiler records it; the call spells nothing.
            case "enableGltfCameras":
                if (atRunTime)
                    refuse(
                        call.node,
                        "enableGltfCameras out of run order is not reached yet: the loads after it in run order take the document's cameras.",
                    );
                assetRegistry.enableGltfCameras(call.node);
                generated.add(call);
                return undefined;
            // The loader's CPU tangent retention, before the first load in
            // run order, as the entry compiler checks it.
            case "enableGltfCpuTangents":
                if (atRunTime || assetRegistry.gltfAlreadyLoaded())
                    refuse(call.node, GLTF_CPU_TANGENTS_ORDER_REFUSAL);
                generated.add(call);
                return undefined;
            case "loadGltf": {
                const { value, url } = knownString(call, 1, name);
                const { asset, assetContainer } = readingAsset(
                    call.node,
                    () => {
                        // A document a producer built at generation, self-
                        // contained as the entry compiler's
                        // `compileGeneratedGltfLoad` requires.
                        if (isGeneratedGltfData(value)) {
                            const external = rawGltfExternalResource(
                                url,
                                fileName,
                            );
                            if (external !== undefined)
                                refuse(
                                    call.node,
                                    generatedGltfExternalRefusal(external),
                                );
                            return registerGltfContainer(gltf, call.node, url);
                        }
                        if (!isFetchedGltfData(value))
                            return registerGltfContainer(gltf, call.node, url);
                        // A packaged fetch's bytes: the file, parsed as raw
                        // data with no base URL, as the entry compiler's
                        // `fetchedGltfSource`.
                        const source = resolveBundledAsset(
                            url,
                            fileName,
                            options,
                        );
                        const external = rawGltfExternalResource(
                            source,
                            fileName,
                        );
                        if (external !== undefined)
                            refuse(value.node, rawGltfDataRefusal(external));
                        return registerGltfContainer(gltf, call.node, source);
                    },
                );
                prepared.set(value, assetPathCpp(asset.output));
                // A load after the cameras' activation takes them
                // (`gltfLoadCpp`), as the entry compiler's.
                if (features.has("loader:gltf-cameras"))
                    preparedCalls.set(call, (_engine, [engine]) =>
                        gltfLoadCpp(
                            engine?.cpp ?? "",
                            assetPathCpp(asset.output),
                            true,
                        ),
                    );
                return {
                    kind: "asset",
                    asset,
                    ...(assetContainer !== undefined
                        ? { container: assetContainer }
                        : {}),
                };
            }
            // A loaded container's meshes, a run-time list: each a mesh of
            // its asset, which no walk of the program proves whole.
            case "getContainerMeshes": {
                const [container] = args;
                const walk =
                    container?.kind === "asset"
                        ? containerWalk(container)
                        : undefined;
                return {
                    kind: "runtime-meshes",
                    ...(walk ? { walk } : {}),
                };
            }
            case "loadBabylon": {
                const { value, url } = knownString(call, 1, name);
                const options = argument(call, 2);
                const fields = options && unview(options);
                if (options && fields?.kind !== "object")
                    refuse(
                        options.node,
                        "loadBabylon's options are reached as an object literal only.",
                    );
                if (
                    fields?.kind === "object" &&
                    fields.layout.fields.some(
                        (field) => !BABYLON_LOAD_OPTIONS.includes(field.name),
                    )
                )
                    refuse(fields.node, BABYLON_LOAD_OPTIONS_REFUSAL);
                // Each option a boolean generation knows; true where omitted.
                const flag = (option: string): string => {
                    const field = options && objectField(options, option);
                    if (!field) return "true";
                    const known = generationValue(field);
                    if (typeof known !== "boolean")
                        return refuse(
                            field.node,
                            `loadBabylon's ${option} is reached as a boolean generation knows only.`,
                        );
                    return String(known);
                };
                const loadCamera = flag("loadCamera");
                const loadTextures = flag("loadTextures");
                const { asset } = registerBabylonLoad(
                    { assetRegistry, reachFeature },
                    call.node,
                    url,
                    loadCamera,
                    loadTextures,
                );
                prepared.set(value, assetPathCpp(asset.output));
                if (options)
                    prepared.set(
                        options,
                        babylonLoadOptionsCpp(loadCamera, loadTextures),
                    );
                return { kind: "asset", asset };
            }
            case "createSolidTexture2D":
                return { kind: "texture", storage: "file" };
            case "createTexture2DFromPixels": {
                const pixels = pixelsTexture(call);
                return {
                    kind: "texture",
                    storage: "pixels",
                    ...(pixels ? { pixels } : {}),
                };
            }
            // The material the task draws the mesh with, recorded on the
            // mesh's profile as the entry compiler records a draw.
            case "addMeshToTask": {
                const mesh = args[1];
                const override = argument(call, 2);
                if (!override) return undefined;
                const material =
                    unview(override).kind === "object"
                        ? objectField(override, "material")
                        : undefined;
                const read = material && unview(material);
                const drawn =
                    read?.kind === "local" ? values.get(read.local) : undefined;
                if (mesh?.kind !== "mesh" || drawn?.kind !== "material")
                    return refuse(
                        override.node,
                        "addMeshToTask's mesh and material override are not ones the engine reach knows.",
                    );
                recordMaterialDraw(
                    { sceneManifest },
                    drawn.value,
                    [mesh.sceneMeshIndex],
                    mesh.sceneMeshIndex,
                );
                if (drawn.value.scenePbrMaterialIndex !== undefined)
                    sceneManifest.recordScenePbrMaterialMesh(
                        drawn.value.scenePbrMaterialIndex,
                        mesh.sceneMeshIndex,
                    );
                reachFeature("frame-graph:task-material-override", call.node);
                return undefined;
            }
            // A no-color view: a Standard material's a slot of its own, a
            // scene-code PBR material's a copy of its record.
            case "createStandardNoColorMaterialView":
                sceneManifest.recordSceneMaterialSlot();
                return {
                    kind: "material",
                    value: { kind: "material", cpp: "" },
                };
            case "createPbrNoColorMaterialView":
                return {
                    kind: "material",
                    value: {
                        kind: "material",
                        cpp: "",
                        scenePbrMaterialIndex:
                            sceneManifest.recordScenePbrNoColorView(
                                scenePbrMaterialOf(name, call, args),
                            ),
                    },
                };
            // A stamp on a created PBR material's composition row (the pin's
            // skybox and gamma albedo setters).
            case "setPbrSkybox":
            case "setPbrGammaAlbedo": {
                const index = scenePbrMaterialOf(name, call, args);
                if (name === "setPbrSkybox")
                    sceneManifest.recordScenePbrSkybox(index);
                else sceneManifest.recordScenePbrGammaAlbedo(index);
                return undefined;
            }
            case "createRenderTarget": {
                const options = argument(call, 0);
                if (!options)
                    return refuse(
                        call.node,
                        "createRenderTarget takes its descriptor.",
                    );
                // An extent the run computes (`{ width: canvas.width * k }`):
                // the whole call, its size's lanes read at run time, as the
                // entry compiler's `compileRenderTargetDimension`.
                const descriptor = renderTargetDescriptor(options, () => "0u");
                if (!descriptor.runTimeSized)
                    prepared.set(options, descriptor.cpp);
                else
                    preparedCalls.set(call, (engine, operands) => {
                        const size = spelledOperand(
                            call,
                            name,
                            operands,
                        )(0).field?.("size");
                        const runTime = renderTargetDescriptor(
                            options,
                            (axis) =>
                                renderTargetDimensionCpp(
                                    size?.field?.(axis)?.number?.() ??
                                        refuse(
                                            options.node,
                                            `A render target's ${axis} is a number here.`,
                                        ),
                                ),
                        );
                        return ENGINE_OPERATIONS.createRenderTarget.spell(
                            engine,
                            [runTime.cpp],
                        );
                    });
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
                const descriptor = renderTargetDescriptor(options);
                const surfaceSized =
                    name === "createSurfaceRenderTargetTexture";
                if (descriptor.surfaceSized !== surfaceSized)
                    refuse(
                        call.node,
                        renderTargetTextureDimensionsRefusal(
                            name,
                            surfaceSized,
                        ),
                    );
                // The depth provider: `withSampledDepthTexture`, or none.
                const provider = argument(call, 2);
                const providerValue = provider && generationValue(provider);
                const sampled =
                    provider !== undefined &&
                    engineConstantName(provider) === "withSampledDepthTexture";
                if (
                    provider &&
                    !sampled &&
                    providerValue !== null &&
                    providerValue !== undefined
                )
                    refuse(
                        provider.node,
                        RENDER_TARGET_DEPTH_SAMPLING.provider,
                    );
                if (
                    sampled &&
                    (!descriptor.signature.depthFormat ||
                        descriptor.signature.samples !== 1)
                )
                    refuse(
                        call.node,
                        RENDER_TARGET_DEPTH_SAMPLING.singleSample,
                    );
                if (!descriptor.signature.hasColor && !sampled)
                    refuse(call.node, RENDER_TARGET_DEPTH_SAMPLING.colorless);
                prepared.set(
                    options,
                    sampled
                        ? RENDER_TARGET_DEPTH_SAMPLING.cpp(descriptor.cpp)
                        : descriptor.cpp,
                );
                return {
                    kind: "render-target-texture",
                    signature: descriptor.signature,
                };
            }
            // A packaging input generation consumes: the call is erased.
            case "setDracoBaseUrl":
            case "setMeshoptBaseUrl":
                configureDecoderBase(
                    assetRegistry,
                    name,
                    knownString(call, 0, name).url,
                    call.node,
                );
                generated.add(call);
                return undefined;
            case "setShaderUniform":
            case "setShaderFloat":
            case "setShaderVector3":
                uniformSlotWrite(call, args[0], name);
                return undefined;
            case "setShaderTexture":
                textureSlotWrite(call, args[0]);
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
                if (started)
                    return refuse(call.node, EXTERNAL_TEXTURE.lateBinding);
                const slot = shaderExternalTextureSlot(
                    sceneManifest,
                    variant,
                    known,
                    call.node,
                    (message) => refuse(call.node, message),
                );
                const texture = argument(call, 2);
                const unbound =
                    texture !== undefined && generationValue(texture) === null;
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return EXTERNAL_TEXTURE.bindCpp(
                        engine,
                        at(0).cpp,
                        slot,
                        unbound ? EXTERNAL_TEXTURE.unbound : at(2).cpp,
                    );
                });
                return undefined;
            }
            // Its frame sources, records the run holds, read at run time into
            // the native views over their pixels (`SPRITE_ATLAS_FROM_FRAMES`);
            // its sampling and sRGB generation knows, as the entry compiler's.
            case "createSpriteAtlasFromFrames": {
                const options = argument(call, 2);
                const known = (
                    name: string,
                ):
                    | GenerationValue
                    | typeof UNKNOWN_AT_GENERATION
                    | undefined => {
                    const field = options && objectField(options, name);
                    return field ? generationValue(field) : undefined;
                };
                if (options && unview(options).kind !== "object")
                    return refuse(
                        options.node,
                        "createSpriteAtlasFromFrames' options are an object literal here.",
                    );
                const sampling = known("sampling");
                if (
                    sampling !== undefined &&
                    sampling !== "nearest" &&
                    sampling !== "linear"
                )
                    return refuse(
                        options!.node,
                        SPRITE_ATLAS_FROM_FRAMES.refusals.sampling,
                    );
                const srgb = known("srgb");
                if (srgb !== undefined && srgb !== false)
                    return refuse(
                        options!.node,
                        SPRITE_ATLAS_FROM_FRAMES.refusals.srgb,
                    );
                preparedCalls.set(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const field = (key: string) =>
                        options ? at(2).field?.(key) : undefined;
                    const number = (key: string): string => {
                        const value = field(key);
                        return value
                            ? (value.number?.() ??
                                  value.fail(
                                      SPRITE_ATLAS_FROM_FRAMES.refusals.numeric(
                                          key,
                                      ),
                                  ))
                            : "std::nullopt";
                    };
                    const premultiplied = field("premultipliedAlpha");
                    const capacity = field("capacityPx")?.lanes?.(2);
                    const list =
                        at(1).boxed?.() ??
                        at(1).fail(SPRITE_ATLAS_FROM_FRAMES.refusals.sources);
                    const read = (key: string) =>
                        `bbl::ir::get(source, ${stringLiteral(key)}, cache_${key})`;
                    const optionalNumber = (key: string) =>
                        `[](const bbl::ir::Value& value) { return value.is<bbl::ir::Undefined>() ? std::optional<double>{} : std::optional<double>{bbl::ir::to_number(value)}; }(${read(key)})`;
                    const keys = [
                        "pixels",
                        "width",
                        "height",
                        "srcX",
                        "srcY",
                        "srcStrideBytes",
                        "pivot",
                    ];
                    return (
                        `[&]() { ${keys.map((key) => `static bbl::ir::PropertyCache cache_${key}; `).join("")}` +
                        `const bbl::js::Array<bbl::ir::Value> sources = bbl::ir::array_of(${list}); ` +
                        `std::vector<bbl::js::U8Array> pixels; pixels.reserve(sources.size()); ` +
                        `for (const bbl::ir::Value& source : sources) pixels.push_back(bbl::ir::u8_array(${read("pixels")}, "createSpriteAtlasFromFrames")); ` +
                        `std::vector<bbl::SpriteAtlasFramePixelsView> frames; frames.reserve(sources.size()); ` +
                        `for (std::size_t index = 0; index < sources.size(); ++index) { const bbl::ir::Value& source = sources[index]; ` +
                        `frames.push_back(${SPRITE_ATLAS_FROM_FRAMES.frameViewCpp(
                            {
                                pixels: "&pixels[index]",
                                width: `bbl::ir::to_number(${read("width")})`,
                                height: `bbl::ir::to_number(${read("height")})`,
                                srcX: optionalNumber("srcX"),
                                srcY: optionalNumber("srcY"),
                                srcStrideBytes:
                                    optionalNumber("srcStrideBytes"),
                                pivot: `[](const bbl::ir::Value& pivot) { return pivot.is<bbl::ir::Undefined>() ? std::optional<bbl::Vec2d>{} : std::optional<bbl::Vec2d>{bbl::Vec2d{bbl::ir::tuple_number(pivot, 0), bbl::ir::tuple_number(pivot, 1)}}; }(${read("pivot")})`,
                            },
                        )}); } ` +
                        `return ${SPRITE_ATLAS_FROM_FRAMES.callCpp(
                            at(0).cpp,
                            "frames",
                            SPRITE_ATLAS_FROM_FRAMES.packOptionsCpp({
                                padding: number("paddingPx"),
                                maxWidth: number("maxWidthPx"),
                                sampling:
                                    typeof sampling === "string"
                                        ? `std::string(${stringLiteral(sampling)})`
                                        : "std::nullopt",
                                premultiplied: premultiplied
                                    ? (premultiplied.boolean?.() ??
                                      premultiplied.fail(
                                          SPRITE_ATLAS_FROM_FRAMES.refusals
                                              .premultiplied,
                                      ))
                                    : "std::nullopt",
                                capacity: capacity
                                    ? SPRITE_ATLAS_FROM_FRAMES.capacityCpp([
                                          capacity[0]!,
                                          capacity[1]!,
                                      ])
                                    : "std::nullopt",
                            }),
                        )}; }()`
                    );
                });
                return undefined;
            }
            // A producer's baked video (`foldVideoProducers`): its frame a
            // packaged asset (`BAKED_VIDEO.createCpp`).
            case "createBakedVideo": {
                const video = bakedVideoOf(call);
                const operand = argument(call, 0);
                const producer = operand && generationValue(operand);
                if (!video || !operand || typeof producer !== "string")
                    return refuse(
                        call.node,
                        "createBakedVideo is the engine stage's, for a video producer it folded.",
                    );
                bakedVideoProducers.add(producer);
                const asset = assetRegistry.registerAsset(
                    BAKED_VIDEO.frameSource(video.frame),
                    "pixels",
                );
                prepared.set(
                    operand,
                    BAKED_VIDEO.createCpp(assetPathCpp(asset.output), video),
                );
                return undefined;
            }
            case "setBakedVideoReadyState": {
                const state = argument(call, 1);
                const known = state && generationValue(state);
                if (!state || typeof known !== "number")
                    return refuse(
                        call.node,
                        "setBakedVideoReadyState takes the readyState generation measured.",
                    );
                prepared.set(state, String(known));
                return undefined;
            }
            // Its program from the WGSL and entry point generation knows of
            // each options literal it may be passed (`possibleObjectFields`),
            // recorded as the entry compiler's (`COMPUTE_SHADER.program`);
            // the artifact the run's WGSL selects among them, its other
            // options read at run time.
            case "createComputeShader": {
                if (!facts.realm)
                    return refuse(call.node, COMPUTE_SHADER.realmRefusal);
                const options = argument(call, 1);
                const literals = options && possibleObjectFields(options);
                if (!options || !literals)
                    return refuse(
                        call.node,
                        "createComputeShader's options are object literals here.",
                    );
                // Each walk of the call adds the programs its path passes.
                const site = computeShaderSites.get(call) ?? {
                    keys: [...literals[0]!.keys()],
                    programs: [],
                };
                computeShaderSites.set(call, site);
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
                        return refuse(
                            options.node,
                            COMPUTE_SHADER.knownRefusal,
                        );
                    const program = COMPUTE_SHADER.program(
                        knownSource,
                        knownEntry,
                    );
                    COMPUTE_SHADER.record(sceneManifest, program);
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
                preparedOnce(call, (_engine, operands) => {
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
                });
                return undefined;
            }
            case "createComputeTask":
                if (!facts.realm)
                    return refuse(call.node, COMPUTE_TASK.realmRefusal);
                return undefined;
            // A realm engine's buffer: its source each kind its possible
            // values' types prove (a byte length, or a typed array of a
            // class the pin takes), selected at run time among those alone;
            // its options records of the pin's names whose types prove
            // each one's form (`COMPUTE_STORAGE_BUFFER`), read at run time.
            case "createStorageBuffer": {
                if (!facts.realm)
                    return refuse(
                        call.node,
                        COMPUTE_STORAGE_BUFFER.realmRefusal,
                    );
                const source = argument(call, 1);
                // Each walk of the call adds the kinds its path passes.
                const site = storageBufferSites.get(call) ?? {
                    kinds: new Set<StorageDataKind>(),
                    optionKeys: new Set<string>(),
                };
                storageBufferSites.set(call, site);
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
                    options !== undefined &&
                    holdsOnly(options.type, ["string"]);
                const literals =
                    options && !label ? possibleObjectFields(options) : [];
                if (!literals)
                    return refuse(
                        call.node,
                        "createStorageBuffer takes options records generation knows here.",
                    );
                for (const fields of literals)
                    for (const [key, value] of fields) {
                        if (!COMPUTE_STORAGE_BUFFER.optionNames.includes(key))
                            return refuse(
                                value.node,
                                COMPUTE_STORAGE_BUFFER.optionRefusal(key),
                            );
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
                        (kind): kind is StorageElement => kind !== "number",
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
                preparedOnce(call, (_engine, operands) => {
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
                });
                return undefined;
            }
            // The family of the material the reach knows, the same at every
            // call: its operand still evaluated.
            case "isPbrMaterial": {
                const material = args[0];
                const isPbr =
                    material?.kind === "material"
                        ? knownPbrMaterial(material.value)
                        : undefined;
                if (isPbr === undefined)
                    return refuse(call.node, UNKNOWN_MATERIAL_FAMILY);
                preparedCalls.set(
                    call,
                    (_engine, [operand]) =>
                        `(static_cast<void>(${operand?.cpp ?? ""}), bbl::ir::Value(${isPbr}))`,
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
                    (kind): kind is StorageElement => kind !== "number",
                );
                if (!data || kinds.has("number") || typed.length === 0)
                    return refuse(data?.node ?? call.node, refusal);
                preparedOnce(call, (_engine, operands) => {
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
                });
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
                const site = bindingSetSites.get(call) ?? {
                    shapes: new Map<string, ComputeBindingResource[]>(),
                    partial: new Set<string>(),
                    literals: 0,
                };
                bindingSetSites.set(call, site);
                const { shapes, partial } = site;
                for (const fields of literals) {
                    for (const key of shapes.keys())
                        if (!fields.has(key)) partial.add(key);
                    for (const key of fields.keys())
                        if (site.literals > 0 && !shapes.has(key))
                            partial.add(key);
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
                                    JSON.stringify(each) ===
                                    JSON.stringify(shape),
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
                preparedOnce(call, (_engine, operands) => {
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
                });
                return undefined;
            }
            // Its options records generation knows the names of (each
            // literal it may be passed, `possibleObjectFields`), as the
            // entry compiler's retained options (`COMPUTE_TEXTURE_OPTIONS`):
            // each field read at run time, an undefined one left absent; an
            // access a string generation knows.
            case "createComputeStorageTexture": {
                if (!facts.realm)
                    return refuse(
                        call.node,
                        COMPUTE_STORAGE_TEXTURE.realmRefusal,
                    );
                const options = argument(call, 1);
                const literals = options && possibleObjectFields(options);
                if (!options || !literals)
                    return refuse(
                        call.node,
                        "createComputeStorageTexture's options are object literals here.",
                    );
                const table = COMPUTE_TEXTURE_OPTIONS;
                // Each walk of the call adds the fields its path passes.
                const site = storageTextureSites.get(call) ?? {
                    keys: new Set<string>(),
                    samplerKeys: new Set<string>(),
                };
                storageTextureSites.set(call, site);
                const { keys, samplerKeys } = site;
                for (const fields of literals) {
                    for (const key of table.required)
                        if (!fields.has(key))
                            return refuse(
                                options.node,
                                table.requiredRefusal(key),
                            );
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
                preparedOnce(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const source =
                        at(1).boxed?.() ??
                        at(1).fail("its options are a value here.");
                    const spelled = `[&](const bbl::ir::Value& compute_record) { bbl::ComputeStorageTextureOptions compute_options; ${assignments().join("")}return compute_options; }(${source})`;
                    return `bbl::ir::promise_boxed(${COMPUTE_STORAGE_TEXTURE.createCpp(`bbl::pal::owned_engine(${at(0).cpp})`, spelled)})`;
                });
                return undefined;
            }
            // Its fields' names and types generation knows, laid out as the
            // entry compiler's (`computeUniformLayoutCpp`).
            case "createComputeUniformLayout": {
                const list = argument(call, 0);
                const known = list && generationValue(list);
                const fields =
                    known !== undefined &&
                    known !== UNKNOWN_AT_GENERATION &&
                    isKnownList(known)
                        ? known.map((field) =>
                              isKnownRecord(field) &&
                              typeof field.name === "string" &&
                              typeof field.type === "string"
                                  ? { name: field.name, type: field.type }
                                  : undefined,
                          )
                        : undefined;
                if (!list || !fields || fields.some((field) => !field))
                    return refuse(call.node, COMPUTE_UNIFORM_FIELDS_REFUSAL);
                prepared.set(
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
                    reachFeature("sprite:billboard", call.node);
                } else if (held === "text-renderable") {
                    // A text renderable's pipeline is settled before the
                    // first attachment and the engine's start (the entry
                    // compiler's text admissions).
                    if (textAttached || started)
                        refuse(
                            call.node,
                            "Text pipeline/order changes require definite initialization before text attachment; live pipeline rebinding and list rebuilding are not represented.",
                        );
                    target = "text";
                    reachFeature("text:data", call.node);
                } else if (held === "sprite-layer") {
                    target = "sprite-layer";
                    reachFeature("sprite:2d", call.node);
                } else if (material?.kind === "material") {
                    target = alphaToCoverageTarget(material.value, (message) =>
                        refuse(call.node, message),
                    );
                    if (material.value.shaderVariant)
                        sceneManifest.reachedShaderProgram(
                            material.value.shaderVariant,
                            call.node,
                        );
                } else
                    return refuse(
                        call.node,
                        "setAlphaToCoverage's target is not a billboard system, a Sprite2D layer, a text renderable or a material the engine reach knows.",
                    );
                preparedCalls.set(call, (engine, operands) => {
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
                });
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
                    materialLayers.set(
                        args[0],
                        new Set([...(materialLayers.get(args[0]) ?? []), name]),
                    );
                const index = scenePbrMaterialOf(name, call, args);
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
                            refuse(object.node, setter.refusal);
                        return value ? [[field.name, value] as const] : [];
                    }),
                );
                const switched = new Set(
                    (setter.switches ?? []).flatMap((each) => {
                        const value = fields.get(each.name);
                        const known = value ? generationValue(value) : false;
                        if (typeof known !== "boolean")
                            refuse(value?.node ?? object.node, each.refusal);
                        if (known) reachFeature(each.feature, call.node);
                        return known ? [each.name] : [];
                    }),
                );
                const texture =
                    setter.texture && fields.get(setter.texture.name);
                const textureCpp =
                    texture &&
                    storedTexture(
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
                const layer = (
                    field: (name: string) => SpelledField | undefined,
                ) =>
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
                                            (lane) =>
                                                `static_cast<float>(${lane})`,
                                        )
                                    ).join(", ")}}`,
                            };
                        },
                    );
                const known = layer(() => undefined);
                setter.record(sceneManifest, index, {
                    isEnabled: flagKnown === true,
                    number: known.number,
                    color: known.color,
                    vec2: known.vec2,
                    hasTexture: texture !== undefined,
                    switched: (each) => switched.has(each),
                });
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const options = (option: string) => at(1).field?.(option);
                    const set = reached.spell(engine, [
                        at(0).cpp,
                        layer(options).arguments,
                    ]);
                    if (!setter.texture || !texture || !textureCpp) return set;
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
                });
                return undefined;
            }
            // The emissive channels generation knows, on the scene-code PBR
            // material the reach knows.
            case "setPbrEmissive": {
                const index = scenePbrMaterialOf(name, call, args);
                const color = argument(call, 1);
                sceneManifest.recordScenePbrEmissive(
                    color && knownColor3(color),
                    index,
                );
                return undefined;
            }
            // The shadow-only composition of the scene-code PBR material the
            // reach knows, its options generation knows, in run order before
            // registration; the call writes the material's record.
            case "setShadowOnly": {
                if (atRunTime || registered || started)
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
                for (const [key, value] of fields)
                    if (
                        !(SHADOW_ONLY.options as readonly string[]).includes(
                            key,
                        )
                    )
                        refuse(
                            value.node,
                            `setShadowOnly's option '${key}' is not reached.`,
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
                sceneManifest.recordScenePbrShadowOnly(
                    scenePbrMaterialOf(name, call, args),
                    shadowOnly,
                );
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return `[&](const auto& material) { ${SHADOW_ONLY.statements(engine, "material", shadowOnly)}; }(${at(0).cpp})`;
                });
                return undefined;
            }
            case "enablePbrLocalCubemap":
            case "createPbrLocalEnvironmentProbeSet":
            case "setPbrEnvironment":
            case "setPbrLocalEnvironment":
            case "setPbrLocalEnvironmentProbeSet":
            case "setPbrLocalEnvironmentProbeDebug":
            case "clearPbrLocalEnvironment":
                return localCubemapCall(name, call, args, atRunTime);
            // The lightmap extension's registration (`setPbrLightmap` reads it).
            case "enablePbrLightmap":
                pbrLightmapEnabled = true;
                return undefined;
            // A lightmap's composition input on the scene-code PBR material
            // the reach knows, or on each loaded material a `scene.meshes`
            // walk's name filter selects (`foldedLightmapMeshWalk`); its
            // level the run's.
            case "setPbrLightmap": {
                if (!pbrLightmapEnabled)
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
                const facts = textureObjectFacts.get(texture);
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
                for (const [key, value] of fields)
                    if (
                        ![
                            "level",
                            "coordIndex",
                            "useAsShadowmap",
                            "gamma",
                        ].includes(key)
                    )
                        refuse(value.node, PBR_LIGHTMAP_REFUSALS.options);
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
                boundTextures.add(texture);
                if (
                    material?.kind === "material" &&
                    material.value.scenePbrMaterialIndex !== undefined
                )
                    sceneManifest.recordScenePbrLightmap(
                        lightmap,
                        scenePbrMaterialOf(name, call, args),
                    );
                else if (ts.isCallExpression(call.node))
                    sceneManifest.recordAssetSceneLightmap(
                        foldedLightmapMeshWalk(
                            {
                                checker,
                                resolveStaticExpression: unwrapExpression,
                                fail: (node, message) => refuse(node, message),
                                holdsScene,
                            },
                            call.node,
                        ),
                        lightmap,
                        call.node,
                    );
                const spellTexture = storedTexture(
                    textureArgument,
                    "file",
                    PBR_LIGHTMAP_REFUSALS.texture,
                );
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const level = at(2).field?.("level");
                    return reached.spell(engine, [
                        at(0).cpp,
                        spellTexture(at(1).cpp),
                        level
                            ? `static_cast<float>(${spelledNumber(level, "A lightmap's level")})`
                            : "1.0f",
                    ]);
                });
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
                    assetRegistry.recordAssetSceneUnlit(
                        container,
                        color,
                        call.node,
                    );
                    return undefined;
                }
                sceneManifest.recordScenePbrUnlit(
                    scenePbrMaterialOf(name, call, args),
                );
                return undefined;
            }
            // The alpha-test stamp, read when the scene first builds the
            // material: once in run order, ahead of registration.
            case "setPbrAlphaCutoff": {
                if (atRunTime || registered || started)
                    return refuse(call.node, PBR_ALPHA_CUTOFF_ORDER_REFUSAL);
                const index = scenePbrMaterialOf(name, call, args);
                const value = argument(call, 1);
                const cutoff = value && generationValue(value);
                if (!value || typeof cutoff !== "number")
                    return refuse(
                        value?.node ?? call.node,
                        "setPbrAlphaCutoff's cutoff is a number generation knows here.",
                    );
                recordPbrAlphaCutoff(
                    sceneManifest,
                    index,
                    cutoff,
                    (message, at) =>
                        refuse(
                            at === "cutoff" ? value.node : call.node,
                            message,
                        ),
                );
                return undefined;
            }
            // Its options object literals (`PBR_SUBSURFACE`), every value
            // known at generation, the thickness texture a file one.
            case "setPbrSubsurface": {
                const index = scenePbrMaterialOf(name, call, args);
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
                        return typeof value === "number" &&
                            Number.isFinite(value)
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
                        return value &&
                            value.every((lane) => Number.isFinite(lane))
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
                        texture,
                        "file",
                        PBR_SUBSURFACE.textureRefusal,
                    );
                sceneManifest.recordScenePbrSubsurface(
                    subsurface.manifest,
                    index,
                );
                preparedCalls.set(call, (engine, operands) => {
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
                });
                return undefined;
            }
            // Its options an object literal (`PBR_METALLIC_REFLECTANCE`): an
            // option undefined on this path is not passed; each map a file
            // texture, the switch a boolean generation knows, the colour
            // known, or spelled at run time beside a map.
            case "setPbrMetallicReflectance": {
                const index = scenePbrMaterialOf(name, call, args);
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
                    refuse(
                        useOnly.node,
                        PBR_METALLIC_REFLECTANCE.useOnlyRefusal,
                    );
                const colorValue = passed("color");
                const colorObject = colorValue && unview(colorValue);
                if (
                    colorValue &&
                    (colorObject?.kind !== "array" ||
                        colorObject.elements.length !== 3 ||
                        colorObject.elements.some((element) => element.spread))
                )
                    refuse(
                        colorValue.node,
                        PBR_METALLIC_REFLECTANCE.colorRefusal,
                    );
                const color = colorValue && knownColor3(colorValue);
                const knownColor =
                    color && color.every((lane) => Number.isFinite(lane))
                        ? color
                        : undefined;
                if (
                    colorValue &&
                    !knownColor &&
                    !texture &&
                    !reflectanceTexture
                )
                    refuse(
                        colorValue.node,
                        PBR_METALLIC_REFLECTANCE.colorOnlyRefusal,
                    );
                // One spelling for the call: a second path deciding another
                // is not reached.
                if (preparedCalls.has(call))
                    refuse(
                        call.node,
                        "setPbrMetallicReflectance reached on several paths is not reached yet.",
                    );
                sceneManifest.recordScenePbrMetallicReflectance(
                    {
                        hasColor: colorValue !== undefined,
                        ...(knownColor ? { color: knownColor } : {}),
                        hasMetallicTexture: texture !== undefined,
                        hasReflectanceTexture: reflectanceTexture !== undefined,
                        ...(useOnly
                            ? {
                                  useOnlyMetallicFromTexture:
                                      useOnlyKnown === true,
                              }
                            : {}),
                    },
                    index,
                );
                preparedCalls.set(call, (engine, operands) => {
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
                            spelled.optionalHandle?.("texture") ?? spelled.cpp,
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
                        textureCpp("reflectanceTexture", reflectanceTexture),
                    );
                });
                return undefined;
            }
            // The arrays the material holds, stored again first
            // (`materialArrayRestores`).
            case "markMaterialUboDirty":
                if (materialArraysMayChange())
                    uboRestores.set(call, materialArrayRestores(call, args[0]));
                return undefined;
            // Composition decorates the meshes a call can reach; one the
            // reach does not name can be any.
            case "setMeshOpacity": {
                const [mesh] = args;
                sceneManifest.recordMeshOpacityTarget(
                    mesh?.kind === "mesh" ? mesh.sceneMeshIndex : undefined,
                );
                return undefined;
            }
            case "setSubtreeVisible":
                subtreeVisible(call);
                return undefined;
            // The node-particle family's frozen path: generation builds and
            // steps each set, the bake draws it; what generation consumes
            // the reach erases (`generated`).
            // Prepared VAT payloads the run builds: each record's own
            // fields, its bone captures none (`bbl::ir::vat_bakes`).
            // CSG and CSG2 (`csg-sources.ts`): each solid is generation's
            // plan, which an output's bake replays; the run spells only
            // the output meshes.
            case "createCsgFromMesh": {
                const mesh = argument(call, 0);
                const source =
                    (mesh && csgSource(mesh)) ??
                    refuse(mesh?.node ?? call.node, CSG_OUTPUT.sourceRefusal);
                const slot = argument(call, 1);
                const materialSlot = slot ? generationValue(slot) : 0;
                return typeof materialSlot === "number"
                    ? {
                          kind: "csg-solid",
                          plan: { op: "from-mesh", source, materialSlot },
                      }
                    : refuse(
                          slot?.node ?? call.node,
                          CSG_OUTPUT.materialSlotRefusal,
                      );
            }
            case "csgUnion":
            case "csgSubtract":
            case "csgIntersect": {
                const op =
                    csgBooleanNames.find((each) => each === name) ??
                    refuse(call.node, `${name} is no CSG boolean.`);
                const [left, right] = [args[0], args[1]].map((each) =>
                    each?.kind === "csg-solid"
                        ? each.plan
                        : refuse(call.node, CSG_OUTPUT.solidRefusal),
                );
                return {
                    kind: "csg-solid",
                    plan: { op, left: left!, right: right! },
                };
            }
            case "createMeshFromCsg": {
                const solid =
                    args[1]?.kind === "csg-solid"
                        ? args[1]
                        : refuse(call.node, CSG_OUTPUT.solidRefusal);
                return csgMeshes(call, false, args, {
                    defaultName: CSG_OUTPUT.defaultName,
                    nameRefusal: CSG_OUTPUT.nameRefusal,
                    bake: (output) => CSG_OUTPUT.bake(solid.plan, output),
                });
            }
            case "initializeCsg2Async":
                csg2Ready = true;
                return undefined;
            case "createCsg2FromMesh": {
                if (!csg2Ready) return refuse(call.node, CSG2_READY_REFUSAL);
                const mesh = argument(call, 0);
                const source =
                    (mesh && csgSource(mesh)) ??
                    refuse(mesh?.node ?? call.node, CSG2_SOURCE_REFUSAL);
                const slot = argument(call, 1);
                const known = slot ? generationValue(slot) : 0;
                const materialSlot = csg2MaterialSlot(
                    typeof known === "number" ? known : undefined,
                    (message) => refuse(slot?.node ?? call.node, message),
                );
                return {
                    kind: "csg2-solid",
                    plan: { op: "from-mesh", source, materialSlot },
                };
            }
            case "csg2Subtract":
            case "csg2Intersect":
            case "csg2Add": {
                const op =
                    csg2BooleanNames.find((each) => each === name) ??
                    refuse(call.node, `${name} is no CSG2 boolean.`);
                const left = liveSolid(args[0], call);
                const right = liveSolid(args[1], call);
                return {
                    kind: "csg2-solid",
                    plan: { op, left: left.plan, right: right.plan },
                };
            }
            case "disposeCsg2":
                disposedSolids.add(liveSolid(args[0], call));
                return undefined;
            case "createMeshFromCsg2":
            case "createMeshesFromCsg2": {
                const solid = liveSolid(args[1], call);
                return csgMeshes(call, name === "createMeshesFromCsg2", args, {
                    defaultName: CSG2_OUTPUT.defaultName,
                    nameRefusal: CSG2_OUTPUT.nameRefusal,
                    bake: (output, materialCount, fail) =>
                        CSG2_OUTPUT.bake(
                            solid.plan,
                            output,
                            materialCount,
                            fail,
                        ),
                });
            }
            case "createVatBakeResults": {
                const prepared = argument(call, 1);
                const list = prepared && unview(prepared);
                if (
                    list?.kind !== "array" ||
                    list.elements.some((each) => each.spread)
                )
                    return refuse(
                        prepared?.node ?? call.node,
                        "createVatBakeResults takes an array literal of its prepared records here.",
                    );
                for (const element of list.elements) {
                    const record = unview(element.value);
                    const called = programCallee(record);
                    const returned = called && returnedLast(called)?.returned;
                    const fields =
                        objectFields(record) ??
                        (returned && objectFields(returned));
                    if (!fields)
                        refuse(
                            element.value.node,
                            "A prepared VAT record is an object literal, or a function's returned one, here.",
                        );
                    for (const capture of Object.keys(VAT_BONE_CAPTURE_FIELDS))
                        if (fields.has(capture))
                            refuse(
                                element.value.node,
                                `A prepared VAT record's ${capture} is not reached yet.`,
                            );
                }
                preparedCalls.set(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const records = at(1);
                    return `bbl::ir::vat_bakes(${at(0).cpp}, ${records.boxed?.() ?? records.cpp})`;
                });
                return undefined;
            }
            // A native set's emitter provider: its function, which the
            // engine calls each frame, walked as a callback; its value the
            // function, which the build samples.
            case "withNodeParticleEmitterProvider": {
                if (atRunTime)
                    refuse(call.node, NATIVE_NODE_PARTICLES.providerOrder);
                if (
                    sceneManifest.reachedNodeParticles.steps.some(
                        (step) => step.op === "random",
                    )
                )
                    refuse(
                        call.node,
                        NATIVE_NODE_PARTICLES.providerAfterRandom,
                    );
                const provider = argument(call, 0);
                const fn =
                    (provider && callbackFunction(provider)) ??
                    refuse(
                        provider?.node ?? call.node,
                        `${name}'s provider is reached as a function literal or a local declared with one only.`,
                    );
                if (fn.parameters.length > 0)
                    refuse(
                        provider?.node ?? call.node,
                        `${name}'s provider declares more parameters than the runtime passes it.`,
                    );
                callbacks.add(fn);
                reachUnorderedFunction(fn);
                sceneManifest.reachedNodeParticles.nativeProvider = true;
                preparedCalls.set(
                    call,
                    (_engine, operands) =>
                        spelledOperand(call, name, operands)(0).cpp,
                );
                return {
                    kind: "particle-provider",
                    options: particleBuildOptions(argument(call, 1)),
                };
            }
            case "parseNodeParticleSource": {
                const source = argument(call, 0);
                if (!source)
                    return refuse(
                        call.node,
                        "parseNodeParticleSource takes its graph.",
                    );
                generated.add(call);
                return { kind: "particle-graph", graph: particleGraph(source) };
            }
            // The graph marked for the pin's normalizer, which the bake runs
            // where the scene ran it (`NodeParticleGraphSource.normalized`).
            case "normalizeNodeParticleGraph": {
                const [graph] = args;
                if (graph?.kind !== "particle-graph")
                    return refuse(
                        call.node,
                        `${name} takes a graph parseNodeParticleSource parsed.`,
                    );
                return {
                    kind: "particle-graph",
                    graph: { ...graph.graph, normalized: true },
                };
            }
            case "buildNodeParticleSet":
            case "buildNodeParticleSetWithBlendModes":
            case "buildNodeParticleSetWithFlowMaps":
            case "buildNodeParticleSetWithNoiseTextures": {
                const graph = args[2];
                if (graph?.kind !== "particle-graph")
                    return refuse(
                        call.node,
                        `${name} takes a graph parseNodeParticleSource parsed.`,
                    );
                // A provider made where it is passed (`withNodeParticleEmitterProvider`)
                // makes the set native: built at run time over the provider.
                const passed = argument(call, 3);
                const provider =
                    args[3]?.kind === "particle-provider" ? args[3] : undefined;
                if (
                    provider &&
                    engineCallName(unview(passed ?? call)) !==
                        "withNodeParticleEmitterProvider"
                )
                    refuse(
                        passed?.node ?? call.node,
                        "A native emitter provider is reached where its build is passed it only.",
                    );
                if (provider && atRunTime)
                    refuse(call.node, NATIVE_NODE_PARTICLES.buildOrder);
                requireOneParticleKind(particleBake, !!provider, call.node);
                const options =
                    provider?.options ?? particleBuildOptions(passed);
                const sets = sceneManifest.reachedNodeParticles.sets;
                sets.push({
                    graph: graph.graph,
                    builder: name,
                    ...options,
                    ...(name === "buildNodeParticleSetWithFlowMaps"
                        ? { camera: flowMapCamera(args[1], call.node) }
                        : {}),
                    ...(provider ? { native: true as const } : {}),
                });
                const set = sets.length - 1;
                if (!provider) {
                    generated.add(call);
                    return { kind: "particle-set", set };
                }
                generated.delete(call);
                preparedCalls.set(call, (_engine, operands) => {
                    const callback = spelledOperand(
                        call,
                        name,
                        operands,
                    )(3).cpp;
                    return `[&](const auto& provider) { ${NATIVE_NODE_PARTICLES.initializeCpp(set, "provider", NATIVE_NODE_PARTICLES.sampleCpp("provider"))}; return bbl::ir::Value(); }(bbl::ir::f32_array_callback(${callback}))`;
                });
                return { kind: "particle-set", set };
            }
            case "startParticleSystem":
            case "stopParticleSystem":
            case "animateParticleSystem": {
                const [system] = args;
                if (system?.kind !== "particle-system")
                    return refuse(
                        call.node,
                        "This particle system did not come from a built node-particle set.",
                    );
                const { set, system: index } = system;
                // A native set's system runs at run time.
                if (sceneManifest.reachedNodeParticles.sets[set]?.native) {
                    generated.delete(call);
                    preparedCalls.set(call, (_engine, operands) =>
                        name === "animateParticleSystem"
                            ? NATIVE_NODE_PARTICLES.animateCpp(
                                  set,
                                  index,
                                  spelledOperand(
                                      call,
                                      name,
                                      operands,
                                  )(1).number?.() ??
                                      refuse(
                                          call.node,
                                          "animateParticleSystem's scaled ratio is a number here.",
                                      ),
                              )
                            : NATIVE_NODE_PARTICLES.lifecycleCpp(
                                  set,
                                  index,
                                  name === "startParticleSystem",
                              ),
                    );
                    return undefined;
                }
                const ratio =
                    name === "animateParticleSystem"
                        ? generationValue(argument(call, 1) ?? call)
                        : undefined;
                if (
                    name === "animateParticleSystem" &&
                    typeof ratio !== "number"
                )
                    refuse(
                        call.node,
                        "animateParticleSystem's scaled ratio is a number generation knows.",
                    );
                recordParticleStep(
                    particleBake,
                    typeof ratio === "number"
                        ? { op: "animate", set, system: index, ratio }
                        : {
                              op:
                                  name === "startParticleSystem"
                                      ? "start"
                                      : "stop",
                              set,
                              system: index,
                          },
                    call.node,
                );
                generated.add(call);
                return undefined;
            }
            // The text family's static path: the font loaded and each
            // default text data shaped at generation (the entry compiler's
            // `loadTextFont`, `recordTextData`).
            case "loadFont": {
                const source = argument(call, 0);
                const url = source && generationValue(source);
                if (typeof url !== "string")
                    return refuse(
                        call.node,
                        "loadFont takes a font URL generation knows.",
                    );
                const loaded = readingAsset(call.node, () =>
                    loadTextFont(textRecords, url),
                );
                if (typeof loaded === "string")
                    return refuse(call.node, loaded);
                generated.add(call);
                return { kind: "text-font", font: loaded };
            }
            case "createDefaultTextData": {
                const [font] = args;
                if (font?.kind !== "text-font")
                    return refuse(
                        call.node,
                        "createDefaultTextData takes a font loadFont loaded.",
                    );
                const size = generationValue(argument(call, 1) ?? call);
                if (!isTextLayoutNumber(size))
                    return refuse(
                        call.node,
                        "Text font size must be finite and not negative zero for static materialization.",
                    );
                const content = argument(call, 2);
                const text = content && generationValue(content);
                if (text !== UNKNOWN_AT_GENERATION && typeof text !== "string")
                    return refuse(
                        content?.node ?? call.node,
                        "Text content requires a string.",
                    );
                const layout: StaticTextLayout = {
                    fontSizePx: size,
                    text: typeof text === "string" ? text : "",
                    ...(typeof text === "string" ? {} : { live: true }),
                };
                const color = argument(call, 3);
                const known = color && generationValue(color);
                // A colour the run computes (slider values) makes the text
                // live, its colour read at run time, as the entry compiler's.
                const liveColor = known === UNKNOWN_AT_GENERATION;
                if (liveColor) layout.live = true;
                else if (color && known !== undefined) {
                    if (
                        !Array.isArray(known) ||
                        known.length !== 4 ||
                        !known.every(isTextLayoutNumber)
                    )
                        return refuse(
                            color.node,
                            "Static text color requires four known numeric components; a colour the run computes is not spelled yet.",
                        );
                    layout.color = known;
                }
                const options = argument(call, 4);
                const bag = options && unview(options);
                if (options && generationValue(options) !== undefined) {
                    if (bag?.kind !== "object")
                        return refuse(
                            options.node,
                            "Text layout options must be a direct static object literal; retained or dynamic option records are not materialized.",
                        );
                    layout.options = staticTextLayoutOptions(
                        bag.layout.fields.map(({ name }, index) => [
                            name,
                            generationValue(bag.fields[index]!),
                        ]),
                        (_option, message) => refuse(options.node, message),
                    );
                }
                const row = recordTextData(textRecords, font.font, layout);
                if (typeof row === "string") return refuse(call.node, row);
                if (row.layout.live) reachFeature("text:layout", call.node);
                preparedCalls.set(call, (_engine, operands) => {
                    if (!row.layout.live) return textDataCreationCpp(row, "");
                    const at = spelledOperand(call, name, operands);
                    const text =
                        at(2).text?.() ??
                        refuse(
                            call.node,
                            "A live text data's text is a string here.",
                        );
                    if (!liveColor) return textDataCreationCpp(row, text);
                    // The colour's lanes, bound with the operands that run
                    // code in source order (the engine call's bindings).
                    const lanes =
                        at(3).lanes?.(4) ??
                        refuse(
                            color?.node ?? call.node,
                            "A live text colour is an array of four numbers here.",
                        );
                    return textDataCreationCpp(
                        row,
                        text,
                        `bbl::js::Tuple<4>{${lanes.join(", ")}}`,
                    );
                });
                return undefined;
            }
            // Before the engine's start, nothing (the start builds from the
            // final records), as the entry compiler's; its operands run no
            // code, its options are booleans generation knows. After it,
            // or where it may run after it, the material's rows rebuilt
            // (`RUNTIME_REBUILD_MATERIAL`), its completion a promise or
            // undefined.
            case "rebuildMaterial": {
                const options = argument(call, 2);
                const known = options ? generationValue(options) : {};
                if (
                    !isPlainRecord(known) ||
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
                if ((atRunTime && !runsInPlace(call)) || started) {
                    if (known.rebuildFrameGraph === true)
                        return refuse(
                            call.node,
                            RUNTIME_REBUILD_MATERIAL.frameGraphRefusal,
                        );
                    if (sceneRegistrations.length === 0)
                        return refuse(
                            call.node,
                            RUNTIME_REBUILD_MATERIAL.unregisteredRefusal,
                        );
                    reachFeature(RUNTIME_REBUILD_MATERIAL.feature, call.node);
                    preparedCalls.set(call, (engine, operands) => {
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
                    });
                    return undefined;
                }
                const reads = definesAccessors(program);
                if (
                    call.kind !== "call" ||
                    call.arguments.some((each) => hasEffects(each.value, reads))
                )
                    return refuse(
                        call.node,
                        "A rebuildMaterial before startEngine whose operands run code is not reached yet.",
                    );
                preparedCalls.set(call, () => "bbl::ir::Value()");
                return undefined;
            }
            // A text update or a weight write lays the text out at run time:
            // every text data is live, as the entry compiler makes it.
            case "updateDefaultTextData":
            case "updateTextData":
            case "loadFontWeightOffset":
                promoteLiveTextData(textRecords);
                return undefined;
            case "createTextRenderable":
                preparedCalls.set(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return `bbl::create_text_renderable(${at(0).cpp}, ${textRenderableOptionsCpp(argument(call, 1), operands[1])})`;
                });
                return undefined;
            // The scene's text list is settled before the engine's start
            // (the entry compiler's text admissions).
            case "addTextRenderableToScene":
                if (started)
                    refuse(
                        call.node,
                        "Text attachment requires definite initialization; live text list rebuilding is not represented.",
                    );
                textAttached = true;
                return undefined;
            // The pin's enabler returns the set it installed on.
            case "enableNodeParticleBlendModes": {
                const [set] = args;
                if (set?.kind !== "particle-set")
                    return refuse(
                        call.node,
                        "enableNodeParticleBlendModes takes a set a node-particle build made.",
                    );
                recordParticleBlendModes(particleBake, set.set, call.node);
                generated.add(call);
                return set;
            }
            case "registerNodeParticleSet": {
                const set = args[1];
                if (set?.kind !== "particle-set")
                    return refuse(
                        call.node,
                        "registerNodeParticleSet takes a set a node-particle build made.",
                    );
                const options = argument(call, 2);
                const known = options && generationValue(options);
                if (
                    options &&
                    (!isPlainRecord(known) ||
                        Object.keys(known).some((key) => key !== "autoStart") ||
                        (known["autoStart"] !== undefined &&
                            typeof known["autoStart"] !== "boolean"))
                )
                    return refuse(
                        options.node,
                        "registerNodeParticleSet takes 'autoStart', a boolean generation knows.",
                    );
                const autoStart =
                    isPlainRecord(known) &&
                    typeof known["autoStart"] === "boolean"
                        ? known["autoStart"]
                        : pinnedDefaultFlag("nodeParticleAutoStart");
                const earlier = particleRegistrations.get(set.set) ?? [];
                const registration = recordParticleRegistration(
                    particleBake,
                    set.set,
                    autoStart,
                    call.node,
                    earlier.length > 0 &&
                        earlier.every((each) => exclusiveArms(each, call)),
                );
                particleRegistrations.set(set.set, [...earlier, call]);
                preparedCalls.set(call, (engine, operands) =>
                    particleRegistrationCpp(
                        engine,
                        spelledOperand(call, name, operands)(0).cpp,
                        registration,
                    ),
                );
                return undefined;
            }
            // A frozen set's pure-2D binding, its options generation knows.
            case "registerNodeParticleSet2D":
            case "registerNodeParticleSet2DWithBlendModes": {
                const set = args[1];
                if (set?.kind !== "particle-set")
                    return refuse(
                        call.node,
                        `${name} takes a set a node-particle build made.`,
                    );
                const { options, runtimeOrigin } = sprite2dKnownOptions(
                    argument(call, 2),
                );
                const { request, live } = recordParticleSprite2D(
                    particleBake,
                    set.set,
                    name === "registerNodeParticleSet2DWithBlendModes",
                    options,
                    call.node,
                );
                // A live set draws from the seeded JS generator, natively.
                if (live) jsRandomReached = true;
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const lanes = runtimeOrigin
                        ? (at(2).field?.("originPx")?.lanes?.(2) ??
                          refuse(
                              call.node,
                              "A pure-2D binding's run-time originPx is spelled as a pair.",
                          ))
                        : undefined;
                    return particleSprite2DCpp(
                        engine,
                        at(0).cpp,
                        request,
                        lanes && [lanes[0]!, lanes[1]!],
                    );
                });
                return { kind: "particle-2d-binding", request, live };
            }
            case "createParticleBillboard": {
                const [system] = args;
                if (system?.kind !== "particle-system")
                    return refuse(
                        call.node,
                        "This particle system did not come from a built node-particle set.",
                    );
                recordParticleBillboard(
                    particleBake,
                    system.set,
                    system.system,
                    call.node,
                );
                preparedCalls.set(call, (engine) =>
                    particleBillboardCpp(engine, system.set, system.system),
                );
                return undefined;
            }
            case "syncParticleBillboard": {
                const [system] = args;
                if (system?.kind !== "particle-system")
                    return refuse(
                        call.node,
                        "This particle system did not come from a built node-particle set.",
                    );
                recordParticleBillboardSync(
                    particleBake,
                    system.set,
                    system.system,
                    call.node,
                );
                preparedCalls.set(call, (engine, [, billboard]) =>
                    particleBillboardSyncCpp(
                        engine,
                        system.set,
                        system.system,
                        billboard?.cpp ?? "",
                    ),
                );
                return undefined;
            }
            // A primitive physics aggregate: its pinned shape type by name,
            // its options spelled at run time.
            case "createPhysicsAggregate": {
                const shape = argument(call, 2);
                const options = argument(call, 3);
                if (!shape || !options)
                    return refuse(
                        call.node,
                        "createPhysicsAggregate takes its shape type and options.",
                    );
                const member = physicsShapeTypeMember(
                    pinnedEnumArgument(shape, "PhysicsShapeType"),
                    false,
                    (message) => refuse(shape.node, message),
                );
                checkPhysicsAggregateOptions(options);
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return reached.spell(engine, [
                        at(0).cpp,
                        at(1).cpp,
                        member,
                        physicsAggregateOptionsFromBag(at(3)),
                    ]);
                });
                return undefined;
            }
            // A constraint between two bodies: its pinned type (each arm of
            // a conditional), options of anchor vectors written as
            // `{ x, y, z }` and limits of whole rows, all spelled at run time.
            case "createPhysicsConstraint": {
                const type = argument(call, 3);
                if (!type)
                    return refuse(
                        call.node,
                        "createPhysicsConstraint takes its constraint type.",
                    );
                const arms = (value: IrExpression): IrExpression[] => {
                    const read = unview(value);
                    return read.kind === "conditional"
                        ? [...arms(read.then), ...arms(read.otherwise)]
                        : [value];
                };
                for (const arm of arms(type))
                    if (!pinnedEnumArgument(arm, "PhysicsConstraintType"))
                        refuse(
                            arm.node,
                            "A constraint type other than a PhysicsConstraintType member is not reached.",
                        );
                const options = argument(call, 4);
                const object = options && unview(options);
                if (
                    object &&
                    (object.kind !== "object" ||
                        object.layout.fields.some(
                            (field) =>
                                !PHYSICS_CONSTRAINT_OPTIONS.includes(
                                    field.name,
                                ),
                        ))
                )
                    refuse(object.node, PHYSICS_CONSTRAINT_REFUSALS.options);
                for (const [vector] of PHYSICS_CONSTRAINT_VECTORS)
                    if (options) checkVectorLiteral(options, vector);
                const limits = argument(call, 5);
                const rows = limits && unview(limits);
                if (rows && rows.kind !== "array")
                    refuse(rows.node, PHYSICS_CONSTRAINT_REFUSALS.limits);
                for (const row of rows?.kind === "array" ? rows.elements : []) {
                    const limit = unview(row.value);
                    if (
                        row.spread ||
                        limit.kind !== "object" ||
                        limit.layout.fields.some(
                            (field) =>
                                !PHYSICS_CONSTRAINT_LIMIT.includes(field.name),
                        )
                    )
                        refuse(
                            row.value.node,
                            PHYSICS_CONSTRAINT_REFUSALS.limitFields,
                        );
                    if (
                        !PHYSICS_CONSTRAINT_LIMIT.every((name) =>
                            objectField(row.value, name),
                        )
                    )
                        refuse(
                            row.value.node,
                            PHYSICS_CONSTRAINT_REFUSALS.limitBounds,
                        );
                    const axis = objectField(row.value, "axis");
                    if (
                        axis &&
                        !pinnedEnumArgument(axis, "PhysicsConstraintAxis")
                    )
                        refuse(
                            axis.node,
                            "A limit axis other than a PhysicsConstraintAxis member is not reached.",
                        );
                }
                return undefined;
            }
            // A physics shape by its pinned type's arm, its geometry or
            // mesh spelled at run time.
            case "createPhysicsShape": {
                const options = argument(call, 1);
                const type = options && objectField(options, "type");
                if (!options || !type)
                    return refuse(
                        options?.node ?? call.node,
                        PHYSICS_SHAPE_REFUSAL.type,
                    );
                const member = physicsShapeTypeMember(
                    pinnedEnumArgument(type, "PhysicsShapeType"),
                    true,
                    (message) => refuse(type.node, message),
                );
                const shape = physicsShapeCall(options, member, (feature) =>
                    reachFeature(feature, call.node),
                );
                preparedCalls.set(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return shape(at(0).cpp, at(1));
                });
                return undefined;
            }
            // A mesh's thin-instance pool and its streams
            // (`THIN_INSTANCE_OPERATIONS`), as the entry compiler records
            // them; a pool attached out of run order (whether a frame draws
            // the mesh without it is the run's) is not reached yet.
            case "setThinInstances":
            case "setThinInstanceColors":
            case "setThinInstanceCount":
            case "setThinInstanceMatrix":
            case "flushThinInstances":
            case "addThinInstance":
            case "removeThinInstance":
            case "enableThinInstanceGpuCulling": {
                const mesh = args[0];
                // A mesh the reach does not know, in a program making no
                // mesh of its own, is a loaded one: the entry compiler
                // records no scene mesh profile of its pool either.
                if (
                    name === "setThinInstances" &&
                    mesh === undefined &&
                    !makesOwnMeshes()
                )
                    return undefined;
                // A pool's stream or count on a mesh only the run knows,
                // which names one owning a pool (`attachesPools`).
                if (
                    mesh === undefined &&
                    name !== "setThinInstances" &&
                    name !== "enableThinInstanceGpuCulling" &&
                    attachesPools()
                ) {
                    if (name === "setThinInstanceColors")
                        sceneManifest.recordThinInstanceColorMesh(undefined);
                    return undefined;
                }
                if (mesh?.kind !== "mesh")
                    return refuse(
                        call.node,
                        `${name} takes a mesh the engine reach knows.`,
                    );
                if (name === "setThinInstances") {
                    // Out of run order, on a mesh its synchronous function
                    // made before: no frame draws the mesh without it.
                    if (
                        atRunTime &&
                        !madeInSegment(args[0] && argument(call, 0))
                    )
                        refuse(
                            call.node,
                            "A thin-instance pool attached out of run order is not reached yet.",
                        );
                    sceneManifest.recordThinInstanceMesh(mesh.sceneMeshIndex);
                } else if (name === "setThinInstanceColors")
                    sceneManifest.recordThinInstanceColorMesh(
                        mesh.sceneMeshIndex,
                    );
                // A pool's count or its matrices' publication, wherever
                // the run updates it (`THIN_INSTANCE_UPDATES`).
                else if (
                    name === "setThinInstanceCount" ||
                    name === "setThinInstanceMatrix" ||
                    name === "flushThinInstances" ||
                    name === "addThinInstance" ||
                    name === "removeThinInstance"
                )
                    sceneManifest.recordThinInstanceMesh(mesh.sceneMeshIndex);
                else {
                    const flag = argument(call, 1);
                    const known = flag
                        ? generationValue(flag)
                        : thinInstanceGpuCullingDefault();
                    if (
                        !reachThinInstanceGpuCulling(
                            sceneManifest,
                            {
                                kind: "mesh",
                                cpp: "",
                                sceneMeshIndex: mesh.sceneMeshIndex,
                            },
                            typeof known === "boolean" ? known : undefined,
                            (feature) => reachFeature(feature, call.node),
                            (message) => refuse(call.node, message),
                        )
                    )
                        refuse(
                            call.node,
                            "An enableThinInstanceGpuCulling the pin returns early from is not spelled yet.",
                        );
                }
                return undefined;
            }
            // A body enum argument, a value of its pinned enum, narrows at
            // the generated enum boundary; a body binds to a scene node.
            // A scene node `setParent` moves that may be an imported root:
            // later writes through that root are stale (`assetRootWrite`).
            case "setParent": {
                const node = argument(call, 0);
                if (node && !sceneNodeKind(node)) {
                    if (atRunTime)
                        return refuse(
                            call.node,
                            "A setParent of a scene node that may be an imported root, out of run order, is not reached yet: the writes through the root it makes stale are run order's.",
                        );
                    reparentRoot(args[0]);
                }
                return undefined;
            }
            case "createPhysicsBody":
            case "setPhysicsBodyMotionType":
            case "setPhysicsBodyPrestepType": {
                if (!ts.isCallExpression(call.node))
                    return refuse(call.node, `${name} is a call.`);
                const [index, enumName] =
                    name === "setPhysicsBodyPrestepType"
                        ? ([1, "PhysicsPrestepType"] as const)
                        : ([2, "PhysicsMotionType"] as const);
                expectPinnedBodyEnumArgument(
                    checker,
                    call.node,
                    index,
                    enumName,
                    refuse,
                );
                const node = argument(call, 1);
                if (
                    name === "createPhysicsBody" &&
                    !(node && sceneNodeKinds(node))
                )
                    return refuse(
                        node?.node ?? call.node,
                        "createPhysicsBody binds a body to a scene node: a mesh or a transform node.",
                    );
                return undefined;
            }
            // A child shape placed by its node's pose under its parent's:
            // each a mesh or a transform node.
            case "addPhysicsShapeChildFromParent": {
                for (const index of [2, 4]) {
                    const node = argument(call, index);
                    if (!(node && sceneNodeKinds(node)))
                        refuse(
                            node?.node ?? call.node,
                            PHYSICS_CHILD_PLACEMENT_REFUSAL,
                        );
                }
                return undefined;
            }
            // An ArcRotate camera's limits, each a number; a limit typed
            // optional (the entry compiler's nullable arm) is not spelled.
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
            // The group operations the engine spells for a glTF group; a
            // property group shares its pinned type, and its manager
            // drives it.
            case "goToFrame":
            case "playAnimation":
            case "pauseAnimation":
            case "stopAnimation":
                // A property group's (`PROPERTY_GROUP_OPERATIONS`), its seek
                // taking no engine argument.
                if (args[0]?.kind === "property-animation-group")
                    return argument(call, 2) === undefined
                        ? undefined
                        : refuse(
                              call.node,
                              "goToFrame on a property-animation group takes no engine argument.",
                          );
                // Beside property groups, only a group the reach knows is
                // a glTF one: emission spells the glTF row on it.
                if (propertyGroups && args[0]?.kind !== "gltf-animation-group")
                    refuse(
                        call.node,
                        `${name} in a program with property animation groups is not reached yet.`,
                    );
                return undefined;
            // A clustered light container, its lights and its addition to a
            // scene, in run order as the entry compiler records them
            // (`CLUSTERED_LIGHTS`).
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
                if (container?.kind !== "clustered-light-container")
                    return refuse(
                        call.node,
                        "A clustered light container must be a `createClusteredLightContainer` value.",
                    );
                if (name !== "addClusteredLightContainer") {
                    if (container.state.frozen)
                        return refuse(
                            call.node,
                            CLUSTERED_LIGHTS.frozenRefusal,
                        );
                    if (name === "createClusteredSpotLight")
                        container.state.hasSpots = true;
                    return undefined;
                }
                if (atRunTime)
                    refuse(
                        call.node,
                        "addClusteredLightContainer out of run order is not reached yet: it bakes the layout the lights created before it decide.",
                    );
                if (container.state.frozen)
                    return refuse(
                        call.node,
                        CLUSTERED_LIGHTS.secondSceneRefusal,
                    );
                container.state.frozen = true;
                sceneManifest.reachClusteredContainer(
                    container.state,
                    call.node,
                );
                return undefined;
            }
            // A polyhedron's table row by the type generation knows, its
            // sizes and flatness spelled at run time (`POLYHEDRON`).
            case "createPolyhedron": {
                const options = argument(call, 1);
                const fields = options && unview(options);
                if (
                    options &&
                    (fields?.kind !== "object" ||
                        fields.layout.fields.some(
                            (field) =>
                                !POLYHEDRON.options.some(
                                    (option) => option === field.name,
                                ),
                        ))
                )
                    return refuse(options.node, POLYHEDRON.optionsRefusal);
                const typeField =
                    fields?.kind === "object"
                        ? objectField(fields, "type")
                        : undefined;
                const type = typeField && generationValue(typeField);
                if (typeField && typeof type !== "number")
                    return refuse(typeField.node, POLYHEDRON.typeRefusal);
                preparedCalls.set(call, (engine, [, spelled]) =>
                    POLYHEDRON.cpp(
                        engine,
                        typeof type === "number" ? type : undefined,
                        (name) => {
                            const field = spelled?.field?.(name);
                            if (!field) return undefined;
                            return (
                                (name === "flat"
                                    ? field.boolean?.()
                                    : field.number?.()) ??
                                field.fail(
                                    `createPolyhedron's ${name} is not held as a ${name === "flat" ? "boolean" : "number"} here.`,
                                )
                            );
                        },
                    ),
                );
                return {
                    kind: "mesh",
                    sceneMeshIndex: sceneManifest.recordSceneMesh("from-data", {
                        hasUv2: false,
                        hasTangents: false,
                        hasColors: false,
                    }),
                };
            }
            // A glTF group's additive reference, resolved here as the
            // entry compiler resolves it (`ANIMATION_ADDITIVE`).
            case "setAnimationAdditive": {
                if (args[0]?.kind === "property-animation-group")
                    return refuse(call.node, gltfAnimationGroupOnly(name));
                if (propertyGroups)
                    refuse(
                        call.node,
                        `${name} in a program with property animation groups is not reached yet.`,
                    );
                const options = argument(call, 1);
                const fields = options && unview(options);
                if (
                    options &&
                    (fields?.kind !== "object" ||
                        fields.layout.fields.some(
                            (field) =>
                                !ANIMATION_ADDITIVE.options.some(
                                    (option) => option === field.name,
                                ),
                        ))
                )
                    return refuse(
                        options.node,
                        ANIMATION_ADDITIVE.optionsRefusal,
                    );
                const time =
                    fields?.kind === "object"
                        ? objectField(fields, "referenceTime")
                        : undefined;
                const frame =
                    fields?.kind === "object"
                        ? objectField(fields, "referenceFrame")
                        : undefined;
                if (time && frame)
                    refuse(
                        (fields ?? call).node,
                        ANIMATION_ADDITIVE.bothRefusal,
                    );
                const selected = time ?? frame;
                const reference = selected ? generationValue(selected) : 0;
                if (typeof reference !== "number")
                    return refuse(
                        (selected ?? call).node,
                        ANIMATION_ADDITIVE.unknownRefusal,
                    );
                const invalid = ANIMATION_ADDITIVE.invalid(reference);
                if (invalid) refuse((selected ?? call).node, invalid);
                preparedCalls.set(call, (engine, [group]) =>
                    ANIMATION_ADDITIVE.cpp(
                        engine,
                        group?.cpp ??
                            refuse(call.node, `${name} takes its group.`),
                        {
                            time: time !== undefined,
                            cpp: doubleLiteral(reference),
                        },
                    ),
                );
                return undefined;
            }
            // A mesh from its streams: the optional ones present decide its
            // scene mesh profile, as the entry compiler records it; one the
            // run may leave undefined is the run's, its mesh selecting its
            // attribute features at run time (`runtimeStreamsMeshCpp`).
            case "createMeshFromData": {
                const present = [5, 6, 7, 8].map((index): boolean | "run" => {
                    const stream = argument(call, index);
                    if (!stream || generationValue(stream) === undefined)
                        return false;
                    return isNullable(stream.type) ? "run" : true;
                });
                const runtimeStreams = present.includes("run");
                const sceneMeshIndex = sceneManifest.recordSceneMesh(
                    "from-data",
                    {
                        hasUv2: present[1] === true,
                        hasTangents: present[2] === true,
                        hasColors: present[3] === true,
                        ...(runtimeStreams
                            ? { runtimeStreams: true as const }
                            : {}),
                    },
                );
                preparedCalls.set(call, (engine, operands) => {
                    const [
                        ,
                        meshName,
                        positions,
                        normals,
                        indices,
                        ...streams
                    ] = operands;
                    const typed = (
                        stream: SpelledField | undefined,
                        element: "f32" | "u32",
                    ): string =>
                        stream?.typedArray?.(element, name) ??
                        refuse(
                            call.node,
                            "createMeshFromData's streams are typed arrays held as values here.",
                        );
                    const factory = retainedMeshFromDataCpp(
                        engine,
                        meshName?.text?.() ??
                            refuse(
                                call.node,
                                "createMeshFromData's name is a string here.",
                            ),
                        typed(positions, "f32"),
                        typed(normals, "f32"),
                        typed(indices, "u32"),
                        present.map((held, index) =>
                            held === "run"
                                ? `bbl::ir::optional_typed_array<float>(${streams[index]?.boxed?.() ?? refuse(call.node, "createMeshFromData's streams are held as values here.")}, ${stringLiteral(name)})`
                                : held
                                  ? `std::optional<bbl::js::F32Array>(${typed(streams[index], "f32")})`
                                  : "std::nullopt",
                        ),
                    );
                    return runtimeStreams
                        ? runtimeStreamsMeshCpp(engine, factory)
                        : factory;
                });
                return { kind: "mesh", sceneMeshIndex };
            }
            // Each group's fade target by its kind; the fade's duration and
            // weight spelled from its options.
            case "crossFadeAnimationGroups": {
                const [, from, to] = args;
                const options = argument(call, 3);
                const fields = options && unview(options);
                if (
                    fields?.kind !== "object" ||
                    fields.layout.fields.some(
                        (field) =>
                            field.name !== "durationMs" &&
                            field.name !== "toWeight",
                    )
                )
                    return refuse(
                        options?.node ?? call.node,
                        "Cross-fade options support durationMs and toWeight.",
                    );
                if (!objectField(fields, "durationMs"))
                    return refuse(
                        fields.node,
                        "crossFadeAnimationGroups requires durationMs.",
                    );
                const property = (group: Reached | undefined) =>
                    group?.kind === "property-animation-group";
                if (!property(from) || !property(to))
                    reachFeature("animation:gltf-groups", call.node);
                preparedCalls.set(
                    call,
                    (engine, [manager, fromGroup, toGroup, spelled]) => {
                        const number = (field: string) =>
                            spelled?.field?.(field)?.number?.();
                        const group = (each: SpelledField | undefined) =>
                            each?.cpp ??
                            refuse(
                                call.node,
                                "crossFadeAnimationGroups takes its groups.",
                            );
                        return crossFadeAnimationGroupsCpp(
                            manager?.cpp ??
                                refuse(
                                    call.node,
                                    "crossFadeAnimationGroups takes its manager.",
                                ),
                            engine,
                            animationFadeTargetCpp(
                                group(fromGroup),
                                property(from),
                            ),
                            animationFadeTargetCpp(
                                group(toGroup),
                                property(to),
                            ),
                            number("durationMs") ??
                                refuse(
                                    call.node,
                                    "A cross-fade's durationMs is a number here.",
                                ),
                            number("toWeight"),
                        );
                    },
                );
                return undefined;
            }
            // A mask's names and mode, folded at generation; the store that
            // takes it spells them (`animationGroupMaskCpp`).
            case "createAnimationGroupMask": {
                const listed = argument(call, 0);
                // A list a local holds is known while no read changes it.
                const read = listed && unview(listed);
                const names =
                    read &&
                    (read.kind !== "local" || unchangedLocal(read.local))
                        ? generationDocument(read)
                        : UNKNOWN_AT_GENERATION;
                if (
                    !isGenerationList(names) ||
                    !names.every((each) => typeof each === "string")
                )
                    return refuse(
                        listed?.node ?? call.node,
                        "An animation group mask lists static target names.",
                    );
                const mode = argument(call, 1);
                return {
                    kind: "animation-group-mask",
                    names,
                    include:
                        mode === undefined ||
                        animationMaskInclude(
                            pinnedEnumArgument(mode, "AnimationGroupMaskMode"),
                            (message) => refuse(mode.node, message),
                        ),
                };
            }
            // A clip's tracks and keys, as generation knows them; its
            // groups spell it (`propertyAnimationClip`).
            case "createPropertyAnimationClip": {
                const known = (index: number) => {
                    const value = argument(call, index);
                    return (
                        value &&
                        animationDocument(generationValue(value), value.node)
                    );
                };
                return {
                    kind: "animation-clip",
                    clip: propertyAnimationClip(
                        known(0) ??
                            refuse(
                                call.node,
                                "createPropertyAnimationClip takes its name.",
                            ),
                        known(1) ??
                            refuse(
                                call.node,
                                "createPropertyAnimationClip takes its tracks.",
                            ),
                        known(2),
                        stringLiteral,
                    ),
                };
            }
            // A mesh's or a camera's group over a clip generation knows,
            // spelled whole; a camera it animates replays no build.
            case "createPropertyAnimationGroup": {
                const [, target, made] = args;
                if (made?.kind !== "animation-clip")
                    return refuse(
                        call.node,
                        "createPropertyAnimationGroup takes a clip generation knows here.",
                    );
                const { clip } = made;
                // A plain record's paths, where the target is no engine
                // object the clip animates (`recordAnimationPaths`).
                const record =
                    target?.kind !== "mesh" && target?.kind !== "camera"
                        ? recordAnimationPaths(
                              checker,
                              argument(call, 1),
                              clip.paths,
                              (message) => refuse(call.node, message),
                          )
                        : undefined;
                if (!record && target?.kind !== clip.target)
                    return refuse(
                        call.node,
                        "A property animation group of a target other than a mesh or a camera its clip animates, or a plain record, is not reached yet.",
                    );
                if (target?.kind === "camera") cameraPrograms.set(target, null);
                const options = argument(call, 3);
                const spelledOptions = propertyAnimationGroupOptions(
                    options &&
                        animationDocument(
                            generationValue(options),
                            options.node,
                        ),
                    clip,
                    (message) => refuse(call.node, message),
                );
                preparedCalls.set(call, (engine, [manager, owner]) => {
                    const spelledTarget =
                        owner ??
                        refuse(
                            call.node,
                            "createPropertyAnimationGroup takes its target.",
                        );
                    return propertyAnimationGroupCpp(
                        manager?.cpp ??
                            refuse(
                                call.node,
                                "createPropertyAnimationGroup takes its manager.",
                            ),
                        engine,
                        record
                            ? `{${record
                                  .map((path) =>
                                      recordAnimationTargetCpp(
                                          spelledTarget.boxed?.() ??
                                              refuse(
                                                  call.node,
                                                  "A property animation record target is not held as a value.",
                                              ),
                                          path,
                                      ),
                                  )
                                  .join(", ")}}`
                            : propertyAnimationTargetsCpp(
                                  clip.target,
                                  spelledTarget.cpp,
                                  clip.paths.length,
                              ),
                        clip.cpp,
                        spelledOptions,
                    );
                });
                return { kind: "property-animation-group" };
            }
            case "createPbrMaterial": {
                const { options, runTime, plugins } = pbrMaterialValues(
                    argument(call, 0),
                );
                const decided = decidePbrMaterialOptions(
                    sceneManifest,
                    options,
                );
                const material: Value = {
                    kind: "material",
                    cpp: "",
                    scenePbrMaterialIndex: decided.scenePbrMaterialIndex,
                };
                const attach =
                    plugins && pbrMaterialPlugins(call, plugins, material);
                preparedCalls.set(call, (engine, operands) =>
                    createdPbrMaterialCpp(
                        engine,
                        decided,
                        runTime,
                        operands[0],
                        (struct) => reached.spell(engine, [struct]),
                        attach,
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
                        ? `${sceneManifest.esmGeneratorOrdinal()}u`
                        : undefined;
                const { lightIdentity } = light.value;
                const index = sceneManifest.recordShadowGenerator({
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
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return shadowGeneratorCpp(
                        spec,
                        options,
                        operands[2],
                        esmIndex,
                        `shadow_options_${index}`,
                        (struct) =>
                            reached.spell(engine, ["", at(1).cpp, struct]),
                        (message) => refuse(call.node, message),
                    );
                });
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
                    pinnedHandleKind(generatorArgument.type) !==
                        "shadow-generator"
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
                    sceneManifest,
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
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const meshes = at(1);
                    return reached.spell(engine, [
                        at(0).cpp,
                        meshes.elements
                            ? `std::vector<bbl::MeshHandle>{${meshes
                                  .elements()
                                  .map((mesh) => mesh.cpp)
                                  .join(", ")}}`
                            : `bbl::ir::engine_handles<bbl::MeshHandle>(${meshes.cpp}, "a mesh")`,
                    ]);
                });
                return undefined;
            }
            case "createEffectWrapper": {
                const options = argument(call, 1);
                if (!options)
                    return refuse(
                        call.node,
                        "createEffectWrapper takes its descriptor.",
                    );
                const index = sceneManifest.recordEffect(
                    effectWrapperDescriptor(options),
                );
                prepared.set(options, `${index}u`);
                return undefined;
            }
            // One uniform binding over its fragment (`uniformEffectManifest`).
            case "createUniformEffectWrapper": {
                const options = argument(call, 1);
                const known = options && generationValue(options);
                if (
                    !options ||
                    !isKnownRecord(known) ||
                    Object.keys(known).some(
                        (key) =>
                            !(
                                UNIFORM_EFFECT.options as readonly string[]
                            ).includes(key),
                    )
                )
                    return refuse(
                        options?.node ?? call.node,
                        UNIFORM_EFFECT.optionsRefusal,
                    );
                const {
                    name: effectName,
                    fragmentWGSL,
                    uniformByteLength,
                } = known;
                if (
                    typeof fragmentWGSL !== "string" ||
                    typeof uniformByteLength !== "number" ||
                    (effectName !== undefined && typeof effectName !== "string")
                )
                    return refuse(options.node, UNIFORM_EFFECT.required);
                const index = sceneManifest.recordEffect(
                    uniformEffectManifest(
                        effectName,
                        fragmentWGSL,
                        uniformByteLength,
                        (_option, message) => refuse(options.node, message),
                    ),
                );
                prepared.set(options, `${index}u`);
                return undefined;
            }
            // The pool's sampler: its descriptor generation knows, each
            // member a GPUSamplerDescriptor's, as the entry compiler reads it.
            case "getOrCreateSampler": {
                const descriptor = argument(call, 1);
                if (!descriptor) return undefined;
                const known = generationValue(descriptor);
                if (!isKnownRecord(known))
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
                prepared.set(descriptor, pooledSamplerStateCpp(given));
                return undefined;
            }
            case "createEffectRenderer": {
                const options = argument(call, 2);
                if (options)
                    prepared.set(options, effectRendererOptions(options));
                return undefined;
            }
            // The binding a name or number generation knows.
            case "setEffectTexture": {
                const key = argument(call, 1);
                const known = key && generationValue(key);
                if (
                    !key ||
                    (typeof known !== "string" && typeof known !== "number")
                )
                    return refuse(
                        key?.node ?? call.node,
                        "setEffectTexture takes a binding name or number generation knows here.",
                    );
                prepared.set(
                    key,
                    typeof known === "number"
                        ? effectBindingKeyCpp("number", doubleLiteral(known))
                        : effectBindingKeyCpp("string", stringLiteral(known)),
                );
                return undefined;
            }
            case "createShaderMaterial": {
                const options = argument(call, 0);
                if (!options)
                    return refuse(
                        call.node,
                        "createShaderMaterial takes its options.",
                    );
                if (
                    keepsShaderCreations({
                        checker,
                        program: compilerProgram,
                        symbols: moduleReferences.symbols,
                    })
                )
                    refuse(
                        call.node,
                        "A shader material whose creation options the program reads back or derives from is not reached yet.",
                    );
                const slot = sceneManifest.recordSceneMaterialSlot();
                const {
                    name: variant,
                    id,
                    transmissive,
                    runtimeDefaults,
                } = sceneShaderMaterial(sceneManifest, options, accessorReads);
                const creation = (engine: string): string =>
                    sceneMaterialCreationCpp(
                        engine,
                        slot,
                        shaderMaterialCreationCpp(
                            engine,
                            `${id}u`,
                            transmissive,
                        ),
                        atRunTime,
                    );
                if (runtimeDefaults.length === 0)
                    prepared.set(options, creation);
                // A default only the run knows is written once the material
                // is made, as the pin's creation stores it.
                else
                    preparedCalls.set(call, (engine, operands) => {
                        const uniforms = spelledOperand(
                            call,
                            name,
                            operands,
                        )(0).field?.("uniforms");
                        const entries = uniforms?.elements?.();
                        const writes = runtimeDefaults.map((uniform) => {
                            const entry = entries?.[uniform.index];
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
                        return `[&]() { const auto material = ${creation(engine)}; ${writes.join(" ")} return material; }()`;
                    });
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
            // A material's shadow caster: its composition recorded, as the
            // entry compiler's `shadowCasterMaterialWrite` records it.
            case "setShadowCasterMaterial": {
                const [material, caster] = args;
                if (
                    material?.kind !== "material" ||
                    caster?.kind !== "material"
                )
                    return refuse(
                        call.node,
                        "setShadowCasterMaterial takes materials the engine reach knows.",
                    );
                recordShadowCasterMaterial(
                    sceneManifest,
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
                sceneManifest.recordSceneMaterialSlot();
                if (generationValue(argument(call, 1) ?? call) !== "")
                    refuse(
                        call.node,
                        "A node material snippet id fetches the graph from the snippet server at load; pass the graph through 'json' instead.",
                    );
                const material = nodeMaterialDocument(
                    argument(call, 2),
                    call.node,
                );
                const index = registerNodeMaterial(sceneManifest, material);
                // The textures travel under the names the call keyed them
                // by, the join the pin performs (the entry compiler's).
                preparedCalls.set(call, (engine, [owner, , options]) =>
                    reached.spell(engine, [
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
                                                    textures?.entry?.(texture)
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
            // A descriptor: its fragment and extra texture names known at
            // generation, its program recorded (`spriteCustomShaderProgram`),
            // its textures pixel textures the run binds.
            case "createSprite2DCustomShader":
            case "createBillboardCustomShader": {
                const refusals = spriteCustomShaderRefusals(name);
                const options = argument(call, 0);
                const object = options && unview(options);
                if (!options || object?.kind !== "object")
                    return refuse(
                        options?.node ?? call.node,
                        refusals.fragment,
                    );
                for (const field of object.layout.fields)
                    if (
                        field.name !== "fragment" &&
                        field.name !== "extraTextures"
                    )
                        refuse(
                            object.node,
                            `${name}'s '${field.name}' is not reached yet.`,
                        );
                const fragmentField = objectField(options, "fragment");
                const fragment =
                    fragmentField && generationValue(fragmentField);
                if (typeof fragment !== "string")
                    return refuse(
                        fragmentField?.node ?? options.node,
                        refusals.fragment,
                    );
                const extras = objectField(options, "extraTextures");
                const listed = extras && unview(extras);
                if (
                    extras &&
                    (listed?.kind !== "array" ||
                        listed.elements.some((element) => element.spread))
                )
                    return refuse(extras.node, refusals.extraTextures);
                const entries = (
                    listed?.kind === "array" ? listed.elements : []
                ).map((element) => {
                    const entryName = objectField(element.value, "name");
                    const known = entryName && generationValue(entryName);
                    const texture = objectField(element.value, "texture");
                    if (typeof known !== "string" || !texture)
                        return refuse(
                            element.value.node,
                            refusals.extraTexture,
                        );
                    return {
                        name: known,
                        spell: storedTexture(
                            texture,
                            "pixels",
                            refusals.extraTexture,
                        ),
                    };
                });
                const names = entries.map((entry) => entry.name);
                const program = spriteCustomShaderProgram(
                    sceneManifest,
                    name,
                    fragment,
                    names,
                    (message) => refuse(call.node, message),
                );
                reachFeature(program.feature, call.node);
                preparedCalls.set(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const textures =
                        entries.length === 0
                            ? []
                            : (at(0).field?.("extraTextures")?.elements?.() ??
                              refuse(call.node, refusals.extraTextures));
                    return spriteCustomShaderCpp(
                        program.index,
                        entries.map((entry, index) =>
                            entry.spell(
                                textures[index]?.field?.("texture")?.cpp ??
                                    refuse(call.node, refusals.extraTexture),
                            ),
                        ),
                        names,
                    );
                });
                return {
                    kind: "sprite-custom-shader",
                    family: SPRITE_CUSTOM_SHADER_FAMILIES[name],
                };
            }
            // Generation installs the hooks before it composes; the call,
            // unconditional ahead of registration, is erased.
            case "enableBentNormals":
                if (atRunTime || registered || started)
                    return refuse(call.node, BENT_NORMALS_ORDER_REFUSAL);
                generated.add(call);
                return undefined;
            // A PBR material composes its parallax extension from what it
            // holds when drawn: a state write of the material the reach
            // knows, else of every asset's (the entry compiler's rule).
            case "setPbrParallaxOcclusion":
                sceneManifest.recordPbrStateWrite(
                    args[0]?.kind === "material" ? args[0].value : {},
                    { parallaxOcclusion: true },
                );
                return undefined;
            // Nothing natively outside an application realm, where the call
            // is erased; in one, the resize its realm engine installed
            // (`resizeEngineCpp`).
            case "resizeEngine":
            case "resizeSurface":
                if (!facts.realm) {
                    if (resizeEngineCpp("", false) === "") generated.add(call);
                    return undefined;
                }
                preparedCalls.set(call, (_engine, operands) =>
                    resizeEngineCpp(
                        spelledOperand(call, name, operands)(0).cpp,
                        true,
                    ),
                );
                return undefined;
            // A Standard lightmap, bound ahead of registration: a texture the
            // reach knows loaded from a file, or null; out of run order, only
            // where it runs in place (a loop run order reaches).
            case "setStandardLightmapTexture": {
                if ((atRunTime && !runsInPlace(call)) || registered || started)
                    return refuse(call.node, STANDARD_LIGHTMAP_REFUSALS.order);
                const texture = argument(call, 1);
                const cleared = texture && generationValue(texture) === null;
                const spell =
                    texture && !cleared
                        ? storedTexture(
                              texture,
                              "file",
                              STANDARD_LIGHTMAP_REFUSALS.texture,
                          )
                        : undefined;
                if (!texture)
                    return refuse(
                        call.node,
                        STANDARD_LIGHTMAP_REFUSALS.texture,
                    );
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return reached.spell(engine, [
                        at(0).cpp,
                        spell ? spell(at(1).cpp) : "bbl::FileTexture{}",
                    ]);
                });
                return undefined;
            }
            // The params vec4: the lanes generation knows, else the run's.
            case "setSprite2DShaderParams":
            case "setBillboardShaderParams": {
                const value = argument(call, 1);
                const known = value && generationValue(value);
                const lanes =
                    isGenerationList(known) &&
                    known.length === 4 &&
                    known.every((lane) => typeof lane === "number")
                        ? known.map((lane) => floatLiteral(Number(lane)))
                        : undefined;
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    // An array literal's lanes, else a held list's first four.
                    const fail = (): never =>
                        at(1).fail(`${name}'s params take four numbers.`);
                    const literal = at(1)
                        .elements?.()
                        .map((lane) => lane.number?.() ?? fail());
                    if (literal && literal.length !== 4) fail();
                    const params =
                        lanes ??
                        (literal ?? at(1).lanes?.(4) ?? fail()).map(
                            (lane) => `static_cast<float>(${lane})`,
                        );
                    return reached.spell(engine, [
                        at(0).cpp,
                        `bbl::Vec4{${params.join(", ")}}`,
                    ]);
                });
                return undefined;
            }
            case "createSprite2DLayer": {
                const options = argument(call, 1);
                if (!options)
                    return refuse(
                        call.node,
                        "createSprite2DLayer without options is not reached yet.",
                    );
                const layer = sprite2DLayerOptions(options);
                customShaderOption(call, name, "sprite", options, layer);
                return { kind: "sprite-layer", depth: layer.depth };
            }
            case "createSpriteRenderer": {
                const options = argument(call, 1);
                if (!options) return undefined;
                // A depth-enabled layer draws inside a scene pass, never in
                // the standalone renderer pass, which has no depth attachment.
                const layers = objectField(options, "layers");
                const listed = layers && unview(layers);
                // A list only the run knows (pushed to, spread into) holds
                // the program's layers, none of which has depth.
                if (layers && listed?.kind !== "array") {
                    if (depthLayers())
                        return refuse(
                            options.node,
                            "createSpriteRenderer's layers, a list only the run knows in a program with a depth layer, are not reached yet.",
                        );
                    if (atRunTime) runtimeValue(layers);
                    else expression(layers);
                }
                for (const element of listed?.kind === "array"
                    ? listed.elements
                    : []) {
                    // A layer, or a spread's list, the reach knows each of;
                    // or one only the run knows, of a program none of
                    // whose layers has depth (`depthLayers`); out of run
                    // order, what the run holds.
                    const reached = atRunTime
                        ? runtimeValue(element.value)
                        : expression(element.value);
                    const layers =
                        reached?.kind === "tuple" && element.spread
                            ? reached.values
                            : reached === undefined && !depthLayers()
                              ? []
                              : [reached];
                    for (const layer of layers) {
                        if (layer?.kind !== "sprite-layer")
                            return refuse(
                                element.value.node,
                                "A sprite renderer layer the engine reach does not know.",
                            );
                        if (layer.depth !== "none")
                            refuse(
                                element.value.node,
                                SPRITE_RENDERER_DEPTH_REFUSAL,
                            );
                    }
                }
                // The entry compiler spells a literal colour the program
                // retains with a reader: generation knows its channels too.
                retainedClearColor(
                    objectField(options, "clearValue"),
                    true,
                    "A sprite clear colour generation does not know is not reached yet.",
                );
                sceneManifest.recordPureSpriteVertex();
                return undefined;
            }
            // A standalone renderer's layer, one the reach knows created
            // without depth.
            case "addSpriteRendererLayer": {
                const added = argument(call, 1);
                const layer = added && expression(added);
                if (!added || layer?.kind !== "sprite-layer")
                    return refuse(
                        added?.node ?? call.node,
                        "A sprite renderer layer the engine reach does not know.",
                    );
                if (layer.depth !== "none")
                    refuse(added.node, SPRITE_RENDERER_DEPTH_REFUSAL);
                return undefined;
            }
            // A depth-hosted layer, one the reach knows created with a depth.
            case "addDepthHostedSpriteLayerToScene": {
                const argumentLayer = argument(call, 1);
                const layer = argumentLayer && expression(argumentLayer);
                if (!argumentLayer || layer?.kind !== "sprite-layer")
                    return refuse(
                        argumentLayer?.node ?? call.node,
                        "A depth-hosted sprite layer the engine reach does not know.",
                    );
                if (layer.depth === "none")
                    refuse(argumentLayer.node, SPRITE_DEPTH_HOST_REFUSAL);
                return undefined;
            }
            case "createEffectRenderTask":
            case "createUniformEffectRenderTask": {
                reachFeature(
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
            case "createFacingBillboardSystem":
            case "createAxisLockedBillboardSystem": {
                const options = argument(
                    call,
                    name === "createAxisLockedBillboardSystem" ? 2 : 1,
                );
                if (!options)
                    return refuse(
                        call.node,
                        `${name} without options is not reached yet.`,
                    );
                const system = billboardSystemOptions(options, name);
                if (system.feature) reachFeature(system.feature, options.node);
                if (
                    system.customShader &&
                    name !== "createFacingBillboardSystem"
                )
                    return refuse(
                        system.customShader.node,
                        `${name}'s customShader is not reached yet.`,
                    );
                customShaderOption(call, name, "billboard", options, system);
                return undefined;
            }
            case "loadSpriteAtlas": {
                const source = argument(call, 1);
                const options = argument(call, 2);
                if (!source || !options)
                    return refuse(
                        call.node,
                        "loadSpriteAtlas takes its atlas and its options.",
                    );
                prepared.set(
                    source,
                    assetPathCpp(spriteAtlasAsset(source).output),
                );
                prepared.set(
                    options,
                    spriteAtlasLoadOptionsCpp(
                        spriteAtlasOptions(options, call.node),
                    ),
                );
                return undefined;
            }
            // Its decoded tables, packaged here; the call spelled over them.
            case "enableRectAreaLights": {
                const tables = rectAreaLtcTables((source) =>
                    assetPathCpp(
                        assetRegistry.registerAsset(source, "texture").output,
                    ),
                );
                preparedCalls.set(call, (_engine, [scene]) =>
                    rectAreaLightingCpp(
                        scene?.cpp ??
                            refuse(
                                call.node,
                                "enableRectAreaLights takes its scene.",
                            ),
                        tables,
                    ),
                );
                return undefined;
            }
            // A splat cloud, packaged under its container's kind.
            case "loadSplat":
            case "loadSPZ":
            case "loadSOG": {
                const { value, url } = knownString(call, 1, name);
                prepared.set(
                    value,
                    assetPathCpp(
                        assetRegistry.registerAsset(
                            url,
                            splatContainerByLoader(name)?.kind ?? "splat",
                        ).output,
                    ),
                );
                const fragments = argument(call, 2);
                if (fragments)
                    sceneManifest.recordSplatFragments(
                        splatFragments(fragments),
                        call.node,
                    );
                return undefined;
            }
            // A KTX2 image of an object URL, loaded in the window
            // application: the chain generation transcoded from the same
            // bytes in a packaged file (`demandContentImages`).
            case "loadKtx2Texture2D": {
                if (!objectUrlArgument(argument(call, 1)))
                    return refuse(
                        call.node,
                        "loadKtx2Texture2D of a URL other than an object URL is not reached yet.",
                    );
                assetRegistry.demandContentImages();
                heldResults.set(call, "value");
                preparedCalls.set(call, (engine, operands) => {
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
                });
                return undefined;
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
                    reachFeature("image:packaged-bytes", call.node);
                    heldResults.set(call, "value");
                    preparedCalls.set(call, (engine, operands) => {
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
                    });
                    return undefined;
                }
                // A URL the run selects among packaged files (`selectedUrls`),
                // each packaged: the load the same on every path, over the
                // run's URL (the entry compiler's `compileDynamicPackagedAsset`).
                // Else the packaged files a URL framed around what the run
                // fills in may name (`patternUrls`).
                const url = argument(call, 1);
                const urls =
                    selectedUrls(url) ??
                    (url && typeof generationValue(url) !== "string"
                        ? patternUrls(url)
                        : undefined);
                const known = urls ? undefined : knownString(call, 1, name);
                const asset =
                    known && assetRegistry.registerAsset(known.url, "texture");
                const { settings, loaderOptions } = texture2DSettings(
                    argument(call, 2),
                    call.node,
                );
                // In an application realm, a load an await takes decodes in
                // a native job while the realm runs, as the entry compiler's
                // does: the promise the await takes.
                const realmLoad = facts.realm && awaitedCalls().has(call);
                if (realmLoad) heldResults.set(call, "value");
                const loadCpp = (engine: string, load: string) =>
                    realmLoad
                        ? realmTextureLoadCpp(
                              `bbl::pal::load_realm_file_texture(${engine}, ${load})`,
                          )
                        : reached.spell(engine, [engine, load]);
                if (urls) {
                    const table = packagedAssetTableCpp(
                        urls.map((url) => ({
                            key: url,
                            // A URL the module's own names is the
                            // package's file (`packagedModuleUrl`).
                            output: assetRegistry.registerAsset(
                                packagedModuleUrl(url),
                                "texture",
                            ).output,
                        })),
                        stringLiteral,
                    );
                    preparedCalls.set(call, (engine, operands) =>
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
                    );
                } else if (known && asset) {
                    const load = texture2DLoadSpelling(
                        assetPathCpp(asset.output),
                        settings,
                    );
                    if (realmLoad)
                        preparedCalls.set(call, (engine) =>
                            loadCpp(engine, load),
                        );
                    else prepared.set(known.value, load);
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
                // The loaded texture object's own `invertY` (asset.ts's
                // `textureObjectInvertY`): false, whatever the load decoded.
                textureObjectFacts.set(loaded, { invertY: false });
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
                reachFeature(
                    standardEmissiveTexture("", "", "", file).feature,
                    call.node,
                );
                preparedCalls.set(call, (engine, [material, held]) => {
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
                });
                return undefined;
            }
            case "processAreaLightTexture": {
                const source = args[1];
                if (source?.kind !== "texture" || !source.load)
                    return refuse(
                        call.node,
                        "processAreaLightTexture is reached for a loadTexture2D texture whose source and options generation knows: the processed image is baked from that load.",
                    );
                const asset = assetRegistry.registerAsset(
                    areaLightImageSource(source.load),
                    "texture",
                );
                asset.areaLightImage = source.load;
                const path = assetPathCpp(asset.output);
                preparedCalls.set(call, (engine) =>
                    processedAreaLightImageCpp(engine, path),
                );
                unstoredAreaLightImages.add(call);
                return { kind: "area-light-image" };
            }
            // The candidate containers, each packaged, as the entry
            // compiler reads its suffixes (`ktxContainerCandidates`).
            case "loadKtxTexture2D": {
                const { url } = knownString(call, 1, name);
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
                        assetRegistry.registerAsset(candidate, "texture")
                            .output,
                    ),
                );
                preparedCalls.set(call, (engine) =>
                    compressedTextureLoadCpp(engine, paths, false),
                );
                return { kind: "texture", storage: "file" };
            }
            // The `.basis` file generation transcodes, packaged as the entry
            // compiler's: `basis-loader.ts` sets the texture object's invertY.
            case "loadBasisTexture2D": {
                const { url } = knownString(call, 1, name);
                const path = assetPathCpp(
                    assetRegistry.registerAsset(url, "basis").output,
                );
                preparedCalls.set(call, (engine) =>
                    compressedTextureLoadCpp(engine, [path], true),
                );
                const loaded: Reached = { kind: "texture", storage: "file" };
                textureObjectFacts.set(loaded, { invertY: true });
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
                    ...lineGeometry(
                        options,
                        value,
                        shape.missing,
                        shape.points,
                    ),
                };
                const context = { sceneManifest, fail: refuse };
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
                const material = supplied && boundValue(supplied);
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
                if (variant) sceneManifest.recordSceneMaterialSlot();
                checkLineSystemPermutation(
                    lineMaterialPermutation(
                        context,
                        variantName ?? variant!.name,
                        call.node,
                    ),
                    system.colors !== undefined,
                    (message) => refuse((supplied ?? options).node, message),
                );
                const sceneMeshIndex = sceneManifest.recordSceneMesh(
                    "from-data",
                    {
                        hasUv2: false,
                        hasTangents: false,
                        hasColors: system.colors !== undefined,
                    },
                );
                preparedCalls.set(call, (_engine, [engine, bag]) => {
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
                });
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
                sceneManifest.recordSceneMaterialSlot();
                const context = { sceneManifest, fail: refuse };
                const variant = reachLineMaterialProgram(
                    context,
                    call.node,
                    flags,
                );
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
                        sceneManifest,
                        variant.name,
                        "lineColor",
                        [4],
                        call.node,
                        (message) => refuse(call.node, message),
                    );
                preparedCalls.set(call, (engine) => {
                    const created = lineMaterialCreationCpp(engine, variant.id);
                    return slot
                        ? ownColorLineMaterialCpp(
                              engine,
                              created,
                              slot.offset,
                              color,
                          )
                        : created;
                });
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
                preparedCalls.set(call, (engine, operands) =>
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
                );
                return undefined;
            }
            // The pin's grid, folded from options generation knows.
            case "createGridMaterial": {
                const options = argument(call, 0);
                const slot = sceneManifest.recordSceneMaterialSlot();
                const grid = reachFoldedGridMaterial(
                    { sceneManifest, fail: refuse },
                    call.node,
                    options ? gridOptions(options) : {},
                );
                preparedCalls.set(call, (engine) => {
                    const creation = sceneMaterialCreationCpp(
                        engine,
                        slot,
                        shaderMaterialCreationCpp(engine, `${grid.id}u`, false),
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
                });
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
            // The physics debug viewer over its line material's variant,
            // folded from its colour, as the entry compiler folds it.
            case "createPhysicsViewer": {
                if (facts.realm)
                    refuse(call.node, PHYSICS_DEBUG_EXTRACTION_REFUSAL);
                const options = argument(call, 2);
                const known = options && generationValue(options);
                if (known === UNKNOWN_AT_GENERATION)
                    refuse(
                        options?.node ?? call.node,
                        "Physics viewer options are construction-known here.",
                    );
                const variant = reachPhysicsViewerMaterialProgram(
                    { sceneManifest, fail: refuse },
                    call.node,
                    physicsViewerColor(known, (message) =>
                        refuse(options?.node ?? call.node, message),
                    ),
                );
                preparedCalls.set(call, (_engine, [scene, world]) =>
                    physicsViewerCpp(
                        scene?.cpp ??
                            refuse(call.node, `${name} takes its scene.`),
                        world?.cpp ??
                            refuse(call.node, `${name} takes its world.`),
                        variant.id,
                    ),
                );
                return {
                    kind: "physics-viewer",
                    variant: variant.name,
                    scene: args[0],
                };
            }
            // A body's debug mesh, drawn with the viewer's variant: a mesh
            // from data the call builds at run time, of a profile of its own.
            case "showPhysicsBody": {
                const [viewer] = args;
                if (!discardedCalls.has(call))
                    refuse(call.node, SHOWN_BODY_DISCARDED_REFUSAL);
                if (viewer?.kind !== "physics-viewer")
                    return refuse(
                        call.node,
                        "A physics viewer the engine reach does not know.",
                    );
                // One profile per call and variant, on each path it runs.
                const shown = shownBodyProfiles.get(call);
                const profile =
                    shown?.variant === viewer.variant
                        ? shown.profile
                        : recordPhysicsDebugMesh(sceneManifest, viewer.variant);
                shownBodyProfiles.set(call, {
                    variant: viewer.variant,
                    profile,
                });
                preparedCalls.set(call, (_engine, [shown, body]) =>
                    showPhysicsBodyCpp(
                        shown?.cpp ??
                            refuse(call.node, `${name} takes its viewer.`),
                        body?.cpp ??
                            refuse(call.node, `${name} takes its body.`),
                        profile,
                    ),
                );
                return undefined;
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
                const slot = sceneManifest.recordSceneMaterialSlot();
                const variant = reachLinearDepthMaterialProgram(
                    { sceneManifest, fail: refuse },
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
                            known:
                                typeof known === "number" ? known : undefined,
                            fail: (message) => refuse(value.node, message),
                        };
                    }),
                );
                preparedCalls.set(call, (engine) =>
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
                );
                // A pinned factory's program, as the entry compiler holds
                // it: no scene-local variant for the mesh to record.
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
            // A container's variant, folded to one selection for the whole
            // run (`selectGltfVariant`); the call is erased.
            case "selectVariant": {
                const [container] = args;
                if (
                    container?.kind !== "asset" ||
                    container.asset?.kind !== "gltf"
                )
                    return refuse(
                        call.node,
                        "selectVariant requires the container a glTF load returned.",
                    );
                if (atRunTime)
                    refuse(
                        call.node,
                        "selectVariant out of run order is not reached yet: generation folds it to one selection for the whole run.",
                    );
                const { url } = knownString(call, 1, name);
                assetRegistry.selectGltfVariant(
                    container.asset,
                    url,
                    call.node,
                );
                generated.add(call);
                return undefined;
            }
            // An image skybox's six faces from a base URL and an extension
            // generation knows.
            case "loadSkybox": {
                const { value, url: base } = knownString(call, 1, name);
                const { url: extension } = knownString(call, 2, name);
                prepared.set(
                    value,
                    imageSkyboxFacesCpp(assetRegistry, base, extension),
                );
                return undefined;
            }
            // Its options, each a value generation knows, as the entry
            // compiler reads them; its skybox refuses after a rotation.
            case "addDdsEnvironmentBackground": {
                texturedSkybox(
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
                prepared.set(
                    options,
                    ddsEnvironmentBackgroundOptionsCpp(assetRegistry, {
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
                const { value, url } = knownString(call, 1, name);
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
                        args[0],
                        call.node,
                        ENVIRONMENT_ROTATION.laterHdrSkyboxRefusal,
                    );
                const load = hdrEnvironmentLoad(assetRegistry, url, known);
                for (const feature of load.features)
                    reachFeature(feature, call.node);
                prepared.set(value, load.options);
                return undefined;
            }
            case "loadDdsEnvironment": {
                const { value, url } = knownString(call, 1, name);
                const load = ddsEnvironmentLoad(
                    assetRegistry,
                    url,
                    ddsEnvironmentBrdfUrl(argument(call, 2), call.node),
                );
                for (const feature of load.features)
                    reachFeature(feature, call.node);
                prepared.set(value, load.options);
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
                    assetRegistry.registerAsset(url, "texture").output,
                );
                preparedCalls.set(call, (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const boxed =
                        at(1).boxed?.() ??
                        at(1).fail(
                            "Procedural sky options are held as a value here.",
                        );
                    return `bbl::ir::promise_boxed(bbl::load_procedural_sky_environment(${at(0).cpp}, ${proceduralSkyOptionsFromValueCpp(boxed)}, ${brdfPath}))`;
                });
                return undefined;
            }
            case "loadEnvironment": {
                const { value, url } = knownString(call, 1, name);
                // A brdfUrl only the run knows (a worker's message's): one
                // of the packaged files it may select (`selectedUrls`), else
                // of those the module-relative asset helper names
                // (`moduleRelativeAssetUrls`), looked up at run time, as the
                // entry compiler's `compileDynamicPackagedAsset`.
                const options = argument(call, 2);
                const brdf = options && finalObjectField(options, "brdfUrl");
                const brdfUrls =
                    brdf && typeof generationValue(brdf) !== "string"
                        ? (selectedUrls(brdf) ??
                          moduleRelativeAssetUrls(program).filter(
                              (each) =>
                                  imageCodecForFileName(each) !== undefined,
                          ))
                        : undefined;
                const known = environmentOptions(
                    options,
                    call.node,
                    brdfUrls !== undefined,
                );
                const load = environmentLoad(assetRegistry, url, known);
                for (const feature of load.features)
                    reachFeature(feature, call.node);
                if (load.hasEnvironmentSkybox)
                    texturedSkybox(
                        args[0],
                        call.node,
                        ENVIRONMENT_ROTATION.laterSkyboxRefusal,
                    );
                if (brdfUrls) {
                    if (brdfUrls.length === 0)
                        refuse(
                            brdf!.node,
                            "loadEnvironment's brdfUrl selects no packaged file here.",
                        );
                    const table = packagedAssetTableCpp(
                        brdfUrls.map((each) => ({
                            key: each,
                            output: assetRegistry.registerAsset(
                                packagedModuleUrl(each),
                                "texture",
                            ).output,
                        })),
                        stringLiteral,
                    );
                    preparedCalls.set(call, (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const selected =
                            at(2).field?.("brdfUrl")?.text?.() ??
                            refuse(
                                call.node,
                                "loadEnvironment's brdfUrl is a string here.",
                            );
                        return reached.spell(engine, [
                            at(0).cpp,
                            environmentLoad(assetRegistry, url, {
                                ...known,
                                brdfPathCpp: packagedAssetLookupCpp(
                                    table,
                                    selected,
                                ),
                            }).initializer,
                        ]);
                    });
                    return {
                        kind: "environment",
                        source: load.environmentAsset.source,
                        call,
                        initializer: load.initializer,
                    };
                }
                prepared.set(value, load.initializer);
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
                const environment = sceneEnvironment(args[0], call.node);
                if (environment.textured)
                    refuse(
                        call.node,
                        ENVIRONMENT_ROTATION.texturedSkyboxRefusal,
                    );
                environment.rotated = true;
                return undefined;
            }
            case "addToScene": {
                const [scene, resource] = args;
                // Out of run order, a light joins whichever scene the run
                // gives it, as does, anywhere, a light (one its type names)
                // the reach knows none of: the scene composes its dynamic
                // light arms, as the entry compiler's light without an
                // identity.
                const added = argument(call, 1);
                const lightTyped =
                    added !== undefined &&
                    unionMembers(checker.getNonNullableType(added.type)).every(
                        (member) => pinnedHandleKind(member) === "light",
                    );
                if (
                    (atRunTime && resource?.kind === "light") ||
                    (resource === undefined && lightTyped)
                ) {
                    sceneManifest.addDynamicSceneLight();
                    return undefined;
                }
                if (resource?.kind !== "light") return undefined;
                if (scene?.kind !== "scene")
                    return refuse(
                        call.node,
                        "A light added to a scene the engine reach does not know.",
                    );
                recordSceneLight(sceneManifest, scene.value, resource.value);
                return undefined;
            }
            // The velocity of a geometry task's views, which composition reads
            // at registration (`GEOMETRY_VELOCITY`, the entry compiler's rules).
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
                    !isKnownRecord(known) ||
                    Object.keys(known).some(
                        (name) => name !== "previousDepth",
                    ) ||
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
                if (registered || started)
                    return refuse(call.node, GEOMETRY_VELOCITY.lateRefusal);
                sceneManifest.recordGeometryVelocity(
                    task.manifest,
                    previousDepth,
                    call.node,
                );
                reachFeature(GEOMETRY_VELOCITY.feature, call.node);
                preparedCalls.set(call, (engine, [operand]) =>
                    GEOMETRY_VELOCITY.cpp(
                        engine,
                        operand?.cpp ??
                            refuse(
                                call.node,
                                "enableGeometryVelocity takes its task.",
                            ),
                        previousDepth,
                    ),
                );
                return undefined;
            }
            // A light leaves the scene's light topology; a node reaches the
            // node transforms, as the entry compiler's removal does. A
            // mesh, whichever builder made it, records nothing: its type
            // says so (`outOfOrderReach`'s rule).
            case "removeFromScene": {
                const [scene, resource] = args;
                const removed = argument(call, 1);
                const kinds =
                    resource === undefined && removed
                        ? unionMembers(
                              checker.getNonNullableType(removed.type),
                          ).map(pinnedHandleKind)
                        : [];
                if (kinds.length > 0 && kinds.every((kind) => kind === "mesh"))
                    return undefined;
                // A node handle only the run knows, or a mesh (its type's
                // union of them).
                if (
                    kinds.length > 0 &&
                    kinds.every(
                        (kind) =>
                            kind === "mesh" ||
                            (kind !== undefined &&
                                (
                                    SCENE_REMOVAL.nodeKinds as readonly string[]
                                ).includes(kind)),
                    )
                ) {
                    reachFeature(SCENE_REMOVAL.nodeFeature, call.node);
                    return undefined;
                }
                if (resource?.kind === "light") {
                    if (scene?.kind !== "scene")
                        return refuse(
                            call.node,
                            "A light removed from a scene the engine reach does not know.",
                        );
                    sceneManifest.removeSceneLight(scene.value, resource.value);
                } else if (
                    resource?.kind === "asset" ||
                    resource?.kind === "node-clone"
                )
                    reachFeature(SCENE_REMOVAL.nodeFeature, call.node);
                else if (
                    resource?.kind !== "mesh" &&
                    resource?.kind !== "runtime-mesh"
                )
                    return refuse(
                        call.node,
                        "removeFromScene takes a mesh, a light or an imported root the engine reach knows here.",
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
                const descriptor = reachedTaskDescriptor(
                    options,
                    pinnedEnumArgument,
                );
                const decided = decideGeometryRendererTask(
                    descriptor,
                    sceneManifest.geometryOutputTasks.length,
                );
                sceneManifest.recordGeometryOutputTask(decided.manifest);
                const target = objectField(options, "targetTexture");
                if (target)
                    renderTargetSlot(
                        target,
                        "A geometry renderer task's targetTexture",
                    );
                const targets = namedTargets(options, descriptor);
                const samples = knownSampleCount(
                    objectField(options, "samples"),
                    options.node,
                );
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return geometryRendererTaskCpp(
                        engine,
                        at(2).cpp,
                        decided.cpp(
                            spelledTaskDescriptor(at(0), targets, {
                                sampleCount: () => `${samples}u`,
                            }),
                        ),
                    );
                });
                return { kind: "geometry-task", manifest: decided.manifest };
            }
            // An SSAO task as the entry compiler decides it
            // (`decideSsaoTask`): its depth a geometry task's, its normal a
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
                    reachFeature(feature, call.node);
                reachFeature("renderer:ssao", call.node);
                const descriptor = reachedTaskDescriptor(
                    options,
                    pinnedEnumArgument,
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
                        velocity,
                        "createSsaoTask temporal.velocityTexture",
                        false,
                    ).attachment;
                const depth =
                    objectField(options, "depthTexture") ??
                    refuse(
                        options.node,
                        "createSsaoTask requires a depthTexture.",
                    );
                if (
                    pinnedHandleKind(depth.type) === "render-target" &&
                    !taskTexture(depth)
                )
                    refuse(
                        depth.node,
                        "createSsaoTask depthTexture as a scene render target is not lowered; pass a geometry renderer task's geometryDepthTexture.",
                    );
                renderTextureSlot(depth, "createSsaoTask depthTexture", {
                    sources: ["geometry-depth"],
                });
                const normal = objectField(options, "normalTexture");
                const normalInput =
                    normal &&
                    ssaoGeometryInput(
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
                    sceneManifest.ssaoTasks.length,
                );
                sceneManifest.recordSsaoTask(manifest);
                if (normalInput && !normalInput.known)
                    sceneManifest.recordSsaoLiveSetting("normal", manifest);
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const spelled = spelledTaskDescriptor(at(0), new Set());
                    const normalField = () =>
                        at(0).field?.("normalTexture") ??
                        at(0).fail("The task's normalTexture is not spelled.");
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
                });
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
                sceneManifest.recordSsaoEnabler(record, task.manifest);
                return {
                    kind: `ssao-${record}`,
                    manifest: task.manifest,
                };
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
                const id = sceneManifest.pbrPluginId(plugin);
                recordScenePbrSsaoPlugin(sceneManifest, id);
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return `bbl::ir::promise_void(${SSAO_CALLS.pbr(engine, at(0).cpp, at(1).cpp, "std::nullopt", binding, id)})`;
                });
                return undefined;
            }
            case "waitForGpuIdle":
                if (!facts.realm)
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
                const descriptor = reachedTaskDescriptor(
                    options,
                    pinnedEnumArgument,
                );
                const decided = decideCopyTask(descriptor);
                sceneManifest.recordCopyTask(decided.name);
                const source = objectField(options, "sourceTexture");
                if (source)
                    renderTextureSlot(source, "Frame-graph sourceTexture", {
                        sampling: "any",
                    });
                const targets = namedTargets(options, descriptor);
                preparedCalls.set(call, (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return copyToTextureTaskCpp(
                        engine,
                        at(2).cpp,
                        decided.cpp(
                            spelledTaskDescriptor(at(0), targets),
                            engine,
                        ),
                    );
                });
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
                    renderTextureSlot(depth, "Render task depth", {
                        sources: ["geometry-depth"],
                    });
                const resolve = options && objectField(options, "rst");
                if (resolve) renderTargetSlot(resolve, "A render task's rst");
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
            case "enableRenderTaskMeshRefresh":
                return args[0]?.kind === "render-task"
                    ? undefined
                    : refuse(
                          call.node,
                          RENDER_TASK_MESH_REFRESH.renderTaskRefusal,
                      );
            // A render task's own grab in the pin's raw mode
            // (`RENDER_TASK_TRANSMISSION`): `linear: false` generation knows.
            case "enableRenderTaskTransmission": {
                if (args[0]?.kind !== "render-task")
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
                if (!args[0].singleSample)
                    reachFeature(
                        RENDER_TASK_TRANSMISSION.multisampledFeature,
                        call.node,
                    );
                return undefined;
            }
            case "registerScene":
                // A scene presenting into an additional surface registers
                // through its default render task, as the entry compiler
                // registers one (`compileSceneRegistration`).
                if (args[0]?.kind === "scene" && args[0].surface) {
                    for (const feature of SURFACE_SCENE_REGISTRATION.features)
                        reachFeature(feature, call.node);
                    storeSpellings.set(call, {
                        kind: "surface-scene-registration",
                    });
                } else sceneRegistrations.push(call.node);
                if (!atRunTime) registered = true;
                registerSceneTopology(
                    registeredTopologies,
                    sceneValue(args[0]),
                );
                return undefined;
            case "registerSceneWithShadowSupport":
                if (!atRunTime) registered = true;
                registerSceneTopology(
                    registeredTopologies,
                    sceneValue(args[0]),
                );
                return undefined;
            case "startEngine":
                started = true;
                return undefined;
            default:
                return undefined;
        }
    };

    /** The frame graph's transmission stores (`frameGraphTransmissionStore`), each the `getFrameGraph` call it spells as. */
    const transmissionStores = new Map<IrExpression, IrExpression>();
    /**
     * `getFrameGraph(scene)._tasks[i]._config.transmission = { copyCount: 1 }`:
     * the scene's transmission opt-in (`FRAME_GRAPH_TRANSMISSION`), which
     * the store becomes (`eraseGenerated`), its `getFrameGraph` call
     * spelling it whole.
     */
    const frameGraphTransmission = (store: IrExpression): void => {
        if (store.kind !== "assign" || store.target.kind !== "property")
            return refuse(store.node, "A frame-graph transmission store.");
        let at = unview(store.target.object);
        while (at.kind === "property" || at.kind === "element")
            at = unview(at.object);
        const call = at;
        const [scene] = call.kind === "call" ? call.arguments : [];
        if (engineCallName(call) !== "getFrameGraph" || !scene)
            return refuse(
                store.node,
                "A frame-graph transmission store reads getFrameGraph's own task.",
            );
        if (unview(store.value).kind !== "object")
            refuse(store.value.node, FRAME_GRAPH_TRANSMISSION.options);
        const copyCount = objectField(store.value, "copyCount");
        if (!copyCount || generationValue(copyCount) !== 1)
            refuse(store.value.node, FRAME_GRAPH_TRANSMISSION.copyCount);
        if (expression(scene.value)?.kind !== "scene")
            refuse(
                scene.value.node,
                "getFrameGraph takes a scene the engine reach knows.",
            );
        for (const feature of FRAME_GRAPH_TRANSMISSION.features)
            reachFeature(feature, store.node);
        preparedCalls.set(call, (_engine, [owner]) =>
            FRAME_GRAPH_TRANSMISSION.cpp(
                owner?.cpp ??
                    refuse(store.node, "getFrameGraph takes its scene."),
            ),
        );
        transmissionStores.set(store, call);
    };
    /**
     * A read of an SSAO record's setting, or of a task's normal input,
     * which emission reads off the record (`storeSpellings`).
     */
    const ssaoRead = (
        owner: Reached | undefined,
        read: IrExpression,
        name: string,
    ): void => {
        const ssao = ssaoReachedRecord(owner);
        const field = ssao && SSAO_RECORD_FIELDS[ssao.record][name];
        if (ssao && field)
            storeSpellings.set(read, {
                kind: "ssao-setting",
                record: ssao.record,
                field,
            });
        else if (ssao?.record === "task" && name === "normalTexture")
            storeSpellings.set(read, { kind: "ssao-normal", input: "read" });
    };
    /** A store to an engine object's property; `plain` for `=`, not a compound one. */
    /**
     * The textures a material slot took a copy of, in run order, which a
     * later write of a UV transform property would not reach
     * (`TEXTURE_UV_REFUSALS.bound`).
     */
    const boundTextures = new Set<Reached>();
    /**
     * The texture-object properties composition reads of a texture (the
     * lightmap's V-flip arm): its `invertY` as made or written, its `uAng`
     * as written, null where a write generation does not know replaced it
     * (`ScenePbrLightmapManifest`).
     */
    const textureObjectFacts = new WeakMap<
        Reached,
        { invertY?: boolean; uAng?: number | null }
    >();
    /** The debug-mesh profile each `showPhysicsBody` call recorded (`recordPhysicsDebugMesh`), for its viewer's variant. */
    const shownBodyProfiles = new Map<
        IrExpression,
        { readonly variant: string; readonly profile: number }
    >();
    /**
     * The kinds of scene node `node` holds: its own (`sceneNodeKind`), a
     * program call's one `return`'s (`soleReturn`), a local's initializer's,
     * or each one the calls of its function pass a parameter
     * (`passedKnown`); undefined where one is not known.
     */
    const sceneNodeKinds = (
        node: IrExpression | IrLocal,
        seen: ReadonlySet<IrLocal> = new Set(),
    ): readonly ("mesh" | "transform-node")[] | undefined => {
        let local: IrLocal;
        if ("kind" in node) {
            const typed = sceneNodeKind(node);
            if (typed) return [typed];
            const read = unview(node);
            if (read.kind === "call") {
                const fn = programCallee(read);
                const returned = fn && soleReturn(fn);
                return returned && sceneNodeKinds(returned, seen);
            }
            if (read.kind !== "local") return undefined;
            local = read.local;
        } else local = node;
        if (seen.has(local) || local.reassigned) return undefined;
        const walked = new Set(seen).add(local);
        const initializer = localInitializer(local);
        if (initializer) return sceneNodeKinds(initializer, walked);
        const passed = passedKnown(local, (argument) =>
            sceneNodeKinds(argument, walked),
        );
        const known = passed.filter(
            (each): each is readonly ("mesh" | "transform-node")[] =>
                each !== undefined,
        );
        return known.length > 0 && known.length === passed.length
            ? [...new Set(known.flat())]
            : undefined;
    };
    /** What a parameter read may hold, out of run order, as the reach knows it (`passedKnown`). */
    const passedValues = (value: IrExpression): (Reached | undefined)[] =>
        passedKnown(value, runtimeValue);
    /**
     * What `know` knows of a parameter read, out of run order: of the
     * argument each call of its function passes it (`callSites`, a
     * function the program takes as a value having none, unless only a
     * local's direct calls call it, `calledDirectly`), through the
     * parameters those arguments read, a recursive call's passing a
     * parameter on to itself adding nothing; none for another value.
     */
    const passedKnown = <T>(
        value: IrExpression | IrLocal,
        know: (argument: IrExpression) => T | undefined,
        seen = new Set<IrLocal>(),
    ): (T | undefined)[] => {
        const read = "kind" in value ? unview(value) : undefined;
        const local = !("kind" in value)
            ? value
            : read?.kind === "local"
              ? read.local
              : undefined;
        if (!local || local.reassigned) return [];
        const fn = local.function;
        const index = fn.parameters.findIndex(
            (parameter) => parameter.local === local,
        );
        const sites =
            index < 0 ||
            fn.parameters[index]!.rest ||
            (referenced.has(fn) && !calledDirectly.has(fn))
                ? undefined
                : callSites.get(fn);
        if (!sites) return [];
        seen.add(local);
        return sites.flatMap((call) => {
            const argument =
                call.kind === "call" &&
                !call.arguments.slice(0, index + 1).some((each) => each.spread)
                    ? call.arguments[index]?.value
                    : undefined;
            if (!argument) return [undefined];
            return argumentChoices(argument).flatMap((choice) => {
                const each = unview(choice);
                if (each.kind === "local" && seen.has(each.local)) return [];
                const known = know(choice);
                if (known) return [known];
                const nested = passedKnown(choice, know, seen);
                return nested.length > 0 ? nested : [undefined];
            });
        });
    };
    const guardedSlotStores = presenceGuardedSlotStores(program);
    /** Whether the program makes a solid or a render texture, which a run-time texture may then be. */
    let otherTextures: boolean | undefined;
    const makesOtherTextures = (): boolean =>
        (otherTextures ??= program.functions.some((fn) => {
            let makes = false;
            walkFunction(fn, (each) => {
                const made = engineCallName(each);
                const result = made && engineOperation(made)?.result;
                if (
                    result === "texture" &&
                    made !== "loadTexture2D" &&
                    made !== "loadKtx2Texture2D"
                )
                    makes = true;
                if (
                    result === "render-target" ||
                    result === "render-target-texture"
                )
                    makes = true;
            });
            return makes;
        }));
    /**
     * A texture only the run knows (a load's promise settled): one of the
     * files and pixels the stored setter dispatches over, where the program
     * makes no solid or render texture.
     */
    const runTimeTexture = (
        value: Reached | undefined,
        stored: IrExpression,
    ): boolean =>
        value === undefined &&
        engineHandleKind(checker.getNonNullableType(stored.type)) ===
            "texture" &&
        !makesOtherTextures();
    /**
     * The stores run order does not walk that may run after the engine's
     * start: outside a block the reach runs in place (`runsInPlace`), as
     * the entry compiler's run-time callback.
     */
    const pastFirstBuild = new Set<IrExpression>();
    const store = (
        owner: Reached | undefined,
        name: string,
        value: Reached | undefined,
        site: IrExpression,
        stored: IrExpression,
        plain: boolean,
    ): void => {
        const node = site.node;
        // An SSAO record's setting (`writtenSsaoSetting`), or a task's
        // normal input, as the entry compiler's `emitSsaoSettingAssignment`
        // records it: a setting that selects programs makes composition
        // build each of its modes.
        const ssao = ssaoReachedRecord(owner);
        if (ssao) {
            if (!plain)
                refuse(
                    node,
                    ssaoWriteRefusal(
                        ssao.record,
                        name,
                        "it takes a plain store",
                    ),
                );
            if (ssao.record === "task" && name === "normalTexture") {
                const known = generationValue(stored);
                const input =
                    known === undefined || known === null
                        ? undefined
                        : ssaoGeometryInput(
                              stored,
                              "SSAO task normalTexture",
                              true,
                          );
                if (input) {
                    const held = sceneManifest.ssaoNormalAttachment(
                        ssao.manifest,
                    );
                    if (held !== undefined && held !== input.attachment)
                        refuse(
                            node,
                            ssaoWriteRefusal(
                                "task",
                                name,
                                ssaoNormalAttachmentConflict(held),
                            ),
                        );
                    sceneManifest.recordSsaoNormalAttachment(
                        input.attachment,
                        ssao.manifest,
                    );
                }
                sceneManifest.recordSsaoLiveSetting("normal", ssao.manifest);
                storeSpellings.set(site, {
                    kind: "ssao-normal",
                    input: !input
                        ? "none"
                        : input.known
                          ? "attachment"
                          : "choice",
                });
                return;
            }
            const field = writtenSsaoSetting(ssao.record, name, (message) =>
                refuse(node, message),
            );
            if (field.live)
                sceneManifest.recordSsaoLiveSetting(field.live, ssao.manifest);
            storeSpellings.set(site, {
                kind: "ssao-setting",
                record: ssao.record,
                field,
            });
            return;
        }
        // A plain effect's settable option, into its parameter slot
        // (`postProcessParamSlot`), which emission spells.
        if (owner?.kind === "post-process-task") {
            if (owner.composite) {
                if (!plain)
                    refuse(
                        node,
                        "A composite post-process option takes a plain store.",
                    );
                if (!compositeScalar(owner.composite, name, site))
                    refuse(
                        node,
                        `'${name}' is a setter on a composite post-process task with no represented live accessor.`,
                    );
                return;
            }
            const slot =
                postProcessParamSlot(owner.intrinsic, name) ??
                refuse(
                    node,
                    `Post-process effect '${owner.intrinsic}' has no settable option '${name}'.`,
                );
            if (!plain)
                refuse(node, "A post-process option takes a plain store.");
            storeSpellings.set(site, { kind: "post-process-param", slot });
            return;
        }
        // A screen-space task's enabled gate or scalar setting, a field of
        // its record the generated frame function reads.
        if (owner?.kind === "screen-space-task") {
            if (!plain)
                refuse(node, "A screen-space setting takes a plain store.");
            storeSpellings.set(site, {
                kind: "screen-space-setting",
                ...SCREEN_SPACE_TASK.setting(
                    owner.manifest.intrinsic,
                    name,
                    (message) => refuse(node, message),
                ),
            });
            return;
        }
        // A material's colour array, which emission spells: what the store
        // changes of composition, as the entry compiler records it.
        if (owner?.kind === "material" && materialColorArray(name)) {
            recordMaterialColorArrayStore(sceneManifest, owner.value, name);
            return;
        }
        // A material's record field store: one family's member
        // (`materialRecordField`) on a material of that family, and what
        // the store changes of composition is recorded as the entry
        // compiler records it.
        if (
            owner?.kind === "material" &&
            (MATERIAL_COMPOSITION_STORES.includes(name) ||
                materialRecordField(name))
        ) {
            const field = materialRecordField(name);
            if (
                field &&
                !materialFieldHolds(
                    field.family,
                    materialValueFamily(owner.value),
                )
            )
                refuse(
                    node,
                    `A store to '${name}' requires a ${MATERIAL_FAMILY_NAMES[field.family]} material the engine reach knows.`,
                );
            const known = plain ? generationValue(stored) : undefined;
            recordMaterialFieldStore(
                sceneManifest,
                owner.value,
                name,
                materialValueFamily(owner.value),
                typeof known === "number" || typeof known === "boolean"
                    ? known
                    : undefined,
                plain,
            );
            return;
        }
        // A morph or skeleton attachment on a scene mesh, which composition
        // reads (`recordSceneMeshDeformation`), before the engine starts.
        const deformation = MESH_DEFORMATIONS.find(
            (each) => each.property === name,
        );
        if (deformation) {
            if (owner?.kind !== "mesh" || value?.kind !== deformation.value)
                return refuse(
                    node,
                    `A mesh's ${name} other than ${deformation.creation}'s result on a scene mesh is not reached yet.`,
                );
            if (!plain || started)
                return refuse(
                    node,
                    `A mesh's ${name} takes a plain store before startEngine.`,
                );
            sceneManifest.recordSceneMeshDeformation(
                owner.sceneMeshIndex,
                deformation.deformation,
                node,
            );
            reachFeature(deformation.feature, node);
            return;
        }
        // A scene mesh's, or a mesh only the run knows (a loaded
        // container's), which composes the dynamic receivers.
        if (
            (owner?.kind === "mesh" || owner?.kind === "runtime-mesh") &&
            name === "receiveShadows"
        ) {
            if (!plain)
                refuse(node, "A mesh's receiveShadows takes a plain store.");
            const known = generationValue(stored);
            const sceneMeshIndex =
                owner.kind === "mesh" ? owner.sceneMeshIndex : undefined;
            recordReceiveShadowsStore(
                sceneManifest,
                sceneMeshIndex,
                typeof known === "boolean" ? known : undefined,
            );
            storeSpellings.set(site, {
                kind: "receive-shadows",
                profiled: sceneMeshIndex !== undefined,
            });
            return;
        }
        // A texture's UV transform property, written on the texture before
        // a material slot takes its copy (`boundTextures`); its `invertY`
        // is composition input, which generation settles.
        const uv =
            owner?.kind === "texture" ? TEXTURE_UV_PROPERTIES[name] : undefined;
        if (uv && owner?.kind === "texture") {
            if (!plain)
                refuse(node, `A texture's ${name} takes a plain store.`);
            if (owner.storage !== "pixels" && owner.storage !== "file")
                refuse(node, TEXTURE_UV_REFUSALS.storage(name));
            if (boundTextures.has(owner))
                refuse(node, TEXTURE_UV_REFUSALS.bound(name));
            const known = generationValue(stored);
            if (uv.value === "boolean" && typeof known !== "boolean")
                refuse(node, TEXTURE_UV_REFUSALS.invertY);
            const facts = textureObjectFacts.get(owner) ?? {};
            if (typeof known === "boolean") facts.invertY = known;
            if (name === "uAng")
                facts.uAng = typeof known === "number" ? known : null;
            textureObjectFacts.set(owner, facts);
            storeSpellings.set(site, {
                kind: "texture-uv",
                record: uv.record,
                ...(typeof known === "boolean" ? { known } : {}),
            });
            return;
        }
        // A Standard material's diffuse slot takes the texture through the
        // setter of its storage, which emission spells (`storeSpellings`):
        // on the material the reach knows, or one only the run knows
        // (`recordedStore`).
        if (
            (owner === undefined || owner.kind === "material") &&
            name === "diffuseTexture"
        ) {
            if (owner) recordDiffuseTextureStore(owner.value);
            if (runTimeTexture(value, stored)) {
                if (checker.getNonNullableType(stored.type) !== stored.type)
                    refuse(
                        node,
                        "A diffuse texture that may be absent is not reached yet.",
                    );
                const { features: reached } = standardDiffuseTexture("stored");
                for (const feature of reached) reachFeature(feature, node);
                storeSpellings.set(site, {
                    kind: "diffuse-texture",
                    storage: "stored",
                });
                return;
            }
            if (value?.kind !== "texture")
                refuse(
                    node,
                    "A diffuse texture the engine reach does not know.",
                );
            boundTextures.add(value);
            // The pin clears the slot for undefined, which the setter does not take.
            if (checker.getNonNullableType(stored.type) !== stored.type)
                refuse(
                    node,
                    "A diffuse texture that may be absent is not reached yet.",
                );
            // The IR holds a texture as a `bbl::StoredTexture`; a render
            // target's is the file facade there, which the stored setter
            // dispatches to (`storedDiffuseOperand`).
            const storage =
                value.storage === "render" ? "stored" : value.storage;
            const { features: reached } = standardDiffuseTexture(storage);
            for (const feature of reached) reachFeature(feature, node);
            storeSpellings.set(site, { kind: "diffuse-texture", storage });
            return;
        }
        // A PBR texture prop on a loaded material each mesh of a proven
        // walk holds, its loop in run order before registration (the pin
        // binds it when the material is first built); a bent normal
        // texture's presence is composition input (`recordPbrTextureSlotWrite`).
        const slotProp = pbrTextureSlotProp(name);
        // A PBR texture prop the pin binds at the next rebuildMaterial
        // (`rebuilt`), stored past the first build (`pastFirstBuild`), on the
        // material it names, else on every scene-code PBR material it can
        // be, as the entry compiler admits it (`pbrTextureSlotTargetRefusal`).
        if (
            slotProp?.setup === "rebuilt" &&
            (owner === undefined || owner.kind === "material") &&
            (started || pastFirstBuild.has(site))
        ) {
            const refusal = pbrTextureSlotTargetRefusal(
                name,
                slotProp.slot,
                owner
                    ? materialValueFamily(owner.value)
                    : materialTypeFamily(
                          checker.getNonNullableType(
                              (site.kind === "assign" &&
                              site.target.kind === "property"
                                  ? site.target.object
                                  : site
                              ).type,
                          ),
                      ),
                owner?.value ?? {},
                sceneManifest.scenePbrMaterials,
            );
            if (refusal) return refuse(node, refusal);
            if (!plain) return refuse(node, `PBR ${name} takes a plain store.`);
            if (value?.kind === "texture") boundTextures.add(value);
            else if (!runTimeTexture(value, stored))
                return refuse(
                    node,
                    `A PBR ${name} the engine reach does not know as a texture is not reached yet.`,
                );
            reachFeature("material:pbr", node);
            storeSpellings.set(site, {
                kind: "pbr-texture",
                slot: slotProp.slot,
            });
            return;
        }
        // A live slot's texture replaced where a test of it guards the
        // store (`presenceGuardedSlotStores`), on any material, through its
        // PBR view where the record may be Standard.
        if (
            slotProp?.setup === "live" &&
            (owner === undefined || owner.kind === "material") &&
            guardedSlotStores.has(node)
        ) {
            if (value?.kind !== "texture")
                return refuse(
                    node,
                    `A PBR ${name} the engine reach does not know as a texture is not reached yet.`,
                );
            reachFeature("material:pbr", node);
            boundTextures.add(value);
            storeSpellings.set(site, {
                kind: "pbr-texture",
                slot: slotProp.slot,
                view: true,
            });
            return;
        }
        // A scene-code PBR material's ORM or base-colour slot written before
        // its first build, as the entry compiler admits it
        // (`PBR_TEXTURE_SLOT_PROPS`): the slot takes the texture whole,
        // whatever made it (`set_pbr_texture`); its presence composes nothing.
        if (
            owner?.kind === "material" &&
            (slotProp?.slot === "orm" || slotProp?.slot === "base_color") &&
            !owner.value.assetPbrMaterial &&
            !owner.value.assetWholeMeshList &&
            materialValueFamily(owner.value) === "pbr"
        ) {
            if (!plain || registered || started)
                return refuse(
                    node,
                    `PBR ${name} requires a plain store before scene registration: the pin binds it when the material is first built.`,
                );
            if (value?.kind !== "texture")
                return refuse(
                    node,
                    `A PBR ${name} the engine reach does not know as a texture is not reached yet.`,
                );
            reachFeature("material:pbr", node);
            boundTextures.add(value);
            storeSpellings.set(site, {
                kind: "pbr-texture",
                slot: slotProp.slot,
            });
            return;
        }
        if (owner?.kind === "material" && slotProp) {
            const walk = owner.value.assetWholeMeshList;
            if (
                slotProp.slot !== "bent_normal" ||
                !walk?.definiteBody ||
                materialValueFamily(owner.value) !== "pbr"
            )
                return refuse(
                    node,
                    `A store to PBR ${name} is reached on the loaded material of each mesh a proven walk visits in run order; another is not reached yet.`,
                );
            if (!plain || registered || started)
                return refuse(
                    node,
                    `PBR ${name} requires a plain store before scene registration: the pin binds it when the material is first built.`,
                );
            if (value?.kind !== "texture" || value.storage !== "file")
                return refuse(
                    node,
                    `A PBR ${name} other than a loaded file texture is not reached yet.`,
                );
            reachFeature("material:pbr", node);
            boundTextures.add(value);
            recordPbrTextureSlotWrite(
                sceneManifest,
                owner.value,
                slotProp.slot,
                ts.isBinaryExpression(node) &&
                    runsForEveryRenderable(node, walk),
            );
            storeSpellings.set(site, {
                kind: "pbr-texture",
                slot: slotProp.slot,
            });
            return;
        }
        if (owner?.kind === "scene" && name === "camera") {
            if (value) owner.camera = value;
            return;
        }
        // The pin's `ShadowTask` walks `scene.lights` and its receiver
        // slots come from the same walk, so the generator is reachable from
        // the light, where a later `setShadowTaskCasterMeshes(light.
        // shadowGenerator, ...)` reads it back.
        if (owner?.kind === "light" && name === "shadowGenerator") {
            if (!plain)
                refuse(node, "A light's shadowGenerator takes a plain store.");
            if (
                value?.kind !== "shadow-generator" ||
                !owner.value.lightIdentity
            )
                return refuse(
                    node,
                    "A light's shadow generator the engine reach does not know.",
                );
            writable(owner.value.lightIdentity).shadowGeneratorIndex =
                value.index;
            return;
        }
        // Composition keeps both tone-mapping states once a scene writes it.
        if (
            owner?.kind === "image-processing" &&
            name === "toneMappingEnabled"
        ) {
            sceneManifest.recordToneMappingEnabledMutation();
            return;
        }
        // The curve is one of the pin's `ToneMapping` records, whose WGSL
        // composition splices into the PBR fragment; engine emission
        // refuses any other value. (`exposure` and `contrast` writes
        // record nothing: their TAA admission matters only with TAA,
        // which the IR does not reach yet.)
        if (owner?.kind === "image-processing" && name === "toneMapping") {
            const curve = engineConstantName(stored);
            if (curve !== undefined && toneMappingExportNames().includes(curve))
                sceneManifest.selectToneMapping(curve, stored.node);
            return;
        }
        if (
            (owner?.kind === "mesh" || owner?.kind === "runtime-mesh") &&
            name === "material"
        ) {
            // What run order knows, else the materials the run may hold
            // (`valueChoices`).
            const materials = value ? [value] : valueChoices(stored);
            for (const material of materials) {
                if (material?.kind !== "material")
                    return refuse(
                        node,
                        "A mesh material the engine reach does not know.",
                    );
                recordMeshMaterialStore(
                    { sceneManifest },
                    owner.kind === "mesh"
                        ? { sceneMeshIndex: owner.sceneMeshIndex }
                        : owner.meshes
                          ? { possibleSceneMeshProfiles: owner.meshes }
                          : {},
                    material.value,
                    (reason) => refuse(node, reason),
                );
            }
            if (materials.length === 0)
                refuse(node, "A mesh material the engine reach does not know.");
        } else if (owner?.kind === "runtime-mesh")
            refuse(
                node,
                `A store to the property ${name} of a scene's mesh at run time is not reached yet.`,
            );
    };
    /**
     * A store the reach records (`RECORDED_STORES`), on what it reached of
     * its object (`owner`), in run order or out of it (`ordered`). On an
     * object the reach does not know: a store to a program object's own
     * property (a type no engine handle's) is not the engine's, and a record
     * field that composes nothing, on a material whose type view proves its
     * family (`materialTypeFamily`, the entry compiler's), is one store at
     * run time that records nothing; another refuses, as does a scene's
     * camera out of run order, which run order settles.
     */
    /**
     * Each arc-rotate camera's construction and the scalar stores run
     * order made on it, while generation knows them all (the entry
     * compiler's `arcRotateProgram` and `noteCameraRecordWrite`): what a
     * flow-map node-particle build replays. Null once a write it cannot
     * replay reached the camera.
     */
    const cameraPrograms = new WeakMap<Reached, NodeParticleCamera | null>();
    /** The cameras a flow-map build replayed, which a later write would make stale. */
    const replayedCameras = new WeakSet<Reached>();
    const flowMapBuilds: ts.Node[] = [];
    const unorderedCameraWrites: ts.Node[] = [];
    /** `createArcRotateCamera`'s construction where generation knows every argument (a target's missing axis is 0). */
    const arcRotateProgram = (
        call: IrExpression,
    ): NodeParticleCamera | undefined => {
        const scalar = (index: number): number | undefined => {
            const value = argument(call, index);
            const known = value && generationValue(value);
            return typeof known === "number" ? known : undefined;
        };
        const [alpha, beta, radius] = [scalar(0), scalar(1), scalar(2)];
        const target = argument(call, 3);
        const known = target && generationValue(target);
        const axis = (name: "x" | "y" | "z"): number | undefined => {
            if (!isPlainRecord(known)) return undefined;
            const lane = known[name];
            return lane === undefined
                ? 0
                : typeof lane === "number"
                  ? lane
                  : undefined;
        };
        const [x, y, z] = [axis("x"), axis("y"), axis("z")];
        return alpha === undefined ||
            beta === undefined ||
            radius === undefined ||
            x === undefined ||
            y === undefined ||
            z === undefined
            ? undefined
            : {
                  kind: "arc-rotate",
                  alpha,
                  beta,
                  radius,
                  target: [x, y, z],
                  properties: [],
              };
    };
    /** The camera an object chain reaches (`camera`, `camera.target`); undefined for another. */
    const chainCamera = (
        start: IrExpression | undefined,
    ): Reached | undefined => {
        let object = start;
        while (object) {
            const reached = boundValue(object);
            if (reached?.kind === "camera") return reached;
            const read = unview(object);
            object =
                read.kind === "property" || read.kind === "element"
                    ? read.object
                    : undefined;
        }
        return undefined;
    };
    /**
     * A write in run order through a camera: a plain store of a number
     * generation knows to the camera's own property joins its program; any
     * other drops it. One after a flow-map build replayed the camera
     * refuses: the bake saw the camera before it.
     */
    const cameraWrite = (
        target: IrPlace,
        plain: IrExpression | undefined,
        node: ts.Node,
    ): void => {
        const camera = chainCamera(
            target.kind === "property" || target.kind === "element"
                ? target.object
                : undefined,
        );
        if (!camera) return;
        const program = cameraPrograms.get(camera);
        if (replayedCameras.has(camera) || !program)
            return cameraTouched(camera, node);
        const own =
            target.kind === "property" && boundValue(target.object) === camera;
        const known = own && plain ? generationValue(plain) : undefined;
        if (target.kind === "property" && typeof known === "number")
            program.properties.push([target.name, known]);
        else cameraPrograms.set(camera, null);
    };
    /**
     * The scene's camera a flow-map build replays (its view-projection
     * derives from it during the build), as it stands at the build; one
     * the reach cannot replay refuses rather than baking another.
     */
    const flowMapCamera = (
        scene: Reached | undefined,
        node: ts.Node,
    ): NodeParticleCamera => {
        const camera = scene?.kind === "scene" ? scene.camera : undefined;
        const program = camera && cameraPrograms.get(camera);
        if (!camera || !program)
            return refuse(
                node,
                "A flow-map node-particle build reads the scene's camera; this scene's camera is not a static arc-rotate construction.",
            );
        if (unorderedCameraWrites.length > 0)
            refuse(
                unorderedCameraWrites[0]!,
                "A camera written out of run order, in a program whose flow-map node-particle build replays the scene's camera, is not reached yet.",
            );
        replayedCameras.add(camera);
        flowMapBuilds.push(node);
        return { ...program, properties: [...program.properties] };
    };
    /** A write in run order through `camera` it cannot replay: its program goes; after a flow-map build replayed it, it refuses. */
    const cameraTouched = (
        camera: Reached | undefined,
        node: ts.Node,
    ): void => {
        if (!camera) return;
        if (replayedCameras.has(camera))
            refuse(
                node,
                "A camera a flow-map node-particle build replayed, written after the build, is not reached yet.",
            );
        cameraPrograms.set(camera, null);
    };
    /**
     * A write the reach walks out of run order through a value typed as a
     * camera, or a method call on one or on a member of one: a flow-map
     * build cannot tell whether it ran before it.
     */
    const unorderedCameraWrite = (node: ts.Node): void => {
        unorderedCameraWrites.push(node);
        if (flowMapBuilds.length > 0)
            refuse(
                node,
                "A camera written out of run order, in a program whose flow-map node-particle build replays the scene's camera, is not reached yet.",
            );
    };
    /**
     * A store to a node-particle system in run order: a scalar the bake
     * replays as a step (`recordParticleScalar`), or its texture
     * (`recordParticleTexture`), each the entry compiler's record.
     */
    /** The stores on a native set's system, spelled at run time (`native-particle-scalar`). */
    const nativeParticleStores = new Set<IrExpression>();
    /** What run-time stores of a native set's program read at generation only: a system, a saved generator. */
    const runtimeConsumed = new Set<IrExpression>();
    /** Whether a store replaces `Math.random` in a program of native sets. */
    const nativeRandomStore = (value: IrExpression): boolean =>
        value.kind === "assign" &&
        value.target.kind === "property" &&
        value.target.name === "random" &&
        unview(value.target.object).kind === "global" &&
        ts.isBinaryExpression(value.node) &&
        ts.isPropertyAccessExpression(value.node.left) &&
        isDeterministicRandomRead(randomContext, value.node.left) &&
        sceneManifest.reachedNodeParticles.sets.some((set) => set.native);
    /**
     * `Math.random = fn` in a program of native sets, which draw from it at
     * run time: the override installed there; `Math.random = original`,
     * the generator a local saved, the built-in one back, the local read at
     * generation only (`NATIVE_NODE_PARTICLES.randomOverrideCpp`).
     */
    const randomOverride = (store: IrExpression & { kind: "assign" }): void => {
        if (sceneManifest.reachedNodeParticles.sets.some((set) => !set.native))
            refuse(store.node, NATIVE_NODE_PARTICLES.randomSpan);
        if (store.operator !== undefined)
            refuse(
                store.node,
                "Math.random is replaced by an arrow function or not at all.",
            );
        const saved = unview(store.value);
        const original =
            saved.kind === "local" && !saved.local.reassigned
                ? localInitializer(saved.local)?.node
                : undefined;
        const restore =
            saved.kind === "local" &&
            original !== undefined &&
            ts.isPropertyAccessExpression(original) &&
            isDeterministicRandomRead(randomContext, original);
        if (restore) {
            generationLocals.add(saved.local);
            runtimeConsumed.add(store.value);
        }
        storeSpellings.set(store, { kind: "random-override", restore });
        nativeParticleStores.add(store);
    };
    /**
     * `system._spriteSheet = { cellWidth, cellHeight, cellIndex, update }`
     * (\`frozenParticleSheetFields\`): static cell sizes, and cell indices
     * the run shares with the frozen buffer, stored at run time.
     */
    const particleSheetStore = (
        owner: { set: number; system: number },
        assign: IrExpression & { kind: "assign" },
    ): void => {
        const node = assign.node;
        if (!ts.isBinaryExpression(node))
            return refuse(
                node,
                "A frozen particle sprite sheet takes a plain assignment.",
            );
        requireParticleBakeWritable(particleBake, owner, node);
        const fields = frozenParticleSheetFields(
            {
                unwrap: unwrapExpression,
                checker,
                fail: (at, message) => refuse(at, message),
            },
            node,
        );
        const literal = unview(assign.value);
        const field = (name: string): IrExpression =>
            literal.kind === "object"
                ? (literal.fields[
                      literal.layout.fields.findIndex(
                          (each) => each.name === name,
                      )
                  ] ??
                  refuse(
                      node,
                      `A frozen particle sprite sheet requires '${name}'.`,
                  ))
                : refuse(
                      node,
                      "A frozen particle sprite sheet is supplied as an object literal; replacing fields through a sheet-object alias is not lowered.",
                  );
        const size = (
            name: keyof typeof PARTICLE_SHEET_SIZES,
            at: ts.Expression,
        ): number => {
            const value = generationValue(field(name));
            return typeof value === "number"
                ? value
                : refuse(at, STATIC_NUMBER_REFUSAL(PARTICLE_SHEET_SIZES[name]));
        };
        const width = size("cellWidth", fields.cellWidth);
        const height = size("cellHeight", fields.cellHeight);
        const indices = field("cellIndex");
        if (
            checker.getNonNullableType(indices.type).symbol?.name !==
            TYPED_ARRAY_ELEMENTS.u16.pinned
        )
            return refuse(fields.cellIndex, PARTICLE_SHEET_INDICES);
        recordFrozenParticleSheet(particleBake, owner, node);
        expression(indices);
        storeSpellings.set(assign, {
            kind: "particle-sheet",
            ...owner,
            width,
            height,
            indices,
        });
        nativeParticleStores.add(assign);
        runtimeConsumed.add(
            assign.target.kind === "property"
                ? assign.target.object
                : assign.value,
        );
    };
    const particleSystemStore = (
        owner: Reached & { kind: "particle-system" },
        name: string,
        stored: Reached | undefined,
        assign: IrExpression & { kind: "assign" },
    ): void => {
        if (assign.operator !== undefined)
            refuse(
                assign.node,
                `A node-particle system's ${name} takes a plain store.`,
            );
        const target = { set: owner.set, system: owner.system };
        // A native set's scalar is written at run time, read off nothing
        // the program holds (`NATIVE_NODE_PARTICLES.scalarCpp`).
        if (
            sceneManifest.reachedNodeParticles.sets[owner.set]?.native &&
            (PARTICLE_SCALARS as readonly string[]).includes(name)
        ) {
            storeSpellings.set(assign, {
                kind: "native-particle-scalar",
                ...target,
                name,
            });
            nativeParticleStores.add(assign);
            if (assign.target.kind === "property")
                runtimeConsumed.add(assign.target.object);
            return;
        }
        if ((PARTICLE_SCALARS as readonly string[]).includes(name)) {
            const known = generationValue(assign.value);
            recordParticleScalar(
                particleBake,
                target,
                name as ParticleScalar,
                typeof known === "number" ? known : undefined,
                assign.node,
            );
        } else if (name === "texture")
            recordParticleTexture(
                particleBake,
                target,
                stored?.kind === "texture" ? stored.pixels : undefined,
                assign.node,
            );
        else if (name === "_spriteSheet") particleSheetStore(target, assign);
        else
            refuse(
                assign.node,
                `A store to a node-particle system's ${name} is not reached yet.`,
            );
    };
    /**
     * `material.inputs.name.texture = texture` or `.value = number` (the
     * entry compiler's `compileNodeInputMutation`): a plain store; a
     * texture's before scene registration and the engine's start, in run
     * order or where an in-place block stands (`runsInPlace`), which the
     * material's binding then holds, a scalar's wherever the run writes
     * its uniform.
     */
    const isNodeInputStore = (
        target: IrPlace & { kind: "property" },
    ): boolean =>
        (target.name === "texture" || target.name === "value") &&
        engineHandleKind(
            checker.getNonNullableType(unview(target.object).type),
        ) === "node-input";
    const nodeInputStore = (
        store: IrExpression & { kind: "assign" },
        ordered: boolean,
    ): void => {
        if (store.operator !== undefined)
            refuse(store.node, NODE_INPUT_REFUSALS.computed);
        if (
            store.target.kind === "property" &&
            store.target.name === "texture" &&
            ((!ordered && !runsInPlace(store)) || registered || started)
        )
            refuse(store.node, NODE_INPUT_REFUSALS.order);
        reachFeature(NODE_INPUTS_FEATURE, store.node);
    };
    /**
     * Whether a store is the material assignment of a recursive walk over a
     * node's children that reaches it only for a mesh (the entry
     * compiler's `isRecursiveImportedMeshWalk`): every scene node has
     * `children` and `rotationQuaternion`, so its arm runs exactly where
     * the node holds `_gpu`.
     */
    const recursiveMeshWalkStore = (node: ts.Node): boolean => {
        let loop: ts.Node | undefined = node.parent;
        while (loop && !ts.isForOfStatement(loop) && !ts.isFunctionLike(loop))
            loop = loop.parent;
        const binding =
            loop &&
            ts.isForOfStatement(loop) &&
            ts.isVariableDeclarationList(loop.initializer) &&
            loop.initializer.declarations.length === 1
                ? loop.initializer.declarations[0]!.name
                : undefined;
        return (
            !!binding &&
            ts.isIdentifier(binding) &&
            loop !== undefined &&
            ts.isForOfStatement(loop) &&
            isRecursiveImportedMeshWalk(loop, binding) === node
        );
    };
    /** The mesh id stores and light include-set stores reached, each whether in run order. */
    const idStores: boolean[] = [];
    const includeStores: boolean[] = [];
    const recordedStore = (
        stored: IrExpression & { kind: "assign" },
        target: Extract<
            (IrExpression & { kind: "assign" })["target"],
            { kind: "property" }
        >,
        reachedOwner: Reached | undefined,
        value: Reached | undefined,
        ordered: boolean,
    ): void => {
        const name = target.name;
        const object = checker.getNonNullableType(unview(target.object).type);
        // A mesh no scene record names, where the program makes no mesh of
        // its own (`makesOwnMeshes`): a loaded asset's, which takes its
        // material as a mesh generation does not know. Any mesh's
        // `receiveShadows` the run stores on its record, which the dynamic
        // receivers compose (`recordReceiveShadowsStore`), as the entry
        // compiler's store on a mesh it holds at run time.
        const loadedMesh: Reached = { kind: "runtime-mesh" };
        const walked =
            name === "material" && recursiveMeshWalkStore(stored.node);
        if (walked)
            storeSpellings.set(stored, { kind: "walked-mesh-material" });
        // A scene's camera stored out of run order, on any scene the
        // program made where the reach knows none, is the run's: a
        // flow-map build cannot replay it (`unorderedCameraWrite`).
        if (
            !ordered &&
            name === "camera" &&
            (reachedOwner?.kind === "scene" ||
                (!reachedOwner && engineHandleKind(object) === "scene"))
        ) {
            unorderedCameraWrite(stored.node);
            for (const scene of reachedOwner?.kind === "scene"
                ? [reachedOwner]
                : scenes)
                delete scene.camera;
            return;
        }
        const owner =
            reachedOwner ??
            (name === "material" ? chosenMesh(target.object) : undefined) ??
            ((name === "material" &&
                (engineHandleKind(object) === "mesh" || walked) &&
                !makesOwnMeshes()) ||
            (name === "receiveShadows" && engineHandleKind(object) === "mesh")
                ? loadedMesh
                : undefined);
        if (!owner) {
            if (
                !(object.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) &&
                !engineHandleKind(object)
            )
                return;
            const field = materialRecordField(name);
            // A material field's name on another engine object (a camera's
            // `alpha`) is that object's own property: it records nothing.
            const kind = engineHandleKind(object);
            if (field && kind !== undefined && kind !== "material") return;
            if (
                field &&
                !MATERIAL_COMPOSITION_STORES.includes(name) &&
                materialFieldHolds(
                    field.family,
                    materialTypeFamily(
                        checker.getNonNullableType(target.object.type),
                    ),
                )
            )
                return;
            // A material's diffuse slot, on one only the run knows, as the
            // entry compiler takes it on a material it does not name.
            if (
                name === "diffuseTexture" &&
                engineHandleKind(object) === "material"
            )
                return store(
                    undefined,
                    name,
                    value,
                    stored,
                    stored.value,
                    stored.operator === undefined,
                );
            refuse(
                stored.node,
                ordered
                    ? "A store the engine reach records, on an engine object it does not know, is not reached yet."
                    : "A store the engine reach records, on an object it does not know or where run order settles it, is not reached yet out of run order.",
            );
        }
        // Out of run order the store is recorded once, on a mesh each path
        // may give another material.
        // Out of run order on several paths, a scene mesh run order made is
        // whichever path's; one constructed at run time is the profile
        // every path shares (`runtimeMeshes`).
        if (
            !ordered &&
            severalPaths > 0 &&
            name === "material" &&
            owner?.kind === "mesh" &&
            ![...runtimeMeshes.values()].includes(owner.sceneMeshIndex)
        )
            refuse(
                stored.node,
                "A mesh material stored out of run order, on one of several paths the reach walks, is not reached yet.",
            );

        if (
            !ordered &&
            MESH_DEFORMATIONS.some((each) => each.property === name)
        )
            refuse(
                stored.node,
                `A mesh's ${name} attached out of run order is not reached yet: composition reads the attachment.`,
            );
        // A mesh's id and a light's include set join when the set is
        // stored (`includedMeshesDefinition`); the pin joins them at each
        // frame, so an id written after a set, or either out of run order
        // while the other is written, is not reached.
        if (
            (owner?.kind === "mesh" || owner?.kind === "runtime-mesh") &&
            name === "id"
        ) {
            if (includeStores.length > 0)
                refuse(
                    stored.node,
                    "A mesh id written after a light's includedOnlyMeshIds resolved, which the pin joins at each frame, is not reached yet.",
                );
            idStores.push(ordered);
        }
        if (owner?.kind === "light" && name === "includedOnlyMeshIds") {
            const set = unview(stored.value);
            if (
                stored.operator !== undefined ||
                set.kind !== "new-intrinsic" ||
                set.name !== "Set" ||
                set.arguments.some((argument) => argument.spread)
            )
                refuse(
                    stored.node,
                    "A light's includedOnlyMeshIds is a `new Set(...)` made where it is stored.",
                );
            if (
                idStores.some((each) => !each) ||
                (!ordered && idStores.length > 0)
            )
                refuse(
                    stored.node,
                    "A light's includedOnlyMeshIds stored out of run order with mesh ids, which the pin joins at each frame, is not reached yet.",
                );
            includeStores.push(ordered);
            reachFeature("light:included-meshes", stored.node);
        }
        // A mesh's material stored in run order is the one a read sees
        // (`meshMaterial`); stored out of it, none run order knows, and
        // one run order read already refuses.
        if (owner?.kind === "mesh" && name === "material") {
            if (ordered) {
                if (value?.kind === "material")
                    meshMaterials.set(owner.sceneMeshIndex, value);
            } else {
                if (readMeshMaterials.has(owner.sceneMeshIndex))
                    refuse(
                        stored.node,
                        "A mesh's material, read in run order, stored out of run order too, is not reached yet.",
                    );
                unorderedMeshMaterials.add(owner.sceneMeshIndex);
            }
        }
        store(
            owner,
            name,
            value,
            stored,
            stored.value,
            stored.operator === undefined,
        );
    };

    /**
     * The program function a call calls: by name, or through a local
     * declared once with one (`callbackFunction`).
     */
    /**
     * What run order bound to a field of an object literal, where nothing
     * writes the field (`unwrittenField`); an array literal there only while
     * every read of the field leaves it as it is (`unchangedField`), as
     * `bound` keeps one a local holds.
     */
    const recordField = (
        owner: Reached & { kind: "record" },
        name: string,
    ): Reached | undefined => {
        if (!unwrittenField(program, name)) return undefined;
        const value = owner.fields.get(name);
        return value?.kind === "tuple" && !unchangedField(program, name)
            ? undefined
            : value;
    };
    /** A material's texture its property rule reads (`helperHandleRead`), of the rule's storage. */
    const materialTexture = (name: string): Reached | undefined => {
        const read = helperHandleRead("material", name, "", "");
        return read?.handle === "texture" && read.textureStorage
            ? { kind: "texture", storage: read.textureStorage }
            : undefined;
    };
    /**
     * What the reach knows of a member of what it reached: a scene's
     * camera, its image processing, a container's entities, a material's
     * texture (`materialTexture`).
     */
    const member = (
        owner: Reached | undefined,
        name: string,
    ): Reached | undefined =>
        owner?.kind === "record"
            ? recordField(owner, name)
            : owner?.kind === "instance"
              ? constructorField(program, owner.owner, name)
                  ? owner.fields.get(name)
                  : getterField(owner.owner, name) !== undefined
                    ? member(owner, getterField(owner.owner, name)!)
                    : undefined
              : owner?.kind === "ssao-task" && name === "temporal"
                ? { kind: "ssao-temporal", manifest: owner.manifest }
                : owner?.kind === "mesh" && name === "material"
                  ? meshMaterial(owner.sceneMeshIndex)
                  : owner?.kind === "physics-viewer" && name === "scene"
                    ? owner.scene
                    : owner?.kind === "asset" && name === "animationGroups"
                      ? { kind: "gltf-animation-groups" }
                      : owner?.kind === "asset" && name === "entities"
                        ? {
                              kind: "asset-entities",
                              ...(owner.asset ? { asset: owner.asset } : {}),
                              ...(owner.container === undefined
                                  ? {}
                                  : { container: owner.container }),
                          }
                        : owner?.kind === "particle-set" && name === "systems"
                          ? { kind: "particle-systems", set: owner.set }
                          : owner?.kind === "particle-system" &&
                              name === "buffer"
                            ? {
                                  kind: "particle-buffer",
                                  set: owner.set,
                                  system: owner.system,
                              }
                            : owner?.kind === "particle-2d-binding" &&
                                owner.live &&
                                name === "bridges"
                              ? {
                                    kind: "particle-2d-bridges",
                                    request: owner.request,
                                }
                              : owner?.kind === "light" &&
                                  name === "shadowGenerator"
                                ? lightShadowGenerator(owner.value)
                                : owner?.kind === "runtime-mesh" &&
                                    name === "material"
                                  ? {
                                        kind: "material",
                                        value: {
                                            kind: "material",
                                            cpp: "",
                                            ...carriedMaterialFacts({
                                                kind: "mesh",
                                                cpp: "",
                                                ...(owner.whole && owner.walk
                                                    ? {
                                                          assetWholeMeshList:
                                                              owner.walk,
                                                      }
                                                    : {}),
                                            }),
                                        },
                                    }
                                  : owner?.kind === "render-target-texture"
                                    ? renderTargetTextureMember(owner, name)
                                    : owner?.kind === "material"
                                      ? materialTexture(name)
                                      : owner?.kind === "frame-graph-context"
                                        ? name === FRAME_GRAPH_CONTEXT.graph
                                            ? owner
                                            : undefined
                                        : owner?.kind === "hierarchy-pool"
                                          ? name === "meshes"
                                              ? { kind: "runtime-meshes" }
                                              : undefined
                                          : owner?.kind !== "scene"
                                            ? undefined
                                            : name === "camera"
                                              ? owner.camera
                                              : name === "imageProcessing"
                                                ? { kind: "image-processing" }
                                                : name === "meshes"
                                                  ? { kind: "runtime-meshes" }
                                                  : undefined;
    /** The `processAreaLightTexture` calls no light's `emissionTexture` store takes whole. */
    const unstoredAreaLightImages = new Set<IrExpression>();
    /** The material run order last stored on each scene mesh. */
    const meshMaterials = new Map<number, Reached>();
    /** The scene meshes a store out of run order gives a material, which run order then does not know. */
    const unorderedMeshMaterials = new Set<number>();
    /** The scene meshes whose material run order read. */
    const readMeshMaterials = new Set<number>();
    /** A scene mesh's material as run order stored it, unless a store out of run order gives it one. */
    const meshMaterial = (mesh: number): Reached | undefined => {
        if (unorderedMeshMaterials.has(mesh)) return undefined;
        readMeshMaterials.add(mesh);
        return meshMaterials.get(mesh);
    };
    /**
     * What run order bound to a local: an array literal's elements only
     * while every read leaves them as they are (`unchangedLocal`).
     */
    const bound = (local: IrLocal): Reached | undefined => {
        const reached = values.get(local);
        return reached?.kind === "tuple" && !unchangedLocal(local)
            ? undefined
            : reached;
    };
    /**
     * The imported roots `setParent` moved in run order, by asset and
     * container, or every one (`undefined` in the set) where it moved a
     * scene node only the run knows: a later write through one is stale
     * (`SET_PARENT.staleRootRefusal`, the entry compiler's rule).
     */
    const reparentedRoots = new Map<
        CompileAsset | undefined,
        Set<number | undefined>
    >();
    let everyRootReparented = false;
    /** Whether the program calls `setParent` on a scene node that may be an imported root. */
    let rootReparenting: boolean | undefined;
    const reparentsRoots = (): boolean =>
        (rootReparenting ??= program.functions.some((fn) => {
            let moves = false;
            walkFunction(fn, (each) => {
                const child =
                    engineCallName(each) === "setParent"
                        ? argument(each, 0)
                        : undefined;
                if (child && !sceneNodeKind(child)) moves = true;
            });
            return moves;
        }));
    /** Records an imported root's move by `setParent` (`reparentedRoots`). */
    const reparentRoot = (child: Reached | undefined): void => {
        if (child?.kind !== "asset-entity") {
            everyRootReparented = true;
            return;
        }
        reparentedRoots.set(
            child.asset,
            (reparentedRoots.get(child.asset) ?? new Set()).add(
                child.container,
            ),
        );
    };
    /**
     * A write of a scene node's transform lane through an imported root:
     * refused after `setParent` moved it in run order, and, out of run
     * order, in a program that moves one.
     */
    const assetRootWrite = (value: IrExpression, ordered: boolean): void => {
        const lane = (place: IrExpression): IrExpression | undefined => {
            const read = unview(place);
            return read.kind === "property" &&
                sceneNodeTransformDescriptor(read.name)
                ? read.object
                : undefined;
        };
        const node =
            value.kind === "call" && value.callee.kind === "method"
                ? lane(value.callee.receiver)
                : (value.kind === "assign" || value.kind === "update") &&
                    value.target.kind === "property"
                  ? (lane(value.target.object) ??
                    (sceneNodeTransformDescriptor(value.target.name)
                        ? value.target.object
                        : undefined))
                  : undefined;
        const root = node && boundValue(node);
        if (root?.kind !== "asset-entity") return;
        if (
            ordered
                ? everyRootReparented ||
                  reparentedRoots.get(root.asset)?.has(root.container) === true
                : reparentsRoots()
        )
            refuse(value.node, SET_PARENT.staleRootRefusal);
    };
    /**
     * `material.plugins = [...]`: the list folded at generation
     * (`foldMaterialPluginList`, `materialPluginFold`), the records it
     * composes made (`recordMaterialPluginList`), and the store spelled as
     * the native attach. A list grown from the material's own refuses.
     */
    const materialPluginsStore = (
        value: IrExpression & { kind: "assign" },
        owner: Reached | undefined,
    ): void => {
        const node = value.node;
        if (
            value.operator !== undefined ||
            !ts.isBinaryExpression(node) ||
            !ts.isPropertyAccessExpression(node.left)
        )
            return refuse(
                node,
                "A material's plugins other than stored whole is not reached yet.",
            );
        if (owner?.kind !== "material")
            return refuse(
                node,
                "A plugin list stored on a material the engine reach does not know is not reached yet.",
            );
        const family = materialPluginFamily(owner.value);
        if (!family) return refuse(node, MATERIAL_PLUGIN_FAMILY_REFUSAL);
        const fold = materialPluginFold(checker, compilerProgram, node);
        if (appendedMaterialPlugins(fold, node.right, node.left.expression))
            return refuse(
                node,
                "A plugin list grown from the material's own is not reached yet.",
            );
        const plugins = foldMaterialPluginList(fold, node.right, family);
        reachFeature("material:plugin-index", node);
        // The plugins whose members the run calls take the list as it
        // runs; else generation read the list whole: it, and a constant
        // holding it or one of its plugins (which only plugin stores read,
        // `materialPluginFold`), are erased with what they reach.
        const members = runTimePluginMembers(plugins);
        if (members.some((member) => member.samplers.length > 0))
            reachFeature("material:plugin-textures", node);
        if (members.length === 0) {
            consumedOptions.add(value.value);
            const list = unview(value.value);
            const held = [
                list,
                ...(list.kind === "array"
                    ? list.elements.map((each) => unview(each.value))
                    : []),
            ].flatMap((each) => (each.kind === "local" ? [each.local] : []));
            for (const fn of program.functions)
                walkFunction(
                    fn,
                    () => undefined,
                    (each) => {
                        if (
                            each.kind === "declare" &&
                            held.includes(each.local) &&
                            each.initializer
                        ) {
                            generationLocals.add(each.local);
                            consumedOptions.add(each.initializer);
                        }
                    },
                );
        }
        storeSpellings.set(value, {
            kind: "material-plugins",
            signature: recordMaterialPluginList(
                sceneManifest,
                owner.value,
                plugins,
            ),
            members,
        });
    };
    const reachMemberFeature = (value: IrExpression): void => {
        // A lowered library node's parent store (`LIBRARY_NODE_PARENT`).
        if (
            value.kind === "assign" &&
            value.target.kind === "property" &&
            value.target.name === "parent"
        ) {
            const holder = engineHandleKind(
                checker.getNonNullableType(unview(value.target.object).type),
            );
            if (holder && isLibraryNodeHandle(holder))
                reachFeature(LIBRARY_NODE_PARENT.feature, value.node);
        }
        // A pixels texture's upload (`PIXELS_TEXTURE_UPLOAD`).
        if (pixelsTextureUpload(value))
            for (const feature of PIXELS_TEXTURE_UPLOAD.features)
                reachFeature(feature, value.node);
        // A download anchor, a file input and its selection: the browser
        // file bridge (`browser:file`), its selection Blobs web objects.
        const member =
            value.kind === "property"
                ? value
                : value.kind === "assign" && value.target.kind === "property"
                  ? value.target
                  : undefined;
        if (
            member &&
            engineHandleKind(member.object.type) === "ui-element" &&
            (value.kind === "property"
                ? member.name === "files"
                : member.name === "download" ||
                  member.name === "accept" ||
                  (member.name === "type" &&
                      value.kind === "assign" &&
                      generationValue(value.value) === "file"))
        ) {
            reachFeature("browser:file", value.node);
            if (member.name === "files")
                reachFeature("platform:web-objects", value.node);
        }
        // A mesh's boolean record field (`meshRecordField`).
        const meshField =
            value.kind === "assign" &&
            value.target.kind === "property" &&
            engineHandleKind(value.target.object.type) === "mesh"
                ? meshRecordField(value.target.name)
                : undefined;
        const childKind =
            value.kind === "assign" && value.target.kind === "property"
                ? engineHandleKind(value.target.object.type)
                : undefined;
        if (value.kind === "property") {
            // The engine object a view names, or the one it views (a view
            // of a material the engine stage inlined), else the one its
            // present members name (`SpriteRenderer | null`).
            const owner =
                engineHandleKind(value.object.type) ??
                engineHandleKind(unview(value.object).type) ??
                presentEngineHandleKind(value.object.type);
            const feature = owner && helperReadFeature(owner, value.name);
            if (feature) reachFeature(feature, value.node);
            // A read through a link only the property table spells whole
            // (`engine._pbrFallbackTex.texture`).
            const link = unview(value.object);
            const linkOwner =
                link.kind === "property"
                    ? engineHandleKind(link.object.type)
                    : undefined;
            const path =
                linkOwner &&
                link.kind === "property" &&
                enginePathRead(linkOwner, link.name, value.name);
            if (path) reachFeature(path.feature, value.node);
            if (owner === "scene-node" && value.name === "name")
                storeSpellings.set(value, { kind: "scene-node-name" });
            // A scene node's lane, which its generated getter answers
            // (`sceneNodeVectorCpp`).
            if (
                owner === "scene-node" &&
                sceneNodeTransformDescriptor(value.name)
            )
                reachFeature("scene:node-transforms", value.node);
            if (owner === "material" && value.name === "inputs")
                reachFeature(NODE_INPUTS_FEATURE, value.node);
            if (owner === "scene" && value.name === "defaultRenderTask")
                for (const feature of DEFAULT_RENDER_TASK_READ.features)
                    reachFeature(feature, value.node);
            // A text data's runs are a live one's, as the entry compiler
            // makes every text data live where its runs are read.
            if (owner === "text-data" && value.name === "runs") {
                promoteLiveTextData(textRecords);
                reachFeature("text:layout", value.node);
            }
        } else if (value.kind === "element") {
            // An engine object's member named by a key of known values
            // (`material[slot]`), which emission reads as each of them
            // (`namedEngineRead`): each one's feature.
            const owner = engineHandleKind(value.object.type);
            const names = owner ? possibleValues(value.index) : undefined;
            for (const name of names ?? []) {
                const feature =
                    typeof name === "string" && helperReadFeature(owner!, name);
                if (feature) reachFeature(feature, value.node);
            }
        } else if (
            value.kind === "call" &&
            value.callee.kind === "method" &&
            value.callee.name === "updateData" &&
            engineHandleKind(value.callee.receiver.type) === "splat-mesh"
        )
            reachFeature(SPLAT_DATA_UPDATE.feature, value.node);
        // A scene node's lane set whole (\`nodeTransformSetCpp\`).
        else if (
            value.kind === "call" &&
            value.callee.kind === "method" &&
            value.callee.name === "set" &&
            value.callee.receiver.kind === "property" &&
            sceneNodeTransformDescriptor(value.callee.receiver.name) &&
            engineHandleKind(value.callee.receiver.object.type) === "scene-node"
        )
            reachFeature("scene:node-transforms", value.node);
        // `"thinInstances" in node` on a scene node (`EngineEmission.inTest`).
        else if (
            value.kind === "binary" &&
            value.operator === "in" &&
            generationValue(value.left) === "thinInstances" &&
            ["mesh", "transform-node", "scene-node"].includes(
                engineHandleKind(value.right.type) ?? "",
            )
        )
            reachFeature("scene:node-transforms", value.node);
        // A light's lane with a light setter, set whole: the light's
        // hierarchy composes it (\`nodeTransformSetCpp\`).
        else if (
            value.kind === "call" &&
            value.callee.kind === "method" &&
            value.callee.name === "set" &&
            value.callee.receiver.kind === "property" &&
            sceneNodeTransformDescriptor(value.callee.receiver.name)
                ?.lightSetter &&
            engineHandleKind(value.callee.receiver.object.type) === "light"
        )
            reachFeature(LIGHT_PARENT_FEATURE, value.node);
        // A VatHandle's per-instance params (its receiver may be null).
        else if (
            value.kind === "call" &&
            value.callee.kind === "method" &&
            value.callee.name === "setInstances" &&
            presentMembers(value.callee.receiver.type).every(
                (member) => pinnedResourceValueKind(member) === "vat-handle",
            )
        )
            reachFeature(VAT_HANDLE.instancesFeature, value.node);
        else if (
            value.kind === "call" &&
            value.callee.kind === "method" &&
            value.callee.name === "addEventListener" &&
            helperReadHandle(value.callee.receiver) === "gpu-device"
        )
            reachFeature(GPU_ERROR_LISTENER.feature, value.node);
        else if (
            value.kind === "assign" &&
            value.target.kind === "property" &&
            value.target.name === "parent" &&
            engineHandleKind(value.target.object.type) === "light"
        )
            reachFeature(LIGHT_PARENT_FEATURE, value.node);
        else if (
            value.kind === "assign" &&
            value.target.kind === "property" &&
            value.target.name === "parent" &&
            (childKind === "mesh" || childKind === "transform-node")
        ) {
            // A mesh's or a transform node's parent (`PARENT_STORE`): what
            // emission spells takes the parent's kind, null aside.
            const parent = engineHandleKind(value.value.type);
            const kind = PARENT_STORE.takes(childKind).find(
                (taken) => taken === parent,
            );
            if (kind || generationValue(value.value) === null)
                for (const feature of PARENT_STORE.features(kind))
                    reachFeature(feature, value.node);
        } else if (
            value.kind === "assign" &&
            value.target.kind === "property" &&
            value.target.name === "parent" &&
            childKind === "scene-node"
        )
            for (const feature of PARENT_STORE.union.features)
                reachFeature(feature, value.node);
        else if (meshField?.feature)
            reachFeature(meshField.feature, value.node);
        else if (
            value.kind === "assign" &&
            value.target.kind === "property" &&
            lightVectorAxis(value.target.name) !== undefined &&
            value.target.object.kind === "property" &&
            engineHandleKind(value.target.object.object.type) === "light"
        )
            reachFeature(LIGHT_VECTOR_COMPONENT_FEATURE, value.node);
        else if (
            (value.kind === "assign" || value.kind === "update") &&
            value.target.kind === "property" &&
            value.target.object.kind === "property" &&
            sceneNodeTransformDescriptor(value.target.object.name) &&
            (engineHandleKind(value.target.object.object.type) ===
                "scene-node" ||
                engineHandleKind(value.target.object.object.type) ===
                    "transform-node")
        )
            reachFeature("scene:node-transforms", value.node);
        else if (value.kind === "assign" && value.target.kind === "property") {
            // A PBR layer's field a tracked material re-uploads at once.
            const layer = unview(value.target.object);
            const tracked =
                layer.kind === "property" &&
                engineHandleKind(layer.object.type) === "material"
                    ? PBR_TRACKED_LAYER_FIELDS[layer.name]
                    : undefined;
            const field = tracked?.fields[value.target.name];
            if (!tracked || field === undefined || layer.kind !== "property")
                return;
            const material = boundValue(layer.object);
            if (
                !material ||
                !trackedMaterials.get(material)?.has(tracked.setter)
            )
                refuse(
                    value.node,
                    "A PBR layer field written on a material without installPbrTracking after its layer's setter, whose UBO the pin re-uploads only at a later dirty mark, is not reached.",
                );
            storeSpellings.set(value, {
                kind: "tracked-layer-field",
                field,
            });
        }
    };
    /**
     * The shader plugins a `loadSplat` call's third argument lists, an
     * array literal generation reads (`sceneSplatFragmentManifest`): a
     * pin's export by name, or a record the program declares with an object
     * literal (`generationDocument`) no field of which anything writes
     * (`unwrittenField`).
     */
    const splatFragments = (list: IrExpression): SplatFragmentManifest[] => {
        const array = unview(list);
        if (
            array.kind !== "array" ||
            array.elements.some((element) => element.spread)
        )
            return refuse(
                list.node,
                "Splat fragments require a generation-known list.",
            );
        return array.elements.map(({ value }): SplatFragmentManifest => {
            const exported = engineConstantName(value);
            if (exported !== undefined && isSplatFragmentExport(exported))
                return { kind: "pinned", exportName: exported };
            const fail = (message: string): never =>
                refuse(value.node, message);
            const record = (
                known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
            ): Readonly<Record<string, GenerationValue>> =>
                typeof known === "object" &&
                known !== null &&
                !Array.isArray(known)
                    ? (known as Readonly<Record<string, GenerationValue>>)
                    : fail(
                          "A splat fragment is a pinned export or an object literal generation knows.",
                      );
            const fields = record(generationDocument(value));
            const string = (known: GenerationValue): string =>
                typeof known === "string"
                    ? known
                    : fail(SPLAT_FRAGMENT_STRINGS);
            const slots =
                fields.fragmentSlots === undefined
                    ? undefined
                    : record(fields.fragmentSlots);
            for (const name of [
                ...Object.keys(fields),
                ...Object.keys(slots ?? {}),
            ])
                if (!unwrittenField(program, name))
                    fail(
                        `A splat fragment whose field ${name} the program may write is not reached.`,
                    );
            return sceneSplatFragmentManifest(
                {
                    names: Object.keys(fields),
                    id: () => string(fields.id),
                    helperFunctions: () =>
                        fields.helperFunctions === undefined
                            ? undefined
                            : string(fields.helperFunctions),
                    fragmentSlots: () =>
                        slots &&
                        Object.entries(slots).map(
                            ([slot, code]) => [slot, string(code)] as const,
                        ),
                },
                fail,
            );
        });
    };
    /**
     * A layer's or a system's options (`createSprite2DLayer`,
     * `createFacingBillboardSystem`, the options its last argument): with
     * no custom shader, prepared whole over the plain program; with one, a
     * local holding a descriptor of the family, the creation spelled with
     * the descriptor's fields read off the value the run holds.
     */
    const customShaderOption = (
        call: IrExpression,
        name: string,
        family: "sprite" | "billboard",
        options: IrExpression,
        built: {
            readonly cpp: (
                descriptor: string | undefined,
                field: (name: string) => string,
            ) => string;
            readonly customShader?: IrExpression;
            /** The options only the run knows, read off the value it holds. */
            readonly runtime?: readonly string[];
        },
    ): void => {
        const shader = built.customShader;
        const unknown = (field: string): never =>
            refuse(options.node, `${name}'s ${field} has no spelling here.`);
        if (!shader && !built.runtime?.length) {
            prepared.set(options, built.cpp(undefined, unknown));
            sceneManifest.recordPlainSpriteProgram(family);
            return;
        }
        if (shader) {
            const held = unview(shader);
            const descriptor =
                held.kind === "local" ? expression(held) : undefined;
            if (
                descriptor?.kind !== "sprite-custom-shader" ||
                descriptor.family !== family
            )
                return refuse(
                    shader.node,
                    spriteCustomShaderOptionRefusal(family),
                );
        } else sceneManifest.recordPlainSpriteProgram(family);
        const operation = engineOperation(name);
        if (!operation) return refuseUnknownOperation(name, call);
        preparedCalls.set(call, (engine, operands) => {
            const at = spelledOperand(call, name, operands);
            const field = (each: string): string =>
                at(1).field?.(each)?.number?.() ??
                at(1).field?.(each)?.cpp ??
                unknown(each);
            const value = shader
                ? (at(1).field?.("customShader")?.cpp ??
                  unknown("customShader"))
                : undefined;
            return operation.spell(engine, [
                at(0).cpp,
                built.cpp(value, field),
            ]);
        });
    };
    /** `xs.push(v)` on a local, one value pushed: the local and the value. */
    const pushCall = (
        value: IrExpression,
    ):
        | {
              readonly local: IrLocal;
              readonly value: IrExpression;
              /** Whether it pushes each element of `value` (`push(...list)`). */
              readonly spread: boolean;
          }
        | undefined => {
        if (
            value.kind !== "call" ||
            value.callee.kind !== "intrinsic" ||
            value.callee.name !== "Array.prototype.push" ||
            value.arguments.length !== 1
        )
            return undefined;
        const receiver = value.callee.receiver && unview(value.callee.receiver);
        const [pushed] = value.arguments;
        return receiver?.kind === "local" && pushed
            ? {
                  local: receiver.local,
                  value: pushed.value,
                  spread: pushed.spread,
              }
            : undefined;
    };
    /** What each push site pushed, on every walk that reached it. */
    const pushedValues = new Map<IrExpression, (Reached | undefined)[]>();
    const pushSiteMemo = new Map<
        IrLocal,
        readonly IrExpression[] | undefined
    >();
    /**
     * Whether a local an empty array literal declares is only read where
     * `use` allows (each allowed expression reads it once), or where a
     * read leaves the list as it is (`listReadsOnly`): no other use (an
     * element store, a splice, an alias) may change it. A store through an
     * element (`xs[i].p = v`) changes the element, which `elements` that
     * hold engine objects allow; another refuses (`localsStoredThrough`).
     */
    const readsOnlyAllow = (
        local: IrLocal,
        use: (each: IrExpression) => boolean,
        elements: "plain" | "engine" = "plain",
    ): boolean => {
        const initializer = localInitializer(local);
        const array = initializer && unview(initializer);
        if (
            local.reassigned ||
            array?.kind !== "array" ||
            array.elements.length !== 0 ||
            (elements === "plain" && storedThrough().has(local))
        )
            return false;
        return listReadsOnly(local, use, new Set());
    };
    /**
     * Whether every read of a list a local holds is one `use` allows, or
     * reads an element or its length, walks it in a loop, spreads it into
     * an array literal, or hands it to an engine operation or to a program
     * function's parameter never reassigned whose own reads are those
     * (each such expression reading it once).
     */
    const listReadsOnly = (
        local: IrLocal,
        use: (each: IrExpression) => boolean,
        seen: Set<IrLocal>,
    ): boolean => {
        seen.add(local);
        const isLocal = (value: IrExpression): boolean => {
            const read = unview(value);
            return read.kind === "local" && read.local === local;
        };
        let reads = 0;
        let allowed = 0;
        for (const fn of program.functions)
            walkFunction(
                fn,
                (each) => {
                    if (each.kind === "local" && each.local === local) reads++;
                    if (
                        use(each) ||
                        (each.kind === "element" && isLocal(each.object)) ||
                        (each.kind === "property" &&
                            each.name === "length" &&
                            isLocal(each.object))
                    )
                        allowed++;
                    if (each.kind === "array")
                        for (const element of each.elements)
                            if (element.spread && isLocal(element.value))
                                allowed++;
                    // A record field typed a readonly list hands out no
                    // way to change it.
                    if (each.kind === "object")
                        for (const field of each.fields)
                            if (
                                field &&
                                isLocal(field) &&
                                ts.isExpression(field.node) &&
                                checker
                                    .getContextualType(field.node)
                                    ?.getSymbol()?.name === "ReadonlyArray"
                            )
                                allowed++;
                    if (each.kind !== "call") return;
                    const engine = engineCallName(each) !== undefined;
                    const callee = engine ? undefined : programCallee(each);
                    for (const [index, argument] of each.arguments.entries()) {
                        if (argument.spread || !isLocal(argument.value))
                            continue;
                        const parameter = callee?.parameters[index];
                        if (
                            engine ||
                            (parameter &&
                                !parameter.rest &&
                                !parameter.local.reassigned &&
                                (seen.has(parameter.local) ||
                                    listReadsOnly(
                                        parameter.local,
                                        () => false,
                                        seen,
                                    )))
                        )
                            allowed++;
                    }
                },
                (statement) => {
                    // A loop over it reads its elements.
                    if (
                        statement.kind === "for-of" &&
                        !statement.await &&
                        isLocal(statement.iterable)
                    )
                        allowed++;
                },
            );
        return reads === allowed;
    };
    /**
     * A local an empty array literal declares that only pushes grow: its
     * push sites, where every use of it is a push of one value or of a
     * list's elements, an element read or a length read
     * (`readsOnlyAllow`). Any other use (an argument among them) may
     * change it.
     */
    const pushSites = (local: IrLocal): readonly IrExpression[] | undefined => {
        if (pushSiteMemo.has(local)) return pushSiteMemo.get(local);
        const found: IrExpression[] = [];
        // A store through an element of engine objects changes the object,
        // not the list.
        const element = arrayElementType(checker, local.type);
        const sites = readsOnlyAllow(
            local,
            (each) => {
                if (pushCall(each)?.local !== local) return false;
                found.push(each);
                return true;
            },
            element && engineHandleKind(element) ? "engine" : "plain",
        )
            ? found
            : undefined;
        pushSiteMemo.set(local, sites);
        return sites;
    };
    /** The containers each `entities` read reached (`entitiesList`), by its node. */
    const entitiesOwners = new Map<ts.Node, (Reached & { kind: "asset" })[]>();
    /**
     * A container's walk, where its `entities` read reached one container:
     * the asset and the container among its document's.
     */
    const containerWalk = (
        owner: Reached & { kind: "asset" },
    ): AssetMeshWalk | undefined =>
        owner.asset?.kind === "gltf"
            ? {
                  asset: owner.asset,
                  ...(owner.container !== undefined
                      ? { container: owner.container }
                      : {}),
              }
            : undefined;
    /**
     * An element of a list a recursive visitor fills from a container's
     * entities (`recursiveMeshFlattenFill`, the entry compiler's proof that
     * every push is a mesh of the walk): a mesh of that container, where
     * the list is `Mesh[]`, read only as an element, its length, by a loop
     * over it or by the proven visit (`readsOnlyAllow`). A loop's element
     * is one of them, not every one (`wholeWalkElement`). Its walk is the
     * one glTF container's the `entities` read reached; another
     * container's mesh, or one of several, is a mesh of no known walk.
     */
    const walkFilledElementOf = (object: IrExpression): Reached | undefined => {
        const read = unview(object);
        if (
            read.kind !== "local" ||
            !ts.isVariableDeclaration(read.local.declaration)
        )
            return undefined;
        const element = arrayElementType(checker, read.local.type);
        if (!element || pinnedHandleKind(element) !== "mesh") return undefined;
        const fill = recursiveMeshFlattenFill(
            read.local.declaration,
            checker,
            fail,
        );
        const [owner, ...others] = fill
            ? (entitiesOwners.get(fill.entities) ?? [])
            : [];
        if (
            !fill ||
            !readsOnlyAllow(
                read.local,
                (each) => each.node === fill.visit,
                "engine",
            )
        )
            return undefined;
        const walk = owner && others.length === 0 && containerWalk(owner);
        return walk ? { kind: "runtime-mesh", walk } : { kind: "runtime-mesh" };
    };
    /** The program functions a proven container flatten is (`sourceMeshFlattenWalk`), by function. */
    const flattenWalkOf = (
        fn: IrFunction | undefined,
    ): CompiledMeshWalk | undefined =>
        fn && ts.isFunctionDeclaration(fn.declaration)
            ? sourceMeshFlattenWalk(fn.declaration)
            : undefined;
    /**
     * `<walk>(container)`, a proven flatten's call on one glTF container:
     * the list of the container's meshes. Where an element is every mesh in
     * turn (`whole`), packaging proves the walk visits each mesh once
     * (`demandMeshWalk`, the entry compiler's `evaluateMeshWalks`).
     */
    const flattenedMeshes = (
        value: IrExpression,
        whole: boolean,
    ): (Reached & { kind: "runtime-meshes" }) | undefined => {
        const call = unview(value);
        if (
            call.kind !== "call" ||
            call.arguments.length !== 1 ||
            call.arguments[0]!.spread
        )
            return undefined;
        const source = flattenWalkOf(programCallee(call));
        const owner = source && runtimeValue(call.arguments[0]!.value);
        const walk = owner?.kind === "asset" ? containerWalk(owner) : undefined;
        if (!source || !walk) return undefined;
        if (whole) demandMeshWalk(sceneManifest, walk.asset, source);
        return { kind: "runtime-meshes", walk };
    };
    /** The `for...of` statement each loop local is the binding of. */
    let forOfLoops: Map<IrLocal, IrStatement & { kind: "for-of" }> | undefined;
    /** The `for...of` locals run order walks once, on one path (`statement`). */
    const definiteLoops = new Set<IrLocal>();
    /**
     * The element a `for...of` over a proven flatten's call itself binds,
     * where the body leaves no element early: every mesh of the container
     * in turn, whose material's container a setter stamps
     * (`assetWholeMeshList`); its body definite where run order walks the
     * loop once (`runsForEveryRenderable`).
     */
    const wholeWalkElement = (
        local: IrLocal,
        iterable: IrExpression,
    ): Reached | undefined => {
        forOfLoops ??= new Map();
        if (forOfLoops.size === 0)
            for (const fn of program.functions)
                walkFunction(
                    fn,
                    () => undefined,
                    (each) => {
                        if (each.kind === "for-of")
                            forOfLoops!.set(each.local, each);
                    },
                );
        const loop = forOfLoops.get(local);
        if (!loop || loop.await || leavesEarly(loop.body)) return undefined;
        const list = flattenedMeshes(iterable, true);
        const statement = local.declaration.parent?.parent;
        if (!list?.walk) return undefined;
        return {
            kind: "runtime-mesh",
            walk: {
                ...list.walk,
                ...(definiteLoops.has(local) &&
                statement &&
                ts.isForOfStatement(statement)
                    ? { definiteBody: statement.statement }
                    : {}),
            },
            whole: true,
        };
    };
    /**
     * An element of a push-only array (`pushSites`) at a run-time index:
     * the one value every push site gave, on every walk that reached it,
     * once every site was reached; undefined otherwise.
     */
    const pushedElementOf = (object: IrExpression): Reached | undefined => {
        const read = unview(object);
        const sites = read.kind === "local" ? pushSites(read.local) : undefined;
        if (!sites || sites.length === 0) return undefined;
        const values = sites.map((site) => pushedValues.get(site));
        if (values.some((each) => !each || each.length === 0)) return undefined;
        const all = values.flatMap((each) => each ?? []);
        const [first] = all;
        if (first && all.every((value) => value === first)) return first;
        // Meshes only the run knows: one of no walk, or of the one walk
        // every push gave.
        if (!all.every((value) => value?.kind === "runtime-mesh"))
            return undefined;
        const walks = new Set(
            all.map((value) =>
                value?.kind === "runtime-mesh" && value.walk
                    ? `${value.walk.asset.output}#${value.walk.container ?? ""}`
                    : "",
            ),
        );
        return walks.size === 1 && first?.kind === "runtime-mesh" && first.walk
            ? { kind: "runtime-mesh", walk: first.walk }
            : { kind: "runtime-mesh" };
    };
    /** `map.<method>(...)` on a local (`Map.prototype.set`, `get`, `has`), its arguments none spread. */
    /** A Map's `method` call: its receiver, key and (a set's) stored value; undefined for another value. */
    const mapMethodCall = (
        value: IrExpression,
        method: "set" | "get" | "has",
    ):
        | {
              readonly receiver: IrExpression;
              readonly key: IrExpression;
              readonly value?: IrExpression;
          }
        | undefined => {
        if (
            value.kind !== "call" ||
            value.callee.kind !== "intrinsic" ||
            value.callee.name !== `Map.prototype.${method}` ||
            value.arguments.length !== (method === "set" ? 2 : 1) ||
            value.arguments.some((each) => each.spread)
        )
            return undefined;
        const receiver = value.callee.receiver && unview(value.callee.receiver);
        const [key, stored] = value.arguments;
        return receiver && key
            ? {
                  receiver,
                  key: key.value,
                  ...(stored ? { value: stored.value } : {}),
              }
            : undefined;
    };
    /** A Map's `method` call on a local (`mapMethodCall`): the local, key and stored value. */
    const mapCall = (
        value: IrExpression,
        method: "set" | "get" | "has",
    ):
        | {
              readonly local: IrLocal;
              readonly key: IrExpression;
              readonly value?: IrExpression;
          }
        | undefined => {
        const call = mapMethodCall(value, method);
        return call?.receiver.kind === "local"
            ? {
                  local: call.receiver.local,
                  key: call.key,
                  ...(call.value ? { value: call.value } : {}),
              }
            : undefined;
    };
    /** The class field `object.name` names (`this.cache`): its owner class's symbol, or undefined. */
    const classFieldOwner = (object: IrExpression): ts.Symbol | undefined => {
        const owner = checker.getNonNullableType(object.type).getSymbol();
        return owner?.declarations?.some((each) => ts.isClassLike(each))
            ? owner
            : undefined;
    };
    const fieldMapMemo = new Map<
        ts.Symbol,
        Map<string, readonly IrExpression[] | undefined>
    >();
    /**
     * A class field one `new Map()` store gives, that no access but its
     * own set, get and has reads (`mapSites`, for a field): its set calls;
     * undefined where anything else writes, reads or aliases it.
     */
    const fieldMapSets = (
        owner: ts.Symbol,
        name: string,
    ): readonly IrExpression[] | undefined => {
        const memo =
            fieldMapMemo.get(owner) ??
            new Map<string, readonly IrExpression[] | undefined>();
        fieldMapMemo.set(owner, memo);
        if (memo.has(name)) return memo.get(name);
        const names = (object: IrExpression, named: string): boolean =>
            named === name && classFieldOwner(object) === owner;
        const sets: IrExpression[] = [];
        let writes = 0;
        let created = 0;
        let reads = 0;
        let allowed = 0;
        for (const fn of program.functions)
            walkFunction(fn, (each) => {
                if (each.kind === "property" && names(each.object, each.name))
                    reads++;
                if (
                    each.kind === "assign" &&
                    each.target.kind === "property" &&
                    names(each.target.object, each.target.name)
                ) {
                    writes++;
                    const stored = unview(each.value);
                    if (
                        each.operator === undefined &&
                        stored.kind === "new-intrinsic" &&
                        stored.name === "Map" &&
                        stored.arguments.length === 0
                    )
                        created++;
                }
                for (const method of ["set", "get", "has"] as const) {
                    const call = mapMethodCall(each, method);
                    if (
                        call?.receiver.kind === "property" &&
                        names(call.receiver.object, call.receiver.name)
                    ) {
                        allowed++;
                        if (method === "set") sets.push(each);
                    }
                }
            });
        const found =
            writes === 1 && created === 1 && reads === allowed
                ? sets
                : undefined;
        memo.set(name, found);
        return found;
    };
    /** What each set site stored, under the key generation knew, on every walk that reached it. */
    const mapSetValues = new Map<
        IrExpression,
        {
            readonly key: GenerationValue | typeof UNKNOWN_AT_GENERATION;
            readonly value: Reached | undefined;
        }[]
    >();
    const mapSiteMemo = new Map<IrLocal, readonly IrExpression[] | undefined>();
    /**
     * A local a `new Map()` declares that only sets change: its set sites,
     * where every use of it is a set, a get or a has, and nothing stores
     * through it. Any other use (an alias, an argument, a delete, a clear,
     * an iteration) may change or read it otherwise.
     */
    const mapSites = (local: IrLocal): readonly IrExpression[] | undefined => {
        if (mapSiteMemo.has(local)) return mapSiteMemo.get(local);
        const initializer = localInitializer(local);
        const created = initializer && unview(initializer);
        let sites: IrExpression[] | undefined;
        if (
            !local.reassigned &&
            created?.kind === "new-intrinsic" &&
            created.name === "Map" &&
            created.arguments.length === 0
        ) {
            const found: IrExpression[] = [];
            let reads = 0;
            let allowed = 0;
            for (const fn of program.functions)
                walkFunction(fn, (each) => {
                    if (each.kind === "local" && each.local === local) reads++;
                    if (mapCall(each, "set")?.local === local) {
                        found.push(each);
                        allowed++;
                    } else if (
                        mapCall(each, "get")?.local === local ||
                        mapCall(each, "has")?.local === local
                    )
                        allowed++;
                });
            if (!storedThrough().has(local) && reads === allowed) sites = found;
        }
        mapSiteMemo.set(local, sites);
        return sites;
    };
    /**
     * `map.get(key)` on a set-only map (`mapSites`), its key one generation
     * knows: the one value the sets of that key gave, once every set site
     * was reached, each under a key generation knew; undefined otherwise.
     */
    const mappedValueOf = (call: IrExpression): Reached | undefined => {
        const get = mapCall(call, "get");
        const sites = get && mapSites(get.local);
        const key = get && generationValue(get.key);
        if (!sites || !mapKey(key)) return undefined;
        const sets = sites.map((site) => mapSetValues.get(site));
        if (sets.some((each) => !each || each.length === 0)) return undefined;
        const all = sets.flatMap((each) => each!);
        if (all.some((each) => !mapKey(each.key))) return undefined;
        const values = all.flatMap((each) =>
            each.key === key ? [each.value] : [],
        );
        const [first] = values;
        return first && values.every((value) => value === first)
            ? first
            : undefined;
    };
    /** A key generation knows that `===` compares as a Map does (SameValueZero): a primitive, not NaN. */
    const mapKey = (
        key: GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined,
    ): boolean =>
        key !== UNKNOWN_AT_GENERATION &&
        (key === null ||
            key === undefined ||
            typeof key === "string" ||
            typeof key === "boolean" ||
            (typeof key === "number" && !Number.isNaN(key)));
    /** Records what a set stored, under the key generation knows on this walk. */
    const recordMapSet = (
        call: IrExpression,
        value: Reached | undefined,
    ): void => {
        const set = mapCall(call, "set");
        if (!set) return;
        const values = mapSetValues.get(call) ?? [];
        values.push({ key: generationValue(set.key), value });
        mapSetValues.set(call, values);
    };
    /**
     * A container's `entities` read as a list: a glTF container's, its
     * synthetic root, then each punctual light its loader appended, which
     * the program reaches only through what the IR runtime answers of a
     * light (`followedEntitiesRead`); the program reads the loaded node
     * hierarchy (`scene:node-hierarchy`), which a write of a node's
     * transform reaches beside it.
     */
    const entitiesList = (
        owner: Reached & { kind: "asset" },
        read: IrExpression,
    ): void => {
        const owners = entitiesOwners.get(read.node) ?? [];
        if (!owners.includes(owner)) owners.push(owner);
        entitiesOwners.set(read.node, owners);
        // A proven recursive fill of an empty mesh list: the packaged
        // preorder walk of each container it reads, as the entry compiler
        // folds it (`assetRecursiveFlattenDeclaration`); emission fills
        // the list from the walk in the loop's place.
        if (fillOfEntities(read)) {
            if (!owner.asset)
                return refuse(read.node, ENTITIES_LIST_REFUSALS.container);
            const refusal = loaderFlattenedContainerRefusal(owner.asset);
            if (refusal) return refuse(read.node, refusal);
            storeSpellings.set(read, {
                kind: "mesh-walk-fill",
                walk: demandMeshWalk(sceneManifest, owner.asset, {
                    kind: "preorder",
                }),
            });
            return;
        }
        if (owner.asset?.kind !== "gltf")
            refuse(read.node, ENTITIES_LIST_REFUSALS.container);
        const lights =
            gltfEntitiesSoleRoot(gltf, read.node, owner.asset) !== true;
        if (!followedEntitiesRead(read, lights))
            refuse(
                read.node,
                "A container's entities read where the program may ask its scene nodes what the IR runtime does not answer (it answers children, _gpu, material and name) is not reached yet.",
            );
        reachFeature("scene:node-hierarchy", read.node);
        storeSpellings.set(read, { kind: "asset-entities" });
    };
    /** Whether this container's `entities` read is the loop of a proven recursive fill (`recursiveMeshFlattenFill`). */
    const fillOfEntities = (read: IrExpression): boolean => {
        const loop = ts.findAncestor(read.node, ts.isForOfStatement);
        const siblings =
            loop && (ts.isBlock(loop.parent) || ts.isSourceFile(loop.parent))
                ? loop.parent.statements
                : undefined;
        const declared = siblings?.[siblings.indexOf(loop!) - 1];
        const list =
            declared &&
            ts.isVariableStatement(declared) &&
            declared.declarationList.declarations.length === 1
                ? declared.declarationList.declarations[0]!
                : undefined;
        return (
            list !== undefined &&
            recursiveMeshFlattenFill(list, checker, fail)?.entities ===
                read.node
        );
    };
    /** The `entities` reads an engine-typed use holds (`followedEntitiesRead`). */
    let heldEntities: Set<IrExpression> | undefined;
    /**
     * Whether a container's scene nodes read from this `entities` reach
     * only reads the IR runtime answers (`ir_engine.hpp`: a node's
     * children, `_gpu`, material and name): in a proven flatten's body
     * (`sourceMeshFlattenWalk`), where every use the program makes of
     * them is one it answers (`readsOnlyAnsweredSceneNodes`), as an entity
     * held as an engine handle type (emission spells it through the
     * engine), or as each entity a loop only adds to a scene. Where the
     * loader appended `lights`, which are no scene node handle, only the
     * proven flattens and the uses the runtime answers of a light.
     */
    const followedEntitiesRead = (
        read: IrExpression,
        lights: boolean,
    ): boolean => {
        const enclosing = ts.findAncestor(read.node, ts.isFunctionDeclaration);
        if (enclosing && sourceMeshFlattenWalk(enclosing)) return true;
        if (
            ts.isExpression(read.node) &&
            readsOnlyAnsweredSceneNodes(read.node, checker, lights)
        )
            return true;
        if (lights) return false;
        if (!heldEntities) {
            const held = new Set<IrExpression>();
            // `entities[i]`, or `entities.find(test)`, read in place or
            // through the local it initializes.
            const entitiesOf = (
                value: IrExpression,
            ): IrExpression | undefined => {
                const read = unview(value);
                const initializer =
                    read.kind === "local" && !read.local.reassigned
                        ? localInitializer(read.local)
                        : undefined;
                const entity = initializer ? unview(initializer) : read;
                const list =
                    entity.kind === "element"
                        ? unview(entity.object)
                        : entity.kind === "call" &&
                            entity.callee.kind === "intrinsic" &&
                            entity.callee.name === "Array.prototype.find" &&
                            entity.callee.receiver
                          ? unview(entity.callee.receiver)
                          : undefined;
                return list?.kind === "property" && list.name === "entities"
                    ? list
                    : undefined;
            };
            const decided = new Set<IrExpression>();
            const addsOnly = (local: IrLocal): boolean => {
                let reads = 0;
                let added = 0;
                for (const fn of program.functions)
                    walkFunction(fn, (each) => {
                        if (each.kind === "local" && each.local === local)
                            reads++;
                        const entity = argument(each, 1);
                        const read = entity && unview(entity);
                        if (
                            engineCallName(each) === "addToScene" &&
                            read?.kind === "local" &&
                            read.local === local
                        )
                            added++;
                    });
                return reads > 0 && reads === added;
            };
            for (const fn of program.functions)
                walkFunction(
                    fn,
                    (each) => {
                        if (decided.has(each)) return;
                        // The outermost view decides the type it is held as.
                        let inner = each;
                        while (inner.kind === "view") {
                            inner = inner.value;
                            decided.add(inner);
                        }
                        const list = entitiesOf(inner);
                        if (list && pinnedHandleKind(each.type) !== undefined)
                            held.add(list);
                    },
                    (each) => {
                        const list =
                            each.kind === "for-of"
                                ? unview(each.iterable)
                                : undefined;
                        if (
                            each.kind === "for-of" &&
                            list?.kind === "property" &&
                            list.name === "entities" &&
                            addsOnly(each.local)
                        )
                            held.add(list);
                    },
                );
            heldEntities = held;
        }
        return heldEntities.has(read);
    };
    /**
     * Each value a run-time choice may give, as the reach knows it out of
     * run order: the one it knows; a conditional's arms; a field of each
     * record its object may be; a local's initializer, or what every call
     * site passes a parameter (`passedArguments`); the pin's container of
     * a clone (`containerLiteralEntity`), the clone's source container,
     * whose facts it shares. Undefined where one is unknown. `know` is
     * what the reach knows of one value: `runtimeValue` while it walks, or
     * `boundValue`, which constructs nothing, for a question it asks
     * before (`outOfOrderReach`).
     */
    const runtimeChoices = (
        value: IrExpression,
        know: (value: IrExpression) => Reached | undefined,
        seen = new Set<IrLocal>(),
    ): readonly Reached[] | undefined => {
        const known = know(value);
        if (known) return [known];
        const read = unview(value);
        const each = (
            values: readonly IrExpression[],
            within = seen,
        ): readonly Reached[] | undefined => {
            const choices = values.map((one) =>
                runtimeChoices(one, know, within),
            );
            return values.length > 0 &&
                choices.every((one) => one !== undefined)
                ? [...new Set(choices.flatMap((one) => one ?? []))]
                : undefined;
        };
        if (read.kind === "conditional")
            return each([read.then, read.otherwise]);
        if (read.kind === "property") {
            const fields = runtimeChoices(read.object, know, seen)?.map(
                (owner) => member(owner, read.name),
            );
            return fields?.every((field) => field !== undefined)
                ? fields.flatMap((field) => field ?? [])
                : undefined;
        }
        const entity = containerLiteralEntity(read);
        if (entity) {
            const cloned = argument(unview(entity), 0);
            const sources = cloned && runtimeChoices(cloned, know, seen);
            return sources?.every((source) => source.kind === "asset-entity")
                ? sources.flatMap((source): Reached[] =>
                      source.kind === "asset-entity"
                          ? [
                                {
                                    kind: "asset",
                                    ...(source.asset
                                        ? { asset: source.asset }
                                        : {}),
                                    ...(source.container !== undefined
                                        ? { container: source.container }
                                        : {}),
                                },
                            ]
                          : [],
                  )
                : undefined;
        }
        if (
            read.kind !== "local" ||
            read.local.reassigned ||
            seen.has(read.local)
        )
            return undefined;
        const initializer = localInitializer(read.local);
        // A cycle is one path's: a sibling branch may read the local again.
        return each(
            passedArguments(read.local) ?? (initializer ? [initializer] : []),
            new Set(seen).add(read.local),
        );
    };
    /** The containers a value may be at run time (`runtimeChoices`); none where one is not a container. */
    const containerOwners = (
        value: IrExpression,
        know: (value: IrExpression) => Reached | undefined = runtimeValue,
    ): (Reached & { kind: "asset" })[] => {
        const choices = runtimeChoices(value, know) ?? [];
        return choices.every((choice) => choice.kind === "asset")
            ? choices.filter(
                  (choice): choice is Reached & { kind: "asset" } =>
                      choice.kind === "asset",
              )
            : [];
    };
    /** What the reach knows of an element of what it reached, at a run-time index. */
    const elementOf = (owner: Reached | undefined): Reached | undefined =>
        owner?.kind === "runtime-meshes"
            ? {
                  kind: "runtime-mesh",
                  ...(owner.walk ? { walk: owner.walk } : {}),
              }
            : owner?.kind === "asset-entities"
              ? { ...owner, kind: "asset-entity" }
              : owner?.kind === "gltf-animation-groups"
                ? { kind: "gltf-animation-group" }
                : // A record of property groups at a run-time key: one of
                  // them, which their manager drives.
                  owner?.kind === "record" &&
                    owner.fields.size > 0 &&
                    [...owner.fields.values()].every(
                        (field) => field?.kind === "property-animation-group",
                    )
                  ? { kind: "property-animation-group" }
                  : undefined;
    /** The reactions the operand of the await being walked registered, run when it has (`then`). */
    let reactions: (() => void)[] | undefined;

    const expression = (
        value: IrExpression,
        awaited = false,
    ): Reached | undefined => {
        switch (value.kind) {
            case "view":
                return expression(value.value, awaited);
            // An await a realm program keeps: the function goes on, in
            // order, once what it awaits settles; the reactions its
            // operand registered (`then`) run first, in their order.
            case "await": {
                const outer = reactions;
                reactions = [];
                try {
                    const settled = expression(value.value, true);
                    for (const react of reactions) react();
                    return settled;
                } finally {
                    reactions = outer;
                }
            }
            case "local":
                return bound(value.local);
            case "this":
                return thisInstance(value);
            case "property": {
                if (particleBufferRead(value, expression)) return undefined;
                const owner = expression(value.object);
                ssaoRead(owner, value, value.name);
                // Only an SSAO task publishes temporal settings, which
                // emission spells off any task (`ssaoTemporalCpp`).
                if (
                    value.name === "temporal" &&
                    engineHandleKind(value.object.type) === "task" &&
                    owner?.kind !== "ssao-task"
                )
                    refuse(
                        value.node,
                        "The temporal settings of a task the engine reach does not know as a createSsaoTask task are not reached.",
                    );
                reachMemberFeature(value);
                taskTargetRead(owner, value);
                if (owner?.kind === "post-process-task" && owner.composite)
                    compositeScalar(owner.composite, value.name, value);
                if (value.name === "entities")
                    for (const each of owner?.kind === "asset"
                        ? [owner]
                        : owner
                          ? []
                          : containerOwners(value.object, boundValue))
                        entitiesList(each, value);
                return member(owner, value.name);
            }
            case "call": {
                // A method of a camera or of a member of one may write it.
                if (value.callee.kind === "method")
                    cameraTouched(
                        chainCamera(value.callee.receiver),
                        value.node,
                    );
                const name = engineCallName(value);
                reachMemberFeature(value);
                assetRootWrite(value, true);
                // `set.systems.push(system)`: a step the bake replays
                // (`recordParticleSystemPush`), which the run spells none of.
                const listed =
                    name === undefined &&
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Array.prototype.push" &&
                    value.callee.receiver
                        ? unview(value.callee.receiver)
                        : undefined;
                const systems =
                    listed?.kind === "property" && listed.name === "systems"
                        ? expression(listed)
                        : undefined;
                if (systems?.kind === "particle-systems") {
                    const [pushedSystem] = value.arguments.map((each) =>
                        each.spread ? undefined : expression(each.value),
                    );
                    if (
                        value.arguments.length !== 1 ||
                        pushedSystem?.kind !== "particle-system"
                    )
                        return refuse(
                            value.node,
                            "A pushed particle system comes from a built set.",
                        );
                    recordParticleSystemPush(
                        sceneManifest,
                        systems.set,
                        pushedSystem,
                        (message) => refuse(value.node, message),
                    );
                    generated.add(value);
                    return undefined;
                }
                // A push onto a local array: what it pushes, as this walk
                // reaches it (`pushedElementOf`).
                const pushed = name === undefined ? pushCall(value) : undefined;
                if (pushed) {
                    const values = pushedValues.get(value) ?? [];
                    const reached = expression(pushed.value);
                    values.push(pushed.spread ? elementOf(reached) : reached);
                    pushedValues.set(value, values);
                    return undefined;
                }
                // A set-only map's set, get and has (`mappedValueOf`).
                const set = name === undefined && mapCall(value, "set");
                if (set && set.value) {
                    expression(set.key);
                    recordMapSet(value, expression(set.value));
                    return undefined;
                }
                const read =
                    name === undefined &&
                    (mapCall(value, "get") ?? mapCall(value, "has"));
                if (read) {
                    expression(read.key);
                    return mappedValueOf(value);
                }
                if (name === undefined) {
                    // \`Promise.all([...])\` a realm program keeps: its
                    // elements run in order, once each, and it settles
                    // their tuple.
                    const listed =
                        value.callee.kind === "intrinsic" &&
                        value.callee.name === "Promise.all" &&
                        value.callee.receiver === undefined &&
                        value.arguments.length === 1 &&
                        !value.arguments[0]!.spread
                            ? unview(value.arguments[0]!.value)
                            : undefined;
                    if (listed?.kind === "array") return expression(listed);
                    // \`promise.then(onFulfilled)\` an await settles: the
                    // promise runs in order, and the function literal, called
                    // once with what it settles, once the await's operand
                    // has run (\`reactions\`).
                    const queue = reactions;
                    const reaction =
                        queue &&
                        value.callee.kind === "intrinsic" &&
                        value.callee.name === "Promise.prototype.then" &&
                        value.arguments.length === 1 &&
                        !value.arguments[0]!.spread
                            ? unview(value.arguments[0]!.value)
                            : undefined;
                    const promise =
                        value.callee.kind === "intrinsic"
                            ? value.callee.receiver
                            : undefined;
                    if (queue && reaction?.kind === "closure" && promise) {
                        const settled = expression(promise, true);
                        queue.push(() =>
                            follow(
                                reaction.function,
                                [promise],
                                [settled],
                                value.node,
                            ),
                        );
                        return undefined;
                    }
                    // The entry wrapper a realm program keeps asynchronous,
                    // `main().catch(handler)`: `main` runs in order, its
                    // parameters bound to its arguments, the handler out of
                    // order.
                    const caught =
                        value.callee.kind === "intrinsic" &&
                        value.callee.name === "Promise.prototype.catch"
                            ? value.callee.receiver
                            : undefined;
                    const wrapper = caught ?? value;
                    if (
                        wrapper.kind === "call" &&
                        wrapper.callee.kind === "function" &&
                        wrapper.callee.function === facts.entryWrapper
                    ) {
                        follow(
                            wrapper.callee.function,
                            wrapper.arguments.map((argument) => argument.value),
                            wrapper.arguments.map((argument) =>
                                expression(argument.value),
                            ),
                            wrapper.node,
                        );
                        for (const argument of caught ? value.arguments : [])
                            reachUnordered(argument.value);
                        return undefined;
                    }
                    // A post-process pass's `updateUniforms`, which engine
                    // emission spells.
                    if (
                        value.callee.kind === "method" &&
                        value.callee.name === "updateUniforms" &&
                        pinnedHandleKind(value.callee.receiver.type) === "task"
                    ) {
                        if (
                            expression(value.callee.receiver)?.kind !==
                            "post-process-task"
                        )
                            refuse(
                                value.node,
                                "updateUniforms is a post-process pass method.",
                            );
                        return undefined;
                    }
                    // An asynchronous function running engine operations
                    // goes on after its first await kept; called without
                    // awaiting it, its caller's operations interleave.
                    const called = programCallee(value);
                    const pending =
                        called && engineFunctions.pending.get(called);
                    if (pending && !awaited)
                        refuse(
                            value.node,
                            "An asynchronous function running engine operations, called without awaiting it, is not reached yet.",
                        );
                    // A program function running engine operations, called
                    // here in the order the program runs: followed, its
                    // parameters bound to what its arguments reached, when
                    // this is its one call, or when its body runs an
                    // operation that reaches no other way out of run order
                    // (`needsRunOrder`) and each of its calls is one the
                    // program runs in order (`followedCalls`): one walk per
                    // call path. Walked out of run order with its other call
                    // sites otherwise.
                    if (called && engineFunctions.running.has(called)) {
                        const fn = called;
                        const args = value.arguments.map((argument) => {
                            if (argument.spread)
                                refuse(
                                    argument.value.node,
                                    "A spread argument of a function the engine reach follows.",
                                );
                            return expression(argument.value);
                        });
                        // A function literal called where it is written
                        // (a settled `then` reaction) is called once.
                        const literal =
                            value.callee.kind === "value" &&
                            unview(value.callee.value).kind === "closure";
                        // One returning an engine object it makes (a mesh
                        // helper's) is followed too: each call's object is
                        // one its caller may store on.
                        const makesObject =
                            !fn.async &&
                            !fn.returnType.isUnion() &&
                            engineHandleKind(fn.returnType) !== undefined;
                        if (
                            !literal &&
                            !calledOnce(fn) &&
                            (unorderedFunctions.has(fn) ||
                                (referenced.has(fn) &&
                                    !calledDirectly.has(fn)) ||
                                (!makesObject &&
                                    !needsRunOrder(fn.body, parametersOf(fn))))
                        )
                            return bindAtRunTime(fn, args);
                        followedCalls.add(value);
                        return follow(
                            fn,
                            value.arguments.map((argument) => argument.value),
                            args,
                            value.node,
                        );
                    }
                    // What the call evaluates runs here, in run order: its
                    // receiver and its arguments (a load it is handed); a
                    // function it is handed is walked out of order
                    // (`expression`'s default), and its callee runs no
                    // engine operation the reach follows. A program
                    // function's result is what its one `return` reached
                    // at run time (`runtimeReturn`).
                    if (value.callee.kind === "method")
                        expression(value.callee.receiver);
                    else if (
                        value.callee.kind === "intrinsic" &&
                        value.callee.receiver
                    )
                        expression(value.callee.receiver);
                    else if (value.callee.kind === "value")
                        expression(value.callee.value);
                    for (const argument of value.arguments)
                        expression(argument.value);
                    return called && runtimeReturn(called);
                }
                const args = value.arguments.map((argument) =>
                    expression(argument.value),
                );
                // A material or a mesh made on several paths is one creation
                // site the run constructs at each: through its runtime
                // profile, as out of run order, rather than a scene slot per
                // walk.
                if (severalPaths > 0 && madeAtRunTimeOnPaths(name))
                    return profiledCreationRuns(
                        constructAt(name, value),
                        value,
                    );
                const reached = operation(name, value, args);
                // Walked on several paths (`walkIterations`, a function
                // followed per call), what it made is each path's: a read
                // out of run order knows none.
                atRunTime.set(
                    value,
                    atRunTime.has(value) ? undefined : reached,
                );
                return reached;
            }
            // `void operand` runs its operand in order (`void main()`).
            case "unary":
                if (value.operator !== "void") {
                    reachUnordered(value);
                    return undefined;
                }
                expression(value.operand);
                return undefined;
            // A left operand generation settles decides, as the branch of
            // a conditional does: whether the right one runs, and which
            // is the value. One the run settles walks out of run order.
            case "logical": {
                // A local holding an object the reach knows (a followed
                // call's parameter bound to its argument's) is never null.
                const leftRead = unview(value.left);
                const leftHeld =
                    leftRead.kind === "local" &&
                    !leftRead.local.reassigned &&
                    values.has(leftRead.local);
                const leftOnly =
                    value.operator === "??"
                        ? leftHeld ||
                          settledNullish(value.left, accessorReads) === false
                        : settledTest(value.left, accessorReads) ===
                          (value.operator === "||");
                const rightToo =
                    value.operator === "??"
                        ? settledNullish(value.left, accessorReads) === true
                        : settledTest(value.left, accessorReads) ===
                          (value.operator === "&&");
                if (leftOnly) return expression(value.left, awaited);
                if (rightToo) {
                    expression(value.left);
                    return expression(value.right, awaited);
                }
                reachUnordered(value);
                return undefined;
            }
            // The branch a test generation settles on this path takes (a
            // followed call's argument, `withPathValues`): the other does
            // not run here. A test the run settles walks out of run order.
            case "conditional": {
                const taken = settledTest(value.test, accessorReads);
                if (taken === undefined) {
                    reachUnordered(value);
                    return runtimeValue(value);
                }
                return expression(
                    taken ? value.then : value.otherwise,
                    awaited,
                );
            }
            // An array literal's elements run in order, once each.
            case "array":
                if (value.elements.some((element) => element.spread)) {
                    reachUnordered(value);
                    return undefined;
                }
                return {
                    kind: "tuple",
                    values: value.elements.map((element) => {
                        const reached = expression(element.value);
                        taskTexture(element.value);
                        return reached;
                    }),
                };
            // So do an object literal's fields, in creation order; a
            // texture a task publishes is held there as an engine value
            // (`taskTextures`).
            case "object":
                return filledRecord(
                    value.fields.map((field, index) => {
                        const reached = expression(field);
                        taskTexture(field);
                        return [value.layout.fields[index]!.name, reached];
                    }),
                );
            // An object literal of data members and spreads of records the
            // reach knows: their fields in order, a later one setting a
            // name again; a name a spread may leave unset keeps what came
            // before it where it is the same, and a spread's open names
            // leave its own open (`recordEntries`).
            case "object-members": {
                if (
                    value.members.some(
                        (member) =>
                            member.kind !== "field" && member.kind !== "spread",
                    )
                ) {
                    reachUnordered(value);
                    return undefined;
                }
                const members = value.members.flatMap((member) =>
                    member.kind === "field" || member.kind === "spread"
                        ? [{ member, reached: expression(member.value) }]
                        : [],
                );
                const fields = new Map<string, Reached | undefined>();
                const unset = new Set<string>();
                let open = false;
                for (const { member, reached: spread } of members) {
                    if (member.kind === "field") {
                        const name = value.layout.fields[member.field]?.name;
                        if (name === undefined) return undefined;
                        fields.set(name, spread);
                        unset.delete(name);
                        continue;
                    }
                    if (spread?.kind !== "record") return undefined;
                    const spreadEntries = recordEntries.get(spread.fields);
                    if (spreadEntries?.open) open = true;
                    const spreadUnset = spreadEntries?.unset;
                    for (const [name, reached] of spread.fields) {
                        const maybe = spreadUnset?.has(name) ?? false;
                        if (!maybe || !fields.has(name)) {
                            fields.set(name, reached);
                            if (maybe) unset.add(name);
                            else unset.delete(name);
                        } else if (!sameReached(fields.get(name), reached))
                            fields.set(name, undefined);
                    }
                }
                const record = filledRecord([...fields], open);
                for (const name of unset)
                    recordEntries.get(record.fields)?.unset.add(name);
                return record;
            }
            case "element": {
                if (particleBufferRead(value, expression)) return undefined;
                const owner = expression(value.object);
                const index = generationValue(value.index);
                if (typeof index !== "number") reachUnordered(value.index);
                if (
                    owner?.kind === "particle-systems" &&
                    typeof index === "number"
                )
                    return {
                        kind: "particle-system",
                        set: owner.set,
                        system: index,
                    };
                // One bridge of a live binding: the generated registrar
                // throws for an index it has no mapping for.
                if (owner?.kind === "particle-2d-bridges")
                    return Number.isInteger(index) &&
                        typeof index === "number" &&
                        index >= 0
                        ? {
                              kind: "particle-2d-bridge",
                              request: owner.request,
                              bridge: index,
                          }
                        : refuse(
                              value.index.node,
                              PARTICLE_2D_BRIDGE_REFUSALS.index,
                          );
                // An index past the literal's elements reads what the list
                // grew by after it (a push, a proven fill).
                return owner?.kind === "tuple" &&
                    typeof index === "number" &&
                    index < owner.values.length
                    ? owner.values[index]
                    : (elementOf(owner) ??
                          pushedElementOf(value.object) ??
                          walkFilledElementOf(value.object));
            }
            case "assign": {
                // Each name's store, its value reached once.
                const keyed = keyedStore(value);
                if (keyed) {
                    let runs = false;
                    walker((each) => {
                        const called = programCallee(each);
                        if (
                            engineCallName(each) !== undefined ||
                            (called && engineFunctions.running.has(called))
                        )
                            runs = true;
                    }).expression(value.value);
                    if (runs)
                        refuse(
                            value.node,
                            "A store by a key of several names whose value runs engine operations is not reached yet.",
                        );
                    if (value.target.kind === "element")
                        expression(value.target.index);
                    for (const store of keyed) expression(store);
                    return undefined;
                }
                reachMemberFeature(value);
                assetRootWrite(value, true);
                if (
                    ts.isBinaryExpression(value.node) &&
                    frameGraphTransmissionStore(
                        {
                            unwrap: unwrapExpression,
                            importedName: (node) =>
                                moduleReferences.symbols.importedName(node),
                        },
                        value.node,
                    )
                ) {
                    frameGraphTransmission(value);
                    return undefined;
                }
                // A live pure-2D bridge's origin lane, spelled at run time.
                if (particle2DOriginStore(value, expression)) {
                    expression(value.value);
                    return undefined;
                }
                // `system.buffer.<column>[<index>] = <value>`: a bake step.
                const column =
                    value.target.kind === "element"
                        ? unview(value.target.object)
                        : undefined;
                const columnOwner =
                    column?.kind === "property"
                        ? particleBufferOwner(column.object)
                        : undefined;
                if (
                    value.target.kind === "element" &&
                    column?.kind === "property" &&
                    columnOwner
                ) {
                    if (value.operator !== undefined)
                        return refuse(
                            value.node,
                            "A particle column takes a plain assignment.",
                        );
                    const index = generationValue(value.target.index);
                    const written = generationValue(value.value);
                    const recorded = recordParticleBufferWrite(
                        particleBake,
                        columnOwner,
                        { name: column.name, node: column.node },
                        {
                            index:
                                typeof index === "number" ? index : undefined,
                            node: value.target.index.node,
                        },
                        typeof written === "number" ? written : undefined,
                        value.node,
                    );
                    if (recorded !== "baked") {
                        // A value the run computes, or a column after one:
                        // the run writes it natively, in run order, by the
                        // set and system it names (not the system it reads).
                        expression(value.value);
                        runtimeConsumed.add(value.target.object);
                        storeSpellings.set(value, {
                            kind: "particle-column",
                            set: columnOwner.set,
                            system: columnOwner.system,
                            column: column.name,
                            index: recorded.runtime,
                        });
                        return undefined;
                    }
                    generated.add(value);
                    return undefined;
                }
                // `Math.random = <arrow>`: a frozen bake's seed, which
                // generation runs before the steps after it; any other
                // store of it is emission's to refuse.
                if (
                    sceneManifest.reachedNodeParticles.sets.length > 0 &&
                    value.target.kind === "property" &&
                    value.target.name === "random" &&
                    unview(value.target.object).kind === "global" &&
                    ts.isBinaryExpression(value.node) &&
                    ts.isPropertyAccessExpression(value.node.left) &&
                    isDeterministicRandomRead(randomContext, value.node.left)
                ) {
                    // A native set draws at run time: the override is installed there.
                    if (
                        sceneManifest.reachedNodeParticles.sets.some(
                            (set) => set.native,
                        )
                    ) {
                        randomOverride(value);
                        return undefined;
                    }
                    // `Math.random = original`: the generator a local saved
                    // before the seed, which generation restores; the local
                    // holds nothing at run time.
                    const saved = unview(value.value);
                    const original =
                        saved.kind === "local" && !saved.local.reassigned
                            ? localInitializer(saved.local)?.node
                            : undefined;
                    if (
                        saved.kind === "local" &&
                        original &&
                        ts.isPropertyAccessExpression(original) &&
                        isDeterministicRandomRead(randomContext, original)
                    ) {
                        recordDeterministicRandomRestore(randomContext);
                        generationLocals.add(saved.local);
                        generated.add(value);
                        return undefined;
                    }
                    recordDeterministicRandomArrow(
                        randomContext,
                        value.node,
                        checker,
                    );
                    generated.add(value);
                    return undefined;
                }
                if (
                    value.target.kind === "property" &&
                    value.target.name === "plugins" &&
                    engineHandleKind(value.target.object.type) === "material"
                ) {
                    materialPluginsStore(
                        value,
                        expression(value.target.object),
                    );
                    return undefined;
                }
                const stored = expression(value.value);
                const owner =
                    value.target.kind === "property"
                        ? expression(value.target.object)
                        : undefined;
                // A field the constructor run order follows stores on its
                // instance (`constructorField`).
                const target = value.target;
                const storedOn =
                    target.kind === "property" && value.operator === undefined
                        ? thisOwners.get(unview(target.object))
                        : undefined;
                if (
                    target.kind === "property" &&
                    storedOn &&
                    constructing.at(-1) === storedOn
                )
                    instances.get(storedOn)?.set(target.name, stored);
                if (value.target.kind !== "local")
                    cameraWrite(
                        value.target,
                        value.operator === undefined ? value.value : undefined,
                        value.node,
                    );
                // A glTF group's mask, folded at generation.
                if (
                    value.target.kind === "property" &&
                    value.target.name === "mask" &&
                    stored?.kind === "animation-group-mask"
                ) {
                    reachFeature(ANIMATION_GROUP_MASK_FEATURE, value.node);
                    storeSpellings.set(value, stored);
                }
                // A rect area light's emission, a processed image (or a
                // case split's selection of them, `splitCreationCases`).
                const images = (image: IrExpression): IrExpression[] => {
                    const at = unview(image);
                    return at.kind === "await"
                        ? images(at.value)
                        : at.kind === "conditional"
                          ? [...images(at.then), ...images(at.otherwise)]
                          : [at];
                };
                if (
                    value.target.kind === "property" &&
                    value.target.name === "emissionTexture" &&
                    stored?.kind === "area-light-image" &&
                    images(value.value)
                        .map((image) => unstoredAreaLightImages.delete(image))
                        .includes(true)
                )
                    storeSpellings.set(value, {
                        kind: "area-light-emission",
                    });
                if (
                    owner?.kind === "particle-system" &&
                    value.target.kind === "property"
                ) {
                    // Generation folds it into the bake; the statement goes.
                    particleSystemStore(
                        owner,
                        value.target.name,
                        stored,
                        value,
                    );
                    if (!nativeParticleStores.has(value)) generated.add(value);
                } else if (
                    value.target.kind === "property" &&
                    RECORDED_STORES.includes(value.target.name)
                )
                    recordedStore(value, value.target, owner, stored, true);
                else if (
                    value.target.kind === "property" &&
                    isNodeInputStore(value.target)
                )
                    nodeInputStore(value, true);
                else if (value.target.kind === "property")
                    store(
                        owner,
                        value.target.name,
                        stored,
                        value,
                        value.value,
                        value.operator === undefined,
                    );
                else if (value.target.kind === "local" && stored) {
                    values.set(value.target.local, stored);
                    // A value only generation holds, in a local written
                    // later: generation's alone, as one declared with it
                    // (`generationAssigns`).
                    if (heldByGeneration(stored)) {
                        generationLocals.add(value.target.local);
                        generationAssigns.add(value);
                    }
                } else if (
                    value.target.kind === "element" &&
                    value.operator === undefined
                )
                    recordEntry(value.target, stored);
                return stored;
            }
            // A program class's constructor running engine operations, or
            // a class's whose methods do (their `this` the instance it
            // makes), at its one `new` in run order: followed as a call
            // is, its `this` the one instance (`instances`).
            case "new": {
                const fn = value.class.construct;
                const methodsRun = [
                    ...value.class.methods.values(),
                    ...[...value.class.accessors.values()].flatMap(
                        (accessor) => [accessor.get, accessor.set],
                    ),
                ].some(
                    (method) => method && engineFunctions.running.has(method),
                );
                if (
                    !fn ||
                    !(engineFunctions.running.has(fn) || methodsRun) ||
                    !calledOnce(fn) ||
                    value.arguments.some((argument) => argument.spread)
                ) {
                    reachUnordered(value);
                    return undefined;
                }
                const args = value.arguments.map((argument) =>
                    expression(argument.value),
                );
                if (instances.has(value.class))
                    severalInstances.add(value.class);
                const fields = new Map<string, Reached | undefined>();
                instances.set(value.class, fields);
                followedCalls.add(value);
                constructing.push(value.class);
                try {
                    follow(
                        fn,
                        value.arguments.map((argument) => argument.value),
                        args,
                        value.node,
                    );
                } finally {
                    constructing.pop();
                }
                return severalInstances.has(value.class)
                    ? undefined
                    : { kind: "instance", owner: value.class, fields };
            }
            default:
                reachUnordered(value);
                return undefined;
        }
    };

    /** Whether a loop's body steps a generation bake (`EngineOperation.generation`). */
    const unrollable = (loop: IrStatement & { kind: "loop" }): boolean => {
        let steps = false;
        walker((value) => {
            const name = engineCallName(value);
            if (name !== undefined && engineOperation(name)?.generation)
                steps = true;
        }).block(loop.body);
        return steps;
    };
    let walkedIterations = 0;
    /** How many enclosing walks repeat what is walked now: a counted loop's iterations, a function followed per call. */
    let severalPaths = 0;
    /** Runs `run` as one of several paths (`severalPaths`) when `repeated`. */
    const onPaths = <T>(repeated: boolean, run: () => T): T => {
        if (repeated) severalPaths++;
        try {
            return run();
        } finally {
            if (repeated) severalPaths--;
        }
    };
    /**
     * A factory with a runtime profile (`runtimeProfileConstructionIntrinsics`)
     * of a material, or of a mesh whose data generation absorbs per walk
     * (`createMeshFromData`): one creation the run makes on each path.
     */
    const madeAtRunTimeOnPaths = (name: string): boolean => {
        const made = engineOperation(name);
        return (
            runtimeProfileConstructionIntrinsics.has(name) &&
            (made?.result === "material" ||
                (made?.result === "mesh" &&
                    made.parameters.some(
                        (parameter) => parameter.kind === "absorbed",
                    )))
        );
    };
    /**
     * Whether nothing changes the length of the array a local holds: each
     * read of it an element read or a `length` read no store targets, or a
     * `for...of`'s iterable.
     */
    const lengthKept = (local: IrLocal): boolean => {
        const targets = new Set<object>();
        for (const fn of program.functions)
            walkFunction(fn, (each) => {
                if (
                    each.kind === "assign" ||
                    each.kind === "update" ||
                    each.kind === "delete"
                )
                    targets.add(each.target);
            });
        let reads = 0;
        let kept = 0;
        // The local itself, or one branch of a choice of it.
        const holds = (value: IrExpression): boolean => {
            const read = unview(value);
            return read.kind === "conditional"
                ? holds(read.then) || holds(read.otherwise)
                : read.kind === "local" && read.local === local;
        };
        for (const fn of program.functions)
            walkFunction(
                fn,
                (each) => {
                    if (each.kind === "local" && each.local === local) reads++;
                    if (
                        (each.kind === "element" ||
                            (each.kind === "property" &&
                                each.name === "length")) &&
                        !targets.has(each) &&
                        holds(each.object)
                    )
                        kept++;
                },
                (statement) => {
                    if (
                        statement.kind === "for-of" &&
                        holds(statement.iterable)
                    )
                        kept++;
                },
            );
        return reads === kept;
    };
    /**
     * A counted loop's bound: the number generation knows, or the length
     * of an array literal run order bound unchanged (`boundValue`).
     */
    const loopLimit = (value: IrExpression): number | undefined => {
        const known = generationValue(value);
        if (typeof known === "number") return known;
        const read = unview(value);
        const list =
            read.kind === "property" && read.name === "length"
                ? boundValue(read.object)
                : undefined;
        if (list?.kind === "tuple") return list.values.length;
        // An array literal a local never reassigned holds, every read of
        // which keeps its length (`lengthKept`): its length.
        const holder =
            read.kind === "property" && read.name === "length"
                ? unview(read.object)
                : undefined;
        const literal =
            holder?.kind === "local" &&
            !holder.local.reassigned &&
            lengthKept(holder.local)
                ? localInitializer(holder.local)
                : undefined;
        const array = literal && unview(literal);
        return array?.kind === "array" &&
            !array.elements.some((element) => element.spread)
            ? array.elements.length
            : undefined;
    };
    /**
     * A counted loop's shape (`staticIndexLoopShape`) where generation
     * knows its count: a literal start up by one to a bound generation
     * knows, the counter written nowhere else.
     */
    const countedLoop = (
        loop: IrStatement & { kind: "loop" },
    ): CountedLoop | undefined => {
        const test = loop.test && unview(loop.test);
        const statement_ = loop.test?.node.parent;
        const shape =
            !loop.testAfter && statement_ && ts.isForStatement(statement_)
                ? staticIndexLoopShape(moduleReferences.symbols, statement_)
                : undefined;
        const counter = test?.kind === "binary" ? unview(test.left) : undefined;
        const limit =
            test?.kind === "binary" ? loopLimit(test.right) : undefined;
        const iterations =
            shape && limit !== undefined
                ? staticIndexLoopIterations(shape, limit)
                : undefined;
        const symbol =
            shape && moduleReferences.symbols.valueSymbol(shape.indexBinding);
        return shape &&
            statement_ &&
            ts.isForStatement(statement_) &&
            counter?.kind === "local" &&
            iterations !== undefined &&
            symbol &&
            !counterWrite(checker, symbol, statement_.statement)
            ? { counter: counter.local, start: shape.start, iterations }
            : undefined;
    };
    /**
     * A counted loop walked once per iteration, in run order, its counter
     * at the iteration's value, within the compilation's budget
     * (`MAX_STATIC_ITERATIONS`).
     */
    const walkIterations = (
        loop: IrStatement & { kind: "loop" },
        counted: CountedLoop,
    ): void => {
        walkPaths(
            loop.test?.node ?? sourceFile,
            loop.body,
            Array.from({ length: counted.iterations }, (_, index) => ({
                known: new Map([[counted.counter, counted.start + index]]),
            })),
        );
    };
    /**
     * A loop body walked once per iteration, in run order, within the
     * compilation's budget (`MAX_STATIC_ITERATIONS`): each path with the
     * locals its iteration holds at the values generation knows (`known`,
     * `withPathValues`) and the one bound to what the reach knows of its
     * element (`bound`).
     */
    const walkPaths = (
        site: ts.Node,
        loopBody: IrBlock,
        paths: readonly {
            readonly known: ReadonlyMap<IrLocal, GenerationValue>;
            readonly bound?: readonly [IrLocal, Reached | undefined];
        }[],
    ): void => {
        walkedIterations += paths.length;
        if (walkedIterations > MAX_STATIC_ITERATIONS)
            refuse(
                site,
                `The engine reach walks ${MAX_STATIC_ITERATIONS} static loop iterations at most.`,
            );
        onPaths(paths.length > 1, () => {
            for (const path of paths) {
                if (path.bound) {
                    const [local, element] = path.bound;
                    if (element) values.set(local, element);
                    else values.delete(local);
                }
                const walk = () =>
                    withPathValues(path.known, () => {
                        for (const inner of loopBody.statements)
                            statement(inner);
                    });
                if (paths.length > 1) inWalk(walk);
                else walk();
            }
        });
    };
    /**
     * A counted loop of generation steps, walked once per iteration
     * (`countedLoop`, `walkIterations`). Every statement of its body is
     * generation's, so the loop goes with them.
     */
    const unroll = (loop: IrStatement & { kind: "loop" }): void => {
        const site = loop.test?.node ?? sourceFile;
        const counted = countedLoop(loop);
        if (!counted)
            return refuse(
                site,
                "A loop of generation steps unrolls from a literal start up by one to a bound generation knows, its counter written nowhere else.",
            );
        walkIterations(loop, counted);
        if (
            !loop.body.statements.every(
                (inner) =>
                    inner.kind === "expression" && generated.has(inner.value),
            )
        )
            refuse(
                site,
                "A loop mixing generation steps and run-time code is not reached yet.",
            );
        unrolled.add(loop);
    };
    /**
     * Whether a loop's body runs an engine operation that reaches no other
     * way out of run order (`needsRunOrder`), no jump leaving an iteration
     * early: the reach walks it once per iteration, the loop kept, each
     * spelling the walk prepares the same on every iteration
     * (`PathSpellings`).
     */
    const iterable = (body: IrBlock): boolean =>
        needsRunOrder(body) && !leavesEarly(body);
    /** Whether a jump (`break`, `continue`, `return`) may leave a loop body's iteration early. */
    const leavesEarly = (body: IrBlock): boolean => {
        let jumps = false;
        walker(
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "break" ||
                    statement.kind === "continue" ||
                    statement.kind === "return"
                )
                    jumps = true;
            },
        ).block(body);
        return jumps;
    };
    /**
     * A counted loop (`countedLoop`) the reach walks once per iteration:
     * one whose body needs run order (`iterable`), or gives a mesh a
     * material its counter chooses (`choosesMaterialBy`, the entry
     * compiler's per-iteration specialization), left by no jump; whether
     * it was. Any other loop is walked out of run order.
     */
    const iterate = (loop: IrStatement & { kind: "loop" }): boolean => {
        const counted = countedLoop(loop);
        if (
            !counted ||
            !(
                iterable(loop.body) ||
                (!leavesEarly(loop.body) &&
                    choosesMaterialBy(counted.counter, loop.body))
            )
        )
            return false;
        walkIterations(loop, counted);
        return true;
    };
    /**
     * A `for...of` left by no jump, walked once per element in run order,
     * the loop kept (`walkPaths`): one whose body gives a mesh a material
     * its element chooses (`choosesMaterialBy`), over values generation
     * knows (`knownElements`, the entry compiler's per-element
     * specialization), the loop's local at each; one whose body runs an
     * engine operation that reaches no other way out of run order
     * (`needsRunOrder`) or chooses a mesh's material over values
     * generation does not know, its iterable run once, in order, over a tuple the
     * reach knows unchanged (an array literal a local or a field holds,
     * `unchangedLocal`, `unchangedField`; what `Promise.all` settles), the
     * local bound to each element, or over values generation knows, the
     * local at each (at both where it knows both), its body out of run
     * order over anything else. Whether it was; any other is walked out of
     * run order.
     */
    const iterateEach = (loop: IrStatement & { kind: "for-of" }): boolean => {
        if (loop.await || loop.local.reassigned || leavesEarly(loop.body))
            return false;
        const elements = knownElements(loop);
        // What generation knows of each element, the loop's local at it.
        const known = (index: number) =>
            new Map(
                elements && elements.length > index
                    ? [[loop.local, elements[index]!] as const]
                    : [],
            );
        const chooses = choosesMaterialBy(loop.local, loop.body);
        if (elements && chooses) {
            // Each element as the reach knows it too, where it knows the list.
            const list = expression(loop.iterable);
            const reached =
                list?.kind === "tuple" && list.values.length === elements.length
                    ? list.values
                    : undefined;
            walkPaths(
                loop.iterable.node,
                loop.body,
                elements.map((_, index) => ({
                    known: known(index),
                    ...(reached
                        ? { bound: [loop.local, reached[index]] as const }
                        : {}),
                })),
            );
            return true;
        }
        if (!chooses && !needsRunOrder(loop.body)) return false;
        const list = expression(loop.iterable);
        if (list?.kind === "tuple") {
            walkPaths(
                loop.iterable.node,
                loop.body,
                list.values.map((element, index) => ({
                    known:
                        elements?.length === list.values.length
                            ? known(index)
                            : new Map(),
                    bound: [loop.local, element] as const,
                })),
            );
            return true;
        }
        if (elements) {
            walkPaths(
                loop.iterable.node,
                loop.body,
                elements.map((_, index) => ({ known: known(index) })),
            );
            return true;
        }
        inPlace(loop.body, () => reachUnordered(loop.body));
        return true;
    };
    /**
     * Whether a loop body stores a mesh's material whose value, or sets a
     * map (`mappedValueOf`) at a key that, reads the loop's own local (a
     * `for...of`'s element, a counted loop's counter), or a local the
     * current path holds at a value, through the initializers of the
     * locals it reads.
     */
    const choosesMaterialBy = (own: IrLocal, body: IrBlock): boolean => {
        const chosen = (local: IrLocal): boolean =>
            local === own || holdsPathValue(local);
        const reads = (value: IrExpression, seen: Set<IrLocal>): boolean => {
            let found = false;
            walker((each) => {
                if (found || each.kind !== "local") return;
                if (chosen(each.local)) found = true;
                else if (!seen.has(each.local)) {
                    seen.add(each.local);
                    const initializer = localInitializer(each.local);
                    if (initializer && reads(initializer, seen)) found = true;
                }
            }).expression(value);
            return found;
        };
        let chooses = false;
        walker((value) => {
            const key = mapCall(value, "set")?.key;
            if (
                (value.kind === "assign" &&
                    value.target.kind === "property" &&
                    value.target.name === "material" &&
                    pinnedHandleKind(value.target.object.type) === "mesh" &&
                    reads(value.value, new Set())) ||
                (key && reads(key, new Set()))
            )
                chooses = true;
        }).block(body);
        return chooses;
    };
    /** The values a `for...of` takes where generation knows them (`knownLoopElements`). */
    const knownElements = (loop: IrStatement & { kind: "for-of" }) =>
        knownLoopElements(loop, storedThrough());
    let materialArrays: boolean | undefined;
    /**
     * Whether a material field takes an array the program may still hold:
     * a store of an array-like value, or `setPbrEmissive`'s colour, that
     * is not a fresh array literal. The pin keeps the array, so a write to
     * it shows at `markMaterialUboDirty`.
     */
    const materialArraysMayChange = (): boolean =>
        (materialArrays ??= program.functions.some((fn) => {
            let held = false;
            walkFunction(fn, (expression) => {
                const value =
                    expression.kind === "assign" &&
                    expression.target.kind === "property" &&
                    pinnedHandleKind(expression.target.object.type) ===
                        "material" &&
                    checker.isArrayLikeType(expression.value.type)
                        ? expression.value
                        : engineCallName(expression) === "setPbrEmissive"
                          ? argument(expression, 1)
                          : undefined;
                if (value && unview(value).kind !== "array") held = true;
            });
            return held;
        }));
    /**
     * The stores a `markMaterialUboDirty` of `material` makes again before
     * it: the pin keeps each array a store of the material holds, which a
     * mark re-reads. Each is the store's array read where the mark runs: a
     * local the mark's function sees that nothing reassigns, or a field of
     * `this`, in a method of the class whose method stored it, that no
     * other store replaces.
     */
    const materialArrayRestores = (
        mark: IrExpression,
        material: Reached | undefined,
    ): IrExpression[] => {
        const fail = (message: string): never => refuse(mark.node, message);
        const markArgument = argument(mark, 0);
        if (material?.kind !== "material" || !markArgument)
            return fail(
                "markMaterialUboDirty of a material the engine reach does not know, where a material field holds an array the program may change, is not reached yet.",
            );
        const enclosing = (value: IrExpression): IrFunction | undefined =>
            program.functions.find((fn) => {
                let found = false;
                walkFunction(fn, (each) => {
                    if (each === value) found = true;
                });
                return found;
            });
        const markOwner = enclosing(mark)?.owner;
        const restores: IrExpression[] = [];
        for (const fn of program.functions)
            walkFunction(fn, (store) => {
                if (
                    engineCallName(store) === "setPbrEmissive" &&
                    unview(argument(store, 1) ?? store).kind !== "array"
                )
                    fail(
                        "markMaterialUboDirty where setPbrEmissive's colour is an array the program may change is not reached yet.",
                    );
                if (
                    store.kind !== "assign" ||
                    store.target.kind !== "property" ||
                    pinnedHandleKind(store.target.object.type) !== "material" ||
                    !checker.isArrayLikeType(store.value.type) ||
                    unview(store.value).kind === "array"
                )
                    return;
                const target = boundValue(store.target.object);
                if (target?.kind !== "material")
                    fail(
                        "markMaterialUboDirty where an array the program may change is stored on a material the engine reach does not know is not reached yet.",
                    );
                if (
                    target?.kind !== "material" ||
                    target.value !== material.value
                )
                    return;
                const held = unview(store.value);
                // A local the mark's function sees, which nothing reassigns.
                const markFn = enclosing(mark);
                const storeFn = enclosing(store);
                if (
                    held.kind === "local" &&
                    !held.local.reassigned &&
                    markFn &&
                    (markFn === storeFn || markFn.captures.includes(held.local))
                ) {
                    restores.push({
                        ...store,
                        target: {
                            ...store.target,
                            object: { ...markArgument },
                        },
                        value: { ...held },
                    });
                    return;
                }
                const field =
                    held.kind === "property" &&
                    unview(held.object).kind === "this"
                        ? checker
                              .getNonNullableType(held.object.type)
                              .getProperty(held.name)
                        : undefined;
                let stores = 0;
                for (const each of program.functions)
                    walkFunction(each, (other) => {
                        if (
                            field &&
                            (other.kind === "assign" ||
                                other.kind === "update") &&
                            other.target.kind === "property" &&
                            checker
                                .getNonNullableType(other.target.object.type)
                                .getProperty(other.target.name) === field &&
                            // A declared field's first, undefined value.
                            !(
                                other.kind === "assign" &&
                                unview(other.value).kind === "constant" &&
                                generationValue(other.value) === undefined
                            )
                        )
                            stores += 1;
                    });
                if (
                    held.kind !== "property" ||
                    !field ||
                    stores !== 1 ||
                    !markOwner ||
                    storeFn?.owner !== markOwner
                )
                    fail(
                        "markMaterialUboDirty where a material holds an array other than a local its mark sees or a field of the mark's own `this` its class stores once is not reached yet.",
                    );
                if (held.kind !== "property") return;
                restores.push({
                    ...store,
                    target: { ...store.target, object: { ...markArgument } },
                    value: {
                        ...held,
                        object: { ...unview(held.object) },
                    },
                });
            });
        return restores;
    };
    let stored: Set<IrLocal> | undefined;
    /** The locals a store of the program reaches through (`localsStoredThrough`). */
    const storedThrough = (): ReadonlySet<IrLocal> =>
        (stored ??= localsStoredThrough(
            program.functions.map((fn) => fn.body),
        ));
    /** What `recordDeterministicRandomArrow` reads of the program. */
    const randomContext = {
        libraryGlobal: (expression: ts.Expression) =>
            libraryGlobal(checker, expression),
        get sceneManifest() {
            return sceneManifest;
        },
        fail: (node: ts.Node, message: string): never => refuse(node, message),
    };
    /**
     * Erases what generation consumed (`generated`): its statements, the
     * loops unrolled for it and the locals holding what it made; a call
     * whose spelling the reach prepared reads such a local as a constant
     * standing for it, and any other read refuses. The seed a bake ran
     * leaves no run-time Math.random read behind.
     */
    const eraseGenerated = (): void => {
        // A pure-2D binding reports its state only through the canvas
        // dataset (`node-particle-2d-binding`): a local read off one
        // (`binding.bridges[0]`) is generation's, and a dataset write
        // reading either erases with the instrumentation around it.
        const bindingReads = new Set<IrLocal>();
        for (const fn of program.functions)
            for (const local of fn.locals)
                if (bound(local)?.kind === "particle-2d-binding")
                    bindingReads.add(local);
        const readsBinding = (value: IrExpression): boolean => {
            let reads = false;
            walker((each) => {
                if (each.kind === "local" && bindingReads.has(each.local))
                    reads = true;
            }).expression(value);
            return reads;
        };
        for (let grew = bindingReads.size > 0; grew;) {
            grew = false;
            for (const fn of program.functions)
                for (const local of fn.locals) {
                    const initializer = localInitializer(local);
                    if (
                        bindingReads.has(local) ||
                        local.reassigned ||
                        !initializer ||
                        !readsBinding(initializer)
                    )
                        continue;
                    bindingReads.add(local);
                    generationLocals.add(local);
                    grew = true;
                }
        }
        const bindingReport = (value: IrExpression): boolean =>
            value.kind === "assign" &&
            value.target.kind === "property" &&
            libraryName(value.target.object.type) === "DOMStringMap" &&
            readsBinding(value.value);
        /**
         * What stays of a value a local only generation holds is given (its
         * declaration's initializer, a later write's value): the operation
         * the run still performs (a native set's build), as a statement.
         */
        const performed = (value: IrExpression): IrStatement | null => {
            const operation = value.kind === "await" ? value.value : value;
            return operation.kind === "call" &&
                preparedCalls.has(operation) &&
                !generated.has(operation)
                ? { kind: "expression", value }
                : null;
        };
        const consumed = (value: IrExpression): boolean => {
            const read = unview(value);
            return read.kind === "local" && generationLocals.has(read.local);
        };
        const standIn = (call: IrExpression): IrExpression | undefined => {
            const prepared =
                call.kind === "call" ? preparedCalls.get(call) : undefined;
            if (call.kind !== "call" || !prepared) return undefined;
            if (!call.arguments.some((each) => consumed(each.value)))
                return undefined;
            const rebuilt: IrExpression = {
                ...call,
                arguments: call.arguments.map((each) =>
                    consumed(each.value)
                        ? {
                              ...each,
                              value: {
                                  node: each.value.node,
                                  type: checker.getNumberType(),
                                  kind: "constant",
                                  value: 0,
                              },
                          }
                        : each,
                ),
            };
            preparedCalls.set(rebuilt, prepared);
            return rebuilt;
        };
        for (const fn of program.functions)
            rewriteBlocks(fn.body, (each) => {
                if (each.kind === "expression") {
                    if (generated.has(each.value) || bindingReport(each.value))
                        return null;
                    // A mark stores the arrays its material holds again
                    // first (`materialArrayRestores`).
                    const restores = uboRestores.get(each.value);
                    if (restores && restores.length > 0) {
                        restoredMarks.add(each.value);
                        return [
                            ...restores.map((value): IrStatement => ({
                                kind: "expression",
                                value,
                            })),
                            each,
                        ];
                    }
                    if (
                        each.value.kind === "assign" &&
                        generationAssigns.has(each.value)
                    )
                        return performed(each.value.value);
                    const transmission = transmissionStores.get(each.value);
                    return transmission
                        ? { kind: "expression", value: transmission }
                        : undefined;
                }
                if (each.kind === "loop" && unrolled.has(each)) return null;
                if (each.kind === "if" && reachSettledTests.has(each)) {
                    const branch = reachSettledTests.get(each)
                        ? each.then
                        : each.otherwise;
                    return branch ? { kind: "block", body: branch } : null;
                }
                if (each.kind === "declare") {
                    // A local only generation reads, its initializer an
                    // operation the run performs still (a native set's
                    // build): the operation stays, as a statement.
                    if (generationLocals.has(each.local))
                        return each.initializer
                            ? performed(each.initializer)
                            : null;
                }
                return undefined;
            });
        // A prepared call reading a consumed local, wherever it stands (a
        // statement, an initializer, an assignment's value, a case split's
        // arm), takes its stand-in.
        for (const fn of program.functions) rewriteFunction(fn, standIn);
        // A mark other than a statement stores the arrays its material
        // holds again nowhere.
        for (const [mark, restores] of uboRestores)
            if (restores.length > 0 && !restoredMarks.has(mark))
                refuse(
                    mark.node,
                    "markMaterialUboDirty other than a statement, where its material holds an array the program may change, is not reached yet.",
                );
        // A closure captures an erased local no more.
        for (const fn of program.functions) {
            const kept = fn.captures.filter(
                (local) => !generationLocals.has(local),
            );
            fn.captures.splice(0, fn.captures.length, ...kept);
        }
        // A consumed option is read at generation only, as is what a
        // native set's run-time store reads so (`runtimeConsumed`).
        const inConsumedOptions = new Set<IrExpression>();
        for (const option of consumedOptions)
            walker((each) => {
                inConsumedOptions.add(each);
            }).expression(option);
        for (const consumedRead of runtimeConsumed)
            walker((each) => {
                inConsumedOptions.add(each);
            }).expression(consumedRead);
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (consumed(value) && !inConsumedOptions.has(value))
                    refuse(
                        value.node,
                        "A value generation consumed is read at run time.",
                    );
                if (
                    value.kind === "assign" &&
                    value.target.kind === "local" &&
                    generationLocals.has(value.target.local) &&
                    !generationAssigns.has(value)
                )
                    refuse(
                        value.node,
                        "A local only generation holds is written at run time.",
                    );
                // An object literal cast to an engine object (a Texture2D of
                // GPU parts) is no engine object the run could unbox.
                if (
                    value.kind === "view" &&
                    engineHandleKind(value.type) !== undefined &&
                    (unview(value).kind === "object" ||
                        unview(value).kind === "object-members") &&
                    !(
                        engineHandleKind(value.type) === "texture" &&
                        texture2DParts(objectFields(value) ?? new Map())
                    )
                )
                    refuse(
                        value.node,
                        `An object literal cast to a ${engineHandleKind(value.type)} is not reached yet: the IR does not build an engine object from its parts.`,
                    );
            });
        if (
            !sceneManifest.reachedNodeParticles.steps.some(
                (step) => step.op === "random",
            )
        )
            return;
        const absorbed = absorbedFunctions(program, [
            ...prepared.keys(),
            ...consumedOptions,
        ]);
        for (const fn of program.functions)
            if (!absorbed.has(fn))
                walkFunction(fn, (value) => {
                    if (
                        value.kind === "call" &&
                        value.callee.kind === "intrinsic" &&
                        value.callee.name === "Math.random"
                    )
                        refuse(
                            value.node,
                            "A Math.random read at run time, after a node-particle bake's seed replaced it at generation, is not reached.",
                        );
                });
    };
    /**
     * The fields of each record the reach made (`filledRecord`), which a
     * store at a key generation knows sets in run order (`recordEntry`),
     * the names a store in a `try` may have left unset, and whether a
     * store at a key generation does not know left its names open.
     */
    const recordEntries = new WeakMap<
        ReadonlyMap<string, Reached | undefined>,
        {
            readonly fields: Map<string, Reached | undefined>;
            readonly unset: Set<string>;
            open: boolean;
        }
    >();
    const filledRecord = (
        entries: readonly (readonly [string, Reached | undefined])[],
        open = false,
    ): Reached & { kind: "record" } => {
        const fields = new Map(entries);
        recordEntries.set(fields, { fields, unset: new Set(), open });
        return { kind: "record", fields };
    };
    /** Whether two reached values are the same engine value (a texture of one storage). */
    const sameReached = (
        left: Reached | undefined,
        right: Reached | undefined,
    ): boolean =>
        left === right ||
        (left?.kind === "texture" &&
            right?.kind === "texture" &&
            left.storage === right.storage);
    /** How many `try` blocks with a handler run order is in. */
    let handledTries = 0;
    /**
     * `record[key] = value` in run order, on a record a local never
     * reassigned holds, at a key generation knows: the record has the key
     * from there, unless the store is in a `try` with a handler, where a
     * throw may leave it unset. At any other key, its names are open.
     */
    const recordEntry = (
        target: IrPlace & { kind: "element" },
        stored: Reached | undefined,
    ): void => {
        const object = unview(target.object);
        const owner =
            object.kind === "local" && !object.local.reassigned
                ? values.get(object.local)
                : undefined;
        const entries =
            owner?.kind === "record"
                ? recordEntries.get(owner.fields)
                : undefined;
        if (!entries) return;
        const key = generationValue(target.index);
        if (typeof key !== "string") {
            entries.open = true;
            return;
        }
        if (handledTries > 0 && !entries.fields.has(key))
            entries.unset.add(key);
        else if (handledTries === 0) entries.unset.delete(key);
        entries.fields.set(
            key,
            handledTries > 0 &&
                entries.fields.has(key) &&
                !sameReached(entries.fields.get(key), stored)
                ? undefined
                : stored,
        );
    };
    /**
     * A local's truthiness the reach settles: one bound to a node-particle
     * set, its systems or one of them, which a build made, or to a record
     * an object literal made; one holding a CSG solid on this path, which
     * only generation writes (`generationLocals`) (`settledTest`).
     */
    const madeTruthiness: KnownTruthiness = (local) => {
        const solid = values.get(local)?.kind;
        if (solid === "csg-solid" || solid === "csg2-solid") return true;
        const reached = local.reassigned ? undefined : values.get(local);
        return reached?.kind === "particle-set" ||
            reached?.kind === "particle-systems" ||
            reached?.kind === "particle-system" ||
            reached?.kind === "record"
            ? true
            : undefined;
    };
    /** The `if` statements a test only the reach settles decides (`madeTruthiness`), by the branch taken. */
    const reachSettledTests = new Map<IrStatement, boolean>();
    /** Each set's registration calls the reach recorded (`recordParticleRegistration`). */
    const particleRegistrations = new Map<number, IrExpression[]>();
    /** Whether two expressions run in the two arms of one `if`, never both. */
    const exclusiveArms = (a: IrExpression, b: IrExpression): boolean => {
        const contains = (block: IrBlock | undefined, target: IrExpression) => {
            let found = false;
            if (block)
                walker((value) => {
                    if (value === target) found = true;
                }).block(block);
            return found;
        };
        let exclusive = false;
        for (const fn of program.functions)
            walkFunction(
                fn,
                () => undefined,
                (statement) => {
                    if (
                        statement.kind === "if" &&
                        ((contains(statement.then, a) &&
                            contains(statement.otherwise, b)) ||
                            (contains(statement.then, b) &&
                                contains(statement.otherwise, a)))
                    )
                        exclusive = true;
                },
            );
        return exclusive;
    };
    /** The frozen system a `<system>.buffer` read, or a local holding one, names. */
    const particleBufferOwner = (
        buffer: IrExpression,
    ): { set: number; system: number } | undefined => {
        const reached = boundValue(buffer);
        return reached?.kind === "particle-buffer"
            ? { set: reached.set, system: reached.system }
            : undefined;
    };
    /**
     * `if (system.buffer.alive <op> <n>) throw new Error(...)`: the bake's
     * live-count check (`recordParticleAliveGuard`); the statement runs
     * nothing at run time.
     */
    const particleAliveGuard = (
        each: IrStatement & { kind: "if" },
    ): boolean => {
        const test = unview(each.test);
        const alive = test.kind === "binary" ? unview(test.left) : undefined;
        const owner =
            alive?.kind === "property" && alive.name === "alive"
                ? particleBufferOwner(alive.object)
                : undefined;
        if (
            test.kind !== "binary" ||
            !owner ||
            !particleAliveGuardApplies(particleBake, owner)
        )
            return false;
        if (test.operator !== "===" && test.operator !== "!==")
            return refuse(each.test.node, PARTICLE_ALIVE_GUARD.operator);
        const value = generationValue(test.right);
        if (typeof value !== "number")
            return refuse(test.right.node, PARTICLE_ALIVE_GUARD.value);
        const [only, ...rest] = each.then.statements;
        const thrown = only?.kind === "throw" ? unview(only.value) : undefined;
        if (
            rest.length > 0 ||
            thrown?.kind !== "new-intrinsic" ||
            thrown.name !== "Error"
        )
            return refuse(each.test.node, PARTICLE_ALIVE_GUARD.throws);
        if (each.otherwise)
            return refuse(each.test.node, PARTICLE_ALIVE_GUARD.otherwise);
        recordParticleAliveGuard(particleBake, owner, test.operator, value);
        return true;
    };
    /**
     * The case a `switch` runs from where the current path settles it: its
     * discriminant and every case test generation knows (`withPathValues`),
     * and the only jumps in its cases an unlabeled `break` among a case's
     * own statements; the first case strictly equal, else `default`.
     * Undefined otherwise.
     */
    const settledCase = (
        each: IrStatement & { kind: "switch" },
    ): number | undefined => {
        const known = generationValue(each.discriminant);
        if (known === UNKNOWN_AT_GENERATION) return undefined;
        let jumps = 0;
        let trailing = 0;
        for (const { body } of each.cases) {
            walker(
                () => undefined,
                (statement) => {
                    if (
                        statement.kind === "break" ||
                        statement.kind === "continue"
                    )
                        jumps++;
                },
            ).block(body);
            trailing += body.statements.filter(
                (inner) => inner.kind === "break" && !inner.label,
            ).length;
        }
        if (jumps !== trailing) return undefined;
        let fallback: number | undefined;
        for (const [index, { test }] of each.cases.entries()) {
            if (!test) {
                fallback = index;
                continue;
            }
            const value = generationValue(test);
            if (value === UNKNOWN_AT_GENERATION) return undefined;
            if (value === known) return index;
        }
        return fallback;
    };
    /** A statement in run order; a `return`'s value is what it returns. */
    const statement = (
        each: IrStatement,
    ): { returned: Reached | undefined } | undefined => {
        if (each.kind === "if" && particleAliveGuard(each)) {
            reachSettledTests.set(each, false);
            return undefined;
        }
        const taken =
            each.kind === "if"
                ? settledTest(each.test, accessorReads, madeTruthiness)
                : undefined;
        // A test only what the reach made settles: the run never takes the
        // other branch, which emission drops (`eraseGenerated`).
        if (
            each.kind === "if" &&
            taken !== undefined &&
            settledTest(each.test, accessorReads) === undefined
        )
            reachSettledTests.set(each, taken);
        if (each.kind === "expression") expression(each.value);
        else if (each.kind === "declare") {
            const reached = each.initializer && expression(each.initializer);
            if (reached) values.set(each.local, reached);
            if (
                (each.initializer &&
                    (isDecodedDocument(each.initializer) ||
                        isDocumentPart(each.initializer))) ||
                heldByGeneration(reached)
            )
                generationLocals.add(each.local);
        } else if (each.kind === "block")
            // A block runs its statements once, in order.
            for (const inner of each.body.statements) {
                const result = statement(inner);
                if (result) return result;
            }
        else if (each.kind === "loop" && unrollable(each)) unroll(each);
        else if (each.kind === "return")
            return { returned: each.value && expression(each.value) };
        // A `try` runs its block in order, then its finalizer, a `return`
        // of the block included; its handler runs only when something
        // throws, which run order does not walk: out of run order, where
        // it stands.
        else if (each.kind === "try") {
            let result: { returned: Reached | undefined } | undefined;
            if (each.handler) handledTries++;
            try {
                for (const inner of each.body.statements) {
                    result = statement(inner);
                    if (result) break;
                }
            } finally {
                if (each.handler) handledTries--;
            }
            const handler = each.handler;
            if (handler) inPlace(handler, () => reachUnordered(handler));
            for (const inner of each.finalizer?.statements ?? []) {
                const finished = statement(inner);
                if (finished) return finished;
            }
            return result;
        } else if (each.kind === "switch" && settledCase(each) !== undefined) {
            // A switch the current path settles: the matched case's
            // statements and the ones it falls through to run in order, as
            // a block, to its `break`.
            for (const block of each.cases
                .slice(settledCase(each))
                .map((each) => each.body))
                for (const inner of block.statements) {
                    if (inner.kind === "break") return undefined;
                    const result = statement(inner);
                    if (result) return result;
                }
        } else if (each.kind === "if" && taken !== undefined) {
            // A test the current path settles (a followed call's argument,
            // a loop's element, `withPathValues`): its branch runs in order,
            // as a block; the other does not run on this path.
            const branch = taken ? each.then : each.otherwise;
            for (const inner of branch?.statements ?? []) {
                const result = statement(inner);
                if (result) return result;
            }
        } else if (each.kind === "if" && workerDispatch) {
            // A worker's message listener dispatching on the message, which
            // only the run knows: each branch handles the messages it
            // tests for, in order, one message at a time.
            for (const branch of [each.then, each.otherwise])
                for (const inner of branch?.statements ?? []) {
                    const result = statement(inner);
                    if (result) break;
                }
        } else if (
            !(each.kind === "loop" && iterate(each)) &&
            !(each.kind === "for-of" && iterateEach(each))
        ) {
            // A loop run order reaches here runs here, once on this one path.
            if (each.kind === "for-of" && severalPaths === 0)
                definiteLoops.add(each.local);
            inPlace({ statements: [each] }, () =>
                reachUnordered({ statements: [each] }),
            );
        }
        return undefined;
    };
    /** A function's body in run order; what its last statement, a `return`, returns. */
    const body = (fn: IrFunction): Reached | undefined => {
        const statements = fn.body.statements;
        for (const [index, each] of statements.entries()) {
            const result = refusalUnit(
                statementUnit(each),
                () => statement(each),
                () => undefined,
            );
            if (!result) continue;
            if (index !== statements.length - 1)
                reachUnordered({ statements: statements.slice(index + 1) });
            return result.returned;
        }
        return undefined;
    };
    const followed = new Set<IrFunction>();
    const following = new Set<IrFunction>();
    /** The worker module's message listener the reach follows, if any. */
    let workerListener: IrFunction | undefined;
    /** Whether the reach walks that listener's own body (`statement`'s dispatch). */
    let workerDispatch = false;
    /** The calls of program functions the reach followed in run order. */
    const followedCalls = new Set<IrExpression>();
    /**
     * A function called once in run order, walked at its call: each
     * parameter bound to what its argument reached (`passed`, `args`). A
     * defaulted one whose argument is absent, or undefined at generation,
     * binds what its initializer reaches, walked there as JavaScript runs
     * it; where generation does not know whether the argument is undefined
     * (no engine object reached, which never is), the initializer runs at
     * a time it does not know. A rest parameter's list is the run's: its
     * arguments were reached at the call. A parameter the body never
     * reassigns, whose argument is a primitive generation knows, has that
     * value on this path (`withPathValues`).
     */
    const follow = (
        fn: IrFunction,
        passed: readonly IrExpression[],
        args: readonly (Reached | undefined)[],
        site: ts.Node,
    ): Reached | undefined => {
        if (following.has(fn))
            return refuse(
                site,
                "A recursive function running engine operations is not reached yet.",
            );
        const onPath = new Map<IrLocal, GenerationValue>();
        const literals = new Map<IrLocal, IrExpression>();
        for (const [index, parameter] of fn.parameters.entries()) {
            const argument = passed[index];
            let reached = parameter.rest ? undefined : args[index];
            const known = argument && generationValue(argument);
            if (parameter.initializer && !reached) {
                if (known === undefined)
                    reached = expression(parameter.initializer);
                else if (known === UNKNOWN_AT_GENERATION)
                    reachUnordered(parameter.initializer);
            }
            if (reached) values.set(parameter.local, reached);
            else values.delete(parameter.local);
            // A defaulted parameter whose argument is absent or undefined
            // holds its initializer on this path; an absent argument's
            // other parameter is undefined.
            const initializer =
                parameter.initializer &&
                !parameter.local.reassigned &&
                (argument === undefined || known === undefined)
                    ? parameter.initializer
                    : undefined;
            const initial = initializer && generationValue(initializer);
            if (initializer)
                if (
                    initial !== UNKNOWN_AT_GENERATION &&
                    (initial === null || typeof initial !== "object")
                )
                    onPath.set(parameter.local, initial);
                else literals.set(parameter.local, initializer);
            else if (
                !parameter.rest &&
                !parameter.initializer &&
                !parameter.local.reassigned &&
                known !== UNKNOWN_AT_GENERATION &&
                (known === null || typeof known !== "object")
            )
                onPath.set(parameter.local, known);
            // Any other argument is the literal generation reads the
            // parameter at where no read changes it (`literalOf`).
            else if (argument && !parameter.rest)
                literals.set(parameter.local, argument);
        }
        following.add(fn);
        followed.add(fn);
        const outer = workerDispatch;
        workerDispatch = fn === workerListener;
        try {
            const repeated = (callSites.get(fn)?.length ?? 0) > 1;
            const walk = () => withPathValues(onPath, () => body(fn), literals);
            return onPaths(repeated, () => (repeated ? inWalk(walk) : walk()));
        } finally {
            following.delete(fn);
            workerDispatch = outer;
        }
    };
    const running = functionsRunningEngine(program);
    const engineFunctions: EngineFunctions = {
        running,
        pending: new Map(
            [...running].flatMap((fn) => {
                const pending = fn.async
                    ? unsettledAwait(fn, checker)
                    : undefined;
                return pending ? [[fn, pending] as const] : [];
            }),
        ),
    };
    /**
     * Where the reach does not walk run order once (a loop, a run-time
     * branch, a callback, an operand; a function the program does not call
     * exactly once in run order), the engine operations run at a time and
     * a count generation does not know: each reached once by its call
     * (`atRunTime`), with the program functions they run through, an
     * operation the engine operations lack refused first, by its name.
     */
    const unordered = new Set<IrFunction>();
    const callbacks = new Set<IrFunction>();
    /**
     * An operation's callbacks, wherever the operation runs: each the
     * function its argument is (`callbackFunction`), which the engine calls
     * later (each frame, at a scene's disposal), walked out of order and
     * marked for emission.
     */
    const reachCallbacks = (
        name: string,
        call: IrExpression,
        operation: EngineOperation,
    ): void => {
        for (const [index, parameter] of operation.parameters.entries()) {
            if (
                parameter.kind === "predicate-bag" ||
                parameter.kind === "callback-bag" ||
                (parameter.kind === "bag" && parameter.callbacks)
            ) {
                const bag = argument(call, index);
                // An absent bag passes undefined (a function value's call
                // of the operation spells each parameter it leaves).
                if (bag && generationValue(bag) !== undefined)
                    reachBag(name, bag, parameter);
                continue;
            }
            if (
                parameter.kind !== "frame-callback" &&
                parameter.kind !== "callback" &&
                parameter.kind !== "event-callback"
            )
                continue;
            const callback = argument(call, index);
            const fn = callback && callbackFunction(callback);
            // The detach function an engine operation returns, natively a callback.
            if (!fn && callback && detachCall(callback)) continue;
            if (!fn)
                refuse(
                    callback?.node ?? call.node,
                    `${name}'s callback is reached as a function literal or a local declared with one only.`,
                );
            callbacks.add(fn);
            reachUnorderedFunction(fn);
        }
    };
    /**
     * An options bag of callbacks: an object literal of its members, each
     * walked as `reachCallbacks` walks one. A predicate's (`predicate-bag`)
     * declares no parameter, or the pointer event one of its `eventMembers`
     * is called with, which it only reads (`eventParameterUse`); another's
     * (`callback-bag`) at most the one its member's `argument` spells. An
     * options bag's (`bag`) are its `callbacks` members, its others
     * spelled as they are.
     */
    const reachBag = (
        name: string,
        bag: IrExpression,
        parameter: EngineArgument & {
            kind: "predicate-bag" | "callback-bag" | "bag";
        },
    ): void => {
        const fields =
            objectFields(bag) ??
            refuse(
                bag.node,
                `${name}'s options are reached as an object literal only.`,
            );
        for (const [member, value] of fields) {
            const members =
                parameter.kind === "callback-bag"
                    ? parameter.members
                    : parameter.kind === "bag"
                      ? (parameter.callbacks ?? [])
                      : undefined;
            const callback = members?.find((each) => each.name === member);
            if (parameter.kind === "bag") {
                if (!callback) continue;
            } else if (
                parameter.kind === "predicate-bag"
                    ? !parameter.members.includes(member)
                    : !callback
            )
                refuse(value.node, parameter.refusal);
            const fn =
                callbackFunction(value) ??
                refuse(
                    value.node,
                    `${name}'s ${member} is reached as a function literal or a local declared with one only.`,
                );
            if (parameter.kind !== "predicate-bag") {
                if (fn.parameters.length > (callback?.argument ? 1 : 0))
                    refuse(
                        value.node,
                        `${name}'s ${member} declares more parameters than the runtime passes it.`,
                    );
                callbacks.add(fn);
                reachUnorderedFunction(fn);
                continue;
            }
            const reads =
                fn.parameters.length === 1 &&
                parameter.eventMembers.includes(member)
                    ? eventParameterUse(fn, program)
                    : undefined;
            if (
                fn.parameters.length > 0 &&
                (!reads || reads.methods.length > 0)
            )
                refuse(value.node, eventReaderRefusal(`${name}'s ${member}`));
            callbacks.add(fn);
            reachUnorderedFunction(fn);
        }
    };
    /** The arguments each call site out of run order passes a program function, which binds its parameters. */
    const bindings = new Map<IrFunction, (Reached | undefined)[][]>();
    /**
     * A call out of run order of a program function: its arguments bind
     * its parameters (`reachUnorderedFunction`), and what it returns is
     * what its one `return` reached at run time (`runtimeValue`), the same
     * construction profile whichever call returns it.
     */
    const bindAtRunTime = (
        fn: IrFunction,
        args: readonly (Reached | undefined)[],
    ): Reached | undefined => {
        const sites = bindings.get(fn) ?? [];
        sites.push([...args]);
        bindings.set(fn, sites);
        return runtimeReturn(fn);
    };
    /** What a program function's one `return` with a value returns; undefined for another. */
    const soleReturn = (fn: IrFunction): IrExpression | undefined => {
        const returns: IrExpression[] = [];
        walker(
            () => undefined,
            (statement) => {
                if (statement.kind === "return" && statement.value)
                    returns.push(statement.value);
            },
        ).block(fn.body);
        return returns.length === 1 ? returns[0] : undefined;
    };
    /**
     * The engine objects a value may be at run time: what the run holds
     * (`runtimeValue`: a method's return the walk does not follow), else
     * each arm of a conditional, each value a program function running no
     * engine operation returns, each a local's initializer may be, each
     * value pushed on the array an element is read of, or a parameter's
     * (`passedValues`).
     */
    const valueChoices = (
        value: IrExpression,
        seen = new Set<IrFunction | IrLocal>(),
    ): (Reached | undefined)[] => {
        const known = runtimeValue(value);
        if (known) return [known];
        const read = unview(value);
        if (read.kind === "conditional")
            return [
                ...valueChoices(read.then, seen),
                ...valueChoices(read.otherwise, seen),
            ];
        if (
            read.kind === "local" &&
            !read.local.reassigned &&
            !seen.has(read.local)
        ) {
            const initializer = localInitializer(read.local);
            if (initializer) {
                seen.add(read.local);
                return valueChoices(initializer, seen);
            }
            // A local taking each element of a list a `map` of a function
            // literal made, every read of the list reading it: each value
            // the function returns.
            const list = iteratedList(read.local);
            const held = list && unview(list);
            const listLocal =
                held?.kind === "local" && !held.local.reassigned
                    ? held.local
                    : undefined;
            const made = listLocal && localInitializer(listLocal);
            const mapped = made && unview(made);
            const [callback] =
                mapped?.kind === "call" &&
                mapped.callee.kind === "intrinsic" &&
                mapped.callee.name === "Array.prototype.map"
                    ? mapped.arguments
                    : [];
            const mapper =
                callback && !callback.spread
                    ? unview(callback.value)
                    : undefined;
            if (
                mapper?.kind === "closure" &&
                listLocal &&
                listReadsOnly(
                    listLocal,
                    (each) => {
                        const receiver =
                            each.kind === "call" &&
                            each.callee.kind === "intrinsic" &&
                            LIST_READS.has(each.callee.name) &&
                            each.callee.receiver
                                ? unview(each.callee.receiver)
                                : undefined;
                        return (
                            receiver?.kind === "local" &&
                            receiver.local === listLocal
                        );
                    },
                    new Set(),
                )
            ) {
                seen.add(read.local);
                return returnedValues(mapper.function).flatMap((each) =>
                    valueChoices(each, seen),
                );
            }
        }
        // An element of a list only pushes grow: what each push pushed,
        // on every walk that reached it.
        const list = read.kind === "element" ? unview(read.object) : undefined;
        const sites =
            list?.kind === "local" ? pushSites(list.local) : undefined;
        if (sites && sites.length > 0)
            return sites.flatMap(
                (site) => pushedValues.get(site) ?? [undefined],
            );
        const called = programCallee(read);
        if (
            called &&
            !called.async &&
            !called.generator &&
            !seen.has(called) &&
            !engineFunctions.running.has(called)
        ) {
            seen.add(called);
            return returnedValues(called).flatMap((each) =>
                valueChoices(each, seen),
            );
        }
        return passedValues(value);
    };
    /**
     * A mesh the run chooses among scene meshes (`valueChoices`), each one
     * the reach knows; undefined otherwise.
     */
    const chosenMesh = (value: IrExpression): Reached | undefined => {
        const meshes = valueChoices(value).map((each) =>
            each?.kind === "mesh" ? each.sceneMeshIndex : undefined,
        );
        return meshes.length > 0 &&
            meshes.every((each): each is number => each !== undefined)
            ? { kind: "runtime-mesh", meshes: [...new Set(meshes)] }
            : undefined;
    };
    /** The functions whose `runtimeReturn` is being answered, which answer none inside it. */
    const returning = new Set<IrFunction>();
    /** What a program function's one `return` reached at run time (`runtimeValue`). */
    const runtimeReturn = (fn: IrFunction): Reached | undefined => {
        if (returning.has(fn)) return undefined;
        const returned = soleReturn(fn);
        if (!returned) return undefined;
        returning.add(fn);
        try {
            return runtimeValue(returned);
        } finally {
            returning.delete(fn);
        }
    };
    /**
     * What every call site passes a parameter, joined: the one value they
     * all pass, or a texture of the one storage they all pass one of, its
     * own source no longer known; undefined otherwise.
     */
    const joinedArgument = (
        passed: readonly (Reached | undefined)[],
    ): Reached | undefined => {
        const [first] = passed;
        if (!first) return undefined;
        if (passed.every((each) => each === first)) return first;
        return first.kind === "texture" &&
            passed.every(
                (each) =>
                    each?.kind === "texture" && each.storage === first.storage,
            )
            ? { kind: "texture", storage: first.storage }
            : undefined;
    };
    /**
     * A function walked out of run order, once: each parameter but a rest
     * one bound to what every call site passes it, joined
     * (`joinedArgument`); its initializers run at a time generation does
     * not know.
     */
    const reachUnorderedFunction = (fn: IrFunction): void => {
        if (unordered.has(fn)) return;
        unordered.add(fn);
        const sites = bindings.get(fn) ?? [];
        for (const [index, parameter] of fn.parameters.entries()) {
            const joined = parameter.rest
                ? undefined
                : joinedArgument(sites.map((site) => site[index]));
            if (joined) values.set(parameter.local, joined);
            else values.delete(parameter.local);
            if (parameter.initializer) reachUnordered(parameter.initializer);
        }
        reachUnordered(fn.body);
    };
    /**
     * What each engine operation reached, by its call: walked once in run
     * order, which a read out of it sees, or out of it (`constructAt`).
     */
    const atRunTime = new Map<IrExpression, Reached | undefined>();
    /**
     * The fields of the one instance of each program class whose
     * constructor run order followed (`new` at its one site), as it
     * stores them; a class followed again holds no one instance.
     */
    const instances = new Map<IrClass, Map<string, Reached | undefined>>();
    const severalInstances = new Set<IrClass>();
    /** The classes whose constructor run order follows now, innermost last. */
    const constructing: IrClass[] = [];
    /** Each `this` of a class's method or constructor, by that class. */
    const thisOwners = new Map<IrExpression, IrClass>();
    for (const fn of program.functions)
        if (fn.owner) {
            const owner = fn.owner;
            walkFunction(fn, (each) => {
                if (each.kind === "this") thisOwners.set(each, owner);
            });
        }
    /** The one instance a `this` is, its class's (`instances`). */
    const thisInstance = (read: IrExpression): Reached | undefined => {
        const owner = thisOwners.get(read);
        const fields = owner && instances.get(owner);
        return owner && fields && !severalInstances.has(owner)
            ? { kind: "instance", owner, fields }
            : undefined;
    };
    /**
     * What run order bound a value to, read without reaching anything: a
     * local's bound value, else its initializer's, else, for a `for...of`
     * binding, an element of its iterable's (`elementOf`); a member of those.
     */
    const boundValue = (value: IrExpression): Reached | undefined => {
        const read = unview(value);
        if (read.kind === "property")
            return member(boundValue(read.object), read.name);
        if (read.kind === "element") return elementOf(boundValue(read.object));
        if (read.kind === "this") return thisInstance(read);
        if (read.kind !== "local") return undefined;
        if (values.has(read.local) || read.local.reassigned)
            return bound(read.local);
        const initializer = localInitializer(read.local);
        if (initializer) return boundValue(initializer);
        const iterated = loopIterable(read.local);
        return iterated && elementOf(boundValue(iterated));
    };
    /**
     * How an engine operation reaches out of run order: `whole`, as in run
     * order, where it records nothing per call (`recordsNothingPerCall`, a
     * mesh's `addToScene`) or the same at every call (a caster list the
     * run builds); `profile` where a factory with a runtime
     * profile constructs (`constructAtRunTime`); undefined where it does
     * not reach there.
     */
    /** Whether a value is a native set (`withNodeParticleEmitterProvider`). */
    const nativeParticleSet = (value: IrExpression | undefined): boolean => {
        const set = value && boundValue(value);
        return (
            set?.kind === "particle-set" &&
            sceneManifest.reachedNodeParticles.sets[set.set]?.native === true
        );
    };
    /** Whether a call runs where an `if` the reach walks in place stands, in no loop: at most once. */
    const runsOnceInPlace = (call: IrExpression): boolean => {
        const holds = (block: IrBlock): boolean => {
            let found = false;
            walker((value) => {
                if (value === call) found = true;
            }).block(block);
            return found;
        };
        let looped = false;
        for (const fn of program.functions)
            walkFunction(
                fn,
                () => undefined,
                (statement) => {
                    if (
                        (statement.kind === "loop" ||
                            statement.kind === "for-of" ||
                            statement.kind === "for-in") &&
                        holds({ statements: [statement] })
                    )
                        looped = true;
                },
            );
        return (
            !looped &&
            inPlaceBlocks.some(
                (block) =>
                    block.statements.length === 1 &&
                    block.statements[0]!.kind === "if" &&
                    holds(block),
            )
        );
    };
    /** Whether a value is a system of a native set (`withNodeParticleEmitterProvider`). */
    const nativeParticleSystem = (value: IrExpression | undefined): boolean => {
        const system = value && boundValue(value);
        return (
            system?.kind === "particle-system" &&
            sceneManifest.reachedNodeParticles.sets[system.set]?.native === true
        );
    };
    const outOfOrderReach = (
        name: string,
        call: IrExpression,
        operation: EngineOperation,
    ): "whole" | "site" | "profile" | undefined => {
        // A mesh added to a scene or removed from it records nothing, nor
        // does an entity of a glTF container whose entities are its root
        // alone (`gltfEntitiesSoleRoot`), or such a container, each one a
        // run-time choice may be (`containerOwners`), nor a node added or
        // removed (a scene node handle, a clone's, holds no light); a light joins or leaves the
        // scene's lights, which run order counts. A caster list the run
        // builds (a list, or a literal spreading one) makes its generator's
        // casters dynamic, at every call alike (`recordShadowTaskCasters`).
        const added = argument(call, 1);
        const runBuiltList = (list: IrExpression): boolean => {
            const read = unview(list);
            return (
                read.kind !== "array" ||
                read.elements.some((element) => element.spread)
            );
        };
        const entity = added && boundValue(added);
        // A mesh or a scene node handle, or a union of them (a scene node
        // handle, a clone's, holds no light).
        const addedKinds = added
            ? unionMembers(checker.getNonNullableType(added.type)).map(
                  pinnedHandleKind,
              )
            : [];
        const addedNode =
            addedKinds.length > 0 &&
            addedKinds.every(
                (kind) =>
                    kind === "mesh" ||
                    kind === "transform-node" ||
                    kind === "scene-node",
            );
        const soleRoot = (asset: CompileAsset | undefined): boolean =>
            asset?.kind === "gltf" &&
            gltfEntitiesSoleRoot(gltf, call.node, asset) === true;
        // A container, or a choice of one and the pin's container literal.
        const soleRootContainers = (value: IrExpression): boolean => {
            const kinds = unionMembers(value.type).map(engineHandleKind);
            if (
                !kinds.includes("asset") ||
                !kinds.every((kind) => kind === "asset" || kind === undefined)
            )
                return false;
            const owners = containerOwners(value, boundValue);
            return (
                owners.length > 0 &&
                owners.every((each) => soleRoot(each.asset))
            );
        };
        // A lightmap a `scene.meshes` walk's every visit stamps records the
        // walk's selection, the same at every call (`foldedLightmapMeshWalk`).
        const walk =
            name === "setPbrLightmap" ? enclosingWalk(call.node) : undefined;
        // A scene the reach knows, registered at a time the run decides:
        // its topology, the same at every call; whether run order
        // registered a scene stays run order's (`registered`).
        const scene =
            name === "registerScene"
                ? sceneValue(boundValue(argument(call, 0) ?? call))
                : undefined;
        const first = argument(call, 0);
        const sceneTypedArgument =
            first !== undefined &&
            engineHandleKind(checker.getNonNullableType(first.type)) ===
                "scene";
        // A sprite renderer retaining no clear colour records nothing a
        // call of its own adds (`recordPureSpriteVertex`).
        const options = argument(call, 1);
        if (
            scene !== undefined ||
            (name === "createSpriteRenderer" &&
                options !== undefined &&
                objectField(options, "clearValue") === undefined) ||
            recordsNothingPerCall(operation) ||
            // A texture load the run selects among packaged files records
            // the same candidates at every call (`selectedUrls`).
            (name === "loadTexture2D" &&
                selectedUrls(argument(call, 1)) !== undefined) ||
            // An environment load prepares its URL's and options' load,
            // which generation knows, the same at every call.
            name === "loadHdrEnvironment" ||
            name === "loadDdsEnvironment" ||
            // A mesh a task draws with its own material records nothing:
            // only a material override does (`addMeshToTask`).
            (name === "addMeshToTask" && argument(call, 2) === undefined) ||
            // A native set's system runs at run time, recording nothing.
            (NATIVE_PARTICLE_STEPS.includes(name) &&
                nativeParticleSystem(argument(call, 0))) ||
            // A native set's registration where an `if` the reach walks
            // in place stands, outside any loop: it runs at most once, its
            // request one of the `if`'s alternatives.
            (name === "registerNodeParticleSet" &&
                nativeParticleSet(argument(call, 1)) &&
                runsOnceInPlace(call)) ||
            (walk !== undefined && iteratesSceneMeshes(walk, holdsScene)) ||
            (name === "setShadowTaskCasterMeshes" &&
                added !== undefined &&
                runBuiltList(added)) ||
            ((name === "addToScene" || name === "removeFromScene") &&
                added !== undefined &&
                (addedNode ||
                    (entity?.kind === "asset-entity" &&
                        soleRoot(entity.asset)) ||
                    soleRootContainers(added)))
        )
            return "whole";
        // A scene, a camera, a light, a shadow generator or a utility layer
        // a function out of run order makes (a game mode's), reached once
        // at its site, as the entry compiler compiles each site once; a
        // light it adds joins the scene's dynamic lights. Run order, where
        // it walks the site, records each one's identity.
        if (
            SITE_CONSTRUCTIONS.has(name) ||
            operation.lightKind !== undefined ||
            // A scene such a function registers, whichever the run gives
            // it: its topology where the reach knows the scene, else none
            // (`registerSceneTopology`); a generation step on it (a
            // material plugin opt-in) composes as in run order.
            ((name === "registerScene" ||
                name === "registerSceneWithShadowSupport" ||
                name === "enableMaterialPlugins") &&
                sceneTypedArgument) ||
            (name === "addToScene" &&
                (entity?.kind === "light" ||
                    (entity === undefined &&
                        addedKinds.length > 0 &&
                        addedKinds.every((kind) => kind === "light"))))
        )
            return "site";
        return runtimeProfileConstructionIntrinsics.has(name)
            ? "profile"
            : undefined;
    };
    /**
     * Whether a block runs, itself or through the program functions it
     * calls, an engine operation that does not reach out of run order
     * (`outOfOrderReach`): walked there, it would refuse. So does a
     * mesh's material store of a value reading one of the `parameters` of
     * the function the block is the body of (the parameter itself, or a
     * creation a case split selects by it, `splitCreationCases`): a
     * material each call names, which only the walk of that call knows
     * (the entry compiler's call inlined). So does an engine call passing
     * such a parameter where its reach reads the value generation knows (a
     * `color3` parameter `known`, `setPbrUnlit`'s tint).
     */
    const needsRunOrder = (
        block: IrBlock,
        parameters: ReadonlySet<IrLocal> = new Set(),
        seen = new Set<IrFunction>(),
    ): boolean => {
        let needs = false;
        walker((value) => {
            if (
                value.kind === "assign" &&
                value.operator === undefined &&
                value.target.kind === "property" &&
                value.target.name === "material" &&
                pinnedHandleKind(value.target.object.type) === "mesh"
            )
                if (readsAny(value.value, parameters)) needs = true;
            if (runOrderOnly(value)) needs = true;
            const name = engineCallName(value);
            // A thin-instance pool is attached in run order only.
            if (name === "setThinInstances") needs = true;
            const reached = name !== undefined && engineOperation(name);
            // A thin-instance operation takes a mesh the reach knows: one a
            // parameter passes, only the walk of each call knows.
            const pooled =
                name !== undefined && THIN_INSTANCE_OPERATIONS.has(name)
                    ? argument(value, 0)
                    : undefined;
            if (pooled && readsAny(pooled, parameters)) needs = true;
            // An argument whose generation value the reach reads, passed a
            // parameter: what each call passes, which only its walk knows.
            if (reached && value.kind === "call")
                reached.parameters.forEach((parameter, index) => {
                    const passed = value.arguments[index]?.value;
                    if (
                        parameter.kind === "color3" &&
                        parameter.known &&
                        passed &&
                        readsAny(passed, parameters)
                    )
                        needs = true;
                });
            if (joinedStore(value)) needs = true;
            // One creation per call site, selected by the site's index
            // (`splitCallSites`): which one each call makes.
            if (
                value.kind === "conditional" &&
                selectsPerCallSite(value) &&
                readsAny(value.test, parameters)
            )
                needs = true;
            const fn = name === undefined ? programCallee(value) : undefined;
            if (fn && engineFunctions.running.has(fn) && !seen.has(fn)) {
                seen.add(fn);
                if (needsRunOrder(fn.body, parametersOf(fn), seen))
                    needs = true;
            }
        }).block(block);
        return needs;
    };
    /**
     * Whether a value is an engine operation to walk in run order
     * (`outOfOrderReach`): out of it, one refuses, and one reached once at
     * its site loses what run order records of each call.
     */
    const runOrderOnly = (value: IrExpression): boolean => {
        const name = engineCallName(value);
        const reached = name === undefined ? undefined : engineOperation(name);
        if (name === undefined || reached === undefined) return false;
        const how = outOfOrderReach(name, value, reached);
        return how === undefined || how === "site";
    };
    /** Whether an expression reads one of `locals`. */
    const readsAny = (
        expression: IrExpression,
        locals: ReadonlySet<IrLocal>,
    ): boolean => {
        let reads = false;
        walker((read) => {
            if (read.kind === "local" && locals.has(read.local)) reads = true;
        }).expression(expression);
        return reads;
    };
    /** The locals a function's parameters bind. */
    const parametersOf = (fn: IrFunction): ReadonlySet<IrLocal> =>
        new Set(fn.parameters.map((parameter) => parameter.local));
    /**
     * An engine operation out of run order (`outOfOrderReach`): one that
     * records nothing per call as in run order; a construction by a
     * factory with a runtime profile through the run-time consequences
     * both pipelines share (`constructAtRunTime`), a mesh drawing through
     * its profile (`runtimeMeshes`); any other refuses.
     */
    const constructAt = (
        name: string,
        call: IrExpression,
    ): Reached | undefined => {
        if (atRunTime.has(call)) return atRunTime.get(call);
        atRunTime.set(call, undefined);
        const reached = engineOperation(name);
        if (!reached) return refuseUnknownOperation(name, call);
        // Once for every path: no path's values (`withoutPathValues`).
        const reach = () =>
            withoutPathValues(() =>
                operation(
                    name,
                    call,
                    call.kind === "call"
                        ? call.arguments.map((argument) =>
                              runtimeValue(argument.value),
                          )
                        : [],
                    true,
                ),
            );
        const how = outOfOrderReach(name, call, reached);
        let value: Reached | undefined;
        if (how === "whole" || how === "site") value = reach();
        else if (how === "profile") {
            value = constructAtRunTime(sceneManifest, reach, (made) =>
                made?.kind === "mesh" ? made.sceneMeshIndex : undefined,
            );
            if (value?.kind === "mesh")
                runtimeMeshes.set(call, value.sceneMeshIndex);
            if (
                value?.kind === "material" &&
                value.value.scenePbrMaterialIndex !== undefined
            )
                profiledPbrMaterials.set(
                    value.value.scenePbrMaterialIndex,
                    new Set(),
                );
        } else
            refuse(
                call.node,
                "An engine operation that records per call, where the engine reach does not walk it once in run order, is not reached yet: only a factory with a runtime profile constructs there.",
            );
        atRunTime.set(call, value);
        return value;
    };
    /**
     * What the reach knows of a value out of run order: what run order
     * bound to a local never reassigned, else what the engine operation it
     * was declared with reached (`constructAt`), or what a program
     * function running engine operations returns (`runtimeReturn`).
     */
    /**
     * The method a call on a class instance runs (`cache.get(key)`): the
     * class its receiver's type declares, its sole method of the name
     * (`soleClassMethod`); undefined otherwise.
     */
    const classMethodCallee = (call: IrExpression): IrFunction | undefined => {
        if (
            call.kind !== "call" ||
            call.callee.kind !== "method" ||
            call.callee.optional
        )
            return undefined;
        const symbol = checker
            .getNonNullableType(call.callee.receiver.type)
            .getSymbol();
        const owner = program.classes.find((each) =>
            symbol?.declarations?.includes(each.declaration),
        );
        return owner
            ? soleClassMethod(owner, call.callee.name, program.classes)
            : undefined;
    };
    /** The reassigned locals whose writes `writtenValue` joins now: a write reading one again adds nothing. */
    const joiningLocals = new Set<IrLocal>();
    /**
     * What a reassigned local holds at run time where no one write reaches
     * a read (`assignedValueRead`): what all its writes -- its declaration's
     * initializer and its plain assignments -- hold, joined (`joinedWrites`).
     * A write reading the local itself adds nothing, and the `get` of a
     * class field's set-only Map (`fieldMapSets`) holds what its sets store.
     * Undefined where a write is not plain or one is unknown.
     */
    const writtenValue = (local: IrLocal): Reached | undefined => {
        if (local.captured || joiningLocals.has(local)) return undefined;
        const writes: IrExpression[] = [];
        let plain = true;
        walkFunction(
            local.function,
            (each) => {
                if (
                    (each.kind === "assign" || each.kind === "update") &&
                    each.target.kind === "local" &&
                    each.target.local === local
                ) {
                    if (each.kind === "assign" && each.operator === undefined)
                        writes.push(each.value);
                    else plain = false;
                }
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.local === local &&
                    statement.initializer
                )
                    writes.push(statement.initializer);
            },
        );
        if (!plain || writes.length === 0) return undefined;
        joiningLocals.add(local);
        try {
            return joinedWrites(writes.map((each) => writeValue(each, local)));
        } finally {
            joiningLocals.delete(local);
        }
    };
    /** What a write of `local` holds (`writtenValue`), or `SELF_WRITE` where it reads the local itself. */
    const writeValue = (
        written: IrExpression,
        local: IrLocal,
    ): Reached | undefined | typeof SELF_WRITE => {
        const read = unview(written);
        if (read.kind === "local" && read.local === local) return SELF_WRITE;
        const get = mapMethodCall(read, "get");
        const owner =
            get?.receiver.kind === "property"
                ? classFieldOwner(get.receiver.object)
                : undefined;
        if (get?.receiver.kind === "property" && owner) {
            const sets = fieldMapSets(owner, get.receiver.name);
            if (!sets) return undefined;
            const stored = sets.map((set) => {
                const value = mapMethodCall(set, "set")?.value;
                return value ? writeValue(value, local) : undefined;
            });
            // A map storing only the local itself holds what the local does.
            return stored.every((each) => each === SELF_WRITE)
                ? SELF_WRITE
                : joinedWrites(stored);
        }
        // A write running an engine operation only run order reaches
        // (`runOrderOnly`) holds nothing known out of it.
        let runOrder = false;
        walker((value) => {
            if (runOrderOnly(value)) runOrder = true;
        }).expression(written);
        return runOrder ? undefined : runtimeValue(written);
    };
    /**
     * Writes' values joined: the one value they all hold, or the material
     * a run-time selection between two gives (`selectedMaterial`); writes
     * reading the local itself aside. Undefined where one is unknown.
     */
    const joinedWrites = (
        values: readonly (Reached | undefined | typeof SELF_WRITE)[],
    ): Reached | undefined => {
        const known = values.filter(
            (each): each is Reached | undefined => each !== SELF_WRITE,
        );
        let joined: Reached | undefined = known[0];
        for (const each of known.slice(1))
            joined = joined === each ? joined : selectedMaterial(joined, each);
        return known.every((each) => each !== undefined) ? joined : undefined;
    };
    /**
     * An element of the list a local never reassigned holds from a
     * `list.map(callback)`: what the callback's one returned value holds
     * at run time.
     */
    const mappedElementOf = (list: IrExpression): Reached | undefined => {
        const holder = unview(list);
        const initializer =
            holder.kind === "local" && !holder.local.reassigned
                ? localInitializer(holder.local)
                : undefined;
        const mapped = initializer && unview(initializer);
        const [callback] =
            mapped?.kind === "call" &&
            mapped.callee.kind === "intrinsic" &&
            mapped.callee.name === "Array.prototype.map"
                ? mapped.arguments
                : [];
        const fn =
            callback && !callback.spread
                ? callbackFunction(callback.value, program)
                : undefined;
        const last =
            fn && !fn.async && !fn.generator ? returnedLast(fn) : undefined;
        return last && runtimeValue(last.returned);
    };
    const runtimeValue = (
        value: IrExpression | undefined,
    ): Reached | undefined => {
        const read = value && unview(value);
        if (!read) return undefined;
        if (read.kind === "await") return runtimeValue(read.value);
        // A method's \`this\`: its class's one instance run order built.
        if (read.kind === "this") return thisInstance(read);
        if (read.kind === "local") {
            if (read.local.reassigned) {
                const assigned = assignedValueRead(read);
                return assigned
                    ? runtimeValue(assigned)
                    : writtenValue(read.local);
            }
            const iterable = loopIterable(read.local);
            return iterable
                ? (wholeWalkElement(read.local, iterable) ??
                      elementOf(runtimeValue(iterable)) ??
                      pushedElementOf(iterable) ??
                      walkFilledElementOf(iterable))
                : (bound(read.local) ??
                      runtimeValue(localInitializer(read.local)));
        }
        if (read.kind === "property") {
            const field = member(runtimeValue(read.object), read.name);
            if (field) return field;
            // A field of an object literal the object holds, or a program
            // function returns last (`const { sun } = createWorldLights()`),
            // as its return holds it.
            const returned = heldValue(read.object);
            const called = programCallee(returned);
            const last =
                called && !called.async && !called.generator
                    ? returnedLast(called)
                    : undefined;
            const value = objectField(
                last ? last.returned : returned,
                read.name,
            );
            return value && runtimeValue(value);
        }
        if (read.kind === "element")
            return (
                elementOf(runtimeValue(read.object)) ??
                pushedElementOf(read.object) ??
                walkFilledElementOf(read.object) ??
                mappedElementOf(read.object)
            );
        if (read.kind === "conditional")
            return selectedMaterial(
                runtimeValue(read.then),
                runtimeValue(read.otherwise),
            );
        // `list ?? []`: the list's elements, or none.
        if (read.kind === "logical" && read.operator === "??") {
            const fallback = unview(read.right);
            if (fallback.kind === "array" && fallback.elements.length === 0)
                return runtimeValue(read.left);
        }
        if (mapCall(read, "get")) return mappedValueOf(read);
        const flattened = flattenedMeshes(read, false);
        if (flattened) return flattened;
        const called = programCallee(read) ?? classMethodCallee(read);
        if (called && engineFunctions.running.has(called))
            return runtimeReturn(called);
        // A call of a callback (`matFor(c)`) running no engine operation:
        // what its one returned value holds, the one the path binds, else
        // each one a call site passes the parameter holding it, joined.
        if (read.kind === "call" && read.callee.kind === "value") {
            const returnOf = (callback: IrFunction | undefined) => {
                const last =
                    callback &&
                    !callback.async &&
                    !callback.generator &&
                    !engineFunctions.running.has(callback)
                        ? returnedLast(callback)
                        : undefined;
                return last && runtimeValue(last.returned);
            };
            const bound = callbackFunction(read.callee.value, program);
            if (bound) return returnOf(bound);
            const holder = unview(read.callee.value);
            const passed =
                holder.kind === "local" && !holder.local.reassigned
                    ? passedArguments(holder.local)
                    : undefined;
            const each = passed?.map((argument) =>
                returnOf(callbackFunction(argument, program)),
            );
            if (each && each.length > 0 && each.every((value) => value))
                return each.reduce((joined, value) =>
                    joined === value ? joined : selectedMaterial(joined, value),
                );
        }
        const name = engineCallName(read);
        // The program's one engine, which run order created: the engine a
        // function out of run order gets back from its creation (an async
        // helper's return).
        if (name === "createEngine" && engineCreation !== undefined)
            return { kind: "engine" };
        return name === undefined ? undefined : constructAt(name, read);
    };
    /**
     * The blocks the reach walks out of run order where they stand in it (a
     * loop or a branch run order reaches): what runs in them directly, not
     * in a function they call or create, runs there, before what follows
     * (`runsInPlace`).
     */
    const inPlaceBlocks: IrBlock[] = [];
    const inPlace = (block: IrBlock, walk: () => void): void => {
        inPlaceBlocks.push(block);
        try {
            walk();
        } finally {
            inPlaceBlocks.pop();
        }
    };
    /** Whether a call out of run order runs where an in-place block stands (`inPlaceBlocks`). */
    const runsInPlace = (call: IrExpression): boolean =>
        inPlaceBlocks.some((block) => {
            let holds = false;
            walker((expression) => {
                if (expression === call) holds = true;
            }).block(block);
            return holds;
        });
    /** Out of run order, once for every path: no path's values (`withoutPathValues`). */
    const reachUnordered = (at: IrExpression | IrBlock): void => {
        unorderedDepth++;
        try {
            withoutPathValues(() =>
                inWalk(
                    () => reachUnorderedOnce(at),
                    "node" in at
                        ? { statements: [{ kind: "expression", value: at }] }
                        : at,
                ),
            );
        } finally {
            unorderedDepth--;
        }
    };
    const reachUnorderedOnce = (at: IrExpression | IrBlock): void => {
        const calls: { name?: string; call: IrExpression; fn?: IrFunction }[] =
            [];
        const stores: IrExpression[] = [];
        const pushes: IrExpression[] = [];
        const visit = (value: IrExpression): void => {
            if (writesCameraType(value)) unorderedCameraWrite(value.node);
            if (value.kind === "assign")
                particle2DOriginStore(value, runtimeValue);
            particleBufferRead(value, runtimeValue);
            reachMemberFeature(value);
            assetRootWrite(value, false);
            if (value.kind === "property" && value.name === "entities")
                for (const owner of containerOwners(value.object))
                    entitiesList(owner, value);
            if (pushCall(value) || mapCall(value, "set")) pushes.push(value);
            // An SSAO record's setting read wherever it runs.
            if (value.kind === "property" && ssaoMember(value))
                ssaoRead(runtimeValue(value.object), value, value.name);
            // A composite's scalar read wherever it runs.
            const composite =
                value.kind === "property" &&
                engineHandleKind(value.object.type) === "task"
                    ? runtimeValue(value.object)
                    : undefined;
            if (
                value.kind === "property" &&
                composite?.kind === "post-process-task" &&
                composite.composite
            )
                compositeScalar(composite.composite, value.name, value);
            const name = engineCallName(value);
            const fn = programCallee(value);
            const keyed = keyedStore(value);
            if (name !== undefined) calls.push({ name, call: value });
            else if (fn && engineFunctions.running.has(fn))
                calls.push({ call: value, fn });
            else if (keyed) stores.push(...keyed);
            else if (
                value.kind === "assign" &&
                value.target.kind === "property" &&
                (RECORDED_STORES.includes(value.target.name) ||
                    ssaoMember(value.target) ||
                    isNodeInputStore(value.target) ||
                    guardedSlotStores.has(value.node) ||
                    pbrTextureSlotProp(value.target.name)?.setup ===
                        "rebuilt" ||
                    nativeParticleSystem(value.target.object) ||
                    nativeRandomStore(value) ||
                    (engineHandleKind(value.target.object.type) === "task" &&
                        runtimeValue(value.target.object)?.kind ===
                            "post-process-task"))
            )
                stores.push(value);
        };
        if ("node" in at) walker(visit).expression(at);
        else walker(visit).block(at);
        // Each call and store refuses once, in collect mode the others still reached.
        const refused = new Set<IrExpression>();
        const reach = (site: IrExpression, run: () => void): void =>
            refusalUnit(undefined, run, () => {
                refused.add(site);
            });
        for (const { name, call } of calls)
            if (name !== undefined && !engineOperation(name))
                reach(call, () => refuseUnknownOperation(name, call));
        // An asynchronous function's continuation runs later, which out of
        // run order changes nothing: each operation is reached once, at a
        // time generation does not know.
        for (const { name, call, fn } of calls) {
            if (refused.has(call)) continue;
            reach(call, () => {
                if (fn && call.kind === "call")
                    bindAtRunTime(
                        fn,
                        call.arguments.map((argument) =>
                            runtimeValue(argument.value),
                        ),
                    );
                else if (name !== undefined)
                    profiledCreationRuns(constructAt(name, call), call);
            });
        }
        // A push or a map's set records what the run gives it
        // (`pushedElementOf`, `mappedValueOf`).
        for (const push of pushes) {
            const set = mapCall(push, "set");
            if (set) {
                recordMapSet(push, runtimeValue(set.value));
                continue;
            }
            const pushed = pushCall(push);
            const values = pushedValues.get(push) ?? [];
            const reached = pushed && runtimeValue(pushed.value);
            values.push(pushed?.spread ? elementOf(reached) : reached);
            pushedValues.set(push, values);
        }
        // A store records as in run order, on what the reach knows of its
        // object and value (`recordedStore`); an SSAO setting's
        // (`ssaoMember`) only on an SSAO record the reach knows, another
        // task's member being emission's.
        for (const stored of stores)
            reach(stored, () => {
                if (
                    stored.kind !== "assign" ||
                    stored.target.kind !== "property"
                )
                    return;
                if (isNodeInputStore(stored.target))
                    return nodeInputStore(stored, false);
                if (nativeRandomStore(stored)) return randomOverride(stored);
                const owner = runtimeValue(stored.target.object);
                // A native set's system scalar, written at run time wherever.
                if (
                    owner?.kind === "particle-system" &&
                    nativeParticleSystem(stored.target.object)
                )
                    return particleSystemStore(
                        owner,
                        stored.target.name,
                        runtimeValue(stored.value),
                        stored,
                    );
                // A live slot's guarded store records the same wherever it
                // runs (`presenceGuardedSlotStores`), as does a screen-space
                // task's setting: a field of its record.
                if (!runsInPlace(stored)) pastFirstBuild.add(stored);
                if (
                    guardedSlotStores.has(stored.node) ||
                    owner?.kind === "screen-space-task" ||
                    owner?.kind === "post-process-task" ||
                    pbrTextureSlotProp(stored.target.name)?.setup === "rebuilt"
                )
                    return store(
                        owner,
                        stored.target.name,
                        runtimeValue(stored.value),
                        stored,
                        stored.value,
                        stored.operator === undefined,
                    );
                if (
                    !RECORDED_STORES.includes(stored.target.name) &&
                    !ssaoReachedRecord(owner)
                )
                    return;
                recordedStore(
                    stored,
                    stored.target,
                    owner,
                    runtimeValue(stored.value),
                    false,
                );
            });
    };
    // The features the library operations the program calls need, and
    // each program function's callers.
    const callers = new Map<IrFunction, IrFunction[]>();
    const callSites = new Map<IrFunction, IrExpression[]>();
    /** The calls whose results nothing reads: a statement's, or its await's. */
    const discardedCalls = new Set<IrExpression>();
    const referenced = new Set<IrFunction>();
    /**
     * A function a local is declared with, called only through it
     * (`localCalledFunctions`), or a parameter's field method only
     * (`passedFieldCalledFunctions`): its calls are all direct.
     */
    const calledDirectly = new Set<IrFunction>();
    /** The stores to a glTF group's field (`gltfGroupFieldStore`). */
    const groupFieldStores: (IrExpression & { kind: "assign" })[] = [];
    /** The calls and stores that may change a scene node's `children` list (`childrenMutation`), and the locals holding one. */
    const childrenWrites: IrExpression[] = [];
    const childrenAliases = new Map<IrLocal, IrExpression>();
    /** The locals a property of which the program reads or writes, found once. */
    let propertyReads: Set<IrLocal> | undefined;
    const propertyReadLocals = (): Set<IrLocal> => {
        if (propertyReads) return propertyReads;
        const found = new Set<IrLocal>();
        for (const each of program.functions)
            walkFunction(each, (expression) => {
                const object =
                    expression.kind === "property"
                        ? unview(expression.object)
                        : expression.kind === "assign" &&
                            expression.target.kind === "property"
                          ? unview(expression.target.object)
                          : undefined;
                if (object?.kind === "local") found.add(object.local);
            });
        return (propertyReads = found);
    };
    /**
     * Each library operation's call, construction or read, by its function:
     * its row's features are reached where a run reaches the function, not
     * in one only generation runs (`absorbedFunctions`).
     */
    const intrinsicDemands: {
        readonly fn: IrFunction;
        readonly expression: IrExpression;
        readonly name: string | undefined;
    }[] = [];
    /** The files each packaged fetch may serve, by its call (`packagedFetchedFile`). */
    const fetchedFiles = new Map<IrExpression, readonly string[]>();
    /**
     * The files bytes may be, where they are an awaited `arrayBuffer()` of a
     * local's awaited packaged fetch (`await (await fetch(url)).arrayBuffer()`);
     * undefined where generation cannot trace them.
     */
    const fetchedBytesFiles = (
        bytes: IrExpression | undefined,
    ): readonly string[] | undefined => {
        // Through the local a spilled await holds them in (`spillLeadingAwaits`).
        const held = bytes && unview(bytes);
        const spilled =
            held?.kind === "local" && !held.local.reassigned
                ? localInitializer(held.local)
                : bytes;
        const awaited = spilled && unview(spilled);
        const read =
            awaited?.kind === "await" ? unview(awaited.value) : undefined;
        if (
            read?.kind !== "call" ||
            read.callee.kind !== "intrinsic" ||
            read.callee.name !== "Body.prototype.arrayBuffer" ||
            !read.callee.receiver
        )
            return undefined;
        const response = unview(read.callee.receiver);
        const initializer =
            response.kind === "local" && !response.local.reassigned
                ? localInitializer(response.local)
                : undefined;
        const fetched = initializer && unview(initializer);
        const call =
            fetched?.kind === "await" ? unview(fetched.value) : undefined;
        return call && fetchedFiles.get(call);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    engineCallName(expression) ===
                    "createPropertyAnimationGroup"
                )
                    propertyGroups = true;
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "property" &&
                    gltfGroupFieldStore(expression.target.name) &&
                    pinnedHandleKind(expression.target.object.type) ===
                        "animation-group"
                )
                    groupFieldStores.push(expression);
                if (
                    expression.kind === "call" ||
                    expression.kind === "assign" ||
                    expression.kind === "update"
                )
                    childrenWrites.push(expression);
                if (expression.kind === "closure")
                    referenced.add(expression.function);
                // A `new` calls its class's constructor.
                const callee =
                    expression.kind === "call" &&
                    expression.callee.kind === "function"
                        ? expression.callee.function
                        : expression.kind === "new"
                          ? expression.class.construct
                          : undefined;
                if (callee) {
                    callers.set(callee, [...(callers.get(callee) ?? []), fn]);
                    callSites.set(callee, [
                        ...(callSites.get(callee) ?? []),
                        expression,
                    ]);
                }
                // An engine object passed to a parameter whose object type
                // names none, a property of which the program reads:
                // A library operation called or constructed, or a global read.
                const name =
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic"
                        ? expression.callee.name
                        : expression.kind === "new-intrinsic" ||
                            expression.kind === "global"
                          ? expression.name
                          : undefined;
                // A produced URL's revocation is generation's: the bake
                // driver's page held the URL (`executedUrlLocal`).
                const [revoked] =
                    name === "URL.revokeObjectURL" && expression.kind === "call"
                        ? expression.arguments
                        : [];
                if (
                    revoked &&
                    !revoked.spread &&
                    executedUrlLocal(revoked.value)
                ) {
                    generated.add(expression);
                    return;
                }
                // A run-time fetch selects among the packaged files of the
                // URLs it may fetch (`packagedFetchCandidate`, the entry
                // compiler's owned response), a missing one rejecting.
                if (name === "fetch" && expression.kind === "call")
                    refusalUnit(
                        expression.node,
                        () => {
                            const [url] = expression.arguments;
                            const urls =
                                url && !url.spread
                                    ? (stringsOf(url.value) ??
                                      directoryUrls(url.value, expression.node))
                                    : undefined;
                            if (!urls)
                                return refuse(
                                    expression.node,
                                    "A fetch of a URL other than one generation knows or chooses among is not reached yet.",
                                );
                            // A URL the module's own names is the package's
                            // file (`packagedModuleUrl`), selected by the URL
                            // the run computes.
                            const candidates = urls.map((each) => ({
                                ...packagedFetchCandidate(
                                    { assetRegistry, options },
                                    packagedModuleUrl(each),
                                ),
                                key: each,
                            }));
                            fetchedFiles.set(
                                expression,
                                candidates.flatMap((candidate) =>
                                    candidate.output
                                        ? [
                                              packagedFetchedFile(
                                                  { options },
                                                  candidate.logicalSource,
                                              ),
                                          ]
                                        : [],
                                ),
                            );
                            reachFeature(
                                "platform:packaged-fetch",
                                expression.node,
                            );
                            storeSpellings.set(expression, {
                                kind: "packaged-fetch",
                                cpp: (selected) =>
                                    packagedFetchCpp(
                                        { cppString: stringLiteral, options },
                                        selected,
                                        candidates,
                                    ),
                            });
                        },
                        () => undefined,
                    );
                // Reached once absorption is known (`intrinsicDemands`).
                intrinsicDemands.push({ fn, expression, name });
            },
            (statement) => {
                if (statement.kind === "expression") {
                    const value = unview(statement.value);
                    discardedCalls.add(
                        value.kind === "await" ? unview(value.value) : value,
                    );
                }
                const initializer =
                    statement.kind === "declare" && statement.initializer
                        ? unview(statement.initializer)
                        : undefined;
                if (
                    statement.kind === "declare" &&
                    initializer?.kind === "property" &&
                    initializer.name === "children" &&
                    engineHandleKind(unview(initializer.object).type)
                )
                    childrenAliases.set(
                        statement.local,
                        unview(initializer.object),
                    );
            },
        );
    for (const [fn, sites] of [
        ...localCalledFunctions(program),
        ...passedFieldCalledFunctions(program),
    ]) {
        calledDirectly.add(fn);
        callSites.set(fn, sites);
    }
    // Each parameter typed as any scene node that every call passes one
    // kind of node (`sceneNodeKinds`).
    const nodeParameterKinds = new Map<IrLocal, "mesh" | "transform-node">();
    for (const fn of program.functions)
        for (const { local } of fn.parameters) {
            if (engineHandleKind(local.type) !== "scene-node") continue;
            const kinds = sceneNodeKinds(local);
            if (kinds?.length === 1) nodeParameterKinds.set(local, kinds[0]!);
        }
    // Each parameter of an object type naming no engine object, a property
    // of which the program reads, that every call passes one kind of engine
    // object (`passedKnown`): emission reads it as that object. Passed
    // another engine object it refuses, as emission spells an engine
    // object's properties by its type. One typed `unknown` or `any` reads
    // through the guards that narrow it.
    const passedHandleParameters = new Map<
        IrLocal,
        NonNullable<ReturnType<typeof engineHandleKind>>
    >();
    for (const fn of program.functions)
        for (const { local } of fn.parameters) {
            const declared = checker.getNonNullableType(local.type);
            if (
                local.type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) ||
                unionMembers(declared).some(
                    (each) => engineHandleKind(each) !== undefined,
                ) ||
                !propertyReadLocals().has(local)
            )
                continue;
            const passed = passedKnown(local, (argument) =>
                engineHandleKind(checker.getNonNullableType(argument.type)),
            );
            if (passed.every((each) => each === undefined)) continue;
            const [kind, ...others] = new Set(passed);
            if (kind !== undefined && others.length === 0 && !local.reassigned)
                passedHandleParameters.set(local, kind);
            else
                refuse(
                    local.declaration,
                    "An engine object passed to a parameter whose type names no engine object, a property of which is read, is not spelled yet where its calls pass other values too: emission spells an engine object's properties by its type.",
                );
        }
    // A scene node's `children` read is a copy of its list (the IR
    // runtime's `scene_node_children_value`): the list changes only by a
    // push of one child, as a statement, onto a mesh's or a transform
    // node's own list (`CHILD_PUSH`); any other change of such a list
    // refuses, never a copy changed in its place.
    for (const value of childrenWrites)
        refusalUnit(
            value.node,
            () => {
                const owner = childrenMutation(value, childrenAliases);
                if (!owner) return;
                // A union holding an engine object (`Mesh | SceneNode`)
                // reads its list as a copy too, its kind the run's.
                if (!engineHandleKind(owner.type)) {
                    if (
                        owner.type.isUnion() &&
                        owner.type.types.some((each) => engineHandleKind(each))
                    )
                        refuse(value.node, RUNTIME_KIND_CHILD_PUSH_REFUSAL);
                    return;
                }
                // A parameter typed as any scene node, of the one kind
                // every call passes (`nodeParameterKinds`).
                const kinds = sceneNodeKinds(owner);
                const kind = kinds?.length === 1 ? kinds[0] : undefined;
                const pushed = childPush(value) && discardedCalls.has(value);
                if (pushed && !kind)
                    refuse(value.node, RUNTIME_KIND_CHILD_PUSH_REFUSAL);
                if (pushed && kind) {
                    for (const feature of CHILD_PUSH.features(kind))
                        reachFeature(feature, value.node);
                    return;
                }
                refuse(
                    value.node,
                    "A scene node's children list changed other than by a push of one child, as a statement, onto a mesh's or a transform node's own list is not reached yet: the program reads the list as a copy.",
                );
            },
            () => undefined,
        );
    /** Whether the program calls `fn` at one site, and takes it as a value nowhere. */
    const calledOnce = (fn: IrFunction): boolean =>
        callers.get(fn)?.length === 1 && !referenced.has(fn);
    // A realm program runs as the entry compiler's window application:
    // its event loop and workers, the window its engine renders into, and
    // the RmlUi document that window hosts.
    if (facts.realm) {
        realmFrame = true;
        for (const feature of REALM_FEATURES)
            reachFeature(
                feature,
                facts.entryWrapper?.declaration ?? sourceFile,
            );
        realmFrame = false;
    }
    body(program.entry);
    // A worker module's message listeners on its global (`self`), each a
    // function literal: the worker's run once its parent posts, followed
    // in order after the module's own code, as the entry compiler
    // activates them.
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind !== "call" ||
                value.callee.kind !== "intrinsic" ||
                value.callee.name !==
                    "EventTarget.prototype.addEventListener" ||
                !value.callee.receiver ||
                !isWorkerGlobal(value.callee.receiver) ||
                generationValue(value.arguments[0]?.value ?? value) !==
                    "message"
            )
                return;
            const listener =
                value.arguments[1] && !value.arguments[1].spread
                    ? unview(value.arguments[1].value)
                    : undefined;
            if (listener?.kind !== "closure") return;
            workerListener = listener.function;
            try {
                follow(listener.function, [], [], value.node);
            } finally {
                workerListener = undefined;
            }
        });
    // A function followed per call path ran in order at each call it
    // followed; one also called out of run order is walked out of run
    // order at every call (`engineReach` runs again).
    for (const fn of followed)
        if (
            !calledOnce(fn) &&
            (callSites.get(fn) ?? []).some((call) => !followedCalls.has(call))
        )
            mixed.push(fn);
    // The functions run order did not follow, each after the callers
    // whose call sites bind its parameters. A function no run reaches
    // (`runningFunctions`: a module's export the program does not use)
    // never runs.
    const runs = runningFunctions(program);
    const deferred = new Set(
        program.functions.filter(
            (fn) =>
                fn !== program.entry &&
                fn !== facts.entryWrapper &&
                !followed.has(fn) &&
                runs.has(fn),
        ),
    );
    for (;;) {
        const waiting = [...deferred];
        const next =
            waiting.find((fn) =>
                (callers.get(fn) ?? []).every(
                    (caller) => !deferred.has(caller),
                ),
            ) ?? waiting[0];
        if (!next) break;
        deferred.delete(next);
        reachUnorderedFunction(next);
    }
    // A glTF group's field, wherever it is stored (the writer runs at run
    // time). A group run order bound to a property one is its manager's,
    // which emission spells; another the reach does not tell apart from a
    // property group by its pinned type, where the program has those.
    for (const stored of groupFieldStores)
        refusalUnit(
            undefined,
            () => {
                if (stored.target.kind !== "property") return;
                const { name, object } = stored.target;
                if (boundValue(object)?.kind === "property-animation-group")
                    return;
                if (stored.operator !== undefined)
                    refuse(
                        stored.node,
                        `Compound assignment is not supported for ${name}.`,
                    );
                if (propertyGroups)
                    refuse(
                        stored.node,
                        `${name} in a program with property animation groups is not reached yet.`,
                    );
                for (const feature of gltfGroupFieldStore(name)?.features ?? [])
                    reachFeature(feature, stored.node);
            },
            () => undefined,
        );

    // A created <style> element's text is its sheet, lowered at generation
    // as the entry compiler lowers it (`UiStyleLowering`): the element held
    // in a local from its creation, or in a field every store of which
    // creates one (`fieldElementTag`), which its text's stores name.
    const heldCreations = new Set<IrExpression>();
    /** The tag of the element a field read holds (`fieldElementTag`). */
    const heldFieldTag = (object: IrExpression): string | undefined => {
        const read = unview(object);
        return read.kind === "property"
            ? fieldElementTag(program, read.name)
            : undefined;
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "property" &&
                    fieldElementTag(program, expression.target.name) !==
                        undefined
                )
                    heldCreations.add(unview(expression.value));
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    !statement.local.reassigned
                )
                    heldCreations.add(unview(statement.initializer));
            },
        );
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "call" &&
                expression.callee.kind === "intrinsic" &&
                CREATE_ELEMENT.includes(expression.callee.name) &&
                !heldCreations.has(expression)
            ) {
                const [tag] = expression.arguments;
                const known =
                    tag && !tag.spread ? unview(tag.value) : undefined;
                if (
                    known?.kind === "constant" &&
                    typeof known.value === "string" &&
                    known.value.toLowerCase() === "style"
                )
                    refuse(
                        expression.node,
                        "A created <style> element held other than in a local from its creation is not reached yet.",
                    );
            }
            // A known style attribute, lowered as the entry compiler lowers
            // one (`lowerUiAttributeLiteral`).
            if (
                expression.kind === "call" &&
                expression.callee.kind === "intrinsic" &&
                expression.callee.name === "Element.prototype.setAttribute"
            ) {
                const [name, value] = expression.arguments;
                const attribute =
                    name && !name.spread
                        ? generationValue(name.value)
                        : undefined;
                const known =
                    value && !value.spread
                        ? generationValue(value.value)
                        : undefined;
                if (
                    typeof attribute === "string" &&
                    attribute.toLowerCase() === "style" &&
                    typeof known === "string"
                )
                    storeSpellings.set(expression, {
                        kind: "style-attribute",
                        declarations: uiStyles.lowerUiAttributeLiteral(
                            "style",
                            known,
                            value!.value.node,
                        ),
                    });
                return;
            }
            if (
                expression.kind !== "assign" ||
                expression.target.kind !== "property"
            )
                return;
            // A style's `cssText`, the element's style attribute: each string
            // generation knows it may store, lowered as a known one is.
            if (
                domViewOf(expression.target.object) === "style" &&
                expression.target.name === "cssText" &&
                expression.operator === undefined
            ) {
                const sources = stringsOf(expression.value);
                if (sources)
                    storeSpellings.set(expression, {
                        kind: "lowered-alternatives",
                        alternatives: sources.map((source) => ({
                            source,
                            lowered: uiStyles.lowerUiAttributeLiteral(
                                "style",
                                source,
                                expression.value.node,
                            ),
                        })),
                    });
                // A template of run-time operands: its known text lowered
                // with a hole for each (`lowerUiStyleTemplate`).
                const flat =
                    sources === undefined
                        ? flatString(
                              expression.value,
                              UiStyleLowering.uiStyleHole,
                          )
                        : undefined;
                if (flat)
                    storeSpellings.set(expression, {
                        kind: "lowered-flat",
                        style: true,
                        chunks: uiStyles.lowerUiStyleTemplate(
                            flat.source,
                            new Set(
                                flat.substitutions.flatMap((each, index) =>
                                    holdsOnly(each.type, ["number"])
                                        ? [index]
                                        : [],
                                ),
                            ),
                            expression.value.node,
                        ),
                        substitutions: flat.substitutions,
                    });
                return;
            }
            // A known value of a style property the entry compiler audits
            // at generation (`auditsUiStyleValue`), audited here too.
            if (domViewOf(expression.target.object) === "style") {
                const native = nativeUiStyleProperty(expression.target.name);
                const known =
                    expression.operator === undefined
                        ? generationValue(expression.value)
                        : undefined;
                if (
                    auditsUiStyleValue(native) &&
                    typeof known === "string" &&
                    known !== ""
                ) {
                    uiStyles.auditUiStyleDeclarations(
                        `${native}:${known}`,
                        expression.value.node,
                    );
                    storeSpellings.set(expression, {
                        kind: "audited-style",
                    });
                }
                return;
            }
            // An img's src: every source the store may select packaged, as
            // the entry compiler's `emitUiImageSource` packages them; the
            // store sets the source the run selects. A store whose sources
            // generation cannot find is refused where it is spelled.
            const sources =
                expression.target.name === "src" &&
                expression.operator === undefined &&
                elementTypeTag(expression.target.object.type) === "img"
                    ? imageSources(expression.value)
                    : undefined;
            if (sources) {
                for (const source of sources)
                    assetRegistry.registerImageSource(source);
                const known = generationValue(expression.value);
                storeSpellings.set(expression, {
                    kind: "image-source",
                    ...(typeof known === "string"
                        ? {
                              literal: uiStyles.lowerUiAttributeLiteral(
                                  "src",
                                  known,
                                  expression.value.node,
                              ),
                          }
                        : {}),
                });
                return;
            }
            if (
                (expression.target.name !== "textContent" &&
                    expression.target.name !== "innerText") ||
                (createdElementTag(expression.target.object) ??
                    heldFieldTag(expression.target.object)) !== "style"
            )
                return;
            const sheet =
                expression.operator === undefined
                    ? generationValue(expression.value)
                    : undefined;
            if (typeof sheet !== "string")
                refuse(
                    expression.value.node,
                    "A <style> element's text is a sheet generation knows here, stored whole.",
                );
            const lowered = uiStyles.lowerUiStyleSheet(sheet, expression.node);
            storeSpellings.set(expression, {
                kind: "style-sheet",
                statements: (engine, element) =>
                    uiStyles.uiStyleSheetCpp(engine, element, lowered),
            });
        });
    // A gamepad's snapshot (`gamepad_value`) holds the members the
    // platform answers: a read of another refuses.
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "property") return;
            const owner = libraryName(
                checker.getNonNullableType(expression.object.type),
            );
            const members = owner ? GAMEPAD_MEMBERS.get(owner) : undefined;
            if (members && !members.includes(expression.name))
                refuse(
                    expression.node,
                    `A ${owner}'s ${expression.name} is not read yet: its snapshot holds ${members.join(", ")}.`,
                );
        });
    // A list literal holding lights, data the run may add them from: each
    // light's slot its index in it, as the entry compiler's
    // (`recordDataLightSlot`); one only an unread local holds is none.
    const readLocals = new Set<IrLocal>();
    const unreadHeld = new Set<IrExpression>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "local")
                    readLocals.add(expression.local);
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    unreadHeld.add(unview(statement.initializer));
            },
        );
    for (const fn of program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    readLocals.has(statement.local)
                )
                    unreadHeld.delete(unview(statement.initializer));
            },
        );
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "array" || unreadHeld.has(expression))
                return;
            expression.elements.forEach((element, index) => {
                const light = element.spread
                    ? undefined
                    : runtimeValue(element.value);
                if (light?.kind === "light")
                    sceneManifest.recordDataLightSlot(light.value, index);
            });
        });
    // A node or element interface's `instanceof` tests a native DOM target
    // (`domInstanceOfCpp`), as the entry compiler reaches it.
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            const right =
                expression.kind === "binary" &&
                expression.operator === "instanceof"
                    ? unview(expression.right)
                    : undefined;
            if (
                right?.kind === "global" &&
                domInstanceOfCpp(right.name, "") !== undefined
            ) {
                reachFeature("input:dom", expression.node);
                reachFeature("ui:rml", expression.node);
            }
        });
    reachInnerMarkup(program, {
        checker,
        storeSpellings,
        location: {
            realm: facts.realm,
            runtime: options.runtimeLocationSearch === true,
            linkNavigation: (engine) =>
                linkNavigationInstallCpp(engine, options),
            hostTags: hostUiTags(options.hostPage?.hostUi),
        },
        lowering: (store, firstId) =>
            ({
                firstId,
                fail: (message) =>
                    refuse(store.node, `Native UI innerHTML ${message}`),
                registerImageSource: (source) =>
                    assetRegistry.registerImageSource(source),
                lowerUiAttributeLiteral: (name, value) =>
                    uiStyles.lowerUiAttributeLiteral(name, value, store.node),
                reachFeature: (feature) => reachFeature(feature, store.node),
            }) satisfies UiStaticMarkupContext,
    });

    /**
     * The host page's markup (`hostUiCpp`, as the entry compiler lowers it)
     * on its engine's document: a realm's is the window's, made before the
     * entry runs, under the ids it looks its primary canvas up by; the scene
     * engine's is made once the engine is created, which binds its surface
     * to the page's canvas its createEngine looks up.
     */
    const page = options.hostPage;
    const hostPage = (): { lines: string[]; surface: boolean } => {
        if (page?.hostUi && !facts.realm && !facts.engine)
            refuse(
                sourceFile,
                "A host page's markup in a program without an engine or a document realm is not lowered by the IR pipeline yet.",
            );
        if (!page?.hostUi && !facts.primaryCanvasIds.length)
            return { lines: [], surface: false };
        const engine = facts.realm
            ? WINDOW_DOCUMENT_ENGINE_CPP
            : STORED_ENGINE_CPP;
        if (page?.hostUi) reachFeature("ui:rml", sourceFile);
        // A presentation host presents its primary canvas (the entry
        // compiler's `primaryPresentationCanvas`).
        if (facts.presentationHost)
            for (const feature of [
                "ui:rml",
                "backend:sdl",
                "renderer:canvas",
            ] as const)
                reachFeature(feature, sourceFile);
        let temporaries = 0;
        const lines = hostUiCpp({
            page,
            engine,
            primaryIds: facts.primaryCanvasIds,
            styles: uiStyles,
            cppString: stringLiteral,
            allocateTemporaryCppName: (label) => `${label}_${++temporaries}`,
            failAtFile: (message) => refuse(sourceFile, message),
            registerImageSource: (source) =>
                assetRegistry.registerImageSource(source),
            requireRetainedVideo: () =>
                refuse(
                    sourceFile,
                    "A host page's video element is not lowered by the IR pipeline yet.",
                ),
            // A link of this browsing context navigates: in a window
            // application, whose page then reads its location at run time.
            linkNavigationCpp: () => {
                if (!facts.realm)
                    refuse(
                        sourceFile,
                        "A navigation of the window (a host page's link) outside a window application is not reached yet.",
                    );
                if (options.runtimeLocationSearch !== true)
                    throw new RuntimeSearchParamsRequired(true);
                return linkNavigationInstallCpp(engine, options);
            },
            // A startup script's function, which the page runs at the
            // script's parser position (`IrProgram.startup`).
            startup: page?.startup?.length
                ? (fileName) => {
                      const script = program.startup.find(
                          (fn) =>
                              resolvePath(
                                  fn.declaration.getSourceFile().fileName,
                              ) === resolvePath(fileName),
                      );
                      if (!script)
                          refuse(
                              sourceFile,
                              `Missing page startup script '${fileName}'.`,
                          );
                      return [`bbl_program::${functionCppName(script)}();`];
                  }
                : undefined,
        }).map((line) => line.trimStart());
        const tags = hostUiTags(page?.hostUi);
        if (facts.realm || ![...tags.values()].includes("canvas"))
            return { lines, surface: false };
        const hosted = [
            ...engineCanvasIds(
                irPrimaryCanvasContext(
                    compilerProgram,
                    checker,
                    sourceFile,
                    page,
                ),
            ),
        ].filter((id) => tags.has(id));
        const [id, ...others] = hosted;
        if (id === undefined) return { lines, surface: false };
        if (others.length > 0)
            refuse(
                sourceFile,
                "An engine surface looked up among several host page elements is not lowered by the IR pipeline yet.",
            );
        if (tags.get(id) !== "canvas")
            refuse(
                sourceFile,
                "An engine surface requires a retained canvas element.",
            );
        reachFeature("renderer:surface", sourceFile);
        for (const site of sceneRegistrations)
            for (const feature of SURFACE_SCENE_REGISTRATION.features)
                reachFeature(feature, site);
        const canvas = "host_ui_surface";
        return {
            lines: [
                ...lines,
                `const auto ${canvas} = bbl::ui_get_element_by_id(${engine}, ${stringLiteral(id)});`,
                ...surfaceCanvasBindingCpp(engine, canvas),
            ],
            surface: true,
        };
    };
    const hostPageMarkup = refusalUnit(sourceFile, hostPage, () => ({
        lines: [],
        surface: false,
    }));

    // A setter on a profiled PBR material stamps every material of its
    // creation: reached where each is made, and nowhere else.
    for (const [name, stamp] of profiledStamps) {
        const made = profiledPbrMaterials.get(stamp.index) ?? new Set();
        if (
            made.has(undefined) ||
            stamp.runs.has(undefined) ||
            made.size !== stamp.runs.size ||
            [...made].some((where) => !stamp.runs.has(where))
        )
            refuse(
                stamp.node,
                `${name.split("\0")[0]} on one of the PBR materials a creation at run time makes is not reached yet: their record is the profile they all share.`,
            );
    }
    for (const call of unstoredAreaLightImages)
        refuse(
            call.node,
            "A processed area-light image other than stored to a light's emissionTexture is not spelled yet.",
        );
    const absorbed = absorbedFunctions(program, [
        ...prepared.keys(),
        ...consumedOptions,
    ]);
    for (const { fn, expression, name } of intrinsicDemands)
        if (name !== undefined && !absorbed.has(fn))
            // A refusal of one call's features is that call's.
            refusalUnit(
                expression.node,
                () => {
                    // A method of the engine's surface canvas outside a
                    // realm runs on the engine, no document's
                    // (`eraseSurfaceCanvases`).
                    const receiver =
                        expression.kind === "call" &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.receiver
                            ? unview(expression.callee.receiver)
                            : undefined;
                    const surface =
                        !facts.realm &&
                        !hostPageMarkup.surface &&
                        receiver?.kind === "local" &&
                        facts.surfaceCanvases.has(receiver.local);
                    for (const feature of INTRINSIC_FEATURES.get(name) ?? [])
                        if (!surface || feature !== "ui:rml")
                            reachFeature(feature, expression.node);
                    if (expression.kind === "call")
                        for (const feature of intrinsicCallFeatures(
                            name,
                            expression.arguments,
                            checker,
                        ))
                            reachFeature(feature, expression.node);
                    // A decode's decoders, those of the files its bytes may
                    // be (`decodedAudioCodecs`).
                    if (
                        name === "BaseAudioContext.prototype.decodeAudioData" &&
                        expression.kind === "call"
                    )
                        for (const codec of decodedAudioCodecs(
                            fetchedBytesFiles(expression.arguments[0]?.value),
                            options.fileName,
                        ))
                            reachFeature(
                                `audio:decode-${codec}`,
                                expression.node,
                            );
                },
                () => undefined,
            );
    // An ungated realm program the entry compiler runs as a plain engine
    // program (no operation of its own needs an application realm) would
    // capture the window's first frame, before its entry draws.
    if (facts.ungatedAwait && !operationRealm)
        refuse(
            facts.ungatedAwait,
            "An engine program kept asynchronous past an await the IR does not settle, without a canvas ready gate, is not reached yet: its window realm's capture would precede its first drawn frame.",
        );
    // A trial `engineReach` runs again leaves the program as it found it.
    if (mixed.length === 0) eraseGenerated();
    sceneManifest.settle();
    // The KTX2 images the program's packaged bytes hold, where a load
    // selects one by content (`demandContentImages`), as the entry
    // compiler packages them once its walk is done.
    assetRegistry.registerContentImages();

    const positions = (nodes: readonly ts.Node[]): Set<number> =>
        new Set(nodes.map((node) => node.pos));
    // A program drawing from `Math.random` draws from the seeded JS
    // generator (`random_js`), as a live pure-2D binding does.
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Math.random"
            )
                jsRandomReached = true;
        });
    return {
        features,
        featureSites,
        sceneManifest,
        assets,
        assetPayloads,
        prepared,
        callbacks,
        preparedCalls,
        heldResults,
        runtimeMeshes,
        storeSpellings,
        taskTextures,
        taskTargets,
        engineMsaaSamples,
        engineCreation,
        hostUi: hostPageMarkup.lines,
        pageSurface: hostPageMarkup.surface,
        absorbed: absorbedFunctions(program, [
            ...prepared.keys(),
            ...consumedOptions,
        ]),
        nodeParameterKinds,
        passedHandleParameters,
        keyedStores,
        jsRandomReached,
        adaptations: (ordered) =>
            compileAdaptations(
                {
                    hasMainEntry: facts.entryWrapper !== undefined,
                    erasedBrowserExpressions: positions(facts.erasedBrowser),
                    erasedBrowserInstrumentation: new Set(),
                    unwrappedAwaitExpressions: positions(facts.settledAwaits),
                    jsDataReached: false,
                    fileReaderReached: false,
                    jsRandomReached,
                    browserTextureFunctions: new Set(bakedTextures.producers),
                    executedVideoFunctions: bakedVideoProducers,
                    canvasReadbackFunctions: new Set(bakedReadbacks.producers),
                    defaultRenderTaskAdapted: false,
                    options: {},
                    assets,
                    sceneManifest,
                    ui: { styles: uiStyles },
                },
                ordered,
            ),
    };
}

/**
 * `createSprite2DLayer`'s options struct from options generation knows,
 * over the pin's defaults, its custom shader the descriptor value spelled
 * where the run holds it (`spriteCustomShaderFields`); a view refuses.
 */
function sprite2DLayerOptions(value: IrExpression): {
    readonly cpp: (
        descriptor: string | undefined,
        field: (name: string) => string,
    ) => string;
    readonly depth: string;
    readonly customShader?: IrExpression;
    readonly runtime: readonly string[];
} {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const { known, blend, customShader, runtime } = spriteFactoryOptions(
        value,
        "createSprite2DLayer",
        "sprite",
        ["capacity", "opacity", "visible", "order", "depth", "layerZ", "pivot"],
        ["capacity", "opacity", "order", "layerZ"],
    );
    const number = (
        name: "capacity" | "opacity" | "order" | "layerZ",
        precision: "float" | "double",
        field: (name: string) => string,
    ) => {
        // A number only the run knows, converted as the pin's field holds it.
        if (runtime.includes(name))
            return {
                [name]:
                    precision === "float"
                        ? `static_cast<float>(${field(name)})`
                        : field(name),
            };
        const value = known[name];
        if (value === undefined) return {};
        if (typeof value !== "number")
            return fail(`createSprite2DLayer's ${name} takes a number.`);
        return {
            [name]:
                precision === "float"
                    ? floatLiteral(value)
                    : doubleLiteral(value),
        };
    };
    const visible = known.visible;
    if (visible !== undefined && typeof visible !== "boolean")
        fail("createSprite2DLayer's visible takes a boolean.");
    const pivot =
        known.pivot === undefined ? undefined : numberLanes(known.pivot, 2);
    if (known.pivot !== undefined && !pivot)
        fail("createSprite2DLayer's pivot takes two numbers.");
    const defaults = sprite2DLayerDefaults();
    const depth = known.depth ?? defaults.depth;
    if (typeof depth !== "string")
        return fail("createSprite2DLayer's depth takes a string.");
    const blendCpp =
        blend ?? pinnedDefaultBlendCpp("sprite", defaults.blendMode, fail);
    const depthCpp = tableEntry(
        { fail: (_node, message) => fail(message) },
        spriteDepthMode,
        depth,
        site,
    );
    const cpp = (
        descriptor: string | undefined,
        field: (name: string) => string,
    ) =>
        sprite2DLayerOptionsCpp({
            ...number("capacity", "double", field),
            blend: blendCpp,
            ...number("opacity", "float", field),
            ...(typeof visible === "boolean"
                ? { visible: String(visible) }
                : {}),
            ...number("order", "float", field),
            depth: depthCpp,
            ...number("layerZ", "double", field),
            ...(pivot ? { pivot: pivot.map(doubleLiteral) } : {}),
            ...spriteCustomShaderFields(descriptor),
        });
    return {
        cpp,
        depth,
        runtime,
        ...(customShader === undefined ? {} : { customShader }),
    };
}

/**
 * A sprite or billboard factory's options: a `blendMode` naming one of
 * the pin's `family` descriptor exports, with the feature it reaches
 * (`blendDescriptorFeature`), and the `names` options as values
 * generation knows; any other option refuses.
 */
function spriteFactoryOptions(
    value: IrExpression,
    operation: string,
    family: "sprite" | "billboard",
    names: readonly string[],
    runtimeNumbers: readonly string[] = [],
): {
    known: Record<string, GenerationValue>;
    /** The `runtimeNumbers` options only the run knows, each a number. */
    runtime: string[];
    blend?: string;
    feature?: Feature;
    customShader?: IrExpression;
} {
    const site = value.node;
    const object = unview(value);
    if (object.kind !== "object")
        return refuse(
            site,
            `${operation}'s options are an object literal here.`,
        );
    const fail = (message: string): never => refuse(site, message);
    let blend: string | undefined;
    let feature: Feature | undefined;
    let customShader: IrExpression | undefined;
    const known: Record<string, GenerationValue> = {};
    const runtime: string[] = [];
    for (const [index, field] of object.layout.fields.entries()) {
        const part = object.fields[index];
        if (!part) continue;
        // A descriptor value the run holds (`spriteCustomShaderFields`).
        if (field.name === "customShader") {
            customShader = part;
            continue;
        }
        if (field.name === "blendMode") {
            const name = engineConstantName(part);
            if (name === undefined)
                return fail(
                    `${operation}'s blendMode names a pinned descriptor here.`,
                );
            blend = blendModeCpp(family, name, fail);
            const named = parseBlendExport(name);
            feature = named && blendDescriptorFeature(named);
            continue;
        }
        if (!names.includes(field.name))
            fail(`${operation}'s '${field.name}' is not reached yet.`);
        const knownPart = generationValue(part);
        if (
            knownPart === UNKNOWN_AT_GENERATION &&
            runtimeNumbers.includes(field.name) &&
            holdsOnly(part.type, ["number"])
        ) {
            runtime.push(field.name);
            continue;
        }
        if (knownPart === UNKNOWN_AT_GENERATION)
            return fail(
                `${operation}'s ${field.name} is not a value generation knows here.`,
            );
        known[field.name] = knownPart;
    }
    return {
        known,
        runtime,
        ...(blend === undefined ? {} : { blend }),
        ...(feature === undefined ? {} : { feature }),
        ...(customShader === undefined ? {} : { customShader }),
    };
}

/**
 * A billboard system factory's options struct from options generation
 * knows, over the pin's defaults, its custom shader the descriptor value
 * spelled where the run holds it (`spriteCustomShaderFields`), and the
 * feature its blend mode reaches.
 */
function billboardSystemOptions(
    value: IrExpression,
    operation: string,
): {
    readonly cpp: (descriptor: string | undefined) => string;
    readonly feature?: Feature;
    readonly customShader?: IrExpression;
} {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const { known, blend, feature, customShader } = spriteFactoryOptions(
        value,
        operation,
        "billboard",
        ["capacity", "opacity", "visible", "order", "alphaCutoff"],
    );
    const number = (name: "capacity" | "opacity" | "order" | "alphaCutoff") => {
        const field = known[name];
        if (field === undefined) return {};
        if (typeof field !== "number")
            return fail(`${operation}'s ${name} takes a number.`);
        return { [name]: floatLiteral(field) };
    };
    const visible = known.visible;
    if (visible !== undefined && typeof visible !== "boolean")
        fail(`${operation}'s visible takes a boolean.`);
    const blendCpp =
        blend ??
        pinnedDefaultBlendCpp(
            "billboard",
            billboardSystemDefaults().blendMode,
            fail,
        );
    const cpp = (descriptor: string | undefined) =>
        billboardSystemOptionsCpp({
            ...number("capacity"),
            blend: blendCpp,
            ...number("opacity"),
            ...(typeof visible === "boolean"
                ? { visible: String(visible) }
                : {}),
            ...number("order"),
            ...number("alphaCutoff"),
            ...spriteCustomShaderFields(descriptor),
        });
    return {
        cpp,
        ...(feature === undefined ? {} : { feature }),
        ...(customShader === undefined ? {} : { customShader }),
    };
}

/** A typed uniform of a shader material whose default only the run knows (`sceneShaderMaterial`). */
interface RuntimeShaderDefault {
    readonly index: number;
    readonly name: string;
    readonly components: number;
    readonly lifted: boolean;
}

/**
 * A scene-local shader material's program from options generation knows
 * (`reachSceneShaderProgram`, the entry compiler's owner); the options
 * the reach does not follow yet (samplers, external textures, storage
 * buffers, an explicit blend) refuse.
 */

function sceneShaderMaterial(
    sceneManifest: SceneManifestRecorder,
    value: IrExpression,
    reads: boolean,
): {
    readonly name: string;
    readonly id: number;
    readonly transmissive: boolean;
    /**
     * The typed uniforms whose default only the run knows: their place in
     * the uniforms literal, their name and lane count, and whether the
     * entry is a lifted uniform's value itself (`liftedUniformName`).
     */
    readonly runtimeDefaults: readonly RuntimeShaderDefault[];
} {
    const site = value.node;
    const object = unview(value);
    if (object.kind !== "object")
        return refuse(
            site,
            "createShaderMaterial's options are an object literal here.",
        );
    const fail = (message: string): never => refuse(site, message);
    const known: Record<string, GenerationValue> = {};
    /** The uniforms literal's entries whose `defaultValue` only the run knows. */
    const runtimeDefaultEntries = new Set<number>();
    /** Those of them that are a lifted uniform's value (`liftedUniformName`). */
    const liftedEntries = new Set<number>();
    for (const [index, field] of object.layout.fields.entries()) {
        const part = object.fields[index];
        if (!part) continue;
        if (!SHADER_MATERIAL_OPTIONS_REACHED.includes(field.name))
            fail(`createShaderMaterial's '${field.name}' is not reached yet.`);
        const uniforms =
            field.name === "uniforms"
                ? runtimeDefaultUniforms(
                      part,
                      runtimeDefaultEntries,
                      liftedEntries,
                  )
                : undefined;
        if (uniforms) {
            known[field.name] = uniforms;
            continue;
        }
        const knownPart = generationValue(part);
        // The pin carries a name onto the material without reading it
        // back: one generation does not know names the program by its
        // position (`reachSceneShaderProgram`), its evaluation, which the
        // prepared options drop, running no code (`reads`: the program's
        // accessors).
        if (
            knownPart === UNKNOWN_AT_GENERATION &&
            field.name === "name" &&
            !hasEffects(part, reads)
        )
            continue;
        if (knownPart === UNKNOWN_AT_GENERATION)
            return refuse(
                part.node,
                `createShaderMaterial's ${field.name} is not a value generation knows here.`,
            );
        known[field.name] = knownPart;
    }
    const text = (name: string): string | undefined => {
        const field = known[name];
        if (field === undefined || typeof field === "string") return field;
        return fail(`createShaderMaterial's ${name} takes a string.`);
    };
    const flag = (name: string, fallback: boolean): boolean => {
        const field = known[name];
        if (field === undefined) return fallback;
        if (typeof field === "boolean") return field;
        return fail(`createShaderMaterial's ${name} takes a boolean.`);
    };
    const vertexSource = text("vertexSource");
    const fragmentSource = text("fragmentSource");
    const attributes = known.attributes;
    if (
        vertexSource === undefined ||
        fragmentSource === undefined ||
        attributes === undefined
    )
        return fail(
            "Shader material requires vertexSource, fragmentSource, and attributes.",
        );
    if (!vertexSource || !fragmentSource)
        fail("Shader vertexSource and fragmentSource must be nonempty.");
    if (
        !Array.isArray(attributes) ||
        !attributes.every((each) => typeof each === "string")
    )
        return fail("createShaderMaterial's attributes are a list of strings.");
    validateShaderAttributes(attributes, fail);
    const uniformDefaults: CompiledShaderUniformDefault[] = [];
    const runtimeDefaults: RuntimeShaderDefault[] = [];
    const uniformList = knownList(known.uniforms ?? []);
    if (!uniformList)
        return fail("createShaderMaterial's uniforms are a list.");
    const uniforms = uniformList.map((entry, index): string => {
        if (typeof entry === "string") return entry;
        if (!isKnownRecord(entry))
            return fail(
                "Shader uniforms must be string or typed object literals.",
            );
        for (const name of Object.keys(entry))
            if (!["name", "type", "defaultValue"].includes(name))
                fail(
                    "Typed shader uniforms support name, type, and defaultValue.",
                );
        const { name, type, defaultValue } = entry;
        if (typeof name !== "string" || typeof type !== "string")
            return fail("Typed shader uniforms require name and type.");
        const runtimeDefault = runtimeDefaultEntries.has(index);
        const { signature, components } = typedShaderUniform(
            name,
            type,
            defaultValue !== undefined || runtimeDefault,
            fail,
        );
        if (runtimeDefault)
            runtimeDefaults.push({
                index,
                name,
                components,
                lifted: liftedEntries.has(index),
            });
        else if (defaultValue !== undefined) {
            const lanes = Array.isArray(defaultValue)
                ? defaultValue
                : [defaultValue];
            const values = lanes.filter(
                (lane): lane is number => typeof lane === "number",
            );
            if (values.length !== lanes.length || values.length !== components)
                fail(
                    `Shader uniform default '${name}' is ${components} number(s) generation knows here.`,
                );
            uniformDefaults.push({ name, values });
        }
        return signature;
    });
    // One namespace across the generated uniform and define names.
    const generatedNames = new Set(
        uniforms.map((signature) => {
            const separator = signature.indexOf(":");
            return separator < 1 ? signature : signature.slice(0, separator);
        }),
    );
    // Each sampler a name or a typed declaration, as the entry compiler
    // reads them (`shaderSamplerSampleType`, `shaderSamplerViewDimension`).
    const samplerList = knownList(known.samplers ?? []);
    if (!samplerList)
        return fail("createShaderMaterial's samplers are a list.");
    const samplerDeclarations = samplerList.map(
        (entry): CompiledShaderSampler => {
            const declaration =
                typeof entry === "string" ? { name: entry } : entry;
            if (!isKnownRecord(declaration))
                return fail(
                    "Shader samplers must be names or declaration object literals.",
                );
            for (const key of Object.keys(declaration))
                if (
                    ![
                        "name",
                        "sampleType",
                        "viewDimension",
                        "comparison",
                    ].includes(key)
                )
                    fail(
                        `Shader sampler declaration does not support '${key}'.`,
                    );
            const { name, sampleType, viewDimension, comparison } = declaration;
            if (typeof name !== "string")
                return fail("Shader sampler declaration requires a name.");
            if (
                (sampleType !== undefined && typeof sampleType !== "string") ||
                (viewDimension !== undefined &&
                    typeof viewDimension !== "string") ||
                (comparison !== undefined && typeof comparison !== "boolean")
            )
                return fail(
                    "A shader sampler declaration's sampleType and viewDimension are strings, its comparison a boolean.",
                );
            reserveSamplerPair("sampler", name, generatedNames, fail);
            return {
                name,
                sampleType:
                    sampleType === undefined
                        ? comparison
                            ? "depth"
                            : "float"
                        : shaderSamplerSampleType(sampleType, fail),
                viewDimension:
                    viewDimension === undefined
                        ? "2d"
                        : shaderSamplerViewDimension(viewDimension, fail),
                comparison: comparison ?? false,
            };
        },
    );
    checkShaderSamplerCount(samplerDeclarations.length, fail);
    // Each external texture a WGSL name beside its companion, as the entry
    // compiler's `compileShaderExternalTextures` reads them.
    const externalList = knownList(known.externalTextures ?? []);
    if (!externalList)
        return fail("createShaderMaterial's externalTextures are a list.");
    const externalTextures = externalList.map((entry): string => {
        if (typeof entry !== "string")
            return fail("Shader external textures are names.");
        reserveSamplerPair("external texture", entry, generatedNames, fail);
        return entry;
    });
    checkShaderExternalTextureCount(
        samplerDeclarations.length,
        externalTextures.length,
        fail,
    );
    // Each storage buffer a `{ name, type }` declaration, as the entry
    // compiler's `compileShaderStorageBuffers` checks it.
    const storageList = knownList(known.storageBuffers ?? []);
    if (!storageList)
        return fail("createShaderMaterial's storageBuffers are a list.");
    const storageBuffers = storageList.map((entry) => {
        if (
            !isKnownRecord(entry) ||
            Object.keys(entry).some((key) => key !== "name" && key !== "type")
        )
            return fail(
                "Shader storage-buffer declarations are { name, type } object literals.",
            );
        const { name, type } = entry;
        if (typeof name !== "string" || typeof type !== "string")
            return fail(
                "Shader storage-buffer declaration requires name and type.",
            );
        return shaderStorageBufferDeclaration(
            name,
            type,
            generatedNames,
            fail,
            fail,
        );
    });
    checkShaderStorageBufferCount(storageBuffers.length, fail);
    const declaredDefines = known.defines ?? {};
    if (!isKnownRecord(declaredDefines))
        return fail("createShaderMaterial's defines are an object.");
    const defines = sortShaderDefines(
        Object.entries(declaredDefines).map(([name, define]) => {
            reserveShaderDefine(name, generatedNames, fail);
            if (typeof define !== "boolean" && typeof define !== "number")
                return fail(
                    `Shader material define '${name}' is a boolean or a number.`,
                );
            return { name, value: define };
        }),
    );
    const needAlphaBlending = flag("needAlphaBlending", false);
    const blendMode = text("blendMode") ?? "alpha";
    if (blendMode !== "alpha" && blendMode !== "additive")
        fail(
            `Shader material blendMode must be 'alpha' or 'additive', received '${blendMode}'.`,
        );
    const depthCompare = text("depthCompare");
    if (depthCompare !== undefined)
        tableEntry(
            { fail: (_node, message) => fail(message) },
            shaderDepthCompare,
            depthCompare,
            site,
        );
    const depthBias: { depthBias?: number; depthBiasSlopeScale?: number } = {};
    for (const option of ["depthBias", "depthBiasSlopeScale"] as const) {
        const field = known[option];
        if (field === undefined) continue;
        depthBias[option] = shaderDepthBias(
            option,
            field === null ? 0 : typeof field === "number" ? field : undefined,
            fail,
        );
    }
    const name = text("name");
    const reached = reachSceneShaderProgram(
        { sceneManifest },
        name,
        {
            vertexSource,
            fragmentSource,
            attributes,
            uniforms,
            ...(liftedEntries.size > 0
                ? { liftedUniforms: liftedEntries.size }
                : {}),
            uniformDefaults,
            samplers: samplerDeclarations.map(({ name }) => name),
            samplerDeclarations,
            ...(externalTextures.length > 0 ? { externalTextures } : {}),
            storageBuffers,
            defines,
            needAlphaBlending,
            blendMode: blendMode === "additive" ? "additive" : "alpha",
            needAlphaTesting: flag("needAlphaTesting", false),
            backFaceCulling: flag("backFaceCulling", true),
            depthWrite: flag("depthWrite", !needAlphaBlending),
            ...(depthCompare === undefined ? {} : { depthCompare }),
            ...(known.depthOnlyFragment === undefined
                ? {}
                : { depthOnlyFragment: flag("depthOnlyFragment", false) }),
            ...(known.useThinInstanceColors === undefined
                ? {}
                : {
                      thinInstanceColorOption: flag(
                          "useThinInstanceColors",
                          false,
                      ),
                  }),
            ...depthBias,
        },
        site,
        { name: fail, uniforms: fail },
    );
    return {
        ...reached,
        transmissive: flag("transmissive", false),
        runtimeDefaults,
    };
}

/**
 * A `uniforms` array literal generation knows but for typed entries'
 * `defaultValue`, which the run gives (each index added to `runtime`):
 * its entries, those typed ones without their default; undefined when
 * generation knows it whole or it is another value.
 */
function runtimeDefaultUniforms(
    value: IrExpression,
    runtime: Set<number>,
    lifted: Set<number>,
): GenerationValue | undefined {
    const list = unview(value);
    if (
        list.kind !== "array" ||
        list.elements.some((element) => element.spread) ||
        generationValue(list) !== UNKNOWN_AT_GENERATION
    )
        return undefined;
    const entries: GenerationValue[] = [];
    for (const [index, element] of list.elements.entries()) {
        const known = generationValue(element.value);
        if (known !== UNKNOWN_AT_GENERATION) {
            entries.push(known);
            continue;
        }
        const liftedName = liftedUniformName(element.value);
        if (liftedName !== undefined) {
            runtime.add(index);
            lifted.add(index);
            entries.push({ name: liftedName, type: "f32" });
            continue;
        }
        const entry = unview(element.value);
        if (entry.kind !== "object") return undefined;
        const fields: Record<string, GenerationValue> = {};
        for (const [at, field] of entry.layout.fields.entries()) {
            const part = entry.fields[at];
            if (!part) continue;
            if (field.name === "defaultValue") continue;
            const value = generationValue(part);
            if (value === UNKNOWN_AT_GENERATION) return undefined;
            fields[field.name] = value;
        }
        if (!entry.layout.fields.some((field) => field.name === "defaultValue"))
            return undefined;
        runtime.add(index);
        entries.push(fields);
    }
    return entries;
}

/**
 * What a run-time selection between two materials gives (a case split's
 * creations, `splitCreationCases`): for two shader materials of
 * variants generation knows, the material drawing any of them; undefined
 * for any other pair.
 */
/** A write of a local reading the local itself (`writtenValue`): it adds nothing to the join. */
const SELF_WRITE = Symbol("self-write");

function selectedMaterial(
    left: Reached | undefined,
    right: Reached | undefined,
): Reached | undefined {
    if (left?.kind !== "material" || right?.kind !== "material")
        return undefined;
    const variants = [left.value, right.value].map((value) =>
        value.sceneMaterialSlot === undefined &&
        value.scenePbrMaterialIndex === undefined &&
        value.nodeMaterialIndex === undefined &&
        !value.standardMaterial
            ? shaderVariantsOf(value)
            : undefined,
    );
    if (!variants[0] || !variants[1]) return undefined;
    return {
        kind: "material",
        value: {
            kind: "material",
            cpp: "",
            ...shaderVariantFacts([...variants[0], ...variants[1]]),
        },
    };
}

/** The array methods that read a list, leaving it as it is. */
const LIST_READS: ReadonlySet<string> = new Set(
    [
        "forEach",
        "map",
        "filter",
        "indexOf",
        "includes",
        "some",
        "every",
        "find",
        "findIndex",
        "join",
        "slice",
    ].map((name) => `Array.prototype.${name}`),
);

/** Whether a value is a worker module's global (`self`), in place or through the local it initializes. */
function isWorkerGlobal(value: IrExpression): boolean {
    const global = heldValue(value);
    return global.kind === "global" && global.name === "self";
}

/** The values a program function's `return` statements return. */
function returnedValues(fn: IrFunction): IrExpression[] {
    const returns: IrExpression[] = [];
    walker(
        () => undefined,
        (statement) => {
            if (statement.kind === "return" && statement.value)
                returns.push(statement.value);
        },
    ).block(fn.body);
    return returns;
}

/** The members a gamepad's snapshot holds (`gamepad_value`), by its interface. */
const GAMEPAD_MEMBERS: ReadonlyMap<string, readonly string[]> = new Map([
    ["Gamepad", ["index", "connected", "mapping", "axes", "buttons"]],
    ["GamepadButton", ["pressed", "value"]],
]);

/**
 * The engine operations a function out of run order may make, reached once
 * at their site (`outOfOrderReach`): the scene a game mode builds, and
 * what it builds in it.
 */
const SITE_CONSTRUCTIONS: ReadonlySet<string> = new Set([
    "createSceneContext",
    "createSurface",
    "createArcRotateCamera",
    "createFreeCamera",
    "createBankedFreeCamera",
    "createUtilityLayer",
    "registerUtilityLayer",
    "createHierarchyInstancePool",
    ...Object.keys(SHADOW_GENERATOR_FACTORIES),
]);

/** The `createShaderMaterial` options the IR's engine reach follows. */
const SHADER_MATERIAL_OPTIONS_REACHED: readonly string[] = [
    "name",
    "vertexSource",
    "fragmentSource",
    "attributes",
    "uniforms",
    "samplers",
    "externalTextures",
    "storageBuffers",
    "defines",
    "needAlphaBlending",
    "blendMode",
    "needAlphaTesting",
    "backFaceCulling",
    "depthWrite",
    "depthCompare",
    "depthOnlyFragment",
    "depthBias",
    "depthBiasSlopeScale",
    "transmissive",
    "useThinInstanceColors",
];

/**
 * A `createEffectWrapper` descriptor's record from a descriptor generation
 * knows (`effectWrapperRecord`, `effectBindings`); an explicit blend and a
 * custom vertex stage refuse.
 */
function effectWrapperDescriptor(value: IrExpression) {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const known = generationValue(value);
    if (!isKnownRecord(known))
        return fail(
            "createEffectWrapper's descriptor is not an object generation knows here.",
        );
    for (const name of Object.keys(known))
        if (!["name", "fragmentWGSL", "bindings", "blend"].includes(name))
            fail(`createEffectWrapper's '${name}' is not reached yet.`);
    const { name, fragmentWGSL } = known;
    const bindings = knownList(known.bindings ?? []);
    if (name !== undefined && typeof name !== "string")
        fail("createEffectWrapper's name takes a string.");
    if (typeof fragmentWGSL !== "string")
        return fail("createEffectWrapper requires 'fragmentWGSL'.");
    if (!bindings)
        return fail("createEffectWrapper 'bindings' is an array literal.");
    const entries = bindings.map((entry): EffectBindingEntry => {
        if (!isKnownRecord(entry))
            return fail("An effect binding is an object literal.");
        for (const field of Object.keys(entry))
            if (
                ![
                    "name",
                    "binding",
                    "kind",
                    "uniformByteLength",
                    "textureBinding",
                    "textureSampleType",
                    "viewDimension",
                    "samplerType",
                ].includes(field)
            )
                fail(`An effect binding's '${field}' is not lowered.`);
        const text = (field: string): string | undefined => {
            const part = entry[field];
            if (part === undefined || typeof part === "string") return part;
            return fail(`An effect binding's ${field} takes a string.`);
        };
        const number = (field: string): number | undefined => {
            const part = entry[field];
            if (part === undefined || typeof part === "number") return part;
            return fail(`An effect binding's ${field} takes a number.`);
        };
        const kind = text("kind");
        const binding = number("binding");
        if (kind === undefined || binding === undefined)
            return fail("An effect binding declares 'binding' and 'kind'.");
        const reference = entry.textureBinding;
        if (
            reference !== undefined &&
            typeof reference !== "string" &&
            typeof reference !== "number"
        )
            fail("An effect sampler's textureBinding is a name or a number.");
        const optional = <Field extends string, Part>(
            field: Field,
            part: Part | undefined,
        ) => (part === undefined ? {} : { [field]: part });
        return {
            ...optional("name", text("name")),
            binding,
            kind,
            ...(kind === "uniform"
                ? optional("uniformByteLength", number("uniformByteLength"))
                : {}),
            ...(kind === "texture"
                ? {
                      ...optional(
                          "textureSampleType",
                          text("textureSampleType"),
                      ),
                      ...optional("viewDimension", text("viewDimension")),
                  }
                : {}),
            ...(kind === "sampler"
                ? {
                      ...optional("samplerType", text("samplerType")),
                      ...optional("textureBinding", reference),
                  }
                : {}),
            fail: (_field, message) => fail(message),
        };
    });
    return effectWrapperRecord(
        typeof name === "string" ? name : undefined,
        fragmentWGSL,
        effectBindings(entries),
        known.blend === undefined
            ? undefined
            : knownBlendState(known.blend, fail),
        fail,
    );
}

/** `createEffectRenderer`'s options struct from options generation knows. */
function effectRendererOptions(value: IrExpression): string {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const known = generationValue(value);
    if (!isKnownRecord(known))
        return fail(
            "createEffectRenderer's options are not an object generation knows here.",
        );
    for (const name of Object.keys(known))
        if (!["name", "clear", "clearColor"].includes(name))
            fail(
                `createEffectRenderer's '${name}' is not reached yet: the per-frame 'update' callback is not lowered.`,
            );
    const { clear, clearColor } = known;
    if (clear !== undefined && typeof clear !== "boolean")
        fail("createEffectRenderer's clear takes a boolean.");
    if (clearColor !== undefined && !isKnownRecord(clearColor))
        return fail("createEffectRenderer's clearColor is an object.");
    const channel = (name: string, fallback: string): string => {
        const part = clearColor?.[name];
        if (part === undefined) return fallback;
        if (typeof part !== "number")
            return fail(
                `createEffectRenderer's clearColor.${name} takes a number.`,
            );
        return `static_cast<float>(${floatLiteral(part)})`;
    };
    return effectRendererOptionsCpp(
        typeof clear === "boolean" ? String(clear) : "true",
        clearColor === undefined
            ? EFFECT_CLEAR_COLOR_DEFAULT
            : `bbl::Color4{${channel("r", "0.0f")}, ${channel("g", "0.0f")}, ` +
                  `${channel("b", "0.0f")}, ${channel("a", "1.0f")}}`,
    );
}

/** `loadSpriteAtlas`'s options, as generation knows them; refuses others. */
function spriteAtlasOptions(
    value: IrExpression,
    site: ts.Node,
): SpriteAtlasLoadOptions {
    const known = generationValue(value);
    if (!isKnownRecord(known))
        return refuse(
            value.node,
            "loadSpriteAtlas's options are not an object generation knows here.",
        );
    const fail = (node: ts.Node, message: string): never =>
        refuse(node, message);
    for (const name of Object.keys(known))
        if (
            ![
                "gridSize",
                "sampling",
                "premultipliedAlpha",
                "premultiplyOnLoad",
                "textureOptions",
            ].includes(name)
        )
            refuse(site, `loadSpriteAtlas's '${name}' is not reached yet.`);
    const grid = numberLanes(known.gridSize, 2);
    if (!grid)
        return refuse(
            site,
            "loadSpriteAtlas takes a [width, height] gridSize generation knows.",
        );
    const flag = (name: "premultipliedAlpha" | "premultiplyOnLoad") => {
        const field = known[name];
        if (field === undefined) return {};
        if (typeof field !== "boolean")
            refuse(site, `loadSpriteAtlas's ${name} takes a boolean.`);
        return { [name]: String(field) };
    };
    const textureOptions = known.textureOptions ?? {};
    if (!isKnownRecord(textureOptions))
        return refuse(site, "loadSpriteAtlas's textureOptions is an object.");
    for (const name of Object.keys(textureOptions))
        if (name !== "addressModeU" && name !== "addressModeV")
            refuse(
                site,
                `loadSpriteAtlas textureOptions '${name}' is not lowered.`,
            );
    const addressMode = (name: "addressModeU" | "addressModeV") => {
        const mode = textureOptions[name] ?? loadSpriteAtlasDefaults()[name];
        if (typeof mode !== "string")
            return refuse(site, `loadSpriteAtlas's ${name} takes a string.`);
        return tableEntry({ fail }, spriteAtlasAddressMode(name), mode, site);
    };
    const sampling = known.sampling;
    if (sampling !== undefined && typeof sampling !== "string")
        refuse(site, "loadSpriteAtlas's sampling takes a string.");
    return {
        cellWidth: floatLiteral(grid[0]!),
        cellHeight: floatLiteral(grid[1]!),
        ...(typeof sampling === "string"
            ? {
                  sampling: tableEntry(
                      { fail },
                      spriteAtlasSampling,
                      sampling,
                      site,
                  ),
              }
            : {}),
        ...flag("premultipliedAlpha"),
        ...flag("premultiplyOnLoad"),
        addressModeU: addressMode("addressModeU"),
        addressModeV: addressMode("addressModeV"),
    };
}

/**
 * `loadTexture2D`'s settings from its options, as generation knows them,
 * and the options as the pin's `Texture2DOptions` (`loaderOptions`), for a
 * generation-time replay of the load (`processAreaLightTexture`); refuses
 * others.
 */
function texture2DSettings(
    value: IrExpression | undefined,
    site: ts.Node,
): {
    settings: Texture2DLoadSettings;
    loaderOptions: Texture2DOptions | undefined;
} {
    if (!value) return texture2DSettingsOf({}, site);
    const known = generationValue(value);
    if (!isKnownRecord(known))
        return refuse(
            value.node,
            "loadTexture2D's options are not an object generation knows here.",
        );
    return texture2DSettingsOf(known, site);
}

/**
 * `loadTexture2D`'s options an object literal gives (`{ srgb, ...REPEAT }`):
 * those generation knows, and an `srgb` the run decides, the expression of
 * the field that sets it last, where no member after it runs code.
 */
function runTimeTexture2DSettings(
    value: IrExpression | undefined,
    site: ts.Node,
): {
    settings: Texture2DLoadSettings;
    srgb?: IrExpression;
} {
    if (!value) return texture2DSettings(undefined, site);
    const object = unview(value);
    if (object.kind !== "object-members" && object.kind !== "object")
        return texture2DSettings(value, site);
    const known: Record<string, GenerationValue> = {};
    let srgb: IrExpression | undefined;
    const members =
        object.kind === "object"
            ? object.fields.map((field, index) => ({
                  kind: "field" as const,
                  field: index,
                  value: field,
              }))
            : object.members;
    for (const member of members) {
        if (member.kind === "spread") {
            const spread = generationValue(member.value);
            if (!isKnownRecord(spread))
                return refuse(
                    member.value.node,
                    "loadTexture2D's options spread an object generation knows here.",
                );
            Object.assign(known, spread);
            if ("srgb" in spread) srgb = undefined;
            continue;
        }
        if (member.kind !== "field")
            return refuse(
                value.node,
                "loadTexture2D's options are an object literal of named fields here.",
            );
        const name = object.layout.fields[member.field]!.name;
        const field = generationValue(member.value);
        if (name === "srgb" && field === UNKNOWN_AT_GENERATION) {
            delete known.srgb;
            srgb = member.value;
        } else if (field === UNKNOWN_AT_GENERATION)
            return refuse(
                member.value.node,
                `loadTexture2D's ${name} is an option generation knows here.`,
            );
        else {
            known[name] = field;
            if (name === "srgb") srgb = undefined;
        }
    }
    return {
        settings: texture2DSettingsOf(known, site).settings,
        ...(srgb ? { srgb } : {}),
    };
}

/** `loadTexture2D`'s options generation knows, as its settings and the pin's options. */
function texture2DSettingsOf(
    known: Record<string, GenerationValue>,
    site: ts.Node,
): {
    settings: Texture2DLoadSettings;
    loaderOptions: Texture2DOptions | undefined;
} {
    const settings = defaultTexture2DLoadSettings();
    // Without a pinned spelling for one of them, none (as the entry
    // compiler records them).
    let loaderOptions: Texture2DOptions | undefined = {};
    const record = <Name extends keyof Texture2DOptions>(
        name: Name,
        option: Texture2DOptions[Name] | undefined,
    ): void => {
        if (option === undefined) loaderOptions = undefined;
        else if (loaderOptions) loaderOptions[name] = option;
    };
    const fail = (node: ts.Node, message: string): never =>
        refuse(node, message);
    for (const [name, field] of Object.entries(known)) {
        if (!loadTexture2DOptionFields.includes(name))
            refuse(site, `loadTexture2D has no option ${name}.`);
        if (
            name === "minFilter" ||
            name === "magFilter" ||
            name === "addressModeU" ||
            name === "addressModeV"
        ) {
            if (typeof field !== "string")
                refuse(site, `loadTexture2D's ${name} takes a string.`);
            if (name === "minFilter" || name === "magFilter") {
                tableEntry({ fail }, textureFilter, field, site);
                settings[name] = field;
                record(name, pinnedTextureFilter(field));
            } else {
                settings[name] = tableEntry(
                    { fail },
                    textureAddressMode,
                    field,
                    site,
                );
                record(name, pinnedAddressMode(field));
            }
            continue;
        }
        if (
            name !== "mipMaps" &&
            name !== "invertY" &&
            name !== "srgb" &&
            name !== "premultiplyAlpha"
        )
            refuse(site, `loadTexture2D's ${name} is not reached yet.`);
        if (typeof field !== "boolean")
            refuse(site, `loadTexture2D's ${name} takes a boolean.`);
        settings[name] = field;
        record(name, field);
    }
    return { settings, loaderOptions };
}

/**
 * Whether `createSceneContext`'s options keep its default render task, the
 * pin's `options?.defaultRenderTask !== false`: generation's choice, or
 * undefined for a boolean the run decides. Options other than an object
 * literal, or a choice of another type, are not reached yet.
 */
function sceneDefaultRenderTask(
    options: IrExpression | undefined,
): boolean | undefined {
    if (!options) return true;
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createSceneContext's options are an object literal here.",
        );
    for (const field of object.layout.fields)
        if (field.name !== "defaultRenderTask")
            refuse(
                options.node,
                `createSceneContext has no option '${field.name}'.`,
            );
    const choice = objectField(options, "defaultRenderTask");
    if (!choice) return true;
    const known = generationValue(choice);
    if (known === undefined) return true;
    if (typeof known === "boolean") return known;
    if (known !== UNKNOWN_AT_GENERATION || !holdsOnly(choice.type, ["boolean"]))
        refuse(
            choice.node,
            "createSceneContext's defaultRenderTask is a boolean here.",
        );
    return undefined;
}

/** The member of the pinned enum `enumName` a value names, by name or by the value generation knows. */
type PinnedEnumMember = (
    value: IrExpression,
    enumName: string,
) => string | undefined;

/** A render target a task publishes, over the engine and the task's handle. */
export type TaskTarget = (engine: string, task: string) => string;

/** The texture options a post-process pass or composite binds after its source. */
function postProcessTextures(name: string): readonly string[] {
    return (
        postProcessEffect(name)?.extraTextures ??
        postProcessComposite(name)?.extraTextures ??
        []
    );
}

/**
 * A frame-graph task's descriptor, an object literal, as generation knows
 * it (`TaskDescriptor`): a value it does not know refuses where the pass
 * composition takes it.
 */
/** One name's store of a store by a key of several names (`EngineReach.keyedStores`). */
export type KeyedStore = IrExpression & {
    readonly kind: "assign";
    readonly target: IrPlace & { readonly kind: "property" };
};

/**
 * Whether a member may be an SSAO record's setting or a task's normal
 * input, by its object's type: one the reach records and spells wherever
 * it runs (`ssaoReachedRecord`), as no other rule claims these members.
 */
function ssaoMember(member: { object: IrExpression; name: string }): boolean {
    if (engineHandleKind(member.object.type) === "task")
        return (
            Object.hasOwn(SSAO_RECORD_FIELDS.task, member.name) ||
            member.name === "normalTexture"
        );
    const settings = pinnedResourceValueKind(member.object.type);
    return (
        settings === "ssao-temporal" ||
        settings === "ssao-half-resolution" ||
        settings === "ssao-motion-pruning"
    );
}

/** The SSAO records the reach knows, by the record each is (`SSAO_RECORD_FIELDS`). */
const SSAO_REACHED_RECORDS = {
    "ssao-task": "task",
    "ssao-temporal": "temporal",
    "ssao-half-resolution": "half-resolution",
    "ssao-motion-pruning": "motion-pruning",
} as const satisfies Readonly<Record<string, SsaoRecord>>;

/** The SSAO record a reached value is, with its task; undefined for another. */
function ssaoReachedRecord(
    owner: Reached | undefined,
): { record: SsaoRecord; manifest: SsaoTaskManifest } | undefined {
    switch (owner?.kind) {
        case "ssao-task":
        case "ssao-temporal":
        case "ssao-half-resolution":
        case "ssao-motion-pruning":
            return {
                record: SSAO_REACHED_RECORDS[owner.kind],
                manifest: owner.manifest,
            };
    }
    return undefined;
}

function reachedTaskDescriptor(
    options: IrExpression,
    enumMember: PinnedEnumMember,
): TaskDescriptor {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "A frame-graph task's descriptor is an object literal here.",
        );
    const known = (
        name: string,
    ): {
        value: IrExpression;
        known: GenerationValue | typeof UNKNOWN_AT_GENERATION;
    } => {
        const value =
            objectField(options, name) ??
            refuse(options.node, `Frame-graph task requires ${name}.`);
        return { value, known: generationValue(value) };
    };
    return {
        fail: (node, message) => refuse(node, message),
        site: options.node,
        names: object.layout.fields.map((field) => field.name),
        property: (name) => objectField(options, name)?.node,
        knownString: (name) => {
            const { value, known: text } = known(name);
            return typeof text === "string"
                ? text
                : refuse(
                      value.node,
                      `A frame-graph task's ${name} is a string generation knows here.`,
                  );
        },
        knownNumber: (name, label) => {
            const { value, known: number } = known(name);
            return typeof number === "number"
                ? number
                : refuse(
                      value.node,
                      `${label} is a number generation knows here.`,
                  );
        },
        generationNumber: (name) => {
            const number = known(name).known;
            return typeof number === "number" ? number : undefined;
        },
        isObject: (name) => unview(known(name).value).kind === "object",
        optionValue: (name, label, kind) => {
            const { value, known: option } = known(name);
            return knownOptionValue(value, option, label, kind, enumMember);
        },
        namesTarget: (name) => {
            const value = objectField(options, name);
            const target = value && generationValue(value);
            return (
                value !== undefined && target !== undefined && target !== null
            );
        },
        enumMember: (name, enumName) => {
            const { value } = known(name);
            return (
                enumMember(value, enumName) ??
                refuse(
                    value.node,
                    `A frame-graph task's ${name} is a member of the pin's ${enumName} generation knows here.`,
                )
            );
        },
        object: (name) => reachedTaskDescriptor(known(name).value, enumMember),
        elements: (name) => {
            const { value } = known(name);
            const array = unview(value);
            if (
                array.kind !== "array" ||
                array.elements.some((element) => element.spread)
            )
                return refuse(
                    value.node,
                    `A frame-graph task's ${name} is an array literal here.`,
                );
            return array.elements.map((element) =>
                reachedTaskDescriptor(element.value, enumMember),
            );
        },
    };
}

/**
 * A pinned factory option of the shape its config declares, from the value
 * generation knows (the entry compiler's `compileOptionValue` rule).
 */
function knownOptionValue(
    value: IrExpression,
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    label: string,
    kind: PinnedOptionKind,
    enumMember: PinnedEnumMember,
): PostProcessOptionValue {
    const fail = (shape: string): never =>
        refuse(value.node, `${label} is ${shape} generation knows here.`);
    const number = (lane: unknown): number =>
        typeof lane === "number" ? lane : fail("a number");
    switch (kind.kind) {
        case "triple":
            return Array.isArray(known)
                ? known.map(number)
                : fail("a numeric triple");
        case "vector":
        case "viewport": {
            const fields =
                kind.kind === "vector"
                    ? ["x", "y"]
                    : ["x", "y", "width", "height"];
            if (
                !isPlainRecord(known) ||
                Object.keys(known).length !== fields.length ||
                !fields.every((field) => field in known)
            )
                return fail(`a ${kind.kind}, exactly ${fields.join(", ")},`);
            const lane = (field: string) => number(known[field]);
            return kind.kind === "vector"
                ? { x: lane("x"), y: lane("y") }
                : {
                      x: lane("x"),
                      y: lane("y"),
                      width: lane("width"),
                      height: lane("height"),
                  };
        }
        case "boolean":
            return typeof known === "boolean" ? known : fail("a boolean");
        case "string":
            return typeof known === "string" ? known : fail("a string");
        case "enum": {
            const member = enumMember(value, kind.name);
            return member === undefined
                ? fail(`a member of the pin's ${kind.name}`)
                : { pinnedEnum: kind.name, member };
        }
        case "number":
            return number(known);
    }
}

/**
 * A frame-graph task's descriptor as emission spells it at run time
 * (`TaskSpellings`): `targets` the render-target options naming a target,
 * `known` the spellings the reach settled at generation.
 */
function spelledTaskDescriptor(
    bag: SpelledField,
    targets: ReadonlySet<string>,
    known: Partial<Pick<TaskSpellings, "sampleCount">> = {},
): TaskSpellings {
    const field = (name: string) =>
        bag.field?.(name) ?? bag.fail(`The task's ${name} is not spelled.`);
    const spelled = (spelling: string | undefined, name: string) =>
        spelling ?? bag.fail(`The task's ${name} is not spelled here.`);
    return {
        texture: (name) => renderTextureFieldCpp(field(name)),
        target: (name) =>
            targets.has(name) ? field(name).cpp : "bbl::RenderTargetHandle{}",
        sourceTarget: (name) => field(name).cpp,
        camera: (name) => field(name).cpp,
        light: (name) => {
            const owner = field(name).owner?.();
            return owner?.handle === "light"
                ? owner.cpp
                : bag.fail(
                      `${name} must be a light's own direction or an {x, y, z} literal.`,
                  );
        },
        task: (name) => field(name).cpp,
        condition: (name) => spelled(field(name).boolean?.(), name),
        string: (name) => spelled(field(name).text?.(), name),
        number: (name, lane) =>
            spelled(field(name).field?.(lane)?.number?.(), `${name}.${lane}`),
        sampleCount:
            known.sampleCount ??
            ((name) =>
                bag.fail(`The task's ${name} is a count generation knows.`)),
        color4: (name) => clearColorCpp(field(name)),
    };
}

/**
 * `createTextRenderable`'s options, spelled at run time as the entry
 * compiler's `compileRenderableOptions` snapshots them: each field in
 * source order, a transform's components each read once in source order
 * then stored whole; `{}` where none are passed.
 */
function textRenderableOptionsCpp(
    options: IrExpression | undefined,
    bag: SpelledField | undefined,
): string {
    if (!options || generationValue(options) === undefined) return "{}";
    const object = unview(options);
    if (object.kind !== "object" || !bag?.field)
        return refuse(
            options.node,
            "Text renderable options require a direct object literal.",
        );
    const fail = (node: ts.Node, message: string): never =>
        refuse(node, message);
    const statements: string[] = [];
    let lanes = 0;
    for (const [index, { name }] of object.layout.fields.entries()) {
        const value = object.fields[index]!;
        const field =
            bag.field(name) ??
            fail(
                value.node,
                `Text renderable option '${name}' is not spelled here.`,
            );
        if (
            name === "position" ||
            name === "scaling" ||
            name === "rotationQuaternion"
        ) {
            const vector = unview(value);
            const axes =
                name === "rotationQuaternion"
                    ? ["x", "y", "z", "w"]
                    : ["x", "y", "z"];
            if (vector.kind !== "object")
                return fail(
                    value.node,
                    "Text transform options require direct component literals; retained vector options are not represented.",
                );
            const names = vector.layout.fields.map((each) => each.name);
            if (
                names.length !== axes.length ||
                !axes.every((axis) => names.includes(axis))
            )
                fail(
                    vector.node,
                    "Text transform options require every component, each once.",
                );
            const read = new Map<string, string>();
            for (const axis of names) {
                const lane = `text_lane_${lanes++}`;
                statements.push(
                    `const double ${lane} = ${
                        field.field?.(axis)?.number?.() ??
                        fail(
                            vector.node,
                            "Text transform options require named numeric components.",
                        )
                    };`,
                );
                read.set(axis, lane);
            }
            statements.push(
                `options.${name === "rotationQuaternion" ? "rotation_quaternion" : name} = bbl::${name === "rotationQuaternion" ? "TextQuaternion" : "Vec3d"}{${axes.map((axis) => read.get(axis)!).join(", ")}};`,
            );
        } else if (name === "opacity" || name === "order")
            statements.push(
                `options.${name} = ${field.number?.() ?? fail(value.node, `Text renderable ${name} is a number.`)};`,
            );
        else if (name === "ignoreDepth")
            statements.push(
                `options.ignore_depth = ${field.boolean?.() ?? fail(value.node, "Text renderable ignoreDepth is a boolean.")};`,
            );
        else
            fail(
                value.node,
                `Text renderable option '${name}' is not represented.`,
            );
    }
    return `[&]() { bbl::TextRenderableOptions options; ${statements.join(" ")} return options; }()`;
}

/** The light's shadow generator, where a store gave it one. */
function lightShadowGenerator(light: Value): Reached | undefined {
    const index = light.lightIdentity?.shadowGeneratorIndex;
    return index === undefined
        ? undefined
        : { kind: "shadow-generator", index };
}

/**
 * A shadow generator factory's options (an object literal of its row's
 * names) as the reach decides them: what generation knows of each, and the
 * sizes of the artifacts generation makes from them, which their row
 * decides (`shadowGeneratorOptionCpp`); where a conditional spread
 * decides some (`conditionalOptionLiteral`), its test and each arm's.
 */
type ShadowGeneratorOptions =
    | {
          readonly known: ReadonlyMap<
              string,
              GenerationValue | typeof UNKNOWN_AT_GENERATION
          >;
          readonly sizes: Record<string, number>;
      }
    | {
          readonly sizes: Record<string, number>;
          readonly then: ShadowGeneratorOptions;
          readonly otherwise: ShadowGeneratorOptions;
      };

/** The options a run-time test selects between may not decide generated artifacts (`CONDITIONAL_OPTIONS.fixed`). */
function shadowFixedOptions(spec: ShadowGeneratorFactory): readonly string[] {
    return [...spec.generationResolved, "forceRefreshEveryFrame"];
}

function shadowGeneratorOptions(
    spec: ShadowGeneratorFactory,
    options: IrExpression | undefined,
): ShadowGeneratorOptions {
    if (!options) return { known: new Map(), sizes: {} };
    const conditional = conditionalOptionLiteral(options);
    const literal: OptionLiteral =
        conditional ??
        (unview(options).kind === "object"
            ? { fields: objectFields(options)! }
            : refuse(
                  options.node,
                  `${spec.article}'s options are an object literal here.`,
              ));
    // A value only one arm holds is spelled where its arm is selected.
    const shared = (value: IrExpression, other: OptionLiteral): boolean =>
        "fields" in other
            ? [...other.fields.values()].includes(value)
            : shared(value, other.then) && shared(value, other.otherwise);
    const decide = (
        each: OptionLiteral,
        other: OptionLiteral | undefined,
    ): ShadowGeneratorOptions => {
        if (!("fields" in each)) {
            if (hasEffects(each.condition, false))
                refuse(each.condition.node, CONDITIONAL_OPTIONS.predicate);
            const then = decide(each.then, each.otherwise);
            const otherwise = decide(each.otherwise, each.then);
            for (const name of new Set([
                ...Object.keys(then.sizes),
                ...Object.keys(otherwise.sizes),
            ]))
                if (then.sizes[name] !== otherwise.sizes[name])
                    refuse(options.node, CONDITIONAL_OPTIONS.fixed(name));
            return { sizes: then.sizes, then, otherwise };
        }
        const known = new Map<
            string,
            GenerationValue | typeof UNKNOWN_AT_GENERATION
        >();
        const sizes: Record<string, number> = {};
        const names = [...spec.options, ...(spec.unread ?? [])];
        for (const [name, value] of each.fields) {
            if (!names.includes(name))
                refuse(
                    options.node,
                    `${spec.article} has no option '${name}'.`,
                );
            if (other && !shared(value, other) && hasEffects(value, false))
                refuse(value.node, CONDITIONAL_OPTIONS.plainValues);
            const generation = generationValue(value);
            known.set(name, generation);
            // What generation decides, decided now; the rest is the run's.
            if (shadowFixedOptions(spec).includes(name))
                shadowGeneratorOptionCpp(
                    spec,
                    name,
                    shadowOptionSource(generation, (message) =>
                        refuse(value.node, message),
                    ),
                    sizes,
                );
        }
        return { known, sizes };
    };
    return decide(literal, undefined);
}

/**
 * A shadow generator option for its row's spelling: what generation knows
 * of it, and its run-time spellings from `field`, the operand emission
 * spells (none where the reach decides it).
 */
function shadowOptionSource(
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    fail: (message: string) => never,
    field?: SpelledField,
): ShadowOptionSource {
    const run = (spelling: (() => string) | undefined) =>
        spelling?.() ?? fail("This option is not spelled at run time here.");
    return {
        knownBoolean: () => (typeof known === "boolean" ? known : undefined),
        knownNumber: () => (typeof known === "number" ? known : undefined),
        count: () =>
            typeof known === "number"
                ? positiveCountLiteral(known, fail)
                : fail("Expected a positive integer literal."),
        number: () => run(field?.number),
        condition: () => run(field?.boolean),
        fail,
    };
}

/**
 * A shadow generator's creation: its options' struct over the row's
 * defaults, an option generation does not know bound first, in source
 * order, as the options evaluate before the call; one the factory never
 * reads evaluated and dropped. Under a conditional spread, each arm's
 * options resolve apart and the spread's test selects those that differ
 * (`resolvedBagOptions`), an option both arms read bound once.
 */
function shadowGeneratorCpp(
    spec: ShadowGeneratorFactory,
    options: ShadowGeneratorOptions,
    bag: SpelledField | undefined,
    esmIndex: string | undefined,
    prefix: string,
    create: (struct: string) => string,
    fail: (message: string) => never,
): string {
    const bindings: string[] = [];
    const bound = new Map<string, string>();
    const resolveArm = (
        each: ShadowGeneratorOptions,
        literal: SpelledField | undefined,
    ): Record<string, string> => {
        if (!("known" in each)) {
            const arms = literal?.arms;
            if (!arms)
                return fail(
                    `${spec.article}'s conditional options are not spelled here.`,
                );
            return selectConditionalOptions(
                conditionalTestCpp(arms.condition),
                resolveArm(each.then, arms.then),
                resolveArm(each.otherwise, arms.otherwise),
                shadowFixedOptions(spec),
                fail,
            );
        }
        const resolved: Record<string, string> = { ...spec.defaults };
        if (esmIndex !== undefined) resolved["esmIndex"] = esmIndex;
        for (const name of literal?.names ?? []) {
            const field = literal?.field?.(name);
            const known = each.known.get(name);
            if (!field || known === undefined) continue;
            const runTime = known === UNKNOWN_AT_GENERATION;
            if (spec.unread?.includes(name)) {
                if (runTime && !bound.has(field.cpp)) {
                    bound.set(field.cpp, "");
                    bindings.push(`static_cast<void>(${field.cpp});`);
                }
                continue;
            }
            const spelled = shadowGeneratorOptionCpp(
                spec,
                name,
                shadowOptionSource(known, field.fail, field),
                {},
            );
            if (!runTime) {
                resolved[name] = spelled;
                continue;
            }
            let local = bound.get(spelled);
            if (local === undefined) {
                // Its option's name, numbered where an arm binds another value under it.
                const taken = new Set(bound.values());
                local = `${prefix}_${name}`;
                for (let each = 1; taken.has(local); each++)
                    local = `${prefix}_${name}_${each}`;
                bound.set(spelled, local);
                bindings.push(`const auto ${local} = ${spelled};`);
            }
            resolved[name] = local;
        }
        return resolved;
    };
    const resolved = resolveArm(options, bag);
    const struct = `${spec.optionsStruct}{${spec.emitted
        .map((name) => {
            // Every option has its row's default; the ESM row's ordinal is set above.
            const spelled = resolved[name];
            if (spelled === undefined)
                throw new Error(`${spec.article} has no default for ${name}.`);
            return spelled;
        })
        .join(", ")}}`;
    const creation = create(struct);
    return bindings.length === 0
        ? creation
        : `[&] { ${bindings.join(" ")} return ${creation}; }()`;
}

/**
 * The `createPbrMaterial` props emission evaluates at run time: each a
 * statement binding a local of the creation's block from the field, in
 * the props' source order, and the bound textures by slot.
 */
interface PbrRunTimeProps {
    readonly bindings: {
        readonly field: string;
        readonly statement: (value: SpelledField) => string;
    }[];
    readonly textures: PbrSlotTextures;
}

/**
 * `createPbrMaterial`'s `baseColorFactor`: four channels generation knows,
 * or a fresh array's four channels, each bound at run time: an array
 * literal's, or the one a conditional of two array literals chooses,
 * directly or through a local no read changes. The pin keeps the array by
 * identity; a fresh literal no one writes keeps its channels, so they are
 * the factor. Another array, which the program may go on writing, is not
 * reached yet.
 */
function pbrBaseColorFactor(
    factor: IrExpression | undefined,
    prefix: string,
    bindings: PbrRunTimeProps["bindings"],
): PbrMaterialOptionValues["baseColorFactor"] {
    if (!factor) return undefined;
    const fresh = (expression: IrExpression): boolean => {
        const literal = unview(expression);
        return (
            literal.kind === "array" &&
            literal.elements.length === 4 &&
            !literal.elements.some((element) => element.spread)
        );
    };
    const chosen = unview(factor);
    // A local never reassigned declared with one, which no read changes
    // (`isReadOnlyLiteral`): the array the pin keeps holds its channels.
    const declared =
        chosen.kind === "local" &&
        !chosen.local.reassigned &&
        isReadOnlyLiteral(chosen.local)
            ? localInitializer(chosen.local)
            : undefined;
    const literal = declared ? unview(declared) : chosen;
    if (
        !fresh(literal) &&
        !(
            literal.kind === "conditional" &&
            fresh(literal.then) &&
            fresh(literal.otherwise)
        )
    )
        return refuse(
            factor.node,
            "createPbrMaterial's baseColorFactor is an array literal of four channels here.",
        );
    const color = (channels: readonly string[]) =>
        `bbl::Color4{${channels.join(", ")}}`;
    const value = generationValue(factor);
    const known =
        value === UNKNOWN_AT_GENERATION ? undefined : numberLanes(value, 4);
    if (known && isFourChannels(known) && known.every(Number.isFinite))
        return {
            cpp: color(known.map(floatLiteral)),
            storageCpp: "{}",
            value: known,
        };
    const local = `${prefix}_baseColorFactor`;
    bindings.push({
        field: "baseColorFactor",
        // An array literal's channels each; the array a conditional chose,
        // bound once, read channel by channel.
        statement: (value) => {
            const channels = value.elements?.();
            if (channels)
                return channels
                    .map(
                        (channel, index) =>
                            `const double ${local}_${index} = ${channel.number?.() ?? channel.fail("A base colour channel is not a number here.")};`,
                    )
                    .join(" ");
            const chosen = `${local}_value`;
            return [
                evaluatedOnceCpp(
                    "const bbl::ir::Value",
                    chosen,
                    value.boxed?.() ??
                        value.fail(
                            "The base colour factor is not held as a value here.",
                        ),
                ),
                ...[0, 1, 2, 3].map(
                    (index) =>
                        `const double ${local}_${index} = bbl::ir::to_number(bbl::ir::element(${chosen}, ${index}.0));`,
                ),
            ].join(" ");
        },
    });
    return {
        cpp: color(
            [0, 1, 2, 3].map(
                (index) => `static_cast<float>(${local}_${index})`,
            ),
        ),
        storageCpp: "{}",
    };
}

/** Four lanes: a colour's channels. */
function isFourChannels(
    lanes: readonly number[],
): lanes is [number, number, number, number] {
    return lanes.length === 4;
}

/**
 * A created PBR material: the props emission evaluates at run time bound
 * first, in source order, as the props evaluate before the call; the
 * creation from the decided options, a slot whose texture attaches after
 * it taking the neutral white (`pbrMaterialOptionsCpp`); then its textures
 * attached and its own settings (`pbrMaterialSettings`).
 */
function createdPbrMaterialCpp(
    engine: string,
    decided: DecidedPbrMaterialOptions,
    runTime: PbrRunTimeProps,
    /** The props, absent where the call takes none (and binds nothing). */
    props: SpelledField | undefined,
    create: (options: string) => string,
    /** What attaches to the created material first (its plugins'). */
    attach?: (engine: string, material: string) => string,
): string {
    const { textures } = runTime;
    const creation = create(
        pbrMaterialOptionsCpp(
            decided,
            textures.baseColor === undefined
                ? PBR_WHITE_FALLBACK_CPP
                : undefined,
            textures.orm === undefined ? PBR_WHITE_FALLBACK_CPP : undefined,
        ),
    );
    // A run-time binding is a field of the props, so props are present.
    const bindings =
        runTime.bindings.length === 0 || props === undefined
            ? []
            : (
                  props.names ??
                  props.fail(
                      "createPbrMaterial's props are not an object literal here.",
                  )
              ).flatMap((name) =>
                  runTime.bindings
                      .filter((binding) => binding.field === name)
                      .map((binding) =>
                          binding.statement(
                              props.field?.(name) ??
                                  props.fail(
                                      `createPbrMaterial's ${name} is not spelled.`,
                                  ),
                          ),
                      ),
              );
    const settings = [
        ...(attach ? [attach] : []),
        ...pbrMaterialSettings(decided, textures),
    ];
    if (bindings.length === 0 && settings.length === 0) return creation;
    const material = "created_pbr_material";
    return `[&] { ${bindings.join(" ")} auto ${material} = ${creation}; ${settings.map((setting) => setting(engine, material)).join(" ")} return ${material}; }()`;
}

/**
 * What `createEngine`'s options set of the native engine's creation: the
 * entry compiler's (`EngineCreationOptions`), and the names of the
 * `requiredLimits` the run reads off the record the options hold, where
 * generation does not know them.
 */
export interface IrEngineCreation extends EngineCreationOptions {
    readonly limitsAtRunTime?: readonly string[];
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
function engineOptions(options: IrExpression): {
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
    const sampleCount = number(options, "msaaSamples", "msaaSamples");
    const samples =
        sampleCount === undefined
            ? undefined
            : engineSampleCount(sampleCount, (message) =>
                  refuse(options.node, message),
              );
    const cap = number(options, "maxDevicePixelRatio", "maxDevicePixelRatio");
    const pixelRatioCap = windowPixelRatioCapCpp(cap);
    if (cap !== undefined && pixelRatioCap === undefined)
        refuse(
            options.node,
            "createEngine's maxDevicePixelRatio below 1 is applied by an application realm's DOM canvas, which the IR does not reach yet.",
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
    return `bbl::ir::line_rows(${rows.cpp}, ${points})`;
}

/**
 * A line material's flags through the pin's defaults (the entry compiler's
 * `lineMaterialFlags`), its thin-instance pair checked; `options` is the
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

/** A record's numbers at `lanes`, in order, where generation knows each; undefined otherwise. */
function recordLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    lanes: readonly string[],
): number[] | undefined {
    if (value === UNKNOWN_AT_GENERATION || !isKnownRecord(value))
        return undefined;
    const numbers = lanes
        .map((lane) => value[lane])
        .filter((lane): lane is number => typeof lane === "number");
    return numbers.length === lanes.length ? numbers : undefined;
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

/** A prepared call's operand `index` as emission spells it; a call that passes none refuses. */
/**
 * Whether a loader's URL is an object URL: `URL.createObjectURL(...)`, or a
 * local nothing reassigns it initializes (the entry compiler's
 * `objectUrlArgument`).
 */
function objectUrlArgument(value: IrExpression | undefined): boolean {
    if (!value) return false;
    const read = unview(value);
    const held =
        read.kind === "local" && !read.local.reassigned
            ? localInitializer(read.local)
            : read;
    const call = held && unview(held);
    return (
        call?.kind === "call" &&
        call.callee.kind === "intrinsic" &&
        call.callee.name === "URL.createObjectURL"
    );
}

/** The object URL a loader's URL operand names (`bbl::ir::object_url_handle`). */
function objectUrlHandleCpp(call: IrExpression, url: SpelledField): string {
    return `bbl::ir::object_url_handle(${
        url.text?.() ??
        refuse(call.node, "A loader's object URL is a string here.")
    })`;
}

/**
 * A texture load in the window application (`bbl::pal::load_realm_*`) as a
 * promise of the texture, rejected as the load is, its throw at the call
 * included (`rejecting_load`), boxed.
 */
function realmTextureLoadCpp(load: string): string {
    return `bbl::ir::promise_boxed(bbl::pal::rejecting_load([&] { return ${load}; }))`;
}

/** A storage buffer's data element: an engine operation's, or a byte view's. */
type StorageElement = TypedArrayElement | "u8";
type StorageDataKind = "number" | StorageElement;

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
            const element =
                name === "Uint8Array" ? "u8" : typedArrayElementNamed(name);
            if (holdsOnly(member, ["number"])) kinds.add("number");
            else if (element) kinds.add(element);
            else refuse(each.node, refusal);
        }
}

/** A value read at run time as a typed array of one of `kinds` (`bbl::ir::typed_array_of`), `what` naming it in its TypeError. */
function typedArrayOfCpp(
    kinds: readonly StorageElement[],
    value: string,
    what: string,
): string {
    return `bbl::ir::typed_array_of<${kinds.map((kind) => (kind === "u8" ? "std::uint8_t" : TYPED_ARRAY_ELEMENTS[kind].cpp)).join(", ")}>(${value}, ${stringLiteral(what)})`;
}

function spelledOperand(
    call: IrExpression,
    name: string,
    operands: readonly SpelledField[],
): (index: number) => SpelledField {
    return (index) =>
        operands[index] ??
        refuse(call.node, `${name} takes at least ${index + 1} argument(s).`);
}

/**
 * `createPhysicsAggregate`'s options, which emission spells at run time
 * (`physicsAggregateOptionsFromBag`): an object literal of the options
 * the entry compiler reads, its mass named.
 */
function checkPhysicsAggregateOptions(options: IrExpression): void {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createPhysicsAggregate's options are an object literal here.",
        );
    const names: readonly string[] = AGGREGATE_OPTIONS;
    for (const field of object.layout.fields)
        if (!names.includes(field.name))
            refuse(options.node, PHYSICS_AGGREGATE_OPTIONS_REFUSAL);
    if (!objectField(options, "mass"))
        refuse(options.node, "createPhysicsAggregate's options name its mass.");
    for (const [pinned, , shape] of SHAPE_PARAMETERS)
        if (shape === "vec3") checkVectorLiteral(options, pinned);
}

/**
 * An options bag's field `name`, where it is an object literal, as an
 * `{ x, y, z }` one; another value's lanes are the run's reads of the
 * object it holds (`nullablePhysicsFieldCpp`).
 */
function checkVectorLiteral(options: IrExpression, name: string): void {
    const field = objectField(options, name);
    if (
        field &&
        unview(field).kind === "object" &&
        !["x", "y", "z"].every((lane) => objectField(field, lane))
    )
        refuse(
            field.node,
            `The physics option ${name} is an { x, y, z } object literal here.`,
        );
}

/** `createPhysicsAggregate`'s options at run time (`physicsAggregateOptionsCpp`). */
function physicsAggregateOptionsFromBag(bag: SpelledField): string {
    const number = (name: string) => {
        const field = bag.field?.(name);
        return nullablePhysicsLaneCpp(
            "number",
            field && spelledNumber(field, name),
        );
    };
    const mass = bag.field?.("mass");
    const asleep = bag.field?.("startAsleep");
    // A shape the program built (`createPhysicsShape`), which the
    // aggregate's body takes instead of one from its geometry.
    const shape = bag.field?.("shape");
    if (shape && shape.handle !== "physics-shape")
        shape.fail("createPhysicsAggregate's shape is a physics shape here.");
    return physicsAggregateOptionsCpp({
        mass: mass
            ? spelledNumber(mass, "mass")
            : bag.fail("createPhysicsAggregate's options name its mass."),
        friction: number("friction"),
        restitution: number("restitution"),
        ...(shape ? { shape: shape.cpp } : {}),
        geometry: physicsGeometryLanes(bag),
        startAsleep: asleep
            ? (asleep.boolean?.() ??
              asleep.fail("startAsleep is a boolean here."))
            : "false",
    });
}

/** Why a children push onto a node whose kind only the run knows refuses. */
const RUNTIME_KIND_CHILD_PUSH_REFUSAL =
    "A push onto the children of a scene node whose kind, a mesh's or a transform node's list, only the run knows is not reached yet.";

/**
 * A scene node's own kind, a mesh's or a transform node's: by its type or,
 * typed as any scene node, by the engine operation its local was declared
 * with (`createTransformNode`'s), as emission holds it.
 */
function sceneNodeKind(
    node: IrExpression,
): "mesh" | "transform-node" | undefined {
    const typed = engineHandleKind(node.type);
    if (typed === "mesh" || typed === "transform-node") return typed;
    const read = unview(node);
    const made = read.kind === "local" ? localInitializer(read.local) : read;
    const name = made && engineCallName(unview(made));
    const result =
        name === undefined ? undefined : engineOperation(name)?.result;
    return result === "mesh" || result === "transform-node"
        ? result
        : undefined;
}

/**
 * The pinned shape geometry (`SHAPE_PARAMETERS`) of an options bag at run
 * time, each a nullable lane: a number, or an `{ x, y, z }` object literal
 * (`checkVectorLiteral`).
 */
function physicsGeometryLanes(bag: SpelledField | undefined): string[] {
    return SHAPE_PARAMETERS.map(([pinned, , shape]) =>
        nullablePhysicsFieldCpp(bag?.field?.(pinned), shape, pinned),
    );
}

/**
 * `createPhysicsShape`'s `parameters` at run time: a literal's geometry
 * lanes (`physicsGeometryLanes`), else those a record the run holds has,
 * read once, each absent where it is nullish (the pin's `??`).
 */
function physicsShapeParametersFromBag(
    parameters: SpelledField | undefined,
): string {
    return parameters && !parameters.names && parameters.readOnce
        ? parameters.readOnce((property) =>
              physicsShapeParametersCpp(
                  SHAPE_PARAMETERS.map(([pinned, , shape]) =>
                      nullablePhysicsFieldCpp(property(pinned), shape, pinned),
                  ),
              ),
          )
        : physicsShapeParametersCpp(physicsGeometryLanes(parameters));
}

/**
 * A `createPhysicsShape` call by its arm (`physicsShapeArm`), over its
 * world's C++ and its options as emission spells them at run time: a
 * container, a primitive from `parameters` (an object literal of
 * `SHAPE_PARAMETERS`) or a collider from a scene node's geometry.
 */
function physicsShapeCall(
    options: IrExpression,
    member: string,
    reach: (feature: Feature) => void,
): (world: string, bag: SpelledField) => string {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createPhysicsShape's options are an object literal here.",
        );
    const names = object.layout.fields.map((field) => field.name);
    const supported: readonly string[] = PHYSICS_SHAPE_OPTIONS;
    const unsupported = names.find((name) => !supported.includes(name));
    if (unsupported !== undefined)
        refuse(
            objectField(options, unsupported)?.node ?? options.node,
            PHYSICS_SHAPE_REFUSAL.option,
        );
    const arm = physicsShapeArm(member, names, (message, option) =>
        refuse(
            (option && objectField(options, option)?.node) || options.node,
            message,
        ),
    );
    if (arm === "container") {
        reach("physics:container");
        return (world) => physicsContainerShapeCpp(world);
    }
    reach("physics:aggregate");
    if (arm === "primitive") {
        const parameters = objectField(options, "parameters");
        const geometry = parameters && unview(parameters);
        const pinned: readonly string[] = SHAPE_PARAMETERS.map(
            ([name]) => name,
        );
        // A literal names only the pinned geometry; another record's is
        // read at run time (`physicsGeometryLanes`).
        if (
            geometry?.kind === "object" &&
            geometry.layout.fields.some((field) => !pinned.includes(field.name))
        )
            refuse(
                geometry.node,
                `createPhysicsShape's parameters are an object literal of ${pinned.join(", ")} here.`,
            );
        for (const [name, , shape] of SHAPE_PARAMETERS)
            if (parameters && shape === "vec3")
                checkVectorLiteral(parameters, name);
        return (world, bag) =>
            physicsPrimitiveShapeCpp(
                world,
                member,
                physicsShapeParametersFromBag(bag.field?.("parameters")),
            );
    }
    const mesh = objectField(options, "mesh");
    if (!mesh) return refuse(options.node, PHYSICS_SHAPE_REFUSAL.mesh);
    if (!sceneNodeKind(mesh)) refuse(mesh.node, PHYSICS_SHAPE_REFUSAL.node);
    return (world, bag) =>
        physicsMeshShapeCpp(
            world,
            member,
            bag.field?.("mesh")?.cpp ?? bag.fail(PHYSICS_SHAPE_REFUSAL.mesh),
            bag.field?.("includeChildMeshes")?.cpp ?? "false",
        );
}

/**
 * The program functions no run of the program reaches: only through what
 * generation consumes (a prepared argument, a drawn sprite atlas's factory,
 * which generation runs and bakes; a consumed option) or not at all. The
 * program runs its entry, the methods and constructors of its classes, and
 * whatever those reference outside what generation consumes.
 */
function absorbedFunctions(
    program: IrProgram,
    consumed: readonly IrExpression[],
): Set<IrFunction> {
    const inPrepared = new Set<IrExpression>();
    for (const argument of consumed)
        walker((expression) => {
            inPrepared.add(expression);
        }).expression(argument);
    const live = runningFunctions(program, (expression) =>
        inPrepared.has(expression),
    );
    return new Set(program.functions.filter((fn) => !live.has(fn)));
}

/**
 * The program functions a run reaches: its entry, the methods and
 * constructors of its classes, and whatever those reference through calls
 * and closures, the expressions `skipped` answers for aside.
 */
function runningFunctions(
    program: IrProgram,
    skipped?: (expression: IrExpression) => boolean,
): Set<IrFunction> {
    return reachedFunctions(
        [
            ...programRoots(program),
            ...program.functions.filter((fn) => fn.owner !== undefined),
        ],
        skipped,
    );
}

/**
 * The stores of a PBR texture prop the pin rebinds live
 * (`pbrTextureSlotProp`'s `live` setup) that a test of the same prop
 * guards, each directly in the test's branch, on a local nothing
 * reassigns: `if (material?.occlusionTexture) material.occlusionTexture = t;`.
 * A material holding that texture composed its slot, so the store
 * replaces a texture its variant samples, whatever made the material.
 */
function presenceGuardedSlotStores(program: IrProgram): Set<ts.Node> {
    const guarded = new Set<ts.Node>();
    const local = (value: IrExpression): IrLocal | undefined => {
        const read = unview(value);
        return read.kind === "local" && !read.local.reassigned
            ? read.local
            : undefined;
    };
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "if") return undefined;
            const chain = unview(statement.test);
            const test =
                chain.kind === "optional-chain" ? unview(chain.value) : chain;
            if (
                test.kind !== "property" ||
                pbrTextureSlotProp(test.name)?.setup !== "live"
            )
                return undefined;
            const tested = local(test.object);
            if (!tested) return undefined;
            for (const each of statement.then.statements) {
                const store =
                    each.kind === "expression" ? unview(each.value) : undefined;
                if (
                    store?.kind === "assign" &&
                    store.operator === undefined &&
                    store.target.kind === "property" &&
                    store.target.name === test.name &&
                    local(store.target.object) === tested
                )
                    guarded.add(store.node);
            }
            return undefined;
        });
    return guarded;
}

/** The features a realm program's frame reaches. */
const REALM_FEATURES: readonly Feature[] = [
    "platform:workers",
    "platform:window",
    "ui:rml",
];

/**
 * A compute binding set's resource as its type proves it: an engine object
 * of a kind `COMPUTE_BINDING_SET` takes, or a record of a buffer and an
 * offset and size, each one's type proving it.
 */
type ComputeBindingResource =
    | { readonly kind: "handle"; readonly handle: HandleKind }
    | {
          readonly kind: "range";
          readonly buffer: HandleKind;
          readonly numbers: readonly string[];
      };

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
        `[&]() { bbl::ir::PropertyCache cache; return bbl::ir::get(${value}, ${stringLiteral(key)}, cache); }()`;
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

/** Whether a value generation knows is a list (`Array.isArray` types it `any[]`). */
function isKnownList(
    value: GenerationValue,
): value is readonly GenerationValue[] {
    return Array.isArray(value);
}

/** A list generation knows, or undefined. */
function knownList(
    value: GenerationValue,
): readonly GenerationValue[] | undefined {
    return isKnownList(value) ? value : undefined;
}

/** A list of `count` numbers generation knows, or undefined. */
function numberLanes(
    value: GenerationValue | undefined,
    count: number,
): number[] | undefined {
    if (!Array.isArray(value) || value.length !== count) return undefined;
    const lanes = value.filter(
        (lane): lane is number => typeof lane === "number",
    );
    return lanes.length === count ? lanes : undefined;
}

/**
 * The clone the pin's container of one entity holds,
 * `{ entities: [cloneTransformNode(node)] }` (a clone a run-time choice
 * places as a container): the native runtime holds it as the clone's asset
 * container (`bbl::cloned_asset_container`, the entry compiler's
 * `projectAssetContainer`). Undefined for another expression.
 */
export function containerLiteralEntity(
    expression: IrExpression,
): IrExpression | undefined {
    const literal = unview(expression);
    if (
        literal.kind !== "object" ||
        literal.layout.fields.length !== 1 ||
        literal.layout.fields[0]!.name !== "entities"
    )
        return undefined;
    const list = literal.fields[0] && unview(literal.fields[0]);
    const [entity] = list?.kind === "array" ? list.elements : [];
    return list?.kind === "array" &&
        list.elements.length === 1 &&
        entity &&
        !entity.spread &&
        engineCallName(unview(entity.value)) === "cloneTransformNode"
        ? entity.value
        : undefined;
}

/** A parsed JSON object. */
/** Whether a generation value is a plain object (no array, no null). */
export function isPlainRecord(
    value: unknown,
): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A property animation's document as generation knows it
 * (`AnimationDocument`): numbers and booleans spelled as the literals
 * they are, refusals at `site`.
 */
function animationDocument(
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    site: ts.Node,
): AnimationDocument {
    const fail = (message: string): never => refuse(site, message);
    const document: AnimationDocument = {
        fail,
        field: (name) => {
            if (!isKnownRecord(known))
                return fail(
                    "A property animation's record is an object generation knows here.",
                );
            const value = Object.hasOwn(known, name) ? known[name] : undefined;
            return value === undefined
                ? undefined
                : animationDocument(value, site);
        },
        elements: () =>
            isGenerationList(known)
                ? known.map((element) => animationDocument(element, site))
                : fail(
                      "A property animation's list is an array generation knows here.",
                  ),
        resolved: () => document,
        number: (precision) =>
            typeof known === "number"
                ? precision === "float"
                    ? floatLiteral(known)
                    : doubleLiteral(known)
                : fail(
                      "A property animation's number is one generation knows here.",
                  ),
        boolean: () =>
            typeof known === "boolean"
                ? String(known)
                : fail(
                      "A property animation's flag is a boolean generation knows here.",
                  ),
        knownBoolean: () => (typeof known === "boolean" ? known : undefined),
        knownString: (refusal) =>
            typeof known === "string" ? known : fail(refusal),
    };
    return document;
}

/** An object literal's value generation knows. */
/**
 * A pure-2D binding's options as generation knows them (`SPRITE2D_OPTIONS`),
 * over the pin's defaults; `runtimeOrigin` where a literal's `originPx`
 * is a pair the run computes, which the binding then takes at run time
 * (`particleSprite2DCpp`) as the entry compiler's `sprite2dOptions` does.
 */
function sprite2dKnownOptions(options: IrExpression | undefined): {
    readonly options: ParticleSprite2DOptions;
    readonly runtimeOrigin: boolean;
} {
    const resolved: ParticleSprite2DOptions = sprite2dDefaults();
    if (!options) return { options: resolved, runtimeOrigin: false };
    const literal = unview(options);
    const originField =
        literal.kind === "object"
            ? literal.layout.fields.findIndex(
                  (each) => each.name === "originPx",
              )
            : -1;
    const runtimeOrigin =
        literal.kind === "object" &&
        originField >= 0 &&
        generationValue(literal.fields[originField]!) === UNKNOWN_AT_GENERATION;
    // The fields generation knows, the run's origin left out.
    let known = generationValue(options);
    if (literal.kind === "object" && runtimeOrigin) {
        const fields: { [key: string]: GenerationValue } = {};
        let unknown = false;
        for (const [index, each] of literal.layout.fields.entries()) {
            if (index === originField) continue;
            const value = generationValue(literal.fields[index]!);
            if (value === UNKNOWN_AT_GENERATION) unknown = true;
            else fields[each.name] = value;
        }
        known = unknown ? UNKNOWN_AT_GENERATION : fields;
    }
    const fail = (message: string): never => refuse(options.node, message);
    const record = (
        value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
        keys: readonly string[],
        refusal: string,
    ): { readonly [key: string]: GenerationValue } =>
        isKnownRecord(value) &&
        Object.keys(value).every((key) => keys.includes(key))
            ? value
            : fail(refusal);
    const bag = record(
        known,
        SPRITE2D_OPTIONS.keys,
        SPRITE2D_OPTIONS.keysRefusal,
    );
    const typed = <T>(
        value: GenerationValue,
        test: (each: GenerationValue) => each is T & GenerationValue,
        what: string,
    ): T | undefined =>
        value === undefined
            ? undefined
            : test(value)
              ? value
              : fail(
                    `A pure-2D node-particle binding's ${what} is a value generation knows.`,
                );
    const isBoolean = (each: GenerationValue): each is boolean =>
        typeof each === "boolean";
    const isNumber = (each: GenerationValue): each is number =>
        typeof each === "number";
    const isPair = (each: GenerationValue): each is readonly [number, number] =>
        isGenerationList(each) && each.length === 2 && each.every(isNumber);
    const autoStart = typed(bag["autoStart"], isBoolean, "autoStart");
    const invertY = typed(bag["invertY"], isBoolean, "invertY");
    const pixelsPerUnit = typed(
        bag["pixelsPerUnit"],
        isNumber,
        "pixelsPerUnit",
    );
    const originPx = typed(bag["originPx"], isPair, "originPx");
    const layer =
        bag["layer"] === undefined
            ? {}
            : record(
                  bag["layer"],
                  SPRITE2D_OPTIONS.layerKeys,
                  SPRITE2D_OPTIONS.layerKeysRefusal,
              );
    const opacity = typed(layer["opacity"], isNumber, "layer opacity");
    const visible = typed(layer["visible"], isBoolean, "layer visible");
    const order = typed(layer["order"], isNumber, "layer order");
    return {
        options: {
            autoStart: autoStart ?? resolved.autoStart,
            invertY: invertY ?? resolved.invertY,
            pixelsPerUnit: pixelsPerUnit ?? resolved.pixelsPerUnit,
            originPx: originPx ?? resolved.originPx,
            ...(opacity === undefined ? {} : { opacity }),
            ...(visible === undefined ? {} : { visible }),
            ...(order === undefined ? {} : { order }),
        },
        runtimeOrigin,
    };
}

/** A value generation knows as a local cubemap's plan packs it (finite numbers, strings, booleans, lists and records of them). */
function generationJson(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): LocalCubemapJson | undefined {
    if (typeof value === "number")
        return Number.isFinite(value) ? value : undefined;
    if (typeof value === "string" || typeof value === "boolean") return value;
    if (isGenerationList(value)) {
        const items = value.map(generationJson);
        return items.every((item) => item !== undefined) ? items : undefined;
    }
    if (!isKnownRecord(value)) return undefined;
    const record: { [key: string]: LocalCubemapJson } = {};
    for (const [key, member] of Object.entries(value)) {
        const json = generationJson(member);
        if (json === undefined) return undefined;
        record[key] = json;
    }
    return record;
}

/**
 * What generation knows of an object literal's fields but `omitted`,
 * which only the run knows: unknown where it is no literal or generation
 * knows no other field.
 */
function knownFieldsBut(
    value: IrExpression,
    omitted: string,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const fields = objectFields(value);
    if (!fields) return UNKNOWN_AT_GENERATION;
    const known: { [key: string]: GenerationValue } = {};
    for (const [name, field] of fields) {
        if (name === omitted) continue;
        const each = generationValue(field);
        if (each === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
        known[name] = each;
    }
    return known;
}

function isKnownRecord(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): value is { readonly [key: string]: GenerationValue } {
    return (
        value !== UNKNOWN_AT_GENERATION &&
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value)
    );
}

/** `loadEnvironment`'s options, as generation knows them; refuses others. */
/**
 * `loadHdrEnvironment`'s options generation knows, each the pin's default
 * where omitted (`hdrEnvironmentRefusal` judges them).
 */
function hdrEnvironmentOptions(
    value: IrExpression | undefined,
    site: ts.Node,
): HdrEnvironmentLoadOptions {
    if (!value) return NO_HDR_ENVIRONMENT_OPTIONS;
    const known = generationValue(value);
    if (!isKnownRecord(known))
        return refuse(
            value.node,
            "loadHdrEnvironment's options are not an object generation knows here.",
        );
    for (const name of Object.keys(known))
        if (!HDR_ENVIRONMENT_OPTION_NAMES.includes(name))
            refuse(site, `loadHdrEnvironment has no option ${name}.`);
    const number = (name: string): number | undefined => {
        const field = known[name];
        if (field !== undefined && typeof field !== "number")
            refuse(site, `loadHdrEnvironment's ${name} takes a number.`);
        return field;
    };
    const flag = (name: string): boolean => {
        const field = known[name];
        if (field !== undefined && typeof field !== "boolean")
            refuse(site, `loadHdrEnvironment's ${name} takes a boolean.`);
        return field ?? false;
    };
    const size = number("skyboxSize");
    const position = known.skyboxPosition;
    const lanes = position === undefined ? undefined : vectorLanes(position);
    if (position !== undefined && !lanes)
        refuse(
            site,
            "loadHdrEnvironment's skyboxPosition takes three numbers.",
        );
    return {
        faceSize: number("faceSize") ?? NO_HDR_ENVIRONMENT_OPTIONS.faceSize,
        useCubemapSkybox: flag("useCubemapSkybox"),
        skipGround: flag("skipGround"),
        ...(size === undefined ? {} : { skyboxSize: doubleLiteral(size) }),
        ...(lanes
            ? {
                  skyboxPosition: `bbl::Vec3d{${lanes.map(doubleLiteral).join(", ")}}`,
              }
            : {}),
    };
}

/**
 * `loadDdsEnvironment`'s options generation knows: its `brdfUrl`, and the
 * skip flags the pin accepts and never acts on.
 */
function ddsEnvironmentBrdfUrl(
    value: IrExpression | undefined,
    site: ts.Node,
): string {
    if (!value) return "";
    const known = generationValue(value);
    if (!isKnownRecord(known))
        return refuse(
            value.node,
            "loadDdsEnvironment's options are not an object generation knows here.",
        );
    for (const [name, field] of Object.entries(known))
        if (
            !DDS_ENVIRONMENT_OPTION_NAMES.includes(name) ||
            (name === "brdfUrl"
                ? typeof field !== "string"
                : typeof field !== "boolean")
        )
            refuse(
                site,
                `loadDdsEnvironment's ${name} is not an option it takes so.`,
            );
    return typeof known.brdfUrl === "string" ? known.brdfUrl : "";
}

function environmentOptions(
    value: IrExpression | undefined,
    site: ts.Node,
    /** Whether its brdfUrl is the run's, looked up among packaged files. */
    runtimeBrdf = false,
): EnvironmentLoadOptions {
    if (!value) return NO_ENVIRONMENT_OPTIONS;
    const known = runtimeBrdf
        ? knownFieldsBut(value, "brdfUrl")
        : generationValue(value);
    if (!isKnownRecord(known))
        return refuse(
            value.node,
            "loadEnvironment's options are not an object generation knows here.",
        );
    const fields = known;
    const text = (name: string): string => {
        const field = fields[name];
        if (field === undefined) return "";
        if (typeof field !== "string")
            refuse(site, `loadEnvironment's ${name} takes a URL.`);
        return field;
    };
    const flag = (name: string): boolean => {
        const field = fields[name];
        if (field === undefined) return false;
        if (typeof field !== "boolean")
            refuse(site, `loadEnvironment's ${name} takes a boolean.`);
        return field;
    };
    for (const name of Object.keys(fields))
        if (!ENVIRONMENT_OPTION_NAMES.includes(name))
            refuse(site, `loadEnvironment has no option ${name}.`);
    const size = fields.skyboxSize;
    if (size !== undefined && typeof size !== "number")
        refuse(site, "loadEnvironment's skyboxSize takes a number.");
    return {
        groundTextureUrl: text("groundTextureUrl"),
        skyboxUrl: text("skyboxUrl"),
        skyboxSize:
            size === undefined
                ? NO_ENVIRONMENT_OPTIONS.skyboxSize
                : `std::optional<double>{${doubleLiteral(size)}}`,
        brdfUrl: text("brdfUrl"),
        skipSkybox: flag("skipSkybox"),
        skipGround: flag("skipGround"),
    };
}

/**
 * Whether a call of an engine operation records nothing at generation but
 * its features: no scene mesh, material, light, prepared argument (but
 * one prepared `anywhere`) or program state of its own (`ordered`). Such a call reaches the same
 * wherever and however often it runs, so the reach takes it whole where it
 * does not follow run order (a loop, a callback, an operand).
 */
function recordsNothingPerCall(operation: EngineOperation): boolean {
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

/**
 * A descriptor's `GPUBlendState` generation knows: its color and alpha
 * components' literals (`blendStateOf`, the entry compiler's rule).
 */
function knownBlendState(
    blend: GenerationValue,
    fail: (message: string) => never,
): CompiledBlendState {
    if (
        !isKnownRecord(blend) ||
        !Object.keys(blend).every((key) => key === "color" || key === "alpha")
    )
        return fail("A blend state requires color and alpha components.");
    return blendStateOf((side) => {
        const component = blend[side];
        if (!isKnownRecord(component))
            return fail(`A blend state requires ${side}.`);
        const literal = (name: "operation" | "srcFactor" | "dstFactor") => {
            const value = component[name];
            return value === undefined || typeof value === "string"
                ? value
                : fail(`A blend component's ${name} is a string literal.`);
        };
        for (const name of Object.keys(component))
            if (!["operation", "srcFactor", "dstFactor"].includes(name))
                fail(
                    "Blend components accept operation, srcFactor and dstFactor.",
                );
        return {
            operation: literal("operation"),
            srcFactor: literal("srcFactor"),
            dstFactor: literal("dstFactor"),
        };
    }, fail);
}

/** A render-target texture's `rt` and `texture`: its target, and the texture it renders. */
function renderTargetTextureMember(
    owner: Extract<Reached, { kind: "render-target-texture" }>,
    name: string,
): Reached | undefined {
    return name === "rt"
        ? { kind: "render-target", signature: owner.signature }
        : name === "texture"
          ? { kind: "texture", storage: "render" }
          : undefined;
}

/** How a refusal names the families of a material record field. */
const MATERIAL_FAMILY_NAMES = {
    standard: "Standard",
    pbr: "PBR",
    "standard-or-pbr": "Standard or PBR",
    any: "any",
} as const;

/** A material's record fields whose stores composition records (`recordMaterialFieldStore`). */
const MATERIAL_COMPOSITION_STORES: readonly string[] = [
    "alpha",
    "backFaceCulling",
    "disableLighting",
];

/**
 * A scene mesh's deformation stores (`recordSceneMeshDeformation`): the
 * property, the creation whose result it attaches, the deformation
 * composition reads and the feature.
 */
const MESH_DEFORMATIONS = [
    {
        property: "morphTargets",
        value: "morph-targets",
        creation: "createMorphTargets",
        deformation: "morphTargets",
        feature: "mesh:morph-targets",
    },
    {
        property: "skeleton",
        value: "scene-skeleton",
        creation: "createSkeleton",
        deformation: "skinned",
        feature: SCENE_SKELETON.feature,
    },
] as const;

/** The engine object properties whose stores the reach records (`store`). */
/** A node-particle system's lifecycle and animation steps, which a native set's system runs at run time. */
const NATIVE_PARTICLE_STEPS: readonly string[] = [
    "startParticleSystem",
    "stopParticleSystem",
    "animateParticleSystem",
];

const RECORDED_STORES: readonly string[] = [
    ...materialRecordProperties(),
    "diffuseTexture",
    "bentNormalTexture",
    "camera",
    "material",
    "toneMappingEnabled",
    "toneMapping",
    "receiveShadows",
    ...MESH_DEFORMATIONS.map((each) => each.property),
    "id",
    "includedOnlyMeshIds",
    ...MATERIAL_COMPOSITION_STORES,
];

/** The functions running engine operations, and the await keeping each asynchronous one so. */
interface EngineFunctions {
    readonly running: ReadonlySet<IrFunction>;
    readonly pending: ReadonlyMap<IrFunction, IrExpression>;
}

/** The functions that run engine operations, themselves or through the program functions they call. */
/**
 * Whether an expression writes through a value typed as a camera: a store,
 * update or delete whose place's object chain holds one, or a method call
 * on one or on a member of one (`camera.target.set(...)`).
 */
function writesCameraType(expression: IrExpression): boolean {
    let object =
        expression.kind === "assign" ||
        expression.kind === "update" ||
        expression.kind === "delete"
            ? expression.target.kind === "property" ||
              expression.target.kind === "element"
                ? expression.target.object
                : undefined
            : expression.kind === "call" && expression.callee.kind === "method"
              ? expression.callee.receiver
              : undefined;
    while (object) {
        if (engineHandleKind(object.type) === "camera") return true;
        const read = unview(object);
        object =
            read.kind === "property" || read.kind === "element"
                ? read.object
                : undefined;
    }
    return false;
}

/**
 * The values an argument may be, each as written: a test's arms, and a
 * member of a `for...of` local over an array literal of object literals,
 * each element's field (`bar.material`); else the argument itself.
 */
function argumentChoices(argument: IrExpression): IrExpression[] {
    const value = unview(argument);
    if (value.kind === "conditional")
        return [
            ...argumentChoices(value.then),
            ...argumentChoices(value.otherwise),
        ];
    const owner = value.kind === "property" ? unview(value.object) : undefined;
    const iterable =
        owner?.kind === "local" ? loopIterable(owner.local) : undefined;
    const held = iterable && unview(iterable);
    // Through a local declared with the list, never reassigned.
    const list =
        held?.kind === "local" && !held.local.reassigned
            ? unview(localInitializer(held.local) ?? held)
            : held;
    if (value.kind === "property" && list?.kind === "array") {
        const fields = list.elements.map((element) =>
            element.spread
                ? undefined
                : objectFields(element.value)?.get(value.name),
        );
        if (fields.every((field) => field !== undefined))
            return fields.flatMap((field) => argumentChoices(field));
    }
    return [argument];
}

/**
 * The field a class's getter `name` returns, its body only
 * `return this.<field>` (`get opaqueMaterial() { return this.matOpaque; }`),
 * the class's or its nearest base's; undefined for another member.
 */
function getterField(owner: IrClass, name: string): string | undefined {
    for (let cls: IrClass | undefined = owner; cls; cls = cls.base) {
        const accessor = cls.accessors.get(name);
        if (!accessor) continue;
        const [only, ...rest] = accessor.get?.body.statements ?? [];
        const returned =
            only?.kind === "return" && only.value && rest.length === 0
                ? unview(only.value)
                : undefined;
        return returned?.kind === "property" &&
            unview(returned.object).kind === "this"
            ? returned.name
            : undefined;
    }
    return undefined;
}

/**
 * A flat string a store builds (`a${b}c` or `a + b`): its known text with
 * a hole (`hole`) for each run-time operand, which is its text; undefined
 * for another, or for one without a run-time operand.
 */
function flatString(
    value: IrExpression,
    hole: (index: number) => string,
): { source: string; substitutions: IrExpression[] } | undefined {
    const substitutions: IrExpression[] = [];
    let source = "";
    const add = (part: IrExpression): boolean => {
        const read = unview(part);
        const known = generationValue(read);
        if (typeof known === "string") {
            source += known;
            return true;
        }
        if (read.kind === "binary" && read.operator === "+")
            return add(read.left) && add(read.right);
        if (read.kind === "template")
            return read.strings.every((text, index) => {
                source += text;
                const each = read.values[index];
                return each === undefined || add(each);
            });
        if (read.kind === "conditional") return false;
        source += hole(substitutions.length);
        substitutions.push(part);
        return true;
    };
    return add(value) && substitutions.length > 0
        ? { source, substitutions }
        : undefined;
}

/**
 * A store whose place in run order the engine's state reads: a mesh's id
 * or a light's include set, which join when the set is stored
 * (`includedMeshesDefinition`).
 */
function joinedStore(expression: IrExpression): boolean {
    return (
        engineStore(expression) &&
        expression.kind === "assign" &&
        expression.target.kind === "property" &&
        (expression.target.name === "id" ||
            expression.target.name === "includedOnlyMeshIds")
    );
}

/**
 * A clear colour an engine object retains and reads each frame (a sprite
 * renderer's `clearValue`, an effect task's `clearColor`): an object
 * literal, each absent channel the pin's default, else a colour whose four
 * channels generation knows, so no write changes it after emission reads
 * them at run time (`clearColorCpp`). `knownLiteral` requires a
 * literal's channels known too.
 */
function retainedClearColor(
    color: IrExpression | undefined,
    knownLiteral: boolean,
    refusal: string,
): void {
    if (!color) return;
    const known = generationValue(color);
    const literal = unview(color).kind === "object";
    // Its channels `names` (all it has by default), each a number.
    const numbers = (names?: readonly string[]): boolean =>
        isKnownRecord(known) &&
        (names ?? Object.keys(known)).every(
            (name) => typeof known[name] === "number",
        );
    if (literal ? knownLiteral && !numbers() : !numbers(["r", "g", "b", "a"]))
        refuse(color.node, refusal);
}

function refuseUnknownOperation(name: string, call: IrExpression): never {
    return refuse(
        call.node,
        `The engine operation ${name} is not reached by the IR pipeline yet.`,
    );
}
