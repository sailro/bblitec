import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { attributionScene } from "../src/attribution-scene.js";
import { scenes } from "../src/scene-registry.js";
import {
    buildTreeOwnership,
    ownedGeneratedDirectories,
    shippingBuildDirectory,
} from "../src/scene-trees.js";
import { shippingPlan } from "../src/shipping-demos.js";
import { compiledSceneReaches } from "../src/tooling/generated-readers.js";

const scene = { id: "scene1", buildDirectory: "native/build-scene1-release" };

test("a scene owns its build trees, its twins' and its cross-builds, and no other scene's", () => {
    const owns = buildTreeOwnership([scene]);
    for (const name of [
        "build-scene1-release",
        "build-scene1-release-dawn",
        "build-scene1-live-release",
        "build-scene1-live-release-sdl_gpu",
        "build-scene1-attribution-release",
        "build-scene1-min-sdl",
        "build-scene1-min-dawn",
        "build-scene1-android-arm64-v8a",
        "build-scene1-ios-iphonesimulator-arm64-dawn",
    ])
        assert.equal(owns(resolve("native", name)), true, name);
    for (const path of [
        "native/build-scene1-android-",
        "native/build-scene1-ios-",
        "native/build-scene10-android-arm64-v8a",
        "native/build-scene10-min-sdl",
        "native/build-unknown-ios-iphoneos-arm64-dawn",
        "other/build-scene1-android-arm64-v8a",
    ])
        assert.equal(owns(resolve(path)), false, path);
});

test("clean owns every tree the shipping plan builds, on every platform", () => {
    const registered = scenes.find((entry) => entry.parity)!;
    const owns = buildTreeOwnership(scenes);
    for (const platform of ["win32", "linux", "darwin"] as const) {
        const plan = shippingPlan(
            resolve("."),
            [
                {
                    scene: registered,
                    reached: { runtime: [], codecs: [], features: [] },
                },
            ],
            undefined,
            platform,
        );
        assert.equal(plan.scenes.length, platform === "darwin" ? 2 : 1);
        for (const { buildDirectory } of plan.scenes)
            assert.equal(owns(buildDirectory), true, buildDirectory);
    }
    assert.equal(
        shippingBuildDirectory("scene1", "arm64"),
        "native/build-scene1-min-sdl-arm64",
    );
    assert.ok(
        ownedGeneratedDirectories(scenes).has(
            resolve(attributionScene(registered).output),
        ),
    );
});

test("a compiled scene reaches a feature by its exact name", (t) => {
    const output = mkdtempSync(join(tmpdir(), "bblite-reach-"));
    t.after(() => rmSync(output, { recursive: true, force: true }));
    assert.equal(compiledSceneReaches(output, "audio:engine"), false);
    writeFileSync(
        join(output, "manifest.json"),
        JSON.stringify({
            features: ["audio:engine-media-stream"],
            adaptations: [],
        }),
    );
    assert.equal(compiledSceneReaches(output, "audio:engine"), false);
    assert.equal(
        compiledSceneReaches(output, "audio:engine-media-stream"),
        true,
    );
});
