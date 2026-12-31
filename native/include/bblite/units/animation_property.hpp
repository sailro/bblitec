#pragma once

/** A property animation's manager, tracks and fade targets. */

#include <bblite/runtime.hpp>

#include <cstddef>
#include <span>
#include <stdexcept>

namespace bbl::animation_property_detail {
namespace {

inline bool same_animation_weight_fade_target(const AnimationWeightFadeTarget& left,
                                              const AnimationWeightFadeTarget& right) {
    if (left.kind != right.kind)
        return false;
    if (left.kind == AnimationWeightFadeTargetKind::property) {
        return left.property_group == right.property_group;
    }
    return left.gltf_group.value == right.gltf_group.value;
}

inline double& animation_weight_fade_target_weight(Engine& engine,
                                                   const AnimationWeightFadeTarget& target) {
    if (target.kind == AnimationWeightFadeTargetKind::property) {
        if (!target.property_group) {
            throw std::runtime_error("Property animation group is null.");
        }
        return target.property_group->weight;
    }
    if (target.gltf_group.value >= engine.animation_groups.size()) {
        throw std::runtime_error("Invalid animation group handle.");
    }
    return bbl::handle_at(engine.animation_groups, target.gltf_group).weight;
}

inline PropertyAnimationManagerRecord& require_manager(const PropertyAnimationManager& manager) {
    if (!manager) {
        throw std::runtime_error("Property animation manager is null.");
    }
    return *manager;
}

inline PropertyAnimationManagerRecord& bind_manager_engine(const PropertyAnimationManager& manager,
                                                           Engine& engine) {
    PropertyAnimationManagerRecord& owner = require_manager(manager);
    if (owner.engine && owner.engine != &engine) {
        throw std::runtime_error("Animation manager and group/scene belong to different engines.");
    }
    if (!owner.engine) {
        owner.engine = &engine;
        engine.animation_managers.push_back(manager);
    }
    return owner;
}

inline double animation_group_order(Engine& engine, const AnimationGroupReference& reference) {
    if (reference.kind == AnimationWeightFadeTargetKind::property)
        return reference.property_group->animation_order.order;
    return bbl::handle_at(engine.animation_groups, reference.gltf_group).animation_order.order;
}

// src/animation/property-animation.ts#createSampler
// A track's keys as the pinned sampler's Float32Array `input` (one time
// per key) and `output` (`stride` lanes per key), read in place.
struct PropertyTrackTimes {
    std::span<const PropertyAnimationKey> keys;
    std::size_t size() const { return keys.size(); }
    float operator[](std::size_t index) const { return keys[index].time; }
};

struct PropertyTrackLanes {
    std::span<const PropertyAnimationKey> keys;
    std::size_t stride = 1;
    float operator[](std::size_t index) const { return keys[index / stride].value[index % stride]; }
};

struct PropertyTrackSampler {
    PropertyTrackTimes input;
    PropertyTrackLanes output;
    double interpolation = 0.0;
};

} // namespace
} // namespace bbl::animation_property_detail
