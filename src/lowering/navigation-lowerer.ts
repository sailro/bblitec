import {
    numericObject,
    provenance,
    WRAPPER_CORE,
    wrapperClassDeclaration,
    wrapperModule,
} from "./navigation-wrappers.js";
/**
 * The navigation family, lowered from `src/navigation/navigation.ts`.
 *
 * The pin draws the same line physics does: everything in the pinned
 * module is Babylon behaviour written against the `@recast-navigation`
 * wrapper surface, and that surface is the PAL's
 * (`bblite/pal_navigation.hpp`), implemented against the very
 * recastnavigation commit the wrapper's wasm compiles. Unlike physics,
 * nothing is substituted: the two sides run the same library, so the
 * navmesh and its queries are expected to agree with the browser up to
 * float rounding.
 *
 * What this lowerer emits is the pinned module's own logic:
 *
 * - `_mergeMeshes`: each mesh's CPU positions through its worldMatrix,
 *   merged with a running vertex base, and index winding reversed
 *   (i, i+2, i+1). The native loader bakes the pin's own mirrored
 *   world into its vertices (measured: the baked stream equals the
 *   pin's merged stream on the nav asset), so the emitted merge passes
 *   the baked positions through, asserted against the pin's own
 *   multiply rows.
 * - `_createNavMeshFromMerged`'s dispatch: the tiled arm refuses by
 *   name; the solo and tile-cache arms hand the merged geometry to the
 *   PAL, whose build replays the generator's library calls over a plan of
 *   every number the generator computes -- lowered from the installed
 *   packages by `navigation-build-plan.ts`, under the package versions it
 *   came from.
 * - `createDebugNavMeshGeometry` is lowered whole over the PAL's walk
 *   (`navigation-library.ts`), and `raycast`, `getClosestPoint`,
 *   `computePath` and `agentGoto` over its raw Detour calls
 *   (`navigation-mesh-queries.ts`).
 * - `createNavCrowd`, `addAgent` and `getAgentPosition` call the PAL's
 *   wrapper surface, and what the pinned module adds on top — the three
 *   `?? N` agent-parameter defaults, the `{0,0,0}` an absent agent reads
 *   as — is emitted here. The query every build arm ends with is the
 *   wrapper's `NavMeshQuery`, whose node pool is read from the installed
 *   package with the build defaults.
 */
import ts from "typescript";
import {
    LoweredSource,
    LoweringContext,
    numericValue,
    sharedPinnedContext,
    variableInitializer,
} from "./context.js";
import {
    navigationBuildPlanDeclarations,
    NAV_MESH_ARM_REFUSALS,
    type NavigationBuildArm,
} from "./navigation-build-plan.js";
import { navigationDebugGeometryDefinition } from "./navigation-library.js";
import {
    navigationSourceQueryDeclarations,
    navigationMeshMergeDefinition,
    navigationSourceQueryDefinitions,
} from "./navigation-source-queries.js";
import {
    navigationMeshQueryDeclarations,
    navigationMeshQueryDefinitions,
    navigationSearchBoxes,
} from "./navigation-mesh-queries.js";
import { pinnedHeader } from "./pinned-header.js";
import { pinnedOptionFallback } from "./pinned-option-defaults.js";
import { doubleLiteral, stringLiteral } from "../cpp-literals.js";
import { featureMacroInclude } from "../feature-macros.js";

const NAVIGATION_MODULE = "src/navigation/navigation.ts";

/**
 * The Detour node pool every build arm's query initializes with: the
 * `params?.maxNodes ?? <n>` of `NavMeshQuery`'s constructor, read from the
 * installed core package and stamped with its version.
 */
export function navigationQueryNodesDeclaration(): string {
    const constructor = wrapperClassDeclaration("NavMeshQuery").members.find(
        ts.isConstructorDeclaration,
    );
    if (!constructor)
        throw new Error(
            `${WRAPPER_CORE} no longer declares NavMeshQuery's constructor.`,
        );
    const maxNodes = numericValue(
        pinnedOptionFallback(sharedPinnedContext(), constructor, {
            member: "maxNodes",
        }),
        wrapperModule(WRAPPER_CORE),
    );
    return `/** ${provenance("core", "NavMeshQuery")} */
inline constexpr double navigation_query_max_nodes = ${doubleLiteral(maxNodes)};`;
}

/**
 * The PAL `NavAgentParams` byte field each `AgentParameters` flag lands
 * in. Which of them the pinned `addAgent` defaults, and to what, is its
 * own: `pinnedAgentParamDefaults` reads them.
 */
const AGENT_BYTE_FIELDS: ReadonlyMap<string, string> = new Map([
    ["updateFlags", "update_flags"],
    ["obstacleAvoidanceType", "obstacle_avoidance_type"],
    ["queryFilterType", "query_filter_type"],
]);

let agentDefaults: readonly (readonly [string, string, number])[] | undefined;

/**
 * The `AgentParameters` fields the pinned `addAgent` resolves with a
 * `?? <default>` before the wrapper's spread ever sees them: the pinned
 * name, the PAL field it lands in, and the pin's number, read from each
 * `<name>: params.<name> ?? <N>` property of its `agentParams` record.
 * `intrinsics/navigation.ts` emits these numbers where a scene leaves
 * the field out.
 */
export function pinnedAgentParamDefaults(): readonly (readonly [
    string,
    string,
    number,
])[] {
    if (agentDefaults) return agentDefaults;
    const context: LoweringContext = sharedPinnedContext();
    const { file, declaration } = context.functionDeclaration(
        NAVIGATION_MODULE,
        "addAgent",
    );
    const agentParams = context.objectInitializer(declaration, "agentParams");
    const defaults: (readonly [string, string, number])[] = [];
    for (const property of agentParams.properties) {
        if (!ts.isPropertyAssignment(property)) continue;
        const nullish = context.nullishDefault(property.initializer);
        if (!nullish) continue;
        const name = context.propertyName(property.name);
        const path = context.propertyPath(nullish.left);
        const field = name ? AGENT_BYTE_FIELDS.get(name) : undefined;
        if (!name || path?.join(".") !== `params.${name}` || !field) {
            context.contractError(
                property,
                "Expected addAgent to default only the agent parameter " +
                    `bytes [${[...AGENT_BYTE_FIELDS.keys()].join(", ")}], ` +
                    "each from its own params field.",
            );
        }
        defaults.push([name, field, context.numericValue(nullish.right, file)]);
    }
    if (defaults.length !== AGENT_BYTE_FIELDS.size) {
        context.contractError(
            agentParams,
            "Expected addAgent to default every agent parameter byte " +
                `[${[...AGENT_BYTE_FIELDS.keys()].join(", ")}].`,
        );
    }
    agentDefaults = defaults;
    return defaults;
}

function wrapperNumericDefaults(
    variableName: string,
    moduleSpecifier: string,
): ReadonlyMap<string, number> {
    const file = wrapperModule(moduleSpecifier);
    return numericObject(
        variableInitializer(file, variableName),
        file,
        `${moduleSpecifier}'s ${variableName}`,
    );
}

/**
 * `_createNavMeshFromMerged`'s dispatch over the arms reached: the one arm
 * generation proved, or, where it could not, the pin's own test,
 * `maxObstacles` first and `tileSize` second, an arm not lowered throwing
 * its refusal.
 */
function navigationArmDispatch(arms: readonly NavigationBuildArm[]): string {
    const tileCache = `bbl::pal::navigation_create_tile_cache_nav_mesh(
        plugin, merged, tile_cache_nav_mesh_build(merged, params),
        navigation_query_max_nodes);`;
    const solo = `bbl::pal::navigation_create_solo_nav_mesh(
        plugin, merged, solo_nav_mesh_build(merged, params),
        navigation_query_max_nodes);`;
    if (arms.length === 1)
        return `    // The pin dispatches on maxObstacles here; generation already did,
    // and the arm it proved is the one emitted -- so a scene that builds a
    // cache carries no solo call, and one that does not carries neither
    // the tile-cache call nor the obstacle surface behind it.
    ${arms[0] === "tileCache" ? tileCache : solo}`;
    const refuse = (message: string): string =>
        `throw std::runtime_error(${stringLiteral(message)});`;
    return `    if (params.max_obstacles.value_or(0.0) > 0.0) {
        if (params.tile_size.has_value() && *params.tile_size == 0.0)
            ${refuse(NAV_MESH_ARM_REFUSALS.zeroTiles)}
        if (!params.off_mesh_connections.empty())
            ${refuse(NAV_MESH_ARM_REFUSALS.connections)}
        ${tileCache}
        return;
    }
    if (params.tile_size.value_or(0.0) > 0.0)
        ${refuse(NAV_MESH_ARM_REFUSALS.tiled)}
    ${solo}`;
}

export class NavigationLowerer {
    public constructor(private readonly context: LoweringContext) {}

    /**
     * @param arms The build arms reached builds take. Generation decided
     * each it could: one arm emits one call and one surface, not a
     * run-time test of a settled fact; both keep the pin's own test.
     * @param sceneMeshes Whether a scene renderer owns meshes: only then
     * does `createNavMesh` (which takes an engine's meshes) lower, with
     * the world composition `renderer_plan.hpp` carries.
     */
    public lowerNavigation(
        arms: readonly NavigationBuildArm[],
        sceneMeshes: boolean,
    ): LoweredSource {
        const tileCache = arms.includes("tileCache");
        const modulePath = NAVIGATION_MODULE;
        const symbolName = "createNavMesh";

        // _mergeMeshes: the world multiply rows and the winding reversal
        // the emitted merge folds. The pin's worldMatrix is applied as
        // three dot-product rows; the emitted pass-through stands on
        // those rows being exactly the mirrored product the native bake
        // already performed, so the rows are the anchor.
        const { declaration: merge } = this.context.functionDeclaration(
            modulePath,
            "_mergeMeshes",
        );
        for (const [lane, row] of [
            ["x", "x * wm[0] + y * wm[4] + z * wm[8] + wm[12]"],
            ["y", "x * wm[1] + y * wm[5] + z * wm[9] + wm[13]"],
            ["z", "x * wm[2] + y * wm[6] + z * wm[10] + wm[14]"],
        ] as const) {
            this.context.expectShapeCount(
                merge,
                row,
                `the merge world-matrix ${lane} row`,
            );
        }
        // The reversed triple: indices (i, i+2, i+1) plus the vertex
        // base. The lead shape counts twice because the pin's
        // `doNotReverseIndices` arm is a straight per-index copy of the
        // same expression; the intrinsic refuses that option, which is
        // what makes the reversed triple the arm this emission mirrors.
        for (const [shape, count] of [
            ["meshIdx[i] + vertBase", 2],
            ["meshIdx[i + 2] + vertBase", 1],
            ["meshIdx[i + 1] + vertBase", 1],
        ] as const) {
            this.context.expectShapeCount(
                merge,
                shape,
                "the merge winding arms over a running vertex base",
                count,
            );
        }
        this.context.assertExpressionShape(
            this.context.variableInitializer(merge, "vertBase"),
            "0",
            "Merge vertex base start",
        );

        // The other arm of `mesh.worldMatrix`: a scene-code mesh carries
        // no parent, so `getWorldMatrix` returns its local TRS
        // unmultiplied and the merge's rows read that matrix directly.
        // The identity short-circuit is bit-equal to composing an
        // identity transform, so the emitted composition covers both.
        const { declaration: composeLocal } = this.context.functionDeclaration(
            "src/scene/world-matrix-state.ts",
            "composeTrsLocalMatrixIntoBuffer",
        );
        this.context.expectShapeCount(
            composeLocal,
            "composeMat4IntoBuffer(local, 0, position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w, scaling.x, scaling.y, scaling.z)",
            "the unparented local world matrix",
        );

        // _createNavMeshFromMerged: the dispatch this emission mirrors.
        const { declaration: fromMerged } = this.context.functionDeclaration(
            modulePath,
            "_createNavMeshFromMerged",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(fromMerged, "needsTileCache"),
            "(params.maxObstacles ?? 0) > 0",
            "Tile-cache dispatch",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(fromMerged, "needsTiled"),
            "(params.tileSize ?? 0) > 0",
            "Tiled dispatch",
        );
        if (
            !this.context.hasCall(fromMerged, "generateSoloNavMesh") &&
            !this.context.hasNode(
                fromMerged,
                (node) =>
                    ts.isPropertyAccessExpression(node) &&
                    node.name.text === "generateSoloNavMesh",
            )
        ) {
            this.context.contractError(
                fromMerged,
                "Expected the solo arm to build through generateSoloNavMesh.",
            );
        }

        // createNavCrowd: the wrapper's constructor over the plugin's
        // own navmesh, with the two numbers the scene named.
        const { declaration: createCrowd } = this.context.functionDeclaration(
            modulePath,
            "createNavCrowd",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(createCrowd, "crowd"),
            "new Crowd(plugin._navMesh, { maxAgents, maxAgentRadius })",
            "Crowd construction",
        );

        // addAgent: the three `?? N` defaults the pinned module resolves
        // before the wrapper sees them -- read off these same sites by
        // `pinnedAgentParamDefaults`, which refuses a shape it does not
        // know -- and the index it hands back.
        const { declaration: addAgent } = this.context.functionDeclaration(
            modulePath,
            "addAgent",
        );
        const agentParams = this.context.objectInitializer(
            addAgent,
            "agentParams",
        );
        pinnedAgentParamDefaults();
        this.context.assertExpressionShape(
            this.context.propertyInitializer(agentParams, "userData"),
            "0",
            "Agent parameter 'userData'",
        );
        // Every key the wrapper defaults is supplied above, so its own
        // `{...crowdAgentParamsDefaults, ...params}` spread is fully
        // overridden and the PAL owes those numbers nothing. A wrapper
        // that grows a twelfth default would start reaching the agent,
        // which is what this check refuses.
        const suppliedAgentKeys = new Set(
            agentParams.properties.flatMap((property) =>
                ts.isPropertyAssignment(property) &&
                ts.isIdentifier(property.name)
                    ? [property.name.text]
                    : [],
            ),
        );
        for (const key of wrapperNumericDefaults(
            "crowdAgentParamsDefaults",
            WRAPPER_CORE,
        ).keys()) {
            if (!suppliedAgentKeys.has(key)) {
                throw new Error(
                    `@recast-navigation/core defaults crowd agent ` +
                        `parameter '${key}', which the pinned addAgent ` +
                        `does not supply — so the wrapper's default now ` +
                        `reaches the agent and pal_navigation_recast.cpp ` +
                        `has to carry it.`,
                );
            }
        }
        this.context.expectShapeCount(
            addAgent,
            "agent.agentIndex",
            "the agent index addAgent returns",
        );

        // getAgentPosition: the optional read and its zero fallback.
        const { declaration: agentPosition } = this.context.functionDeclaration(
            modulePath,
            "getAgentPosition",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(agentPosition, "p"),
            "crowd._crowd.getAgent(index)?.position()",
            "Agent position read",
        );
        this.context.expectShapeCount(
            agentPosition,
            "{ x: 0, y: 0, z: 0 }",
            "the absent-agent position fallback",
        );

        // The obstacle surface belongs to the tile cache: a solo
        // build has no cache for it to act on, so a scene that did
        // not ask for one carries neither the entry points nor the
        // PAL half behind them.
        const obstacleDeclarations = tileCache
            ? `bbl::pal::NavObstacleHandle add_box_obstacle(
    bbl::pal::NavigationHandle plugin,
    Vec3d position,
    Vec3d half_extents,
    double angle);
bbl::pal::NavObstacleHandle add_cylinder_obstacle(
    bbl::pal::NavigationHandle plugin,
    Vec3d position,
    double radius,
    double height);
void remove_obstacle(
    bbl::pal::NavigationHandle plugin,
    bbl::pal::NavObstacleHandle obstacle);
void update_nav_mesh_obstacles(bbl::pal::NavigationHandle plugin);`
            : "";
        const obstacleDefinitions = tileCache
            ? `bbl::pal::NavObstacleHandle add_box_obstacle(
    bbl::pal::NavigationHandle plugin,
    Vec3d position,
    Vec3d half_extents,
    double angle) {
    // A refused add is null upstream, and every reached use of the handle
    // is a later removeObstacle, so the refusal surfaces here rather than
    // as a remove that silently names nothing.
    const std::optional<bbl::pal::NavObstacleHandle> added =
        bbl::pal::navigation_add_box_obstacle(
            plugin,
            nav_vec3(position),
            nav_vec3(half_extents),
            static_cast<float>(angle));
    if (!added) {
        throw std::runtime_error(
            "addBoxObstacle failed: the tile cache holds no room for "
            "another obstacle.");
    }
    return *added;
}

bbl::pal::NavObstacleHandle add_cylinder_obstacle(
    bbl::pal::NavigationHandle plugin,
    Vec3d position,
    double radius,
    double height) {
    const std::optional<bbl::pal::NavObstacleHandle> added =
        bbl::pal::navigation_add_cylinder_obstacle(
            plugin,
            nav_vec3(position),
            static_cast<float>(radius),
            static_cast<float>(height));
    if (!added) {
        throw std::runtime_error(
            "addCylinderObstacle failed: the tile cache holds no room for "
            "another obstacle.");
    }
    return *added;
}

void remove_obstacle(
    bbl::pal::NavigationHandle plugin,
    bbl::pal::NavObstacleHandle obstacle) {
    bbl::pal::navigation_remove_obstacle(plugin, obstacle);
}

void update_nav_mesh_obstacles(bbl::pal::NavigationHandle plugin) {
    bbl::pal::navigation_update_obstacles(plugin);
}
`
            : "";

        return {
            modulePath,
            symbolName,
            header: pinnedHeader(
                [
                    "<bblite/js_data.hpp>",
                    "<bblite/pal_navigation.hpp>",
                    "<bblite/pinned_records.hpp>",
                    "<bblite/runtime.hpp>",
                    "",
                    "<cmath>",
                    "<cstdint>",
                    "<type_traits>",
                    "<vector>",
                ],
                `
bbl::pal::NavigationHandle create_navigation_plugin();
${
    sceneMeshes
        ? `void create_nav_mesh(
    Engine& engine,
    bbl::pal::NavigationHandle plugin,
    const std::vector<MeshHandle>& meshes,
    const bbl::pal::NavMeshBuildParams& params);
`
        : ""
}${obstacleDeclarations}
${navigationSourceQueryDeclarations}
${navigationQueryNodesDeclaration()}
${navigationSearchBoxes(this.context)}
${navigationBuildPlanDeclarations(arms)}
bbl::pal::NavDebugGeometry create_debug_nav_mesh_geometry(
    bbl::pal::NavigationHandle plugin);
${navigationMeshQueryDeclarations}
void update_nav_crowd(
    bbl::pal::NavCrowdHandle crowd,
    double delta_seconds);
bbl::pal::NavCrowdHandle create_nav_crowd(
    bbl::pal::NavigationHandle plugin,
    double max_agents,
    double max_agent_radius);
double add_agent(
    bbl::pal::NavCrowdHandle crowd,
    Vec3d position,
    const bbl::pal::NavAgentParams& params);
Vec3d get_agent_position(
    bbl::pal::NavCrowdHandle crowd,
    double index);
`,
            ),
            source: `// ${this.context.provenance(modulePath, symbolName, "createNavigationPluginAsync, createDebugNavMeshGeometry, raycast")}
#include <${featureMacroInclude("BBLITE_HAS_NAV_CROWD")}>
#include <bblite/upstream/navigation.hpp>
#include <bblite/mesh_cpu_streams.hpp>
${
    sceneMeshes
        ? `// The merge composes each caster's own world through the one emitted
// composition every consumer reads, so a mesh that gained a transform-node
// parent follows it here too.
#include <bblite/upstream/renderer_plan.hpp>
`
        : ""
}
#include <array>
#include <cmath>
#include <cstddef>
#include <optional>
#include <stdexcept>
#include <utility>

namespace bbl::upstream {

bbl::pal::NavigationHandle create_navigation_plugin() {
    return bbl::pal::navigation_create_plugin();
}

static void create_nav_mesh_from_merged(bbl::pal::NavigationHandle plugin,
    const bbl::pal::NavMeshGeometry& merged, const bbl::pal::NavMeshBuildParams& params) {
${navigationArmDispatch(arms)}
}

${navigationSourceQueryDefinitions(this.context)}

void create_nav_mesh_from_sources(bbl::pal::NavigationHandle plugin,
    const std::vector<NavMeshSource>& sources, const bbl::pal::NavMeshBuildParams& params,
    bool doNotReverseIndices) {
    const auto merged = merge_nav_mesh_sources(sources, doNotReverseIndices);
    create_nav_mesh_from_merged(plugin, merged, params);
}

${
    sceneMeshes
        ? `${navigationMeshMergeDefinition(this.context)}
void create_nav_mesh(
    Engine& engine,
    bbl::pal::NavigationHandle plugin,
    const std::vector<MeshHandle>& meshes,
    const bbl::pal::NavMeshBuildParams& params) {
    const auto merged = merge_nav_meshes(engine, meshes);
    create_nav_mesh_from_merged(plugin, merged, params);
}
`
        : ""
}
/** A double the port carries, at the float width the seam takes. */
bbl::pal::NavVec3 nav_vec3(Vec3d value) {
    return bbl::pal::NavVec3{
        static_cast<float>(value.x),
        static_cast<float>(value.y),
        static_cast<float>(value.z)};
}

${obstacleDefinitions}

${navigationDebugGeometryDefinition(this.context)}

${navigationMeshQueryDefinitions(this.context)}

#if BBLITE_HAS_NAV_CROWD
bbl::pal::NavCrowdHandle create_nav_crowd(
    bbl::pal::NavigationHandle plugin,
    double max_agents,
    double max_agent_radius) {
    return bbl::pal::navigation_create_crowd(
        plugin,
        static_cast<int>(max_agents),
        static_cast<float>(max_agent_radius));
}

double add_agent(
    bbl::pal::NavCrowdHandle crowd,
    Vec3d position,
    const bbl::pal::NavAgentParams& params) {
    return static_cast<double>(bbl::pal::navigation_add_agent(
        crowd,
        static_cast<float>(position.x),
        static_cast<float>(position.y),
        static_cast<float>(position.z),
        params));
}

// updateNavCrowd: one dtCrowd step at the delta the scene passes.
void update_nav_crowd(
    bbl::pal::NavCrowdHandle crowd,
    double delta_seconds) {
    bbl::pal::navigation_update_crowd(
        crowd,
        static_cast<float>(delta_seconds));
}

// getAgentPosition: the pin reads through an optional chain and answers
// {0, 0, 0} when the crowd holds no agent at that index.
Vec3d get_agent_position(
    bbl::pal::NavCrowdHandle crowd,
    double index) {
    const std::optional<bbl::pal::NavVec3> position =
        bbl::pal::navigation_agent_position(
            crowd, static_cast<int>(index));
    if (!position) {
        return Vec3d{0.0, 0.0, 0.0};
    }
    return Vec3d{position->x, position->y, position->z};
}
#endif

} // namespace bbl::upstream
`,
        };
    }
}
