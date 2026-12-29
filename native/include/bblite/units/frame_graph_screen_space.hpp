#pragma once

/** The plan of a screen-space task. */

#include <bblite/runtime.hpp>

#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

namespace bbl::frame_graph_screen_space_detail {

struct ScreenSpaceResetDecision {
    bool invalidate_history = false;
    bool restart_phase = false;
};

inline Vec3d screen_space_light_direction(const Engine& engine,
                                          const ScreenSpaceTaskOptions& task) {
    if (task.light_direction.light.value == invalid_handle) {
        return task.light_direction.value;
    }
    const Vec3& direction = bbl::handle_at(engine.lights, task.light_direction.light).direction;
    return Vec3d{static_cast<double>(direction.x), static_cast<double>(direction.y),
                 static_cast<double>(direction.z)};
}

} // namespace bbl::frame_graph_screen_space_detail

namespace bbl {

/** What one task's own factory settled beyond its settings. */
struct ScreenSpaceTaskPlan {
    /** The targets it owns between its passes, by intermediate index. */
    std::vector<TextureFormatClass> intermediate_formats;
    TextureFormatClass stable_format{};
    PostProcessPassOptions history_copy;
    std::optional<PostProcessPassOptions> composite;
};

inline TaskHandle create_screen_space_task(Engine& engine, ScreenSpaceTaskOptions options,
                                           ScreenSpaceTaskPlan plan) {
    if (options.source.value >= engine.render_targets.size()) {
        throw std::runtime_error("Screen-space source is invalid.");
    }
    // config.depthTexture ?? source
    if (options.depth.value == invalid_handle) {
        options.depth = options.source;
    }
    if (options.depth.value >= engine.render_targets.size()) {
        throw std::runtime_error("Screen-space depth source is invalid.");
    }
    const RenderTargetRecord& source = bbl::handle_at(engine.render_targets, options.source);
    RenderTargetRecord& depth = bbl::handle_at(engine.render_targets, options.depth);
    if (source.samples != 1) {
        throw std::runtime_error(options.name + ": sourceTexture must be single-sample.");
    }
    if (depth.samples != 1) {
        throw std::runtime_error(options.name + ": depthTexture must be single-sample.");
    }
    if (!depth.has_depth) {
        throw std::runtime_error(options.name + ": depth source has no depth attachment.");
    }
    if (options.target.value != invalid_handle && options.target.value == options.source.value) {
        throw std::runtime_error(options.name + ": targetTexture must differ from sourceTexture.");
    }
    // The dedicated passes bind the depth attachment through a depth-only
    // view.
    depth.sampled_depth = true;
    // The targets the factory owns between its passes and the temporal
    // owner's stable/history pair, sized from the depth source at the
    // pin's own rounding. Creating one can grow the record table, so
    // nothing above is read past here.
    const auto owned = [&](TextureFormatClass format) {
        RenderTargetOptions target;
        target.samples = 1u;
        target.has_color = true;
        target.has_depth = false;
        target.scale_source = options.depth;
        target.width_ratio = options.resolution_scale;
        target.height_ratio = options.resolution_scale;
        target.format = format;
        target.has_format = true;
        target.scale_rounding = ScaleRounding::round;
        return create_render_target(engine, target);
    };
    for (const TextureFormatClass format : plan.intermediate_formats) {
        options.intermediates.push_back(owned(format));
    }
    options.stable = owned(plan.stable_format);
    options.history = owned(plan.stable_format);
    PostProcessTaskOptions passes;
    passes.name = options.name;
    plan.history_copy.name = options.name + "-history-copy";
    plan.history_copy.source = render_target_texture(options.stable);
    plan.history_copy.target = options.history;
    resolve_post_process_pass_output(engine, plan.history_copy);
    passes.passes.push_back(std::move(plan.history_copy));
    if (plan.composite) {
        PostProcessPassOptions& composite = *plan.composite;
        composite.name = options.name + "-composite";
        composite.source = render_target_texture(options.source);
        composite.target = options.target;
        composite.extra_textures.push_back(render_target_texture(options.stable));
        resolve_post_process_pass_output(engine, composite);
        passes.passes.push_back(std::move(composite));
        options.output_target = passes.passes.back().output_target;
    } else {
        options.output_target = options.stable;
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::screen_space;
    task.post_process = std::move(passes);
    task.screen_space = std::move(options);
    return append_frame_task(engine, std::move(task));
}

} // namespace bbl
