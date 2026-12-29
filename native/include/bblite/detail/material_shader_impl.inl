/** A shader material's uniforms, buffers and flags. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <cstdint>
#include <stdexcept>
#include <string>

namespace bbl {

[[noreturn]] void refuse_shader_material_view(const Engine& engine, MaterialHandle view, const char* maker) {
    throw std::runtime_error(
        std::string(maker) + " redefines a view of the shader material '" +
        upstream::shader_variant_info(bbl::handle_at(engine.materials, view).shader_variant).name +
        "' with a program generation did not derive.");
}

MaterialRecord& shader_material(Engine& engine, MaterialHandle handle) {
    if (!handle_names_record(engine.materials, handle)) {
        throw std::runtime_error("Invalid shader material handle.");
    }
    MaterialRecord& material = bbl::handle_at(engine.materials, handle);
    if (!material.shader_material || !material.shader_uniforms) {
        throw std::runtime_error("Material is not a shader material.");
    }
    return material;
}

js::Nullable<StoredTexture> shader_slot_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot) {
    MaterialRecord& record = shader_material(engine, material);
    const auto owner = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
    if (shader_slot_binds_per_draw(owner.material, owner.slot))
        throw std::runtime_error("A ShaderMaterial texture slot read holds a render-target or shadow texture, which its 'current' does not represent natively.");
    if (owner.slot >= owner.material.shader_textures.size() ||
        !owner.material.shader_textures[owner.slot].data.has_image())
        return {};
    return StoredTexture{owner.material.shader_textures[owner.slot]};
}

js::Nullable<StorageBufferHandle> shader_slot_storage_buffer(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot) {
    MaterialRecord& record = shader_material(engine, material);
    const auto owner = shader_slot_owner(engine, record, ShaderDeclarationList::storage_buffers, slot);
    if (owner.slot >= owner.material.shader_storage_buffers.size() ||
        owner.material.shader_storage_buffers[owner.slot].value == invalid_handle)
        return {};
    return owner.material.shader_storage_buffers[owner.slot];
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0) {
    const float values[1] = {v0};
    set_shader_uniform_values(engine, material, offset, 1u, values);
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0,
    float v1) {
    const float values[2] = {v0, v1};
    set_shader_uniform_values(engine, material, offset, 2u, values);
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0,
    float v1,
    float v2) {
    const float values[3] = {v0, v1, v2};
    set_shader_uniform_values(engine, material, offset, 3u, values);
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0,
    float v1,
    float v2,
    float v3) {
    const float values[4] = {v0, v1, v2, v3};
    set_shader_uniform_values(engine, material, offset, 4u, values);
}

void set_shader_storage_buffer(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    StorageBufferHandle buffer) {
    MaterialRecord& record = shader_material(engine, material);
    if (storage_buffer_record(engine, buffer).disposed) {
        throw std::runtime_error("Invalid shader storage buffer.");
    }
    const auto [slots, at] = shader_slot_owner(engine, record, ShaderDeclarationList::storage_buffers, slot);
    if (slots.shader_storage_buffers.size() <= at) {
        slots.shader_storage_buffers.resize(at + 1);
    }
    if (slots.shader_storage_buffers[at] == buffer)
        return;
    slots.shader_storage_buffers[at] = buffer;
    ++record.shader_resource_version;
}

void set_shadow_caster_material(
    Engine& engine,
    MaterialHandle material,
    MaterialHandle caster) {
    MaterialRecord& record = shader_material(engine, material);
    static_cast<void>(shader_material(engine, caster));
    record.shadow_caster_material = caster;
}

void set_alpha_to_coverage(
    Engine& engine,
    MaterialHandle material,
    bool enabled) {
    shader_material(engine, material).alpha_to_coverage = enabled;
}

} // namespace bbl
