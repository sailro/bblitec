import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inventoriedRuntimeFeatures } from "../src/feature-activation.js";
import { reachedGeneratedSources } from "../src/generated-sources.js";

test("reaches only the sources a feature set implies", () => {
    // Core records and variant tables are present in every generated program.
    assert.deepEqual(reachedGeneratedSources([]), [
        "upstream/src/engine.cpp",
        "upstream/src/scene_core.cpp",
        "upstream/src/variant_data.cpp",
    ]);

    // A free camera reaches shared camera math and controls without the
    // ArcRotate factory unit.
    assert.deepEqual(reachedGeneratedSources(["camera:free"]), [
        "upstream/src/engine.cpp",
        "upstream/src/scene_core.cpp",
        "upstream/src/variant_data.cpp",
        "upstream/src/camera_math.cpp",
        "upstream/src/camera_controls.cpp",
        "upstream/src/camera_free.cpp",
    ]);

    // camera:default pulls both shared math and the ArcRotate factory.
    const defaultCamera = reachedGeneratedSources(["camera:default"]);
    assert.ok(defaultCamera.includes("upstream/src/camera_math.cpp"));
    assert.ok(defaultCamera.includes("upstream/src/camera_arc_rotate.cpp"));
    assert.ok(defaultCamera.includes("upstream/src/camera_default.cpp"));

    // Several mesh features share one factory source; it appears once.
    const meshes = reachedGeneratedSources([
        "mesh:box",
        "mesh:sphere",
        "mesh:thin-instances",
    ]);
    assert.deepEqual(
        meshes.filter((source) => source === "upstream/src/mesh_factories.cpp"),
        ["upstream/src/mesh_factories.cpp"],
    );
    const babylon = reachedGeneratedSources([
        "loader:babylon",
        "light:point",
        "texture:file",
    ]);
    for (const source of [
        "upstream/src/babylon_loader.cpp",
        "upstream/src/light_point.cpp",
        "upstream/src/texture_file.cpp",
    ])
        assert.equal(
            babylon.filter((candidate) => candidate === source).length,
            1,
        );
});

test("keeps the manifest order stable regardless of feature order", () => {
    const forward = reachedGeneratedSources([
        "material:standard",
        "renderer:scene",
        "camera:arc-rotate",
    ]);
    const reversed = reachedGeneratedSources([
        "camera:arc-rotate",
        "renderer:scene",
        "material:standard",
    ]);
    assert.deepEqual(forward, reversed);
    assert.deepEqual(forward, [
        "upstream/src/engine.cpp",
        "upstream/src/scene_core.cpp",
        "upstream/src/variant_data.cpp",
        "upstream/src/camera_math.cpp",
        "upstream/src/camera_arc_rotate.cpp",
        "upstream/src/camera_controls.cpp",
        "upstream/src/renderer_plan.cpp",
        "upstream/src/material_standard.cpp",
    ]);
});

test("is the only place a generated source is declared", () => {
    // The emitter is checked against this table at generation time; the
    // compiler and the asset join both project a finished feature list
    // through the one projection, and neither carries a second copy.
    for (const path of [
        "src/compiler/compile-result.ts",
        "src/asset-feature-join.ts",
    ]) {
        const source = readFileSync(path, "utf8");
        assert.doesNotMatch(source, /generatedSources\.push/);
        assert.match(source, /projectFeatures\(/);
    }
    assert.match(
        readFileSync("src/compiler/output-projection.ts", "utf8"),
        /reachedGeneratedSources\(features\)/,
    );

    const upstream = readFileSync("src/upstream-lower.ts", "utf8");
    assert.match(
        upstream,
        /Generated source table disagrees with what was emitted/,
    );

    // Every rule names a real source path exactly once.
    const paths = reachedGeneratedSources(inventoriedRuntimeFeatures);
    assert.equal(new Set(paths).size, paths.length);
    for (const path of paths) {
        assert.match(path, /^upstream\/src\/[a-z_0-9]+\.cpp$/);
    }
});
