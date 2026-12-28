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
interface GeospatialCamera {
    readonly yaw: number;
    readonly pitch: number;
    readonly radius: number;
    readonly center: Point;
    readonly position: Point;
    fov: number;
    nearPlane: number;
    farPlane: number;
}
interface PinnedControlOptions {
    readonly zoomToCursor: boolean;
    readonly checkCollisions: boolean;
    readonly doubleTapAnimationDurationMs: number;
    readonly doubleTapEasingFunction: (progress: number) => number;
}
const frames = (count: number): GestureStep[] =>
    Array.from({ length: count }, (): GestureStep => ["frame", 0, 16]);

const STEPS: readonly GestureStep[] = [
    ...frames(2),
    // A left drag anchors the globe under the pointer.
    ["down", 1, 400, 300],
    ["move", 1, 430, 310],
    ...frames(1),
    ["move", 1, 470, 290],
    ...frames(1),
    ["up", 1, 470, 290],
    ...frames(2),
    // A right drag turns and tilts.
    ["down", 3, 470, 290],
    ["move", 3, 500, 270],
    ...frames(2),
    ["up", 3, 500, 270],
    // The wheel zooms toward the point under the cursor, then coasts.
    ["wheel", 1, 350, 320],
    ...frames(4),
    ["wheel", -1, 350, 320],
    ...frames(3),
    // Arrows pan, with Control they turn, Equal zooms.
    ["keydown", 79],
    ["keydown", 82],
    ...frames(2),
    ["keydown", 224],
    ...frames(2),
    ["keyup", 82],
    ["keyup", 79],
    ["keyup", 224],
    ["keydown", 46],
    ...frames(2),
    ["keyup", 46],
    ...frames(3),
    // A pinch zooms once, by its span; past the drift it pans, and the
    // finger left pans on.
    ["touchstart", 1, 300, 300],
    ["touchmove", 1, 310, 300],
    ...frames(1),
    ["touchstart", 2, 500, 300],
    ["touchmove", 2, 520, 300],
    ...frames(3),
    ["touchmove", 1, 340, 340],
    ["touchmove", 2, 560, 350],
    ...frames(2),
    ["touchend", 2, 560, 350],
    ["touchmove", 1, 350, 330],
    ...frames(2),
    ["touchend", 1, 350, 330],
    ...frames(2),
    // A double click flies to the point under it; a drag ends the flight.
    ["down", 1, 420, 320],
    ["up", 1, 420, 320],
    ["down", 11, 420, 320],
    ["up", 11, 420, 320],
    ...frames(6),
    ["down", 3, 420, 320],
    ["move", 3, 430, 320],
    ...frames(2),
    ["up", 3, 430, 320],
    // Attached again with every option: a flight of two frames, and a zoom
    // along the look vector stopped by the surface.
    ["options"],
    ["down", 1, 380, 280],
    ["up", 1, 380, 280],
    ["down", 11, 380, 280],
    ["up", 11, 380, 280],
    ...frames(4),
    ...Array.from({ length: 12 }, (): GestureStep[] => [
        ["wheel", 3, 300, 200],
        ...frames(1),
    ]).flat(),
    ...frames(10),
];

/** Where the pinned module leaves the camera at each frame of `STEPS`. */
async function pinnedPoses(): Promise<number[][]> {
    const { createGeospatialCamera, setGeospatialOrientation } =
        await importPinnedModule<{
            createGeospatialCamera(
                this: void,
                options: { planetRadius: number },
            ): GeospatialCamera;
            setGeospatialOrientation(
                this: void,
                camera: GeospatialCamera,
                delta: object,
            ): void;
        }>("camera/geospatial-camera.js");
    const { attachGeospatialControls } = await importPinnedModule<{
        attachGeospatialControls(
            this: void,
            camera: GeospatialCamera,
            canvas: object,
            scene: object,
            options?: PinnedControlOptions,
        ): () => void;
    }>("camera/geospatial-camera-controls.js");
    const camera = createGeospatialCamera({ planetRadius: 100 });
    camera.fov = 0.8;
    camera.nearPlane = 1;
    camera.farPlane = 1600;
    setGeospatialOrientation(camera, {
        yaw: 0.6,
        pitch: 0.85,
        radius: 170,
        center: { x: 60, y: 60, z: 50 },
    });
    const canvas = gestureCanvas();
    const page = new ListenerTable();
    const scene = { _beforeRender: [] as ((delta: number) => void)[] };
    const attach = (options?: PinnedControlOptions): (() => void) => {
        const descriptor = Object.getOwnPropertyDescriptor(
            globalThis,
            "window",
        );
        Object.defineProperty(globalThis, "window", {
            value: page,
            configurable: true,
        });
        try {
            return attachGeospatialControls(camera, canvas, scene, options);
        } finally {
            if (descriptor)
                Object.defineProperty(globalThis, "window", descriptor);
            else Reflect.deleteProperty(globalThis, "window");
        }
    };
    let detach = attach();
    const poses: number[][] = [];
    for (const step of STEPS) {
        if (step[0] === "frame") {
            for (const callback of scene._beforeRender) callback(step[2] ?? 0);
            poses.push([
                camera.yaw,
                camera.pitch,
                camera.radius,
                camera.center.x,
                camera.center.y,
                camera.center.z,
                camera.position.x,
                camera.position.y,
                camera.position.z,
            ]);
        } else if (step[0] === "options") {
            detach();
            assert.equal(canvas.size + page.size, 0);
            detach = attach({
                zoomToCursor: false,
                checkCollisions: true,
                doubleTapAnimationDurationMs: 32,
                doubleTapEasingFunction: (progress) => progress,
            });
        } else dispatchGesture(canvas, page, step);
    }
    detach();
    return poses;
}

test(
    "geospatial controls move the camera as the pinned module does",
    { skip: !tools },
    async () => {
        const poses = await pinnedPoses();
        // Every gesture moved the camera: a run of equal poses would prove nothing.
        assert.ok(new Set(poses.map((pose) => pose.join())).size > 30);
        assert.match(
            runNativeFixture(tools!, "geospatial-controls-check", {
                flags: ["/DSDL_STATIC_LIB", "/DBBLITE_HAS_UI=0"],
                upstream: {
                    features: [
                        "core",
                        "camera:geospatial",
                        "camera:geospatial-controls",
                        "camera:view-projection",
                        "camera:world-matrix-version",
                        "input:dom",
                        "math:mat4-invert",
                        "picking:ray",
                    ],
                    sources: [
                        "camera_controls.cpp",
                        "camera_geospatial.cpp",
                        "camera_math.cpp",
                        "geospatial_controls.cpp",
                        "renderer_plan.cpp",
                    ],
                },
                files: {
                    "geospatial-controls-steps.hpp": `namespace bbl {\n${lowerSceneBeforeRenderDispatch(new LoweringContext())}\n}
${gestureTables(STEPS, poses)}`,
                },
                sources: ["test/fixtures/js-json/pal-environment-stub.cpp"],
                libraries: ["SDL3.lib"],
            }),
            /geospatial-controls-check: ok/,
        );
    },
);
