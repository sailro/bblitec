import type { BabylonCompositionAsset } from "./babylon-asset-features.js";
import { CppDefinitions, type CppModule } from "./cpp-definitions.js";
/**
 * Composes Standard-material shader variants through Babylon Lite's own
 * pipeline — the Standard sibling of `pinned-pbr-variants.ts`.
 *
 * Babylon composes one fragment per material feature set through
 * `composeStandardShader` (`standard-pipeline.ts`), and both backends draw
 * every Standard material through the variants composed here — the
 * hand-rewritten fragment this replaced re-expressed every upstream fork
 * behind uniform lanes, and each was a place it could drift. Nothing in this module
 * decides what a variant contains: the feature bits come from the pin's own
 * `_computeStandardMaterialFeatures`, the fragments from the pin's own std-*
 * fragment modules, and the assembly from `composeShader` via
 * `composeStandardShader` — the same execute-the-pin shape the shipped PBR
 * migration uses.
 *
 * How this repo's reach signals map onto the pin's bits, with the deriving
 * pinned site for each (all in `standard-material.ts`
 * `_computeStandardMaterialFeatures` unless noted; the renderable half is
 * `standard-renderable.ts` `rebuildSingle`):
 *
 * - `.babylon` material `diffuseTexture` → `HAS_DIFFUSE_TEXTURE` (and
 *   `NEEDS_UV`); `coordinatesIndex === 1` → `DIFFUSE_USES_UV2` (+`NEEDS_UV2`).
 * - `emissiveTexture` → `HAS_EMISSIVE_TEXTURE`; a render-texture source
 *   (`_sampleType === "depth"`) → `HAS_DEPTH_EMISSIVE_TEXTURE`.
 * - `bumpTexture` → `HAS_BUMP_TEXTURE` (the composed variant's `bT` binding
 *   is what `BBLITE_MATERIAL_STANDARD_BUMP` and the loader's bump slot read).
 * - `specularTexture` → `HAS_SPECULAR_TEXTURE`; `coordinatesIndex === 1` →
 *   `SPECULAR_USES_UV2`.
 * - `ambientTexture` → `HAS_AMBIENT_TEXTURE`; `coordinatesIndex === 1` →
 *   `AMBIENT_USES_UV2`.
 * - `opacityTexture` → `HAS_OPACITY_TEXTURE`; its `getAlphaFromRGB` →
 *   `opacityFromRGB` → `OPACITY_FROM_RGB`, exactly the pin's own loader
 *   write (`load-babylon.ts` TEX_SLOTS opacity `extra`). Sponza's chain,
 *   plant and Deg masks are the reached case.
 * - `setStandardLightmapTexture` → `HAS_LIGHTMAP_TEXTURE`; UV channel,
 *   shadowmap blending and `uAng === Math.PI` follow the extension's detect.
 * - `backFaceCulling === false` → `DOUBLE_SIDED` (pipeline cull state; no
 *   WGSL change).
 * - `reflectionCubeTexture` → `HAS_CUBE_REFLECTION`; a 2D
 *   `reflectionTexture` → `HAS_REFLECTION_TEXTURE` (`load-babylon.ts`
 *   TEX_SLOTS reflectionTexture, `skipIf` isCube — Sponza's vase and lion
 *   reflections are the reached case; `level` and `coordinatesMode` are
 *   uniform lanes, not composition inputs).
 * - `disableLighting` → `DISABLE_LIGHTING`; `alpha < 1` →
 *   `MATERIAL_ALPHA_BLEND`.
 * - Feature `material:standard-vertex-colors` → the pin's opt-in
 *   `enableStandardVertexColors` + a mesh colour buffer: `rebuildSingle`
 *   pushes `_stdVertexColorFragment(hasDiffuse, vertexAlpha)`, and
 *   `hasVertexAlpha` adds `VERTEX_ALPHA | MATERIAL_ALPHA_BLEND`.
 * - Feature `renderer:fog` → `scene.fog`: `standard-group-builder.ts` builds
 *   `sceneShader = { _features: STD_SCENE_FOG, _fragments: [fogFragment] }`.
 * - A `.babylon` asset's light count, kinds and per-mesh light lists
 *   (`standardLightLists`) map to **no feature bit**: the pinned fragment
 *   always declares `array<LightEntry, MAX_LIGHTS>` and loops
 *   `min(mesh.lc, MAX_LIGHTS)` through `mli()` (`standard-template.ts`
 *   LIGHTING_FN + `lights-ubo.ts`), so all three are UBO data.
 * - `geometryOutputTasks` → the pin's own MRT arm,
 *   `composeStandardGeometryShader` (`standard-geometry-output-shader.ts`),
 *   reached through a material view carrying
 *   `(features & ~MATERIAL_ALPHA_BLEND) | GEOMETRY_OUTPUT`.
 * - Feature `material:no-color-view` → `NO_COLOR_OUTPUT` as a pass feature
 *   (`no-color-view.ts` ORs it onto the view).
 *
 * Everything the pin's renderable can reach that this repo cannot yet supply
 * throws by name below.
 */
import ts from "typescript";
import { jsToUint32Call } from "./lowering/pinned-operators.js";
import {
    reachCsmReceiverFactories,
    reachPcfReceiverPlaneBias,
    type ShadowLightSlot,
} from "./pinned-shadow-slots.js";
import { LoweringContext, sharedPinnedContext } from "./lowering/context.js";
import { lowerStandardUvTransformWriter } from "./lowering/standard-uv-transform-lowerer.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./lowering/pinned-numeric-lowerer.js";
import { pinnedStandardMeshAlpha } from "./lowering/standard-mesh-alpha.js";
import {
    ACTIVE_PARALLAX_OCCLUSION,
    lowerStandardParallaxParams,
} from "./lowering/parallax-occlusion.js";
import {
    lowerStandardMaterialFeatures,
    lowerStandardTextureLevel,
    lowerStandardUvInverted,
    type StandardFeatureExtension,
} from "./lowering/standard-material-features.js";
import { standardFeatureRecordSources } from "./lowering/standard-material-record-sources.js";
import {
    geometryAttachmentsPbrOnly,
    geometryAttachmentTypes,
    importPinnedModule,
} from "./pinned-shader-composer.js";
import {
    pinnedGeometryVelocityScope,
    type GeometryVelocityState,
} from "./pinned-geometry-velocity.js";
import {
    isPinnedBindingDecl,
    pinnedTextureSamplerPairs,
    type MaterialPluginManifest,
    type MaterialPluginSamplerManifest,
    type PinnedBindingDecl,
    standardPluginFeatureBits,
} from "./pinned-material-plugins.js";
import {
    pinnedModuleBinding,
    pinnedModuleFunction,
} from "./lowering/pinned-shader-builders.js";
import { refuseGeneration } from "./generation-refusal.js";
import { arrayOf, objectMember } from "./json-fields.js";
import { pinnedBabylonMaterials } from "./pinned-babylon-materials.js";
import {
    pinnedAreaStandardContext,
    pinnedRectAreaEmissionStandard,
    pinnedRectAreaStandard,
    rectAreaLightingModes,
    rectAreaTextureRows,
    type RectAreaLighting,
    type RectAreaLightingMode,
} from "./pinned-rect-area-lights.js";

/** The pinned modules the contracts below are keyed on when they refuse. */
const SKELETON_FRAGMENT_MODULE = "src/shader/fragments/skeleton-fragment.ts";

/** The material fields the pin's Standard feature derivation reads. */
export interface PinnedStandardMaterialInput {
    readonly diffuseTexture?: unknown;
    readonly diffuseCoordIndex?: number;
    readonly emissiveTexture?: unknown;
    readonly bumpTexture?: unknown;
    readonly specularTexture?: unknown;
    readonly specularCoordIndex?: number;
    readonly ambientTexture?: unknown;
    readonly ambientCoordIndex?: number;
    readonly lightmapTexture?: unknown;
    readonly lightmapCoordIndex?: number;
    readonly useLightmapAsShadowmap?: boolean;
    readonly opacityTexture?: unknown;
    readonly opacityFromRGB?: boolean;
    readonly reflectionTexture?: unknown;
    readonly reflectionCubeTexture?: unknown;
    /** The pin's default is `true` (`createStandardMaterial`); an absent
     *  value is normalized to it so `DOUBLE_SIDED` needs an explicit opt-in
     *  the way it does upstream. */
    readonly backFaceCulling?: boolean;
    readonly disableLighting?: boolean;
    /** Defaults to the pin's 1; below 1 adds `MATERIAL_ALPHA_BLEND`. */
    readonly alpha?: number;
    /** `enableMaterialUvTransform(material)` marked this material, which is
     *  what `stdUvTransformExt._meshFeatures` reads. */
    readonly _hasUvTx?: boolean;
    /** `material.plugins = [...]`: the compiler's own 1-based index for the
     *  list, which is the one the pin's Standard bridge baked and the one the
     *  material record carries. The bits come from that bake. */
    readonly pluginIndex?: number;
    /** `setStandardSoftTransparentShadow(material)` marked this material for dithered caster passes. */
    readonly _softTransparentShadow?: boolean;
    [key: string]: unknown;
}

/** A composed Standard variant plus the bits that produced it. */
export interface PinnedStandardVariant {
    /** The pin's own key: the composed fragment ids joined `|`, from
     *  `composeShader`'s `_fragmentKey` (empty for the bare template). */
    fragmentKey: string;
    features: number;
    meshFeatures: number;
    vertexWgsl: string;
    fragmentWgsl: string;
}

export interface PinnedStandardComposeOptions {
    /** The pin's explicit Standard skeleton registration. */
    skeleton?: boolean;
    /** `setStandardSoftTransparentShadow`: register the caster dithering extension. */
    softTransparentShadow?: boolean;
    /** The pin's `MSH_*` bits for the mesh this material is drawn on. */
    meshFeatures?: number;
    /** Bits a material view ORs in — `NO_COLOR_OUTPUT` is the reached one. */
    passFeatures?: number;
    /** `scene.fog`: composes the pin's std-fog fragment as the scene shader. */
    fog?: boolean;
    /** `enableLinearStandardMaterials`: composes the pin's `std-linear-output` fragment. */
    linearOutput?: boolean;
    /**
     * `enableRectAreaLights(scene)` installed the scene's Standard hooks:
     * `standard-group-builder.ts` then takes the scene shader context from
     * the lighting's `_standard(fog)` (the solid or the textured area
     * context), whose `_materialFeatures` every renderable ORs into its
     * word before the extension loop.
     */
    rectAreaLighting?: RectAreaLighting;
    /**
     * The pin's opt-in vertex-colour fragment
     * (`enableStandardVertexColors` + a mesh colour buffer). `vertexAlpha`
     * mirrors `mesh.hasVertexAlpha`, which also adds
     * `VERTEX_ALPHA | MATERIAL_ALPHA_BLEND` the way `rebuildSingle` does.
     */
    vertexColors?: { vertexAlpha: boolean };
    /** `mesh.hasVertexAlpha`, including an instance-colour-only mesh. */
    vertexAlpha?: boolean;
    /**
     * Compose the pin's geometry-output MRT arm instead of the colour
     * fragment. Attachment names are the manifest's
     * `GeometryTextureTypeName`s, mapped onto the pin's enum here.
     */
    geometry?: {
        attachments: readonly string[];
        emitColor: boolean;
        /**
         * The velocity module state a LINEAR_VELOCITY view composes under:
         * `enableGeometryVelocity`'s output and deformation feature, or the
         * deformation feature a task preload loads
         * (`pinned-geometry-velocity.ts`). Absent, neither is installed.
         */
        velocity?: GeometryVelocityState;
    };
    /**
     * The scene's shadow-casting lights, in `scene.lights` order — the
     * slots `rebuildSingle` hands `shadowFragment`. Every receiving mesh in
     * a build shares them (the pin keys its shadow bind group on the
     * layout alone for exactly that reason), so this is a scene input
     * rather than a per-material one; a variant whose mesh carries
     * `MSH_RECEIVE_SHADOWS` needs it and refuses without it.
     */
    shadowLights?: readonly ShadowLightSlot[];
}

/** The subset of a pinned std extension the composition path reads. */
interface StdExtDescriptor {
    _id: string;
    _feature: number;
    _meshFeatures?: (meshFeatures: number, material?: unknown) => number;
    _frag: (
        features: number,
        meshFeatures: number,
        material?: unknown,
    ) => unknown;
}

/**
 * The pin's own optional-texture extensions.
 *
 * Each is registered by its own setter (`setStandardBumpTexture` and its
 * siblings) or, for a `.babylon` material, by the loader; iteration order is
 * `_getStdExtsSorted()` — sorted by id — either way, and none of these
 * contributes `_meshFeatures`, so registering all eight unconditionally
 * composes identically for every feature set while keeping the process-global
 * registry independent of which scene composes first (the same reasoning as
 * the PBR environment extension).
 *
 * Registering them is also a precondition of *deriving* features at all: each
 * texture's detection is its extension's own `_detect`, so an unregistered one
 * silently contributes no bit.
 *
 * The pin ships two more that contribute through `_meshFeatures` instead of
 * `_detect`: `standardMeshFeatureExtensionModules` below carries one, and
 * `stdSkeletonExt` joins for a scene that calls `enableStandardSkeleton()`. A
 * skinned mesh without that call is refused.
 */
const standardExtensionModules: ReadonlyArray<readonly [string, string]> = [
    ["material/standard/fragments/normal-map-fragment.js", "bumpStdExt"],
    ["material/standard/fragments/std-emissive-fragment.js", "stdEmissiveExt"],
    ["material/standard/fragments/std-specular-fragment.js", "stdSpecularExt"],
    ["material/standard/fragments/std-ambient-fragment.js", "stdAmbientExt"],
    ["material/standard/fragments/std-lightmap-fragment.js", "stdLightmapExt"],
    ["material/standard/fragments/std-opacity-fragment.js", "stdOpacityExt"],
    [
        "material/standard/fragments/std-reflection-fragment.js",
        "stdReflectionExt",
    ],
    [
        "material/standard/fragments/std-cube-reflection-fragment.js",
        "stdCubeReflectionExt",
    ],
];

/**
 * The pin's mesh-phase extension: it carries no `_detect` at all and
 * contributes its feature bit from `_meshFeatures(meshFeatures, material)`.
 *
 * Registering it is still free for every other scene, which is what keeps it
 * beside the eight rather than behind a per-scene switch: its `_meshFeatures`
 * reads `material._hasUvTx`, nothing but `enableMaterialUvTransform` sets
 * that, and `_computeStandardMaterialFeatures`' own loop skips an extension
 * with no `_detect`. So the process-global registry stays independent of
 * which scene composes first, exactly as the eight above do. What IS gated on
 * reach is the generated derivation line, because that is where the pin's own
 * opt-in lives — a scene that never calls the enabler compiles the same
 * bytes it always did.
 */
const standardMeshFeatureExtensionModules: ReadonlyArray<
    readonly [string, string]
> = [
    [
        "material/standard/fragments/std-uv-transform-fragment.js",
        "stdUvTransformExt",
    ],
];

/** A `lib`-relative runtime module, as the source path its AST is read at. */
function pinnedSourcePath(runtimeModule: string): string {
    return `src/${runtimeModule.replace(/\.js$/, ".ts")}`;
}

/** The parallax occlusion extension's module, which its setter registers. */
const STANDARD_PARALLAX_MODULE =
    "material/standard/fragments/std-parallax-occlusion-fragment.js";

/**
 * The registered extensions a scene's feature word reads: the optional
 * textures always, the mesh-phase and parallax ones through their enablers.
 */
export function standardFeatureExtensions(options: {
    readonly parallax?: boolean;
    readonly uvTransform: boolean;
}): StandardFeatureExtension[] {
    const hook = (
        [module, name]: readonly [string, string],
        source: StandardFeatureExtension["hook"],
    ): StandardFeatureExtension => ({
        module: pinnedSourcePath(module),
        name,
        hook: source,
    });
    return [
        ...standardExtensionModules.map((row) => hook(row, "_detect")),
        ...(options.parallax
            ? [
                  hook(
                      [STANDARD_PARALLAX_MODULE, "stdParallaxOcclusionExt"],
                      "_detect",
                  ),
              ]
            : []),
        ...(options.uvTransform
            ? standardMeshFeatureExtensionModules.map((row) =>
                  hook(row, "_meshFeatures"),
              )
            : []),
    ];
}

let registered: Promise<void> | undefined;

async function registerStandardExtensions(): Promise<void> {
    registered ??= (async () => {
        const flags = await importPinnedModule<{
            _registerStdExt: (ext: StdExtDescriptor) => void;
        }>("material/standard/standard-flags.js");
        for (const [path, exportName] of [
            ...standardExtensionModules,
            ...standardMeshFeatureExtensionModules,
        ]) {
            const module =
                await importPinnedModule<Record<string, StdExtDescriptor>>(
                    path,
                );
            const ext = module[exportName];
            if (!ext) {
                refuseGeneration(
                    path,
                    `Pinned module ${path} no longer exports ` +
                        `${exportName}.`,
                );
            }
            flags._registerStdExt(ext);
        }
        // `enableRectAreaLights` registers the solid one and the emission
        // seam the textured one. Each `_frag` composes only for a word
        // carrying its own `_feature`, which only its area scene context ORs
        // in, so registering both for every scene is inert the same way the
        // eight above are.
        flags._registerStdExt((await pinnedRectAreaStandard()).rectAreaStdExt);
        flags._registerStdExt(
            (await pinnedRectAreaEmissionStandard()).rectAreaEmissionStdExt,
        );
        // `setStandardParallaxOcclusion` registers it; its `_detect` answers
        // zero for a material with no `_parallaxOcclusion`, which only
        // `material:parallax-occlusion` writes.
        flags._registerStdExt(
            (
                await importPinnedModule<{
                    stdParallaxOcclusionExt: StdExtDescriptor;
                }>(STANDARD_PARALLAX_MODULE)
            ).stdParallaxOcclusionExt,
        );
    })();
    return registered;
}

/** Optional mesh factories remain local to this scene's composition. */
async function standardExtensions(
    skeleton = false,
    softTransparentShadow = false,
): Promise<readonly StdExtDescriptor[]> {
    await registerStandardExtensions();
    const flags = await importPinnedModule<{
        _getStdExtsSorted: () => readonly StdExtDescriptor[];
    }>("material/standard/standard-flags.js");
    const extensions = [...flags._getStdExtsSorted()];
    if (skeleton) {
        const module = await importPinnedModule<{
            stdSkeletonExt: StdExtDescriptor;
        }>("material/standard/fragments/std-skeleton-fragment.js");
        extensions.push(module.stdSkeletonExt);
    }
    if (softTransparentShadow) {
        const module = await importPinnedModule<{
            stdSoftTransparentShadowExt: StdExtDescriptor;
        }>(
            "material/standard/fragments/std-soft-transparent-shadow-fragment.js",
        );
        extensions.push(module.stdSoftTransparentShadowExt);
    }
    return skeleton || softTransparentShadow
        ? extensions.sort((a, b) => a._id.localeCompare(b._id))
        : extensions;
}

/**
 * Derives a material's Standard feature bits the way the pin does.
 *
 * The input is normalized with the two defaults `createStandardMaterial`
 * seeds — `backFaceCulling: true` and `alpha: 1` — because the pin's detect
 * reads them as plain truthiness (`!m.backFaceCulling`, `m.alpha < 1`) and an
 * absent property would otherwise flip bits no upstream material flips.
 */
export async function pinnedStandardMaterialFeatures(
    material: PinnedStandardMaterialInput,
): Promise<number> {
    // 1.23 moved every optional texture's detection into its own extension,
    // so registration is now a precondition of *deriving* features, not only
    // of composing a fragment: an unregistered extension silently contributes
    // no bit and the variant table comes out short.
    await registerStandardExtensions();
    const materialModule = await importPinnedModule<{
        _computeStandardMaterialFeatures: (
            material: PinnedStandardMaterialInput,
        ) => number;
    }>("material/standard/standard-flags.js");
    // The plugin bridge's index is a *bake*, not a detection: Standard's
    // feature computation is not extension-extensible, so `registerStdPlugins`
    // writes `_computeStandardMaterialFeatures(mat) | (idx << SHIFT)` into
    // the material's cached `_renderFeatures` and `rebuildSingle` reads that
    // word back. This is the same OR over the same two halves.
    return (
        materialModule._computeStandardMaterialFeatures({
            ...pinnedOptInSlots(material),
            backFaceCulling: material.backFaceCulling ?? true,
            alpha: material.alpha ?? 1,
        }) | (await standardPluginFeatureBits(material.pluginIndex))
    );
}

/**
 * The feature word one renderable composes with.
 *
 * `buildStandardMeshRenderables` ORs every registered extension's
 * `_meshFeatures(meshFeatures, material)` onto the material's own word before
 * composing and before keying its caches, so a selector row keyed on the
 * material word alone would never match a marked material at run time. This
 * is that OR, taken from the same registry.
 */
async function pinnedStandardRenderableFeatures(
    material: PinnedStandardMaterialInput,
    meshFeatures: number,
    skeleton = false,
    // A caster view's pass bits, which ride the view's own word.
    passFeatures = 0,
): Promise<number> {
    const features = await pinnedStandardMaterialFeatures(material);
    let word = features;
    for (const ext of await standardExtensions(skeleton)) {
        word |=
            ext._meshFeatures?.(
                meshFeatures,
                standardHookMaterial(material, features | passFeatures),
            ) ?? 0;
    }
    return word;
}

/**
 * The material a hook receives, as `rebuildSingle` hands it: the opt-in
 * slots, and the `_renderFeatures` word the drawn material carries -- a
 * caster view's own, pass bit included, which mesh opacity's
 * `_meshFeatures` tests.
 */
function standardHookMaterial(
    material: PinnedStandardMaterialInput,
    renderFeatures: number,
): Record<string, unknown> {
    return {
        ...pinnedOptInSlots(material),
        _renderFeatures: { features: renderFeatures },
    };
}

/**
 * The optional texture slots, under the names the pin reads them by.
 *
 * 1.23 moved each behind its own setter and renamed the field it stores into
 * (`emissiveTexture` became `_emissiveTexture`), so a scene bundles only the
 * fragments it uses. That is the pin's bundling convention rather than a fact
 * about a material, so this port keeps its own names and translates here --
 * the one place the input crosses into pinned code.
 */
function pinnedOptInSlots(
    material: PinnedStandardMaterialInput,
): Record<string, unknown> {
    const translated: Record<string, unknown> = {
        ...material,
        _pi: material.pluginIndex ?? 0,
    };
    // The slots the pin reads under a leading underscore are exactly the ones
    // it moved behind a setter, and the record-source table already names
    // them that way. Deriving the list from it means the two cannot drift --
    // an untranslated slot derives as untextured, silently.
    const slots = Object.keys(standardFeatureRecordSources)
        .filter((key) => key.startsWith("_"))
        .map((key) => key.slice(1));
    for (const slot of slots) {
        if (slot in translated) {
            translated[`_${slot}`] = translated[slot];
            delete translated[slot];
        }
    }
    return translated;
}

interface ComposedStandardShader {
    _vertexWGSL: string;
    _fragmentWGSL: string;
    _fragmentKey: string;
}

/**
 * Composes the Standard variant for one material.
 *
 * The fragments array is assembled exactly the way
 * `standard-renderable.ts#rebuildSingle` assembles it — morph first (its
 * `_pc` hook must sit at index 0 for `composeStandardShader` to apply it),
 * then each registered extension's `_frag` in sorted-id order, then the
 * vertex-colour fragment — and every renderable input this repo cannot yet
 * supply throws by name rather than composing a plausible neighbour.
 */
export async function composePinnedStandardVariant(
    material: PinnedStandardMaterialInput,
    options: PinnedStandardComposeOptions = {},
): Promise<PinnedStandardVariant> {
    await registerStandardExtensions();
    const [flags, meshBits, pipeline, fog, vertexColor, morph, thinInstance] =
        await Promise.all([
            importPinnedModule<{
                _getStdExtsSorted: () => readonly StdExtDescriptor[];
                STD_SCENE_FOG: number;
                HAS_DIFFUSE_TEXTURE: number;
                MATERIAL_ALPHA_BLEND: number;
                ESM_SHADOW_OUTPUT: number;
                NO_COLOR_OUTPUT: number;
                GEOMETRY_OUTPUT: number;
                HAS_SKELETON: number;
            }>("material/standard/standard-flags.js"),
            importPinnedModule<{
                MSH_HAS_SKELETON: number;
                MSH_HAS_SKELETON_8: number;
                MSH_VAT: number;
                MSH_HAS_MORPH_TARGETS: number;
                MSH_HAS_THIN_INSTANCES: number;
                MSH_HAS_INSTANCE_COLOR: number;
                MSH_RECEIVE_SHADOWS: number;
            }>("material/mesh-features.js"),
            importPinnedModule<{
                composeStandardShader: (
                    features: number,
                    meshFeatures: number,
                    fragments: readonly unknown[],
                    esmShadowDepthCode: string,
                    sceneShader: unknown,
                ) => ComposedStandardShader;
            }>("material/standard/standard-pipeline.js"),
            importPinnedModule<{
                createStandardFogFragment: () => unknown;
            }>("material/standard/std-fog-wgsl.js"),
            importPinnedModule<{
                createStdVertexColorFragment: (
                    hasDiffuse: boolean,
                    hasVertexAlpha: boolean,
                ) => unknown;
            }>("material/standard/fragments/std-vertex-color-fragment.js"),
            importPinnedModule<{
                createMorphFragment: () => unknown;
            }>("shader/fragments/morph-fragment-core.js"),
            // The pin's shared thin-instance fragment: the same module the
            // Standard group builder imports for a pool-carrying mesh
            // (`standard-group-builder.ts` resolves `tiFragment` from it),
            // and the same one the PBR composition already passes through
            // `_createThinInstanceFragment`.
            importPinnedModule<{
                createThinInstanceFragment: (
                    hasInstanceColor: boolean,
                ) => unknown;
            }>("shader/fragments/thin-instance-fragment.js"),
        ]);
    const meshFeatures = options.meshFeatures ?? 0;
    if (meshFeatures & meshBits.MSH_VAT) {
        refuseGeneration(
            "mesh:vat",
            "Pinned Standard vertex animation textures are not supported.",
        );
    }
    if (
        meshFeatures &
            (meshBits.MSH_HAS_SKELETON | meshBits.MSH_HAS_SKELETON_8) &&
        !options.skeleton
    ) {
        refuseGeneration(
            "material:standard-skeleton",
            "Pinned Standard skeleton composition requires enableStandardSkeleton().",
        );
    }
    const shadowLights = options.shadowLights ?? [];
    if (meshFeatures & meshBits.MSH_RECEIVE_SHADOWS) {
        if (shadowLights.length === 0) {
            refuseGeneration(
                "material:standard",
                "A Standard receiver variant needs the scene's " +
                    "shadow-light slots: `createStdShadowFragment` names " +
                    "every varying and binding after the light's index in " +
                    "`scene.lights`.",
            );
        }
    }
    if (
        meshFeatures & meshBits.MSH_HAS_INSTANCE_COLOR &&
        !(meshFeatures & meshBits.MSH_HAS_THIN_INSTANCES)
    ) {
        refuseGeneration(
            "mesh:thin-instance-colors",
            "The pin's instance-colour bit rides its thin-instance one: " +
                "`_computeMeshFeatures` sets MSH_HAS_INSTANCE_COLOR only " +
                "from `mesh.thinInstances.colors`, and the colour slot is " +
                "spliced into the thin-instance fragment.",
        );
    }
    // The scene shader `standard-group-builder.ts` hands every renderable:
    // the area context when the scene enabled area lighting (it carries the
    // fog fragment itself), else the fog-only one.
    const areaContext = options.rectAreaLighting
        ? await pinnedAreaStandardContext(
              options.rectAreaLighting,
              options.fog ? fog.createStandardFogFragment() : null,
          )
        : undefined;
    const sceneShader =
        areaContext ??
        (options.fog
            ? {
                  _features: flags.STD_SCENE_FOG,
                  _fragments: [fog.createStandardFogFragment()],
              }
            : null);
    // `rebuildSingle`: `renderFeatures.features | sceneShader._materialFeatures`.
    let features =
        (await pinnedStandardMaterialFeatures(material)) |
        (areaContext?._materialFeatures ?? 0);
    const passFeatures = options.passFeatures ?? 0;
    // The ESM caster pass. `rebuildSingle` reads the depth code off the
    // material view the ESM generator built for this caster, so the view is
    // what this asks too -- the constant lives in one pinned module and is
    // never re-typed here.
    let esmShadowDepthCode = "";
    if ((features | passFeatures) & flags.ESM_SHADOW_OUTPUT) {
        const esm = await importPinnedModule<{
            createStandardEsmShadowMaterialView: (
                source: unknown,
                shadowParamsUBO: unknown,
            ) => { readonly _esmShadowDepthCode: string };
        }>("material/standard/esm-shadow-view.js");
        esmShadowDepthCode = esm.createStandardEsmShadowMaterialView(
            material,
            // The view only stores this buffer for the renderable to bind;
            // composing reads the depth code beside it.
            null,
        )._esmShadowDepthCode;
    }
    // `rebuildSingle` adds the vertex-alpha bits before the extension loop,
    // so `_frag(features, ...)` sees them exactly as it does upstream.
    const shadowOutput =
        ((features | passFeatures) &
            (flags.NO_COLOR_OUTPUT | flags.ESM_SHADOW_OUTPUT)) !==
        0;
    // `getOrCreateStandardBindings(..., shadowOutput ? null : sceneShader)`.
    // The caster views reach the fog-only context with `fog: false`; the
    // area context keeps its material bit on the word above and drops the
    // shader context here, exactly where the pin drops it.
    let composedSceneShader: {
        _features?: number;
        _fragments?: readonly unknown[];
        _materialFeatures?: number;
    } | null = areaContext && shadowOutput ? null : sceneShader;
    if (options.linearOutput && !shadowOutput) {
        const linearMod = await importPinnedModule<{
            enableLinearStandardMaterials: (
                scene: Record<string, unknown>,
            ) => void;
        }>("material/standard/std-linear-output.js");
        const linearStub: Record<string, unknown> = { _built: false };
        linearMod.enableLinearStandardMaterials(linearStub);
        const linearFrag = linearStub._stdLinearOutput;
        if (!linearFrag) {
            throw new Error(
                "Pinned enableLinearStandardMaterials did not install _stdLinearOutput.",
            );
        }
        composedSceneShader = {
            ...(composedSceneShader ?? {}),
            _features: (composedSceneShader?._features ?? 0) | 8,
            _fragments: [
                ...(composedSceneShader?._fragments ?? []),
                linearFrag,
            ],
        };
    }
    const colorAlpha = (await pinnedStandardMeshAlpha())(
        shadowOutput,
        options.vertexAlpha ?? options.vertexColors?.vertexAlpha ?? false,
        options.vertexColors !== undefined,
        (meshFeatures & meshBits.MSH_HAS_INSTANCE_COLOR) !== 0,
    );
    features |= colorAlpha.features;
    const fragments: unknown[] = [];
    if (meshFeatures & meshBits.MSH_HAS_MORPH_TARGETS) {
        fragments.push(morph.createMorphFragment());
    }
    for (const ext of await standardExtensions(
        options.skeleton,
        options.softTransparentShadow,
    )) {
        // 1.23 hands the material to `_meshFeatures` as well: the UV
        // transform reads `material._hasUvTx` from it. Passing what the pin
        // passes keeps a hook that reads it from seeing `undefined`.
        features |=
            ext._meshFeatures?.(
                meshFeatures,
                standardHookMaterial(material, features | passFeatures),
            ) ?? 0;
        const activeFeatures = features | passFeatures;
        if (activeFeatures & ext._feature) {
            const fragment = ext._frag(
                activeFeatures,
                meshFeatures,
                pinnedOptInSlots(material),
            );
            if (fragment) fragments.push(fragment);
        }
    }
    if (options.vertexColors) {
        fragments.push(
            vertexColor.createStdVertexColorFragment(
                (features & flags.HAS_DIFFUSE_TEXTURE) !== 0,
                colorAlpha.colorAlphaBlend,
            ),
        );
    }
    // `rebuildSingle` splices the shadow fragment after the vertex-colour
    // one and before the thin-instance one, so the composed order is the
    // pin's own.
    if (meshFeatures & meshBits.MSH_RECEIVE_SHADOWS) {
        const shadow = await importPinnedModule<{
            createStdShadowFragment: (
                slots: readonly ShadowLightSlot[],
                factory?: (
                    id: string,
                    slots: readonly ShadowLightSlot[],
                ) => unknown,
            ) => unknown;
        }>("material/standard/fragments/std-shadow-fragment.js");
        // Before `createStdShadowFragment` asserts a `"csm"` slot's factory
        // is non-null; the trigger and why it is the pin's own are stated
        // once, at `reachCsmReceiverFactories`.
        await reachCsmReceiverFactories(shadowLights);
        const preparedShadowLights =
            await reachPcfReceiverPlaneBias(shadowLights);
        const builder = preparedShadowLights.some(
            (slot) => slot.shadowType === "csm",
        )
            ? undefined
            : await importPinnedModule<{
                  loadShadowFragmentFactory(
                      slots: readonly ShadowLightSlot[],
                  ): Promise<
                      (id: string, slots: readonly ShadowLightSlot[]) => unknown
                  >;
              }>("shader/fragments/shadow-fragment-builder.js");
        fragments.push(
            shadow.createStdShadowFragment(
                preparedShadowLights,
                await builder?.loadShadowFragmentFactory(preparedShadowLights),
            ),
        );
    }
    // `rebuildSingle` builds the shared thin-instance fragment at the
    // pool's own colour state, then -- for a coloured pool -- replaces its
    // fragment slots with a Standard-only `BC` one, because Standard
    // applies the instance colour to the FINAL colour where PBR applies it
    // to the base. That rewrite lives inline in the renderable rather than
    // in the fragment module, so the slot text is lifted from the pin's own
    // declaration instead of retyped here.
    if (meshFeatures & meshBits.MSH_HAS_THIN_INSTANCES) {
        const hasInstanceColor =
            (meshFeatures & meshBits.MSH_HAS_INSTANCE_COLOR) !== 0;
        const fragment =
            thinInstance.createThinInstanceFragment(hasInstanceColor);
        fragments.push(
            hasInstanceColor
                ? {
                      ...(fragment as Record<string, unknown>),
                      _fragmentSlots: {
                          BC: standardInstanceColorSlot(),
                      },
                  }
                : fragment,
        );
    }
    if (options.geometry) {
        // The pin's own MRT arm. `createStandardGeometryMaterialView` keys
        // the view on `(features & ~MATERIAL_ALPHA_BLEND) | GEOMETRY_OUTPUT`
        // and `composeStandardGeometryShader` strips the blend bit again
        // before composing, rewrites the composed return into per-attachment
        // writes, and appends its own params fragment when an attachment
        // needs the gp UBO, velocity varyings or the local position.
        const [geometry] = await Promise.all([
            importPinnedModule<{
                composeStandardGeometryShader: (
                    features: number,
                    meshFeatures: number,
                    extFragments: readonly unknown[],
                    attachments: readonly number[],
                    esmShadowDepthCode: string,
                    emitColor: boolean,
                    sceneShader: unknown,
                ) => ComposedStandardShader;
            }>("material/standard/standard-geometry-output-shader.js"),
        ]);
        const attachments = await geometryAttachmentTypes(
            options.geometry.attachments,
        );
        const viewFeatures =
            (features & ~flags.MATERIAL_ALPHA_BLEND) |
            flags.GEOMETRY_OUTPUT |
            passFeatures;
        const { emitColor } = options.geometry;
        const velocity = options.geometry.velocity
            ? await pinnedGeometryVelocityScope(options.geometry.velocity)
            : <T>(compose: () => T): T => compose();
        const composed = velocity(() =>
            geometry.composeStandardGeometryShader(
                viewFeatures,
                meshFeatures,
                fragments,
                attachments,
                "",
                emitColor,
                composedSceneShader,
            ),
        );
        return {
            fragmentKey: composed._fragmentKey,
            features: viewFeatures,
            meshFeatures,
            vertexWgsl: composed._vertexWGSL,
            fragmentWgsl: composed._fragmentWGSL,
        };
    }
    const composed = pipeline.composeStandardShader(
        features | passFeatures,
        meshFeatures,
        fragments,
        esmShadowDepthCode,
        composedSceneShader,
    );
    return {
        fragmentKey: composed._fragmentKey,
        features: features | passFeatures,
        meshFeatures,
        vertexWgsl: composed._vertexWGSL,
        fragmentWgsl: composed._fragmentWGSL,
    };
}

/**
 * One emitted Standard variant, as `upstream-lower.ts` writes it into the
 * generated tree — the Standard mirror of `PinnedVariantManifestEntry`.
 */
export interface PinnedStandardVariantManifestEntry {
    fragmentKey: string;
    features: number;
    meshFeatures: number;
    /** Emitted file names, `<stem>.vert.wgsl` / `<stem>.frag.wgsl`. */
    vertex: string;
    fragment: string;
    vertexWgsl: string;
    fragmentWgsl: string;
}

/** A deterministic file stem for a composed Standard variant. */
function pinnedStandardVariantFileStem(
    variant: Pick<
        PinnedStandardVariant,
        "fragmentKey" | "features" | "meshFeatures"
    >,
): string {
    const slug = variant.fragmentKey
        .replace(/[^A-Za-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase();
    return [
        slug || "base",
        `f${variant.features}`,
        variant.meshFeatures ? `msh${variant.meshFeatures}` : "",
    ]
        .filter((part) => part !== "")
        .join("-");
}

/** Builds the manifest entry for one composed variant. */
export function pinnedStandardVariantManifestEntry(
    variant: PinnedStandardVariant,
): PinnedStandardVariantManifestEntry {
    const stem = pinnedStandardVariantFileStem(variant);
    return {
        fragmentKey: variant.fragmentKey,
        features: variant.features,
        meshFeatures: variant.meshFeatures,
        vertex: `${stem}.vert.wgsl`,
        fragment: `${stem}.frag.wgsl`,
        vertexWgsl: variant.vertexWgsl,
        fragmentWgsl: variant.fragmentWgsl,
    };
}

/**
 * One selector row: how a native draw resolves its composed variant.
 *
 * Unlike the PBR family, the key deliberately carries no material index.
 * Scene-code Standard materials are not manifest-tracked per handle (only
 * `sceneMaterialCount` counts them), and the runtime sweep keeps creating
 * them after registration — so an index-keyed table cannot cover the reached
 * corpus. What the native side *can* recover exactly is the pin's own
 * feature word: `standard_material_features` below is lowered from
 * `_computeStandardMaterialFeatures`'s own AST over the fields the record
 * carries, and generation composes with the same pinned function over the
 * same correspondences, so the two agree bit for bit.
 */
export interface PinnedStandardSelector {
    /** The pin keeps this signature outside the feature word. */
    pluginIndex?: number;
    /** The pin's feature word as the native derivation computes it. */
    features: number;
    /** The `MSH_*` bits for the mesh half of the key. */
    meshFeatures: number;
    /** The geometry-output task an MRT variant draws in; absent for the
     *  colour and depth-only passes. */
    geometryTask?: number;
    /** `setStandardSoftTransparentShadow`: caster-only dithered shadow arm. */
    softTransparentShadow?: boolean;
    /** Whether the scene shader carries the fog; absent unless a built scene may be given one. */
    fog?: boolean;
    /** Index into the emitted variant table. */
    variant: number;
}

let instanceColorSlot: string | undefined;

/**
 * The Standard family's own instance-colour slot, lifted from the pin.
 *
 * `standard-renderable.ts` builds the shared thin-instance fragment and,
 * when the pool carries colours, spreads it into a copy whose only
 * fragment slot is a `BC` one -- "Standard applies instance color to final
 * color (BC), not to baseColor (AT) like PBR", as its own comment says. The
 * text lives inline in that object literal rather than in a named export,
 * so it is read out of the declaration: a pin that moves the rewrite, drops
 * the slot or renames it fails generation here instead of composing a
 * fragment whose instance colour silently stops applying.
 */
function standardInstanceColorSlot(): string {
    if (instanceColorSlot !== undefined) return instanceColorSlot;
    const context = sharedPinnedContext();
    const modulePath = "src/material/standard/standard-renderable.ts";
    // Anchored at the function that owns the rewrite rather than at the
    // file, so an unrelated `BC` slot elsewhere in the module is not a
    // refusal — and so a rewrite that MOVES out of the renderable is.
    const { file, declaration } = context.functionDeclaration(
        modulePath,
        "buildStandardMeshRenderables",
    );
    const rebuild = context.variableInitializer(declaration, "rebuildSingle");
    // The rewrite's own SHAPE, not only its text. The pin drops the shared
    // fragment's slots and puts back exactly one, so this port's
    // `{ ...fragment, _fragmentSlots: { BC } }` is licensed by the three
    // assertions below rather than by having read the source once. A pin
    // that keeps a second slot, renames it, or stops spreading the rest of
    // the fragment fails generation here.
    const dropped = context.findNodes(
        rebuild,
        (node): node is ts.VariableDeclaration =>
            ts.isVariableDeclaration(node) &&
            ts.isObjectBindingPattern(node.name) &&
            node.name.elements.some(
                (element) =>
                    element.propertyName !== undefined &&
                    context.propertyName(element.propertyName) ===
                        "_fragmentSlots",
            ),
    );
    if (dropped.length !== 1 || !dropped[0]!.initializer) {
        context.contractError(
            rebuild,
            "Expected exactly one destructuring that drops " +
                "`_fragmentSlots` off the thin-instance fragment; found " +
                `${dropped.length}.`,
        );
    }
    const restName = dropped[0]!.name as ts.ObjectBindingPattern;
    const rest = restName.elements.find(
        (element) =>
            element.dotDotDotToken !== undefined &&
            ts.isIdentifier(element.name),
    );
    const restIdentifier = rest
        ? (rest.name as ts.Identifier).text
        : context.contractError(
              dropped[0]!,
              "Expected the thin-instance rewrite to keep the rest of the " +
                  "fragment through a named rest element.",
          );
    // The literal the pin pushes: a spread of that rest, then the one slot.
    const rewrites = context.findNodes(
        rebuild,
        (node): node is ts.ObjectLiteralExpression =>
            ts.isObjectLiteralExpression(node) &&
            node.properties.length === 2 &&
            ts.isSpreadAssignment(node.properties[0]!) &&
            ts.isIdentifier(node.properties[0].expression) &&
            node.properties[0].expression.text === restIdentifier &&
            ts.isPropertyAssignment(node.properties[1]!) &&
            context.propertyName(node.properties[1].name) === "_fragmentSlots",
    );
    if (rewrites.length !== 1) {
        context.contractError(
            rebuild,
            "Expected exactly one `{ ...rest, _fragmentSlots }` rewrite of " +
                `the thin-instance fragment; found ${rewrites.length}.`,
        );
    }
    const slots = context.propertyInitializer(rewrites[0]!, "_fragmentSlots");
    const only =
        ts.isObjectLiteralExpression(slots) &&
        slots.properties.length === 1 &&
        ts.isPropertyAssignment(slots.properties[0]!) &&
        context.propertyName(slots.properties[0].name) === "BC"
            ? slots.properties[0]
            : context.contractError(
                  slots,
                  "Expected the Standard rewrite to replace the fragment's " +
                      "slots with exactly one `BC` slot — Standard applies " +
                      "the instance colour to the final colour where PBR " +
                      "applies it to the base.",
              );
    instanceColorSlot = context.stringValue(only.initializer, file);
    return instanceColorSlot;
}

/** What a scene reaches, as the Standard composition driver needs it. */
export interface StandardSceneCompositionInput {
    skeleton?: boolean;
    vertexAlpha?: boolean;
    /** Packaged `.babylon` material inputs, in load order. */
    babylonAssets: readonly BabylonCompositionAsset[];
    /** Whether a scene has fog, or the states a build of the Standard group may find, which the selectors key on. */
    fog: boolean | readonly boolean[];
    /** `material:standard-linear` reached (`enableLinearStandardMaterials`). */
    linearOutput?: boolean;
    /** The area lightings a scene can draw under
     *  (`reachedRectAreaLightings`); an installed one's scene shader context
     *  is the pin's solid or textured area context. */
    rectAreaLightings?: readonly RectAreaLightingMode[];
    /** `material:standard-vertex-colors` reached (the pin's opt-in). */
    vertexColors: boolean;
    /** `material:no-color-view` reached: depth-only views over the
     *  scene-code materials. */
    noColorViews: boolean;
    /**
     * Whether a scene-code material also composes the ESM caster view.
     *
     * The ESM generator draws its casters through
     * `createStandardEsmShadowMaterialView`, which is a DIFFERENT view from
     * the depth-only one a PCF caster takes: it writes the exponential depth
     * into a colour attachment.
     */
    esmShadowViews: boolean;
    /** `material:standard-emissive-render-texture` reached: scene code
     *  hands a depth attachment to `setStandardEmissiveTexture`. */
    emissiveRenderTexture: boolean;
    /** `material:standard-diffuse-render-texture` reached: scene code hands
     *  a colour attachment to `material.diffuseTexture`. */
    diffuseRenderTexture: boolean;
    /** `material:standard-diffuse-pixels-texture` reached: scene code hands
     *  a `createTexture2DFromPixels` texture to `material.diffuseTexture`. */
    diffusePixelsTexture: boolean;
    /** `material:standard-diffuse-solid-texture` reached: scene code hands a
     *  `createSolidTexture2D` texel to `material.diffuseTexture`. */
    diffuseSolidTexture: boolean;
    /** `material:standard-diffuse-file-texture` reached: scene code hands a
     *  loaded image to `material.diffuseTexture`. */
    diffuseFileTexture: boolean;
    /** `material:standard-emissive-file-texture` reached: scene code hands
     *  a loaded image to `setStandardEmissiveTexture`, which composes the
     *  extension's filtering arm where a depth attachment composes its
     *  unfilterable-float one. */
    emissiveFileTexture: boolean;
    lightmapFileTexture?: boolean;
    /** `material:standard-bump` reached: scene code hands a loaded image to
     *  `setStandardBumpTexture`. */
    bumpFileTexture?: boolean;
    /** `material:parallax-occlusion` reached: scene code sets or clears a
     *  material's parallax occlusion. */
    parallaxOcclusion?: boolean;
    /** `material:standard-soft-transparent-shadow` reached: scene code calls
     *  `setStandardSoftTransparentShadow`. */
    softTransparentShadow?: boolean;
    /** `material:standard-uv-transform` reached: scene code marked a
     *  hand-built material with `enableMaterialUvTransform`. */
    uvTransform: boolean;
    /**
     * The `MaterialPlugin` lists a Standard material carries, in the
     * compiler's own numbering order.
     *
     * The pin bakes each list's signature index into the material's feature
     * word rather than deriving it, so a plugin material composes its own
     * variant and the generated derivation ORs the same bits back out of
     * the record.
     */
    standardMaterialPlugins: readonly (readonly MaterialPluginManifest[])[];
    standardMaterialPluginInputs?: readonly (readonly PinnedStandardMaterialInput[])[];
    /** Mesh feature values observed with each 1-based plugin signature. */
    standardMaterialPluginMeshFeatureValues?: readonly (readonly number[])[];
    /** `mesh:thin-instances*` reached: pools can attach to scene meshes. */
    thinInstances: boolean;
    /** `mesh:thin-instance-colors` reached: a pool can carry per-instance
     *  RGBA, which `_computeMeshFeatures` turns into a second mesh bit and
     *  the renderable turns into its own final-colour slot. */
    thinInstanceColors: boolean;
    /** Morph storage/deformation reached for scene meshes. */
    morphTargets: boolean;
    /**
     * `setMeshOpacity` reached: its encoder's mesh-feature bit
     * (`meshOpacityFeatureBit`) and the scene mesh values a call reaches;
     * without them, a target is unknown and every value can carry it.
     */
    meshOpacity?: { bit: number; values?: readonly number[] };
    /** Whether the scene creates Standard materials from scene code. */
    sceneMaterials: boolean;
    /** Distinct mesh-feature values of the scene-code meshes. */
    sceneMeshFeatureValues: readonly number[];
    /**
     * The scene's shadow-casting lights, in `scene.lights` order. Empty for
     * a scene with no generator, which is what makes `rebuildSingle`'s
     * `hasSomeShadows` false and leaves every mesh's receive bit clear.
     */
    shadowLights: readonly ShadowLightSlot[];
    geometryTasks: readonly {
        index: number;
        attachments: readonly string[];
        emitColor: boolean;
        velocity?: boolean;
    }[];
    /**
     * `renderer:geometry-velocity` reached: the program carries the native
     * deformation velocity state, from the enabler or a task preload.
     */
    deformationVelocity?: boolean;
}

export interface StandardSceneComposition {
    variants: PinnedStandardVariantManifestEntry[];
    selectors: PinnedStandardSelector[];
    /**
     * Per installed area lighting the program reaches, its scene context's
     * executed `_materialFeatures`, which the runtime ORs into a scene's
     * word (`standard_scene_material_features`).
     */
    areaMaterialFeatures?: Readonly<Partial<Record<RectAreaLighting, number>>>;
    /** `writeStdMaterialData`'s extension writers (`standardExtensionWriters`). */
    extensionWriters: readonly PinnedStandardExtensionWriter[];
}

/** One registered Standard extension's `_writeUbo`, as its source names it. */
export interface PinnedStandardExtensionWriter {
    readonly modulePath: string;
    readonly symbolName: string;
}

/**
 * `for (const ext of _getStdExtsSorted()) ext._writeUbo?.(data, mat)`: the
 * registered extensions with a writer, in the pin's own sorted order. Of
 * the process-global registry, only the ones this program's pin registers
 * count: the solid area extension once `enableRectAreaLights` is reached,
 * the textured one once `processAreaLightTexture` is. Another extension
 * with a writer has no lowering here and refuses.
 */
async function standardExtensionWriters(
    lightings: readonly RectAreaLightingMode[] | undefined,
): Promise<readonly PinnedStandardExtensionWriter[]> {
    await registerStandardExtensions();
    const flags = await importPinnedModule<{
        _getStdExtsSorted: () => readonly (StdExtDescriptor & {
            _writeUbo?: unknown;
        })[];
    }>("material/standard/standard-flags.js");
    const area = [
        {
            id: (await pinnedRectAreaStandard()).rectAreaStdExt._id,
            reached: lightings?.includes("solid") === true,
            modulePath:
                "src/material/standard/fragments/rect-area-light-fragment.ts",
            symbolName: "rectAreaStdExt._writeUbo",
        },
        {
            id: (await pinnedRectAreaEmissionStandard()).rectAreaEmissionStdExt
                ._id,
            reached: lightings?.includes("textured") === true,
            modulePath:
                "src/material/standard/fragments/rect-area-light-emission-fragment.ts",
            symbolName: "rectAreaEmissionStdExt._writeUbo",
        },
    ];
    return flags
        ._getStdExtsSorted()
        .filter((ext) => ext._writeUbo !== undefined)
        .flatMap((ext) => {
            const writer = area.find((entry) => entry.id === ext._id);
            if (!writer)
                refuseGeneration(
                    "material:standard",
                    `Standard extension '${ext._id}' writes the material block, ` +
                        "and only the area extensions' writers are lowered.",
                );
            return writer.reached
                ? [
                      {
                          modulePath: writer.modulePath,
                          symbolName: writer.symbolName,
                      },
                  ]
                : [];
        });
}

/**
 * The scene-code material inputs the compiled setter surface can produce.
 *
 * `createStandardMaterial` takes no arguments and the compiled assignment
 * surface writes exactly `disableLighting`, `backFaceCulling`, `alpha` (and
 * the colours, which flip no feature bit) — plus `emissiveTexture`, which
 * only accepts a render texture. So the reachable feature space is the
 * closure over those setters, a language-surface fact rather than a scene
 * heuristic.
 */
function sceneCodeMaterialInputs(options: {
    emissiveRenderTexture: boolean;
    emissiveFileTexture: boolean;
    lightmapFileTexture?: boolean;
    bumpFileTexture?: boolean;
    parallaxOcclusion?: boolean;
    diffuseRenderTexture: boolean;
    diffusePixelsTexture: boolean;
    diffuseSolidTexture: boolean;
    diffuseFileTexture: boolean;
    uvTransform: boolean;
    standardMaterialPlugins: readonly (readonly MaterialPluginManifest[])[];
    /** Exact feature-bearing states observed for each plugin signature. */
    standardMaterialPluginInputs?: readonly (readonly PinnedStandardMaterialInput[])[];
}): PinnedStandardMaterialInput[] {
    const inputs: PinnedStandardMaterialInput[] = [];
    // An axis a scene does not reach contributes one arm, not two, so a
    // scene writing neither emissive texture sweeps the same eight inputs
    // it always did. The two emissive sources are separate arms where the
    // diffuse ones are not: `stdEmissiveExt._detect` reads the texture's
    // own `_sampleType`, so a depth attachment composes a variant an image
    // does not.
    const emissiveArms: ("none" | "depth" | "image")[] = ["none"];
    if (options.emissiveRenderTexture) emissiveArms.push("depth");
    if (options.emissiveFileTexture) emissiveArms.push("image");
    // A colour attachment, a pixels texture, a solid texel and a loaded
    // image reach the pin's diffuse condition identically -- a truthy
    // texture at coordinate index 0 -- so they are one arm of this sweep
    // rather than four. What differs between them is the record the runtime
    // fills and the UV block it produces, neither of which is a composition
    // key.
    const diffuseArms =
        options.diffuseRenderTexture ||
        options.diffusePixelsTexture ||
        options.diffuseSolidTexture ||
        options.diffuseFileTexture
            ? [false, true]
            : [false];
    const uvTransformArms = options.uvTransform ? [false, true] : [false];
    // A plugin list is a composition key like any other, but unlike the
    // boolean arms above it is a *value* the scene wrote, so the sweep
    // carries the lists themselves. The unattached arm always exists: a
    // scene may build a second Standard material and leave it plain, and
    // the ESM caster and no-colour views of a plugin material take the
    // pin's own bake either way.
    const pluginArms: (number | undefined)[] = [
        undefined,
        ...(options.standardMaterialPluginInputs
            ? []
            : options.standardMaterialPlugins.map((_, index) => index + 1)),
    ];
    for (const disableLighting of [false, true]) {
        for (const doubleSided of [false, true]) {
            for (const alphaBlend of [false, true]) {
                for (const emissive of emissiveArms) {
                    for (const diffuse of diffuseArms) {
                        for (const uvTransform of uvTransformArms) {
                            const base: PinnedStandardMaterialInput = {
                                ...(disableLighting
                                    ? { disableLighting: true }
                                    : {}),
                                backFaceCulling: !doubleSided,
                                alpha: alphaBlend ? 0.5 : 1,
                                ...(emissive === "none"
                                    ? {}
                                    : {
                                          emissiveTexture:
                                              emissive === "depth"
                                                  ? { _sampleType: "depth" }
                                                  : {},
                                      }),
                                ...(diffuse ? { diffuseTexture: {} } : {}),
                                ...(uvTransform ? { _hasUvTx: true } : {}),
                            };
                            for (const pluginIndex of pluginArms) {
                                inputs.push({
                                    ...base,
                                    ...(pluginIndex ? { pluginIndex } : {}),
                                });
                            }
                        }
                    }
                }
            }
        }
    }
    if (options.standardMaterialPluginInputs) {
        inputs.push(
            ...options.standardMaterialPluginInputs.flatMap(
                (materials) => materials,
            ),
        );
    }
    // `bumpStdExt._detect` reads only the texture's presence.
    const bumped = options.bumpFileTexture
        ? inputs.flatMap((input) => [input, { ...input, bumpTexture: {} }])
        : inputs;
    // So does the parallax extension's `_detect`, once a surface texture
    // is there for it to displace; a setter can set or clear it.
    const displaced = options.parallaxOcclusion
        ? bumped.flatMap((input) => [
              input,
              { ...input, _parallaxOcclusion: ACTIVE_PARALLAX_OCCLUSION },
          ])
        : bumped;
    if (!options.lightmapFileTexture) return displaced;
    const lightmaps: PinnedStandardMaterialInput[] = [{}];
    for (const lightmapCoordIndex of [0, 1])
        for (const useLightmapAsShadowmap of [false, true])
            for (const uAng of [0, Math.PI])
                lightmaps.push({
                    lightmapTexture: { uAng },
                    lightmapCoordIndex,
                    useLightmapAsShadowmap,
                });
    return displaced.flatMap((input) =>
        lightmaps.map((lightmap) => ({ ...input, ...lightmap })),
    );
}

/**
 * Composes every Standard variant a scene can reach, with the selector rows
 * that resolve them, deduplicated by composed text the way
 * `writePinnedPbrVariants` deduplicates the PBR set.
 */
export async function composeSceneStandardVariants(
    input: StandardSceneCompositionInput,
): Promise<StandardSceneComposition> {
    const meshBits = await importPinnedModule<{
        MSH_HAS_MORPH_TARGETS: number;
        MSH_HAS_THIN_INSTANCES: number;
        MSH_HAS_INSTANCE_COLOR: number;
        MSH_HAS_VERTEX_COLOR: number;
        MSH_RECEIVE_SHADOWS: number;
        MSH_VAT: number;
    }>("material/mesh-features.js");
    const flags = await importPinnedModule<{
        NO_COLOR_OUTPUT: number;
        ESM_SHADOW_OUTPUT: number;
        MATERIAL_ALPHA_BLEND: number;
        HAS_SKELETON: number;
    }>("material/standard/standard-flags.js");
    const decideAlpha = await pinnedStandardMeshAlpha();
    // The material feature values reachable, derivation by the pin itself.
    const materialInputs: PinnedStandardMaterialInput[] = [];
    if (input.sceneMaterials) {
        materialInputs.push(
            ...sceneCodeMaterialInputs({
                emissiveRenderTexture: input.emissiveRenderTexture,
                emissiveFileTexture: input.emissiveFileTexture,
                lightmapFileTexture: input.lightmapFileTexture ?? false,
                bumpFileTexture: input.bumpFileTexture ?? false,
                parallaxOcclusion: input.parallaxOcclusion ?? false,
                diffuseRenderTexture: input.diffuseRenderTexture,
                diffusePixelsTexture: input.diffusePixelsTexture,
                diffuseSolidTexture: input.diffuseSolidTexture,
                diffuseFileTexture: input.diffuseFileTexture,
                uvTransform: input.uvTransform,
                standardMaterialPlugins: input.standardMaterialPlugins,
                ...(input.standardMaterialPluginInputs
                    ? {
                          standardMaterialPluginInputs:
                              input.standardMaterialPluginInputs,
                      }
                    : {}),
            }),
        );
    }
    for (const asset of input.babylonAssets) {
        for (const loadTextures of asset.textureModes) {
            const loaded = await pinnedBabylonMaterials(
                asset.materials,
                loadTextures,
            );
            materialInputs.push(...loaded);
            // Scene code may disable backFaceCulling on loaded Standard
            // materials (e.g. single-sided foliage/wires), flipping
            // MATERIAL_DOUBLE_SIDED relative to the static `.babylon` JSON.
            for (const material of loaded) {
                if (material.backFaceCulling !== false) {
                    materialInputs.push({
                        ...material,
                        backFaceCulling: false,
                    });
                }
            }
        }
        // A mesh with no resolvable material receives the factory defaults.
        materialInputs.push({});
    }
    // Keyed by the word a renderable derives rather than the material's own,
    // because a mesh-phase extension contributes bits `_detect` never sees:
    // two sweep arms differing only in `_hasUvTx` derive the same material
    // word and must still compose two variants. The mesh argument is zero
    // here and that is exact -- `lowerStandardMaterialFeatures` refuses a
    // `_meshFeatures` hook that reads it, so no registered hook can depend
    // on the mesh word.
    // One representative input per feature value, in first-seen order:
    // composition depends only on the derived word (and the options), so the
    // first input with a value stands for every material sharing it, and the
    // Map's own key order is the value list the rest of this function walks.
    const representative = new Map<string, PinnedStandardMaterialInput>();
    for (const material of materialInputs) {
        const features = await pinnedStandardRenderableFeatures(material, 0);
        const identity = `${features}:${material.pluginIndex ?? 0}`;
        if (!representative.has(identity)) {
            representative.set(identity, material);
        }
    }
    const featureValues = [...representative.keys()];
    // The mesh half: `.babylon` renderables carry no composition-relevant
    // bits (zero rows), scene meshes their own recorded sets, plus the
    // runtime-attachable pool and deformation arms.
    // The opacity arm decorates the reached values' own expansions, or every
    // value.
    const expandMeshValues = (
        initial: readonly number[],
        opacity:
            | StandardSceneCompositionInput["meshOpacity"]
            | null = input.meshOpacity,
    ): number[] => {
        const values: number[] = [];
        const add = (bits: number): void => {
            if (!values.includes(bits)) values.push(bits);
        };
        for (const bits of initial) add(bits);
        if (input.thinInstances) {
            for (const bits of [...values]) {
                add(bits | meshBits.MSH_HAS_THIN_INSTANCES);
                // A pool that can carry colours reaches both arms: the runtime
                // ORs the colour bit only for a pool whose colours were set,
                // and one scene may draw a coloured and an uncoloured pool.
                if (input.thinInstanceColors) {
                    add(
                        bits |
                            meshBits.MSH_HAS_THIN_INSTANCES |
                            meshBits.MSH_HAS_INSTANCE_COLOR,
                    );
                }
            }
        }
        if (input.morphTargets) {
            for (const bits of [...values]) {
                add(bits | meshBits.MSH_HAS_MORPH_TARGETS);
            }
        }
        if (opacity) {
            const reached =
                opacity.values &&
                new Set(expandMeshValues(opacity.values, null));
            for (const bits of [...values]) {
                if (!reached || reached.has(bits)) add(bits | opacity.bit);
            }
        }
        return values;
    };
    const meshValues = expandMeshValues([
        ...(input.babylonAssets.length > 0 ? [0] : []),
        ...input.sceneMeshFeatureValues,
    ]);
    if (meshValues.length === 0) meshValues.push(0);
    const pluginMeshValues = (
        input.standardMaterialPluginMeshFeatureValues ??
        input.standardMaterialPlugins.map(() => [])
    ).map((values) => [...new Set(values)]);
    // Compose, deduplicating by composed text.
    const variants: PinnedStandardVariantManifestEntry[] = [];
    const byText = new Map<string, number>();
    const usedStems = new Set<string>();
    const selectors: PinnedStandardSelector[] = [];
    const seenKeys = new Set<string>();
    const add = async (
        material: PinnedStandardMaterialInput,
        meshFeatures: number,
        selectorFeatures: number,
        options: PinnedStandardComposeOptions,
        geometryTask?: number,
    ): Promise<void> => {
        for (const fog of fogStates)
            await addFogged(
                material,
                meshFeatures,
                selectorFeatures,
                { ...options, fog: options.fog === true && fog },
                fog,
                geometryTask,
            );
    };
    const fogStates = typeof input.fog === "boolean" ? [input.fog] : input.fog;
    const addFogged = async (
        material: PinnedStandardMaterialInput,
        meshFeatures: number,
        selectorFeatures: number,
        options: PinnedStandardComposeOptions,
        fog: boolean,
        geometryTask?: number,
    ): Promise<void> => {
        const key = `${fog}:${selectorFeatures}:${material.pluginIndex ?? 0}:${meshFeatures}:${
            geometryTask ?? "-"
        }:${material._softTransparentShadow ? 1 : 0}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        const composed = await composePinnedStandardVariant(material, {
            ...options,
            meshFeatures,
            shadowLights: input.shadowLights,
        });
        const text = `${composed.vertexWgsl} ${composed.fragmentWgsl}`;
        let index = byText.get(text);
        if (index === undefined) {
            index = variants.length;
            byText.set(text, index);
            const entry = pinnedStandardVariantManifestEntry(composed);
            // Two feature words can compose byte-identical stages while the
            // emitted stem carries the first word; the selector rows keep
            // every word resolving to the shared file. The reverse also
            // happens — one word composing different stages per geometry
            // task — so a taken stem gets a numeric suffix, the same
            // de-collision `writePinnedPbrVariants` applies.
            const base = entry.vertex.replace(/\.vert\.wgsl$/, "");
            let stem = base;
            for (let suffix = 2; usedStems.has(stem); suffix += 1) {
                stem = `${base}-${suffix}`;
            }
            usedStems.add(stem);
            entry.vertex = `${stem}.vert.wgsl`;
            entry.fragment = `${stem}.frag.wgsl`;
            variants.push(entry);
        }
        selectors.push({
            features: selectorFeatures,
            ...(material.pluginIndex !== undefined
                ? { pluginIndex: material.pluginIndex }
                : {}),
            meshFeatures,
            ...(geometryTask !== undefined ? { geometryTask } : {}),
            ...(material._softTransparentShadow
                ? { softTransparentShadow: true }
                : {}),
            ...(typeof input.fog === "boolean" ? {} : { fog }),
            variant: index,
        });
    };
    // The module state a LINEAR_VELOCITY view composes under:
    // `enableGeometryVelocity`'s once any task reaches it, whichever task
    // the view draws into; otherwise, over a skinned or morphed mesh, the
    // deformation feature a task preload loads, which every view this port
    // can draw composes from -- the pin refuses one built before any preload
    // loaded it, at run time (`geometry_velocity.hpp`).
    const enabler = input.geometryTasks.some((each) => each.velocity);
    const velocityState = (
        attachments: readonly string[],
        meshFeatures: number,
        features: number,
    ): GeometryVelocityState | undefined => {
        if (!attachments.includes("LINEAR_VELOCITY")) return undefined;
        if (enabler) return "enabler";
        const deformed =
            (meshFeatures &
                (meshBits.MSH_HAS_THIN_INSTANCES | meshBits.MSH_VAT)) ===
                0 &&
            ((features & flags.HAS_SKELETON) !== 0 ||
                (meshFeatures & meshBits.MSH_HAS_MORPH_TARGETS) !== 0);
        if (!deformed) return undefined;
        if (!input.deformationVelocity)
            refuseGeneration(
                "renderer:geometry-velocity",
                "A skinned or morphed Standard mesh in a LINEAR_VELOCITY " +
                    "geometry task needs the deformation velocity state its " +
                    "task preload loads, which this program did not reach.",
            );
        return "preload";
    };
    // Each area lighting a scene can draw under composes its own words: the
    // scene context's `_materialFeatures` ride every renderable's word, and
    // the runtime ORs the same executed bits for the scene's own lighting
    // (`standard_scene_material_features`).
    const areaMaterialFeatures: Partial<Record<RectAreaLighting, number>> = {};
    for (const mode of input.rectAreaLightings ?? [undefined]) {
        const lighting = mode === "none" ? undefined : mode;
        const sceneMaterialFeatures = lighting
            ? (await pinnedAreaStandardContext(lighting, null))
                  ._materialFeatures
            : 0;
        if (lighting) areaMaterialFeatures[lighting] = sceneMaterialFeatures;
        for (const materialFeatures of featureValues) {
            const material = representative.get(materialFeatures)!;
            const reachableMeshValues =
                material.pluginIndex === undefined
                    ? meshValues
                    : (pluginMeshValues[material.pluginIndex - 1] ?? []);
            for (const meshFeatures of reachableMeshValues) {
                // The word the runtime derives, mesh-phase extensions included:
                // the selector is keyed by what `standard_variant_key` computes,
                // not by the material's own bits.
                const features =
                    (await pinnedStandardRenderableFeatures(
                        material,
                        meshFeatures,
                        input.skeleton,
                    )) | sceneMaterialFeatures;
                const vertexColors =
                    input.vertexColors &&
                    (meshFeatures & meshBits.MSH_HAS_VERTEX_COLOR) !== 0
                        ? { vertexColors: { vertexAlpha: false } }
                        : {};
                const baseOptions = {
                    fog: true,
                    linearOutput: input.linearOutput ?? false,
                    skeleton: input.skeleton ?? false,
                    ...(lighting ? { rectAreaLighting: lighting } : {}),
                    ...vertexColors,
                };
                await add(material, meshFeatures, features, baseOptions);
                const alpha = decideAlpha(
                    (features &
                        (flags.NO_COLOR_OUTPUT | flags.ESM_SHADOW_OUTPUT)) !==
                        0,
                    input.vertexAlpha ?? false,
                    vertexColors.vertexColors !== undefined,
                    (meshFeatures & meshBits.MSH_HAS_INSTANCE_COLOR) !== 0,
                );
                const alphaFeatures = features | alpha.features;
                const alphaReachable = alpha.colorAlphaBlend;
                if (alphaReachable) {
                    await add(material, meshFeatures, alphaFeatures, {
                        ...baseOptions,
                        vertexAlpha: true,
                    });
                }
                // Every caster view a shadow generator draws through, from
                // the one contract `rebuildSingle` states: it derives
                // `receiveShadows` as `!shadowOutput && ...`, so a caster view
                // of a receiving mesh composes WITHOUT the shadow fragment, and
                // it passes `null` for the scene shader, so none of them fogs.
                // Only the bits each view's own factory sets differ.
                const casterViews = [
                    {
                        reached: input.noColorViews,
                        clear: 0,
                        set: flags.NO_COLOR_OUTPUT,
                    },
                    {
                        // The ESM view clears the blend bit before setting its
                        // own, which its pinned factory does too.
                        reached: input.esmShadowViews,
                        clear: flags.MATERIAL_ALPHA_BLEND,
                        set: flags.ESM_SHADOW_OUTPUT,
                    },
                ];
                for (const view of casterViews) {
                    if (!view.reached || !input.sceneMaterials) continue;
                    // The view's own word reaches the mesh-phase hooks.
                    const viewFeatures =
                        (await pinnedStandardRenderableFeatures(
                            material,
                            meshFeatures,
                            input.skeleton,
                            view.set,
                        )) | sceneMaterialFeatures;
                    for (const softTransparentShadow of input.softTransparentShadow
                        ? [false, true]
                        : [false]) {
                        await add(
                            softTransparentShadow
                                ? { ...material, _softTransparentShadow: true }
                                : material,
                            meshFeatures & ~meshBits.MSH_RECEIVE_SHADOWS,
                            (viewFeatures & ~view.clear) | view.set,
                            {
                                ...baseOptions,
                                fog: false,
                                linearOutput: false,
                                passFeatures: view.set,
                                ...(softTransparentShadow
                                    ? { softTransparentShadow: true }
                                    : {}),
                            },
                        );
                    }
                }
                for (const task of input.geometryTasks) {
                    if (geometryAttachmentsPbrOnly(task.attachments)) continue;
                    for (const [selectorFeatures, vertexAlpha] of [
                        [features, false],
                        ...(alphaReachable
                            ? ([[alphaFeatures, true]] as const)
                            : []),
                    ] as const) {
                        const velocity = velocityState(
                            task.attachments,
                            meshFeatures,
                            selectorFeatures,
                        );
                        await add(
                            material,
                            meshFeatures,
                            selectorFeatures,
                            {
                                ...baseOptions,
                                ...(vertexAlpha ? { vertexAlpha } : {}),
                                geometry: {
                                    attachments: task.attachments,
                                    emitColor: task.emitColor,
                                    ...(velocity ? { velocity } : {}),
                                },
                            },
                            task.index,
                        );
                    }
                }
            }
        }
    }
    return {
        variants,
        selectors,
        ...(input.rectAreaLightings ? { areaMaterialFeatures } : {}),
        extensionWriters: await standardExtensionWriters(
            input.rectAreaLightings,
        ),
    };
}

/**
 * One binding pair the composed Standard variants declare on their own.
 *
 * This is the single copy: the generated `standard_binding_resources` rows
 * are rendered from it, and the material-plugin fold reads the same list to
 * refuse a plugin declaring a name a composed variant already holds. A
 * second spelling anywhere is how the two would disagree — one composed
 * fragment declaring `dT` twice is a WGSL redefinition, and a plugin whose
 * declaration merely SHADOWED a built-in would bind the plugin's texture
 * into the material's own diffuse sampling.
 */
interface StandardBuiltinBinding {
    /** The WGSL texture name the composed fragment declares. */
    texture: string;
    /** Its sampler, declared beside it. */
    sampler: string;
    /** `MaterialTextureSource` row the native table resolves through. */
    source: string;
    /** Outside the 2D slot table: the mesh's uploaded reflection cube. */
    reflectionCube: boolean;
    /** The pinned module that declares the pair, as comment lines. */
    origin: readonly string[];
}

/**
 * Where each Standard texture pair's data comes from in the native table, in
 * the generated table's order: the extension declaring the pair (none for
 * the template's own diffuse) and the row it resolves through.
 */
const standardTextureSources: ReadonlyArray<
    Omit<StandardBuiltinBinding, "texture" | "sampler"> & {
        readonly extension?: string;
    }
> = [
    {
        source: "base_color",
        reflectionCube: false,
        origin: ["The template's own diffuse pair (standard-template.ts)."],
    },
    {
        extension: "stdSpecularExt",
        source: "specular_or_metallic_roughness",
        reflectionCube: false,
        origin: ["std-specular-fragment.ts."],
    },
    {
        extension: "stdOpacityExt",
        source: "opacity_or_normal",
        reflectionCube: false,
        origin: ["std-opacity-fragment.ts."],
    },
    {
        extension: "stdAmbientExt",
        source: "ambient_or_emissive",
        reflectionCube: false,
        origin: ["std-ambient-fragment.ts."],
    },
    {
        extension: "stdEmissiveExt",
        source: "standard_emissive",
        reflectionCube: false,
        origin: ["std-emissive-fragment.ts."],
    },
    {
        extension: "bumpStdExt",
        source: "standard_bump",
        reflectionCube: false,
        origin: ["normal-map-fragment.ts."],
    },
    {
        extension: "stdLightmapExt",
        source: "lightmap",
        reflectionCube: false,
        origin: ["std-lightmap-fragment.ts."],
    },
    {
        extension: "stdReflectionExt",
        source: "standard_reflection",
        reflectionCube: false,
        origin: [
            "std-reflection-fragment.ts: the 2D reflection the pin samples at",
            "computed reflCoords. A slot-table 2D pair like the six above, not",
            "the cube path.",
        ],
    },
    {
        extension: "stdCubeReflectionExt",
        source: "base_color",
        reflectionCube: true,
        origin: ["std-cube-reflection-fragment.ts; outside the slot table."],
    },
    {
        extension: "stdParallaxOcclusionExt",
        source: "parallax_height",
        reflectionCube: false,
        origin: [
            "std-parallax-occlusion-fragment.ts: the height map its surface",
            "samples march through.",
        ],
    },
];

/** The bindings a composed piece declares under `field`, executed on the pin. */
function declaredBindings(
    module: string,
    composed: unknown,
    field: string,
): readonly PinnedBindingDecl[] {
    const bindings = objectMember(composed, field);
    return arrayOf(bindings, isPinnedBindingDecl)
        ? bindings
        : refuseGeneration(
              module,
              `Pinned ${module} no longer composes a '${field}' declaration list.`,
          );
}

let builtinBindings: readonly StandardBuiltinBinding[] | undefined;

/**
 * The texture pairs the pinned template and its extensions declare: each
 * name is the one the pin's own fragment, composed for its feature, states.
 */
function standardBuiltinBindings(): readonly StandardBuiltinBinding[] {
    const modules = [
        ...standardExtensionModules,
        [STANDARD_PARALLAX_MODULE, "stdParallaxOcclusionExt"] as const,
    ];
    return (builtinBindings ??= standardTextureSources.map(
        ({ extension, ...row }) => {
            const path = extension
                ? modules.find(([, name]) => name === extension)?.[0]
                : "material/standard/standard-template.js";
            if (!path)
                throw new Error(
                    `No registered Standard extension is named '${extension}'.`,
                );
            const module = pinnedSourcePath(path);
            const bindings = extension
                ? declaredBindings(
                      module,
                      composedExtensionFragment(module, extension),
                      "_bindings",
                  )
                : declaredBindings(
                      module,
                      pinnedModuleFunction(
                          module,
                          "createStandardTemplate",
                      )({ _diffuse: true, _needsUV: true }),
                      "_baseBindings",
                  );
            const [pair, ...others] = pinnedTextureSamplerPairs(
                bindings,
                `Pinned ${extension ?? "createStandardTemplate"}`,
            );
            if (!pair || others.length > 0)
                return refuseGeneration(
                    module,
                    `Pinned ${extension ?? "createStandardTemplate"} no longer declares one texture pair.`,
                );
            return { ...pair, ...row };
        },
    ));
}

/** An extension's fragment, composed for the feature it registers. */
function composedExtensionFragment(module: string, name: string): unknown {
    const extension = pinnedModuleBinding(module, name);
    const compose = objectMember(extension, "_frag");
    if (typeof compose === "function")
        return Reflect.apply(compose, extension, [
            objectMember(extension, "_feature"),
        ]);
    return refuseGeneration(
        module,
        `Pinned ${name} no longer composes a fragment.`,
    );
}

/** Every WGSL name the composed Standard variants declare for themselves. */
export function standardBuiltinBindingNames(): ReadonlySet<string> {
    const bindings = [
        ...standardBuiltinBindings(),
        standardSkeletonBinding(sharedPinnedContext()),
    ];
    return new Set(
        bindings
            .flatMap((binding) => [binding.texture, binding.sampler])
            .filter((name) => name.length > 0),
    );
}

/** The shared skeleton fragment declares a vertex-stage textureLoad palette. */
function standardSkeletonBinding(
    context: LoweringContext,
): StandardBuiltinBinding {
    const fragment = context.functionDeclaration(
        "src/shader/fragments/skeleton-fragment.ts",
        "createSkeletonFragment",
    ).declaration;
    const declarations = context.findNodes(
        fragment,
        (node): node is ts.PropertyAssignment =>
            ts.isPropertyAssignment(node) &&
            context.propertyName(node.name) === "_vertexBindings",
    );
    const bindings = declarations[0]?.initializer;
    if (
        declarations.length !== 1 ||
        !bindings ||
        !ts.isArrayLiteralExpression(bindings)
    ) {
        refuseGeneration(
            SKELETON_FRAGMENT_MODULE,
            "Pinned skeleton fragment must declare one vertex binding array.",
        );
    }
    const entry = bindings.elements[0];
    if (
        bindings.elements.length !== 1 ||
        !entry ||
        !ts.isObjectLiteralExpression(entry)
    ) {
        refuseGeneration(
            SKELETON_FRAGMENT_MODULE,
            "Pinned skeleton fragment must declare one palette binding.",
        );
    }
    const name = entry.properties.find(
        (property): property is ts.PropertyAssignment =>
            ts.isPropertyAssignment(property) &&
            context.propertyName(property.name) === "_name",
    );
    if (!name || !ts.isStringLiteral(name.initializer)) {
        refuseGeneration(
            SKELETON_FRAGMENT_MODULE,
            "Pinned skeleton palette binding must have a literal name.",
        );
    }
    return {
        texture: name.initializer.text,
        sampler: "",
        source: "bone_palette",
        reflectionCube: false,
        origin: ["skeleton-fragment.ts; textureLoad reads the live palette."],
    };
}

/** `standard_binding_resources`' rows, rendered from the list above. */
function standardBindingResourceRows(
    bindings: readonly StandardBuiltinBinding[],
): string {
    return bindings
        .map((binding) => {
            const comment = binding.origin
                .map((line) => `    // ${line}`)
                .join("\n");
            const names = `    {"${binding.texture}", "${binding.sampler}", `;
            const rest =
                `MaterialTextureSource::${binding.source}, ` +
                `${binding.reflectionCube ? "true" : "false"}},`;
            // Wrapped where the row outgrows the column the rest of the
            // emitted header keeps to.
            const row = names + rest;
            return (
                `${comment}\n` +
                (row.length <= 76 ? row : `${names.trimEnd()}\n     ${rest}`)
            );
        })
        .join("\n");
}

/**
 * `standard_scene_material_features(scene)`: the scene context's executed
 * `_materialFeatures` for the scene's own area lighting
 * (`scene_rect_area_lighting`), which every renderable ORs into its word
 * before the extension loop (standard-renderable.ts rebuildSingle), and the
 * selector rows above carry.
 */
function standardSceneMaterialFeaturesCpp(
    features: Readonly<Partial<Record<RectAreaLighting, number>>>,
): string {
    const cases = rectAreaLightingModes.flatMap((lighting, index) => {
        const bits = lighting === "none" ? undefined : features[lighting];
        return bits === undefined
            ? []
            : [`    case ${index}u:\n        return ${bits}u;`];
    });
    if (cases.length === 0)
        throw new Error(
            "An area-lit Standard program executed no area lighting's " +
                "_materialFeatures.",
        );
    return `inline std::uint32_t standard_scene_material_features(const Scene& scene) {
    switch (scene_rect_area_lighting(scene)) {
${cases.join("\n")}
    default:
        return 0u;
    }
}`;
}

/** Inputs for the native-support block appended to standard_variants.hpp. */
export interface PinnedStandardSupportOptions {
    /**
     * The area lightings a scene can draw under (`reachedRectAreaLightings`)
     * and each installed one's executed `_materialFeatures`
     * (`StandardSceneComposition.areaMaterialFeatures`): the scene word, the
     * area binding rows and the roughness fill.
     */
    rectAreaLighting?: {
        readonly lightings: readonly RectAreaLightingMode[];
        readonly materialFeatures: Readonly<
            Partial<Record<RectAreaLighting, number>>
        >;
    };
    skeleton?: boolean;
    vertexAlpha?: boolean;
    uvOffset?: boolean;
    selectors: readonly PinnedStandardSelector[];
    /** `material:standard-uv-transform` reached: scene code called the pin's
     *  own `enableMaterialUvTransform(material)`, so the derived feature word
     *  has to carry the extension's mesh-phase bit. */
    uvTransform: boolean;
    /** `material:plugins` reached: a Standard material may carry a plugin
     *  signature index, which the derived word has to shift back in. */
    plugins: boolean;
    /** `material:parallax-occlusion` reached: the derived word carries the
     *  parallax extension's bit. */
    parallax?: boolean;
    /**
     * Per plugin signature index (1-based), the pin's own composed texture
     * and sampler binding names in bind order — read back off
     * `stdPluginExt._frag`, so the table is the pin's pairing rather than a
     * second concatenation of the folded declarations. Empty lists are
     * kept, because the index a row carries is the material record's.
     */
    pluginBindings?: readonly (readonly MaterialPluginSamplerManifest[])[];
    /** Mesh-feature bits per runtime mesh handle, creation-ordered across
     *  every loaded asset's renderables and the scene-code meshes. */
    renderableMeshFeatures: readonly number[];
    /** Bits for meshes created past the static table, or undefined when the
     *  scene's builders disagree (such a draw then refuses by npos). */
    runtimeMeshFeatures?: number | undefined;
}

/**
 * Emits the native-support block `upstream-lower.ts` appends after
 * `pinnedStandardVariantsHeader`'s output: the pieces a PAL needs to resolve
 * and feed a composed Standard variant that the header itself does not carry.
 *
 * Everything pin-derived flows from the pin: the feature derivation is
 * lowered from `_computeStandardMaterialFeatures`'s AST, the flag and MSH_*
 * values are evaluated from their own declarations, and the record
 * correspondences are the same tables the composition input builders use.
 */
export function pinnedStandardSupportBlock(
    context: LoweringContext,
    options: PinnedStandardSupportOptions,
): CppModule {
    const cpp = new CppDefinitions();
    const flag = (name: string): number =>
        context.pinnedNumber("src/material/standard/standard-flags.ts", name);
    const mesh = (name: string): number =>
        context.pinnedNumber("src/material/mesh-features.ts", name);
    const skeletonModule =
        "src/material/standard/fragments/std-skeleton-fragment.ts";
    let skeletonBlock = "";
    const builtinRows = [...standardBuiltinBindings()];
    if (options.skeleton) {
        const { file, declaration } = context.methodDeclaration(
            skeletonModule,
            "stdSkeletonExt._meshFeatures",
        );
        if (!declaration.body || !ts.isBlock(declaration.body))
            refuseGeneration(
                skeletonModule,
                "Pinned Standard skeleton feature hook has no block body.",
            );
        const bindings = new Map<string, PinnedBinding>([
            ["meshFeatures", { cpp: "mesh_features", type: "scalar" }],
            ...[
                "MSH_HAS_SKELETON",
                "MSH_HAS_SKELETON_8",
                "MSH_HAS_THIN_INSTANCES",
            ].map((name): [string, PinnedBinding] => [
                name,
                { cpp: `${mesh(name)}u`, type: "scalar" },
            ]),
            ...["HAS_SKELETON", "HAS_SKELETON_8"].map(
                (name): [string, PinnedBinding] => [
                    name,
                    { cpp: `${flag(name)}u`, type: "scalar" },
                ],
            ),
        ]);
        const lowerer: PinnedNumericLowerer = new PinnedNumericLowerer(file, {
            bindings,
            calls: new Map(),

            returnValue: (expression) => {
                if (!expression)
                    refuseGeneration(
                        skeletonModule,
                        "Pinned skeleton feature hook returned no value.",
                    );
                return jsToUint32Call(lowerer.expression(expression));
            },
        });
        // BBLITE_STANDARD_SKELETON, which gates the PALs' use of this
        // block, is render_capabilities.hpp's.
        skeletonBlock = `
// ${context.provenance(skeletonModule, "stdSkeletonExt._meshFeatures")}
inline std::uint32_t standard_skeleton_features(std::uint32_t mesh_features) {
${declaration.body.statements.flatMap((statement) => lowerer.statement(statement, "    ")).join("\n")}
}
inline bool standard_variant_skeleton(const StandardVariantEntry& variant) {
    return (variant.features & ${flag("HAS_SKELETON")}u) != 0u;
}
`;
        builtinRows.push(standardSkeletonBinding(context));
    }
    // The area extensions' scene-owned rows each backend fills from its
    // own allocations, as `bindAreaLightLtc` and `bindAreaLightEmission` do.
    builtinRows.push(
        ...rectAreaTextureRows(options.rectAreaLighting?.lightings).map(
            (row): StandardBuiltinBinding => ({
                ...row,
                reflectionCube: false,
                origin: [
                    "rect-area-light{,-emission}-fragment.ts; the scene's",
                    "area-light resources, outside the mesh slots.",
                ],
            }),
        ),
    );
    const materialFeatures = lowerStandardMaterialFeatures(
        context,
        standardFeatureExtensions(options),
        options.plugins,
    );
    // The extension's own block, emitted only for a scene that reached the
    // pin's enabler -- the same gate the derivation line above takes, and
    // the same one upstream's registration takes. The record
    // correspondences come from the table the feature derivation already
    // reads, so a channel and its feature bit cannot disagree about whether
    // the slot carries a texture.
    const uvTransform = options.uvTransform
        ? lowerStandardUvTransformWriter(context)
        : undefined;
    // Spliced onto the end of the preceding comment line rather than onto a
    // line of its own: an empty branch on its own line still emits the line,
    // which put a blank one into every Standard scene's header and broke the
    // generated-tree byte diff for scenes that reach nothing here.
    const uvTransformBlock = uvTransform ?? "";
    const parallaxBlock = options.parallax
        ? lowerStandardParallaxParams(context, options.uvOffset === true)
        : "";
    const fogKeyed = options.selectors.some(({ fog }) => fog !== undefined);
    const selectorRows = options.selectors.map(
        (selector) =>
            `    {${selector.features >>> 0}u, ${selector.meshFeatures}u, ` +
            `${
                selector.geometryTask ??
                "std::numeric_limits<std::size_t>::max()"
            }, ${selector.variant}, ${selector.pluginIndex ?? 0}u, ${
                selector.softTransparentShadow ? "true" : "false"
            }${fogKeyed ? `, ${selector.fog ? "true" : "false"}` : ""}},`,
    );
    const meshRows = options.renderableMeshFeatures.map(
        (bits) => `    ${bits},`,
    );
    // The plugin binding table, emitted only for a scene whose plugins
    // declare samplers -- a plugin-free scene and a plugin scene that
    // declares none both compile the header they compiled before.
    const pluginBindingRows = (options.pluginBindings ?? []).flatMap(
        (bindings, list) =>
            bindings.map(
                (binding, ordinal) =>
                    `    {"${binding.texture}", "${binding.sampler}", ` +
                    `${list + 1}, ${ordinal}},`,
            ),
    );
    const pluginBindingBlock =
        pluginBindingRows.length === 0
            ? ""
            : `
// The plugin bindings each composed Standard variant declares past the rows
// above: the \`_bindings\` \`buildPluginFragment\` emitted, paired with the
// signature index the material record carries and the position in its
// \`plugin_textures\` that \`bindPluginTextures\` fills.
//
// The name alone does not resolve one: two plugin lists may declare the
// same WGSL name, and only the material's own index says which composed
// fragment is being bound. The ordinal is a position rather than a slot
// because the textures are the MATERIAL's -- two materials sharing one
// signature bind different images through the same declaration.
struct StandardPluginBinding {
    std::string_view texture_name;
    std::string_view sampler_name;
    /** MaterialRecord::plugin_signature_index, from one. */
    std::uint8_t signature_index;
    /** Position in MaterialRecord::plugin_textures. */
    std::size_t ordinal;
};

${cpp.table("StandardPluginBinding", "standard_plugin_bindings", pluginBindingRows.length, `${pluginBindingRows.join("\n")}`)}

/** The row one composed binding name takes on one material, or nullptr. */
inline const StandardPluginBinding* standard_plugin_binding_for(
    std::string_view name,
    std::uint8_t signature_index) {
    for (const StandardPluginBinding& row : standard_plugin_bindings) {
        if (row.signature_index != signature_index) continue;
        if (name == row.texture_name || name == row.sampler_name) {
            return &row;
        }
    }
    return nullptr;
}
`;
    return cpp.finish(`
// ---------------------------------------------------------------------------
// Native support for the pinned Standard variants, appended by
// src/pinned-standard-variants.ts pinnedStandardSupportBlock: the selector,
// the record-derived halves of its key, and the record->props fill the two
// lowered UBO writers above read.
#include <limits>
#include <numbers>
#include <bblite/upstream/material_texture_slots.hpp>
#include <bblite/js_data.hpp>
${options.parallax ? "#include <bblite/upstream/parallax_occlusion.hpp>\n" : ""}\

namespace bbl::upstream {

using bbl::MaterialRecord;

// src/material/mesh-features.ts MSH_HAS_MORPH_TARGETS, evaluated from its
// declaration. The runtime ORs it onto the static per-handle table below,
// because morph weights arrive after mesh creation.
inline constexpr std::uint32_t std_msh_has_morph_targets =
    ${mesh("MSH_HAS_MORPH_TARGETS")}u;

// The pass bit a depth-only material view ORs onto its features
// (src/material/standard/no-color-view.ts).
inline constexpr std::uint32_t standard_no_color_output_flag =
    ${flag("NO_COLOR_OUTPUT")}u;

// The pass bit an ESM caster material view ORs onto its features, after
// clearing the blend bit (src/material/standard/esm-shadow-view.ts).
inline constexpr std::uint32_t standard_esm_shadow_output_flag =
    ${flag("ESM_SHADOW_OUTPUT")}u;

// The blend bits the pipeline state keys on (standard-pipeline.ts
// getOrCreateStandardPipeline: needsBlend = HAS_OPACITY_TEXTURE ||
// MATERIAL_ALPHA_BLEND; cull = DOUBLE_SIDED ? none : back).
inline constexpr std::uint32_t standard_alpha_blend_flag =
    ${flag("MATERIAL_ALPHA_BLEND")}u;
inline constexpr std::uint32_t standard_opacity_texture_flag =
    ${flag("HAS_OPACITY_TEXTURE")}u;
inline constexpr std::uint32_t standard_double_sided_flag =
    ${flag("DOUBLE_SIDED")}u;

// The generation side executes the same pinned functions over the same
// correspondences, so a draw's derived word matches its selector row bit
// for bit.
${materialFeatures}

${lowerStandardTextureLevel(context)}

${lowerStandardUvInverted(context)}

// MaterialRecord -> StandardMaterialProps, the record gaps closed:
//  - alpha: rides the material-wide alpha field (the compiled setter and the
//    loader both write it there).
//  - reflection_coord_mode: the record mirrors the pin's own loader write
//    (load-babylon.ts: coordinatesMode === 2 -> 2, else the
//    createStandardMaterial default 1), feeding writeStdMaterialData's
//    rCm lane the composed fragment forks on (rCm < 1.5 -> spherical).
//  - lightmap_level: the Standard and PBR setters share its scalar.${uvTransformBlock}
inline StandardMaterialProps standard_material_props(
    const MaterialRecord& material) {
    StandardMaterialProps props{};
    props.diffuse_color = material.diffuse_color;
    props.alpha = material.alpha;
    props.specular_color = material.specular_color;
    props.specular_power = material.specular_power;
    props.emissive_color = material.emissive_factor;
    props.ambient_color = material.ambient_color;
    props.bump_level = material.bump_scale;
    props.ambient_tex_level = material.ambient_level;
    props.lightmap_level = material.lightmap_level;
    props.opacity_level = material.opacity_level;
    props.alpha_cutoff = material.alpha_cutoff;
    props.reflection_level = material.reflection_level;
    props.reflection_coord_mode = material.reflection_coord_mode;
    props.uv_scale = {
        material.diffuse_u_scale,
        material.diffuse_v_scale,
    };${options.uvOffset ? "\n    props.uv_offset = {material.standard_uv_offset_x, material.standard_uv_offset_y};" : ""}${options.rectAreaLighting ? "\n    props.roughness = material.standard_roughness;" : ""}
    return props;
}${
        options.rectAreaLighting
            ? `

${standardSceneMaterialFeaturesCpp(options.rectAreaLighting.materialFeatures)}`
            : ""
    }

// The composed variants' group-1 texture bindings, resolved by the pin's
// own names. Slot-table rows cover every 2D slot; the cube reflection pair
// is the one resource outside it (each backend holds the mesh's uploaded
// reflection cube and its own sampler).
struct StandardBindingResource {
    std::string_view texture_name;
    std::string_view sampler_name;
    /** material_texture_slots row source, or the cube marker below. */
    MaterialTextureSource source;
    bool reflection_cube;
};

${cpp.table("StandardBindingResource", "standard_binding_resources", builtinRows.length, `${standardBindingResourceRows(builtinRows)}`)}
${pluginBindingBlock}${skeletonBlock}
struct StandardVariantSelector {
    /** standard_material_features(record), plus the no-color pass bit for a
     *  depth-only view's rows. */
    std::uint32_t features;
    std::uint32_t mesh_features;
    /** The geometry-output task an MRT variant draws in, npos for the
     *  colour and depth-only passes. */
    std::size_t geometry_task;
    std::size_t variant;
    std::uint32_t plugin_index;
    bool soft_transparent_shadow;${fogKeyed ? "\n    /** The fog the Standard group's build found (`SceneState::standard_fog`). */\n    bool fog;" : ""}
};

${cpp.table("StandardVariantSelector", "standard_variant_selectors", selectorRows.length, `${selectorRows.join("\n")}`)}

/**
 * The mesh-feature bits per runtime mesh handle, creation-ordered: each
 * loaded asset's renderables in its loader's own walk, then the scene-code
 * meshes. The pool and deformation bits are ORed on by the caller from the
 * record, because both attach after creation.
 */
${cpp.table("std::size_t", "standard_renderable_mesh_features", meshRows.length, `${meshRows.join("\n")}`)}

/** The bits for meshes created past the static table, npos to refuse. */
${cpp.constant(
    "std::size_t",
    "standard_runtime_mesh_features",
    options.runtimeMeshFeatures ?? "std::numeric_limits<std::size_t>::max()",
)}

/** The variant a Standard draw composes, or npos when none was emitted. */
inline std::size_t standard_variant_for(
    std::uint32_t features,
    std::uint32_t mesh_features,
    std::size_t geometry_task = std::numeric_limits<std::size_t>::max(),
    std::uint32_t plugin_index = 0,
    bool soft_transparent_shadow = false${fogKeyed ? ",\n    bool fog = false" : ""}) {
    for (const StandardVariantSelector& selector :
         standard_variant_selectors) {
        if (
            selector.features == features &&
            selector.mesh_features == mesh_features &&
            selector.geometry_task == geometry_task &&
            selector.plugin_index == plugin_index &&
            selector.soft_transparent_shadow == soft_transparent_shadow${fogKeyed ? " &&\n            selector.fog == fog" : ""}) {
            return selector.variant;
        }
    }
    return std::numeric_limits<std::size_t>::max();
}
${parallaxBlock}
} // namespace bbl::upstream
`);
}
