/**
 * The light data the GPU layers rewrite or pack natively, against the pin's
 * own functions over the same scene.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    sharedGpuSource,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

interface PinNode {
    position: { x: number; y: number; z: number };
    rotation: { x: number; y: number; z: number };
}
interface PinLight {
    parent: PinNode | null;
    readonly worldMatrix: ArrayLike<number>;
}

/** The three lanes of each entry as raw bits, one line an entry. */
const laneBits = (data: Float32Array): string =>
    Array.from({ length: data.length / 4 }, (_, entry) =>
        Array.from(new Uint32Array(data.buffer, entry * 16, 3)).join(" "),
    ).join("\n");

test(
    "floating origin rewrites a parented light from its world translation, as the pin does",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const { applyLightFoOffset } = await importPinnedModule<{
            applyLightFoOffset(
                this: void,
                data: Float32Array,
                scene: object,
            ): void;
        }>("large-world/floating-origin.js");
        const { createPointLight } = await importPinnedModule<{
            createPointLight(
                this: void,
                position: [number, number, number],
            ): PinLight;
        }>("light/point-light.js");
        const { createSceneNode } = await importPinnedModule<{
            createSceneNode(
                this: void,
                name: string,
                x: number,
                y: number,
                z: number,
            ): PinNode;
        }>("scene/scene-node.js");
        const node = createSceneNode("lamp", 4096, 32, -2048);
        node.rotation.y = Math.PI / 2;
        const lights = Array.from({ length: 4 }, () =>
            createPointLight([3, 2, 1]),
        );
        lights[1]!.parent = node;
        lights[3]!.parent = node;
        // One entry a light: point, parented spot, directional, parented
        // hemispheric; the last two keep what their writer stored.
        const types = [0, 2, 1, 3];
        const eye = [4000, 10, -2000];
        const data = new Float32Array(4 + lights.length * 16);
        types.forEach((type, index) => {
            data.set([7, 8, 9, type], 4 + index * 16);
        });
        applyLightFoOffset(data, {
            camera: {
                worldMatrix: [...new Array<number>(12).fill(0), ...eye, 1],
            },
            lights,
        });
        const expected = new Float32Array(
            types.flatMap((_, index) => [
                ...data.subarray(4 + index * 16, 8 + index * 16),
            ]),
        );
        const parent = new Float32Array(
            (node as unknown as { worldMatrix: ArrayLike<number> }).worldMatrix,
        );
        const output = runGeneratedProgram(
            nativeTools,
            "gpu-lights-floating-origin",
            `#include <bblite/runtime.hpp>
#include <bit>
#include <cstdio>
#include <span>
${pinnedWorldTransformHeader(new LoweringContext()).replace("#pragma once", "")}
namespace bbl::upstream {
struct LightEntry { std::array<float, 4> vLightData{}; };
}
namespace bbl::pal {
Vec3d floating_origin_offset(const Scene&, const Engine&) { return {${eye.join(", ")}}; }
${cppFunction(sharedGpuSource(), "void apply_light_floating_origin(")}
}
int main() {
    using namespace bbl;
    Engine engine;
    Scene scene;
    const std::array<float, 16> parent{${Array.from(parent, (value) => `std::bit_cast<float>(${new Uint32Array(new Float32Array([value]).buffer)[0]}u)`).join(", ")}};
    std::array<upstream::LightEntry, ${types.length}> entries{};
    const std::array<float, ${types.length}> types{${types.map((type) => `${type}.0f`).join(", ")}};
    for (std::size_t index = 0; index < entries.size(); ++index) {
        LightRecord light;
        light.position = {3, 2, 1};
        if (index % 2 == 1) light.parent_world_matrix = [parent] { return parent; };
        engine.lights.push_back(light);
        scene.lights.push_back(LightHandle{static_cast<std::uint32_t>(index)});
        entries[index].vLightData = {7.0f, 8.0f, 9.0f, types[index]};
    }
    pal::apply_light_floating_origin(entries, scene, engine);
    for (const auto& entry : entries)
        std::printf("%u %u %u\\n", std::bit_cast<std::uint32_t>(entry.vLightData[0]),
                    std::bit_cast<std::uint32_t>(entry.vLightData[1]),
                    std::bit_cast<std::uint32_t>(entry.vLightData[2]));
}
`,
        );
        assert.equal(output.trim().replaceAll("\r", ""), laneBits(expected));
    },
);
