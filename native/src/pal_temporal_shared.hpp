#pragma once

#include <bblite/features/has_ui.hpp>

#include <bblite/runtime.hpp>
#include <bblite/text_gpu.hpp>
#include <cstring>
#include <stdexcept>
#include <type_traits>

#include "pal_gpu_scene_pack.hpp"

namespace bbl::pal {

inline void validate_temporal_source(const Engine& engine, const FrameTaskRecord& task,
                                     const CameraRecord* camera,
                                     const upstream::RenderDrawLists& draws) {
    if (!task.source_scene || task.render.scene_stages ||
        task.render.shadow_generator.value != invalid_handle) {
        throw std::runtime_error(
            "Temporal source requires an explicit color pass in its owning scene.");
    }
    if (!camera || (camera->kind != CameraKind::arc_rotate && camera->kind != CameraKind::free) ||
        camera->orthographic) {
        throw std::runtime_error("Temporal source camera requires tracked perspective transport.");
    }
    if (task.source_scene->clustered_lights.value != invalid_handle ||
        task.source_scene->transmission_enabled) {
        throw std::runtime_error(
            "Temporal source requires preparation for its clustered-light or transmission state.");
    }
    if (bbl::has_sprite_renderers(engine) || !engine.effect_renderer_contexts().empty() ||
        !engine.frame_graph_contexts().empty() || bbl::has_text_renderers(engine)) {
        throw std::runtime_error(
            "Temporal submission requires preparation for the engine's registered renderer or UI contexts.");
    }
#if BBLITE_HAS_UI
    if (!engine.ui_root_children.empty() && !engine.offscreen_run) {
        throw std::runtime_error(
            "Temporal submission requires preparation for the engine's retained UI.");
    }
#endif
    for (const auto* list : {&draws.opaque, &draws.transparent}) {
        for (const auto& draw : list->commands) {
            if (draw.item.material_kind != upstream::RenderMaterialKind::standard &&
                draw.item.material_kind != upstream::RenderMaterialKind::pbr) {
                throw std::runtime_error(
                    "Temporal source requires a prepared Standard or PBR material draw adapter.");
            }
        }
    }
}

/** Borrow task/cache inputs without changing the identities held by the pin. */
template <class Upload>
void prepare_temporal_scene_uniforms(FrameTaskRecord& task, CameraRecord* camera,
                                     double target_width, double target_height, double canvas_width,
                                     double canvas_height, Upload&& upload) {
    if (!task.source_scene)
        throw std::runtime_error("Temporal source has no retained scene.");
    if (!task.scene_uniforms)
        task.scene_uniforms = upstream::create_persistent_scene_uniforms();
    auto& storage = *task.scene_uniforms;
    if (storage.clean.size() * sizeof(float) != sizeof(upstream::SceneUniforms) ||
        storage.drawn.size() != storage.clean.size()) {
        throw std::runtime_error(
            "Temporal source scene UBO does not match its pinned block layout.");
    }
    const auto scene = Scene::from_state(task.source_scene);
    struct SourceInput {
        SceneUniformCache& cache;
        double width, height;
        bool canvas_size;
    } source{storage.cache, target_width, target_height, task.render.canvas_size};
    struct EngineInput {
        double width, height;
    } dimensions{canvas_width, canvas_height};
    struct SceneInput {
        std::uint64_t fog_identity, environment_identity;
        double exposure, contrast;
    } inputs{scene.state->fog_identity, scene.state->environment_identity,
             scene.environment.exposure, scene.environment.contrast};
    upstream::write_pass_scene_ubo(
        source, dimensions, inputs, camera,
        [](CameraRecord* value) { return upstream::scene_camera_change_key(*value); },
        [&](SourceInput&, double aspect) {
            pack_scene_block(storage.clean, scene, *camera,
                             upstream::build_view_projection(*camera, aspect), canvas_width,
                             canvas_height);
            const auto bytes = storage.clean.size() * sizeof(float);
            upload(storage.clean.data(), bytes);
            std::memcpy(storage.drawn.data(), storage.clean.data(), bytes);
        });
}

/** The scene block of a task's retained uniforms: its `clean` or its `drawn` lanes. */
inline upstream::SceneUniforms temporal_scene_block(const std::vector<float>& lanes) {
    static_assert(std::is_trivially_copyable_v<upstream::SceneUniforms>);
    upstream::SceneUniforms block{};
    if (lanes.size() * sizeof(float) != sizeof(block))
        throw std::runtime_error("Temporal scene uniforms do not match their pinned block layout.");
    std::memcpy(static_cast<void*>(&block), lanes.data(), sizeof(block));
    return block;
}

/** CPU shadow follows a successful write; the clean packing scratch stays untouched. */
template <class Upload>
void advance_temporal_jitter(TaaPostProcessState& state, PersistentSceneUniforms& source,
                             double width, double height, Upload&& upload) {
    upstream::advance_taa_jitter(
        state, source, width, height,
        [&](PersistentSceneUniforms& target, double offset, const auto& values) {
            const auto bytes = values.size() * sizeof(float);
            const auto byte_offset = static_cast<std::size_t>(offset);
            if (byte_offset + bytes > target.drawn.size() * sizeof(float)) {
                throw std::runtime_error("Temporal jitter write exceeds its retained source UBO.");
            }
            upload(byte_offset, values.data(), bytes);
            std::memcpy(reinterpret_cast<std::uint8_t*>(target.drawn.data()) + byte_offset,
                        values.data(), bytes);
        });
}

/**
 * `_applyTaaGeometryProjection` (`src/post-process/taa-geometry.ts`): jitters a
 * geometry pass's view-projection with the active TAA sample for this scene,
 * camera and aspect, and records `geometry.taa_sample` for `enableSsaoTaa`.
 */
template <class ResolveTargetSize>
void apply_taa_geometry_projection(Engine& engine, const Scene& scene, TaskHandle geometry_handle,
                                   GeometryTaskOptions& geometry,
                                   std::array<float, 16>& view_projection,
                                   const CameraRecord& camera, double aspect,
                                   ResolveTargetSize&& resolve_target_size) {
    bool before_geometry = true;
    TaskHandle selected{};
    TaaPostProcessState* selected_taa = nullptr;
    std::uint32_t selected_width = 0;
    std::uint32_t selected_height = 0;
    std::size_t index = 0;
    for (const TaskHandle candidate_handle : scene.frame_passes()) {
        if (candidate_handle == geometry_handle)
            before_geometry = false;
        FrameTaskRecord& candidate = handle_at(engine.frame_tasks, candidate_handle);
        if (candidate.kind != FrameTaskKind::post_process || !candidate.post_process.taa ||
            candidate.post_process.source_tasks.empty())
            continue;
        TaaPostProcessState& taa = *candidate.post_process.taa;
        const FrameTaskRecord& color =
            handle_at(engine.frame_tasks, candidate.post_process.source_tasks[0]);
        if (color.source_scene != scene.state)
            continue;
        const CameraRecord* color_camera = color.render.has_camera
                                               ? &handle_at(engine.cameras, color.render.camera)
                                               : (scene.camera.value < engine.cameras.size()
                                                      ? &handle_at(engine.cameras, scene.camera)
                                                      : nullptr);
        if (color_camera != &camera)
            continue;
        const auto [src_w, src_h] = resolve_target_size(color);
        if (upstream::effective_aspect_ratio(camera, static_cast<double>(src_w),
                                             static_cast<double>(src_h)) != aspect)
            continue;
        if (!frame_task_executes(candidate)) {
            taa.first_update = true;
            continue;
        }
        if (selected_taa)
            throw std::runtime_error("#1471");
        selected = candidate_handle;
        selected_taa = &taa;
        selected_width = src_w;
        selected_height = src_h;
        const std::size_t len = taa.halton.size();
        const std::size_t cur = static_cast<std::size_t>(taa.halton_index);
        index = before_geometry ? (cur + len - 2u) % len : cur;
    }
    if (before_geometry || !selected_taa || selected_width == 0 || selected_height == 0 ||
        selected_taa->halton.size() < 2u)
        return;
    const double x = static_cast<double>(selected_taa->halton[index]) /
                     (static_cast<double>(selected_width) / 2.0);
    const double y = static_cast<double>(selected_taa->halton[index + 1u]) /
                     (static_cast<double>(selected_height) / 2.0);
    geometry.taa_sample = GeometryTaaSample{true, engine.frame_encoder_id, selected, x, y};
    for (std::size_t i = 0; i < 16; i += 4) {
        view_projection[i] = static_cast<float>(static_cast<double>(view_projection[i]) +
                                                x * static_cast<double>(view_projection[i + 3u]));
        view_projection[i + 1u] =
            static_cast<float>(static_cast<double>(view_projection[i + 1u]) +
                               y * static_cast<double>(view_projection[i + 3u]));
    }
}

} // namespace bbl::pal
