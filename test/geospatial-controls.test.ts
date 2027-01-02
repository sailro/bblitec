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

interface FlyOptions {
    readonly yaw?: number;
    readonly pitch?: number;
    readonly radius?: number;
    readonly center?: Point;
    readonly durationMs?: number;
    readonly centerHopScale?: number;
    readonly ease?: (progress: number) => number;
}

/** The pinned camera the native fixtures start from. */
async function pinnedCamera(): Promise<GeospatialCamera> {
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
    return camera;
}

const pose = ({
    yaw,
    pitch,
    radius,
    center,
    position,
}: GeospatialCamera): number[] => [
    yaw,
    pitch,
    radius,
    center.x,
    center.y,
    center.z,
    position.x,
    position.y,
    position.z,
];

/** Where the pinned module leaves the camera at each frame of `STEPS`. */
async function pinnedPoses(): Promise<number[][]> {
    const { attachGeospatialControls } = await importPinnedModule<{
        attachGeospatialControls(
            this: void,
            camera: GeospatialCamera,
            canvas: object,
            scene: object,
            options?: PinnedControlOptions,
        ): () => void;
    }>("camera/geospatial-camera-controls.js");
    const camera = await pinnedCamera();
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
            poses.push(pose(camera));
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
                        "math:mat4-create",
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

/** The flights `geospatial-fly-check.cpp` starts, and the frame each starts at. */
const FLIGHTS: readonly (readonly [frame: number, options: FlyOptions])[] = [
    [0, { yaw: 6, pitch: 0.4, radius: 300, durationMs: 64 }],
    // Started during the first, which it ends.
    [
        2,
        {
            center: { x: -40, y: 80, z: 45 },
            centerHopScale: 0.5,
            durationMs: 100,
            ease: (progress) => progress * progress,
        },
    ],
    // The default second.
    [12, { radius: 120 }],
];

test(
    "a flight the program starts moves the camera and settles as the pinned module's",
    { skip: !tools },
    async () => {
        const { flyGeospatialCameraToAsync } = await importPinnedModule<{
            flyGeospatialCameraToAsync(
                this: void,
                camera: GeospatialCamera,
                scene: object,
                options: FlyOptions,
            ): Promise<void>;
        }>("camera/geospatial-camera-fly.js");
        const camera = await pinnedCamera();
        const scene = { _beforeRender: [] as ((delta: number) => void)[] };
        const settled: number[] = [];
        const poses: number[][] = [];
        let frame = 0;
        for (; frame < 80; ++frame) {
            for (const [start, options] of FLIGHTS)
                if (start === frame)
                    void flyGeospatialCameraToAsync(
                        camera,
                        scene,
                        options,
                    ).then(() => settled.push(frame));
            for (const callback of [...scene._beforeRender]) callback(16);
            // The settled flight's reaction runs before the next frame.
            await new Promise((resolve) => setImmediate(resolve));
            poses.push(pose(camera));
        }
        assert.equal(settled.length, FLIGHTS.length);
        assert.match(
            runNativeFixture(tools!, "geospatial-fly-check", {
                upstream: {
                    features: [
                        "core",
                        "camera:geospatial",
                        "camera:geospatial-fly",
                        "camera:world-matrix-version",
                    ],
                    sources: [
                        "camera_controls.cpp",
                        "camera_geospatial.cpp",
                        "camera_math.cpp",
                        "geospatial_controls.cpp",
                    ],
                },
                files: {
                    "geospatial-fly-poses.hpp": `namespace bbl {\n${lowerSceneBeforeRenderDispatch(new LoweringContext())}\n}
${gestureTables([], poses)}`,
                },
            }),
            new RegExp(
                `geospatial-fly-check: ok, 80 frames, settled ${settled.join(" ")} `,
            ),
        );
    },
);
