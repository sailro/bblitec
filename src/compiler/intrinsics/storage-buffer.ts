/**
 * A realm engine's GPU storage buffer (`createStorageBuffer` with options),
 * which the entry compiler and the IR share: its features, its options
 * (a label and flags), its spelling and refusals.
 */
export const COMPUTE_STORAGE_BUFFER = {
    features: ["material:shader-storage", "compute:storage-buffer"] as const,
    /** Its options: `label` a string, each other a flag. */
    optionNames: [
        "label",
        "writable",
        "vertex",
        "index",
        "indirect",
    ] as readonly string[],
    optionRefusal: (name: string) => `Unrepresented storage option: ${name}.`,
    realmRefusal: "GPU storage allocations require a realm-owned engine.",
    /** `source` a `bbl::StorageBufferSource`, `options` a `bbl::StorageBufferOptions`. */
    createCpp: (engine: string, source: string, options: string) =>
        `bbl::create_gpu_storage_buffer(${engine}, ${source}, ${options})`,
};
