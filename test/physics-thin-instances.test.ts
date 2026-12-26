import assert from "node:assert/strict";
import test from "node:test";
import { doubleCpp } from "../src/cpp-literals.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    optionalNativeFixtureTools,
    runGeneratedPhysicsFixture,
} from "./native-fixture.js";
import { pinnedError, pinnedErrorsCpp } from "./pinned-errors.js";

const invalidCarrier =
    "Thin-instance physics requires a nonsingular carrier world transform and a representable pose.";

type Pose = [position: number[], rotation: number[]];
interface Vec3 {
    x: number;
    y: number;
    z: number;
}
interface PinMesh {
    name: string;
    worldMatrix: Float32Array;
    worldMatrixVersion: number;
    thinInstances: { matrices: Float32Array; count: number; _version: number };
}
interface PinBody {
    _hkBody: [number];
}

/** The solver calls the pin's thin-instance context makes, over plain poses. */
function recordingSolver(poses: Pose[]) {
    return {
        MotionType: { STATIC: 0, KINEMATIC: 1, DYNAMIC: 2 },
        HP_Body_Create: () => [
            0,
            [
                poses.push([
                    [0, 0, 0],
                    [0, 0, 0, 1],
                ]) - 1,
            ],
        ],
        HP_Body_SetMotionType: () => 0,
        HP_World_AddBody: () => 0,
        HP_Body_GetQTransform: ([id]: [number]) => [0, poses[id]],
        HP_Body_SetQTransform: ([id]: [number], pose: Pose) => {
            poses[id] = [[...pose[0]], [...pose[1]]];
            return 0;
        },
    };
}

/**
 * What the pin derives from a rotated, scaled and offset carrier over plain,
 * mirrored, sheared and collapsed instances: the body poses at creation, the
 * matrices once each body moved, and the matrices after a teleport.
 */
async function pinnedTransforms(): Promise<string> {
    const { createHavokThinInstanceContext } = await importPinnedModule<{
        createHavokThinInstanceContext(
            this: void,
            world: object,
            teleport: unknown,
        ): {
            create(
                mesh: PinMesh,
                motionType: number,
                startsAsleep: boolean,
            ): PinBody;
            sync(body: PinBody): boolean;
            teleport(
                body: PinBody,
                position: Vec3,
                rotation: Vec3 & { w: number },
            ): boolean;
        };
    }>("physics/havok-thin-instances.js");
    const { teleportThinInstances } = await importPinnedModule<{
        teleportThinInstances: unknown;
    }>("physics/havok-thin-teleport.js");
    const { PhysicsMotionType } = await importPinnedModule<{
        PhysicsMotionType: { DYNAMIC: number };
    }>("physics/physics-motion-types.js");
    const carrier = Float32Array.from([
        0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 3, -4, 5, 1,
    ]);
    const matrices = Float32Array.from(
        [
            [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 8, 9, 1],
            [0, 0, -2, 0, 0, -3, 0, 0, 4, 0, 0, 0, -4, 2, -1, 1],
            [
                0.7, 0.4, -0.2, 0, -0.3, 1.2, 0.1, 0, 0.2, -0.1, 0.8, 0, 1.25,
                3.75, -2.5, 1,
            ],
            [0, 0, 0, 0, 0, 1e-10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
        ].flat(),
    );
    const mesh: PinMesh = {
        name: "carrier",
        worldMatrix: carrier,
        worldMatrixVersion: 1,
        thinInstances: {
            matrices: matrices.slice(),
            count: matrices.length / 16,
            _version: 0,
        },
    };
    const poses: Pose[] = [];
    const thin = createHavokThinInstanceContext(
        { _hknp: recordingSolver(poses) },
        teleportThinInstances,
    );
    const body = thin.create(mesh, PhysicsMotionType.DYNAMIC, false);
    const flat = (values: Pose[]) => values.flat(2);
    const created = flat(poses);
    const moved: Pose[] = poses.map((_, i) => [
        [i, 2 * i + 1, -i],
        [0.6, 0, 0, 0.8],
    ]);
    poses.splice(0, poses.length, ...moved);
    thin.sync(body);
    const synced = mesh.thinInstances.matrices.slice();
    const teleport: Pose = [
        [6, 7, 8],
        [0, 0.6, 0, 0.8],
    ];
    const [[x, y, z], [qx, qy, qz, qw]] = teleport as [
        [number, number, number],
        [number, number, number, number],
    ];
    thin.teleport(body, { x, y, z }, { x: qx, y: qy, z: qz, w: qw });
    assert.deepEqual(poses, Array(poses.length).fill(teleport));
    const row = (name: string, type: string, values: ArrayLike<number>) =>
        `inline const std::vector<${type}> ${name}{${Array.from(
            values,
            (value) =>
                type === "float"
                    ? `static_cast<float>(${doubleCpp(value)})`
                    : doubleCpp(value),
        ).join(", ")}};`;
    return [
        "namespace pinned_thin {",
        row("carrier", "float", carrier),
        row("matrices", "float", matrices),
        row("created", "double", created),
        row("moved", "double", flat(moved)),
        row("synced", "float", synced),
        row("teleport", "double", flat([teleport])),
        row("teleported", "float", mesh.thinInstances.matrices),
        "}",
    ].join("\n");
}

const tools = optionalNativeFixtureTools();
test(
    "thin bodies follow their matrices and carrier through creation, prestep, rejection, recovery, teleport and release",
    { skip: !tools },
    async () => {
        let warnings: string[] = [];
        runGeneratedPhysicsFixture(
            tools!,
            "physics-thin-instances",
            [
                "physics:world",
                "physics:aggregate",
                "physics:thin-instances",
                "physics:floating-origin",
                "physics:character-controller",
            ],
            {
                headers: {
                    "pinned_thin.hpp": await pinnedTransforms(),
                    "pinned_errors.hpp": pinnedErrorsCpp({
                        singular_carrier: pinnedError(
                            "Thin-instance physics requires a nonsingular carrier world transform.",
                        ),
                        unrepresentable_pose: invalidCarrier,
                        floating_origin: pinnedError(
                            "Thin-instance physics bodies do not support floating-origin worlds.",
                        ),
                        empty_pool: pinnedError(
                            "Thin-instance physics requires a non-empty matrix buffer before body creation.",
                        ),
                        teleport_disabled: pinnedError(
                            "Thin-instance teleport support is disabled. Enable thin-instance physics with teleport: true to use setPhysicsBodyTransform on thin bodies.",
                        ),
                    }),
                },
                onStderr: (text) => {
                    warnings = text.trim().split(/\r?\n/);
                },
            },
        );
        const syncFailed = `Physics sync for "carrier" failed. ${invalidCarrier}`;
        const teleportRejected = (message: string) =>
            `Error: ${pinnedError(message)} (thin-instance teleport for "carrier")`;
        // One warning per run of rejected steps, then one per rejected teleport.
        assert.deepEqual(warnings, [
            ...Array<string>(4).fill(syncFailed),
            teleportRejected(
                'Cannot teleport thin instances of "${a0}": the native pose is not representable in Float32.',
            ),
            teleportRejected(
                'Cannot teleport thin instances of "${a0}": rotation must be a unit quaternion.',
            ),
        ]);
    },
);
