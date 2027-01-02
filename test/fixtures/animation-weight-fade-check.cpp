#include <bblite/runtime.hpp>
#include <nlohmann/json.hpp>
#include <cstdlib>
#include <iostream>

using Json = nlohmann::json;

namespace bbl {
// The groups write through callbacks: no mesh is read or written.
void node_trs_written(Engine&, MeshHandle) { std::abort(); }
Vec4d node_rotation_quaternion(const Engine&, MeshHandle) { std::abort(); }
} // namespace bbl

template <class Run> std::string refused(Run run) {
    try {
        run();
    } catch (const std::runtime_error& error) {
        return error.what();
    }
    return "accepted";
}

int main(int argc, char** argv) {
    using namespace bbl;
    Engine engine;
    const auto manager = create_animation_manager(engine);
    const PropertyAnimationTrack track{PropertyAnimationPath::record_scalar,
                                       PropertyAnimationComponent::whole_lane,
                                       PropertyAnimationInterpolation::linear,
                                       false,
                                       {{0, {0}}, {1, {8}}}};
    const auto clip = create_property_animation_clip("value", {track}, 60);
    int identities[3]{};
    const auto add = [&](int index, PropertyAnimationGroupOptions options) {
        PropertyAnimationTarget target;
        target.kind = PropertyAnimationTargetKind::callback;
        target.object_identity = &identities[index];
        target.property = "value";
        target.write_scalar = [](float) {};
        return create_property_animation_group(manager, engine, {target}, clip, options);
    };
    const PropertyAnimationGroup groups[]{add(0, {0, 1, 1, true}), add(1, {0, 1, 1, true}),
                                          add(2, {0, 1, 1, true})};
    const auto fade = [&](int from, int to, double duration, double weight) {
        cross_fade_animation_groups(
            manager, engine, AnimationWeightFadeTarget::from_property(groups[from]),
            AnimationWeightFadeTarget::from_property(groups[to]), duration, weight);
    };
    Json result{{"start", Json::array()}, {"weights", Json::array()}};
    for (const auto& group : {groups[0], groups[1]})
        result["start"].push_back(Json::array(
            {group->weight, group->playing, group->current_time, group->speed_ratio, group->loop}));
    set_animation_weight(groups[2], 0.25);
    fade(0, 1, 400, 1);
    for (int step = 1; step < argc; ++step) {
        if (step == 3)
            fade(1, 2, 200, 0.75);
        update_animation_manager(manager, engine, std::atof(argv[step]));
        result["weights"].push_back(
            Json::array({groups[0]->weight, groups[1]->weight, groups[2]->weight}));
    }
    result["refusals"] = Json::array({
        refused([&] { fade(0, 1, 0, 1); }),
        refused([&] { fade(0, 1, 10, 2); }),
        refused([&] { set_animation_weight(groups[0], -1); }),
        refused([&] { create_property_animation_clip("none", {}, 60); }),
        refused([&] { add(0, {1, 1, 1, true}); }),
        refused([&] {
            auto empty = track;
            empty.keys.clear();
            create_property_animation_clip("empty", {empty}, 60);
        }),
        refused([&] { create_property_animation_clip("rate", {track}, 0); }),
    });
    std::cout << result.dump();
}
