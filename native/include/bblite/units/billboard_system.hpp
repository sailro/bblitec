#pragma once

/** A billboard system's storage. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/billboard_system.hpp>

#include <cstddef>
#include <cstdint>

namespace bbl {
namespace {

// src/sprite/billboard-sprite.ts#writeInstance, growCapacity, setBillboardSpriteFrameIndex
[[maybe_unused]] void resize_billboard_storage(BillboardSystemRecord& system, double value) {
    const std::uint32_t capacity = gpu_u32(gpu_size(value));
    const std::size_t instance_stride = system.instance_floats_per_sprite;
    constexpr std::size_t anchor_stride = upstream::billboard_anchor_floats_per_sprite;
    constexpr std::size_t saved_stride = upstream::billboard_saved_size_floats_per_sprite;
    if (capacity > system.instance_data.max_size() / instance_stride ||
        capacity > system.anchor.max_size() / anchor_stride ||
        capacity > system.saved_size.max_size() / saved_stride) {
        throw std::length_error("Billboard capacity exceeds native storage.");
    }
    system.instance_data.resize(static_cast<std::size_t>(capacity) * instance_stride);
    system.anchor.resize(static_cast<std::size_t>(capacity) * anchor_stride);
    system.saved_size.resize(static_cast<std::size_t>(capacity) * saved_stride);
    system.capacity = capacity;
}

// `markDirty`: the native upload compares the version stamp and keeps no range.
[[maybe_unused]] void mark_billboard_dirty(BillboardSystemRecord& system) {
    system.instance_version += 1u;
}

} // namespace
} // namespace bbl
