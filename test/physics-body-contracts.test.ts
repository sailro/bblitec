import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";
import { jsonArray, jsonNumbers, jsonObject } from "./json.js";
import type {
    HP_BodyId,
    MassProperties,
    QTransform,
    Vector3,
} from "@babylonjs/havok";
import {
    optionalNativeFixtureTools,
    runBulletFixture,
} from "./native-fixture.js";
import { loadPinnedHavok } from "./pinned-havok.js";

const tools = optionalNativeFixtureTools();

/** What the solver answers, and the body keeps, through writes it refuses. */
function havokRefusedWrites(
    hp: Awaited<ReturnType<typeof loadPinnedHavok>>,
): number[] {
    const body = hp.HP_Body_Create()[1];
    const shape = hp.HP_Shape_CreateSphere([0, 0, 0], 0.5)[1];
    const accepted = (result: unknown): number =>
        Number(result === hp.Result.RESULT_OK);
    const pose = (): number[] => hp.HP_Body_GetQTransform(body)[1].flat();
    try {
        hp.HP_Body_SetShape(body, shape);
        hp.HP_Body_SetMotionType(body, hp.MotionType.DYNAMIC);
        const mass: MassProperties = [[0, 0, 0], 1, [1, 1, 1], [0, 0, 0, 1]];
        hp.HP_Body_SetMassProperties(body, mass);
        hp.HP_Body_SetQTransform(body, [
            [1, 2, 3],
            [0, 0, 0, 1],
        ]);
        hp.HP_Body_SetLinearVelocity(body, [4, 5, 6]);
        hp.HP_Body_SetAngularVelocity(body, [1, 2, 3]);
        const values: number[] = [];
        for (const refused of [
            [
                [NaN, 0, 0],
                [0, 0, 0, 1],
            ],
            [
                [1e39, 0, 0],
                [0, 0, 0, 1],
            ],
            [
                [0, 0, 0],
                [0, NaN, 0, 1],
            ],
        ] satisfies QTransform[])
            values.push(
                accepted(hp.HP_Body_SetQTransform(body, refused)),
                accepted(hp.HP_Body_SetTargetQTransform(body, refused)),
                ...pose(),
            );
        hp.HP_Body_SetLinearVelocity(body, [NaN, 0, 0]);
        hp.HP_Body_SetAngularVelocity(body, [0, 1e39, 0]);
        hp.HP_Body_ApplyImpulse(body, [0, 0, 0], [NaN, 0, 0]);
        hp.HP_Body_ApplyImpulse(body, [NaN, 0, 0], [1, 0, 0]);
        hp.HP_Body_SetMassProperties(body, [mass[0], NaN, mass[2], mass[3]]);
        values.push(
            ...hp.HP_Body_GetLinearVelocity(body)[1],
            ...hp.HP_Body_GetAngularVelocity(body)[1],
            hp.HP_Body_GetMassProperties(body)[1][1],
        );
        for (const w of [0, 0.9, 0.9994, 1.0006, 0.9996])
            values.push(
                accepted(
                    hp.HP_Body_SetQTransform(body, [
                        [7, 8, 9],
                        [0, 0, 0, w],
                    ]),
                ),
                ...hp.HP_Body_GetQTransform(body)[1][0],
            );
        // The target refuses by the matrix the rotation makes, not its length.
        for (const rotation of [
            [0, 0, 0, 2],
            [0.7071, 0, 0, 0.7071],
            [0.70710678, 0, 0, 0.70710678],
            [0, 1.000002, 0, 0],
            [0, 1.000003, 0, 0],
            [1.000001, 0, 0, 0],
            [1.000002, 0, 0, 0],
            [0, 0, 1.000002, 0],
            [0.6, 0, 0.8, 0],
            [0.01, 0, 0, 1],
            [0.03, 0, 0, 1],
        ] satisfies QTransform[1][])
            values.push(
                accepted(
                    hp.HP_Body_SetTargetQTransform(body, [[0, 0, 0], rotation]),
                ),
            );
        return [...values, 0];
    } finally {
        hp.HP_Body_Release(body);
        hp.HP_Shape_Release(shape);
    }
}

test(
    "Bullet preserves Havok speed limits and damping, convex mass frames, filters and contact activation",
    { skip: !tools },
    async () => {
        const captured = jsonObject(
            JSON.parse(
                runBulletFixture(tools!, "physics-body-contracts", {
                    flags: [
                        "/DBBLITE_HAS_PHYSICS_FLOATING_ORIGIN=1",
                        "/DBBLITE_HAS_PHYSICS_TRIGGER=1",
                    ],
                }),
            ),
        );
        const actual = {
            limits: jsonNumbers(captured.limits),
            impulses: jsonArray(captured.impulses).map(jsonNumbers),
            damped: jsonNumbers(captured.damped),
            convex: jsonArray(captured.convex).map(jsonNumbers),
            boxes: jsonArray(captured.boxes).map(jsonNumbers),
            hullBounds: jsonArray(captured.hullBounds).map(jsonNumbers),
        };
        const hp = await loadPinnedHavok();
        assert.deepEqual(
            jsonNumbers(captured.refused),
            havokRefusedWrites(hp),
            "writes Havok refuses: a lane not finite as float32, a rotation not unit",
        );
        const boxes = [
            [0.02, 0.04, 0.06],
            [0.04, 0.06, 0.08],
            [0.001, 1, 1],
        ] satisfies Vector3[];
        for (const [index, extents] of boxes.entries()) {
            const box = hp.HP_Shape_CreateBox(
                [0.25, -0.5, 0.75],
                [0, 0, 0, 1],
                extents,
            )[1];
            try {
                const properties = hp.HP_Shape_BuildMassProperties(box)[1];
                const expected = [
                    properties[1],
                    ...properties[0],
                    ...properties[2],
                ];
                assert.equal(actual.boxes[index]!.length, expected.length);
                for (const [lane, value] of expected.entries())
                    assert.ok(
                        Math.abs(actual.boxes[index]![lane]! - value) < 1e-6,
                        `small box ${index}, lane ${lane}: ${actual.boxes[index]![lane]} vs ${value}`,
                    );
            } finally {
                hp.HP_Shape_Release(box);
            }
        }
        for (const [index, half] of [0.05, 0.5, 5].entries()) {
            const vertices: number[] = [];
            for (const x of [-half, half])
                for (const y of [-half, half])
                    for (const z of [-half, half]) vertices.push(x, y, z);
            const pointer = hp._malloc(vertices.length * 4);
            hp.HEAPF32.set(vertices, pointer / 4);
            const hull = hp.HP_Shape_CreateConvexHull(
                pointer,
                vertices.length / 3,
            )[1];
            hp._free(pointer);
            try {
                const bounds = hp.HP_Shape_GetBoundingBox(hull, [
                    [0, 0, 0],
                    [0, 0, 0, 1],
                ])[1];
                const expected = [0, 1, 2].flatMap((axis) => [
                    bounds[0][axis]!,
                    bounds[1][axis]!,
                ]);
                for (const [lane, value] of expected.entries())
                    assert.ok(
                        Math.abs(actual.hullBounds[index]![lane]! - value) <
                            1e-6,
                        `hull boundary ${index}, lane ${lane}: ${actual.hullBounds[index]![lane]} vs ${value}`,
                    );
            } finally {
                hp.HP_Shape_Release(hull);
            }
        }
        const world = hp.HP_World_Create()[1],
            migrated = hp.HP_World_Create()[1];
        hp.HP_World_SetGravity(world, [0, 0, 0]);
        const shape = hp.HP_Shape_CreateSphere([0, 0, 0], 0.5)[1];
        const create = (): HP_BodyId => {
            const body = hp.HP_Body_Create()[1];
            hp.HP_Body_SetShape(body, shape);
            hp.HP_Body_SetMotionType(body, hp.MotionType.DYNAMIC);
            hp.HP_Body_SetMassProperties(body, [
                [0, 0, 0],
                1,
                [1, 1, 1],
                [0, 0, 0, 1],
            ]);
            hp.HP_World_AddBody(world, body, false);
            return body;
        };
        const velocities = (body: HP_BodyId): number[] => [
            ...hp.HP_Body_GetLinearVelocity(body)[1],
            ...hp.HP_Body_GetAngularVelocity(body)[1],
        ];
        const limits = hp.HP_World_GetSpeedLimit(world).slice(1);
        assert.deepEqual(actual.limits, limits);
        const body = create();
        let damped: HP_BodyId | undefined;
        try {
            const expected: number[][] = [];
            for (const [linear, angular] of [limits, [7, 3], [20, 11]]) {
                hp.HP_World_SetSpeedLimit(world, linear!, angular!);
                // Havok publishes changed world limits to existing bodies at a step.
                hp.HP_World_Step(world, 1 / 60);
                hp.HP_Body_SetQTransform(body, [
                    [0, 0, 0],
                    [0, 0, 0, 1],
                ]);
                hp.HP_Body_SetLinearVelocity(body, [0, 0, 0]);
                hp.HP_Body_SetAngularVelocity(body, [0, 0, 0]);
                hp.HP_Body_ApplyImpulse(body, [0, 1, 0], [1000, 2000, 0]);
                expected.push(velocities(body));
            }
            hp.HP_World_RemoveBody(world, body);
            hp.HP_World_SetSpeedLimit(migrated, 5, 2);
            hp.HP_World_AddBody(migrated, body, false);
            hp.HP_Body_SetQTransform(body, [
                [0, 0, 0],
                [0, 0, 0, 1],
            ]);
            hp.HP_Body_SetLinearVelocity(body, [0, 0, 0]);
            hp.HP_Body_SetAngularVelocity(body, [0, 0, 0]);
            hp.HP_Body_ApplyImpulse(body, [0, 1, 0], [1000, 2000, 0]);
            expected.push(velocities(body));
            assert.equal(actual.impulses.length, expected.length);
            for (const [row, values] of expected.entries())
                for (const [lane, value] of values.entries())
                    assert.ok(
                        Math.abs(actual.impulses[row]![lane]! - value) < 1e-4,
                        `impulse ${row}, lane ${lane}: ${actual.impulses[row]![lane]} vs ${value}`,
                    );
            damped = create();
            hp.HP_Body_SetLinearVelocity(damped, [1, 2, 3]);
            hp.HP_Body_SetAngularVelocity(damped, [0, 0, 10]);
            hp.HP_World_Step(world, 1 / 60);
            for (const [lane, value] of velocities(damped).entries())
                assert.ok(
                    Math.abs(actual.damped[lane]! - value) < 1e-4,
                    `damping lane ${lane}`,
                );
            const vertices: number[] = [];
            for (const x of [-1, 1])
                for (const y of [-2, 2])
                    for (const z of [-3, 3])
                        vertices.push(
                            3 + 0.28 * x - 0.96 * y,
                            -2 + 0.96 * x + 0.28 * y,
                            5 + z,
                        );
            const pointer = hp._malloc(vertices.length * 4);
            hp.HEAPF32.set(vertices, pointer / 4);
            const hull = hp.HP_Shape_CreateConvexHull(pointer, 8)[1];
            hp._free(pointer);
            const convex: number[][] = [];
            try {
                for (const mass of [1, 12]) {
                    const moving = create();
                    try {
                        hp.HP_Body_SetShape(moving, hull);
                        const properties =
                            hp.HP_Shape_BuildMassProperties(hull)[1];
                        properties[1] = mass;
                        hp.HP_Body_SetMassProperties(moving, properties);
                        for (const impulse of [
                            [1, 0, 0],
                            [0, 0, 1],
                        ] satisfies Vector3[]) {
                            hp.HP_Body_SetLinearVelocity(moving, [0, 0, 0]);
                            hp.HP_Body_SetAngularVelocity(moving, [0, 0, 0]);
                            hp.HP_Body_ApplyImpulse(
                                moving,
                                [3, -1, 5],
                                impulse,
                            );
                            convex.push(velocities(moving));
                        }
                    } finally {
                        hp.HP_World_RemoveBody(world, moving);
                        hp.HP_Body_Release(moving);
                    }
                }
            } finally {
                hp.HP_Shape_Release(hull);
            }
            writeFileSync(
                "artifacts/physics-body-contracts-check/comparison.json",
                JSON.stringify(
                    { actual, expected: { impulses: expected, convex } },
                    null,
                    2,
                ) + "\n",
            );
            assert.equal(actual.convex.length, convex.length);
            // Havok quantizes inverse mass/inertia; compare impulse response within
            // 0.5% of each vector's magnitude; small cross-axis components subtract
            // quantized principal terms. The native tensor also has an analytical check.
            for (const [row, values] of convex.entries())
                for (const [lane, value] of values.entries()) {
                    const start = lane < 3 ? 0 : 3;
                    const scale = Math.hypot(...values.slice(start, start + 3));
                    assert.ok(
                        Math.abs(actual.convex[row]![lane]! - value) <
                            0.005 * Math.max(0.001, scale),
                        `convex impulse ${row}, lane ${lane}: ${actual.convex[row]![lane]} vs ${value}`,
                    );
                }
        } finally {
            hp.HP_World_RemoveBody(migrated, body);
            hp.HP_Body_Release(body);
            if (damped) {
                hp.HP_World_RemoveBody(world, damped);
                hp.HP_Body_Release(damped);
            }
            hp.HP_Shape_Release(shape);
            hp.HP_World_Release(world);
            hp.HP_World_Release(migrated);
        }
    },
);
