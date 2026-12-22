#include <bblite/pal.hpp>
#include <bblite/pal_offscreen.hpp>
#include <bblite/runtime.hpp>
#include <bblite/pal_storage_buffer.hpp>
#include "pal_sdl_gpu_commands.hpp"
#include "pal_sdl_gpu_resources.hpp"
#include "pal_sdl_gpu_writes.hpp"
#include "pal_sdl_gpu_texture_ops.hpp"
#include "pal_sdl_gpu_canvas.hpp"
#include "pal_dawn_resources.hpp"
#include <cassert>
#include <cmath>
#include <deque>
#include <limits>

struct SDL_GPUTexture {
    SDL_GPUTextureCreateInfo info{};
    bool released = false;
};
struct SDL_GPUCommandBuffer {
    bool consumed = false;
};
struct SDL_GPURenderPass {};
struct SDL_GPUCopyPass {};
struct SDL_GPUBuffer {
    std::vector<std::uint8_t> bytes;
    bool released = false;
};
struct SDL_GPUTransferBuffer {
    std::vector<std::uint8_t> bytes;
    bool mapped = false;
    bool released = false;
};
struct WGPUTextureImpl {};
struct WGPUTextureViewImpl {};
struct WGPUCommandEncoderImpl {};
struct WGPUCommandBufferImpl {};
struct WGPURenderPassEncoderImpl {};
struct WGPUSurfaceImpl {};

namespace {
std::deque<SDL_GPUTexture> textures;
SDL_GPUTexture swapchain_texture;
SDL_GPUCommandBuffer sdl_command;
SDL_GPURenderPass sdl_pass;
WGPUTextureImpl dawn_texture;
WGPUTextureViewImpl dawn_view, dawn_msaa_view, dawn_target_view;
WGPUCommandEncoderImpl dawn_encoder;
WGPUCommandBufferImpl dawn_command;
WGPURenderPassEncoderImpl dawn_pass;
WGPUSurfaceImpl dawn_surface;
SDL_GPUCopyPass sdl_copy;
std::deque<SDL_GPUTransferBuffer> transfers;
std::deque<SDL_GPUBuffer> buffers;
bool texture_uploads_enabled = false;
struct TextureWrite {
    SDL_GPUTextureRegion destination;
    Uint32 pixels, rows;
    std::vector<std::uint8_t> bytes;
};
std::vector<TextureWrite> texture_writes;
std::deque<WGPUTextureImpl> dawn_render_textures;
std::vector<WGPUTextureDescriptor> dawn_texture_descriptors;
std::vector<WGPUTexture> dawn_released_textures;
unsigned pass_creations = 0, pass_releases = 0, copied_regions = 0;
std::vector<std::uint32_t> updated_renderers;
SDL_GPUBuffer sprite_buffer{{0, 0, 0, 0}};
bool surface_available = true;
Uint32 surface_width = 320, surface_height = 180;
std::vector<SDL_GPUColorTargetInfo> sdl_targets;
std::vector<SDL_GPUBlitInfo> blits;
std::vector<WGPURenderPassColorAttachment> dawn_targets;
unsigned readbacks = 0, submissions = 0, presentations = 0;
SDL_GPUTexture* readback_texture = nullptr;
} // namespace

extern "C" SDL_GPUTexture* SDLCALL SDL_CreateGPUTexture(SDL_GPUDevice*,
                                                        const SDL_GPUTextureCreateInfo* info) {
    textures.push_back({*info});
    return &textures.back();
}
extern "C" void SDLCALL SDL_ReleaseGPUTexture(SDL_GPUDevice*, SDL_GPUTexture* texture) {
    assert(texture && !texture->released);
    texture->released = true;
}
extern "C" SDL_GPUBuffer* SDLCALL SDL_CreateGPUBuffer(SDL_GPUDevice*,
                                                      const SDL_GPUBufferCreateInfo* info) {
    buffers.push_back({std::vector<std::uint8_t>(info->size)});
    return &buffers.back();
}
extern "C" void SDLCALL SDL_ReleaseGPUBuffer(SDL_GPUDevice*, SDL_GPUBuffer* buffer) {
    assert(buffer && !buffer->released);
    buffer->released = true;
}
extern "C" SDL_GPUCommandBuffer* SDLCALL SDL_AcquireGPUCommandBuffer(SDL_GPUDevice*) {
    sdl_command = {};
    return &sdl_command;
}
extern "C" bool SDLCALL SDL_WaitAndAcquireGPUSwapchainTexture(SDL_GPUCommandBuffer*, SDL_Window*,
                                                              SDL_GPUTexture** texture,
                                                              Uint32* width, Uint32* height) {
    *texture = surface_available ? &swapchain_texture : nullptr;
    *width = surface_width;
    *height = surface_height;
    return true;
}
extern "C" bool SDLCALL SDL_SubmitGPUCommandBuffer(SDL_GPUCommandBuffer* command) {
    assert(!command->consumed);
    command->consumed = true;
    ++submissions;
    return true;
}
extern "C" SDL_GPUFence* SDLCALL SDL_SubmitGPUCommandBufferAndAcquireFence(SDL_GPUCommandBuffer*) {
    assert(false && "These presentations ask for no completion fence");
    return nullptr;
}
extern "C" void SDLCALL SDL_ReleaseGPUFence(SDL_GPUDevice*, SDL_GPUFence*) {
    assert(false && "These presentations hold no completion fence");
}
extern "C" bool SDLCALL SDL_CancelGPUCommandBuffer(SDL_GPUCommandBuffer* command) {
    assert(!command->consumed);
    command->consumed = true;
    return true;
}
extern "C" SDL_GPURenderPass* SDLCALL SDL_BeginGPURenderPass(SDL_GPUCommandBuffer*,
                                                             const SDL_GPUColorTargetInfo* targets,
                                                             Uint32 count,
                                                             const SDL_GPUDepthStencilTargetInfo*) {
    assert(count == 1);
    sdl_targets.push_back(*targets);
    return &sdl_pass;
}
extern "C" void SDLCALL SDL_EndGPURenderPass(SDL_GPURenderPass*) {}
extern "C" void SDLCALL SDL_SetGPUViewport(SDL_GPURenderPass*, const SDL_GPUViewport*) {}
extern "C" void SDLCALL SDL_SetGPUScissor(SDL_GPURenderPass*, const SDL_Rect*) {}
extern "C" void SDLCALL SDL_BlitGPUTexture(SDL_GPUCommandBuffer*, const SDL_GPUBlitInfo* blit) {
    blits.push_back(*blit);
}
extern "C" const char* SDLCALL SDL_GetGPUDeviceDriver(SDL_GPUDevice*) { return "direct3d12"; }
extern "C" const char* SDLCALL SDL_GetError() { return "fixture failure"; }
extern "C" SDL_PropertiesID SDLCALL SDL_GetGPUDeviceProperties(SDL_GPUDevice*) {
    assert(false && "D3D12 canvas allocation must not query Vulkan properties");
    return 0;
}
extern "C" bool SDLCALL SDL_GetBooleanProperty(SDL_PropertiesID, const char*, bool) {
    assert(false && "D3D12 canvas allocation must not query Vulkan properties");
    return false;
}
extern "C" SDL_PropertiesID SDLCALL SDL_CreateProperties() {
    assert(false && "D3D12 canvas allocation must not create Vulkan properties");
    return 0;
}
extern "C" bool SDLCALL SDL_SetBooleanProperty(SDL_PropertiesID, const char*, bool) {
    assert(false && "D3D12 canvas allocation must not set Vulkan properties");
    return false;
}
extern "C" bool SDLCALL SDL_SetNumberProperty(SDL_PropertiesID, const char*, Sint64) {
    assert(false && "These frame textures declare no optimized clear");
    return false;
}
extern "C" bool SDLCALL SDL_SetFloatProperty(SDL_PropertiesID, const char*, float) {
    assert(false && "These frame textures declare no optimized clear");
    return false;
}
extern "C" void SDLCALL SDL_DestroyProperties(SDL_PropertiesID) {
    assert(false && "D3D12 canvas allocation must not destroy Vulkan properties");
}
extern "C" SDL_GPUTransferBuffer* SDLCALL
SDL_CreateGPUTransferBuffer(SDL_GPUDevice*, const SDL_GPUTransferBufferCreateInfo* info) {
    transfers.emplace_back(std::vector<std::uint8_t>(info->size));
    return &transfers.back();
}
extern "C" void SDLCALL SDL_ReleaseGPUTransferBuffer(SDL_GPUDevice*,
                                                     SDL_GPUTransferBuffer* buffer) {
    assert(!buffer->mapped && !buffer->released);
    buffer->released = true;
}
extern "C" void* SDLCALL SDL_MapGPUTransferBuffer(SDL_GPUDevice*, SDL_GPUTransferBuffer* buffer,
                                                  bool cycle) {
    assert((cycle || texture_uploads_enabled) && !buffer->mapped && !buffer->released);
    buffer->mapped = true;
    return buffer->bytes.data();
}
extern "C" void SDLCALL SDL_UnmapGPUTransferBuffer(SDL_GPUDevice*, SDL_GPUTransferBuffer* buffer) {
    assert(buffer->mapped);
    buffer->mapped = false;
}
extern "C" SDL_GPUCopyPass* SDLCALL SDL_BeginGPUCopyPass(SDL_GPUCommandBuffer*) {
    return &sdl_copy;
}
extern "C" void SDLCALL SDL_EndGPUCopyPass(SDL_GPUCopyPass*) {}
extern "C" void SDLCALL SDL_UploadToGPUBuffer(SDL_GPUCopyPass*,
                                              const SDL_GPUTransferBufferLocation* source,
                                              const SDL_GPUBufferRegion* destination, bool cycle) {
    assert(!source->transfer_buffer->mapped && !source->transfer_buffer->released &&
           source->offset % 4 == 0);
    if (cycle)
        std::fill(destination->buffer->bytes.begin(), destination->buffer->bytes.end(), 0);
    assert(destination->offset + destination->size <= destination->buffer->bytes.size());
    std::memcpy(destination->buffer->bytes.data() + destination->offset,
                source->transfer_buffer->bytes.data() + source->offset, destination->size);
    ++copied_regions;
}
extern "C" void SDLCALL SDL_UploadToGPUTexture(SDL_GPUCopyPass*,
                                               const SDL_GPUTextureTransferInfo* source,
                                               const SDL_GPUTextureRegion* destination,
                                               bool cycle) {
    assert(!cycle && !source->transfer_buffer->mapped && !source->transfer_buffer->released);
    const auto& bytes = source->transfer_buffer->bytes;
    assert(source->offset % 512 == 0 && source->offset < bytes.size());
    texture_writes.push_back({*destination,
                              source->pixels_per_row,
                              source->rows_per_layer,
                              {bytes.begin() + source->offset, bytes.end()}});
}
extern "C" WGPUTexture wgpuDeviceCreateTexture(WGPUDevice,
                                               const WGPUTextureDescriptor* descriptor) {
    dawn_texture_descriptors.push_back(*descriptor);
    dawn_render_textures.emplace_back();
    return &dawn_render_textures.back();
}
extern "C" void wgpuSurfaceGetCurrentTexture(WGPUSurface, WGPUSurfaceTexture* target) {
    target->texture = surface_available ? &dawn_texture : nullptr;
    target->status = surface_available ? WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal
                                       : WGPUSurfaceGetCurrentTextureStatus_Timeout;
}
extern "C" WGPUCommandEncoder wgpuDeviceCreateCommandEncoder(WGPUDevice,
                                                             const WGPUCommandEncoderDescriptor*) {
    return &dawn_encoder;
}
extern "C" WGPURenderPassEncoder
wgpuCommandEncoderBeginRenderPass(WGPUCommandEncoder, const WGPURenderPassDescriptor* descriptor) {
    assert(descriptor->colorAttachmentCount == 1);
    dawn_targets.push_back(*descriptor->colorAttachments);
    return &dawn_pass;
}
extern "C" void wgpuRenderPassEncoderEnd(WGPURenderPassEncoder) {}
extern "C" void wgpuRenderPassEncoderSetViewport(WGPURenderPassEncoder, float, float, float, float,
                                                 float, float) {}
extern "C" void wgpuRenderPassEncoderSetScissorRect(WGPURenderPassEncoder, uint32_t, uint32_t,
                                                    uint32_t, uint32_t) {}
extern "C" WGPUCommandBuffer wgpuCommandEncoderFinish(WGPUCommandEncoder,
                                                      const WGPUCommandBufferDescriptor*) {
    return &dawn_command;
}
extern "C" WGPUTextureView wgpuTextureCreateView(WGPUTexture, const WGPUTextureViewDescriptor*) {
    return &dawn_view;
}
extern "C" void wgpuQueueSubmit(WGPUQueue, std::size_t count, const WGPUCommandBuffer*) {
    assert(count == 1);
    ++submissions;
}
extern "C" WGPUStatus wgpuSurfacePresent(WGPUSurface) {
    ++presentations;
    return WGPUStatus_Success;
}
extern "C" void wgpuTextureRelease(WGPUTexture texture) {
    dawn_released_textures.push_back(texture);
}
extern "C" void wgpuTextureViewRelease(WGPUTextureView) {}
extern "C" void wgpuCommandEncoderRelease(WGPUCommandEncoder) {}
extern "C" void wgpuCommandBufferRelease(WGPUCommandBuffer) {}
extern "C" void wgpuRenderPassEncoderRelease(WGPURenderPassEncoder) {}
extern "C" void wgpuBufferRelease(WGPUBuffer) {}

namespace bbl::pal {
struct TextGpuCapture;
#include "capture-options.hpp"
void CaptureGate::maybe_write_standalone_render_capture(const char*, const Engine&, std::uint32_t,
                                                        std::uint32_t, long, TextGpuCapture*) {}
[[noreturn]] void dawn_error(const std::string& operation) { throw std::runtime_error(operation); }
#include "buffer-batch.hpp"
#include "texture-copy.hpp"
SDL_GPUSampleCount gpu_sample_count_from(std::uint32_t samples) {
    assert(samples == 4);
    return SDL_GPU_SAMPLECOUNT_4;
}
struct Pass {
    SpriteRendererHandle renderer;
};
using DawnEffectPass = Pass;
using SpritePass = Pass;
using DawnSpritePass = Pass;
void upload_effect_pixels(SDL_GPUDevice*, const Engine&, Pass&, EffectWrapperHandle) {}
void record_effect_pass(SDL_GPUCommandBuffer*, SDL_GPURenderPass*, Engine&, Pass&,
                        EffectWrapperHandle) {}
void record_dawn_effect_pass(WGPURenderPassEncoder, const Pass&) {}
void record_sprite_pass(SDL_GPUCommandBuffer*, SDL_GPURenderPass*, Engine&, Pass&, std::uint32_t,
                        std::uint32_t) {}
void record_dawn_sprite_pass(WGPURenderPassEncoder, Engine&, Pass&) {}
void release_sprite_pass(SDL_GPUDevice*, Pass&) { ++pass_releases; }
void release_dawn_sprite_pass(Pass&) { ++pass_releases; }
Pass create_sprite_pass(SDL_GPUDevice*, Engine&, SpriteRendererHandle handle,
                        const std::vector<SDL_GPUTexture*>&, SDL_GPUTextureFormat) {
    ++pass_creations;
    return {handle};
}
Pass create_dawn_sprite_pass(WGPUDevice, WGPUQueue, int&, Engine&, SpriteRendererHandle handle,
                             const std::vector<WGPUTexture>&, const std::vector<WGPUTextureView>&,
                             WGPUTextureFormat) {
    ++pass_creations;
    return {handle};
}
void begin_sprite_renderer_update(Engine&, SpriteRendererHandle handle, double) {
    updated_renderers.push_back(handle.value);
}
void sync_sprite_pass_layers(SDL_GPUDevice*, Engine&, Pass&, const std::vector<SDL_GPUTexture*>&) {}
void upload_sprite_pass(SDL_GPUDevice*, Engine&, Pass& pass, double,
                        GpuBufferUploadBatch& uploads) {
    const auto value = static_cast<std::uint8_t>(pass.renderer.value + 1);
    uploads.update(&sprite_buffer, pass.renderer.value, &value, 1);
}
void save_texture_png(SDL_GPUDevice*, SdlGpuCommand& command, SDL_GPUTexture* texture,
                      SDL_GPUTextureFormat, std::uint32_t, std::uint32_t, const std::string&) {
    ++readbacks;
    readback_texture = texture;
    assert(command.submit());
}
struct DawnDevice {
    WGPUDevice device = nullptr;
    WGPUQueue queue = nullptr;
    WGPUSurface surface = &dawn_surface;
    WGPUTextureFormat surface_format = WGPUTextureFormat_RGBA8Unorm;
    std::string uncaptured_error;
    const std::string& last_error() const { return uncaptured_error; }
};
#include "dawn-acquire.hpp"
#include "presentation.hpp"
struct DawnSurfaceCapture {
    DawnBuffer readback;
};
DawnSurfaceCapture begin_dawn_surface_capture(WGPUDevice, WGPUCommandEncoder, WGPUTexture texture,
                                              std::uint32_t, std::uint32_t) {
    assert(texture == &dawn_texture);
    ++readbacks;
    return {};
}
void finish_dawn_surface_capture(DawnDevice&, DawnSurfaceCapture&, std::uint32_t, std::uint32_t,
                                 const std::string&) {}
#include "dawn-present.hpp"

struct Context {
    Engine engine;
    FrameOptions frame_options;
    /** A window run: no application realm presentation endpoint. */
    OffscreenRun* offscreen = nullptr;
    CaptureGate captures{frame_options, 5, &engine};
    long frame = 0;
    std::uint32_t width = 320, height = 180, samples = 1;
    double delta_ms = 0;
    std::vector<Pass> passes;
    bool canvas_only = true, capture_ui = false;
    void discard_frame() {}
#include "frame-session.hpp"
    Context() {
        engine.effect_renderers.emplace_back();
        engine.rendering_contexts.push_back("effect-renderer", EffectRendererHandle{0});
        engine.sprite_renderers.emplace_back();
    }
};
struct SdlContext : Context {
    SDL_GPUDevice* device = nullptr;
    SDL_Window* window = nullptr;
    SDL_GPUTextureFormat swapchain_format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
    SDL_GPUTexture* color = nullptr;
    SDL_GPUTexture* resolve = nullptr;
    SDL_GPUTexture* swapchain = nullptr;
    std::uint32_t color_width = 0, color_height = 0;
    bool capture_run = false, capture_frame = false;
    SdlGpuCommand command{nullptr};
    SdlFramePresentation presentation;
    std::vector<SDL_GPUTexture*> render_textures;
    std::unique_ptr<GpuBufferUploadBatch> buffer_uploads =
        std::make_unique<GpuBufferUploadBatch>(device);
};
struct DawnContext : Context {
    DawnDevice state;
    WGPUSurfaceTexture surface_texture{};
    DawnTexture surface;
    DawnTextureView surface_view;
    WGPUTextureView msaa_view = &dawn_msaa_view;
    DawnCommandEncoder encoder;
    DawnFramePresentation presentation;
    std::vector<WGPUTextureView> render_texture_views;
    std::vector<WGPUTexture> render_textures;
    int mips = 0;
};
#include "SdlEffect.hpp"
#include "SdlSprite.hpp"
#include "DawnEffect.hpp"
#include "DawnSprite.hpp"
} // namespace bbl::pal

using namespace bbl;
using namespace bbl::pal;

void reset_observations() {
    sdl_targets.clear();
    dawn_targets.clear();
    blits.clear();
    readbacks = submissions = presentations = 0;
    readback_texture = nullptr;
}

template <typename Renderer> void configure(Renderer& renderer, bool capture) {
    renderer.frame_options.screenshot_frame = 1;
    if (capture)
        renderer.frame_options.screenshot_path = "capture.png";
    renderer.passes.push_back({SpriteRendererHandle{0}});
}

void check_sdl() {
    for (const bool capture : {false, true})
        for (const unsigned samples : {1u, 4u}) {
            SdlEffect renderer;
            configure(renderer, capture);
            renderer.capture_run = renderer.captures.requested();
            renderer.samples = samples;
            const auto allocated = textures.size();
            for (long frame = 0; frame < 3; ++frame) {
                reset_observations();
                renderer.frame = frame;
                assert(renderer.acquire());
                renderer.synchronize();
                renderer.encode();
                renderer.present();
                assert(textures.size() - allocated ==
                       static_cast<std::size_t>(capture) + (samples > 1));
                SDL_GPUTexture* destination = capture ? renderer.resolve : &swapchain_texture;
                assert(sdl_targets.size() == 1);
                const auto target = sdl_targets.front();
                assert(target.texture == (samples > 1 ? renderer.color : destination));
                assert(target.resolve_texture == (samples > 1 ? destination : nullptr));
                assert(target.store_op ==
                       (samples > 1 ? SDL_GPU_STOREOP_RESOLVE : SDL_GPU_STOREOP_STORE));
                assert(blits.size() == static_cast<std::size_t>(capture));
                if (capture)
                    assert(blits[0].source.texture == renderer.resolve &&
                           blits[0].destination.texture == &swapchain_texture);
                assert(readbacks == static_cast<unsigned>(capture && frame == 1) &&
                       submissions == 1);
                if (readbacks)
                    assert(readback_texture == renderer.resolve);
            }
            if (renderer.color)
                SDL_ReleaseGPUTexture(nullptr, renderer.color);
            if (renderer.resolve)
                SDL_ReleaseGPUTexture(nullptr, renderer.resolve);
        }
    for (bool capture : {false, true}) {
        SdlSprite renderer;
        configure(renderer, capture);
        renderer.capture_run = renderer.captures.requested();
        const auto allocated = textures.size();
        for (long frame = 0; frame < 3; ++frame) {
            reset_observations();
            renderer.frame = frame;
            assert(renderer.acquire());
            renderer.encode();
            renderer.present();
            assert(textures.size() - allocated == static_cast<std::size_t>(capture));
            assert(sdl_targets.size() == 2);
            for (const auto& target : sdl_targets)
                assert(target.texture == (capture ? renderer.color : &swapchain_texture));
            assert(blits.size() == static_cast<std::size_t>(capture));
            assert(readbacks == static_cast<unsigned>(capture && frame == 1) && submissions == 1);
            if (readbacks)
                assert(readback_texture == renderer.color);
        }
        // A sprite's explicit render texture takes precedence over the surface capture target.
        renderer.canvas_only = false;
        renderer.engine.sprite_renderers[0].has_target = true;
        renderer.engine.sprite_renderers[0].target = SpriteRenderTextureHandle{0};
        SDL_GPUTexture explicit_target;
        renderer.render_textures.push_back(&explicit_target);
        reset_observations();
        assert(renderer.acquire());
        renderer.encode();
        renderer.present();
        assert(sdl_targets.size() == 1 && sdl_targets[0].texture == &explicit_target);
        SDL_GPUTexture* previous = renderer.color;
        surface_width += 1;
        assert(renderer.acquire());
        renderer.command.submit();
        assert((renderer.color != previous) == capture);
        if (capture)
            assert(previous->released && renderer.color->info.width == surface_width);
        surface_width -= 1;
        if (renderer.color)
            SDL_ReleaseGPUTexture(nullptr, renderer.color);
    }
}

template <typename Renderer> void check_dawn(bool effect) {
    for (bool capture : {false, true})
        for (unsigned samples : {1u, 4u})
            for (bool ui : {false, true}) {
                Renderer renderer;
                configure(renderer, capture);
                renderer.samples = samples;
                renderer.capture_ui = ui;
                for (long frame = 0; frame < 3; ++frame) {
                    reset_observations();
                    renderer.frame = frame;
                    assert(renderer.acquire());
                    renderer.encode();
                    renderer.present();
                    assert(dawn_targets.size() == (effect ? 1u : 2u));
                    for (const auto& target : dawn_targets) {
                        assert(target.view ==
                               (effect && samples > 1 ? &dawn_msaa_view : &dawn_view));
                        assert(target.resolveTarget ==
                               (effect && samples > 1 ? &dawn_view : nullptr));
                    }
                    assert(readbacks == static_cast<unsigned>(capture && frame == 1));
                    assert(submissions == 1 && presentations == 1);
                    assert(!renderer.encoder && !renderer.surface && !renderer.surface_view);
                }
                if constexpr (std::is_same_v<Renderer, DawnSprite>) {
                    renderer.canvas_only = false;
                    renderer.engine.sprite_renderers[0].has_target = true;
                    renderer.engine.sprite_renderers[0].target = SpriteRenderTextureHandle{0};
                    renderer.render_texture_views.push_back(&dawn_target_view);
                    reset_observations();
                    assert(renderer.acquire());
                    renderer.encode();
                    renderer.present();
                    assert(dawn_targets.size() == 1 && dawn_targets[0].view == &dawn_target_view);
                }
            }
}

template <typename Renderer> void check_registration() {
    Renderer renderer;
    auto& engine = renderer.engine;
    engine.sprite_renderers.emplace_back();
    {
        const std::initializer_list<SpriteRendererHandle> contexts = {SpriteRendererHandle{1},
                                                                      SpriteRendererHandle{0}};
        engine.rendering_contexts.clear();
        for (const auto& context : contexts)
            engine.rendering_contexts.push_back("sprite-renderer", context);
    }
    pass_creations = pass_releases = 0;
    renderer.sync_renderer_passes();
    assert(pass_creations == 2 && pass_releases == 0 && renderer.passes[0].renderer.value == 1);
    renderer.sync_renderer_passes();
    assert(pass_creations == 2 && pass_releases == 0);
    {
        const std::initializer_list<SpriteRendererHandle> contexts = {SpriteRendererHandle{0},
                                                                      SpriteRendererHandle{1}};
        engine.rendering_contexts.clear();
        for (const auto& context : contexts)
            engine.rendering_contexts.push_back("sprite-renderer", context);
    }
    renderer.sync_renderer_passes();
    assert(pass_creations == 4 && pass_releases == 2 && renderer.passes[0].renderer.value == 0);
    engine.rendering_contexts.clear();
    renderer.sync_renderer_passes();
    assert(renderer.passes.empty() && pass_releases == 4);

    engine.sprite_render_textures.emplace_back();
    engine.sprite_render_textures[0].width = 20;
    engine.sprite_render_textures[0].height = 30;
    renderer.sync_render_textures();
    const auto texture = renderer.render_textures[0];
    assert(texture);
    renderer.sync_render_textures();
    assert(renderer.render_textures[0] == texture);
    if constexpr (std::is_same_v<Renderer, SdlSprite>) {
        assert(texture->info.width == 20 && texture->info.height == 30);
        assert(texture->info.usage ==
               (SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER));
    } else {
        assert(renderer.render_texture_views[0]);
        const auto& descriptor = dawn_texture_descriptors.back();
        assert(descriptor.size.width == 20 && descriptor.size.height == 30);
        assert(descriptor.usage ==
               (WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding));
    }
    engine.sprite_render_textures[0].disposed = true;
    renderer.sync_render_textures();
    assert(!renderer.render_textures[0]);
    if constexpr (std::is_same_v<Renderer, SdlSprite>)
        assert(texture->released);
    else
        assert(!renderer.render_texture_views[0] && dawn_released_textures.back() == texture);
}

void check_batched_uploads() {
    const auto first_transfer = transfers.size();
    {
        SdlSprite renderer;
        renderer.engine.sprite_renderers.emplace_back();
        {
            const std::initializer_list<SpriteRendererHandle> contexts = {SpriteRendererHandle{0},
                                                                          SpriteRendererHandle{1}};
            renderer.engine.rendering_contexts.clear();
            for (const auto& context : contexts)
                renderer.engine.rendering_contexts.push_back("sprite-renderer", context);
        }
        for (unsigned frame = 0; frame < 3; ++frame) {
            reset_observations();
            updated_renderers.clear();
            copied_regions = 0;
            renderer.synchronize();
            assert(updated_renderers == std::vector<std::uint32_t>({0, 1}));
            assert(submissions == 1 && copied_regions == 2);
            assert(sprite_buffer.bytes == std::vector<std::uint8_t>({1, 2, 0, 0}));
            assert(transfers.size() == first_transfer + 1 && !transfers.back().released);
        }
        renderer.engine.rendering_contexts.clear();
        reset_observations();
        renderer.synchronize();
        assert(submissions == 0);
    }
    assert(transfers.back().released);
}

void check_batched_creation() {
    reset_observations();
    copied_regions = 0;
    GpuBufferUploadBatch batch{nullptr};
    const std::vector<std::uint8_t> values{1, 2, 3, 4};
    OwnedSdlBuffer first{batch.upload(SDL_GPU_BUFFERUSAGE_VERTEX, values.data(), values.size()),
                         {nullptr}};
    OwnedSdlBuffer second{batch.upload(SDL_GPU_BUFFERUSAGE_INDEX, values.data(), values.size()),
                          {nullptr}};
    assert(submissions == 0 && copied_regions == 0);
    batch.submit();
    assert(submissions == 1 && copied_regions == 2);
    assert(first->bytes == values && second->bytes == values);

    // A UI frame records geometry and multiple newly visible images into its own command.
    SDL_GPUCommandBuffer frame;
    SDL_GPUTexture tile, icon;
    const auto previous = transfers.size();
    const std::vector<std::uint8_t> color{7, 6, 5, 4};
    batch.update(first.get(), color.data(), color.size());
    batch.upload_texture_region(&tile, 0, 0, 1, 1, values);
    batch.upload_texture_region(&icon, 0, 0, 1, 1, color);
    texture_writes.clear();
    batch.record(&frame);
    // The transfer buffer the batch kept from its submit stages all three writes.
    assert(submissions == 1 && transfers.size() == previous && !batch.pending_bytes());
    assert(first->bytes == color && texture_writes.size() == 2);
    assert(texture_writes[0].destination.texture == &tile &&
           std::equal(values.begin(), values.end(), texture_writes[0].bytes.begin()));
    // Each write starts at its own bytes; the kept transfer buffer extends past the last one.
    assert(texture_writes[1].destination.texture == &icon &&
           std::equal(color.begin(), color.end(), texture_writes[1].bytes.begin()));
    batch.submit();
    assert(submissions == 1);

    bool rejected = false;
    try {
        static_cast<void>(batch.upload(SDL_GPU_BUFFERUSAGE_VERTEX, nullptr, values.size()));
    } catch (const std::runtime_error&) {
        rejected = true;
    }
    assert(rejected && buffers.back().released);
    const auto count = buffers.size();
    rejected = false;
    try {
        static_cast<void>(
            batch.upload(SDL_GPU_BUFFERUSAGE_VERTEX, nullptr,
                         static_cast<std::size_t>(std::numeric_limits<Uint32>::max()) + 1));
    } catch (const std::runtime_error&) {
        rejected = true;
    }
    assert(rejected && buffers.size() == count);
}

void check_staged_storage_writes() {
    reset_observations();
    copied_regions = 0;
    auto* device = reinterpret_cast<SDL_GPUDevice*>(1);
    GpuBufferUploadBatch batch{device};
    const std::array<std::uint8_t, 4> first{1, 2, 3, 4}, second{5, 6, 7, 8};
    SDL_GPUBufferCreateInfo info{};
    info.size = 4;
    SdlStorageBuffer storage{device}, released{device};
    storage.buffer = SDL_CreateGPUBuffer(device, &info);
    released.buffer = SDL_CreateGPUBuffer(device, &info);
    storage.byte_length = released.byte_length = 4;
    SDL_GPUCommandBuffer command;
    {
        const SdlStagedStorageWrites staged{batch};
        storage.write_buffer_bytes(0, first);
        released.write_buffer_bytes(0, first);
        released.destroy();
        assert(submissions == 0);
        // The next command buffer submits the staged writes first, without the released one.
        assert(SdlGpuCommand{&command}.submit());
        assert(submissions == 2 && copied_regions == 1 &&
               storage.buffer->bytes == std::vector<std::uint8_t>(first.begin(), first.end()));
        // Submitting the staged batch itself uploads its writes once.
        storage.write_buffer_bytes(0, second);
        batch.submit();
        assert(submissions == 3 && copied_regions == 2);
    }
    assert(!SdlStagedWrites::batch_for(device));
}

void check_texture_writes() {
    texture_uploads_enabled = true;
    texture_writes.clear();
    auto* device = reinterpret_cast<SDL_GPUDevice*>(1);
    SDL_GPUTexture texture;
    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    std::vector<OwnedSdlTransfer> leases;
    const std::array<std::uint8_t, 16> block{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15};
    // A block-compressed tail has padded transfer strides and a smaller logical destination.
    SdlCopyTextureDestination compressed{device, copy, {&texture, 3, 4, 0, 0, 0, 0, 0, 1},
                                         leases, 4,    4};
    SdlGpuWriteDevice{device}.write_texture(compressed, block, {}, {3, 2, 1});
    // Independent face/mip writes stay in the caller's single copy pass.
    SdlCopyTextureDestination face{device, copy, {&texture, 1, 5, 0, 0, 0, 0, 0, 1}, leases};
    SdlGpuWriteDevice{device}.write_texture(face, block, {}, {2, 2, 1});
    SdlCopyTextureDestination flipped{device, copy, {&texture, 0, 2, 0, 0, 0, 0, 0, 1}, leases, 0,
                                      0,      8};
    SdlGpuWriteDevice{device}.write_texture(flipped, block, {}, {2, 2, 1});
    assert(leases.size() == 3 && texture_writes.size() == 3);
    for (const auto& lease : leases)
        assert(!lease->released);
    const auto& first = texture_writes[0];
    assert(first.destination.mip_level == 3 && first.destination.layer == 4);
    assert(first.destination.w == 3 && first.destination.h == 2 && first.pixels == 4 &&
           first.rows == 4);
    assert(first.bytes == std::vector<std::uint8_t>(block.begin(), block.end()));
    assert(texture_writes[1].destination.mip_level == 1 &&
           texture_writes[1].destination.layer == 5);
    assert(texture_writes[1].pixels == 2 && texture_writes[1].rows == 2);
    assert((texture_writes[2].bytes ==
            std::vector<std::uint8_t>{8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7}));
    copy.end();
    assert(command.submit());
    leases.clear();
    texture_uploads_enabled = false;
}

int main() {
    check_sdl();
    check_dawn<DawnEffect>(true);
    check_dawn<DawnSprite>(false);
    check_registration<SdlSprite>();
    check_registration<DawnSprite>();
    check_batched_uploads();
    check_batched_creation();
    check_staged_storage_writes();
    check_texture_writes();
    surface_available = false;
    SdlEffect sdl_effect;
    SdlSprite sdl_sprite;
    DawnEffect dawn_effect;
    DawnSprite dawn_sprite;
    assert(!sdl_effect.acquire() && !sdl_sprite.acquire() && !dawn_effect.acquire() &&
           !dawn_sprite.acquire());
}
