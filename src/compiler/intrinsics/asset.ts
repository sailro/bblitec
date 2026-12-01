import {
    EmissionMap,
    EmissionWeakMap,
    writable,
} from "../emission-transaction.js";
import { compileAssetDecoderConfiguration } from "../asset-decoders.js";
import type { LoweringServices } from "../lowering-services.js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { absenceOf, knownCondition } from "../values/model.js";
import { argumentAt, propertyKey } from "../syntax.js";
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
    ENGINE_OPERATIONS,
    babylonLoadCpp,
    babylonLoadOptionsCpp,
    gltfLoadCpp,
} from "../../engine-operations.js";
import { stringLiteral } from "../../cpp-literals.js";
import {
    NO_HDR_ENVIRONMENT_OPTIONS,
    type HdrEnvironmentLoadOptions,
} from "./asset-options.js";
import type { IntrinsicCallContext } from "./context.js";
import { assetPathCpp, splatContainerByLoader } from "../assets.js";
import { compressedTextureUrls } from "../compressed-texture.js";
import { isSplatFragmentExport } from "../../pinned-splat-fragments.js";
import {
    addressModeByPin,
    addressModeCppByPin,
    loadTexture2DDefaults,
    loadTexture2DOptionFields,
    loadTexture2DSamplerCpp,
    pinnedAddressMode,
    pinnedTextureFilter,
    textureFilterByPin,
    type PinnedAddressMode,
} from "../../pinned-address-modes.js";
import type { Texture2DOptions } from "@babylonjs/lite";
import { unlessRuntimeValue } from "../compile-error.js";
import {
    compileTableOption,
    staticTableOption,
    type TableOption,
} from "../table-options.js";
import { compileDynamicPackagedAsset } from "../static-fetch.js";
import { readAssetBytesSync } from "../asset-bytes-sync.js";
import { localAssetPath } from "../../asset-source.js";
import {
    knownDescriptorElements,
    knownDescriptorProperties,
    requireStableRetainedDescriptor,
} from "../retained-descriptor.js";
import {
    declaresPunctualLights,
    externalGltfResourceUri,
    externalGltfResourceUris,
    gltfDocumentFromBytes,
} from "../../gltf-document.js";
import type { JsonObject } from "../../json-fields.js";
import { pinnedGltfThinInstanceSelection } from "../../pinned-gltf-feature-selection.js";
import {
    validateObjectProperties,
    type ObjectValidationContext,
} from "../option-helpers.js";
import { valueKindOf } from "../type-facts.js";
import { texture2DFromRecord } from "../data-sinks/resources.js";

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
        `${settings.srgb ? "true" : "false"}, ` +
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
export function hdrEnvironmentRefusal(
    options: HdrEnvironmentLoadOptions,
):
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

export interface AssetIntrinsicContext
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

/**
 * The `GsShaderFragment` records a `loadSplat` call's third argument names.
 *
 * A plugin is plain data upstream, and the two shapes a scene writes are
 * the two the pin exposes: one of `gs-depth-fragments.ts`'s own exports, or
 * a record the scene declares. The first travels as its export name, so the
 * module that owns it is the one that answers what it contains.
 */
function compileSplatFragments(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): SplatFragmentManifest[] {
    const site = argumentAt(call, 2);
    const list = context.compileValue(site);
    const elements = knownDescriptorElements(list);
    if (!elements)
        return context.fail(
            site,
            "Splat fragments require a generation-known list.",
        );
    requireStableRetainedDescriptor(
        context,
        list,
        site,
        call,
        (value) => value.kind === "splat-fragment" && !!value.splatFragment,
    );
    return elements.map((value) => {
        if (value.kind === "splat-fragment" && value.splatFragment) {
            return value.splatFragment;
        }
        return sceneSplatFragment(context, value, site);
    });
}

/** One `{ id, helperFunctions?, fragmentSlots }` a scene declared, its fields as generation knows them. */
function sceneSplatFragment(
    context: AssetIntrinsicContext,
    value: Value,
    site: ts.Expression,
): SplatFragmentManifest {
    const fields = knownDescriptorProperties(context, value, site);
    const string = (value: Value | undefined): string => {
        if (value?.staticString === undefined)
            return context.fail(site, SPLAT_FRAGMENT_STRINGS);
        return value.staticString;
    };
    const helper = fields.helperFunctions;
    return sceneSplatFragmentManifest(
        {
            names: Object.keys(fields),
            id: () => string(fields.id),
            helperFunctions: () =>
                helper && absenceOf(helper) !== "undefined"
                    ? string(helper)
                    : undefined,
            fragmentSlots: () =>
                fields.fragmentSlots &&
                Object.entries(
                    knownDescriptorProperties(
                        context,
                        fields.fragmentSlots,
                        site,
                    ),
                ).map(([slot, code]) => [slot, string(code)] as const),
        },
        (message) => context.fail(site, message),
    );
}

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

/**
 * A pinned Gaussian-splat shader plugin a scene imports by name.
 *
 * Upstream models one as a value — `{ id, helperFunctions?, fragmentSlots }`
 * — and `applyGsFragments` splices whichever records the `loadSplat` call
 * carried, so what the identifier holds here is the export's own name.
 * Generation reads that export out of the module that owns it; nothing about
 * the plugin reaches run time, which is why the value has no native
 * expression.
 */
export function compileAssetConstant(importedName: string): Value | undefined {
    if (!isSplatFragmentExport(importedName)) return undefined;
    return {
        kind: "splat-fragment",
        cpp: "",
        staticString: importedName,
        splatFragment: { kind: "pinned", exportName: importedName },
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

/** The containers `loadKtxTexture2D(engine, baseUrl, suffixes)` fetches (`ktxContainerCandidates`). */
function ktxContainerUrls(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    baseUrl: string,
): string[] {
    const suffixes = context.unwrap(argumentAt(call, 2));
    if (!ts.isArrayLiteralExpression(suffixes)) {
        context.fail(argumentAt(call, 2), KTX_SUFFIXES_LITERAL);
    }
    const listed = suffixes.elements.map((element) =>
        context.compileStringLiteral(element),
    );
    return ktxContainerCandidates(baseUrl, listed, (message) =>
        context.fail(argumentAt(call, 2), message),
    );
}

export function compileAssetIntrinsic(
    context: AssetIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    return assetIntrinsicHandlers.get(importedName)?.(context, call);
}

/**
 * `acquireTexture`/`releaseTexture`: the browser pool counts ownership of
 * the record's `texture`. Native retains the CPU texture record and lets
 * each backend count its uploaded bindings, so the source-level top-up/drop
 * has no additional native lifetime operation. A record over a render
 * target's colour acquires the colour texture its `texture` reads; a
 * release may destroy that attachment, which native target ownership does
 * not represent.
 */
function compileTextureOwnership(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    release: boolean,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const argument = argumentAt(call, 0);
    const given = context.compileValue(argument);
    const texture = texture2DFromRecord(context, given, argument) ?? given;
    if (texture.kind === "render-texture" && given.kind === "record") {
        if (release)
            context.fail(
                argument,
                "releaseTexture over a Texture2D record of a render target's " +
                    "colour may destroy the target's attachment, which native " +
                    "target ownership does not represent.",
            );
        if (!given.recordGetters?.texture && !given.recordProperties?.texture)
            context.fail(
                argument,
                "acquireTexture counts the record's `texture`; this record " +
                    "over a render target's colour states none.",
            );
        return { kind: "void", cpp: "" };
    }
    context.expectKind(texture, "texture", argument);
    return { kind: "void", cpp: "" };
}

function compileGetContainerMeshes(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const argument = context.unwrap(argumentAt(call, 0));
    if (ts.isObjectLiteralExpression(argument))
        return compileNodeContainerMeshes(context, argument, call);
    const container = context.compileValue(argumentAt(call, 0));
    return context.handleCollections.assetMeshCollection(container, call);
}

/**
 * `getContainerMeshes({ entities })`: a container built in code over
 * retained scene nodes. The pin's walk runs natively over their live
 * `children`, so it sees the hierarchy as it stands at the call.
 */
function compileNodeContainerMeshes(
    context: AssetIntrinsicContext,
    literal: ts.ObjectLiteralExpression,
    call: ts.CallExpression,
): Value {
    const entities = context.objectProperty(literal, "entities");
    if (!entities || literal.properties.length !== 1) {
        return context.fail(
            literal,
            "A container literal passed to getContainerMeshes names only its entities.",
        );
    }
    const nodes = context.dataLowerer.compileForSink(entities, {
        kind: "vector",
        element: { kind: "handle", handle: "scene-node" },
    });
    const engineCpp = context.requireDefaultEngine(call);
    context.reachFeature("scene:node-transforms", call);
    return {
        kind: "data",
        engineCpp,
        cpp: `bbl::container_meshes(${engineCpp}, ${nodes})`,
        dataType: {
            kind: "vector",
            element: { kind: "handle", handle: "mesh" },
        },
        freshData: true,
    };
}

/**
 * The packaged file `loadGltf(engine, bytes)` parses when `bytes` is the
 * `arrayBuffer()` of a generation-time `fetch` response. The pin parses raw
 * data as it parses the URL's bytes but with no base URL, so the asset must be
 * self-contained; one referencing an external buffer or image refuses where
 * the pin's loader would fail. Undefined for a string source.
 */
function fetchedGltfSource(
    context: AssetIntrinsicContext,
    expression: ts.Expression,
): string | undefined {
    const type = context.checker.getTypeAtLocation(expression);
    if (valueKindOf(type) === "string") return undefined;
    // The bytes' own carrier, read in a probe that leaves no trace: the
    // loader packages the file itself, not the response's opaque copy.
    const bytes = context.probeEmission(
        () => context.compileValue(expression),
        () => false,
    );
    let read = context.unwrap(expression);
    while (ts.isAwaitExpression(read)) read = context.unwrap(read.expression);
    const sources =
        bytes.fetchedBytes?.expression === read
            ? bytes.fetchedBytes.sources
            : undefined;
    if (!sources) {
        context.fail(
            expression,
            "loadGltf raw data must be the arrayBuffer() of a generation-time fetch response.",
        );
    }
    const [source, ...others] = sources;
    if (source === undefined || others.length > 0) {
        context.fail(
            expression,
            "loadGltf raw data must come from one packaged fetch URL.",
        );
    }
    const external = rawGltfExternalResource(source, context.options.fileName);
    if (external !== undefined) {
        context.fail(expression, rawGltfDataRefusal(external));
    }
    return source;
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

/**
 * Whether a local glTF document and the buffers and images it fetches beside
 * itself are all present: one missing fails its load in the pin (the fetch
 * rejects), so it is no document a runtime URL can select.
 */
function gltfResourcesReadable(source: string, entryFileName: string): boolean {
    const document = localAssetPath(source, resolve(entryFileName));
    if (!document) return true;
    try {
        return externalGltfResourceUris(readFileSync(document)).every((uri) =>
            existsSync(join(dirname(document), decodeURIComponent(uri))),
        );
    } catch {
        return false;
    }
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

/** `loadGltf`'s value: the container load of `pathCpp` (a promise in a realm). */
function gltfLoadValue(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    engine: Value,
    pathCpp: string,
    identity: Pick<Value, "asset" | "assetContainer" | "assetKind">,
): Value {
    for (const feature of ENGINE_OPERATIONS.loadGltf.features)
        context.reachFeature(feature, call);
    const cameras = context.hasFeature("loader:gltf-cameras");
    const result: Value = {
        kind: "asset",
        cpp: gltfLoadCpp(engine.cpp, pathCpp, cameras),
        engineCpp: engine.engineCpp ?? engine.cpp,
        ...identity,
        assetRootState: { reparented: false },
    };
    return context.options.workers
        ? {
              kind: "promise",
              cpp: `bbl::pal::load_realm_gltf${cameras ? "<true>" : ""}(${engine.cpp}, ${pathCpp})`,
              promiseType: "bbl::AssetHandle",
              promiseResult: result,
          }
        : result;
}

/** Why a document generation built that names an external resource is not lowered. */
export function generatedGltfExternalRefusal(external: string): string {
    return (
        `The glTF document built at generation has no base URL to resolve '${external}'; ` +
        "it must be a GLB or use data: URIs."
    );
}

/**
 * `loadGltf(engine, blob)` over a document generation built (`data:` URL),
 * parsed as the pin parses raw data: with no base URL, so it must be
 * self-contained.
 */
export function compileGeneratedGltfLoad(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    engine: Value,
    document: string,
): Value {
    const external = rawGltfExternalResource(
        document,
        context.options.fileName,
    );
    if (external !== undefined)
        context.fail(call, generatedGltfExternalRefusal(external));
    const identity = registerGltfContainer(context, call, document);
    return gltfLoadValue(
        context,
        call,
        engine,
        `${assetPathCpp(identity.asset.output)}`,
        identity,
    );
}

function compileLoadGltf(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const fetched = fetchedGltfSource(context, argumentAt(call, 1));
    const dynamic =
        fetched === undefined
            ? compileDynamicPackagedAsset(
                  context,
                  argumentAt(call, 1),
                  "gltf",
                  (file) =>
                      /\.(?:glb|gltf)(?:[?#]|$)/i.test(file) &&
                      gltfResourcesReadable(file, context.options.fileName),
              )
            : undefined;
    // A runtime URL selects among the packaged documents its inference
    // finds; each container announces its own rows through the loader's
    // path-keyed profile table.
    if (dynamic?.dynamicAssetPathCpp !== undefined) {
        for (const source of dynamic.packagedSources ?? [])
            registerGltfContainer(context, call, source);
        context.sceneManifest.recordProfiledGltfLoads();
        return gltfLoadValue(
            context,
            call,
            engine,
            dynamic.dynamicAssetPathCpp,
            { assetKind: "gltf" },
        );
    }
    const identity = registerGltfContainer(
        context,
        call,
        fetched ?? context.compileStringLiteral(argumentAt(call, 1)),
    );
    return gltfLoadValue(
        context,
        call,
        engine,
        `${assetPathCpp(identity.asset.output)}`,
        identity,
    );
}

function compileLoadSplat(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `loadSplat(scene, url, fragments?)`. The third parameter is
    // the pin's own opt-in for splat shader plugins: with none the
    // stock module composes and the mangling table upstream inlines
    // for them tree-shakes away, with some the pin's own splicer
    // builds the module at generation.
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const source = context.compileStringLiteral(argumentAt(call, 1));
    const asset = context.assetRegistry.registerAsset(source, "splat");
    if (call.arguments.length === 3) {
        context.sceneManifest.recordSplatFragments(
            compileSplatFragments(context, call),
            call,
        );
    }
    // A splat cloud is a scene renderable -- upstream pushes it onto
    // the SceneContext's own `_renderables` -- so it reaches the
    // scene renderer the way a loaded glTF does. Nothing here needs
    // any material family.
    for (const feature of ENGINE_OPERATIONS.loadSplat.features)
        context.reachFeature(feature, call);
    const engine = context.requireEngine(scene, argumentAt(call, 0));
    return {
        kind: "splat-mesh",
        cpp: ENGINE_OPERATIONS.loadSplat.spell(engine, [
            scene.cpp,
            assetPathCpp(asset.output),
        ]),
        engineCpp: engine,
        asset,
    };
}

function compileLoadSPZ(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    importedName: "loadSPZ" | "loadSOG",
): Value | undefined {
    // `loadSPZ(scene, url)` and `loadSOG(scene, url)`, the pin's
    // second and third splat entry points. Each takes a different
    // container -- SPZ is a gzip stream the loader inflates through
    // `DecompressionStream`, SOG a ZIP of WebPs it unzips and decodes
    // through a canvas -- and each ends by writing a half turn about X
    // on the cloud it attached. Neither takes the shader-plugin
    // parameter `loadSplat` does.
    //
    // Generation runs whichever loader the call names over the
    // fetched bytes (`src/splat-packager.ts`), the SOG one in the
    // browser its decode belongs to, so what is left at either call is
    // the same registration `loadSplat` performs. It is written once:
    // the container row (`SPLAT_CONTAINERS`) carries the three names
    // the two calls differ in.
    //
    // The two labels above are that table's own loader names, which
    // is what makes the lookup total.
    const container = splatContainerByLoader(importedName)!;
    context.expectArgumentCount(call, 2, 2);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const source = context.compileStringLiteral(argumentAt(call, 1));
    const asset = context.assetRegistry.registerAsset(source, container.kind);
    // The entry point's own feature, reached at the call the way
    // `loader:splat-bake` is: it selects the emitted entry point
    // below, so the call and the definition it names have one gate
    // rather than two that could disagree.
    const operation = ENGINE_OPERATIONS[importedName];
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    return {
        kind: "splat-mesh",
        cpp: operation.spell("", [scene.cpp, assetPathCpp(asset.output)]),
        engineCpp: context.requireEngine(scene, argumentAt(call, 0)),
        asset,
    };
}

function compileBakeCurrentTransformIntoVertices(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/mesh/GaussianSplatting/gaussian-splatting-bake.ts. The pin
    // reads the cloud's own world matrix, rewrites every row through
    // it, hands the result to `updateData`, and resets the TRS; each
    // of those is lowered from its own declaration and the emitted
    // entry point is where they meet.
    //
    // Reaching it is what makes the loader retain the row buffer:
    // upstream keeps it on every cloud, and this port keeps it for a
    // scene that reads it back.
    context.expectArgumentCount(call, 1, 1);
    const splat = context.compileValue(argumentAt(call, 0));
    context.expectKind(splat, "splat-mesh", argumentAt(call, 0));
    const operation = ENGINE_OPERATIONS.bakeCurrentTransformIntoVertices;
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: operation.spell(context.requireEngine(splat, call), [splat.cpp]),
    };
}

function compileSelectVariant(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/loader-gltf/material-variants.ts: `selectVariant` restores
    // every original material and then applies the chosen variant's
    // mapped entries. The reached shape is one static selection made
    // before the container is added to the scene, so generation
    // resolves the material each mapped primitive draws with and the
    // call itself emits nothing — the pin's run-time variant table
    // has no reached mutation to serve.
    context.expectArgumentCount(call, 2, 2);
    const container = context.compileValue(argumentAt(call, 0));
    context.expectKind(container, "asset", argumentAt(call, 0));
    if (container.asset?.kind !== "gltf") {
        context.fail(
            argumentAt(call, 0),
            "selectVariant requires the container a glTF load returned.",
        );
    }
    context.assetRegistry.selectGltfVariant(
        container.asset,
        context.compileStringLiteral(argumentAt(call, 1)),
        call,
    );
    context.reachFeature("loader:gltf-variants", call);
    return { kind: "void", cpp: "" };
}

function compileEnableGltfCameras(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 0, 0);
    context.assetRegistry.enableGltfCameras(call);
    return { kind: "void", cpp: "" };
}

function compileLoadBabylon(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const source = context.compileStringLiteral(argumentAt(call, 1));
    let loadCamera = "true",
        loadTextures = "true";
    if (call.arguments[2]) {
        validateObjectProperties(
            context,
            context.expectObjectLiteral(call.arguments[2]),
            BABYLON_LOAD_OPTIONS,
            BABYLON_LOAD_OPTIONS_REFUSAL,
        );
        const options = context.expectObjectLiteral(call.arguments[2]);
        const camera = context.objectProperty(options, "loadCamera");
        const textures = context.objectProperty(options, "loadTextures");
        if (camera) loadCamera = context.compileBoolean(camera);
        if (textures) loadTextures = context.compileBoolean(textures);
    }
    const load = registerBabylonLoad(
        context,
        call,
        source,
        loadCamera,
        loadTextures,
    );
    const asset = load.asset;
    return {
        kind: "asset",
        cpp: load.cpp(engine.cpp),
        engineCpp: engine.engineCpp ?? engine.cpp,
        // The container's own materialized document, as `loadGltf`
        // carries it. It is what lets a later read ask this
        // container -- rather than glTF containers in general --
        // whether the generated loader's mesh record IS its
        // flattened entity hierarchy.
        asset,
    };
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

function compileLoadTexture2D(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    // An object URL's image is the bytes the URL holds.
    const file = loaderFile(
        context,
        call,
        "texture",
        /\.(?:png|jpe?g|webp)(?:[?#]|$)/i,
        {
            reads: "object_url_image",
            demand: () => context.reachFeature("image:packaged-bytes", call),
        },
    );
    // The pin's own option defaults live in
    // `pinned-address-modes.ts`, beside the sampler rule the browser
    // texture bake shares. Mip sampling clamps to the base level
    // when mipMaps is false, matching the pinned nearest mip filter.
    const settings = defaultTexture2DLoadSettings();
    // The options the call passed, as the pin's own `Texture2DOptions`, kept
    // when every one is known at generation, for a generation-time replay
    // of this load (`processAreaLightTexture`).
    let loaderOptions: Texture2DOptions | undefined = {};
    const recordOption = <Name extends keyof Texture2DOptions>(
        name: Name,
        value: Texture2DOptions[Name] | undefined,
    ): void => {
        if (value === undefined) loaderOptions = undefined;
        else if (loaderOptions) loaderOptions[name] = value;
    };
    // An option `compileTableOption` already resolved and checked, read
    // back as its generation-known spelling.
    const staticAddressMode = (
        expression: ts.Expression,
    ): PinnedAddressMode | undefined => {
        const key = unlessRuntimeValue(() =>
            context.compileStringLiteral(expression),
        );
        return key === undefined ? undefined : pinnedAddressMode(key);
    };
    if (call.arguments[2]) {
        const options = context.expectObjectLiteral(call.arguments[2]);
        for (const property of context.objectProperties(options)) {
            const name = property.name && propertyKey(property.name);
            if (!loadTexture2DOptionFields.includes(name ?? "")) {
                context.fail(
                    property,
                    "Reached loadTexture2D options support srgb, invertY, premultiplyAlpha, mipMaps, minFilter, magFilter, addressModeU, and addressModeV.",
                );
            }
        }
        const minExpression = context.objectProperty(options, "minFilter");
        if (minExpression) {
            settings.minFilter = staticTableOption(
                context,
                textureFilter,
                minExpression,
            );
            recordOption("minFilter", pinnedTextureFilter(settings.minFilter));
        }
        const magExpression = context.objectProperty(options, "magFilter");
        if (magExpression) {
            settings.magFilter = staticTableOption(
                context,
                textureFilter,
                magExpression,
            );
            recordOption("magFilter", pinnedTextureFilter(settings.magFilter));
        }
        const addressUExpression = context.objectProperty(
            options,
            "addressModeU",
        );
        if (addressUExpression) {
            settings.addressModeU = compileTableOption(
                context,
                textureAddressMode,
                addressUExpression,
            );
            recordOption("addressModeU", staticAddressMode(addressUExpression));
        }
        const addressVExpression = context.objectProperty(
            options,
            "addressModeV",
        );
        if (addressVExpression) {
            settings.addressModeV = compileTableOption(
                context,
                textureAddressMode,
                addressVExpression,
            );
            recordOption("addressModeV", staticAddressMode(addressVExpression));
        }
        const booleanOption = (
            name: "mipMaps" | "invertY" | "srgb" | "premultiplyAlpha",
        ): boolean | undefined => {
            const expression = context.objectProperty(options, name);
            if (!expression) return undefined;
            const known = knownCondition(context.compileBoolean(expression));
            recordOption(name, known);
            return known === true;
        };
        settings.mipMaps = booleanOption("mipMaps") ?? settings.mipMaps;
        settings.invertY = booleanOption("invertY") ?? settings.invertY;
        settings.srgb = booleanOption("srgb") ?? settings.srgb;
        settings.premultiplyAlpha =
            booleanOption("premultiplyAlpha") ?? settings.premultiplyAlpha;
    }
    for (const feature of ENGINE_OPERATIONS.loadTexture2D.features)
        context.reachFeature(feature, call);
    const loadArguments = `${engine.cpp}, ${texture2DLoadSpelling(file.pathCpp, settings)}`;
    const texture: Value = {
        kind: "texture",
        textureStorage: "file",
        // The texture-OBJECT `invertY`, which `loadTexture2D` never
        // sets: its own option drives the flipped upload copy
        // instead (texture-2d.ts). Stated rather than left absent
        // because composition reads it -- the PBR lightmap arm
        // folds it against `uAng`.
        textureObjectInvertY: false,
        cpp: ENGINE_OPERATIONS.loadTexture2D.spell(engine.cpp, [
            engine.cpp,
            texture2DLoadSpelling(file.pathCpp, settings),
        ]),
        textureFile: {
            ...(file.literal === undefined
                ? {}
                : {
                      source: file.literal.url.startsWith("data:")
                          ? file.literal.url
                          : file.literal.asset.source,
                      entryFileName: context.options.fileName,
                      ...(loaderOptions ? { loaderOptions } : {}),
                  }),
        },
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
    return context.options.workers
        ? realmTextureLoad(
              context,
              call,
              texture,
              `bbl::pal::load_realm_file_texture(${loadArguments})`,
              file.objectUrl,
          )
        : texture;
}

/**
 * A texture load in a realm, which keeps servicing its tasks while the load
 * runs, as the pin's fetch and decode do: the promise `loadCpp` returns
 * settles with the stored record an awaited load owns. A source that can
 * fail to resolve at the call (`resolvesAtCall`: a revoked object URL, bytes
 * no packaged image matches) rejects that promise.
 */
function realmTextureLoad(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    texture: Value<"texture">,
    loadCpp: string,
    resolvesAtCall: boolean,
): Value {
    const stored = { kind: "handle", handle: "texture" } as const;
    return {
        kind: "promise",
        cpp: resolvesAtCall
            ? `bbl::pal::rejecting_load([&] { return ${loadCpp}; })`
            : loadCpp,
        promiseType: context.dataTypes.cppType(stored),
        promiseResult: {
            ...texture,
            cpp: context.dataLowerer.compileKnownValueForSink(
                texture,
                stored,
                call,
            ),
            dataType: stored,
            textureStorage: "stored",
        },
    };
}

function compileLoadKtxTexture2D(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
    importedName: "loadKtxTexture2D" | "loadBasisTexture2D",
): Value | undefined {
    // Both loaders end at the same native reader: the container's
    // blocks and its own mip chain. What differs is where the
    // container comes from — ordered device-selected KTX candidates,
    // or a `.basis` file the pin's
    // own loader transcodes at generation — and the texture-OBJECT
    // `invertY`, which `uploadCompressed` leaves unset and
    // `basis-loader.ts` sets. Neither takes the sampler options
    // upstream resolves against defaults no reached call moves, so
    // an options argument refuses rather than shipping an
    // unmeasured sampler.
    const basis = importedName === "loadBasisTexture2D";
    context.expectArgumentCount(call, basis ? 2 : 3, basis ? 2 : 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const url = context.compileStringLiteral(argumentAt(call, 1));
    const assets = basis
        ? [context.assetRegistry.registerAsset(url, "basis")]
        : ktxContainerUrls(context, call, url).map((candidate) =>
              context.assetRegistry.registerAsset(candidate, "texture"),
          );
    const paths = assets.map((asset) => `${assetPathCpp(asset.output)}`);
    context.reachFeature("texture:compressed", call);
    return {
        kind: "texture",
        textureStorage: "file",
        // The same texture-OBJECT property, which is exactly what
        // separates these two loaders (`uploadCompressed` leaves it
        // unset, `basis-loader.ts` sets it).
        textureObjectInvertY: basis,
        cpp: compressedTextureLoadCpp(engine.cpp, paths, basis),
        textureFile: {},
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
}

function compileLoadKtx2Texture2D(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    // An object URL's bytes select, by content, the chain generation
    // transcoded from the same bytes in a packaged file; a runtime URL
    // selects among the packaged containers its inference finds, as
    // `loadTexture2D`'s does.
    const file = loaderFile(context, call, "ktx2", /\.ktx2(?:[?#]|$)/i, {
        reads: "object_url_ktx2_path",
        demand: () => context.assetRegistry.demandContentImages(),
    });
    const srgb = call.arguments[2]
        ? context.conditions.compileCondition(call.arguments[2])
        : "false";
    context.reachFeature("texture:compressed", call);
    context.reachFeature("texture:ktx2", call);
    const loadArguments = `${engine.cpp}, ${file.pathCpp}, ${srgb}`;
    const texture: Value = {
        kind: "texture",
        textureStorage: "file",
        textureObjectInvertY: true,
        cpp: `bbl::load_ktx2_texture(${loadArguments})`,
        textureFile: {},
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
    return context.options.workers
        ? realmTextureLoad(
              context,
              call,
              texture,
              `bbl::pal::load_realm_ktx2_texture(${loadArguments})`,
              file.objectUrl,
          )
        : texture;
}

function compileLoadSkybox(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 4);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const faces = imageSkyboxFacesCpp(
        context.assetRegistry,
        context.compileStringLiteral(argumentAt(call, 1)),
        context.compileStringLiteral(argumentAt(call, 2)),
    );
    const size = call.arguments[3]
        ? context.compileNumber(call.arguments[3], "double")
        : undefined;
    const operation = ENGINE_OPERATIONS.loadSkybox;
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: operation.spell(scene.cpp, [scene.cpp, faces, undefined, size]),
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

function compileLoadEnvironment(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const load = environmentLoad(
        context.assetRegistry,
        context.compileStringLiteral(argumentAt(call, 1)),
        call.arguments[2]
            ? context.intrinsicOptions.compileEnvironmentOptions(
                  call.arguments[2],
              )
            : NO_ENVIRONMENT_OPTIONS,
    );
    for (const feature of load.features) context.reachFeature(feature, call);
    const { environmentAsset, hasEnvironmentSkybox } = load;
    if (hasEnvironmentSkybox && scene.sceneEnvironmentState!.rotationSet) {
        context.fail(
            call,
            "Loading a visible environment skybox after setEnvironmentRotation requires native skybox rotation support.",
        );
    }
    writable(scene.sceneEnvironmentState!).hasTexturedSkybox ||=
        hasEnvironmentSkybox;
    return {
        kind: "environment-textures",
        engineCpp: scene.engineCpp!,
        environmentAsset,
        cpp: ENGINE_OPERATIONS.loadEnvironment.spell(scene.cpp, [
            scene.cpp,
            load.initializer,
        ]),
    };
}

function compileAddDdsEnvironmentBackground(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/background-dds-environment.ts: the two
    // renderables `loadEnvironment`'s deferred builder can push,
    // reached without it. The module takes no skip flags, so both
    // arms are unconditional and both background features are
    // reached here.
    context.expectArgumentCount(call, 2, 2);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const options = ddsEnvironmentBackgroundOptionsCpp(
        context.assetRegistry,
        context.intrinsicOptions.compileDdsEnvironmentBackgroundOptions(
            argumentAt(call, 1),
        ),
    );
    const operation = ENGINE_OPERATIONS.addDdsEnvironmentBackground;
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    if (scene.sceneEnvironmentState!.rotationSet) {
        context.fail(
            call,
            "Loading a visible environment skybox after setEnvironmentRotation requires native skybox rotation support.",
        );
    }
    writable(scene.sceneEnvironmentState!).hasTexturedSkybox = true;
    return {
        kind: "void",
        cpp: operation.spell(scene.cpp, [scene.cpp, options]),
    };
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

function compileLoadDdsEnvironment(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The cubemap is uploaded mip for mip, with the irradiance
    // harmonics projected out of mip 0: both settled by the asset, so
    // both are compiled into the package the runtime reads.
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const source = context.compileStringLiteral(argumentAt(call, 1));
    const brdfUrl = call.arguments[2]
        ? context.intrinsicOptions.compileDdsEnvironmentOptions(
              call.arguments[2],
          )
        : "";
    const load = ddsEnvironmentLoad(context.assetRegistry, source, brdfUrl);
    for (const feature of load.features) context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: ENGINE_OPERATIONS.loadDdsEnvironment.spell(scene.cpp, [
            scene.cpp,
            load.options,
        ]),
    };
}

function compileLoadHdrEnvironment(
    context: AssetIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const source = context.compileStringLiteral(argumentAt(call, 1));
    const compiled = call.arguments[2]
        ? context.intrinsicOptions.compileHdrEnvironmentOptions(
              call.arguments[2],
          )
        : { options: NO_HDR_ENVIRONMENT_OPTIONS, faceSize: undefined };
    const { options } = compiled;
    const refusal = hdrEnvironmentRefusal(options);
    if (refusal)
        context.fail(
            (refusal.site === "faceSize" ? compiled.faceSize : undefined) ??
                call.arguments[2] ??
                call,
            refusal.message,
        );
    if (options.useCubemapSkybox && scene.sceneEnvironmentState!.rotationSet) {
        context.fail(
            call,
            "Loading a visible HDR environment skybox after setEnvironmentRotation requires native skybox rotation support.",
        );
    }
    writable(scene.sceneEnvironmentState!).hasTexturedSkybox ||=
        options.useCubemapSkybox;
    const load = hdrEnvironmentLoad(context.assetRegistry, source, options);
    for (const feature of load.features) context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: ENGINE_OPERATIONS.loadHdrEnvironment.spell(scene.cpp, [
            scene.cpp,
            load.options,
        ]),
    };
}

const assetIntrinsicHandlers = new EmissionMap<
    string,
    (
        context: AssetIntrinsicContext,
        call: ts.CallExpression,
    ) => Value | undefined
>([
    [
        "setMeshoptBaseUrl",
        (context, call) =>
            compileAssetDecoderConfiguration(
                context,
                "setMeshoptBaseUrl",
                call,
            ),
    ],
    [
        "setKtx2DecoderUrl",
        (context, call) =>
            compileAssetDecoderConfiguration(
                context,
                "setKtx2DecoderUrl",
                call,
            ),
    ],
    [
        "setDracoBaseUrl",
        (context, call) =>
            compileAssetDecoderConfiguration(context, "setDracoBaseUrl", call),
    ],
    [
        "acquireTexture",
        (context, call) => compileTextureOwnership(context, call, false),
    ],
    [
        "releaseTexture",
        (context, call) => compileTextureOwnership(context, call, true),
    ],
    ["getContainerMeshes", compileGetContainerMeshes],
    ["loadGltf", compileLoadGltf],
    ["loadSplat", compileLoadSplat],
    ["loadSPZ", (context, call) => compileLoadSPZ(context, call, "loadSPZ")],
    ["loadSOG", (context, call) => compileLoadSPZ(context, call, "loadSOG")],
    [
        "bakeCurrentTransformIntoVertices",
        compileBakeCurrentTransformIntoVertices,
    ],
    ["selectVariant", compileSelectVariant],
    ["enableGltfCameras", compileEnableGltfCameras],
    [
        "enableGltfCpuTangents",
        (context, call) => {
            context.expectArgumentCount(call, 0, 0);
            if (context.assetRegistry.gltfAlreadyLoaded())
                context.fail(
                    call,
                    "CPU tangent retention must be enabled before the first glTF load.",
                );
            context.reachFeature("loader:gltf-cpu-tangents", call);
            return { kind: "void", cpp: "" };
        },
    ],
    ["loadBabylon", compileLoadBabylon],
    ["loadTexture2D", compileLoadTexture2D],
    ["loadKtx2Texture2D", compileLoadKtx2Texture2D],
    [
        "loadKtxTexture2D",
        (context, call) =>
            compileLoadKtxTexture2D(context, call, "loadKtxTexture2D"),
    ],
    [
        "loadBasisTexture2D",
        (context, call) =>
            compileLoadKtxTexture2D(context, call, "loadBasisTexture2D"),
    ],
    ["loadSkybox", compileLoadSkybox],
    ["loadEnvironment", compileLoadEnvironment],
    ["addDdsEnvironmentBackground", compileAddDdsEnvironmentBackground],
    ["loadDdsEnvironment", compileLoadDdsEnvironment],
    ["loadHdrEnvironment", compileLoadHdrEnvironment],
]);

/** Packaged asset effects can be replayed at each statically reached shared call. */
export function isAssetCallEffectIntrinsic(name: string): boolean {
    return (
        assetIntrinsicHandlers.has(name) &&
        !["setDracoBaseUrl", "setMeshoptBaseUrl", "setKtx2DecoderUrl"].includes(
            name,
        )
    );
}
