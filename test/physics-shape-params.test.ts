import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { PhysicsLowerer } from "../src/lowering/physics-lowerer.js";
import { importPinnedModuleWithExports } from "../src/pinned-shader-composer.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

interface Vec3 {
    x: number;
    y: number;
    z: number;
}
interface Options {
    center?: Vec3;
    radius?: number;
    pointA?: Vec3;
    pointB?: Vec3;
    extents?: Vec3;
}
interface Mesh {
    scaling: Vec3;
    boundMin?: number[] | undefined;
    boundMax?: number[] | undefined;
}

const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const bounds = { boundMin: [-1.25, -0.5, 0.3], boundMax: [2.1, 3.7, 0.9] };
const meshes: readonly Mesh[] = [
    { scaling: vec(1, 1, 1) },
    { scaling: vec(1.3, 0.7, 2.1), ...bounds },
    { scaling: vec(-1.3, 0.7, 2.1), ...bounds },
    { scaling: vec(-1, -2, 0.1), ...bounds },
    { scaling: vec(3, 1, 1), boundMin: bounds.boundMin },
    { scaling: vec(3, 1, 1), boundMax: bounds.boundMax },
];
const optionBags: readonly Options[] = [
    {},
    { center: vec(0.1, 0.2, 0.3) },
    { radius: 0.35 },
    { pointA: vec(0, -4, 0) },
    { pointB: vec(0, 4, 0.5) },
    { extents: vec(4, 5, 6) },
];
/** SPHERE, CAPSULE, CYLINDER and BOX, then a type no primitive arm builds. */
const types = [0, 1, 2, 3, 6];

const tools = optionalNativeFixtureTools();
test(
    "an aggregate's shape takes the parameters the pin derives and its options override",
    { skip: !tools },
    async () => {
        const pin = await importPinnedModuleWithExports<{
            _buildShapeParams(
                this: void,
                world: object,
                mesh: Mesh,
                type: number,
                options: Options,
                applyNodeScale: boolean,
            ): object;
            createPrimitivePhysicsShapeHandle(
                this: void,
                hknp: object,
                type: number,
                params: object,
            ): readonly number[] | null;
        }>("physics/havok.js", [
            "_buildShapeParams",
            "createPrimitivePhysicsShapeHandle",
        ]);
        const record =
            (name: string) =>
            (...args: unknown[]) => [0, [name, ...args.flat()]];
        const hknp = Object.fromEntries(
            ["Sphere", "Box", "Capsule", "Cylinder"].map((name) => [
                `HP_Shape_Create${name}`,
                record(name.toLowerCase()),
            ]),
        );
        const spell = (value: number): string =>
            Object.is(value, -0) ? "-0.0" : `${value}`;
        const vector = (value: Vec3): string =>
            `bbl::Vec3d{${[value.x, value.y, value.z].map(spell).join(", ")}}`;
        const side = (name: string, value?: number[]): string =>
            value
                ? `box.${name} = bbl::Vec3{${value.map((lane) => `static_cast<float>(${lane})`).join(", ")}};`
                : "";
        const checks: string[] = [];
        for (const mesh of meshes)
            for (const options of optionBags)
                for (const type of types)
                    for (const scaled of [true, false]) {
                        // The record's own width, which the pin's tuple and
                        // scaling hold here as the native one does.
                        const node = {
                            scaling: vec(
                                Math.fround(mesh.scaling.x),
                                Math.fround(mesh.scaling.y),
                                Math.fround(mesh.scaling.z),
                            ),
                            boundMin: mesh.boundMin?.map(Math.fround),
                            boundMax: mesh.boundMax?.map(Math.fround),
                        };
                        const built = pin.createPrimitivePhysicsShapeHandle(
                            hknp,
                            type,
                            pin._buildShapeParams(
                                {},
                                node,
                                type,
                                options,
                                scaled,
                            ),
                        );
                        const [name, ...lanes] = built ?? ["none"];
                        checks.push(`    {
        bbl::MeshLocalBounds box{};
        ${side("minimum", mesh.boundMin)}
        ${side("maximum", mesh.boundMax)}
        PhysicsAggregateOptions options{};
${(
    [
        ["center", "center"],
        ["pointA", "point_a"],
        ["pointB", "point_b"],
        ["extents", "extents"],
    ] as const
)
    .flatMap(([pinned, field]) => {
        const value = options[pinned];
        return value ? [`        options.${field} = ${vector(value)};`] : [];
    })
    .join("\n")}
${options.radius === undefined ? "" : `        options.radius = ${options.radius};`}
        check(box, bbl::Vec3{${[mesh.scaling.x, mesh.scaling.y, mesh.scaling.z].map((lane) => `static_cast<float>(${lane})`).join(", ")}}, ${type}, options, ${scaled}, "${name}", {${lanes.map((lane) => spell(Number(lane))).join(", ")}});
    }`);
                    }
        const lowered = new PhysicsLowerer(
            new LoweringContext(),
        ).lowerPhysics();
        const output = resolve("artifacts/physics-shape-params");
        mkdirSync(join(output, "bblite/upstream"), { recursive: true });
        writeFileSync(
            join(output, "bblite/upstream/physics.hpp"),
            lowered.header,
        );
        const check = join(output, "check.cpp");
        writeFileSync(
            check,
            `#include <bblite/upstream/physics.hpp>
#include <bit>
#include <cstdio>
#include <string>
namespace {
std::string built;
std::vector<double> lanes;
template <typename... Parts>
bbl::pal::PhysicsShapeHandle record(const char* name, const Parts&... parts) {
    built = name;
    lanes.clear();
    const auto add = [](const auto& part) {
        if constexpr (std::is_same_v<std::decay_t<decltype(part)>, double>) lanes.push_back(part);
        else lanes.insert(lanes.end(), part.begin(), part.end());
    };
    (add(parts), ...);
    return {};
}
} // namespace
namespace bbl::pal {
using Triple = std::array<double, 3>;
PhysicsShapeHandle physics_shape_create_sphere(Triple c, double r) { return record("sphere", c, r); }
PhysicsShapeHandle physics_shape_create_box(Triple c, std::array<double, 4> q, Triple e) { return record("box", c, q, e); }
PhysicsShapeHandle physics_shape_create_capsule(Triple a, Triple b, double r) { return record("capsule", a, b, r); }
PhysicsShapeHandle physics_shape_create_cylinder(Triple a, Triple b, double r) { return record("cylinder", a, b, r); }
} // namespace bbl::pal
namespace bbl::upstream {
${[
    "PhysicsShapeParameters infer_primitive_shape_params(",
    "PhysicsShapeParameters root_shape_params(",
    "PhysicsShapeParameters build_shape_params(",
    "std::optional<pal::PhysicsShapeHandle> primitive_physics_shape_handle(",
]
    .map((signature) => cppFunction(lowered.source, signature))
    .join("\n")}
int failures = 0;
void check(const MeshLocalBounds& box, const Vec3& scaling, int type, const PhysicsAggregateOptions& options, bool scaled,
           const std::string& name, const std::vector<double>& expected) {
    built = "none";
    lanes.clear();
    const auto shape = static_cast<PhysicsShapeType>(type);
    static_cast<void>(primitive_physics_shape_handle(shape, build_shape_params(box, scaling, shape, options, scaled)));
    bool same = built == name && lanes.size() == expected.size();
    for (std::size_t lane = 0; same && lane < lanes.size(); ++lane)
        same = std::bit_cast<std::uint64_t>(lanes[lane]) == std::bit_cast<std::uint64_t>(expected[lane]);
    if (same) return;
    ++failures;
    std::printf("%s differs from %s\\n", built.c_str(), name.c_str());
}
} // namespace bbl::upstream
using bbl::upstream::PhysicsAggregateOptions;
using bbl::upstream::check;
int main() {
${checks.join("\n")}
    return bbl::upstream::failures;
}
`,
        );
        assert.equal(checks.length, 360);
        const executable = join(output, "check.exe");
        runNativeFixtureCompiler(tools!, [
            `/I${output}`,
            `/Fo:${output}\\`,
            `/Fe:${executable}`,
            check,
        ]);
        execFileSync(executable, { stdio: "pipe" });
    },
);
