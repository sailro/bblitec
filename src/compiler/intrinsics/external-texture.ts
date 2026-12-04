const feature = "material:shader-external-texture";

/** The external-texture operations' native spellings and refusal, in either pipeline. */
export const EXTERNAL_TEXTURE = {
    feature,
    createCpp: (video: string): string =>
        `bbl::create_external_texture(${video})`,
    bindCpp: (
        engine: string,
        material: string,
        slot: number | string,
        texture: string,
    ): string =>
        `bbl::set_shader_external_texture(${engine}, ${material}, ${slot}u, ${texture})`,
    /** No texture: `null` unbinds the slot. */
    unbound: "nullptr",
    lateBinding:
        "setShaderExternalTexture binds before the engine starts: the native renderer uploads a material's textures with its first frame.",
} as const;
