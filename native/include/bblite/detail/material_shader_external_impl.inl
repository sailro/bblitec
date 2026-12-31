/** External textures of a shader material. */

#include <bblite/runtime.hpp>
#include <bblite/units/material_shader_external.hpp>

#include <cstdint>
#include <memory>
#include <utility>

namespace bbl {
using namespace material_shader_external_detail;

ExternalTextureHandle create_external_texture(VideoHandle video) {
    return std::make_shared<const ExternalTexture>(ExternalTexture{std::move(video)});
}

bool is_external_texture_ready(const ExternalTextureHandle& texture) {
    const VideoElement& video = *texture->video;
    return video.ready_state >= video_have_current_data;
}

void set_shader_external_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    ExternalTextureHandle texture) {
    MaterialRecord& record = shader_material(engine, material);
    // `getMaterialSource`: a view binds its source's slot.
    if (record.shader_view_slots) {
        const auto owner = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
        set_shader_external_texture(engine, record.source_material, owner.slot, std::move(texture));
        return;
    }
    external_texture_resolvers_installed = true;
    if (record.shader_external_textures.size() <= slot) {
        record.shader_external_textures.resize(slot + 1);
    }
    if (record.shader_external_textures[slot] == texture) {
        return;
    }
    record.shader_external_textures[slot] = texture;
    // The slot binds the video's frame as any sampler slot binds its texture.
    if (texture && !texture->video->frame.rgba.empty())
        set_shader_pixels_texture(engine, material, slot, texture->video->frame);
    else
        set_shader_texture(engine, material, slot, FileTexture{});
}

} // namespace bbl
