#pragma once

/** The CPU streams `mesh._cpu*` reads of a loaded glTF mesh, decoded beside its geometry. */

#include <bblite/js_data.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/gltf_container.hpp>
#include <bblite/units/gltf_document.hpp>

#include <cstddef>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::gltf_detail {
namespace {

struct PreparedCpuAccessorRef {
    std::size_t accessor_index = 0;
    std::size_t buffer_view = 0;
    std::size_t offset = 0;
    std::size_t count = 0;
};

struct PreparedMeshCpuStreams {
    std::optional<PreparedCpuAccessorRef> positions, normals, uvs, uvs2, tangents, colors, indices;
};

// Validates one array and names its backing buffer in `buffer_views`, which
// copy_gltf_cpu_stream_view fills: ahead of the load, or where it is hydrated.
[[maybe_unused]] PreparedCpuAccessorRef prepare_gltf_cpu_accessor(
    std::unordered_map<std::size_t, std::vector<std::uint8_t>>& buffer_views, std::size_t index,
    std::uint32_t component_type, const ts::ArrayBuffer& binary,
    const upstream::ParsedGlbContainer& container, const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors) {
    const auto& accessor = accessors.at(index);
    const auto& view = views.at(accessor.buffer_view);
    if (accessor.type != "SCALAR" || accessor.component_type != component_type ||
        accessor.normalized || view.stride || accessor.offset > view.length ||
        accessor.count > (view.length - accessor.offset) / 4 || accessor.offset % 4)
        throw std::runtime_error("Invalid glTF CPU array storage.");
    if (buffer_views.find(accessor.buffer_view) == buffer_views.end()) {
        if (container.bin_offset > binary.byte_length() ||
            container.bin_length > binary.byte_length() - container.bin_offset ||
            view.offset > container.bin_length || view.length > container.bin_length - view.offset)
            throw std::runtime_error("glTF CPU backing buffer exceeds its binary storage.");
        // Its bytes are copied once every accessor has claimed its view.
        buffer_views.emplace(accessor.buffer_view, std::vector<std::uint8_t>{});
    }
    return PreparedCpuAccessorRef{index, accessor.buffer_view, accessor.offset, accessor.count};
}

[[maybe_unused]] void copy_gltf_cpu_stream_view(std::vector<std::uint8_t>& target,
                                                std::size_t buffer_view_index,
                                                const ts::ArrayBuffer& binary,
                                                const upstream::ParsedGlbContainer& container,
                                                const std::vector<BufferViewInfo>& views) {
    const auto& view = views.at(buffer_view_index);
    const auto* start = binary.data() + container.bin_offset + view.offset;
    target.assign(start, start + view.length);
}

struct GltfCpuStreamCache {
    std::unordered_map<std::size_t, js::ArrayBuffer> buffers;
    std::unordered_map<std::size_t, js::F32Array> floats;
    std::unordered_map<std::size_t, js::U32Array> indices;

    template <class Array>
    Array hydrate(std::unordered_map<std::size_t, Array>& arrays, const PreparedCpuAccessorRef& ref,
                  std::unordered_map<std::size_t, std::vector<std::uint8_t>>& prepared_views,
                  const ts::ArrayBuffer& binary, const upstream::ParsedGlbContainer& container,
                  const std::vector<BufferViewInfo>& views) {
        if (const auto found = arrays.find(ref.accessor_index); found != arrays.end())
            return found->second;
        auto found = buffers.find(ref.buffer_view);
        if (found == buffers.end()) {
            auto raw = prepared_views.find(ref.buffer_view);
            if (raw == prepared_views.end())
                throw std::runtime_error("Missing prepared glTF CPU backing buffer.");
            if (raw->second.empty())
                copy_gltf_cpu_stream_view(raw->second, ref.buffer_view, binary, container, views);
            found = buffers.emplace(ref.buffer_view, js::ArrayBuffer(std::move(raw->second))).first;
            prepared_views.erase(raw);
        }
        return arrays
            .emplace(ref.accessor_index, Array(found->second, static_cast<double>(ref.offset),
                                               static_cast<double>(ref.count)))
            .first->second;
    }
};

} // namespace
} // namespace bbl::gltf_detail
