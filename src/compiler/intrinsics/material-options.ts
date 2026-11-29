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
import { knownCondition, staticBooleanOf } from "../values/model.js";
import { recordAt } from "../record-access.js";
import { setPbrTextureCpp, type PbrTextureSlot } from "../pbr-texture-slots.js";
import type {
    ScenePbrAnisotropyManifest,
    ScenePbrClearCoatManifest,
    ScenePbrIridescenceManifest,
    ScenePbrMetallicReflectanceManifest,
    ScenePbrSheenManifest,
    ScenePbrSubsurfaceManifest,
    Value,
} from "../types.js";
import {
    compileOptionalStaticBoolean,
    discardOption,
    staticNumberPair,
    staticNumberValue,
    selectedStaticNumberValue,
    staticTupleElements,
    validateObjectProperties,
    type DiscardOptionContext,
    type ObjectValidationContext,
    type PositiveIntegerContext,
} from "../option-helpers.js";
// The pin's own `?? d` fallbacks, stated once: the UBO-writer lowerer
// asserts each discarded pinned default against this table, and the
// defaults below read the same entries, so the record seed IS the number
// the assert pins.
import {
    pinnedDefaultColor3,
    pinnedDefaultColor3Cpp,
    pinnedDefaultFloatCpp,
    pinnedDefaultNumber,
    pinnedDefaultVec2,
    pinnedDefaultVec2Cpp,
    type PinnedMaterialDefaultName,
} from "../../lowering/pinned-material-defaults.js";
import { doubleLiteral, floatLiteral } from "../../cpp-literals.js";
import { isGlobalUndefined } from "../symbols.js";
import { propertyNeverRead } from "../unread-properties.js";

/** One pinned scalar default, in the two forms a setter resolves. */
function pinnedScalarDefault(name: PinnedMaterialDefaultName): {
    cpp: string;
    value: number;
} {
    return {
        cpp: pinnedDefaultFloatCpp(name),
        value: pinnedDefaultNumber(name),
    };
}

export interface MaterialOptionContext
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
            | "admissions"
            | "expectKind"
            | "expectObjectLiteral"
            | "objectProperty"
            | "compileNumber"
            | "compileBoolean"
            | "conditions"
            | "probeEmission"
            | "compileColor3"
            | "compileColor4"
            | "compileVec3"
            | "evaluator"
            | "dataLowerer"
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
export interface CompiledPbrMaterialOptions {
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

/** What a reached `setPbrAnisotropy` settled: the emitted arguments, and the
 *  manifest the composition input reads. Its numbers come from the pinned AST
 *  through `staticNumberValue`, not from the C++ just emitted -- a scene that
 *  computes its intensity has no number to state, and the manifest says so
 *  rather than carrying the `NaN` a re-parse would produce. */
export interface CompiledAnisotropyOptions {
    enabled: string;
    intensity: string;
    direction: string;
    manifest: ScenePbrAnisotropyManifest;
}

export interface CompiledMetallicReflectanceOptions {
    colorCpp?: string;
    texture?: Value;
    reflectanceTexture?: Value;
    manifest: ScenePbrMetallicReflectanceManifest;
}

/** A reached layer setter's emitted arguments and its AST-derived composition
 *  input. Keeping both here prevents the manifest from parsing C++ text. */
export interface CompiledClearCoatOptions {
    enabled: string;
    intensity: string;
    roughness: string;
    indexOfRefraction: string;
    bumpTextureScale: string;
    manifest: ScenePbrClearCoatManifest;
}

export interface CompiledIridescenceOptions {
    enabled: string;
    intensity: string;
    indexOfRefraction: string;
    minimumThickness: string;
    maximumThickness: string;
    manifest: ScenePbrIridescenceManifest;
}

export interface CompiledSheenOptions {
    enabled: string;
    color: string;
    roughness: string;
    intensity: string;
    texture: ts.Expression | undefined;
    albedoScaling: boolean;
    manifest: ScenePbrSheenManifest;
}

export interface CompiledSubsurfaceOptions {
    intensity: string;
    color: string;
    diffusionDistance: string;
    thicknessTexture?: Value;
    minimumThickness: string;
    maximumThickness: string;
    manifest: ScenePbrSubsurfaceManifest;
}

/** A static RGB tuple in the source shape `compileColor3` accepts. */
export function staticColor3Value(
    context: PositiveIntegerContext,
    expression: ts.Expression,
): readonly [number, number, number] | undefined {
    const node = context.resolveStaticExpression(expression);
    if (!ts.isArrayLiteralExpression(node) || node.elements.length !== 3) {
        // Syntactic resolution follows `??`, module constants and const
        // literal initializers, and stops at a binding that has none of
        // those -- an inlined user function's parameter. The emitted half
        // of the same call reads that binding out of the value model
        // (`StaticEvaluator.tupleElements`), so the folded half reads the
        // same tuple's channels rather than refusing a colour the compiler
        // demonstrably knows. Only a compile-time tuple qualifies: a data
        // tuple's lanes are runtime expressions with no `staticNumber`, and
        // a channel generation needs is genuinely absent there.
        //
        // FOUR sinks read this, not one, and they split two ways. The
        // unlit tint and the two subsurface options FAIL on undefined, so
        // for them this is refusal-to-acceptance and cannot move an
        // existing scene. `setPbrEmissive` and the sheen colour are VALUE
        // sinks: they omit the field instead of refusing, so a colour that
        // used to default -- black for emissive, absent for sheen -- now
        // folds into the composed variant. That is the same defect being
        // fixed, one sink over, but it is a value change rather than a
        // refusal change, which is why the neutrality proof for this edit
        // has to be a whole-tree one. Measured: the three corpus scenes
        // reaching either sink regenerate byte-identically, because scene
        // 20's emissive channels are runtime randoms and still refuse.
        return staticTupleChannels(context, node);
    }
    const [r, g, b] = node.elements.map((value) =>
        staticNumberValue(context, value),
    );
    return r === undefined || g === undefined || b === undefined
        ? undefined
        : [r, g, b];
}

/** The three static channels of a bound compile-time 3-tuple, if it is one. */
function staticTupleChannels(
    context: Pick<PositiveIntegerContext, "bindings">,
    node: ts.Expression,
): readonly [number, number, number] | undefined {
    if (!ts.isIdentifier(node)) return undefined;
    const bound = context.bindings.lookupOptional(node);
    if (bound?.kind !== "tuple" || bound.tupleElements?.length !== 3) {
        return undefined;
    }
    const channels = bound.tupleElements.map((element) =>
        element.kind === "number" ? element.staticNumber : undefined,
    );
    const [r, g, b] = channels;
    return r === undefined || g === undefined || b === undefined
        ? undefined
        : [r, g, b];
}

/**
 * A setter's linear-RGB argument as both halves its caller needs: the
 * channels generation folds into static material state, and the emitted
 * colour. This remains the stricter path for setters whose reached slice
 * needs the channel values themselves at generation.
 */
export function requiredStaticColor3(
    context: Parameters<typeof staticColor3Value>[0] & {
        compileColor3(expression: ts.Expression): string;
    },
    expression: ts.Expression,
    message: string,
): { cpp: string; channels: readonly [number, number, number] } {
    // Compiled first, so a `{ r, g, b }` object meets the colour compiler's
    // own refusal rather than this setter's static-channel message.
    const cpp = context.compileColor3(expression);
    const channels = staticColor3Value(context, expression);
    if (!channels || channels.some((channel) => !Number.isFinite(channel))) {
        context.fail(expression, message);
    }
    return { cpp, channels };
}

function requiredStaticFiniteNumber(
    context: MaterialOptionContext,
    expression: ts.Expression | undefined,
    fallback: number,
    label: string,
): { cpp: string; value: number } {
    if (!expression) return { cpp: floatLiteral(fallback), value: fallback };
    const value = selectedStaticNumberValue(context, expression);
    if (value === undefined || !Number.isFinite(value)) {
        context.fail(
            expression,
            `${label} must be a finite static number; the pinned material block is composed at generation.`,
        );
    }
    return { cpp: context.compileNumber(expression, "float"), value };
}

/**
 * Scene 26's public subsurface setter: thin-surface translucency plus one
 * thickness texture. The pin's color/intensity texture arms and their live UV
 * transforms remain explicit refusals until a reached scene measures them.
 */
export function compileSubsurfaceOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledSubsurfaceOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        ["translucency", "thickness"],
        "Reached subsurface options support translucency and a thickness texture with static min/max.",
    );
    const translucencyExpression = context.objectProperty(
        object,
        "translucency",
    );
    if (!translucencyExpression) {
        context.fail(
            object,
            "Reached setPbrSubsurface requires translucency; refraction uses setPbrTransmission.",
        );
    }
    const translucency = context.expectObjectLiteral(translucencyExpression);
    validateObjectProperties(
        context,
        translucency,
        ["intensity", "color", "diffusionDistance"],
        "Reached translucency supports static intensity, color, and diffusionDistance values.",
    );
    const intensity = requiredStaticFiniteNumber(
        context,
        context.objectProperty(translucency, "intensity"),
        pinnedDefaultNumber("subsurfaceIntensity"),
        "Translucency intensity",
    );
    const colorExpression = context.objectProperty(translucency, "color");
    const color = colorExpression
        ? staticColor3Value(context, colorExpression)
        : pinnedDefaultColor3("subsurfaceColor");
    if (!color || color.some((channel) => !Number.isFinite(channel))) {
        context.fail(
            colorExpression!,
            "Translucency color must be a finite static RGB tuple.",
        );
    }
    const diffusionExpression = context.objectProperty(
        translucency,
        "diffusionDistance",
    );
    const diffusionDistance = diffusionExpression
        ? staticColor3Value(context, diffusionExpression)
        : pinnedDefaultColor3("subsurfaceDiffusionDistance");
    if (
        !diffusionDistance ||
        diffusionDistance.some((channel) => !Number.isFinite(channel))
    ) {
        context.fail(
            diffusionExpression!,
            "Translucency diffusionDistance must be a finite static RGB tuple.",
        );
    }

    const thicknessExpression = context.objectProperty(object, "thickness");
    let thicknessTexture: Value | undefined;
    let minimum = pinnedScalarDefault("subsurfaceMinimumThickness");
    let maximum = pinnedScalarDefault("subsurfaceMaximumThickness");
    if (thicknessExpression) {
        const thickness = context.expectObjectLiteral(thicknessExpression);
        validateObjectProperties(
            context,
            thickness,
            ["texture", "min", "max"],
            "Reached thickness options support one file texture and static min/max values.",
        );
        const textureExpression = context.objectProperty(thickness, "texture");
        if (textureExpression) {
            thicknessTexture = context.compileValue(textureExpression);
            if (
                thicknessTexture.kind !== "texture" ||
                !thicknessTexture.textureFile
            ) {
                context.fail(
                    textureExpression,
                    "Reached subsurface thickness maps must come from loadTexture2D.",
                );
            }
        }
        minimum = requiredStaticFiniteNumber(
            context,
            context.objectProperty(thickness, "min"),
            pinnedDefaultNumber("subsurfaceMinimumThickness"),
            "Minimum thickness",
        );
        maximum = requiredStaticFiniteNumber(
            context,
            context.objectProperty(thickness, "max"),
            pinnedDefaultNumber("subsurfaceMaximumThickness"),
            "Maximum thickness",
        );
    }

    return {
        intensity: intensity.cpp,
        color: colorExpression
            ? context.compileColor3(colorExpression)
            : pinnedDefaultColor3Cpp("subsurfaceColor"),
        diffusionDistance: diffusionExpression
            ? context.compileColor3(diffusionExpression)
            : pinnedDefaultColor3Cpp("subsurfaceDiffusionDistance"),
        ...(thicknessTexture ? { thicknessTexture } : {}),
        minimumThickness: minimum.cpp,
        maximumThickness: maximum.cpp,
        manifest: {
            intensity: intensity.value,
            color,
            diffusionDistance,
            hasThicknessTexture: thicknessTexture !== undefined,
            minimumThickness: minimum.value,
            maximumThickness: maximum.value,
        },
    };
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

export function compilePbrMaterialOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledPbrMaterialOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        PBR_MATERIAL_OPTION_NAMES,
        "Reached PBR lowering supports base/ORM/normal textures, the normal texture scale, the base color factor, metallic/roughness factors, alpha and alpha blending, reflectance, occlusion strength, specular AA, the internal metallic F0 factor, lighting intensities, the light falloff mode, and skybox mode.",
    );
    const baseColorExpression = context.objectProperty(
        object,
        "baseColorTexture",
    );
    const baseColorFactorExpression = context.objectProperty(
        object,
        "baseColorFactor",
    );
    const ormExpression = context.objectProperty(object, "ormTexture");
    // createPbrMaterial installs the pin's fallback resolver: either absent
    // slot samples the same shared 1x1 white rgba8unorm texture. Carry that
    // exact quantized texel directly when the source omits a texture.
    const whiteFallback: Value = {
        kind: "texture",
        textureStorage: "solid",
        cpp: PBR_WHITE_FALLBACK_CPP,
    };
    const baseColor = baseColorExpression
        ? context.compileValue(baseColorExpression)
        : whiteFallback;
    const orm = ormExpression
        ? context.compileValue(ormExpression)
        : whiteFallback;
    if (baseColorExpression) {
        context.expectKind(baseColor, "texture", baseColorExpression);
    }
    if (ormExpression) {
        context.expectKind(orm, "texture", ormExpression);
    }
    const normalExpression = context.objectProperty(object, "normalTexture");
    const normalTexture = normalExpression
        ? context.compileValue(normalExpression)
        : undefined;
    if (normalTexture && normalExpression) {
        context.expectKind(normalTexture, "texture", normalExpression);
    }
    // A UBO lane (`normalTextureScale ?? 1.0` in `_writeMaterialData`) only
    // the normal-map arm reads, so a run-time value is admitted and, without
    // a normal texture, is evaluated and dropped.
    const normalScaleExpression = context.objectProperty(
        object,
        "normalTextureScale",
    );
    const normalScale =
        normalTexture && normalScaleExpression
            ? context.compileNumber(normalScaleExpression, "float")
            : undefined;
    if (!normalTexture && normalScaleExpression) {
        discardOption(context, object, normalScaleExpression);
    }
    const baseColorFactor = baseColorFactorExpression
        ? compilePbrBaseColorFactor(context, baseColorFactorExpression)
        : undefined;
    const metallic = context.objectProperty(object, "metallicFactor");
    const roughness = context.objectProperty(object, "roughnessFactor");
    const direct = context.objectProperty(object, "directIntensity");
    const environment = context.objectProperty(object, "environmentIntensity");
    const alpha = context.objectProperty(object, "alpha");
    const alphaBlend = context.objectProperty(object, "alphaBlend");
    const reflectance = context.objectProperty(object, "reflectance");
    const occlusionStrength = context.objectProperty(
        object,
        "occlusionStrength",
    );
    const metallicF0Factor = context.objectProperty(
        object,
        "_metallicF0Factor",
    );
    const enableSpecularAA = context.objectProperty(object, "enableSpecularAA");
    const doubleSided = context.objectProperty(object, "doubleSided");
    const physicalLightFalloff = context.objectProperty(
        object,
        "usePhysicalLightFalloff",
    );
    // The props' own number is the material's property where the program
    // can read it back; one generation does not know is read once, for it
    // and for the writer's lane.
    const kept =
        environment &&
        !propertyNeverRead(
            context.program,
            context.checker,
            "environmentIntensity",
        )
            ? environment
            : undefined;
    const environmentValue = kept && selectedStaticNumberValue(context, kept);
    const environmentHeld =
        kept && environmentValue === undefined
            ? context.allocateTemporaryCppName("environment_intensity")
            : undefined;
    if (environment && environmentHeld)
        context.emit({
            kind: "declaration",
            type: "const double",
            name: environmentHeld,
            initializer: context.compileNumber(environment, "double"),
        });
    const environmentIntensityProperty =
        environmentHeld ??
        (environmentValue === undefined
            ? undefined
            : doubleLiteral(environmentValue));
    const occlusionValue = occlusionStrength
        ? staticNumberValue(context, occlusionStrength)
        : undefined;
    if (
        occlusionStrength &&
        (occlusionValue === undefined || !Number.isFinite(occlusionValue))
    ) {
        context.fail(
            occlusionStrength,
            "PBR occlusionStrength must be a finite static number: generation composes the occlusion shader arm from it.",
        );
    }
    const metallicF0Value = metallicF0Factor
        ? staticNumberValue(context, metallicF0Factor)
        : undefined;
    if (
        metallicF0Factor &&
        (metallicF0Value === undefined || !Number.isFinite(metallicF0Value))
    ) {
        context.fail(
            metallicF0Factor,
            "PBR _metallicF0Factor must be a finite static number: generation composes the reflectance-factor shader arm from it when the pinned extension is registered.",
        );
    }
    const uniform = (option: ts.Expression | undefined) =>
        option && {
            cpp: context.compileNumber(option, "float"),
            value: selectedStaticNumberValue(context, option),
        };
    const decided = decidePbrMaterialOptions(context.sceneManifest, {
        hasBaseColorTexture: baseColorExpression !== undefined,
        ...(normalTexture
            ? {
                  normalTexture: {
                      ...(normalScale === undefined
                          ? {}
                          : { scale: normalScale }),
                  },
              }
            : {}),
        ...(baseColorFactor ? { baseColorFactor } : {}),
        metallicFactor: uniform(metallic),
        roughnessFactor: uniform(roughness),
        directIntensity: uniform(direct),
        environmentIntensity: environmentHeld
            ? {
                  cpp: `static_cast<float>(${environmentHeld})`,
                  value: undefined,
              }
            : uniform(environment),
        environmentIntensityProperty,
        alpha:
            alpha &&
            requiredStaticFiniteNumber(
                context,
                alpha,
                pinnedDefaultNumber("pbrAlpha"),
                "PBR alpha",
            ),
        alphaBlend: compileOptionalStaticBoolean(
            context,
            alphaBlend,
            false,
            "PBR alphaBlend",
        ),
        reflectance: uniform(reflectance),
        occlusionStrength: occlusionStrength && {
            cpp: context.compileNumber(occlusionStrength, "float"),
            value: occlusionValue!,
        },
        metallicF0Factor: metallicF0Factor && {
            cpp: context.compileNumber(metallicF0Factor, "float"),
            value: metallicF0Value!,
        },
        doubleSided: doubleSided && context.compileBoolean(doubleSided),
        enableSpecularAA: compileOptionalStaticBoolean(
            context,
            enableSpecularAA,
            false,
            "PBR enableSpecularAA",
        ),
        usePhysicalLightFalloff: compileOptionalStaticBoolean(
            context,
            physicalLightFalloff,
            true,
            "PBR usePhysicalLightFalloff",
        ),
    });
    return {
        ...decided,
        baseColor,
        orm,
        ...(normalTexture ? { normalTexture } : {}),
        plugins: context.objectProperty(object, "plugins"),
    };
}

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

/**
 * The array's presence selects a UBO field; its contents remain runtime
 * numbers. Retain its storage and preserve static metadata when available.
 */
function compilePbrBaseColorFactor(
    context: MaterialOptionContext,
    expression: ts.Expression,
): {
    cpp: string;
    storageCpp: string;
    value?: readonly [number, number, number, number];
} {
    const resolved = context.resolveStaticExpression(expression);
    const retainedStorage = (): string => {
        if (!ts.isArrayLiteralExpression(expression))
            context.admissions.noteMaterialColorRead("baseColorFactor");
        return `(${context.compileForDataSink(expression, { kind: "vector", element: { kind: "number" } })}).retained_storage()`;
    };
    if (
        ts.isIdentifier(expression) &&
        context.bindings.lookupOptional(expression)?.kind === "tuple"
    ) {
        context.fail(
            expression,
            "A static readonly tuple cannot retain material color identity; pass an owning numeric array.",
        );
    }
    const stored = staticTupleElements(context, resolved);
    if (
        stored?.length === 4 &&
        stored.every(
            (value) =>
                value.staticNumber !== undefined &&
                Number.isFinite(value.staticNumber),
        )
    ) {
        const value = stored.map((value) => value.staticNumber!) as [
            number,
            number,
            number,
            number,
        ];
        return {
            cpp: `bbl::Color4{${value.map(floatLiteral).join(", ")}}`,
            value,
            storageCpp: retainedStorage(),
        };
    }
    let channels: readonly ts.Expression[] | undefined;
    if (
        ts.isArrayLiteralExpression(resolved) &&
        resolved.elements.some(ts.isSpreadElement)
    ) {
        return spreadPbrBaseColorFactor(context, expression, resolved);
    }
    if (ts.isArrayLiteralExpression(resolved)) {
        if (resolved.elements.length !== 4)
            context.fail(
                expression,
                "PBR baseColorFactor requires a four-channel numeric array.",
            );
        channels = resolved.elements;
    } else if (ts.isObjectLiteralExpression(resolved)) {
        // An object carries no array storage to retain; whether it is a
        // colour at all is the colour compiler's one shape decision.
        return { cpp: context.compileColor4(expression), storageCpp: "{}" };
    }
    if (!channels) {
        return {
            cpp: "bbl::Color4{1.0f, 1.0f, 1.0f, 1.0f}",
            storageCpp: retainedStorage(),
        };
    }
    const value = channels.map((channel) =>
        staticNumberValue(context, channel),
    );
    if (
        value.some(
            (channel): boolean =>
                channel === undefined || !Number.isFinite(channel),
        )
    ) {
        return {
            cpp: "bbl::Color4{1.0f, 1.0f, 1.0f, 1.0f}",
            storageCpp: retainedStorage(),
        };
    }
    const tuple = value as [number, number, number, number];
    return {
        cpp: context.compileColor4(expression),
        storageCpp: retainedStorage(),
        value: tuple,
    };
}

/**
 * `[...rgb, a]`: a fresh array whose lanes the spread tuples supply, in
 * source order. Each lane is evaluated once, into both the retained array
 * and the factor.
 */
function spreadPbrBaseColorFactor(
    context: MaterialOptionContext,
    expression: ts.Expression,
    literal: ts.ArrayLiteralExpression,
): {
    cpp: string;
    storageCpp: string;
    value?: readonly [number, number, number, number];
} {
    const refusal =
        "PBR baseColorFactor requires a four-channel numeric array.";
    const pin = (value: Value, node: ts.Expression): Value =>
        context.bindings.pinValueToTemporary(value, "color_lane", node);
    const lanes = context.dataLowerer.spreadLaneValues(
        literal.elements,
        (element) => pin(context.compileValue(element), element),
        refusal,
        pin,
    );
    if (lanes.length !== 4) context.fail(expression, refusal);
    const storageCpp = `(${context.dataLowerer.compileKnownValueForSink(
        {
            kind: "tuple",
            cpp: "",
            tupleElements: lanes.map(({ value }) => value),
        },
        { kind: "vector", element: { kind: "number" } },
        expression,
    )}).retained_storage()`;
    const values = lanes.map(({ value }) => value.staticNumber);
    if (
        values.every(
            (channel): channel is number =>
                channel !== undefined && Number.isFinite(channel),
        )
    ) {
        const value = values as [number, number, number, number];
        return {
            cpp: `bbl::Color4{${value.map(floatLiteral).join(", ")}}`,
            storageCpp,
            value,
        };
    }
    const channels = lanes.map(
        ({ value, node }) =>
            `static_cast<float>(${context.dataLowerer.compileKnownValueForSink(
                value,
                { kind: "number" },
                node,
            )})`,
    );
    return { cpp: `bbl::Color4{${channels.join(", ")}}`, storageCpp };
}

/** A setter option that is absent through an inlined optional record field. */
function optionalRecordOption(
    context: MaterialOptionContext,
    expression: ts.Expression | undefined,
): Value | undefined {
    if (!expression) return undefined;
    const resolved = context.resolveStaticExpression(expression);
    if (isGlobalUndefined(context.checker, resolved)) {
        return undefined;
    }
    if (
        ts.isPropertyAccessExpression(resolved) &&
        ts.isIdentifier(resolved.expression)
    ) {
        const owner = context.bindings.lookupOptional(resolved.expression);
        if (owner?.kind === "record") {
            return owner.recordProperties?.[resolved.name.text];
        }
    }
    return context.compileValue(resolved);
}

export function compileMetallicReflectanceOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledMetallicReflectanceOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "color",
            "texture",
            "reflectanceTexture",
            "useOnlyMetallicFromTexture",
        ],
        "Reached metallic-reflectance lowering supports color, the two file-texture slots, and useOnlyMetallicFromTexture.",
    );
    const colorExpression = context.objectProperty(object, "color");
    let colorCpp: string | undefined;
    let color: readonly [number, number, number] | undefined;
    if (colorExpression) {
        const resolved = context.resolveStaticExpression(colorExpression);
        if (
            !ts.isArrayLiteralExpression(resolved) ||
            resolved.elements.length !== 3
        ) {
            context.fail(
                colorExpression,
                "setPbrMetallicReflectance color must be a static RGB tuple.",
            );
        }
        const values = resolved.elements.map((element) =>
            staticNumberValue(context, element),
        );
        if (
            values.every(
                (value) => value !== undefined && Number.isFinite(value),
            )
        ) {
            color = values as [number, number, number];
        }
        colorCpp = context.compileColor3(colorExpression);
    }
    const texture = optionalRecordOption(
        context,
        context.objectProperty(object, "texture"),
    );
    const reflectanceTexture = optionalRecordOption(
        context,
        context.objectProperty(object, "reflectanceTexture"),
    );
    for (const value of [texture, reflectanceTexture]) {
        if (!value) continue;
        if (value.kind !== "texture" || !value.textureFile) {
            context.fail(
                expression,
                "Reached metallic-reflectance maps must come from loadTexture2D.",
            );
        }
    }
    const useOnly = optionalRecordOption(
        context,
        context.objectProperty(object, "useOnlyMetallicFromTexture"),
    );
    if (
        useOnly &&
        (useOnly.kind !== "boolean" || staticBooleanOf(useOnly) === undefined)
    ) {
        context.fail(
            expression,
            "useOnlyMetallicFromTexture must be a static boolean.",
        );
    }
    if (colorCpp && !color && !texture && !reflectanceTexture) {
        context.fail(
            colorExpression!,
            "A color-only metallic-reflectance setter requires finite static RGB values so its fragment arm can be determined.",
        );
    }
    return {
        ...(colorCpp ? { colorCpp } : {}),
        ...(texture ? { texture } : {}),
        ...(reflectanceTexture ? { reflectanceTexture } : {}),
        manifest: {
            hasColor: colorCpp !== undefined,
            ...(color ? { color } : {}),
            hasMetallicTexture: texture !== undefined,
            hasReflectanceTexture: reflectanceTexture !== undefined,
            ...(useOnly
                ? {
                      useOnlyMetallicFromTexture:
                          staticBooleanOf(useOnly) === true,
                  }
                : {}),
        },
    };
}

/**
 * The reached slice of `ClearCoatProps`. The pinned defaults come from
 * `writeClearcoatUBO`, which is also where the `isEnabled` guard lives:
 * a disabled coat writes no slice at all. The three optional textures
 * are rejected rather than ignored — no reached scene carries one, and
 * they would need their own binding pairs.
 */
export function compileClearCoatOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledClearCoatOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "isEnabled",
            "intensity",
            "roughness",
            "indexOfRefraction",
            "bumpTextureScale",
        ],
        "Reached clearcoat options support isEnabled, intensity, roughness, indexOfRefraction, and bumpTextureScale.",
    );
    const isEnabled = context.objectProperty(object, "isEnabled");
    const intensity = context.objectProperty(object, "intensity");
    const roughness = context.objectProperty(object, "roughness");
    const indexOfRefraction = context.objectProperty(
        object,
        "indexOfRefraction",
    );
    const bumpTextureScale = context.objectProperty(object, "bumpTextureScale");
    const enabled = isEnabled ? context.compileBoolean(isEnabled) : "false";
    const staticIntensity = intensity
        ? staticNumberValue(context, intensity)
        : pinnedDefaultNumber("clearcoatIntensity");
    const staticRoughness = roughness
        ? staticNumberValue(context, roughness)
        : pinnedDefaultNumber("clearcoatRoughness");
    const staticIndexOfRefraction = indexOfRefraction
        ? staticNumberValue(context, indexOfRefraction)
        : pinnedDefaultNumber("clearcoatIndexOfRefraction");
    return {
        enabled,
        intensity: intensity
            ? context.compileNumber(intensity, "float")
            : pinnedDefaultFloatCpp("clearcoatIntensity"),
        roughness: roughness
            ? context.compileNumber(roughness, "float")
            : pinnedDefaultFloatCpp("clearcoatRoughness"),
        indexOfRefraction: indexOfRefraction
            ? context.compileNumber(indexOfRefraction, "float")
            : pinnedDefaultFloatCpp("clearcoatIndexOfRefraction"),
        bumpTextureScale: bumpTextureScale
            ? context.compileNumber(bumpTextureScale, "float")
            : pinnedDefaultFloatCpp("clearcoatBumpTextureScale"),
        manifest: {
            isEnabled: knownCondition(enabled) === true,
            ...(staticIntensity !== undefined
                ? { intensity: staticIntensity }
                : {}),
            ...(staticRoughness !== undefined
                ? { roughness: staticRoughness }
                : {}),
            ...(staticIndexOfRefraction !== undefined
                ? { indexOfRefraction: staticIndexOfRefraction }
                : {}),
        },
    };
}

/**
 * The reached slice of `IridescenceProps`. The pinned defaults come from
 * `writeIridescenceUBO`, which is also where the `isEnabled` guard lives:
 * `iri.intensity ?? 1`, `indexOfRefraction ?? 1.3`, and the 100..400 nm
 * thickness pair. A scene-code coat differs from the glTF one here — the
 * loader passes `iridescenceFactor ?? 0` for the intensity, so an omitted
 * intensity means full strength from scene code and none from an asset.
 * The two texture slots are rejected: each needs its own binding pair and
 * UV, and `createPbrMaterial` produces no texture for them.
 */
export function compileIridescenceOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledIridescenceOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "isEnabled",
            "intensity",
            "indexOfRefraction",
            "minimumThickness",
            "maximumThickness",
        ],
        "Reached iridescence options support isEnabled, intensity, indexOfRefraction, minimumThickness, and maximumThickness.",
    );
    const isEnabled = context.objectProperty(object, "isEnabled");
    const intensity = context.objectProperty(object, "intensity");
    const indexOfRefraction = context.objectProperty(
        object,
        "indexOfRefraction",
    );
    const minimumThickness = context.objectProperty(object, "minimumThickness");
    const maximumThickness = context.objectProperty(object, "maximumThickness");
    const enabled = isEnabled ? context.compileBoolean(isEnabled) : "false";
    const staticIntensity = intensity
        ? staticNumberValue(context, intensity)
        : pinnedDefaultNumber("iridescenceIntensity");
    const staticIndexOfRefraction = indexOfRefraction
        ? staticNumberValue(context, indexOfRefraction)
        : pinnedDefaultNumber("iridescenceIndexOfRefraction");
    const staticMinimumThickness = minimumThickness
        ? staticNumberValue(context, minimumThickness)
        : pinnedDefaultNumber("iridescenceMinimumThickness");
    const staticMaximumThickness = maximumThickness
        ? staticNumberValue(context, maximumThickness)
        : pinnedDefaultNumber("iridescenceMaximumThickness");
    return {
        enabled,
        intensity: intensity
            ? context.compileNumber(intensity, "float")
            : pinnedDefaultFloatCpp("iridescenceIntensity"),
        indexOfRefraction: indexOfRefraction
            ? context.compileNumber(indexOfRefraction, "float")
            : pinnedDefaultFloatCpp("iridescenceIndexOfRefraction"),
        minimumThickness: minimumThickness
            ? context.compileNumber(minimumThickness, "float")
            : pinnedDefaultFloatCpp("iridescenceMinimumThickness"),
        maximumThickness: maximumThickness
            ? context.compileNumber(maximumThickness, "float")
            : pinnedDefaultFloatCpp("iridescenceMaximumThickness"),
        manifest: {
            isEnabled: knownCondition(enabled) === true,
            ...(staticIntensity !== undefined
                ? { intensity: staticIntensity }
                : {}),
            ...(staticIndexOfRefraction !== undefined
                ? { indexOfRefraction: staticIndexOfRefraction }
                : {}),
            ...(staticMinimumThickness !== undefined
                ? { minimumThickness: staticMinimumThickness }
                : {}),
            ...(staticMaximumThickness !== undefined
                ? { maximumThickness: staticMaximumThickness }
                : {}),
        },
    };
}

/**
 * The reached slice of `AnisotropyProps`.
 *
 * The defaults are `writeUbo`'s own — `intensity ?? 1.0` and
 * `direction ?? [1, 0]` in `fragments/anisotropy-fragment.ts` — and the
 * `isEnabled` guard stays there too, which is why a disabled layer still
 * stamps the material. `texture` is rejected: it carries the extension's
 * second feature bit (`PBR2_HAS_ANISO_TEX`), its own binding pair and its
 * own UV transform, and no reached call passes one.
 */
export function compileAnisotropyOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledAnisotropyOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        ["isEnabled", "intensity", "direction"],
        "Reached anisotropy options support isEnabled, intensity, and direction.",
    );
    const isEnabled = context.objectProperty(object, "isEnabled");
    const intensity = context.objectProperty(object, "intensity");
    const direction = context.objectProperty(object, "direction");
    const enabled = isEnabled ? context.compileBoolean(isEnabled) : "false";
    const staticDirection = direction
        ? (staticNumberPair(context, direction) ??
          context.fail(
              direction,
              "An anisotropy direction must be a static [x, y].",
          ))
        : pinnedDefaultVec2("anisotropyDirection");
    const staticIntensity = intensity
        ? staticNumberValue(context, intensity)
        : pinnedDefaultNumber("anisotropyIntensity");
    return {
        enabled,
        intensity: intensity
            ? context.compileNumber(intensity, "float")
            : pinnedDefaultFloatCpp("anisotropyIntensity"),
        direction: direction
            ? context.evaluator.compileVec2(direction)
            : pinnedDefaultVec2Cpp("anisotropyDirection"),
        manifest: {
            isEnabled: knownCondition(enabled) === true,
            // Omitted where the scene computes the value: the composition
            // then replays the pin's own `?? 1.0` default, which is what the
            // variant reads. Nothing in the pinned `detect` selects on it.
            ...(staticIntensity !== undefined
                ? { intensity: staticIntensity }
                : {}),
            direction: staticDirection,
        },
    };
}

/**
 * The reached slice of `SheenProps`. The pinned defaults come from
 * `writeSheenUBO`, which is also where the `isEnabled` guard lives.
 * `albedoScaling` is read here rather than rejected because it selects
 * which of the two pinned sheen models the fragment composes, and the
 * reached scene leaves it at its legacy default. `roughnessTexture` is
 * rejected: it would need its own binding pair and its own UV.
 */
export function compileSheenOptions(
    context: MaterialOptionContext,
    expression: ts.Expression,
): CompiledSheenOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "isEnabled",
            "color",
            "roughness",
            "intensity",
            "texture",
            "albedoScaling",
        ],
        "Reached sheen options support isEnabled, color, roughness, intensity, texture, and albedoScaling.",
    );
    const isEnabled = context.objectProperty(object, "isEnabled");
    const color = context.objectProperty(object, "color");
    const roughness = context.objectProperty(object, "roughness");
    const intensity = context.objectProperty(object, "intensity");
    const albedoScaling = context.objectProperty(object, "albedoScaling");
    const albedoScalingValue = albedoScaling
        ? context.compileBoolean(albedoScaling)
        : "false";
    if (knownCondition(albedoScalingValue) === undefined) {
        context.fail(
            albedoScaling ?? object,
            "Sheen albedoScaling must be a static boolean; it selects the composed fragment.",
        );
    }
    const enabled = isEnabled ? context.compileBoolean(isEnabled) : "false";
    const staticColor = color
        ? staticColor3Value(context, color)
        : pinnedDefaultColor3("sheenColor");
    const staticRoughness = roughness
        ? staticNumberValue(context, roughness)
        : pinnedDefaultNumber("sheenRoughness");
    const staticIntensity = intensity
        ? staticNumberValue(context, intensity)
        : pinnedDefaultNumber("sheenIntensity");
    const texture = context.objectProperty(object, "texture");
    const albedoScalingEnabled = knownCondition(albedoScalingValue) === true;
    return {
        enabled,
        color: color
            ? context.compileColor3(color)
            : pinnedDefaultColor3Cpp("sheenColor"),
        roughness: roughness
            ? context.compileNumber(roughness, "float")
            : pinnedDefaultFloatCpp("sheenRoughness"),
        intensity: intensity
            ? context.compileNumber(intensity, "float")
            : pinnedDefaultFloatCpp("sheenIntensity"),
        texture,
        albedoScaling: albedoScalingEnabled,
        manifest: {
            isEnabled: knownCondition(enabled) === true,
            ...(staticColor !== undefined ? { color: staticColor } : {}),
            ...(staticRoughness !== undefined
                ? { roughness: staticRoughness }
                : {}),
            ...(staticIntensity !== undefined
                ? { intensity: staticIntensity }
                : {}),
            hasTexture: texture !== undefined,
            albedoScaling: albedoScalingEnabled,
        },
    };
}
