import assert from "node:assert/strict";
import test from "node:test";
import {
    createArcRotateCamera,
    getCameraPosition,
    type ObservableVec3,
} from "@babylonjs/lite";
import {
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runSceneCoreFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);

test(
    "a camera's vector and a scene's image processing read whole write their own record",
    { skip: !tools },
    () => {
        const features = ["camera:arc-rotate", "renderer:scene"] as const;
        const output = runSceneCoreFixture(
            tools!,
            "engine-record-views-check",
            features,
            { flags: irRuntimeMacroFlags(features) },
        );
        assert.match(output, /engine-record-views-check: ok/);
        assert.deepEqual(
            output
                .split(/\r?\n/)
                .filter((line) => line.startsWith("eye "))
                .map((line) => (line.match(/-?[\d.]+/g) ?? []).map(Number)),
            pinnedStoredTarget(),
        );
    },
);

/** The steps of the fixture's `stored_camera_target`, on the pin's camera. */
function pinnedStoredTarget(): number[][] {
    const camera = createArcRotateCamera(0, 1, 5, { x: 1, y: 2, z: 3 });
    const rows: number[][] = [];
    const print = (): void => {
        const eye = getCameraPosition(camera);
        rows.push(
            [eye.x, eye.y, eye.z, camera.target.x].map((value) =>
                Number(value.toPrecision(9)),
            ),
        );
    };
    const own = camera.target;
    print();
    const object = { x: 10, y: 20, z: 30 };
    camera.target = object;
    print();
    camera.target.x = 11;
    print();
    camera.alpha = 0.5;
    print();
    object.x = 12;
    print();
    camera.beta = 0.75;
    print();
    own.x = 2;
    print();
    camera.target = own;
    print();
    const version = camera.worldMatrixVersion;
    for (const vector of [camera.target, own])
        (vector as ObservableVec3).set(2, 2, 3);
    rows.push([camera.worldMatrixVersion - version]);
    camera.target.x = 3;
    print();
    return rows;
}
