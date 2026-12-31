#pragma once

/** The storage buffer registry. */

#include <bblite/runtime.hpp>

#include <algorithm>
#include <cstdint>
#include <vector>

namespace bbl {
namespace {

[[maybe_unused]] double storage_buffer_registry_size(const Engine& engine) {
    return static_cast<double>(std::count_if(engine.storage_buffers.begin(),
                                             engine.storage_buffers.end(),
                                             [](const auto& record) { return record.registered; }));
}

[[maybe_unused]] std::vector<StorageBufferHandle>
storage_buffer_registry_snapshot(const Engine& engine) {
    std::vector<StorageBufferHandle> result;
    for (std::uint32_t slot = 0; slot < engine.storage_buffers.size(); ++slot)
        if (const auto& record = engine.storage_buffers[slot]; record.registered)
            result.push_back(StorageBufferHandle{slot, {}, record.generation, record.byte_length});
    return result;
}

} // namespace
} // namespace bbl
