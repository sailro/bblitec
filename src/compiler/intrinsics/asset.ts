import { EmissionWeakMap, writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { knownCondition } from "../values/model.js";
import { argumentAt } from "../syntax.js";
import { objectUrlMethod } from "../browser-file.js";
import type {
    CompileAsset,
    Feature,
    SplatFragmentManifest,
    Value,
} from "../types.js";
import type { AssetRegistry } from "../asset-registry.js";
import type { EntryOptions } from "../entry-options.js";
import {
    babylonLoadCpp,
    babylonLoadOptionsCpp,
} from "../../engine-operations.js";
import { stringLiteral } from "../../cpp-literals.js";
import { type HdrEnvironmentLoadOptions } from "./asset-options.js";
import type { IntrinsicCallContext } from "./context.js";
import { assetPathCpp } from "../assets.js";
import { compressedTextureUrls } from "../compressed-texture.js";
import {
    addressModeByPin,
    addressModeCppByPin,
    loadTexture2DDefaults,
    loadTexture2DSamplerCpp,
    textureFilterByPin,
} from "../../pinned-address-modes.js";
import { type TableOption } from "../table-options.js";
import { compileDynamicPackagedAsset } from "../static-fetch.js";
import { readAssetBytesSync } from "../asset-bytes-sync.js";
import {
    declaresPunctualLights,
    externalGltfResourceUri,
    gltfDocumentFromBytes,
} from "../../gltf-document.js";
import type { JsonObject } from "../../json-fields.js";
import { pinnedGltfThinInstanceSelection } from "../../pinned-gltf-feature-selection.js";
import { type ObjectValidationContext } from "../option-helpers.js";

/** Where the loader's CPU tangent retention is enabled after a glTF load. */
export const GLTF_CPU_TANGENTS_ORDER_REFUSAL =
    "CPU tangent retention must be enabled before the first glTF load.";

/** loadTexture2D's filters: the sampler rule reads them at generation. */
export const textureFilter: TableOption = {
    table: textureFilterByPin,
    refusal: "Reached texture filters support nearest and linear.",
    name: "texture filter",
    label: "texture_filter",
};

export const textureAddressMode: TableOption = {
    table: addressModeCppByPin,
    refusal:
        "Reached texture address modes support clamp-to-edge, mirror-repeat, and repeat.",
    name: "texture address mode",
    label: "address_mode",
};

/**
 * `loadTexture2D`'s settings, each the call's option or the pin's default
 * (`loadTexture2DDefaults`): the filters as the pin names them, the
 * address modes as native spellings.
 */
export interface Texture2DLoadSettings {
    minFilter: string;
    magFilter: string;
    mipMaps: boolean;
    invertY: boolean;
    srgb: boolean;
    premultiplyAlpha: boolean;
    addressModeU: string;
    addressModeV: string;
}

/** `loadTexture2D`'s settings with no options passed. */
export function defaultTexture2DLoadSettings(): Texture2DLoadSettings {
    return {
        minFilter: loadTexture2DDefaults.minFilter,
        magFilter: loadTexture2DDefaults.magFilter,
        mipMaps: loadTexture2DDefaults.mipMaps,
        invertY: loadTexture2DDefaults.invertY,
        srgb: loadTexture2DDefaults.srgb,
        premultiplyAlpha: loadTexture2DDefaults.premultiplyAlpha,
        addressModeU: `bbl::${addressModeByPin[loadTexture2DDefaults.addressModeU]}`,
        addressModeV: `bbl::${addressModeByPin[loadTexture2DDefaults.addressModeV]}`,
    };
}

/**
 * What `bbl::load_file_texture` takes after the engine: the file at
 * `pathCpp`, the sampler the settings fold to (`maxAnisotropy: allLinear ?
 * 4 : 1` and the mip filter, in `pinned-address-modes.ts` because the
 * generation-time browser texture bake replays the same call) and the
 * upload flags.
 */
export function texture2DLoadSpelling(
    pathCpp: string,
    settings: Texture2DLoadSettings,
    /** The `srgb` option the run decides, as a `bool`; `settings.srgb` otherwise. */
    srgbCpp?: string,
): string {
    const sampler = loadTexture2DSamplerCpp({
        minFilter: settings.minFilter,
        magFilter: settings.magFilter,
        mipMaps: settings.mipMaps,
        addressModeUCpp: settings.addressModeU,
        addressModeVCpp: settings.addressModeV,
    });
    return (
        `${pathCpp}, ${sampler}, ${settings.invertY ? "true" : "false"}, ` +
        `${srgbCpp ?? (settings.srgb ? "true" : "false")}, ` +
        `${settings.premultiplyAlpha ? "true" : "false"}`
    );
}

/**
 * `loadEnvironment`'s options as generation knows them: its URLs, the
 * skybox size's spelling (`std::nullopt` for the default), a run-time
 * BRDF path's spelling, its two skip flags.
 */
export interface EnvironmentLoadOptions {
    readonly groundTextureUrl: string;
    readonly skyboxUrl: string;
    readonly skyboxSize: string;
    readonly brdfUrl: string;
    readonly brdfPathCpp?: string;
    readonly skipSkybox: boolean;
    readonly skipGround: boolean;
}

/** `loadEnvironment` with no options. */
export const NO_ENVIRONMENT_OPTIONS: EnvironmentLoadOptions = {
    groundTextureUrl: "",
    skyboxUrl: "",
    skyboxSize: "std::nullopt",
    brdfUrl: "",
    skipSkybox: false,
    skipGround: false,
};

/**
 * Why `loadHdrEnvironment`'s options are not lowered, and what the refusal
 * names (the face size, the options, the call), in the order both
 * pipelines check; undefined for options they lower.
 */
export function hdrEnvironmentRefusal(options: HdrEnvironmentLoadOptions):
    | {
          readonly site: "faceSize" | "options" | "call";
          readonly message: string;
      }
    | undefined {
    const { faceSize } = options;
    if (
        !Number.isInteger(faceSize) ||
        faceSize <= 0 ||
        (faceSize & (faceSize - 1)) !== 0 ||
        faceSize > 2048
    )
        return {
            site: "faceSize",
            message: "HDR faceSize must be a power of two no larger than 2048.",
        };
    if (
        options.useCubemapSkybox &&
        (options.skyboxSize === undefined ||
            options.skyboxPosition === undefined)
    )
        return {
            site: "options",
            message:
                "Reached HDR cubemap skyboxes require explicit skyboxSize and skyboxPosition.",
        };
    if (!options.skipGround)
        return {
            site: "call",
            message:
                "Reached HDR environment lowering currently requires skipGround: true.",
        };
    return undefined;
}

/**
 * What `loadHdrEnvironment(scene, url, options)` packages, reaches and
 * calls, for options `hdrEnvironmentRefusal` admits: the one owner of its
 * rules, for the entry compiler and the IR's engine reach.
 */
export function hdrEnvironmentLoad(
    registry: Pick<AssetRegistry, "registerAsset">,
    environmentUrl: string,
    options: HdrEnvironmentLoadOptions,
): {
    readonly features: readonly Feature[];
    /** The `bbl::HdrEnvironmentOptions` value. */
    readonly options: string;
} {
    const environmentAsset = registry.registerAsset(
        environmentUrl,
        "hdr-environment",
        options.faceSize,
    );
    // Pinned load-hdr generates its 256x256 rgba16f BRDF LUT
    // with a compute pass instead of loading the bundled PNG.
    const brdfAsset = registry.registerAsset(
        "generated:pinned-ibl-brdf-lut",
        "texture",
    );
    return {
        features: [
            "environment:ibl",
            "environment:hdr",
            ...(options.useCubemapSkybox
                ? (["background:skybox"] as const)
                : []),
        ],
        options:
            `bbl::HdrEnvironmentOptions{` +
            `${assetPathCpp(environmentAsset.output)}, ` +
            `${assetPathCpp(brdfAsset.output)}, ` +
            `${options.useCubemapSkybox ? "true" : "false"}, ` +
            `${options.skyboxSize ?? "0.0"}, ` +
            `${options.skyboxPosition ?? "bbl::Vec3d{}"}}`,
    };
}

/**
 * What `loadDdsEnvironment(scene, url, { brdfUrl })` packages, reaches and
 * calls (src/loader-env/load-dds-env.ts): the prefiltered cubemap, which is
 * the IBL source itself, and the BRDF lookup table; the pin accepts
 * `skipSkybox` and `skipGround` and creates neither. The one owner of its
 * rules, for the entry compiler and the IR's engine reach.
 */
export function ddsEnvironmentLoad(
    registry: Pick<AssetRegistry, "registerAsset" | "resolveBundledAsset">,
    environmentUrl: string,
    brdfUrl: string,
): {
    readonly features: readonly Feature[];
    /** The `bbl::DdsEnvironmentOptions` value. */
    readonly options: string;
} {
    const environmentAsset = registry.registerAsset(
        environmentUrl,
        "dds-environment",
    );
    const brdfAsset = brdfUrl
        ? registry.registerAsset(
              registry.resolveBundledAsset(brdfUrl),
              "texture",
          )
        : undefined;
    return {
        features: ["environment:ibl", "environment:dds"],
        options:
            `bbl::DdsEnvironmentOptions{` +
            `${assetPathCpp(environmentAsset.output)}, ` +
            `${brdfAsset ? assetPathCpp(brdfAsset.output) : stringLiteral("")}}`,
    };
}

/**
 * What `loadEnvironment(scene, url, options)` packages, reaches and
 * calls, decided by its URLs and flags alone: the one owner of its rules,
 * for the entry compiler and the IR's engine reach.
 */
export function environmentLoad(
    registry: Pick<AssetRegistry, "registerAsset" | "resolveBundledAsset">,
    environmentUrl: string,
    options: EnvironmentLoadOptions,
): {
    readonly environmentAsset: CompileAsset;
    readonly features: readonly Feature[];
    /** Whether a DDS or `.env` skybox is visible. */
    readonly hasEnvironmentSkybox: boolean;
    /** The `bbl::EnvironmentOptions` initializer. */
    readonly initializer: string;
} {
    const environmentAsset = registry.registerAsset(
        environmentUrl,
        "environment",
    );
    const groundAsset = options.groundTextureUrl
        ? registry.registerAsset(options.groundTextureUrl, "texture")
        : undefined;
    // src/loader-env/load-env.ts treats the skybox as .env when its
    // URL matches the lighting URL or carries the .env extension,
    // and reuses the cubemap it just parsed instead of fetching a
    // DDS. That is decided by the two URLs alone, so it is decided
    // here.
    const skyboxUsesEnvironment =
        options.skyboxUrl !== "" &&
        (options.skyboxUrl === environmentUrl ||
            options.skyboxUrl.toLowerCase().endsWith(".env"));
    const skyboxAsset =
        options.skyboxUrl && !skyboxUsesEnvironment
            ? registry.registerAsset(options.skyboxUrl, "texture")
            : undefined;
    const brdfAsset = options.brdfUrl
        ? registry.registerAsset(
              registry.resolveBundledAsset(options.brdfUrl),
              "texture",
          )
        : undefined;
    const features: Feature[] = ["environment:ibl", "environment:env"];
    // The deferred builder's ground arm is `!bgOptions.skipGround`
    // alone: `buildGroundRenderable` takes the texture URL as
    // optional and falls back to a 1x1 white texel, so a scene that
    // names no ground texture and skips no ground still gets a
    // ground.
    if (!options.skipGround) features.push("background:ground");
    const hasEnvironmentSkybox = Boolean(skyboxAsset || skyboxUsesEnvironment);
    if (hasEnvironmentSkybox) features.push("background:skybox");
    // The deferred builder's own condition: a scene that names no DDS
    // or .env skybox and does not skip one gets the solid-colour cube
    // shaded from the clear colour.
    const solidSkybox = !hasEnvironmentSkybox && !options.skipSkybox;
    if (solidSkybox) features.push("background:solid-skybox");
    const path = (asset: CompileAsset | undefined): string =>
        asset ? assetPathCpp(asset.output) : stringLiteral("");
    return {
        environmentAsset,
        features,
        hasEnvironmentSkybox,
        initializer:
            `${assetPathCpp(environmentAsset.output)}, ` +
            `${path(groundAsset)}, ` +
            `${path(skyboxAsset)}, ` +
            `${options.skyboxSize}, ` +
            `${options.brdfPathCpp ?? path(brdfAsset)}, ` +
            `${skyboxUsesEnvironment ? "true" : "false"}, ` +
            `${solidSkybox ? "true" : "false"}, ` +
            `${options.skipGround ? "false" : "true"}`,
    };
}

interface AssetIntrinsicContext
    extends
        IntrinsicCallContext,
        ObjectValidationContext,
        Pick<
            LoweringServices,
            | "options"
            | "checker"
            | "symbols"
            | "dataLowerer"
            | "dataTypes"
            | "expectObjectLiteral"
            | "compileStringLiteral"
            | "compileNumber"
            | "intrinsicOptions"
            | "assetRegistry"
            | "assetPayloads"
            | "emitDiscardedValue"
            | "hasFeature"
            | "unwrap"
            | "libraryGlobal"
            | "cppString"
            | "objectProperty"
            | "compileBoolean"
            | "conditions"
            | "bindings"
            | "staticAssetUrlCandidates"
            | "sourceFiles"
            | "inlinedCallArgument"
            | "inlinedParameterArgument"
            | "reachJsData"
            | "probeEmission"
            | "runCallOverHeldData"
            | "runGenerationFunction"
            | "requireEngine"
            | "requireDefaultEngine"
            | "withRecordScopes"
            | "expectSameEngine"
            | "fail"
            | "resolveStaticExpression"
            | "expectStaticArrayLiteral"
            | "sceneManifest"
            | "handleCollections"
        > {}

/** Why a scene's splat fragment refuses where a field is not a string generation knows. */
export const SPLAT_FRAGMENT_STRINGS =
    "Splat fragments require generation-known strings.";

/**
 * A `GsShaderFragment` a scene declares, as the pin's record has it: its
 * field names, then its id, its helper functions where it has some, and
 * its fragment slots, each read when asked; any other field, or no slots,
 * refuses. Both pipelines read the record through it.
 */
export function sceneSplatFragmentManifest(
    record: {
        readonly names: readonly string[];
        readonly id: () => string;
        readonly helperFunctions: () => string | undefined;
        readonly fragmentSlots: () =>
            readonly (readonly [string, string])[] | undefined;
    },
    fail: (message: string) => never,
): SplatFragmentManifest {
    for (const name of record.names)
        if (!["id", "helperFunctions", "fragmentSlots"].includes(name))
            fail(
                "A reached GsShaderFragment carries id, helperFunctions and fragmentSlots only.",
            );
    const slots =
        record.fragmentSlots() ??
        fail("A GsShaderFragment requires id and fragmentSlots.");
    const helper = record.helperFunctions();
    return {
        kind: "scene",
        id: record.id(),
        ...(helper === undefined ? {} : { helperFunctions: helper }),
        fragmentSlots: slots.map(([slot, code]) => ({ slot, code })),
    };
}

/** Why `loadKtxTexture2D`'s suffixes refuse where they are not an array literal. */
export const KTX_SUFFIXES_LITERAL =
    "A reached loadKtxTexture2D takes its suffixes as an array " +
    "literal so generation can package the supported candidates.";

/**
 * The containers `loadKtxTexture2D(engine, baseUrl, suffixes)` fetches:
 * the native-supported suffixes in source order. Device selection is
 * deferred until upload; every possible candidate must be available
 * offline. A list with none refuses.
 */
export function ktxContainerCandidates(
    baseUrl: string,
    listed: readonly string[],
    fail: (message: string) => never,
): string[] {
    const urls = compressedTextureUrls(baseUrl, listed);
    if (urls.length === 0)
        fail(
            `A reached loadKtxTexture2D lists no native-supported block-compression suffix ` +
                `(${listed.join(", ")}); only BC and ASTC containers are supported, ` +
                "and uncompressed fallback is not represented.",
        );
    return urls;
}

/**
 * A compressed texture's load from its packaged containers: one, or the
 * candidates the device selects among; `invertY` the texture object's.
 */
export function compressedTextureLoadCpp(
    engine: string,
    paths: readonly string[],
    invertY: boolean,
): string {
    return (
        `bbl::${paths.length === 1 ? "load_compressed_texture" : "load_compressed_texture_variants"}(${engine}, ` +
        `${paths.length === 1 ? paths[0] : `{${paths.join(", ")}}`}, ` +
        `${invertY ? "true" : "false"})`
    );
}

/**
 * The first external resource the packaged glTF `source` references, which
 * the pin cannot resolve where it parses the file as raw data, with no base
 * URL (`loadGltf(engine, bytes)`); undefined for a self-contained one.
 */
export function rawGltfExternalResource(
    source: string,
    entryFileName: string,
): string | undefined {
    return externalGltfResourceUri(readAssetBytesSync(source, entryFileName));
}

/** The refusal of fetched glTF bytes referencing `external` (`rawGltfExternalResource`). */
export function rawGltfDataRefusal(external: string): string {
    return (
        `loadGltf raw data has no base URL to resolve '${external}'; ` +
        "the asset must be a GLB or use data: URIs."
    );
}

const gltfThinInstanceSelections = new EmissionWeakMap<CompileAsset, boolean>();

/** The options `loadBabylon` takes. */
export const BABYLON_LOAD_OPTIONS: readonly string[] = [
    "loadCamera",
    "loadTextures",
];
// `maxMeshes` stops the pinned loader's node pass partway through, so
// the container it returns holds fewer meshes than the file declares --
// and a scene reading the container's flattened renderables is answered
// with the record the generated loader built from every visible node.
// Accepting the option silently would hand that scene meshes the pin
// never loaded, so the two names the loader does take are named and
// anything else refuses.
export const BABYLON_LOAD_OPTIONS_REFUSAL =
    "loadBabylon takes loadCamera and loadTextures; " +
    "maxMeshes truncates the pinned loader's node " +
    "pass, which the generated loader does not.";

/**
 * One `loadBabylon` of `source`, its `loadCamera` and `loadTextures`
 * spelled as C++ booleans: the packaged file with the texture modes the
 * generated loader builds, the features it reaches, and its call.
 */
export function registerBabylonLoad(
    context: Pick<GltfContainerContext, "reachFeature"> & {
        readonly assetRegistry: Pick<AssetRegistry, "registerAsset">;
    },
    site: ts.Node,
    source: string,
    loadCamera: string,
    loadTextures: string,
): { asset: CompileAsset; cpp: (engine: string) => string } {
    const asset = context.assetRegistry.registerAsset(source, "babylon");
    const textureModes =
        knownCondition(loadTextures) === true
            ? [true]
            : knownCondition(loadTextures) === false
              ? [false]
              : [false, true];
    writable(asset).babylonTextureModes = [
        ...new Set([...(asset.babylonTextureModes ?? []), ...textureModes]),
    ];
    // The pin imports its camera parser only when `loadCamera !== false`
    // (load-babylon.ts), so a literal `false` reaches no camera factory.
    if (knownCondition(loadCamera) !== false)
        context.reachFeature("camera:free", site);
    context.reachFeature("loader:babylon", site);
    context.reachFeature("material:standard", site);
    context.reachFeature("renderer:scene", site);
    return {
        asset,
        cpp: (engine) =>
            babylonLoadCpp(
                engine,
                assetPathCpp(asset.output),
                babylonLoadOptionsCpp(loadCamera, loadTextures),
            ),
    };
}

/** What a glTF container load reads of its compilation: the entry compiler's, or the IR's engine reach. */
export interface GltfContainerContext {
    readonly assetRegistry: Pick<
        AssetRegistry,
        "registerAsset" | "recordGltfContainerLoad"
    >;
    readonly assetPayloads: ReadonlyMap<string, string>;
    readonly options: Pick<EntryOptions, "readAssetBytes" | "fileName">;
    fail(node: ts.Node, message: string): never;
    reachFeature(feature: Feature, site: ts.Node): void;
}

/** Registers one container load of `source` and reaches what its document needs. */
export function registerGltfContainer(
    context: GltfContainerContext,
    call: ts.Node,
    source: string,
): Pick<Value, "asset" | "assetContainer"> & { asset: CompileAsset } {
    const asset = context.assetRegistry.registerAsset(source, "gltf");
    const container = context.assetRegistry.recordGltfContainerLoad(asset);
    const identity = {
        asset,
        ...(container !== undefined ? { assetContainer: container } : {}),
    };
    if (!context.options.readAssetBytes) return identity;
    let instancing = gltfThinInstanceSelections.get(asset);
    if (instancing === undefined) {
        instancing = pinnedGltfThinInstanceSelection()(
            gltfContainerDocument(context, call, asset),
        );
        gltfThinInstanceSelections.set(asset, instancing);
    }
    if (instancing) context.reachFeature("mesh:thin-instances", call);
    return identity;
}

/** A glTF container's document, read from its asset's bytes (its inline payload's). */
function gltfContainerDocument(
    context: GltfContainerContext,
    call: ts.Node,
    asset: CompileAsset,
): JsonObject {
    const read = context.options.readAssetBytes;
    const document =
        read &&
        gltfDocumentFromBytes(
            read(
                context.assetPayloads.get(asset.source) ?? asset.source,
                context.options.fileName,
            ),
        );
    return (
        document ??
        context.fail(
            call,
            `Cannot read the glTF document for '${asset.source}'.`,
        )
    );
}

/** Per glTF asset, whether its container's entities are its root alone. */
const gltfSoleRoots = new EmissionWeakMap<CompileAsset, boolean>();

/** Why a container's `entities` is not read as a list, both pipelines' words. */
export const ENTITIES_LIST_REFUSALS = {
    container:
        "Reading entities as a list is lowered for a glTF container, whose entities are its synthetic root.",
    lights: "Reading container.entities as a list needs a glTF document without punctual lights: a loader that appends them has entities that are not scene nodes.",
} as const;

/**
 * Whether a glTF container's entities are its synthetic root alone: its
 * document declares no punctual lights (`declaresPunctualLights`), the
 * loader's only appended entities. Undefined where generation reads no
 * asset bytes.
 */
export function gltfEntitiesSoleRoot(
    context: GltfContainerContext,
    call: ts.Node,
    asset: CompileAsset,
): boolean | undefined {
    if (!context.options.readAssetBytes) return undefined;
    let sole = gltfSoleRoots.get(asset);
    if (sole === undefined) {
        sole = !declaresPunctualLights(
            gltfContainerDocument(context, call, asset),
        );
        gltfSoleRoots.set(asset, sole);
    }
    return sole;
}

/** Why a document generation built that names an external resource is not lowered. */
export function generatedGltfExternalRefusal(external: string): string {
    return (
        `The glTF document built at generation has no base URL to resolve '${external}'; ` +
        "it must be a GLB or use data: URIs."
    );
}

/**
 * The object URL a loader's URL argument holds: a name bound to one, or
 * `URL.createObjectURL(...)` itself.
 */
function objectUrlArgument(
    context: AssetIntrinsicContext,
    expression: ts.Expression,
): Value | undefined {
    const node = context.unwrap(expression);
    const held = ts.isIdentifier(node)
        ? context.bindings.lookupOptional(node)?.kind === "object-url"
        : ts.isCallExpression(node) &&
          objectUrlMethod(context, node.expression) === "createObjectURL";
    if (!held) return undefined;
    const value = context.compileValue(expression);
    return value.kind === "object-url" ? value : undefined;
}

/** The file a loader's URL argument names ({@link loaderFile}). */
interface LoaderFile {
    /** The C++ path the native loader reads. */
    readonly pathCpp: string;
    /** The argument is an object URL, which can fail to resolve at the call. */
    readonly objectUrl: boolean;
    /** The literal URL and its packaged asset, where the argument is one. */
    readonly literal?: { readonly url: string; readonly asset: CompileAsset };
}

/**
 * Where a loader's URL argument reads its file: the bytes an object URL
 * holds, through the native `bbl::js` function `objectUrl.reads` names,
 * once `objectUrl.demand` states what they need; the packaged file of
 * `kind` a run-time URL selects among those `packaged` matches; or the
 * packaged asset a literal URL names.
 */
function loaderFile(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    kind: "texture" | "ktx2",
    packaged: RegExp,
    objectUrl: { readonly reads: string; readonly demand: () => void },
): LoaderFile {
    const argument = argumentAt(call, 1);
    const held = objectUrlArgument(context, argument);
    if (held) {
        objectUrl.demand();
        return {
            pathCpp: `bbl::js::${objectUrl.reads}(${context.requireEngine(held, call)}, ${held.cpp})`,
            objectUrl: true,
        };
    }
    const dynamic = compileDynamicPackagedAsset(
        context,
        argument,
        kind,
        (source) => packaged.test(source),
    )?.dynamicAssetPathCpp;
    if (dynamic) return { pathCpp: dynamic, objectUrl: false };
    const url = context.compileStringLiteral(argument);
    const asset = context.assetRegistry.registerAsset(url, kind);
    return {
        pathCpp: `${assetPathCpp(asset.output)}`,
        objectUrl: false,
        literal: { url, asset },
    };
}

/**
 * `loadSkybox`'s six faces, `<base><suffix><extension>` in the pinned
 * `loadCubeTexture`'s layer order, each registered as the package's asset.
 */
export function imageSkyboxFacesCpp(
    assetRegistry: Pick<AssetRegistry, "registerAsset">,
    baseUrl: string,
    extension: string,
): string {
    const faces = ["_px", "_nx", "_py", "_ny", "_pz", "_nz"].map((suffix) =>
        assetPathCpp(
            assetRegistry.registerAsset(
                `${baseUrl}${suffix}${extension}`,
                "texture",
            ).output,
        ),
    );
    return `std::array<std::string, 6>{${faces.join(", ")}}`;
}

/**
 * `addDdsEnvironmentBackground`'s options as the native call takes them:
 * its two textures registered as the package's assets, the skybox size
 * (C++) and the noise flag.
 */
export function ddsEnvironmentBackgroundOptionsCpp(
    assetRegistry: Pick<AssetRegistry, "registerAsset">,
    options: {
        readonly groundTextureUrl: string;
        readonly skyboxUrl: string;
        readonly skyboxSize: string;
        readonly enableNoise: boolean;
    },
): string {
    const ground = assetRegistry.registerAsset(
        options.groundTextureUrl,
        "texture",
    );
    const skybox = assetRegistry.registerAsset(options.skyboxUrl, "texture");
    return (
        `bbl::DdsEnvironmentBackgroundOptions{` +
        `${assetPathCpp(ground.output)}, ${assetPathCpp(skybox.output)}, ` +
        `${options.skyboxSize}, ${options.enableNoise ? "true" : "false"}}`
    );
}
