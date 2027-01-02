import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
    sceneBackendSource,
    sharedGpuSource,
} from "./native-fixture.js";
import { lowerShaderSystemBlockFinish } from "../src/lowering/shader-system-cache.js";

test("geometry stays local: shader draws share one world record and a mesh uploads its geometry's own lanes", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("A native fixture compiler is required.");
        return;
    }
    const output = resolve("artifacts/local-geometry-contracts");
    mkdirSync(output, { recursive: true });
    const context = new LoweringContext(),
        plan = new RendererLowerer(context).lowerRenderPlan({
            gpuInstancing: true,
        }),
        renderer = plan.source;
    const scene = new SceneLowerer(context).lowerCore().source;
    const shared = sharedGpuSource();
    writeFileSync(join(output, "matrix.hpp"), pinnedMatrixHeader(context));
    writeFileSync(
        join(output, "world.hpp"),
        pinnedWorldTransformHeader(context),
    );
    writeFileSync(
        join(output, "geometry.hpp"),
        `namespace bbl {
        ${cppRecord(shared, "struct ShaderPacketSystemState")}
        }
        namespace bbl::upstream {
        #ifndef BBLITE_TEST_PUBLIC_CAMERA_CACHES
        #define BBLITE_TEST_PUBLIC_CAMERA_CACHES 0
        #endif
        inline constexpr bool public_camera_matrix_caches = BBLITE_TEST_PUBLIC_CAMERA_CACHES != 0;
        ${cppRecord(plan.header, "enum class ShaderSystemMatrix")}
        ${cppRecord(plan.header, "struct ShaderSystemUniform")}
        ${cppRecord(plan.header, "struct ShaderVariantStageBlock")}
        ${lowerShaderSystemBlockFinish(context)}
        ${[
            "std::array<float, 16> mesh_local_matrix(",
            "std::array<float, 16> transform_node_world(",
            "std::optional<std::array<float, 16>> mesh_root_world(",
            "std::array<float, 16> mesh_world_matrix(",
        ]
            .map((signature) => cppFunction(renderer, signature))
            .join("\n")}
    }
    namespace bbl {
        ${[
            "mark_mesh_dirty",
            "node_trs_written",
            "set_mesh_rotation_quaternion",
        ]
            .map((name) => cppFunction(scene, `void ${name}(`))
            .join("\n")}
    }
    namespace bbl::pal {
        ${cppRecord(shared, "struct GpuVertex {")}
        ${[
            "std::array<float, 16> mesh_block_world(",
            "inline std::size_t mesh_gpu_vertex_count(",
            "void pack_mesh_gpu_vertex_range(",
            "void pack_mesh_gpu_vertices(",
            "std::vector<GpuVertex> mesh_gpu_vertices(",
            "inline std::optional<std::array<float, 16>> shader_world_view(",
        ]
            .map((signature) => cppFunction(shared, signature))
            .join("\n")}
        ${cppRecord(shared, "struct ShaderPassMatrices {")}
        ${cppRecord(shared, "struct ShaderDrawMatrices {")}
        ${cppFunction(shared, "ShaderPassMatrices shader_packet_published_matrices(")}
        ${cppFunction(shared, "bool block_is_shared_scene_matrix(")}
        ${[
            "inline const std::vector<float>& synced_shader_uniform_values(",
            "constexpr std::uint32_t shader_system_uniform_float_count(",
            "void shader_stage_block_gather_custom(",
            "void shader_stage_block_write_system(",
            "void shader_stage_block_floats(",
        ]
            .map((signature) => cppFunction(shared, signature))
            .join("\n")}
        ${shared.slice(shared.indexOf("struct SharedGeometryIdentity {"), shared.lastIndexOf("/**", shared.indexOf("inline void release_shared_user(")))}
        ${cppFunction(shared, "SharedGeometryIdentity shared_geometry_identity(")}
    }`,
    );
    // A consumer's publishing site: the shared record, a named local or an
    // optional the SDL_GPU no-discard guard and draw encoder fill on demand,
    // then the pass published through its `apply`.
    const publishingSite =
        /(?:const ShaderDrawMatrices \w+\(|\b(\w+)\.emplace\()[^;]*;\s*(?:const ShaderPassMatrices )?(\w+) =\s*shader_packet_published_matrices\([^;]*;/g;
    const consumers: string[] = [];
    for (const [source, sites] of [
        [sceneBackendSource("sdl"), 2],
        [sceneBackendSource("dawn"), 1],
        [readFileSync("native/src/pal_render_capture.hpp", "utf8"), 1],
    ] as const) {
        const matches = [...source.matchAll(publishingSite)];
        // Every pass a consumer publishes is one of these sites.
        assert.equal(matches.length, sites);
        assert.equal(
            source.match(/shader_packet_published_matrices\(/g)?.length,
            sites,
        );
        for (const match of matches) {
            const [site, optionalRecord, published] = match;
            assert.ok(published);
            // An on-demand site assigns locals its function declares.
            const publishedType = new RegExp(
                `(std::optional<ShaderPassMatrices>|ShaderPassMatrices)&? ${published}\\b`,
            ).exec(source)?.[1];
            assert.ok(publishedType);
            const locals =
                optionalRecord === undefined
                    ? ""
                    : `std::optional<ShaderDrawMatrices> ${optionalRecord}; ${publishedType} ${published}{};`;
            // Each consumer names the scene it draws under differently.
            consumers.push(`std::vector<float> pack_${consumers.length}(const Engine& engine, const ShaderPassMatrices& pass_matrices,
                const upstream::ShaderVariantStageBlock& block, const MaterialRecord& material) {
                struct Item { MeshHandle mesh{0}; ShaderPacketSystemOwner shader_packet; };
                [[maybe_unused]] const Item item{}, draw_item{};
                [[maybe_unused]] const struct { Item item; } draw{};
                [[maybe_unused]] const auto& draw_pass_matrices = pass_matrices;
                [[maybe_unused]] const auto& frame_pass_matrices = pass_matrices;
                [[maybe_unused]] const auto& active_shader_pass = pass_matrices;
                const Scene scene{};
                [[maybe_unused]] const Scene& draw_context = scene;
                [[maybe_unused]] const Scene* pass_scene = &scene;
                ${locals}
                ${site}
                std::vector<float> values; shader_stage_block_floats(block, published_pass(${published}), material, values); return values;
            }`);
        }
    }
    writeFileSync(
        join(output, "shader-consumers.hpp"),
        `inline const ShaderPassMatrices& published_pass(const ShaderPassMatrices& pass) { return pass; }
        inline const ShaderPassMatrices& published_pass(const std::optional<ShaderPassMatrices>& pass) { return pass.value(); }
        ` +
            consumers.join("\n") +
            `\nconst std::array packers{${consumers.map((_, index) => `pack_${index}`).join(",")}};`,
    );
    // The per-frame row sync that makes no vertex write for a transform is
    // the shared one both backends instantiate; scene-topology-sync links
    // and runs it.
    const executable = join(output, "check.exe");
    for (const publicCaches of [0, 1]) {
        const bin =
            publicCaches === 0
                ? executable
                : join(output, "check-public-caches.exe");
        runNativeFixtureCompiler(tools, [
            "/DBBLITE_HAS_PBR_RENDERER=1",
            `/DBBLITE_TEST_PUBLIC_CAMERA_CACHES=${publicCaches}`,
            "/O2",
            `/Fo:${output}/`,
            `/Fe:${bin}`,
            "/I",
            output,
            "test/fixtures/local-geometry-contracts-check.cpp",
        ]);
        assert.equal(execFileSync(bin, { encoding: "utf8" }), "");
    }
});
