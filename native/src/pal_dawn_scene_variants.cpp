// Dawn material variants: the pinned PBR, node and Standard families'
// layouts, resources, pipelines and draws. SDL_GPU's twin is
// pal_sdl_gpu_scene_variants.cpp.
#include "pal_gpu_common.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_gpu_scene_blocks.hpp"
#include "pal_gpu_pipeline.hpp"
#include <bblite/features/geometry_velocity.hpp>
#include <bblite/features/has_clustered_lights.hpp>
#include <bblite/features/has_material_plugin_textures.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>
#include <bblite/features/light_cookies.hpp>
#include <bblite/features/has_standard_uv_transform.hpp>
#include <bblite/features/mesh_opacity.hpp>

#include "pal_dawn_scene.hpp"

namespace bbl::pal {
inline namespace dawn_scene {

inline std::uint64_t material_ubo_version(const Engine& engine, const MaterialRecord* material) {
    if (!material)
        return 0;
    const auto* source = handle_find(engine.materials, material->source_material);
    return source ? source->ubo_version : material->ubo_version;
}

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) &&                                                \
    (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 || BBLITE_NODE_VARIANTS > 0)
void release_variant_family(
    std::map<std::uint32_t, std::map<DawnVariantPipelineKey, WGPURenderPipeline>>& pipelines,
    std::vector<WGPUShaderModule>& fragment_modules,
    std::vector<WGPUShaderModule>& vertex_modules) {
    for (auto& [key, by_variant] : pipelines) {
        static_cast<void>(key);
        for (auto& [variant, pipeline] : by_variant) {
            static_cast<void>(variant);
            if (pipeline)
                wgpuRenderPipelineRelease(pipeline);
        }
    }
    for (WGPUShaderModule module : fragment_modules) {
        if (module)
            wgpuShaderModuleRelease(module);
    }
    for (WGPUShaderModule module : vertex_modules) {
        if (module)
            wgpuShaderModuleRelease(module);
    }
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) &&                                                \
    (BBLITE_PINNED_MATERIAL_VARIANTS || BBLITE_PINNED_BACKGROUNDS)
WGPUBindGroupLayoutEntry variant_layout_entry(const upstream::PinnedVariantBinding& binding,
                                              bool depth_emissive) {
    WGPUBindGroupLayoutEntry layout_entry = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    layout_entry.binding = binding.binding;
    // Group 1 is shared, so a binding declared only in the vertex stage --
    // the bone palette is the one -- must not be visible to the fragment.
    layout_entry.visibility = 0;
    if (binding.vertex)
        layout_entry.visibility |= WGPUShaderStage_Vertex;
    if (binding.fragment) {
        layout_entry.visibility |= WGPUShaderStage_Fragment;
    }
    switch (binding.kind) {
    case upstream::PinnedBindingKind::sampler:
        layout_entry.sampler.type = depth_emissive || binding.non_filtering_sampler
                                        ? WGPUSamplerBindingType_NonFiltering
                                        : WGPUSamplerBindingType_Filtering;
        break;
    case upstream::PinnedBindingKind::samplerComparison:
        layout_entry.sampler.type = WGPUSamplerBindingType_Comparison;
        break;
    case upstream::PinnedBindingKind::textureDepth2d:
    case upstream::PinnedBindingKind::textureDepth2dArray:
        layout_entry.texture.sampleType = WGPUTextureSampleType_Depth;
        layout_entry.texture.viewDimension =
            binding.kind == upstream::PinnedBindingKind::textureDepth2dArray
                ? WGPUTextureViewDimension_2DArray
                : WGPUTextureViewDimension_2D;
        break;
    case upstream::PinnedBindingKind::storageBuffer:
        // The morph arms' deltas and weights.
        layout_entry.buffer.type = WGPUBufferBindingType_ReadOnlyStorage;
        break;
    case upstream::PinnedBindingKind::uniformBuffer:
        // A group-1 uniform block past mesh and material: the vertex
        // `up` block, the geometry arms' gpUniforms, and a displaced
        // `mat`/`mesh` block riding a reflected row.
        layout_entry.buffer.type = WGPUBufferBindingType_Uniform;
        break;
    default:
        // An rgba32float texture read with textureLoad cannot be bound
        // as filterable; the pin's bone palette is exactly that. An
        // INTEGER texture is a third case -- WebGPU has no sampler for
        // one at all -- and the clustered slice and tile-mask pair are
        // the reached ones.
        layout_entry.texture.sampleType =
            binding.kind == upstream::PinnedBindingKind::texture2dUint ? WGPUTextureSampleType_Uint
            : binding.kind == upstream::PinnedBindingKind::texture2dLoad || depth_emissive
                ? WGPUTextureSampleType_UnfilterableFloat
                : WGPUTextureSampleType_Float;
        layout_entry.texture.viewDimension =
            binding.kind == upstream::PinnedBindingKind::textureCube ? WGPUTextureViewDimension_Cube
            : binding.kind == upstream::PinnedBindingKind::textureCubeArray
                ? WGPUTextureViewDimension_CubeArray
            : binding.kind == upstream::PinnedBindingKind::texture3d ? WGPUTextureViewDimension_3D
                                                                     : WGPUTextureViewDimension_2D;
#if BBLITE_RECT_AREA_EMISSION || BBLITE_LIGHT_COOKIES
        // The rect-area emission and light-cookie arrays: filterable float, one
        // layer per processed image.
        if (binding.kind == upstream::PinnedBindingKind::texture2dArray)
            layout_entry.texture.viewDimension = WGPUTextureViewDimension_2DArray;
#endif
        break;
    }
    return layout_entry;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER)
WGPUBindGroupLayoutEntry uniform_layout_entry(std::uint32_t binding, WGPUShaderStage visibility) {
    WGPUBindGroupLayoutEntry entry = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    entry.binding = binding;
    entry.visibility = visibility;
    entry.buffer.type = WGPUBufferBindingType_Uniform;
    return entry;
}

WGPUBindGroupLayoutEntry storage_layout_entry(std::uint32_t binding, WGPUShaderStage visibility) {
    WGPUBindGroupLayoutEntry entry = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    entry.binding = binding;
    entry.visibility = visibility;
    entry.buffer.type = WGPUBufferBindingType_ReadOnlyStorage;
    return entry;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS
WGPUBindGroupLayout pinned_frame_layout_for(DawnState& state) {
    return state.layouts.group(state.device, {DawnLayoutFamily::frame}, [] {
        std::vector<WGPUBindGroupLayoutEntry> entries;
        for (const upstream::PinnedSceneLayoutEntry& row : upstream::pinned_scene_layout) {
            entries.push_back(uniform_layout_entry(
                row.binding, (row.vertex ? WGPUShaderStage_Vertex : WGPUShaderStage_None) |
                                 (row.fragment ? WGPUShaderStage_Fragment : WGPUShaderStage_None)));
        }
        return entries;
    });
}

WGPUPipelineLayout composed_pipeline_layout(DawnState& state, const DawnLayoutKey& key,
                                            WGPUBindGroupLayout draw_layout,
                                            WGPUBindGroupLayout shadow_layout) {
    return state.layouts.pipeline(state.device, key, [&] {
        std::vector<WGPUBindGroupLayout> groups{pinned_frame_layout_for(state), draw_layout};
        if (shadow_layout)
            groups.push_back(shadow_layout);
        return groups;
    });
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    BBLITE_PBR_VARIANTS > 0
WGPUBindGroupLayout pinned_draw_layout_for(DawnState& state, std::size_t variant) {
    return state.layouts.group(state.device, {DawnLayoutFamily::pbr, variant}, [variant] {
        const upstream::PbrVariantEntry& entry = upstream::pbr_variants[variant];
        // `mesh.world` is read in the vertex stage and `mesh.li` in the
        // fragment, so the mesh block is visible to both.
        return reflected_group_layout_entries(
            {
                uniform_layout_entry(0, WGPUShaderStage_Vertex | WGPUShaderStage_Fragment),
                uniform_layout_entry(1, WGPUShaderStage_Fragment |
                                            (entry.material_ubo_vertex ? WGPUShaderStage_Vertex
                                                                       : WGPUShaderStage_None)),
            },
            pbr_variant_rows(variant), [](const upstream::PinnedVariantBinding&) { return false; });
    });
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS
void ensure_pinned_frame_buffers(DawnState& state) {
    if (state.pinned_scene_uniforms)
        return;
    const auto uniform_buffer = [&](std::size_t size) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = static_cast<std::uint64_t>(size);
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        DawnBuffer buffer{wgpuDeviceCreateBuffer(state.device, &descriptor)};
        if (!buffer)
            dawn_error("pinned uniform buffer creation failed.");
        return buffer.release();
    };
    state.pinned_scene_uniforms = uniform_buffer(sizeof(upstream::SceneUniforms));
    // The pin's own header: 16 bytes of count and padding, then MAX_LIGHTS
    // entries. `getLightsUboSize()` states it and the mirrored LightEntry is
    // what makes the entry stride the pin's rather than a guess.
    state.pinned_lights_uniforms =
        uniform_buffer(16 + upstream::pinned_max_lights * sizeof(upstream::LightEntry));
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS && BBLITE_HAS_TAA
void restore_temporal_source_buffer(DawnState& state, FrameTaskRecord& source,
                                    DawnRenderTask& gpu) {
    if (!source.scene_uniforms)
        source.scene_uniforms = upstream::create_persistent_scene_uniforms();
    if (!gpu.pinned_scene_uniforms) {
        const auto& bytes = source.scene_uniforms->drawn;
        gpu.pinned_scene_uniforms = create_buffer(state, WGPUBufferUsage_Uniform, bytes.data(),
                                                  bytes.size() * sizeof(float));
    }
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS
WGPUBindGroup overlay_frame_group(DawnState& state, DawnState::OverlayFrame& overlay) {
    if (!overlay.lights_uniforms) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = static_cast<std::uint64_t>(16 + upstream::pinned_max_lights *
                                                              sizeof(upstream::LightEntry));
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        overlay.lights_uniforms = wgpuDeviceCreateBuffer(state.device, &descriptor);
        if (!overlay.lights_uniforms) {
            dawn_error("overlay lights buffer creation failed.");
        }
    }
    return pinned_frame_group_over(state, overlay.scene_uniforms, overlay.frame_group,
                                   "swapchain overlay frame", overlay.lights_uniforms);
}

void write_pinned_geometry_prologue(DawnState& state, const Scene& scene, const Engine& engine,
                                    const CameraRecord& camera, const GeometryTaskOptions& task,
                                    DawnGeometryTask& geometry,
                                    const std::array<float, 16>& geometry_matrix,
                                    WGPUBuffer lights) {
    geometry_pinned_frame_group(state, geometry, lights);
    const upstream::SceneUniforms scene_block =
        pinned_scene_block(scene, engine, camera, geometry_matrix);
    DawnGpuDevice{state.queue}.write_buffer(geometry.pinned_scene_uniforms, 0, &scene_block,
                                            sizeof(scene_block));
    if (!geometry.pinned_geometry_params) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = sizeof(PinnedGeometryParams);
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        geometry.pinned_geometry_params = wgpuDeviceCreateBuffer(state.device, &descriptor);
        if (!geometry.pinned_geometry_params) {
            dawn_error("pinned geometry params buffer creation failed.");
        }
    }
    if (!geometry.has_previous_view_projection) {
        geometry.previous_view_projection = geometry_matrix;
        geometry.has_previous_view_projection = true;
    }
    const PinnedGeometryParams params =
        pinned_geometry_params(geometry.previous_view_projection, camera, task);
    DawnGpuDevice{state.queue}.write_buffer(geometry.pinned_geometry_params, 0, &params,
                                            sizeof(params));
    geometry.previous_view_projection = geometry_matrix;
}
#endif

#if BBLITE_HAS_DAWN && BBLITE_GEOMETRY_VELOCITY
void DawnVelocitySink::block(MeshHandle mesh, std::span<const float> floats) {
    DawnGeometryVelocity& velocity = mesh_velocity_resources(task.mesh_velocity, mesh);
    if (!velocity.block) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = floats.size_bytes();
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        velocity.block = wgpuDeviceCreateBuffer(state.device, &descriptor);
        if (!velocity.block)
            dawn_error("geometry velocity block creation failed.");
        ++velocity.generation;
    }
    DawnGpuDevice{state.queue}.write_buffer(velocity.block, 0, floats.data(), floats.size_bytes());
}

void DawnVelocitySink::bones(MeshHandle mesh, std::span<const float> floats) {
    DawnGeometryVelocity& velocity = mesh_velocity_resources(task.mesh_velocity, mesh);
    const auto texels = static_cast<std::uint32_t>(floats.size() / 4u);
    if (velocity.bone_texels != texels) {
        velocity.bones = create_float_texture(state.device, texels, 1u,
                                              "geometry previous bones creation failed.");
        velocity.bones_view = create_dawn_texture_view(velocity.bones, nullptr);
        velocity.bone_texels = texels;
        ++velocity.generation;
    }
    write_float_texture(state.queue, velocity.bones, floats.data(), texels, 1u);
}

void DawnVelocitySink::morph(MeshHandle mesh, std::span<const float> floats) {
    DawnGeometryVelocity& velocity = mesh_velocity_resources(task.mesh_velocity, mesh);
    if (velocity.morph_bytes != floats.size_bytes()) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = floats.size_bytes();
        descriptor.usage = WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst;
        velocity.morph = wgpuDeviceCreateBuffer(state.device, &descriptor);
        if (!velocity.morph)
            dawn_error("geometry previous morph weights creation failed.");
        velocity.morph_bytes = floats.size_bytes();
        ++velocity.generation;
    }
    DawnGpuDevice{state.queue}.write_buffer(velocity.morph, 0, floats.data(), floats.size_bytes());
}

namespace {
/**
 * A velocity renderable's entries (`bindPbrGeometryVelocity`, and a Standard
 * renderable's `deformationVelocity._bind`): a PBR renderable's `gm` block
 * and either family's previous palette and weights. False for any other
 * binding.
 */
bool bind_geometry_velocity(const DawnGeometryVelocity* velocity,
                            const upstream::PinnedVariantBinding& binding,
                            WGPUBindGroupEntry& entry) {
    const FeatureBinding feature = feature_binding(binding.name);
    if (feature != FeatureBinding::velocity_block && feature != FeatureBinding::previous_morph &&
        feature != FeatureBinding::previous_bones)
        return false;
    if (!velocity)
        dawn_error("a geometry velocity view was bound outside its velocity task.");
    if (feature == FeatureBinding::velocity_block) {
        entry.buffer = velocity->block;
        entry.size = WGPU_WHOLE_SIZE;
    } else if (feature == FeatureBinding::previous_morph) {
        entry.buffer = velocity->morph;
        entry.size = WGPU_WHOLE_SIZE;
    } else {
        entry.textureView = velocity->bones_view;
    }
    if (!entry.buffer && !entry.textureView)
        dawn_error(("a geometry velocity view binds '" + std::string(binding.name) +
                    "' before its velocity update wrote it.")
                       .c_str());
    return true;
}
} // namespace
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_RECT_AREA_EMISSION
namespace {
// bindAreaLightEmission's slot block, whichever family binds it: the
// uniform buffer of the draw's scene snapshot.
void bind_area_light_emission_slots(const DawnAreaLightEmission* area_light_emission,
                                    WGPUBindGroupEntry& entry) {
    const DawnAreaLightEmission& emission = area_light_emission_binding(area_light_emission);
    entry.buffer = emission.slots;
    entry.size = emission.source->slots.size() * sizeof(std::uint32_t);
}
} // namespace
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    BBLITE_PINNED_MATERIALS
PinnedResource
state_resource_for(const DawnState& state, upstream::MaterialTextureSource source,
                   [[maybe_unused]] const DawnAreaLightEmission* area_light_emission) {
    switch (source) {
    case upstream::MaterialTextureSource::environment_cube:
        return PinnedResource{state.environment_cube_view, state.default_sampler};
    case upstream::MaterialTextureSource::brdf_lut:
        return PinnedResource{state.brdf_view, state.clamp_sampler};
    case upstream::MaterialTextureSource::scene_color:
        return PinnedResource{state.transmission_color_view, state.transmission_sampler};
#if BBLITE_RECT_AREA_LIGHTS
    // bindAreaLightLtc's pairs: the device's two LTC tables, each with the
    // pin's linear clamp-to-edge sampler.
    case upstream::MaterialTextureSource::rect_area_ltc1:
        return PinnedResource{state.area_light_ltc_views[0], state.clamp_sampler};
    case upstream::MaterialTextureSource::rect_area_ltc2:
        return PinnedResource{state.area_light_ltc_views[1], state.clamp_sampler};
#endif
#if BBLITE_RECT_AREA_EMISSION
    // bindAreaLightEmission's array, with the pin's linear clamp-to-edge,
    // linear-mip sampler.
    case upstream::MaterialTextureSource::rect_area_emission:
        return PinnedResource{area_light_emission_binding(area_light_emission).view,
                              state.clamp_sampler};
#endif
    default:
        return {};
    }
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    BBLITE_PBR_VARIANTS > 0
PinnedResource pinned_resource_for(DawnState& state, [[maybe_unused]] const Scene& scene,
                                   const DawnMesh& mesh, std::string_view name,
                                   const DawnAreaLightEmission* area_light_emission,
                                   [[maybe_unused]] const MaterialRecord* material,
                                   [[maybe_unused]] const ShaderPassMatrices* pass) {
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    if (material && mesh.shared_plugin_textures) {
        for (std::size_t index = 0; index < material->plugin_textures.size(); ++index) {
            const auto& binding = material->plugin_textures[index];
            if (binding.texture_name == name || binding.sampler_name == name) {
                auto& sampled = mesh.shared_plugin_textures->textures.at(index);
                if (const auto& source = binding.data.render_source) {
                    if (source->engine_lifetime.expired())
                        throw std::runtime_error("Render texture engine has expired.");
                    const auto& reference = source->reference;
                    if (reference.source == RenderTextureSource::task_output) {
                        const DawnDynamicPluginBinding bound =
                            DawnTaskOutputOwners::of(*source->engine, reference.task)
                                .plugin(state, *source->engine, *material, pass);
                        return {bound.view, bound.sampler};
                    }
                    const auto& target = handle_at(state.render_targets, reference.target);
                    if (target.color || target.depth) {
                        const auto [texture, view] = dawn_render_target_texture(
                            state, *source->engine, reference.target, reference.depth_only);
                        if (sampled.view.get() != view) {
                            wgpuTextureAddRef(texture);
                            wgpuTextureViewAddRef(view);
                            sampled.texture = texture;
                            sampled.view = view;
                            const auto sampler =
                                reference.depth_only ? state.nearest_sampler : state.ground_sampler;
                            wgpuSamplerAddRef(sampler);
                            sampled.sampler = sampler;
                        }
                    }
                    if (!sampled.view)
                        throw std::runtime_error("Render texture has no live sampled allocation.");
                }
                return {sampled.view, sampled.sampler};
            }
        }
    }
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
    if (name == "fogSelfShadowVolume" || name == "fogSelfShadowSampler") {
        const auto [view, sampler] = volumetric_fog_active_self_shadow_texture(state);
        return PinnedResource{view, sampler};
    }
    if (name == "integrated" || name == "integratedSampler") {
        const auto [view, sampler] = volumetric_fog_active_integrated_texture(state);
        return PinnedResource{view, sampler};
    }
#endif
#if BBLITE_LIGHT_COOKIES
    if (name == "lightCookieTexture" || name == "lightCookieSampler") {
        const auto [view, sampler] = light_cookie_texture(state, scene);
        return PinnedResource{view, sampler};
    }
#endif
    const upstream::MaterialTextureSlot* slot = material_slot_for_binding(name);
    if (slot != nullptr) {
#if BBLITE_LOCAL_CUBEMAP
        if (material && material->local_environment) {
            const auto& local = *state.local_cubemaps.at(material->local_environment.get());
            if (slot->source == upstream::MaterialTextureSource::local_probe_cube)
                return {local.array_view, state.default_sampler};
            if (slot->source == upstream::MaterialTextureSource::environment_cube &&
                local.source->overrides_environment)
                return {local.cube_view, state.default_sampler};
        }
#endif
        if (slot->slot != upstream::material_texture_no_slot) {
            // The material's own textures, in the generated slot order the
            // upload loop fills.
            return PinnedResource{mesh.views[slot->slot], mesh.samplers[slot->slot]};
        }
        const PinnedResource resource =
            state_resource_for(state, slot->source, area_light_emission);
        if (resource.view != nullptr)
            return resource;
        switch (slot->source) {
        case upstream::MaterialTextureSource::scene_color:
            // The scene-colour grab the pin refracts through. The
            // persistent bind group needs a complete entry before the
            // grab exists, so the base-colour pair stands in until the
            // group is rebuilt with the real texture -- which is the
            // mesh's, so this one arm cannot move to the scene-owned
            // resolver above.
            return PinnedResource{mesh.views[0], mesh.samplers[0]};
        case upstream::MaterialTextureSource::bone_palette:
            return PinnedResource{mesh.pinned_bone_view, nullptr};
#if BBLITE_VAT
        // The baked palette and its per-instance params: the mesh's
        // own textures, textureLoaded like the live palette, so no
        // sampler on this backend either.
        case upstream::MaterialTextureSource::vat_palette:
            return PinnedResource{mesh.pinned_vat_view, nullptr};
#if BBLITE_VAT_INSTANCES
        case upstream::MaterialTextureSource::vat_instance_params:
            return PinnedResource{mesh.pinned_vat_instance_view, nullptr};
#endif
#endif
#if BBLITE_HAS_CLUSTERED_LIGHTS
        // The clustered field's three, from the container the scene
        // holds. Each is `textureLoad`ed, so none carries a sampler at
        // all on this backend.
        case upstream::MaterialTextureSource::clustered_lights:
            return PinnedResource{state.clustered.lights, nullptr};
        case upstream::MaterialTextureSource::clustered_cells:
            return PinnedResource{state.clustered.cells, nullptr};
        case upstream::MaterialTextureSource::clustered_indices:
            return PinnedResource{state.clustered.indices, nullptr};
#endif
        default:
            break;
        }
    }
    dawn_error(
        (std::string("pinned variant declares an unmapped resource '") + std::string(name) + "'.")
            .c_str());
    return PinnedResource{};
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    BBLITE_GPU_MORPH_STORAGE
void sync_morph_weights(DawnState& state, DawnMesh& mesh, const ModelGeometry& geometry,
                        const MeshRecord& record) {
    if (!mesh.owns_morph_buffers || mesh.morph_weights_version == record.morph_weights_version)
        return;
    std::vector<float> weights;
    morph_weight_values(geometry, record, weights);
    DawnGpuDevice{state.queue}.write_buffer(mesh.morph_weights, 16, weights.data(),
                                            weights.size() * sizeof(float));
    mesh.morph_weights_version = record.morph_weights_version;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_SKELETON)
void write_pinned_bone_texture(DawnState& state, DawnMesh& mesh, const MeshRecord& record) {
    sync_pinned_bone_palette(
        mesh, record,
        [&](const BonePaletteLayout& palette) {
            if (mesh.pinned_bone_view) {
                wgpuTextureViewRelease(mesh.pinned_bone_view);
            }
            if (mesh.pinned_bone_texture) {
                wgpuTextureRelease(mesh.pinned_bone_texture);
            }
            mesh.pinned_bone_texture =
                create_float_texture(state.device, palette.width, palette.height,
                                     "pinned bone texture creation failed.");
            mesh.pinned_bone_view = create_dawn_texture_view(mesh.pinned_bone_texture, nullptr);
        },
        [&](const float* floats, const BonePaletteLayout& palette) {
            write_float_texture(state.queue, mesh.pinned_bone_texture, floats, palette.width,
                                palette.height);
        });
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    BBLITE_PBR_VARIANTS > 0 && BBLITE_VAT
void write_pinned_vat_texture(DawnState& state, DawnMesh& mesh, const MeshRecord& record,
                              const Engine& engine) {
    sync_pinned_vat(
        mesh, record, engine,
        [&](const VatBakeRecord& bake, const VatTextureLayout& layout) {
            if (mesh.pinned_vat_view)
                wgpuTextureViewRelease(mesh.pinned_vat_view);
            if (mesh.pinned_vat_texture)
                wgpuTextureRelease(mesh.pinned_vat_texture);
            mesh.pinned_vat_texture = create_float_texture(
                state.device, layout.width, layout.height, "pinned VAT texture creation failed.");
            mesh.pinned_vat_view = create_dawn_texture_view(mesh.pinned_vat_texture, nullptr);
            if (!mesh.pinned_vat_view)
                dawn_error("pinned VAT texture view creation failed.");
            write_float_texture(state.queue, mesh.pinned_vat_texture,
                                bake.texture.texels->rgba.data(), layout.width, layout.height);
        },
        [&](const VatData& vat) {
            if (!mesh.pinned_vat_settings) {
                WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
                descriptor.size = sizeof(float) * 8;
                descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
                mesh.pinned_vat_settings = wgpuDeviceCreateBuffer(state.device, &descriptor);
                if (!mesh.pinned_vat_settings)
                    dawn_error("pinned VAT settings buffer creation failed.");
                mesh.pinned_vat_settings_version = 0;
            }
            if (mesh.pinned_vat_settings_version != vat.settings_version) {
                DawnGpuDevice{state.queue}.write_buffer(mesh.pinned_vat_settings, 0,
                                                        vat.settings.data(), sizeof(float) * 8);
                mesh.pinned_vat_settings_version = vat.settings_version;
            }
        },
#if BBLITE_VAT_INSTANCES
        [&](const VatData& vat) {
            if (mesh.pinned_vat_instance_view)
                wgpuTextureViewRelease(mesh.pinned_vat_instance_view);
            if (mesh.pinned_vat_instance_texture)
                wgpuTextureRelease(mesh.pinned_vat_instance_texture);
            mesh.pinned_vat_instance_texture =
                create_float_texture(state.device, vat.instance_texels, 1u,
                                     "pinned VAT instance texture creation failed.");
            mesh.pinned_vat_instance_view =
                create_dawn_texture_view(mesh.pinned_vat_instance_texture, nullptr);
            if (!mesh.pinned_vat_instance_view)
                dawn_error("pinned VAT instance view creation failed.");
        },
        [&](const VatData& vat, const VatTextureLayout& layout) {
            write_float_texture(state.queue, mesh.pinned_vat_instance_texture,
                                vat.instance_params.data(), layout.width, layout.height);
        }
#else
        [](const VatData&) {}, [](const VatData&, const VatTextureLayout&) {}
#endif
    );
}
#endif

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER && BBLITE_MESH_OPACITY
void bind_mesh_opacity(WGPUBuffer mesh_opacity_uniforms, WGPUBindGroupEntry& entry) {
    if (!mesh_opacity_uniforms)
        dawn_error("a mesh opacity draw reached its bind group with no meshOpacity block.");
    entry.buffer = mesh_opacity_uniforms;
    entry.size = sizeof(upstream::MeshOpacityUniforms);
}

void write_mesh_opacity_block(DawnState& state, const Engine& engine,
                              const upstream::RenderItem& item, DawnDrawResources& draw) {
    // Every binding reads the mesh's live value, a task's resolved binding
    // at 1 included.
    if (!draw.mesh_opacity_uniforms)
        return;
    const upstream::MeshOpacityUniforms block = mesh_opacity_block(engine, item);
    if (mesh_opacity_moved(draw.mesh_opacity_written, block))
        DawnGpuDevice{state.queue}.write_buffer(draw.mesh_opacity_uniforms, 0, &block,
                                                sizeof(block));
}
#endif

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER && BBLITE_RENDERER_VOLUMETRIC_FOG &&                \
    BBLITE_PINNED_MATERIALS && (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0)
bool try_bind_volumetric_fog_uniform(DawnState& state, std::string_view name,
                                     WGPUBindGroupEntry& entry) {
    if (name == "fogSelfShadowSpace") {
        entry.buffer = volumetric_fog_active_self_shadow_space(state);
        entry.size = 64;
        return true;
    }
    if (name == "fogParams") {
        entry.buffer = volumetric_fog_active_params_buffer(state);
        entry.size = 272;
        return true;
    }
    if (name == "fogControl") {
        entry.buffer = volumetric_fog_active_transfer_control(state);
        entry.size = 16;
        return true;
    }
    return false;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) &&                                                \
    (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0)
/** What a PBR or Standard draw binds that its material does not own. */
struct SharedDrawBuffers {
    const DawnMesh& mesh;
    /** Its ESM caster view names the generator the `shadowParams` block belongs to. */
    const MaterialRecord* material;
    WGPUBuffer geometry_params;
    WGPUBuffer mesh_opacity;
    const DawnAreaLightEmission* area_light_emission;
    const DawnGeometryVelocity* velocity;
};

/** Binds a uniform block or storage buffer of `draw` by the pin's own name for it; false when
 *  the family owns the binding. */
bool bind_shared_draw_buffer([[maybe_unused]] DawnState& state, const SharedDrawBuffers& draw,
                             const upstream::PinnedVariantBinding& binding, const char* family,
                             WGPUBindGroupEntry& entry) {
#if BBLITE_GEOMETRY_VELOCITY
    if (bind_geometry_velocity(draw.velocity, binding, entry))
        return true;
#endif
    if (binding.kind == upstream::PinnedBindingKind::uniformBuffer) {
#if BBLITE_RENDERER_VOLUMETRIC_FOG
        if (try_bind_volumetric_fog_uniform(state, binding.name, entry))
            return true;
#endif
#if BBLITE_SHADOWS_ESM
        if (binding.name == "shadowParams") {
            entry.buffer = esm_caster_params_buffer(state, draw.material);
            if (!entry.buffer) {
                dawn_error("an ESM caster draw reached the encode before its "
                           "generator's shadow params.");
            }
            entry.size = upstream::shadow_params_block_bytes;
            return true;
        }
#endif
#if BBLITE_RECT_AREA_EMISSION
        // bindAreaLightEmission's slot block, from the scene snapshot.
        if (binding.name == upstream::rect_area_emission_slots_block) {
            bind_area_light_emission_slots(draw.area_light_emission, entry);
            return true;
        }
#endif
#if BBLITE_MESH_OPACITY
        if (feature_binding(binding.name) == FeatureBinding::mesh_opacity) {
            bind_mesh_opacity(draw.mesh_opacity, entry);
            return true;
        }
#endif
        // The geometry arms' gpUniforms, per task.
        if (binding.name == "gp" && draw.geometry_params) {
            entry.buffer = draw.geometry_params;
            entry.size = sizeof(PinnedGeometryParams);
            return true;
        }
        return false;
    }
    if (binding.kind != upstream::PinnedBindingKind::storageBuffer)
        return false;
#if BBLITE_GPU_MORPH_STORAGE
    // The upload loop maintains the deltas and the {count, vertexCount}-headed
    // weights in the pin's own layout.
    if (binding.name == "morphDeltas")
        entry.buffer = draw.mesh.morph_deltas;
    else if (binding.name == "morph")
        entry.buffer = draw.mesh.morph_weights;
#endif
    if (!entry.buffer) {
        dawn_error((std::string(family) + " variant declares an unmapped storage buffer '" +
                    std::string(binding.name) + "'.")
                       .c_str());
    }
    entry.size = WGPU_WHOLE_SIZE;
    return true;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS &&                     \
    BBLITE_PBR_VARIANTS > 0
WGPUBindGroup build_pinned_draw_group(
    DawnState& state, const Scene& scene, DawnMesh& mesh, std::size_t variant,
    WGPUBuffer mesh_uniforms, WGPUBuffer material_uniforms, WGPUBuffer geometry_params,
    WGPUBuffer mesh_opacity_uniforms, const DawnAreaLightEmission* area_light_emission,
    // The material this group is built for, whose ESM caster view names the
    // generator its `shadowParams` block belongs to.
    [[maybe_unused]] const MaterialRecord* material,
    [[maybe_unused]] const ShaderPassMatrices* pass, const DawnGeometryVelocity* velocity) {
#if BBLITE_LOCAL_CUBEMAP
    const auto* local_cubemap = ensure_local_cubemap(state, material);
#endif
    const upstream::PbrVariantEntry& entry = upstream::pbr_variants[variant];
    const std::span<const upstream::PinnedVariantBinding> rows = pbr_variant_rows(variant);
    std::vector<WGPUBindGroupEntry> entries;
    entries.reserve(2 + rows.size());
    append_unclaimed_entries(entries, rows,
                             {dawn_buffer_entry(0, mesh_uniforms, sizeof(upstream::MeshUniforms)),
                              dawn_buffer_entry(1, material_uniforms, entry.material_ubo_bytes)});
    const SharedDrawBuffers shared{
        mesh, material, geometry_params, mesh_opacity_uniforms, area_light_emission, velocity};
    for (const upstream::PinnedVariantBinding& binding : rows) {
        WGPUBindGroupEntry group_entry = WGPU_BIND_GROUP_ENTRY_INIT;
        group_entry.binding = binding.binding;
#if BBLITE_LOCAL_CUBEMAP
        if (local_cubemap &&
            (binding.name == "localProbeData" || binding.name == "localProbeGrid")) {
            const bool uniform = binding.name == "localProbeData";
            group_entry.buffer = uniform ? local_cubemap->uniform : local_cubemap->grid;
            group_entry.size = (uniform ? local_cubemap->source->uniform_data.size()
                                        : local_cubemap->source->grid_data.size()) *
                               sizeof(std::uint32_t);
            entries.push_back(group_entry);
            continue;
        }
#endif
        if (bind_shared_draw_buffer(state, shared, binding, "pinned", group_entry)) {
            entries.push_back(group_entry);
            continue;
        }
        if (binding.kind == upstream::PinnedBindingKind::uniformBuffer) {
#if BBLITE_LIGHT_COOKIES
            if (binding.name == "lightCookies") {
                group_entry.buffer = light_cookie_uniform_buffer(state, scene);
                group_entry.size = upstream::light_cookie_ubo_bytes;
                entries.push_back(group_entry);
                continue;
            }
#endif
#if BBLITE_HAS_CLUSTERED_LIGHTS
            // The clustered field's params block, from the container the
            // scene holds rather than from this material.
            if (binding.name == "clusteredLightParams") {
                group_entry.buffer = state.clustered.params;
                if (!group_entry.buffer) {
                    dawn_error("a clustered draw reached the encode before its "
                               "container's params buffer.");
                }
                group_entry.size = sizeof(std::uint32_t) * 8;
                entries.push_back(group_entry);
                continue;
            }
#endif
#if BBLITE_VAT
            // The pin's 32-byte VAT settings: params then clock, written
            // on the mesh's own buffer by play/update.
            if (binding.name == "vat") {
                group_entry.buffer = mesh.pinned_vat_settings;
                if (!group_entry.buffer) {
                    dawn_error("a baked draw reached the encode before its VAT "
                               "settings block.");
                }
                group_entry.size = sizeof(float) * 8;
                entries.push_back(group_entry);
                continue;
            }
#endif
            dawn_error(("pinned variant declares an unmapped uniform block '" +
                        std::string(binding.name) + "'.")
                           .c_str());
        }
        const PinnedResource resource = pinned_resource_for(state, scene, mesh, binding.name,
                                                            area_light_emission, material, pass);
        if (binding.kind == upstream::PinnedBindingKind::sampler ||
            binding.kind == upstream::PinnedBindingKind::samplerComparison) {
            group_entry.sampler = resource.sampler;
        } else {
            group_entry.textureView = resource.view;
        }
        entries.push_back(group_entry);
    }
    WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    descriptor.layout = pinned_draw_layout_for(state, variant);
    descriptor.entryCount = entries.size();
    descriptor.entries = entries.data();
    DawnBindGroup group{wgpuDeviceCreateBindGroup(state.device, &descriptor)};
    if (!group) {
        dawn_error("pinned variant draw bind group creation failed.");
    }
    return group.release();
}

DawnDrawState& ensure_pinned_draw_bindings(DawnState& state, DawnMesh& mesh, std::uint32_t material,
                                           std::size_t variant, const MaterialRecord* record,
                                           bool build_group, [[maybe_unused]] const Scene& scene,
                                           [[maybe_unused]] const ShaderPassMatrices* pass) {
    DawnDrawState& draw_state = mesh.pinned_states.try_emplace(material, state).first->second;
    std::vector<std::uint32_t> allocations;
#if BBLITE_LIGHT_COOKIES
    allocations.push_back(light_cookie_generation(state, scene));
#endif
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    const auto rows = pbr_variant_rows(variant);
    if (record)
        for (const auto& binding : record->plugin_textures) {
            if (const auto& source = binding.data.render_source) {
                // The pin selects plugins per pass. An alpha-tested non-IBL pass
                // neither prepares SSAO nor keys its group on the AO output.
                if (!rows_declare(rows, binding.texture_name) &&
                    !rows_declare(rows, binding.sampler_name))
                    continue;
                // What the pass selects, which a held group may no longer bind.
                const auto allocation =
                    source->reference.source == RenderTextureSource::task_output
                        ? static_cast<std::uint32_t>(
                              DawnTaskOutputOwners::of(*source->engine, source->reference.task)
                                  .plugin(state, *source->engine, *record, pass)
                                  .version)
                        : state.render_targets.at(source->reference.target.value).allocation;
                allocations.push_back(allocation);
            }
        }
#endif
    // A new emission snapshot of the draw's scene stales every built group.
    if (refresh_area_light_group(state, draw_state, scene)) {
        release_held_groups(draw_state);
        if (draw_state.group)
            wgpuBindGroupRelease(draw_state.group);
        draw_state.group = nullptr;
    }
    if (draw_state.group && draw_state.group_key == variant &&
        draw_state.plugin_texture_allocations == allocations) {
        return draw_state;
    }
    if (build_group && restore_held_group(draw_state, variant, allocations, true))
        return draw_state;
    hold_current_group(draw_state, true);
    draw_state.plugin_texture_allocations = std::move(allocations);
    const upstream::PbrVariantEntry& entry = upstream::pbr_variants[variant];
    const auto uniform_buffer = [&](std::size_t size) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = static_cast<std::uint64_t>(size);
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        DawnBuffer buffer{wgpuDeviceCreateBuffer(state.device, &descriptor)};
        if (!buffer)
            dawn_error("pinned draw buffer creation failed.");
        return buffer.release();
    };
    if (!draw_state.mesh_uniforms) {
        draw_state.mesh_uniforms = uniform_buffer(sizeof(upstream::MeshUniforms));
    }
#if BBLITE_MESH_OPACITY
    if (!draw_state.mesh_opacity_uniforms &&
        rows_declare(pbr_variant_rows(variant), mesh_opacity_block_name)) {
        draw_state.mesh_opacity_uniforms = uniform_buffer(sizeof(upstream::MeshOpacityUniforms));
    }
#endif
    // Sized by the variant, so a swap to one with more fields reallocates.
    if (!draw_state.material_uniforms || draw_state.group_key != variant) {
        if (WGPUBuffer old = std::exchange(draw_state.material_uniforms,
                                           uniform_buffer(entry.material_ubo_bytes))) {
            wgpuBufferRelease(old);
        }
        draw_state.material_upload.reset();
    }
    draw_state.group_key = variant;
    if (build_group)
        draw_state.group = build_pinned_draw_group(
            state, scene, mesh, variant, draw_state.mesh_uniforms, draw_state.material_uniforms,
            nullptr, draw_state.mesh_opacity_uniforms, area_light_emission_of(draw_state), record,
            pass);
    return draw_state;
}

DawnDrawState&
ensure_pinned_geometry_bindings(DawnState& state, DawnMesh& mesh, std::size_t variant,
                                WGPUBuffer geometry_params, [[maybe_unused]] const Scene& scene,
                                [[maybe_unused]] const DawnGeometryVelocity* velocity) {
    auto existing = mesh.pinned_geometry_states.find(variant);
    if (existing != mesh.pinned_geometry_states.end()) {
        // A new emission snapshot of the draw's scene, or a replaced velocity
        // resource, stales the held group.
        bool stale = refresh_area_light_group(state, existing->second, scene);
#if BBLITE_GEOMETRY_VELOCITY
        if (velocity && existing->second.velocity_generation != velocity->generation) {
            existing->second.velocity_generation = velocity->generation;
            stale = true;
        }
#endif
        if (stale) {
            wgpuBindGroupRelease(existing->second.group);
            existing->second.group = build_pinned_draw_group(
                state, scene, mesh, variant, existing->second.mesh_uniforms,
                existing->second.material_uniforms, geometry_params,
                existing->second.mesh_opacity_uniforms, area_light_emission_of(existing->second),
                nullptr, nullptr, velocity);
        }
        return existing->second;
    }
    DawnDrawState draw_state{state};
    (void)refresh_area_light_group(state, draw_state, scene);
    const upstream::PbrVariantEntry& entry = upstream::pbr_variants[variant];
    const auto uniform_buffer = [&](std::size_t size) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = static_cast<std::uint64_t>(size);
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        DawnBuffer buffer{wgpuDeviceCreateBuffer(state.device, &descriptor)};
        if (!buffer)
            dawn_error("pinned geometry buffer creation failed.");
        return buffer.release();
    };
    draw_state.mesh_uniforms = uniform_buffer(sizeof(upstream::MeshUniforms));
    draw_state.material_uniforms = uniform_buffer(entry.material_ubo_bytes);
#if BBLITE_MESH_OPACITY
    if (rows_declare(pbr_variant_rows(variant), mesh_opacity_block_name))
        draw_state.mesh_opacity_uniforms = uniform_buffer(sizeof(upstream::MeshOpacityUniforms));
#endif
#if BBLITE_GEOMETRY_VELOCITY
    if (velocity)
        draw_state.velocity_generation = velocity->generation;
#endif
    draw_state.group = build_pinned_draw_group(
        state, scene, mesh, variant, draw_state.mesh_uniforms, draw_state.material_uniforms,
        geometry_params, draw_state.mesh_opacity_uniforms, area_light_emission_of(draw_state),
        nullptr, nullptr, velocity);
    return mesh.pinned_geometry_states.emplace(variant, std::move(draw_state)).first->second;
}

void write_pinned_draw_blocks(DawnState& state, const Scene& scene, const Engine& engine,
                              const upstream::RenderDrawCommand& draw, std::size_t variant,
                              DawnDrawState& draw_state) {
    const upstream::PbrVariantEntry& entry = upstream::pbr_variants[variant];
    const upstream::MeshUniforms mesh_block = pinned_mesh_block(scene, engine, draw.item.mesh);
    DawnGpuDevice{state.queue}.write_buffer(draw_state.mesh_uniforms, 0, &mesh_block,
                                            sizeof(mesh_block));
#if BBLITE_MESH_OPACITY
    write_mesh_opacity_block(state, engine, draw.item, draw_state);
#endif
    const auto& material = handle_at(engine.materials, draw.item.material);
    const auto upload =
        std::tuple(state.material_upload_frame, material_ubo_version(engine, &material), variant,
                   draw.item.material.value);
    if (draw_state.material_upload == upload)
        return;
    std::vector<std::uint8_t> material_block(entry.material_ubo_bytes, 0);
    upstream::write_pbr_variant_material(variant, material, material_block.data(),
                                         entry.material_ubo_bytes);
    DawnGpuDevice{state.queue}.write_buffer(draw_state.material_uniforms, 0, material_block.data(),
                                            entry.material_ubo_bytes);
    draw_state.material_upload = upload;
}

void write_pinned_geometry_task(DawnState& state, std::vector<DawnMesh>& meshes, const Scene& scene,
                                const Engine& engine, const FrameTaskRecord& task,
                                DawnGeometryTask& geometry,
                                const upstream::RenderDrawLists& draw_lists) {
    for (const auto* list : {&draw_lists.opaque, &draw_lists.transparent}) {
        for (const upstream::RenderDrawCommand& draw : list->commands) {
            if (draw.item.material_kind != upstream::RenderMaterialKind::pbr) {
                continue;
            }
            if (draw.item_index >= meshes.size())
                continue;
            pal::PinnedVariantKey geometry_key;
            const std::size_t variant = pinned_variant_for_draw(
                scene, engine, draw, static_cast<std::size_t>(task.geometry.shader_index),
                &geometry_key);
            if (variant == npos) {
                dawn_error(("PBR draw for mesh " + std::to_string(draw.item.mesh.value) +
                            ", material " + std::to_string(draw.item.material.value) +
                            " resolves no pinned variant in a geometry task: " +
                            pal::pinned_variant_request(
                                geometry_key, static_cast<std::size_t>(task.geometry.shader_index)))
                               .c_str());
            }
            DawnMesh& mesh = meshes[draw.item_index];
            // The palettes the variant's vertex stage reads, streamed before its
            // group is built, as the colour pass streams them: a task may draw
            // a deforming mesh no colour pass does.
            const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
            if (pinned_variant_skeleton(variant))
                write_pinned_bone_texture(state, mesh, record);
#if BBLITE_VAT
            if (pinned_variant_vat(variant))
                write_pinned_vat_texture(state, mesh, record, engine);
#endif
            const DawnGeometryVelocity* velocity = nullptr;
#if BBLITE_GEOMETRY_VELOCITY
            // The renderable's velocity resources, which this frame's update
            // (run before this writer) made.
            if (task.geometry.velocity_previous_depth)
                velocity = &mesh_velocity_resources(geometry.mesh_velocity, draw.item.mesh);
#endif
            DawnDrawState& draw_state = ensure_pinned_geometry_bindings(
                state, mesh, variant, geometry.pinned_geometry_params, scene, velocity);
            write_pinned_draw_blocks(state, scene, engine, draw, variant, draw_state);
        }
    }
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS
void write_pinned_frame_blocks(DawnState& state, const Scene& scene, const Engine& engine,
                               const upstream::SceneUniforms& scene_block) {
    ensure_pinned_frame_buffers(state);
    DawnGpuDevice{state.queue}.write_buffer(state.pinned_scene_uniforms, 0, &scene_block,
                                            sizeof(scene_block));
    const std::vector<std::uint8_t> lights = pinned_lights_block(scene, engine);
    DawnGpuDevice{state.queue}.write_buffer(state.pinned_lights_uniforms, 0, lights.data(),
                                            lights.size());
#if BBLITE_RECT_AREA_LIGHTS
    prepare_area_lighting(state, scene, engine);
#endif
}

InstanceStreams instance_streams_for([[maybe_unused]] const MeshRecord& record,
                                     [[maybe_unused]] const DawnMesh& mesh) {
#if BBLITE_GPU_INSTANCING
    if (!pinned_record_instanced(record) || !mesh.instances) {
        return InstanceStreams{};
    }
    InstanceStreams streams{mesh.instances, nullptr,
                            mesh.indirect_args ? 0u : mesh.instance_count(), mesh.indirect_args};
#if BBLITE_GPU_INSTANCE_COLORS
    // The colour lane rides the pool: the composed variant declares it only
    // for a record whose pool carries colours, so the same record test
    // answers the key and the binding.
    if (pinned_record_instance_colored(record)) {
        streams.colors = mesh.instance_colors;
    }
#endif
    return streams;
#else
    return InstanceStreams{};
#endif
}

void encode_variant_draw(WGPURenderPassEncoder pass, WGPURenderPipeline pipeline,
                         WGPURenderPipeline& bound_pipeline, WGPUBindGroup frame_group,
                         WGPUBindGroup draw_group, WGPUBuffer vertex_buffer,
                         InstanceStreams instances, WGPUBuffer index_buffer,
                         std::uint32_t index_count,
                         // Group 2, bound only by a draw whose composed fragment declares it:
                         // the pin binds it under exactly the same test (`receiveShadows &&
                         // shadowBindGroup`).
                         WGPUBindGroup shadow_group) {
    if (pipeline != bound_pipeline) {
        wgpuRenderPassEncoderSetPipeline(pass, pipeline);
        bound_pipeline = pipeline;
    }
    wgpuRenderPassEncoderSetBindGroup(pass, 0, frame_group, 0, nullptr);
    wgpuRenderPassEncoderSetBindGroup(pass, 1, draw_group, 0, nullptr);
    if (shadow_group) {
        wgpuRenderPassEncoderSetBindGroup(pass, 2, shadow_group, 0, nullptr);
    }
    wgpuRenderPassEncoderSetVertexBuffer(pass, vertex_stream_slot(VertexInputStream::vertex),
                                         vertex_buffer, 0, WGPU_WHOLE_SIZE);
    if (instances.matrices) {
        wgpuRenderPassEncoderSetVertexBuffer(pass,
                                             vertex_stream_slot(VertexInputStream::instance_matrix),
                                             instances.matrices, 0, WGPU_WHOLE_SIZE);
    }
    if (instances.colors) {
        wgpuRenderPassEncoderSetVertexBuffer(pass,
                                             vertex_stream_slot(VertexInputStream::instance_color),
                                             instances.colors, 0, WGPU_WHOLE_SIZE);
    }
    wgpuRenderPassEncoderSetIndexBuffer(pass, index_buffer, WGPUIndexFormat_Uint32, 0,
                                        WGPU_WHOLE_SIZE);
    encode_dawn_indexed_draw(pass, index_count, instances.count, instances.indirect_args);
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_STANDARD_VARIANTS > 0
WGPUBindGroupLayout standard_draw_layout_for(DawnState& state, std::size_t variant,
                                             bool unfilterable_emissive) {
    return state.layouts.group(
        state.device, {DawnLayoutFamily::standard, variant, unfilterable_emissive ? 1u : 0u},
        [variant, unfilterable_emissive] {
            return reflected_group_layout_entries(
                {
                    uniform_layout_entry(0, WGPUShaderStage_Vertex | WGPUShaderStage_Fragment),
                    uniform_layout_entry(1, WGPUShaderStage_Fragment),
                },
                standard_variant_rows(variant),
                [unfilterable_emissive](const upstream::PinnedVariantBinding& row) {
                    return unfilterable_emissive && (row.name == "eT" || row.name == "eS");
                });
        });
}

WGPUPipelineLayout standard_pipeline_layout_for(DawnState& state, std::size_t variant,
                                                bool unfilterable_emissive) {
    return composed_pipeline_layout(
        state, {DawnLayoutFamily::standard, variant, unfilterable_emissive ? 1u : 0u},
        standard_draw_layout_for(state, variant, unfilterable_emissive),
        pal::standard_variant_receives_shadows(variant)
            ? shadow_layout_for(state, DawnLayoutFamily::standard_shadow, variant)
            : nullptr);
}

WGPUBindGroup build_standard_draw_group(
    DawnState& state, DawnMesh& mesh, const MaterialRecord* material, std::size_t variant,
    WGPUBuffer mesh_uniforms, WGPUBuffer material_uniforms, WGPUBuffer uv_uniforms,
    // Bound only when the composed variant declares the extension's block,
    // which is a reflected binding name rather than a compile-time fact --
    // the same shape `geometry_params` takes below.
    [[maybe_unused]] WGPUBuffer uv_transform_uniforms, WGPUBuffer mesh_opacity_uniforms,
    [[maybe_unused]] WGPUBuffer parallax_uniforms, WGPUBuffer geometry_params,
    StandardRenderViews render_views, const DawnAreaLightEmission* area_light_emission,
    const DawnGeometryVelocity* velocity) {
    const WGPUTextureView emissive_render_view = render_views.emissive;
    const WGPUTextureView diffuse_render_view = render_views.diffuse;
    const bool unfilterable_emissive = emissive_render_view != nullptr;
    // The fixed mesh@0/material@1 entries yield to reflected rows exactly
    // as the layout's do.
    const std::span<const upstream::PinnedVariantBinding> rows = standard_variant_rows(variant);
    std::vector<WGPUBindGroupEntry> entries;
    entries.reserve(2 + rows.size());
    append_unclaimed_entries(
        entries, rows,
        {dawn_buffer_entry(0, mesh_uniforms, sizeof(upstream::MeshUniforms)),
         dawn_buffer_entry(1, material_uniforms, upstream::standard_material_ubo_bytes)});
    const SharedDrawBuffers shared{
        mesh, material, geometry_params, mesh_opacity_uniforms, area_light_emission, velocity};
    for (const upstream::PinnedVariantBinding& binding : rows) {
        WGPUBindGroupEntry group_entry = WGPU_BIND_GROUP_ENTRY_INIT;
        group_entry.binding = binding.binding;
        if (bind_shared_draw_buffer(state, shared, binding, "standard", group_entry)) {
            entries.push_back(group_entry);
            continue;
        }
        if (binding.kind == upstream::PinnedBindingKind::uniformBuffer) {
            if (binding.name == "up") {
                group_entry.buffer = uv_uniforms;
                group_entry.size = sizeof(upstream::StandardUvTransformUniforms);
#if BBLITE_HAS_STANDARD_UV_TRANSFORM
            } else if (binding.name == "stdUvTx") {
                group_entry.buffer = uv_transform_uniforms;
                group_entry.size = sizeof(upstream::StandardUvTxUniforms);
#endif
#if BBLITE_MATERIAL_STANDARD_PARALLAX
            } else if (binding.name == standard_parallax_block_name) {
                if (!parallax_uniforms || !material)
                    dawn_error("a Standard parallax variant has no material block to bind.");
                const std::array<float, 16> block = standard_parallax_block(
                    *material, upstream::standard_variants[variant].features);
                DawnGpuDevice{state.queue}.write_buffer(parallax_uniforms, 0, block.data(),
                                                        sizeof(block));
                group_entry.buffer = parallax_uniforms;
                group_entry.size = sizeof(block);
#endif
            } else if (binding.name == "mat") {
                // The material block, displaced past hand-managed
                // binding 1 by the morph storage pair.
                group_entry.buffer = material_uniforms;
                group_entry.size = upstream::standard_material_ubo_bytes;
            } else if (binding.name == "mesh") {
                // The mesh block's mirror arm, should a variant ever
                // displace binding 0 the same way.
                group_entry.buffer = mesh_uniforms;
                group_entry.size = sizeof(upstream::MeshUniforms);
            } else {
                dawn_error(("standard variant declares an unmapped uniform "
                            "block '" +
                            std::string(binding.name) + "'.")
                               .c_str());
            }
            entries.push_back(group_entry);
            continue;
        }
        // The generated name->slot rows; the cube pair and the
        // depth-sampled emissive are the resources outside the table.
        WGPUTextureView view = nullptr;
        WGPUSampler sampler = nullptr;
        bool matched = false;
        for (const upstream::StandardBindingResource& row : upstream::standard_binding_resources) {
            if (binding.name != row.texture_name && binding.name != row.sampler_name) {
                continue;
            }
            matched = true;
            if (row.reflection_cube) {
                view = mesh.reflection;
                sampler = state.default_sampler;
#if BBLITE_STANDARD_SKELETON
            } else if (row.source == upstream::MaterialTextureSource::bone_palette) {
                view = mesh.pinned_bone_view;
#endif
            } else if (row.source == upstream::MaterialTextureSource::standard_emissive &&
                       material != nullptr && material->has_emissive_render_texture) {
                view = emissive_render_view;
                sampler = state.nearest_sampler;
            } else if (row.source == upstream::MaterialTextureSource::base_color &&
                       material != nullptr && material->has_diffuse_render_texture) {
                // `material.diffuseTexture = <render target>`: a colour
                // attachment, which rtt.ts hands the pin's bilinear
                // sampler (`getBilinearSampler`: linear mag/min over
                // WebGPU's clamp default). This backend's clamp sampler
                // differs only in its mip filter, and buildRenderTarget
                // allocates one level, so nothing samples past mip 0.
                view = diffuse_render_view;
                sampler = state.clamp_sampler;
            } else if (const PinnedResource scene_owned =
                           state_resource_for(state, row.source, area_light_emission);
                       scene_owned.view != nullptr) {
                // A scene-owned row (the area LTC pairs and emission array),
                // resolved the way the PBR family's are.
                view = scene_owned.view;
                sampler = scene_owned.sampler;
            } else {
                // By source, not by name: the row names are the pin's own
                // std bindings (dT/oT/rT...), the slot table's names are
                // the PBR pinned bindings, and the row's declared source
                // is the join key -- the same resolution the SDL sibling's
                // mesh_slot_members makes.
                const upstream::MaterialTextureSlot* slot = material_slot_for_source(row.source);
                if (slot == nullptr || slot->slot == upstream::material_texture_no_slot) {
                    dawn_error(("standard variant resource '" + std::string(binding.name) +
                                "' has no material slot.")
                                   .c_str());
                }
                view = mesh.views[slot->slot];
                sampler = mesh.samplers[slot->slot];
            }
            break;
        }
        (void)unfilterable_emissive;
        if (!matched) {
#if BBLITE_STANDARD_PLUGIN_TEXTURES
            // A material plugin's own declaration. The name alone does not
            // resolve it -- two plugin lists may declare the same WGSL
            // name -- so the row is found by the material's own signature
            // index, and the texture is that material's, at the position
            // the pin's `bindPluginTextures` fills.
            const upstream::StandardPluginBinding* plugin_row =
                material ? upstream::standard_plugin_binding_for(binding.name,
                                                                 material->plugin_signature_index)
                         : nullptr;
            if (plugin_row && mesh.shared_plugin_textures) {
                if (plugin_row->ordinal >= mesh.shared_plugin_textures->textures.size()) {
                    dawn_error(("standard variant plugin resource '" + std::string(binding.name) +
                                "' has no bound texture.")
                                   .c_str());
                }
                const DawnSampledTexture& plugin_texture =
                    mesh.shared_plugin_textures->textures[plugin_row->ordinal];
                view = plugin_texture.view;
                sampler = plugin_texture.sampler;
                matched = true;
            }
#endif
            if (!matched) {
                dawn_error(("standard variant declares an unmapped resource '" +
                            std::string(binding.name) + "'.")
                               .c_str());
            }
        }
        if (binding.kind == upstream::PinnedBindingKind::sampler ||
            binding.kind == upstream::PinnedBindingKind::samplerComparison) {
            group_entry.sampler = sampler;
        } else {
            group_entry.textureView = view;
        }
        entries.push_back(group_entry);
    }
    WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    descriptor.layout = standard_draw_layout_for(state, variant, unfilterable_emissive);
    descriptor.entryCount = entries.size();
    descriptor.entries = entries.data();
    DawnBindGroup group{wgpuDeviceCreateBindGroup(state.device, &descriptor)};
    if (!group) {
        dawn_error("standard variant draw bind group creation failed.");
    }
    return group.release();
}

DawnDrawState& ensure_standard_draw_buffers(DawnState& state, DawnMesh& mesh,
                                            std::uint32_t material,
                                            [[maybe_unused]] std::size_t variant) {
    DawnDrawState& draw_state = mesh.standard_states.try_emplace(material, state).first->second;
    const auto uniform_buffer = [&](std::size_t size) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = static_cast<std::uint64_t>(size);
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        DawnBuffer buffer{wgpuDeviceCreateBuffer(state.device, &descriptor)};
        if (!buffer)
            dawn_error("standard draw buffer creation failed.");
        return buffer.release();
    };
    if (!draw_state.mesh_uniforms) {
        draw_state.mesh_uniforms = uniform_buffer(sizeof(upstream::MeshUniforms));
    }
    if (!draw_state.material_uniforms) {
        draw_state.material_uniforms = uniform_buffer(upstream::standard_material_ubo_bytes);
    }
    if (!draw_state.uv_uniforms) {
        draw_state.uv_uniforms = uniform_buffer(sizeof(upstream::StandardUvTransformUniforms));
    }
#if BBLITE_HAS_STANDARD_UV_TRANSFORM
    if (!draw_state.uv_transform_uniforms) {
        draw_state.uv_transform_uniforms = uniform_buffer(sizeof(upstream::StandardUvTxUniforms));
    }
#endif
#if BBLITE_MESH_OPACITY
    if (!draw_state.mesh_opacity_uniforms &&
        rows_declare(standard_variant_rows(variant), mesh_opacity_block_name)) {
        draw_state.mesh_opacity_uniforms = uniform_buffer(sizeof(upstream::MeshOpacityUniforms));
    }
#endif
#if BBLITE_MATERIAL_STANDARD_PARALLAX
    if (!draw_state.parallax_uniforms &&
        rows_declare(standard_variant_rows(variant), standard_parallax_block_name)) {
        draw_state.parallax_uniforms = uniform_buffer(sizeof(std::array<float, 16>));
    }
#endif
    return draw_state;
}

StandardRenderViews standard_render_views(DawnState& state, const Engine& engine,
                                          const MaterialRecord* material) {
    if (!material)
        return {};
    const auto view = [&](const RenderTextureRef& reference) {
        if (reference.source != RenderTextureSource::render_target) {
            dawn_error("a material render texture must name a render target "
                       "built by createRenderTargetTexture.");
        }
        return dawn_render_target_texture(state, engine, reference.target, reference.depth_only)
            .second;
    };
    return StandardRenderViews{
        material->has_emissive_render_texture ? view(material->emissive_render_texture) : nullptr,
        material->has_diffuse_render_texture ? view(material->diffuse_render_texture) : nullptr,
    };
}

void write_standard_draw_blocks(DawnState& state, const Scene& scene, const Engine& engine,
                                const upstream::RenderDrawCommand& draw, WGPUBuffer mesh_uniforms,
                                DawnDrawState& material_state,
                                const PinnedVelocityHistory* velocity_history) {
    const MaterialRecord* material = handle_find(engine.materials, draw.item.material);
    const upstream::MeshUniforms mesh_block =
        pinned_mesh_block(scene, engine, draw.item.mesh, velocity_history);
    DawnGpuDevice{state.queue}.write_buffer(mesh_uniforms, 0, &mesh_block, sizeof(mesh_block));
#if BBLITE_MESH_OPACITY
    write_mesh_opacity_block(state, engine, draw.item, material_state);
#endif
    std::uint32_t features = material ? upstream::standard_material_features(*material) : 0u;
    if (material && material->no_color) {
        features |= upstream::standard_no_color_output_flag;
    }
    const auto upload =
        std::tuple(state.material_upload_frame, material_ubo_version(engine, material),
                   static_cast<std::size_t>(features), draw.item.material.value);
    if (material_state.material_upload == upload)
        return;
    const upstream::StandardMaterialUniforms material_block =
        standard_material_block(material, features);
    DawnGpuDevice{state.queue}.write_buffer(material_state.material_uniforms, 0, &material_block,
                                            sizeof(material_block));
    const upstream::StandardUvTransformUniforms uv_block = standard_uv_block(material, features);
    DawnGpuDevice{state.queue}.write_buffer(material_state.uv_uniforms, 0, &uv_block,
                                            sizeof(uv_block));
#if BBLITE_HAS_STANDARD_UV_TRANSFORM
    const upstream::StandardUvTxUniforms uv_transform = standard_uv_transform_block(material);
    DawnGpuDevice{state.queue}.write_buffer(material_state.uv_transform_uniforms, 0, &uv_transform,
                                            sizeof(uv_transform));
#endif
    material_state.material_upload = upload;
}

void write_standard_geometry_task(DawnState& state, std::vector<DawnMesh>& meshes,
                                  const Scene& scene, const Engine& engine,
                                  const FrameTaskRecord& task, DawnGeometryTask& geometry,
                                  const upstream::RenderDrawLists& draw_lists) {
    for (const auto* list : {&draw_lists.opaque, &draw_lists.transparent}) {
        for (const upstream::RenderDrawCommand& draw : list->commands) {
            if (draw.item.material_kind != upstream::RenderMaterialKind::standard) {
                continue;
            }
            if (draw.item_index >= meshes.size())
                continue;
            const std::size_t variant = standard_variant_for_draw(
                scene, engine, draw, static_cast<std::size_t>(task.geometry.shader_index));
            if (variant == npos) {
                dawn_error(("Standard draw for mesh " + std::to_string(draw.item.mesh.value) +
                            ", material " + std::to_string(draw.item.material.value) +
                            " resolves no composed variant in a geometry task: " +
                            standard_variant_request(scene, engine, draw))
                               .c_str());
            }
            DawnMesh& mesh = meshes[draw.item_index];
#if BBLITE_STANDARD_SKELETON
            if (upstream::standard_variant_skeleton(upstream::standard_variants[variant])) {
                write_pinned_bone_texture(state, mesh, handle_at(engine.meshes, draw.item.mesh));
            }
#endif
            const MaterialRecord* material = handle_find(engine.materials, draw.item.material);
            DawnDrawState& colour_state =
                ensure_standard_draw_buffers(state, mesh, draw.item.material.value, variant);
            DawnDrawState& draw_state =
                mesh.standard_geometry_states.try_emplace(variant, state).first->second;
            // A geometry task's mesh block carries its own renderable's
            // velocity tail, and every queue write lands before the frame's
            // submission — so a geometry variant cannot share the colour
            // pass's mesh buffer, or another task's, without the last writer
            // poisoning the other pass. Each geometry draw state owns its
            // mesh block; the material and uv blocks are the same bytes in
            // every pass and stay shared.
            if (!draw_state.mesh_uniforms) {
                WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
                descriptor.size = sizeof(upstream::MeshUniforms);
                descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
                draw_state.mesh_uniforms = wgpuDeviceCreateBuffer(state.device, &descriptor);
                if (!draw_state.mesh_uniforms) {
                    dawn_error("standard geometry mesh buffer creation failed.");
                }
            }
            write_standard_draw_blocks(state, scene, engine, draw, draw_state.mesh_uniforms,
                                       colour_state, &geometry.velocity);
            const DawnGeometryVelocity* velocity = nullptr;
            // A new emission snapshot of the draw's scene, or a replaced
            // velocity resource, stales the held group.
            bool stale = refresh_area_light_group(state, draw_state, scene);
#if BBLITE_GEOMETRY_VELOCITY
            // The renderable's velocity resources, which this frame's update
            // (run before this writer) made.
            velocity = &mesh_velocity_resources(geometry.mesh_velocity, draw.item.mesh);
            if (draw_state.velocity_generation != velocity->generation) {
                draw_state.velocity_generation = velocity->generation;
                stale = true;
            }
#endif
            if (stale && draw_state.group) {
                wgpuBindGroupRelease(draw_state.group);
                draw_state.group = nullptr;
            }
            if (!draw_state.group) {
                draw_state.group = build_standard_draw_group(
                    state, mesh, material, variant, draw_state.mesh_uniforms,
                    colour_state.material_uniforms, colour_state.uv_uniforms,
                    colour_state.uv_transform_uniforms, colour_state.mesh_opacity_uniforms,
                    colour_state.parallax_uniforms, geometry.pinned_geometry_params,
                    // A geometry task writes the MRT attachments and
                    // samples neither slot, and its layout arm is the
                    // filterable one, so it binds neither view.
                    StandardRenderViews{}, area_light_emission_of(draw_state), velocity);
            }
        }
    }
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PBR_VARIANTS > 0
WGPUPipelineLayout pinned_pipeline_layout_for(DawnState& state, std::size_t variant) {
    return composed_pipeline_layout(
        state, {DawnLayoutFamily::pbr, variant}, pinned_draw_layout_for(state, variant),
        pal::pbr_variant_receives_shadows(variant)
            ? shadow_layout_for(state, DawnLayoutFamily::pbr_shadow, variant)
            : nullptr);
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS
bool append_variant_attribute(std::string_view name, std::uint32_t location,
                              VariantVertexAttributes& inputs) {
    const PinnedVertexInput input = pinned_vertex_input(name);
    if (!input.mapped)
        return false;
    WGPUVertexAttribute attribute = WGPU_VERTEX_ATTRIBUTE_INIT;
    attribute.shaderLocation = location;
    attribute.offset = input.offset;
    switch (input.lane) {
    case VertexInputLane::float2:
        attribute.format = WGPUVertexFormat_Float32x2;
        break;
    case VertexInputLane::float3:
        attribute.format = WGPUVertexFormat_Float32x3;
        break;
    case VertexInputLane::float4:
        attribute.format = WGPUVertexFormat_Float32x4;
        break;
    case VertexInputLane::uint4:
        attribute.format = WGPUVertexFormat_Uint32x4;
        break;
    }
    inputs.of(input.stream).push_back(attribute);
    return true;
}

std::uint32_t
fill_variant_vertex_layouts(VariantVertexAttributes& inputs,
                            std::array<WGPUVertexBufferLayout, vertex_streams.size()>& layouts) {
    std::uint32_t used = 1;
    for (std::size_t index = 0; index < vertex_streams.size(); ++index) {
        const VertexInputStream stream = vertex_streams[index];
        const std::vector<WGPUVertexAttribute>& attributes = inputs.of(stream);
        layouts[index].stepMode = vertex_stream_is_instanced(stream) ? WGPUVertexStepMode_Instance
                                                                     : WGPUVertexStepMode_Vertex;
        layouts[index].arrayStride = vertex_stream_stride(stream);
        layouts[index].attributeCount = attributes.size();
        layouts[index].attributes = attributes.data();
        if (!attributes.empty()) {
            used = std::max(used, vertex_stream_slot(stream) + 1u);
        }
    }
    return used;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER)
void apply_pass_depth_state(WGPUDepthStencilState& depth_stencil, bool shadow_pass,
                            std::optional<DawnTaskTarget> target) {
    depth_stencil.format = target ? target->depth
                                  : (shadow_pass ? WGPUTextureFormat_Depth32Float
                                                 : WGPUTextureFormat_Depth24PlusStencil8);
    depth_stencil.depthCompare = dawn_depth_compare(pal::pass_depth_compare(shadow_pass));
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) &&                                                \
    (BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 || BBLITE_NODE_GEOMETRY_VARIANTS > 0)
void apply_geometry_color_targets(WGPUFragmentState& fragment, WGPUDepthStencilState& depth_stencil,
                                  std::vector<WGPUColorTargetState>& targets,
                                  const DawnState& state, const FrameTaskRecord& task,
                                  std::size_t entry_color_target_count, const char* family,
                                  const WGPUBlendState* blend) {
    const WGPUTextureFormat color_format =
        (task.geometry.target.value != invalid_handle &&
         task.geometry.target.value < state.render_targets.size() &&
         state.render_targets[task.geometry.target.value].color_format !=
             WGPUTextureFormat_Undefined)
            ? state.render_targets[task.geometry.target.value].color_format
            : state.frame_color_format;
    const std::vector<WGPUTextureFormat> formats = geometry_color_target_formats<WGPUTextureFormat>(
        task, entry_color_target_count, family,
        [](TextureFormatClass format_class) { return texture_format(format_class); }, color_format);
    const std::size_t attachment_count = task.geometry.attachments.size();
    targets.reserve(formats.size());
    for (std::size_t i = 0; i < formats.size(); ++i) {
        WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
        target.format = formats[i];
        if (blend) {
            if (i < attachment_count) {
                target.writeMask = WGPUColorWriteMask_None;
            } else {
                target.blend = blend;
            }
        }
        targets.push_back(target);
    }
    fragment.targetCount = targets.size();
    fragment.targets = targets.data();
    depth_stencil.depthWriteEnabled = blend ? WGPUOptionalBool_False : WGPUOptionalBool_True;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PINNED_MATERIALS
/** What a draw asks of its variant's pipeline, whichever family composed the variant. */
struct VariantPipelineState {
    upstream::RenderPipelineKind kind;
    std::uint32_t samples = 1;
    bool has_depth = false;
    /** A caster pass renders standard-Z into the generator's own `depth32float` map. */
    bool shadow_pass = false;
    /** The ESM generator whose map the pass writes: its recorded row is the colour format. */
    std::uint32_t esm_shadow_index = invalid_handle;
    /** The task an MRT variant draws in. The variant is composed for that task alone, so a
     *  pipeline keyed by the variant may hold the task's targets. */
    const FrameTaskRecord* geometry_task = nullptr;
    std::optional<DawnTaskTarget> target = std::nullopt;
    bool alpha_to_coverage = false;
    /** The layout declares the variant's emissive texture unfilterable. */
    bool unfilterable_emissive = false;
};

/** What a family composed for one variant. */
struct VariantStages {
    WGPUPipelineLayout layout = nullptr;
    WGPUShaderModule vertex = nullptr;
    WGPUShaderModule fragment = nullptr;
    const char* vertex_entry = "main";
    const char* fragment_entry = "main";
    VariantVertexAttributes inputs;
    /** Of an MRT variant: how many targets its fragment writes. */
    std::size_t color_target_count = 0;
    /** The view writes depth only. */
    bool no_color_output = false;
    /** The view is compiled at the pin's alpha mode 0, whatever its kind blends. */
    bool opaque_view = false;
};

/** A variant's own inputs, by the pin's names, where this backend's vertex carries them. */
template <class Row>
VariantVertexAttributes variant_attributes(std::span<const Row> rows, const char* family) {
    VariantVertexAttributes inputs;
    inputs.vertex.reserve(rows.size());
    for (const Row& row : rows) {
        if (!append_variant_attribute(row.name, row.location, inputs)) {
            dawn_error((std::string(family) + " variant declares an unmapped vertex input '" +
                        std::string(row.name) + "'.")
                           .c_str());
        }
    }
    return inputs;
}

/** A family's two modules of one variant, loaded once each. */
void load_variant_modules(DawnState& state, std::vector<WGPUShaderModule>& vertex_modules,
                          std::vector<WGPUShaderModule>& fragment_modules, std::size_t variant,
                          std::size_t variant_count, const std::string& vertex,
                          const std::string& fragment) {
    if (vertex_modules.size() < variant_count) {
        vertex_modules.resize(variant_count, nullptr);
        fragment_modules.resize(variant_count, nullptr);
    }
    if (vertex_modules[variant])
        return;
    vertex_modules[variant] = load_wgsl_module(state, vertex.c_str());
    fragment_modules[variant] = load_wgsl_module(state, fragment.c_str());
}

/** Nothing to record about a pipeline just built. */
struct NoPipelineReceipt {
    void operator()(WGPURenderPipeline, const WGPURenderPipelineDescriptor&) const {}
};

/**
 * The pipeline every material family draws a composed variant through. `stages` describes the
 * variant, only when no pipeline is cached for it; `built` receives a pipeline before it joins
 * the cache.
 */
template <class Cache, class Stages, class Built = NoPipelineReceipt>
WGPURenderPipeline variant_pipeline(DawnState& state, Cache& cache, std::size_t variant,
                                    std::size_t variant_count, const VariantPipelineState& draw,
                                    const char* family, Stages&& stages, Built&& built = {}) {
    const auto color_format = draw.target ? draw.target->color : state.frame_color_format;
    const auto depth_format = draw.target
                                  ? draw.target->depth
                                  : (draw.shadow_pass ? WGPUTextureFormat_Depth32Float
                                                      : WGPUTextureFormat_Depth24PlusStencil8);
    const DawnVariantPipelineKey key{
        pal::variant_pipeline_key(
            pal::esm_keyed_variant(variant, variant_count, draw.esm_shadow_index), draw.kind,
            {draw.shadow_pass, draw.has_depth, draw.alpha_to_coverage, draw.unfilterable_emissive}),
        color_format, draw.has_depth ? depth_format : WGPUTextureFormat_Undefined};
    auto& pipelines = cache[draw.samples];
    if (const auto existing = pipelines.find(key); existing != pipelines.end())
        return existing->second;
    VariantStages composed = stages();
    // The kind carries the fixed-function state, decoded once for both
    // backends: a mirrored node's clockwise winding is part of it.
    const PipelineKindTraits traits = pipeline_traits(draw.kind);
    const bool transparent = traits.transparent && !composed.opaque_view;
    std::array<WGPUVertexBufferLayout, vertex_streams.size()> vertex_layouts{};
    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.layout = composed.layout;
    descriptor.vertex.module = composed.vertex;
    descriptor.vertex.entryPoint = string_view(composed.vertex_entry);
    descriptor.vertex.bufferCount = fill_variant_vertex_layouts(composed.inputs, vertex_layouts);
    descriptor.vertex.buffers = vertex_layouts.data();
    descriptor.primitive.topology = traits.topology;
    descriptor.primitive.stripIndexFormat = traits.strip_index_format;
    descriptor.primitive.frontFace = traits.front;
    descriptor.primitive.cullMode = traits.cull;
    WGPUDepthStencilState depth_stencil = WGPU_DEPTH_STENCIL_STATE_INIT;
    apply_pass_depth_state(depth_stencil, draw.shadow_pass, draw.target);
    // A depth-only view writes depth whatever the material's own alpha would have said.
    depth_stencil.depthWriteEnabled =
        !composed.no_color_output && transparent ? WGPUOptionalBool_False : WGPUOptionalBool_True;
    descriptor.depthStencil = draw.has_depth ? &depth_stencil : nullptr;
    descriptor.multisample.count = draw.samples;
    descriptor.multisample.mask = ~0u;
    // The pin's pipeline owners enable coverage for a flagged material on a
    // multisampled target (`sig._sampleCount > 1 && resolver(material)`).
    descriptor.multisample.alphaToCoverageEnabled =
        alpha_to_coverage_enabled(draw.alpha_to_coverage, draw.samples);
    WGPUColorTargetState color_target = WGPU_COLOR_TARGET_STATE_INIT;
    color_target.format = color_format;
#if BBLITE_SHADOWS_ESM
    if (draw.esm_shadow_index != invalid_handle) {
        color_target.format = esm_texture_format(
            upstream::esm_shadow_resources[draw.esm_shadow_index].textures[0].format);
    }
#endif
    WGPUBlendState blend{};
    if (transparent) {
        blend = blend_state_from(transparent_blend);
        color_target.blend = &blend;
    }
    WGPUFragmentState fragment = WGPU_FRAGMENT_STATE_INIT;
    fragment.module = composed.fragment;
    fragment.entryPoint = string_view(composed.fragment_entry);
    fragment.targetCount = composed.no_color_output ? 0 : 1;
    fragment.targets = composed.no_color_output ? nullptr : &color_target;
#if BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0 || BBLITE_NODE_GEOMETRY_VARIANTS > 0
    std::vector<WGPUColorTargetState> geometry_targets;
    if (draw.geometry_task) {
        apply_geometry_color_targets(fragment, depth_stencil, geometry_targets, state,
                                     *draw.geometry_task, composed.color_target_count, family,
                                     transparent ? &blend : nullptr);
    }
#endif
    descriptor.fragment = &fragment;
    DawnRenderPipeline pipeline{wgpuDeviceCreateRenderPipeline(state.device, &descriptor)};
    if (!pipeline)
        dawn_error((std::string(family) + " variant pipeline creation failed.").c_str());
    built(pipeline.get(), descriptor);
    const auto [entry, inserted] = pipelines.emplace(key, pipeline.get());
    if (inserted)
        static_cast<void>(pipeline.release());
    return entry->second;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_PBR_VARIANTS > 0
WGPURenderPipeline
pinned_variant_pipeline(DawnState& state, std::size_t variant, upstream::RenderPipelineKind kind,
                        std::uint32_t samples, bool has_depth,
                        // The geometry-output task an MRT variant draws in. A geometry variant
                        // is composed for exactly one task, so the variant-keyed cache stays
                        // valid with the task's targets baked into its pipeline.
                        const FrameTaskRecord* geometry_task,
                        // The pin's one exception to this port's depth convention: a shadow
                        // caster pass renders standard-Z into the generator's own
                        // `depth32float` map. The Standard sibling takes the same flag -- a
                        // caster is drawn through whichever family its own material belongs
                        // to, so a depth state either family answered alone would be right
                        // only for the casters that family happens to own.
                        bool shadow_pass,
                        // Which ESM generator's map this pass writes, when it writes one. The
                        // colour format is that generator's own recorded row, so two generators
                        // whose factories returned different formats build different pipelines.
                        std::uint32_t esm_shadow_index, std::optional<DawnTaskTarget> target,
                        bool alpha_to_coverage) {
    return variant_pipeline(
        state, state.pinned_variant_pipelines, variant, upstream::pbr_variants.size(),
        {.kind = kind,
         .samples = samples,
         .has_depth = has_depth,
         .shadow_pass = shadow_pass,
         .esm_shadow_index = esm_shadow_index,
         .geometry_task = geometry_task,
         .target = target,
         .alpha_to_coverage = alpha_to_coverage},
        "pinned", [&] {
            const auto& entry = upstream::pbr_variants[variant];
            // The deployed module name: generation prefixes the variant stages so
            // they cannot collide with the scene's own modules.
            const auto stem = [](std::string_view file) {
                return "variant-" + std::string(file.substr(0, file.find(".wgsl")));
            };
            load_variant_modules(state, state.pinned_vertex_modules, state.pinned_fragment_modules,
                                 variant, upstream::pbr_variants.size(), stem(entry.vertex_shader),
                                 stem(entry.fragment_shader));
            return VariantStages{
                .layout = pinned_pipeline_layout_for(state, variant),
                .vertex = state.pinned_vertex_modules[variant],
                .fragment = state.pinned_fragment_modules[variant],
                .inputs =
                    variant_attributes(std::span(upstream::pbr_variant_attributes)
                                           .subspan(entry.first_attribute, entry.attribute_count),
                                       "pinned"),
                .color_target_count = entry.color_target_count,
                .no_color_output = entry.no_color_output,
            };
        });
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_STANDARD_VARIANTS > 0
WGPURenderPipeline standard_variant_pipeline(
    DawnState& state, std::size_t variant, upstream::RenderPipelineKind kind, std::uint32_t samples,
    bool has_depth, bool unfilterable_emissive, const FrameTaskRecord* geometry_task,
    // The pin's one exception to this port's depth convention: a shadow
    // caster pass renders standard-Z into the generator's own
    // `depth32float` map.
    bool shadow_pass,
    // Which ESM generator's map this pass writes, when it writes one. The
    // colour format is that generator's own recorded row, so two generators
    // whose factories returned different formats build different pipelines.
    std::uint32_t esm_shadow_index, std::optional<DawnTaskTarget> target, bool alpha_to_coverage) {
    return variant_pipeline(
        state, state.standard_variant_pipelines, variant, upstream::standard_variants.size(),
        {.kind = kind,
         .samples = samples,
         .has_depth = has_depth,
         .shadow_pass = shadow_pass,
         .esm_shadow_index = esm_shadow_index,
         .geometry_task = geometry_task,
         .target = target,
         .alpha_to_coverage = alpha_to_coverage,
         .unfilterable_emissive = unfilterable_emissive},
        "standard", [&] {
            const auto& entry = upstream::standard_variants[variant];
            // The deployed module name: generation prefixes the variant stages so
            // they cannot collide with the scene's own modules.
            const auto stem = [](std::string_view file) {
                return "variant-std-" + std::string(file.substr(0, file.find(".wgsl")));
            };
            load_variant_modules(state, state.standard_vertex_modules,
                                 state.standard_fragment_modules, variant,
                                 upstream::standard_variants.size(), stem(entry.vertex_shader),
                                 stem(entry.fragment_shader));
            return VariantStages{
                .layout = standard_pipeline_layout_for(state, variant, unfilterable_emissive),
                .vertex = state.standard_vertex_modules[variant],
                .fragment = state.standard_fragment_modules[variant],
                .inputs =
                    variant_attributes(std::span(upstream::standard_variant_attributes)
                                           .subspan(entry.first_attribute, entry.attribute_count),
                                       "standard"),
                .color_target_count = entry.color_target_count,
                .no_color_output = entry.no_color_output,
            };
        });
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_NODE_VARIANTS > 0
std::vector<WGPUBindGroupLayoutEntry>
node_draw_layout_entries(std::size_t slot, [[maybe_unused]] pal::NodeCasterKind caster_kind,
                         [[maybe_unused]] std::size_t geometry_variant) {
    // The compiled view this slot draws: the graph's own row for a colour
    // or caster slot, the geometry emit's row for a geometry one.
    const upstream::NodeVariantEntry& view = pal::node_slot_view(slot);
    [[maybe_unused]] const bool geometry_view = geometry_variant != pal::no_node_geometry_variant;
    std::vector<WGPUBindGroupLayoutEntry> entries;
    entries.push_back(uniform_layout_entry(0, WGPUShaderStage_Vertex | WGPUShaderStage_Fragment));
    if (upstream::has_node_ubo(view)) {
        entries.push_back(uniform_layout_entry(static_cast<std::uint32_t>(view.ubo_binding),
                                               WGPUShaderStage_Vertex | WGPUShaderStage_Fragment));
    }
    // The graph's own `TextureBlock`/`ImageSourceBlock` pairs, at the
    // bindings the pin's pipeline builder allocated and with the visibility
    // its own BGL entry carries -- a UV chain can put the sample in either
    // stage, so the pin declares both and so does this.
    for (std::size_t index = 0; index < view.texture_count; ++index) {
        const upstream::NodeVariantTexture& binding =
            upstream::node_variant_textures[view.first_texture + index];
        WGPUBindGroupLayoutEntry texture = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
        texture.binding = binding.texture;
        texture.visibility = WGPUShaderStage_Vertex | WGPUShaderStage_Fragment;
        texture.texture.sampleType = WGPUTextureSampleType_Float;
        texture.texture.viewDimension = WGPUTextureViewDimension_2D;
        entries.push_back(texture);
        WGPUBindGroupLayoutEntry sampler = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
        sampler.binding = binding.sampler;
        sampler.visibility = WGPUShaderStage_Vertex | WGPUShaderStage_Fragment;
        sampler.sampler.type = WGPUSamplerBindingType_Filtering;
        entries.push_back(sampler);
    }
    // Everything past the graph's own bindings is per view, and the row
    // this slot names is that view's: `ensureGeometryResources` refuses a
    // graph whose geometry emit reaches morph targets, the environment or a
    // shadow light, so a geometry view's row declares all three absent and
    // the three arms below fall out on their own.
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    if (geometry_view) {
        // The task's gpUniforms, at the binding `_buildGeomUbo` took --
        // present only for a view whose emit raised `_needsGpUbo`.
        const upstream::NodeGeometryVariantEntry& geometry =
            upstream::node_geometry_variants[geometry_variant];
        if (geometry.geometry_params_binding != upstream::node_no_ubo) {
            WGPUBindGroupLayoutEntry params =
                uniform_layout_entry(static_cast<std::uint32_t>(geometry.geometry_params_binding),
                                     WGPUShaderStage_Fragment);
            params.buffer.minBindingSize = sizeof(PinnedGeometryParams);
            entries.push_back(params);
        }
    }
#endif
    if (view.morph.present) {
        entries.push_back(storage_layout_entry(view.morph.deltas_binding, WGPUShaderStage_Vertex));
        entries.push_back(storage_layout_entry(view.morph.weights_binding, WGPUShaderStage_Vertex));
    }
    if (view.env.present) {
        // The pin's own four, in the order `emitEnv` allocates them: the
        // specular cube and its sampler, then the BRDF LUT and its own.
        const auto texture = [&](std::uint32_t binding, WGPUTextureViewDimension dimension) {
            WGPUBindGroupLayoutEntry item = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
            item.binding = binding;
            item.visibility = WGPUShaderStage_Fragment;
            item.texture.sampleType = WGPUTextureSampleType_Float;
            item.texture.viewDimension = dimension;
            entries.push_back(item);
        };
        const auto sampler = [&](std::uint32_t binding) {
            WGPUBindGroupLayoutEntry item = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
            item.binding = binding;
            item.visibility = WGPUShaderStage_Fragment;
            item.sampler.type = WGPUSamplerBindingType_Filtering;
            entries.push_back(item);
        };
        texture(view.env.ibl_texture, WGPUTextureViewDimension_Cube);
        sampler(view.env.ibl_sampler);
        texture(view.env.brdf_lut, WGPUTextureViewDimension_2D);
        sampler(view.env.brdf_sampler);
    }
#if BBLITE_NODE_SHADOWS
    if (caster_kind != pal::NodeCasterKind::none) {
#if BBLITE_SHADOWS_ESM
        if (caster_kind == pal::NodeCasterKind::esm) {
            // The ESM caster adds one row; the PCF no-colour compile adds
            // none and keeps only the graph's shared bindings above.
            WGPUBindGroupLayoutEntry params =
                uniform_layout_entry(view.esm_caster.params_binding, WGPUShaderStage_Fragment);
            params.buffer.minBindingSize = upstream::shadow_params_block_bytes;
            entries.push_back(params);
        }
#endif
    } else {
        // The receiver's rows, continuing the graph's own binding run
        // rather than opening a group of their own -- but each is the same
        // reflected row the composed families' are, so the same builder
        // answers what type it carries and which stages read it.
        for (const upstream::PinnedShadowBinding& row : pal::node_shadow_rows(view)) {
            entries.push_back(shadow_layout_entry(row));
        }
    }
#endif
    return entries;
}

WGPUBindGroupLayout node_draw_layout_for(DawnState& state, std::size_t variant,
                                         pal::NodeCasterKind caster_kind,
                                         std::size_t geometry_variant) {
    const std::size_t slot = pal::node_draw_slot(variant, caster_kind, geometry_variant);
    return state.layouts.group(
        state.device, {DawnLayoutFamily::node, slot},
        [&] { return node_draw_layout_entries(slot, caster_kind, geometry_variant); }, "node-mesh");
}

WGPUPipelineLayout node_pipeline_layout_for(DawnState& state, std::size_t variant,
                                            pal::NodeCasterKind caster_kind,
                                            std::size_t geometry_variant) {
    const std::size_t slot = pal::node_draw_slot(variant, caster_kind, geometry_variant);
    return state.layouts.pipeline(state.device, {DawnLayoutFamily::node, slot}, [&] {
        return std::vector{pinned_frame_layout_for(state),
                           node_draw_layout_for(state, variant, caster_kind, geometry_variant)};
    });
}

WGPURenderPipeline
node_variant_pipeline(DawnState& state, std::size_t variant, upstream::RenderPipelineKind kind,
                      std::uint32_t samples, bool has_depth,
                      // The shadow target's own depth state, taken by every family: a node
                      // material casts through its own ESM view exactly as the Standard
                      // family does.
                      bool shadow_pass,
                      // Which of the graph's compiled views this draws, and -- when it is
                      // an ESM caster -- which generator's map it writes, whose recorded row
                      // is the colour format.
                      pal::NodeCasterKind caster_kind, std::uint32_t esm_shadow_index,
                      // The geometry-output task an MRT view draws in, with the composed view
                      // it resolved. A geometry module is composed for exactly ONE task, so
                      // the slot-keyed cache stays valid with that task's targets baked in.
                      const FrameTaskRecord* geometry_task, std::size_t geometry_variant,
                      std::optional<DawnTaskTarget> target) {
    const bool geometry_view = geometry_variant != pal::no_node_geometry_variant;
    const std::size_t slot = pal::node_draw_slot(variant, caster_kind, geometry_variant);
    // The compiled view this slot draws: the graph's own row for a colour
    // or caster slot, the geometry emit's row for a geometry one.
    const auto stages = [&] {
        const upstream::NodeVariantEntry& view = pal::node_slot_view(slot);
        // Both entry points live in one composed module, deployed once
        // under the fragment stem -- the vertex stem is an `alsoStages`
        // declaration carrying only compiled artifacts -- so the vertex
        // handle loads the fragment stem's file too. Two handles stay:
        // the teardown's `release_variant_family` releases one per table.
        const std::string module_file(pal::node_variant_stems(slot).fragment);
        load_variant_modules(state, state.node_vertex_modules, state.node_fragment_modules, slot,
                             pal::node_variant_slots(), module_file, module_file);
        VariantStages composed{
            .layout = node_pipeline_layout_for(state, variant, caster_kind, geometry_variant),
            .vertex = state.node_vertex_modules[slot],
            .fragment = state.node_fragment_modules[slot],
            .vertex_entry = "vs_main",
            .fragment_entry = "fs_main",
            .inputs = variant_attributes(std::span(upstream::node_variant_attributes)
                                             .subspan(view.first_attribute, view.attribute_count),
                                         "node"),
            .no_color_output = caster_kind == pal::NodeCasterKind::pcf,
            // Shadow views force the pin's alpha mode 0, and
            // `ensureGeometryCompile` passes it.
            .opaque_view = shadow_pass || caster_kind != pal::NodeCasterKind::none || geometry_view,
        };
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        if (geometry_view)
            composed.color_target_count =
                upstream::node_geometry_variants[geometry_variant].color_target_count;
#endif
        return composed;
    };
    const auto built = [&]([[maybe_unused]] WGPURenderPipeline result,
                           [[maybe_unused]] const WGPURenderPipelineDescriptor& descriptor) {
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        if (state.node_capture.capture.enabled()) {
            const upstream::NodeVariantEntry& view = pal::node_slot_view(slot);
            NodeGpuPipelineCapture receipt;
            receipt.id = state.node_capture.allocate(result, "node-pipeline");
            receipt.variant = static_cast<std::uint32_t>(variant);
            receipt.geometry_variant = geometry_view ? static_cast<int>(geometry_variant) : -1;
            receipt.color_target_count =
                static_cast<std::uint32_t>(descriptor.fragment->targetCount);
            receipt.samples = descriptor.multisample.count;
            receipt.topology = descriptor.primitive.topology == WGPUPrimitiveTopology_TriangleList
                                   ? "triangle-list"
                                   : "unknown";
            receipt.cull_mode = descriptor.primitive.cullMode == WGPUCullMode_None   ? "none"
                                : descriptor.primitive.cullMode == WGPUCullMode_Back ? "back"
                                                                                     : "front";
            receipt.front_face = descriptor.primitive.frontFace == WGPUFrontFace_CCW ? "ccw" : "cw";
            for (std::uint32_t buffer = 0; buffer < descriptor.vertex.bufferCount; ++buffer) {
                const auto& layout = descriptor.vertex.buffers[buffer];
                for (std::size_t i = 0; i < layout.attributeCount; ++i) {
                    const auto& attribute = layout.attributes[i];
                    const auto begin =
                        upstream::node_variant_attributes.begin() + view.first_attribute;
                    const auto end = begin + view.attribute_count;
                    const auto source = std::find_if(begin, end, [&](const auto& entry) {
                        return entry.location == attribute.shaderLocation;
                    });
                    if (source == end)
                        throw std::runtime_error(
                            "Node pipeline attribute has no source declaration.");
                    const char* format =
                        attribute.format == WGPUVertexFormat_Float32x2   ? "float32x2"
                        : attribute.format == WGPUVertexFormat_Float32x3 ? "float32x3"
                        : attribute.format == WGPUVertexFormat_Float32x4 ? "float32x4"
                                                                         : "unknown";
                    receipt.attributes.push_back({std::string(source->name), format,
                                                  attribute.shaderLocation, buffer,
                                                  static_cast<std::size_t>(attribute.offset),
                                                  static_cast<std::size_t>(layout.arrayStride)});
                }
            }
            state.node_capture.capture.pipeline(std::move(receipt));
        }
#endif
    };
    return variant_pipeline(state, state.node_variant_pipelines, slot, pal::node_variant_slots(),
                            {.kind = kind,
                             .samples = samples,
                             .has_depth = has_depth,
                             .shadow_pass = shadow_pass,
                             .esm_shadow_index = esm_shadow_index,
                             .geometry_task = geometry_view ? geometry_task : nullptr,
                             .target = target},
                            "node", stages, built);
}

void fill_node_draw_buffers(DawnState& state, DawnDrawState& draw_state,
                            const upstream::NodeVariantEntry& view,
                            const MaterialRecord* material) {
    const auto uniform_buffer = [&](std::uint64_t size) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = size;
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        DawnBuffer buffer{wgpuDeviceCreateBuffer(state.device, &descriptor)};
        if (!buffer)
            dawn_error("node uniform buffer creation failed.");
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        state.node_capture.allocate(buffer, "node-uniform",
                                    static_cast<std::size_t>(descriptor.size));
#endif
        return buffer.release();
    };
    if (!draw_state.mesh_uniforms) {
        draw_state.mesh_uniforms = uniform_buffer(sizeof(upstream::NodeMeshUniforms));
    }
    const auto uniforms =
        material && material->node_inputs ? material->node_inputs->uniforms : nullptr;
    if (upstream::has_node_ubo(view) &&
        (!draw_state.material_uniforms || draw_state.node_uniform_upload.pending(uniforms))) {
        if (!draw_state.material_uniforms)
            draw_state.material_uniforms =
                uniform_buffer(static_cast<std::uint64_t>(view.ubo_bytes));
        const auto values = pal::node_uniform_values(view, material);
        DawnGpuDevice{state.queue}.write_buffer(draw_state.material_uniforms, 0, values.data(),
                                                values.size_bytes());
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        state.node_capture.write(draw_state.material_uniforms, values.data(), values.size_bytes());
#endif
        draw_state.node_uniform_upload.uploaded(uniforms);
    }
}

DawnDrawState& ensure_node_draw_buffers(DawnState& state, DawnMesh& mesh, std::uint32_t material,
                                        const upstream::NodeVariantEntry& entry,
                                        const MaterialRecord& record) {
    DawnDrawState& draw_state = mesh.node_states.try_emplace(material, state).first->second;
    fill_node_draw_buffers(state, draw_state, entry, &record);
    return draw_state;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_NODE_VARIANTS > 0 &&                    \
    BBLITE_NODE_GEOMETRY_VARIANTS > 0
DawnDrawState& ensure_node_geometry_draw_buffers(DawnState& state, DawnMesh& mesh,
                                                 std::size_t geometry_variant) {
    DawnDrawState& draw_state =
        mesh.node_geometry_states.try_emplace(geometry_variant, state).first->second;
    fill_node_draw_buffers(state, draw_state,
                           upstream::node_variants[upstream::node_geometry_entry(geometry_variant)],
                           nullptr);
    return draw_state;
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_NODE_VARIANTS > 0
WGPUBindGroup build_node_draw_group(
    DawnState& state, [[maybe_unused]] const Scene& scene, [[maybe_unused]] const Engine& engine,
    DawnMesh& mesh, const DawnDrawState& draw_state, std::size_t variant,
    // Which of the graph's two compiled views, and the material that says
    // so -- an ESM caster view carries both the bit and its generator.
    pal::NodeCasterKind caster_kind, [[maybe_unused]] const MaterialRecord* material,
    // The composed geometry view this draw is, when it is one; the task's
    // gpUniforms comes with it because only the encode knows which task.
    std::size_t geometry_variant, [[maybe_unused]] WGPUBuffer geometry_params) {
    [[maybe_unused]] const bool geometry_view = geometry_variant != pal::no_node_geometry_variant;
    const std::size_t slot = pal::node_draw_slot(variant, caster_kind, geometry_variant);
    // The compiled view this slot draws: the graph's own row for a colour
    // or caster slot, the geometry emit's row for a geometry one.
    const upstream::NodeVariantEntry& view = pal::node_slot_view(slot);
    std::vector<WGPUBindGroupEntry> entries;
    WGPUBindGroupEntry mesh_entry = WGPU_BIND_GROUP_ENTRY_INIT;
    mesh_entry.binding = 0;
    mesh_entry.buffer = draw_state.mesh_uniforms;
    mesh_entry.size = sizeof(upstream::NodeMeshUniforms);
    entries.push_back(mesh_entry);
    if (upstream::has_node_ubo(view)) {
        WGPUBindGroupEntry node_entry = WGPU_BIND_GROUP_ENTRY_INIT;
        node_entry.binding = static_cast<std::uint32_t>(view.ubo_binding);
        node_entry.buffer = draw_state.material_uniforms;
        node_entry.size = static_cast<std::uint64_t>(view.ubo_bytes);
        entries.push_back(node_entry);
    }
    // The images the scene supplied, uploaded with the mesh: the variant
    // table's order is the pin's allocation order, and the material's slots
    // were filled in that same order by `create_node_material`.
    const auto& shader_textures = mesh_shader_textures(mesh);
    for (std::size_t index = 0; index < view.texture_count; ++index) {
        const upstream::NodeVariantTexture& binding =
            upstream::node_variant_textures[view.first_texture + index];
        if (index >= shader_textures.size()) {
            dawn_error("a node graph declares more textures than its material "
                       "carries.");
        }
        const DawnSampledTexture& supplied = shader_textures[index];
        WGPUBindGroupEntry texture = WGPU_BIND_GROUP_ENTRY_INIT;
        texture.binding = binding.texture;
        texture.textureView = supplied.view;
        entries.push_back(texture);
        WGPUBindGroupEntry sampler = WGPU_BIND_GROUP_ENTRY_INIT;
        sampler.binding = binding.sampler;
        sampler.sampler = supplied.sampler;
        entries.push_back(sampler);
    }
    if (view.morph.present) {
#if BBLITE_GPU_MORPH_STORAGE
        WGPUBindGroupEntry deltas = WGPU_BIND_GROUP_ENTRY_INIT;
        deltas.binding = view.morph.deltas_binding;
        deltas.buffer = mesh.morph_deltas;
        deltas.size = WGPU_WHOLE_SIZE;
        entries.push_back(deltas);
        WGPUBindGroupEntry weights = WGPU_BIND_GROUP_ENTRY_INIT;
        weights.binding = view.morph.weights_binding;
        weights.buffer = mesh.morph_weights;
        weights.size = WGPU_WHOLE_SIZE;
        entries.push_back(weights);
#else
        dawn_error("a node graph declares morph storage in a build without "
                   "mesh morph buffers.");
#endif
    }
    if (view.env.present) {
        // `pushEnvBindGroupEntries` binds the scene's own EnvironmentTextures,
        // which is what the material families already sample here.
        if (!state.environment_cube_view || !state.brdf_view) {
            dawn_error("a node graph reaches the environment in a scene that "
                       "loaded none.");
        }
        // Which of our resources each role names is the slot table's
        // answer, the same one `pinned_resource_for` gives the other
        // families -- the graph's names join it by source.
        const auto pair = [&](std::uint32_t texture_binding, std::uint32_t sampler_binding,
                              upstream::MaterialTextureSource source) {
            const PinnedResource resource = state_resource_for(state, source, nullptr);
            WGPUBindGroupEntry texture = WGPU_BIND_GROUP_ENTRY_INIT;
            texture.binding = texture_binding;
            texture.textureView = resource.view;
            entries.push_back(texture);
            WGPUBindGroupEntry item = WGPU_BIND_GROUP_ENTRY_INIT;
            item.binding = sampler_binding;
            item.sampler = resource.sampler;
            entries.push_back(item);
        };
        pair(view.env.ibl_texture, view.env.ibl_sampler,
             upstream::MaterialTextureSource::environment_cube);
        pair(view.env.brdf_lut, view.env.brdf_sampler, upstream::MaterialTextureSource::brdf_lut);
    }
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    // The task's gpUniforms, the one binding no colour view declares. The
    // arms above fall out on their own: a geometry view's row states its
    // morph, environment, caster and receiver arms absent, because the pin
    // refuses a geometry emit reaching any of them.
    if (geometry_view) {
        const upstream::NodeGeometryVariantEntry& geometry =
            upstream::node_geometry_variants[geometry_variant];
        if (geometry.geometry_params_binding != upstream::node_no_ubo) {
            if (!geometry_params) {
                dawn_error("a node geometry view declares NmeGeomParams but its "
                           "task built no gpUniforms buffer.");
            }
            WGPUBindGroupEntry params = WGPU_BIND_GROUP_ENTRY_INIT;
            params.binding = static_cast<std::uint32_t>(geometry.geometry_params_binding);
            params.buffer = geometry_params;
            params.size = sizeof(PinnedGeometryParams);
            entries.push_back(params);
        }
    }
#endif
#if BBLITE_NODE_SHADOWS
    if (caster_kind != pal::NodeCasterKind::none) {
#if BBLITE_SHADOWS_ESM
        if (caster_kind == pal::NodeCasterKind::esm) {
            // PCF's NODE_NO_COLOR_OUTPUT module adds no caster-only row.
            WGPUBindGroupEntry params = WGPU_BIND_GROUP_ENTRY_INIT;
            params.binding = view.esm_caster.params_binding;
            params.buffer = esm_caster_params_buffer(state, material);
            if (!params.buffer) {
                dawn_error("a node caster draw reached the encode before its "
                           "generator's shadow params.");
            }
            params.size = upstream::shadow_params_block_bytes;
            entries.push_back(params);
        }
#endif
    } else if (view.shadow_binding_count > 0) {
        // The receiver's rows, in the GRAPH's own group 1 -- whether a
        // given mesh receives is the `meshU.receivesShadow` lane, not a
        // selection, so every draw of this graph binds them.
        ensure_shadow_samplers(state);
        std::vector<ShadowGeneratorHandle> generators;
        shadow_generators_in_light_order(scene, engine, generators);
        for (const upstream::PinnedShadowBinding& row : pal::node_shadow_rows(view)) {
            entries.push_back(shadow_group_entry(state, engine, generators, row));
        }
    }
#endif
    WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    descriptor.layout = node_draw_layout_for(state, variant, caster_kind, geometry_variant);
    descriptor.entryCount = entries.size();
    descriptor.entries = entries.data();
    DawnBindGroup group{wgpuDeviceCreateBindGroup(state.device, &descriptor)};
    if (!group)
        dawn_error("node variant bind group creation failed.");
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    if (state.node_capture.capture.enabled()) {
        state.node_capture.allocate(group, "node-bind-group");
        auto& captured = state.node_capture.groups[group];
        captured.clear();
        for (const auto& binding : entries) {
            NodeGpuBindingCapture receipt;
            receipt.binding = binding.binding;
            if (binding.buffer) {
                receipt.role = binding.binding == 0 ? "meshU" : "buffer";
                receipt.resource = state.node_capture.identity(binding.buffer, "bound-buffer");
            } else if (binding.sampler) {
                receipt.role = "sampler";
                receipt.resource = state.node_capture.identity(binding.sampler, "bound-sampler");
            } else if (binding.textureView) {
                receipt.role = "texture";
                receipt.view =
                    state.node_capture.identity(binding.textureView, "bound-texture-view");
                for (const auto& supplied : shader_textures) {
                    if (supplied.view == binding.textureView) {
                        receipt.resource =
                            state.node_capture.identity(supplied.texture, "bound-texture");
                        break;
                    }
                }
            }
            captured.push_back(std::move(receipt));
        }
    }
#endif
    return group.release();
}

void encode_node_variant_draw([[maybe_unused]] DawnState& state,
                              [[maybe_unused]] const upstream::RenderDrawCommand& draw,
                              WGPURenderPassEncoder pass, WGPURenderPipeline pipeline,
                              WGPURenderPipeline& bound_pipeline, WGPUBindGroup frame_group,
                              WGPUBindGroup draw_group, WGPUBuffer vertex_buffer,
                              InstanceStreams instances, WGPUBuffer index_buffer,
                              std::uint32_t index_count) {
    encode_variant_draw(pass, pipeline, bound_pipeline, frame_group, draw_group, vertex_buffer,
                        instances, index_buffer, index_count);
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    if (state.node_capture.capture.enabled()) {
        NodeGpuDrawCapture receipt;
        receipt.pipeline = state.node_capture.identity(pipeline, "node-pipeline");
        receipt.group = state.node_capture.identity(draw_group, "node-bind-group");
        receipt.mesh = draw.item.mesh.value;
        receipt.material = draw.item.material.value;
        receipt.vertices = state.node_capture.identity(vertex_buffer, "node-vertices");
        receipt.indices = state.node_capture.identity(index_buffer, "node-indices");
        receipt.index_count = index_count;
        receipt.instance_count = instances.count;
        receipt.bindings = state.node_capture.groups.at(draw_group);
        for (const auto& binding : receipt.bindings) {
            if (binding.role == "meshU")
                receipt.mesh_uniform = binding.resource;
        }
        state.node_capture.capture.draw(std::move(receipt));
    }
#endif
}

const upstream::NodeMeshUniforms& node_mesh_block_for(NodeMeshBlockCache& cache, const Scene& scene,
                                                      const Engine& engine, MeshHandle mesh) {
    if (cache.scene != &scene) {
        cache.scene = &scene;
        std::fill(cache.composed.begin(), cache.composed.end(), std::uint8_t{0});
    }
    const std::size_t slot = mesh.value;
    if (cache.composed.size() <= slot) {
        cache.blocks.resize(slot + 1u);
        cache.composed.resize(slot + 1u, 0u);
    }
    if (!cache.composed[slot]) {
        cache.blocks[slot] = node_mesh_block(scene, engine, mesh);
        cache.composed[slot] = 1u;
    }
    return cache.blocks[slot];
}

void write_node_mesh_block(DawnState& state, const upstream::NodeMeshUniforms& block,
                           const DawnDrawState& draw_state) {
    DawnGpuDevice{state.queue}.write_buffer(draw_state.mesh_uniforms, 0, &block, sizeof(block));
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    state.node_capture.write(draw_state.mesh_uniforms, &block, sizeof(block));
#endif
}
#endif

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER) && BBLITE_NODE_VARIANTS > 0 &&                    \
    BBLITE_NODE_GEOMETRY_VARIANTS > 0
void write_node_geometry_task(DawnState& state, std::vector<DawnMesh>& meshes,
                              NodeMeshBlockCache& mesh_blocks, const Scene& scene,
                              const Engine& engine, const FrameTaskRecord& task,
                              DawnGeometryTask& geometry,
                              const upstream::RenderDrawLists& draw_lists) {
    for (const auto* list : {&draw_lists.opaque, &draw_lists.transparent}) {
        for (const upstream::RenderDrawCommand& draw : list->commands) {
            if (draw.item.material_kind != upstream::RenderMaterialKind::node) {
                continue;
            }
            if (draw.item_index >= meshes.size())
                continue;
            const std::size_t geometry_variant = pal::require_node_geometry_variant(
                draw.item.shader_variant, static_cast<std::size_t>(task.geometry.shader_index));
            DawnMesh& mesh = meshes[draw.item_index];
            DawnDrawState& draw_state =
                ensure_node_geometry_draw_buffers(state, mesh, geometry_variant);
            write_node_mesh_block(
                state, node_mesh_block_for(mesh_blocks, scene, engine, draw.item.mesh), draw_state);
            if (!draw_state.group) {
                draw_state.group = build_node_draw_group(
                    state, scene, engine, mesh, draw_state, draw.item.shader_variant,
                    pal::NodeCasterKind::none, nullptr, geometry_variant,
                    geometry.pinned_geometry_params);
            }
        }
    }
}
#endif

} // namespace dawn_scene
} // namespace bbl::pal
