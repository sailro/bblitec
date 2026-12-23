#pragma once

// The fullscreen-effect pass on SDL_GPU.
//
// An `EffectRenderer` is a rendering CONTEXT on the engine, not a renderer of
// its own — the same shape a `SpriteRenderer` has, and for the same reason:
// upstream's frame loop walks `engine._renderingContexts` and each one records
// into the frame the loop owns. So this header holds only the context's two
// half, and the window, the device and the loop stay with whoever drives the
// frame:
//
//   `record_effect_pass` — `_record`: bind and draw three vertices into a
//                          render pass the caller already opened, so the caller
//                          decides the target and whether it clears.
//
// There is no `_update` half on this backend. SDL_GPU pushes uniform data on
// the command buffer rather than into a buffer of its own, so the write has to
// happen inside the record; Dawn owns a buffer and therefore has the pin's
// second half for real.
//
// The frame-graph task draws through the same pair, which is what keeps the
// two entry points upstream ships from being two implementations here.
//
// SDL_GPU only; Dawn owns the same two halves in `pal_dawn_effect.hpp`.

#include <bblite/runtime.hpp>
#include <bblite/upstream/effect_variants.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <utility>
#include <stdexcept>
#include <string>
#include <vector>

#include <SDL3/SDL.h>
#include <SDL3/SDL_gpu.h>

#include "pal_gpu_targets.hpp"
#include "pal_sdl_gpu_commands.hpp"
#include "pal_sdl_gpu_shared.hpp"
#include "pal_effect_pixels.hpp"

namespace bbl::pal {

/**
 * Compiled pipeline and sidecar reflection for one `(variant, format, samples)` key.
 * Pure PSO state with no texture bindings or command submissions, so it can be built
 * in parallel during setup and cached across frame-graph resizes.
 */
struct EffectPipelineEntry {
    std::uint32_t variant = 0;
    SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
    std::uint32_t samples = 1;
    OwnedSdlPipeline pipeline;
    PinnedStageSlots fragment_slots;
    bool has_uniform_block = false;
    std::uint32_t uniform_bytes = 0;
};

/** One `EffectWrapper` as GPU state, for one target signature. */
struct EffectResources {
    std::shared_ptr<const EffectPipelineEntry> compiled;
    /** Sampled images in compiled binding order; images borrow from texture_images. */
    std::vector<SDL_GPUTextureSamplerBinding> textures;
    EffectTextureImages<OwnedSdlTexture> texture_images;
    std::unique_ptr<GpuBufferUploadBatch> pixel_uploads;
    /**
     * Positions in `textures` a render target or a CSM receiver texture fills
     * at record time, by binding number.
     */
    std::vector<std::pair<std::size_t, std::uint32_t>> per_draw_textures;
    /** `textures` with those positions filled, rewritten in place at each record. */
    mutable std::vector<SDL_GPUTextureSamplerBinding> bound_textures;
    /**
     * Whether the compiled fragment kept a uniform block at all — the
     * sidecar's answer, not the WGSL's: a block the caller's body never reads
     * does not survive Tint. It is the only block a stage can declare, so
     * surviving means slot zero.
     */
    bool has_uniform_block = false;
    /** The declared block's byte size from the variant table, so a push
     *  that would underfill it refuses instead (the Dawn twin's check). */
    std::uint32_t uniform_bytes = 0;

    [[nodiscard]] SDL_GPUGraphicsPipeline* pipeline_handle() const noexcept {
        return compiled ? compiled->pipeline.get() : nullptr;
    }
};

/** Look up a cached effect pipeline by `(variant, format, samples)`. */
inline std::shared_ptr<const EffectPipelineEntry>
find_cached_effect_pipeline(const std::vector<std::shared_ptr<const EffectPipelineEntry>>& cache,
                            std::uint32_t variant, SDL_GPUTextureFormat format,
                            std::uint32_t samples) {
    for (const auto& entry : cache) {
        if (entry && entry->variant == variant && entry->format == format &&
            entry->samples == samples) {
            return entry;
        }
    }
    return {};
}

inline void release_effect_resources(SDL_GPUDevice*, EffectResources&) noexcept;
using EffectPass = OwnedGpuRecord<EffectResources, std::remove_pointer_t<SDL_GPUDevice*>,
                                  release_effect_resources>;

/** Upload factory pixels (2D or 3D) or the already-rounded texel of a solid texture. */
inline OwnedSdlTexture upload_effect_image(SDL_GPUDevice* device, const EffectTextureSlot& slot) {
    if (slot.pixels_texture) {
        const auto& texture = *slot.pixels_texture;
        const SDL_GPUTextureFormat format = texture.srgb ? SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB
                                                         : SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
        if (texture.depth)
            return OwnedSdlTexture{upload_3d_texture(device, texture.rgba.data(),
                                                     texture.rgba.size(), texture.width,
                                                     texture.height, *texture.depth, format,
                                                     "SDL_CreateGPUTexture effect 3D pixels"),
                                   {device}};
        return OwnedSdlTexture{upload_2d_texture(device, texture.rgba.data(), texture.rgba.size(),
                                                 texture.width, texture.height, format,
                                                 "SDL_CreateGPUTexture effect pixels"),
                               {device}};
    }
    return OwnedSdlTexture{upload_2d_texture(device, slot.texture.texel.data(),
                                             slot.texture.texel.size(), 1, 1,
                                             SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM,
                                             "SDL_CreateGPUTexture effect solid"),
                           {device}};
}

/**
 * Build the pass for one wrapper against one target signature.
 *
 * The pin caches a pipeline per `targetSignatureKey`, so the format and the
 * sample count belong to the pipeline rather than to the wrapper; a caller
 * that draws one effect into two targets builds two passes.
 */
/**
 * Compile only the pipeline and reflection for `(variant, format, samples)`.
 * Thread-safe against `device` (no command-buffer submission or texture upload).
 */
inline std::shared_ptr<const EffectPipelineEntry>
create_effect_pipeline_entry(SDL_GPUDevice* device, std::uint32_t variant,
                             SDL_GPUTextureFormat format, std::uint32_t samples) {
    const upstream::EffectVariantEntry& entry = upstream::effect_variants.at(variant);
    auto compiled = std::make_shared<EffectPipelineEntry>();
    compiled->variant = variant;
    compiled->format = format;
    compiled->samples = samples;
    // What the compiled stage kept, from the sidecar the shader step wrote
    // beside it -- the same authority the composed material families bind
    // through. Counting the descriptor's own rows instead would over-count a
    // binding the caller's body never samples, and SDL_GPU takes both
    // samplers and uniform buffers by dense slot.
    PinnedStage fragment =
        load_pinned_stage(device, std::string(entry.fragment_stem), SDL_GPU_SHADERSTAGE_FRAGMENT);
    compiled->has_uniform_block = !fragment.slots.uniforms.empty();
    // The declared block's size, from the same variant table the Dawn
    // side sizes its buffer with.
    for (std::size_t index = 0; index < entry.binding_count; ++index) {
        const upstream::EffectVariantBinding& binding =
            upstream::effect_variant_bindings.at(entry.first_binding + index);
        if (binding.kind == upstream::EffectBindingKind::uniform) {
            compiled->uniform_bytes = binding.uniform_bytes;
        }
    }

    // The vertex stage is the pin's own fullscreen triangle: no vertex
    // buffers, no samplers, no uniforms.
    PinnedStage vertex =
        load_pinned_stage(device, std::string(entry.vertex_stem), SDL_GPU_SHADERSTAGE_VERTEX);

    SDL_GPUColorTargetDescription color{};
    color.format = format;
    // `blend: options.blend`.
    if (entry.blend_enabled)
        color.blend_state = blend_state_from(entry.blend);
    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vertex.shader.get();
    info.fragment_shader = fragment.shader.get();
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    // The caller's actual count, translated — not collapsed to 4: the
    // Dawn twin passes the value through, and a gated task count must
    // match the texture it renders into.
    info.multisample_state.sample_count = gpu_sample_count_from(samples);
    info.target_info.num_color_targets = 1;
    info.target_info.color_target_descriptions = &color;
    info.target_info.has_depth_stencil_target = false;
    compiled->pipeline =
        OwnedSdlPipeline{create_sdl_gpu_graphics_pipeline(device, vertex.shader, &info), {device}};
    vertex.shader.reset();
    fragment.shader.reset();
    if (!compiled->pipeline)
        gpu_error("SDL_CreateGPUGraphicsPipeline effect");
    compiled->fragment_slots = std::move(fragment.slots);
    return compiled;
}

/**
 * Batches multiple static 2D/3D/solid effect texture uploads into one SDL_GPU
 * command buffer and copy pass so setup avoids per-texture synchronous submits.
 */
class SdlEffectImageUploadBatch {
public:
    explicit SdlEffectImageUploadBatch(SDL_GPUDevice* device) noexcept : device_(device) {}
    SdlEffectImageUploadBatch(const SdlEffectImageUploadBatch&) = delete;
    SdlEffectImageUploadBatch& operator=(const SdlEffectImageUploadBatch&) = delete;

    OwnedSdlTexture upload(const EffectTextureSlot& slot) {
        if (slot.pixels_texture) {
            const auto& texture = *slot.pixels_texture;
            const SDL_GPUTextureFormat format = texture.srgb
                                                    ? SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB
                                                    : SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
            if (texture.depth) {
                return stage(SDL_GPU_TEXTURETYPE_3D, format, texture.width, texture.height,
                             *texture.depth, texture.rgba.data(), texture.rgba.size(),
                             "SDL_CreateGPUTexture effect 3D pixels");
            }
            return stage(SDL_GPU_TEXTURETYPE_2D, format, texture.width, texture.height, 1u,
                         texture.rgba.data(), texture.rgba.size(),
                         "SDL_CreateGPUTexture effect pixels");
        }
        return stage(SDL_GPU_TEXTURETYPE_2D, SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, 1u, 1u, 1u,
                     slot.texture.texel.data(), slot.texture.texel.size(),
                     "SDL_CreateGPUTexture effect solid");
    }

    void submit() {
        if (!command_)
            return;
        copy_pass_.end();
        if (!command_.submit())
            gpu_error("SDL_SubmitGPUCommandBuffer effect image batch");
        transfers_.clear();
    }

private:
    OwnedSdlTexture stage(SDL_GPUTextureType type, SDL_GPUTextureFormat format, std::uint32_t width,
                          std::uint32_t height, std::uint32_t depth, const void* bytes,
                          std::size_t byte_size, const char* label) {
        if (!bytes && byte_size)
            throw std::runtime_error("SDL effect texture write has no source bytes.");
        SDL_GPUTextureCreateInfo tex_info{};
        tex_info.type = type;
        tex_info.format = format;
        tex_info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
        tex_info.width = width;
        tex_info.height = height;
        tex_info.layer_count_or_depth = depth;
        tex_info.num_levels = 1;
        tex_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
        OwnedSdlTexture texture{SDL_CreateGPUTexture(device_, &tex_info), {device_}};
        if (!texture)
            gpu_error(label);
        if (byte_size > 0) {
            if (!command_) {
                command_ = SdlGpuCommand{SDL_AcquireGPUCommandBuffer(device_)};
                if (!command_)
                    gpu_error("SDL_AcquireGPUCommandBuffer effect image batch");
                copy_pass_ = SdlCopyPass{SDL_BeginGPUCopyPass(command_)};
                if (!copy_pass_)
                    gpu_error("SDL_BeginGPUCopyPass effect image batch");
            }
            SDL_GPUTransferBufferCreateInfo tb_info{};
            tb_info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
            tb_info.size = gpu_u32(byte_size);
            OwnedSdlTransfer transfer{SDL_CreateGPUTransferBuffer(device_, &tb_info), {device_}};
            if (!transfer)
                gpu_error("SDL_CreateGPUTransferBuffer effect image batch");
            void* mapped = SDL_MapGPUTransferBuffer(device_, transfer.get(), false);
            if (!mapped)
                gpu_error("SDL_MapGPUTransferBuffer effect image batch");
            std::memcpy(mapped, bytes, byte_size);
            SDL_UnmapGPUTransferBuffer(device_, transfer.get());
            SDL_GPUTextureTransferInfo src{};
            src.transfer_buffer = transfer.get();
            src.offset = 0;
            src.pixels_per_row = width;
            src.rows_per_layer = height;
            SDL_GPUTextureRegion dst{};
            dst.texture = texture.get();
            dst.w = width;
            dst.h = height;
            dst.d = depth;
            SDL_UploadToGPUTexture(copy_pass_, &src, &dst, false);
            transfers_.push_back(std::move(transfer));
        }
        return texture;
    }

    SDL_GPUDevice* device_ = nullptr;
    std::vector<OwnedSdlTransfer> transfers_;
    SdlGpuCommand command_{nullptr};
    SdlCopyPass copy_pass_{nullptr};
};

/** True when every fragment texture slot referenced by `compiled` is already set on `wrapper`. */
[[nodiscard]] inline bool effect_pass_bindings_ready(const EffectWrapperRecord& wrapper,
                                                     const EffectPipelineEntry& compiled) {
    const PinnedStageSlots& fragment_slots = compiled.fragment_slots;
    for (const std::string& name : fragment_slots.textures) {
        const auto declared =
            std::find_if(fragment_slots.bindings.begin(), fragment_slots.bindings.end(),
                         [&](const PinnedStageBinding& binding) { return binding.name == name; });
        if (declared == fragment_slots.bindings.end())
            return false;
        const bool found = std::any_of(wrapper.textures.begin(), wrapper.textures.end(),
                                       [&](const EffectTextureSlot& slot) {
                                           return slot.binding == declared->binding && slot.set;
                                       });
        if (!found)
            return false;
    }
    return true;
}

/** Build an `EffectPass` from an already-compiled pipeline entry and bind its textures. */
inline EffectPass
create_effect_pass_from_pipeline(SDL_GPUDevice* device, const Engine& engine,
                                 EffectWrapperHandle handle,
                                 std::shared_ptr<const EffectPipelineEntry> compiled,
                                 SdlEffectImageUploadBatch* upload_batch = nullptr) {
    const EffectWrapperRecord& wrapper = handle_at(engine.effect_wrappers, handle);
    EffectPass pass{device};
    pass.has_uniform_block = compiled->has_uniform_block;
    pass.uniform_bytes = compiled->uniform_bytes;
    const PinnedStageSlots& fragment_slots = compiled->fragment_slots;
    pass.compiled = std::move(compiled);

    // The textures the caller set, in the order the sidecar kept them: the
    // sidecar names each binding's number, and a texture the body never
    // samples does not survive to the compiled stage. The lookup and its
    // not-set refusal are the shared `effect_texture_slot`.
    for (const std::string& name : fragment_slots.textures) {
        const auto declared =
            std::find_if(fragment_slots.bindings.begin(), fragment_slots.bindings.end(),
                         [&](const PinnedStageBinding& binding) { return binding.name == name; });
        if (declared == fragment_slots.bindings.end())
            throw std::runtime_error("Effect texture '" + name + "' has no declared binding.");
        const EffectTextureSlot& slot = effect_texture_slot(wrapper, declared->binding);
        const auto image = pass.texture_images.add(
            engine, slot, pass.textures.size(), [&](const EffectTextureSlot& current) {
                return upload_batch ? upload_batch->upload(current)
                                    : upload_effect_image(device, current);
            });
        pass.textures.push_back(
            {image ? image->get() : nullptr,
             create_texture_sampler(device, effect_slot_sampler(engine, slot))});
        if (effect_slot_binds_per_draw(slot))
            pass.per_draw_textures.emplace_back(pass.textures.size() - 1, slot.binding);
    }
    return pass;
}

inline EffectPass create_effect_pass(SDL_GPUDevice* device, const Engine& engine,
                                     EffectWrapperHandle handle, SDL_GPUTextureFormat format,
                                     std::uint32_t samples) {
    const EffectWrapperRecord& wrapper = handle_at(engine.effect_wrappers, handle);
    return create_effect_pass_from_pipeline(
        device, engine, handle,
        create_effect_pipeline_entry(device, wrapper.variant, format, samples));
}

inline void release_effect_resources([[maybe_unused]] SDL_GPUDevice* device,
                                     EffectResources& pass) noexcept {
    pass.texture_images.release_bindings([&](std::size_t position) {
        if (position < pass.textures.size())
            pass.textures[position].texture = nullptr;
    });
    release_sprite_fragment_textures(device, pass.textures);
    pass.compiled.reset();
    pass = EffectResources{};
}

inline void release_effect_pass(SDL_GPUDevice*, EffectPass& pass) { pass.reset(); }

/** Refresh texture bindings and submit pixel writes before beginning the render pass. */
inline void upload_effect_pixels(SDL_GPUDevice* device, const Engine& engine, EffectPass& pass,
                                 EffectWrapperHandle handle) {
    const auto& wrapper = handle_at(engine.effect_wrappers, handle);
    pass.texture_images.refresh(
        engine, wrapper,
        [&](const EffectTextureSlot& slot) { return upload_effect_image(device, slot); },
        [&](std::size_t position, const EffectTextureSlot& slot,
            const std::shared_ptr<OwnedSdlTexture>& image) {
            auto& binding = pass.textures.at(position);
            const auto sampler = create_texture_sampler(device, effect_slot_sampler(engine, slot));
            SDL_ReleaseGPUSampler(device, binding.sampler);
            binding = {image ? image->get() : nullptr, sampler};
            std::erase_if(pass.per_draw_textures,
                          [&](const auto& entry) { return entry.first == position; });
            if (effect_slot_binds_per_draw(slot))
                pass.per_draw_textures.emplace_back(position, slot.binding);
        });
    pass.texture_images.upload_writes([&](OwnedSdlTexture& image,
                                          std::span<const std::uint8_t> texels,
                                          PixelsTexels::Region region) {
        if (!pass.pixel_uploads)
            pass.pixel_uploads = std::make_unique<GpuBufferUploadBatch>(device);
        pass.pixel_uploads->upload_texture_region(image.get(), region.x, region.y, region.width,
                                                  region.height, texels);
    });
    if (pass.pixel_uploads)
        pass.pixel_uploads->submit();
}

/** A frame graph's render-target texture for an effect binding. */
using EffectRenderTextureSource = std::function<SDL_GPUTexture*(const RenderTextureRef&)>;
/**
 * A scene's CSM receiver texture (`getCsmReceiverTexture`) for an effect
 * binding: its depth array with its own comparison sampler, which the pin
 * binds to the sampler naming it (`textureSlot.texture.sampler`).
 */
using EffectCsmTextureSource = std::function<SDL_GPUTextureSamplerBinding(ShadowGeneratorHandle)>;

/** `_record`: the pin's own three-vertex draw, into an already-open pass. */
inline void record_effect_pass(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* render_pass,
                               const Engine& engine, const EffectPass& pass,
                               EffectWrapperHandle handle,
                               const EffectRenderTextureSource& render_texture = {},
                               const EffectCsmTextureSource& csm_texture = {}) {
    SDL_BindGPUGraphicsPipeline(render_pass, pass.pipeline_handle());
    const EffectWrapperRecord& wrapper = handle_at(engine.effect_wrappers, handle);
    if (pass.has_uniform_block && !wrapper.uniform_values.empty()) {
        // The symmetric size validation (shared GPU helpers): a short
        // push leaves a stale tail behind the declared size.
        require_effect_uniform_size(wrapper, pass.uniform_bytes);
        push_stage_uniform(command, 0, wrapper.uniform_values.data(),
                           wrapper.uniform_values.size() * sizeof(float));
    }
    if (!pass.textures.empty()) {
        // The bind group reads each render target's and shadow map's current
        // texture, so a rebuilt one (resize) is what the next draw samples.
        const std::vector<SDL_GPUTextureSamplerBinding>* textures = &pass.textures;
        if (!pass.per_draw_textures.empty()) {
            pass.bound_textures = pass.textures;
            textures = &pass.bound_textures;
        }
        for (const auto& [index, binding] : pass.per_draw_textures) {
            const EffectTextureSlot& slot = effect_texture_slot(wrapper, binding);
            if (slot.render_texture) {
                if (!render_texture)
                    throw std::runtime_error(
                        "An effect renderer samples render-target textures only in a frame graph.");
                pass.bound_textures[index].texture = render_texture(*slot.render_texture);
            } else if (slot.csm_texture) {
                if (!csm_texture)
                    throw std::runtime_error("An effect renderer samples a CSM receiver texture "
                                             "only in a scene's frame graph.");
                pass.bound_textures[index] = csm_texture(*slot.csm_texture);
            } else {
                throw std::runtime_error(
                    "An effect binding changed texture kind after its first draw.");
            }
        }
        SDL_BindGPUFragmentSamplers(render_pass, 0, textures->data(),
                                    static_cast<Uint32>(textures->size()));
    }
    SDL_DrawGPUPrimitives(render_pass, 3, 1, 0, 0);
}

/**
 * `EffectRenderTask.execute`'s draw into its already-open pass over a `target_width` x
 * `target_height` target (`effect_task_draw`): under its scissor, or none.
 */
inline void record_effect_task_pass(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* render_pass,
                                    const Engine& engine, const EffectPass& pass,
                                    const FrameTaskRecord& task, std::uint32_t target_width,
                                    std::uint32_t target_height,
                                    const EffectRenderTextureSource& render_texture,
                                    const EffectCsmTextureSource& csm_texture = {}) {
    const EffectTaskDraw draw = effect_task_draw(task, target_width, target_height);
    if (!draw.draws)
        return;
    set_pass_scissor(render_pass, draw.scissor);
    record_effect_pass(command, render_pass, engine, pass, task.effect.effect, render_texture,
                       csm_texture);
}

} // namespace bbl::pal
