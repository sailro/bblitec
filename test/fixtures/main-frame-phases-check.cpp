#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include "pal_composited_scenes.hpp"
#include "pal_sdl_gpu_commands.hpp"
#include "pal_dawn_resources.hpp"
#include "pal_frame_conductor.hpp"
#include <cassert>
#include <deque>

struct SDL_GPUTexture {};
struct SDL_GPUCommandBuffer {
    bool consumed = false;
};
struct WGPUTextureImpl {
    unsigned references = 0;
};
struct WGPUTextureViewImpl {
    unsigned references = 0;
};
struct WGPUBufferImpl {};
struct WGPUSurfaceImpl {};

namespace {
std::vector<std::string> events;
SDL_GPUTexture sdl_texture;
SDL_GPUCommandBuffer sdl_command;
WGPUTextureImpl dawn_texture;
WGPUTextureViewImpl dawn_view;
WGPUSurfaceImpl dawn_surface;
std::deque<WGPUBufferImpl> buffers;
bool acquire_success = true, texture_available = true, command_available = true;
bool submission_success = true, view_available = true;
WGPUSurfaceGetCurrentTextureStatus dawn_status = WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal;
unsigned submissions = 0, cancellations = 0, advances = 0;
std::function<void()> on_advance;
} // namespace

extern "C" SDL_GPUCommandBuffer* SDLCALL SDL_AcquireGPUCommandBuffer(SDL_GPUDevice*) {
    if (!command_available)
        return nullptr;
    assert(sdl_command.consumed);
    sdl_command.consumed = false;
    return &sdl_command;
}
extern "C" bool SDLCALL SDL_WaitAndAcquireGPUSwapchainTexture(SDL_GPUCommandBuffer*, SDL_Window*,
                                                              SDL_GPUTexture** texture,
                                                              Uint32* width, Uint32* height) {
    events.push_back("acquire");
    *texture = acquire_success && texture_available ? &sdl_texture : nullptr;
    *width = 320;
    *height = 180;
    return acquire_success;
}
extern "C" bool SDLCALL SDL_SubmitGPUCommandBuffer(SDL_GPUCommandBuffer* command) {
    assert(command && !command->consumed);
    command->consumed = true;
    ++submissions;
    return submission_success;
}
extern "C" bool SDLCALL SDL_CancelGPUCommandBuffer(SDL_GPUCommandBuffer* command) {
    assert(command && !command->consumed);
    command->consumed = true;
    ++cancellations;
    return true;
}
extern "C" void wgpuSurfaceGetCurrentTexture(WGPUSurface, WGPUSurfaceTexture* surface) {
    events.push_back("acquire");
    surface->texture = &dawn_texture;
    ++dawn_texture.references;
    surface->status = dawn_status;
}
extern "C" void wgpuTextureAddRef(WGPUTexture texture) { ++texture->references; }
extern "C" void wgpuTextureRelease(WGPUTexture texture) {
    assert(texture->references > 0);
    --texture->references;
}
extern "C" void wgpuTextureViewRelease(WGPUTextureView view) {
    assert(view->references > 0);
    --view->references;
}
extern "C" WGPUTextureView wgpuTextureCreateView(WGPUTexture, const WGPUTextureViewDescriptor*) {
    if (!view_available)
        return nullptr;
    ++dawn_view.references;
    return &dawn_view;
}

namespace bbl::upstream {
struct RenderDrawCommand {
    struct {
        MeshHandle mesh{};
    } item;
};
struct RenderDrawList {
    std::vector<RenderDrawCommand> commands;
    // The generated list's pre-visibility bindings, which a geometry task filters with its draws.
    std::vector<RenderDrawCommand> binding_updates;
};
struct RenderDrawLists {
    std::vector<unsigned> items;
    RenderDrawList opaque{};
    RenderDrawList transparent{};
};
struct RenderPlan {
    std::vector<unsigned> items;
};
// The fixture isolates native task routing from generated draw-list selection.
RenderDrawLists build_render_task_draw_lists(const RenderPlan& plan, const Engine&,
                                             const FrameTaskRecord& task) {
    return task.kind == FrameTaskKind::render || task.kind == FrameTaskKind::geometry
               ? RenderDrawLists{plan.items}
               : RenderDrawLists{};
}
} // namespace bbl::upstream

namespace bbl::pal {
[[noreturn]] void gpu_error(const char* operation) { throw std::runtime_error(operation); }
[[noreturn]] void dawn_error(const std::string& operation) { throw std::runtime_error(operation); }
double monotonic_milliseconds() { return 123.0; }
void begin_gpu_task_timing_frame(Engine&) {}
// Frame timing is off in this fixture: no timestamp is ever written.
struct FixtureTimestamp {};
std::optional<FixtureTimestamp> gpu_frame_timer_begin(Engine&) { return std::nullopt; }
void encode_sdl_gpu_timestamp(SDL_GPUCommandBuffer*, FixtureTimestamp) {
    throw std::logic_error("The fixture writes no frame timestamps.");
}
#include "task-draw-lists.hpp"
struct TestClock {};
double advance_frame(Engine&, Scene&, TestClock&, double delta) {
    events.push_back("advance");
    ++advances;
    if (on_advance)
        on_advance();
    return delta;
}
#include "scene-restart.hpp"

// These task lists contain no shader materials.
struct SharedShaderMaterialTextures {};
using DawnSharedShaderMaterialTextures = SharedShaderMaterialTextures;
template <typename SharedTextures, typename TaskLists, typename Ensure>
void retain_task_shader_textures(const std::vector<std::shared_ptr<Scene>>&,
                                 const std::vector<std::unique_ptr<SharedTextures>>& cache,
                                 TaskLists, Ensure) {
    assert(cache.empty());
}
template <typename State>
SharedShaderMaterialTextures& ensure_shader_material_textures(State&, Engine&, MaterialHandle) {
    throw std::logic_error("The fixture has no shader materials.");
}
template <typename State> void prune_shared_shader_material_textures(State& state) {
    assert(state.shared_shader_material_textures.empty());
}

struct DawnRenderTask {
    WGPUBuffer view_projection = nullptr;
    upstream::RenderDrawLists draw_lists;
};
struct DawnState {
    std::vector<DawnRenderTask> render_tasks;
    std::vector<std::unique_ptr<DawnSharedShaderMaterialTextures>> shared_shader_material_textures;
    void prune_shared_shader_material_textures() {
        assert(shared_shader_material_textures.empty());
    }
    WGPUSurface surface = &dawn_surface;
    std::string uncaptured_error;
    const std::string& last_error() const { return uncaptured_error; }
};
#include "dawn-acquire.hpp"
WGPUBuffer create_buffer(DawnState&, WGPUBufferUsage usage, const void* data, std::size_t bytes) {
    assert(usage == WGPUBufferUsage_Uniform && data == nullptr && bytes == 64);
    buffers.emplace_back();
    return &buffers.back();
}
struct Options {
    double frame_delta_ms = 16.5;
};
struct CommonData {
    Engine& engine;
    std::vector<std::shared_ptr<Scene>> active_registered_scenes;
    Scene& scene;
    Options frame_options;
    TestClock frame_clock;
    bool cpu_profile = true;
    upstream::RenderPlan render_plan{{10}};
    std::vector<upstream::RenderPlan> overlay_plans{{{20}}};
    explicit CommonData(Engine& target)
        : engine(target), active_registered_scenes(target.scenes()),
          scene(*target.scenes().front()) {}
};
struct SdlData : CommonData {
    struct Resources {
        struct State {
            std::vector<std::unique_ptr<SharedShaderMaterialTextures>>
                shared_shader_material_textures;
            SDL_GPUDevice* device = nullptr;
            SDL_Window* window = nullptr;
        } state;
    } resources;
    std::vector<upstream::RenderDrawLists> task_draw_lists;
    bool offscreen = false;
    // The frame presentation: an endpoint's leased image, or the window's swapchain.
    struct {
        SDL_GPUTexture* image = nullptr;
        bool acquire(SdlGpuCommand& command, bool endpoint, SDL_Window* window,
                     const Engine& engine, SDL_GPUTexture** texture, Uint32* width,
                     Uint32* height) {
            if (endpoint) {
                *width = static_cast<Uint32>(engine.options.width);
                *height = static_cast<Uint32>(engine.options.height);
                *texture = image;
                return true;
            }
            return command.acquire_swapchain(window, texture, width, height);
        }
    } presentation;
    using CommonData::CommonData;
};
struct OffscreenImage {
    WGPUTexture texture = nullptr;
};
struct DawnData : CommonData {
    DawnState state;
    unsigned width = 320, height = 180;
    bool offscreen = false;
    // The frame presentation: an endpoint's leased image, or the window's surface.
    struct {
        OffscreenImage* image = nullptr;
        bool acquire(bool endpoint, DawnState& state, WGPUSurfaceTexture& texture) {
            if (endpoint) {
                texture = WGPU_SURFACE_TEXTURE_INIT;
                texture.texture = image->texture;
                wgpuTextureAddRef(texture.texture);
                return true;
            }
            return acquire_dawn_surface_texture(state, texture);
        }
    } presentation;
    using CommonData::CommonData;
};
struct Frame {
    SdlGpuCommand command{nullptr};
    SDL_GPUTexture* swapchain = nullptr;
    Uint32 width = 0, height = 0;
    double acquired = 0, benchmark_start = 0, delta_ms = 0, updated = 0;
    WGPUSurfaceTexture surface_texture = WGPU_SURFACE_TEXTURE_INIT;
    DawnTexture surface;
    DawnTextureView surface_view;
};
template <typename Data> struct Context {
    Data data_;
    std::optional<Frame> frame_;
    explicit Context(Engine& engine) : data_(engine) { frame_.emplace(); }
    bool keep_running() const { return true; }
    FramePreparation prepare() { return FramePreparation::ready; }
    // These engines never stop (frame-conductor-check covers a frozen frame).
    bool freeze() { return false; }
    // These frames never replace `engine._renderFn` (render-function-conductor-check does).
    bool begin_animation_turn() { return true; }
    void synchronize() { events.push_back("upload"); }
    void encode() { events.push_back("encode"); }
    void present() { events.push_back("present"); }
    void complete() { events.push_back("complete"); }
};
void finish_animation_turn(Engine&) { assert(false); }
struct SdlScene : Context<SdlData> {
    static constexpr auto acquire_phase = FrameAcquirePhase::before_update;
    using Context::Context;
#include "SdlScene.hpp"
};
struct DawnScene : Context<DawnData> {
    static constexpr auto acquire_phase = FrameAcquirePhase::before_encoding;
    using Context::Context;
#include "DawnScene.hpp"
};
} // namespace bbl::pal

namespace {
using namespace bbl;
using namespace bbl::pal;
void reset() {
    assert(dawn_texture.references == 0 && dawn_view.references == 0);
    events.clear();
    buffers.clear();
    sdl_command.consumed = true;
    submissions = cancellations = advances = 0;
    acquire_success = texture_available = command_available = submission_success = view_available =
        true;
    dawn_status = WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal;
    on_advance = {};
}
template <typename Operation> void expect_failure(Operation operation) {
    bool failed = false;
    try {
        operation();
    } catch (const std::runtime_error&) {
        failed = true;
    }
    assert(failed);
}

void surface_boundaries() {
    Engine engine;
    engine.rendering_contexts.push_back("scene", std::make_shared<Scene>());
    reset();
    {
        SdlScene renderer(engine);
        assert(conduct_frame(renderer, engine) == FrameOutcome::rendered);
        assert((events == std::vector<std::string>{"acquire", "advance", "upload", "encode",
                                                   "present", "complete"}));
        assert(renderer.frame_->width == 320 && renderer.frame_->height == 180);
        assert(renderer.frame_->delta_ms == 16.5 && renderer.frame_->acquired == 123);
    }
    assert(submissions == 1 && cancellations == 0);
    reset();
    {
        texture_available = false;
        SdlScene renderer(engine);
        assert(conduct_frame(renderer, engine) == FrameOutcome::skipped);
        assert((events == std::vector<std::string>{"acquire"}));
        assert(advances == 0 && cancellations == 1 && submissions == 0);
    }
    for (bool failure_before_command : {false, true}) {
        reset();
        acquire_success = false;
        command_available = !failure_before_command;
        {
            SdlScene renderer(engine);
            expect_failure([&] { conduct_frame(renderer, engine); });
        }
        assert(advances == 0 && submissions == 0 &&
               cancellations == (failure_before_command ? 0u : 1u));
    }
    reset();
    {
        SdlScene renderer(engine);
        renderer.data_.offscreen = true;
        renderer.data_.presentation.image = &sdl_texture;
        engine.options.width = 640;
        engine.options.height = 360;
        assert(renderer.acquire());
        assert(events.empty() && renderer.frame_->swapchain == &sdl_texture);
        assert(renderer.frame_->width == 640 && renderer.frame_->height == 360);
    }
    assert(cancellations == 1);
    reset();
    {
        DawnScene renderer(engine);
        assert(conduct_frame(renderer, engine) == FrameOutcome::rendered);
        assert((events == std::vector<std::string>{"advance", "upload", "acquire", "encode",
                                                   "present", "complete"}));
        assert(renderer.frame_->delta_ms == 16.5 && dawn_texture.references == 1 &&
               dawn_view.references == 1);
    }
    for (bool fail_status : {false, true}) {
        reset();
        if (fail_status)
            dawn_status = WGPUSurfaceGetCurrentTextureStatus_Error;
        else
            view_available = false;
        {
            DawnScene renderer(engine);
            expect_failure([&] { conduct_frame(renderer, engine); });
            assert((events == std::vector<std::string>{"advance", "upload", "acquire"}));
        }
        assert(dawn_texture.references == 0 && dawn_view.references == 0);
    }
    for (const auto status : {WGPUSurfaceGetCurrentTextureStatus_Timeout,
                              WGPUSurfaceGetCurrentTextureStatus_Outdated}) {
        reset();
        dawn_status = status;
        {
            DawnScene renderer(engine);
            assert(conduct_frame(renderer, engine) == FrameOutcome::skipped);
            assert((events == std::vector<std::string>{"advance", "upload", "acquire"}));
        }
        assert(dawn_texture.references == 0 && dawn_view.references == 0);
    }
    reset();
    {
        DawnScene renderer(engine);
        OffscreenImage image{&dawn_texture};
        renderer.data_.offscreen = true;
        renderer.data_.presentation.image = &image;
        assert(renderer.acquire());
        assert(events.empty() && dawn_texture.references == 1 && dawn_view.references == 1);
    }
    reset();
    {
        dawn_status = WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal;
        DawnScene renderer(engine);
        assert(renderer.acquire());
    }
}

template <typename Renderer> void scene_replacement(bool sdl) {
    enum class Mutation { replace, remove, append };
    for (const auto mutation : {Mutation::replace, Mutation::remove, Mutation::append}) {
        reset();
        Engine engine;
        engine.rendering_contexts.push_back("scene", std::make_shared<Scene>());
        on_advance = [&] {
            if (mutation == Mutation::remove)
                engine.rendering_contexts.clear();
            else if (mutation == Mutation::append)
                engine.rendering_contexts.push_back("scene", std::make_shared<Scene>());
            else {
                engine.rendering_contexts.clear();
                engine.rendering_contexts.push_back("scene", std::make_shared<Scene>());
            }
        };
        {
            Renderer renderer(engine);
            assert(conduct_frame(renderer, engine) == FrameOutcome::restart);
            assert(engine.renderer_restart_requested == (mutation != Mutation::remove));
            assert((events == (sdl ? std::vector<std::string>{"acquire", "advance"}
                                   : std::vector<std::string>{"advance"})));
            assert(submissions == (sdl ? 1u : 0u));
        }
        assert(cancellations == 0);
    }
    reset();
    Engine engine;
    engine.rendering_contexts.push_back("scene", std::make_shared<Scene>());
    on_advance = [&] {
        auto replacement = std::make_shared<Scene>(*engine.scenes().front());
        engine.rendering_contexts.clear();
        engine.rendering_contexts.push_back("scene", std::move(replacement));
    };
    {
        Renderer renderer(engine);
        assert(conduct_frame(renderer, engine) == FrameOutcome::rendered);
        assert(!engine.renderer_restart_requested);
    }
}

void task_growth() {
    reset();
    Engine engine;
    {
        const std::initializer_list<std::shared_ptr<Scene>> contexts = {std::make_shared<Scene>(),
                                                                        std::make_shared<Scene>()};
        engine.rendering_contexts.clear();
        for (const auto& context : contexts)
            engine.rendering_contexts.push_back("scene", context);
    }
    engine.frame_tasks.resize(1);
    engine.scenes()[0]->tasks = {TaskHandle{0}};
    SdlScene sdl(engine);
    DawnScene dawn(engine);
    sdl.rebuild_task_draw_lists();
    dawn.rebuild_task_draw_lists();
    assert(sdl.data_.task_draw_lists.size() == 1 && dawn.data_.state.render_tasks.size() == 1);
    assert(sdl.data_.task_draw_lists[0].items == std::vector<unsigned>{10});
    assert(dawn.data_.state.render_tasks[0].draw_lists.items == std::vector<unsigned>{10});
    assert(buffers.size() == 1);
    const auto first = dawn.data_.state.render_tasks[0].view_projection;
    engine.frame_tasks.resize(3);
    engine.frame_tasks[1].kind = FrameTaskKind::copy;
    engine.frame_tasks[2].kind = FrameTaskKind::geometry;
    engine.scenes()[1]->tasks = {TaskHandle{1}, TaskHandle{2}};
    sdl.rebuild_task_draw_lists();
    dawn.rebuild_task_draw_lists();
    assert(sdl.data_.task_draw_lists.size() == 3 && dawn.data_.state.render_tasks.size() == 3);
    assert(sdl.data_.task_draw_lists[2].items == std::vector<unsigned>{20});
    assert(dawn.data_.state.render_tasks[2].draw_lists.items == std::vector<unsigned>{20});
    assert(dawn.data_.state.render_tasks[1].view_projection == nullptr && buffers.size() == 2);
    sdl.data_.overlay_plans[0].items = {30};
    dawn.data_.overlay_plans[0].items = {30};
    sdl.rebuild_task_draw_lists();
    dawn.rebuild_task_draw_lists();
    assert(sdl.data_.task_draw_lists[2].items == std::vector<unsigned>{30});
    assert(dawn.data_.state.render_tasks[2].draw_lists.items == std::vector<unsigned>{30});
    assert(dawn.data_.state.render_tasks[0].view_projection == first && buffers.size() == 2);
    engine.scenes()[0]->tasks.clear();
    sdl.rebuild_task_draw_lists();
    assert(sdl.data_.task_draw_lists[0].items.empty());
    engine.scenes()[1]->tasks.push_back(TaskHandle{3});
    expect_failure([&] { sdl.rebuild_task_draw_lists(); });
    expect_failure([&] { dawn.rebuild_task_draw_lists(); });
    assert(buffers.size() == 2);
}
} // namespace

int main() {
    surface_boundaries();
    scene_replacement<bbl::pal::SdlScene>(true);
    scene_replacement<bbl::pal::DawnScene>(false);
    task_growth();
    reset();
}
