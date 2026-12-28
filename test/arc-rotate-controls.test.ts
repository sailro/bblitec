import assert from "node:assert/strict";
import test from "node:test";
import { lowerSceneBeforeRenderDispatch } from "../src/lowering/camera-control-attachment.js";
import { LoweringContext } from "../src/lowering/context.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";
import {
    dispatchGesture,
    gestureCanvas,
    gestureTables,
    ListenerTable,
    type GestureStep,
} from "./pinned-gestures.js";

const tools = optionalNativeFixtureTools();

interface Point {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}
interface ArcRotateCamera {
    readonly alpha: number;
    readonly beta: number;
    readonly radius: number;
    readonly target: Point;
}
interface FreeCamera {
    readonly _yaw: number;
    readonly _pitch: number;
    readonly position: Point;
}
type Attach = (
    this: void,
    camera: object,
    canvas: object,
    scene: object,
) => () => void;

const frames = (count: number): GestureStep[] =>
    Array.from({ length: count }, (): GestureStep => ["frame", 0, 16]);

const STEPS: readonly GestureStep[] = [
    // A left drag rotates and coasts.
    ["down", 1, 400, 300],
    ["move", 1, 430, 310],
    ["move", 1, 470, 290],
    ...frames(3),
    ["up", 1, 470, 290],
    ["move", 0, 600, 100],
    ...frames(4),
    // A right drag pans.
    ["down", 3, 470, 290],
    ["move", 3, 500, 270],
    ...frames(2),
    ["up", 3, 500, 270],
    ...frames(2),
    ["wheel", 1, 350, 320],
    ...frames(3),
    ["keydown", 26],
    ...frames(2),
    ["keyup", 26],
    ...frames(2),
    // One finger rotates; the second makes a pinch, which writes the radius itself.
    ["touchstart", 1, 300, 300],
    ["touchmove", 1, 310, 304],
    ...frames(2),
    ["touchstart", 2, 500, 300],
    ["touchmove", 2, 560, 310],
    ...frames(1),
    ["touchmove", 1, 280, 290],
    ...frames(1),
    ["touchmove", 2, 420, 300],
    ...frames(2),
    // The finger left holds still until a new press.
    ["touchend", 2, 420, 300],
    ["touchmove", 1, 330, 320],
    ...frames(2),
    ["touchend", 1, 330, 320],
    ["touchstart", 1, 330, 320],
    ["touchmove", 1, 350, 300],
    ...frames(2),
    // A second pinch starts from the radius the first one left.
    ["touchstart", 2, 600, 300],
    ["touchmove", 2, 500, 300],
    ...frames(1),
    ["touchend", 1, 350, 300],
    ["touchend", 2, 500, 300],
    ...frames(2),
    // The pin hears no cancellation: its drag goes on until a release.
    ["touchstart", 1, 200, 200],
    ["touchcancel", 1, 200, 200],
    ["touchstart", 1, 220, 200],
    ["touchmove", 1, 240, 210],
    ...frames(2),
    ["touchend", 1, 240, 210],
    ...frames(3),
];

/** Where the pinned modules leave an arc-rotate and a free camera, attached to one canvas, at each frame of `STEPS`. */
async function pinnedPoses(): Promise<number[][]> {
    const { createArcRotateCamera } = await importPinnedModule<{
        createArcRotateCamera(
            this: void,
            alpha: number,
            beta: number,
            radius: number,
            target: Point,
        ): ArcRotateCamera;
    }>("camera/arc-rotate.js");
    const { createFreeCamera } = await importPinnedModule<{
        createFreeCamera(
            this: void,
            position: Point,
            target: Point,
        ): FreeCamera;
    }>("camera/free-camera.js");
    const { attachControl } = await importPinnedModule<{
        attachControl: Attach;
    }>("camera/arc-rotate-controls.js");
    const { attachFreeControl } = await importPinnedModule<{
        attachFreeControl: Attach;
    }>("camera/free-camera-controls.js");
    const arc = createArcRotateCamera(0.5, 1, 5, { x: 1, y: 2, z: 3 });
    const free = createFreeCamera({ x: 2, y: 3, z: 4 }, { x: 0, y: 0, z: 1 });
    const canvas = gestureCanvas();
    const page = new ListenerTable();
    const scene = { _beforeRender: [] as ((delta: number) => void)[] };
    attachControl(arc, canvas, scene);
    attachFreeControl(free, canvas, scene);
    const poses: number[][] = [];
    for (const step of STEPS) {
        if (step[0] !== "frame") {
            dispatchGesture(canvas, page, step);
            continue;
        }
        for (const callback of scene._beforeRender) callback(step[2] ?? 0);
        poses.push([
            arc.alpha,
            arc.beta,
            arc.radius,
            arc.target.x,
            arc.target.y,
            arc.target.z,
            free._yaw,
            free._pitch,
            free.position.x,
            free.position.y,
            free.position.z,
        ]);
    }
    return poses;
}

test(
    "arc-rotate and free controls move their cameras as the pinned modules do",
    { skip: !tools },
    async () => {
        const poses = await pinnedPoses();
        // Every gesture moved a camera: a run of equal poses would prove nothing.
        assert.ok(new Set(poses.map((pose) => pose.join())).size > 25);
        assert.match(
            runNativeFixture(tools!, "arc-rotate-controls-check", {
                flags: ["/DSDL_STATIC_LIB", "/DBBLITE_HAS_UI=0"],
                upstream: {
                    features: [
                        "core",
                        "camera:arc-rotate",
                        "camera:free",
                        "input:dom",
                    ],
                    sources: [
                        "camera_controls.cpp",
                        "camera_math.cpp",
                        "camera_arc_rotate.cpp",
                        "camera_free.cpp",
                    ],
                },
                files: {
                    "arc-rotate-controls-steps.hpp": `namespace bbl {\n${lowerSceneBeforeRenderDispatch(new LoweringContext())}\n}\n${gestureTables(STEPS, poses)}`,
                },
                sources: ["test/fixtures/js-json/pal-environment-stub.cpp"],
                libraries: ["SDL3.lib"],
            }),
            /arc-rotate-controls-check: ok/,
        );
    },
);
