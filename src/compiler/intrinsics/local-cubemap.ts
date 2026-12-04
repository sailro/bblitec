import { assetPathCpp } from "../assets.js";
import type { AssetRegistry } from "../asset-registry.js";
import {
    packLocalCubemapSync,
    pinnedLocalCubemapLimits,
    type LocalCubemapJson,
    type LocalCubemapPlan,
} from "../../pinned-local-cubemap.js";

/**
 * The local-cubemap family's rules, in either pipeline: every call is
 * static and runs before registration; its plan is packed at generation
 * (`packLocalCubemapSync`) into the packet a material record holds.
 */
export const LOCAL_CUBEMAP = {
    order: "Local cubemap configuration currently requires static calls before scene registration; live rebuilds are not represented.",
    enableOptions: "enablePbrLocalCubemap accepts only static maxCandidates.",
    unchanged:
        "Local cubemap maxCandidates cannot change after initialization.",
    enabled:
        "Call enablePbrLocalCubemap before configuring local environments.",
    debug: "Local probe debug must be a static boolean on a retained probe set.",
    material:
        "Local environments currently require a statically known scene PBR material.",
    environment: "Local environments require retained loadEnvironment results.",
    options: "Local environment options require a static object.",
    static: (detail?: string): string =>
        `Local cubemap geometry and options must be static; environments must be retained loadEnvironment results${detail ? ` (${detail})` : ""}.`,
    option: (key: string): string =>
        `Unsupported local environment option '${key}'.`,
    /** The plan a setter or the probe set's creation packs. */
    planKind: (name: string): LocalCubemapPlan["kind"] =>
        name === "createPbrLocalEnvironmentProbeSet"
            ? "probes"
            : name === "setPbrLocalEnvironment"
              ? "single"
              : "environment",
    /** The arguments a call takes. */
    argumentCount: (name: string): number =>
        name === "setPbrLocalEnvironment"
            ? 3
            : name === "clearPbrLocalEnvironment"
              ? 1
              : 2,
    /** The index of a call's options argument, if it takes one. */
    optionArgument: (name: string): number | undefined =>
        name === "createPbrLocalEnvironmentProbeSet"
            ? 1
            : name === "setPbrLocalEnvironment"
              ? 2
              : undefined,
} as const;

/** `enablePbrLocalCubemap`'s options, validated: its candidate count. */
export function localCubemapMaxCandidates(
    options: LocalCubemapJson,
    current: number | undefined,
    fail: (message: string) => never,
): number {
    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options) ||
        Object.keys(options).some((key) => key !== "maxCandidates")
    )
        return fail(LOCAL_CUBEMAP.enableOptions);
    const limits = pinnedLocalCubemapLimits();
    const maxCandidates = options["maxCandidates"] ?? limits.defaultCandidates;
    if (
        typeof maxCandidates !== "number" ||
        !Number.isInteger(maxCandidates) ||
        maxCandidates < 1 ||
        maxCandidates > limits.candidateCapacity
    )
        return fail(
            `Local cubemap maxCandidates must be an integer from 1 to ${limits.candidateCapacity}.`,
        );
    if (current !== undefined && current !== maxCandidates)
        return fail(LOCAL_CUBEMAP.unchanged);
    return maxCandidates;
}

/** A call's options, validated against the keys its plan takes. */
export function localCubemapOptions(
    name: string,
    value: LocalCubemapJson,
    fail: (message: string) => never,
): LocalCubemapPlan["options"] {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return fail(LOCAL_CUBEMAP.options);
    const allowed =
        name === "createPbrLocalEnvironmentProbeSet"
            ? ["probes", "voxelGrid", "parallaxCorrection"]
            : [
                  "shape",
                  "projectionPosition",
                  "projectionSize",
                  "projectionRadius",
                  "capturePosition",
              ];
    for (const key of Object.keys(value))
        if (!allowed.includes(key)) fail(LOCAL_CUBEMAP.option(key));
    return value;
}

/**
 * The packet a plan packs into, packaged now: its load over its
 * environments' states, as the caller spells them.
 */
export function localCubemapPacket(
    registry: Pick<AssetRegistry, "registerAsset">,
    plan: LocalCubemapPlan,
    fail: (message: string) => never,
): (environments: readonly string[]) => string {
    let payload: string;
    try {
        payload = packLocalCubemapSync(plan);
    } catch (error) {
        return fail(String(error));
    }
    const asset = registry.registerAsset(
        `data:application/json;base64,${Buffer.from(payload).toString("base64")}`,
        "binary",
    );
    return (environments) =>
        `bbl::load_local_cubemap(${assetPathCpp(asset.output)}, {${environments.join(", ")}})`;
}
