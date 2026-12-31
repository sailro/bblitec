#pragma once

/** The material a texture setter writes. */

#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl::material_texture_setters_detail {
namespace {

[[maybe_unused]] MaterialRecord& standard_slot_material(Engine& engine, MaterialHandle material) {
    if (!handle_names_record(engine.materials, material)) {
        throw std::runtime_error("Invalid material handle.");
    }
    return bbl::handle_at(engine.materials, material);
}

// Upstream diffuseTexture is ONE field, and every write to it replaces
// whatever was there. The record splits it into two representations -- a
// render-target reference behind has_diffuse_render_texture, and the
// base_color_texture bytes -- and the render-target half WINS at binding
// resolution in both PALs, so a slot left holding a stale mark shades
// through the wrong texture or aborts the pass outright. Every arm below
// therefore takes the slot through this, which empties both halves first.
// One writer per slot is the type-level rule; clearing per arm was the
// whack-a-mole that made this necessary.
[[maybe_unused]] TextureData& take_standard_diffuse_slot(Engine& engine, MaterialHandle material) {
    MaterialRecord& record = standard_slot_material(engine, material);
    record.has_diffuse_render_texture = false;
    record.base_color_texture = TextureData{};
    record.source_albedo_texture.reset();
    return record.base_color_texture;
}

} // namespace
} // namespace bbl::material_texture_setters_detail
