#pragma once

/** A shader material's names, slots and uniforms. */

#include <bblite/runtime.hpp>
#include <bblite/shader_uniforms.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::material_shader_detail {
namespace {

[[maybe_unused]] std::vector<std::string_view>
shader_sampler_names(const upstream::ShaderVariantInfo& info) {
    return {info.samplers.begin(), info.samplers.end()};
}

[[maybe_unused]] std::vector<std::string_view>
shader_storage_names(const upstream::ShaderVariantInfo& info) {
    std::vector<std::string_view> names;
    for (const auto& slot : info.storage_buffers)
        names.emplace_back(slot.name);
    return names;
}

// One list's table laid out for `names`: the entry `previous` (laid out for
// `previous_names`) gave each name, else the source slot of that name, else
// the view's own. `moved` takes each own entry's index in the view's lists
// before, or invalid_handle.
[[maybe_unused]] std::vector<std::uint32_t>
shader_view_table(const std::vector<std::string_view>& names,
                  const std::vector<std::string_view>& source_names,
                  const std::vector<std::string_view>& previous_names,
                  const std::vector<std::uint32_t>& previous, std::vector<std::uint32_t>& moved) {
    const auto index_of = [](const std::vector<std::string_view>& list, std::string_view name) {
        return static_cast<std::uint32_t>(std::find(list.begin(), list.end(), name) - list.begin());
    };
    std::vector<std::uint32_t> table;
    moved.assign(names.size(), invalid_handle);
    for (std::size_t slot = 0; slot < names.size(); ++slot) {
        const std::uint32_t before = index_of(previous_names, names[slot]);
        if (before < previous.size()) {
            table.push_back(previous[before]);
            if (previous[before] == own_shader_slot)
                moved[slot] = before;
            continue;
        }
        const std::uint32_t aliased = index_of(source_names, names[slot]);
        table.push_back(aliased < source_names.size() ? aliased : own_shader_slot);
    }
    return table;
}

// The view's own entries at the indices its new table gives them; a slot it
// never filled stays absent, as a material's unset slot is.
template <class Value>
void move_own_shader_slots(std::vector<Value>& list, const std::vector<std::uint32_t>& moved) {
    std::vector<Value> placed;
    for (std::size_t slot = 0; slot < moved.size(); ++slot) {
        if (moved[slot] >= list.size())
            continue;
        if (placed.size() <= slot)
            placed.resize(slot + 1);
        placed[slot] = std::move(list[moved[slot]]);
    }
    list = std::move(placed);
}

} // namespace
} // namespace bbl::material_shader_detail

namespace bbl {
namespace {

[[maybe_unused]] ShaderUniformSlot* find_shader_uniform(ShaderUniformState& state,
                                                        std::string_view name) {
    return state.find_by_name(name);
}

// src/material/shader/enable-shader-material-uniform-caching.ts#writeCachedCustomUniforms
[[maybe_unused]] void copy_shader_uniform_slot(const MaterialRecord& material,
                                               const ShaderUniformSlot& slot) {
    const std::size_t lane_count = slot.value.size();
    if (slot.offset + lane_count > material.shader_uniform_values.size())
        throw std::out_of_range("Shader uniform snapshot offset exceeds buffer.");
    if (slot.value.owns_elements()) {
        std::memcpy(material.shader_uniform_values.data() + slot.offset, slot.value.data(),
                    lane_count * sizeof(float));
    } else {
        for (std::size_t lane = 0; lane < lane_count; ++lane)
            material.shader_uniform_values[slot.offset + lane] =
                static_cast<float>(slot.value.load(lane));
    }
}

} // namespace
} // namespace bbl
