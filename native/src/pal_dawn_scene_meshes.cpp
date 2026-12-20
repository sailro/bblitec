// Dawn scene meshes: vertex, material and diagnostic bindings, shader
// storage, the scene mesh upload and its release. SDL_GPU's twin is
// pal_sdl_gpu_scene_meshes.cpp.
#include "pal_gpu_surface.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_gpu_shader_passes.hpp"
#include <bblite/features/compute_buffers.hpp>
#include <bblite/features/has_material_plugin_textures.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/mesh_attribute_update.hpp>
#include <bblite/features/mesh_geometry_update.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/features/shadows_csm.hpp>

#include "pal_dawn_scene.hpp"
#include "pal_scene_synchronize.hpp"
#include "pal_texture_sampler_cache.hpp"
#if BBLITE_GPU_MORPH_STORAGE
#include <bblite/upstream/morph_targets.hpp>
#endif

namespace bbl::pal {
inline namespace dawn_scene {

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER)
/** The device's one sampler for a state a render target's `texture.sampler` names. */
WGPUSampler dawn_render_texture_sampler(DawnState& state, const TextureSamplerState& sampler) {
    return cached_texture_sampler(state.render_texture_samplers, sampler,
                                  [&](const TextureSamplerState& made) {
                                      return create_texture_sampler(state.device, made);
                                  });
}

void release_dawn_shader_bindings(DawnShaderBindings& bindings) {
    if (bindings.material)
        bindings.material.reset();
    if (bindings.resources)
        bindings.resources.reset();
    if (bindings.scene)
        bindings.scene.reset();
    if (bindings.storage)
        bindings.storage.reset();
    if (bindings.fragment_uniforms)
        bindings.fragment_uniforms.reset();
    if (bindings.vertex_uniforms)
        bindings.vertex_uniforms.reset();
    bindings = {};
}

void upload_material_slot_texture(DawnState& state, DawnSampledTexture& sampled,
                                  const TextureData& data,
                                  std::vector<std::shared_ptr<DawnTexture>>* leases) {
    if (data.render_source)
        return;
    if (const auto& source = data.gpu_source) {
        const auto image = std::dynamic_pointer_cast<DawnComputeTexture>(source->allocation);
        if (source->owners == 0 || !image || !image->sampled_view || !image->sampler)
            throw std::runtime_error("Material texture has no live Dawn sampled allocation.");
        sampled.borrowed_image = std::make_shared<GpuTextureLease>(source);
        sampled.texture = image->texture.retain();
        sampled.view = image->sampled_view.retain();
        wgpuSamplerAddRef(image->sampler);
        sampled.sampler = image->sampler.get();
        return;
    }
    const auto upload = [&] {
        std::uint32_t mip_count = 1;
        return DawnTexture{
            upload_material_texture(state, data, data.srgb, {255, 255, 255, 255}, mip_count)};
    };
    if (leases) {
        auto image =
            state.shared_material_images.acquire(data, data.srgb, {255, 255, 255, 255}, upload);
        leases->push_back(image);
        sampled.texture = image->retain();
    } else {
        sampled.texture = upload();
    }
    sampled.view = create_dawn_texture_view(sampled.texture, nullptr);
    sampled.sampler = create_texture_sampler(state.device, data.sampler);
}

void upload_shader_material_textures(DawnState& state, const Engine& engine,
                                     const MaterialRecord& material,
                                     DawnSharedShaderMaterialTextures& textures) {
    // A view's table spans its variant's samplers.
    const std::size_t slots = material.shader_view_slots
                                  ? material.shader_view_slots->samplers.size()
                                  : material.shader_textures.size();
    for (std::size_t slot = 0; slot < slots; ++slot) {
        DawnSampledTexture& sampled = textures.textures.emplace_back();
        const auto owner = shader_slot_owner(engine, material, ShaderDeclarationList::samplers,
                                             static_cast<std::uint32_t>(slot));
        if (owner.slot >= owner.material.shader_textures.size() ||
            shader_slot_binds_per_draw(owner.material, owner.slot))
            continue;
        upload_material_slot_texture(state, sampled,
                                     owner.material.shader_textures[owner.slot].data,
                                     &textures.image_leases);
    }
    textures.texture_version =
        shader_slot_version(engine, material, &MaterialRecord::shader_texture_version);
}

DawnSharedShaderMaterialTextures&
ensure_shader_material_textures(DawnState& state, const Engine& engine, MaterialHandle material) {
    if (auto* existing =
            find_shared_shader_material_textures(state.shared_shader_material_textures, material))
        return *existing;
    auto created = std::make_unique<DawnSharedShaderMaterialTextures>();
    created->material = material;
    upload_shader_material_textures(state, engine, handle_at(engine.materials, material), *created);
    state.shared_shader_material_textures.push_back(std::move(created));
    return *state.shared_shader_material_textures.back();
}

void refresh_shader_material_textures(DawnState& state, const Engine& engine) {
    bool changed = false;
    for (const auto& textures : state.shared_shader_material_textures) {
        const auto* material = handle_find(engine.materials, textures->material);
        if (!material ||
            textures->texture_version ==
                shader_slot_version(engine, *material, &MaterialRecord::shader_texture_version))
            continue;
        DawnSharedShaderMaterialTextures replacement;
        upload_shader_material_textures(state, engine, *material, replacement);
        state.release_shader_bindings(textures->material);
        textures->textures.swap(replacement.textures);
        textures->image_leases.swap(replacement.image_leases);
        textures->texture_version = replacement.texture_version;
        changed = true;
    }
    if (changed)
        state.shared_material_images.prune();
}

void release_dawn_composed_material_textures(DawnSharedComposedMaterialTextures& textures) {
    for (std::size_t slot = 0; slot < mesh_texture_slots; ++slot) {
        if (textures.views[slot]) {
            textures.views[slot].reset();
        }
        if (textures.textures[slot]) {
            textures.textures[slot].reset();
        }
        if (textures.samplers[slot]) {
            textures.samplers[slot].reset();
        }
    }
    textures.image_leases.clear();
}

void sync_shader_storage_buffers(DawnState& state, const Engine& engine) {
    sync_storage_records(
        engine.storage_buffers, state.shader_storage_buffers,
        [&] { state.release_shader_bindings(); },
        [](WGPUBuffer buffer) { wgpuBufferRelease(buffer); },
        [&](const void* bytes, std::size_t size) {
            return create_buffer(state, WGPUBufferUsage_Storage, bytes, size);
        },
        [&](WGPUBuffer buffer, const void* bytes, std::size_t size) {
            DawnGpuDevice{state.queue}.write_buffer(buffer, 0, bytes, size);
        },
        [](const Engine::StorageBufferRecord& source) -> DawnState::ShaderStorageBuffer {
            if (!source.gpu || source.disposed)
                return {};
#if BBLITE_COMPUTE_BUFFERS
            if (!source.gpu->allocation) {
                DawnState::ShaderStorageBuffer lost;
                lost.lost = true;
                return lost;
            }
            const auto allocation =
                std::dynamic_pointer_cast<DawnStorageBuffer>(source.gpu->allocation);
            if (!allocation || !allocation->buffer)
                throw std::runtime_error("Storage allocation does not belong to Dawn.");
            return {allocation->buffer.get(), static_cast<std::size_t>(source.byte_length),
                    source.version, source.gpu};
#else
            throw std::runtime_error("This renderer has no owned storage-buffer support.");
#endif
        });
}

void write_mesh_stage_blocks(DawnState& state, const Scene& scene, const Engine& engine,
                             const MeshRecord& mesh, const DawnMeshResources& gpu) {
    const std::array<float, 16> world = mesh_block_world(scene, engine, mesh);
    DawnGpuDevice{state.queue}.write_buffer(gpu.mesh_world_uniform, 0, world.data(), sizeof(world));
#if BBLITE_GPU_DEFORMATION
    const DeformationUniforms deformation = build_deformation_uniforms(mesh);
    DawnGpuDevice{state.queue}.write_buffer(gpu.deformation_uniforms, 0, &deformation,
                                            sizeof(deformation));
#endif
}

bool serve_mesh_stage_binding(WGPUBindGroupEntry& entry, WGPUBuffer view_projection,
                              const DawnMeshResources& mesh) {
    if (entry.binding == 0) {
        entry.buffer = view_projection;
        entry.size = 64;
#if BBLITE_GPU_DEFORMATION
    } else if (entry.binding == 1) {
        entry.buffer = mesh.deformation_uniforms;
        entry.size = sizeof(DeformationUniforms);
#endif
    } else if (entry.binding == mesh_world_uniform_binding) {
        entry.buffer = mesh.mesh_world_uniform;
        entry.size = 64;
    } else {
        return false;
    }
    return true;
}

DawnMeshBindings& diagnostic_bindings_for(DawnState& state, DawnMesh& mesh) {
    DawnMeshBindings& bindings = mesh.diagnostic_bindings;
    if (bindings.scene)
        return bindings;
    const auto unserved = [](std::uint32_t group, std::uint32_t binding) {
        dawn_error("the diagnostic program declares @group(" + std::to_string(group) +
                   ") @binding(" + std::to_string(binding) + "), which no mesh resource serves.");
    };
    const auto group_for = [&](std::uint32_t group, auto&& serve) {
        std::vector<WGPUBindGroupEntry> entries;
        for (const WGPUBindGroupLayoutEntry& declared :
             dawn_reflected_layout_entries(diagnostic_stages, group)) {
            WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
            entry.binding = declared.binding;
            serve(entry);
            entries.push_back(entry);
        }
        WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        descriptor.layout = diagnostic_group_layout(state, group);
        descriptor.entryCount = entries.size();
        descriptor.entries = entries.data();
        return DawnBindGroup{require_dawn_resource(
            wgpuDeviceCreateBindGroup(state.device, &descriptor), "diagnostic bind group")};
    };
    bindings.scene = group_for(1, [&](WGPUBindGroupEntry& entry) {
        if (!serve_mesh_stage_binding(entry, state.view_projection, mesh))
            unserved(1, entry.binding);
    });
    bindings.textures = group_for(2, [&](WGPUBindGroupEntry& entry) {
        const std::size_t slot = entry.binding / 2;
        if (slot >= mesh.views.size())
            unserved(2, entry.binding);
        if (entry.binding % 2 == 0)
            entry.textureView = mesh.views[slot];
        else
            entry.sampler = mesh.samplers[slot];
    });
    return bindings;
}

DawnShaderBindings& shader_bindings_for(DawnState& state, [[maybe_unused]] const Scene& scene,
                                        const Engine& engine, DawnMesh& mesh,
                                        MaterialHandle material_handle, std::uint32_t variant,
                                        WGPUBuffer pass_uniforms) {
    if (material_handle.value >= engine.materials.size()) {
        pal::refuse_invalid_frame_handle("Shader draw has an invalid material.");
    }
    const MaterialRecord& material = handle_at(engine.materials, material_handle);
    const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
    const bool shared_scene_matrix =
        info.vertex.present && block_is_shared_scene_matrix(info.vertex);
    const DawnShaderBindingKey key{
        variant,
        material_handle.value,
        pass_uniforms,
    };
    // A render target's slot binds the target's current view: a rebuilt target
    // rebuilds the groups that named the old one.
    std::vector<WGPUTextureView>& render_views = state.shader_render_views;
    std::vector<WGPUSampler>& render_samplers = state.shader_render_samplers;
    render_views.assign(info.samplers.size(), nullptr);
    render_samplers.assign(render_views.size(), nullptr);
    for (std::size_t slot = 0; slot < render_views.size(); ++slot) {
        const auto owner = shader_slot_owner(engine, material, ShaderDeclarationList::samplers,
                                             static_cast<std::uint32_t>(slot));
        if (owner.slot >= owner.material.shader_render_textures.size())
            continue;
        if (const auto& reference = owner.material.shader_render_textures[owner.slot]) {
#if BBLITE_RENDER_TASK_TRANSMISSION
            if (reference->source == RenderTextureSource::transmission_color ||
                reference->source == RenderTextureSource::transmission_depth) {
                const auto [view, sampler] = task_transmission_binding(state, engine, *reference);
                // A slot declared unfilterable takes a non-filtering sampler.
                const bool unfilterable = slot < info.sampler_shapes.size() &&
                                          info.sampler_shapes[slot].sample_type ==
                                              upstream::ShaderSamplerSampleType::unfilterable_float;
                render_views[slot] = view;
                render_samplers[slot] = unfilterable ? state.nearest_sampler : sampler;
                continue;
            }
#endif
            if (reference->source != RenderTextureSource::render_target)
                throw std::runtime_error("A shader slot requires a render target.");
            const auto& target =
                pal::resolve_render_target(engine, reference->target, pal::frame_pass_target_user);
            render_views[slot] =
                dawn_render_target_texture(state, engine, reference->target,
                                           reference->depth_only ||
                                               pal::render_target_samples_depth(target))
                    .second;
            // The pin binds the texture's own sampler (`tex.sampler`).
            if (const TextureSamplerState* sampler = render_texture_sampler(engine, *reference))
                render_samplers[slot] = dawn_render_texture_sampler(state, *sampler);
        }
    }
    const auto existing = mesh.shader_bindings.find(key);
    DawnShaderBindings bindings;
    if (existing != mesh.shader_bindings.end()) {
        if ((!info.vertex.present || existing->second.scene) &&
            (!info.fragment.present || existing->second.material) &&
            existing->second.render_views == render_views &&
            existing->second.render_samplers == render_samplers &&
            existing->second.resource_version ==
                shader_slot_version(engine, material, &MaterialRecord::shader_resource_version))
            return existing->second;
        bindings = std::move(existing->second);
        mesh.shader_bindings.erase(existing);
        bindings.resources.reset();
        bindings.storage.reset();
    }

    shader_pipeline_layout_for(state, variant);
    const std::array<WGPUBindGroupLayout, 4> layouts{
        shader_group_layout(state, variant, 0), shader_group_layout(state, variant, 1),
        shader_group_layout(state, variant, 2), shader_group_layout(state, variant, 3)};
    const auto storage_buffer = [&](std::size_t declared_slot) {
        const auto owner =
            shader_slot_owner(engine, material, ShaderDeclarationList::storage_buffers,
                              static_cast<std::uint32_t>(declared_slot));
        if (owner.slot >= owner.material.shader_storage_buffers.size()) {
            dawn_error((std::string("Shader material storage binding count is "
                                    "stale for '") +
                        info.name + "'.")
                           .c_str());
        }
        const StorageBufferHandle handle = owner.material.shader_storage_buffers[owner.slot];
        if (handle.value < state.shader_storage_buffers.size() &&
            handle_at(state.shader_storage_buffers, handle).lost &&
            engine.assert_storage_buffer_handle)
            engine.assert_storage_buffer_handle(engine, handle.value);
        if (handle.value >= state.shader_storage_buffers.size() ||
            !handle_at(state.shader_storage_buffers, handle).buffer) {
            dawn_error((std::string("Shader material storage buffer '") +
                        info.storage_buffers[declared_slot].name + "' is not ready.")
                           .c_str());
        }
        return handle_at(state.shader_storage_buffers, handle).buffer;
    };

    if (info.vertex.present && !bindings.scene) {
        if (!shared_scene_matrix) {
            ensure_uniform_buffer(state, bindings.vertex_uniforms,
                                  shader_vertex_uniform_bytes(info.vertex.float_size));
        }
        const WGPUBuffer vertex_uniforms =
            shared_scene_matrix ? pass_uniforms : bindings.vertex_uniforms.get();
        if (!vertex_uniforms) {
            dawn_error("Shader vertex uniform buffer is not ready.");
        }
        WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
        entry.binding = 0;
        entry.buffer = vertex_uniforms;
        entry.size = info.vertex.float_size * 4ull;
        WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        descriptor.layout = layouts[1];
        descriptor.entryCount = 1;
        descriptor.entries = &entry;
        bindings.scene = require_dawn_resource(wgpuDeviceCreateBindGroup(state.device, &descriptor),
                                               "mesh bind group");
        if (!bindings.scene) {
            dawn_error("Shader vertex bind group creation failed.");
        }
    }

    std::vector<WGPUBindGroupEntry> resource_entries;
    const auto& textures = shader_draw_textures(state.shared_shader_material_textures,
                                                mesh.shared_shader_textures, material_handle)
                               .textures;
    for (std::size_t slot = 0; slot < info.samplers.size(); ++slot) {
        WGPUTextureView view = nullptr;
        WGPUSampler sampler = nullptr;
#if BBLITE_SHADOWS_CSM
        const auto owner = shader_slot_owner(engine, material, ShaderDeclarationList::samplers,
                                             static_cast<std::uint32_t>(slot));
        const bool csm = owner.slot < owner.material.shader_csm_textures.size() &&
                         owner.material.shader_csm_textures[owner.slot].value != invalid_handle;
        if (csm) {
#if BBLITE_SHADOW_RECEIVERS
            const DawnCsmReceiverBinding csm_binding =
                csm_receiver_binding(state, engine, owner.material.shader_csm_textures[owner.slot]);
            view = csm_binding.view;
            sampler = csm_binding.sampler;
#else
            dawn_error("Shader CSM texture in a build with no receiver.");
#endif
        } else
#endif
            if (slot < render_views.size() && render_views[slot]) {
            view = render_views[slot];
            sampler = render_samplers[slot] ? render_samplers[slot] : state.ground_sampler;
        } else {
            if (slot >= textures.size()) {
                dawn_error(shader_sampler_shortfall(info, textures.size()));
            }
            view = textures[slot].view;
            sampler = textures[slot].sampler;
        }
        if (!view || !sampler) {
            dawn_error(
                (std::string("Shader material texture '") + info.samplers[slot] + "' is not ready.")
                    .c_str());
        }
        WGPUBindGroupEntry texture = WGPU_BIND_GROUP_ENTRY_INIT;
        texture.binding = static_cast<std::uint32_t>(slot * 2);
        texture.textureView = view;
        resource_entries.push_back(texture);
        WGPUBindGroupEntry sampler_entry = WGPU_BIND_GROUP_ENTRY_INIT;
        sampler_entry.binding = static_cast<std::uint32_t>(slot * 2 + 1);
        sampler_entry.sampler = sampler;
        resource_entries.push_back(sampler_entry);
    }
    for (const std::size_t group : {0u, 2u}) {
        auto entries = resource_entries;
        std::uint32_t binding = static_cast<std::uint32_t>(info.samplers.size() * 2);
        for (std::size_t slot = 0; slot < info.storage_buffers.size(); ++slot) {
            const auto& storage = info.storage_buffers[slot];
            if (!(group == 0 ? storage.vertex : storage.fragment))
                continue;
            WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
            entry.binding = binding++;
            entry.buffer = storage_buffer(slot);
            entry.size = WGPU_WHOLE_SIZE;
            entries.push_back(entry);
        }
        if (entries.empty())
            continue;
        WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        descriptor.layout = layouts[group];
        descriptor.entryCount = entries.size();
        descriptor.entries = entries.data();
        auto& resources = group == 0 ? bindings.storage : bindings.resources;
        resources = require_dawn_resource(wgpuDeviceCreateBindGroup(state.device, &descriptor),
                                          "mesh bind group");
        if (!resources) {
            dawn_error("Shader resource bind group creation failed.");
        }
    }

    if (info.fragment.present && !bindings.material) {
        ensure_uniform_buffer(state, bindings.fragment_uniforms,
                              shader_fragment_uniform_bytes(info.fragment.float_size));
        WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
        entry.binding = 0;
        entry.buffer = bindings.fragment_uniforms.get();
        entry.size = info.fragment.float_size * 4ull;
        WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        descriptor.layout = layouts[3];
        descriptor.entryCount = 1;
        descriptor.entries = &entry;
        bindings.material = require_dawn_resource(
            wgpuDeviceCreateBindGroup(state.device, &descriptor), "mesh bind group");
        if (!bindings.material) {
            dawn_error("Shader fragment bind group creation failed.");
        }
    }
    bindings.render_views = render_views;
    bindings.render_samplers = render_samplers;
    bindings.resource_version =
        shader_slot_version(engine, material, &MaterialRecord::shader_resource_version);
    return mesh.shader_bindings.emplace(key, std::move(bindings)).first->second;
}
#endif

} // namespace dawn_scene
} // namespace bbl::pal

namespace bbl::pal {

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_HAS_SPRITE_RENDERER
void sync_dawn_scene_sprites(DawnState& state, Engine& engine) {
    state.sprite_render_textures.resize(engine.sprite_render_textures.size(), nullptr);
    state.sprite_render_texture_views.resize(engine.sprite_render_textures.size(), nullptr);
    sync_retained_textures(
        engine.sprite_render_textures,
        [&](std::size_t index) { return state.sprite_render_textures[index] != nullptr; },
        [&] { refuse_disposed_sprite_render_texture_in_use(engine); },
        [&](std::size_t index) {
            auto& view = state.sprite_render_texture_views[index];
            auto& texture = state.sprite_render_textures[index];
            if (view)
                wgpuTextureViewRelease(view);
            if (texture)
                wgpuTextureRelease(texture);
            view = nullptr;
            texture = nullptr;
        },
        [&](std::size_t index, const SpriteRenderTextureRecord& texture) {
            WGPUTextureDescriptor descriptor = WGPU_TEXTURE_DESCRIPTOR_INIT;
            descriptor.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding |
                               WGPUTextureUsage_CopySrc;
            descriptor.dimension = WGPUTextureDimension_2D;
            descriptor.size = WGPUExtent3D{texture.width, texture.height, 1u};
            descriptor.format = state.surface_format;
            descriptor.mipLevelCount = 1;
            descriptor.sampleCount = 1;
            auto& gpu_texture = state.sprite_render_textures[index];
            auto& gpu_view = state.sprite_render_texture_views[index];
            gpu_texture = wgpuDeviceCreateTexture(state.device, &descriptor);
            if (!gpu_texture)
                dawn_error("sprite render texture");
            gpu_view = create_dawn_texture_view(gpu_texture, nullptr);
            if (!gpu_view)
                dawn_error("sprite render texture view");
        });
    while (state.sprite_passes.size() < engine.sprite_renderers.size()) {
        state.sprite_passes.push_back(create_dawn_sprite_pass(
            state.device, state.queue, state.mips, engine,
            SpriteRendererHandle{static_cast<std::uint32_t>(state.sprite_passes.size())},
            state.sprite_render_textures, state.sprite_render_texture_views, state.surface_format));
    }
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_HAS_PBR_RENDERER
DawnMesh upload_dawn_scene_mesh(DawnState& state, Engine& engine,
                                const upstream::RenderItem& item) {
    const ModelGeometry& geometry = engine.geometries[item.geometry];
    const MeshRecord& mesh_record = handle_at(engine.meshes, item.mesh);
    const auto& upload_indices = mesh_gpu_indices(geometry);
    const std::size_t vertex_count = mesh_gpu_vertex_count(geometry);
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
    const std::vector<GpuVertex> local_vertices =
        prepacked ? std::vector<GpuVertex>{} : mesh_gpu_vertices(geometry, mesh_record);
    const std::vector<GpuVertex>& vertices = prepacked ? prepacked->vertices : local_vertices;
    DawnMesh mesh(state);
    if (shader_material) {
#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
        // Mutable procedural geometry must own its upload instead of
        // borrowing the immutable shader-geometry cache.
        mesh.vertices = create_buffer(state, WGPUBufferUsage_Vertex, vertices.data(),
                                      vertices.size() * sizeof(GpuVertex));
        mesh.indices = create_buffer(state, WGPUBufferUsage_Index, upload_indices.data(),
                                     upload_indices.size() * sizeof(std::uint32_t));
#else
        const SharedGeometryIdentity identity =
            prepacked && prepacked->identity ? *prepacked->identity
                                             : shared_geometry_identity(vertices, upload_indices);
        mesh.shared_geometry = find_shared_shader_geometry(state.shared_shader_geometries, identity,
                                                           vertices, upload_indices);
        if (!mesh.shared_geometry) {
            const bool keep_bytes = shared_geometry_keeps_bytes(vertices);
            auto created = std::make_unique<DawnSharedShaderGeometry>(DawnSharedShaderGeometry{
                .identity = identity,
                .vertices = keep_bytes ? vertices : std::vector<GpuVertex>{},
                .indices = keep_bytes ? upload_indices : std::vector<std::uint32_t>{},
            });
            state.shared_shader_geometries.push_back(std::move(created));
            mesh.shared_geometry = state.shared_shader_geometries.back().get();
        }
        ++mesh.shared_geometry->users;
        mesh.owns_geometry_buffers = false;
        if (!mesh.shared_geometry->vertex_buffer) {
            mesh.shared_geometry->vertex_buffer =
                create_buffer(state, WGPUBufferUsage_Vertex, vertices.data(),
                              vertices.size() * sizeof(GpuVertex));
            mesh.shared_geometry->index_buffer =
                create_buffer(state, WGPUBufferUsage_Index, upload_indices.data(),
                              upload_indices.size() * sizeof(std::uint32_t));
        }
        mesh.vertices = mesh.shared_geometry->vertex_buffer;
        mesh.indices = mesh.shared_geometry->index_buffer;
#endif
    } else {
        mesh.vertices = create_buffer(state, WGPUBufferUsage_Vertex, vertices.data(),
                                      vertices.size() * sizeof(GpuVertex));
        mesh.indices = create_buffer(state, WGPUBufferUsage_Index, upload_indices.data(),
                                     upload_indices.size() * sizeof(std::uint32_t));
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        if (item.material_kind == upstream::RenderMaterialKind::node) {
            state.node_capture.upload(mesh.vertices, "node-vertices", vertices.data(),
                                      vertices.size() * sizeof(GpuVertex));
            state.node_capture.upload(mesh.indices, "node-indices", upload_indices.data(),
                                      upload_indices.size() * sizeof(std::uint32_t));
        }
#endif
    }
    mesh.index_count = static_cast<std::uint32_t>(upload_indices.size());
#if BBLITE_GPU_DEFORMATION
    mesh.deformation_uniforms =
        create_buffer(state, WGPUBufferUsage_Uniform, nullptr, sizeof(DeformationUniforms));
#endif
    mesh.mesh_world_uniform = create_buffer(state, WGPUBufferUsage_Uniform, nullptr, 64);
#if BBLITE_GPU_MORPH_STORAGE
    mesh.morph_deltas = state.empty_morph_deltas;
    mesh.morph_weights = state.empty_morph_weights;
    if (mesh_record.gpu_deformation && !geometry.morph_positions.empty()) {
        mesh.morph_deltas = nullptr;
        mesh.morph_weights = nullptr;
        mesh.owns_morph_buffers = true;
        const std::vector<float> deltas = upstream::pack_morph_deltas(geometry);
        mesh.morph_deltas = create_buffer(state, WGPUBufferUsage_Storage, deltas.data(),
                                          deltas.size() * sizeof(float));
        const std::vector<std::uint8_t> weights_blob = pack_morph_weights(geometry, mesh_record);
        mesh.morph_weights =
            create_buffer(state, WGPUBufferUsage_Storage, weights_blob.data(), weights_blob.size());
        mesh.morph_weights_version = mesh_record.morph_weights_version;
    }
#endif
#if BBLITE_GPU_INSTANCING
    mesh.thin_pool = mesh_record.thin_instances;
    if (!mesh.thin_pool) {
        const std::array<float, 16> identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        mesh.instances = create_buffer(state, WGPUBufferUsage_Vertex | WGPUBufferUsage_Storage,
                                       identity.data(), sizeof(identity));
    }
#endif
    mesh.attribute_version = geometry.attribute_version;
#if BBLITE_MESH_GEOMETRY_UPDATE
    mesh.index_version = geometry.index_version;
#endif

    // Per-slot texture selection reads the generated
    // `material_texture_slots` table -- the same rows the SDL_GPU
    // backend executes -- so which record field a slot takes and
    // its fallback texel are decided once, at generation, and its
    // image keeps its own encoding; this backend keeps only the
    // upload mechanics.
    const bool standard_material = item.material_kind == upstream::RenderMaterialKind::standard;
    const bool composed_material =
        item.material_kind == upstream::RenderMaterialKind::pbr || standard_material;
    const MaterialRecord* material = nullptr;
    if (item.material.value < engine.materials.size()) {
        material = &handle_at(engine.materials, item.material);
        if (standard_material && material->reflection_cube < state.reflection_cube_views.size()) {
            mesh.reflection = state.reflection_cube_views[material->reflection_cube];
        }
    }
    // The explicit superset bind-group layout still needs inert values
    // for families that do not read generated PBR/Standard slots.
    mesh.views.fill(state.white_view);
    mesh.samplers.fill(state.default_sampler);
    if (composed_material) {
        const auto shared_it =
            std::find_if(state.shared_composed_material_textures.begin(),
                         state.shared_composed_material_textures.end(), [&](const auto& candidate) {
                             return candidate->material.value == item.material.value &&
                                    candidate->material_build == item.material_build &&
                                    candidate->standard_material == standard_material;
                         });
        if (shared_it == state.shared_composed_material_textures.end()) {
            auto created = std::make_unique<DawnSharedComposedMaterialTextures>();
            created->material = item.material;
            created->material_build = item.material_build;
            created->standard_material = standard_material;
            state.shared_composed_material_textures.push_back(std::move(created));
            mesh.shared_composed_textures = state.shared_composed_material_textures.back().get();
            ++mesh.shared_composed_textures->users;
            for (const upstream::MaterialTextureSlot& slot_row : upstream::material_texture_slots) {
                if (slot_row.slot == upstream::material_texture_no_slot) {
                    continue;
                }
                const TextureData* slot_data =
                    material ? material_slot_texture(*material, slot_row.source, standard_material)
                             : nullptr;
                const TextureData empty{};
                const TextureData& data = slot_data ? *slot_data : empty;
                const bool srgb =
                    material_slot_srgb(slot_data, slot_row.fallback, material, standard_material);
                const auto fallback =
                    material_slot_fallback(slot_row.fallback, material, standard_material);
                auto image = state.shared_material_images.acquire(data, srgb, fallback, [&] {
                    std::uint32_t mip_count = 1;
                    return DawnTexture{
                        upload_material_texture(state, data, srgb, fallback, mip_count)};
                });
                mesh.shared_composed_textures->image_leases.push_back(image);
                mesh.shared_composed_textures->textures[slot_row.slot] = image->retain();
                mesh.shared_composed_textures->views[slot_row.slot] = create_dawn_texture_view(
                    mesh.shared_composed_textures->textures[slot_row.slot], nullptr);
                mesh.shared_composed_textures->samplers[slot_row.slot] = create_texture_sampler(
                    state.device, slot_data ? slot_data->sampler : TextureSamplerState{});
            }
        } else {
            mesh.shared_composed_textures = shared_it->get();
            ++mesh.shared_composed_textures->users;
        }
        for (std::size_t slot = 0; slot < mesh_texture_slots; ++slot) {
            if (mesh.shared_composed_textures->views[slot]) {
                mesh.views[slot] = mesh.shared_composed_textures->views[slot];
            }
            if (mesh.shared_composed_textures->samplers[slot]) {
                mesh.samplers[slot] = mesh.shared_composed_textures->samplers[slot];
            }
        }
    }
    // A node graph's declared images take the same per-MATERIAL cache
    // the shader family uses -- keyed by handle, and a material is
    // exactly one family -- so two meshes sharing one graph decode and
    // upload its images once, as the SDL backend does. Every other
    // family's `shader_textures` list is empty, so its per-mesh upload
    // stays the no-op it always was.
    if (material && (material->shader_material || material->node_material)) {
        mesh.shared_shader_textures =
            &ensure_shader_material_textures(state, engine, item.material);
        ++mesh.shared_shader_textures->users;
    } else if (material) {
        for (const FileTexture& texture : material->shader_textures)
            upload_material_slot_texture(state, mesh.shader_textures.emplace_back(), texture.data,
                                         nullptr);
    }
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    // The textures this material's plugins bound, uploaded once per
    // material like every other caller-owned family: the payload, its
    // own encoding and its own sampler, with the white fallback an
    // empty slot takes. The generated `standard_plugin_bindings` table
    // resolves a composed binding name to a position in this list.
    if (material && !material->plugin_textures.empty()) {
        mesh.shared_plugin_textures = find_shared_shader_material_textures(
            state.shared_plugin_material_textures, item.material);
        if (!mesh.shared_plugin_textures) {
            auto created = std::make_unique<DawnSharedPluginMaterialTextures>();
            created->material = item.material;
            state.shared_plugin_material_textures.push_back(std::move(created));
            mesh.shared_plugin_textures = state.shared_plugin_material_textures.back().get();
            ++mesh.shared_plugin_textures->users;
            for (const MaterialPluginTexture& texture : material->plugin_textures) {
                DawnSampledTexture& sampled = mesh.shared_plugin_textures->textures.emplace_back();
                upload_material_slot_texture(state, sampled, texture.data,
                                             &mesh.shared_plugin_textures->image_leases);
            }
        } else {
            ++mesh.shared_plugin_textures->users;
        }
    }
#endif
    return mesh;
}
#endif

} // namespace bbl::pal
