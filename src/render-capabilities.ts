// The capability defines of `render_capabilities.hpp`, each stated once.
//
// A capability is a define the PALs and the generated headers test. Its value
// and the reasons it is on come from one list, read off what the scene reached
// and what the pin composed for it. `renderCapabilitiesHeader` writes the
// header from these units and `feature-activation.ts` writes one inventory
// row per unit, so neither states a condition of its own.
import type { ActivationPlan } from "./asset-feature-join.js";
import type { Feature } from "./compiler/types.js";
import {
    composedMaterialCapabilities,
    PBR_MAP_BINDINGS,
} from "./composed-material-capabilities.js";
import type { FeatureActivationConsumer } from "./feature-activation.js";
import {
    nodeGeometryVariants,
    nodeVariantsUseMorphStorage,
} from "./pinned-node-material-cpp.js";
import { reachedRectAreaLightings } from "./pinned-rect-area-lights.js";
import { nodeShadowInputs, shadowCapabilities } from "./shadow-capabilities.js";
import type { UpstreamEmitOptions } from "./upstream-lower.js";

type Reason = readonly [on: boolean, reason: string];

export interface RenderCapability {
    define: string;
    /** The macro's replacement text. */
    value: string;
    active: boolean;
    /** Why it is on, beside the reasons `plannedBy` holds. */
    reasons: readonly string[];
    /** The activation-plan entry that decided it, with the plan's reasons. */
    plannedBy?: keyof ActivationPlan;
    /** Why it stayed off. */
    inactive: string;
    /** The pinned module or predicate it mirrors. */
    provenance: string;
    /** What reads it beside `render_capabilities.hpp`. */
    readers: readonly FeatureActivationConsumer[];
    /** The header text above the define: comments and blank lines. */
    before: string;
}

function capability(unit: {
    define: string;
    before?: string;
    /** The replacement text of a define that is not a plain 0 or 1. */
    value?: string;
    /** The plan entry deciding the define and the option carrying it. */
    planned?: readonly [keyof ActivationPlan, boolean];
    reasons?: readonly Reason[];
    inactive: string;
    provenance: string;
    readers?: readonly FeatureActivationConsumer[];
}): RenderCapability {
    const reasons = (unit.reasons ?? [])
        .filter(([on]) => on)
        .map(([, reason]) => reason);
    const active = unit.planned?.[1] === true || reasons.length > 0;
    return {
        define: unit.define,
        value: unit.value ?? (active ? "1" : "0"),
        active,
        reasons,
        ...(unit.planned ? { plannedBy: unit.planned[0] } : {}),
        inactive: unit.inactive,
        provenance: unit.provenance,
        readers: unit.readers ?? [],
        before: unit.before ?? "",
    };
}

/** A composed material family and the define counting its variants. */
interface ComposedFamily {
    name: string;
    define: string;
    variants: readonly unknown[];
}

/** A define over the families' own: on where any of them composes a variant. */
function anyComposed(
    use: string,
    families: readonly ComposedFamily[],
): { value: string; reasons: readonly Reason[] } {
    const names = families
        .filter(({ variants }) => variants.length > 0)
        .map(({ name }) => name);
    return {
        value: `(${families.map(({ define }) => `${define} > 0`).join(" || ")})`,
        reasons: [
            [
                names.length > 0,
                `derived: a composed family (${names.join(", ")}) ${use}`,
            ],
        ],
    };
}

/** What a program's composed variants decide, for the header and the emitters. */
interface ComposedRenderInputs {
    readonly composed: ReturnType<typeof composedMaterialCapabilities>;
    readonly nodeGeometryViews: ReturnType<typeof nodeGeometryVariants>;
    readonly rectAreaLightings: ReturnType<typeof reachedRectAreaLightings>;
    readonly shadows: Parameters<typeof shadowCapabilities>[0] &
        ReturnType<typeof nodeShadowInputs>;
}

export function composedRenderInputs(
    features: readonly string[],
    options: UpstreamEmitOptions,
): ComposedRenderInputs {
    const pbrVariants = options.pinnedVariants ?? [];
    const standardVariants = options.pinnedStandardVariants ?? [];
    const nodeVariants = options.nodeVariants ?? [];
    return {
        composed: composedMaterialCapabilities(pbrVariants, standardVariants),
        nodeGeometryViews: nodeGeometryVariants(nodeVariants),
        rectAreaLightings: reachedRectAreaLightings(features),
        shadows: {
            features,
            standardVariants: standardVariants.length,
            pbrVariants: pbrVariants.length,
            ...nodeShadowInputs(nodeVariants),
        },
    };
}

/** The capabilities a program compiles with, in header order. */
export function renderCapabilities(
    features: readonly string[],
    options: UpstreamEmitOptions,
    inputs = composedRenderInputs(features, options),
): readonly RenderCapability[] {
    const has = (feature: Feature): boolean => features.includes(feature);
    const picking = options.pickingShaders;
    const pbrVariants = options.pinnedVariants ?? [];
    const standardVariants = options.pinnedStandardVariants ?? [];
    const nodeVariants = options.nodeVariants ?? [];
    const { composed, nodeGeometryViews, rectAreaLightings } = inputs;
    const shadows = shadowCapabilities(inputs.shadows);
    const materialFamilies: readonly ComposedFamily[] = [
        { name: "PBR", define: "BBLITE_PBR_VARIANTS", variants: pbrVariants },
        {
            name: "Standard",
            define: "BBLITE_STANDARD_VARIANTS",
            variants: standardVariants,
        },
    ];
    const splatShDegree = options.splatSh?.degree ?? 0;
    const splatShTextures = options.splatSh?.textureCount ?? 0;
    const composedArm = (fragment: string): string =>
        `a composed PBR variant carries the pin's ${fragment} fragment`;
    // An optional single-slot map follows its composed binding, not the
    // renderer that also reads it: the translucency fragment binds the
    // thickness map without the scene-colour grab.
    const pbrTextureMap = (
        define: string,
        map: keyof typeof PBR_MAP_BINDINGS,
        fragments: readonly string[],
    ): RenderCapability => {
        const binding = PBR_MAP_BINDINGS[map];
        return capability({
            define,
            reasons: [
                [composed[map], `a composed PBR variant binds ${binding}`],
            ],
            inactive: `no composed PBR variant binds ${binding}`,
            provenance: `${fragments
                .map(
                    (fragment) =>
                        `src/material/pbr/fragments/${fragment}-fragment.ts`,
                )
                .join(
                    ", ",
                )}; the pinned glTF extension mapper and feature detection select this texture arm`,
            readers: ["material_texture_slots.hpp", "variant table"],
        });
    };
    return [
        capability({
            define: "BBLITE_RENDERER_TRANSMISSION",
            planned: ["transmission", options.transmission],
            inactive:
                "no scene transmission and no composed refraction fragment",
            provenance:
                "src/frame-graph/transmission.ts#enableSceneTransmission, which " +
                "src/material/pbr/pbr-transmission-ext.ts" +
                "#registerPbrTransmission also reaches for a material " +
                "setPbrTransmission made transmissive (the glTF " +
                "KHR_materials_transmission handler calls the same setter); " +
                "the refraction fragment it registers is read off the " +
                "composed variants",
            readers: [
                "material_texture_slots.hpp",
                "renderer plan",
                "variant table",
            ],
        }),
        capability({
            define: "BBLITE_FLOATING_ORIGIN",
            before: `
// Large-world rendering. This port bakes a mesh's TRS into its vertices,
// which at far-from-origin coordinates quantizes them before anything can
// recover the remainder -- so a floating-origin scene keeps LOCAL vertices,
// as the pin always does, and reaches the vertex stage through an
// eye-relative world matrix instead. The offset is the active camera's
// world translation, subtracted in double before the single float store.
`,
            reasons: [
                [
                    has("renderer:floating-origin"),
                    "scene source created its engine with useFloatingOrigin",
                ],
            ],
            inactive: "not reached",
            provenance: "src/large-world/floating-origin.ts",
            readers: ["renderer plan"],
        }),
        capability({
            define: "BBLITE_GPU_DEFORMATION",
            before: `
`,
            planned: ["gpuDeformation", options.gpuDeformation],
            inactive:
                "no animated glTF assets, no scene-source morph targets and no " +
                "scene-authored skeleton",
            provenance:
                "native-architecture: upstream keys its skeleton module on " +
                "skins + JOINTS_0 (src/loader-gltf/gltf-feature-registry.ts) " +
                "and recomputes node worlds live; this port bakes static " +
                "node matrices, so ANY animated mesh needs the deformation " +
                "path's palette-as-world transport (docs/fidelity.md)",
        }),
        capability({
            define: "BBLITE_DEFORM_PICKING",
            before: `// The pin's projection is deployed only when a pick can reach a live pose.
`,
            reasons: [
                [
                    (picking?.deform?.length ?? 0) > 0,
                    "a GPU pick composes at least one live skeleton or morph projection",
                ],
            ],
            inactive:
                "no GPU pick reaches a transported skeleton or morph pose",
            provenance:
                "src/picking/deform-picking-projection.ts: the pin selects a regular " +
                "projection per candidate for both basic and detailed picking. " +
                "Skeleton arms require the composed palette transport; morph-only " +
                "arms declare the storage pair without a palette.",
            readers: ["variant table", "deployed shaders"],
        }),
        capability({
            define: "BBLITE_GPU_MORPH_STORAGE",
            planned: ["morphStorage", options.morphStorage],
            reasons: [
                [
                    nodeVariantsUseMorphStorage(nodeVariants),
                    "a compiled node graph reaches MorphTargetsBlock and binds the pin's zero-target fallback when its mesh carries no targets",
                ],
            ],
            inactive:
                "no morph targets from the assets, scene source, or node graphs",
            provenance:
                "src/loader-gltf/gltf-feature-registry.ts morph row: " +
                "anyPrimitive(targets.length > 0) -> gltf-feature-morph.js; " +
                "src/material/node/node-renderable.ts binds each compiled " +
                "MorphTargetsBlock to mesh morph buffers or getEmptyMorph; " +
                "the pin has one uncapped storage-buffer morph mechanism",
        }),
        capability({
            define: "BBLITE_DEFORM_PICKING_MORPH",
            before: `// Storage lifetime is compiled only when a deployed projection reads morphs.
`,
            reasons: [
                [
                    picking?.deform?.some((variant) => variant.morph) === true,
                    "a composed deformation projection reads morph storage",
                ],
            ],
            inactive: "no composed deformation projection reads morph storage",
            provenance:
                "src/picking/deform-picking-projection.ts: each projection declares " +
                "its own bone and morph bindings; picking_projection.hpp carries " +
                "that layout independently of the wider GPU_MORPH_STORAGE gate.",
            readers: ["variant table"],
        }),
        capability({
            define: "BBLITE_VAT_PICKING",
            before: `// A baked mesh picks through its VAT pose where a GPU pick reaches one.
`,
            reasons: [
                [
                    (picking?.vat?.length ?? 0) > 0,
                    "a GPU pick composes at least one VAT projection arm",
                ],
            ],
            inactive: "no GPU pick reaches a baked mesh",
            provenance:
                "src/picking/vat-picking-pipeline.ts: a VAT candidate takes the " +
                "advanced pipeline with the bake's projection; a thin one reads " +
                "its clip params from the instance storage or texture.",
            readers: ["variant table", "deployed shaders"],
        }),
        capability({
            define: "BBLITE_PICK_DISCARD",
            before: `// A pick reaching a \`discard\` rule draws through the rule's composed modules.
`,
            reasons: [
                [
                    (picking?.discard?.length ?? 0) > 0,
                    "a GPU pick reaches at least one discard rule",
                ],
            ],
            inactive: "no pickAsync names a discard rule",
            provenance:
                "src/picking/picking-pipeline.ts: getPickingPipelineSet keys a " +
                "rule's pipelines on its key and composes them from its WGSL " +
                "and storage layout; a mesh whose storage entry returns null " +
                "draws through the default pipeline.",
            readers: ["variant table", "deployed shaders"],
        }),
        capability({
            define: "BBLITE_GPU_INSTANCING",
            planned: ["gpuInstancing", options.gpuInstancing],
            inactive: "no instanced assets or thin instances",
            provenance:
                "src/loader-gltf/gltf-feature-registry.ts: " +
                "EXT_mesh_gpu_instancing -> gltf-feature-gpu-instancing.js; " +
                "scene half src/mesh/thin-instance.ts",
        }),
        capability({
            define: "BBLITE_GPU_INSTANCE_COLORS",
            reasons: [
                [
                    has("mesh:thin-instance-colors"),
                    "scene source reached mesh:thin-instance-colors " +
                        "(a per-instance RGBA stream widens the instance " +
                        "vertex layout)",
                ],
            ],
            inactive: "no thin-instance colour stream",
            provenance:
                "src/mesh/thin-instance.ts#setThinInstanceColors: the pin " +
                "appends its own per-instance colour lane to the instance " +
                "layout when a material reads it",
        }),
        capability({
            define: "BBLITE_VAT",
            before: `// Baked vertex animation. Reached at bakeVat, which is the pin's own
// dynamic-import trigger for the whole chunk: a scene that never bakes
// compiles neither the bake nor the per-mesh VAT texture behind it.
// The instanced half is separate because only a scene that ALSO thin-
// instances the baked mesh allocates the per-instance params texture.
`,
            reasons: [
                [
                    has("mesh:vat"),
                    "scene source reached mesh:vat (bakeVat is the pin's " +
                        "own dynamic-import trigger for the whole chunk)",
                ],
            ],
            inactive: "no scene baked a vertex animation texture",
            provenance:
                "src/vat/vat-baker.ts: upstream keeps the baker and the VAT " +
                "shader fragment behind bakeVat/attachVat, so a scene that " +
                "never bakes carries neither the bake nor the two per-mesh " +
                "GPU resources",
        }),
        capability({
            define: "BBLITE_VAT_INSTANCES",
            reasons: [
                [
                    has("mesh:vat-instances"),
                    "scene source reached mesh:vat-instances " +
                        "(VatHandle.setInstances allocates the per-instance " +
                        "params texture)",
                ],
            ],
            inactive: "no baked mesh carries per-instance params",
            provenance:
                "src/vat/vat-baker.ts#setInstances: the per-instance params " +
                "texture the instanced VAT vertex variant reads. The " +
                "variant itself is selected by MSH_HAS_THIN_INSTANCES, " +
                "which vat-fragment.ts tests -- this gate is the texture, " +
                "not the choice of shader",
        }),
        capability({
            define: "BBLITE_MATERIAL_CLEARCOAT",
            reasons: [[composed.clearcoat, composedArm("clearcoat")]],
            inactive:
                "no composed PBR variant carries the pin's clearcoat fragment",
            provenance:
                "src/material/pbr/fragments/clearcoat-fragment.ts, registered " +
                "through _registerPbrExt by src/loader-gltf/gltf-ext-clearcoat.ts " +
                "(registry row KHR_materials_clearcoat) and " +
                "src/material/pbr/set-clearcoat.ts alike; the define reads the " +
                "composed variants' own fragment keys",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_SHEEN",
            reasons: [[composed.sheen, composedArm("sheen")]],
            inactive:
                "no composed PBR variant carries the pin's sheen fragment",
            provenance:
                "src/material/pbr/fragments/sheen-fragment.ts, registered " +
                "through _registerPbrExt by src/loader-gltf/gltf-ext-sheen.ts " +
                "(registry row KHR_materials_sheen) and " +
                "src/material/pbr/set-sheen.ts alike; the define reads the " +
                "composed variants' own fragment keys",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_IRIDESCENCE",
            reasons: [[composed.iridescence, composedArm("iridescence")]],
            inactive:
                "no composed PBR variant carries the pin's iridescence fragment",
            provenance:
                "src/material/pbr/fragments/iridescence-fragment.ts, registered " +
                "through _registerPbrExt by " +
                "src/loader-gltf/gltf-ext-iridescence.ts (registry row " +
                "KHR_materials_iridescence) and " +
                "src/material/pbr/set-iridescence.ts alike; the define reads " +
                "the composed variants' own fragment keys",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_LIGHTMAP",
            before: `// The lightmap slot serves composed PBR lmTexture and Standard lT bindings.
`,
            reasons: [
                [
                    composed.pbrBindingNames.has("lmTexture"),
                    "a composed PBR variant binds lmTexture",
                ],
                [
                    composed.standardLightmap,
                    "a composed Standard variant binds lT",
                ],
            ],
            inactive: "no composed material binds a lightmap",
            provenance:
                "src/material/pbr/enable-pbr-lightmap.ts and src/material/standard/set-std-lightmap.ts register their lightmap fragments",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_BENT_NORMAL",
            reasons: [
                [
                    composed.bentNormal,
                    "a composed PBR variant binds bentNormalTexture_",
                ],
            ],
            inactive: "no composed PBR variant binds bentNormalTexture_",
            provenance:
                "src/material/pbr/fragments/bent-normal-fragment.ts: " +
                "enableBentNormals installs the IBL extension's bent-normal " +
                "hooks, whose detect selects the arm for a lit material " +
                "with bentNormalTexture and an occlusion texture",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        pbrTextureMap("BBLITE_MATERIAL_TRANSMISSION_MAP", "transmissionMap", [
            "refraction-rtt",
        ]),
        pbrTextureMap("BBLITE_MATERIAL_THICKNESS_MAP", "thicknessMap", [
            "refraction-rtt",
            "subsurface",
        ]),
        capability({
            define: "BBLITE_MATERIAL_METALLIC_REFLECTANCE_MAP",
            reasons: [
                [
                    composed.metallicReflectanceMap,
                    "a composed PBR variant binds metallicReflectanceMap",
                ],
            ],
            inactive: "no composed PBR variant binds metallicReflectanceMap",
            provenance:
                "src/material/pbr/set-metallic-reflectance.ts; fragments/" +
                "metallic-reflectance-fragment.ts binds the optional " +
                "metallicReflectanceMap pair",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_REFLECTANCE_MAP",
            reasons: [
                [
                    composed.reflectanceMap,
                    "a composed PBR variant binds reflectanceMap",
                ],
            ],
            inactive: "no composed PBR variant binds reflectanceMap",
            provenance:
                "src/material/pbr/set-metallic-reflectance.ts; fragments/" +
                "metallic-reflectance-fragment.ts binds the optional " +
                "reflectanceMap pair",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        pbrTextureMap("BBLITE_MATERIAL_ANISOTROPY_MAP", "anisotropyMap", [
            "anisotropy",
        ]),
        pbrTextureMap(
            "BBLITE_MATERIAL_TRANSLUCENCY_COLOR_MAP",
            "translucencyColorMap",
            ["subsurface"],
        ),
        pbrTextureMap(
            "BBLITE_MATERIAL_TRANSLUCENCY_INTENSITY_MAP",
            "translucencyIntensityMap",
            ["subsurface"],
        ),
        capability({
            define: "BBLITE_MATERIAL_SPEC_GLOSS",
            reasons: [
                [
                    composed.specularGlossiness,
                    "a composed PBR variant binds the spec-gloss pair " +
                        "(specGlossTexture)",
                ],
            ],
            inactive:
                "no composed PBR variant binds the spec-gloss pair (a declared " +
                "KHR_materials_pbrSpecularGlossiness without a " +
                "specularGlossinessTexture composes the metallic-roughness " +
                "path)",
            provenance:
                "src/loader-gltf/gltf-ext-spec-gloss.ts (registry row " +
                "KHR_materials_pbrSpecularGlossiness) stamps " +
                "specGlossTexture; src/material/pbr/pbr-flags.ts" +
                "#_computePbrMaterialFeatures sets PBR_HAS_SPEC_GLOSS from it, " +
                "src/material/pbr/pbr-compose.ts#_pbrLazyWgslNeeds supplies the spec-gloss " +
                "WGSL for that bit and pbr-template.ts binds the pair; the " +
                "workflow replacement has no scene half",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_OCCLUSION_UV2",
            reasons: [
                [
                    composed.occlusionUv2,
                    "a composed PBR variant binds the dedicated uv2 " +
                        "occlusion pair (occlusionTexture)",
                ],
            ],
            inactive:
                "no composed PBR variant binds the dedicated uv2 occlusion pair",
            provenance:
                "src/material/pbr/pbr-template-ext.ts: a dedicated occlusion " +
                "texture pair sampled at uv2 when the uv2 mask carries " +
                "_hasOcclusionUv2 (occlusionTexture.texCoord === 1, " +
                "stamped by src/loader-gltf/gltf-pbr-builder-ext.ts" +
                "#assemblePbrPropsExt)",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_MATERIAL_STANDARD_BUMP",
            reasons: [
                [
                    composed.standardBump,
                    "a composed Standard variant binds the pin's bump pair (bT/bS)",
                ],
            ],
            inactive: "no composed Standard variant binds a bump texture",
            provenance:
                "src/material/standard/fragments/normal-map-fragment.ts: the " +
                "pinned Standard material composes its normal-map fragment " +
                "for a material with a bumpTexture " +
                "(src/loader-babylon/load-babylon.ts TEX_SLOTS); " +
                "upstream-lower derives the define, the slot row and the " +
                "generated loader's bump slot from the composed set through " +
                "the same variantBindings walk",
            readers: ["material_texture_slots.hpp", "loader flag"],
        }),
        capability({
            define: "BBLITE_MATERIAL_STANDARD_REFLECTION",
            before: `
`,
            reasons: [
                [
                    composed.standardReflection,
                    "a composed Standard variant binds the pin's 2D reflection pair (rT/rS)",
                ],
            ],
            inactive: "no composed Standard variant binds a 2D reflection",
            provenance:
                "src/material/standard/fragments/std-reflection-fragment.ts: " +
                "the pinned Standard material composes its std-reflection " +
                "fragment for a non-cube reflectionTexture " +
                "(src/loader-babylon/load-babylon.ts TEX_SLOTS, skipIf " +
                "isCube); upstream-lower derives the define from the " +
                "composed set through the same variantBindings walk",
            readers: ["material_texture_slots.hpp"],
        }),
        capability({
            define: "BBLITE_MATERIAL_PARALLAX_OCCLUSION",
            before: `// The parallax occlusion height slot, and the Standard extension's own block.
`,
            reasons: [
                [
                    composed.parallaxOcclusion,
                    "a composed PBR or Standard variant samples the parallax height texture",
                ],
            ],
            inactive: "no composed variant composes parallax occlusion",
            provenance:
                "src/material/pbr/fragments/parallax-occlusion-fragment.ts" +
                "#pbrParallaxOcclusionExt and src/material/standard/fragments/" +
                "std-parallax-occlusion-fragment.ts stdParallaxOcclusionExt " +
                "compose the marching for a material whose " +
                "src/material/parallax/parallax-occlusion.ts props name a " +
                "height texture; upstream-lower derives the define and the " +
                "height slot row from the composed set",
            readers: ["material_texture_slots.hpp"],
        }),
        capability({
            define: "BBLITE_MATERIAL_STANDARD_PARALLAX",
            reasons: [
                [
                    composed.standardParallaxParams,
                    "a composed Standard variant binds the parallax parameter block",
                ],
            ],
            inactive: "no composed Standard variant binds parallax parameters",
            provenance:
                "src/material/standard/fragments/std-parallax-occlusion-" +
                "fragment.ts: stdParallaxOcclusionExt binds its own " +
                "parameter block (_bind) beside the Standard material's " +
                "uniforms",
            readers: ["standard_variants.hpp"],
        }),
        capability({
            define: "BBLITE_SHADOWS_ESM",
            before: `// The shadow family: the generator's own resources and the composed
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
`,
            reasons: [
                [
                    shadows.esm && shadows.standard,
                    "scene source reached shadow:esm and the scene composes Standard variants",
                ],
                [
                    shadows.esm && shadows.pbr,
                    "scene source reached shadow:esm and the scene composes PBR variants",
                ],
                [
                    shadows.esm && shadows.node,
                    "scene source reached shadow:esm and a composed node graph receives or casts",
                ],
            ],
            inactive: has("shadow:esm")
                ? "reached shadow:esm but composes no material family"
                : "not reached",
            provenance: "src/shadow/esm-directional-shadow-generator.ts",
        }),
        capability({
            define: "BBLITE_STANDARD_SHADOWS",
            reasons: [
                [
                    shadows.standard,
                    "scene source reached a shadow generator and the scene composes Standard variants",
                ],
            ],
            inactive: shadows.reached
                ? "reached a shadow generator but composes no Standard " +
                  "variant"
                : "not reached",
            provenance:
                "src/material/standard/fragments/std-shadow-fragment.ts",
        }),
        capability({
            define: "BBLITE_PBR_SHADOWS",
            before: `// The PBR family's own half of the receiver, gated the same way: both
// families wrap one pinned shadow core, so a scene reaching the filter
// compiles the receiver code for whichever families composed a variant.
`,
            reasons: [
                [
                    shadows.pbr,
                    "scene source reached a shadow generator and the scene composes PBR variants",
                ],
            ],
            inactive: shadows.reached
                ? "reached a shadow generator but composes no PBR variant"
                : "not reached",
            provenance: "src/material/pbr/fragments/pbr-shadow-fragment.ts",
        }),
        capability({
            define: "BBLITE_NODE_SHADOWS",
            before: `// The node family's half. Not a receiver bind path like the two above: a
// node receiver's three bindings per light continue the GRAPH's own group 1
// and its factor is mixed by the meshU.receivesShadow lane, so what this
// gates is the generator half below and the caster's second module.
`,
            reasons: [
                [
                    shadows.node,
                    "scene source reached a shadow generator and a composed node graph receives or casts",
                ],
            ],
            inactive: shadows.reached
                ? "reached a shadow generator but no node graph receives " +
                  "or casts"
                : "not reached",
            provenance: "src/material/node/node-shadow.ts",
        }),
        capability({
            define: "BBLITE_SHADOW_RECEIVERS",
            before: `// The GENERATOR half, which is family-free: the maps, the samplers, the
// receiver UBOs, the caster pass, the standard-Z depth state and their
// release path exist whenever a scene reaches a generator AND some family
// composes a receiver to sample it. Written as the UNION of the family
// defines rather than as a third expression over the same inputs, so the
// containment every #if nesting decision depends on is syntactic rather
// than three derivations happening to agree -- and a family added above
// joins by appearing here.
`,
            value: "    (BBLITE_STANDARD_SHADOWS || BBLITE_PBR_SHADOWS || BBLITE_NODE_SHADOWS)",
            reasons: [
                [
                    shadows.standard || shadows.pbr,
                    "scene source reached a shadow generator and the scene composes a receiver in some family",
                ],
                [
                    shadows.node,
                    "scene source reached a shadow generator and a composed node graph receives or casts",
                ],
            ],
            inactive: shadows.reached
                ? "reached a shadow generator but composes no receiver"
                : "not reached",
            provenance: "src/shader/fragments/shadow-fragment-core.ts",
        }),
        capability({
            define: "BBLITE_PINNED_BACKGROUNDS",
            before: `// The pin's background renderables, drawn from pinned_backgrounds.hpp's
// arm table: the ground, the DDS, .env and solid skyboxes and the image
// skybox a scene reached.
`,
            reasons: (options.pinnedBackgrounds ?? []).map(
                (arm) =>
                    [
                        true,
                        `the scene draws the pin's ${arm.name} background`,
                    ] as const,
            ),
            inactive: "not reached",
            provenance: "src/loader-env/load-env.ts",
        }),
        capability({
            define: "BBLITE_HAS_TAA",
            before: `// The pin's TAA task: a composed post-process composite whose jitter,
// history and scene-UBO blocks frame_graph_post_process.hpp carries.
`,
            reasons: [
                [
                    options.postProcessComposites.some(
                        (composite) => composite.taa !== undefined,
                    ),
                    "a composed post-process composite is the pin's TAA task",
                ],
            ],
            inactive: has("renderer:post-process")
                ? "reached post-process but no composite is the TAA task"
                : "not reached",
            provenance:
                "src/post-process/taa.ts#createTaaPostProcessTask: " +
                "the lowered post-process header carries the jitter, " +
                "history and scene-UBO blocks only for a scene composing " +
                "the TAA composite",
            readers: ["frame_graph_post_process.hpp"],
        }),
        capability({
            define: "BBLITE_SPLAT_SH",
            before: `
// A Gaussian cloud whose packaged container carried spherical harmonics.
// The pin's own fork is on the PARSE result (attachParsedSplat tests
// parsed.sh && parsed.shDegree > 0) and pulls in a second pipeline module
// entirely: the SH one binds N more rgba32uint payload textures the VERTEX
// stage textureLoads, and its UBO carries the eye position the view
// direction is built from. Degree zero is a cloud with none, which is
// every other splat scene -- and then not one byte of this compiles.
`,
            value: String(splatShDegree),
            reasons: [
                [
                    splatShDegree > 0,
                    `a packaged Gaussian cloud parsed to spherical-harmonic degree ${splatShDegree}`,
                ],
            ],
            inactive: "no packaged cloud carries harmonics",
            provenance:
                "src/loader-splat/load-splat.ts#attachParsedSplat (the " +
                "parsed.sh && parsed.shDegree fork) + " +
                "src/mesh/GaussianSplatting/gaussian-splatting-pipeline-sh.ts",
            readers: ["deployed shaders"],
        }),
        capability({
            define: "BBLITE_SPLAT_SH_TEXTURES",
            before: `// The payloads that degree's layout appends at binding 6, from the pin's
// own SH_TEXTURE_COUNT table rather than a ceiling division retyped here.
`,
            value: String(splatShTextures),
            reasons: [
                [
                    splatShTextures > 0,
                    `that degree's bind-group layout appends ${splatShTextures} rgba32uint payload(s) at binding 6`,
                ],
            ],
            inactive: "no packaged cloud carries harmonics",
            provenance:
                "src/mesh/GaussianSplatting/gaussian-splatting-pipeline-sh.ts " +
                "SH_TEXTURE_COUNT, indexed by the parsed degree",
            readers: ["deployed shaders"],
        }),
        capability({
            define: "BBLITE_PBR_VARIANTS",
            before: `
// Presence gates; runtime counts come from the external variant tables.
`,
            reasons: [
                [
                    pbrVariants.length > 0,
                    `${pbrVariants.length} variant(s) composed by the pin over the scene's materials, mesh feature sets, and scene arms`,
                ],
            ],
            inactive: "no glTF or scene-code PBR materials compose variants",
            provenance:
                "the pin's own composed PBR stages " +
                "(src/material/pbr/pbr-template.ts and its fragments), one " +
                "file per distinct variant, replacing the transcribed " +
                "per-scene fragment",
            readers: ["variant table"],
        }),
        capability({
            define: "BBLITE_LOCAL_CUBEMAP",
            reasons: [
                [
                    has("material:local-cubemap"),
                    "scene source reached material:local-cubemap",
                ],
            ],
            inactive: "no scene material enables local cubemap probes",
            provenance:
                "src/material/pbr/enable-pbr-local-cubemap.ts: enablePbrLocalCubemap installs the probe binding and packing state",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_RECT_AREA_LIGHTS",
            before: `// A scene can draw under area lighting: the per-scene area lane of every
// variant key, and the two LTC texture-sampler pairs its composed PBR and
// Standard variants bind from the decoded tables.
`,
            reasons: [
                [
                    rectAreaLightings !== undefined,
                    "scene source reached light:rect-area-lighting",
                ],
            ],
            inactive: "no scene enables rect-area lighting",
            provenance:
                "src/light/enable-rect-area-lights.ts installs the scene's area " +
                "lighting, whose rectAreaPbrExt and rectAreaStdExt fragments " +
                "bind the two LTC tables " +
                "(src/light/area-light-ltc.ts#bindAreaLightLtc); every " +
                "variant key carries the scene's area lighting",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_RECT_AREA_EMISSION",
            before: `// A scene can draw under the textured area lighting: the emission array,
// sampler and slot block, bound from the scene's emission snapshot.
`,
            reasons: [
                [
                    rectAreaLightings?.includes("textured") === true,
                    "scene source reached light:rect-area-lighting and light:rect-area-emission",
                ],
            ],
            inactive: "no area-lit scene can carry a processed emission image",
            provenance:
                "src/light/area-light-emission-setup.ts registers " +
                "rectAreaEmissionPbrExt and rectAreaEmissionStdExt, whose " +
                "fragments bind the scene's emission array, its sampler and " +
                "slot block (src/light/area-light-emission.ts#bindAreaLightEmission)",
            readers: ["material_texture_slots.hpp", "variant table"],
        }),
        capability({
            define: "BBLITE_STANDARD_VARIANTS",
            before: `
// The Standard family's composed variants, the same way. Zero until the
// scene composes them, which also skips standard_variants.hpp.
`,
            reasons: [
                [
                    standardVariants.length > 0,
                    `${standardVariants.length} Standard variant(s) composed by the pin over the scene's .babylon and scene-code Standard materials`,
                ],
            ],
            inactive: "no Standard materials compose variants",
            provenance:
                "the pin's own composed Standard stages " +
                "(src/material/standard/standard-template.ts and its " +
                "fragments), emitted as standard_variants.hpp beside the " +
                "composed stages",
            readers: ["variant table"],
        }),
        capability({
            define: "BBLITE_STANDARD_PLUGIN_TEXTURES",
            reasons: [
                [
                    options.standardPluginBindings?.some(
                        (list) => list.length > 0,
                    ) === true,
                    "composed Standard plugins declare texture bindings",
                ],
            ],
            inactive: "no Standard plugin texture bindings",
            provenance:
                "src/material/plugin/std-plugin-bridge.ts: composed plugin bindings",
            readers: ["standard_variants.hpp"],
        }),
        capability({
            define: "BBLITE_STANDARD_SKELETON",
            before: `// The Standard skeleton hook standard_variants.hpp carries, and the colour
// alpha feature word renderer_plan.hpp carries: each is emitted exactly when
// its define is 1.
`,
            reasons: [
                [
                    has("material:standard-skeleton") &&
                        standardVariants.length > 0,
                    "scene source reached enableStandardSkeleton and the scene composes Standard variants",
                ],
            ],
            inactive: has("material:standard-skeleton")
                ? "reached enableStandardSkeleton but composes no Standard variant"
                : "not reached",
            provenance:
                "src/material/standard/fragments/std-skeleton-fragment.ts" +
                "#stdSkeletonExt, registered by " +
                "src/material/standard/enable-standard-mesh-features.ts" +
                "#enableStandardSkeleton",
            readers: ["standard_variants.hpp"],
        }),
        capability({
            define: "BBLITE_STANDARD_VERTEX_ALPHA",
            reasons: [
                [
                    has("mesh:vertex-alpha") && has("renderer:scene"),
                    "scene source reached mesh:vertex-alpha in a rendered scene",
                ],
            ],
            inactive: "not reached",
            provenance:
                "src/material/standard/standard-renderable.ts" +
                "#buildStandardMeshRenderables colour alpha: hasVertexAlpha " +
                "adds VERTEX_ALPHA | MATERIAL_ALPHA_BLEND to the feature " +
                "word",
            readers: ["renderer_plan.hpp"],
        }),
        capability({
            define: "BBLITE_NODE_VARIANTS",
            before: `
// The node graphs the pin's own emitter compiled for this scene. Zero
// until one is parsed, which also skips node_variants.hpp.
`,
            reasons: [
                [
                    nodeVariants.length > 0,
                    `${nodeVariants.length} node graph(s) compiled by the pin's own node-material emitter for this scene`,
                ],
            ],
            inactive: "no node materials compile graphs",
            provenance:
                "the pin's own node-material emitter " +
                "(src/material/node/node-material.ts" +
                "#parseNodeMaterialFromSnippet), one module per graph, " +
                "emitted as node_variants.hpp beside the two stages each " +
                "deploys",
            readers: ["variant table"],
        }),
        capability({
            define: "BBLITE_NODE_GEOMETRY_VARIANTS",
            before: `
// The geometry-output views those graphs composed, one per (graph, task).
// A third module of the same graph, emitted from its own
// GeometryTextureOutputBlock terminal, so its vertex inputs, texture pairs
// and uniform block are the geometry emit's own. Zero until a node graph
// meets a geometry-renderer task, which also skips the whole
// node_geometry_variants table inside node_variants.hpp -- so both PALs
// gate their MRT arm on this rather than on the graph count.
`,
            reasons: [
                [
                    nodeGeometryViews.length > 0,
                    `${nodeGeometryViews.length} geometry view(s) composed from ${nodeVariants.length} node graph(s) over ${options.geometryOutputTasks.length} geometry-renderer task(s)`,
                ],
            ],
            inactive:
                nodeVariants.length > 0
                    ? "node graphs compose, but the scene registers no geometry-renderer task"
                    : "no node materials compile graphs",
            provenance:
                "the pin's own node geometry view " +
                "(src/material/node/node-geometry-view.ts" +
                "#createNodeGeometryMaterialView, and " +
                "node-geometry-renderable.ts ensureGeometryResources / " +
                "ensureGeometryCompile), one module per (graph, task), " +
                "emitted into node_variants.hpp beside the colour view",
            readers: ["variant table", "renderer plan"],
        }),
        capability({
            define: "BBLITE_PINNED_MATERIALS",
            before: `
// Whether any draw goes through Babylon Lite's own group scheme: group 0
// the per-pass scene and lights blocks, group 1 the per-draw ones. The
// three composed families share that frame state, so the code building it
// is reached by their disjunction rather than by any one of them.
`,
            ...anyComposed("draws through the pin's own group scheme", [
                ...materialFamilies,
                {
                    name: "node",
                    define: "BBLITE_NODE_VARIANTS",
                    variants: nodeVariants,
                },
            ]),
            inactive: "no composed family reaches the pinned group scheme",
            provenance:
                "native-architecture: the derived define " +
                "`BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 " +
                "|| BBLITE_NODE_VARIANTS > 0` gates the shared per-pass " +
                "scene/lights frame state the three composed families bind",
        }),
        capability({
            define: "BBLITE_PINNED_MATERIAL_VARIANTS",
            before: `
// The two material families alone: the thin-instance arm and the geometry
// contract. A node graph binds the frame state above and resolves its
// textures through the same scene-owned pairs, but reaches none of this, so
// the two are separate questions and a reader can tell which one an #if is
// asking.
`,
            ...anyComposed(
                "reaches the thin-instance arm and the geometry contract",
                materialFamilies,
            ),
            inactive: "no material family composes variants",
            provenance:
                "native-architecture: the derived define " +
                "`BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0` " +
                "gates the two material families' thin-instance arm and " +
                "geometry contract, which a node graph does not reach",
        }),
        capability({
            define: "BBLITE_GEOMETRY_TASK_FAMILIES",
            before: `
// Which families draw into a geometry-output task. All three compose an MRT
// arm, but each does so only where its own variants exist, so the geometry
// pass's shared frame state -- the task's view-projection and the gpUniforms
// block built from it -- is reached by their disjunction.
`,
            ...anyComposed("can draw into a geometry-output task", [
                ...materialFamilies,
                {
                    name: "node",
                    define: "BBLITE_NODE_GEOMETRY_VARIANTS",
                    variants: nodeGeometryViews,
                },
            ]),
            inactive: "no family composes a geometry-output arm",
            provenance:
                "native-architecture: the derived define " +
                "`BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 " +
                "|| BBLITE_NODE_GEOMETRY_VARIANTS > 0` gates a geometry " +
                "task's own frame state -- its view-projection and the " +
                "gpUniforms block built from it -- which belongs to the " +
                "task rather than to any one family",
        }),
    ];
}

export function renderCapabilitiesHeader(
    capabilities: readonly RenderCapability[],
): string {
    return `#pragma once\n\n${capabilities
        .map(
            ({ before, define, value }) =>
                `${before}#define ${define} ${value}\n`,
        )
        .join("")}`;
}
