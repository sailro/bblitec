import { recordAt } from "../record-access.js";

/**
 * The per-bone captures a prepared VAT payload carries, by the pin's name,
 * as the native bake record's fields.
 */
export const VAT_BONE_CAPTURE_FIELDS: Readonly<Record<string, string>> = {
    boneOrigins: "bone_origins",
    boneMatrices: "bone_matrices",
};

/**
 * A bake's own record fields a program reads, by the pin's name: its
 * rgba32float texture, with its texels, and its counts.
 */
export const VAT_BAKE_FIELDS: Readonly<
    Record<
        string,
        { readonly field: string; readonly value: "gpu-texture" | "number" }
    >
> = {
    texture: { field: "texture", value: "gpu-texture" },
    boneCount: { field: "bone_count", value: "number" },
    frameCount: { field: "frame_count", value: "number" },
};

/** A bake's native record field (`VAT_BAKE_FIELDS`, `VAT_BONE_CAPTURE_FIELDS`), a count as a double. */
export function vatBakeFieldCpp(
    engine: string,
    bake: string,
    field: string,
    value?: "gpu-texture" | "number",
): string {
    const location = `${recordAt(`${engine}.vat_bakes`, bake)}.${field}`;
    return value === "number" ? `static_cast<double>(${location})` : location;
}
