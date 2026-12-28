import test from "node:test";
import { cameraChangeKeyHeader } from "../src/lowering/camera-change-key-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerGltfCamerasCpp } from "../src/lowering/gltf/cameras.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

test(
    "every write that moves a camera versions its world, an animated import's parent included",
    { skip: !tools },
    () => {
        const context = new LoweringContext();
        const { parentWriter } = lowerGltfCamerasCpp(
            context.sourceFile("src/loader-gltf/gltf-parser.ts"),
        );
        runNativeFixture(tools!, "camera-pose-version-check", {
            upstream: {
                features: [
                    "core",
                    "renderer:scene",
                    "animation:property",
                    "camera:arc-rotate",
                    "camera:geospatial",
                ],
                sources: [
                    "scene_core.cpp",
                    "camera_controls.cpp",
                    "camera_geospatial.cpp",
                    "camera_math.cpp",
                    "animation_property.cpp",
                ],
            },
            files: {
                "camera_change_key.hpp": cameraChangeKeyHeader(context),
                "gltf_camera_parent.hpp": `namespace bbl {
using Matrix = std::array<float, 16>;
${parentWriter}
}
`,
            },
        });
    },
);
