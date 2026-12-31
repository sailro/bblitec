/** The PBR layer setters. */

#include <bblite/runtime.hpp>

#include <optional>
#include <utility>

namespace bbl {

// src/material/pbr/set-unlit.ts and set-skybox.ts: the optional PBR
// features are opt-in setters that flag an existing material and
// register their fragment extension.
void set_pbr_unlit(
    Engine& engine,
    MaterialHandle material,
    std::optional<Color3> unlit_color) {
    bbl::handle_at(engine.materials, material).unlit = true;
    // The pin guards the store, so a call without a tint leaves whatever
    // tint the material already carries rather than resetting it.
    if (unlit_color) {
        bbl::handle_at(engine.materials, material).unlit_color = *unlit_color;
    }
}

void set_pbr_emissive(
    Engine& engine,
    MaterialHandle material,
    Color3 color) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.emissive_factor = color;
    record.has_emissive_color = true;
}

// set-metallic-reflectance.ts conditionally copies the supplied fields and
// always registers the reflectance fragment. Registration is represented in
// the scene-material manifest; the native record holds the fields its pinned
// UBO writer and texture bindings read.
void set_pbr_metallic_reflectance(
    Engine& engine,
    MaterialHandle material,
    bool has_color,
    Color3 color,
    FileTexture metallic_texture,
    FileTexture reflectance_texture) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_metallic_reflectance = true;
    if (has_color) {
        record.metallic_reflectance_color = color;
    }
    if (metallic_texture.data.has_image()) {
        record.metallic_reflectance_texture =
            std::move(metallic_texture.data);
    }
    if (reflectance_texture.data.has_image()) {
        record.reflectance_texture =
            std::move(reflectance_texture.data);
    }
}

// set-subsurface.ts assigns the nested record and registers its fragment.
// This reached slice carries the scalar translucency inputs and the one
// linear thickness map Scene 26 supplies.
void set_pbr_subsurface(
    Engine& engine,
    MaterialHandle material,
    float intensity,
    Color3 color,
    Color3 diffusion_distance,
    float minimum_thickness,
    float maximum_thickness,
    FileTexture thickness_texture) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_subsurface = true;
    record.subsurface_intensity = intensity;
    record.subsurface_color = color;
    record.subsurface_diffusion_distance = diffusion_distance;
    record.subsurface_minimum_thickness = minimum_thickness;
    record.subsurface_maximum_thickness = maximum_thickness;
    if (thickness_texture.data.has_image()) {
        record.thickness_texture = std::move(thickness_texture.data);
    }
}

void set_pbr_skybox(Engine& engine, MaterialHandle material) {
    bbl::handle_at(engine.materials, material).skybox_mode = true;
}

// src/material/pbr/set-sheen.ts, set-clearcoat.ts and set-iridescence.ts
// store the layer's props whole, and each fragment's writer skips a layer
// that is not `isEnabled` (`has_sheen`, `has_clearcoat`,
// `has_iridescence`). The compiler resolved the writers' own defaults at
// the call site, so the values arrive already defaulted.
void set_pbr_sheen(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    Color3 color,
    float roughness,
    float intensity) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_sheen = enabled;
    record.sheen_color = color;
    record.sheen_roughness = roughness;
    record.sheen_intensity = intensity;
}

// The sheen tint texture modulates the colour. It is applied whether or not
// the layer is enabled, matching the pin, where the props object carries the
// texture and the UBO writer is what consults isEnabled.
void set_pbr_sheen_texture(
    Engine& engine,
    MaterialHandle material,
    FileTexture texture) {
    bbl::handle_at(engine.materials, material).sheen_color_texture =
        std::move(texture.data);
}

void set_pbr_clearcoat(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    float intensity,
    float roughness,
    float index_of_refraction,
    float normal_scale) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_clearcoat = enabled;
    record.clearcoat_intensity = intensity;
    record.clearcoat_roughness = roughness;
    record.clearcoat_index_of_refraction = index_of_refraction;
    record.clearcoat_normal_scale = normal_scale;
}

void set_pbr_iridescence(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    float intensity,
    float index_of_refraction,
    float minimum_thickness,
    float maximum_thickness) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_iridescence = enabled;
    record.iridescence_intensity = intensity;
    record.iridescence_index_of_refraction = index_of_refraction;
    record.iridescence_minimum_thickness = minimum_thickness;
    record.iridescence_maximum_thickness = maximum_thickness;
}

// src/material/pbr/enable-pbr-lightmap.ts#setPbrLightmap. The setter's other
// four stamps -- the coord index, the shadowmap blend, the gamma decode and
// the _uv2Mask claim -- are composition input, already spent on the variant
// this material draws through; what survives to run time is the texture the
// extension's own bind hook binds and the level writeLightmapUBO reads,
// whose nullish 1 the record's own default carries.
void set_pbr_lightmap(
    Engine& engine,
    MaterialHandle material,
    FileTexture texture,
    float level) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.lightmap_texture = std::move(texture.data);
    record.lightmap_level = level;
}

// src/material/pbr/fragments/anisotropy-fragment.ts#pbrExt.writeUbo: the
// isEnabled guard is the writer's own, so a disabled layer writes no slice.
// The defaults -- an intensity of one and a [1, 0] direction -- are that
// same writer's own nullish arms, resolved at the call site.
void set_pbr_anisotropy(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    float intensity,
    Vec2 direction) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_anisotropy = enabled;
    record.anisotropy_intensity = intensity;
    record.anisotropy_direction = direction;
}

// src/material/pbr/set-alpha-cutoff.ts#setPbrAlphaCutoff
void set_pbr_alpha_cutoff(Engine& engine, MaterialHandle material, double alpha_cut_off) {
    MaterialRecord& record = bbl::handle_at(engine.materials, material);
    record.has_alpha_cutoff = true;
    if (record.alpha_mode != MaterialAlphaMode::blend) {
        record.alpha_mode = MaterialAlphaMode::mask;
    }
    record.alpha_cutoff = static_cast<float>(alpha_cut_off);
}

} // namespace bbl
