/** Rehydrate recorded source arrays without deriving ownership from GPU geometry. */
export function gltfCpuStreamsCpp(): string {
    const floatFields = [
        "positions",
        "normals",
        "uvs",
        "uvs2",
        "tangents",
        "colors",
    ] as const;
    return `struct PreparedCpuAccessorRef {
    std::size_t accessor_index = 0;
    std::size_t buffer_view = 0;
    std::size_t offset = 0;
    std::size_t count = 0;
};

struct PreparedMeshCpuStreams {
    std::optional<PreparedCpuAccessorRef> positions, normals, uvs, uvs2, tangents, colors, indices;
};

PreparedCpuAccessorRef prepare_gltf_cpu_accessor(
    std::unordered_map<std::size_t, std::vector<std::uint8_t>>& buffer_views,
    std::size_t index, std::uint32_t component_type,
    const ts::ArrayBuffer& binary, const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views, const std::vector<AccessorInfo>& accessors,
    bool copy_views = true) {
    const auto& accessor = accessors.at(index);
    const auto& view = views.at(accessor.buffer_view);
    if (accessor.type != "SCALAR" || accessor.component_type != component_type ||
        accessor.normalized || view.stride || accessor.offset > view.length ||
        accessor.count > (view.length - accessor.offset) / 4 || accessor.offset % 4)
        throw std::runtime_error("Invalid glTF CPU array storage.");
    if (buffer_views.find(accessor.buffer_view) == buffer_views.end()) {
        if (container.bin_offset > binary.byte_length() || container.bin_length > binary.byte_length() - container.bin_offset ||
            view.offset > container.bin_length || view.length > container.bin_length - view.offset)
            throw std::runtime_error("glTF CPU backing buffer exceeds its binary storage.");
        if (copy_views) {
            const auto* start = binary.data() + container.bin_offset + view.offset;
            buffer_views.emplace(accessor.buffer_view, std::vector<std::uint8_t>(start, start + view.length));
        } else {
            buffer_views.emplace(accessor.buffer_view, std::vector<std::uint8_t>{});
        }
    }
    return PreparedCpuAccessorRef{index, accessor.buffer_view, accessor.offset, accessor.count};
}

void copy_gltf_cpu_stream_view(
    std::vector<std::uint8_t>& target,
    std::size_t buffer_view_index,
    const ts::ArrayBuffer& binary,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views) {
    const auto& view = views.at(buffer_view_index);
    const auto* start = binary.data() + container.bin_offset + view.offset;
    target.assign(start, start + view.length);
}

PreparedMeshCpuStreams prepare_gltf_cpu_streams(
    const ts::JsonValue& cpu, std::unordered_map<std::size_t, std::vector<std::uint8_t>>& buffer_views,
    const ts::ArrayBuffer& binary, const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views, const std::vector<AccessorInfo>& accessors,
    bool copy_views = true) {
    PreparedMeshCpuStreams result;
${floatFields
    .map(
        (field) => `    if (const auto value = optional(cpu, "${field}"))
        result.${field} = prepare_gltf_cpu_accessor(buffer_views, unsigned_value(*value), 5126, binary, container, views, accessors, copy_views);`,
    )
    .join("\n")}
    if (const auto value = optional(cpu, "indices"))
        result.indices = prepare_gltf_cpu_accessor(buffer_views, unsigned_value(*value), 5125, binary, container, views, accessors, copy_views);
    return result;
}

struct GltfCpuStreamCache {
    std::unordered_map<std::size_t, js::ArrayBuffer> buffers;
    std::unordered_map<std::size_t, js::F32Array> floats;
    std::unordered_map<std::size_t, js::U32Array> indices;

    template<class Array>
    Array hydrate(std::unordered_map<std::size_t, Array>& arrays, const PreparedCpuAccessorRef& ref,
                  std::unordered_map<std::size_t, std::vector<std::uint8_t>>& prepared_views) {
        if (const auto found = arrays.find(ref.accessor_index); found != arrays.end()) return found->second;
        auto found = buffers.find(ref.buffer_view);
        if (found == buffers.end()) {
            auto raw = prepared_views.find(ref.buffer_view);
            if (raw == prepared_views.end())
                throw std::runtime_error("Missing prepared glTF CPU backing buffer.");
            found = buffers.emplace(ref.buffer_view, js::ArrayBuffer(std::move(raw->second))).first;
            prepared_views.erase(raw);
        }
        return arrays.emplace(ref.accessor_index,
            Array(found->second, static_cast<double>(ref.offset), static_cast<double>(ref.count))).first->second;
    }

    template<class Array>
    Array read(std::unordered_map<std::size_t, Array>& arrays, std::size_t index,
               std::uint32_t component_type, const ts::ArrayBuffer& binary,
               const upstream::ParsedGlbContainer& container,
               const std::vector<BufferViewInfo>& views, const std::vector<AccessorInfo>& accessors) {
        if (const auto found = arrays.find(index); found != arrays.end()) return found->second;
        const auto& accessor = accessors.at(index);
        const auto& view = views.at(accessor.buffer_view);
        if (accessor.type != "SCALAR" || accessor.component_type != component_type ||
            accessor.normalized || view.stride || accessor.offset > view.length ||
            accessor.count > (view.length - accessor.offset) / 4 || accessor.offset % 4)
            throw std::runtime_error("Invalid glTF CPU array storage.");
        auto found = buffers.find(accessor.buffer_view);
        if (found == buffers.end()) {
            if (container.bin_offset > binary.byte_length() || container.bin_length > binary.byte_length() - container.bin_offset ||
                view.offset > container.bin_length || view.length > container.bin_length - view.offset)
                throw std::runtime_error("glTF CPU backing buffer exceeds its binary storage.");
            const auto* start = binary.data() + container.bin_offset + view.offset;
            found = buffers.emplace(accessor.buffer_view, js::ArrayBuffer(std::vector<std::uint8_t>(start, start + view.length))).first;
        }
        return arrays.emplace(index, Array(found->second, static_cast<double>(accessor.offset), static_cast<double>(accessor.count))).first->second;
    }
};

std::shared_ptr<MeshCpuStreams> hydrate_gltf_cpu_streams(
    const PreparedMeshCpuStreams& prepared,
    std::unordered_map<std::size_t, std::vector<std::uint8_t>>& prepared_views,
    GltfCpuStreamCache& cache) {
    auto result = std::make_shared<MeshCpuStreams>();
${floatFields
    .map(
        (field) => `    if (prepared.${field})
        result->${field} = cache.hydrate(cache.floats, *prepared.${field}, prepared_views);`,
    )
    .join("\n")}
    if (prepared.indices)
        result->indices = cache.hydrate(cache.indices, *prepared.indices, prepared_views);
    return result;
}

std::shared_ptr<MeshCpuStreams> read_gltf_cpu_streams(const ts::JsonValue& cpu, GltfCpuStreamCache& cache,
    const ts::ArrayBuffer& binary, const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views, const std::vector<AccessorInfo>& accessors) {
    auto result = std::make_shared<MeshCpuStreams>();
${floatFields
    .map(
        (field) => `    if (const auto value = optional(cpu, "${field}"))
        result->${field} = cache.read(cache.floats, unsigned_value(*value), 5126, binary, container, views, accessors);`,
    )
    .join("\n")}
    if (const auto value = optional(cpu, "indices"))
        result->indices = cache.read(cache.indices, unsigned_value(*value), 5125, binary, container, views, accessors);
    return result;
}
`;
}
