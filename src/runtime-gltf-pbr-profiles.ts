/**
 * The PBR rows composed for glTF materials a program loads at run time.
 *
 * Generation never sees those bytes, so a row exists for every combination
 * of facts that changes what the pinned composer builds. The remaining facts
 * a core glTF material varies in have a neutral value in the material UBO
 * (`baseColorFactor` one, identity UV transforms, the emissive colour's zero
 * without a texture and one with it, the double-sided flip a culled face
 * never takes), so every row composes them and the record's own values decide.
 */
import type { ScenePbrMaterialManifest } from "./compiler/types.js";
import type { CppDefinitions } from "./cpp-definitions.js";

export interface RuntimeGltfPbrProfile {
    readonly normalTexture: boolean;
    readonly occlusionTexture: boolean;
    readonly emissiveTexture: boolean;
    /** `PBR_HAS_ALPHA_BLEND`: BLEND, and MASK at a zero cutoff with alpha below one. */
    readonly alphaBlend: boolean;
    readonly alphaCutoff: boolean;
    /** The unlit fragment replaces the lit colour, whatever its other maps. */
    readonly unlit: boolean;
    readonly row: number;
}

/** Every profile a core glTF material can take, on rows from `firstRow`. */
export function runtimeGltfPbrProfiles(
    firstRow: number,
): RuntimeGltfPbrProfile[] {
    const either = [false, true] as const;
    const alphaModes = either.flatMap((alphaBlend) =>
        either.map((alphaCutoff) => ({ alphaBlend, alphaCutoff })),
    );
    const lit = either.flatMap((normalTexture) =>
        either.flatMap((occlusionTexture) =>
            either.map((emissiveTexture) => ({
                normalTexture,
                occlusionTexture,
                emissiveTexture,
                unlit: false,
            })),
        ),
    );
    const unlit = {
        normalTexture: false,
        occlusionTexture: false,
        emissiveTexture: false,
        unlit: true,
    };
    return [...lit, unlit]
        .flatMap((maps) => alphaModes.map((alpha) => ({ ...maps, ...alpha })))
        .map((profile, index) => ({ ...profile, row: firstRow + index }));
}

/** The composition input of one profile. */
export function runtimeGltfPbrMaterial(
    profile: RuntimeGltfPbrProfile,
    gltfAssetsBefore: number,
    meshFeatureSets: readonly number[],
): ScenePbrMaterialManifest {
    return {
        materialsBefore: profile.row,
        gltfAssetsBefore,
        meshFeatureSets,
        hasBaseColorTexture: true,
        hasOrmTexture: true,
        enableSpecularAA: true,
        baseColorFactorRuntime: true,
        hasUvTransform: true,
        hasEmissiveColor: true,
        doubleSided: true,
        occlusionStrength: profile.occlusionTexture ? 1 : 0,
        alpha: profile.alphaBlend ? 0.5 : 1,
        ...(profile.normalTexture ? { hasNormalTexture: true } : {}),
        ...(profile.occlusionTexture ? { hasOcclusionTexture: true } : {}),
        ...(profile.emissiveTexture ? { hasEmissiveTexture: true } : {}),
        ...(profile.alphaBlend ? { alphaBlend: true } : {}),
        ...(profile.alphaCutoff ? { alphaCutOff: 0.5 } : {}),
        ...(profile.unlit ? { unlit: true } : {}),
    };
}

/** The profile table and the row a runtime-loaded material's record takes. */
export function runtimeGltfPbrProfilesCpp(
    cpp: CppDefinitions,
    profiles: readonly RuntimeGltfPbrProfile[],
): string {
    return `/** Composed PBR rows for runtime-loaded glTF materials (\`loader:gltf-runtime\`). */
struct RuntimeGltfPbrProfile {
    bool normal_texture = false;
    bool occlusion_texture = false;
    bool emissive_texture = false;
    bool alpha_blend = false;
    bool alpha_cutoff = false;
    bool unlit = false;
    std::uint32_t row = 0;
};
${cpp.table(
    "RuntimeGltfPbrProfile",
    "pbr_runtime_gltf_profiles",
    profiles.length,
    profiles
        .map(
            (profile) =>
                `    {${[
                    profile.normalTexture,
                    profile.occlusionTexture,
                    profile.emissiveTexture,
                    profile.alphaBlend,
                    profile.alphaCutoff,
                    profile.unlit,
                ].join(", ")}, ${profile.row}u},`,
        )
        .join("\n"),
)}`;
}
