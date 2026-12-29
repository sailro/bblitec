/**
 * The MaterialRecord fields the pin's `StandardMaterialProps` reads map onto,
 * for every lowered derivation that reads them.
 */

/**
 * The render-texture half of the emissive slot.
 *
 * Two derivations read it — the slot's presence, and the depth arm the pin
 * selects from `_sampleType` — so the record field is spelled once.
 */
export const emissiveRenderTextureSource =
    "material.has_emissive_render_texture";

/**
 * What one property reads: a number, a truth test or a texture's presence,
 * the texture with the record member keeping it where that member carries a
 * UV transform.
 */
export type StandardRecordSource =
    | { readonly kind: "scalar" | "bool"; readonly cpp: string }
    | {
          readonly kind: "texture";
          readonly cpp: string;
          readonly slot?: string;
      };

const scalar = (cpp: string): StandardRecordSource => ({ kind: "scalar", cpp });
const bool = (cpp: string): StandardRecordSource => ({ kind: "bool", cpp });
/** An image slot of the record, present as `cpp` tells. */
const slot = (
    member: string,
    cpp = `${member}.has_image()`,
): StandardRecordSource => ({ kind: "texture", cpp, slot: member });

/**
 * How the pin's `StandardMaterialProps` reads map onto our MaterialRecord.
 *
 * The generation-side composition input builder states the same
 * correspondences, so the two derivations stay bit-identical.
 */
export const standardFeatureRecordSources: Readonly<
    Record<string, StandardRecordSource>
> = {
    // babylon-loader-cpp.ts fills base_color_texture from diffuseTexture,
    // and a scene-code `material.diffuseTexture = <render target>` write
    // fills the render-texture pair instead: an image and an attachment
    // both light HAS_DIFFUSE_TEXTURE.
    diffuseTexture: slot(
        "material.base_color_texture",
        "material.base_color_texture.has_image() || " +
            "material.has_diffuse_render_texture",
    ),
    diffuseCoordIndex: scalar("material.diffuse_coord_index"),
    // `enableMaterialUvTransform(material)` marks a hand-built material for
    // per-texture transforms; the flag is what `stdUvTransformExt`'s
    // `_meshFeatures` reads, and the only thing that sets it.
    _hasUvTx: bool("material.has_uv_transform"),
    // `setStandardEmissiveTexture` is the only native source of a Standard
    // emissive texture (the .babylon loader loads none), and it takes both
    // of the pin's `Texture2D` sources: a depth render target, and a loaded
    // image. The presence bit is either; the depth arm is the render target
    // alone, which is the only one carrying `_sampleType`, so both sites
    // compose from the one spelling below rather than repeating it.
    _emissiveTexture: slot(
        "material.emissive_texture",
        `${emissiveRenderTextureSource} || ` +
            "material.emissive_texture.has_image()",
    ),
    _bumpTexture: slot("material.bump_texture"),
    _specularTexture: slot("material.specular_texture"),
    specularCoordIndex: scalar("material.specular_coord_index"),
    _ambientTexture: slot("material.ambient_texture"),
    ambientCoordIndex: scalar("material.ambient_coord_index"),
    _lightmapTexture: slot("material.lightmap_texture"),
    lightmapCoordIndex: scalar("material.lightmap_coord_index"),
    useLightmapAsShadowmap: bool("material.lightmap_shadowmap"),
    _opacityTexture: slot("material.opacity_texture"),
    // babylon-loader-cpp.ts reads opacityTexture.getAlphaFromRGB into the
    // record, mirroring the pin's own loader write (load-babylon.ts
    // TEX_SLOTS opacity extra: `if (t.getAlphaFromRGB) m.opacityFromRGB`).
    opacityFromRGB: bool("material.opacity_from_rgb"),
    // babylon-loader-cpp.ts fills reflection_texture from the non-cube arm
    // of reflectionTexture (the pinned slot skips cube entries), the same
    // split the pin's loader makes (TEX_SLOTS `skipIf: isCube` vs the
    // separate cube branch).
    _reflectionTexture: {
        kind: "texture",
        cpp: "material.reflection_texture.has_image()",
    },
    _reflectionCubeTexture: {
        kind: "texture",
        cpp: "material.reflection_cube != invalid_handle",
    },
    backFaceCulling: bool("!material.double_sided"),
    disableLighting: bool("material.disable_lighting"),
    // Material-wide alpha is distinct from PBR's base-colour-factor alpha.
    alpha: scalar("material.alpha"),
};
