/**
 * Composes a scene's PBR shader variants through Babylon Lite's own pipeline.
 *
 * Babylon composes one fragment per material feature set — the instrumented
 * capture of Scene 253 holds 17 distinct fragment bodies for that scene's 14
 * materials — and both backends draw every PBR material through the variants
 * composed here, so a fork upstream makes arrives by composition instead of
 * being re-expressed by hand.
 *
 * Nothing in this module decides what a variant contains. The feature bits come
 * from the pin's own `_computePbrMaterialFeatures`, which walks the registered
 * extensions' `detect` hooks; the fragments come from those extensions' `frag`
 * hooks; and the assembly comes from `composeShader`. What this module owns is
 * building the material-shaped input from a generated material record and
 * registering the extensions the scene reaches — the same registration the
 * `setPbr*` entry points perform upstream.
 */
import {
    geometryAttachmentTypes,
    importPinnedModule,
} from "./pinned-shader-composer.js";
import {
    reachCsmReceiverFactories,
    reachPcfReceiverPlaneBias,
    type ShadowLightSlot,
} from "./pinned-shadow-slots.js";
import { pinnedReceiveShadowsBit } from "./pinned-mesh-features.js";
import { pinnedClusteredLightExtensions } from "./pinned-clustered-lights.js";
import {
    pinnedRectAreaEmissionPbr,
    pinnedRectAreaPbr,
} from "./pinned-rect-area-lights.js";
import type { PinnedToneMapping } from "./pinned-tone-mapping.js";
import { sharedPinnedContext } from "./lowering/context.js";
import { pinnedPbrRenderableFeatures } from "./lowering/mesh-opacity.js";
import { pinnedGeometryVelocityScope } from "./pinned-geometry-velocity.js";

/** The pinned interface naming everything `createPbrComposer` reads. */
const composerDepsModule = "src/material/pbr/pbr-compose.ts";
const composerDepsInterface = "PbrComposerDeps";

/** The material fields the pin's feature derivation and extensions read. */
export interface PinnedMaterialInput {
    emissiveTexture?: unknown;
    normalTexture?: unknown;
    specGlossTexture?: unknown;
    baseColorFactor?: readonly number[];
    alpha?: number;
    alphaBlend?: boolean;
    _alphaCutOff?: number;
    doubleSided?: boolean;
    occlusionStrength?: number;
    enableSpecularAA?: boolean;
    _uv2Mask?: number;
    /** Extension props, read by each ext's `detect`: `_clearCoat`, `_sheen`, … */
    [key: string]: unknown;
}

/** The pin's declared layout, including properties WGSL cannot express. */
export interface PinnedMeshBindingLayoutEntry {
    binding: number;
    visibility: number;
    texture?: { sampleType?: string };
    sampler?: { type?: string };
}

/** A composed variant plus the feature bits that produced it. */
export interface PinnedPbrVariant {
    /** The pin's own name for the permutation, e.g. `ibl|clearcoat`. */
    fragmentKey: string;
    features: number;
    features2: number;
    vertexWgsl: string;
    fragmentWgsl: string;
    materialUboSpec: unknown;
    meshBindingLayout: readonly PinnedMeshBindingLayoutEntry[];
}

/**
 * The extensions a PBR material can reach, by the module that owns each.
 *
 * **Order is part of the contract.** `pbr-renderable.ts` states it: "Registration
 * order is the iteration order consumed by `_getPbrExts().values()` on the hot
 * paths (composePbr, writeMaterialData, collectPbrBoundTextures)", so it decides
 * the material UBO's field order and the bind-group order, not just which
 * fragments exist. Upstream reaches this order by construction — a `setPbr*`
 * entry point registers its extension when scene code creates the material, and
 * `buildPbrRenderables` registers the environment afterwards — so these are
 * listed in that same sequence rather than alphabetically.
 */
const materialExtensionModules = [
    // The baked lightmap, whose opt-in a scene awaits before it creates a
    // material (`enablePbrLightmap()` imports the fragment and registers
    // this ext), so it is listed ahead of the setter-registered ones. It is
    // registered unconditionally here for the same reason the environment
    // extension below is: its own `detect` answers `{f: 0, f2: 0}` for a
    // material carrying no `lightmapTexture`, and only `setPbrLightmap`
    // writes one -- so a scene that never opts in composes exactly what it
    // composed before. Registration order does not decide composition
    // either: `composeShader` runs the fragments through `topoSort`, whose
    // ready queue is sorted by `_id`, so the UBO field order, the binding
    // order and the fragment key are alphabetical-by-id under the pin's own
    // dependency edges rather than insertion-ordered.
    "material/pbr/fragments/lightmap-fragment.js",
    "material/pbr/fragments/clearcoat-fragment.js",
    "material/pbr/fragments/sheen-fragment.js",
    "material/pbr/fragments/iridescence-fragment.js",
    "material/pbr/fragments/subsurface-fragment.js",
    "material/pbr/fragments/reflectance-fragment.js",
    "material/pbr/fragments/anisotropy-fragment.js",
    "material/pbr/fragments/emissive-fragment.js",
    "material/pbr/fragments/alpha-test-fragment.js",
    "material/pbr/fragments/gamma-fragment.js",
    "material/pbr/fragments/unlit-fragment.js",
    "material/pbr/fragments/uv-transform-fragment.js",
    "material/pbr/fragments/skybox-fragment.js",
] as const;

/** Registered after the material extensions, where `buildPbrRenderables` puts it. */
const environmentExtensionModule = "material/pbr/fragments/ibl-fragment.js";

/**
 * `pbr-renderable.ts` drains these last, after the environment extension and
 * after the scene hooks, from its own single scan over the scene's meshes:
 * `_drainPbrExts([[hasSomeSkeletons, skeleton], [hasSomeMorphs, morph]])`.
 * They are mesh properties rather than material ones, so they carry no
 * `setPbr*` entry point, and their position decides the bind-group order for
 * every slot after them.
 */
const meshExtensionModules = [
    "material/pbr/fragments/skeleton-fragment.js",
    "material/pbr/fragments/morph-fragment.js",
    // Upstream this one is not drained here at all: `attachVat`
    // self-registers it, so the shared PBR renderable never imports it and
    // a scene with no baked mesh is byte-identical. Registered
    // unconditionally here for the same reason the environment extension
    // is -- the registry is process-global, so gating it would make it
    // depend on which scene composed first -- and it is inert either way:
    // its `frag` returns null without MSH_VAT and its `bind` returns the
    // binding index unchanged, which the generated-tree byte diff proves.
    "material/pbr/fragments/vat-fragment.js",
] as const;

interface PbrExtDescriptor {
    id: string;
}

let registered: Promise<void> | undefined;

/**
 * Registers the PBR extensions once, in the pin's own order.
 *
 * The environment extension is registered unconditionally here where upstream
 * gates it on `hasEnv`. That is safe because its `frag` hook re-reads
 * `_hasIbl` from the compose context — which comes from `sceneFeatures` — and
 * returns null for a scene without one, so a non-environment variant composes
 * the same either way. Gating the registration instead would make the registry
 * depend on which scene was composed first, and the registry is process-global.
 */
async function registerPbrExtensions(): Promise<void> {
    registered ??= (async () => {
        const flags = await importPinnedModule<{
            _registerPbrExt: (ext: PbrExtDescriptor) => void;
        }>("material/pbr/pbr-flags.js");
        for (const path of [
            ...materialExtensionModules,
            environmentExtensionModule,
        ]) {
            const module = await importPinnedModule<{
                pbrExt?: PbrExtDescriptor;
            }>(path);
            if (module.pbrExt) flags._registerPbrExt(module.pbrExt);
        }
        // `enableBentNormals` installs its hooks on the registered IBL
        // extension in place. Installed unconditionally for the reason the
        // environment extension is: its `detect` answers zero for a material
        // with no `bentNormalTexture`, its `frag` returns the IBL fragment
        // unchanged without that bit, and only a program reaching
        // `material:bent-normal` writes the texture into composition
        // (`compose-pipeline.ts`).
        (
            await importPinnedModule<{ enableBentNormals: () => void }>(
                "material/pbr/fragments/bent-normal-fragment.js",
            )
        ).enableBentNormals();
        // `setPbrParallaxOcclusion` registers its extension. Registered for
        // every scene for the environment extension's reason: its `detect`
        // answers zero for a material with no `_parallaxOcclusion`, and only
        // `material:parallax-occlusion` writes one.
        flags._registerPbrExt(
            (
                await importPinnedModule<{
                    pbrParallaxOcclusionExt: PbrExtDescriptor;
                }>("material/pbr/fragments/parallax-occlusion-fragment.js")
            ).pbrParallaxOcclusionExt,
        );
        // Transmission has no `pbrExt` export: `set-transmission.ts` registers a
        // scene hook instead, because enabling it retargets the frame graph's
        // colour buffer, and the hook builds the extension from a factory. Only
        // the extension matters for composition, and its own `detect` returns
        // nothing for a material that is not transmissive, so it is built here
        // directly rather than by standing up a scene.
        const [refraction, dispersion] = await Promise.all([
            importPinnedModule<{
                makeRefractionRttExt: (
                    dispersionSampleWgsl?: string,
                ) => PbrExtDescriptor;
            }>("material/pbr/fragments/refraction-rtt-fragment.js"),
            // `set-dispersion.ts` feeds the ext this sample the moment a
            // dispersion material loads; the ext only composes it when the
            // material's own bit demands it, so passing it unconditionally
            // is the loaded-pin state, not an extra arm.
            importPinnedModule<{ DISPERSION_SAMPLE_WGSL: string }>(
                "material/pbr/fragments/refraction-dispersion-wgsl.js",
            ),
        ]);
        flags._registerPbrExt(
            refraction.makeRefractionRttExt(dispersion.DISPERSION_SAMPLE_WGSL),
        );
        for (const path of meshExtensionModules) {
            const module = await importPinnedModule<{
                pbrExt?: PbrExtDescriptor;
            }>(path);
            if (module.pbrExt) flags._registerPbrExt(module.pbrExt);
        }
        // The geometry-output ext registers when the first geometry view is
        // built -- after everything else -- with a getter over the active
        // attachments; `pbr-geometry-view.ts` sets them around each compose
        // and so does `composePinnedPbrVariant`. Its frag hook returns null
        // without `PBR2_GEOMETRY_OUTPUT`, so every non-geometry variant
        // composes exactly as before.
        const geometry = await importPinnedModule<{
            _ensurePbrGeometryExt: (
                getAttachments: () => readonly number[] | undefined,
            ) => void;
        }>("material/pbr/pbr-geometry-output-shader.js");
        geometry._ensurePbrGeometryExt(() => activeGeometryAttachments);
        // The clustered light field's two exts, lifted out of their modules
        // because upstream registers them from scene calls that need a device
        // (`src/pinned-clustered-lights.ts` carries the argument). Both
        // `detect` hooks answer zero for a material with no
        // `_clusteredLightState`, so this is inert for every other scene.
        for (const ext of await pinnedClusteredLightExtensions()) {
            flags._registerPbrExt(ext);
        }
        // `enableRectAreaLights` registers the area ext, and the emission
        // seam its textured one after it. The solid `frag` returns null
        // without the RECT_AREA_PBR_SCENE scene bit or with
        // RECT_AREA_PBR_EMISSION, the textured one without the latter, and
        // only an area-enabled scene's arms carry either
        // (`pinned-scene-arms.ts`), so both are inert for every other scene.
        flags._registerPbrExt((await pinnedRectAreaPbr()).rectAreaPbrExt);
        flags._registerPbrExt(
            (await pinnedRectAreaEmissionPbr()).rectAreaEmissionPbrExt,
        );
    })();
    return registered;
}

/**
 * The attachments the geometry-output ext's frag hook reads while a geometry
 * variant composes -- the pin's `_activeAttachments`, set and restored around
 * each `composePbrGeometryShader` call.
 */
let activeGeometryAttachments: readonly number[] | undefined;

/** The extension ids the pin has registered, in its own sorted order. */
export async function registeredPbrExtensionIds(): Promise<readonly string[]> {
    await registerPbrExtensions();
    const flags = await importPinnedModule<{
        _getPbrExtsSorted: () => readonly PbrExtDescriptor[];
    }>("material/pbr/pbr-flags.js");
    return flags._getPbrExtsSorted().map((ext) => ext.id);
}

/**
 * Derives a material's feature bits the way the pin does, including every
 * registered extension's own `detect`.
 */
export async function pinnedMaterialFeatures(
    material: PinnedMaterialInput,
): Promise<{ features: number; features2: number }> {
    await registerPbrExtensions();
    const pbrMaterial = await importPinnedModule<{
        _computePbrMaterialFeatures: (material: PinnedMaterialInput) => {
            features: number;
            features2: number;
        };
    }>("material/pbr/pbr-material.js");
    return pbrMaterial._computePbrMaterialFeatures(material);
}

/**
 * The plugin signature index the PBR bridge's `detect` stamped on a material.
 *
 * The pin carries it on `Material._pi` rather than in a feature word, so it
 * is read back with the same shape check the rest of this module applies to
 * pinned values: a non-integer there means the bridge changed what it writes.
 */
function pinnedPluginIndex(material: PinnedMaterialInput): number {
    const stamped = material._pi;
    if (stamped === undefined) return 0;
    if (typeof stamped !== "number" || !Number.isInteger(stamped)) {
        throw new Error(
            "The pinned PBR plugin bridge stamped a non-integer '_pi' on a " +
                "material; the composer keys its variant and its cache by " +
                "that index.",
        );
    }
    return stamped;
}

export interface PinnedComposeOptions {
    /**
     * Bits the pin adds per renderable rather than per material.
     * `_computePbrMaterialFeatures` says so itself — "Mesh/pass bits are added
     * per renderable" — so tone mapping and fog, which are scene state, are
     * OR-ed in here instead of being read off the material.
     */
    passFeatures?: number;
    /** Bits ORed into `features2` the same way; `PBR2_NO_COLOR_OUTPUT` for a
     *  depth-only material view is the reached one. */
    passFeatures2?: number;
    /**
     * The ESM caster's view of this material.
     *
     * Unlike the no-colour view this is not one added bit: the pinned
     * factory CLEARS the blend bit before setting its own, and carries the
     * depth code the fragment returns. Both come back from running it, so
     * neither the bit arithmetic nor the depth string is re-typed here.
     */
    esmShadowView?: boolean;
    /** Mesh bits (`MSH_HAS_TANGENTS`, morph targets, vertex colour, …). */
    meshFeatures?: number;
    /** Scene bits; the environment is read from here, not from the material. */
    sceneFeatures?: number;
    /** 0 none, 1 single analytic light, 2 the multi-light loop. */
    lightMode?: 0 | 1 | 2;
    singleLightType?: string;
    /** Single-light WGSL, supplied by the caller as the pinned renderable does. */
    singleLightWgsl?: string;
    singleLightBlock?: string;
    multiLightWgsl?: string;
    multiLightLoop?: string;
    /** The pinned record the composer injects, or absent for no tone mapping. */
    toneMapping?: PinnedToneMapping;
    uv2Mask?: number;
    /**
     * Compose the pin's geometry-output MRT arm instead of the colour
     * fragment: `composePbrGeometryShader` rewrites the composed return into
     * a FragmentOutput struct with one location per attachment (plus the
     * optional trailing colour), each written by the pin's own
     * `attachmentExpr`. Attachment names are the manifest's
     * `GeometryTextureTypeName`s, mapped onto the pin's enum here.
     */
    geometry?: {
        attachments: readonly string[];
        emitColor: boolean;
        /** The task reached `enableGeometryVelocity` (`pinned-geometry-velocity.ts`). */
        velocity?: boolean;
    };
    /**
     * The scene's shadow-casting lights, in `scene.lights` order.
     *
     * `pbr-renderable.ts` hands the composer one array for the whole scene
     * build and the composer splices `createPbrShadowFragment(slots)` for
     * any renderable whose mesh bits carry `MSH_RECEIVE_SHADOWS` — so this
     * is the scene half of the receiver, and the mesh bit is the per-draw
     * half. A receiver composed without them refuses rather than composing
     * a fragment whose bindings name no light.
     */
    shadowLights?: readonly ShadowLightSlot[];
    /** Optional task-owned PBR fragment extension for opaque variants
     *  (volumetric fog self-shadow, light cookies). */
    taskExtension?: unknown;
    /** Optional task-owned PBR fragment extension for alpha-blended variants
     *  (transparent fog transfer + opaque contributors). */
    alphaTaskExtension?: unknown;
}

interface PinnedComposeFn {
    (
        features: number,
        features2?: number,
        meshFeatures?: number,
        sceneFeatures?: number,
        lightMode?: 0 | 1 | 2,
        singleLightType?: string,
        esmShadowDepthCode?: string,
        vbStrides?: unknown,
        vbKey?: string,
        uv2Mask?: number,
        pluginIndex?: number,
        taskExtension?: unknown,
    ): {
        _vertexWGSL: string;
        _fragmentWGSL: string;
        _fragmentKey: string;
        _materialUboSpec: unknown;
        _meshBGLDescriptor: {
            entries: readonly PinnedMeshBindingLayoutEntry[];
        };
    };
}

/**
 * Composes the variant for one material.
 *
 * The composer resolves its own dependency graph, so an incomplete set fails
 * here instead of composing something plausible — a clearcoat fragment built
 * against an environment declares `ibl` and is refused without it.
 */
export async function composePinnedPbrVariant(
    material: PinnedMaterialInput,
    options: PinnedComposeOptions = {},
): Promise<PinnedPbrVariant> {
    const base = await pinnedMaterialFeatures(material);
    // The PBR plugin bridge's own signature index. Its `detect` stamps
    // `_pi` on the material while the feature derivation above runs -- 1.25.0
    // moved it out of `features2`'s high bits, where it could collide with a
    // native extension flag -- and the composer takes it as its own argument
    // and its own cache key. So it is read back off the material the pin
    // stamped rather than re-derived from the plugin list.
    const pluginIndex = pinnedPluginIndex(material);
    // The ESM caster view's own feature word and depth code, from the pinned
    // factory rather than from a second statement of what it does.
    const esmView = options.esmShadowView
        ? (
              await importPinnedModule<{
                  createPbrEsmShadowMaterialView: (
                      source: unknown,
                      shadowParamsUBO: unknown,
                  ) => {
                      readonly _renderFeatures: {
                          features: number;
                          features2: number;
                      };
                      readonly _esmShadowDepthCode: string;
                  };
              }>("material/pbr/esm-shadow-view.js")
          ).createPbrEsmShadowMaterialView(
              // The view reads `_renderFeatures` off its source, so the
              // material is handed its own computed word rather than being
              // asked for one it does not carry.
              { ...(material as object), _renderFeatures: base },
              // Stored for the renderable to bind; composing reads only the
              // depth code beside it.
              null,
          )
        : null;
    const features = esmView ? esmView._renderFeatures.features : base.features;
    const features2 = esmView
        ? esmView._renderFeatures.features2
        : base.features2;
    const esmShadowDepthCode = esmView?._esmShadowDepthCode ?? "";
    // `rebuildSingle` gates the shadow fragment on the mesh bit and
    // `buildPbrRenderables` imports the module only when a scene has both a
    // generator and an affected light, so the two travel together here: the
    // bit without the slots would compose bindings naming no light, and the
    // slots without the bit compose nothing at all.
    const shadowLights = options.shadowLights ?? [];
    const receivesShadows =
        ((options.meshFeatures ?? 0) & (await pinnedReceiveShadowsBit())) !== 0;
    if (receivesShadows && shadowLights.length === 0) {
        throw new Error(
            "A PBR receiver variant needs the scene's shadow-light slots: " +
                "`createPbrShadowFragment` names every varying and binding " +
                "after the light's index in `scene.lights`.",
        );
    }
    // Before `createPbrShadowFragment` asserts a `"csm"` slot's factory is
    // non-null; the trigger and why it is the pin's own are stated once, at
    // `reachCsmReceiverFactories`.
    if (receivesShadows) await reachCsmReceiverFactories(shadowLights);
    const preparedShadowLights = receivesShadows
        ? await reachPcfReceiverPlaneBias(shadowLights)
        : shadowLights;
    const pbrShadow = receivesShadows
        ? await importPinnedModule<{
              preparePbrShadowFragment: (
                  slots: readonly ShadowLightSlot[],
              ) => Promise<(slots: readonly ShadowLightSlot[]) => unknown>;
          }>("material/pbr/fragments/pbr-shadow-fragment.js")
        : undefined;
    const [
        compose,
        templateExt,
        flatNormal,
        fog,
        thinInstance,
        tangentNormal,
        cotangentNormal,
        specGloss,
    ] = await Promise.all([
        importPinnedModule<{
            createPbrComposer: (
                deps: Record<string, unknown>,
            ) => PinnedComposeFn;
        }>("material/pbr/pbr-compose.js"),
        importPinnedModule<{ createPbrTemplateExt: unknown }>(
            "material/pbr/pbr-template-ext.js",
        ),
        // The pin imports these only when a primitive lacks normals or the
        // scene enables fog; passing them unconditionally is identical because
        // insertion is governed by the `MSH_FLAT_NORMAL` mesh bit and the
        // `PBR_HAS_FOG` scene bit. An empty string here is the transcribed
        // fallback in another shape: Scene 255's captured fragment carried the
        // flat-normal lines while "" composed the smooth-normal arm against
        // them, and the byte-for-byte gate only logs a fragment nothing
        // matches.
        importPinnedModule<{ FLAT_NORMAL_WGSL: string }>(
            "material/pbr/fragments/flat-normal-wgsl.js",
        ),
        importPinnedModule<{
            PBR_FOG_HELPER: string;
            PBR_FOG_BLOCK: string;
        }>("material/pbr/pbr-fog-wgsl.js"),
        // Gated by `MSH_HAS_THIN_INSTANCES` exactly like the flat-normal and
        // fog snippets by their bits.
        importPinnedModule<{
            createThinInstanceFragment: (hasInstanceColor: boolean) => unknown;
        }>("shader/fragments/thin-instance-fragment.js"),
        // `buildPbrRenderables` loads these when a mesh of the group needs
        // them; `composePbr` gates each through `_pbrLazyWgslNeeds` per
        // variant, so supplying all three composes the same text.
        importPinnedModule<Record<string, unknown>>(
            "material/pbr/fragments/pbr-normal-tangent-wgsl.js",
        ),
        importPinnedModule<Record<string, unknown>>(
            "material/pbr/fragments/pbr-normal-cotangent-wgsl.js",
        ),
        importPinnedModule<Record<string, unknown>>(
            "material/pbr/fragments/pbr-spec-gloss-wgsl.js",
        ),
    ]);
    const deps = {
        _singleLightWGSL: options.singleLightWgsl ?? "",
        _getSingleLightBlock:
            options.singleLightBlock !== undefined
                ? () => options.singleLightBlock ?? ""
                : null,
        _multiLightWGSL: options.multiLightWgsl ?? "",
        _multiLightLoop: options.multiLightLoop ?? "",
        _tm: options.toneMapping,
        _fogHelper: fog.PBR_FOG_HELPER,
        _fogBlock: fog.PBR_FOG_BLOCK,
        _createPbrTemplateExt: templateExt.createPbrTemplateExt,
        _flatNormalWgsl: flatNormal.FLAT_NORMAL_WGSL,
        _tangentNormal: tangentNormal,
        _cotangentNormal: cotangentNormal,
        _specGloss: specGloss,
        _createPbrShadowFragment: pbrShadow
            ? await pbrShadow.preparePbrShadowFragment(preparedShadowLights)
            : null,
        _shadowLights: preparedShadowLights,
        _createThinInstanceFragment: thinInstance.createThinInstanceFragment,
    };
    sharedPinnedContext().assertSuppliedOptions(
        composerDepsModule,
        composerDepsInterface,
        Object.keys(deps),
    );
    const composer = compose.createPbrComposer(deps);
    if (options.geometry) {
        // The pin's own MRT arm: `pbr-geometry-view.ts` composes through
        // `composePbrGeometryShader`, which calls the same composer with
        // `PBR2_GEOMETRY_OUTPUT` set and rewrites the fragment's return into
        // per-attachment writes. The active attachments are set around the
        // call exactly as `_setActivePbrGeometryAttachments` does.
        const [geometry, geometryView] = await Promise.all([
            importPinnedModule<{
                composePbrGeometryShader: (
                    composePbr: PinnedComposeFn,
                    features: number,
                    features2: number,
                    meshFeatures: number,
                    sceneFeatures: number,
                    lightMode: 0 | 1 | 2,
                    singleLightType: string,
                    esmShadowDepthCode: string,
                    vbStrides: unknown,
                    vbKey: string,
                    attachments: readonly number[],
                    emitColor: boolean,
                    uv2Mask?: number,
                    pluginIndex?: number,
                ) => {
                    _vertexWGSL: string;
                    _fragmentWGSL: string;
                    _fragmentKey: string;
                    _materialUboSpec: unknown;
                    _meshBGLDescriptor: {
                        entries: readonly PinnedMeshBindingLayoutEntry[];
                    };
                };
            }>("material/pbr/pbr-geometry-output-shader.js"),
            importPinnedModule<{
                _setActivePbrGeometryAttachments: (
                    attachments: readonly number[] | undefined,
                ) => void;
            }>("material/pbr/pbr-geometry-view.js"),
        ]);
        const attachments = await geometryAttachmentTypes(
            options.geometry.attachments,
        );
        const { emitColor, velocity: velocityTask } = options.geometry;
        const velocity = velocityTask
            ? await pinnedGeometryVelocityScope()
            : <T>(compose: () => T): T => compose();
        const previous = activeGeometryAttachments;
        activeGeometryAttachments = attachments;
        geometryView._setActivePbrGeometryAttachments(attachments);
        try {
            const composed = velocity(() =>
                geometry.composePbrGeometryShader(
                    composer,
                    features | (options.passFeatures ?? 0),
                    features2 | (options.passFeatures2 ?? 0),
                    options.meshFeatures ?? 0,
                    options.sceneFeatures ?? 0,
                    options.lightMode ?? 0,
                    options.singleLightType ?? "",
                    "",
                    undefined,
                    "",
                    attachments,
                    emitColor,
                    options.uv2Mask ?? 0,
                    pluginIndex,
                ),
            );
            return {
                fragmentKey: composed._fragmentKey,
                features,
                features2,
                vertexWgsl: composed._vertexWGSL,
                fragmentWgsl: composed._fragmentWGSL,
                materialUboSpec: composed._materialUboSpec,
                meshBindingLayout: composed._meshBGLDescriptor.entries,
            };
        } finally {
            activeGeometryAttachments = previous;
            geometryView._setActivePbrGeometryAttachments(previous);
        }
    }
    // `buildPbrRenderables` composes the renderable's word: the material's
    // own, which the variant keeps, with mesh opacity's blend bit ORed out
    // of the mesh word outside the caster views.
    const renderableFeatures = (await pinnedPbrRenderableFeatures())(
        features,
        features2 | (options.passFeatures2 ?? 0),
        options.meshFeatures ?? 0,
    );
    const combinedFeatures = renderableFeatures | (options.passFeatures ?? 0);
    const combinedFeatures2 = features2 | (options.passFeatures2 ?? 0);
    // Task extensions skip depth-only and ESM shadow caster views
    // (`PBR2_NO_COLOR_OUTPUT | PBR2_ESM_SHADOW_OUTPUT` = 98304), matching
    // `pbr-task-extensions.ts`; alpha-blended variants (`PBR_ALPHA_BLEND` = 64)
    // take `alphaTaskExtension` when present.
    const taskExtension =
        (combinedFeatures2 & 98304) === 0
            ? (combinedFeatures & 64) !== 0
                ? (options.alphaTaskExtension ?? options.taskExtension)
                : options.taskExtension
            : undefined;
    const composed = composer(
        combinedFeatures,
        combinedFeatures2,
        options.meshFeatures ?? 0,
        options.sceneFeatures ?? 0,
        options.lightMode ?? 0,
        options.singleLightType ?? "",
        esmShadowDepthCode,
        undefined,
        "",
        options.uv2Mask ?? 0,
        pluginIndex,
        taskExtension,
    );
    return {
        fragmentKey: composed._fragmentKey,
        features,
        features2,
        vertexWgsl: composed._vertexWGSL,
        fragmentWgsl: composed._fragmentWGSL,
        materialUboSpec: composed._materialUboSpec,
        meshBindingLayout: composed._meshBGLDescriptor.entries,
    };
}
