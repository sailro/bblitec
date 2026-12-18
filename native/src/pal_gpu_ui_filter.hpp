// Backend-agnostic orchestration shared by `pal_dawn_ui_filter.hpp` and
// `pal_sdl_gpu_ui_filter.hpp`: retained layer lifecycle, workspace pooling,
// snapshot copy-origin calculation, and composite filter-pass execution.
#pragma once

#include "pal_gpu_ui.hpp"
#include "pal_ui_filter.hpp"

#include <cstddef>
#include <cstdint>
#include <stdexcept>

namespace bbl::pal {

/** Mark every retained UI filter layer unused at the start of a frame. */
template <class Layers> inline void begin_ui_filter_frame(Layers& layers) {
    for (auto& layer : layers) {
        layer.used = false;
    }
}

/** Mark a single retained UI filter layer for fresh clear on next use. */
template <class Layers> inline void reset_ui_filter_layer(Layers& layers, std::uint32_t id) {
    if (id > 0 && id <= layers.size()) {
        layers[id - 1].used = false;
    }
}

/** Release unused filter layers and excess composite workspaces at frame end. */
template <class Layers, class Workspaces, class ReleaseLayer, class ReleaseWorkspace>
inline void finish_ui_filter_frame(Layers& layers, Workspaces& workspaces, std::size_t count,
                                   ReleaseLayer&& release_layer,
                                   ReleaseWorkspace&& release_workspace) {
    for (auto& layer : layers) {
        if (!layer.used) {
            release_layer(layer);
        }
    }
    for (std::size_t i = count; i < workspaces.size(); ++i) {
        release_workspace(workspaces[i]);
    }
    if (workspaces.size() > count) {
        workspaces.resize(count);
    }
}

/** Release every pooled filter layer and composite workspace on shutdown. */
template <class Layers, class Workspaces, class ReleaseLayer, class ReleaseWorkspace>
inline void release_ui_filter_pools(Layers& layers, Workspaces& workspaces,
                                    ReleaseLayer&& release_layer,
                                    ReleaseWorkspace&& release_workspace) {
    for (auto& layer : layers) {
        release_layer(layer);
    }
    for (auto& workspace : workspaces) {
        release_workspace(workspace);
    }
}

/**
 * Validate, profile, allocate, and lazily clear one retained non-root UI layer
 * (`id > 0`). Returns a reference to the resolved layer record.
 */
template <class Layers, class HasTexture, class EnsureTexture, class ClearLayer>
inline auto& resolve_ui_filter_layer(Layers& layers, UiTargetProfile& profile,
                                     const UiRenderFrame& frame, std::uint32_t id,
                                     std::uint32_t texel_bytes, HasTexture&& has_texture,
                                     EnsureTexture&& ensure_texture, ClearLayer&& clear_layer) {
    if (id > frame.layer_count) {
        throw std::runtime_error("Invalid retained UI layer.");
    }
    if (layers.size() < id) {
        layers.resize(id);
    }
    auto& layer = layers[id - 1];
    const auto rect = ui_layer_target(frame, id).rect;
    const auto width = static_cast<std::uint32_t>(rect.width);
    const auto height = static_cast<std::uint32_t>(rect.height);
    if (!has_texture(layer) || layer.texture.width != width || layer.texture.height != height) {
        profile.allocated("filter-layer", width, height, 1, texel_bytes);
    }
    ensure_texture(layer, width, height);
    if (!layer.used) {
        clear_layer(layer);
        layer.used = true;
    }
    return layer;
}

/** Layer-local pixel origin for copying a composite snapshot from a layer. */
struct UiFilterCopyOrigin {
    std::uint32_t x = 0;
    std::uint32_t y = 0;
};

inline UiFilterCopyOrigin ui_filter_copy_origin(const UiRenderFrame& frame,
                                                const UiLayerComposite& composite,
                                                std::uint32_t layer) {
    const auto source_rect = ui_layer_target(frame, layer).rect;
    return {static_cast<std::uint32_t>(composite.left - source_rect.x),
            static_cast<std::uint32_t>(composite.top - source_rect.y)};
}

/** Grow the workspace pool to include `index` and return that slot. */
template <class Workspaces>
inline auto& ensure_ui_filter_workspace(Workspaces& workspaces, std::size_t index) {
    if (workspaces.size() <= index) {
        workspaces.resize(index + 1);
    }
    return workspaces[index];
}

/**
 * Shared orchestration for one UI filter composite: resolve source and
 * destination targets, copy the snapshot, build and execute the filter plan,
 * draw the composited quad, and trim unused workspace targets.
 */
template <class Workspaces, class ResolveTarget, class TexturesOf, class CopySnapshot,
          class EnsurePipeline, class RunDraws, class CompositeDraw, class ReleaseTexture>
inline void execute_ui_filter_composite(Workspaces& workspaces, const UiRenderFrame& frame,
                                        std::size_t index, ResolveTarget&& resolve_target,
                                        TexturesOf&& textures_of, CopySnapshot&& copy_snapshot,
                                        EnsurePipeline&& ensure_pipeline, RunDraws&& run_draws,
                                        CompositeDraw&& composite_draw,
                                        ReleaseTexture&& release_texture) {
    const auto& composite = frame.composites[index];
    if (!composite.index_count) {
        return;
    }
    const auto source = resolve_target(composite.source);
    const auto destination = resolve_target(composite.destination);
    auto& workspace = ensure_ui_filter_workspace(workspaces, index);
    auto& textures = textures_of(workspace);
    textures.begin();
    copy_snapshot(source, textures.get(UiFilterSurface::Snapshot), composite,
                  ui_filter_copy_origin(frame, composite, composite.source));
    if (composite.blend == UiBlendMode::Difference)
        copy_snapshot(destination, textures.get(UiFilterSurface::Backdrop), composite,
                      ui_filter_copy_origin(frame, composite, composite.destination));
    const auto plan = ui_filter_plan(composite);
    if (!plan.draws.empty()) {
        ensure_pipeline();
    }
    run_draws(workspace, textures, plan);
    composite_draw(destination, textures, composite, plan);
    textures.finish(release_texture);
}

} // namespace bbl::pal
