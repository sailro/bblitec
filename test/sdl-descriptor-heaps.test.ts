import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import {
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools();
const dxc = discoverDevelopmentTools().dxc;

/** Builds `test/fixtures/<fixture>.cpp` against the installed SDL into `output`; returns its runner. */
function sdlCheck(
    output: string,
    fixture: string,
): (arguments_: readonly string[]) => string {
    const executable = join(output, "check.exe");
    runNativeFixtureCompiler(nativeTools!, [
        "/O2",
        resolve(`test/fixtures/${fixture}.cpp`),
        `/Fe:${executable}`,
        `/Fo:${join(output, "check.obj")}`,
        "/link",
        `/LIBPATH:${join(nativeFixtureVcpkgRoot, "lib")}`,
        "SDL3.lib",
    ]);
    return (arguments_) =>
        execFileSync(executable, arguments_, {
            encoding: "utf8",
            timeout: 30000,
            windowsHide: true,
            env: {
                ...process.env,
                SDL_ASSERT: "always_ignore",
                PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${process.env.PATH ?? ""}`,
            },
        });
}

test(
    "SDL D3D12 descriptor rollover preserves graphics and compute tables",
    { skip: !nativeTools || !dxc },
    () => {
        const output = resolve("artifacts/test-sdl-descriptor-heaps");
        mkdirSync(output, { recursive: true });
        const shaders = {
            vertex: `Texture2D<float4> tex : register(t0, space0);
SamplerState samp : register(s0, space0);
struct Out { float4 position : SV_Position; float4 color : TEXCOORD0; };
Out main(uint id : SV_VertexID) {
    Out o; float2 p = float2((id << 1) & 2, id & 2);
    o.position = float4(p * 2 - 1, 0, 1);
    o.color = tex.SampleLevel(samp, float2(.5, .5), 0); return o;
}`,
            fragment: `Texture2D<float4> a : register(t0, space2);
Texture2D<float4> b : register(t1, space2);
SamplerState sa : register(s0, space2); SamplerState sb : register(s1, space2);
float4 main(float4 position : SV_Position, float4 color : TEXCOORD0) : SV_Target0 {
    return (color + a.Sample(sa, float2(.5, .5)) + b.Sample(sb, float2(.5, .5))) / 3;
}`,
            compute: `Texture2D<float4> a : register(t0, space0);
Texture2D<float4> b : register(t1, space0); Texture2D<float4> c : register(t2, space0);
Texture2D<float4> extra : register(t3, space0);
SamplerState sa : register(s0, space0); SamplerState sb : register(s1, space0); SamplerState sc : register(s2, space0);
RWTexture2D<float4> image : register(u0, space1);
RWStructuredBuffer<float4> buffer : register(u1, space1);
cbuffer Slot : register(b0, space2) { uint slot; };
[numthreads(1, 1, 1)] void main() {
    float4 value = (a.SampleLevel(sa, float2(.5,.5), 0) + b.SampleLevel(sb, float2(.5,.5), 0) +
        c.SampleLevel(sc, float2(.5,.5), 0)) / 3;
    value = (value + extra.Load(int3(0,0,0))) / 2;
    image[uint2(slot,0)] = value; buffer[slot] = value;
}`,
        };
        for (const [stage, source] of Object.entries(shaders)) {
            const input = join(output, `${stage}.hlsl`);
            writeFileSync(input, source);
            execFileSync(
                dxc!,
                [
                    "-T",
                    `${stage === "vertex" ? "vs" : stage === "fragment" ? "ps" : "cs"}_6_0`,
                    "-E",
                    "main",
                    "-WX",
                    "-Fo",
                    join(output, `${stage}.dxil`),
                    input,
                ],
                { stdio: "pipe" },
            );
        }
        const run = sdlCheck(output, "sdl-descriptor-heaps-check");
        for (const phase of [
            "graphics",
            "graphics-exact",
            "compute",
            "mixed",
        ]) {
            assert.match(
                run([output, phase]),
                new RegExp(
                    `${phase}: 1100 operations preserved descriptor bindings`,
                ),
            );
        }
    },
);

// A fence the caller releases once it is signaled is the first the next
// submission takes from the pool: the command buffer it was acquired for
// must hold a reference of its own to be found complete and reclaimed.
test(
    "SDL D3D12 fenced submissions reclaim their command buffers and fences",
    { skip: !nativeTools },
    () => {
        const output = resolve("artifacts/test-sdl-command-buffer-fences");
        mkdirSync(output, { recursive: true });
        assert.match(
            sdlCheck(output, "sdl-command-buffer-fences-check")([]),
            /256 fenced submissions reused [1-4] command buffers and [1-4] fences/,
        );
    },
);

// GPU buffers and single-sample textures of at most 4 MiB are placed in heap
// slabs. The fixture fails on a D3D12 debug layer error or warning, on a D3D12
// object that outlives the device, and when no released heap range is reused.
test(
    "SDL D3D12 placed resources keep their contents as heap ranges are reused",
    { skip: !nativeTools },
    () => {
        const output = resolve("artifacts/test-sdl-placed-heaps");
        mkdirSync(output, { recursive: true });
        assert.match(
            sdlCheck(output, "sdl-placed-heaps-check")([]),
            /168 buffers and 120 textures kept their contents in placed heaps; [1-9]\d* of 56 buffers reused released heap ranges/,
        );
    },
);

// The fixtures and `--gpu-debug` runs read the debug layer through SDL's log.
test(
    "SDL logs what the D3D12 debug layer reports",
    { skip: !nativeTools },
    () => {
        const output = resolve("artifacts/test-sdl-debug-messages");
        mkdirSync(output, { recursive: true });
        assert.match(
            sdlCheck(output, "sdl-debug-messages-check")([]),
            /^[1-9]\d* messages of the D3D12 debug layer reached SDL's log/m,
        );
    },
);

// The hotplug thread adds the keyboards and mice it finds to lists quitting
// frees: it has to stop first.
test(
    "SDL stops detecting keyboards and mice before it frees their lists",
    { skip: !nativeTools },
    () => {
        const output = resolve("artifacts/test-sdl-video-quit");
        mkdirSync(output, { recursive: true });
        assert.match(
            sdlCheck(output, "sdl-video-quit-check")([]),
            /8 runs quit during the first device detection/,
        );
    },
);
