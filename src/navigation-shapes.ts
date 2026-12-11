// The navigation family: the native calls each operation spells, the build
// arm a `createNavMesh` reaches, and the parameter structs' fields, one
// owner (the IR's engine operation rows).
import { handleCppType } from "./compiler/data-types/handles.js";
import type { Feature } from "./compiler/types.js";
import { pinnedAgentParamDefaults } from "./lowering/navigation-lowerer.js";
import {
    NAV_MESH_ARM_REFUSALS,
    NAV_MESH_BUILD_PARAM_FIELDS,
} from "./lowering/navigation-build-plan.js";

/** The feature the plugin reaches: the linked Recast toolset. */
export const NAVIGATION_FEATURE = "navigation:recast" satisfies Feature;

/** The feature a crowd reaches. */
export const NAVIGATION_CROWD_FEATURE = "navigation:crowd" satisfies Feature;

/** The native calls, each over its arguments' spellings. */
export const NAVIGATION_CPP = {
    /** The pinned factory loads the wasm; the native toolset is linked, so its options carry nothing. */
    plugin: (): string => "bbl::upstream::create_navigation_plugin()",
    navMesh: (
        engine: string,
        plugin: string,
        meshes: string | readonly string[],
        parameters: string,
    ): string =>
        `bbl::upstream::create_nav_mesh(${engine}, ${plugin}, ${typeof meshes === "string" ? meshes : `std::vector<${handleCppType("mesh")}>{${meshes.join(", ")}}`}, ${parameters})`,
    navMeshFromSources: (
        plugin: string,
        sources: string,
        parametersAndFlag: string,
    ): string =>
        `bbl::upstream::create_nav_mesh_from_sources(${plugin}, ${sources}, ${parametersAndFlag})`,
    debugGeometry: (plugin: string): string =>
        `bbl::upstream::create_debug_nav_mesh_geometry(${plugin})`,
    raycast: (plugin: string, start: string, end: string): string =>
        `bbl::upstream::nav_raycast(${plugin}, ${start}, ${end})`,
    closestPoint: (plugin: string, position: string): string =>
        `bbl::upstream::nav_closest_point(${plugin}, ${position})`,
    closestPointWithinInto: (
        plugin: string,
        position: string,
        halfExtents: string,
        out: string,
    ): string =>
        `[&](const bbl::ir::Value& out_val) -> bool { bbl::Vec3d out_vec{}; if (!bbl::upstream::nav_closest_point_within_into(${plugin}, ${position}, ${halfExtents}, out_vec)) return false; bbl::ir::set_vec3(out_val, out_vec.x, out_vec.y, out_vec.z); return true; }(${out})`,
    rayBlockedFast: (plugin: string, start: string, end: string): string =>
        `bbl::upstream::nav_ray_blocked_fast(${plugin}, ${start}, ${end})`,
    disposePlugin: (plugin: string): string =>
        `bbl::upstream::dispose_navigation_plugin(${plugin})`,
    crowd: (
        plugin: string,
        maxAgents: string,
        maxAgentRadius: string,
    ): string =>
        `bbl::upstream::create_nav_crowd(${plugin}, ${maxAgents}, ${maxAgentRadius})`,
    addAgent: (crowd: string, position: string, parameters: string): string =>
        `bbl::upstream::add_agent(${crowd}, ${position}, ${parameters})`,
    agentPosition: (crowd: string, index: string): string =>
        `bbl::upstream::get_agent_position(${crowd}, ${index})`,
    agentGoto: (crowd: string, index: string, destination: string): string =>
        `bbl::upstream::agent_goto(${crowd}, ${index}, ${destination})`,
    updateCrowd: (crowd: string, delta: string): string =>
        `bbl::upstream::update_nav_crowd(${crowd}, ${delta})`,
    /** A `std::vector<bbl::Vec3d>` of the path's corners. */
    computePath: (plugin: string, start: string, end: string): string =>
        `bbl::upstream::nav_compute_path(${plugin}, ${start}, ${end})`,
    /**
     * `addBoxObstacle(plugin, position, halfExtents, angle)` or
     * `addCylinderObstacle(plugin, position, radius, height)`: the pin's own
     * two shapes, each ending in the full cache update.
     */
    addObstacle: (
        shape: "box" | "cylinder",
        plugin: string,
        position: string,
        second: string,
        third: string,
    ): string =>
        `bbl::upstream::add_${shape}_obstacle(${plugin}, ${position}, ${second}, ${third})`,
    removeObstacle: (plugin: string, obstacle: string): string =>
        `bbl::upstream::remove_obstacle(${plugin}, ${obstacle})`,
    updateObstacles: (plugin: string): string =>
        `bbl::upstream::update_nav_mesh_obstacles(${plugin})`,
} as const;

/**
 * The build parameters a reached `createNavMesh` may name: the numbers
 * the generated build plan reads (`NAV_MESH_BUILD_PARAM_FIELDS`), then the
 * rest. `keepIntermediates` is accepted and discarded: it only decides
 * whether the wrapper frees Recast intermediates, which the native build
 * frees unconditionally; nothing reached reads them.
 */
export const NAV_MESH_PARAM_NAMES: readonly string[] = [
    ...NAV_MESH_BUILD_PARAM_FIELDS.keys(),
    "keepIntermediates",
    "doNotReverseIndices",
    "offMeshConnections",
];

/** A build naming another key refuses with this. */
export const NAV_MESH_PARAM_REFUSAL =
    "Reached navmesh builds support the solo and tile-cache Recast config keys.";

/** `doNotReverseIndices` refuses with this. */
export const NAV_MESH_WINDING_REFUSAL =
    "createNavMesh's doNotReverseIndices is not lowered; the reached merge carries the pin's reversed winding.";

/**
 * The arm the pin's `_createNavMeshFromMerged` dispatches a build to, on
 * `maxObstacles` first and `tileSize` second: the features that carry it
 * to the emitted dispatch, or the refusal and the option it names.
 *
 *   obstacles  tiles      arm
 *   0          0          solo
 *   0          > 0        tiled -- not lowered, refused
 *   > 0        > 0        tile cache
 *   > 0        absent     tile cache at the pin's own `?? 32`
 *   > 0        0          a cache of zero-cell tiles, refused
 *
 * A gate only the run time knows (undefined) leaves the arm to it: both
 * arms are emitted behind the pin's own test, which throws the refusals
 * there. `connections` answers whether the build may hand non-empty
 * off-mesh connections, which the tile-cache arm's mesh process is not
 * lowered for; only that arm asks.
 */
export function navMeshBuildArm(gates: {
    readonly obstacles: number | undefined;
    readonly tiles: number | undefined;
    readonly tileSize: boolean;
    readonly connections: () => boolean;
}):
    | { readonly features: readonly Feature[] }
    | {
          readonly refusal: string;
          readonly at: "tileSize" | "offMeshConnections";
      } {
    const { obstacles, tiles } = gates;
    if (obstacles === undefined || tiles === undefined)
        return {
            features: ["navigation:tile-cache", "navigation:arm-dispatch"],
        };
    if (obstacles <= 0 && tiles > 0)
        return { refusal: NAV_MESH_ARM_REFUSALS.tiled, at: "tileSize" };
    if (obstacles <= 0) return { features: [] };
    if (gates.tileSize && tiles === 0)
        return { refusal: NAV_MESH_ARM_REFUSALS.zeroTiles, at: "tileSize" };
    if (gates.connections())
        return {
            refusal: NAV_MESH_ARM_REFUSALS.connections,
            at: "offMeshConnections",
        };
    return { features: ["navigation:tile-cache"] };
}

/**
 * The `AgentParameters` fields the pinned `addAgent` forwards and the
 * caller must supply, each with its `bbl::pal::NavAgentParams` field. The
 * three it defaults with `?? N` are read off it
 * (`pinnedAgentParamDefaults`); `reachRadius` is declared upstream and
 * forwarded nowhere, so it is refused at the call site instead
 * (`AGENT_REACH_RADIUS_REFUSAL`).
 */
export const AGENT_FLOAT_PARAMS: readonly (readonly [string, string])[] = [
    ["radius", "radius"],
    ["height", "height"],
    ["maxAcceleration", "max_acceleration"],
    ["maxSpeed", "max_speed"],
    ["collisionQueryRange", "collision_query_range"],
    ["pathOptimizationRange", "path_optimization_range"],
    ["separationWeight", "separation_weight"],
];

/** Every `AgentParameters` member a reached `addAgent` may name. */
export function agentParamNames(): string[] {
    return [
        ...AGENT_FLOAT_PARAMS.map(([name]) => name),
        ...pinnedAgentParamDefaults().map(([name]) => name),
        "reachRadius",
    ];
}

/** An agent naming another member refuses with this. */
export const AGENT_PARAM_REFUSAL =
    "Reached crowd agents name the pinned dtCrowdAgentParams fields.";

/** A float agent field the caller omits refuses with this. */
export function agentParamRequiredRefusal(name: string): string {
    return `addAgent requires '${name}'; the pinned parameters carry no default for it.`;
}

export const AGENT_REACH_RADIUS_REFUSAL =
    "addAgent's reachRadius is declared but never forwarded to the crowd by the pinned module.";

/** A float agent field's store, its value a double. */
export function agentFloatParamCpp(
    parameters: string,
    field: string,
    value: string,
): string {
    return `${parameters}.${field} = static_cast<float>(${value});`;
}

/** A defaulted agent field's store (`pinnedAgentParamDefaults`), its value a double. */
export function agentByteParamCpp(
    parameters: string,
    field: string,
    value: string,
): string {
    return `${parameters}.${field} = static_cast<unsigned char>(${value});`;
}
