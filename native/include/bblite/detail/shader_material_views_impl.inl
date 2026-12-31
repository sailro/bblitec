/** The program a ShaderMaterial view derives. */

#include <bblite/runtime.hpp>

#include <cstdint>
#include <stdexcept>

namespace bbl {

void derive_shader_material_view(
    Engine& engine,
    MaterialHandle view,
    std::uint32_t variant,
    bool transmissive) {
    MaterialRecord& record = bbl::handle_at(engine.materials, view);
    if (!record.shader_material || record.no_color ||
        record.source_material.value == invalid_handle) {
        throw std::runtime_error("A derived program needs a ShaderMaterial view.");
    }
    apply_shader_material_variant(record, variant);
    record.shader_transmissive = transmissive;
    bind_shader_view_slots(engine, view);
}

std::uint32_t shader_material_view_variant(
    const Engine& engine,
    MaterialHandle view) {
    const MaterialRecord& record = bbl::handle_at(engine.materials, view);
    if (!record.shader_material || record.source_material.value == invalid_handle) {
        throw std::runtime_error("A derived program needs a ShaderMaterial view.");
    }
    return record.shader_variant;
}

} // namespace bbl
