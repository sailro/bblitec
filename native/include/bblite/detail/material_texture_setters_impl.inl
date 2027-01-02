/** The standard material's textures and the plugins' resources. */

#include <bblite/ir_engine.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/material_texture_setters.hpp>

#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl {
using namespace material_texture_setters_detail;

// The plain material.diffuseTexture write, for the one source the reached
// slice gives it: a colour render target.
//
// rtt.ts hands that attachment back as a Texture2D carrying invertY: true,
// and isStandardUvInverted reads exactly that property off the diffuse
// texture, so the material's UV block flips V. A loaded image carries no
// such property -- loadTexture2D flips at upload instead -- which is why
// the record's uv_invert_y and invert_y are separate fields.
void set_standard_diffuse_render_texture(
    Engine& engine,
    MaterialHandle material,
    RenderTextureRef texture) {
    take_standard_diffuse_slot(engine, material).uv_invert_y = true;
    MaterialRecord& record = standard_slot_material(engine, material);
    record.diffuse_render_texture = texture;
    // Set after the take, which clears it: this is the arm the mark
    // belongs to.
    record.has_diffuse_render_texture = true;
}

// The pinned setter stores the texture and registers the emissive
// extension; registration is a bundling concern with no native
// counterpart, because generation composes against every Standard
// extension the pin ships.
void set_standard_emissive_texture(
    Engine& engine,
    MaterialHandle material,
    RenderTextureRef texture) {
    MaterialRecord& record = standard_slot_material(engine, material);
    record.emissive_render_texture = texture;
    record.has_emissive_render_texture = true;
}

// The same slot, filled by a createTexture2DFromPixels texture. Upstream
// has one Texture2D whatever built it and the assignment is a plain field
// write, so the record takes the texels, the sampler, and the texture-object
// properties a marked material's UV transform reads back. rgba_width/height
// are what tell the shared upload these bytes are already texels rather than
// an encoded file.
void set_standard_diffuse_pixels_texture(
    Engine& engine,
    MaterialHandle material,
    const PixelsTexture& texture) {
    take_standard_diffuse_slot(engine, material) = pixels_texture_data(texture);
    standard_slot_material(engine, material).source_albedo_texture = texture;
}

// The same slot, filled by a loaded image -- the third source it takes, and
// the one the .babylon loader already fills for a material it builds. The
// texture object travels whole because the pin has one Texture2D whatever
// loaded it: the upload flip, the sampler and the texture-object invertY
// the Standard UV block reads are all properties of the texture rather than
// of the slot.
void set_standard_diffuse_file_texture(
    Engine& engine,
    MaterialHandle material,
    const FileTexture& texture) {
    take_standard_diffuse_slot(engine, material) = texture.data;
    standard_slot_material(engine, material).source_albedo_texture = texture;
}

// setStandardEmissiveTexture over a loaded image. The render-texture arm
// beside it writes its own pair because a render target is bound as a view
// rather than uploaded; an image fills the record slot the .babylon loader
// fills, and the composed variant takes the non-depth arm of the pin's own
// emissive extension because only a depth render target carries
// _sampleType === "depth".
void set_standard_emissive_file_texture(
    Engine& engine,
    MaterialHandle material,
    const FileTexture& texture) {
    standard_slot_material(engine, material).emissive_texture = texture.data;
}

// set-std-lightmap.ts: the file texture retains its upload, sampler,
// transform and encoding. Generation performs the extension registration.
void set_standard_lightmap_texture(Engine& engine, MaterialHandle material, const FileTexture& texture) {
    auto& record = standard_slot_material(engine, material);
    if (!record.standard_material) throw std::runtime_error("Standard lightmap requires a Standard material.");
    record.lightmap_texture = texture.data;
}

// src/material/enable-material-uv-transform.ts enableMaterialUvTransform
//
// Upstream this marks the material and preloads the extension's fragment
// module so the group builder can compose it. Generation composes against
// the extension either way, so the mark is the whole native contract: it is
// what stdUvTransformExt._meshFeatures reads back, and therefore what
// standard_material_features ORs into the variant key.
void enable_material_uv_transform(
    Engine& engine,
    MaterialHandle material) {
    standard_slot_material(engine, material).has_uv_transform = true;
}

// src/material/plugin/std-plugin-bridge.ts registerStdPlugins
//
// Upstream this walks the scene's meshes and pre-bakes a per-signature
// index into each Standard plugin material's cached _renderFeatures, because
// _computeStandardMaterialFeatures is not extension-extensible and the index
// has to be there before the build reads it. Generation performs the same
// numbering (the pin is handed the lists in this order and checked), so what
// travels here is the index the material carries -- and
// standard_material_features shifts it back into the variant key exactly as
// the pin's OR does.
void set_material_plugins(
    Engine& engine,
    MaterialHandle material,
    std::uint8_t signature_index) {
    MaterialRecord& record = standard_slot_material(engine, material);
    record.plugin_signature_index = signature_index;
    record.uncomposed_plugins.reset();
    // Upstream a second `material.plugins = [...]` replaces the list the
    // bridge reads, so the textures the previous list bound go with it.
    record.plugin_textures.clear();
    record.plugin_uniform_writers.reset();
    record.plugin_uniform_states.clear();
}

// `material.plugins = [...material.plugins, plugin]`: the list grows, so the
// textures and uniform writers its earlier plugins bound stay, and the new
// plugin's follow them.
void set_material_plugin_signature(
    Engine& engine,
    MaterialHandle material,
    std::uint8_t signature_index) {
    standard_slot_material(engine, material).plugin_signature_index = signature_index;
}

void add_material_plugin_uniform_writer(
    Engine& engine, MaterialHandle material, MaterialRecord::PluginUniformWriter writer) {
    auto& writers = standard_slot_material(engine, material).plugin_uniform_writers;
    if (!writers) writers = std::make_shared<std::vector<MaterialRecord::PluginUniformWriter>>();
    writers->push_back(std::move(writer));
}

// src/material/plugin/plugin-bridge-shared.ts bindPluginTextures
//
// One texture a plugin's bindTextures pushed, appended in that order --
// which is the order the pin pushes the bind entries in, and therefore the
// order the composed fragment declared its getSamplers pairs. This arm
// takes a createTexture2DFromPixels texture: the texels are the value, and
// rgba_width/height are what tell the shared upload so.
void add_material_plugin_pixels_texture(
    Engine& engine,
    MaterialHandle material,
    const PixelsTexture& texture,
    std::string texture_name,
    std::string sampler_name) {
    standard_slot_material(engine, material)
        .plugin_textures.push_back(MaterialPluginTexture{
            pixels_texture_data(texture), std::move(texture_name), std::move(sampler_name)});
}

// The same binding filled by a loaded image. The texture object travels
// whole because the pin has one Texture2D whatever loaded it: the upload
// flip, the sampler and the encoding its view takes are the texture's.
void add_material_plugin_file_texture(
    Engine& engine,
    MaterialHandle material,
    const FileTexture& texture,
    std::string texture_name,
    std::string sampler_name) {
    standard_slot_material(engine, material).plugin_textures.push_back(
        MaterialPluginTexture{texture.data, std::move(texture_name), std::move(sampler_name)});
}

} // namespace bbl
