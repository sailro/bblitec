import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { discoverWindowsBuildTools } from "../src/development-tools.js";
import { LoweringContext } from "../src/lowering/context.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import {
    cppFunction,
    cppSection,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
    runFixtureExecutable,
} from "./native-fixture.js";
import {
    fixtureShaderProgram,
    reachedFixtureProgram,
} from "./shader-program-fixtures.js";
import { runFixtureCompiler } from "./native-fixture-cache.js";

test(
    "zero shader variants refuse draws without unreachable MSVC LTCG code",
    { skip: process.platform !== "win32" },
    () => {
        const renderer = new RendererLowerer(
            new LoweringContext(),
        ).lowerRenderPlan();
        const count = cppFunction(
            renderer.header,
            "constexpr std::uint32_t shader_variant_count(",
        );
        assert.doesNotMatch(renderer.source, /shader_variant_count\(\) \{/);
        const directory = resolve("artifacts", "render-plan-validation");
        mkdirSync(directory, { recursive: true });
        const source = `
#include <array>
#include <cassert>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>
#define BBLITE_NODE_VARIANTS 0
namespace bbl::upstream {
enum class RenderMaterialKind { shader, node, standard };
struct RenderItem { RenderMaterialKind material_kind; std::uint32_t shader_variant; };
struct RenderPlan { std::vector<RenderItem> items; };
struct ShaderVariantInfo { bool draw_reachable; };
${count}
static_assert(shader_variant_count() == 0);
${cppFunction(renderer.source, "const ShaderVariantInfo& shader_variant_info(")}
}
namespace bbl::pal {
${cppFunction(readFileSync("native/src/pal_gpu_shared.cpp", "utf8"), "void validate_render_plan_items(")}
}
int main() {
    using namespace bbl::upstream;
    RenderPlan plan;
    bbl::pal::validate_render_plan_items(plan);
    plan.items.push_back({RenderMaterialKind::standard, 0});
    bbl::pal::validate_render_plan_items(plan);
    plan.items.push_back({RenderMaterialKind::shader, 0});
    bool rejected = false;
    try { bbl::pal::validate_render_plan_items(plan); }
    catch (const std::runtime_error& error) {
        rejected = std::string(error.what()) == "this shader material variant is not implemented yet.";
    }
    assert(rejected);
    plan.items.back().material_kind = RenderMaterialKind::node;
    rejected = false;
    try { bbl::pal::validate_render_plan_items(plan); }
    catch (const std::runtime_error& error) {
        rejected = std::string(error.what()) == "a node material in a build with no composed graphs.";
    }
    assert(rejected);
}
`;
        writeFileSync(join(directory, "validation.cpp"), source);
        const tools = discoverWindowsBuildTools("msvc");
        const executable = join(directory, "validation.exe");
        runFixtureCompiler(
            tools.compiler,
            { ...process.env, ...tools.environment },
            [
                "/nologo",
                "/std:c++20",
                "/W4",
                "/WX",
                "/O1",
                "/GL",
                "/EHsc",
                `/Fo:${directory}/`,
                `/Fe:${executable}`,
                join(directory, "validation.cpp"),
                "/link",
                "/LTCG",
            ],
            resolve("."),
        );
        runFixtureExecutable(executable);
    },
);

const native = optionalNativeFixtureTools(false);
test(
    "large shader tables preserve source lifetimes, indices and defaults across batches",
    { skip: !native },
    () => {
        const base = reachedFixtureProgram(fixtureShaderProgram("alpha-card"));
        const shaderPrograms = Array.from({ length: 35 }, (_, i) => ({
            ...base,
            name: `variant${i}`,
            vertexSource: `// ${i}\n${base.vertexSource}`,
            fragmentSource:
                "// " + "x".repeat(12004) + "\n" + base.fragmentSource,
            drawReachable: false,
        }));
        const lowerer = new RendererLowerer(new LoweringContext());
        const renderer = lowerer.lowerRenderPlan({
            shaderPrograms,
            shaderDeclarationLists: true,
        });
        const withoutSources = lowerer.lowerRenderPlan({ shaderPrograms });
        assert.doesNotMatch(withoutSources.source, /shader_sources/);
        const directory = resolve(
            "artifacts",
            "render-plan-validation",
            "tables",
        );
        mkdirSync(directory, { recursive: true });
        const source = join(directory, "tables.cpp");
        const executable = join(directory, "tables.exe");
        writeFileSync(
            source,
            `
#include <bblite/render_plan_types.hpp>
#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <cassert>
namespace bbl::upstream {
${cppSection(renderer.header, "enum class ShaderSystemMatrix", "const ShaderVariantInfo& shader_variant_info(")}
${cppFunction(renderer.source, "const ShaderVariantInfo& shader_variant_info(")}
}
int main() {
    using namespace bbl::upstream;
    static_assert(shader_variant_count() == 35);
    const auto& last = shader_variant_info(34);
    for (std::uint32_t i = 0; i < shader_variant_count(); ++i) {
        const auto& info = shader_variant_info(i);
        assert(info.name == "variant" + std::to_string(i));
        assert(info.vertex_source == "// " + std::to_string(i) + "\\n" + ${JSON.stringify(base.vertexSource)});
        assert(info.fragment_source.data() == last.fragment_source.data());
        assert(info.fragment_source == "// " + std::string(12004, 'x') + "\\n" + ${JSON.stringify(base.fragmentSource)});
        assert(info.uniform_slots.at(2).defaults.at(0) == 0.5f);
        assert(!info.draw_reachable);
    }
    assert(&last == &shader_variant_info(34));
    try { shader_variant_info(35); }
    catch (const std::runtime_error& error) {
        return std::string_view(error.what()) == "Unknown shader variant id." ? 0 : 1;
    }
    return 1;
}
`,
        );
        runNativeFixtureCompiler(native!, [
            source,
            `/Fe:${executable}`,
            `/Fo:${join(directory, "tables.obj")}`,
        ]);
        runFixtureExecutable(executable);
    },
);

test("shader_variant_info initializes each variant and WGSL source lazily", () => {
    const lowerer = new RendererLowerer(new LoweringContext());
    const empty = lowerer.lowerRenderPlan();
    const emptyFn = cppFunction(
        empty.source,
        "const ShaderVariantInfo& shader_variant_info(",
    );
    assert.doesNotMatch(
        emptyFn,
        /ShaderTables|ShaderVariants|shader_sources|BBLITE_NOINLINE/,
    );
    assert.match(
        emptyFn,
        /throw std::runtime_error\("Unknown shader variant id\."\);/,
    );

    const base = reachedFixtureProgram(fixtureShaderProgram("alpha-card"));
    const shaderPrograms = Array.from({ length: 20 }, (_, i) => ({
        ...base,
        name: `variant${i}`,
        vertexSource: `// ${i}\n${base.vertexSource}`,
        fragmentSource: "// " + "x".repeat(12004) + "\n" + base.fragmentSource,
        drawReachable: false,
    }));
    const withSources = lowerer.lowerRenderPlan({
        shaderPrograms,
        shaderDeclarationLists: true,
    });
    const fn = cppFunction(
        withSources.source,
        "const ShaderVariantInfo& shader_variant_info(",
    );
    assert.doesNotMatch(
        fn,
        /struct ShaderTables|init_shader_variants_|init_shader_sources_/,
    );
    assert.match(fn, /struct ShaderSources \{/);
    assert.match(fn, /static constexpr std::string_view value = /);
    assert.match(
        fn,
        /BBLITE_NOINLINE static std::string_view get_\d+\(\) \{ static const std::string value = /,
    );
    assert.match(
        fn,
        /static constexpr std::array<std::string_view \(\*\)\(\), 21> shader_sources\{\{/,
    );
    assert.match(fn, /struct ShaderVariants \{/);
    assert.match(
        fn,
        /BBLITE_NOINLINE static const ShaderVariantInfo& get_19\(\)/,
    );
    assert.match(
        fn,
        /static constexpr std::array<const ShaderVariantInfo& \(\*\)\(\), 20> shader_variants\{\{/,
    );
    assert.match(fn, /return shader_variants\[variant\]\(\);/);
});
