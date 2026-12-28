import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";
import { importPinnedModuleWithExports } from "../src/pinned-shader-composer.js";
import { jsonArray, jsonNumbers } from "./json.js";
import {
    optionalNativeFixtureTools,
    runBulletFixture,
    runGeneratedPhysicsFixture,
} from "./native-fixture.js";
import { pinnedError, pinnedErrorsCpp } from "./pinned-errors.js";
import { loadPinnedHavok } from "./pinned-havok.js";

const tools = optionalNativeFixtureTools();

for (const { name, checks, flags = [] } of [
    {
        name: "physics-debug-inputs",
        checks: "debug descriptor transport retains source constructor inputs before solver adaptation",
        flags: ["/DBBLITE_PHYSICS_VIEWER=1"],
    },
    {
        name: "physics-dynamic-mesh",
        checks: "dynamic triangle meshes collide while shared static users retain geometry and lifetime",
    },
    {
        name: "physics-membership",
        checks: "physics regions own pending and active bodies through migration and release",
        flags: ["/DBBLITE_HAS_PHYSICS_TRIGGER=1"],
    },
])
    test(checks, { skip: !tools }, () => {
        assert.match(
            runBulletFixture(tools!, name, { flags }),
            new RegExp(`${name}(-check)?: ok`),
        );
    });

test(
    "containers preserve pinned relative transforms, struck triangles, ownership and singular refusal",
    { skip: !tools },
    () => {
        assert.match(
            runGeneratedPhysicsFixture(
                tools!,
                "physics-container",
                ["physics:world", "physics:container"],
                {
                    files: {
                        "pinned_errors.hpp": `#include <string>\n${pinnedErrorsCpp(
                            {
                                singular_parent: pinnedError(
                                    "Cannot add physics child shape from a singular parent transform.",
                                ),
                            },
                        )}`,
                    },
                },
            ),
            /physics-container-check: ok/,
        );
    },
);

test(
    "native constraint configurations match all pinned factories and hinge lifetime stays valid",
    { skip: !tools },
    async () => {
        type Mode = "free" | "limited" | "locked";
        type Limit = { axis: number; minLimit: number; maxLimit: number };
        interface AxisApi {
            ConstraintAxis: Record<string, number>;
            ConstraintAxisLimitMode: { LOCKED: Mode; LIMITED: Mode };
            HP_Constraint_SetAxisMode(
                joint: object,
                axis: number,
                mode: Mode,
            ): void;
            HP_Constraint_SetAxisMinLimit(
                joint: object,
                axis: number,
                value: number,
            ): void;
            HP_Constraint_SetAxisMaxLimit(
                joint: object,
                axis: number,
                value: number,
            ): void;
        }
        type Vector = { x: number; y: number; z: number };
        type Anchor = [joint: object, ...vectors: number[][]];
        const pin = await importPinnedModuleWithExports<{
            PhysicsConstraintType: Record<string, number>;
            PhysicsConstraintAxis: Record<string, number>;
            configureConstraintAxes(
                this: void,
                api: AxisApi,
                joint: object,
                type: number,
                options: { maxDistance?: number },
                limits: Limit[],
            ): void;
            createPhysicsConstraint(
                world: object,
                bodyA: object,
                bodyB: object,
                type: number,
                options?: Record<string, Vector>,
            ): object;
        }>("physics/havok.js", ["configureConstraintAxes"]);
        const names = [
            "LINEAR_X",
            "LINEAR_Y",
            "LINEAR_Z",
            "ANGULAR_X",
            "ANGULAR_Y",
            "ANGULAR_Z",
            "LINEAR_DISTANCE",
        ];
        const cases: string[] = [
            `constexpr double hinge_type = ${pin.PhysicsConstraintType.HINGE};`,
        ];
        for (const type of Object.values(pin.PhysicsConstraintType))
            for (const distance of [undefined, 2]) {
                const axes = names.map(() => ({
                    mode: "free",
                    minimum: 0,
                    maximum: 0,
                }));
                const limits = names.map((name, index) => ({
                    axis: pin.PhysicsConstraintAxis[name]!,
                    minLimit: index / 10,
                    maxLimit: 1 + index / 10,
                }));
                pin.configureConstraintAxes(
                    {
                        ConstraintAxis: Object.fromEntries(
                            names.map((name, index) => [name, index]),
                        ),
                        ConstraintAxisLimitMode: {
                            LOCKED: "locked",
                            LIMITED: "limited",
                        },
                        HP_Constraint_SetAxisMode: (_joint, axis, mode) => {
                            axes[axis]!.mode = mode;
                        },
                        HP_Constraint_SetAxisMinLimit: (
                            _joint,
                            axis,
                            value,
                        ) => {
                            axes[axis]!.minimum = value;
                        },
                        HP_Constraint_SetAxisMaxLimit: (
                            _joint,
                            axis,
                            value,
                        ) => {
                            axes[axis]!.maximum = value;
                        },
                    },
                    {},
                    type,
                    distance === undefined ? {} : { maxDistance: distance },
                    limits,
                );
                cases.push(
                    `{ const auto axes = u::physics_constraint_axes(${type}, ${distance === undefined ? "{}" : "{.max_distance = 2.0}"}, {${limits.map((row) => `{${row.axis},${row.minLimit},${row.maxLimit}}`).join(",")}});\n` +
                        axes
                            .map(
                                (row, index) =>
                                    `assert(axes[${index}].mode == p::PhysicsConstraintAxisMode::${row.mode} && axes[${index}].minimum == ${row.minimum} && axes[${index}].maximum == ${row.maximum});`,
                            )
                            .join("\n") +
                        "\n}",
                );
            }
        const vector = (value: readonly number[]) => `{${value.join(", ")}}`;
        const anchorCases = [
            {},
            {
                pivot_a: [0.5, -1, 2],
                pivot_b: [0, 0.25, 0],
                axis_a: [0, 1, 0],
                axis_b: [0.6, 0, 0.8],
            },
            {
                axis_b: [0, 0, 1],
                perp_axis_a: [0, 0.6, 0.8],
                perp_axis_b: [0, 1, 0],
            },
        ].map((options: Record<string, number[]>) => {
            const anchors: Record<string, number[][]> = {};
            pin.createPhysicsConstraint(
                {
                    _hknp: {
                        ConstraintAxis: {},
                        ConstraintAxisLimitMode: {},
                        HP_Constraint_Create: () => [0, {}],
                        HP_Constraint_SetParentBody: () => {},
                        HP_Constraint_SetChildBody: () => {},
                        HP_Constraint_SetAnchorInParent: (
                            ...[, ...parent]: Anchor
                        ) => {
                            anchors.parent = parent;
                        },
                        HP_Constraint_SetAnchorInChild: (
                            ...[, ...child]: Anchor
                        ) => {
                            anchors.child = child;
                        },
                        HP_Constraint_SetAxisMode: () => {},
                        HP_Constraint_SetCollisionsEnabled: () => {},
                        HP_Constraint_SetEnabled: () => {},
                    },
                },
                {},
                {},
                pin.PhysicsConstraintType.HINGE!,
                Object.fromEntries(
                    Object.entries(options).map(([name, [x, y, z]]) => [
                        name.replace(/_([a-z])/g, (_all, letter: string) =>
                            letter.toUpperCase(),
                        ),
                        { x: x!, y: y!, z: z! },
                    ]),
                ),
            );
            const native = [
                "pivot_a",
                "pivot_b",
                "axis_a",
                "axis_b",
                "perp_axis_a",
                "perp_axis_b",
            ]
                .filter((name) => options[name])
                .map((name) => `.${name} = Vec3d${vector(options[name]!)}`);
            return `{
    const auto joint = u::create_physics_constraint(source_handle, source_a, source_b, hinge_type, {${native.join(", ")}});
    check_anchor(world.ownership->hinges.front().parent_anchor, {${anchors.parent!.map(vector).join(", ")}});
    check_anchor(world.ownership->hinges.front().child_anchor, {${anchors.child!.map(vector).join(", ")}});
    u::release_physics_constraint(source_handle, joint);
}`;
        });
        assert.match(
            runGeneratedPhysicsFixture(
                tools!,
                "physics-hinge",
                ["physics:world", "physics:constraints"],
                {
                    files: {
                        "constraint-axis-cases.inc": cases.join("\n"),
                        "constraint-anchor-cases.inc": anchorCases.join("\n"),
                    },
                },
            ),
            /physics-hinge: ok/,
        );
    },
);

test(
    "shape queries preserve live cylinder rotation, closest-feature ties and filters",
    { skip: !tools },
    async () => {
        const native: number[][][] = jsonArray(
            JSON.parse(
                runBulletFixture(tools!, "physics-queries", {
                    flags: [
                        "/DBBLITE_HAS_PHYSICS_QUERIES=1",
                        "/DBBLITE_HAS_PHYSICS_TRIGGER=1",
                    ],
                }),
            ),
        ).map((row3) => jsonArray(row3).map(jsonNumbers));
        const hknp = await loadPinnedHavok();
        const world = hknp.HP_World_Create()[1];
        const body = hknp.HP_Body_Create()[1];
        const cylinder = hknp.HP_Shape_CreateCylinder(
            [0, -1, 0],
            [0, 1, 0],
            0.5,
        )[1];
        const capsule = hknp.HP_Shape_CreateCapsule(
            [0, -0.5, 0],
            [0, 0.5, 0],
            0.5,
        )[1];
        const collector = hknp.HP_QueryCollector_Create(1)[1];
        const reference: number[][][] = [];
        try {
            hknp.HP_World_SetGravity(world, [0, 0, 0]);
            hknp.HP_Body_SetShape(body, capsule);
            hknp.HP_Body_SetMotionType(body, hknp.MotionType.KINEMATIC);
            hknp.HP_Body_SetQTransform(body, [
                [1, 2.5, 0],
                [0, 0, 0, 1],
            ]);
            hknp.HP_World_AddBody(world, body, false);
            hknp.HP_World_Step(world, 1 / 60);
            for (const angle of [0, 0.2, 0.6, 1.1]) {
                const rotation: [number, number, number, number] = [
                    0,
                    0,
                    Math.sin(angle / 2),
                    Math.cos(angle / 2),
                ];
                hknp.HP_World_ShapeProximityWithCollector(world, collector, [
                    cylinder,
                    [-1, 2.5, 0],
                    rotation,
                    10,
                    false,
                    [0n],
                ]);
                const proximity =
                    hknp.HP_QueryCollector_GetShapeProximityResult(
                        collector,
                        0,
                    )[1];
                hknp.HP_World_ShapeCastWithCollector(world, collector, [
                    cylinder,
                    rotation,
                    [-1, 2.5, 0],
                    [4, 2.5, 0],
                    false,
                    [0n],
                ]);
                const cast = hknp.HP_QueryCollector_GetShapeCastResult(
                    collector,
                    0,
                )[1];
                reference.push(
                    [proximity, cast].map((hit) => [
                        1,
                        hit[0],
                        ...hit[1][3],
                        ...hit[2][3],
                        ...hit[1][4],
                        ...hit[2][4],
                    ]),
                );
            }
        } finally {
            hknp.HP_QueryCollector_Release(collector);
            hknp.HP_World_RemoveBody(world, body);
            hknp.HP_Body_Release(body);
            hknp.HP_Shape_Release(cylinder);
            hknp.HP_Shape_Release(capsule);
            hknp.HP_World_Release(world);
        }
        const errors = native.map((queries, pose) =>
            queries.map((result, query) =>
                result.map((value, lane) =>
                    Math.abs(value - reference[pose]![query]![lane]!),
                ),
            ),
        );
        writeFileSync(
            "artifacts/physics-queries-check/comparison.json",
            JSON.stringify({ native, reference, errors }, null, 2) + "\n",
        );
        assert(
            Math.max(...errors.flat(2)) < 0.005,
            `Physics query error ${Math.max(...errors.flat(2))}`,
        );
    },
);
