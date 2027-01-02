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
    return `PreparedMeshCpuStreams prepare_gltf_cpu_streams(
    const ts::JsonValue& cpu, std::unordered_map<std::size_t, std::vector<std::uint8_t>>& buffer_views,
    const ts::ArrayBuffer& binary, const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views, const std::vector<AccessorInfo>& accessors) {
    PreparedMeshCpuStreams result;
${floatFields
    .map(
        (field) => `    if (const auto value = optional(cpu, "${field}"))
        result.${field} = prepare_gltf_cpu_accessor(buffer_views, unsigned_value(*value), 5126, binary, container, views, accessors);`,
    )
    .join("\n")}
    if (const auto value = optional(cpu, "indices"))
        result.indices = prepare_gltf_cpu_accessor(buffer_views, unsigned_value(*value), 5125, binary, container, views, accessors);
    return result;
}

std::shared_ptr<MeshCpuStreams> hydrate_gltf_cpu_streams(
    const PreparedMeshCpuStreams& prepared,
    std::unordered_map<std::size_t, std::vector<std::uint8_t>>& prepared_views,
    GltfCpuStreamCache& cache,
    const ts::ArrayBuffer& binary, const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views) {
    auto result = std::make_shared<MeshCpuStreams>();
${floatFields
    .map(
        (field) => `    if (prepared.${field})
        result->${field} = cache.hydrate(cache.floats, *prepared.${field}, prepared_views, binary, container, views);`,
    )
    .join("\n")}
    if (prepared.indices)
        result->indices = cache.hydrate(cache.indices, *prepared.indices, prepared_views, binary, container, views);
    return result;
}
`;
}
