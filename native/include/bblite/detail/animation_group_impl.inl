/** An animation group's playback calls. */

#include <bblite/runtime.hpp>
#include <bblite/units/animation_group.hpp>

#include <cmath>
#include <stdexcept>
#include <string>
#include <vector>

namespace bbl {
using namespace animation_group_detail;

void set_animation_loop(
    Engine& engine,
    AnimationGroupHandle group,
    bool loop) {
    const AnimationGroupRecord& record =
        group_record(engine, group);
    AssetRecord& asset = group_asset(engine, record);
    if (asset.set_clip_loop) {
        asset.set_clip_loop(record.clip, loop);
    }
}

void go_to_frame(
    Engine& engine,
    AnimationGroupHandle group,
    double frame,
    bool with_engine) {
    const AnimationGroupRecord& record =
        group_record(engine, group);
    AssetRecord& asset = group_asset(engine, record);
    if (asset.animation_go_to_frame) {
        asset.animation_go_to_frame(record.clip, frame, with_engine);
    }
}

// `group.currentTime` is a public mutable field upstream, so the direct
// write is the whole operation. Whoever drives the group applies the pose
// on its next tick, exactly as upstream.
void set_animation_current_time(
    Engine& engine,
    AnimationGroupHandle group,
    double time) {
    const AnimationGroupRecord& record =
        group_record(engine, group);
    AssetRecord& asset = group_asset(engine, record);
    if (asset.set_clip_time) {
        asset.set_clip_time(record.clip, time);
    }
}

void set_animation_speed_ratio(
    Engine& engine,
    AnimationGroupHandle group,
    double speed_ratio) {
    const AnimationGroupRecord& record =
        group_record(engine, group);
    AssetRecord& asset = group_asset(engine, record);
    if (asset.set_clip_speed_ratio) {
        asset.set_clip_speed_ratio(record.clip, speed_ratio);
    }
}

// src/animation/weighted-gltf-mixer.ts#setAnimationAdditive
void set_animation_additive(
    Engine& engine,
    AnimationGroupHandle group,
    double reference_time) {
    // The pinned guard; generation has already refused a
    // non-static or negative reference, so this is the runtime mirror.
    if (
        !std::isfinite(reference_time) ||
        reference_time < 0.0) {
        throw std::runtime_error(
            "Additive animation reference time must be a finite "
            "non-negative number.");
    }
    const AnimationGroupRecord& record =
        group_record(engine, group);
    AssetRecord& asset = group_asset(engine, record);
    if (asset.set_clip_additive) {
        asset.set_clip_additive(record.clip, reference_time);
    }
    // getAnimationGroupOwner + enableAnimationBlending: the manager
    // addAnimationGroups attached, when there is one, gains the glTF
    // mixer as its category handler. setAnimationTaskCategoryHandler
    // keeps ONE handler per manager, so this replaces rather than
    // composes.
    if (const auto manager = record.animation_owner.lock()) {
        manager->category_handler =
            AnimationCategoryHandler::gltf_mixer;
    }
}

// `group.mask = createAnimationGroupMask(names, mode)`: the names and mode
// the loader's own mask lowering stores on the clip
// (src/lowering/gltf/animation-mask.ts).
void set_animation_mask(
    Engine& engine,
    AnimationGroupHandle group,
    const std::vector<std::string>& names,
    bool include) {
    const AnimationGroupRecord& record =
        group_record(engine, group);
    AssetRecord& asset = group_asset(engine, record);
    if (asset.set_clip_mask) {
        asset.set_clip_mask(record.clip, names, include);
    }
}

} // namespace bbl
