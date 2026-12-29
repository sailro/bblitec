import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";
import { navigationBuildPlanDeclarations } from "../src/lowering/navigation-build-plan.js";
import { navigationLibraryHeader } from "../src/lowering/navigation-library.js";
import { navigationQueryNodesDeclaration } from "../src/lowering/navigation-lowerer.js";
import {
    navigationMeshQueryDeclarations,
    navigationMeshQueryDefinitions,
    navigationSearchBoxes,
} from "../src/lowering/navigation-mesh-queries.js";
import { navigationReadyDefinition } from "../src/lowering/navigation-source-queries.js";
import { sharedPinnedContext } from "../src/lowering/context.js";
import { pinnedHeader } from "../src/lowering/pinned-header.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";

const tools = optionalNativeFixtureTools();
const INCLUDES = [
    "<bblite/js_data.hpp>",
    "<bblite/pal_navigation.hpp>",
    "<bblite/pinned_records.hpp>",
    "<bblite/runtime.hpp>",
    "",
    "<cmath>",
    "<cstdint>",
    "<type_traits>",
    "<vector>",
];
function runNavigationFixture(
    name: string,
    files: Readonly<Record<string, string>> = {},
): string {
    const output = resolve("artifacts", name);
    mkdirSync(output, { recursive: true });
    const executable = join(output, `${name}.exe`);
    // The generated queries, and the node pool and both arms' build plans the
    // generated navigation header hands the PAL.
    const context = sharedPinnedContext();
    writeFileSync(
        join(output, "navigation_queries.hpp"),
        pinnedHeader(
            INCLUDES,
            [
                navigationQueryNodesDeclaration(),
                navigationSearchBoxes(context),
                navigationBuildPlanDeclarations(["solo", "tileCache"]),
                navigationMeshQueryDeclarations,
                navigationReadyDefinition(context),
                navigationMeshQueryDefinitions(context),
            ].join("\n"),
        ),
    );
    for (const [file, text] of Object.entries(files))
        writeFileSync(join(output, file), text);
    // The templates the PAL instantiates, where it includes them from.
    mkdirSync(join(output, "bblite", "upstream"), { recursive: true });
    writeFileSync(
        join(output, "bblite", "upstream", "navigation_library.hpp"),
        navigationLibraryHeader(true),
    );
    runNativeFixtureCompiler(tools!, [
        "/O2",
        "/DBBLITE_HAS_NAV_CROWD=1",
        "/DBBLITE_HAS_NAV_TILE_CACHE=1",
        `/Fo:${output}\\`,
        `/Fe:${executable}`,
        "/I",
        "native/src",
        "/I",
        output,
        `/external:I${join(nativeFixtureVcpkgRoot, "include/recastnavigation")}`,
        `test/fixtures/${name}.cpp`,
        "/link",
        `/LIBPATH:${join(nativeFixtureVcpkgRoot, "lib")}`,
        "Recast.lib",
        "Detour.lib",
        "DetourCrowd.lib",
        "DetourTileCache.lib",
        "RecastNavigationTileCache.lib",
    ]);
    return execFileSync(executable, {
        encoding: "utf8",
        timeout: 30000,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
            ...tools!.environment,
            PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools!.environment.PATH ?? ""}`,
        },
    });
}

test(
    "navigation releases independent plugins, crowds and failed builds",
    { skip: !tools },
    () => {
        assert.match(
            runNavigationFixture("navigation-lifetime-check"),
            /navigation-lifetime-check: ok/,
        );
    },
);

test(
    "navigation checks vector/query recovery and every allocation in the pinned solo-floor build",
    { skip: !tools },
    () => {
        const output = runNavigationFixture("navigation-allocation-check");
        assert.match(output, /vector-allocation-check: ok/);
        assert.match(
            output,
            /query-reinitialization-check: ok \(10 initial, 6 growing allocation sites\)/,
        );
        assert.match(
            output,
            /navigation-allocation-check: ok \(498 allocation sites\)/,
        );
    },
);

interface Point {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}
interface PinnedNavigation {
    createNavigationPluginAsync(): Promise<object>;
    createNavMeshFromSources(
        plugin: object,
        sources: readonly { positions: number[]; indices: number[] }[],
        params: { doNotReverseIndices: boolean },
    ): void;
    getClosestPoint(plugin: object, position: Point): Point;
    raycast(
        plugin: object,
        start: Point,
        end: Point,
    ): { hit: boolean; hitPoint?: Point };
    computePath(plugin: object, start: Point, end: Point): Point[];
    createNavCrowd(plugin: object, agents: number, radius: number): object;
    addAgent(
        crowd: object,
        position: Point,
        params: Readonly<Record<string, number>>,
    ): number;
    agentGoto(crowd: object, index: number, destination: Point): void;
    updateNavCrowd(crowd: object, delta: number): void;
    getAgentPosition(crowd: object, index: number): Point;
}

test(
    "navigation queries answer as the pinned module does",
    { skip: !tools },
    async () => {
        // A floor around a square hole, and an island no path reaches.
        const positions: number[] = [];
        const indices: number[] = [];
        for (const [x0, z0, x1, z1] of [
            [-10, -10, 10, -3],
            [-10, 3, 10, 10],
            [-10, -3, -3, 3],
            [3, -3, 10, 3],
            [14, -10, 24, 10],
        ] as const) {
            const base = positions.length / 3;
            positions.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x1, 0, z0);
            indices.push(...[0, 1, 2, 0, 2, 3].map((index) => base + index));
        }
        const at = (x: number, z: number, y = 0): Point => ({ x, y, z });
        const segments: readonly (readonly [Point, Point])[] = [
            [at(-8.1, -7.7), at(8.2, -7.6)],
            [at(-8, 0.5), at(8, -0.5)],
            [at(-8.25, -7, 0.4), at(7.5, 8.75, 0.3)],
            [at(-1.3, -7.9), at(-0.7, 8.1)],
            // The goal is on the island, so the path ends at its near side.
            [at(-8.3, 0.7), at(20.1, 0.9)],
            // Off the mesh, inside the search box.
            [at(10.3, 0.7), at(-8.2, 0.6)],
        ];
        // Outside it the pin's snapped point is unspecified, but a ray from
        // there misses and an agent sent there keeps its target.
        const offMesh = at(0, 0);

        const lite = await importPinnedModule<PinnedNavigation>(
            "navigation/navigation.js",
        );
        const plugin = await lite.createNavigationPluginAsync();
        lite.createNavMeshFromSources(plugin, [{ positions, indices }], {
            doNotReverseIndices: true,
        });
        const expected: (readonly [string, readonly Point[]])[] = [];
        const ray = (start: Point, end: Point): void => {
            const { hit, hitPoint } = lite.raycast(plugin, start, end);
            assert.equal(hit, hitPoint !== undefined);
            expected.push(["ray", hitPoint ? [hitPoint] : []]);
        };
        for (const [start, end] of segments) {
            expected.push(["closest", [lite.getClosestPoint(plugin, start)]]);
            ray(start, end);
            expected.push(["path", lite.computePath(plugin, start, end)]);
        }
        ray(offMesh, segments[0]![1]);
        const crowd = lite.createNavCrowd(plugin, 4, 0.5);
        const agent = lite.addAgent(crowd, at(-8, -8), {
            radius: 0.5,
            height: 2,
            maxAcceleration: 8,
            maxSpeed: 3,
            collisionQueryRange: 4,
            pathOptimizationRange: 8,
            separationWeight: 1,
        });
        for (const target of [...segments.map(([, end]) => end), offMesh]) {
            lite.agentGoto(crowd, agent, target);
            for (let step = 0; step < 30; step++)
                lite.updateNavCrowd(crowd, 1 / 60);
            expected.push(["agent", [lite.getAgentPosition(crowd, agent)]]);
        }
        const rays = expected.filter(([name]) => name === "ray");
        assert.ok(rays.some(([, points]) => points.length > 0));
        assert.ok(rays.some(([, points]) => points.length === 0));

        const lanes = (values: readonly number[]): string =>
            values.map((value) => value.toString()).join(", ");
        const vec = ({ x, y, z }: Point): string => `{${lanes([x, y, z])}}`;
        const output = runNavigationFixture("navigation-queries-check", {
            "navigation_scenario.hpp": `#pragma once
#include <bblite/pal_navigation.hpp>
#include <bblite/runtime.hpp>
#include <utility>
#include <vector>
const bbl::pal::NavMeshGeometry scenario_geometry{{${lanes(positions)}}, {${lanes(indices)}}};
const std::vector<std::pair<bbl::Vec3d, bbl::Vec3d>> scenario_segments{${segments
                .map(([start, end]) => `{${vec(start)}, ${vec(end)}}`)
                .join(", ")}};
const bbl::Vec3d scenario_off_mesh${vec(offMesh)};
`,
        });
        const actual = output.trim().split(/\r?\n/);
        assert.equal(actual.length, expected.length);
        for (const [index, [name, points]] of expected.entries()) {
            const [label, ...values] = actual[index]!.split(" ");
            assert.equal(label, name);
            const wanted = points.flatMap(({ x, y, z }) => [x, y, z]);
            assert.equal(
                values.length,
                wanted.length,
                `${name} ${index}: ${actual[index]} for ${wanted.join(" ")}`,
            );
            for (const [lane, value] of wanted.entries())
                assert.ok(
                    Math.abs(Number(values[lane]) - value) <= 1e-5,
                    `${name} ${index}: ${actual[index]} for ${wanted.join(" ")}`,
                );
        }
    },
);

/** The wrapper objects a pinned plugin holds, as far as the corridor test reads them. */
interface PinnedNavigationInternals {
    readonly _recast: {
        getNavMeshPositionsAndIndices(
            navMesh: object,
        ): [positions: number[], indices: number[]];
    };
    readonly _navMesh: object;
    readonly _navMeshQuery: {
        findNearestPoly(
            position: Point,
            options: { halfExtents: Point },
        ): { nearestRef: number };
        findPath(
            startRef: number,
            endRef: number,
            start: Point,
            end: Point,
        ): {
            polys: { size: number; get(index: number): number };
        };
    };
}

test(
    "a path from an edge two polygons share takes the pinned module's corridor",
    { skip: !tools },
    async () => {
        // A floor around nine pillars: rows of polygons whose bounds share a
        // minimum, which Detour's tree sorts as equal keys.
        const positions: number[] = [];
        const indices: number[] = [];
        const quad = (x0: number, z0: number, x1: number, z1: number): void => {
            const base = positions.length / 3;
            positions.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x1, 0, z0);
            indices.push(...[0, 1, 2, 0, 2, 3].map((index) => base + index));
        };
        const lines = [-14, -10, -7, -2, 1, 6, 9, 14];
        for (let row = 0; row + 1 < lines.length; row++)
            for (let column = 0; column + 1 < lines.length; column++)
                if (row % 2 === 0 || column % 2 === 0)
                    quad(
                        lines[column]!,
                        lines[row]!,
                        lines[column + 1]!,
                        lines[row + 1]!,
                    );
        const lite = await importPinnedModule<PinnedNavigation>(
            "navigation/navigation.js",
        );
        const plugin = await lite.createNavigationPluginAsync();
        lite.createNavMeshFromSources(plugin, [{ positions, indices }], {
            doNotReverseIndices: true,
        });
        const {
            _recast: recast,
            _navMesh: mesh,
            _navMeshQuery: query,
        } = plugin as PinnedNavigationInternals;
        // The corners and the edge midpoints of the mesh's own triangles.
        const [vertices, triangles] =
            recast.getNavMeshPositionsAndIndices(mesh);
        const corner = (index: number): Point => ({
            x: vertices[index * 3]!,
            y: vertices[index * 3 + 1]!,
            z: vertices[index * 3 + 2]!,
        });
        const starts = triangles.flatMap((from, index) => {
            const to = triangles[index % 3 === 2 ? index - 2 : index + 1]!;
            const a = corner(from);
            const b = corner(to);
            const middle = {
                x: Math.fround((a.x + b.x) / 2),
                y: Math.fround((a.y + b.y) / 2),
                z: Math.fround((a.z + b.z) / 2),
            };
            return [a, middle];
        });
        const halfExtents = { x: 0.5, y: 1, z: 0.5 };
        const goal = { x: 13, y: 0, z: 12.5 };
        const goalRef = query.findNearestPoly(goal, {
            halfExtents,
        }).nearestRef;
        const expected = starts.map((start) => {
            const { nearestRef } = query.findNearestPoly(start, {
                halfExtents,
            });
            const { polys } = query.findPath(nearestRef, goalRef, start, goal);
            return Array.from({ length: polys.size }, (_, index) =>
                polys.get(index),
            ).join(" ");
        });
        assert.ok(new Set(expected).size > 20);
        const vec = ({ x, y, z }: Point): string => `{${x}, ${y}, ${z}}`;
        const output = runNavigationFixture("navigation-corridors-check", {
            "navigation_scenario.hpp": `#pragma once
#include <bblite/pal_navigation.hpp>
#include <array>
#include <vector>
const bbl::pal::NavMeshGeometry scenario_geometry{{${positions.join(", ")}}, {${indices.join(", ")}}};
const std::vector<std::array<double, 3>> scenario_starts{${starts.map(vec).join(", ")}};
const std::array<double, 3> scenario_goal${vec(goal)};
const std::array<double, 3> scenario_extents${vec(halfExtents)};
`,
        });
        assert.deepEqual(output.trim().split(/\r?\n/), expected);
    },
);

test("navigation build plans are lowered from the recast-navigation packages", () => {
    const solo = navigationBuildPlanDeclarations(["solo"]);
    // Each rcConfig store narrows at the field's own width, as the wrapper's
    // setter does, and each comparison is JavaScript's: against the double
    // 0.9, which a float-width port would have spelled 0.9f.
    assert.match(
        solo,
        /rcConfig\.minRegionArea = bbl::js::numeric_store_value<std::remove_reference_t<decltype\(rcConfig\.minRegionArea\)>>/,
    );
    assert.match(
        solo,
        /static_cast<double>\(rcConfig\.detailSampleDist\) < 0\.9 \?/,
    );
    // The spreads between the pinned cfg and createRcConfig resolve per
    // key: a key the scene may give falls back to the wrapper's default,
    // and one the solo arm's cfg never carries is that default alone.
    assert.match(
        solo,
        /params\.cs\.has_value\(\).*bbl::js::present\(params\.cs\) : 0\.2/,
    );
    assert.match(
        solo,
        /rcConfig\.tileSize = bbl::js::numeric_store_value<[^;]*>\(0\.0\);/,
    );
    assert.match(solo, /navMeshCreateParams\.buildBvTree = true;/);
    // Core's setOffMeshConnections packs the scene's connections with the
    // optional members' own defaults, and the generator calls it only when
    // the scene gives a non-empty list.
    assert.match(
        solo,
        /if \([^\n]*params\.off_mesh_connections\.size\(\)[^\n]*> 0\.0[^\n]*\) \{\s*navMeshCreateParams\.offMeshConnections = set_off_mesh_connections\(params\.off_mesh_connections\);/,
    );
    assert.match(solo, /return bbl::pal::NavOffMeshPacking\{\};/);
    assert.match(
        solo,
        /userIds\.push_back\(\(!connection\.user_id\.has_value\(\) \? \(1000\.0 \+ i\) : \(\*connection\.user_id\)\)\);/,
    );
    const tile = navigationBuildPlanDeclarations(["tileCache"]);
    // The tile-cache arm's cfg always sets its own three, the pin's `?? N`
    // included.
    assert.match(
        tile,
        /params\.expected_layers_per_tile\.has_value\(\) \? 1\.0 : bbl::js::present\(params\.expected_layers_per_tile\)/,
    );
    assert.match(tile, /bbl::js::present\(params\.max_obstacles\)/);
    // The package's own tile/poly bit split, over its own dtIlog2.
    assert.match(tile, /inline double dt_ilog2\(\s*double v\)/);
    assert.match(tile, /dt_ilog2\(dt_next_pow2\(/);
    // The tile grid is the one pair of locals the rest of generateTileCache
    // reads out of its step.
    assert.match(
        tile,
        /return bbl::pal::NavTileGrid\{tileWidth, tileHeight\};/,
    );
    assert.match(tile, /build\.linear_allocator_capacity = 32000\.0;/);
});

test("the wrapper JavaScript over Recast/Detour objects is lowered as templates", () => {
    const library = navigationLibraryHeader(true);
    // Core's navmesh walk: each wrapper accessor is the raw member it
    // reads, and a null tile header is skipped as the wrapper's null.
    assert.match(
        library,
        /template <typename NavMesh>\s*inline bbl::pal::NavMeshPositionsAndIndices get_nav_mesh_positions_and_indices\(/,
    );
    assert.match(
        library,
        /navMesh->getTile\(bbl::js::NumberArgument\{static_cast<double>\(tileIndex\)\}\)/,
    );
    assert.match(library, /if \(tileHeader == nullptr\) \{\s*continue;/);
    assert.match(
        library,
        /indices\.push_back\(static_cast<double>\(tri\+\+\)\);/,
    );
    // The solo generator's normalization, over the glue's walkable area.
    assert.match(
        library,
        /solo_nav_mesh_poly_areas_and_flags\(\s*PolyMesh\* polyMesh,\s*double walkableArea\)/,
    );
    assert.match(library, /polyMesh->areas\[[^\]]*\]\) == walkableArea\)/);
    // The tile-cache default process, only where the scene has a cache.
    assert.match(library, /inline void default_tile_cache_mesh_process\(/);
    assert.doesNotMatch(
        navigationLibraryHeader(false),
        /default_tile_cache_mesh_process/,
    );
});
