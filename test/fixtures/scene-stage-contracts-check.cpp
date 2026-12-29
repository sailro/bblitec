#define BBLITE_PINNED_BACKGROUNDS 1
#define BBLITE_GPU_MORPH_STORAGE 0
#define BBLITE_HAS_TAA 0
#define BBLITE_GPU_INSTANCING 0
#include <bblite/runtime.hpp>
#include "pal_sdl_gpu_commands.hpp"
#include "pal_dawn_resources.hpp"
#include "pal_pass_target.hpp"
namespace bbl::pal {
#include "sdl-page-viewport.hpp"
}
#include <cassert>
#include <functional>
#include <optional>
#include <tuple>

struct SDL_GPUTexture {
    int id;
};
struct SDL_GPURenderPass {};
struct WGPUTextureImpl {};
struct WGPUTextureViewImpl {
    int id;
};
struct WGPURenderPassEncoderImpl {};
struct Attachment {
    int id;
    bool clear;
    double red;
};
std::vector<Attachment> attachments;
std::vector<std::string> draws;
SDL_GPURenderPass sdl_pass;
WGPURenderPassEncoderImpl dawn_pass;
extern "C" SDL_GPURenderPass* SDLCALL
SDL_BeginGPURenderPass(SDL_GPUCommandBuffer*, const SDL_GPUColorTargetInfo* colors, Uint32 count,
                       const SDL_GPUDepthStencilTargetInfo* depth) {
    assert(count == 1 && !depth && colors->store_op == SDL_GPU_STOREOP_STORE);
    attachments.push_back(
        {colors->texture->id, colors->load_op == SDL_GPU_LOADOP_CLEAR, colors->clear_color.r});
    return &sdl_pass;
}
extern "C" void SDLCALL SDL_EndGPURenderPass(SDL_GPURenderPass* pass) {
    assert(pass == &sdl_pass);
    draws.push_back("end");
}
extern "C" WGPURenderPassEncoder
wgpuCommandEncoderBeginRenderPass(WGPUCommandEncoder, const WGPURenderPassDescriptor* descriptor) {
    assert(descriptor->colorAttachmentCount == 1 && !descriptor->depthStencilAttachment);
    const auto& color = descriptor->colorAttachments[0];
    assert(color.storeOp == WGPUStoreOp_Store);
    attachments.push_back({color.view->id, color.loadOp == WGPULoadOp_Clear, color.clearValue.r});
    return &dawn_pass;
}
extern "C" void wgpuRenderPassEncoderEnd(WGPURenderPassEncoder pass) {
    assert(pass == &dawn_pass);
    draws.push_back("end");
}
extern "C" void wgpuRenderPassEncoderRelease(WGPURenderPassEncoder pass) {
    assert(pass == &dawn_pass);
}
extern "C" void wgpuRenderPassEncoderSetPipeline(WGPURenderPassEncoder, WGPURenderPipeline) {}
extern "C" void wgpuRenderPassEncoderSetViewport(WGPURenderPassEncoder, float, float, float, float,
                                                 float, float) {}
extern "C" void wgpuRenderPassEncoderSetScissorRect(WGPURenderPassEncoder, uint32_t, uint32_t,
                                                    uint32_t, uint32_t) {}
extern "C" void SDLCALL SDL_SetGPUViewport(SDL_GPURenderPass*, const SDL_GPUViewport*) {}
extern "C" void SDLCALL SDL_SetGPUScissor(SDL_GPURenderPass*, const SDL_Rect*) {}
extern "C" void wgpuRenderPassEncoderSetBindGroup(WGPURenderPassEncoder, uint32_t, WGPUBindGroup,
                                                  size_t, const uint32_t*) {}
extern "C" void wgpuRenderPassEncoderSetVertexBuffer(WGPURenderPassEncoder, uint32_t, WGPUBuffer,
                                                     uint64_t, uint64_t) {}
extern "C" void wgpuRenderPassEncoderSetIndexBuffer(WGPURenderPassEncoder, WGPUBuffer,
                                                    WGPUIndexFormat, uint64_t, uint64_t) {}
extern "C" void wgpuRenderPassEncoderDrawIndexed(WGPURenderPassEncoder, uint32_t count,
                                                 uint32_t instances, uint32_t, int32_t, uint32_t) {
    assert(count == 6 && instances == 1);
    draws.push_back("ground");
}

namespace bbl::upstream {
enum class RenderStage { skybox, opaque, transparent, ground };
// A list's one command: its bucket, and the material a pass break is asked about.
struct RenderDrawCommand {
    int bucket = 0;
    struct {
        MaterialHandle material{};
    } item{};
    operator int() const { return bucket; }
};
struct StageDrawList {
    std::array<RenderDrawCommand, 1> commands{};
    operator int() const { return commands[0]; }
};
struct RenderDrawLists {
    StageDrawList opaque, transparent;
};
struct SceneUniforms {};
inline constexpr RenderDrawLists scene_lists{StageDrawList{{{{1}}}}, StageDrawList{{{{2}}}}};
enum class PinnedBackgroundArmKind { ground, hdr_skybox };
// Image processing belongs to the generated shader contract, outside this attachment test.
double inverse_image_processed_channel(double value, double, double, bool) { return value; }
std::array<float, 16> camera_world_matrix(int) { return {}; }
std::array<float, 16> build_view_matrix(std::array<float, 16> value) { return value; }
std::array<float, 16> build_camera_view_matrix(int) { return {}; }
} // namespace bbl::upstream
namespace bbl::pal {
enum class SkyboxLayer { solid, environment, image };
constexpr std::array skybox_stage_order{SkyboxLayer::solid, SkyboxLayer::environment,
                                        SkyboxLayer::image};
using BackgroundKind = std::optional<upstream::PinnedBackgroundArmKind>;
// One environment skybox and, when asked for, a ground: the arms whose
// place in the stage sequence the extracted passes decide.
struct BackgroundDraws {
    BackgroundKind ground = upstream::PinnedBackgroundArmKind::ground;
    BackgroundKind skybox(SkyboxLayer layer) const {
        return layer == SkyboxLayer::environment
                   ? BackgroundKind{upstream::PinnedBackgroundArmKind::hdr_skybox}
                   : std::nullopt;
    }
};
// The scene's own pass configures no clear colour; its resolution is
// pal_pass_camera.hpp's, which scene-topology-sync runs.
Color4 scene_pass_clear_color(const Scene& scene) { return scene.clear_color; }
void record_background(BackgroundKind kind) {
    if (kind)
        draws.push_back(*kind == upstream::PinnedBackgroundArmKind::ground ? "ground" : "skybox");
}
struct DawnBackgroundArm {
    WGPURenderPipeline pipeline = nullptr;
    upstream::PinnedBackgroundArmKind kind;
};
void draw_dawn_background_arm(WGPURenderPassEncoder, const DawnBackgroundArm& arm, WGPUBindGroup) {
    record_background(arm.kind);
}
using SdlPassTarget = PassTarget<SDL_GPUTextureFormat, SDL_GPUSampleCount>;
using DawnPassTarget = PassTarget<WGPUTextureFormat, std::uint32_t>;
void record_scene_sprite_pass(SDL_GPUCommandBuffer*, SDL_GPURenderPass*, Engine&, int,
                              const SdlPassTarget&, Sprite2DDepthMode mode) {
    draws.push_back(mode == Sprite2DDepthMode::test_write ? "sprite-opaque" : "sprite-transparent");
}
void record_dawn_scene_sprite_pass(WGPURenderPassEncoder, Engine&, int, const DawnPassTarget&,
                                   Sprite2DDepthMode mode) {
    draws.push_back(mode == Sprite2DDepthMode::test_write ? "sprite-opaque" : "sprite-transparent");
}
void record_sprite_pass(SDL_GPUCommandBuffer*, SDL_GPURenderPass*, Engine&, int pass, unsigned,
                        unsigned) {
    draws.push_back(std::to_string(pass));
}
void record_dawn_sprite_pass(WGPURenderPassEncoder, Engine&, int pass) {
    draws.push_back(std::to_string(pass));
}
struct BorrowedDrawList {
    std::array<upstream::RenderDrawCommand, 1> commands{};
    operator int() const { return commands[0]; }
};
// The transparent bucket's merge (pal_transparent_order.hpp) orders the
// stage's one transparent list before its blended billboard system.
enum class TransparentDrawKind { mesh, billboard, external };
struct TransparentDraw {
    std::size_t index;
    TransparentDrawKind kind;
};
struct FixtureBillboardPass {
    BillboardSystemHandle system{};
};
// The transparent bucket's dispatch by family (pal_transparent_order.hpp).
template <class Order, class List, class DrawMeshes, class DrawBillboard, class DrawExternal>
void draw_transparent_bucket(Order& order, const List& meshes, DrawMeshes&& draw_meshes,
                             DrawBillboard&& draw_billboard, DrawExternal&& draw_external) {
    for (const auto& item : order.sorted()) {
        if (item.kind == TransparentDrawKind::mesh)
            draw_meshes(BorrowedDrawList{{meshes.commands[item.index]}});
        else if (item.kind == TransparentDrawKind::billboard)
            draw_billboard(item.index);
        else
            draw_external(item.index);
    }
}
template <class View> struct TransparentOrder {
    std::vector<TransparentDraw> draws;
    TransparentOrder(const auto&, const View&) {}
    void add_meshes(const upstream::StageDrawList& list, const auto&) {
        if (list)
            draws.push_back({0, TransparentDrawKind::mesh});
    }
    void add_billboards(const Engine& engine, const std::vector<FixtureBillboardPass>& passes) {
        for (std::size_t index = 0; index < passes.size(); ++index)
            if (engine.billboard_systems[passes[index].system.value].depth_mode !=
                BillboardDepthMode::cutout)
                draws.push_back({index, TransparentDrawKind::billboard});
    }
    const std::vector<TransparentDraw>& sorted() const { return draws; }
};
void record_billboard(const Engine& engine, const FixtureBillboardPass& pass) {
    draws.push_back(engine.billboard_systems[pass.system.value].depth_mode ==
                            BillboardDepthMode::cutout
                        ? "billboard-cutout"
                        : "billboard-transparent");
}
void record_billboard_pass(SDL_GPUCommandBuffer*, SDL_GPURenderPass*, const Engine& engine,
                           const FixtureBillboardPass& pass, const SdlPassTarget&,
                           const upstream::SceneUniforms&) {
    record_billboard(engine, pass);
}
void record_dawn_billboard_pass(WGPURenderPassEncoder, const Engine& engine,
                                const FixtureBillboardPass& pass, const DawnPassTarget&,
                                std::uint32_t) {
    record_billboard(engine, pass);
}
// A scene's records of one family (pal_scene_renderables.hpp), already following it.
template <class Records> struct FixtureSceneRecords {
    struct Entry {
        Records records;
    } entry;
    const Entry& scene(const Scene&) const { return entry; }
};
struct SceneSprites {
    int pass = 0;
    bool has_pass = true;
};
struct FixtureRenderables {
    FixtureSceneRecords<std::vector<FixtureBillboardPass>> billboards{{{{{0}}, {{1}}}}};
    FixtureSceneRecords<SceneSprites> scene_sprites;
};
using BillboardPass = FixtureBillboardPass;
using DawnBillboardPass = FixtureBillboardPass;
using SceneSpritePass = int;
using DawnSceneSpritePass = int;
inline constexpr std::uint32_t billboard_scene_pass = invalid_handle;
/** A blended system, a cutout one and a sprite layer, in one scene. */
void add_renderables(Engine& engine, Scene& scene, bool sprites) {
    engine.billboard_systems.resize(2);
    engine.billboard_systems[1].depth_mode = BillboardDepthMode::cutout;
    scene.state->billboard_renderables = {{0}, {1}};
    if (sprites)
        scene.depth_hosted_sprite_layers = {{0}};
}
// A task's colour-pass plan (pal_gpu_targets.hpp): these passes never split.
struct FixturePassBreaks {
    static bool enabled() { return false; }
    static bool before(const MaterialRecord*) {
        assert(false);
        return false;
    }
};
// The pass's bind cache (pal_sdl_gpu_shared.hpp), which a stage resets and none here reads.
struct FixturePassUniforms {
    static void reset() {}
    static void reset_after_external_draw() {}
};
template <class List, class Draw, class Split>
void draw_split_list(const auto&, FixturePassBreaks&, const List& list, Draw&& draw, Split&&) {
    draw(list);
}
// Both drivers' state, as the stages and the renderables' draws read it.
struct GpuState : FixtureRenderables {
    SDL_GPUSampleCount sample_count = SDL_GPU_SAMPLECOUNT_1;
    SDL_GPUTextureFormat depth_format = SDL_GPU_TEXTUREFORMAT_D32_FLOAT;
    SDL_GPUTextureFormat frame_color_format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
    SDL_GPUTexture* msaa_color = nullptr;
    SDL_GPUTexture* color = nullptr;
    int shader_pipelines = 0, shader_a2c_pipelines = 0;
    BackgroundDraws background_draws;
    FixturePassUniforms pass_uniforms;
};
struct DawnState : FixtureRenderables {
    std::uint32_t sample_count = 4;
    WGPUTextureFormat frame_color_format = WGPUTextureFormat_RGBA8Unorm;
    std::vector<int> sprite_passes{10, 20, 30};
    std::vector<WGPUTextureView> sprite_render_texture_views;
    BackgroundDraws background_draws;
    static DawnBackgroundArm background_arm(upstream::PinnedBackgroundArmKind kind) {
        return {nullptr, kind};
    }
};
#include "renderables.hpp"
struct FixturePassBlocks {
    static int scene(const Scene&) { return 0; }
    static int pass(const Scene&, std::optional<TaskHandle>) { return 0; }
};
struct Stages {
    Engine engine;
    Scene scene;
    unsigned width = 640, height = 480;
    struct Plan {
        std::vector<upstream::RenderStage> stages{
            upstream::RenderStage::skybox, upstream::RenderStage::opaque,
            upstream::RenderStage::transparent, upstream::RenderStage::ground};
        upstream::RenderDrawLists draw_lists = upstream::scene_lists;
    } render_plan;
    static void draw_render_list(int list) {
        draws.push_back(list == 1 ? "opaque" : "transparent");
    }
    // The opaque bucket's depth-sorted draw, whose order within the list is outside the stages.
    static void draw_render_opaque_list(int list) { draw_render_list(list); }
    static void draw_background(BackgroundKind kind) { record_background(kind); }
};
struct SdlStages : Stages {
    SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
    SDL_GPUCommandBuffer* command = nullptr;
    SDL_GPURenderPass* pass = nullptr;
    GpuState state;
    FixturePassBlocks pass_blocks;
    int* camera = nullptr;
    int matrix = 0, frame_view = 0;
    bool scene_matrix_bound = false;
    // Whether the pass drew so far, as a library pausing it reads.
    bool pass_drawn = false;
    static upstream::SceneUniforms write_billboard_scene_block(int, const Scene&, const Engine&,
                                                               const int*, int, int) {
        return {};
    }
    SDL_GPUTexture* swapchain = nullptr;
    SDL_GPUTexture* visible_color = nullptr;
    // Whether the frame's swapchain image is opaque, which a translucent sprite clear ends.
    bool swapchain_opaque = true;
    bool capture_frame = false, transmission_enabled = false, linear_scene_enabled = false;
    std::vector<int> sprite_passes{10, 20, 30};
    std::vector<SDL_GPUTexture*> sprite_render_textures;
    // The scene's external renderables, which this build lowers none of.
    static void draw_external(std::size_t) {}
#include "SdlStages.hpp"
#include "color-target.hpp"
};
struct DawnStages : Stages {
    WGPURenderPassEncoder pass = nullptr;
    WGPUCommandEncoder encoder = nullptr;
    DawnState state;
    int* camera = nullptr;
    WGPURenderPipeline bound_pipeline = nullptr;
    // Whether the pass drew so far, as a library pausing it reads.
    bool pass_drawn = false;
    struct Frame {
        struct {
            int view = 0;
        } frame_camera;
    };
    static Frame current_frame() { return {}; }
    WGPUTextureView surface_view = nullptr;
    WGPUSurfaceTexture surface_texture = WGPU_SURFACE_TEXTURE_INIT;
    WGPUTexture capture_source = nullptr;
    static void draw_external(std::size_t) {}
#include "DawnStages.hpp"
};
struct Graph {
    Engine engine;
    Scene graph_scene;
    FrameTaskRecord task;
    Graph() {
        task.kind = FrameTaskKind::render;
        task.render.scene_stages = true;
        add_renderables(engine, graph_scene, true);
    }
    int draw_matrix = 0, task_matrix = 0, task_view = 0, task_camera_record = 0, task_aspect = 0;
    int* task_camera = &task_camera_record;
    struct Matrices {
        int* view;
    } draw_pass_matrices{&task_view}, task_pass_matrices{&task_view};
    static void draw_list(int list) {
        if (list)
            draws.push_back(list == 1 ? "opaque" : "transparent");
    }
    // The opaque bucket's depth-sorted draw, whose order within the list is outside the stages.
    static void draw_opaque_list(int list) { draw_list(list); }
};
struct SdlGraph : Graph {
    SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
    struct ShaderTaskTarget {
        SDL_GPUTextureFormat color, depth;
        SDL_GPUSampleCount samples;
        std::optional<DepthCompare> depth_compare;
    };
    SDL_GPURenderPass* task_pass = nullptr;
    int graph_meshes = 0;
    SDL_GPUCommandBuffer* command = nullptr;
    bool scene_matrix_bound = false;
    GpuState state;
    struct {
        SDL_GPUTextureFormat color_format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
        SDL_GPUTextureFormat depth_format = SDL_GPU_TEXTUREFORMAT_D32_FLOAT;
    } target;
    struct {
        SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;
        std::optional<DepthCompare> depth_compare;
    } target_record;
    bool task_depth_pointer = false;
    static SDL_GPUSampleCount target_sample_count(const auto&, const auto& record) {
        return record.samples;
    }
    std::vector<upstream::RenderDrawLists> task_draw_lists{upstream::scene_lists};
    TaskHandle handle{0};
    static void draw_task_background(SDL_GPURenderPass*, TaskHandle, int, const int*,
                                     BackgroundKind kind) {
        record_background(kind);
    }
    // The pass's retained scene block a billboard program binds, written
    // from the pass's scene, camera and matrices; the stages only order the
    // draw.
    FixturePassBlocks pass_blocks;
    const Scene& draw_context = graph_scene;
    int draw_camera = 0, draw_meshes = 0;
    std::optional<TaskHandle> pass_task;
    static upstream::SceneUniforms write_billboard_scene_block(int, const Scene&, const Engine&,
                                                               int, int, int) {
        return {};
    }
    // A split pass's own draws, which a plan that never splits makes none of.
    static bool sdl_command_draws_now(const upstream::RenderDrawCommand&, const auto&, int) {
        return true;
    }
    static void draw_one(const upstream::RenderDrawCommand&, std::nullptr_t) { assert(false); }
    // No pass here splits, so none synchronizes its transparent bindings ahead of its draws.
    bool transparent_bindings_synced = false;
    FixturePassBreaks pass_breaks;
    std::function<SDL_GPURenderPass*()> resume_pass = [] { return nullptr; };
    // The task's external renderables, which this build lowers none of.
    const void* task_externals = nullptr;
    template <class... Args> void draw_scene(Args... args) {
        const auto parameters = std::tuple{args...};
        constexpr std::size_t last = sizeof...(Args) - 1;
        const auto profile = std::get<last - 5>(parameters);
        assert(profile.color == target.color_format);
        assert(profile.depth ==
               (task_depth_pointer ? state.depth_format : SDL_GPU_TEXTUREFORMAT_INVALID));
        assert(profile.samples == target_record.samples);
        assert(!std::get<last>(parameters));
        graph_mesh_stages(std::get<upstream::RenderDrawLists>(parameters),
                          std::get<last - 6>(parameters), std::get<last - 4>(parameters),
                          std::get<last - 3>(parameters), std::get<last - 2>(parameters));
    }
#include "SdlGraphStages.hpp"
    // The targets the pass draws through, which `encode` reads off the
    // task's attachments before the stages it runs.
    ShaderTaskTarget shader_target{};
    SdlPassTarget pass_target{};
    void graph() {
        shader_target = ShaderTaskTarget{
            target.color_format,
            task_depth_pointer ? (task.render.depth.source == RenderTextureSource::geometry_depth
                                      ? state.depth_format
                                      : target.depth_format)
                               : SDL_GPU_TEXTUREFORMAT_INVALID,
            target_sample_count(state, target_record), target_record.depth_compare};
        pass_target = {shader_target.color, shader_target.depth, shader_target.samples};
        graph_stages();
    }
};
struct DawnGraph : Graph {
    struct DawnTaskTarget {
        WGPUTextureFormat color, depth;
        std::optional<DepthCompare> depth_compare;
    };
    struct {
        WGPUTextureFormat color_format = WGPUTextureFormat_RGBA8Unorm,
                          depth_format = WGPUTextureFormat_Depth24PlusStencil8;
        unsigned width = 640, height = 480;
    } target;
    struct {
        std::optional<DepthCompare> depth_compare;
    } target_record;
    WGPUTextureFormat pass_depth_format = WGPUTextureFormat_Depth24PlusStencil8;
    DawnPassTarget pass_target{target.color_format, pass_depth_format, 4u};
    WGPUTextureView borrowed_depth_view = nullptr;
    struct {
        bool depth = true;
    } pass_depth;
    DawnRenderPass task_pass;
    unsigned samples = 4;
    // What the split hook resumes, which these passes never call.
    FixturePassBreaks pass_breaks;
    WGPUCommandEncoder encoder = nullptr;
    WGPURenderPassColorAttachment color_attachment{};
    WGPURenderPassDepthStencilAttachment depth_attachment{};
    WGPURenderPassDescriptor pass_descriptor{};
    static void set_task_camera_viewport(WGPURenderPassEncoder, const int*, unsigned, unsigned) {}
    WGPURenderPipeline bound_pipeline = nullptr;
    int* pass_camera = nullptr;
    const void* task_externals = nullptr;
    TaskHandle handle{0};
    struct {
        upstream::RenderDrawLists draw_lists = upstream::scene_lists;
        WGPUBindGroup pinned_frame_group = nullptr;
        int view_projection = 0;
    } render_task;
    DawnState state;
    static void draw_list_into(WGPURenderPassEncoder, int list, unsigned, WGPURenderPipeline&, bool,
                               WGPUBindGroup, bool, std::uint32_t, int, DawnTaskTarget formats) {
        assert(formats.color == WGPUTextureFormat_RGBA8Unorm &&
               formats.depth == WGPUTextureFormat_Depth24PlusStencil8);
        draw_list(list);
    }
    template <class Function, class... Args> static void count_gpu_draw(Function fn, Args... args) {
        fn(args...);
    }
#include "DawnGraphStages.hpp"
};
} // namespace bbl::pal

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    SDL_GPUTexture msaa{1}, resolved{2}, swapchain{3}, offscreen{4};
    SdlStages sdl;
    sdl.state.msaa_color = &msaa;
    sdl.state.color = &resolved;
    sdl.swapchain = &swapchain;
    for (bool sampled : {false, true})
        for (bool transmission : {false, true})
            for (bool captured : {false, true}) {
                sdl.state.sample_count = sampled ? SDL_GPU_SAMPLECOUNT_4 : SDL_GPU_SAMPLECOUNT_1;
                sdl.transmission_enabled = transmission;
                sdl.linear_scene_enabled = transmission;
                sdl.capture_frame = captured;
                const auto target = sdl.color_target();
                assert(target.load_op == SDL_GPU_LOADOP_CLEAR);
                assert(target.texture == (sampled                    ? &msaa
                                          : transmission || captured ? &resolved
                                                                     : &swapchain));
                // Transmission reads the multisampled attachment itself.
                const bool resolves = sampled && !transmission;
                assert(target.resolve_texture ==
                       (resolves ? captured ? &resolved : &swapchain : nullptr));
                // Explicit overlays use frame-graph targets, not this direct scene attachment.
                assert(target.store_op ==
                       (resolves ? SDL_GPU_STOREOP_RESOLVE : SDL_GPU_STOREOP_STORE));
            }
    DawnStages dawn;
    for (bool sprites : {false, true}) {
        add_renderables(sdl.engine, sdl.scene, sprites);
        add_renderables(dawn.engine, dawn.scene, sprites);
        sdl.state.scene_sprites.entry.records.has_pass = sprites;
        dawn.state.scene_sprites.entry.records.has_pass = sprites;
        std::vector<std::string> expected{"skybox", "opaque"};
        if (sprites)
            expected.push_back("sprite-opaque");
        expected.insert(expected.end(),
                        {"billboard-cutout", "transparent", "billboard-transparent"});
        if (sprites)
            expected.push_back("sprite-transparent");
        expected.push_back("ground");
        draws.clear();
        sdl.stages();
        assert(draws == expected);
        draws.clear();
        dawn.stages();
        assert(draws == expected);
    }
    WGPUTextureViewImpl surface{3}, target{4};
    WGPUTextureImpl screenshot;
    sdl.visible_color = &swapchain;
    sdl.sprite_render_textures = {&offscreen};
    dawn.surface_view = &surface;
    dawn.state.sprite_render_texture_views = {&target};
    dawn.surface_texture.texture = &screenshot;
    const auto setup = [](Engine& engine) {
        engine.sprite_renderers.resize(3);
        {
            const std::initializer_list<SpriteRendererHandle> contexts = {
                SpriteRendererHandle{2}, SpriteRendererHandle{0}, SpriteRendererHandle{1}};
            engine.rendering_contexts.clear();
            for (const auto& context : contexts)
                engine.rendering_contexts.push_back("sprite-renderer", context);
        }
        engine.sprite_renderers[2].clear = false;
        engine.sprite_renderers[0].clear = true;
        engine.sprite_renderers[0].clear_value.r = .25;
        engine.sprite_renderers[0].has_target = true;
        engine.sprite_renderers[0].target = SpriteRenderTextureHandle{0};
        engine.sprite_renderers[1].clear = false;
    };
    setup(sdl.engine);
    setup(dawn.engine);
    for (bool is_dawn : {false, true}) {
        draws = {"scene"};
        attachments.clear();
        if (is_dawn)
            dawn.sprites();
        else
            sdl.sprites();
        assert((draws == std::vector<std::string>{"scene", "30", "end", "10", "end", "20", "end"}));
        assert(attachments.size() == 3 && attachments[0].id == 3 && attachments[1].id == 4 &&
               attachments[2].id == 3);
        assert(!attachments[0].clear && attachments[1].clear && !attachments[2].clear &&
               attachments[1].red == .25);
    }
    assert(dawn.capture_source == &screenshot);
    // The scene's renderables draw in every task that mirrors it, whichever
    // stages the task replays.
    for (const auto [scene_stages, mirrors] :
         {std::pair{false, false}, std::pair{false, true}, std::pair{true, true}})
        for (bool ground : {false, true}) {
            SdlGraph sdl_graph;
            DawnGraph dawn_graph;
            sdl_graph.task.render.scene_stages = dawn_graph.task.render.scene_stages = scene_stages;
            sdl_graph.task.render.auto_mirror = dawn_graph.task.render.auto_mirror = mirrors;
            sdl_graph.state.background_draws.ground = dawn_graph.state.background_draws.ground =
                ground ? BackgroundKind{upstream::PinnedBackgroundArmKind::ground} : std::nullopt;
            std::vector<std::string> expected;
            if (scene_stages)
                expected.push_back("skybox");
            expected.push_back("opaque");
            if (mirrors)
                expected.insert(expected.end(), {"sprite-opaque", "billboard-cutout"});
            expected.push_back("transparent");
            if (mirrors)
                expected.insert(expected.end(), {"billboard-transparent", "sprite-transparent"});
            if (scene_stages && ground)
                expected.push_back("ground");
            draws.clear();
            dawn_graph.graph();
            assert(draws == expected);
            for (bool depth : {false, true})
                for (const auto samples : {SDL_GPU_SAMPLECOUNT_1, SDL_GPU_SAMPLECOUNT_4}) {
                    sdl_graph.task_depth_pointer = depth;
                    sdl_graph.target_record.samples = samples;
                    draws.clear();
                    if (scene_stages && (!depth || samples != sdl_graph.state.sample_count)) {
                        bool rejected = false;
                        try {
                            sdl_graph.graph();
                        } catch (const std::runtime_error&) {
                            rejected = true;
                        }
                        assert(rejected && draws.empty());
                        continue;
                    }
                    sdl_graph.graph();
                    assert(draws == expected);
                }
        }
    {
        SdlGraph sdl_graph;
        DawnGraph dawn_graph;
        sdl_graph.task.render.split_linear_opaque = dawn_graph.task.render.split_linear_opaque =
            true;
        sdl_graph.task.render.scene_stages = dawn_graph.task.render.scene_stages = false;
        dawn_graph.task_pass = &dawn_pass;
        draws.clear();
        dawn_graph.graph();
        assert((draws ==
                std::vector<std::string>{"opaque", "sprite-opaque", "billboard-cutout", "end"}));
        draws.clear();
        sdl_graph.graph();
        assert((draws == std::vector<std::string>{"opaque", "sprite-opaque", "billboard-cutout"}));
    }
    for (bool mismatched_color : {false, true}) {
        SdlGraph graph;
        graph.task_depth_pointer = true;
        if (mismatched_color)
            graph.target.color_format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
        else
            graph.target.depth_format = SDL_GPU_TEXTUREFORMAT_D16_UNORM;
        draws.clear();
        bool rejected = false;
        try {
            graph.graph();
        } catch (const std::runtime_error&) {
            rejected = true;
        }
        assert(rejected && draws.empty());
    }
}
