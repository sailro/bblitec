/** A compute storage texture's operations, which the entry compiler and the IR share. */
export const COMPUTE_STORAGE_TEXTURE = {
    feature: "compute:storage-texture" as const,
    mipmapsFeature: "compute:texture-mipmaps" as const,
    realmRefusal: "Compute textures require a realm-owned engine.",
    /** A `js::Promise` of the texture; `options` a `bbl::ComputeStorageTextureOptions` rvalue. */
    createCpp: (engine: string, options: string) =>
        `bbl::create_compute_storage_texture(${engine}, ${options})`,
    disposeCpp: (texture: string) =>
        `bbl::dispose_compute_storage_texture(${texture})`,
    /** `textures` a braced list or a vector of storage textures. */
    mipmapsTaskCpp: (label: string, textures: string) =>
        `bbl::create_compute_storage_texture_mipmaps_task(${label}, ${textures})`,
};
