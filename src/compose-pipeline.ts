import type {
    PbrMaterialStateWrites,
    SceneMeshManifest,
    ScenePbrMaterialManifest,
    ShadowGeneratorManifest,
} from "./compiler/types.js";
import { PbrMaterialStates } from "./pinned-pbr-material-states.js";
import type {
    PbrMaterialStateRow,
    RuntimeGltfPbrProfile,
} from "./pinned-pbr-variant-cpp.js";
import {
    mergePbrStateWrites,
    pbrEsmShadowView,
    pbrNoColorView,
} from "./compiler/scene-materials.js";
// The pinned variant-composition orchestration.
//
// Everything between "the manifest and assets are settled" and "the
// emitter options are assembled" in a compile: the scene arms, the PBR
// variant table composed through the pin per (material, mesh, scene arm),
// the Standard family's composition, and the mesh-feature tables both key
// on. Moved here from `cli.ts` as text motion (the monolith-remainder
// audit item) along the same Context seam the compiler rounds used: the
// context mirrors the host's names (`result`, `outputPath`, ...) so the
// moved body reads exactly as it did inline, and the values the remainder
// of `main` consumes travel back in the returned record.
import { dirname, resolve } from "node:path";
import { executeModuleGraph } from "./executed-module-graph.js";
import {
    enablePinnedMaterialPlugins,
    enablePinnedPbrMaterialPluginVertexData,
    type MaterialPluginSamplerManifest,
    standardPluginBindingTable,
} from "./pinned-material-plugins.js";
import { findRepositoryRoot } from "./upstream-source.js";
import type { AssetFeatureJoin } from "./asset-feature-join.js";
import { glbDocument } from "./gltf-document.js";
import { nodeGeometryAssetRefusal } from "./node-geometry-assets.js";
import type { CompileAsset, CompileResult } from "./compiler/types.js";
import type { GeneratedTree } from "./generated-tree.js";
import type {
    GltfContainerProfile,
    MeshProfileTable,
} from "./lowering/resource-profiles.js";
import {
    composeGltfMaterials,
    composeRenderableVariants,
    composeScenePbrVariants,
    gltfMaterialCount,
    gltfLightmapMaterials,
    gltfRenderableFeatures,
    proceduralRenderableFeatures,
    unionArms,
    type PinnedMaterialArms,
    type PinnedRenderableVariant,
} from "./pinned-material-arms.js";
import {
    expandRuntimeMeshFeatureSets,
    pinnedVatMeshFeatures,
    pinnedInstanceColorBit,
    pinnedMorphTargetsBit,
    pinnedSceneMeshFeatures,
    pinnedSceneMeshFeatureSets,
    pinnedReceiveShadowsBit,
    pinnedThinInstancesBit,
} from "./pinned-mesh-features.js";
import {
    nodeVariantStageStems,
    type NodeVariantManifestEntry,
} from "./pinned-node-material-cpp.js";
import { composeNodeMaterial } from "./pinned-node-material.js";
import type { PinnedVariantManifestEntry } from "./pinned-pbr-variant-output.js";
import { writePinnedPbrVariants } from "./pinned-pbr-variant-output.js";
import { pinnedSceneArms } from "./pinned-scene-arms.js";
import { pinnedVolumetricFogPbrTaskExtensions } from "./pinned-volumetric-fog.js";
import { reachedRectAreaLightings } from "./pinned-rect-area-lights.js";
import { reachedLightKinds, type LightKind } from "./compiler/types.js";
import {
    composeSceneStandardVariants,
    type StandardSceneComposition,
} from "./pinned-standard-variants.js";
import {
    pinnedShadowFilter,
    type ShadowLightSlot,
} from "./pinned-shadow-slots.js";
import { refuseGeneration } from "./generation-refusal.js";
import {
    meshOpacityFeatureBit,
    registerPinnedMeshOpacity,
} from "./lowering/mesh-opacity.js";

/** What the moved orchestration reads from `main`, under `main`'s names. */
interface ComposePipelineContext {
    result: CompileResult;
    outputPath: string;
    /** What the assets joined, and the activation plan decided with it. */
    assetJoin: AssetFeatureJoin;
    tree: GeneratedTree;
}

/**
 * Collect the distinct receiver shadow-filter configurations across
 * `scene.lights` slots.
 *
 * Most scenes install one filter per light slot, returning a single slot list
 * (and leaving PBR variant selectors unkeyed on shadow filter). Scenes that
 * dynamically swap a light's shadow filter at runtime (e.g. ESM / PCF / CSM)
 * yield the Cartesian product of reached per-slot configurations so each
 * receiver variant is composed and keyed by its live filter signature.
 */
function receiverShadowLightSlotSets(
    generators: readonly Pick<
        ShadowGeneratorManifest,
        "kind" | "lightIndex" | "receiverPlaneBias"
    >[],
): ShadowLightSlot[][] {
    const byIndex = new Map<
        number,
        {
            shadowType: ShadowLightSlot["shadowType"];
            receiverPlaneBias: boolean;
        }[]
    >();
    for (const generator of generators) {
        const shadowType = pinnedShadowFilter(generator.kind);
        const receiverPlaneBias = generator.receiverPlaneBias === true;
        const options = byIndex.get(generator.lightIndex) ?? [];
        if (
            !options.some(
                (existing) =>
                    existing.shadowType === shadowType &&
                    existing.receiverPlaneBias === receiverPlaneBias,
            )
        ) {
            options.push({ shadowType, receiverPlaneBias });
            byIndex.set(generator.lightIndex, options);
        }
    }
    if (byIndex.size === 0) return [[]];
    const entries = [...byIndex.entries()].sort(([a], [b]) => a - b);
    let sets: ShadowLightSlot[][] = [[]];
    for (const [lightIndex, options] of entries) {
        sets = sets.flatMap((prefix) =>
            options.map(({ shadowType, receiverPlaneBias }) => [
                ...prefix,
                {
                    lightIndex,
                    shadowType,
                    ...(receiverPlaneBias ? { receiverPlaneBias: true } : {}),
                },
            ]),
        );
    }
    return sets;
}

function standardPluginMeshFeatureValues(
    pluginCount: number,
    meshes: readonly SceneMeshManifest[],
    meshFeatures: readonly number[],
    thinInstancesBit: number,
    instanceColorBit: number,
    meshOpacity: MeshOpacityReach,
): number[][] {
    return Array.from({ length: pluginCount }, (_, pluginIndex) => {
        const values = new Set<number>();
        for (let meshIndex = 0; meshIndex < meshes.length; meshIndex++) {
            const mesh = meshes[meshIndex]!;
            if (mesh.standardMaterialPluginIndex !== pluginIndex + 1) continue;
            const reached = meshOpacity.reaches(meshIndex);
            const add = (features: number): void => {
                for (const each of meshOpacity.decorate(
                    [features],
                    reached ? [features] : [],
                ))
                    values.add(each);
            };
            const base = meshFeatures[meshIndex] ?? 0;
            if (mesh.thinInstances === undefined) {
                add(base);
                continue;
            }
            const thin = base | thinInstancesBit;
            if (mesh.thinInstances === "always") {
                add(mesh.thinInstanceColors ? thin | instanceColorBit : thin);
                continue;
            }
            add(base);
            add(thin);
            if (mesh.thinInstanceColors) {
                add(thin | instanceColorBit);
            }
        }
        return [...values];
    });
}

/**
 * Which renderables the opacity encoder's bit can decorate: the scene
 * meshes `setMeshOpacity` reached, or every renderable when a target is a
 * handle generation cannot name.
 */
interface MeshOpacityReach {
    /** The encoder's bit, when the scene reached `setMeshOpacity`. */
    readonly bit?: number;
    /** Whether a call can reach the scene mesh; none names an asset's. */
    reaches(sceneMeshIndex?: number): boolean;
    /**
     * `sets` with the opacity arm of `reached`, the sets of the renderables
     * a call reaches -- by default an asset renderable's.
     */
    decorate(sets: readonly number[], reached?: readonly number[]): number[];
}

function meshOpacityReach(
    bit: number | undefined,
    manifest: Pick<
        CompileResult["manifest"],
        "meshOpacityMeshes" | "dynamicMeshOpacity"
    >,
): MeshOpacityReach {
    const targets = new Set(manifest.meshOpacityMeshes);
    const reaches = (sceneMeshIndex?: number): boolean =>
        bit !== undefined &&
        (manifest.dynamicMeshOpacity ||
            (sceneMeshIndex !== undefined && targets.has(sceneMeshIndex)));
    return {
        ...(bit !== undefined ? { bit } : {}),
        reaches,
        decorate: (sets, reached = reaches() ? sets : []) => [
            ...new Set([
                ...sets,
                ...(bit !== undefined
                    ? reached.map((features) => features | bit)
                    : []),
            ]),
        ],
    };
}

/** The values `main`'s remainder (emit options, activation inventory)
 *  consumes, under the names it consumed them by when they were inline. */
interface ComposedScenePipeline {
    lightKinds: LightKind[];
    /** The upstream loader/runtime tone-mapping states this scene can reach. */
    toneMappingStates: boolean[];
    gltfAssets: CompileAsset[];
    /** Composition-table row for each source PBR creation profile. */
    scenePbrMaterialIndices: number[];
    /** The rows the program's material writes select. */
    pbrMaterialStateRows: readonly PbrMaterialStateRow[];
    /** Composed PBR rows for runtime-loaded glTF materials (`loader:gltf-runtime`). */
    runtimeGltfPbrProfiles: readonly RuntimeGltfPbrProfile[];
    /**
     * Every composed PBR row: one per runtime material handle (the assets'
     * materials, the scene's creations of any family -- handles are
     * creation-ordered across families -- then one caster view per shadow
     * caster, which `registerSceneWithShadowSupport` appends and whose PBR
     * handle has to name a row), then the rows the written states compose in.
     */
    pinnedMaterialCount: number;
    /**
     * The pin's mesh bits per PBR renderable, in the runtime's own handle
     * order: the primitive's attributes, plus `MSH_RECEIVE_SHADOWS` where
     * the mesh receives. Both halves of the pin's own key.
     */
    renderableMeshFeatures: number[];
    meshProfiles: MeshProfileTable | undefined;
    /** Each document's profile bases when its loads are profiled. */
    gltfContainerProfiles: GltfContainerProfile[] | undefined;
    pinnedVariants: readonly PinnedVariantManifestEntry[];
    runtimeMeshFeatures: number | undefined;
    standardComposition: StandardSceneComposition | undefined;
    standardRenderableMeshFeatures: number[] | undefined;
    standardRuntimeMeshFeatures: number | undefined;
    /**
     * The composed plugin binding pairs each registered Standard plugin
     * list declares, by the compiler's own 1-based index. Undefined when
     * no plugin declares a sampler, which is what keeps the generated
     * header a plugin-free scene's byte-identical.
     */
    standardPluginBindings:
        readonly (readonly MaterialPluginSamplerManifest[])[] | undefined;
    nodeVariants: readonly NodeVariantManifestEntry[];
    /**
     * The arms the composed PBR set carries: the union over every composed
     * renderable variant -- glTF materials, scene-code materials and caster
     * views alike -- of what its own composition spliced. The capability
     * defines and the texture-slot table are derived from this record, so
     * the fragments the build ships and the slots it allocates come from
     * one reading of the pin's output.
     */
    composedArms: PinnedMaterialArms;
}

/**
 * The light arms a statically known scene can select at draw time.
 *
 * A single light normally selects the single-light specialization. A mesh
 * receiving a shadow is the exception in the pin: `rebuildSingle` routes it
 * through the multi-light path so that path can bind the shadow rows. Keep
 * that exception here, where the static scene-arm optimization is decided.
 */
function staticSceneLightArms(
    lightKinds: readonly LightKind[],
    hasShadowReceiver: boolean,
): {
    lightKinds: LightKind[];
    multiLight: boolean;
    noLight: boolean;
} {
    return {
        lightKinds: lightKinds.length === 1 ? [lightKinds[0]!] : [],
        multiLight:
            lightKinds.length > 1 ||
            (lightKinds.length === 1 && hasShadowReceiver),
        noLight: lightKinds.length === 0,
    };
}

/** Runtime mesh fallback compares attributes, not flags read live per draw. */
function uniformRuntimeMeshAttributes(
    features: readonly number[],
    liveBits: number,
): number | undefined {
    const attributes = new Set(features.map((value) => value & ~liveBits));
    return attributes.size === 1 ? [...attributes][0]! : undefined;
}

/**
 * Every mesh shape a dynamically populated caster task can pair with one
 * asset material. The task may receive that asset's imported meshes or a
 * scene-code mesh retaining the asset material, and a thin-instance pool can
 * attach to either after registration.
 */
function dynamicCasterFeatureSets(
    assetFeatures: readonly number[],
    sceneFeatures: readonly number[],
    runtimeBits: readonly number[],
): number[] {
    return expandRuntimeMeshFeatureSets(
        [...new Set([...assetFeatures, ...sceneFeatures])],
        runtimeBits,
    ).sort((left, right) => left - right);
}

/**
 * Every runtime-decorated PBR key for an asset feature set.
 *
 * Thin-instance pools and dynamic shadow receiving are independent runtime
 * decorations. Expanding one as an alternative to the other omits the legal
 * combined key (for example NORMAL + thin instances + receive shadows).
 */
function runtimePbrAssetFeatureSets(
    featureSets: readonly number[],
    meshBits: readonly number[],
    receiverBits: readonly number[],
): number[] {
    return expandRuntimeMeshFeatureSets(featureSets, [
        ...meshBits,
        ...receiverBits,
    ]);
}

/**
 * Runtime PBR keys one scene mesh can select.
 *
 * A matrix pool recorded as `always` removes the plain mesh arm, but a
 * reached colour setter is only evidence that the colour stream MAY exist:
 * it can sit behind a runtime branch. Keep the uncoloured thin-instance arm
 * beside the coloured one so either live record key has a composed stage.
 */
function scenePbrMeshFeatureSets(
    base: number,
    thinInstances: "always" | "possible" | undefined,
    hasInstanceColors: boolean,
    thinInstancesBit: number,
    instanceColorBit: number,
): number[] {
    if (thinInstances === undefined) return [base];
    const thin = base | thinInstancesBit;
    const result = thinInstances === "possible" ? [base, thin] : [thin];
    if (hasInstanceColors && instanceColorBit !== 0) {
        result.push(thin | instanceColorBit);
    }
    return result;
}

// Every material the scene draws, composed through Babylon Lite's own
// pipeline; the arms the composed set carries are read off that output and
// travel back as `composedArms`, so nothing downstream decides an arm from
// an extension name or a reach signal the composition did not confirm.
// The scene arms a renderable can reach: the light modes the scene compiles
// support for, and — with an environment loaded, which is what turns tone
// mapping on upstream — both tone-mapping states. Generation cannot know how
// many lights will end up affecting a given mesh, so it composes the arms
// and the runtime selects the one its own light walk produces.
export async function composeScenePipeline({
    result,
    outputPath,
    assetJoin,
    tree,
}: ComposePipelineContext): Promise<ComposedScenePipeline> {
    // `enableMaterialPlugins(scene)` is the pin's own opt-in and the only
    // thing that pulls the plugin bridges into a build, so registration
    // lands here — before anything composes, and only for a scene that
    // reached the call. A scene attaching plugins without it composes
    // plugin-free, which is upstream's behaviour rather than a refusal.
    let standardPluginBindings:
        readonly (readonly MaterialPluginSamplerManifest[])[] | undefined;
    if (result.manifest.features.includes("material:pbr-plugin-vertex-data")) {
        await enablePinnedPbrMaterialPluginVertexData();
    }
    if (result.manifest.features.includes("material:plugins")) {
        await enablePinnedMaterialPlugins(
            result.manifest.standardMaterialPlugins,
        );
        const table = await standardPluginBindingTable();
        // A scene whose plugins declare no sampler emits no table at all,
        // which is what keeps its generated header the one it had before
        // this family bound anything.
        standardPluginBindings = table.some((list) => list.length > 0)
            ? table
            : undefined;
    }
    const hasEnvironment = result.manifest.features.includes("environment:ibl");
    const lightKinds = reachedLightKinds(result.manifest.features);
    // The area lightings a scene of the program can draw under.
    const rectAreaLightings = reachedRectAreaLightings(
        result.manifest.features,
    );
    // Whether any light in this scene names the meshes it applies to, which
    // is what lets `light_affects_mesh` answer false and therefore what
    // lets a receiver reach the no-light arm. Two producers fill the pin's
    // one field: a `.babylon` document's own per-light mesh lists, and
    // scene code writing `light.includedOnlyMeshIds`.
    const perMeshLightLists =
        assetJoin.standardLightLists ||
        result.manifest.features.includes("light:included-meshes");
    // Runtime material/mesh handles advance on every load, including a
    // second load of the same compiled asset. Compose one row set per
    // container so the static selector order remains the runtime order.
    const uniqueGltfAssets = result.manifest.assets.filter(
        (asset) => asset.kind === "gltf",
    );
    // Profiled loads have no creation order to follow: each document
    // composes once and every container it loads announces its composed
    // material and mesh rows natively (`GltfContainerProfile`).
    const profiledGltfLoads = result.manifest.profiledGltfLoads === true;
    const gltfAssets = profiledGltfLoads
        ? uniqueGltfAssets
        : uniqueGltfAssets.flatMap((asset) =>
              Array.from({ length: asset.containerCount ?? 1 }, () => asset),
          );
    const gltfRenderableFeaturesByAsset = new Map<
        CompileAsset,
        ReturnType<typeof gltfRenderableFeatures>
    >();
    const gltfMaterialCountsByAsset = new Map<CompileAsset, number>();
    const gltfMaterialCompositionsByAsset = new Map<
        CompileAsset,
        ReturnType<typeof composeGltfMaterials>
    >();
    // Tone mapping is loader state, not an alias for IBL. The upstream .env
    // loader and EXT_lights_image_based enable it, whereas HDR explicitly
    // disables it and DDS / procedural sky leave the scene default (off) in
    // place. Preserve every state reachable when loader kinds are mixed; an
    // explicit scene assignment makes both states reachable regardless of
    // asset presence.
    const loaderEnablesToneMapping =
        result.manifest.features.includes("environment:env") ||
        assetJoin.imageBasedLight;
    const loaderLeavesToneMappingOff =
        !hasEnvironment ||
        result.manifest.optionalEnvironment === true ||
        result.manifest.features.includes("environment:hdr") ||
        result.manifest.features.includes("environment:dds") ||
        result.manifest.features.includes("environment:procedural-sky");
    const toneMappingStates = [
        ...(loaderLeavesToneMappingOff ||
        result.manifest.mutableToneMappingEnabled
            ? [false]
            : []),
        ...(loaderEnablesToneMapping ||
        result.manifest.mutableToneMappingEnabled
            ? [true]
            : []),
    ];
    // `environment:ibl` is only reached by one of the loader cases above,
    // but retaining the default makes this orchestration safe for a caller
    // constructing a minimal manifest directly.
    if (toneMappingStates.length === 0) toneMappingStates.push(false);
    const staticLightKinds =
        !result.manifest.dynamicSceneLights &&
        !assetJoin.assetLightsReached &&
        !result.manifest.registeredSceneLightKinds?.includes(null)
            ? result.manifest.sceneLightKinds
            : undefined;
    const hasShadowReceiver =
        result.manifest.shadowGenerators.length > 0 &&
        (result.manifest.shadowReceiverMeshes.length > 0 ||
            result.manifest.dynamicShadowReceivers);
    const staticArms = staticLightKinds
        ? (result.manifest.registeredSceneLightKinds ?? [staticLightKinds])
              .map((kinds) =>
                  staticSceneLightArms(kinds ?? [], hasShadowReceiver),
              )
              .reduce((all, arms) => ({
                  lightKinds: [
                      ...new Set([...all.lightKinds, ...arms.lightKinds]),
                  ],
                  multiLight: all.multiLight || arms.multiLight,
                  noLight: all.noLight || arms.noLight,
              }))
        : undefined;
    const fogPrograms = result.manifest.volumetricFogPrograms ?? [];
    const primaryFog = fogPrograms[0];
    const pbrTaskExtensions =
        result.manifest.volumetricFogSelfShadowSurfaces ||
        result.manifest.volumetricFogTransparency
            ? await pinnedVolumetricFogPbrTaskExtensions({
                  selfShadowSurfaces:
                      result.manifest.volumetricFogSelfShadowSurfaces === true,
                  ...(result.manifest.volumetricFogTransparency && primaryFog
                      ? {
                            transparency: {
                                depthMapping: primaryFog.depthMapping,
                                rayDistanceSampling:
                                    primaryFog.rayDistanceSampling,
                                temporalReprojection:
                                    primaryFog.temporalReprojection,
                                farField: primaryFog.farField,
                            },
                        }
                      : {}),
              })
            : undefined;
    const sceneArms = await pinnedSceneArms({
        lightKinds: staticArms?.lightKinds ?? lightKinds,
        multiLight: staticArms?.multiLight ?? lightKinds.length > 0,
        noLight: staticArms?.noLight ?? true,
        toneMapping: toneMappingStates,
        ...(result.manifest.toneMapping
            ? { toneMappingName: result.manifest.toneMapping }
            : {}),
        environment:
            hasEnvironment && result.manifest.optionalEnvironment
                ? [false, true]
                : hasEnvironment,
        fog: result.manifest.features.includes("renderer:fog"),
        ...(rectAreaLightings ? { rectAreaLightings } : {}),
        ...(pbrTaskExtensions?.opaque !== undefined
            ? { taskExtension: pbrTaskExtensions.opaque }
            : {}),
        ...(pbrTaskExtensions?.alpha !== undefined
            ? { alphaTaskExtension: pbrTaskExtensions.alpha }
            : {}),
    });
    // The pin's enableSceneTransmission marks every material in the scene
    // `_linearImageProcessing` in its transaction, so each composed
    // fragment wraps its processing tail in `if(scene.vImageInfos.w>=0.0)`
    // and the retargeted linear pass runs with w = -1. Transmission-capable
    // rendering alone does not imply that state: PBR skybox mode needs the
    // same renderer without that transaction.
    const linearImageProcessing = assetJoin.plan.linearImageProcessing.value;
    // The scene's clustered light field, if it added one. It travels beside
    // `linearImageProcessing` because it is the same kind of fact: a scene
    // property every material composed for this scene has to see.
    const clusteredLights = result.manifest.clusteredLights;
    const sceneComposeOptions = {
        linearImageProcessing,
        ...(clusteredLights ? { clusteredLights } : {}),
    };
    // The runtime keys the variant table by material handle, which is
    // creation order: each glTF load appends its materials, and a scene
    // material appends where its `createPbrMaterial` runs. The recorded glTF
    // load count at each scene material creation interleaves those two sources
    // into the same handle order the runtime assigns.
    const composedVariants: PinnedRenderableVariant[] = [];
    // The mesh half of the variant key, per runtime mesh handle: each glTF
    // load appends its renderables in the pinned loader's node-order walk,
    // and each scene-code builder appends one mesh of the fixed procedural
    // attribute set, in the same creation order the runtime hands out
    // handles. Scene-code meshes are inserted at the glTF load count recorded
    // when their builder ran, so interleaved creation retains handle order.
    // Computed before composition because a scene-code material can be assigned
    // to any of these renderables, so its variants compose over every distinct
    // set here.
    const renderableMeshFeatures: number[] = [];
    const gltfRenderableFeatureSets: (readonly number[])[] = [];
    const sceneMeshRows = new Array<number>(result.manifest.sceneMeshes.length);
    const sceneMeshesByLoadCount = new Map<number, number[]>();
    result.manifest.sceneMeshes.forEach((mesh, index) => {
        const loadCount = profiledGltfLoads ? 0 : mesh.gltfAssetsBefore;
        if (loadCount < 0 || loadCount > gltfAssets.length) {
            refuseGeneration(
                "loader:gltf",
                "A scene-code mesh records an impossible glTF load count.",
                result.manifest.featureSites,
            );
        }
        const bucket = sceneMeshesByLoadCount.get(loadCount) ?? [];
        bucket.push(index);
        sceneMeshesByLoadCount.set(loadCount, bucket);
    });
    const gltfAssetRows: number[] = [];
    const appendSceneMesh = async (index: number): Promise<void> => {
        const mesh = result.manifest.sceneMeshes[index]!;
        sceneMeshRows[index] = renderableMeshFeatures.length;
        renderableMeshFeatures.push(await pinnedSceneMeshFeatures(mesh));
    };
    for (let loadCount = 0; loadCount <= gltfAssets.length; loadCount += 1) {
        for (const index of sceneMeshesByLoadCount.get(loadCount) ?? []) {
            await appendSceneMesh(index);
        }
        const asset = gltfAssets[loadCount];
        if (asset) {
            let pendingFeatures = gltfRenderableFeaturesByAsset.get(asset);
            if (!pendingFeatures) {
                pendingFeatures = gltfRenderableFeatures(
                    resolve(outputPath, "assets", asset.output),
                );
                gltfRenderableFeaturesByAsset.set(asset, pendingFeatures);
            }
            const features = await pendingFeatures;
            gltfRenderableFeatureSets.push(features);
            gltfAssetRows.push(renderableMeshFeatures.length);
            renderableMeshFeatures.push(...features);
        }
    }
    // Every reached generator stays in creation order for its resources and
    // caster material views. A live topology replacement can create two
    // successive generators for the same scene-light slot, though, and the
    // receiver still owns only one binding row for that slot.
    const generatorsByLight = [...result.manifest.shadowGenerators].sort(
        (left, right) => left.lightIndex - right.lightIndex,
    );
    const shadowLightSets = receiverShadowLightSlotSets(generatorsByLight);
    const shadowLights = shadowLightSets[0]!;
    // `rebuildSingle` computes `receiveShadows` as `mesh.receiveShadows &&
    // hasSomeShadows`, so a scene with no generator composes no receiver
    // even where a mesh asked for one.
    const receiveShadowsBit =
        shadowLights.length > 0 ? await pinnedReceiveShadowsBit() : 0;
    const dynamicReceiverBits =
        result.manifest.dynamicShadowReceivers && receiveShadowsBit !== 0
            ? [receiveShadowsBit]
            : [];
    // The runtime fallback for meshes created after registration is read
    // BEFORE the receive bit is ORed on, because it describes an ATTRIBUTE
    // set: a mesh a scene builds at run time carries the builders'
    // attributes and receives no shadow, so reading it after the OR would
    // make it ambiguous for every scene that has both a receiver and an
    // ordinary mesh. Scene code can keep creating meshes after registration
    // -- the runtime sweep spawns per-frame boxes from one compiled call
    // site -- so handles past the static table take this fallback when every
    // scene-code mesh shares one attribute set, and refuse otherwise.
    const sceneMeshAttributeValues = new Set(
        sceneMeshRows.map((row) => renderableMeshFeatures[row] ?? 0),
    );
    const runtimeMeshFeatures =
        result.manifest.sceneMeshes.length === 0
            ? await proceduralRenderableFeatures()
            : sceneMeshAttributeValues.size === 1
              ? [...sceneMeshAttributeValues][0]!
              : undefined;
    // Each receiver's bit onto its own row, in place: from here on this walk
    // is the pin's own composition key -- the primitive's attributes plus
    // `MSH_RECEIVE_SHADOWS` -- and both family tables read it. An asset
    // renderable reached through a runtime collection is handled by
    // `dynamicReceiverBits`, because it has no generation-known scene row.
    for (const index of result.manifest.shadowReceiverMeshes) {
        const row = sceneMeshRows[index]!;
        renderableMeshFeatures[row] =
            (renderableMeshFeatures[row] ?? 0) | receiveShadowsBit;
    }
    // Thin instances are different from the static attribute bits above:
    // scene code can attach a pool after a mesh was built. The pin composes
    // that as another mesh-feature arm, so scene-code PBR materials need both
    // the plain and decorated form of every base set they can be assigned to.
    // The runtime performs the matching OR from MeshRecord::thin_instanced;
    // this is the generation half of the same key.
    const hasRuntimeThinInstances =
        result.manifest.features.includes("mesh:thin-instances") ||
        result.manifest.features.includes("mesh:thin-instances-dynamic");
    const hasRuntimeThinInstanceColors =
        hasRuntimeThinInstances &&
        result.manifest.features.includes("mesh:thin-instance-colors");
    const thinInstancesBit = hasRuntimeThinInstances
        ? await pinnedThinInstancesBit()
        : 0;
    const instanceColorBit = hasRuntimeThinInstanceColors
        ? await pinnedInstanceColorBit()
        : 0;
    // Mesh opacity is another runtime arm: `setMeshOpacity` below 1 sets the
    // encoder's bit on its mesh, whenever it runs, and both PALs OR it from
    // the record at the draw (`pinned_mesh_feature_extra`). Its two
    // extensions compose for that bit alone, so registering them is what the
    // scene's own `ensureInstalled` does. The bit decorates the meshes a call
    // reaches; with an unknown target it is a runtime bit of every mesh.
    const meshOpacity = meshOpacityReach(
        result.manifest.features.includes("mesh:opacity")
            ? (await registerPinnedMeshOpacity(), meshOpacityFeatureBit())
            : undefined,
        result.manifest,
    );
    // `_computeMeshFeatures` nests the colour test under `mesh.thinInstances`:
    // 32 never exists by itself. Treat the coloured pool as a composite
    // runtime mask so the generic product below emits {plain, TI, TI+colour}
    // without inventing an impossible colour-only PBR variant.
    const runtimePbrMeshBits = [
        ...(thinInstancesBit !== 0 ? [thinInstancesBit] : []),
        ...(instanceColorBit !== 0
            ? [thinInstancesBit | instanceColorBit]
            : []),
    ];
    // A baked mesh composes under MSH_VAT where its own attributes say
    // MSH_HAS_SKELETON: `_computeMeshFeatures` writes the two as one
    // either/or, so this is a REWRITE of the asset's rows rather than
    // another bit in the runtime product. Only a scene that reached the
    // pin's own opt-in (`bakeVat`) composes them, and both PALs perform
    // the identical swap at the draw.
    const hasVat = result.manifest.features.includes("mesh:vat");
    const vatFeatureSets = async (
        features: readonly number[],
    ): Promise<readonly number[]> =>
        hasVat
            ? [
                  ...new Set([
                      ...features,
                      ...(await pinnedVatMeshFeatures(features)),
                  ]),
              ].sort((left, right) => left - right)
            : features;
    const sceneMeshFeatureSets = await Promise.all(
        result.manifest.sceneMeshes.map(async (mesh, index) =>
            (await pinnedSceneMeshFeatureSets(mesh)).map(
                (features) =>
                    features |
                    (renderableMeshFeatures[sceneMeshRows[index]!] ?? 0),
            ),
        ),
    );
    // The sets of the scene meshes `keep` selects, and their opacity arms.
    const sceneMeshSets = (
        keep: (mesh: SceneMeshManifest) => boolean,
        sets: (index: number) => readonly number[] = (index) =>
            sceneMeshFeatureSets[index]!,
    ): number[] => {
        const selected = (reached: boolean): number[] =>
            result.manifest.sceneMeshes.flatMap((mesh, index) =>
                keep(mesh) && (!reached || meshOpacity.reaches(index))
                    ? sets(index)
                    : [],
            );
        return meshOpacity.decorate(selected(false), selected(true));
    };
    const assetMaterialMeshFeatures = runtimePbrAssetFeatureSets(
        sceneMeshSets((mesh) => mesh.assetPbrMaterial !== undefined),
        runtimePbrMeshBits,
        dynamicReceiverBits,
    );
    const geometryTasks = result.manifest.geometryOutputTasks.map(
        (task, index) => ({
            index,
            attachments: task.attachments,
            emitColor: task.emitColor,
            ...(task.velocity ? { velocity: true } : {}),
        }),
    );
    const dynamicCasterViews = new Set<"no-color" | "esm-shadow">();
    for (const generator of generatorsByLight) {
        if (!generator.dynamicCasters) continue;
        dynamicCasterViews.add(
            pinnedShadowFilter(generator.kind) === "esm"
                ? "esm-shadow"
                : "no-color",
        );
    }
    const dynamicCasterSceneMeshFeatures =
        sceneMeshFeatureSets.length > 0
            ? sceneMeshSets(
                  () => true,
                  (index) =>
                      sceneMeshFeatureSets[index]!.map(
                          (features) => features & ~receiveShadowsBit,
                      ),
              )
            : meshOpacity.decorate([await proceduralRenderableFeatures()]);
    const gltfMaterialCounts = await Promise.all(
        gltfAssets.map(async (asset) => {
            const cached = gltfMaterialCountsByAsset.get(asset);
            if (cached !== undefined) return cached;
            const count = await gltfMaterialCount(
                resolve(outputPath, "assets", asset.output),
            );
            gltfMaterialCountsByAsset.set(asset, count);
            return count;
        }),
    );
    const gltfMaterialPrefix = [0];
    for (const count of gltfMaterialCounts) {
        gltfMaterialPrefix.push(gltfMaterialPrefix.at(-1)! + count);
    }
    const sceneMaterialLoadCounts =
        (profiledGltfLoads
            ? undefined
            : result.manifest.sceneMaterialGltfAssetsBefore) ??
        new Array<number>(result.manifest.sceneMaterialCount).fill(
            gltfAssets.length,
        );
    if (sceneMaterialLoadCounts.length !== result.manifest.sceneMaterialCount) {
        refuseGeneration(
            "material:pbr",
            "Scene material creation-order metadata does not match its count.",
            result.manifest.featureSites,
        );
    }
    for (const count of sceneMaterialLoadCounts) {
        if (count < 0 || count > gltfAssets.length) {
            refuseGeneration(
                "material:pbr",
                "A scene material records an impossible glTF load count.",
                result.manifest.featureSites,
            );
        }
    }
    const absoluteSceneMaterialIndex = (sceneIndex: number): number =>
        sceneIndex + gltfMaterialPrefix[sceneMaterialLoadCounts[sceneIndex]!]!;
    const assetMaterialBases = gltfAssets.map(
        (_, assetIndex) =>
            gltfMaterialPrefix[assetIndex]! +
            sceneMaterialLoadCounts.filter((count) => count <= assetIndex)
                .length,
    );
    const totalAssetMaterials = gltfMaterialPrefix.at(-1)!;
    const absoluteScenePbrMaterials = result.manifest.scenePbrMaterials.map(
        (material) => ({
            ...material,
            materialsBefore: absoluteSceneMaterialIndex(
                material.materialsBefore,
            ),
            ...(material.sourceMaterialsBefore === undefined
                ? {}
                : {
                      sourceMaterialsBefore: absoluteSceneMaterialIndex(
                          material.sourceMaterialsBefore,
                      ),
                  }),
        }),
    );
    // Every caster takes a material handle past the scene's own.
    const casterViewCount = generatorsByLight.reduce(
        (count, generator) => count + generator.casters.length,
        0,
    );
    const pluginsRegistered =
        result.manifest.features.includes("material:plugins");
    // The states writes give materials compose past every row a handle
    // names, each source row's writes merged across the targets reaching it.
    const stateWrites = new Map<number, PbrMaterialStateWrites>();
    const reachStateRow = (row: number, writes: PbrMaterialStateWrites) => {
        const known = stateWrites.get(row);
        stateWrites.set(
            row,
            known ? mergePbrStateWrites(known, writes) : writes,
        );
    };
    for (const writes of result.manifest.pbrMaterialStates ?? []) {
        const { target } = writes;
        if (target.kind === "scene") {
            reachStateRow(
                absoluteScenePbrMaterials[target.index]!.materialsBefore,
                writes,
            );
            continue;
        }
        for (const [assetIndex, asset] of gltfAssets.entries()) {
            if (target.kind === "asset" && asset.output !== target.output)
                continue;
            // A profiled document composes once for all its containers.
            if (
                target.kind === "asset" &&
                target.container !== undefined &&
                !profiledGltfLoads &&
                gltfAssets.slice(0, assetIndex).filter((each) => each === asset)
                    .length !== target.container
            )
                continue;
            for (let at = 0; at < gltfMaterialCounts[assetIndex]!; at += 1)
                reachStateRow(assetMaterialBases[assetIndex]! + at, writes);
        }
    }
    const materialStates = new PbrMaterialStates(
        totalAssetMaterials +
            result.manifest.sceneMaterialCount +
            casterViewCount,
        stateWrites,
        result.manifest.pbrPluginSignatures ?? [],
        result.manifest.pbrPluginAppends ?? [],
        result.manifest.features.includes("material:bent-normal"),
        result.manifest.features.includes("material:parallax-occlusion"),
    );
    let assetMetallicReflectanceRegistered = false;
    for (const [assetIndex, asset] of gltfAssets.entries()) {
        const materialIndexBase = assetMaterialBases[assetIndex]!;
        const path = resolve(outputPath, "assets", asset.output);
        // The scene facts every material sees, plus the ones this container
        // alone carries: `setPbrUnlit` over its own flattened mesh list is
        // the container's, not the scene's, so it travels with the asset.
        const assetComposeOptions = {
            ...sceneComposeOptions,
            ...(asset.sceneUnlit ? { sceneUnlit: asset.sceneUnlit } : {}),
            // The lightmap walk's own filter, folded here against the
            // document: which renderables it reaches is the document's
            // answer, not the scene's, and PBR composition is settled per
            // material — so what the scene carried is the predicate and
            // what composition sees is the material set it selects.
            ...(asset.sceneLightmap
                ? {
                      sceneLightmap: {
                          materials: await gltfLightmapMaterials(
                              glbDocument(path) ?? {},
                              asset.sceneLightmap.meshNamePredicate,
                              asset.selectedVariant,
                          ),
                          options: asset.sceneLightmap.options,
                      },
                  }
                : {}),
        };
        // The variant composer additionally takes the asset's selected
        // `KHR_materials_variants` name, which the material composer's own
        // options bag does not carry.
        // The light lists ride along with every row the receiver bits widen.
        const receiverOptions =
            dynamicReceiverBits.length > 0
                ? { shadowLights, shadowLightSets, perMeshLightLists }
                : {};
        const assetVariantOptions = {
            ...assetComposeOptions,
            ...(asset.selectedVariant
                ? { selectedVariant: asset.selectedVariant }
                : {}),
            materialStates,
            pluginsRegistered,
        };
        let pendingComposition = gltfMaterialCompositionsByAsset.get(asset);
        if (!pendingComposition) {
            pendingComposition = composeGltfMaterials(
                path,
                assetComposeOptions,
            );
            gltfMaterialCompositionsByAsset.set(asset, pendingComposition);
        }
        const composed = await pendingComposition;
        assetMetallicReflectanceRegistered ||= composed.some(
            (material) => material.metallicReflectanceRegistered,
        );
        const variants = await composeRenderableVariants(
            path,
            sceneArms,
            materialIndexBase,
            {
                ...assetVariantOptions,
                // The two are INDEPENDENT: a baked mesh rewrites its
                // skeleton bit to MSH_VAT, and a dynamic receiver widens
                // the same sets by the receiver bits. Chaining them as
                // else-arms dropped the VAT rewrite from any scene that
                // had both, and dropped the shadow lights from any scene
                // that had a baked mesh. The base rows go through the VAT
                // rewrite first, then the widening, then the light lists
                // ride along when there are receivers.
                meshFeatureSets: runtimePbrAssetFeatureSets(
                    meshOpacity.decorate(
                        hasVat
                            ? await vatFeatureSets(
                                  gltfRenderableFeatureSets[assetIndex] ?? [],
                              )
                            : (gltfRenderableFeatureSets[assetIndex] ?? []),
                    ),
                    // The runtime product beside the rewrite: a baked mesh
                    // that is also thin-instanced takes the per-instance VAT
                    // arm, while receiving shadows remains an independent
                    // decoration of that same key.
                    runtimePbrMeshBits,
                    dynamicReceiverBits,
                ),
                ...receiverOptions,
            },
            // A PBR mesh drawn in a geometry-output task resolves the pin's
            // own MRT arm for that task's attachment list.
            geometryTasks,
        );
        composedVariants.push(...variants);
        // A fractured or otherwise rebuilt scene mesh can retain the PBR
        // material read from its source asset. The material handle remains
        // the asset's, while the mesh-feature half of the runtime key is the
        // new scene row, so compose that legal cross-product explicitly; its
        // rows carry the receiver bits too (`runtimePbrAssetFeatureSets`).
        if (assetMaterialMeshFeatures.length > 0) {
            composedVariants.push(
                ...(await composeRenderableVariants(
                    path,
                    sceneArms,
                    materialIndexBase,
                    {
                        ...assetVariantOptions,
                        meshFeatureSets: assetMaterialMeshFeatures,
                        ...receiverOptions,
                    },
                    geometryTasks,
                )),
            );
        }
        for (const materialView of dynamicCasterViews) {
            composedVariants.push(
                ...(await composeRenderableVariants(
                    path,
                    sceneArms,
                    materialIndexBase,
                    {
                        ...assetVariantOptions,
                        materialView,
                        meshFeatureSets: dynamicCasterFeatureSets(
                            meshOpacity.decorate(
                                gltfRenderableFeatureSets[assetIndex] ?? [],
                            ),
                            dynamicCasterSceneMeshFeatures,
                            runtimePbrMeshBits,
                        ),
                    },
                )),
            );
        }
    }
    // The caster material VIEWS `registerSceneWithShadowSupport` appends at
    // run time, composed here because a PBR view resolves its variant by
    // material HANDLE and a handle the table never named resolves nothing.
    //
    // The order is the pin's own scheduling walk -- `scene.lights` in order,
    // and within each light its generator's casters in the order
    // `setShadowTaskCasterMeshes` named them -- which is the order the
    // generated `shadow.cpp` pushes them, so the handles line up by
    // construction rather than by a second rule. A Standard caster
    // contributes nothing: that family keys on feature bits and reads
    // `no_color` off the record, so its view resolves with no row at all.
    const casterViews: ScenePbrMaterialManifest[] = [];
    let casterSlot = 0;
    for (const generator of generatorsByLight) {
        for (const caster of generator.casters) {
            // EVERY caster takes a handle: `build_shadow_task` appends a
            // view for each, whichever family the caster's material
            // belongs to. Only a scene-code PBR one needs a composed row,
            // so the counter and the row list advance apart -- a Standard
            // caster ahead of a PBR one would otherwise hand the PBR view
            // the Standard view's handle.
            const materialsBefore =
                totalAssetMaterials +
                result.manifest.sceneMaterialCount +
                casterSlot;
            casterSlot += 1;
            if (caster.pbrMaterial === null) continue;
            const source = absoluteScenePbrMaterials[caster.pbrMaterial];
            if (!source) {
                refuseGeneration(
                    `shadow:${pinnedShadowFilter(generator.kind)}`,
                    "A shadow caster names scene PBR material " +
                        `${caster.pbrMaterial}, which the scene did not ` +
                        "create.",
                    result.manifest.featureSites,
                );
            }
            // Composed over its own caster's attribute set and no other:
            // the view is drawn on that mesh in the caster pass and
            // nowhere else, which is the narrowing the pin gets for free
            // by composing per renderable. The scene-wide product would
            // deploy a stage pair per arm and per attribute set, all but
            // one of them a `return;` fragment no draw can select.
            // Which view the caster takes is the generator's own filter,
            // exactly as it is for the Standard family: an ESM pass draws
            // the exponential-depth view, a PCF pass the depth-only one.
            const view =
                pinnedShadowFilter(generator.kind) === "esm"
                    ? pbrEsmShadowView(source, materialsBefore)
                    : pbrNoColorView(source, materialsBefore);
            // Without the receive bit, whatever the caster's own row says.
            // `rebuildSingle` derives `receiveShadows` as
            // `!shadowOutput && ...`, so a caster pass composes no shadow
            // fragment even for a mesh that receives one in the colour pass
            // -- which is exactly what both PALs strip from the key before
            // the lookup. A mesh that both casts and receives is where the
            // two halves have to agree.
            const casterFeatures = [
                (renderableMeshFeatures[sceneMeshRows[caster.meshIndex]!] ??
                    0) & ~receiveShadowsBit,
            ];
            casterViews.push({
                ...view,
                meshFeatureSets: expandRuntimeMeshFeatureSets(
                    meshOpacity.decorate(
                        casterFeatures,
                        meshOpacity.reaches(caster.meshIndex)
                            ? casterFeatures
                            : [],
                    ),
                    runtimePbrMeshBits,
                ),
            });
        }
    }
    for (const materialView of dynamicCasterViews) {
        for (const source of absoluteScenePbrMaterials) {
            if (source.noColorView || source.esmShadowView) continue;
            casterViews.push(
                materialView === "esm-shadow"
                    ? pbrEsmShadowView(source, source.materialsBefore)
                    : pbrNoColorView(source, source.materialsBefore),
            );
        }
    }
    const exactScenePbrMaterials = absoluteScenePbrMaterials.map((material) => {
        if (material.unknownSceneMesh || !material.sceneMeshIndices) {
            return material;
        }
        const featureSets: number[] = [];
        const reached: number[] = [];
        for (const meshIndex of material.sceneMeshIndices) {
            const row = result.manifest.sceneMeshes[meshIndex];
            const base = renderableMeshFeatures[sceneMeshRows[meshIndex]!] ?? 0;
            const sets = expandRuntimeMeshFeatureSets(
                scenePbrMeshFeatureSets(
                    base,
                    row?.thinInstances,
                    row?.thinInstanceColors === true,
                    thinInstancesBit,
                    instanceColorBit,
                ),
                dynamicReceiverBits,
            );
            featureSets.push(...sets);
            if (meshOpacity.reaches(meshIndex)) reached.push(...sets);
        }
        return {
            ...material,
            meshFeatureSets: meshOpacity
                .decorate(featureSets, reached)
                .sort((left, right) => left - right),
        };
    });
    const runtimeGltfPbrProfiles: RuntimeGltfPbrProfile[] = [];
    const runtimeGltfPbrMaterials: ScenePbrMaterialManifest[] = [];
    if (result.manifest.features.includes("loader:gltf-runtime")) {
        const hasTexturedMaterial =
            result.manifest.features.some(
                (feature) =>
                    feature.startsWith("texture:") ||
                    feature.includes("-texture"),
            ) ||
            result.manifest.scenePbrMaterials.some(
                (material) => material.hasBaseColorTexture,
            );
        const baseColorFactorValues = hasTexturedMaterial
            ? [false, true]
            : [false];
        const uvTransformValues =
            hasTexturedMaterial &&
            result.manifest.features.includes("material:standard-uv-transform")
                ? [false, true]
                : [false];
        const normalTextureValues =
            result.manifest.scenePbrMaterials.some(
                (material) => material.hasNormalTexture,
            ) ||
            result.manifest.features.includes("material:standard-bump-texture")
                ? [false, true]
                : [false];
        const occlusionTextureValues = result.manifest.features.includes(
            "material:standard-ambient-texture",
        )
            ? [false, true]
            : [false];
        const emissiveTextureValues = result.manifest.features.includes(
            "material:standard-emissive-texture",
        )
            ? [false, true]
            : [false];
        const alphaBlendValues = result.manifest.scenePbrMaterials.some(
            (material) => material.alphaBlend || material.alpha < 1,
        )
            ? [false, true]
            : [false];
        const alphaCutoffValues = result.manifest.scenePbrMaterials.some(
            (material) => (material.alphaCutOff ?? 0) > 0,
        )
            ? [false, true]
            : [false];
        const doubleSidedValues = result.manifest.scenePbrMaterials.some(
            (material) => material.doubleSided,
        )
            ? [false, true]
            : [false];
        const unlitValues = result.manifest.scenePbrMaterials.some(
            (material) => material.unlit,
        )
            ? [false, true]
            : [false];
        const runtimeGltfBaseSets = [
            ...new Set([
                ...renderableMeshFeatures,
                await proceduralRenderableFeatures(),
            ]),
        ];
        const runtimeGltfMorphBits = result.manifest.features.includes(
            "mesh:morph-targets",
        )
            ? [await pinnedMorphTargetsBit()]
            : [];
        const runtimeGltfMeshFeatureSets = expandRuntimeMeshFeatureSets(
            runtimePbrAssetFeatureSets(
                meshOpacity.decorate(
                    runtimeGltfBaseSets,
                    meshOpacity.reaches() ? undefined : [],
                ),
                runtimePbrMeshBits,
                dynamicReceiverBits,
            ),
            runtimeGltfMorphBits,
        ).sort((left, right) => left - right);
        let nextRow = materialStates.rowCount;
        for (const baseColorFactor of baseColorFactorValues)
            for (const uvTransform of uvTransformValues)
                for (const normalTexture of normalTextureValues)
                    for (const occlusionTexture of occlusionTextureValues)
                        for (const emissiveTexture of emissiveTextureValues)
                            for (const alphaBlend of alphaBlendValues)
                                for (const alphaCutoff of alphaCutoffValues)
                                    for (const doubleSided of doubleSidedValues)
                                        for (const unlit of unlitValues) {
                                            const row = nextRow++;
                                            runtimeGltfPbrProfiles.push({
                                                baseColorFactor,
                                                uvTransform,
                                                normalTexture,
                                                occlusionTexture,
                                                emissiveTexture,
                                                alphaBlend,
                                                alphaCutoff,
                                                doubleSided,
                                                unlit,
                                                row,
                                            });
                                            runtimeGltfPbrMaterials.push({
                                                materialsBefore: row,
                                                gltfAssetsBefore:
                                                    gltfAssets.length,
                                                hasBaseColorTexture: true,
                                                hasOrmTexture: true,
                                                enableSpecularAA: true,
                                                occlusionStrength:
                                                    occlusionTexture ? 1 : 0,
                                                alpha: alphaBlend ? 0.5 : 1,
                                                meshFeatureSets:
                                                    runtimeGltfMeshFeatureSets,
                                                ...(baseColorFactor
                                                    ? {
                                                          baseColorFactorRuntime:
                                                              true as const,
                                                      }
                                                    : {}),
                                                ...(uvTransform
                                                    ? {
                                                          hasUvTransform:
                                                              true as const,
                                                      }
                                                    : {}),
                                                ...(normalTexture
                                                    ? {
                                                          hasNormalTexture:
                                                              true as const,
                                                      }
                                                    : {}),
                                                ...(occlusionTexture
                                                    ? {
                                                          hasOcclusionTexture:
                                                              true as const,
                                                      }
                                                    : {}),
                                                ...(emissiveTexture
                                                    ? {
                                                          hasEmissiveTexture:
                                                              true as const,
                                                      }
                                                    : {}),
                                                ...(alphaBlend
                                                    ? {
                                                          alphaBlend:
                                                              true as const,
                                                      }
                                                    : {}),
                                                ...(alphaCutoff
                                                    ? { alphaCutOff: 0.5 }
                                                    : {}),
                                                doubleSided,
                                                ...(unlit
                                                    ? { unlit: true }
                                                    : {}),
                                            });
                                        }
    }
    const scenePbrMaterials = [
        ...exactScenePbrMaterials,
        ...casterViews,
        ...runtimeGltfPbrMaterials,
    ];
    if (scenePbrMaterials.length > 0) {
        composedVariants.push(
            ...(await composeScenePbrVariants(
                scenePbrMaterials,
                sceneArms,
                0,
                runtimePbrAssetFeatureSets(
                    meshOpacity.decorate(
                        [
                            ...renderableMeshFeatures,
                            await proceduralRenderableFeatures(),
                        ],
                        meshOpacity.reaches()
                            ? undefined
                            : result.manifest.sceneMeshes.flatMap((_, index) =>
                                  meshOpacity.reaches(index)
                                      ? [
                                            renderableMeshFeatures[
                                                sceneMeshRows[index]!
                                            ] ?? 0,
                                        ]
                                      : [],
                              ),
                    ),
                    runtimePbrMeshBits,
                    dynamicReceiverBits,
                ),
                {
                    linearImageProcessing,
                    ...(clusteredLights ? { clusteredLights } : {}),
                    metallicReflectanceRegistered:
                        assetMetallicReflectanceRegistered,
                    pluginsRegistered,
                    materialStates,
                    ...(shadowLights.length > 0
                        ? {
                              shadowLights,
                              shadowLightSets,
                              perMeshLightLists,
                          }
                        : {}),
                },
                geometryTasks,
            )),
        );
    }
    // The pin's own composed stages, one file per distinct variant. These are
    // the artifacts that replace `templates/renderer/pbr.frag.wgsl`: the
    // renderer selects per-material behaviour from uniform lanes inside one
    // fragment where Babylon composes a fragment per feature set, and this is
    // that set, written by the pin rather than transcribed here.
    const pinnedVariants = writePinnedPbrVariants(tree, composedVariants);
    // Read before the text-keyed deduplication because it is a fact about
    // what was composed, not about how many distinct files that made.
    const composedArms = unionArms(composedVariants);
    // The Standard family's pinned composition: every standard scene
    // composes its variants through the pin, and both GPU PALs draw them —
    // the transcribed standard fragment is retired.
    let standardComposition: StandardSceneComposition | undefined;
    let standardRenderableMeshFeatures: number[] | undefined;
    let standardRuntimeMeshFeatures: number | undefined;
    // The scene-code rows the Standard table keys on: the same walk both
    // families read, sliced to the scene's own meshes.
    const standardSceneMeshFeatures = sceneMeshRows.map(
        (row) => renderableMeshFeatures[row] ?? 0,
    );
    if (result.manifest.features.includes("material:standard")) {
        const runtimeStandardFeatureValues =
            result.manifest.sceneMeshes.flatMap((mesh, index) =>
                mesh.standardMaterial
                    ? [standardSceneMeshFeatures[index] ?? 0]
                    : [],
            );
        standardRuntimeMeshFeatures =
            result.manifest.sceneMeshes.length === 0
                ? await proceduralRenderableFeatures()
                : // Like the PBR fallback above, only attributes must agree.
                  // receiveShadows is already resolved from each live mesh;
                  // mixing receivers and nonreceivers must not refuse every
                  // mesh allocated after the static table (e.g. a later mode).
                  uniformRuntimeMeshAttributes(
                      runtimeStandardFeatureValues,
                      receiveShadowsBit,
                  );
        const { babylonAssets } = assetJoin;
        const sceneStandardMaterials =
            result.manifest.sceneMaterialCount >
            result.manifest.scenePbrMaterials.length;
        standardComposition = await composeSceneStandardVariants({
            babylonAssets: [...babylonAssets.values()],
            fog: result.manifest.features.includes("renderer:fog"),
            linearOutput: result.manifest.features.includes(
                "material:standard-linear",
            ),
            ...(rectAreaLightings ? { rectAreaLightings } : {}),
            vertexColors: result.manifest.features.includes(
                "material:standard-vertex-colors",
            ),
            skeleton: result.manifest.features.includes(
                "material:standard-skeleton",
            ),
            vertexAlpha: result.manifest.features.includes("mesh:vertex-alpha"),
            noColorViews: result.manifest.features.includes(
                "material:no-color-view",
            ),
            esmShadowViews: result.manifest.features.includes("shadow:esm"),
            emissiveRenderTexture: result.manifest.features.includes(
                "material:standard-emissive-render-texture",
            ),
            diffuseRenderTexture: result.manifest.features.includes(
                "material:standard-diffuse-render-texture",
            ),
            diffusePixelsTexture: result.manifest.features.includes(
                "material:standard-diffuse-pixels-texture",
            ),
            diffuseSolidTexture: result.manifest.features.includes(
                "material:standard-diffuse-solid-texture",
            ),
            diffuseFileTexture: result.manifest.features.includes(
                "material:standard-diffuse-file-texture",
            ),
            emissiveFileTexture: result.manifest.features.includes(
                "material:standard-emissive-file-texture",
            ),
            lightmapFileTexture: result.manifest.features.includes(
                "material:standard-lightmap",
            ),
            bumpFileTexture: result.manifest.features.includes(
                "material:standard-bump",
            ),
            parallaxOcclusion: result.manifest.features.includes(
                "material:parallax-occlusion",
            ),
            softTransparentShadow: result.manifest.features.includes(
                "material:standard-soft-transparent-shadow",
            ),
            uvTransform: result.manifest.features.includes(
                "material:standard-uv-transform",
            ),
            standardMaterialPlugins: result.manifest.standardMaterialPlugins,
            standardMaterialPluginInputs:
                result.manifest.standardMaterialPluginInputs,
            standardMaterialPluginMeshFeatureValues:
                standardPluginMeshFeatureValues(
                    result.manifest.standardMaterialPlugins.length,
                    result.manifest.sceneMeshes,
                    standardSceneMeshFeatures,
                    thinInstancesBit,
                    instanceColorBit,
                    meshOpacity,
                ),
            thinInstances: hasRuntimeThinInstances,
            thinInstanceColors: hasRuntimeThinInstanceColors,
            ...(meshOpacity.bit !== undefined
                ? {
                      meshOpacity: {
                          bit: meshOpacity.bit,
                          ...(meshOpacity.reaches()
                              ? {}
                              : {
                                    values: [
                                        ...new Set(
                                            expandRuntimeMeshFeatureSets(
                                                standardSceneMeshFeatures.filter(
                                                    (_, index) =>
                                                        meshOpacity.reaches(
                                                            index,
                                                        ),
                                                ),
                                                dynamicReceiverBits,
                                            ),
                                        ),
                                    ],
                                }),
                      },
                  }
                : {}),
            morphTargets:
                result.manifest.features.includes("mesh:morph-targets"),
            deformationVelocity: result.manifest.features.includes(
                "renderer:geometry-velocity",
            ),
            sceneMaterials: sceneStandardMaterials,
            sceneMeshFeatureValues: [
                ...new Set(
                    expandRuntimeMeshFeatureSets(
                        result.manifest.standardMaterialUnknownMesh
                            ? renderableMeshFeatures
                            : standardSceneMeshFeatures,
                        dynamicReceiverBits,
                    ),
                ),
            ],
            shadowLights,
            geometryTasks: result.manifest.geometryOutputTasks.map(
                (task, index) => ({
                    index,
                    attachments: task.attachments,
                    emitColor: task.emitColor,
                    ...(task.velocity ? { velocity: true } : {}),
                }),
            ),
        });
        if (babylonAssets.size === 0) {
            // The PBR-family walk above is actually a shared mesh-feature
            // walk: with glTF plus scene builders it already follows runtime
            // creation order, including a scene mesh created before a later
            // glTF load. Standard reads the same pinned mesh bits, so retain
            // that exact interleaving instead of rebuilding assets-first.
            standardRenderableMeshFeatures = [...renderableMeshFeatures];
        } else {
            // `.babylon` records carry no composition-relevant bits. No
            // adopted `.babylon` scene interleaves a scene-code builder with
            // its load, and that format is not represented by the glTF load
            // count recorded on a builder, so retain its loader-order path.
            standardRenderableMeshFeatures = [];
            let gltfAssetIndex = 0;
            for (const asset of result.manifest.assets) {
                if (asset.kind === "gltf") {
                    standardRenderableMeshFeatures.push(
                        ...(gltfRenderableFeatureSets[gltfAssetIndex] ?? []),
                    );
                    gltfAssetIndex += 1;
                } else if (asset.kind === "babylon") {
                    const count = babylonAssets.get(
                        asset.output,
                    )!.renderableCount;
                    for (let index = 0; index < count; index += 1) {
                        standardRenderableMeshFeatures.push(0);
                    }
                }
            }
            standardRenderableMeshFeatures.push(...standardSceneMeshFeatures);
        }
    }
    // Every node graph the scene parsed, compiled by the pin's own emitter
    // and pipeline builder. The index is the scene's reach order, which is
    // what `create_node_material` was given.
    const nodeVariants: NodeVariantManifestEntry[] = [];
    if (result.manifest.nodeMaterials.length > 0 && geometryTasks.length > 0) {
        for (const asset of uniqueGltfAssets) {
            const document = glbDocument(
                resolve(outputPath, "assets", asset.output),
            );
            const reason = document
                ? await nodeGeometryAssetRefusal(document)
                : "an unreadable glTF document";
            // The per-document half of the node-geometry rule in the
            // unsupported-combination table (`generation-refusal.ts`):
            // evaluated here because only this walk has the documents.
            if (reason)
                refuseGeneration(
                    "renderer:geometry-output",
                    `Node geometry views do not represent ${reason} in '${asset.output}'.`,
                    result.manifest.featureSites,
                );
        }
    }
    const repositoryRoot =
        result.manifest.nodeMaterials.length > 0
            ? findRepositoryRoot(dirname(resolve(result.manifest.source)))
            : "";
    for (const [index, material] of result.manifest.nodeMaterials.entries()) {
        const graph =
            material.kind === "literal"
                ? material.graph
                : await executeModuleGraph({
                      modulePath: resolve(repositoryRoot, material.module),
                      exportName: material.exportName,
                  });
        const label =
            material.kind === "literal"
                ? `${index}`
                : `${material.module}#${material.exportName}`;
        // Which lights this graph receives from, and whether the scene
        // casts a shadow from it: the receiver's bindings and the caster's
        // second module are both the pin's own answers, and both need the
        // scene's own generator list to ask for. Each generator's FILTER
        // comes off the pinned factory its kind names -- the same read the
        // composed families' slots make -- so a family added without a
        // receiver arm refuses rather than being taken for a neighbour.
        const graphShadowLights = material.shadowLights.map((light) => ({
            lightIndex: light.lightIndex,
            shadowType: pinnedShadowFilter(
                result.manifest.shadowGenerators[light.generatorIndex]!.kind,
            ),
        }));
        const castsEsmShadow = result.manifest.shadowGenerators.some(
            (generator) =>
                pinnedShadowFilter(generator.kind) === "esm" &&
                (generator.dynamicCasters ||
                    generator.casters.some(
                        (caster) => caster.nodeMaterial === index,
                    )),
        );
        const castsPcfShadow = result.manifest.shadowGenerators.some(
            (generator) =>
                pinnedShadowFilter(generator.kind) === "pcf" &&
                (generator.dynamicCasters ||
                    generator.casters.some(
                        (caster) => caster.nodeMaterial === index,
                    )),
        );
        const composed = await composeNodeMaterial(graph, label, {
            hasInstances: material.hasInstances,
            shadowLights: graphShadowLights,
            castsEsmShadow,
            blockEmitters: material.blockEmitters,
            pinnedBlockLoader: material.pinnedBlockLoader,
            castsPcfShadow,
            softTransparentShadow: material.softTransparentShadow === true,
            // A geometry-output task draws every mesh the scene admits,
            // so a graph in a scene carrying one is drawn by it and
            // composes a view per task -- the same reason the PBR family
            // composes an MRT variant per task from the same list.
            geometryTasks,
        });
        // Slot initialization may follow construction. The native builder
        // observes missing textures at the pin's binding point, in source
        // deferred-builder order, rather than while composing its shader.
        // Extra keys are inert upstream: parseNodeMaterialFromSnippet walks
        // the COMPILED texture bindings and looks each one up in
        // options.textures; it never walks the options record itself. Scene
        // 83 deliberately supplies PositionSample for a disconnected
        // TextureBlock, which the graph walk emits no binding for, so that
        // key is ignored while the reached AoDepth binding remains checked.
        nodeVariants.push({
            index,
            ...nodeVariantStageStems(index),
            composed,
        });
    }
    const runtimeProfileRows = new Set(
        result.manifest.sceneMeshes.flatMap((mesh, index) =>
            mesh.runtimeInstances ? [sceneMeshRows[index]!] : [],
        ),
    );
    // A profiled program's scene rows come first, so every row past them
    // is a container's, announced by its load rather than counted as the
    // next original. The same holds for materials: the documents occupy
    // the first composed slots, and each loaded material's profile maps
    // onto its own slot after the scene's PBR profiles.
    const firstContainerRow = profiledGltfLoads
        ? sceneMeshRows.length
        : renderableMeshFeatures.length;
    const rows = renderableMeshFeatures.map((_, row) => row);
    const scenePbrMaterialIndices = absoluteScenePbrMaterials.map(
        (material) => material.materialsBefore,
    );
    const gltfContainerProfiles = profiledGltfLoads
        ? gltfAssets.map((asset, index) => ({
              output: asset.output,
              materials:
                  scenePbrMaterialIndices.length + assetMaterialBases[index]!,
              meshes: gltfAssetRows[index]!,
          }))
        : undefined;
    if (profiledGltfLoads) {
        for (let slot = 0; slot < totalAssetMaterials; slot += 1) {
            scenePbrMaterialIndices.push(slot);
        }
    }
    return {
        lightKinds,
        toneMappingStates,
        gltfAssets,
        scenePbrMaterialIndices,
        pbrMaterialStateRows: materialStates.stateRows,
        runtimeGltfPbrProfiles,
        pinnedMaterialCount:
            materialStates.rowCount + runtimeGltfPbrProfiles.length,
        renderableMeshFeatures,
        meshProfiles:
            runtimeProfileRows.size > 0 || profiledGltfLoads
                ? {
                      sceneRows: [
                          ...sceneMeshRows,
                          ...rows.slice(firstContainerRow),
                      ],
                      staticRows: rows.filter(
                          (row) =>
                              row < firstContainerRow &&
                              !runtimeProfileRows.has(row),
                      ),
                      rowCount: renderableMeshFeatures.length,
                  }
                : undefined,
        gltfContainerProfiles,
        pinnedVariants,
        runtimeMeshFeatures,
        standardComposition,
        standardRenderableMeshFeatures,
        standardRuntimeMeshFeatures,
        standardPluginBindings,
        nodeVariants,
        composedArms,
    };
}
