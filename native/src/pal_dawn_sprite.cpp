// The shared Dawn 2D frame driver: sprite renderers or a primary Canvas2D
// surface, with no `SceneContext`.
//
// The drawing is not here — it is in `pal_dawn_sprite.hpp`, as the two
// halves of a rendering context, so the scene renderer composes the same
// pass into its own frame for a HUD over 3D. What is here is only what an
// engine owns: the window, the device, the frame loop, the capture and the
// present. This translation unit exists because a scene registering no
// `SceneContext` generates no camera math and no render plan, so
// `pal_dawn.cpp` cannot be compiled for it at all.
#include <bblite/features/has_canvas_renderer.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_text_renderer.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/pal.hpp>
#include "pal_gpu_backend.hpp"
#include <bblite/runtime.hpp>
#include <bblite/text_gpu.hpp>
#if BBLITE_HAS_UI && !BBLITE_WORKERS
#include <bblite/pal_ui.hpp>
#endif

#include <array>
#include <cstdint>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "pal_platform_events.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_sprite.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_render_capture.hpp"
#include "pal_frame_session.hpp"
#if BBLITE_HAS_DAWN
#include "pal_dawn_presentation.hpp"
#endif
#if BBLITE_HAS_DAWN && BBLITE_HAS_TEXT_RENDERER
#include "pal_dawn_text_renderer.hpp"
#endif

#if BBLITE_HAS_DAWN && BBLITE_HAS_SPRITE_RENDERER
#include "pal_dawn_sprite.hpp"
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
#include "pal_dawn_sprite_ui.hpp"
#endif

namespace bbl::pal {

#if BBLITE_HAS_DAWN &&                                                                             \
    (BBLITE_HAS_SPRITE_RENDERER || BBLITE_HAS_CANVAS_RENDERER || BBLITE_HAS_TEXT_RENDERER)

namespace {
class DawnSpriteRun : public RendererRun<DawnSpriteRun> {
    DawnDevice state;
    DawnFramePresentation presentation;
#if BBLITE_HAS_TEXT_RENDERER
    std::unique_ptr<DawnTextRenderer> text_renderer;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
    // The pinned mip generator, for an atlas the loader gave a chain.
    DawnMipGenerator mips;
    std::vector<DawnSpritePass> passes;
    std::vector<WGPUTexture> render_textures;
    std::vector<WGPUTextureView> render_texture_views;
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
    UiRmlRuntime* ui_runtime = nullptr;
    SpriteUiDawnResources ui_resources;
    /** The page UI's layer sample count; WebGPU guarantees 4x sampling of the surface format. */
    std::optional<std::uint32_t> ui_samples;
#endif
    DawnTexture surface;
    DawnTextureView surface_view;
    DawnCommandEncoder encoder;
    WGPUSurfaceTexture surface_texture = WGPU_SURFACE_TEXTURE_INIT;
    std::uint32_t width = 0, height = 0;
    double delta_ms = 0;
    bool canvas_only = false, capture_ui = false;
#if BBLITE_HAS_SPRITE_RENDERER
    void sync_render_textures() {
        sync_standalone_sprite_render_textures(
            engine,
            [&](std::size_t count) {
                render_textures.resize(count, nullptr);
                render_texture_views.resize(count, nullptr);
            },
            [&](std::size_t index) { return render_textures[index] != nullptr; },
            [&](std::size_t index) {
                if (render_texture_views[index])
                    wgpuTextureViewRelease(render_texture_views[index]);
                if (render_textures[index])
                    wgpuTextureRelease(render_textures[index]);
                render_texture_views[index] = nullptr;
                render_textures[index] = nullptr;
            },
            [&](std::size_t index, const SpriteRenderTextureRecord& record) {
                WGPUTextureDescriptor descriptor = WGPU_TEXTURE_DESCRIPTOR_INIT;
                descriptor.dimension = WGPUTextureDimension_2D;
                descriptor.format = state.surface_format;
                descriptor.usage =
                    WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding;
                descriptor.size = {record.width, record.height, 1};
                WGPUTexture texture = wgpuDeviceCreateTexture(state.device, &descriptor);
                if (!texture) {
                    dawn_error("sprite render texture creation failed.");
                }
                WGPUTextureView view = create_dawn_texture_view(texture, nullptr);
                if (!view) {
                    wgpuTextureRelease(std::exchange(texture, nullptr));
                    dawn_error("sprite render texture view creation failed.");
                }
                render_textures[index] = texture;
                render_texture_views[index] = view;
            });
    }
    void sync_renderer_passes() {
        sync_standalone_sprite_renderer_passes(
            engine, passes, [](DawnSpritePass& pass) { release_dawn_sprite_pass(pass); },
            [&](SpriteRendererHandle handle) {
                return create_dawn_sprite_pass(state.device, state.queue, mips, engine, handle,
                                               render_textures, render_texture_views,
                                               state.surface_format);
            });
    }
#endif

public:
    static constexpr FrameAcquirePhase acquire_phase = FrameAcquirePhase::before_uploads;
    static constexpr const char* backend_label = "Dawn";
    explicit DawnSpriteRun(Engine& target) : RendererRun(target) {}
    ~DawnSpriteRun() {
        discard_frame();
        encoder.reset();
        surface_view.reset();
        surface.reset();

#if BBLITE_HAS_TEXT_RENDERER
        text_renderer.reset();
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        release_sprite_ui_dawn_resources(ui_resources);
        destroy_ui_rml_runtime(ui_runtime);
        ui_runtime = nullptr;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        for (DawnSpritePass& pass : passes) {
            release_dawn_sprite_pass(pass);
        }
        release_dawn_mip_generator(mips);
        for (WGPUTextureView view : render_texture_views) {
            if (view)
                wgpuTextureViewRelease(view);
        }
        for (WGPUTexture texture : render_textures) {
            if (texture)
                wgpuTextureRelease(texture);
        }
#endif
        state.release();
    }
    void setup() {
        reject_unsupported_frame_options(frame_options, "Dawn sprites", true, false);
        canvas_only = validate_standalone_sprite_host(engine);
        const DeviceOptions device_options = frame_device_options(frame_options);
        presentation.open(offscreen, engine, frame_options.screenshot_path, device_options, state);
#if BBLITE_HAS_TEXT_RENDERER
        text_renderer = std::make_unique<DawnTextRenderer>(
            state.device, state.queue, !frame_options.render_capture_path.empty());
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        ui_runtime = create_ui_rml_runtime(engine, state.window,
                                           static_cast<std::uint32_t>(engine.options.width),
                                           static_cast<std::uint32_t>(engine.options.height));
        ui_samples = frame_options.page_ui_sample_count();
#endif

#if BBLITE_HAS_SPRITE_RENDERER

        sync_render_textures();
        sync_renderer_passes();
#endif

        width = static_cast<std::uint32_t>(engine.options.width);
        height = static_cast<std::uint32_t>(engine.options.height);
        if (width == 0 || height == 0) {
            dawn_error("sprite surface has a zero extent.");
        }
        capture_ui = frame_options.capture_ui || canvas_only;
    }
    SDL_Window* sdl_window() const { return state.window; }
    std::string driver() const { return dawn_backend_driver_name(state.adapter); }
    void poll_events() {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        poll_platform_events(engine, running, frame_options.test_pass, [&](SDL_Event& event) {
            return handle_ui_rml_event(*ui_runtime, event);
        });
#else
        RendererRun::poll_events();
#endif
    }
    FramePreparation prepare_surface() {
        if (resize_dawn_surface(state, engine.options)) {
            width = state.surface_width;
            height = state.surface_height;
        }
        return presentation.ready(offscreen, state) ? FramePreparation::ready
                                                    : FramePreparation::skip;
    }
    FramePreparation update() {
        delta_ms = advance_frame(engine, frame_clock, frame_options.frame_delta_ms);
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        // Browser layout observes DOM changes made by this turn's RAF
        // callbacks before painting the frame.
        update_ui_rml_runtime(*ui_runtime, width, height);
        require_page_filling_engine_canvas(engine, width, height);
#endif
        begin_measurement();
#if BBLITE_HAS_TEXT_RENDERER
        // Text contexts update right after layout and before the sprite
        // contexts, the one slot both hosts give them; the encoder and
        // target they record into arrive once the frame's texture does.
        text_renderer->device->owner->capture.begin_frame(static_cast<std::uint64_t>(frame));
        text_renderer->device->color_format = state.surface_format;
        const PageCanvas canvas = page_canvas(engine.ui_page_viewport, width, height);
        update_dawn_text_renderers(engine, *text_renderer, canvas.width(), canvas.height());
#endif

#if BBLITE_HAS_SPRITE_RENDERER
        sync_render_textures();
        sync_renderer_passes();
#endif
        return FramePreparation::ready;
    }
    bool acquire() {
        if (!presentation.acquire(offscreen, state, surface_texture)) {
            discard_frame();
            return false;
        }
        surface = surface_texture.texture;
        surface_view = create_dawn_texture_view(surface_texture.texture, nullptr);
        return true;
    }
    void synchronize() {
        // Every context updates before any records, which is the
        // pinned loop's order.
#if BBLITE_HAS_SPRITE_RENDERER
        const PageCanvas canvas = page_canvas(engine.ui_page_viewport, width, height);
        synchronize_standalone_sprite_passes(engine, passes, delta_ms, [&](DawnSpritePass& pass) {
            // A scene callback may have added, removed or disposed a
            // layer since the last frame; the GPU mirror is addressed
            // by position, so it is rebuilt before anything reads it.
            sync_dawn_sprite_pass_layers(state.device, state.queue, mips, engine, pass,
                                         render_textures, render_texture_views);
            upload_dawn_sprite_pass(state.device, state.queue, engine, pass, canvas.width(),
                                    canvas.height(), delta_ms);
        });
#endif
    }
    void encode() {
        encoder = wgpuDeviceCreateCommandEncoder(state.device, nullptr);
#if BBLITE_HAS_TEXT_RENDERER
        record_dawn_text_renderers(engine, *text_renderer, encoder, surface_view,
                                   page_canvas(engine.ui_page_viewport, width, height));
#endif
        if (canvas_only) {
            WGPURenderPassColorAttachment target = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
            target.view = surface_view;
            target.loadOp = WGPULoadOp_Clear;
            target.storeOp = WGPUStoreOp_Store;
            WGPURenderPassDescriptor descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            descriptor.colorAttachmentCount = 1;
            descriptor.colorAttachments = &target;
            DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &descriptor)};
            wgpuRenderPassEncoderEnd(pass);
            pass.reset();
        }
#if BBLITE_HAS_SPRITE_RENDERER
        for_each_standalone_sprite_target_run(
            engine, passes,
            [&](const SpriteRendererRecord& first_renderer, const Color4& clear_value,
                std::size_t first_index, std::size_t end_index) {
                WGPUTextureView target_view = surface_view;
                if (first_renderer.has_target) {
                    target_view = render_texture_views[first_renderer.target.value];
                }
                WGPURenderPassColorAttachment color_attachment =
                    WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                color_attachment.view = target_view;
                color_attachment.loadOp = first_renderer.clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
                color_attachment.storeOp = WGPUStoreOp_Store;
                color_attachment.clearValue =
                    WGPUColor{clear_value.r, clear_value.g, clear_value.b, clear_value.a};
                WGPURenderPassDescriptor pass_descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                pass_descriptor.colorAttachmentCount = 1;
                pass_descriptor.colorAttachments = &color_attachment;
                DawnRenderPass render_pass{
                    wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
                set_page_canvas_viewport(render_pass, engine, width, height,
                                         !first_renderer.has_target);
                for (std::size_t index = first_index; index < end_index; ++index) {
                    record_dawn_sprite_pass(render_pass, engine, passes[index]);
                }
                wgpuRenderPassEncoderEnd(render_pass);
                render_pass.reset();
            });
#endif
    }
    void present() {
        const bool capture_frame = screenshot_due();
        captures.maybe_write_standalone_render_capture("dawn", engine, width, height, frame
#if BBLITE_HAS_TEXT_RENDERER
                                                       ,
                                                       &text_renderer->device->owner->capture
#endif
        );
        DawnSurfaceCapture capture{};
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        const UiRenderFrame& ui_frame = record_ui_rml_frame(*ui_runtime, width, height);
#endif
        if (capture_frame && !capture_ui) {
            capture = begin_dawn_surface_capture(state.device, encoder, surface_texture.texture,
                                                 width, height);
        }
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        render_sprite_ui_dawn_frame(state, encoder, surface_texture.texture, surface_view,
                                    ui_resources, ui_frame, nullptr, ui_samples);
#endif
        if (capture_frame && capture_ui) {
            capture = begin_dawn_surface_capture(state.device, encoder, surface_texture.texture,
                                                 width, height);
        }

        finish_and_present_dawn_frame(state, encoder, capture_frame, capture, width, height,
                                      frame_options.screenshot_path, captures.screenshot_saved,
                                      presentation, offscreen, surface_view, surface);
    }
};
} // namespace

SceneRun run_sprite_dawn_engine(Engine& engine) { return DawnSpriteRun::run(engine); }
#endif

} // namespace bbl::pal
