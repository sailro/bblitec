import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { LineLowerer } from "../src/lowering/line-lowerer.js";
import {
    pinnedErrorCode,
    pinnedErrorCodeOf,
} from "../src/lowering/pinned-error.js";
import { doctoredContext } from "./doctored-store.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const modulePath = "src/mesh/create-line-system.ts";

/** Builds a line system, updates it, and reports what each step left. */
const program = (context: LoweringContext): string => `
#include <bblite/runtime.hpp>
#include <cstdio>
namespace bbl {
MeshHandle create_mesh_from_data(Engine& engine, const std::string& name,
    const std::vector<float>& positions, const std::vector<float>& normals,
    const std::vector<std::uint32_t>& indices, const std::vector<float>&,
    const std::vector<float>&, const std::vector<float>&,
    const std::vector<float>& colors) {
    std::printf("normals %zu indices", normals.size());
    for (const auto index : indices) std::printf(" %u", index);
    std::printf(" colors %zu\\n", colors.size());
    ModelGeometry geometry;
    geometry.owned_packed_geometry = true;
    geometry.attribute_capacities.color = static_cast<double>(colors.size());
    geometry.vertices.resize(positions.size() / 3u);
    engine.geometries.push_back(std::move(geometry));
    MeshRecord mesh;
    mesh.name = name;
    mesh.geometry = static_cast<std::uint32_t>(engine.geometries.size() - 1u);
    engine.meshes.push_back(std::move(mesh));
    return MeshHandle{static_cast<std::uint32_t>(engine.meshes.size() - 1u)};
}
void update_mesh_positions(Engine&, MeshHandle, const js::F32Array& positions, double, std::optional<double>, double) {
    std::printf("positions");
    for (const float value : positions) std::printf(" %g", value);
    std::printf("\\n");
}
void update_mesh_colors(Engine&, MeshHandle, const js::F32Array& colors, double, std::optional<double>, double) {
    std::printf("colors %zu\\n", colors.size());
}
}
${new LineLowerer(context).lowerLineSystem({ update: true }).source}
int main() {
    using namespace bbl;
    using Lines = std::vector<std::vector<Vec3>>;
    using Colors = std::vector<std::vector<Vec4>>;
    Engine engine;
    const auto attempt = [](auto run) {
        try { run(); std::printf("ok\\n"); }
        catch (const std::exception& error) { std::printf("%s\\n", error.what()); }
    };
    const Lines lines{{{0, 0, 0}, {1, 0, 0}, {1, 1, 0}}, {{5, 5, 5}}, {{2, 0, 0}, {3, 0, 0}}};
    const auto plain = create_line_system(engine, "plain", lines, {}, MaterialHandle{});
    const auto colored = create_line_system(engine, "colored", {{{0, 0, 0}, {1, 0, 0}}},
        Colors{{{1, 0, 0, 1}, {0, 1, 0, 1}}}, MaterialHandle{});
    update_line_system(engine, colored, {{{0, 2, 0}, {-1, 0, 4}}}, Colors{{{0, 0, 1, 1}, {0, 1, 1, 0.5f}}});
    const auto& geometry = engine.geometries.at(engine.meshes.at(colored.value).geometry);
    std::printf("bounds %g %g %g %g %g %g cpu %g %g\\n",
        geometry.bounds_min.x, geometry.bounds_min.y, geometry.bounds_min.z,
        geometry.bounds_max.x, geometry.bounds_max.y, geometry.bounds_max.z,
        geometry.vertices.at(1).position.z, geometry.vertices.at(1).color.w);
    attempt([&] { create_line_system(engine, "none", {}, {}, MaterialHandle{}); });
    attempt([&] { create_line_system(engine, "rows", lines, Colors{}, MaterialHandle{}); });
    attempt([&] { update_line_system(engine, colored, lines, {}); });
    attempt([&] { update_line_system(engine, plain, lines, Colors(3)); });
    attempt([&] {
        create_line_system(engine, "nan", {{{std::numeric_limits<float>::quiet_NaN(), 0, 0}}}, {}, MaterialHandle{});
    });
    engine.meshes.emplace_back();
    attempt([&] { update_line_system(engine, MeshHandle{static_cast<std::uint32_t>(engine.meshes.size() - 1u)}, lines, {}); });
}
`;

test("line systems follow the pinned flatten, update and refusals", (t) => {
    const tools = optionalNativeFixtureTools();
    if (!tools) return t.skip("Native fixture compiler unavailable.");
    const pinned = new LoweringContext();
    const code = (message: string) => `#${pinnedErrorCodeOf(pinned, message)}`;
    const update = pinned.functionDeclaration(
        modulePath,
        "updateLineSystem",
    ).declaration;
    const run = (name: string, context: LoweringContext) =>
        runGeneratedProgram(tools, name, program(context))
            .trim()
            .split(/\r?\n/);
    const ordinary = run("line-system", pinned);
    assert.deepEqual(ordinary, [
        "normals 18 indices 0 1 1 2 4 5 colors 0",
        "normals 6 indices 0 1 colors 8",
        "positions 0 2 0 -1 0 4",
        "colors 8",
        "bounds -1 0 0 0 2 4 cpu 4 0.5",
        code("createLineSystemData requires at least one point"),
        code("Line system data requires one color row per line"),
        // Two throws share this message: the changed line count is the first.
        `#${pinnedErrorCode(pinned, update.body!.statements[2]!)}`,
        code(
            "updateLineSystem cannot add colors to a mesh created without vertex colors",
        ),
        code("Line system data requires finite ${a0} components"),
        code("updateLineSystem requires a mesh created by createLineSystem"),
    ]);
    // A changed flatten changes the geometry, not only its text.
    const joined = run(
        "line-system-joined",
        doctoredContext(
            modulePath,
            "indices && pointIndex > 0",
            "indices && pointIndex > 1",
        ),
    );
    assert.equal(joined[0], "normals 18 indices 1 2 0 0 0 0 colors 0");
});
