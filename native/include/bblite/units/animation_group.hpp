#pragma once

/** The group a call names. */

#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl::animation_group_detail {
namespace {

[[maybe_unused]] const AnimationGroupRecord& group_record(Engine& engine,
                                                          AnimationGroupHandle group) {
    if (group.value >= engine.animation_groups.size()) {
        throw std::runtime_error("Invalid animation group handle.");
    }
    return bbl::handle_at(engine.animation_groups, group);
}

[[maybe_unused]] AssetRecord& group_asset(Engine& engine, const AnimationGroupRecord& record) {
    if (record.asset >= engine.assets.size()) {
        throw std::runtime_error("Invalid asset handle.");
    }
    return engine.assets[record.asset];
}

} // namespace
} // namespace bbl::animation_group_detail
