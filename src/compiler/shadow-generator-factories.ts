/**
 * The pinned shadow generator factories' rows and what both pipelines read
 * of them: an option's spelling in a factory's options struct and what
 * `setShadowTaskCasterMeshes` records.
 */
import type { SceneManifestRecorder } from "./scene-manifest.js";
import type { Feature } from "./types.js";

/**
 * The options `createPcfSpotlightShadowGenerator` takes.
 *
 * `mapSize` sizes the shadow target the native factory creates, so a
 * run-time value is checked there; the rest stay run-time expressions,
 * because scene 18 reads `near` and `far` off the camera it just configured.
 * `forceRefreshEveryFrame` is unreached and refuses by name rather than
 * compiling to a value the pin would have used differently.
 */
const spotOptions = ["mapSize", "bias", "darkness", "near", "far"] as const;

/**
 * Options both PCF factories' config types declare and their bodies never
 * read (the shadow lowerer asserts it): the value is evaluated and dropped.
 */
const pcfUnreadOptions = ["normalBias"] as const;

/**
 * The options `createPcfDirectionalShadowGenerator` takes.
 *
 * The spot factory's first three, then the ortho pair that replaces its
 * `near`/`far`: a directional light has no position to project from, so the
 * volume is fitted to the casters and these two are the depth range that fit
 * projects into. `forceRefreshEveryFrame` rides into the record, where it
 * disables the pinned render gate, exactly as the CSM and ESM factories
 * already carry it -- scene 140 reaches it.
 *
 * The PCF SPOT factory still refuses `forceRefreshEveryFrame`, and that
 * asymmetry is deliberate rather than an oversight: no corpus scene reaches
 * it there, and the convention here is to reach a capability where the pin's
 * own callers reach it. Generation still anchors the spot factory's `??
 * false` default, so a pin that changed what it carries refuses.
 */
const pcfDirectionalOptions = [
    "mapSize",
    "bias",
    "darkness",
    "orthoMinZ",
    "orthoMaxZ",
    "forceRefreshEveryFrame",
] as const;

/**
 * The CSM factory's public configuration, as far as this port builds it.
 *
 * `mapSize` and `numCascades` size the layered map the native factory's
 * record creates at run time, so a run-time value (a quality tier) is
 * admitted as the texture extent it is; the rest ride into the record,
 * where the cascade fit and the receiver's 320-byte block read them:
 * `stabilizeCascades` selects the
 * bounding-sphere fit and its light-axis anchor grid, `worldSpaceBias` the
 * far-plane reserve and its per-cascade clip offset.
 */
const csmDirectionalOptions = [
    "mapSize",
    "numCascades",
    "lambda",
    "cascadeBlendPercentage",
    "stabilizeCascades",
    "shadowMaxZ",
    "bias",
    "worldSpaceBias",
    "darkness",
    "frustumEdgeFalloff",
    "forceRefreshEveryFrame",
] as const;

/**
 * The options `createEsmDirectionalShadowGenerator` takes.
 *
 * Three of them decide generated artifacts rather than run-time values:
 * `mapSize` and `blurScale` size four GPU textures, and `blurKernel` is
 * folded into the blur fragment's own tap table by
 * `createShadowBlurFragmentWGSL`. The rest stay run-time expressions,
 * because scene 4 reads the two ortho bounds off the camera it just
 * configured. `forceRefreshEveryFrame` rides into the record, where it
 * disables the pinned render gate (break-meshes reaches it: its
 * physics-driven pieces move the map every frame).
 */
const esmDirectionalOptions = [
    "mapSize",
    "depthScale",
    "bias",
    "blurKernel",
    "blurScale",
    "darkness",
    "frustumEdgeFalloff",
    "orthoMinZ",
    "orthoMaxZ",
    "forceRefreshEveryFrame",
] as const;

/** The ESM ordinal is generation's, not an option the scene passes. */
const esmDirectionalEmitted = [
    "mapSize",
    "depthScale",
    "bias",
    "blurKernel",
    "blurScale",
    "darkness",
    "frustumEdgeFalloff",
    "orthoMinZ",
    "orthoMaxZ",
    "forceRefreshEveryFrame",
    "esmIndex",
] as const;

/**
 * What separates one pinned generator factory from another.
 *
 * The three resolve identically -- engine, light of the right kind, a light
 * already added to the scene, an optional config validated against the
 * factory's own option list, each option either resolved at generation or
 * kept as a run-time expression, then a manifest record and a call. Only
 * these rows differ, so the shape is written once and a fourth family is a
 * fourth row rather than a fourth copy.
 */
export interface ShadowGeneratorFactory {
    kind:
        "pcf-spot" | "pcf-directional" | "csm-directional" | "esm-directional";
    lightKind: "spot" | "directional";
    /** How a refusal names this family, e.g. "A PCF spotlight". */
    article: string;
    options: readonly string[];
    /** Declared options the pinned factory never reads; evaluated, then dropped. */
    unread?: readonly string[];
    /** The struct's field order, which the ESM extends with its ordinal. */
    emitted: readonly string[];
    defaults: Readonly<Record<string, string>>;
    /**
     * Options that decide a GENERATED artifact -- a texture extent, a folded
     * blur table -- and so must resolve to a literal here. Everything else
     * stays a run-time expression, because a scene may read it off the
     * camera it just configured.
     */
    generationResolved: readonly string[];
    /**
     * Extents of a target the native factory creates at run time from the
     * record: a run-time value is admitted, checked as the positive integer
     * the GPU texture size and the pinned `1 / mapSize` lane agree on.
     */
    runtimeExtents?: readonly string[];
    /** Options the record keeps as a boolean read at run time. */
    booleans?: readonly string[];
    factory: string;
    optionsStruct: string;
    features: readonly Feature[];
}

export const SHADOW_GENERATOR_FACTORIES: Readonly<
    Record<string, ShadowGeneratorFactory>
> = {
    createPcfSpotlightShadowGenerator: {
        kind: "pcf-spot",
        lightKind: "spot",
        article: "A PCF spotlight shadow generator",
        options: spotOptions,
        unread: pcfUnreadOptions,
        emitted: spotOptions,
        // `far` resolves against the light's own range, which a scene-code
        // spot leaves at MAX_VALUE.
        defaults: {
            mapSize: "bbl::upstream::pcf_spot_default_map_size",
            bias: "bbl::upstream::pcf_spot_default_bias",
            darkness: "bbl::upstream::pcf_spot_default_darkness",
            near: "bbl::upstream::pcf_spot_default_near",
            far: "bbl::upstream::pcf_spot_unbounded_far",
        },
        generationResolved: [],
        runtimeExtents: ["mapSize"],
        factory: "bbl::create_pcf_spotlight_shadow_generator",
        optionsStruct: "bbl::PcfSpotShadowOptions",
        features: ["shadow:pcf"],
    },
    createPcfDirectionalShadowGenerator: {
        kind: "pcf-directional",
        lightKind: "directional",
        article: "A PCF directional shadow generator",
        options: pcfDirectionalOptions,
        unread: pcfUnreadOptions,
        emitted: pcfDirectionalOptions,
        defaults: {
            mapSize: "bbl::upstream::pcf_directional_default_map_size",
            bias: "bbl::upstream::pcf_directional_default_bias",
            darkness: "bbl::upstream::pcf_directional_default_darkness",
            orthoMinZ: "bbl::upstream::pcf_directional_default_ortho_min_z",
            orthoMaxZ: "bbl::upstream::pcf_directional_default_ortho_max_z",
            // The pin's `cfg.forceRefreshEveryFrame ?? false`, whose shape
            // the shadow lowerer asserts against the factory.
            forceRefreshEveryFrame: "false",
        },
        generationResolved: [],
        runtimeExtents: ["mapSize"],
        factory: "bbl::create_pcf_directional_shadow_generator",
        optionsStruct: "bbl::PcfDirectionalShadowOptions",
        // Both: the resources, the receiver arm and the caster pass are the
        // PCF family's, and the second names which factory to emit.
        features: ["shadow:pcf", "shadow:pcf-directional"],
    },
    createCsmDirectionalShadowGenerator: {
        // Its own kind, because its own `_shadowType: "csm"` is what sends
        // both receiver families down the cascaded arm -- and because the
        // resource it binds is a `texture_depth_2d_array`, not the 2D map
        // the two PCF families share.
        kind: "csm-directional",
        lightKind: "directional",
        article: "A CSM directional shadow generator",
        options: csmDirectionalOptions,
        emitted: csmDirectionalOptions,
        defaults: {
            mapSize: "bbl::upstream::csm_default_map_size",
            numCascades: "bbl::upstream::csm_default_num_cascades",
            lambda: "bbl::upstream::csm_default_lambda",
            cascadeBlendPercentage:
                "bbl::upstream::csm_default_cascade_blend_percentage",
            stabilizeCascades: "bbl::upstream::csm_default_stabilize_cascades",
            // `cfg._shadowMaxZ ?? null`, which `_computeCsmCascades` then
            // resolves against the CAMERA's far plane -- a value generation
            // cannot see, so the absence itself is what is carried.
            shadowMaxZ: "std::optional<double>{}",
            bias: "bbl::upstream::csm_default_bias",
            // An omitted bias is the pin's `null`: `bias` then applies.
            worldSpaceBias: "std::optional<double>{}",
            darkness: "bbl::upstream::csm_default_darkness",
            frustumEdgeFalloff:
                "bbl::upstream::csm_default_frustum_edge_falloff",
            // The pin's `cfg.forceRefreshEveryFrame ?? false`, whose shape
            // the shadow lowerer asserts against the factory.
            forceRefreshEveryFrame: "false",
        },
        generationResolved: [],
        // The two that size the layered map: its extent and its layer count.
        runtimeExtents: ["mapSize", "numCascades"],
        booleans: ["stabilizeCascades"],
        factory: "bbl::create_csm_directional_shadow_generator",
        optionsStruct: "bbl::CsmDirectionalShadowOptions",
        features: ["shadow:pcf", "shadow:csm"],
    },
    createEsmDirectionalShadowGenerator: {
        kind: "esm-directional",
        lightKind: "directional",
        article: "An ESM directional shadow generator",
        options: esmDirectionalOptions,
        emitted: esmDirectionalEmitted,
        defaults: {
            mapSize: "bbl::upstream::esm_default_map_size",
            depthScale: "bbl::upstream::esm_default_depth_scale",
            bias: "bbl::upstream::esm_default_bias",
            blurKernel: "bbl::upstream::esm_default_blur_kernel",
            blurScale: "bbl::upstream::esm_default_blur_scale",
            darkness: "bbl::upstream::esm_default_darkness",
            frustumEdgeFalloff:
                "bbl::upstream::esm_default_frustum_edge_falloff",
            orthoMinZ: "bbl::upstream::esm_default_ortho_min_z",
            orthoMaxZ: "bbl::upstream::esm_default_ortho_max_z",
            // The pin's `cfg.forceRefreshEveryFrame ?? false`, whose shape
            // the shadow lowerer asserts against the factory.
            forceRefreshEveryFrame: "false",
        },
        // These three decide the blur shader's own text and the four
        // textures' extents.
        generationResolved: ["mapSize", "blurKernel", "blurScale"],
        factory: "bbl::create_esm_directional_shadow_generator",
        optionsStruct: "bbl::EsmDirectionalShadowOptions",
        features: ["shadow:esm"],
    },
};

/**
 * One option of a generator factory's options as a pipeline reads it:
 * what generation knows of it, and its run-time spellings.
 */
export interface ShadowOptionSource {
    /** The boolean generation knows, or undefined; a value not a boolean refuses. */
    readonly knownBoolean: () => boolean | undefined;
    /** The number generation knows, or undefined. */
    readonly knownNumber: () => number | undefined;
    /** The positive count generation knows, as its native literal. */
    readonly count: () => string;
    /** Its run-time `double`. */
    readonly number: () => string;
    /** Its run-time condition, a boolean. */
    readonly condition: () => string;
    readonly fail: (message: string) => never;
}

/**
 * An option's spelling in its factory's options struct (`spec`'s row):
 * generation's where the row needs it (a generated artifact's size, which
 * `sizes` collects, the refresh flag), else a run-time expression.
 */
export function shadowGeneratorOptionCpp(
    spec: ShadowGeneratorFactory,
    name: string,
    option: ShadowOptionSource,
    sizes: Record<string, number>,
): string {
    if (name === "forceRefreshEveryFrame") {
        const fixed = option.knownBoolean();
        if (fixed === undefined)
            return option.fail(
                "forceRefreshEveryFrame must be generation-known.",
            );
        // Into the record: the flag disables the pinned render
        // gate, so the map re-renders every frame the way
        // `renderEsmShadowMap` / `renderCsmShadowMap` would.
        return fixed ? "true" : "false";
    }
    // Into the record, read where the cascades are fitted: a run-time
    // boolean is its condition.
    if (spec.booleans?.includes(name)) return option.condition();
    // A run-time extent takes WebGPU's own size conversion.
    if (spec.runtimeExtents?.includes(name))
        return option.knownNumber() === undefined
            ? `bbl::gpu_u32(bbl::gpu_size(${option.number()}))`
            : option.count();
    if (spec.generationResolved.includes(name)) {
        const literal = option.count();
        sizes[name] = Number.parseInt(literal, 10);
        return literal;
    }
    const number = option.number();
    // A row whose pinned DEFAULT is an optional carries an absence,
    // so a value the scene does pass is wrapped to match it rather
    // than named here: `shadowMaxZ`'s default is `null`, and the
    // split formula resolves an absent one against the camera's
    // own far plane rather than a sentinel generation would pick.
    return spec.defaults[name]?.startsWith("std::optional<") === true
        ? `std::optional<double>{${number}}`
        : number;
}

/**
 * What `setShadowTaskCasterMeshes` records: for a generator the reach
 * knows, its casters' scene meshes (`casters`, undefined for a list the
 * run builds), a caster without one (a mesh made at run time) or a list
 * the run builds making its casters dynamic; a generator the run selects
 * may be any reached one, whose casters all become dynamic.
 */
export function recordShadowTaskCasters(
    manifest: Pick<
        SceneManifestRecorder,
        | "recordShadowCasters"
        | "recordDynamicShadowCasters"
        | "recordDynamicShadowCastersForUnknownGenerator"
    >,
    generatorIndex: number | undefined,
    casters: readonly (number | undefined)[] | undefined,
): void {
    if (generatorIndex === undefined) {
        manifest.recordDynamicShadowCastersForUnknownGenerator();
        return;
    }
    if (casters === undefined) {
        manifest.recordDynamicShadowCasters(generatorIndex);
        return;
    }
    // Only WHICH mesh casts. Which material it carries is read at the
    // manifest, from what the mesh finally holds -- upstream resolves
    // `mesh.material` lazily when the pass builds, and a scene naming its
    // casters before assigning their materials (scene 65) would otherwise
    // record none.
    manifest.recordShadowCasters(
        generatorIndex,
        casters.flatMap((meshIndex) =>
            meshIndex === undefined ? [] : [{ meshIndex }],
        ),
    );
    if (casters.includes(undefined))
        manifest.recordDynamicShadowCasters(generatorIndex);
}
