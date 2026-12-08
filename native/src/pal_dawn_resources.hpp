#pragma once

#include "pal_dawn_string.hpp"
#include <bblite/runtime.hpp>
#include <bblite/gpu.hpp>
#include <webgpu/webgpu.h>
#include <cstdint>
#include <memory>
#include <optional>
#include <source_location>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

namespace bbl::pal {

/**
 * One native Dawn reference a device owner tracks (`GpuLeaseRetirement`):
 * `destroy()` is WebGPU's, `retire()` releases the reference, and later
 * use refuses. `owner` is the device state its object reads; `capture_id`
 * names the owner's capture record of the object, released with it.
 */
template <class Owner, class Handle, auto Release, auto Destroy = nullptr> struct DawnLease {
    std::shared_ptr<Owner> owner;
    Handle handle = nullptr;
    bool destroyed = false;
    std::uint64_t capture_id = 0;
    DawnLease() = default;
    DawnLease(const DawnLease&) = delete;
    DawnLease& operator=(const DawnLease&) = delete;
    ~DawnLease() { retire(); }
    void destroy() noexcept {
        if constexpr (Destroy != nullptr) {
            if (handle && !destroyed)
                Destroy(handle);
        }
        if constexpr (requires { owner->capture; }) {
            if (!destroyed && capture_id)
                owner->capture.release(capture_id);
        }
        destroyed = true;
    }
    void retire() noexcept {
        destroy();
        if (handle)
            Release(std::exchange(handle, nullptr));
    }
    bool live() const noexcept { return handle && !destroyed; }
    Handle get() const {
        if (!live())
            throw std::runtime_error("A GPU object was destroyed or retired with its device.");
        return handle;
    }
};

/** Terminal Dawn transports; both owned resources and borrowed PAL destinations use them. */
inline void write_dawn_gpu_buffer(WGPUQueue queue, WGPUBuffer buffer, std::size_t offset,
                                  std::span<const std::uint8_t> bytes) {
    if (!buffer || !queue)
        throw std::runtime_error("Dawn buffer write has no resource.");
    wgpuQueueWriteBuffer(queue, buffer, offset, bytes.data(), bytes.size());
}
inline void write_dawn_gpu_texture(WGPUQueue queue, const WGPUTexelCopyTextureInfo& texture,
                                   std::span<const std::uint8_t> bytes,
                                   const GpuTextureWriteLayout& source,
                                   const GpuWriteExtent& extent) {
    if (!texture.texture || !queue)
        throw std::runtime_error("Dawn texture write has no resource.");
    WGPUTexelCopyBufferLayout native{};
    native.offset = source.offset;
    native.bytesPerRow = source.bytes_per_row.value_or(WGPU_COPY_STRIDE_UNDEFINED);
    native.rowsPerImage = source.rows_per_image.value_or(WGPU_COPY_STRIDE_UNDEFINED);
    const WGPUExtent3D dimensions{extent.width, extent.height, extent.depth_or_array_layers};
    wgpuQueueWriteTexture(queue, &texture, bytes.data(), bytes.size(), &native, &dimensions);
}
struct DawnBufferDestination final : GpuObject {
    WGPUQueue queue;
    WGPUBuffer buffer;
    DawnBufferDestination(WGPUQueue owner, WGPUBuffer value) : queue(owner), buffer(value) {}
    const void* device_identity() const override { return queue; }
    void write_buffer_bytes(std::size_t offset, std::span<const std::uint8_t> bytes) override {
        write_dawn_gpu_buffer(queue, buffer, offset, bytes);
    }
};
struct DawnTextureDestination final : GpuObject {
    WGPUQueue queue;
    WGPUTexelCopyTextureInfo texture;
    DawnTextureDestination(WGPUQueue owner, const WGPUTexelCopyTextureInfo& value)
        : queue(owner), texture(value) {}
    const void* device_identity() const override { return queue; }
    void write_texture_bytes(std::span<const std::uint8_t> bytes,
                             const GpuTextureWriteLayout& layout,
                             const GpuWriteExtent& extent) override {
        write_dawn_gpu_texture(queue, texture, bytes, layout, extent);
    }
};
/** A WebGPU device view over Dawn's queue; destinations remain owned by their callers. */
struct DawnGpuDevice : GpuDevice {
    WGPUQueue queue;
    explicit DawnGpuDevice(WGPUQueue value) : queue(value) {}
    const void* device_identity() const override { return queue; }
    using GpuDevice::write_buffer;
    using GpuDevice::write_texture;
    void write_buffer(WGPUBuffer buffer, std::size_t offset, const void* data, std::size_t count) {
        if (!data && count)
            throw std::runtime_error("Dawn buffer write has no source bytes.");
        DawnBufferDestination destination{queue, buffer};
        GpuDevice::write_buffer(destination, offset,
                                {static_cast<const std::uint8_t*>(data), count});
    }
    void write_texture(const WGPUTexelCopyTextureInfo* texture, const void* data, std::size_t count,
                       const WGPUTexelCopyBufferLayout* layout, const WGPUExtent3D* extent) {
        if (!texture || !layout || !extent || (!data && count))
            throw std::runtime_error("Dawn texture write has no descriptor or source bytes.");
        DawnTextureDestination destination{queue, *texture};
        GpuTextureWriteLayout source{static_cast<std::size_t>(layout->offset), {}, {}};
        if (layout->bytesPerRow != WGPU_COPY_STRIDE_UNDEFINED)
            source.bytes_per_row = layout->bytesPerRow;
        if (layout->rowsPerImage != WGPU_COPY_STRIDE_UNDEFINED)
            source.rows_per_image = layout->rowsPerImage;
        GpuDevice::write_texture(destination, {static_cast<const std::uint8_t*>(data), count},
                                 source,
                                 {extent->width, extent->height, extent->depthOrArrayLayers});
    }
};

/** Owns one API reference; raw construction and assignment adopt that reference. */
template <typename Handle, auto Release, auto AddRef = nullptr> class DawnOwned {
public:
    DawnOwned() noexcept = default;
    explicit DawnOwned(Handle handle) noexcept : handle_(handle) {}
    DawnOwned(const DawnOwned&) = delete;
    DawnOwned& operator=(const DawnOwned&) = delete;
    DawnOwned(DawnOwned&& other) noexcept : handle_(other.release()) {}
    DawnOwned& operator=(DawnOwned&& other) noexcept {
        if (this != &other)
            reset(other.release());
        return *this;
    }
    DawnOwned& operator=(Handle handle) noexcept {
        reset(handle);
        return *this;
    }
    ~DawnOwned() { reset(); }

    [[nodiscard]] Handle get() const noexcept { return handle_; }
    operator Handle() const noexcept { return get(); }
    [[nodiscard]] Handle release() noexcept { return std::exchange(handle_, nullptr); }
    [[nodiscard]] DawnOwned retain() const noexcept
        requires(AddRef != nullptr)
    {
        if (handle_)
            AddRef(handle_);
        return DawnOwned{handle_};
    }
    void reset(Handle handle = nullptr) noexcept {
        if (auto previous = std::exchange(handle_, handle))
            Release(previous);
    }

private:
    Handle handle_ = nullptr;
};

using DawnTexture = DawnOwned<WGPUTexture, wgpuTextureRelease, wgpuTextureAddRef>;
using DawnTextureView = DawnOwned<WGPUTextureView, wgpuTextureViewRelease, wgpuTextureViewAddRef>;
using DawnSampler = DawnOwned<WGPUSampler, wgpuSamplerRelease>;
using DawnBuffer = DawnOwned<WGPUBuffer, wgpuBufferRelease>;
using DawnShaderModule = DawnOwned<WGPUShaderModule, wgpuShaderModuleRelease>;
using DawnBindGroup = DawnOwned<WGPUBindGroup, wgpuBindGroupRelease>;
using DawnBindGroupLayout = DawnOwned<WGPUBindGroupLayout, wgpuBindGroupLayoutRelease>;
using DawnPipelineLayout = DawnOwned<WGPUPipelineLayout, wgpuPipelineLayoutRelease>;
using DawnRenderPipeline = DawnOwned<WGPURenderPipeline, wgpuRenderPipelineRelease>;
using DawnOwnedComputePipeline = DawnOwned<WGPUComputePipeline, wgpuComputePipelineRelease>;
using DawnCommandEncoder = DawnOwned<WGPUCommandEncoder, wgpuCommandEncoderRelease>;
using DawnCommandBuffer = DawnOwned<WGPUCommandBuffer, wgpuCommandBufferRelease>;
using DawnRenderPass = DawnOwned<WGPURenderPassEncoder, wgpuRenderPassEncoderRelease>;
using DawnComputePass = DawnOwned<WGPUComputePassEncoder, wgpuComputePassEncoderRelease>;

inline WGPUBindGroupEntry dawn_buffer_entry(std::uint32_t binding, WGPUBuffer buffer,
                                            std::uint64_t size, std::uint64_t offset = 0) {
    WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
    entry.binding = binding;
    entry.buffer = buffer;
    entry.offset = offset;
    entry.size = size;
    return entry;
}

inline WGPUBindGroupEntry dawn_texture_view_entry(std::uint32_t binding, WGPUTextureView view) {
    WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
    entry.binding = binding;
    entry.textureView = view;
    return entry;
}

inline WGPUBindGroupEntry dawn_sampler_entry(std::uint32_t binding, WGPUSampler sampler) {
    WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
    entry.binding = binding;
    entry.sampler = sampler;
    return entry;
}

/**
 * Raises a device request's limits to an engine's `requiredLimits`
 * (`gpu_required_limits`); false when every limit keeps its default.
 */
inline bool request_dawn_limits(WGPULimits& limits, const GpuSupportedLimits& required) {
    bool raised = false;
    if (required.max_buffer_size > gpu_default_limits.max_buffer_size) {
        limits.maxBufferSize = static_cast<std::uint64_t>(required.max_buffer_size);
        raised = true;
    }
    if (required.max_storage_buffer_binding_size >
        gpu_default_limits.max_storage_buffer_binding_size) {
        limits.maxStorageBufferBindingSize =
            static_cast<std::uint64_t>(required.max_storage_buffer_binding_size);
        raised = true;
    }
    if (required.max_compute_workgroups_per_dimension >
        gpu_default_limits.max_compute_workgroups_per_dimension) {
        limits.maxComputeWorkgroupsPerDimension =
            gpu_u32(static_cast<std::size_t>(required.max_compute_workgroups_per_dimension));
        raised = true;
    }
    if (required.max_color_attachment_bytes_per_sample >
        gpu_default_limits.max_color_attachment_bytes_per_sample) {
        limits.maxColorAttachmentBytesPerSample =
            gpu_u32(static_cast<std::size_t>(required.max_color_attachment_bytes_per_sample));
        raised = true;
    }
    return raised;
}

/** Whether a device's limits satisfy an engine's `requiredLimits`. */
inline bool dawn_limits_satisfy(const WGPULimits& limits, const GpuSupportedLimits& required) {
    return static_cast<double>(limits.maxBufferSize) >= required.max_buffer_size &&
           static_cast<double>(limits.maxStorageBufferBindingSize) >=
               required.max_storage_buffer_binding_size &&
           static_cast<double>(limits.maxComputeWorkgroupsPerDimension) >=
               required.max_compute_workgroups_per_dimension &&
           static_cast<double>(limits.maxColorAttachmentBytesPerSample) >=
               required.max_color_attachment_bytes_per_sample;
}

inline void submit_dawn_command(WGPUQueue queue, WGPUCommandBuffer command) {
    wgpuQueueSubmit(queue, 1, &command);
}

struct DawnSampledTexture {
    DawnTexture texture;
    DawnTextureView view;
    DawnSampler sampler;
    std::uint64_t uploaded_version = 0;
    std::shared_ptr<GpuTextureLease> borrowed_image;
};

template <typename Handle>
Handle require_dawn_resource(Handle handle, const char* label,
                             std::source_location site = std::source_location::current()) {
    if (!handle)
        throw GpuTransportError(std::string(label) + " at " + site.file_name() + ":" +
                                std::to_string(site.line()));
    return handle;
}

inline WGPUTextureView
create_dawn_texture_view(WGPUTexture texture, const WGPUTextureViewDescriptor* descriptor,
                         const char* label = "wgpuTextureCreateView",
                         std::source_location site = std::source_location::current()) {
    require_dawn_resource(texture, "texture view source", site);
    return require_dawn_resource(wgpuTextureCreateView(texture, descriptor), label, site);
}

/** Narrows a pass's rasterization to `resolved` (`setScissorRect`), or leaves the whole target. */
inline void set_pass_scissor(WGPURenderPassEncoder pass,
                             const std::optional<PixelViewport>& resolved) {
    if (!resolved.has_value())
        return;
    const PixelViewport& rect = *resolved;
    wgpuRenderPassEncoderSetScissorRect(
        pass, static_cast<std::uint32_t>(rect.x), static_cast<std::uint32_t>(rect.y),
        static_cast<std::uint32_t>(rect.width), static_cast<std::uint32_t>(rect.height));
}

/**
 * Narrows a pass to `resolved`, its viewport and scissor, or leaves it at the whole target (the
 * SDL backend's `set_pass_viewport`): a camera's viewport (`_applyCameraViewport`), or the page
 * viewport a letterboxed page's canvas draws in. Set after the pass begins, as upstream does.
 */
inline void set_pass_viewport(WGPURenderPassEncoder pass,
                              const std::optional<PixelViewport>& resolved) {
    if (!resolved.has_value())
        return;
    const PixelViewport& rect = *resolved;
    wgpuRenderPassEncoderSetViewport(pass, static_cast<float>(rect.x), static_cast<float>(rect.y),
                                     static_cast<float>(rect.width),
                                     static_cast<float>(rect.height), 0.0f, 1.0f);
    set_pass_scissor(pass, rect);
}

/**
 * Opens a sprite or text context's pass over a `width` x `height` frame target: a pass drawing the
 * frame narrows to the page's canvas (`page_canvas`), one drawing a render texture keeps its
 * target. Returns the canvas, whose extent the context lays out and projects in.
 */
inline PageCanvas set_page_canvas_viewport(WGPURenderPassEncoder pass, const Engine& engine,
                                           std::uint32_t width, std::uint32_t height,
                                           bool frame_target) {
    const PageCanvas canvas = page_canvas(engine.ui_page_viewport, width, height);
    if (frame_target)
        set_pass_viewport(pass, canvas.viewport());
    return canvas;
}

} // namespace bbl::pal
