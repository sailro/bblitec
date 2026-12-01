import type { LoweringServices } from "../lowering-services.js";
// Options shared by the .env, .dds and .hdr loader intrinsics.
import type ts from "typescript";
import { imageCodecForFileName } from "../../image-codec-manifest.js";
import {
    compileDynamicPackagedAsset,
    type StaticFetchContext,
} from "../static-fetch.js";
import {
    compileOptionalStaticBoolean,
    type StaticBooleanContext,
    compilePositiveInteger,
    type PositiveIntegerContext,
    validateObjectProperties,
    type ObjectValidationContext,
} from "../option-helpers.js";

export interface AssetOptionContext
    extends
        ObjectValidationContext,
        StaticFetchContext,
        PositiveIntegerContext,
        StaticBooleanContext,
        Pick<
            LoweringServices,
            | "expectObjectLiteral"
            | "objectProperty"
            | "compileNumber"
            | "dataLowerer"
            | "compileStringLiteral"
            | "compileVec3"
        > {}

/** `loadHdrEnvironment`'s options; its skybox's size and position as C++ where given. */
export interface HdrEnvironmentLoadOptions {
    readonly faceSize: number;
    readonly useCubemapSkybox: boolean;
    readonly skipGround: boolean;
    readonly skyboxSize?: string;
    readonly skyboxPosition?: string;
}

/** The option names `loadHdrEnvironment` takes. */
export const HDR_ENVIRONMENT_OPTION_NAMES: readonly string[] = [
    "faceSize",
    "useCubemapSkybox",
    "skipGround",
    "skyboxSize",
    "skyboxPosition",
];

/** `loadHdrEnvironment` without options: the pin's defaults. */
export const NO_HDR_ENVIRONMENT_OPTIONS: HdrEnvironmentLoadOptions = {
    faceSize: 256,
    useCubemapSkybox: false,
    skipGround: false,
};

/** The options `loadEnvironment` takes. */
export const ENVIRONMENT_OPTION_NAMES: readonly string[] = [
    "groundTextureUrl",
    "skyboxUrl",
    "skyboxSize",
    "brdfUrl",
    "skipSkybox",
    "skipGround",
];

/** The options `loadDdsEnvironment` takes. */
export const DDS_ENVIRONMENT_OPTION_NAMES: readonly string[] = [
    "brdfUrl",
    "skipSkybox",
    "skipGround",
];

export function compileEnvironmentOptions(
    context: AssetOptionContext,
    expression: ts.Expression,
): {
    groundTextureUrl: string;
    skyboxUrl: string;
    skyboxSize: string;
    brdfUrl: string;
    brdfPathCpp?: string;
    skipSkybox: boolean;
    skipGround: boolean;
} {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        ENVIRONMENT_OPTION_NAMES,
        "Reached environment options support groundTextureUrl, skyboxUrl, skyboxSize, brdfUrl, skipSkybox, and skipGround.",
    );
    const groundTextureUrl = context.objectProperty(object, "groundTextureUrl");
    const skyboxUrl = context.objectProperty(object, "skyboxUrl");
    const skyboxSize = context.objectProperty(object, "skyboxSize");
    const brdfUrl = context.objectProperty(object, "brdfUrl");
    const brdfPathCpp = brdfUrl
        ? compileDynamicPackagedAsset(
              context,
              brdfUrl,
              "texture",
              (source) => imageCodecForFileName(source) !== undefined,
          )?.dynamicAssetPathCpp
        : undefined;
    // `skipSkybox` and `skipGround` decide whether `loadEnvironment`'s
    // deferred builder pushes a background renderable at all, so they are
    // read rather than tolerated: the solid-colour skybox is what a scene
    // gets when it sets neither.
    const skipFlag = (name: "skipSkybox" | "skipGround"): boolean =>
        compileOptionalStaticBoolean(
            context,
            context.objectProperty(object, name),
            false,
            name,
        );
    return {
        groundTextureUrl: groundTextureUrl
            ? context.compileStringLiteral(groundTextureUrl)
            : "",
        skyboxUrl: skyboxUrl ? context.compileStringLiteral(skyboxUrl) : "",
        skyboxSize: skyboxSize
            ? `bbl::js::Nullable<double>{${context.dataLowerer.compileForSink(skyboxSize, { kind: "optional", inner: { kind: "number" } })}}.to_optional()`
            : "std::nullopt",
        brdfUrl:
            brdfUrl && !brdfPathCpp
                ? context.compileStringLiteral(brdfUrl)
                : "",
        ...(brdfPathCpp ? { brdfPathCpp } : {}),
        skipSkybox: skipFlag("skipSkybox"),
        skipGround: skipFlag("skipGround"),
    };
}

/**
 * `addDdsEnvironmentBackground`'s own options.
 *
 * Every member but `enableNoise` is required upstream, so there is no
 * "omitted" arm to fold: the two URLs and the size are read straight
 * through, and the size keeps the caller's value rather than the `.env`
 * loader's zero-means-default spelling, because `computeSceneSize` is
 * handed it as `userSkyboxSize` with no default of its own on this path.
 */
export const DDS_ENVIRONMENT_BACKGROUND_OPTIONS = {
    names: ["groundTextureUrl", "skyboxUrl", "skyboxSize", "enableNoise"],
    refusal:
        "DDS environment background options support groundTextureUrl, skyboxUrl, skyboxSize, and enableNoise.",
    required: (name: string): string =>
        `addDdsEnvironmentBackground requires ${name}.`,
    /** The pin's own default, which every `loadEnvironment` background carries too. */
    enableNoise: true,
} as const;

export function compileDdsEnvironmentBackgroundOptions(
    context: AssetOptionContext,
    expression: ts.Expression,
): {
    groundTextureUrl: string;
    skyboxUrl: string;
    skyboxSize: string;
    enableNoise: boolean;
} {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        DDS_ENVIRONMENT_BACKGROUND_OPTIONS.names,
        DDS_ENVIRONMENT_BACKGROUND_OPTIONS.refusal,
    );
    const required = (name: string): ts.Expression => {
        const property = context.objectProperty(object, name);
        if (!property) {
            context.fail(
                object,
                DDS_ENVIRONMENT_BACKGROUND_OPTIONS.required(name),
            );
        }
        return property;
    };
    return {
        groundTextureUrl: context.compileStringLiteral(
            required("groundTextureUrl"),
        ),
        skyboxUrl: context.compileStringLiteral(required("skyboxUrl")),
        skyboxSize: context.compileNumber(required("skyboxSize"), "double"),
        // The pin's own default, which is also what every `loadEnvironment`
        // background carries: `enableNoise = true` on both builders.
        enableNoise: compileOptionalStaticBoolean(
            context,
            context.objectProperty(object, "enableNoise"),
            DDS_ENVIRONMENT_BACKGROUND_OPTIONS.enableNoise,
            "enableNoise",
        ),
    };
}

/**
 * `loadDdsEnvironment` takes a required `brdfUrl` plus `skipSkybox` and
 * `skipGround`, which it accepts and never acts on — it creates neither.
 * The native DDS loader has the same contract, so the skip flags need no
 * emitted state but remain valid options at the source boundary.
 */
export function compileDdsEnvironmentOptions(
    context: AssetOptionContext,
    expression: ts.Expression,
): string {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        DDS_ENVIRONMENT_OPTION_NAMES,
        "DDS environment options support brdfUrl, skipSkybox, and skipGround.",
    );
    const brdfUrl = context.objectProperty(object, "brdfUrl");
    return brdfUrl ? context.compileStringLiteral(brdfUrl) : "";
}

/**
 * `loadHdrEnvironment`'s options as `hdrEnvironmentRefusal` judges them,
 * and the face size's expression, which its refusal names.
 */
export function compileHdrEnvironmentOptions(
    context: AssetOptionContext,
    expression: ts.Expression,
): {
    readonly options: HdrEnvironmentLoadOptions;
    readonly faceSize: ts.Expression | undefined;
} {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        HDR_ENVIRONMENT_OPTION_NAMES,
        "HDR environment options support faceSize, cubemap skybox, ground skipping, skybox size, and skybox position.",
    );
    const faceSizeExpression = context.objectProperty(object, "faceSize");
    const faceSize = faceSizeExpression
        ? Number(
              compilePositiveInteger(context, faceSizeExpression).slice(0, -1),
          )
        : NO_HDR_ENVIRONMENT_OPTIONS.faceSize;
    const useCubemapSkybox = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "useCubemapSkybox"),
        false,
    );
    const skipGround = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "skipGround"),
        false,
    );
    const skyboxSize = context.objectProperty(object, "skyboxSize");
    const skyboxPosition = context.objectProperty(object, "skyboxPosition");
    return {
        options: {
            faceSize,
            useCubemapSkybox,
            skipGround,
            ...(skyboxSize
                ? { skyboxSize: context.compileNumber(skyboxSize, "double") }
                : {}),
            ...(skyboxPosition
                ? {
                      skyboxPosition: context.compileVec3(
                          skyboxPosition,
                          "double",
                      ),
                  }
                : {}),
        },
        faceSize: faceSizeExpression,
    };
}
