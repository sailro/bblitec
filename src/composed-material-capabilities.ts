// The material capability facts every consumer reads off the scene's
// composed variants.
//
// Babylon Lite composes one PBR fragment per material feature set and one
// Standard fragment per material word, and every capability define, texture
// slot and loader flag that depends on "does this scene draw X" is a fact
// about that composed set: which extension fragments the pin spliced (the
// variant's fragment key) and which group-1 resources the composed stages
// bind (their binding names).
import { variantBindings } from "./pinned-pbr-variant-cpp.js";

/** A composed stage pair, whichever family produced it. */
interface ComposedStages {
    /** The pin's own composition key -- the fragment ids joined by `|`. */
    fragmentKey?: string;
    vertexWgsl: string;
    fragmentWgsl: string;
}

interface ComposedMaterialCapabilities {
    /** Some PBR variant spliced the pin's clearcoat fragment. */
    clearcoat: boolean;
    /** Some PBR variant spliced the pin's sheen fragment. */
    sheen: boolean;
    /** Some PBR variant spliced the pin's iridescence fragment. */
    iridescence: boolean;
    /**
     * Some PBR variant binds the spec-gloss pair (`specGlossTexture`), which
     * replaces the metallic-roughness workflow; the pin's feature derivation
     * sets `PBR_HAS_SPEC_GLOSS` only for a material carrying the texture.
     */
    specularGlossiness: boolean;
    /**
     * Some PBR variant binds the dedicated uv2 occlusion pair
     * (`occlusionTexture`), which `createPbrTemplateExt` declares for
     * `_hasOcclusionUv2` alone.
     */
    occlusionUv2: boolean;
    /** A PBR variant binds `lmTexture` or a Standard variant binds `lT`. */
    lightmap: boolean;
    /** The Standard half of `lightmap` alone: some variant binds `lT`. */
    standardLightmap: boolean;
    /** Some PBR variant binds the IBL extension's bent-normal pair (`bentNormalTexture_`). */
    bentNormal: boolean;
    metallicReflectanceMap: boolean;
    reflectanceMap: boolean;
    /**
     * Some PBR variant binds the refraction fragment's transmission map
     * (`refractionMapTexture`); the slot follows the composed binding, not
     * the transmission renderer, which only the scene-colour grab needs.
     */
    transmissionMap: boolean;
    /**
     * Some PBR variant binds the thickness map (`thicknessTexture_`), which
     * the refraction fragment and the translucency fragment both declare.
     */
    thicknessMap: boolean;
    anisotropyMap: boolean;
    translucencyColorMap: boolean;
    translucencyIntensityMap: boolean;
    /**
     * A Standard variant binds the pin's bump pair
     * (`normal-map-fragment.ts` `bT`), which is the condition under which
     * the record's bump texture needs a mesh slot and the generated
     * `.babylon` loader fills it.
     */
    standardBump: boolean;
    /**
     * A Standard variant binds the pin's 2D reflection pair
     * (`std-reflection-fragment.ts` `rT`), which is the condition under
     * which the record's reflection_texture needs a mesh slot.
     */
    standardReflection: boolean;
    /** A variant of either family binds the parallax occlusion height pair. */
    parallaxOcclusion: boolean;
    /** A Standard variant binds the parallax extension's own block (`parallaxParams`). */
    standardParallaxParams: boolean;
    /** Every group-1 binding name the PBR variants declare. */
    pbrBindingNames: ReadonlySet<string>;
}

function bindingNames(variants: readonly ComposedStages[]): Set<string> {
    return new Set(
        variants.flatMap((variant) =>
            variantBindings(variant.vertexWgsl, variant.fragmentWgsl).map(
                (binding) => binding.name,
            ),
        ),
    );
}

/** The optional PBR maps each composed fragment binds by one name. */
export const PBR_MAP_BINDINGS = {
    transmissionMap: "refractionMapTexture",
    thicknessMap: "thicknessTexture_",
    anisotropyMap: "anisotropyTexture_",
    translucencyColorMap: "translucencyColorTexture_",
    translucencyIntensityMap: "translucencyIntensityTexture_",
} as const satisfies Partial<
    Record<keyof ComposedMaterialCapabilities, string>
>;

/** Whether the pin spliced the named fragment into some variant. */
function composesFragment(
    variants: readonly ComposedStages[],
    fragment: string,
): boolean {
    return variants.some(
        (variant) => variant.fragmentKey?.includes(fragment) === true,
    );
}

export function composedMaterialCapabilities(
    pbrVariants: readonly ComposedStages[],
    standardVariants: readonly ComposedStages[],
): ComposedMaterialCapabilities {
    const pbrBindingNames = bindingNames(pbrVariants);
    const standardBindingNames = bindingNames(standardVariants);
    const standardLightmap = standardBindingNames.has("lT");
    return {
        clearcoat: composesFragment(pbrVariants, "clearcoat"),
        sheen: composesFragment(pbrVariants, "sheen"),
        iridescence: composesFragment(pbrVariants, "iridescence"),
        specularGlossiness: pbrBindingNames.has("specGlossTexture"),
        occlusionUv2: pbrBindingNames.has("occlusionTexture"),
        lightmap: pbrBindingNames.has("lmTexture") || standardLightmap,
        standardLightmap,
        bentNormal: pbrBindingNames.has("bentNormalTexture_"),
        metallicReflectanceMap: pbrBindingNames.has("metallicReflectanceMap"),
        reflectanceMap: pbrBindingNames.has("reflectanceMap"),
        transmissionMap: pbrBindingNames.has(PBR_MAP_BINDINGS.transmissionMap),
        thicknessMap: pbrBindingNames.has(PBR_MAP_BINDINGS.thicknessMap),
        anisotropyMap: pbrBindingNames.has(PBR_MAP_BINDINGS.anisotropyMap),
        translucencyColorMap: pbrBindingNames.has(
            PBR_MAP_BINDINGS.translucencyColorMap,
        ),
        translucencyIntensityMap: pbrBindingNames.has(
            PBR_MAP_BINDINGS.translucencyIntensityMap,
        ),
        standardBump: standardBindingNames.has("bT"),
        standardReflection: standardBindingNames.has("rT"),
        parallaxOcclusion:
            pbrBindingNames.has("parallaxHeightTexture") ||
            standardBindingNames.has("parallaxHeightTexture"),
        standardParallaxParams: standardBindingNames.has("parallaxParams"),
        pbrBindingNames,
    };
}
