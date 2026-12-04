import type { LoweringServices } from "../lowering-services.js";
// Material option lowering: PBR, grid, clearcoat, and sheen options.
//
// Each function turns a material factory's options argument into the
// positional C++ arguments the PAL constructor takes, resolving the
// pinned defaults at compile time. The PBR lowering also records the
// resolved record in the scene-material manifest, because the pinned
// composer's `createPbrMaterial` is `{...props}` and the feature
// derivation reads exactly these values back. The intrinsic lowerer
// in material.ts calls these through its context.
// Material option lowering: PBR, grid, clearcoat, and sheen options.
//
// Each function turns a material factory's options argument into the
// positional C++ arguments the PAL constructor takes, resolving the
// pinned defaults at compile time. The PBR lowering also records the
// resolved record in the scene-material manifest, because the pinned
// composer's `createPbrMaterial` is `{...props}` and the feature
// derivation reads exactly these values back. The intrinsic lowerer
// in material.ts calls these through its context.
import ts from "typescript";
import { knownCondition } from "../values/model.js";
import { recordAt } from "../record-access.js";
import { setPbrTextureCpp, type PbrTextureSlot } from "../pbr-texture-slots.js";
import type { Value } from "../types.js";
import {
    type DiscardOptionContext,
    type ObjectValidationContext,
    type PositiveIntegerContext,
} from "../option-helpers.js";
// The pin's own `?? d` fallbacks, stated once: the UBO-writer lowerer
// asserts each discarded pinned default against this table, and the
// defaults below read the same entries, so the record seed IS the number
// the assert pins.
import {
    pinnedDefaultColor3Cpp,
    pinnedDefaultFloatCpp,
    pinnedDefaultNumber,
} from "../../lowering/pinned-material-defaults.js";
import { floatLiteral } from "../../cpp-literals.js";

interface MaterialOptionContext
    extends
        ObjectValidationContext,
        PositiveIntegerContext,
        DiscardOptionContext,
        Pick<
            LoweringServices,
            | "sceneManifest"
            | "checker"
            | "compileValue"
            | "compileForDataSink"
            | "expectKind"
            | "expectObjectLiteral"
            | "objectProperty"
            | "compileNumber"
            | "compileBoolean"
            | "probeEmission"
            | "compileColor3"
            | "compileColor4"
            | "compileVec3"
            | "allocateTemporaryCppName"
            | "emit"
            | "program"
        > {}

/**
 * `createPbrMaterial`'s resolved options: the two texture values, the
 * nineteen native scalar/flag literals in constructor order, the resolved
 * scene-code occlusion strength and internal metallic F0 factor, and the
 * appended `scenePbrMaterials` index that is this material's compile-time
 * identity.
 */
/**
 * What a reached `createPbrMaterial` settled.
 *
 * Named rather than positional: every field but the two textures and the
 * manifest row is a C++ expression string, so a tuple lets an entry inserted
 * at the wrong index compile and emit the wrong option. The argument list is
 * written out once, at the call site, from these names.
 */
interface CompiledPbrMaterialOptions {
    plugins: ts.Expression | undefined;
    baseColor: Value;
    baseColorFactor: string;
    hasBaseColorTexture: boolean;
    sourceBaseColorFactor: string;
    orm: Value;
    /** The authored `normalTexture`; absent composes no normal-map arm. */
    normalTexture?: Value;
    /** The normal texture's UBO scale, with a normal texture. */
    normalTextureScale?: string;
    metallicFactor: string;
    roughnessFactor: string;
    directIntensity: string;
    environmentIntensity: string;
    /** The props' own `environmentIntensity` as a number, when they name one. */
    environmentIntensityProperty?: string;
    alpha: string;
    alphaBlend: string;
    reflectance: string;
    unlit: string;
    doubleSided: string;
    /** The option as written, when the props name it. */
    doubleSidedProperty?: string;
    enableSpecularAA: string;
    skyboxMode: string;
    transmission: string;
    indexOfRefraction: string;
    thickness: string;
    useThicknessAsDepth: string;
    hasVolume: string;
    attenuationColor: string;
    attenuationDistance: string;
    occlusionStrength: string;
    metallicF0Factor: string;
    usePhysicalLightFalloff: string;
    /** The row `composeScenePbrVariants` composes this material from. */
    scenePbrMaterialIndex: number;
}

/** The `createPbrMaterial` props generation reaches. */
export const PBR_MATERIAL_OPTION_NAMES = [
    "baseColorTexture",
    "baseColorFactor",
    "ormTexture",
    "normalTexture",
    "normalTextureScale",
    "metallicFactor",
    "roughnessFactor",
    "directIntensity",
    "environmentIntensity",
    "alpha",
    "alphaBlend",
    "reflectance",
    "occlusionStrength",
    "_metallicF0Factor",
    "enableSpecularAA",
    "doubleSided",
    "usePhysicalLightFalloff",
    "plugins",
] as const;

/** The textures a created PBR material attaches through its slots, as `bbl::StoredTexture`s. */
export interface PbrSlotTextures {
    baseColor: string | undefined;
    orm: string | undefined;
    normal: string | undefined;
}

/**
 * The 1x1 white rgba8unorm texel createPbrMaterial's fallback resolver
 * samples for an absent base colour or ORM texture, carried as the exact
 * quantized texel.
 */
export const PBR_WHITE_FALLBACK_CPP =
    "bbl::SolidTexture{" +
    "bbl::Color4{1.0f, 1.0f, 1.0f, 1.0f}, " +
    "std::array<std::uint8_t, 4>{255u, 255u, 255u, 255u}}";

/**
 * `bbl::create_pbr_material`'s options struct for decided options, the
 * base colour and ORM creation textures given: a slot without one (its
 * texture attaches after creation) takes the neutral white the pinned
 * fragment samples.
 *
 * Designated rather than positional: the option list is long enough that a
 * member emitted at the wrong index would compile and shade wrong. C++20
 * requires them in declaration order, so a reordered `PbrMaterialOptions`
 * is a compile error here rather than a silent remap.
 */
export function pbrMaterialOptionsCpp(
    options: DecidedPbrMaterialOptions,
    baseColor: string | undefined,
    orm: string | undefined,
): string {
    const white = "bbl::SolidTexture{bbl::Color4{1.0f, 1.0f, 1.0f, 1.0f}}";
    return (
        `bbl::PbrMaterialOptions{` +
        `.base_color = ${baseColor ?? white}, ` +
        `.base_color_factor = ${options.baseColorFactor}, ` +
        `.has_base_color_texture = ${options.hasBaseColorTexture}, ` +
        `.source_base_color_factor = ${options.sourceBaseColorFactor}, ` +
        `.orm = ${orm ?? white}, ` +
        `.metallic_factor = ${options.metallicFactor}, ` +
        `.roughness_factor = ${options.roughnessFactor}, ` +
        `.direct_intensity = ${options.directIntensity}, ` +
        `.environment_intensity = ${options.environmentIntensity}, ` +
        `.alpha = ${options.alpha}, ` +
        `.alpha_blend = ${options.alphaBlend}, ` +
        `.reflectance = ${options.reflectance}, ` +
        `.unlit = ${options.unlit}, ` +
        `.double_sided = ${options.doubleSided}, ` +
        (options.doubleSidedProperty === undefined
            ? ""
            : `.source_double_sided = ${options.doubleSidedProperty}, `) +
        `.specular_aa = ${options.enableSpecularAA}, ` +
        `.skybox_mode = ${options.skyboxMode}, ` +
        `.transmission_factor = ${options.transmission}, ` +
        `.index_of_refraction = ${options.indexOfRefraction}, ` +
        `.thickness = ${options.thickness}, ` +
        `.use_thickness_as_depth = ${options.useThicknessAsDepth}, ` +
        `.has_volume = ${options.hasVolume}, ` +
        `.attenuation_color = ${options.attenuationColor}, ` +
        `.attenuation_distance = ${options.attenuationDistance}, ` +
        `.occlusion_strength = ${options.occlusionStrength}, ` +
        `.metallic_f0_factor = ${options.metallicF0Factor}, ` +
        `.use_physical_light_falloff = ` +
        `${options.usePhysicalLightFalloff}, ` +
        `.composition_profile = ${options.scenePbrMaterialIndex}u}`
    );
}

/**
 * The statements that finish a created PBR material, in order, each given
 * the engine and the material: the props' own environment intensity, the
 * slot textures, and the normal scale the pin's UBO writer reads for the
 * normal-map arm.
 */
export function pbrMaterialSettings(
    options: Pick<
        DecidedPbrMaterialOptions,
        "environmentIntensityProperty" | "normalTextureScale"
    >,
    textures: PbrSlotTextures,
): ((engine: string, material: string) => string)[] {
    const settings: ((engine: string, material: string) => string)[] = [];
    const { environmentIntensityProperty, normalTextureScale } = options;
    if (environmentIntensityProperty !== undefined)
        settings.push(
            (engine, material) =>
                `${recordAt(`${engine}.materials`, material)}.source_environment_intensity = ${environmentIntensityProperty};`,
        );
    const slots: [PbrTextureSlot, string | undefined][] = [
        ["base_color", textures.baseColor],
        ["orm", textures.orm],
        ["normal", textures.normal],
    ];
    for (const [slot, texture] of slots)
        if (texture !== undefined)
            settings.push((engine, material) =>
                setPbrTextureCpp(engine, material, slot, texture),
            );
    if (textures.normal !== undefined && normalTextureScale !== undefined)
        settings.push(
            (engine, material) =>
                `${recordAt(`${engine}.materials`, material)}.normal_texture_scale = ${normalTextureScale};`,
        );
    return settings;
}

/**
 * One PBR uniform option as a pipeline compiled it: its C++, and its number
 * when generation knows it. `_writeMaterialData` copies the scalar into its
 * lane whatever it holds (the intensities, reflectance, metallic and
 * roughness factors, the normal scale): no composition reads it, so a
 * run-time value has no static one.
 */
export interface PbrNumberOption {
    readonly cpp: string;
    readonly value: number | undefined;
}

/**
 * `createPbrMaterial`'s options as one pipeline compiled them, before
 * `decidePbrMaterialOptions` settles the defaults and the composition row.
 * An absent option takes the pin's default there.
 */
export interface PbrMaterialOptionValues {
    hasBaseColorTexture: boolean;
    /** Present when the props name a normal texture, with the scale they name. */
    normalTexture?: { scale?: string };
    baseColorFactor?: {
        cpp: string;
        storageCpp: string;
        value?: readonly [number, number, number, number];
    };
    metallicFactor: PbrNumberOption | undefined;
    roughnessFactor: PbrNumberOption | undefined;
    directIntensity: PbrNumberOption | undefined;
    environmentIntensity: PbrNumberOption | undefined;
    /** The props' own `environmentIntensity` as a number, where the program reads it back. */
    environmentIntensityProperty: string | undefined;
    /** Static: the pinned material block is composed at generation. */
    alpha: { cpp: string; value: number } | undefined;
    alphaBlend: boolean;
    reflectance: PbrNumberOption | undefined;
    occlusionStrength: { cpp: string; value: number } | undefined;
    metallicF0Factor: { cpp: string; value: number } | undefined;
    doubleSided: string | undefined;
    enableSpecularAA: boolean;
    usePhysicalLightFalloff: boolean;
}

/** What `decidePbrMaterialOptions` settled: the creation's C++ and the composition row. */
export type DecidedPbrMaterialOptions = Omit<
    CompiledPbrMaterialOptions,
    "plugins" | "baseColor" | "orm" | "normalTexture"
>;

/**
 * `createPbrMaterial`'s decision, the entry compiler's and the IR's engine
 * reach alike: the pin's defaults for absent options, the native option
 * literals, and the `scenePbrMaterials` row the pinned composer reads (the
 * pin's `createPbrMaterial` is `{...props}`, so the resolved values ARE
 * the material record its feature derivation reads).
 */
export function decidePbrMaterialOptions(
    manifest: MaterialOptionContext["sceneManifest"],
    values: PbrMaterialOptionValues,
): DecidedPbrMaterialOptions {
    const uniform = (
        option: PbrNumberOption | undefined,
        fallback: number,
    ): PbrNumberOption =>
        option ?? { cpp: floatLiteral(fallback), value: fallback };
    const metallicOption = uniform(
        values.metallicFactor,
        pinnedDefaultNumber("pbrMetallicFactor"),
    );
    const roughnessOption = uniform(
        values.roughnessFactor,
        pinnedDefaultNumber("pbrRoughnessFactor"),
    );
    const directOption = uniform(
        values.directIntensity,
        pinnedDefaultNumber("pbrDirectIntensity"),
    );
    const environmentOption = uniform(
        values.environmentIntensity,
        pinnedDefaultNumber("pbrEnvironmentIntensity"),
    );
    const alphaOption = values.alpha ?? {
        cpp: floatLiteral(pinnedDefaultNumber("pbrAlpha")),
        value: pinnedDefaultNumber("pbrAlpha"),
    };
    const reflectanceOption = uniform(
        values.reflectance,
        pinnedDefaultNumber("pbrReflectance"),
    );
    const occlusionStrength = values.occlusionStrength ?? {
        cpp: pinnedDefaultFloatCpp("occlusionStrength"),
        value: pinnedDefaultNumber("occlusionStrength"),
    };
    const metallicF0Factor = values.metallicF0Factor ?? {
        cpp: pinnedDefaultFloatCpp("metallicF0Factor"),
        value: pinnedDefaultNumber("metallicF0Factor"),
    };
    const doubleSidedCpp = values.doubleSided ?? "false";
    const { baseColorFactor } = values;
    const sceneMaterialIndex =
        manifest.scenePbrMaterials.push({
            materialsBefore: manifest.recordSceneMaterialSlot(),
            gltfAssetsBefore: manifest.currentGltfAssetCount(),
            hasBaseColorTexture: true,
            hasOrmTexture: true,
            ...(values.normalTexture
                ? { hasNormalTexture: true as const }
                : {}),
            ...(baseColorFactor?.value
                ? { baseColorFactor: baseColorFactor.value }
                : baseColorFactor
                  ? { baseColorFactorRuntime: true as const }
                  : {}),
            ...(metallicOption.value === undefined
                ? {}
                : { metallicFactor: metallicOption.value }),
            ...(roughnessOption.value === undefined
                ? {}
                : { roughnessFactor: roughnessOption.value }),
            ...(directOption.value === undefined
                ? {}
                : { directIntensity: directOption.value }),
            ...(environmentOption.value === undefined
                ? {}
                : { environmentIntensity: environmentOption.value }),
            alpha: alphaOption.value,
            ...(values.alphaBlend ? { alphaBlend: true } : {}),
            ...(reflectanceOption.value === undefined
                ? {}
                : { reflectance: reflectanceOption.value }),
            ...(occlusionStrength.value ===
            pinnedDefaultNumber("occlusionStrength")
                ? {}
                : { occlusionStrength: occlusionStrength.value }),
            ...(metallicF0Factor.value ===
            pinnedDefaultNumber("metallicF0Factor")
                ? {}
                : { metallicF0Factor: metallicF0Factor.value }),
            ...(values.enableSpecularAA ? { enableSpecularAA: true } : {}),
            doubleSided: knownCondition(doubleSidedCpp) === true,
            ...(values.usePhysicalLightFalloff
                ? {}
                : { usePhysicalLightFalloff: false }),
        }) - 1;
    // Refraction is not a creation option: the pin writes `_transmissive`
    // and `_subsurface` only through `setPbrTransmission`, and
    // `createPbrMaterial` refuses both names. A created material therefore
    // carries the refraction writer's absent-subsurface ground state: the
    // pinned intensity and IOR defaults, and a zero thickness (the pin's
    // `thick?.max ?? 1` applies only under a refraction object).
    return {
        hasBaseColorTexture: values.hasBaseColorTexture,
        sourceBaseColorFactor: baseColorFactor?.storageCpp ?? "{}",
        baseColorFactor:
            baseColorFactor?.cpp ?? "bbl::Color4{1.0f, 1.0f, 1.0f, 1.0f}",
        ...(values.normalTexture
            ? {
                  normalTextureScale:
                      values.normalTexture.scale ??
                      floatLiteral(
                          pinnedDefaultNumber("pbrNormalTextureScale"),
                      ),
              }
            : {}),
        metallicFactor: metallicOption.cpp,
        roughnessFactor: roughnessOption.cpp,
        directIntensity: directOption.cpp,
        environmentIntensity: environmentOption.cpp,
        ...(values.environmentIntensityProperty === undefined
            ? {}
            : {
                  environmentIntensityProperty:
                      values.environmentIntensityProperty,
              }),
        alpha: alphaOption.cpp,
        alphaBlend: values.alphaBlend ? "true" : "false",
        reflectance: reflectanceOption.cpp,
        // `setPbrUnlit` and `setPbrSkybox` are the opt-ins that raise these;
        // the creation options carry neither.
        unlit: "false",
        doubleSided: doubleSidedCpp,
        ...(values.doubleSided === undefined
            ? {}
            : { doubleSidedProperty: values.doubleSided }),
        enableSpecularAA: values.enableSpecularAA ? "true" : "false",
        skyboxMode: "false",
        transmission: floatLiteral(
            pinnedDefaultNumber("transmissionIntensity"),
        ),
        indexOfRefraction: floatLiteral(
            pinnedDefaultNumber("transmissionIndexOfRefraction"),
        ),
        thickness: floatLiteral(0),
        useThicknessAsDepth: "false",
        hasVolume: "false",
        attenuationColor: pinnedDefaultColor3Cpp("attenuationColor"),
        attenuationDistance: pinnedDefaultFloatCpp("attenuationDistance"),
        occlusionStrength: occlusionStrength.cpp,
        metallicF0Factor: metallicF0Factor.cpp,
        usePhysicalLightFalloff: values.usePhysicalLightFalloff
            ? "true"
            : "false",
        scenePbrMaterialIndex: sceneMaterialIndex,
    };
}
