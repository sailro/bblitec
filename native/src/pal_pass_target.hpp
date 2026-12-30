// The render-target signature of a pass, and what a renderable drawn into
// passes of several signatures keeps for each, shared by both backends.
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_depth_state.hpp>

#include <deque>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl::pal {

/** The render-target signature a renderable's pipeline is built for (`targetSignatureKey`). */
template <class Format, class Samples> struct PassTarget {
    Format color{};
    Format depth{};
    Samples samples{};
    /** The target's own compare, which the pin defaults to its reversed one. */
    DepthCompare depth_compare = upstream::pinned_depth_compare;

    bool operator==(const PassTarget&) const = default;
};

/**
 * What a renderable keeps per target signature. Its buffers and textures are
 * one set for every pass that draws it; a pipeline belongs to the target.
 */
template <class Target, class Pipeline> class TargetPipelines {
public:
    template <class Create> Pipeline& get(const Target& target, Create&& create) {
        for (auto& [key, pipeline] : entries_)
            if (key == target)
                return pipeline;
        return entries_.emplace_back(target, create(target)).second;
    }
    /** The pipeline of a pass whose update built it. */
    [[nodiscard]] const Pipeline& at(const Target& target) const {
        for (const auto& [key, pipeline] : entries_)
            if (key == target)
                return pipeline;
        throw std::runtime_error("A pass draws a renderable it was not updated for.");
    }
    void clear() { entries_.clear(); }

private:
    std::deque<std::pair<Target, Pipeline>> entries_;
};

/** A billboard system or sprite layer binds no target without depth (LiteError 937 and 994). */
inline void require_scene_pass_depth(bool has_depth, const char* renderable) {
    if (!has_depth)
        throw std::runtime_error(std::string("A ") + renderable +
                                 "'s render pass has no depth attachment.");
}

} // namespace bbl::pal
