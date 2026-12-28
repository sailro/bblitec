import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerSprite2DHandles } from "../src/lowering/sprite-handles.js";
import { SpriteLowerer } from "../src/lowering/sprite-lowerer.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
    sharedGpuSource,
} from "./native-fixture.js";

test("sprite backend uploads preserve dirty rows, clocks, bindings, scene insertion order and billboard membership", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const read = (name: string) =>
        readFileSync(`native/src/${name}.hpp`, "utf8").replaceAll("\r\n", "\n");
    const shared = sharedGpuSource(),
        sdl = read("pal_sdl_gpu_sprite"),
        dawn = read("pal_dawn_sprite");
    const sdlBillboard = read("pal_sdl_gpu_billboard"),
        dawnBillboard = read("pal_dawn_billboard"),
        dawnScene = readFileSync("native/src/pal_dawn.cpp", "utf8").replaceAll(
            "\r\n",
            "\n",
        );
    const directory = resolve("artifacts/sprite-backend-contracts");
    mkdirSync(directory, { recursive: true });
    const lowered = new SpriteLowerer(new LoweringContext()).lowerCore();
    const core = lowered.source;
    const handles = lowerSprite2DHandles(new LoweringContext(), {
        ySort: false,
    });
    // The pin's in-place layer sort and the comparator it calls, from the
    // generated header both backends and the capture read.
    writeFileSync(
        join(directory, "layer-sort.hpp"),
        `namespace bbl::upstream {\n${cppFunction(lowered.header, "inline double compare_sprite_layers(")}\n}\n` +
            `namespace bbl {\n${cppFunction(lowered.header, "inline void sort_sprite_renderer_layers(")}\n}\n`,
    );
    writeFileSync(
        join(directory, "mutations.hpp"),
        [
            handles.declarations,
            `namespace sprite_2d_detail {\n${cppFunction(handles.definitions, "inline void mark_dirty(")}\n}`,
            cppFunction(
                handles.definitions,
                "inline void mark_sprite2_d_dirty(",
            ),
            ...[
                "void mark_sprite_2d_dirty(",
                "static void assert_sprite_renderer_layer(",
                "SpriteRendererHandle create_sprite_renderer(",
                "void add_sprite_renderer_layer(",
            ].map((signature) => cppFunction(core, signature)),
        ].join("\n"),
    );
    const records = [
        cppRecord(shared, "struct SpriteDirtyRange {"),
        cppRecord(shared, "struct SpriteLayerPipelinePlan {"),
        cppRecord(shared, "struct BillboardDrawPlan {"),
        cppRecord(shared, "struct BillboardPassSource {"),
        cppRecord(sdl, "struct SpriteLayerResources {"),
        "using SpriteLayerGpu = FixtureRecord<SpriteLayerResources>;",
        cppRecord(dawn, "struct DawnSpriteLayerResources {"),
        "using DawnSpriteLayer = FixtureRecord<DawnSpriteLayerResources>;",
        cppRecord(sdlBillboard, "struct BillboardPipelineKey {"),
        cppRecord(sdlBillboard, "struct BillboardPipelineEntry {"),
        cppRecord(sdlBillboard, "struct BillboardResources {"),
        "using BillboardPass = BillboardResources;",
        cppRecord(dawnBillboard, "struct DawnBillboardScene {"),
        cppRecord(dawnBillboard, "struct DawnBillboardResources {"),
        "using DawnBillboardPass = DawnBillboardResources;",

        cppRecord(sdl, "struct SpriteAtlasGpuResources {"),
        "using SpriteAtlasGpu = FixtureRecord<SpriteAtlasGpuResources>;",
        cppRecord(dawn, "struct DawnSpriteAtlasBindingResources {"),
        "using DawnSpriteAtlasBinding = FixtureRecord<DawnSpriteAtlasBindingResources>;",
        cppRecord(sdl, "struct SceneSpritePassResources {"),
        "using SceneSpritePass = FixtureRecord<SceneSpritePassResources>;",
        cppRecord(dawn, "struct DawnSceneSpritePassResources {"),
        "using DawnSceneSpritePass = FixtureRecord<DawnSceneSpritePassResources>;",
    ].join("\n");
    const functions = [
        readFileSync("test/fixtures/gpu-writer-recorder.hpp", "utf8"),
        cppFunction(
            read("pal_gpu_pipeline"),
            "inline bool alpha_to_coverage_enabled(",
        ),
        ...[
            "SpriteDirtyRange resolve_sprite_dirty_range(",
            "SpriteInstanceUpload resolve_sprite_instance_upload(",
            "bool sprite_blend_equal(",
            "SpriteLayerPipelinePlan sprite_layer_pipeline_plan(",
            "template <class Pass, class Create, class Append> void follow_scene_sprite_layers(",
            "bool sprite_scene_pipeline_compatible(",
            "Vec3d frame_floating_origin_offset(",
            "inline CameraRecord* scene_camera(",
            "BillboardDrawPlan billboard_draw_plan(",
            "BillboardPassSource billboard_pass_source(",
            "std::string sprite_program_stem(",
        ].map((signature) => cppFunction(shared, signature)),
        cppRecord(dawn, "struct DawnSpriteProgram {"),
        cppFunction(
            read("pal_sdl_gpu_shared"),
            "inline std::vector<SDL_GPUTextureSamplerBinding>\nselect_sprite_fragment_textures(",
        ),
        ...[
            "inline PinnedStageSlots read_sprite_layer_slots(",
            "inline SpriteLayerGpu build_sprite_layer_gpu(",
            "inline void release_sprite_layer_resources([[maybe_unused]]",
            "inline void rebuild_sprite_layer_pipeline(",
            "inline void upload_sprite_layer_gpu(",
            "inline void record_sprite_layer_gpu(",
            "inline void append_scene_sprite_layers(",
            "inline SceneSpritePass create_scene_sprite_pass(",
            "inline void sync_scene_sprite_pass(",
            "inline void upload_scene_sprite_pass(",
            "inline void record_scene_sprite_pass(",
        ].map((signature) => cppFunction(sdl, signature)),
        ...[
            "inline DawnSpriteLayer build_dawn_sprite_layer(",
            "inline void release_dawn_sprite_layer_resources([[maybe_unused]]",
            "inline void upload_dawn_sprite_layer(",
            "inline void record_dawn_sprite_layer(",
            "inline void append_dawn_scene_sprite_layers(",
            "inline DawnSceneSpritePass create_dawn_scene_sprite_pass(",
            "inline void sync_dawn_scene_sprite_pass(",
            "inline void sync_dawn_scene_sprite_pass_pipelines(",
            "inline void record_dawn_scene_sprite_pass(",
            "inline void release_dawn_scene_sprite_pass_resources([[maybe_unused]]",
        ].map((signature) => cppFunction(dawn, signature)),
        ...[
            "inline SDL_GPUBuffer* create_billboard_instances(",
            "inline void sync_billboard_passes(",
            "inline void upload_billboard_pass(",
            "inline void record_billboard_pass(",
        ].map((signature) => cppFunction(sdlBillboard, signature)),
        ...[
            "inline WGPUBuffer create_dawn_billboard_instances(",
            "inline void upload_dawn_billboard_pass(",
            "inline void record_dawn_billboard_pass(",
        ].map((signature) => cppFunction(dawnBillboard, signature)),
        // The Dawn scene's one build path, run by setup and by frames.
        cppFunction(
            dawnScene,
            "static Iteration<bool> sync_dawn_billboard_passes(",
        ),
    ].join("\n");
    writeFileSync(join(directory, "records.hpp"), records);
    writeFileSync(join(directory, "functions.hpp"), functions);
    const executable = join(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        "/I",
        "native/src",
        "/I",
        directory,
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        "test/fixtures/sprite-backend-contracts-check.cpp",
    ]);
    execFileSync(executable, { stdio: "pipe" });
});
