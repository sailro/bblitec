// Backend-agnostic scene frame-loop orchestration shared by `pal_dawn.cpp` and
// `pal_sdl_gpu.cpp`: coroutine driver loop, text-surface binding, event/input
// replay dispatch, frame-system begin/post-submit hooks, and profile draw-count
// aggregation.
#pragma once

#include <bblite/features/compute_frame_graph.hpp>
#include <bblite/features/frame_post_submit.hpp>
#include <bblite/features/has_text.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/offscreen_surfaces.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/pal.hpp>
#include <bblite/pal_frame_driver.hpp>
#include <bblite/pal_gpu_task_timing.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_surface.hpp>
#if BBLITE_COMPUTE_FRAME_GRAPH
#include <bblite/pal_compute_frame_graph.hpp>
#endif
#if BBLITE_FRAME_POST_SUBMIT
#include <bblite/pal_frame_post_submit.hpp>
#endif
#if BBLITE_HAS_TEXT
#include <bblite/text.hpp>
#endif

#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "pal_camera_controls.hpp"
#include "pal_frame_conductor.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_platform_events.hpp"

namespace bbl::pal {

/** Shared per-draw context resolved before dispatching material-family pipeline preparation. */
struct PreparedPipelineContext {
    const FrameTaskRecord* geometry = nullptr;
    const ShadowGeneratorRecord* shadow = nullptr;
    const MaterialRecord* material = nullptr;
    std::uint32_t esm = invalid_handle;
    std::size_t shader = npos;
    upstream::RenderPipelineKind kind{};
    bool shadow_pass = false;
};

[[nodiscard]] inline PreparedPipelineContext
resolve_prepared_pipeline_context(const Engine& engine, const upstream::RenderDrawCommand& draw,
                                  const FrameTaskRecord* task) {
    PreparedPipelineContext ctx;
    ctx.geometry = task && task->kind == FrameTaskKind::geometry ? task : nullptr;
    ctx.shadow = task && task->kind == FrameTaskKind::render
                     ? handle_find(engine.shadow_generators, task->render.shadow_generator)
                     : nullptr;
    ctx.esm = ctx.shadow && ctx.shadow->filter == ShadowFilter::esm_directional
                  ? ctx.shadow->esm_index
                  : invalid_handle;
    ctx.material = handle_find(engine.materials, draw.item.material);
    ctx.shader =
        ctx.geometry ? static_cast<std::size_t>(ctx.geometry->geometry.shader_index) : npos;
    ctx.kind = draw.pipeline;
    ctx.shadow_pass = ctx.shadow != nullptr;
    return ctx;
}

/**
 * Dispatches startup/render-pass pipeline preparation across compiled material
 * families (`pbr`, `standard`, `node`, `shader`). Geometry-output pipelines run
 * immediately on the renderer thread because they read `task`; all other
 * pipelines enqueue onto `pending`.
 */
template <class PreparePbr, class PrepareStandard, class PrepareNode, class PrepareShader>
inline void prepare_scene_draw_pipeline(
    [[maybe_unused]] const Scene& scene, [[maybe_unused]] const Engine& engine,
    const upstream::RenderDrawCommand& draw, const PreparedPipelineContext& ctx,
    std::vector<std::function<void()>>& pending, [[maybe_unused]] PreparePbr&& prepare_pbr,
    [[maybe_unused]] PrepareStandard&& prepare_standard,
    [[maybe_unused]] PrepareNode&& prepare_node, PrepareShader&& prepare_shader) {
    // A geometry-output pipeline reads its task record, so it is made here
    // on the renderer thread; every other one joins the native preparation.
    const auto prepare = [&](auto action) {
        if (ctx.geometry)
            action();
        else
            pending.emplace_back(std::move(action));
    };
    switch (draw.item.material_kind) {
#if BBLITE_PBR_VARIANTS > 0
    case upstream::RenderMaterialKind::pbr: {
        pal::PinnedVariantKey key;
        const auto variant = pinned_variant_for_draw(scene, engine, draw, ctx.shader, &key);
        if (variant == npos)
            throw std::runtime_error("Startup PBR draw has no composed variant: " +
                                     pal::pinned_variant_request(key, ctx.shader));
        prepare_pbr(prepare, variant);
        break;
    }
#endif
#if BBLITE_STANDARD_VARIANTS > 0
    case upstream::RenderMaterialKind::standard: {
        const auto variant = standard_variant_for_draw(scene, engine, draw, ctx.shader);
        if (variant == npos)
            throw std::runtime_error("Startup Standard draw has no composed variant: " +
                                     standard_variant_request(scene, engine, draw));
        prepare_standard(prepare, variant);
        break;
    }
#endif
#if BBLITE_NODE_VARIANTS > 0
    case upstream::RenderMaterialKind::node: {
        const pal::NodeCasterKind caster =
            ctx.geometry ? pal::NodeCasterKind::none : pal::node_caster_kind(ctx.material);
        std::size_t geometry_variant = pal::no_node_geometry_variant;
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        if (ctx.geometry)
            geometry_variant =
                pal::require_node_geometry_variant(draw.item.shader_variant, ctx.shader);
#else
        if (ctx.geometry)
            throw std::runtime_error("Startup node draw has no composed geometry view.");
#endif
        prepare_node(prepare, draw.item.shader_variant, caster, geometry_variant);
        break;
    }
#endif
    case upstream::RenderMaterialKind::shader:
        prepare_shader(prepare, draw.item.shader_variant);
        break;
    default:
        throw std::runtime_error("Startup draw has no compiled material family.");
    }
}

#if BBLITE_HAS_TEXT
/** Bind the scene's default text surface to a backend text renderer. */
template <class TextRenderer>
inline void bind_scene_text_surface(Engine& engine, Scene& scene, TextRenderer& text,
                                    const std::string& color_format, std::uint32_t sample_count) {
    const auto& text_surface = bbl::text_surface(engine);
    text_surface->device = text.device;
    text.scene.bind(scene, text_surface,
                    TextTargetSignature{.color_format = color_format,
                                        .depth_format = "depth24plus-stencil8",
                                        .depth_compare = std::nullopt,
                                        .sample_count = static_cast<double>(sample_count)});
}
#endif

/**
 * Poll platform events with camera pointer dispatch, stop on offscreen exit,
 * and replay scripted input for the current frame. Returns false when the
 * offscreen host requested shutdown.
 */
template <class Offscreen, class ActiveCamera, class PointerState, class SurfacePointerState,
          class OnUiEvent>
inline bool
prepare_scene_frame_events(Engine& engine, bool& running, bool hidden_test_pass, long frame,
                           SDL_Window* window, PlatformInputReplay& input_replay,
                           [[maybe_unused]] const Offscreen& offscreen,
                           ActiveCamera&& active_camera, PointerState& pointer_state,
                           SurfacePointerState& surface_pointer_state, OnUiEvent&& on_ui_event) {
    const auto camera_pointer_hook = [&](const SDL_Event& event) {
        if (hidden_test_pass && !is_replayed_ui_event(event)) {
            return;
        }
        dispatch_surface_camera_pointer(engine, event, active_camera(), pointer_state,
                                        surface_pointer_state);
    };
    poll_platform_events(engine, running, hidden_test_pass, on_ui_event, camera_pointer_hook);
#if BBLITE_OFFSCREEN_SURFACES
    if (offscreen && !running) {
        return false;
    }
#endif
    input_replay.dispatch(frame, window, engine);
    return true;
}

/**
 * Open per-frame GPU task timing, post-submit scope, compute prefix, and UI
 * layout update in the shared scene frame order.
 */
template <class Frame, class AfterTiming, class OnUiUpdate>
inline void begin_scene_frame_systems(Engine& engine, [[maybe_unused]] Frame& frame,
                                      AfterTiming&& after_timing,
                                      [[maybe_unused]] OnUiUpdate&& on_ui_update) {
    begin_gpu_task_timing_frame(engine);
    after_timing();
#if BBLITE_FRAME_POST_SUBMIT
    frame.post_submit.emplace(engine);
#endif
#if BBLITE_COMPUTE_FRAME_GRAPH
    begin_compute_frame_prefix(engine);
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
    on_ui_update();
#endif
}

/**
 * Complete per-frame GPU retirements, task/frame timers, compute prefix, and
 * post-submit scope right after command submission.
 */
template <class Frame>
inline void finish_scene_frame_submit(Engine& engine, [[maybe_unused]] Frame& frame,
                                      bool timestamps_resolved = false) {
    flush_frame_gpu_retirements(engine);
    if (!timestamps_resolved) {
        finish_gpu_task_timing_frame(engine);
        resolve_gpu_frame_timer(engine);
    }
#if BBLITE_COMPUTE_FRAME_GRAPH
    finish_compute_frame_prefix(engine);
#endif
#if BBLITE_FRAME_POST_SUBMIT
    if (!frame.post_submit) {
        throw std::logic_error("A submitted frame opened no post-submit scope.");
    }
    frame.post_submit->submitted();
#endif
}

/** Sum opaque and transparent draw commands across the root plan and all render tasks. */
template <class RootDrawLists, class TaskEntries, class ListsOf>
inline std::size_t count_scene_draw_commands(const RootDrawLists& root_lists,
                                             const TaskEntries& task_entries, ListsOf&& lists_of) {
    std::size_t draw_commands =
        root_lists.opaque.commands.size() + root_lists.transparent.commands.size();
    for (const auto& entry : task_entries) {
        const auto& lists = lists_of(entry);
        draw_commands += lists.opaque.commands.size() + lists.transparent.commands.size();
    }
    return draw_commands;
}

/** Shared coroutine shell driving a backend scene renderer (`DawnSceneRun`, `SdlSceneRun`). */
template <class Renderer, class Conduct>
inline SceneRun run_scene_engine_loop(Engine& engine, const char* missing_scene_message,
                                      Conduct conduct) {
    if (!composited_root(engine)) {
        throw std::runtime_error(missing_scene_message);
    }
    Renderer renderer(engine);
    auto initialization = renderer.setup();
    while (initialization.advance()) {
        co_yield false;
    }
    for (;;) {
        renderer.discard_frame();
        const FrameOutcome outcome = conduct(renderer, engine);
        if (outcome == FrameOutcome::stopped || outcome == FrameOutcome::restart) {
            break;
        }
        const bool drawn = frame_drawn(outcome);
#if BBLITE_WORKERS
        if (drawn || renderer.yield_when_skipped())
#endif
            co_yield drawn;
    }
    renderer.discard_frame();
    renderer.finish_run();
    co_return true;
}

} // namespace bbl::pal
