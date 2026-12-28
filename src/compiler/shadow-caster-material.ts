import type { SceneManifestRecorder } from "./scene-manifest.js";
import type { ObjectFacts } from "./types.js";

/**
 * The shader composition a material's shadow caster reaches: the pair of
 * variants, and the caster's draw where the material's variant is not one.
 */
export function recordShadowCasterMaterial(
    sceneManifest: Pick<
        SceneManifestRecorder,
        "recordShadowCasterShaderVariant" | "recordSceneShaderMaterialDraw"
    >,
    material: ObjectFacts,
    caster: ObjectFacts,
): void {
    sceneManifest.recordShadowCasterShaderVariant(
        material.sceneShaderVariant ?? material.shaderVariant,
        caster.sceneShaderVariant ?? caster.shaderVariant,
    );
    if (
        (material.sceneShaderVariant ?? material.shaderVariant) === undefined ||
        material.possibleSceneShaderVariants?.length
    )
        sceneManifest.recordSceneShaderMaterialDraw(undefined, caster);
}

/** `setShadowCasterMaterial`'s native link. */
export function shadowCasterMaterialCpp(
    engine: string,
    material: string,
    caster: string,
): string {
    return `bbl::set_shadow_caster_material(${engine}, ${material}, ${caster})`;
}
