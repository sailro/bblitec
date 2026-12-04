


/** A `Texture2D` record's GPU parts, by name, in the native constructor's order. */
export const TEXTURE2D_PARTS = [
    "texture",
    "view",
    "sampler",
    "width",
    "height",
] as const;

/** Whether a literal's fields are exactly a `Texture2D`'s GPU parts. */
export function texture2DParts(fields: ReadonlyMap<string, unknown>): boolean {
    return (
        [...fields.keys()].sort().join() === [...TEXTURE2D_PARTS].sort().join()
    );
}

/** A `Texture2D` of GPU parts (`TEXTURE2D_PARTS`), as the stored texture the pin's bindings sample. */
export function texture2DFromPartsCpp(
    engine: string,
    parts: readonly string[],
): string {
    return `bbl::StoredTexture{bbl::gpu_parts_texture(${engine}, ${parts.join(", ")})}`;
}

/** `texture.createView()`: the whole texture, a new view object. */
export function gpuTextureViewCpp(engine: string, texture: string): string {
    return `bbl::create_texture_view(${engine}, ${texture})`;
}



















