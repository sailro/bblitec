// SDL_GPU scene meshes: vertex and material bindings, shader storage,
// the scene mesh upload and its release. Dawn's twin is
// pal_dawn_scene_meshes.cpp.
#include "pal_gpu_surface.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_gpu_pipeline.hpp"
#include <bblite/features/compute_buffers.hpp>
#include <bblite/features/device_recovery.hpp>
#include <bblite/features/has_material_plugin_textures.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/mesh_geometry_update.hpp>
#include <bblite/features/mesh_opacity.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/features/shadows_csm.hpp>
#include <bblite/features/thin_instance_gpu_culling.hpp>
#include <bblite/features/thin_instances.hpp>

#include "pal_sdl_gpu_scene.hpp"
#include "pal_scene_synchronize.hpp"
#include "pal_texture_sampler_cache.hpp"
#include <unordered_set>
#if BBLITE_GPU_MORPH_STORAGE
#include <bblite/upstream/morph_targets.hpp>
#endif

namespace bbl::pal {
inline namespace sdl_scene {

#if BBLITE_HAS_PBR_RENDERER
void push_mesh_stage_blocks(SDL_GPUCommandBuffer* command, const Scene& scene, const Engine& engine,
                            const MeshRecord& mesh) {
    const std::array<float, 16> world = mesh_block_world(scene, engine, mesh);
    SdlGpuWriteDevice{}.write_vertex_uniform(command, mesh_world_uniform_slot, world.data(),
                                             sizeof(world));
#if BBLITE_GPU_DEFORMATION
    const DeformationUniforms deformation = build_deformation_uniforms(mesh);
    SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, &deformation, sizeof(deformation));
#endif
}

SDL_GPUBuffer* morph_storage_buffer_for(const GpuMesh& mesh, const std::string& name) {
#if BBLITE_GPU_MORPH_STORAGE
    switch (morph_storage_slot_for(name)) {
    case MorphStorageSlot::deltas:
        return mesh.morph_deltas;
    case MorphStorageSlot::weights:
        return mesh.morph_weights;
    case MorphStorageSlot::none:
        return nullptr;
    }
#else
    (void)mesh;
    (void)name;
#endif
    return nullptr;
}

void bind_composed_mesh_vertex_buffers(SDL_GPURenderPass* pass, SDL_GPUBuffer* vertices,
                                       SDL_GPUBuffer* instances, SDL_GPUBuffer* colors,
                                       SdlPassUniformCache* pass_cache) {
    std::array<SDL_GPUBufferBinding, vertex_streams.size()> bindings{};
    bindings[0] = SDL_GPUBufferBinding{vertices, 0};
    Uint32 count = 1;
    if (instances) {
        bindings[1] = SDL_GPUBufferBinding{instances, 0};
        count = 2;
        if (colors) {
            bindings[2] = SDL_GPUBufferBinding{colors, 0};
            count = 3;
        }
    }
    if (pass_cache) {
        pass_cache->bind_vertex_buffers(pass, {bindings.data(), count});
        return;
    }
    SDL_BindGPUVertexBuffers(pass, 0, bindings.data(), count);
}

SDL_GPUGraphicsPipeline* secondary_pipeline_for(const SecondaryPipelines& pipelines,
                                                upstream::RenderPipelineKind kind,
                                                std::uint32_t shader_variant,
                                                const char* dispatch) {
    const RenderPipelineKindTraits traits = pipeline_kind_traits(kind);
    switch (traits.family) {
    case upstream::RenderMaterialKind::pbr:
        gpu_error((std::string(dispatch) + " reached a PBR pipeline kind; the pinned branch owns "
                                           "every PBR draw.")
                      .c_str());
    case upstream::RenderMaterialKind::standard:
        gpu_error((std::string(dispatch) + " reached a Standard pipeline kind; the pinned branch "
                                           "owns every Standard draw.")
                      .c_str());
    case upstream::RenderMaterialKind::shader: {
        const std::vector<SDL_GPUGraphicsPipeline*>* variants =
            pipeline_kind_wants_a2c(kind) ? pipelines.shader_a2c : pipelines.shader;
        const std::size_t slot = shader_pipeline_slot(shader_variant, kind.clockwise_front_face);
        return variants && slot < variants->size() ? (*variants)[slot] : nullptr;
    }
    case upstream::RenderMaterialKind::node:
        // Node draws bind their own compiled graphs; a node kind here
        // returns nothing and the caller refuses by name.
        return nullptr;
    }
    return nullptr;
}

GpuMeshSlotMembers mesh_slot_members(upstream::MaterialTextureSource source) {
    using Source = upstream::MaterialTextureSource;
    switch (source) {
    case Source::base_color:
        return {&GpuMesh::base_color, &GpuMesh::base_color_sampler};
    case Source::specular_or_metallic_roughness:
        return {&GpuMesh::metallic_roughness, &GpuMesh::metallic_roughness_sampler};
    case Source::opacity_or_normal:
        return {&GpuMesh::normal, &GpuMesh::normal_sampler};
    case Source::ambient_or_emissive:
        return {&GpuMesh::emissive, &GpuMesh::emissive_sampler};
    case Source::standard_emissive:
        return {&GpuMesh::standard_emissive, &GpuMesh::standard_emissive_sampler};
#if BBLITE_MATERIAL_TRANSMISSION_MAP
    case Source::transmission:
        return {&GpuMesh::transmission, &GpuMesh::transmission_sampler};
#endif
#if BBLITE_MATERIAL_THICKNESS_MAP
    case Source::thickness:
        return {&GpuMesh::thickness, &GpuMesh::thickness_sampler};
#endif
#if BBLITE_MATERIAL_CLEARCOAT
    case Source::clearcoat:
        return {&GpuMesh::clearcoat, &GpuMesh::clearcoat_sampler};
    case Source::clearcoat_roughness:
        return {&GpuMesh::clearcoat_roughness, &GpuMesh::clearcoat_roughness_sampler};
    case Source::clearcoat_normal:
        return {&GpuMesh::clearcoat_normal, &GpuMesh::clearcoat_normal_sampler};
#endif
#if BBLITE_MATERIAL_SHEEN
    case Source::sheen_color:
        return {&GpuMesh::sheen_color, &GpuMesh::sheen_color_sampler};
    case Source::sheen_roughness:
        return {&GpuMesh::sheen_roughness, &GpuMesh::sheen_roughness_sampler};
#endif
#if BBLITE_MATERIAL_IRIDESCENCE
    case Source::iridescence:
        return {&GpuMesh::iridescence, &GpuMesh::iridescence_sampler};
    case Source::iridescence_thickness:
        return {&GpuMesh::iridescence_thickness, &GpuMesh::iridescence_thickness_sampler};
#endif
#if BBLITE_MATERIAL_LIGHTMAP
    case Source::lightmap:
        return {&GpuMesh::lightmap, &GpuMesh::lightmap_sampler};
#endif
#if BBLITE_MATERIAL_BENT_NORMAL
    case Source::bent_normal:
        return {&GpuMesh::bent_normal, &GpuMesh::bent_normal_sampler};
#endif
#if BBLITE_MATERIAL_METALLIC_REFLECTANCE_MAP
    case Source::metallic_reflectance:
        return {&GpuMesh::metallic_reflectance, &GpuMesh::metallic_reflectance_sampler};
#endif
#if BBLITE_MATERIAL_REFLECTANCE_MAP
    case Source::reflectance:
        return {&GpuMesh::reflectance, &GpuMesh::reflectance_sampler};
#endif
#if BBLITE_MATERIAL_ANISOTROPY_MAP
    case Source::anisotropy:
        return {&GpuMesh::anisotropy, &GpuMesh::anisotropy_sampler};
#endif
#if BBLITE_MATERIAL_TRANSLUCENCY_COLOR_MAP
    case Source::translucency_color:
        return {&GpuMesh::translucency_color, &GpuMesh::translucency_color_sampler};
#endif
#if BBLITE_MATERIAL_TRANSLUCENCY_INTENSITY_MAP
    case Source::translucency_intensity:
        return {&GpuMesh::translucency_intensity, &GpuMesh::translucency_intensity_sampler};
#endif
#if BBLITE_MATERIAL_SPEC_GLOSS
    case Source::spec_gloss:
        return {&GpuMesh::spec_gloss, &GpuMesh::spec_gloss_sampler};
#endif
#if BBLITE_MATERIAL_OCCLUSION_UV2
    case Source::occlusion_uv2:
        return {&GpuMesh::occlusion, &GpuMesh::occlusion_sampler};
#endif
#if BBLITE_MATERIAL_STANDARD_BUMP
    case Source::standard_bump:
        return {&GpuMesh::standard_bump, &GpuMesh::standard_bump_sampler};
#endif
#if BBLITE_MATERIAL_STANDARD_REFLECTION
    case Source::standard_reflection:
        return {&GpuMesh::standard_reflection, &GpuMesh::standard_reflection_sampler};
#endif
#if BBLITE_MATERIAL_PARALLAX_OCCLUSION
    case Source::parallax_height:
        return {&GpuMesh::parallax_height, &GpuMesh::parallax_height_sampler};
#endif
    default:
        return {};
    }
}

void bind_mesh_vertex_buffers(SDL_GPURenderPass* pass, const GpuMesh& mesh,
                              SdlPassUniformCache* pass_cache) {
#if BBLITE_GPU_INSTANCE_COLORS
    SDL_GPUBuffer* colors = mesh.instance_colors;
#else
    SDL_GPUBuffer* colors = nullptr;
#endif
    bind_composed_mesh_vertex_buffers(pass, mesh.vertices, mesh.instances, colors, pass_cache);
#if BBLITE_GPU_MORPH_STORAGE
    const std::array<SDL_GPUBuffer*, 2> storage{
        mesh.morph_deltas,
        mesh.morph_weights,
    };
    if (pass_cache) {
        pass_cache->bind_storage(pass, false, storage);
    } else {
        SDL_BindGPUVertexStorageBuffers(pass, 0, storage.data(),
                                        static_cast<Uint32>(storage.size()));
    }
#endif
}

void sync_shader_storage_buffers(GpuState& state, const Engine& engine,
                                 GpuBufferUploadBatch& uploads) {
    sync_storage_records(
        engine.storage_buffers, state.storage_buffers, [&] { ++state.storage_cache_serial; },
        [&](SDL_GPUBuffer* buffer) { SDL_ReleaseGPUBuffer(state.device, buffer); },
        [&](const void* bytes, std::size_t size) {
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
            // A variant's instance stage reads the material's buffers in the cull pass too.
            constexpr SDL_GPUBufferUsageFlags usage =
                SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ;
#else
            constexpr SDL_GPUBufferUsageFlags usage = SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ;
#endif
            return uploads.upload(usage, bytes, size);
        },
        [&](SDL_GPUBuffer* buffer, const void* bytes, std::size_t size) {
            uploads.update(buffer, bytes, size);
        },
        [](const Engine::StorageBufferRecord& source) -> GpuState::StorageBuffer {
            if (!source.gpu || source.disposed)
                return {};
#if BBLITE_COMPUTE_BUFFERS
            if (!source.gpu->allocation) {
                GpuState::StorageBuffer lost;
                lost.lost = true;
                return lost;
            }
            const auto allocation =
                std::dynamic_pointer_cast<SdlStorageBuffer>(source.gpu->allocation);
            if (!allocation || !allocation->buffer)
                throw std::runtime_error("Storage allocation does not belong to SDL_GPU.");
            return {allocation->buffer, static_cast<std::size_t>(source.byte_length),
                    source.version, source.gpu};
#else
            throw std::runtime_error("This renderer has no owned storage-buffer support.");
#endif
        });
}

SDL_GPUBuffer* shader_storage_buffer_at(GpuState& state, const Engine& engine,
                                        const MaterialRecord& material, std::size_t declared_slot) {
    if (declared_slot == std::numeric_limits<std::size_t>::max())
        return nullptr;
    const auto owner = shader_slot_owner(engine, material, ShaderDeclarationList::storage_buffers,
                                         static_cast<std::uint32_t>(declared_slot));
    if (owner.slot >= owner.material.shader_storage_buffers.size())
        return nullptr;
    const StorageBufferHandle handle = owner.material.shader_storage_buffers[owner.slot];
    if (handle.value < state.storage_buffers.size() &&
        handle_at(state.storage_buffers, handle).lost && engine.assert_storage_buffer_handle)
        engine.assert_storage_buffer_handle(engine, handle.value);
    return handle.value < state.storage_buffers.size()
               ? handle_at(state.storage_buffers, handle).buffer
               : nullptr;
}

SDL_GPUBuffer* shader_storage_buffer(GpuState& state, const Engine& engine,
                                     const MaterialRecord& material,
                                     const upstream::ShaderVariantInfo& info,
                                     const std::string& name) {
    const auto declared = std::find_if(
        info.storage_buffers.begin(), info.storage_buffers.end(),
        [&](const upstream::ShaderStorageBufferInfo& candidate) { return name == candidate.name; });
    if (declared == info.storage_buffers.end())
        return nullptr;
    return shader_storage_buffer_at(
        state, engine, material, static_cast<std::size_t>(declared - info.storage_buffers.begin()));
}

/** The device's one cached sampler for a `TextureSamplerState` (material or render target). */
SDL_GPUSampler* sdl_render_texture_sampler(GpuState& state, const TextureSamplerState& sampler) {
    return cached_texture_sampler(state.render_texture_samplers, sampler,
                                  [&](const TextureSamplerState& made) {
                                      return create_texture_sampler(state.device, made);
                                  });
}

SDL_GPUTextureSamplerBinding
shader_material_texture_binding(GpuState& state, const Engine& engine,
                                const MaterialRecord& material,
                                const upstream::ShaderVariantInfo& info,
                                const std::vector<SDL_GPUTextureSamplerBinding>& uploaded,
                                std::string_view name, std::size_t slot, bool* target_out) {
    if (slot == std::numeric_limits<std::size_t>::max())
        gpu_error(shader_sampler_unmapped(info, std::string(name)).c_str());
    const auto owner = shader_slot_owner(engine, material, ShaderDeclarationList::samplers,
                                         static_cast<std::uint32_t>(slot));
#if BBLITE_SHADOWS_CSM
    if (owner.slot < owner.material.shader_csm_textures.size() &&
        owner.material.shader_csm_textures[owner.slot].value != invalid_handle) {
#if BBLITE_SHADOW_RECEIVERS
        if (target_out)
            *target_out = true;
        return csm_receiver_binding(state, owner.material.shader_csm_textures[owner.slot]);
#else
        gpu_error("Shader CSM texture in a build with no shadow receiver.");
#endif
    }
#endif
    // Resolve targets per draw so resize/rebuild replaces both stages' views.
    if (owner.slot < owner.material.shader_render_textures.size() &&
        owner.material.shader_render_textures[owner.slot]) {
        const RenderTextureRef& reference = *owner.material.shader_render_textures[owner.slot];
        if (target_out)
            *target_out = true;
#if BBLITE_RENDER_TASK_TRANSMISSION
        if (reference.source == RenderTextureSource::transmission_color ||
            reference.source == RenderTextureSource::transmission_depth)
            return task_transmission_binding(state, engine, reference);
#endif
        SDL_GPUTexture* texture = sdl_shader_render_texture(state, engine, reference);
        // The pin binds the texture's own sampler (`tex.sampler`).
        const TextureSamplerState* written = render_texture_sampler(engine, reference);
        return {texture,
                written ? sdl_render_texture_sampler(state, *written) : state.ground_sampler};
    }
    if (slot >= uploaded.size())
        gpu_error(shader_sampler_shortfall(info, uploaded.size()).c_str());
    const auto binding = uploaded[slot];
    if (!binding.texture || !binding.sampler) {
        gpu_error(
            (std::string("Shader material texture '") + std::string(name) + "' is not ready.")
                .c_str());
    }
    return binding;
}

void bind_shader_material_textures(GpuState& state, SDL_GPURenderPass* pass,
                                   [[maybe_unused]] const Scene& scene, const Engine& engine,
                                   MaterialHandle material_handle, std::uint32_t variant,
                                   const GpuMesh& mesh, bool no_discard,
                                   const StagedShaderVertex* staged) {
    const MaterialRecord& material = handle_at(engine.materials, material_handle);
    const auto& uploaded = shader_draw_textures(state.shared_shader_material_textures,
                                                mesh.shared_shader_textures, material_handle)
                               .bindings;
    const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
    const auto resolve = [&](const std::string& name, std::size_t slot) {
        return shader_material_texture_binding(state, engine, material, info, uploaded, name,
                                               slot);
    };
    // Active sidecars also handle texture-free shadow casters and textureLoad slots.
    const auto bind = [&](const PinnedStageSlots& stage, const ShaderStageTextureSlots& declared,
                          bool fragment, const char* what) {
        bind_stage_textures(
            pass, stage, fragment, what, state.shader_texture_binding_scratch,
            [&](const std::string& name, std::size_t packed) {
                return resolve(name, declared.sampled[packed]);
            },
            [&](const std::string& name, std::size_t packed) {
                return resolve(name, declared.storage[packed]);
            },
            &state.pass_uniforms);
    };
    ensure_shader_variant_slots(state, variant);
    bind(staged ? *staged->slots : state.shader_vertex_slots[variant],
         staged ? *staged->textures : state.shader_vertex_texture_slots[variant], false,
         "shader vertex");
    bind(no_discard ? state.shader_fragment_no_discard_slots[variant]
                    : state.shader_fragment_slots[variant],
         no_discard ? state.shader_fragment_no_discard_texture_slots[variant]
                    : state.shader_fragment_texture_slots[variant],
         true, no_discard ? "shader fragment no_discard" : "shader fragment");
}

void release_gpu_mesh_resources([[maybe_unused]] GpuState* state, GpuMeshResources& mesh) noexcept {
    if (mesh.owns_vertex_buffer) {
        state->kept_buffers.release(state->device, mesh.vertices);
    }
    if (mesh.owns_index_buffer) {
        state->kept_buffers.release(state->device, mesh.indices);
    }
    if (mesh.shared_geometry) {
        release_shared_user(mesh.shared_geometry, "Shader geometry reference count underflow.");
    }
#if BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_SKELETON
    if (mesh.pinned_bone_texture) {
        SDL_ReleaseGPUTexture(state->device, mesh.pinned_bone_texture);
        mesh.pinned_bone_texture = nullptr;
        mesh.pinned_bone_count = 0;
    }
#endif
#if BBLITE_PBR_VARIANTS > 0
#if BBLITE_VAT
    if (mesh.pinned_vat_texture) {
        SDL_ReleaseGPUTexture(state->device, mesh.pinned_vat_texture);
        mesh.pinned_vat_texture = nullptr;
        mesh.pinned_vat_bones = 0;
        mesh.pinned_vat_frames = 0;
    }
#if BBLITE_VAT_INSTANCES
    if (mesh.pinned_vat_instance_texture) {
        SDL_ReleaseGPUTexture(state->device, mesh.pinned_vat_instance_texture);
        mesh.pinned_vat_instance_texture = nullptr;
        mesh.pinned_vat_instance_texels = 0;
        mesh.pinned_vat_instance_version = 0;
    }
#endif
#endif
#endif
#if BBLITE_GPU_INSTANCE_COLORS
    if (!mesh.instance_color_owner)
        state->kept_buffers.release(state->device, mesh.instance_colors);
#endif
#if BBLITE_GPU_MORPH_STORAGE
    if (mesh.owns_morph_buffers) {
        state->kept_buffers.release(state->device, mesh.morph_deltas);
        state->kept_buffers.release(state->device, mesh.morph_weights);
    }
#endif
#if BBLITE_MESH_OPACITY
    for (GpuMesh::MeshOpacityStorage& binding : mesh.mesh_opacity)
        state->kept_buffers.release(state->device, binding.buffer);
#endif
#if BBLITE_MATERIAL_STANDARD_PARALLAX
    if (mesh.standard_parallax_storage)
        state->kept_buffers.release(state->device, mesh.standard_parallax_storage);
#endif
    if (mesh.shared_composed_textures) {
        release_shared_user(mesh.shared_composed_textures,
                            "Composed material texture reference count underflow.");
    }
    // The shader material's own pairs, which the upload loop created
    // outside the slot table.
    if (mesh.shared_shader_textures) {
        release_shared_user(mesh.shared_shader_textures,
                            "Shader material texture reference count underflow.");
    } else {
        release_sprite_fragment_textures(state->device, mesh.shader_textures);
    }
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    if (mesh.shared_plugin_textures) {
        release_shared_user(mesh.shared_plugin_textures,
                            "Plugin material texture reference count underflow.");
    }
#endif
    mesh = GpuMeshResources{};
}

void prune_shared_shader_geometries(GpuState& state) {
    prune_unused_shared(state.shared_shader_geometries, [&](SharedShaderGeometry& geometry) {
        state.kept_buffers.release(state.device, geometry.vertex_buffer.release());
        state.kept_buffers.release(state.device, geometry.index_buffer.release());
    });
}

void upload_material_slot_texture(GpuState& state, SharedMaterialTextures& textures,
                                  const TextureData& data) {
    if (data.render_source) {
        textures.bindings.push_back({nullptr, nullptr});
        return;
    }
    if (const auto& source = data.gpu_source) {
        const auto image = std::dynamic_pointer_cast<SdlComputeTexture>(source->allocation);
        if (source->owners == 0 || !image || !image->texture || !image->sampler)
            throw std::runtime_error("Material texture has no live SDL sampled allocation.");
        textures.append_borrowed_texture(source, image->texture, image->sampler);
        return;
    }
    auto image = state.shared_material_images.acquire(data, data.srgb, {255, 255, 255, 255}, [&] {
        return OwnedSdlTexture{upload_texture(state.device, data, data.srgb, {255, 255, 255, 255}),
                               {state.device}};
    });
    textures.append_shared_texture(std::move(image),
                                   sdl_render_texture_sampler(state, data.sampler));
}

void upload_shader_material_textures(GpuState& state, const Engine& engine,
                                     const MaterialRecord& material,
                                     SharedShaderMaterialTextures& textures) {
    if (material.node_material) {
        textures.reserve(material.shader_textures.size());
        for (const FileTexture& texture : material.shader_textures) {
            upload_material_slot_texture(state, textures, texture.data);
        }
    } else {
        ensure_shader_variant_slots(state, material.shader_variant);
        const upstream::ShaderVariantInfo& shader_info =
            upstream::shader_variant_info(material.shader_variant);
        textures.reserve(shader_info.samplers.size());
        std::unordered_set<std::string> reached;
        for (const PinnedStageSlots* stage :
             {&state.shader_vertex_slots[material.shader_variant],
              &state.shader_fragment_slots[material.shader_variant]}) {
            reached.insert(stage->textures.begin(), stage->textures.end());
            reached.insert(stage->storage_textures.begin(), stage->storage_textures.end());
        }
        for (std::size_t slot = 0; slot < shader_info.samplers.size(); ++slot) {
            if (!reached.contains(shader_info.samplers[slot])) {
                textures.bindings.emplace_back();
                continue;
            }
            const auto owner = shader_slot_owner(engine, material, ShaderDeclarationList::samplers,
                                                 static_cast<std::uint32_t>(slot));
            const auto& owned = owner.material.shader_textures;
            if (owner.slot >= owned.size())
                gpu_error(shader_sampler_shortfall(shader_info, owned.size()).c_str());
            if (shader_slot_binds_per_draw(owner.material, owner.slot))
                textures.bindings.emplace_back();
            else
                upload_material_slot_texture(state, textures, owned[owner.slot].data);
        }
    }
    textures.texture_version =
        shader_slot_version(engine, material, &MaterialRecord::shader_texture_version);
}

SharedShaderMaterialTextures& ensure_shader_material_textures(GpuState& state, const Engine& engine,
                                                              MaterialHandle material) {
    if (auto* existing =
            find_shared_shader_material_textures(state.shared_shader_material_textures, material))
        return *existing;
    auto created = std::make_unique<SharedShaderMaterialTextures>(state.device);
    created->material = material;
    upload_shader_material_textures(state, engine, handle_at(engine.materials, material), *created);
    state.shared_shader_material_textures.push_back(std::move(created));
    return *state.shared_shader_material_textures.back();
}

void refresh_shader_material_textures(GpuState& state, const Engine& engine) {
    bool changed = false;
    for (const auto& textures : state.shared_shader_material_textures) {
        const auto* material = handle_find(engine.materials, textures->material);
        if (!material ||
            textures->texture_version ==
                shader_slot_version(engine, *material, &MaterialRecord::shader_texture_version))
            continue;
        SharedShaderMaterialTextures replacement(state.device);
        upload_shader_material_textures(state, engine, *material, replacement);
        textures->swap(replacement);
        textures->texture_version = replacement.texture_version;
        changed = true;
    }
    if (changed)
        state.shared_material_images.prune();
}

void prune_shared_shader_material_textures(GpuState& state) {
    prune_unused_shared(state.shared_shader_material_textures,
                        [](SharedShaderMaterialTextures& textures) { textures.clear(); });
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    prune_unused_shared(state.shared_plugin_material_textures,
                        [](SharedPluginMaterialTextures& textures) { textures.clear(); });
#endif
    state.shared_material_images.prune();
}

void prune_shared_composed_material_textures(GpuState& state) {
    prune_unused_shared(state.shared_composed_material_textures,
                        [](SharedComposedMaterialTextures& textures) { textures.clear(); });
}
#endif

} // namespace sdl_scene
} // namespace bbl::pal

namespace bbl::pal {

#if BBLITE_HAS_PBR_RENDERER
GpuMesh upload_sdl_gpu_scene_mesh(GpuState& state, Engine& engine, const upstream::RenderItem& item,
                                  GpuBufferUploadBatch* buffer_uploads) {
    const ModelGeometry& geometry = engine.geometries[item.geometry];
    const MeshRecord& mesh_record = handle_at(engine.meshes, item.mesh);
    const auto& upload_indices = mesh_gpu_indices(geometry);
    const std::size_t vertex_count = mesh_gpu_vertex_count(geometry);
    const std::size_t vertex_bytes = vertex_count * sizeof(GpuVertex);
    const PrepackedSceneMeshEntry* prepacked = nullptr;
    if (const auto* prepacked_map = active_prepacked_scene_meshes()) {
        bool gpu_deform = false;
#if BBLITE_GPU_DEFORMATION
        gpu_deform = mesh_record.gpu_deformation;
#endif
        if (const auto found = prepacked_map->find({item.geometry, gpu_deform});
            found != prepacked_map->end() && found->second.vertices.size() == vertex_count) {
            prepacked = &found->second;
        }
    }
    const bool shader_material = item.material_kind == upstream::RenderMaterialKind::shader;
    const auto upload_mesh_buffer = [&, buffer_uploads](SDL_GPUBufferUsageFlags usage,
                                                        const void* data, std::size_t size) {
        return upload_nonempty_sdl_buffer(state, buffer_uploads, usage, data, size);
    };
    // The indices in the narrowest element size that holds them, which the owner records.
    const auto upload_index_buffer = [&](SDL_GPUIndexElementSize& element_size) {
        const PackedMeshIndices packed =
            pack_mesh_indices(upload_indices, mesh_index_element_size(upload_indices));
        element_size = packed.element_size;
        return upload_mesh_buffer(SDL_GPU_BUFFERUSAGE_INDEX, packed.data(), packed.bytes());
    };
    const auto upload_direct_vertices = [&](bool capture_node) -> SDL_GPUBuffer* {
        if (buffer_uploads && vertex_bytes > 0) {
            void* staging = nullptr;
            SDL_GPUBuffer* buffer = state.kept_buffers.upload_uninitialized(
                *buffer_uploads, SDL_GPU_BUFFERUSAGE_VERTEX, vertex_bytes, staging);
            if (prepacked)
                std::memcpy(staging, prepacked->vertices.data(), vertex_bytes);
            else
                pack_mesh_gpu_vertices(geometry, mesh_record, staging);
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            if (capture_node)
                state.node_capture.upload(buffer, "node-vertices", staging, vertex_bytes);
#else
            static_cast<void>(capture_node);
#endif
            return buffer;
        }
        const std::vector<GpuVertex> local_packed =
            prepacked ? std::vector<GpuVertex>{} : mesh_gpu_vertices(geometry, mesh_record);
        const std::vector<GpuVertex>& packed = prepacked ? prepacked->vertices : local_packed;
        SDL_GPUBuffer* buffer = upload_mesh_buffer(SDL_GPU_BUFFERUSAGE_VERTEX, packed.data(),
                                                   packed.size() * sizeof(GpuVertex));
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        if (capture_node)
            state.node_capture.upload(buffer, "node-vertices", packed.data(),
                                      packed.size() * sizeof(GpuVertex));
#endif
        return buffer;
    };
    GpuMesh gpu_mesh{&state};
    if (shader_material) {
        // Large procedural/owned geometries rarely deduplicate and would otherwise pay a
        // multi-megabyte content hash plus a non-owned buffer reallocation on first mutation.
        const bool share_geometry =
            geometry.attribute_version == 0 && geometry.index_version == 0 &&
            !(geometry.owned_packed_geometry && vertex_count >= shared_geometry_bytes_kept_below);
        if (share_geometry) {
            const std::vector<GpuVertex> local_vertices =
                prepacked ? std::vector<GpuVertex>{} : mesh_gpu_vertices(geometry, mesh_record);
            const std::vector<GpuVertex>& vertices =
                prepacked ? prepacked->vertices : local_vertices;
            const SharedGeometryIdentity identity =
                prepacked && prepacked->identity
                    ? *prepacked->identity
                    : shared_geometry_identity(vertices, upload_indices);
            gpu_mesh.shared_geometry = find_shared_shader_geometry(
                state.shared_shader_geometries, identity, vertices, upload_indices);
            if (!gpu_mesh.shared_geometry) {
                const bool keep_bytes = shared_geometry_keeps_bytes(vertices);
                auto created = std::make_unique<SharedShaderGeometry>(SharedShaderGeometry{
                    .identity = identity,
                    .vertices = keep_bytes ? vertices : std::vector<GpuVertex>{},
                    .indices = keep_bytes ? upload_indices : std::vector<std::uint32_t>{},
                });
                created->vertex_buffer =
                    OwnedSdlBuffer{upload_mesh_buffer(SDL_GPU_BUFFERUSAGE_VERTEX, vertices.data(),
                                                      vertices.size() * sizeof(GpuVertex)),
                                   {state.device}};
                created->index_buffer = OwnedSdlBuffer{
                    upload_index_buffer(created->index_element_size), {state.device}};
                state.shared_shader_geometries.push_back(std::move(created));
                gpu_mesh.shared_geometry = state.shared_shader_geometries.back().get();
            }
            ++gpu_mesh.shared_geometry->users;
            gpu_mesh.vertices = gpu_mesh.shared_geometry->vertex_buffer.get();
            gpu_mesh.indices = gpu_mesh.shared_geometry->index_buffer.get();
            gpu_mesh.index_element_size = gpu_mesh.shared_geometry->index_element_size;
            gpu_mesh.owns_vertex_buffer = false;
            gpu_mesh.owns_index_buffer = false;
        } else {
            gpu_mesh.vertices = upload_direct_vertices(false);
            gpu_mesh.indices = upload_index_buffer(gpu_mesh.index_element_size);
        }
    } else {
        const bool capture_node = item.material_kind == upstream::RenderMaterialKind::node;
        gpu_mesh.vertices = upload_direct_vertices(capture_node);
        gpu_mesh.indices = upload_index_buffer(gpu_mesh.index_element_size);
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        // The capture identifies the index list itself, whatever element size the buffer packs.
        if (capture_node) {
            state.node_capture.upload(gpu_mesh.indices, "node-indices", upload_indices.data(),
                                      upload_indices.size() * sizeof(std::uint32_t));
        }
#endif
    }
#if BBLITE_GPU_MORPH_STORAGE
    gpu_mesh.morph_deltas = state.empty_morph_deltas;
    gpu_mesh.morph_weights = state.empty_morph_weights;
    if (mesh_record.gpu_deformation && !geometry.morph_positions.empty()) {
        gpu_mesh.morph_deltas = nullptr;
        gpu_mesh.morph_weights = nullptr;
        gpu_mesh.owns_morph_buffers = true;
        const std::vector<float> deltas = upstream::pack_morph_deltas(geometry);
        gpu_mesh.morph_deltas = upload_mesh_buffer(SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                                                   deltas.data(), deltas.size() * sizeof(float));
        const std::vector<std::uint8_t> weights_blob = pack_morph_weights(geometry, mesh_record);
        gpu_mesh.morph_weights = upload_mesh_buffer(SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                                                    weights_blob.data(), weights_blob.size());
        gpu_mesh.morph_weights_version = mesh_record.morph_weights_version;
    }
#endif
#if BBLITE_GPU_INSTANCING
    gpu_mesh.thin_pool = mesh_record.thin_instances;
    if (!gpu_mesh.thin_pool) {
        gpu_mesh.instances = state.identity_instance_buffer;
    }
#endif
    gpu_mesh.index_count = static_cast<std::uint32_t>(upload_indices.size());
    gpu_mesh.uploaded_vertex_count = vertex_count;
    gpu_mesh.uploaded_index_count = upload_indices.size();
    gpu_mesh.attribute_version = geometry.attribute_version;
#if BBLITE_MESH_GEOMETRY_UPDATE
    gpu_mesh.index_version = geometry.index_version;
#endif
    const bool standard_material = item.material_kind == upstream::RenderMaterialKind::standard;
    const MaterialRecord* material = nullptr;
    if (item.material.value < engine.materials.size()) {
        material = &handle_at(engine.materials, item.material);
        if (standard_material && material->reflection_cube < state.reflection_cubes.size()) {
            gpu_mesh.reflection = state.reflection_cubes[material->reflection_cube];
        }
    }
    if (standard_material && !gpu_mesh.reflection) {
        gpu_mesh.reflection = state.reflection_fallback;
    }
    // One backend upload per MATERIAL, then one borrowed pointer per
    // render item. Which record field fills a slot and its fallback
    // texel remain the generated table's; an image keeps its own
    // encoding. The cache is
    // essential for fractured meshes: their hundreds of pieces
    // intentionally share a very small material set.
    const bool composed_material = item.material_kind == upstream::RenderMaterialKind::pbr ||
                                   item.material_kind == upstream::RenderMaterialKind::standard;
    if (composed_material) {
        const auto found =
            std::find_if(state.shared_composed_material_textures.begin(),
                         state.shared_composed_material_textures.end(), [&](const auto& candidate) {
                             return candidate->material.value == item.material.value &&
                                    candidate->material_build == item.material_build &&
                                    candidate->standard_material == standard_material;
                         });
        if (found != state.shared_composed_material_textures.end()) {
            gpu_mesh.shared_composed_textures = found->get();
        } else {
            auto created = std::make_unique<SharedComposedMaterialTextures>(state.device);
            created->reserve(upstream::material_texture_slots.size());
            created->material = item.material;
            created->material_build = item.material_build;
            created->standard_material = standard_material;
            for (const upstream::MaterialTextureSlot& slot_row : upstream::material_texture_slots) {
                if (slot_row.slot == upstream::material_texture_no_slot) {
                    continue;
                }
                const TextureData* data =
                    material ? material_slot_texture(*material, slot_row.source, standard_material)
                             : nullptr;
                const TextureData empty{};
                const auto& image_data = data ? *data : empty;
                const bool srgb =
                    material_slot_srgb(data, slot_row.fallback, material, standard_material);
                const auto fallback =
                    material_slot_fallback(slot_row.fallback, material, standard_material);
                auto image = state.shared_material_images.acquire(image_data, srgb, fallback, [&] {
                    return OwnedSdlTexture{upload_texture(state.device, image_data, srgb, fallback),
                                           {state.device}};
                });
                created->append_shared_texture(
                    std::move(image),
                    sdl_render_texture_sampler(state,
                                               data ? data->sampler : TextureSamplerState{}));
#if BBLITE_DEVICE_RECOVERY
                if (engine.device_recovery && !engine.device_recovery->fallback.object &&
                    (!data || !data->has_image())) {
                    engine.device_recovery->fallback = publish_gpu_texture_identity(engine);
                }
#endif
            }
            state.shared_composed_material_textures.push_back(std::move(created));
            gpu_mesh.shared_composed_textures =
                state.shared_composed_material_textures.back().get();
        }

        std::size_t binding_index = 0;
        for (const upstream::MaterialTextureSlot& slot_row : upstream::material_texture_slots) {
            if (slot_row.slot == upstream::material_texture_no_slot) {
                continue;
            }
            const GpuMeshSlotMembers members = mesh_slot_members(slot_row.source);
            if (members.texture == nullptr) {
                gpu_error("generated texture slot has no SDL_GPU member.");
            }
            if (binding_index >= gpu_mesh.shared_composed_textures->bindings.size()) {
                gpu_error("shared material texture binding shortfall.");
            }
            const SDL_GPUTextureSamplerBinding& binding =
                gpu_mesh.shared_composed_textures->bindings[binding_index++];
            gpu_mesh.*members.texture = binding.texture;
            gpu_mesh.*members.sampler = binding.sampler;
        }
        ++gpu_mesh.shared_composed_textures->users;
    }
    // A shader material's own samplers sit outside the generated
    // slot table: the caller named them, so they bind as fragment
    // samplers of their own.
    //
    // The record stores them in the order `samplers` declared, and
    // the compiled stage keeps whichever its WGSL reads, densely,
    // at registers the compaction pass assigned. So the upload
    // walks that stage's sidecar and pulls each surviving name's
    // texture out of the declared order -- the same name-to-
    // resource resolution the composed Standard variants use. A
    // register naming something the material never declared is a
    // generation bug, not a draw to skip.
    // The caller's own texture slots -- a shader material's declared
    // samplers and a node graph's `TextureBlock` bindings alike --
    // upload the same way: the image's own bytes, the material's own
    // sampler, and the white fallback every slot takes.
    // The caller-owned texture families share one per-MATERIAL
    // cache -- keyed by handle, and a material is exactly one
    // family -- so two meshes sharing one material decode and
    // upload its images once, the same shell the Dawn backend
    // keeps. Only the fill differs: a node graph's textures
    // upload in the order the variant table declares them,
    // because that is the order the draw resolves a declared
    // binding by -- the compaction that reorders a shader
    // material's slots does not reach them, since a node stage
    // names its bindings `nodeTex_<name>` and the draw matches on
    // the name rather than on a register. A shader material's
    // upload instead walks the compiled stage's sidecar and pulls
    // each surviving name's texture out of the declared order.
    if (material && (material->shader_material || material->node_material)) {
        gpu_mesh.shared_shader_textures =
            &ensure_shader_material_textures(state, engine, item.material);
        ++gpu_mesh.shared_shader_textures->users;
    }
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    // The textures this material's plugins bound, uploaded once per
    // material through the same caller-owned slot path: the
    // payload's own bytes, its own encoding, its own sampler and
    // the white fallback. `standard_plugin_bindings` resolves a
    // composed binding name to a position in this list.
    if (material && !material->plugin_textures.empty()) {
        gpu_mesh.shared_plugin_textures = find_shared_shader_material_textures(
            state.shared_plugin_material_textures, item.material);
        if (!gpu_mesh.shared_plugin_textures) {
            auto created = std::make_unique<SharedPluginMaterialTextures>(state.device);
            created->material = item.material;
            for (const MaterialPluginTexture& texture : material->plugin_textures) {
                upload_material_slot_texture(state, *created, texture.data);
            }
            state.shared_plugin_material_textures.push_back(std::move(created));
            gpu_mesh.shared_plugin_textures = state.shared_plugin_material_textures.back().get();
        }
        ++gpu_mesh.shared_plugin_textures->users;
    }
#endif
    return gpu_mesh;
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_SPRITE_RENDERER
void sync_sdl_gpu_scene_sprites(GpuState& state, Engine& engine,
                                std::vector<SpritePass>& sprite_passes,
                                std::vector<SDL_GPUTexture*>& sprite_render_textures,
                                SDL_GPUTextureFormat swapchain_format) {
    sprite_render_textures.resize(engine.sprite_render_textures.size(), nullptr);
    sync_retained_textures(
        engine.sprite_render_textures,
        [&](std::size_t index) { return sprite_render_textures[index] != nullptr; },
        [&] { refuse_disposed_sprite_render_texture_in_use(engine); },
        [&](std::size_t index) {
            auto& texture = sprite_render_textures[index];
            if (texture)
                SDL_ReleaseGPUTexture(state.device, texture);
            texture = nullptr;
        },
        [&](std::size_t index, const SpriteRenderTextureRecord& texture) {
            SDL_GPUTextureCreateInfo info{};
            info.type = SDL_GPU_TEXTURETYPE_2D;
            info.format = swapchain_format;
            info.usage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER;
            info.width = texture.width;
            info.height = texture.height;
            info.layer_count_or_depth = 1;
            info.num_levels = 1;
            info.sample_count = SDL_GPU_SAMPLECOUNT_1;
            sprite_render_textures[index] = SDL_CreateGPUTexture(state.device, &info);
            if (!sprite_render_textures[index])
                gpu_error("sprite render texture");
        });
    while (sprite_passes.size() < engine.sprite_renderers.size()) {
        sprite_passes.push_back(create_sprite_pass(
            state.device, engine,
            SpriteRendererHandle{static_cast<std::uint32_t>(sprite_passes.size())},
            sprite_render_textures, swapchain_format));
    }
}
#endif

} // namespace bbl::pal
