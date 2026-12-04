import type { Feature } from "../types.js";
import {
    addressModeCppByPin,
    textureFilterCppByPin,
} from "../../pinned-address-modes.js";
import { type TableOption } from "../table-options.js";
import { parseBlendExport } from "../../lowering/pinned-blend-table.js";
import { loadSpriteAtlasDefaults } from "../../lowering/pinned-factory-defaults.js";

/**
 * The native factory a `blendMode` option names, or the one the factory's
 * own `opts.blendMode ?? <export>` falls back to.
 *
 * The family is checked because the two sets are not interchangeable: a 2D
 * descriptor at a billboard system would otherwise compile straight through
 * to a `sprite_blend_*` factory the billboard pipeline cannot mean.
 */
/** The native factory of a pinned blend descriptor's symbol. */
function blendDescriptorFactoryCpp(symbol: string): string {
    return `bbl::${symbol}()`;
}

/** The blend descriptor a pinned sprite or billboard factory defaults to. */
export function pinnedDefaultBlendCpp(
    family: "sprite" | "billboard",
    fallbackExport: string,
    fail: (message: string) => never,
): string {
    const fallback = parseBlendExport(fallbackExport);
    if (fallback?.family !== family)
        fail(
            `The pinned ${family} factory defaults its blend to '${fallbackExport}', which is not a ${family} descriptor.`,
        );
    return blendDescriptorFactoryCpp(fallback.symbol);
}

/** A pinned blend descriptor export a `family` factory's `blendMode` names. */
export function blendModeCpp(
    family: "sprite" | "billboard",
    exportName: string,
    fail: (message: string) => never,
): string {
    const named = parseBlendExport(exportName);
    if (named?.family !== family)
        fail(
            `blendMode must be one of the pinned ${family}Blend* descriptors.`,
        );
    return blendDescriptorFactoryCpp(named.symbol);
}

/**
 * The feature a pinned blend descriptor reaches beyond its family's: the
 * cutout mode is the one billboard descriptor with a second pipeline
 * behind it, so naming it reaches that arm's shader.
 */
export function blendDescriptorFeature(named: {
    readonly family: string;
    readonly cutout: boolean;
}): Feature | undefined {
    return named.family === "billboard" && named.cutout
        ? "sprite:billboard-cutout"
        : undefined;
}

export const spriteDepthMode: TableOption = {
    table: {
        none: "bbl::Sprite2DDepthMode::none",
        test: "bbl::Sprite2DDepthMode::test",
        "test-write": "bbl::Sprite2DDepthMode::test_write",
    },
    refusal:
        'createSprite2DLayer depth must be "none", "test", or "test-write".',
    name: "sprite layer depth mode",
    label: "depth_mode",
};

/** `createSpriteAtlasFromFrames`' native spelling and refusals, in either pipeline. */
export const SPRITE_ATLAS_FROM_FRAMES = {
    /** One source's frame view, its fields spelled (`pixels` a pointer to its `js::U8Array`). */
    frameViewCpp: (frame: {
        readonly pixels: string;
        readonly width: string;
        readonly height: string;
        readonly srcX: string;
        readonly srcY: string;
        readonly srcStrideBytes: string;
        readonly pivot: string;
    }): string =>
        `bbl::SpriteAtlasFramePixelsView{` +
        `${frame.pixels}, ${frame.width}, ${frame.height}, ` +
        `${frame.srcX}, ${frame.srcY}, ` +
        `${frame.srcStrideBytes}, ` +
        `${frame.pivot}}`,
    /** The pack options, each spelled or `std::nullopt`. */
    packOptionsCpp: (options: {
        readonly padding: string;
        readonly maxWidth: string;
        readonly sampling: string;
        readonly premultiplied: string;
        readonly capacity: string;
    }): string =>
        `bbl::SpriteAtlasPackOptions{` +
        `${options.padding}, ${options.maxWidth}, ` +
        `${options.sampling}, ` +
        `${options.premultiplied}, ` +
        `${options.capacity}}`,
    capacityCpp: (lanes: readonly [string, string]): string =>
        `std::optional<bbl::Vec2d>{bbl::Vec2d{${lanes[0]}, ${lanes[1]}}}`,
    callCpp: (engine: string, frames: string, options: string): string =>
        `bbl::create_sprite_atlas_from_frames(${engine}, ${frames}, ${options})`,
    refusals: {
        sources:
            "createSpriteAtlasFromFrames expects an array of frame-source records.",
        numeric: (name: string): string => `${name} must be numeric.`,
        sampling: 'sampling must be the literal "nearest" or "linear".',
        srgb: "sRGB in-memory sprite atlases are not lowered yet.",
        premultiplied: "premultipliedAlpha must be boolean.",
    },
} as const;

/** `loadSpriteAtlas`'s address-mode option for one axis. */
export function spriteAtlasAddressMode(
    name: "addressModeU" | "addressModeV",
): TableOption {
    return {
        table: addressModeCppByPin,
        refusal: (pinned) =>
            `loadSpriteAtlas ${name} '${pinned}' is not a pinned address mode.`,
        name: "sprite atlas address mode",
        label: "address_mode",
    };
}

/** `loadSpriteAtlas`'s sampling option. */
export const spriteAtlasSampling: TableOption = {
    table: textureFilterCppByPin,
    refusal:
        'loadSpriteAtlas sampling must be the literal "linear" or "nearest".',
    name: "sprite atlas sampling",
    label: "sampling",
};

/** `bbl::LoadSpriteAtlasOptions`'s fields, spelled; an absent one takes the pin's default. */
export interface SpriteAtlasLoadOptions {
    cellWidth: string;
    cellHeight: string;
    sampling?: string;
    premultipliedAlpha?: string;
    premultiplyOnLoad?: string;
    addressModeU: string;
    addressModeV: string;
}

/** `bbl::LoadSpriteAtlasOptions` over the pin's defaults. */
export function spriteAtlasLoadOptionsCpp(
    options: SpriteAtlasLoadOptions,
): string {
    const defaults = loadSpriteAtlasDefaults();
    return (
        `bbl::LoadSpriteAtlasOptions{` +
        `${options.cellWidth}, ` +
        `${options.cellHeight}, ` +
        `${options.sampling ?? "bbl::TextureFilter::linear"}, ` +
        `${options.premultipliedAlpha ?? String(defaults.premultipliedAlpha)}, ` +
        `${options.premultiplyOnLoad ?? String(defaults.premultiplyOnLoad)}, ` +
        `${options.addressModeU}, ` +
        `${options.addressModeV}}`
    );
}

/** `clearBillboardSprites(system)`'s native call, in either pipeline. */
export function clearBillboardSpritesCpp(
    engine: string,
    system: string,
): string {
    return `bbl::clear_billboard_sprites(${engine}, ${system})`;
}
