/**
 * The light data the GPU layers rewrite or pack natively, against the pin's
 * own functions over the same scene.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerLightCookies } from "../src/lowering/light-cookie-lowerer.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { createRecordingDevice } from "../src/recording-device.js";
import { engineProgram } from "./ir-fixture.js";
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

interface PinCookie {
    texture: object;
    position: [number, number, number];
    color: [number, number, number];
}
interface PinCookieState {
    readonly _data: number;
    readonly _structure: number;
}
type Vector = readonly [number, number, number];
/** A cookie of the fixture: its light, its texture, its rectangle's centre and options. */
interface CookieSpec {
    readonly light: number;
    readonly texture: number;
    readonly position: Vector;
    readonly right?: Vector;
    readonly up?: Vector;
    readonly uvRect?: readonly [number, number, number, number];
    readonly color?: Vector;
    readonly gammaSpace?: boolean;
}
/** One frame's edits, by the cookies' order of creation. */
interface CookieFrame {
    readonly enable?: readonly CookieSpec[];
    readonly disable?: readonly number[];
    readonly move?: { readonly cookie: number; readonly position: Vector };
    readonly tint?: { readonly cookie: number; readonly color: Vector };
    readonly retexture?: { readonly cookie: number; readonly texture: number };
    /** The render target behind the last texture is allocated again. */
    readonly reallocate?: true;
}

const COOKIE_FRAMES: readonly CookieFrame[] = [
    {
        enable: [
            { light: 2, texture: 0, position: [1, 2, 3] },
            {
                light: 0,
                texture: 1,
                position: [-4, 0.1, 7],
                right: [0, 3, 0],
                up: [0, 0, -0.7],
                uvRect: [0.25, 1, 0.75, 0],
                color: [0.3, 1.7, 0],
            },
            { light: 2, texture: 0, position: [5, 5, 5], gammaSpace: false },
        ],
    },
    {},
    { move: { cookie: 1, position: [9, 8, 7] } },
    { tint: { cookie: 0, color: [2, 0.1, 0.4] } },
    // The first cookie's layer is free, and cookie 1 now samples a new source
    // listed before one whose layer lives.
    { disable: [0], retexture: { cookie: 1, texture: 2 } },
    { enable: [{ light: 1, texture: 3, position: [0, 0, 0] }] },
    { reallocate: true },
    { disable: [1, 2, 3] },
];

/** The uniform block, the copied layers and the two counters after each frame, as the pin leaves them. */
async function pinnedCookieFrames(): Promise<string[]> {
    const { enableLightCookie, disableLightCookie } = await importPinnedModule<{
        enableLightCookie(
            this: void,
            scene: object,
            light: object,
            options: object,
        ): PinCookie;
        disableLightCookie(this: void, scene: object, cookie: object): void;
    }>("light/light-cookie.js");
    const { device, recorder } = createRecordingDevice({
        producer: "light-cookie test",
        device: [
            "createBuffer",
            "createTexture",
            "createSampler",
            "createShaderModule",
            "createBindGroupLayout",
            "createPipelineLayout",
            "createRenderPipeline",
            "createBindGroup",
            "createCommandEncoder",
        ],
        queue: ["writeBuffer"],
        encoder: ["beginRenderPass"],
        renderPass: ["setPipeline", "setBindGroup", "draw", "end"],
    });
    const engine = {
        _device: device,
        _currentEncoder: device.createCommandEncoder(),
        useFloatingOrigin: false,
    };
    const lights = Array.from({ length: 3 }, () => ({
        lightType: "point",
        _writeLightUbo: () => {},
    }));
    const scene = {
        _built: false,
        _beforeRender: [] as (() => void)[],
        _disposables: [],
        lights,
        surface: { engine },
    } as {
        _beforeRender: (() => void)[];
        _lightCookies?: PinCookieState;
    };
    const backing = (format: string) =>
        device.createTexture({ size: [4, 4], format, usage: 4 });
    const textures = [0, 1, 2, 3].map((index) => {
        const texture = backing(index === 1 ? "rgba8unorm-srgb" : "rgba8unorm");
        return {
            texture,
            view: texture.createView(),
            width: 4,
            height: 4,
            invertY: index === 2,
        };
    });
    const cookies: PinCookie[] = [];
    let passes = 0;
    return COOKIE_FRAMES.map((frame) => {
        for (const index of frame.disable ?? [])
            disableLightCookie(scene, cookies[index]!);
        for (const spec of frame.enable ?? [])
            cookies.push(
                enableLightCookie(scene, lights[spec.light]!, {
                    right: [1, 0, 0],
                    up: [0, 1, 0],
                    ...spec,
                    texture: textures[spec.texture]!,
                }),
            );
        if (frame.move)
            cookies[frame.move.cookie]!.position = [...frame.move.position];
        if (frame.tint)
            cookies[frame.tint.cookie]!.color = [...frame.tint.color];
        if (frame.retexture)
            cookies[frame.retexture.cookie]!.texture =
                textures[frame.retexture.texture]!;
        if (frame.reallocate) {
            textures[3]!.texture = backing("rgba8unorm");
            textures[3]!.view = textures[3]!.texture.createView();
        }
        for (const update of scene._beforeRender) update();
        const copied = recorder.renderPasses
            .slice(passes)
            .filter((pass) => pass.descriptor.label === "light-cookie-copy")
            .map(
                (pass) =>
                    pass.descriptor.colorAttachments[0]!.view.descriptor
                        .baseArrayLayer,
            );
        passes = recorder.renderPasses.length;
        const block = recorder.buffers.find(
            (buffer) => buffer.label === "light-cookie-uniforms",
        )!;
        const { _data, _structure } = scene._lightCookies!;
        return cookieLine(
            new Uint32Array(block.bytes),
            copied,
            _data,
            _structure,
        );
    });
}

/** The nonzero words of a block, then the copied layers and the two counters. */
const cookieLine = (
    block: Uint32Array,
    copied: readonly (number | undefined)[],
    data: number,
    structure: number,
): string =>
    [
        [...block.entries()]
            .filter(([, word]) => word !== 0)
            .map(([index, word]) => `${index}:${word}`)
            .join(" "),
        `copied ${copied.join(" ")}`,
        `data ${data}`,
        `structure ${structure}`,
    ].join(" | ");

const cookieTools = (): string =>
    `#include <bblite/runtime.hpp>
#include <bblite/js_error.hpp>
#include <cstdio>
namespace bbl::upstream { inline constexpr std::size_t pinned_max_lights = 128; }
${lightCookies.header.replace("#pragma once", "")}
${lightCookies.source.replace("#include <bblite/upstream/light_cookie.hpp>", "")}
${readFileSync("native/src/pal_gpu_light_cookie.hpp", "utf8")
    .replace("#pragma once", "")
    .replace(/#include (?:<bblite\/upstream\/|"pal_gpu_variants).*\n/g, "")}
using namespace bbl;
using namespace bbl::pal;
Vec3d vec(double x, double y, double z) { return {x, y, z}; }
/** Texture 1 is sRGB, texture 2 is V down, and texture 3 is a render target. */
StoredTexture texture(int index) {
    if (index == 3) {
        RenderTexture render{};
        static const auto source = std::make_shared<RenderTextureData>();
        source->reference.source = RenderTextureSource::render_target;
        render.source = source;
        return render;
    }
    static std::array<SharedTextureBytes, 3> bytes{SharedTextureBytes::Storage{1}, SharedTextureBytes::Storage{2},
                                                   SharedTextureBytes::Storage{3}};
    FileTexture file{};
    file.data.bytes = bytes[static_cast<std::size_t>(index)];
    file.data.srgb = index == 1;
    file.data.uv_invert_y = index == 2;
    return file;
}
`;
const lightCookies = lowerLightCookies(new LoweringContext(), false);

const cookieVector = (value: Vector): string => `vec(${value.join(", ")})`;
const cookieOptions = (spec: CookieSpec): string =>
    `{texture(${spec.texture}), ${cookieVector(spec.position)}, ${cookieVector(spec.right ?? [1, 0, 0])}, ${cookieVector(spec.up ?? [0, 1, 0])}, {${(spec.uvRect ?? [0, 0, 1, 1]).join(", ")}}, ${cookieVector(spec.color ?? [1, 1, 1])}, ${spec.gammaSpace ?? true}}`;

test(
    "light cookies pack, share layers and count changes as the pin does",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        const record = (cookie: number): string =>
            `handle_at(engine.light_cookies, cookies[${cookie}])`;
        const frames = COOKIE_FRAMES.map((frame) =>
            [
                ...(frame.disable ?? []).map(
                    (cookie) =>
                        `disable_light_cookie(scene, cookies[${cookie}]);`,
                ),
                ...(frame.enable ?? []).map(
                    (spec) =>
                        `cookies.push_back(enable_light_cookie(engine, scene, scene.lights[${spec.light}], ${cookieOptions(spec)}));`,
                ),
                ...(frame.move
                    ? [
                          `${record(frame.move.cookie)}.position = ${cookieVector(frame.move.position)};`,
                      ]
                    : []),
                ...(frame.tint
                    ? [
                          `${record(frame.tint.cookie)}.color = ${cookieVector(frame.tint.color)};`,
                      ]
                    : []),
                ...(frame.retexture
                    ? [
                          `${record(frame.retexture.cookie)}.texture = texture(${frame.retexture.texture});`,
                      ]
                    : []),
                ...(frame.reallocate ? ["++allocation;"] : []),
                "frame();",
            ].join("\n    "),
        ).join("\n    ");
        const output = runGeneratedProgram(
            nativeTools,
            "gpu-lights-cookies",
            `${cookieTools()}
int main() {
    Engine engine;
    Scene scene;
    for (std::uint32_t index = 0; index < 3; ++index) {
        LightRecord light;
        light.kind = LightKind::point;
        engine.lights.push_back(light);
        scene.lights.push_back(LightHandle{index});
    }
    std::vector<LightCookieHandle> cookies;
    std::uint64_t allocation = 1;
    LightCookieCpuState state;
    const auto frame = [&] {
        const auto result = state.update(engine, scene, [&](const StoredTexture& source) {
            return LightCookieBacking{light_cookie_render_target(source) ? allocation : 0,
                                      light_cookie_source_srgb(source)};
        });
        const char* gap = "";
        for (std::size_t word = 0; word < state.ubo_bytes.size() / 4; ++word) {
            std::uint32_t value = 0;
            std::memcpy(&value, state.ubo_bytes.data() + word * 4, 4);
            if (value)
                std::printf("%s%zu:%u", std::exchange(gap, " "), word, value);
        }
        std::printf(" | copied");
        for (const auto layer : result.layers_to_copy) {
            std::printf(" %u", layer);
            state.layers[layer]->copied = true;
        }
        std::printf("%s | data %llu | structure %llu\\n", result.layers_to_copy.empty() ? " " : "",
                    static_cast<unsigned long long>(state.data_version),
                    static_cast<unsigned long long>(state.structure_version));
    };
    ${frames}
}
`,
        );
        assert.deepEqual(
            output.trimEnd().replaceAll("\r", "").split("\n"),
            await pinnedCookieFrames(),
        );
    },
);

test(
    "replacing a light cookie's texture keeps only the sources its layers sample",
    { skip: !nativeTools },
    () => {
        assert.ok(nativeTools);
        const output = runGeneratedProgram(
            nativeTools,
            "gpu-lights-cookie-sources",
            `${cookieTools()}
int main() {
    Engine engine;
    Scene scene;
    for (std::uint32_t index = 0; index < 2; ++index) {
        LightRecord light;
        light.kind = LightKind::point;
        engine.lights.push_back(light);
        scene.lights.push_back(LightHandle{index});
    }
    const auto image = [](std::uint8_t value) {
        FileTexture file{};
        file.data.bytes = SharedTextureBytes::Storage{value};
        return StoredTexture{file};
    };
    const auto first = enable_light_cookie(engine, scene, scene.lights[0], {image(0)});
    const auto second = enable_light_cookie(engine, scene, scene.lights[1], {image(0)});
    LightCookieCpuState state;
    LightCookieSources<int> sources;
    int uploads = 0;
    std::size_t most = 0;
    const auto frame = [&] {
        const auto result = state.update(engine, scene, [](const StoredTexture&) { return LightCookieBacking{}; });
        for (const std::uint32_t index : result.layers_to_copy) {
            LightCookieLayer& layer = *state.layers[index];
            layer.source = sources.get(layer.texture, [&](const TextureData&) { return ++uploads; });
            layer.copied = true;
        }
        most = (std::max)(most, sources.size());
    };
    for (std::uint8_t round = 1; round <= 100; ++round) {
        // Two regions of one source take two layers and one upload.
        const StoredTexture texture = image(round);
        handle_at(engine.light_cookies, first).texture = texture;
        handle_at(engine.light_cookies, second).texture = texture;
        handle_at(engine.light_cookies, second).uv_rect = {0, 0, 0.5, 0.5};
        frame();
        frame();
    }
    std::printf("uploads %d, most held %s\\n", uploads, most <= 2 ? "bounded" : "unbounded");
}
`,
        );
        assert.equal(output.trim(), "uploads 100, most held bounded");
    },
);

test(
    "light cookies refuse what the pin refuses",
    { skip: !nativeTools },
    () => {
        assert.ok(nativeTools);
        const output = runGeneratedProgram(
            nativeTools,
            "gpu-lights-cookie-refusals",
            `${cookieTools()}
int main() {
    Engine engine;
    Scene scene;
    for (std::uint32_t index = 0; index < 66; ++index) {
        LightRecord light;
        light.kind = index == 65 ? LightKind::hemispheric : LightKind::point;
        engine.lights.push_back(light);
        scene.lights.push_back(LightHandle{index});
    }
    const auto attempt = [&](const auto& work) {
        try {
            work();
            std::puts("accepted");
        } catch (const std::runtime_error& error) {
            std::puts(error.what());
        }
    };
    const LightHandle first{0};
    const auto enable = [&](LightHandle light, Vec3d right, Vec3d up) {
        attempt([&] { (void)enable_light_cookie(engine, scene, light, {texture(0), {}, right, up}); });
    };
    attempt([&] { (void)enable_light_cookie(engine, scene, first, {CsmReceiverTexture{}}); });
    enable(LightHandle{65}, {1, 0, 0}, {0, 1, 0});
    enable(first, {1, 0, 0}, {0.5, 1, 0});
    enable(first, {0, 0, 0}, {0, 1, 0});
    scene.lights.erase(scene.lights.begin());
    enable(first, {1, 0, 0}, {0, 1, 0});
    {
        const std::vector<LightHandle> others = scene.lights;
        scene.lights.clear();
        scene.lights.push_back(first);
        for (const LightHandle other : others) scene.lights.push_back(other);
    }
    enable(LightHandle{64}, {1, 0, 0}, {0, 1, 0});
    LightCookieCpuState state;
    const auto update = [&] {
        attempt([&] {
            (void)state.update(engine, scene, [](const StoredTexture&) { return LightCookieBacking{}; });
        });
    };
    update();
    disable_light_cookie(scene, scene.state->light_cookies[0]);
    attempt([&] { disable_light_cookie(scene, LightCookieHandle{0}); });
    scene.state->source_built = true;
    for (int count = 0; count < 64; ++count)
        (void)enable_light_cookie(engine, scene, first, {texture(0)});
    enable(first, {1, 0, 0}, {0, 1, 0});
    update();
}
`,
        );
        assert.deepEqual(output.trim().replaceAll("\r", "").split("\n"), [
            "A light cookie texture must be a single-layer colour Texture2D.",
            "Light cookies support directional, point and spot lights.",
            "Light cookie right and up must be orthogonal.",
            "Light cookie right and up must be finite and nonzero.",
            "A light cookie requires a light that was added to the scene.",
            "accepted",
            "Light cookies require their light among the first 64 scene lights.",
            "This light cookie is not enabled on the scene.",
            "A scene supports at most 64 light cookies.",
            "accepted",
        ]);
    },
);

test("refuses a light cookie under a parent", () => {
    const program = (parent: string): string =>
        engineProgram(
            `    const light = createPointLight([0, 1, 0]);
    addToScene(scene, light);
    enableLightCookie(scene, light, { texture: createSolidTexture2D(engine, 1, 1, 1), position: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0]${parent} });`,
            {
                imports: [
                    "addToScene",
                    "createPointLight",
                    "createSolidTexture2D",
                    "enableLightCookie",
                ],
            },
        );
    assert.throws(
        () =>
            compileIrSource(program(", parent: light"), {
                fileName: "cookie-parent.ts",
            }),
        /enableLightCookie's parent is not supported/,
    );
    assert.match(
        compileIrSource(program(", parent: null"), { fileName: "cookie.ts" })
            .cpp,
        /bbl::enable_light_cookie\(/,
    );
});
