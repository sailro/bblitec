import { recordCpp } from "../cpp-in-place.js";
import { sharedPinnedContext } from "../lowering/context.js";
import {
    nativeDepthCompare,
    pinnedReverseDepthCompare,
} from "../lowering/pinned-depth-state.js";
import { nativeTextureFormats } from "../native-texture-format.js";
import type { OptionTable, TableOption } from "./table-options.js";
import type { Feature } from "./types.js";

/**
 * A render target's descriptor (`RenderTargetOptions`): the options a call may name, their pinned tables, and the
 * native initializer from their spellings.
 */

/**
 * What a producer of a render target's texture reaches (`createRenderTargetTexture`,
 * a transmission grab's texture): its texture may enter a Texture2D's
 * storage as the facade a Standard diffuse slot samples through its
 * render-texture setter (`BBLITE_STANDARD_DIFFUSE_RENDER_TEXTURE`).
 */
export const RENDER_TARGET_FACADE_FEATURE: Feature =
    "material:standard-diffuse-render-texture";

/** The options a render target's descriptor may name. */
export const RENDER_TARGET_OPTION_NAMES: readonly string[] = [
    "lbl",
    "format",
    "dFormat",
    "samples",
    "size",
    "depthCompare",
    "depthClearValue",
];

export const RENDER_TARGET_OPTIONS_REFUSAL =
    "Reached render targets support lbl, format, dFormat, samples, size, and the pinned default depthCompare/depthClearValue.";

const spelled = (
    entries: Iterable<readonly [string, string]>,
    prefix: string,
): OptionTable =>
    Object.fromEntries(
        [...entries].map(([pin, native]) => [pin, prefix + native]),
    );

export const renderTargetColorFormat: TableOption = {
    table: spelled(nativeTextureFormats, "bbl::TextureFormatClass::"),
    refusal: (format) => `Unsupported render target color format '${format}'.`,
    name: "render target color format",
    label: "color_format",
};

/** Runtime color format lookup from a JS string value, reusing `nativeTextureFormats`. */
export function renderTargetColorFormatRuntimeCpp(boxedExpr: string): string {
    const arms = [...nativeTextureFormats]
        .map(
            ([pin, native]) =>
                `if (f == ${JSON.stringify(pin)}) return bbl::TextureFormatClass::${native};`,
        )
        .join(" ");
    return `([](const bbl::ir::Value& v) -> bbl::TextureFormatClass { const std::string f = bbl::ir::to_string(v); ${arms} throw std::runtime_error("Unsupported render target color format '" + f + "'."); }(${boxedExpr}))`;
}

/** Runtime sample count lookup (`1u` or `4u`) from a JS number/undefined value. */
export function renderTargetSamplesRuntimeCpp(boxedExpr: string): string {
    return `([](const bbl::ir::Value& v) -> std::uint32_t { if (v.is<bbl::ir::Undefined>()) return 1u; const double n = bbl::ir::to_number(v); if (n == 1.0) return 1u; if (n == 4.0) return 4u; throw std::runtime_error("A render attachment's sample count must be 1 or 4."); }(${boxedExpr}))`;
}

/** Sizing statements on `target` (`options` or `o`) for a `{ surface, scale }` descriptor. */
export function renderTargetSurfaceScaleCpp(
    scaleExpr: string,
    target = "options",
): string {
    return `${target}.width_ratio = ${scaleExpr}; ${target}.height_ratio = ${target}.width_ratio; ${target}.resolve_surface_size = bbl::resolve_surface_render_target_size;`;
}

/**
 * Capture-free runtime size resolver on `options`: evaluates `boxedExpr` once,
 * handling plain surfaces, `{ surface, scale }`, `{ canvas }`, and `{ width, height }`.
 */
export function renderTargetRuntimeSizeCpp(
    boxedExpr: string,
    resolveExtents: boolean,
): string {
    const readAxis = (axis: "width" | "height", sourceExpr: string) =>
        `{ bbl::ir::PropertyCache c_${axis}; const double n = bbl::ir::to_number(bbl::ir::get(${sourceExpr}, "${axis}", c_${axis})); o.${axis} = n > 0.0 ? static_cast<std::uint32_t>(n) : 1u; }`;
    const engineArm = resolveExtents
        ? `if (!bbl::ir::is_engine<bbl::Engine*>(s) && !bbl::ir::is_engine<bbl::StoredEngine>(s) && !bbl::ir::is_engine<bbl::Surface>(s)) { ${readAxis("width", "s")} ${readAxis("height", "s")} }`
        : "";
    const objectExtentArm = resolveExtents
        ? ` bbl::ir::PropertyCache c_cv; const auto cv = bbl::ir::get(s, "canvas", c_cv); const bbl::ir::Value& ex = (!cv.is<bbl::ir::Undefined>() && !cv.is<bbl::ir::Null>()) ? cv : s; ${readAxis("width", "ex")} ${readAxis("height", "ex")}`
        : "";
    return `[](bbl::RenderTargetOptions& o, const bbl::ir::Value& s) { if (s.is<bbl::ir::EngineObject>()) { ${engineArm} return; } bbl::ir::PropertyCache c_sf; const auto sv = bbl::ir::get(s, "surface", c_sf); if (!sv.is<bbl::ir::Undefined>() && !sv.is<bbl::ir::Null>()) { bbl::ir::PropertyCache c_sc; const double sc = bbl::ir::to_number(bbl::ir::get(s, "scale", c_sc)); ${renderTargetSurfaceScaleCpp("sc", "o")} return; }${objectExtentArm} }(options, ${boxedExpr});`;
}

export const renderTargetDepthFormat: TableOption = {
    table: spelled(
        [
            ["depth16unorm", "depth16_unorm"],
            ["depth24plus", "depth24_plus"],
            ["depth24plus-stencil8", "depth24_plus_stencil8"],
            ["depth32float", "depth32_float"],
        ],
        "bbl::DepthTextureFormat::",
    ),
    refusal: (format) => `Unsupported render target depth format '${format}'.`,
    name: "render target depth format",
    label: "depth_format",
};

/** A render target accepts the pin's own default comparison only. */
export function renderTargetDepthCompare(): TableOption {
    return {
        table: {
            [pinnedReverseDepthCompare(sharedPinnedContext())]:
                `bbl::DepthCompare::${nativeDepthCompare(pinnedReverseDepthCompare(sharedPinnedContext()))}`,
        },
        refusal: "Render targets require the pinned default depthCompare.",
        name: "render target depth compare",
        label: "depth_compare",
    };
}

/** A descriptor's parts, each spelled: what `renderTargetOptionsCpp` assembles. */
export interface RenderTargetOptionSpellings {
    readonly samples: string;
    readonly hasColor: boolean;
    readonly hasDepth: boolean;
    readonly width: string;
    readonly height: string;
    readonly depthCompare?: string | undefined;
    readonly colorFormat?: string | undefined;
    readonly depthFormat?: string | undefined;
    /** Statements on `options` sizing it after its surface. */
    readonly sizing?: string | undefined;
    readonly mipmapped?: boolean | undefined;
}

/** A render-target texture's depth sampling (`withSampledDepthTexture`). */
export const RENDER_TARGET_DEPTH_SAMPLING = {
    provider:
        "Render-target depth sampling requires withSampledDepthTexture or an absent provider.",
    singleSample:
        "withSampledDepthTexture requires a single-sample depth attachment.",
    colorless:
        "A colorless render-target texture requires withSampledDepthTexture.",
    /** The options `cpp` spells, their depth attachment sampled: where it is a single-sample one if the program chooses. */
    cpp: (cpp: string, chosen = false): string =>
        `bbl::${chosen ? "sampling_single_sample_depth" : "sampling_depth"}(${cpp})`,
} as const;

/** The native `bbl::RenderTargetOptions` a descriptor's spellings make. */
export function renderTargetOptionsCpp(
    parts: RenderTargetOptionSpellings,
): string {
    const cpp = recordCpp("bbl::RenderTargetOptions", [
        ["samples", parts.samples],
        ["has_color", String(parts.hasColor)],
        ["has_depth", String(parts.hasDepth)],
        ["width", parts.width],
        ["height", parts.height],
        ...(parts.colorFormat
            ? ([
                  ["format", parts.colorFormat],
                  ["has_format", "true"],
              ] as const)
            : []),
        ...(parts.depthFormat
            ? ([["depth_format", parts.depthFormat]] as const)
            : []),
        ...(parts.depthCompare
            ? ([["depth_compare", parts.depthCompare]] as const)
            : []),
        ...(parts.mipmapped ? ([["mipmapped", "true"]] as const) : []),
    ]);
    return parts.sizing
        ? `[&]() { auto options = ${cpp}; ${parts.sizing} return options; }()`
        : cpp;
}
