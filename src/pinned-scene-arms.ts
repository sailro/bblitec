/**
 * The scene-shaped half of the pin's composer input.
 *
 * `pbr-renderable.ts` composes each renderable from two halves: the material's
 * own feature bits, and the scene's — the environment, tone mapping, fog, and
 * the light mode with its per-kind WGSL. The material half comes from the asset;
 * this module owns the scene half, assembled the way `buildPbrRenderables`
 * assembles it, from the pin's own modules.
 *
 * One module rather than one per consumer: `scene -- diff --compose` sweeps these
 * against the browser's captured fragments, and generation composes the variant
 * table from them. If the two built their inputs separately, a byte-identical
 * sweep would stop proving anything about what was emitted.
 */
import type { LightKind } from "./compiler/types.js";
import type { PinnedComposeOptions } from "./pinned-pbr-variants.js";
import {
    pinnedAreaPbrLighting,
    rectAreaLightingModes,
    type RectAreaLightingMode,
} from "./pinned-rect-area-lights.js";
import { importPinnedModule } from "./pinned-shader-composer.js";
import {
    defaultToneMappingName,
    pinnedToneMapping,
    toneMappingExportNames,
} from "./pinned-tone-mapping.js";

/** What a scene's draws select an arm by. */
export interface PinnedSceneArmKey {
    lightMode: 0 | 1 | 2;
    /** The single-light kind for `lightMode` 1, empty otherwise. */
    singleLightType: string;
    toneMapping: boolean;
    /** The curve of a tone-mapped arm, as its `toneMappingExportNames` index,
     *  0 for another arm; set only where scenes may select several. */
    toneCurve?: number;
    /** Whether the arm carries `PBR_HAS_ENV`; set only where the program's
     *  scenes may draw with and without one, which the variants key on. */
    environment?: boolean;
    /** Whether the arm carries `PBR_HAS_FOG`; set only where a scene may be
     *  given its fog once built, which the variants key on. */
    fog?: boolean;
    /**
     * The scene's area lighting this arm composes under, as its
     * `rectAreaLightingModes` index; absent in a program that never enables
     * area lighting, whose keys carry no area lane.
     */
    areaLighting?: number;
}

/** The arm key a wider record carries. */
export function sceneArmKey(source: PinnedSceneArmKey): PinnedSceneArmKey {
    const { toneCurve, environment, fog, areaLighting } = source;
    return {
        lightMode: source.lightMode,
        singleLightType: source.singleLightType,
        toneMapping: source.toneMapping,
        ...(toneCurve !== undefined ? { toneCurve } : {}),
        ...(environment !== undefined ? { environment } : {}),
        ...(fog !== undefined ? { fog } : {}),
        ...(areaLighting !== undefined ? { areaLighting } : {}),
    };
}

/** One reachable scene arm: what it is, and the composer input for it. */
export interface PinnedSceneArm extends PinnedSceneArmKey {
    /** Human-readable, and the disambiguating half of a variant's file name. */
    label: string;
    /**
     * An installed area lighting's scene bits with `RECT_AREA_PBR_SELECTED`
     * added: what the arm's renderables compose under when an area light
     * reaches them, which only the layered-BRDF refusal reads.
     */
    areaSelectedFeatures?: number;
    options: PinnedComposeOptions;
}

interface PinnedSceneArmRequest {
    /** Which single-light kinds to include an arm for. */
    lightKinds: readonly LightKind[];
    /**
     * The area lightings a scene of the program can draw under
     * (`reachedRectAreaLightings`). An installed one is
     * `enableRectAreaLights(scene)`'s lighting extension: `pbr-renderable.ts`
     * then takes the multi-light loop and the rectangular single-light
     * source from `scene._lighting`, and ORs the extension's `_pbrFeatures`
     * into every renderable's scene bits.
     */
    rectAreaLightings?: readonly RectAreaLightingMode[];
    /** Include the multi-light loop arm. */
    multiLight: boolean;
    /** Include the no-light arm. */
    noLight: boolean;
    /** Tone-mapping states to include; `[false]` for a scene without it. */
    toneMapping: readonly boolean[];
    /**
     * The pinned tone-mapping exports a scene's group may compose with, each
     * an arm's own where there are several; undefined for the pin's own
     * default -- which is exactly what `pbr-renderable.ts` composes for an
     * unset `imageProcessing.toneMapping`.
     */
    toneMappings?: readonly string[];
    /** Whether the scene has an environment (`PBR_HAS_ENV`), or the states to
     *  compose, each an arm's own, of a program that can draw with and
     *  without one. */
    environment: boolean | readonly boolean[];
    /** Whether the scene reaches fog (`PBR_HAS_FOG`); the composed fog arm's
     *  helper and block are lifted from the pin unconditionally, and this bit
     *  is what makes the composer insert them. A program whose scenes may be
     *  given one once built composes both states, each an arm's own. */
    fog: boolean | readonly boolean[];
    /** Optional task-owned PBR fragment extension for opaque variants
     *  (volumetric fog self-shadow, light cookies). */
    taskExtension?: unknown;
    /** Optional task-owned PBR fragment extension for alpha-blended variants
     *  (transparent fog transfer + opaque contributors). */
    alphaTaskExtension?: unknown;
}

/**
 * Builds the arms a scene can reach.
 *
 * Each piece is imported rather than written: the multi-light structs and loop
 * come from `multilight-wgsl.js`, each single-light block from its own
 * `singlelight-<kind>-wgsl.js`, and the tone mapping from the record the scene
 * selected — `pbr-renderable.ts` composes
 * `scene.imageProcessing.toneMapping ?? StandardToneMapping`, so an unset
 * selection reaches the pin's own default here for the same reason. Supplying
 * any of them another way composes a different fragment.
 */
export async function pinnedSceneArms(
    request: PinnedSceneArmRequest,
): Promise<readonly PinnedSceneArm[]> {
    const [bits, multiLight] = await Promise.all([
        importPinnedModule<{
            PBR_HAS_ENV: number;
            PBR_HAS_TONEMAP: number;
            PBR_HAS_FOG: number;
        }>("material/pbr/pbr-flag-bits.js"),
        importPinnedModule<{
            MULTI_LIGHT_STRUCTS: () => string;
            COMPUTE_PBR_LIGHT: string;
            getMultiLightLoop: () => string;
        }>("material/pbr/fragments/multilight-wgsl.js"),
    ]);
    // The whole record, because the composer takes the whole record: a tone
    // mapping is a value upstream, and splitting it here is what let its
    // dependency key move without anything noticing.
    const curves = (request.toneMappings ?? [defaultToneMappingName]).map(
        (name) => ({
            name,
            index: toneMappingExportNames().indexOf(name),
            toneMapping: pinnedToneMapping(name),
        }),
    );
    const curveKeyed = curves.length > 1;
    const toneStates = request.toneMapping.flatMap((enabled) =>
        enabled ? curves : [undefined],
    );
    const environmentKeyed = typeof request.environment !== "boolean";
    const environmentStates =
        typeof request.environment === "boolean"
            ? [request.environment]
            : request.environment;
    const fogKeyed = typeof request.fog !== "boolean";
    const sceneStates = environmentStates.flatMap((environmentOn) =>
        (typeof request.fog === "boolean" ? [request.fog] : request.fog).map(
            (fogOn) => ({ environmentOn, fogOn }),
        ),
    );
    const arms: PinnedSceneArm[] = [];
    for (const mode of request.rectAreaLightings ?? [undefined]) {
        // `scene._lighting` when the scene enabled area lighting: its
        // multi-light contribution replaces the module's, its single source
        // answers the rectangular type, and its `_pbrFeatures` adds the
        // scene bits.
        const area =
            mode === undefined || mode === "none"
                ? undefined
                : await pinnedAreaPbrLighting(mode);
        const areaMulti = area?.multi();
        const multi = areaMulti
            ? {
                  multiLightWgsl: areaMulti._helpers,
                  multiLightLoop: areaMulti._loop,
              }
            : {
                  multiLightWgsl:
                      multiLight.MULTI_LIGHT_STRUCTS() +
                      multiLight.COMPUTE_PBR_LIGHT,
                  multiLightLoop: multiLight.getMultiLightLoop(),
              };
        // `scene._lighting?._single?.(type) ?? importSingleLightWgsl(type)`.
        // A rectangular light in a scene that never enabled area lighting
        // has no single source at all: its `_validateLighting` throws at
        // registration (natively too) before any renderable composes, so it
        // has no arm.
        const singleKinds = request.lightKinds.filter(
            (type) => type !== "rectArea" || area !== undefined,
        );
        const singles = await Promise.all(
            singleKinds.map(async (type) => {
                const module =
                    area?.single(type) ??
                    (await importPinnedModule<{
                        SINGLE_LIGHT_STRUCTS: string;
                        getSingleLightBlock: () => string;
                    }>(`material/pbr/fragments/singlelight-${type}-wgsl.js`));
                return {
                    type,
                    singleLightWgsl: module.SINGLE_LIGHT_STRUCTS,
                    singleLightBlock: module.getSingleLightBlock(),
                };
            }),
        );
        const areaKey =
            mode === undefined
                ? {}
                : { areaLighting: rectAreaLightingModes.indexOf(mode) };
        const areaLabel = area ? ` +area ${mode}` : "";
        for (const { environmentOn, fogOn } of sceneStates) {
            const envLabel = environmentKeyed && environmentOn ? " +ibl" : "";
            const envKey = environmentKeyed
                ? { environment: environmentOn }
                : {};
            const fogLabel = fogKeyed && fogOn ? " +fog" : "";
            const fogKey = fogKeyed ? { fog: fogOn } : {};
            for (const curve of toneStates) {
                const toneLabel = !curve
                    ? ""
                    : curveKeyed
                      ? ` +tonemap ${curve.name}`
                      : " +tonemap";
                const curveKey = curveKeyed
                    ? { toneCurve: curve?.index ?? 0 }
                    : {};
                const sceneFeatures =
                    (environmentOn ? bits.PBR_HAS_ENV : 0) |
                    (fogOn ? bits.PBR_HAS_FOG : 0) |
                    (curve ? bits.PBR_HAS_TONEMAP : 0) |
                    (area?.sceneFeatures ?? 0);
                const toneOptions = curve
                    ? { toneMapping: curve.toneMapping }
                    : {};
                const push = (
                    label: string,
                    lightMode: 0 | 1 | 2,
                    singleLightType: string,
                    lightOptions: PinnedComposeOptions,
                ) => {
                    arms.push({
                        label: `${label}${areaLabel}${envLabel}${fogLabel}${toneLabel}`,
                        lightMode,
                        singleLightType,
                        toneMapping: curve !== undefined,
                        ...curveKey,
                        ...envKey,
                        ...fogKey,
                        ...areaKey,
                        ...(area
                            ? {
                                  areaSelectedFeatures:
                                      sceneFeatures | area.selected,
                              }
                            : {}),
                        options: {
                            sceneFeatures,
                            lightMode,
                            ...(singleLightType ? { singleLightType } : {}),
                            ...lightOptions,
                            ...toneOptions,
                            ...(request.taskExtension !== undefined
                                ? { taskExtension: request.taskExtension }
                                : {}),
                            ...(request.alphaTaskExtension !== undefined
                                ? {
                                      alphaTaskExtension:
                                          request.alphaTaskExtension,
                                  }
                                : {}),
                        },
                    });
                };
                if (request.noLight) push("lights 0", 0, "", {});
                for (const single of singles) {
                    push("light 1 " + single.type, 1, single.type, {
                        singleLightWgsl: single.singleLightWgsl,
                        singleLightBlock: single.singleLightBlock,
                    });
                }
                if (request.multiLight) push("lights 2", 2, "", multi);
            }
        }
    }
    return arms;
}
