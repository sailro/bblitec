import test from "node:test";
import { reachedGeneratedSources } from "../src/generated-sources.js";
import assert from "node:assert/strict";
import { LoweringContext } from "../src/lowering/context.js";
import { CameraLowerer } from "../src/lowering/camera-lowerer.js";
import {
    readFileSync,
    mkdtempSync,
    rmSync,
    mkdirSync,
    writeFileSync,
} from "node:fs";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";

test("a scene with only a free camera links without the arc-rotate factory", (t) => {
    // 1. Reachability table narrows camera_arc_rotate.cpp to arc-rotate/default only.
    for (const nonArc of [
        "camera:free",
        "camera:geospatial",
        "camera:view-projection",
        "renderer:scene",
    ] as const) {
        const reached = reachedGeneratedSources([nonArc]);
        assert.ok(
            reached.includes("upstream/src/camera_math.cpp"),
            `${nonArc} must pull upstream/src/camera_math.cpp`,
        );
        assert.ok(
            !reached.includes("upstream/src/camera_arc_rotate.cpp"),
            `${nonArc} must not pull upstream/src/camera_arc_rotate.cpp`,
        );
    }
    for (const arcUser of ["camera:arc-rotate", "camera:default"] as const) {
        const reached = reachedGeneratedSources([arcUser]);
        assert.ok(
            reached.includes("upstream/src/camera_math.cpp"),
            `${arcUser} must pull upstream/src/camera_math.cpp`,
        );
        assert.ok(
            reached.includes("upstream/src/camera_arc_rotate.cpp"),
            `${arcUser} must pull upstream/src/camera_arc_rotate.cpp`,
        );
    }

    // 2. Lowered units separate shared math from create_arc_rotate_camera.
    const context = new LoweringContext();
    const lowerer = new CameraLowerer(context);
    const math = lowerer.lowerCameraMath();
    const arcOnly = lowerer.lowerArcRotateOnlyFactory();
    const free = lowerer.lowerFreeFactory();
    const controls = lowerer.lowerControls();

    assert.match(math.header, /arc_rotate_eye_position/);
    assert.match(math.header, /camera_world_matrix/);
    assert.match(math.header, /camera_position/);
    assert.doesNotMatch(math.source, /create_arc_rotate_camera/);

    assert.equal(arcOnly.header, "");
    assert.match(arcOnly.source, /create_arc_rotate_camera/);
    assert.doesNotMatch(arcOnly.source, /camera_world_matrix/);
    assert.doesNotMatch(arcOnly.source, /camera_position\s*\(/);

    // Controls and platform header must not depend on create_arc_rotate_camera.
    assert.doesNotMatch(controls.source, /create_arc_rotate_camera/);
    assert.doesNotMatch(
        readFileSync("native/src/pal_camera_controls.hpp", "utf8"),
        /create_arc_rotate_camera/,
    );

    // 3. Compile and link a camera:free-only native program without camera_arc_rotate.cpp.
    const native = optionalNativeFixtureTools(false);
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const dir = mkdtempSync(join(tmpdir(), "bblite-free-cam-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const headers = join(dir, "bblite/upstream");
    mkdirSync(headers, { recursive: true });
    writeFileSync(join(headers, "camera_math.hpp"), math.header);
    writeFileSync(join(headers, "camera_controls.hpp"), controls.header);
    writeFileSync(
        join(headers, "pinned_matrix.hpp"),
        pinnedMatrixHeader(context),
    );

    const output = runGeneratedProgram(
        native,
        "free-camera-only",
        `
#include <bblite/runtime.hpp>
#include <iostream>
${math.source}
${free.source}
${controls.source}
int main() {
    using namespace bbl;
    using namespace bbl::upstream;
    Engine engine;
    const CameraHandle handle = create_free_camera(engine, {2.0, 3.0, 4.0}, {0.0, 0.0, 1.0});
    CameraRecord& camera = handle_at(engine.cameras, handle);
    const Vec3d eye = camera_position(camera);
    const auto world = camera_world_matrix(camera);
    std::cout << eye.x << "," << eye.y << "," << eye.z << "," << world[12] << "\\n";
    return 0;
}
`,
        { flags: [`/I${dir}`] },
    );
    assert.equal(output.trim(), "2,3,4,2");
});
