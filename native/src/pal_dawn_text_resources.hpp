#pragma once

#include "pal_gpu_frame.hpp"
#include <bblite/text.hpp>

#include <webgpu/webgpu.h>
#include "pal_gpu_text_resources.hpp"
#include "pal_text_resources.hpp"
#include "pal_dawn_formats.hpp"
#include "pal_dawn_resources.hpp"

#include <memory>
#include <span>
#include <utility>

namespace bbl::pal {

struct DawnTextDevice {
    WGPUDevice device = nullptr;
    WGPUQueue queue = nullptr;
    GpuLeaseRetirement resources;
    TextGpuCapture capture;

    void retire() noexcept {
        resources.retire();
        device = nullptr;
        queue = nullptr;
    }
};

/** A text object (`DawnLease`), whose capture record releases with it. */
template <class Handle, auto Release, auto Destroy = nullptr>
using DawnTextLease = DawnLease<DawnTextDevice, Handle, Release, Destroy>;

using DawnTextBufferLease = DawnTextLease<WGPUBuffer, wgpuBufferRelease, wgpuBufferDestroy>;
using DawnTextTextureLease = DawnTextLease<WGPUTexture, wgpuTextureRelease, wgpuTextureDestroy>;
using DawnTextViewLease = DawnTextLease<WGPUTextureView, wgpuTextureViewRelease>;
using DawnTextGroupLease = DawnTextLease<WGPUBindGroup, wgpuBindGroupRelease>;
using DawnTextLayoutLease = DawnTextLease<WGPUBindGroupLayout, wgpuBindGroupLayoutRelease>;
using DawnTextPipelineLease = DawnTextLease<WGPURenderPipeline, wgpuRenderPipelineRelease>;

template <class Lease, class Handle>
std::shared_ptr<Lease> retain_dawn_text_resource(const std::shared_ptr<DawnTextDevice>& owner,
                                                 Handle handle, std::string_view role = {},
                                                 std::size_t bytes = 0, std::size_t width = 0,
                                                 std::size_t rows = 0) {
    return retain_text_gpu_lease<Lease>(
        owner, handle, []() { throw std::runtime_error("Text GPU resource creation failed."); },
        role, bytes, width, rows);
}

/** `GPUBuffer`. */
struct DawnTextGpuBuffer final : GpuObject {
    const void* device_identity() const override { return lease->owner->queue; }
    std::shared_ptr<DawnTextBufferLease> lease;
    void destroy() override { lease->destroy(); }
    std::optional<std::size_t> buffer_capacity() const override { return gpu_size(size); }
    void write_buffer_bytes(std::size_t offset, std::span<const std::uint8_t> bytes) override {
        write_dawn_gpu_buffer(lease->owner->queue, lease->get(), offset, bytes);
        lease->owner->capture.write(lease->capture_id, offset, bytes);
    }
};
/** `GPUTextureView`: one per `createView()`, as the pin creates them. */
struct DawnTextGpuView final : GpuObject {
    std::shared_ptr<DawnTextViewLease> lease;
    /** The texture the view reads, kept alive by the view as WebGPU does. */
    std::shared_ptr<DawnTextTextureLease> texture;
    /** A swapchain or capture target the frame owns. */
    WGPUTextureView target = nullptr;
    /** The page canvas's viewport in a frame target (`PageCanvas::viewport`). */
    std::optional<PixelViewport> page;
    WGPUTextureView get() const { return lease ? lease->get() : target; }
};
/** `GPUTexture`. */
struct DawnTextGpuTexture final : GpuObject {
    explicit DawnTextGpuTexture(std::size_t texel) : texel_bytes(texel) {}
    const void* device_identity() const override { return lease->owner->queue; }
    std::shared_ptr<DawnTextTextureLease> lease;
    const std::size_t texel_bytes;
    void write_texture_bytes(std::span<const std::uint8_t> data,
                             const GpuTextureWriteLayout& layout,
                             const GpuWriteExtent& extent) override {
        const auto row_bytes = layout.bytes_per_row.value_or(extent.width * texel_bytes);
        const auto count = static_cast<std::size_t>(row_bytes) * extent.height;
        const auto bytes =
            gpu_bytes(data, static_cast<double>(layout.offset), static_cast<double>(count));
        WGPUTexelCopyTextureInfo target = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
        target.texture = lease->get();
        write_dawn_gpu_texture(lease->owner->queue, target, bytes,
                               {0, row_bytes, layout.rows_per_image.value_or(extent.height)},
                               extent);
        lease->owner->capture.write(lease->capture_id, 0u, bytes);
    }
    void destroy() override { lease->destroy(); }
    GpuHandle create_view() override {
        auto view = std::make_shared<DawnTextGpuView>();
        view->texture = lease;
        view->lease = retain_dawn_text_resource<DawnTextViewLease>(
            lease->owner, create_dawn_texture_view(lease->get(), nullptr), "texture-view");
        return view;
    }
};
/** `GPUBindGroupLayout`, with the composed shader's binding roles. */
struct DawnTextGpuLayout final : GpuObject {
    std::shared_ptr<DawnTextLayoutLease> layout;
    std::vector<std::pair<std::uint32_t, TextBindingRole>> bindings;
};
/** `GPUBindGroup`, holding what it binds. */
struct DawnTextGpuGroup final : GpuObject {
    std::shared_ptr<DawnTextGroupLease> group;
    std::vector<GpuHandle> resources;
    std::vector<TextGpuBindingCapture> bindings;
};
/** `GPURenderPipeline`. */
struct DawnTextGpuPipeline final : GpuObject {
    std::shared_ptr<DawnTextPipelineLease> pipeline;
    TextGpuDrawCapture capture;
};

template <class Object> std::shared_ptr<Object> dawn_text_object(const GpuHandle& handle) {
    return require_text_gpu_object<Object>(handle);
}

/** `GPURenderPassEncoder` over a Dawn render pass. */
struct DawnTextPassEncoder final : GpuEncoder {
    std::shared_ptr<DawnTextDevice> owner;
    WGPURenderPassEncoder pass = nullptr;
    /** A pass `beginRenderPass` opened; a scene pass borrows the frame's. */
    DawnRenderPass owned_pass;
    std::shared_ptr<DawnTextGpuPipeline> current_pipeline;
    std::shared_ptr<DawnTextGpuGroup> current_group;
    std::shared_ptr<DawnTextBufferLease> current_quad, current_instances;

    void set_pipeline(const GpuHandle& handle) override {
        const auto value = dawn_text_object<DawnTextGpuPipeline>(handle);
        wgpuRenderPassEncoderSetPipeline(pass, value->pipeline->get());
        if (owner->capture.enabled())
            current_pipeline = value;
    }
    void set_vertex_buffer(double slot, const GpuHandle& handle) override {
        const auto buffer = dawn_text_object<DawnTextGpuBuffer>(handle);
        const auto index = gpu_u32(gpu_size(slot));
        wgpuRenderPassEncoderSetVertexBuffer(pass, index, buffer->lease->get(), 0u,
                                             WGPU_WHOLE_SIZE);
        if (owner->capture.enabled())
            (index == 0 ? current_quad : current_instances) = buffer->lease;
    }
    void set_bind_group(double index, const GpuHandle& handle) override {
        const auto group = dawn_text_object<DawnTextGpuGroup>(handle);
        wgpuRenderPassEncoderSetBindGroup(pass, gpu_u32(gpu_size(index)), group->group->get(), 0u,
                                          nullptr);
        if (owner->capture.enabled())
            current_group = group;
    }
    void draw(double vertices, double instances, double first_vertex,
              double first_instance) override {
        const TextDrawArgs args =
            decode_text_draw_args(vertices, instances, first_vertex, first_instance);
        wgpuRenderPassEncoderDraw(pass, args.vertices, args.instance_count, args.first_vertex,
                                  args.first_instance);
        if (owner->capture.enabled()) {
            record_text_draw_capture(owner->capture, current_pipeline->capture,
                                     current_pipeline->pipeline->capture_id,
                                     current_group->group->capture_id, current_quad->capture_id,
                                     current_instances->capture_id, current_group->bindings, args);
        }
    }
    void execute_bundles(const js::Array<GpuHandle>& bundles) override {
        replay_text_bundles(*this, bundles);
    }
    void end() override {
        require_owned_text_pass(owned_pass.get() != nullptr);
        wgpuRenderPassEncoderEnd(pass);
        owned_pass.reset();
        pass = nullptr;
    }
};

/** `GPUCommandEncoder` over the frame's Dawn encoder. */
struct DawnTextCommandEncoder final : GpuCommandEncoder {
    std::shared_ptr<DawnTextDevice> owner;
    WGPUCommandEncoder encoder = nullptr;

    GpuEncoderHandle begin_render_pass(const GpuRenderPassDescriptor& descriptor) override {
        const ValidatedTextRenderPass validated = validate_text_render_pass(descriptor);
        const auto view = dawn_text_object<DawnTextGpuView>(validated.color.view);
        WGPURenderPassColorAttachment attachment = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
        attachment.view = view->get();
        if (validated.color.clear_value) {
            const auto& value = *validated.color.clear_value;
            attachment.clearValue = {value.r, value.g, value.b, value.a};
        }
        attachment.loadOp =
            validated.load_op == TextPassLoadOp::clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
        attachment.storeOp = WGPUStoreOp_Store;
        WGPURenderPassDescriptor pass_descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
        pass_descriptor.colorAttachmentCount = 1;
        pass_descriptor.colorAttachments = &attachment;
        auto result = std::make_shared<DawnTextPassEncoder>();
        result->owner = owner;
        result->owned_pass = wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor);
        result->pass = result->owned_pass.get();
        set_pass_viewport(result->pass, view->page);
        return result;
    }
};

/** The WebGPU half of the Dawn text device: objects, writes and bind groups. */
struct DawnTextGpuResources : GpuDevice {
    std::shared_ptr<DawnTextDevice> owner = std::make_shared<DawnTextDevice>();

    DawnTextGpuResources(WGPUDevice device, WGPUQueue queue, bool capture) {
        owner->device = device;
        owner->queue = queue;
        owner->capture = TextGpuCapture(capture);
    }
    const void* device_identity() const override { return owner->queue; }
    ~DawnTextGpuResources() override { owner->retire(); }

    GpuHandle create_buffer(const GpuBufferDescriptor& descriptor) override {
        const auto bytes = gpu_size(descriptor.size);
        WGPUBufferDescriptor info = WGPU_BUFFER_DESCRIPTOR_INIT;
        info.size = bytes;
        // WebGPU's usage bits are Dawn's.
        info.usage = static_cast<WGPUBufferUsage>(gpu_size(descriptor.usage));
        const bool uniform = webgpu_usage_has(descriptor.usage, webgpu_buffer_usage::uniform);
        auto buffer = std::make_shared<DawnTextGpuBuffer>();
        buffer->size = descriptor.size;
        buffer->lease = retain_dawn_text_resource<DawnTextBufferLease>(
            owner, wgpuDeviceCreateBuffer(owner->device, &info),
            uniform ? std::string_view("uniform") : text_resource_role(descriptor.label), bytes);
        return buffer;
    }

    GpuHandle create_texture(const GpuTextureDescriptor& descriptor) override {
        const auto width = gpu_size(descriptor.size.width), rows = gpu_size(descriptor.size.height);
        WGPUTextureDescriptor info = WGPU_TEXTURE_DESCRIPTOR_INIT;
        info.dimension = WGPUTextureDimension_2D;
        info.size = WGPUExtent3D{gpu_u32(width), gpu_u32(rows),
                                 gpu_u32(gpu_size(descriptor.size.depth_or_array_layers))};
        info.format = dawn_named_texture_format(descriptor.format);
        info.usage = static_cast<WGPUTextureUsage>(gpu_size(descriptor.usage));
        auto texture =
            std::make_shared<DawnTextGpuTexture>(webgpu_texel_layout(descriptor.format).bytes);
        texture->lease = retain_dawn_text_resource<DawnTextTextureLease>(
            owner, wgpuDeviceCreateTexture(owner->device, &info),
            text_resource_role(descriptor.label), width * rows * texture->texel_bytes, width, rows);
        return texture;
    }

    GpuHandle create_bind_group(const GpuBindGroupDescriptor& descriptor) override {
        const auto layout_object = dawn_text_object<DawnTextGpuLayout>(descriptor.layout);
        auto group = std::make_shared<DawnTextGpuGroup>();
        std::vector<WGPUBindGroupEntry> entries;
        for (const auto& source : descriptor.entries) {
            WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
            entry.binding = gpu_u32(gpu_size(source.binding));
            TextGpuBindingCapture receipt;
            receipt.binding = entry.binding;
            const auto role =
                std::find_if(layout_object->bindings.begin(), layout_object->bindings.end(),
                             [&](const auto& row) { return row.first == entry.binding; });
            if (role == layout_object->bindings.end())
                throw std::runtime_error("Text bind group entry has no layout binding.");
            receipt.role = text_binding_role_name(role->second);
            if (const auto* binding = std::get_if<GpuBufferBinding>(&source.resource)) {
                const auto buffer = dawn_text_object<DawnTextGpuBuffer>(binding->buffer);
                entry.buffer = buffer->lease->get();
                entry.offset = gpu_size(binding->offset.value_or(0));
                if (binding->size)
                    entry.size = gpu_size(*binding->size);
                receipt.resource = buffer->lease->capture_id;
                group->resources.push_back(buffer);
            } else {
                const auto view =
                    dawn_text_object<DawnTextGpuView>(std::get<GpuHandle>(source.resource));
                entry.textureView = view->get();
                receipt.resource = view->texture ? view->texture->capture_id : 0;
                receipt.view = view->lease ? view->lease->capture_id : 0;
                group->resources.push_back(view);
            }
            entries.push_back(entry);
            if (owner->capture.enabled())
                group->bindings.push_back(std::move(receipt));
        }
        WGPUBindGroupDescriptor info = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        info.layout = layout_object->layout->get();
        info.entryCount = entries.size();
        info.entries = entries.data();
        group->group = retain_dawn_text_resource<DawnTextGroupLease>(
            owner, wgpuDeviceCreateBindGroup(owner->device, &info), "bind-group");
        return group;
    }

    GpuEncoderHandle
    create_render_bundle_encoder(const GpuRenderBundleEncoderDescriptor&) override {
        return std::make_shared<TextBundleRecorder>();
    }
};

} // namespace bbl::pal
