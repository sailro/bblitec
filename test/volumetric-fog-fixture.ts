/** The native side of the volumetric fog tests: the generated and PAL code of a fog's frame over a small scene. */
import { readFileSync } from "node:fs";
import { sharedPinnedContext } from "../src/lowering/context.js";
import { fogFrameHeader } from "../src/lowering/fog-frame-lowerer.js";
import { fogVolumeHeader } from "../src/lowering/fog-volume-lowerer.js";
import { LightLowerer } from "../src/lowering/light-lowerer.js";
import {
    pinnedTransformHeadersFlag,
    runGeneratedProgram,
} from "./native-fixture.js";

/** The camera of the tests' fogs, but for its world. */
export const CAMERA = { nearPlane: 1, farPlane: 50, fov: 1 };
/** The world of the tests' camera at the origin, looking along +z. */
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A number as C++ spells it. */
export const cppNumber = (value: number): string =>
    Number.isNaN(value)
        ? "std::numeric_limits<double>::quiet_NaN()"
        : Number.isFinite(value)
          ? `${Object.is(value, -0) ? "-" : ""}${value.toExponential()}`
          : `${value < 0 ? "-" : ""}std::numeric_limits<double>::infinity()`;
/** A matrix as a C++ initializer of floats. */
export const matrix = (lanes: Iterable<number>): string =>
    `{${Array.from(lanes, (lane) => `static_cast<float>(${cppNumber(lane)})`).join(", ")}}`;
const headerBody = (header: string): string =>
    header
        .replace("#pragma once", "")
        .replace(/#include <bblite\/(?:upstream|features)\/.*\n/g, "");
/** The pinned and PAL code every fog program holds, as `fogSource` places it. */
const lowerFogHeaders = () => {
    const context = sharedPinnedContext();
    return {
        fog: `${headerBody(new LightLowerer(context).lowerMatrix().source)}
${headerBody(fogVolumeHeader(context))}
${headerBody(fogFrameHeader(context))}
${headerBody(readFileSync("native/src/pal_gpu_volumetric_fog.hpp", "utf8"))}`,
    };
};
let fogHeaders: ReturnType<typeof lowerFogHeaders> | undefined;
export const fogSource = (projection: Iterable<number> = IDENTITY): string => {
    fogHeaders ??= lowerFogHeaders();
    return `#define BBLITE_LIGHT_COOKIES 0
#define BBLITE_SHADOW_RECEIVERS 0
#include <bblite/runtime.hpp>
#include <cstdio>
#include <span>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
/** The camera's world, moved by \`camera_x\`, its view and its projection, as the pin computes them. */
static double camera_x = 0.0;
using Matrix = std::array<float, 16>;
static Matrix camera_world${matrix(IDENTITY)}, camera_view${matrix(IDENTITY)}, camera_projection${matrix(projection)};
namespace bbl::upstream {
inline Matrix camera_world_matrix(const CameraRecord&) {
    Matrix world = camera_world;
    world[12] += static_cast<float>(camera_x);
    return world;
}
inline Matrix build_camera_view_matrix(const CameraRecord&) {
    Matrix view = camera_view;
    view[12] -= static_cast<float>(camera_x);
    return view;
}
inline Matrix build_scene_projection(const CameraRecord&, double) { return camera_projection; }
inline double effective_aspect_ratio(const CameraRecord&, double width, double height) { return width / height; }
}
${fogHeaders.fog}
void bbl::validate_volumetric_fog_part(Engine& engine, const VolumetricFogRecord& fog, VolumetricFogPart part) {
    pal::check_volumetric_fog_part(engine, fog, part, 64u, 64u);
}
// These scenes hold no render task to give a linear target.
bbl::RenderTargetHandle bbl::create_render_target(Engine&, RenderTargetOptions) { throw std::logic_error("no target"); }
void bbl::dispose_render_target(Engine&, RenderTargetHandle) {}
using namespace bbl;
using namespace bbl::pal;
const char* flag(bool value) { return value ? "1" : "0"; }
/** One frame of \`fog\` over a 64x64 target, as a backend prepares it. */
VolumetricFogFramePrep frame(VolumetricFogCpuState& cpu, const VolumetricFogRecord& fog, const Engine& engine,
                             const Scene& scene, const VolumetricFogFrameInputs& inputs) {
    return prepare_volumetric_fog_frame(cpu, fog, engine, scene, engine.cameras.at(scene.camera.value), 64u, 64u,
                                        inputs, {.self_shadow_resolution = 64u}, [](const VolumetricFogGrid&) {},
                                        [](std::size_t, const PixelsTexture&) {});
}
/** An engine whose scene has a camera and the lights \`light\` adds. */
struct Rig {
    Engine engine;
    Scene scene;
    Rig() {
        scene.engine = &engine;
        CameraRecord camera{};
        camera.near_plane = ${CAMERA.nearPlane};
        camera.far_plane = ${CAMERA.farPlane};
        camera.fov = ${CAMERA.fov};
        engine.cameras.push_back(camera);
        scene.camera = CameraHandle{0};
    }
    LightHandle light(const LightRecord& record) {
        engine.lights.push_back(record);
        const LightHandle handle{static_cast<std::uint32_t>(engine.lights.size() - 1u)};
        scene.lights.push_back(handle);
        return handle;
    }
    VolumetricFogRecord& fog(const VolumetricFogOptions& options) {
        return engine.volumetric_fogs[enable_volumetric_fog(engine, scene, options).value];
    }
};
`;
};
/** Runs a program `fogSource` starts; what it printed. */
export const runFogProgram = (
    tools: Parameters<typeof runGeneratedProgram>[0],
    name: string,
    program: string,
): string =>
    runGeneratedProgram(tools, name, program, {
        flags: [pinnedTransformHeadersFlag()],
    });
