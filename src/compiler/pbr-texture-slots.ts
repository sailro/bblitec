/** The `bbl::MaterialTextureSlot` a PBR texture prop fills. */
export type PbrTextureSlot =
    "base_color" | "orm" | "normal" | "occlusion" | "bent_normal";

/** The Standard normal-map slot `setStandardBumpTexture` fills, as refusals name it. */
export const STANDARD_BUMP_SLOT = "Standard bumpTexture";

/** The refusal of a render target's texture where `slot` binds only a texture of its own texels. */
export function renderTargetTextureRefusal(slot: string): string {
    return `${slot} binds a texture of its own texels; a render target's texture does not bind there.`;
}

/** The file texture a `bbl::SolidTexture` uploads as, to be held where a `bbl::StoredTexture` is. */
export function solidTextureFileCpp(solid: string): string {
    return `bbl::solid_texture_file(${solid})`;
}

/** The statement filling `slot` of `material` with a `StoredTexture`. */
export function setPbrTextureCpp(
    engine: string,
    material: string,
    slot: PbrTextureSlot,
    texture: string,
): string {
    return `bbl::set_pbr_texture(${engine}, ${material}, bbl::MaterialTextureSlot::${slot}, ${texture});`;
}
