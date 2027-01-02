import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerMaterialRebuild } from "../src/lowering/material-rebuild.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);

test(
    "a scene keeps the environments something samples, and a renderer starts again only for what it has not uploaded",
    { skip: !tools },
    () => {
        const context = new LoweringContext();
        const frames = readFileSync("native/src/pal_gpu_frame.cpp", "utf8");
        assert.match(
            runNativeFixture(tools!, "scene-surroundings-check", {
                flags: ["/UNDEBUG", "/DSDL_STATIC_LIB"],
                files: {
                    "scene-restart.hpp": [
                        "bool registered_scene_set_changed(",
                        "bool request_renderer_restart_if_scene_set_changed(",
                        "void update_scene(",
                    ]
                        .map((signature) => cppFunction(frames, signature))
                        .join("\n"),
                    // The core of a program that composes PBR materials, whose
                    // variant table the fixture stands for.
                    "rebuilding_scene_core.cpp": new SceneLowerer(
                        context,
                    ).lowerCore({
                        pbrSceneHooks: true,
                        gltfSceneHooks: false,
                        pbrRebuilds: true,
                    }).source,
                    "rebuilding_material.cpp": lowerMaterialRebuild(
                        context,
                        true,
                    ).source,
                },
                upstream: {
                    features: [
                        "camera:arc-rotate",
                        "environment:hdr",
                        "material:pbr",
                        "renderer:scene",
                        "scene:late-environment",
                    ],
                    sources: { except: ["engine.cpp", "scene_core.cpp"] },
                },
            }),
            /scene-surroundings-check: ok/,
        );
    },
);

test("a program without a PBR material asks no composed variant of a rebuild", () => {
    assert.doesNotMatch(
        lowerMaterialRebuild(new LoweringContext()).source,
        /rebuild_pbr_meshes/,
    );
});
