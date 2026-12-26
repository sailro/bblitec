import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { LoweringContext } from "../src/lowering/context.js";
import { RenderTargetLowerer } from "../src/lowering/render-target-lowerer.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

test("lowers static, dynamic literal, surface-RTT, union, and boxed { surface, scale } render targets", () => {
    const source = `import {
    createEngine,
    createRenderTarget,
    createSurfaceRenderTargetTexture,
    createSceneContext,
    registerScene,
    startEngine,
} from "babylon-lite";
import type { EngineContext } from "babylon-lite";

function makeTarget(
    engine: EngineContext,
    opts: { bufferSize?: Parameters<typeof createRenderTarget>[0]["size"] },
) {
    return createRenderTarget({
        lbl: "boxed",
        format: "rgba16float",
        samples: 1,
        size: opts.bufferSize ?? engine,
    });
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    const scene = createSceneContext(engine);
    let dynScale = 0.5;
    if (canvas.width > 10000) dynScale = 0.25;
    const staticHalf = createRenderTarget({
        lbl: "static-half",
        format: "r8unorm",
        samples: 1,
        size: { surface: engine, scale: 0.5 },
    });
    const dynamicLiteral = createRenderTarget({
        lbl: "dyn-lit",
        format: "r8unorm",
        samples: 1,
        size: { surface: engine, scale: dynScale },
    });
    const surfaceRtt = createSurfaceRenderTargetTexture(engine, {
        lbl: "surf-rtt",
        format: "rgba8unorm",
        samples: 1,
        size: { surface: engine, scale: 0.5 },
    });
    const postBufSize = dynScale < 1 ? { surface: engine, scale: dynScale } : engine;
    const unionHalf = createRenderTarget({
        lbl: "union-half",
        format: "r8unorm",
        samples: 1,
        size: postBufSize,
    });
    const shadowW = canvas.width > 1000 ? 1280 : 640;
    const shadowH = canvas.height > 600 ? 720 : 400;
    const structExtents = { width: shadowW, height: shadowH };
    const structFixed = createRenderTarget({
        lbl: "struct-fixed",
        format: "rg16float",
        samples: 1,
        size: structExtents,
    });
    const structScaledSize = { surface: engine, scale: dynScale };
    const structScaled = createRenderTarget({
        lbl: "struct-scaled",
        format: "r8unorm",
        samples: 1,
        size: structScaledSize,
    });
    const halfCanvas = {
        get width(): number {
            return Math.max(1, Math.floor((canvas.width || 1) / 2));
        },
        get height(): number {
            return Math.max(1, Math.floor((canvas.height || 1) / 2));
        },
    };
    const canvasProxy = createRenderTarget({
        lbl: "canvas-proxy",
        format: "rgba16float",
        samples: 1,
        size: { canvas: halfCanvas },
    } as unknown as Parameters<typeof createRenderTarget>[0]);
    const proxied = (lbl: string, format: GPUTextureFormat): ReturnType<typeof createRenderTarget> =>
        createRenderTarget({ lbl, format, samples: 1, size: { canvas: halfCanvas } } as unknown as Parameters<typeof createRenderTarget>[0]);
    const proxiedColor = proxied("proxied-color", "rgba16float");
    const proxiedMarch = proxied("proxied-march", "rgba16float");
    const boxedHalf = makeTarget(engine, { bufferSize: postBufSize });
    const boxedEngine = makeTarget(engine, {});
    void staticHalf;
    void dynamicLiteral;
    void surfaceRtt;
    void unionHalf;
    void structFixed;
    void structScaled;
    void canvasProxy;
    void proxiedColor;
    void proxiedMarch;
    void boxedHalf;
    void boxedEngine;
    registerScene(scene);
    startEngine(engine);
}
void main();
`;
    const { cpp } = compileIrSource(source, { fileName: "scaled-rt.ts" });
    // Static { surface, scale: 0.5 } wires the literal 0.5 ratio directly.
    assert.match(
        cpp,
        /options\.width_ratio = 0\.5; options\.height_ratio = options\.width_ratio; options\.resolve_surface_size = bbl::resolve_surface_render_target_size;/,
    );
    // Boxed / union sites (unionHalf + both specialized makeTarget calls) use
    // the capture-free single-eval runtime lambda that guards EngineObject —
    // never an unguarded shape field read of "scale" on a union that can hold EngineContext.
    const guardedLambdas =
        cpp.match(
            /\[\]\(bbl::RenderTargetOptions& o, const bbl::ir::Value& s\) \{ if \(s\.is<bbl::ir::EngineObject>\(\)\)/g,
        )?.length ?? 0;
    assert.equal(
        guardedLambdas,
        3,
        `Expected 3 EngineObject-guarded runtime size lambdas (unionHalf + 2 makeTarget calls), got ${guardedLambdas}`,
    );
    assert.doesNotMatch(cpp, /bbl::ir::field\(.*postBufSize.*, "scale"\)/);
    // Every scaled site is wired (staticHalf, dynamicLiteral, surfaceRtt,
    // unionHalf, structScaled, plus both specialized makeTarget calls);
    // native-struct { width, height } (structFixed) and { canvas: halfCanvas }
    // (canvasProxy) lower direct extents via bbl::render_target_dimension without boxing.
    assert.match(cpp, /bbl::render_target_dimension\(/);
    // The proxy's getters are called where the engine reads its extents.
    assert.doesNotMatch(
        cpp,
        /bbl::render_target_dimension\((?:(?!render_target_dimension).)*bbl::ir::Value\(\)/,
    );
    const wired =
        cpp.match(
            /resolve_surface_size = bbl::resolve_surface_render_target_size/g,
        )?.length ?? 0;
    assert.equal(
        wired,
        7,
        `Expected 7 wired scaled-surface sites, got ${wired}`,
    );
});

test("native surface_target_extent scales surface targets, preserves fixed/scale_source/engine arms, and rejects invalid scales", (t) => {
    const tools = optionalNativeFixtureTools();
    if (!tools) {
        t.skip("Native compiler unavailable");
        return;
    }
    const rtUnit = new RenderTargetLowerer(new LoweringContext()).lower();
    const palShared = readFileSync(
        resolve("native/src/pal_gpu_shared.cpp"),
        "utf8",
    );
    const palTargets = readFileSync(
        resolve("native/src/pal_gpu_targets.hpp"),
        "utf8",
    );
    const surfaceExtentFn = cppFunction(
        palShared,
        "std::pair<std::uint32_t, std::uint32_t> surface_target_extent(",
    );
    const scaledExtentsFn = cppFunction(
        palShared,
        "ScaledExtents scaled_target_extents(",
    );
    const scaledExtentFn = cppFunction(
        palTargets,
        "inline std::uint32_t scaled_target_extent(",
    );
    const program = `${rtUnit.source}
#include <iostream>
#include <limits>
#include <optional>
#include <utility>

namespace bbl::pal {
struct ScaledExtents { std::uint32_t width = 0; std::uint32_t height = 0; };
struct PixelPane { std::int32_t x = 0, y = 0, width = 0, height = 0; };
static std::optional<PixelPane> surface_canvas_pane(
    const Engine&, std::optional<UiElementHandle>, std::uint32_t, std::uint32_t) {
    return std::nullopt;
}
${scaledExtentFn}
${scaledExtentsFn}
${surfaceExtentFn}
}

int main() {
    using namespace bbl;
    Engine engine;
    RenderTargetOptions full_opts{1u, true, false, false, 0u, 0u};
    const auto full_rt = create_render_target(engine, full_opts);

    RenderTargetOptions fixed_opts{1u, true, false, false, 64u, 32u};
    const auto fixed_rt = create_render_target(engine, fixed_opts);

    RenderTargetOptions half_opts{1u, true, false, false, 0u, 0u};
    half_opts.width_ratio = 0.5;
    half_opts.height_ratio = 0.5;
    half_opts.resolve_surface_size = resolve_surface_render_target_size;
    const auto half_rt = create_render_target(engine, half_opts);

    // scale_source target (e.g. bloom) is not scaled by surface_target_extent.
    RenderTargetOptions bloom_opts{1u, true, false, false, 0u, 0u};
    bloom_opts.scale_source = full_rt;
    bloom_opts.width_ratio = 0.25;
    bloom_opts.height_ratio = 0.25;
    bloom_opts.resolve_surface_size = resolve_surface_render_target_size;
    const auto bloom_rt = create_render_target(engine, bloom_opts);

    const auto full2560 = pal::surface_target_extent(
        engine, engine.render_targets[full_rt.value], 2560u, 1440u);
    const auto fixed2560 = pal::surface_target_extent(
        engine, engine.render_targets[fixed_rt.value], 2560u, 1440u);
    const auto half2560 = pal::surface_target_extent(
        engine, engine.render_targets[half_rt.value], 2560u, 1440u);
    const auto half1281 = pal::surface_target_extent(
        engine, engine.render_targets[half_rt.value], 1281u, 721u);
    const auto half1 = pal::surface_target_extent(
        engine, engine.render_targets[half_rt.value], 1u, 1u);
    const auto bloom2560 = pal::surface_target_extent(
        engine, engine.render_targets[bloom_rt.value], 2560u, 1440u);

    const auto throws_on = [&](RenderTargetOptions bad) {
        try {
            static_cast<void>(create_render_target(engine, bad));
            return false;
        } catch (const std::runtime_error&) {
            return true;
        }
    };
    RenderTargetOptions zero_s = half_opts;
    zero_s.width_ratio = zero_s.height_ratio = 0.0;
    RenderTargetOptions neg_s = half_opts;
    neg_s.width_ratio = neg_s.height_ratio = -0.5;
    RenderTargetOptions nan_s = half_opts;
    nan_s.width_ratio = nan_s.height_ratio = std::numeric_limits<double>::quiet_NaN();
    RenderTargetOptions inf_s = half_opts;
    inf_s.width_ratio = inf_s.height_ratio = std::numeric_limits<double>::infinity();
    RenderTargetOptions fixed_plus_resolver = half_opts;
    fixed_plus_resolver.width = fixed_plus_resolver.height = 64u;

    std::cout << full2560.first << "x" << full2560.second << "|"
              << fixed2560.first << "x" << fixed2560.second << "|"
              << half2560.first << "x" << half2560.second << "|"
              << half1281.first << "x" << half1281.second << "|"
              << half1.first << "x" << half1.second << "|"
              << bloom2560.first << "x" << bloom2560.second << "|"
              << throws_on(zero_s) << throws_on(neg_s) << throws_on(nan_s)
              << throws_on(inf_s) << throws_on(fixed_plus_resolver);
    return 0;
}
`;
    runGeneratedProgram(tools, "scaled-render-target", program, {
        flags: ["/DBBLITE_WORKERS=1"],
        timeoutMs: 15000,
        expectedOutput: "2560x1440|64x32|1280x720|640x360|1x1|2560x1440|11111",
    });
});
