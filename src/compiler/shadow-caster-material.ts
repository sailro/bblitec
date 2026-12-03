import type ts from "typescript";
import type { LoweringServices } from "./lowering-services.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import type { Value } from "./types.js";

type ShadowCasterMaterialContext = Pick<
    LoweringServices,
    "expectKind" | "expectSameEngine" | "requireEngine" | "sceneManifest"
>;

/** Share the material link and its shader composition reach across API and field writes. */
export function shadowCasterMaterialWrite(
    context: ShadowCasterMaterialContext,
    material: Value,
    caster: Value,
    at: ts.Node,
): string {
    context.expectKind(material, "material", at);
    context.expectKind(caster, "material", at);
    context.expectSameEngine(material, caster, at);
    recordShadowCasterMaterial(context.sceneManifest, material, caster);
    return shadowCasterMaterialCpp(
        context.requireEngine(material, at),
        material.cpp,
        caster.cpp,
    );
}

/**
 * The shader composition a material's shadow caster reaches: the pair of
 * variants, and the caster's draw where the material's variant is not one.
 * Both pipelines record it.
 */
export function recordShadowCasterMaterial(
    sceneManifest: Pick<
        SceneManifestRecorder,
        "recordShadowCasterShaderVariant" | "recordSceneShaderMaterialDraw"
    >,
    material: Value,
    caster: Value,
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

/** `setShadowCasterMaterial`'s native link. Both pipelines spell it. */
export function shadowCasterMaterialCpp(
    engine: string,
    material: string,
    caster: string,
): string {
    return `bbl::set_shadow_caster_material(${engine}, ${material}, ${caster})`;
}
