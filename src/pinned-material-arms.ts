/**
 * The PBR arms a scene's glTF materials actually compose, from the pin.
 *
 * Babylon composes one fragment per material feature set, and a missed arm
 * reads as a small systematic shading bias instead of a failure: the
 * fragment still compiles, still binds, still draws, and is simply missing a
 * term.
 *
 * This guards that. Every material is run through the pin's own composer and
 * the arms it produces are compared against the ones the emitted fragment was
 * built with. A material that reaches an arm the fragment does not have is a
 * generation error, named after the material, rather than a number moving in
 * a parity report weeks later.
 *
 * The comparison is deliberately one-directional. The emitted fragment is a
 * union over the scene, and scene code can enable arms no glTF material asks
 * for — Scene 21's cloth gets its sheen from `setPbrSheen`, not its asset — so
 * a fragment carrying more than the assets need is normal. Carrying less is not.
 */
import {
    asIndex,
    glbDocument,
    GLTF_TRANSMISSION_PLAN,
    selectedVariantIndex,
} from "./gltf-document.js";
import { asObject, asRecords, type JsonObject } from "./json-fields.js";
import {
    ensurePinnedLoaderExecution,
    preparePinnedMaterialFeatures,
    gltfAnimatedExtensionTargets,
    gltfImageResolver,
    pinnedMaterialInputFromGltf,
} from "./pinned-material-input.js";
import {
    composePinnedPbrVariant,
    type PinnedComposeOptions,
    type PinnedMaterialInput,
    type PinnedPbrVariant,
} from "./pinned-pbr-variants.js";
import type { PinnedClusteredMarker } from "./pinned-clustered-lights.js";
import { applyPinnedLocalCubemap } from "./pinned-local-cubemap.js";
import type { PinnedSceneArm } from "./pinned-scene-arms.js";
import { rectAreaLayeredRefusal } from "./pinned-rect-area-lights.js";
import { pinnedReceiverReachesArm } from "./pinned-light-mode.js";
import {
    shadowFilterSignature,
    type ShadowLightSlot,
} from "./pinned-shadow-slots.js";
import { pinnedReceiveShadowsBit } from "./pinned-mesh-features.js";
import {
    pinnedPlugins,
    type MaterialPluginManifest,
} from "./pinned-material-plugins.js";
import {
    pbrMaterialStatesOf,
    type PbrMaterialState,
    type PbrMaterialStates,
} from "./pinned-pbr-material-states.js";
import type {
    SceneMeshNamePredicate,
    ScenePbrLightmapManifest,
    ScenePbrMaterialManifest,
} from "./compiler/types.js";
import { pinnedMeshFeaturesFromPrimitive } from "./pinned-mesh-features.js";
import {
    importPinnedModule,
    importPinnedModuleWithExports,
} from "./pinned-shader-composer.js";
import { sharedUpstreamStore } from "./upstream-source.js";
import { refuseGeneration } from "./generation-refusal.js";
import { gltfVariantPlan } from "./gltf-variant-plan.js";
import {
    packagedGltfMeshPlan,
    gltfFeatureModules,
    pinnedGltfFeatureId,
    type GltfConstructedMaterialPlan,
} from "./gltf-mesh-plan.js";
import { packagedGltfLights, type GltfLight } from "./gltf-light-plan.js";
import { packagedGltfIbl } from "./gltf-ibl-plan.js";
import {
    packagedGltfTransmissionPlan,
    selectedGltfTransmission,
    type GltfTransmissionPlan,
} from "./gltf-transmission-plan.js";
import { pinnedPbrTransmissionSelection } from "./pinned-pbr-transmission.js";
import ts from "typescript";
import {
    numericValue,
    unwrapExpression,
    variableInitializer,
    sharedPinnedContext,
    type LoweringContext,
} from "./lowering/context.js";

/**
 * The uv2-mask bit `createPbrTemplateExt` decodes as `_hasOcclusionUv2`.
 *
 * The mask's bit assignment is a private contract between the pin's own
 * `assemblePbrPropsExt` and that template -- the two spell it as bare
 * literals rather than sharing a constant -- so the bit is read from the
 * template's own line instead of restated. A renumbering upstream fails
 * generation here rather than emitting a texture slot no variant declares.
 */
function pinnedOcclusionUv2Bit(): number {
    const module = "src/material/pbr/pbr-template-ext.ts";
    const file = sharedUpstreamStore().getSourceFile(module);
    const negated = (
        expression: ts.Expression | undefined,
    ): ts.Expression | undefined =>
        expression &&
        ts.isPrefixUnaryExpression(expression) &&
        expression.operator === ts.SyntaxKind.ExclamationToken
            ? unwrapExpression(expression.operand)
            : undefined;
    // `!!(uv2Mask & <bit>)`: the masked read under two negations.
    const decoded = negated(
        negated(
            unwrapExpression(variableInitializer(file, "_hasOcclusionUv2")),
        ),
    );
    if (
        !decoded ||
        !ts.isBinaryExpression(decoded) ||
        decoded.operatorToken.kind !== ts.SyntaxKind.AmpersandToken ||
        !ts.isIdentifier(decoded.left) ||
        decoded.left.text !== "uv2Mask"
    ) {
        refuseGeneration(
            module,
            "Pinned pbr-template-ext.ts no longer decodes _hasOcclusionUv2 " +
                "as !!(uv2Mask & <bit>).",
        );
    }
    return numericValue(decoded.right, file);
}

/**
 * A composer's UBO spec as plain data -- the PBR material block
 * (`_materialUboSpec`) and the Standard mesh block (`_meshUboSpec`) share
 * one shape.
 *
 * `_offsets` is a `Map<string, number>`, so it serializes to `{}` and any
 * consumer reading the JSON would have to recompute the layout from WGSL
 * alignment rules. The pin's own writers (`_writeMaterialData`,
 * `writeStdMaterialData`) key every field off this map, which makes it the
 * authority on where each field sits.
 */
export function plainUboSpec(spec: unknown): unknown {
    const record = spec as
        | { _totalBytes?: number; _offsets?: unknown; _structBody?: string }
        | undefined;
    if (!record) return spec;
    const offsets: Record<string, number> = {};
    if (record._offsets instanceof Map) {
        for (const [name, offset] of record._offsets as Map<string, number>) {
            offsets[name] = offset;
        }
    }
    return {
        _totalBytes: record._totalBytes,
        _offsets: offsets,
        _structBody: record._structBody,
    };
}

/** The arms the emitted fragment either has or does not have. */
export interface PinnedMaterialArms {
    clearcoat: boolean;
    /** The coat's base-F0 remap — `useF0Remap`, which no glTF coat asks for. */
    clearcoatF0Remap: boolean;
    sheen: boolean;
    sheenAlbedoScaling: boolean;
    iridescence: boolean;
    occlusionUv2: boolean;
    transmission: boolean;
    dispersion: boolean;
    /**
     * The spec-gloss workflow replacement (`PBR_HAS_SPEC_GLOSS`), which the
     * pin's feature derivation sets only for a material carrying its
     * `specGlossTexture` -- a declared KHR_materials_pbrSpecularGlossiness
     * with no texture composes the metallic-roughness path.
     */
    specularGlossiness: boolean;
}

const noArms: PinnedMaterialArms = {
    clearcoat: false,
    clearcoatF0Remap: false,
    sheen: false,
    sheenAlbedoScaling: false,
    iridescence: false,
    occlusionUv2: false,
    transmission: false,
    dispersion: false,
    specularGlossiness: false,
};

/** The pin's own bits the arms that have no fragment id of their own read. */
interface PinnedArmBits {
    /** PBR2_CC_F0_REMAP_OFF: the coat keeps its base F0 unremapped. */
    clearcoatF0RemapOff: number;
    sheenAlbedoScaling: number;
    specGloss: number;
    occlusionUv2: number;
}

let pinnedArmBitsPromise: Promise<PinnedArmBits> | undefined;

function pinnedArmBits(): Promise<PinnedArmBits> {
    pinnedArmBitsPromise ??= Promise.all([
        importPinnedModuleWithExports<{ PBR_HAS_SHEEN_ALBEDO_SCALING: number }>(
            "material/pbr/fragments/sheen-fragment.js",
            ["PBR_HAS_SHEEN_ALBEDO_SCALING"],
        ),
        importPinnedModule<{ PBR_HAS_SPEC_GLOSS: number }>(
            "material/pbr/pbr-flag-bits.js",
        ),
        importPinnedModuleWithExports<{ PBR2_CC_F0_REMAP_OFF: number }>(
            "material/pbr/fragments/clearcoat-fragment.js",
            ["PBR2_CC_F0_REMAP_OFF"],
        ),
    ]).then(([sheen, core, coat]) => ({
        clearcoatF0RemapOff: coat.PBR2_CC_F0_REMAP_OFF,
        sheenAlbedoScaling: sheen.PBR_HAS_SHEEN_ALBEDO_SCALING,
        specGloss: core.PBR_HAS_SPEC_GLOSS,
        occlusionUv2: pinnedOcclusionUv2Bit(),
    }));
    return pinnedArmBitsPromise;
}

/**
 * The arms one composed variant carries, read off the composition itself:
 * the pin's fragment key names the extension fragments it spliced, its
 * feature word carries the bits that select a model inside one fragment,
 * and the uv2 mask the dedicated occlusion pair. Every composed variant --
 * a glTF material's, a scene-code material's, a caster view's -- reports
 * its arms through this one reading, and the scene-wide union of them is
 * what the capability defines and the texture-slot table are derived from.
 */
function pinnedVariantArms(
    input: PinnedMaterialInput,
    uv2Mask: number,
    variant: PinnedPbrVariant,
    bits: PinnedArmBits,
): PinnedMaterialArms {
    const key = variant.fragmentKey;
    const coat = key.includes("clearcoat");
    return {
        clearcoat: coat,
        // PBR2_CC_F0_REMAP_OFF, which every glTF coat sets; a coat
        // without it wants the remap.
        clearcoatF0Remap:
            coat && (variant.features2 & bits.clearcoatF0RemapOff) === 0,
        sheen: key.includes("sheen"),
        // The two sheen models live inside one `sheen` arm, so the key
        // does not separate them and the bit has to be read. A glTF
        // sheen always takes the scaling one, because
        // `gltf-ext-sheen.ts` passes `albedoScaling: true` — but read
        // from the composition rather than asserted, so it follows the
        // pin if that ever stops being true.
        sheenAlbedoScaling: (variant.features & bits.sheenAlbedoScaling) !== 0,
        iridescence: key.includes("iridescence"),
        // The occlusion bit alone: `createPbrTemplateExt`
        // declares the dedicated occlusion pair for
        // `_hasOcclusionUv2`, while the other five bits select a
        // base UV set inside stages that are already bound. Reading
        // the whole mask here asked the build for a texture slot no
        // variant declares as soon as any other slot moved to
        // TEXCOORD_1.
        occlusionUv2: (uv2Mask & bits.occlusionUv2) !== 0,
        transmission: key.includes("refraction"),
        // Dispersion has no feature bit of its own. It rides on
        // `_subsurface.refraction.dispersion`, which the refraction
        // extension's `frag` reads off the material to choose the
        // chromatic sample, so it is read from the same place.
        dispersion:
            asObject(asObject(input["_subsurface"])?.["refraction"])?.[
                "dispersion"
            ] !== undefined,
        specularGlossiness: (variant.features & bits.specGloss) !== 0,
    };
}

/** One composed material: the pin's key for it, plus the name to blame. */
export interface PinnedComposedMaterial {
    name: string;
    fragmentKey: string;
    arms: PinnedMaterialArms;
    /**
     * The pin's own composed stages and material UBO layout for this variant.
     *
     * The composer already runs here to derive the arms; keeping its output is
     * what lets generation emit the pin's fragment instead of the transcription
     * under `templates/renderer/`. One entry per distinct `fragmentKey` is the
     * variant table the per-variant renderer needs.
     */
    vertexWgsl: string;
    fragmentWgsl: string;
    materialUboSpec: unknown;
    /** Loading this material called the pinned metallic-reflectance setter,
     *  including one of its meaningful empty-options paths. */
    metallicReflectanceRegistered: boolean;
}

type GltfDocument = {
    materials?: Record<string, unknown>[];
    animations?: unknown;
    textures?: unknown;
};

/** The shared tolerant reader, through this module's typed view of it. */
const glbView = (path: string): GltfDocument | undefined => glbDocument(path);

/** One material's composer input, plus what it takes to name and place it. */
export interface MaterialSubject {
    index: number;
    /** Original glTF material index; -1 denotes the implicit default. */
    sourceIndex: number;
    name: string;
    input: PinnedMaterialInput;
    uv2Mask: number;
    /**
     * The pin's `MSH_*` bits of the first primitive that names this material,
     * in mesh order — 0 when nothing draws it. The compose gate compares each
     * material's fragment at the attribute set it is actually drawn with;
     * generation does not read this, because it keys variants on every
     * distinct attribute set instead (`composeRenderableVariants`).
     */
    meshFeatures: number;
    metallicReflectanceRegistered: boolean;
    transmissionRegistered: boolean;
}

/** Source-registered lights that join the scene's composed lighting arms. */
export interface GltfNodeLights {
    count: number;
    kinds: readonly GltfLight["kind"][];
}

/** The lights a packaged document's executed light plan registers. */
export function gltfNodeLights(document: JsonObject): GltfNodeLights {
    const plan = packagedGltfLights(document);
    const kinds = new Set(
        plan.sceneLights.map((index) => plan.lights[index]!.kind),
    );
    return { count: plan.sceneLights.length, kinds: [...kinds] };
}

/**
 * Whether the asset installs its own image-based light.
 *
 * `EXT_lights_image_based` carries the irradiance SH9 and the prefiltered
 * specular cubemap inside the glTF, so the scene never calls
 * `loadEnvironment` and no `environment:*` feature exists -- yet the pin
 * composes every fragment with `PBR_HAS_ENV` and the tone-mapping arms the
 * environment turns on.
 */
export function gltfHasImageBasedLight(document: JsonObject): boolean {
    return packagedGltfIbl(document).setup.some(
        (write) => write.kind === "textures",
    );
}

/** Source material construction, registration and selection over the actual scene mesh list. */
export async function gltfTransmissionPlan(
    document: JsonObject,
    context?: LoweringContext,
): Promise<GltfTransmissionPlan> {
    const base = packagedGltfMeshPlan(document);
    const variants = await gltfVariantPlan(document);
    const subjects = await materialSubjects(document);
    const registered = subjects.some(
        (subject) => subject.transmissionRegistered,
    );
    const select = pinnedPbrTransmissionSelection(context);
    const selected = (slots: readonly number[]): boolean =>
        registered &&
        select(
            base.sceneMeshes.map((index) => {
                const subject = subjects[slots[index]!];
                if (!subject)
                    throw new Error(
                        "glTF transmission selection references an unconstructed material.",
                    );
                return subject.input;
            }),
        );
    return {
        registered,
        initial: selected(base.meshes.map((mesh) => mesh.material)),
        variants: Object.fromEntries(
            Object.entries(variants.selections).map(([name, slots]) => [
                name,
                selected(slots),
            ]),
        ),
    };
}

/** Persist the async source decision before synchronous asset specialization. */
export async function packageGltfTransmissionPlan(
    document: JsonObject,
): Promise<void> {
    if (GLTF_TRANSMISSION_PLAN in document)
        throw new Error(
            "glTF source already carries compiler transmission metadata.",
        );
    document[GLTF_TRANSMISSION_PLAN] = await gltfTransmissionPlan(document);
}

/** The asset-side linear target decision; explicit scene opt-ins remain separate. */
export async function gltfLinearImageProcessing(
    document: JsonObject,
    selectedVariant?: string,
): Promise<boolean> {
    return selectedGltfTransmission(
        packagedGltfTransmissionPlan(document) ??
            (await gltfTransmissionPlan(document)),
        selectedVariant,
    );
}

/**
 * Stamps what `addClusteredLightContainer` stamps.
 *
 * The pin walks `scene.meshes` at that call and writes `_clusteredLightState`
 * onto every material present, which is the only thing either clustered
 * extension's `detect` reads. `_hasSpots` is set by the GPU state when the
 * container held spot lights, and it decides WHICH extension takes the
 * material: the point one answers `state && !state._hasSpots`, because the
 * spot shader's stride-3 layout carries point lights too.
 *
 * Both reached scenes load their glTF before the call, so every material the
 * asset carries is present for it.
 */
function stampClusteredLightState(
    input: PinnedMaterialInput,
    clustered: { hasSpots: boolean } | undefined,
): void {
    if (!clustered) return;
    const marker: PinnedClusteredMarker = clustered.hasSpots
        ? { _hasSpots: true }
        : {};
    input["_clusteredLightState"] = marker;
}

/**
 * Stamps what `setPbrLightmap` stamps, through the pin's own setter.
 *
 * The setter is the port: it writes the five props the extension's `detect`
 * reads and ORs the TEXCOORD_1 claim into `_uv2Mask`, so a field this port
 * never names cannot be forgotten and a renamed one fails instead of
 * composing a fragment missing the arm. The texture arrives as the two
 * properties `detect` asks of it — its object `invertY` and the `uAng` a
 * scene wrote — because the view and the sampler beside them belong to the
 * bind hook, which composition never runs. The level is deliberately absent:
 * `writeLightmapUBO` reads it off the material every time it runs, so it is
 * a record lane rather than composition input, and the setter's own `?? 1`
 * fills the value nothing here reads.
 */
function stampSceneLightmap(
    setters: ScenePbrSetters,
    input: PinnedMaterialInput,
    lightmap: ScenePbrLightmapManifest | undefined,
): void {
    if (!lightmap) return;
    setters.setPbrLightmap(
        input,
        { invertY: lightmap.textureInvertY, uAng: lightmap.textureUAng },
        {
            coordIndex: lightmap.coordIndex,
            useAsShadowmap: lightmap.useAsShadowmap,
            gamma: lightmap.gamma,
        },
    );
}

/**
 * Evaluates a walk's mesh-name filter against one name.
 *
 * The grammar is the compiler's own closed form, so this is a fold and not
 * an interpretation: every shape it cannot represent was refused where the
 * scene wrote it.
 */
function meshNameSelected(
    predicate: SceneMeshNamePredicate,
    name: string,
): boolean {
    switch (predicate.kind) {
        case "always":
            return true;
        case "equals":
            return name === predicate.value;
        case "startsWith":
            return name.startsWith(predicate.value);
        case "not":
            return !meshNameSelected(predicate.operand, name);
        case "and":
            return predicate.operands.every((operand) =>
                meshNameSelected(operand, name),
            );
        case "or":
            return predicate.operands.some((operand) =>
                meshNameSelected(operand, name),
            );
    }
}

/**
 * The glTF material indices a scene's lightmap walk stamps.
 *
 * The walk is over `scene.meshes`, which after `addToScene` is this
 * container's renderables — one per node primitive, in the loader's own
 * node-major, primitive-minor order — and each carries the name
 * `load-gltf.ts` gives it: its glTF MESH's name, or the pinned fallback
 * prefix plus that walk counter. So the selection is read off the document
 * rather than guessed, and a material drawn by any selected renderable
 * composes the lightmap arm.
 */
/**
 * Which of a document's materials a scene stamped with a lightmap, and the
 * options it stamped them with.
 *
 * The set is the fold of the scene's own walk against this document; the
 * options are what the setter carried. The three composer entry points read
 * one shape so a widening reaches all of them.
 */
export interface SceneLightmapSelection {
    materials: ReadonlySet<number>;
    options: ScenePbrLightmapManifest;
}

export async function gltfLightmapMaterials(
    document: JsonObject,
    predicate: SceneMeshNamePredicate,
    /** The `KHR_materials_variants` the same scene selected, by name. */
    selectedVariantName?: string,
): Promise<ReadonlySet<number>> {
    const selected = new Set<number>();
    // One traversal, so a selected variant's material remap reaches the
    // stamp exactly as it reaches every other composer reading this walk.
    for (const renderable of await gltfRenderables(
        document,
        selectedVariantName,
    )) {
        if (!meshNameSelected(predicate, renderable.name)) continue;
        selected.add(renderable.material);
    }
    return selected;
}

/**
 * The composer's material-shaped input for every material in a document.
 *
 * Shared by the arms scan, the variant space and the compose gate so all
 * three compose the same material: the animated-pointer scans decide whether
 * a factor becomes a uniform or a constant, and a variant built without them
 * is a different fragment. The gate consuming this construction — instead of
 * a copy of it — is what keeps a new animated pointer or loader flag from
 * silently unsyncing the gate from generation.
 */
export async function materialSubjects(
    document: JsonObject,
    scene: {
        linearImageProcessing?: boolean;
        /** The clustered light field the scene added, if it added one. */
        clusteredLights?: { hasSpots: boolean };
        /** The `setPbrUnlit` this scene applied to the container's own
         *  materials, with the tint it passed. */
        sceneUnlit?: { tint?: readonly [number, number, number] };
        /**
         * The `setPbrLightmap` a scene's own mesh walk applied, with the
         * walk's filter already folded to the material indices it reaches.
         * Unlike the unlit fact this is per material, because the reached
         * walk selects by mesh name and PBR composition is settled per
         * material at generation.
         */
        sceneLightmap?: SceneLightmapSelection;
    } = {},
    construction?: {
        meshPlan: GltfConstructedMaterialPlan;
        context?: LoweringContext;
        deferAnimationPointers?: boolean;
    },
): Promise<readonly MaterialSubject[]> {
    // The executed pinned loader behind every reader below, run on first
    // need: this is the one async choke point through which production
    // reaches `pinnedMaterialInputFromGltf`/`gltfAnimatedExtensionTargets`,
    // so a scene with no glTF material never pays the ~15 pinned imports.
    await ensurePinnedLoaderExecution();
    const materialFeatures = await preparePinnedMaterialFeatures(
        document,
        construction?.context,
    );
    // Deferred for the same reason, one level in: the setters resolve eight
    // more pinned modules, and both stamp sites below are guarded on this
    // scene having named a lightmap at all.
    const lightmap = scene.sceneLightmap;
    const setters =
        lightmap || scene.sceneUnlit ? await scenePbrSetters() : undefined;
    const view = document as GltfDocument;
    const materials = view.materials ?? [];
    const imageOf = gltfImageResolver(document);
    const basePlan = construction?.meshPlan ?? packagedGltfMeshPlan(document);
    const prepareAnimationPointers =
        !construction?.deferAnimationPointers &&
        basePlan.features.includes(
            pinnedGltfFeatureId(
                construction?.context ?? sharedPinnedContext(),
                gltfFeatureModules.animationPointer,
            ),
        );
    const animatedBaseColor = prepareAnimationPointers
        ? new Set(basePlan.baseColorDefinitions)
        : undefined;
    const preparedMaterials = new Map(
        (prepareAnimationPointers
            ? (basePlan.animation?.materialState ?? [])
            : []
        ).map((state) => [state.index, state]),
    );
    const animatedExtensions = prepareAnimationPointers
        ? gltfAnimatedExtensionTargets(document)
        : undefined;
    // Which primitive first names each material, for the subject's mesh half:
    // a second UV set or a vertex-colour stream changes the composed fragment.
    const primitiveOf = new Map<
        number,
        {
            primitive: JsonObject;
            skinned: boolean;
            morphed: boolean;
            geometry: { attributes: JsonObject; flatNormal: boolean };
        }
    >();
    const nodes = asRecords(document.nodes),
        meshes = asRecords(document.meshes);
    const primitives = meshes.map((mesh) => asRecords(mesh.primitives));
    for (const entry of basePlan.meshes) {
        const mesh = asIndex(nodes[entry.node]!.mesh)!;
        if (!primitiveOf.has(entry.material))
            primitiveOf.set(entry.material, {
                primitive: primitives[mesh]![entry.primitive]!,
                skinned: entry.skin !== undefined,
                morphed: entry.morph !== undefined,
                geometry: {
                    attributes: basePlan.geometries[entry.geometry]!.attributes,
                    flatNormal: entry.flatNormal,
                },
            });
    }
    const subjects: MaterialSubject[] = [];
    const variantPlan = await gltfVariantPlan(
        document,
        construction?.context,
        construction?.meshPlan,
    );
    const materialEntries = [
        ...basePlan.materials.map((core, index) => {
            const sourceIndex = basePlan.cores[core]!;
            return {
                material: sourceIndex === -1 ? {} : materials[sourceIndex]!,
                index,
                sourceIndex,
                variant: false,
            };
        }),
        ...variantPlan.materials.map((sourceIndex, index) => ({
            material: materials[sourceIndex]!,
            index: variantPlan.baseCount + index,
            sourceIndex,
            variant: true,
        })),
    ];
    for (const { index, material, sourceIndex, variant } of materialEntries) {
        let metallicReflectanceRegistered = false;
        let transmissionRegistered = false;
        const input = pinnedMaterialInputFromGltf(material, {
            imageOf,
            materialFeatures,
            ...scene,
            animatedBaseColorFactor:
                animatedBaseColor?.has(sourceIndex) === true,
            ...(preparedMaterials.has(index)
                ? { preparedPointerMaterial: preparedMaterials.get(index)! }
                : {}),
            ...(!variant && animatedExtensions?.has(sourceIndex)
                ? {
                      animatedExtensionTargets:
                          animatedExtensions.get(sourceIndex)!,
                  }
                : {}),
            recordMetallicReflectanceRegistration: () => {
                metallicReflectanceRegistered = true;
            },
            recordTransmissionRegistration: () => {
                transmissionRegistered = true;
            },
        });
        stampClusteredLightState(input, scene.clusteredLights);
        if (setters && scene.sceneUnlit)
            setters.setPbrUnlit(input, scene.sceneUnlit.tint);
        if (setters && lightmap?.materials.has(index)) {
            stampSceneLightmap(setters, input, lightmap.options);
        }
        const drawn = primitiveOf.get(index);
        subjects.push({
            index,
            sourceIndex,
            name:
                sourceIndex === -1
                    ? "default material"
                    : typeof material["name"] === "string"
                      ? material["name"]
                      : `material ${index}`,
            input,
            uv2Mask: input["_uv2Mask"] ?? 0,
            meshFeatures: drawn
                ? await pinnedMeshFeaturesFromPrimitive(drawn.primitive, {
                      skinned: drawn.skinned,
                      morphed: drawn.morphed,
                      geometry: drawn.geometry,
                  })
                : 0,
            metallicReflectanceRegistered,
            transmissionRegistered,
        });
    }
    return subjects;
}

/**
 * Composes every material in a glTF document and reports the arms each needs.
 *
 * The scene-shaped inputs the composer also takes — the light mode, the
 * environment, tone mapping — are deliberately left at their defaults. None of
 * them changes *which extension arms* a material composes, and the ones that
 * would need the scene's own lowered state rather than its asset.
 */
export async function composeGltfMaterials(
    path: string,
    scene: {
        linearImageProcessing?: boolean;
        clusteredLights?: { hasSpots: boolean };
        sceneUnlit?: { tint?: readonly [number, number, number] };
        sceneLightmap?: SceneLightmapSelection;
    } = {},
): Promise<readonly PinnedComposedMaterial[]> {
    const document = glbView(path);
    if (!document) return [];
    if (!packagedGltfMeshPlan(document).materials.length) return [];
    const { PBR_HAS_ENV } = await importPinnedModule<{
        PBR_HAS_ENV: number;
    }>("material/pbr/pbr-flag-bits.js");
    const bits = await pinnedArmBits();
    const composed: PinnedComposedMaterial[] = [];
    for (const {
        name,
        input,
        uv2Mask,
        metallicReflectanceRegistered,
    } of await materialSubjects(document, scene)) {
        const options: PinnedComposeOptions = {
            sceneFeatures: PBR_HAS_ENV,
            uv2Mask,
        };
        const variant = await composePinnedPbrVariant(input, options);
        composed.push({
            name,
            fragmentKey: variant.fragmentKey,
            arms: pinnedVariantArms(input, uv2Mask, variant, bits),
            vertexWgsl: variant.vertexWgsl,
            fragmentWgsl: variant.fragmentWgsl,
            // `_offsets` is a Map, which serializes to `{}`. The pin's own
            // `_writeMaterialData` keys every field off it, so it is the
            // authority on where each field sits — carry it as an object rather
            // than recomputing the layout from alignment rules here.
            materialUboSpec: plainUboSpec(variant.materialUboSpec),
            metallicReflectanceRegistered,
        });
    }
    return composed;
}

/**
 * The union of arms a set of composed materials or variants carries -- for
 * the scene's whole composed set, what the emitted fragments have.
 */
export function unionArms(
    composed: readonly { arms: PinnedMaterialArms }[],
): PinnedMaterialArms {
    const union = { ...noArms };
    for (const material of composed) {
        for (const arm of Object.keys(union) as (keyof PinnedMaterialArms)[]) {
            union[arm] ||= material.arms[arm];
        }
    }
    return union;
}

/**
 * Fails when a material composes an arm the emitted fragment does not carry.
 *
 * `emitted` is what the fragment was actually built with. Extra arms there are
 * fine — the fragment is a scene-wide union and scene code contributes to it —
 * so only missing ones are reported, with the material that needs each.
 */
export function assertArmsCovered(
    materials: readonly PinnedComposedMaterial[],
    emitted: Partial<PinnedMaterialArms>,
    asset: string,
): void {
    const missing: string[] = [];
    for (const material of materials) {
        for (const arm of Object.keys(noArms) as (keyof PinnedMaterialArms)[]) {
            if (material.arms[arm] && emitted[arm] !== true) {
                missing.push(
                    `  ${JSON.stringify(material.name)} composes ` +
                        `${material.fragmentKey} and needs '${arm}'`,
                );
            }
        }
    }
    if (missing.length === 0) return;
    refuseGeneration(
        asset,
        `The PBR fragment emitted for ${asset} is missing arms Babylon Lite ` +
            `composes for its own materials:\n${missing.join("\n")}\n` +
            "Each of these would render as a shading bias rather than a " +
            "failure, so it is refused here instead.",
    );
}

/**
 * One composed renderable variant: the stages to execute, and the tuple that
 * selects it.
 *
 * The tuple is the pin's own composition key. `pbr-renderable.ts` builds it per
 * renderable from `(features, features2, meshFeatures, sceneFeatures, lightMode,
 * singleLightType, …)`, so a variant is not a property of a material: the same
 * material on a skinned mesh and on a static one composes two fragments, and so
 * does the same mesh under one light and under three.
 */
export interface PinnedRenderableVariant {
    materialIndex: number;
    materialName: string;
    /** The source record's render view; absent is its ordinary colour view. */
    materialView?: "no-color" | "esm-shadow";
    /** The pin's `MSH_*` bits for the primitive this material is drawn on. */
    meshFeatures: number;
    /** The material's `_computePbrMaterialFeatures` word, which `_lazyPbrCaps` reads. */
    materialFeatures: number;
    lightMode: 0 | 1 | 2;
    singleLightType: string;
    toneMapping: boolean;
    /** The arm's IBL environment key (`PinnedSceneArm.environment`). */
    environment?: boolean;
    /** The arm's area lighting key (`PinnedSceneArm.areaLighting`). */
    areaLighting?: number;
    /** Active shadow-filter signature (`shadowFilterSignature`) when the
     *  scene swaps receiver filters at runtime; absent for single-filter scenes. */
    shadowFilter?: number;
    /**
     * The pin's refusal of this renderable under a selected area light
     * (`areaSelectedRefusal`), which the runtime raises when one reaches it.
     */
    areaSelectedRefusal?: string;
    /** The geometry-output task this MRT variant draws in, absent for the
     *  colour passes. The selector table keys on it so a geometry draw never
     *  resolves a colour variant or the reverse. */
    geometryTask?: number;
    /** The arm's label, for provenance and to disambiguate file names. */
    armLabel: string;
    fragmentKey: string;
    /** What this variant's composition carries (`pinnedVariantArms`). */
    arms: PinnedMaterialArms;
    vertexWgsl: string;
    fragmentWgsl: string;
    materialUboSpec: unknown;
    /** Fields declared by the material's source plugins. */
    pluginUniformFields?: readonly string[];
    pluginTextureBindings?: readonly string[];
    meshBindingLayout?: PinnedPbrVariant["meshBindingLayout"];
}

/**
 * The pin's answer for an area arm's renderable an area light reaches:
 * `rectAreaPbrFeatures` adds RECT_AREA_PBR_SELECTED, which only gates the
 * area extension's layered-BRDF refusal, so the arm composes without it and
 * the key never carries it. Composing again with it returns that refusal,
 * or nothing once both stages prove byte-identical.
 */
async function areaSelectedRefusal(
    input: Parameters<typeof composePinnedPbrVariant>[0],
    options: PinnedComposeOptions,
    arm: PinnedSceneArm,
    unselected: { vertexWgsl: string; fragmentWgsl: string },
): Promise<{ areaSelectedRefusal?: string }> {
    if (arm.areaSelectedFeatures === undefined) return {};
    const refusal = rectAreaLayeredRefusal();
    try {
        const selected = await composePinnedPbrVariant(input, {
            ...options,
            sceneFeatures: arm.areaSelectedFeatures,
        });
        if (
            selected.vertexWgsl !== unselected.vertexWgsl ||
            selected.fragmentWgsl !== unselected.fragmentWgsl
        )
            throw new Error(
                "RECT_AREA_PBR_SELECTED changed a composed PBR stage, so the " +
                    "selected bit would have to key the variant.",
            );
        return {};
    } catch (error) {
        if (
            error instanceof Error &&
            (error.message === `#${refusal.code}` ||
                error.message.includes(refusal.message))
        )
            return { areaSelectedRefusal: refusal.message };
        throw error;
    }
}

/**
 * Composes the variants a scene's renderables can reach.
 *
 * The mesh half of the key comes from the asset — which attributes each
 * primitive carries, and whether its node is skinned — because that is what the
 * pin reads off the mesh. The scene half comes from `arms`: generation cannot
 * know at build time how many lights will end up affecting a given mesh, so
 * every arm the scene compiles support for is composed and the runtime selects
 * the one its own light walk produces, exactly as `rebuildSingle` does.
 */
export interface PinnedGeometryTaskRequest {
    /** The task's index in the manifest's `geometryOutputTasks` order, which
     *  is also the runtime's registration order for geometry tasks. */
    index: number;
    attachments: readonly string[];
    emitColor: boolean;
    /** The task reached `enableGeometryVelocity`. */
    velocity?: boolean;
}

export async function composeRenderableVariants(
    path: string,
    arms: readonly PinnedSceneArm[],
    materialIndexBase = 0,
    scene: {
        linearImageProcessing?: boolean;
        /** The clustered light field the scene added, if it added one. */
        clusteredLights?: { hasSpots: boolean };
        /** The `setPbrUnlit` this scene applied to the container's own
         *  materials, with the tint it passed. */
        sceneUnlit?: { tint?: readonly [number, number, number] };
        /** The `setPbrLightmap` a scene's own mesh walk applied, folded to
         *  the material indices its filter reaches. */
        sceneLightmap?: SceneLightmapSelection;
        /** The `KHR_materials_variants` this scene selected on the asset. */
        selectedVariant?: string;
        /** Compose a caster view keyed by the source material handle. */
        materialView?: "no-color" | "esm-shadow";
        /** Attribute sets a runtime-created mesh can carry this material on. */
        meshFeatureSets?: readonly number[];
        /** Shadow slots supplied to variants whose mesh feature set receives. */
        shadowLights?: readonly ShadowLightSlot[];
        /** Distinct receiver shadow-filter sets when a scene swaps filters at runtime. */
        shadowLightSets?: readonly (readonly ShadowLightSlot[])[];
        /** Whether a light may exclude individual meshes. */
        perMeshLightLists?: boolean;
        /** The states program writes give the document's materials. */
        materialStates?: PbrMaterialStates;
        /** Whether `enableMaterialPlugins` registered the plugin bridges. */
        pluginsRegistered?: boolean;
    } = {},
    geometryTasks: readonly PinnedGeometryTaskRequest[] = [],
): Promise<readonly PinnedRenderableVariant[]> {
    const document = glbView(path);
    if (!document || arms.length === 0) return [];
    if (!packagedGltfMeshPlan(document).materials.length) return [];
    // The first primitive drawn with each material. A material used on two
    // primitives with different attribute sets composes two variants; the
    // renderable table keys on `(material, meshFeatures)` so both are
    // reached. Grouped from the same walk that keys the runtime's handles.
    const featureSets = new Map<number, Set<number>>();
    for (const renderable of await gltfRenderables(
        document,
        scene.selectedVariant,
    )) {
        const set = featureSets.get(renderable.material) ?? new Set<number>();
        set.add(renderable.features);
        featureSets.set(renderable.material, set);
    }
    // Each material composes in every state the program's writes give it,
    // each into the row its state selects.
    const subjects: { subject: MaterialSubject; state: PbrMaterialState }[] =
        [];
    for (const subject of await materialSubjects(document, scene)) {
        for (const state of await pbrMaterialStatesOf(
            scene.materialStates,
            materialIndexBase + subject.index,
            subject.input,
        ))
            subjects.push({ subject, state });
    }
    const variants: PinnedRenderableVariant[] = [];
    const shadowSlotSets: readonly (readonly ShadowLightSlot[])[] =
        scene.shadowLightSets &&
        scene.shadowLightSets.some((set) => set.length > 0)
            ? scene.shadowLightSets
            : scene.shadowLights && scene.shadowLights.length > 0
              ? [scene.shadowLights]
              : [];
    const shadowFilterKeyed = shadowSlotSets.length > 1;
    const receiveBit =
        shadowSlotSets.length > 0 ? await pinnedReceiveShadowsBit() : 0;
    const bits = await pinnedArmBits();
    for (const { subject, state } of subjects) {
        // A material no primitive references still composes, at the attribute
        // set a primitive would have to have: scene code can assign it to a
        // mesh the asset does not, and a missing variant is a missing draw.
        for (const meshFeatures of scene.meshFeatureSets ??
            featureSets.get(subject.index) ?? [0]) {
            for (const arm of arms) {
                if (
                    arm.environment === false &&
                    materialRequiresIblArm(state.input)
                ) {
                    continue;
                }
                if (
                    receiveBit !== 0 &&
                    (meshFeatures & receiveBit) !== 0 &&
                    !pinnedReceiverReachesArm(
                        arm.lightMode,
                        scene.perMeshLightLists === true,
                    )
                ) {
                    continue;
                }
                const materialViewOptions =
                    scene.materialView === "no-color"
                        ? {
                              passFeatures2: (
                                  await importPinnedModule<{
                                      PBR2_NO_COLOR_OUTPUT: number;
                                  }>("material/pbr/pbr-flag-bits.js")
                              ).PBR2_NO_COLOR_OUTPUT,
                          }
                        : scene.materialView === "esm-shadow"
                          ? { esmShadowView: true as const }
                          : {};
                const receiving =
                    receiveBit !== 0 && (meshFeatures & receiveBit) !== 0;
                const activeSets: readonly (
                    readonly ShadowLightSlot[] | undefined
                )[] = receiving ? shadowSlotSets : [scene.shadowLights];
                for (const activeShadowLights of activeSets) {
                    const composeOptions: PinnedComposeOptions = {
                        ...arm.options,
                        ...materialViewOptions,
                        meshFeatures,
                        uv2Mask: subject.uv2Mask,
                        ...(activeShadowLights
                            ? { shadowLights: activeShadowLights }
                            : {}),
                    };
                    const variant = await composePinnedPbrVariant(
                        state.input,
                        composeOptions,
                    );
                    const shadowFilter = shadowFilterKeyed
                        ? receiving && activeShadowLights
                            ? shadowFilterSignature(activeShadowLights)
                            : 0
                        : undefined;
                    variants.push({
                        materialIndex: state.row,
                        materialName: subject.name,
                        ...(scene.materialView
                            ? { materialView: scene.materialView }
                            : {}),
                        meshFeatures,
                        materialFeatures: variant.features,
                        lightMode: arm.lightMode,
                        singleLightType: arm.singleLightType,
                        toneMapping: arm.toneMapping,
                        ...(arm.environment !== undefined
                            ? { environment: arm.environment }
                            : {}),
                        ...(arm.areaLighting !== undefined
                            ? { areaLighting: arm.areaLighting }
                            : {}),
                        ...(shadowFilter !== undefined ? { shadowFilter } : {}),
                        ...(await areaSelectedRefusal(
                            state.input,
                            composeOptions,
                            arm,
                            variant,
                        )),
                        armLabel:
                            shadowFilter !== undefined && shadowFilter !== 0
                                ? `${arm.label} shadow-${shadowFilter}`
                                : arm.label,
                        fragmentKey: variant.fragmentKey,
                        arms: pinnedVariantArms(
                            state.input,
                            subject.uv2Mask,
                            variant,
                            bits,
                        ),
                        vertexWgsl: variant.vertexWgsl,
                        fragmentWgsl: variant.fragmentWgsl,
                        materialUboSpec: plainUboSpec(variant.materialUboSpec),
                        ...pluginVariantFields(
                            state.plugins,
                            scene.pluginsRegistered,
                            variant,
                        ),
                    });
                }
                variants.push(
                    ...(await composeGeometryTaskVariants(
                        state,
                        subject.name,
                        meshFeatures,
                        subject.uv2Mask,
                        arm,
                        geometryTasks,
                        scene.pluginsRegistered,
                        bits,
                        shadowFilterKeyed,
                        receiving,
                        activeSets,
                    )),
                );
            }
        }
    }
    return variants;
}

/**
 * Fragments whose pinned composer declares `_dependencies: ["ibl"]`
 * (`refraction-rtt-fragment.ts`, `local-cubemap-fragment.ts`): they require
 * `PBR_HAS_ENV` and throw in `topoSort` under a non-IBL arm. In a multi-mode
 * program that composes both non-IBL and IBL arms, skip the non-IBL arm for
 * such materials.
 */
function materialRequiresIblArm(input: PinnedMaterialInput): boolean {
    const record = input as Record<string, unknown>;
    const subsurface = record._subsurface as
        { refraction?: unknown } | undefined;
    return (
        subsurface?.refraction !== undefined ||
        record._localCubemap !== undefined
    );
}

/**
 * The pin composes each geometry task's MRT arm from the same inputs as the
 * colour arm through `composePbrGeometryShader`; only the fragment's return
 * differs, one write per attachment. A material scene code made reaches a
 * geometry task as an asset's does, so both composers take these rows.
 */
async function composeGeometryTaskVariants(
    state: {
        row: number;
        input: PinnedMaterialInput;
        plugins?: readonly MaterialPluginManifest[];
    },
    materialName: string,
    meshFeatures: number,
    uv2Mask: number,
    arm: PinnedSceneArm,
    geometryTasks: readonly PinnedGeometryTaskRequest[],
    pluginsRegistered: boolean | undefined,
    bits: Awaited<ReturnType<typeof pinnedArmBits>>,
    shadowFilterKeyed = false,
    receiving = false,
    activeSets: readonly (readonly ShadowLightSlot[] | undefined)[] = [
        undefined,
    ],
): Promise<PinnedRenderableVariant[]> {
    const variants: PinnedRenderableVariant[] = [];
    for (const task of geometryTasks) {
        for (const activeShadowLights of activeSets) {
            const geometry = await composePinnedPbrVariant(state.input, {
                ...arm.options,
                meshFeatures,
                uv2Mask,
                ...(activeShadowLights
                    ? { shadowLights: activeShadowLights }
                    : {}),
                geometry: {
                    attachments: task.attachments,
                    emitColor: task.emitColor,
                    ...(task.velocity ? { velocity: true } : {}),
                },
            });
            const shadowFilter = shadowFilterKeyed
                ? receiving && activeShadowLights
                    ? shadowFilterSignature(activeShadowLights)
                    : 0
                : undefined;
            variants.push({
                materialIndex: state.row,
                materialName,
                meshFeatures,
                materialFeatures: geometry.features,
                lightMode: arm.lightMode,
                singleLightType: arm.singleLightType,
                toneMapping: arm.toneMapping,
                ...(arm.environment !== undefined
                    ? { environment: arm.environment }
                    : {}),
                ...(arm.areaLighting !== undefined
                    ? { areaLighting: arm.areaLighting }
                    : {}),
                ...(shadowFilter !== undefined ? { shadowFilter } : {}),
                geometryTask: task.index,
                armLabel:
                    shadowFilter !== undefined && shadowFilter !== 0
                        ? `${arm.label} shadow-${shadowFilter} geometry ${task.index}`
                        : `${arm.label} geometry ${task.index}`,
                fragmentKey: geometry.fragmentKey,
                arms: pinnedVariantArms(state.input, uv2Mask, geometry, bits),
                vertexWgsl: geometry.vertexWgsl,
                fragmentWgsl: geometry.fragmentWgsl,
                materialUboSpec: plainUboSpec(geometry.materialUboSpec),
                ...pluginVariantFields(
                    state.plugins,
                    pluginsRegistered,
                    geometry,
                ),
            });
        }
    }
    return variants;
}

/**
 * What a variant composed with plugins hands the native binder: each
 * plugin's uniform fields and texture pairs, and the mesh layout the bridge
 * composed. A scene that never registered the bridges composes plugin-free.
 */
function pluginVariantFields(
    plugins: readonly MaterialPluginManifest[] | undefined,
    registered: boolean | undefined,
    variant: PinnedPbrVariant,
): Pick<
    PinnedRenderableVariant,
    "pluginUniformFields" | "pluginTextureBindings" | "meshBindingLayout"
> {
    if (!plugins || !registered) return {};
    return {
        pluginUniformFields: plugins.flatMap(
            (plugin) => plugin.uniforms?.map((field) => field.name) ?? [],
        ),
        pluginTextureBindings: plugins.flatMap(
            (plugin) =>
                plugin.samplers?.flatMap((sampler) => [
                    sampler.texture,
                    sampler.sampler,
                ]) ?? [],
        ),
        meshBindingLayout: variant.meshBindingLayout,
    };
}

/**
 * Composes the variants for a scene's own `createPbrMaterial(...)` calls.
 *
 * The pin's `createPbrMaterial(props)` is `{...props}` — the props ARE the
 * material record its feature derivation and extension detects read — so the
 * composer input carries the recorded option values verbatim under the pin's
 * own names, textures as presence. Loader-only stamps such as `_hasUvTx` and
 * the per-loader option sets stay absent; `enableSpecularAA` is also a public
 * creation option, so the scene manifest carries it only when the call does.
 * That is why this does not share the glTF input builder, which enables the
 * flag unconditionally.
 */
/** The material construction count across the source's base and variant phases. */
export async function gltfMaterialCount(path: string): Promise<number> {
    const document = glbView(path);
    if (!document) return 0;
    const plan = await gltfVariantPlan(document);
    return plan.baseCount + plan.materials.length;
}

type PinnedLayerSetter<TProps> = (
    material: PinnedMaterialInput,
    props: TProps,
) => void;

/**
 * The pin's own opt-in setters. Each stamps a material's props under the
 * field name its extension's `detect` reads, so composition and the
 * compiler's intrinsics agree by construction instead of through a field
 * name restated here — the failure that leaves a composed fragment
 * missing an arm rather than failing. Resolved once and shared, since
 * every material in the sweep wants the same setter implementations.
 */
interface ScenePbrSetters {
    setPbrUnlit: (
        material: PinnedMaterialInput,
        tint?: readonly [number, number, number],
    ) => void;
    setPbrSkybox: (material: PinnedMaterialInput) => void;
    setPbrSheen: PinnedLayerSetter<Record<string, unknown>>;
    setPbrClearCoat: PinnedLayerSetter<Record<string, unknown>>;
    setPbrIridescence: PinnedLayerSetter<Record<string, unknown>>;
    /** The one setter taking a texture between the material and its options. */
    setPbrLightmap: (
        material: PinnedMaterialInput,
        texture: Record<string, unknown>,
        options: Record<string, unknown>,
    ) => void;
    setPbrAnisotropy: PinnedLayerSetter<Record<string, unknown>>;
    setPbrSubsurface: PinnedLayerSetter<Record<string, unknown>>;
    setPbrEmissive: PinnedLayerSetter<readonly number[]>;
    setPbrMetallicReflectance: PinnedLayerSetter<Record<string, unknown>>;
    /** The only one that takes the material alone: it stamps a boolean. */
    setPbrGammaAlbedo: (material: Record<string, unknown>) => void;
    setPbrSoftTransparentShadow: (material: Record<string, unknown>) => void;
    setPbrAlphaCutoff: PinnedLayerSetter<number>;
    setShadowOnly: PinnedLayerSetter<Record<string, unknown>>;
    enableMaterialUvTransform: (material: PinnedMaterialInput) => boolean;
}

let scenePbrSettersPromise: Promise<ScenePbrSetters> | undefined;

function scenePbrSetters(): Promise<ScenePbrSetters> {
    scenePbrSettersPromise ??= (async () => {
        const [
            unlit,
            skybox,
            sheen,
            clearCoat,
            iridescence,
            anisotropy,
            subsurface,
            emissive,
            reflectance,
            gammaAlbedo,
            softTransparentShadow,
            alphaCutoff,
            lightmap,
            shadowOnly,
            uvTransform,
        ] = await Promise.all([
            importPinnedModule<Pick<ScenePbrSetters, "setPbrUnlit">>(
                "material/pbr/set-unlit.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrSkybox">>(
                "material/pbr/set-skybox.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrSheen">>(
                "material/pbr/set-sheen.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrClearCoat">>(
                "material/pbr/set-clearcoat.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrIridescence">>(
                "material/pbr/set-iridescence.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrAnisotropy">>(
                "material/pbr/set-anisotropy.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrSubsurface">>(
                "material/pbr/set-subsurface.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrEmissive">>(
                "material/pbr/set-emissive.js",
            ),
            importPinnedModule<
                Pick<ScenePbrSetters, "setPbrMetallicReflectance">
            >("material/pbr/set-metallic-reflectance.js"),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrGammaAlbedo">>(
                "material/pbr/set-gamma-albedo.js",
            ),
            importPinnedModule<
                Pick<ScenePbrSetters, "setPbrSoftTransparentShadow">
            >("material/pbr/set-soft-transparent-shadow.js"),
            importPinnedModule<Pick<ScenePbrSetters, "setPbrAlphaCutoff">>(
                "material/pbr/set-alpha-cutoff.js",
            ),
            // The lightmap's setter shares its module with the opt-in
            // that registers the extension, which `pinned-pbr-variants`
            // already performs.
            importPinnedModule<Pick<ScenePbrSetters, "setPbrLightmap">>(
                "material/pbr/enable-pbr-lightmap.js",
            ),
            importPinnedModule<Pick<ScenePbrSetters, "setShadowOnly">>(
                "material/pbr/set-shadow-only.js",
            ),
            importPinnedModule<
                Pick<ScenePbrSetters, "enableMaterialUvTransform">
            >("material/enable-material-uv-transform.js"),
        ]);
        return {
            setPbrUnlit: unlit.setPbrUnlit,
            setPbrSkybox: skybox.setPbrSkybox,
            setPbrSheen: sheen.setPbrSheen,
            setPbrClearCoat: clearCoat.setPbrClearCoat,
            setPbrIridescence: iridescence.setPbrIridescence,
            setPbrAnisotropy: anisotropy.setPbrAnisotropy,
            setPbrSubsurface: subsurface.setPbrSubsurface,
            setPbrEmissive: emissive.setPbrEmissive,
            setPbrMetallicReflectance: reflectance.setPbrMetallicReflectance,
            setPbrGammaAlbedo: gammaAlbedo.setPbrGammaAlbedo,
            setPbrSoftTransparentShadow:
                softTransparentShadow.setPbrSoftTransparentShadow,
            setPbrAlphaCutoff: alphaCutoff.setPbrAlphaCutoff,
            setPbrLightmap: lightmap.setPbrLightmap,
            setShadowOnly: shadowOnly.setShadowOnly,
            enableMaterialUvTransform: uvTransform.enableMaterialUvTransform,
        };
    })();
    return scenePbrSettersPromise;
}

export async function composeScenePbrVariants(
    materials: readonly ScenePbrMaterialManifest[],
    arms: readonly PinnedSceneArm[],
    materialIndexBase = 0,
    meshFeatureSets?: readonly number[],
    scene: {
        linearImageProcessing?: boolean;
        clusteredLights?: { hasSpots: boolean };
        metallicReflectanceRegistered?: boolean;
        pluginsRegistered?: boolean;
        /**
         * The scene's shadow-casting lights in `scene.lights` order, which
         * the pin hands the composer once for the whole build.
         */
        shadowLights?: readonly ShadowLightSlot[];
        /** Distinct receiver shadow-filter sets when a scene swaps filters at runtime. */
        shadowLightSets?: readonly (readonly ShadowLightSlot[])[];
        /**
         * Whether any light in this scene names the meshes it applies to,
         * which only a `.babylon` asset's lights do. Without one, every
         * light affects every mesh, so no renderable's light count is zero
         * -- which is the port's own half of `pinnedReceiverReachesArm`.
         */
        perMeshLightLists?: boolean;
        /** The states program writes give the scene's materials. */
        materialStates?: PbrMaterialStates;
    } = {},
    geometryTasks: readonly PinnedGeometryTaskRequest[] = [],
): Promise<readonly PinnedRenderableVariant[]> {
    if (materials.length === 0 || arms.length === 0) return [];
    // Scene code can assign its material to any renderable the scene has --
    // Scene 21 stamps its sheen material across the asset's meshes -- so the
    // variants compose over every distinct attribute set in the scene, the
    // procedural builders' fixed set included.
    const featureSets =
        meshFeatureSets && meshFeatureSets.length > 0
            ? meshFeatureSets
            : [await proceduralRenderableFeatures()];
    const setters = await scenePbrSetters();
    // Extension registration is process-global in the pin. A setter on any
    // material makes a dormant creation-time F0 visible to detect on every
    // material, including one whose own setter options were empty.
    const reflectanceRegistered =
        scene.metallicReflectanceRegistered === true ||
        materials.some(
            (material) => material.metallicReflectance !== undefined,
        );
    // The bit comes from the one accessor that reads it off the pin, not
    // from the caller: a caller that passed the slots and forgot the bit
    // would compose a receiver's single-light arm AND splice the shadow
    // fragment into it, which is two deployed stages no draw can select.
    const shadowSlotSets: readonly (readonly ShadowLightSlot[])[] =
        scene.shadowLightSets &&
        scene.shadowLightSets.some((set) => set.length > 0)
            ? scene.shadowLightSets
            : scene.shadowLights && scene.shadowLights.length > 0
              ? [scene.shadowLights]
              : [];
    const shadowFilterKeyed = shadowSlotSets.length > 1;
    const receiveBit =
        shadowSlotSets.length > 0 ? await pinnedReceiveShadowsBit() : 0;
    const bits = await pinnedArmBits();
    const variants: PinnedRenderableVariant[] = [];
    // Scene 20 creates many material records with one composition shape.
    // The selector still needs one row per material, but the pinned composer
    // only needs to build an identical stage once. Plugin inputs carry live
    // callbacks and deliberately stay off this plain-structural cache.
    const compositionCache = new Map<string, PinnedPbrVariant>();
    for (const material of materials) {
        // `createPbrMaterial` is `{...props}`. Carry the resolved scene option
        // back under its own name so `_computePbrMaterialFeatures` applies the
        // pin's `(mat.occlusionStrength ?? 1) > 0` gate. The glTF input
        // builder's separate `_occlusionImage ? 1 : 0` rule does not reach
        // this scene-code path.
        const input: PinnedMaterialInput = {};
        stampClusteredLightState(input, scene.clusteredLights);
        if (material.localCubemapCandidates !== undefined) {
            await applyPinnedLocalCubemap(
                input,
                material.localCubemapCandidates,
            );
        }
        if (scene.linearImageProcessing) {
            input["_linearImageProcessing"] = true;
        }
        if (material.unlit) setters.setPbrUnlit(input);
        if (material.skyboxMode) setters.setPbrSkybox(input);
        // `material.plugins = [...]`, under the pin's own field name: the
        // PBR bridge's `detect` reads it off the material, so the plugin
        // index reaches `features2` through `_computePbrMaterialFeatures`
        // exactly as every other extension's bits do. The objects carry the
        // pin's `getCustomCode` shape rather than the folded record, because
        // `pluginSignature` and `buildPluginFragment` call it.
        if (material.plugins) {
            input["plugins"] = pinnedPlugins(material.plugins);
        }
        if (material.hasBaseColorTexture) input["baseColorTexture"] = {};
        if (material.baseColorFactor) {
            input.baseColorFactor = material.baseColorFactor;
        } else if (material.baseColorFactorRuntime) {
            // The pin derives this UBO field from array truthiness only.
            // Refuse if future composition starts inspecting runtime lanes.
            input.baseColorFactor = new Proxy<number[]>([], {
                get(_target, key) {
                    return refuseGeneration(
                        "material:pbr",
                        `PBR composition reads runtime baseColorFactor.${String(key)}.`,
                    );
                },
            });
        }
        if (material.hasOrmTexture) input["ormTexture"] = {};
        if (material.hasNormalTexture) input["normalTexture"] = {};
        if (material.hasOcclusionTexture) input["occlusionTexture"] = {};
        if (material.hasEmissiveTexture) input["emissiveTexture"] = {};
        if (material.hasUvTransform) setters.enableMaterialUvTransform(input);
        if (material.enableSpecularAA) input.enableSpecularAA = true;
        input.occlusionStrength = material.occlusionStrength ?? 1;
        if (reflectanceRegistered && material.metallicF0Factor !== undefined) {
            input["_metallicF0Factor"] = material.metallicF0Factor;
        }
        if (material.doubleSided) input.doubleSided = true;
        // The resolved alpha, whatever it is: `_computePbrMaterialFeatures`
        // owns the `mat.alpha < 1` blend test, so restating the threshold
        // here would be a second copy of the pin's predicate.
        input.alpha = material.alpha;
        if (material.alphaBlend) input.alphaBlend = true;
        // The layer options reach the composer through the pin's own
        // setters, exactly as the loader half runs them
        // (`pinned-material-input.ts` calls `pin.setPbrEmissive`): each
        // stamps its props under the field name its extension's `detect`
        // reads, so a field this port never names cannot be forgotten and
        // a renamed one fails instead of composing a fragment missing the
        // arm. `useF0Remap` stays absent from the coat's props: only the
        // glTF loader turns the pin's remap default off. Textures ride as
        // presence, which is all `detect` asks of them.
        if (material.metallicReflectance) {
            setters.setPbrMetallicReflectance(input, {
                ...(material.metallicReflectance.hasColor
                    ? {
                          // A map decides the fragment flags without consulting
                          // the colour. Preserve a computed runtime colour in
                          // native C++, and use neutral white only to replay the
                          // setter's property-presence shape for composition.
                          color: material.metallicReflectance.color ?? [
                              1, 1, 1,
                          ],
                      }
                    : {}),
                ...(material.metallicReflectance.hasMetallicTexture
                    ? { texture: {} }
                    : {}),
                ...(material.metallicReflectance.hasReflectanceTexture
                    ? { reflectanceTexture: {} }
                    : {}),
                ...(material.metallicReflectance.useOnlyMetallicFromTexture !==
                undefined
                    ? {
                          useOnlyMetallicFromTexture:
                              material.metallicReflectance
                                  .useOnlyMetallicFromTexture,
                      }
                    : {}),
            });
        }
        if (material.sheen) {
            setters.setPbrSheen(input, {
                isEnabled: material.sheen.isEnabled,
                ...(material.sheen.color !== undefined
                    ? { color: material.sheen.color }
                    : {}),
                ...(material.sheen.roughness !== undefined
                    ? { roughness: material.sheen.roughness }
                    : {}),
                ...(material.sheen.intensity !== undefined
                    ? { intensity: material.sheen.intensity }
                    : {}),
                ...(material.sheen.hasTexture ? { texture: {} } : {}),
                ...(material.sheen.albedoScaling
                    ? { albedoScaling: true }
                    : {}),
            });
        }
        if (material.subsurface) {
            setters.setPbrSubsurface(input, {
                translucency: {
                    intensity: material.subsurface.intensity,
                    color: material.subsurface.color,
                    diffusionDistance: material.subsurface.diffusionDistance,
                },
                thickness: {
                    ...(material.subsurface.hasThicknessTexture
                        ? { texture: {} }
                        : {}),
                    min: material.subsurface.minimumThickness,
                    max: material.subsurface.maximumThickness,
                },
            });
        }
        if (material.clearCoat) {
            setters.setPbrClearCoat(input, {
                isEnabled: material.clearCoat.isEnabled,
                ...(material.clearCoat.intensity !== undefined
                    ? { intensity: material.clearCoat.intensity }
                    : {}),
                ...(material.clearCoat.roughness !== undefined
                    ? { roughness: material.clearCoat.roughness }
                    : {}),
                ...(material.clearCoat.indexOfRefraction !== undefined
                    ? {
                          indexOfRefraction:
                              material.clearCoat.indexOfRefraction,
                      }
                    : {}),
            });
        }
        if (material.iridescence) {
            setters.setPbrIridescence(input, {
                isEnabled: material.iridescence.isEnabled,
                ...(material.iridescence.intensity !== undefined
                    ? { intensity: material.iridescence.intensity }
                    : {}),
                ...(material.iridescence.indexOfRefraction !== undefined
                    ? {
                          indexOfRefraction:
                              material.iridescence.indexOfRefraction,
                      }
                    : {}),
                ...(material.iridescence.minimumThickness !== undefined
                    ? {
                          minimumThickness:
                              material.iridescence.minimumThickness,
                      }
                    : {}),
                ...(material.iridescence.maximumThickness !== undefined
                    ? {
                          maximumThickness:
                              material.iridescence.maximumThickness,
                      }
                    : {}),
            });
        }
        stampSceneLightmap(setters, input, material.lightmap);
        if (material.anisotropy) {
            setters.setPbrAnisotropy(input, {
                isEnabled: material.anisotropy.isEnabled,
                // A computed intensity states no number, so the props reach
                // the pin without one and its writer's own default applies.
                ...(material.anisotropy.intensity !== undefined
                    ? { intensity: material.anisotropy.intensity }
                    : {}),
                direction: material.anisotropy.direction,
            });
        }
        if (material.hasEmissiveColor) {
            // `setPbrEmissive`'s stamp, not its channel values, is what the
            // pinned extension's detect() reads. Runtime-computed channels
            // therefore use an inert finite witness while composition runs;
            // the generated setter writes their real values to the record.
            setters.setPbrEmissive(input, material.emissiveColor ?? [0, 0, 0]);
        }
        // One boolean and a registration, so the setter is the whole port:
        // its ext's `detect` turns the stamp into PBR_HAS_GAMMA_ALBEDO and
        // the base template asks the ext for the decode block.
        if (material.gammaAlbedo) {
            setters.setPbrGammaAlbedo(input);
        }
        if (material.softTransparentShadow) {
            setters.setPbrSoftTransparentShadow(input);
        }
        if (material.alphaCutOff !== undefined)
            setters.setPbrAlphaCutoff(input, material.alphaCutOff);
        if (material.shadowOnly)
            setters.setShadowOnly(input, material.shadowOnly);
        const noColor = material.noColorView
            ? {
                  passFeatures2: (
                      await importPinnedModule<{
                          PBR2_NO_COLOR_OUTPUT: number;
                      }>("material/pbr/pbr-flag-bits.js")
                  ).PBR2_NO_COLOR_OUTPUT,
              }
            : material.esmShadowView
              ? // The ESM caster's view sets its own bit and clears the blend
                // one, so the composer runs the pinned factory rather than
                // taking a bit to OR.
                { esmShadowView: true as const }
              : {};
        // A material that names its own sets composes over those: a
        // caster's no-colour view is drawn on its caster and nowhere else.
        const materialFeatures = material.meshFeatureSets ?? featureSets;
        const drawFeatures =
            material.noColorView || material.esmShadowView
                ? new Set(
                      materialFeatures.map(
                          (features) => features & ~receiveBit,
                      ),
                  )
                : materialFeatures;
        // Each state the program's writes give the material composes into
        // the row it selects; a view draws its source's.
        const draws = (
            await pbrMaterialStatesOf(
                scene.materialStates,
                materialIndexBase +
                    (material.sourceMaterialsBefore ??
                        material.materialsBefore),
                input,
                material.plugins,
            )
        ).flatMap((state) =>
            [...drawFeatures].map((meshFeatures) => ({ state, meshFeatures })),
        );
        for (const { state, meshFeatures } of draws) {
            for (const arm of arms) {
                if (
                    arm.environment === false &&
                    materialRequiresIblArm(state.input)
                ) {
                    continue;
                }
                // A receiving mesh reaches fewer arms than the scene does, from
                // the port's one statement of the pin's own light-mode rule --
                // the same statement the generated lookup the runtime keys with
                // is enumerated from. Composing a pair no draw can select
                // deploys a compiled stage and its artifacts for nothing.
                if (
                    receiveBit !== 0 &&
                    (meshFeatures & receiveBit) !== 0 &&
                    !pinnedReceiverReachesArm(
                        arm.lightMode,
                        scene.perMeshLightLists === true,
                    )
                ) {
                    continue;
                }
                const receiving =
                    receiveBit !== 0 && (meshFeatures & receiveBit) !== 0;
                const activeSets: readonly (
                    readonly ShadowLightSlot[] | undefined
                )[] = receiving ? shadowSlotSets : [scene.shadowLights];
                for (const activeShadowLights of activeSets) {
                    const composeOptions: PinnedComposeOptions = {
                        ...arm.options,
                        ...noColor,
                        meshFeatures,
                        ...(activeShadowLights
                            ? { shadowLights: activeShadowLights }
                            : {}),
                    };
                    const cacheKey = state.plugins
                        ? undefined
                        : JSON.stringify([
                              material.baseColorFactorRuntime
                                  ? {
                                        ...state.input,
                                        baseColorFactor: "runtime-array",
                                    }
                                  : state.input,
                              composeOptions,
                              material.localCubemapCandidates,
                          ]);
                    let variant = cacheKey
                        ? compositionCache.get(cacheKey)
                        : undefined;
                    if (!variant) {
                        variant = await composePinnedPbrVariant(
                            state.input,
                            composeOptions,
                        );
                        if (cacheKey) compositionCache.set(cacheKey, variant);
                    }
                    const shadowFilter = shadowFilterKeyed
                        ? receiving && activeShadowLights
                            ? shadowFilterSignature(activeShadowLights)
                            : 0
                        : undefined;
                    variants.push({
                        materialIndex: state.row,
                        materialName: `scene-material-${
                            materialIndexBase + material.materialsBefore
                        }`,
                        ...(material.noColorView
                            ? { materialView: "no-color" as const }
                            : material.esmShadowView
                              ? { materialView: "esm-shadow" as const }
                              : {}),
                        meshFeatures,
                        materialFeatures: variant.features,
                        lightMode: arm.lightMode,
                        singleLightType: arm.singleLightType,
                        toneMapping: arm.toneMapping,
                        ...(arm.environment !== undefined
                            ? { environment: arm.environment }
                            : {}),
                        ...(arm.areaLighting !== undefined
                            ? { areaLighting: arm.areaLighting }
                            : {}),
                        ...(shadowFilter !== undefined ? { shadowFilter } : {}),
                        ...(await areaSelectedRefusal(
                            state.input,
                            composeOptions,
                            arm,
                            variant,
                        )),
                        armLabel:
                            shadowFilter !== undefined && shadowFilter !== 0
                                ? `${arm.label} shadow-${shadowFilter}`
                                : arm.label,
                        fragmentKey: variant.fragmentKey,
                        arms: pinnedVariantArms(
                            state.input,
                            composeOptions.uv2Mask ?? 0,
                            variant,
                            bits,
                        ),
                        vertexWgsl: variant.vertexWgsl,
                        fragmentWgsl: variant.fragmentWgsl,
                        materialUboSpec: plainUboSpec(variant.materialUboSpec),
                        ...pluginVariantFields(
                            state.plugins,
                            scene.pluginsRegistered,
                            variant,
                        ),
                    });
                }
                // A caster view draws only in its caster pass.
                if (material.noColorView || material.esmShadowView) continue;
                variants.push(
                    ...(await composeGeometryTaskVariants(
                        state,
                        `scene-material-${materialIndexBase + material.materialsBefore}`,
                        meshFeatures,
                        arm.options.uv2Mask ?? 0,
                        arm,
                        geometryTasks,
                        scene.pluginsRegistered,
                        bits,
                        shadowFilterKeyed,
                        receiving,
                        activeSets,
                    )),
                );
            }
        }
    }
    return variants;
}

/** Source-ordered renderables and names from the packaged mesh schedule. */
export async function gltfRenderables(
    document: GltfDocument,
    /** The `KHR_materials_variants` a scene selected, by name. */
    selectedVariantName?: string,
): Promise<
    ReadonlyArray<{ material: number; features: number; name: string }>
> {
    const record = document as unknown as Record<string, unknown>;
    const nodes = asRecords(record.nodes),
        meshes = asRecords(record.meshes);
    const primitives = meshes.map((mesh) => asRecords(mesh.primitives));
    const basePlan = packagedGltfMeshPlan(record);
    // A selected variant reassigns which material a mapped primitive draws
    // with, so the arms compose for the material the frame actually carries.
    selectedVariantIndex(record, selectedVariantName, "composition");
    const variantPlan = await gltfVariantPlan(record);
    const selectedMaterials =
        selectedVariantName === undefined
            ? undefined
            : variantPlan.selections[selectedVariantName];
    const renderables: {
        material: number;
        features: number;
        name: string;
    }[] = [];
    for (const entry of basePlan.meshes) {
        const node = nodes[entry.node]!;
        const primitive = primitives[asIndex(node.mesh)!]![entry.primitive]!;
        renderables.push({
            material: selectedMaterials
                ? selectedMaterials[renderables.length]!
                : entry.material,
            name: entry.name,
            features: await pinnedMeshFeaturesFromPrimitive(primitive, {
                skinned: entry.skin !== undefined,
                morphed: entry.morph !== undefined,
                instanced: entry.setup.instances !== undefined,
                geometry: {
                    attributes: basePlan.geometries[entry.geometry]!.attributes,
                    flatNormal: entry.flatNormal,
                },
            }),
        });
    }
    return renderables;
}

/**
 * The mesh attribute bits per renderable, in the runtime's handle order.
 */
export async function gltfRenderableFeatures(
    path: string,
): Promise<readonly number[]> {
    const document = glbView(path);
    if (!document) return [];
    return (await gltfRenderables(document)).map(
        (renderable) => renderable.features,
    );
}

/**
 * The mesh bits of the procedural builders' fixed attribute set: position,
 * normal and uv -- the same walk the glTF path runs, over that set.
 */
export function proceduralRenderableFeatures(): Promise<number> {
    return pinnedMeshFeaturesFromPrimitive({
        attributes: { POSITION: 0, NORMAL: 0, TEXCOORD_0: 0 },
    });
}
