// Backend-agnostic helpers shared by `pal_dawn_text_resources.hpp` and
// `pal_sdl_gpu_text_resources.hpp`: checked handle casts, tracked lease
// retention, render-pass descriptor validation, draw-argument decoding, and
// draw-capture recording.
#pragma once

#include <bblite/text.hpp>
#include "pal_text_resources.hpp"

#include <cstddef>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::pal {

/** Checked cast of a WebGPU text resource handle to a backend object type. */
template <class Object>
inline std::shared_ptr<Object> require_text_gpu_object(const GpuHandle& handle) {
    auto object = std::dynamic_pointer_cast<Object>(handle);
    if (!object) {
        throw std::runtime_error("Text GPU object belongs to another kind or device.");
    }
    return object;
}

/**
 * Allocate, optionally register for GPU capture, and track a text resource
 * lease against its owning text device.
 */
template <class Lease, class Device, class Handle, class OnNull>
inline std::shared_ptr<Lease>
retain_text_gpu_lease(const std::shared_ptr<Device>& owner, Handle handle, OnNull&& on_null,
                      std::string_view role = {}, std::size_t bytes = 0, std::size_t width = 0,
                      std::size_t rows = 0) {
    if (!handle) {
        on_null();
    }
    auto lease = std::make_shared<Lease>();
    lease->owner = owner;
    lease->handle = handle;
    if (owner->capture.enabled() && !role.empty()) {
        lease->capture_id = owner->capture.create_resource(role, bytes, width, rows);
    }
    owner->resources.track(lease);
    return lease;
}

/** Validated color-attachment load operation for a text render pass. */
enum class TextPassLoadOp { clear, load };

/** Validated single-color-attachment text render-pass descriptor view. */
struct ValidatedTextRenderPass {
    const GpuRenderPassColorAttachment& color;
    TextPassLoadOp load_op;
};

/** Validate the single color attachment, load op, and store op of a text render pass. */
inline ValidatedTextRenderPass
validate_text_render_pass(const GpuRenderPassDescriptor& descriptor) {
    if (descriptor.color_attachments.size() != 1 || descriptor.depth_stencil_attachment) {
        throw std::runtime_error("Text render passes have one color attachment and no depth.");
    }
    const auto& color = descriptor.color_attachments[0];
    TextPassLoadOp load_op = TextPassLoadOp::load;
    if (color.load_op == "clear") {
        load_op = TextPassLoadOp::clear;
    } else if (color.load_op == "load") {
        load_op = TextPassLoadOp::load;
    } else {
        throw std::runtime_error("Unmapped text pass load op: " + color.load_op);
    }
    if (color.store_op != "store") {
        throw std::runtime_error("Unmapped text pass store op: " + color.store_op);
    }
    return {color, load_op};
}

/** Validated 32-bit draw call arguments decoded from JS numbers. */
struct TextDrawArgs {
    std::uint32_t vertices = 0;
    std::uint32_t instance_count = 0;
    std::uint32_t first_vertex = 0;
    std::uint32_t first_instance = 0;
};

inline TextDrawArgs decode_text_draw_args(double vertices, double instances, double first_vertex,
                                          double first_instance) {
    return {gpu_u32(gpu_size(vertices)), gpu_u32(gpu_size(instances)),
            gpu_u32(gpu_size(first_vertex)), gpu_u32(gpu_size(first_instance))};
}

/** Record one text draw receipt into `capture` when capture is enabled. */
inline void record_text_draw_capture(TextGpuCapture& capture,
                                     const TextGpuDrawCapture& pipeline_capture,
                                     std::uint64_t pipeline_id, std::uint64_t group_id,
                                     std::uint64_t quad_id, std::uint64_t instances_id,
                                     const std::vector<TextGpuBindingCapture>& bindings,
                                     const TextDrawArgs& args,
                                     std::vector<std::uint8_t> pushed_uniform_bytes = {}) {
    if (!capture.enabled()) {
        return;
    }
    auto receipt = pipeline_capture;
    receipt.pipeline = pipeline_id;
    receipt.group = group_id;
    receipt.quad = quad_id;
    receipt.instances = instances_id;
    receipt.bindings = bindings;
    if (!pushed_uniform_bytes.empty()) {
        receipt.pushed_uniform_bytes = std::move(pushed_uniform_bytes);
    }
    receipt.vertices = args.vertices;
    receipt.instance_count = args.instance_count;
    receipt.first_vertex = args.first_vertex;
    receipt.first_instance = args.first_instance;
    capture.draw(std::move(receipt));
}

/** Refuse ending a borrowed text pass that was not opened via `begin_render_pass`. */
inline void require_owned_text_pass(bool owned) {
    if (!owned) {
        throw std::runtime_error("Text pass encoder does not own its pass.");
    }
}

} // namespace bbl::pal
