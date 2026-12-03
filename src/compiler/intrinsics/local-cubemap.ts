import { assetPathCpp } from "../assets.js";
import type { AssetRegistry } from "../asset-registry.js";
import { writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
import type ts from "typescript";
import { argumentAt } from "../syntax.js";
import type { Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import {
    packLocalCubemapSync,
    pinnedLocalCubemapLimits,
    type LocalCubemapJson,
    type LocalCubemapPlan,
} from "../../pinned-local-cubemap.js";
import { ENGINE_OPERATIONS } from "../../engine-operations.js";
import {
    knownDescriptorElements,
    knownDescriptorProperties,
    requireStableRetainedDescriptor,
} from "../retained-descriptor.js";
import { knownCondition } from "../values/model.js";

export interface LocalCubemapIntrinsicContext
    extends
        IntrinsicCallContext,
        Pick<
            LoweringServices,
            | "options"
            | "checker"
            | "symbols"
            | "localCubemapState"
            | "sceneManifest"
            | "assetRegistry"
            | "expectSameEngine"
            | "engineLifecycle"
            | "hasRegisteredScene"
            | "emit"
            | "cppString"
            | "conditions"
            | "fail"
        > {}

/** The local-cubemap family's operations. */
export const LOCAL_CUBEMAP_OPERATIONS: readonly string[] = [
    "enablePbrLocalCubemap",
    "createPbrLocalEnvironmentProbeSet",
    "setPbrEnvironment",
    "setPbrLocalEnvironment",
    "setPbrLocalEnvironmentProbeSet",
    "setPbrLocalEnvironmentProbeDebug",
    "clearPbrLocalEnvironment",
];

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

function optionsJson(
    context: LocalCubemapIntrinsicContext,
    value: Value,
    node: ts.Node,
    environments: Value[],
): LocalCubemapJson {
    if (value.kind === "environment-textures" && value.environmentAsset) {
        const index = environments.findIndex(
            (environment) => environment.cpp === value.cpp,
        );
        if (index >= 0) return index;
        writable(environments).push(value);
        return environments.length - 1;
    }
    if (value.staticNumber !== undefined && Number.isFinite(value.staticNumber))
        return value.staticNumber;
    if (value.staticString !== undefined) return value.staticString;
    if (value.staticBoolean !== undefined) return value.staticBoolean;
    if (value.kind === "browser" && value.browserValue?.kind === "boolean")
        return value.browserValue.value;
    const elements = knownDescriptorElements(value);
    if (elements)
        return elements.map((element) =>
            optionsJson(context, element, node, environments),
        );
    if (value.recordProperties)
        return Object.fromEntries(
            Object.entries(knownDescriptorProperties(context, value, node)).map(
                ([key, member]) => [
                    key,
                    optionsJson(context, member, node, environments),
                ],
            ),
        );
    return context.fail(
        node,
        LOCAL_CUBEMAP.static(`${value.kind}: ${value.cpp}`),
    );
}

function packetExpression(
    context: LocalCubemapIntrinsicContext,
    state: NonNullable<Value["localCubemap"]>,
    node: ts.Node,
): string {
    return localCubemapPacket(context.assetRegistry, state.plan, (message) =>
        context.fail(node, message),
    )(state.environments.map((environment) => environment.cpp));
}

export function compileLocalCubemapIntrinsic(
    context: LocalCubemapIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (!LOCAL_CUBEMAP_OPERATIONS.includes(name)) return undefined;
    if (
        context.hasRegisteredScene() ||
        context.engineLifecycle.engineHasStarted() ||
        context.isRuntimeResourceConstruction()
    )
        context.fail(call, LOCAL_CUBEMAP.order);
    if (name === "enablePbrLocalCubemap") {
        context.expectArgumentCount(call, 0, 1);
        context.localCubemapState.maxCandidates = localCubemapMaxCandidates(
            call.arguments[0]
                ? optionsJson(
                      context,
                      context.compileValue(call.arguments[0]),
                      call.arguments[0],
                      [],
                  )
                : {},
            context.localCubemapState.maxCandidates,
            (message) => context.fail(call, message),
        );
        context.reachFeature("material:local-cubemap", call);
        return { kind: "void", cpp: "" };
    }
    const maxCandidates = context.localCubemapState.maxCandidates;
    if (maxCandidates === undefined) context.fail(call, LOCAL_CUBEMAP.enabled);
    const argumentCount = LOCAL_CUBEMAP.argumentCount(name);
    context.expectArgumentCount(call, argumentCount, argumentCount);
    const first = context.compileValue(argumentAt(call, 0));
    if (name === "setPbrLocalEnvironmentProbeDebug") {
        context.expectKind(first, "pbr-local-probe-set", argumentAt(call, 0));
        const enabled = context.conditions.compileCondition(
            argumentAt(call, 1),
        );
        if (knownCondition(enabled) === undefined || !first.localCubemap)
            context.fail(call, LOCAL_CUBEMAP.debug);
        if (
            (first.localCubemap.plan.debug ?? false) ===
            (knownCondition(enabled) === true)
        )
            return { kind: "void", cpp: "" };
        writable(first.localCubemap.plan).debug =
            knownCondition(enabled) === true;
        return {
            kind: "void",
            cpp: `*${first.cpp} = *${packetExpression(context, first.localCubemap, call)}`,
        };
    }
    if (name === "createPbrLocalEnvironmentProbeSet")
        context.expectKind(first, "scene", argumentAt(call, 0));
    else {
        context.expectKind(first, "material", argumentAt(call, 0));
        if (first.scenePbrMaterialIndex === undefined)
            context.fail(call, LOCAL_CUBEMAP.material);
        if (name === "clearPbrLocalEnvironment") {
            context.sceneManifest.recordScenePbrLocalCubemap(
                first.scenePbrMaterialIndex,
                undefined,
            );
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.clearPbrLocalEnvironment.spell(
                    first.engineCpp!,
                    [first.cpp],
                ),
            };
        }
        context.sceneManifest.recordScenePbrLocalCubemap(
            first.scenePbrMaterialIndex,
            maxCandidates,
        );
        if (name === "setPbrLocalEnvironmentProbeSet") {
            const set = context.compileValue(argumentAt(call, 1));
            context.expectKind(set, "pbr-local-probe-set", argumentAt(call, 1));
            context.expectSameEngine(first, set, call);
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.setPbrLocalEnvironmentProbeSet.spell(
                    first.engineCpp!,
                    [first.cpp, set.cpp],
                ),
            };
        }
    }
    const environments: Value[] = [];
    let options: LocalCubemapPlan["options"] = {};
    const optionIndex = LOCAL_CUBEMAP.optionArgument(name);
    const optionArgument =
        optionIndex === undefined ? undefined : call.arguments[optionIndex];
    if (name !== "createPbrLocalEnvironmentProbeSet") {
        const environment = context.compileValue(argumentAt(call, 1));
        context.expectKind(
            environment,
            "environment-textures",
            argumentAt(call, 1),
        );
        if (!environment.environmentAsset)
            context.fail(call, LOCAL_CUBEMAP.environment);
        environments.push(environment);
    }
    if (optionArgument) {
        const input = context.compileValue(optionArgument);
        if (name === "createPbrLocalEnvironmentProbeSet")
            requireStableRetainedDescriptor(
                context,
                input,
                optionArgument,
                call,
                (value) =>
                    value.kind === "environment-textures" &&
                    value.environmentAsset !== undefined,
                "opaque",
            );
        options = localCubemapOptions(
            name,
            optionsJson(context, input, optionArgument, environments),
            (message) => context.fail(optionArgument, message),
        );
    }
    for (const environment of environments)
        context.expectSameEngine(first, environment, call);
    const plan: LocalCubemapPlan = {
        kind: LOCAL_CUBEMAP.planKind(name),
        maxCandidates,
        entryFileName: context.options.fileName,
        environments: environments.map(
            (environment) => environment.environmentAsset!.source,
        ),
        options,
    };
    const state = { plan, environments };
    const cpp = packetExpression(context, state, call);
    return name === "createPbrLocalEnvironmentProbeSet"
        ? {
              kind: "pbr-local-probe-set",
              cpp,
              engineCpp: first.engineCpp!,
              localCubemap: state,
          }
        : {
              kind: "void",
              cpp: ENGINE_OPERATIONS[
                  name === "setPbrLocalEnvironment"
                      ? "setPbrLocalEnvironment"
                      : "setPbrEnvironment"
              ].spell(first.engineCpp!, [first.cpp, cpp]),
          };
}
