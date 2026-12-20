#pragma once
#include <bblite/features/gpu_retirement.hpp>

#include <bblite/features/compute_buffers.hpp>
#include <bblite/features/compute_mipmaps.hpp>
#include <bblite/features/compute_shaders.hpp>
#include <bblite/features/compute_textures.hpp>
#include <bblite/features/gpu_task_timing.hpp>
#include <bblite/features/storage_readback.hpp>

#include "pal_sdl_gpu_shared.hpp"
#include "pal_sdl_gpu_adapter.hpp"
#include "pal_sdl_gpu_completion.hpp"
#include "pal_offscreen_gpu.hpp"
#if BBLITE_GPU_TASK_TIMING
#include "pal_sdl_gpu_timestamp.hpp"
#endif
#if BBLITE_COMPUTE_SHADERS
#include "pal_sdl_gpu_compute_pipeline.hpp"
#endif
#if BBLITE_COMPUTE_TEXTURES
#include "pal_sdl_gpu_compute_texture.hpp"
#endif
#if BBLITE_COMPUTE_MIPMAPS
#include "pal_sdl_gpu_compute_mipmaps.hpp"
#endif

#if BBLITE_COMPUTE_SHADERS || BBLITE_COMPUTE_MIPMAPS || BBLITE_GPU_TASK_TIMING
#include "pal_sdl_gpu_compute_commands.hpp"
#endif
#if BBLITE_COMPUTE_BUFFERS || BBLITE_GPU_RETIREMENT
#include "pal_sdl_gpu_storage_buffer.hpp"
#endif
#include <bblite/joining_thread.hpp>
#if BBLITE_STORAGE_READBACK
#include "pal_sdl_gpu_storage_readback.hpp"
#endif

namespace bbl::pal {

/** The host retains the device until all producers and image leases end. */
struct SdlOffscreenDevice final : OffscreenDevice {
    SdlGpuDevice* window_device = nullptr;
    std::shared_ptr<SdlWindowRun::Resources> window_resources;
    const void* device_identity() const override { return device; }
    std::optional<GpuAdapterInfo> adapter_info() const override { return info; }
#if BBLITE_GPU_TASK_TIMING
    bool supports_gpu_timestamps() const override {
        return SDL_BBLiteGetGPUTimestampFrequency(device) != 0;
    }
    std::shared_ptr<GpuTimestampQuerySet>
    create_gpu_timestamp_query_set(std::uint32_t count) override {
        return std::make_shared<SdlGpuTimestampQuerySet>(device, count);
    }
    std::shared_ptr<GpuTimestampReadback>
    resolve_gpu_timestamps(const std::shared_ptr<GpuTimestampQuerySet>& queries,
                           std::uint32_t count) override {
        const auto native = std::dynamic_pointer_cast<SdlGpuTimestampQuerySet>(queries);
        if (!native || native->device != device)
            throw std::runtime_error("Timestamp queries belong to a different GPU device.");
        if (active_timestamp_command && active_timestamp_fence) {
            return std::make_shared<SdlGpuTimestampReadback>(
                native, count, active_timestamp_command, active_timestamp_fence);
        }
        return std::make_shared<SdlGpuTimestampReadback>(native, count);
    }
    SDL_GPUCommandBuffer* active_timestamp_command = nullptr;
    std::shared_ptr<OwnedSdlFence> active_timestamp_fence;
#endif
#if BBLITE_COMPUTE_SHADERS || BBLITE_COMPUTE_MIPMAPS || BBLITE_GPU_TASK_TIMING
    void submit_compute_commands(std::span<const ComputeCommand> commands) override {
        submit_sdl_gpu_compute_commands(device, commands);
    }
#endif
#if BBLITE_COMPUTE_MIPMAPS
    std::shared_ptr<ComputeMipmapPipeline>
    prepare_compute_mipmap_pipeline(const std::string&, const std::string&) override {
        return std::make_shared<SdlComputeMipmapPipeline>();
    }
    std::shared_ptr<ComputeMipmapLevel>
    prepare_compute_mipmap_level(const std::shared_ptr<ComputeMipmapPipeline>& pipeline,
                                 const std::shared_ptr<ComputeTextureAllocation>& allocation,
                                 const ComputeTextureDescriptor& descriptor,
                                 std::uint32_t source_mip, std::uint32_t target_mip,
                                 std::uint32_t base_array_layer) override {
        return create_sdl_gpu_compute_mipmap_level(device, pipeline, allocation, descriptor,
                                                   source_mip, target_mip, base_array_layer);
    }
#endif
    explicit SdlOffscreenDevice(SDL_GPUDevice* value)
        : device(value), info(sdl_gpu_adapter_info(value)) {}
#if BBLITE_STORAGE_READBACK
    std::shared_ptr<StorageReadback>
    create_storage_readback(const StorageReadbackDescriptor& descriptor) override {
        return std::make_shared<SdlStorageReadback>(device, descriptor);
    }
#endif
#if BBLITE_COMPUTE_SHADERS
    std::shared_ptr<ComputeGroupLayout>
    create_compute_group_layout(const ComputeGroupLayoutDescriptor& descriptor) override {
        return std::make_shared<SdlComputeGroupLayout>(descriptor);
    }
    std::shared_ptr<ComputePipelineLayout>
    create_compute_pipeline_layout(const ComputePipelineLayoutDescriptor& descriptor) override {
        return std::make_shared<SdlComputePipelineLayout>(descriptor);
    }
    std::shared_ptr<ComputeShaderModule>
    create_compute_shader_module(const ComputeShaderModuleDescriptor& descriptor,
                                 const std::string& artifact) override {
        return std::make_shared<SdlComputeShaderModule>(descriptor, artifact);
    }
    using OffscreenDevice::create_compute_pipeline;
    std::shared_ptr<ComputePipeline>
    create_compute_pipeline(const ComputePipelineDescriptor& descriptor) override {
        return create_sdl_gpu_compute_pipeline(device, descriptor);
    }
    std::shared_ptr<ComputeBindGroup>
    create_compute_bind_group(const ComputeBindGroupDescriptor& descriptor) override {
        return create_sdl_gpu_compute_bind_group(descriptor);
    }
    void dispatch_compute(const ComputeDispatch& dispatch) override {
        dispatch_sdl_gpu_compute(device, dispatch);
    }
#endif
    ComputeShaderLimits compute_shader_limits() const override {
        // SDL validates pipeline resource counts; it exposes no numeric query.
        return {};
    }
#if BBLITE_COMPUTE_BUFFERS
    double minimum_uniform_buffer_offset_alignment() const override {
        // Uniform slices use the portable WebGPU/D3D12 constant-buffer alignment.
        return 256;
    }
    double maximum_storage_buffer_size() const override {
        // SDL exposes the API's Uint32 size range; allocation validates device capacity.
        return static_cast<double>(std::numeric_limits<Uint32>::max());
    }
#endif
#if BBLITE_COMPUTE_BUFFERS || BBLITE_GPU_RETIREMENT
    std::shared_ptr<StorageBufferAllocation>
    create_storage_buffer(const StorageBufferDescriptor& options,
                          std::optional<std::span<const std::uint8_t>> initial) override {
        return create_sdl_gpu_storage_buffer(device, options, initial);
    }
#endif
#if BBLITE_COMPUTE_TEXTURES
    ComputeTextureCapabilities compute_texture_capabilities() const override {
        // SDL exposes format/usage queries, but no numeric texture limits or
        // optional WebGPU feature negotiation. Allocation validates the extent.
        return {};
    }
    void create_compute_texture(const ComputeTextureDescriptor& options,
                                ComputeTextureCreated complete) override {
        create_sdl_gpu_compute_texture(device, options, std::move(complete));
    }
#endif
    std::unique_ptr<OffscreenCompletion>
    notify_submitted_work_done(std::function<void(std::exception_ptr)> complete) override {
        return std::make_unique<SdlSubmissionCompletion>(device, std::move(complete));
    }
    SDL_GPUDevice* device;
    const GpuAdapterInfo info;
};

/** The format of every image a producer publishes to its Window host. */
inline constexpr SDL_GPUTextureFormat sdl_offscreen_image_format =
    SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM;

/** A producer renders on its Window host's shared device, which it never destroys. */
inline void bind_sdl_offscreen_device(OffscreenRun& run, SdlGpuDevice& gpu) {
    auto* shared = dynamic_cast<SdlOffscreenDevice*>(&run.device());
    if (!shared)
        throw std::runtime_error("Offscreen surface does not own an SDL GPU device.");
    gpu.device = shared->device;
    gpu.owns_device = false;
    gpu.swapchain_format = sdl_offscreen_image_format;
}

struct SdlOffscreenImage final : OffscreenImage {
    SdlOffscreenImage(SDL_GPUDevice* owner, std::uint32_t width, std::uint32_t height)
        : device(owner),
          texture(create_frame_texture(
              owner, sdl_offscreen_image_format, SDL_GPU_SAMPLECOUNT_1, width, height,
              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER, 1, true)) {}
    ~SdlOffscreenImage() override { SDL_ReleaseGPUTexture(device, texture); }
    SDL_GPUDevice* device;
    SDL_GPUTexture* texture;
    bool opaque = false;
};

/** Three GPU images, reused only after the presenter releases its GPU fences. */
class SdlOffscreenTarget {
public:
    explicit SdlOffscreenTarget(SDL_GPUDevice* device) : device_(device) {}

    SDL_GPUTexture* acquire(std::uint32_t width, std::uint32_t height, OffscreenRun& run) {
        current_ = images_.acquire(width, height, run, [&](auto w, auto h) {
            return std::make_shared<SdlOffscreenImage>(device_, w, h);
        });
        return current_ ? current_->texture : nullptr;
    }

    void publish(SdlGpuCommand& command, OffscreenRun& run, OwnedSdlFence* out_fence = nullptr,
                 bool opaque = false) {
        if (current_) {
            current_->opaque = opaque;
            current_ = nullptr;
        }
        if (out_fence) {
            out_fence->reset(command.submit_with_fence());
            if (!*out_fence)
                gpu_error("SDL_SubmitGPUCommandBufferAndAcquireFence offscreen");
        } else if (!command.submit()) {
            gpu_error("SDL_SubmitGPUCommandBuffer offscreen");
        }
        // The presenter's submit follows this one on the same device queue.
        images_.publish(run);
    }

private:
    SDL_GPUDevice* device_;
    OffscreenImagePool<SdlOffscreenImage> images_;
    SdlOffscreenImage* current_ = nullptr;
};

} // namespace bbl::pal
