#pragma once
// A pinned GPU program's Dawn layouts from the entries a generated plan
// carries (`PinnedLayoutEntry`), through the WebGPU layout converter. The
// screen-space stages and the SSAO programs build theirs here.

#include "pal_dawn_compute_pipeline.hpp"
#include "pal_dawn_fullscreen.hpp"

#include <bblite/pinned_layout.hpp>

#include <memory>
#include <span>
#include <string>
#include <utility>

namespace bbl::pal {

/** A plan's group-0 layout, every entry visible to `visibility`. */
inline DawnBindGroupLayout
create_dawn_pinned_group_layout(WGPUDevice device, std::span<const PinnedLayoutEntry> entries,
                                WGPUShaderStage visibility, std::string label) {
    ComputeGroupLayoutDescriptor descriptor;
    descriptor.label = std::move(label);
    for (const PinnedLayoutEntry& entry : entries) {
        ComputeLayoutEntry layout;
        layout.binding = entry.binding;
        layout.visibility = static_cast<double>(visibility);
        if (!entry.buffer_type.empty())
            layout.buffer.emplace().type = entry.buffer_type;
        if (!entry.sample_type.empty()) {
            ComputeTextureLayout& texture = layout.texture.emplace();
            texture.sample_type = entry.sample_type;
            texture.view_dimension = "2d";
        }
        if (!entry.sampler_type.empty())
            layout.sampler.emplace().type = entry.sampler_type;
        if (!entry.storage_access.empty()) {
            ComputeStorageTextureLayout& storage = layout.storage_texture.emplace();
            storage.access = entry.storage_access;
            storage.format = entry.storage_format;
            storage.view_dimension = "2d";
        }
        descriptor.entries.push_back(std::move(layout));
    }
    const auto created = std::dynamic_pointer_cast<DawnComputeGroupLayout>(
        create_dawn_compute_group_layout(device, descriptor));
    return std::move(created->handle);
}

/** A pipeline layout of the one group a pinned program binds. */
inline DawnPipelineLayout
create_dawn_pinned_pipeline_layout(WGPUDevice device, WGPUBindGroupLayout group, const char* what) {
    WGPUPipelineLayoutDescriptor layout = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    layout.bindGroupLayoutCount = 1;
    layout.bindGroupLayouts = &group;
    return DawnPipelineLayout{
        require_dawn_resource(wgpuDeviceCreatePipelineLayout(device, &layout), what)};
}

} // namespace bbl::pal
