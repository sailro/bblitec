#pragma once

/** The views a node particle set drives. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>

#include <array>
#include <cstddef>
#include <span>
#include <stdexcept>
#include <string_view>

namespace bbl::node_particles_detail {
namespace {

/** Which systems one registerNodeParticleSet call walked, as it walked them. */
struct RegisteredSystem {
    int request;
    int set_index;
    int system_index;
    bool auto_start;
};

struct FrozenColumn {
    std::string_view name;
    std::span<const double> values;
};

struct NativeParticleSystem {
    int set;
    int system;
    void (*init)(const bbl::js::Callback<bbl::js::F32Array()>&, const std::array<float, 16>&);
    void (*start)();
    void (*stop)();
    void (*animate)(double);
    void (*scalar)(const char*, double);
    double (*alive)();
    double (*capacity)();
    bool (*started)();
    bool (*disposed)();
    void (*sync)(Engine&, BillboardSystemHandle);
};

struct ParticleSheetView {
    double cell_width = 0;
    double cell_height = 0;
};

struct SpriteRendererView {
    Engine* engine = nullptr;
    SpriteRendererHandle renderer{};
};

struct BridgeAtlasView {
    Engine* engine = nullptr;
    SpriteAtlasHandle atlas{};
};

/** The pin's `Sprite2DLayer`, over its native record. */
struct BridgeLayerView {
    Engine* engine = nullptr;
    Sprite2DLayerHandle layer{};
    [[nodiscard]] Sprite2DLayerRecord& record() const {
        return bbl::handle_at(engine->sprite_layers, layer);
    }
    [[nodiscard]] BridgeAtlasView atlas() const { return {engine, record().atlas}; }
};

/** A layer's `view`. */
struct BridgeLayerViewport {
    BridgeLayerView layer;
};

[[maybe_unused]] void attach_bridge_layer(const SpriteRendererView& target,
                                          const BridgeLayerView& layer) {
    add_sprite_renderer_layer(*target.engine, target.renderer, layer.layer);
}

[[maybe_unused]] void detach_bridge_layer(const SpriteRendererView& target,
                                          const BridgeLayerView& layer) {
    static_cast<void>(remove_sprite_renderer_layer(*target.engine, target.renderer, layer.layer));
}

[[maybe_unused]] void set_bridge_layer_blend(const BridgeLayerView& layer,
                                             const SpriteBlendDescriptor& blend) {
    layer.record().blend = blend;
}

/** The generated Multiply fragment is the layer's only custom program. */
[[maybe_unused]] void attach_multiply_shader(const BridgeLayerView& layer) {
    layer.record().custom_shader = 1u;
}

template <class Cells> double particle_sprite_cell(const Cells& cells, std::size_t index) {
    if (index >= cells.size())
        throw std::runtime_error("Particle sprite-sheet cell index is undefined.");
    return static_cast<double>(cells[index]);
}

} // namespace
} // namespace bbl::node_particles_detail
