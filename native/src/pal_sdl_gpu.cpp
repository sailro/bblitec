#include <bblite/features/geometry_velocity.hpp>
#include <bblite/features/compute_textures.hpp>
#include <bblite/features/mesh_opacity.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/features/depth_resolve_task.hpp>
#include <bblite/features/thin_instances.hpp>
#include <bblite/features/thin_instance_gpu_culling.hpp>
#include <bblite/features/has_depth_pyramid.hpp>
#include <bblite/features/has_prefilter_cube.hpp>
#include <bblite/features/has_ssr.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>
#include <bblite/features/light_cookies.hpp>
// The SDL_GPU scene renderer's driver: the pass helpers, the state's
// release and the frame run. The feature families it draws through are
// their own files (pal_sdl_gpu_scene_<family>.cpp), compiled as separate
// translation units selected by backend-sources.cmake.
#include <bblite/upstream/pinned_surface.hpp>
#include "pal_gpu_samples.hpp"
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_gpu_shadows.hpp"
#include "pal_gpu_scene_blocks.hpp"
#include "pal_gpu_picking.hpp"
#include "pal_gpu_targets.hpp"
#include "pal_gpu_textures.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_gpu_shader_passes.hpp"
#include "pal_gpu_scene_loop.hpp"
#include <bblite/features/compute_frame_graph.hpp>
#include <bblite/features/frame_post_submit.hpp>
#include <bblite/features/screenshot_capture.hpp>
#include <bblite/features/shadows_csm.hpp>
#include <bblite/features/device_recovery.hpp>
#include <bblite/features/has_billboards.hpp>
#include <bblite/features/has_clustered_lights.hpp>
#include <bblite/features/has_detailed_picking.hpp>
#include <bblite/features/has_effect_task.hpp>
#include <bblite/features/has_geometry_output.hpp>
#include <bblite/features/has_material_plugin_textures.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_picking.hpp>
#include <bblite/features/has_post_process.hpp>
#include <bblite/features/has_screen_space.hpp>
#include <bblite/features/has_ssao.hpp>
#include <bblite/features/external_renderables.hpp>
#include <bblite/features/has_splats.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_text.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/mesh_attribute_update.hpp>
#include <bblite/features/mesh_geometry_update.hpp>
#include <bblite/features/offscreen_surfaces.hpp>
#include <bblite/features/texture_pixel_writes.hpp>
#include <bblite/features/workers.hpp>

#include "pal_sdl_gpu_scene.hpp"
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
#include "pal_sdl_gpu_thin_cull.hpp"
#endif
#include "pal_sdl_gpu_presentation.hpp"
#if BBLITE_SCREENSHOT_CAPTURE
#include "pal_sdl_gpu_screenshot.hpp"
#endif
#if BBLITE_EXTERNAL_RENDERABLES
#include "pal_sdl_gpu_webgpu.hpp"
#endif
#include "pal_transparent_order.hpp"
#if BBLITE_COMPUTE_FRAME_GRAPH
#include <bblite/pal_compute_frame_graph.hpp>
#endif
#if BBLITE_FRAME_POST_SUBMIT
#include <bblite/pal_frame_post_submit.hpp>
#endif

namespace bbl::pal {
inline namespace sdl_scene {

#if BBLITE_HAS_PBR_RENDERER
#if BBLITE_THIN_INSTANCES
void bind_sdl_thin_buffers(GpuMesh& row, const GpuHandle& args) {
    if (row.instance_owner.get() != row.thin_pool->gpu_buffer.get() || !row.instance_owner ||
        row.instances != static_cast<const SdlStorageBuffer*>(row.instance_owner.get())->buffer) {
        const auto matrix = std::dynamic_pointer_cast<SdlStorageBuffer>(row.thin_pool->gpu_buffer);
        if (!matrix || !matrix->buffer)
            throw std::runtime_error("Thin-instance matrix buffer is unavailable on this device.");
        row.instances = matrix->buffer;
        row.instance_owner = matrix;
    }
#if BBLITE_GPU_INSTANCE_COLORS
    if (row.instance_color_owner.get() != row.thin_pool->color_gpu_buffer.get() ||
        (row.instance_color_owner &&
         row.instance_colors !=
             static_cast<const SdlStorageBuffer*>(row.instance_color_owner.get())->buffer)) {
        const auto colors =
            std::dynamic_pointer_cast<SdlStorageBuffer>(row.thin_pool->color_gpu_buffer);
        row.instance_colors = colors ? colors->buffer : nullptr;
        row.instance_color_owner = colors;
    }
#endif
    if (!args) {
        row.indirect_args = nullptr;
        row.indirect_owner.reset();
    } else if (row.indirect_owner.get() != args.get() || !row.indirect_owner ||
               row.indirect_args !=
                   static_cast<const SdlStorageBuffer*>(row.indirect_owner.get())->buffer) {
        const auto indirect = std::dynamic_pointer_cast<SdlStorageBuffer>(args);
        if (!indirect || !indirect->buffer)
            throw std::runtime_error("Thin-instance indirect buffer is unavailable on this device.");
        row.indirect_args = indirect->buffer;
        row.indirect_owner = indirect;
    }
}
#else
void bind_sdl_thin_buffers(GpuMesh&, const GpuHandle&) {}
#endif

void bind_cached_shader_stage_storage(GpuState& state, SDL_GPURenderPass* pass,
                                      const Engine& engine, MaterialHandle material_handle,
                                      const MaterialRecord& material, std::uint32_t shader_variant,
                                      bool fragment, bool no_discard,
                                      const PinnedStageSlots& stage_slots,
                                      const ShaderStageTextureSlots& declared_slots,
                                      const char* what, bool staged = false) {
    if (stage_slots.storage.empty())
        return;
    if (material_handle.value >= state.shader_storage_cache.size()) {
        state.shader_storage_cache.resize(
            std::max<std::size_t>(material_handle.value + 1u, engine.materials.size()));
    }
    auto& slot = state.shader_storage_cache[material_handle.value];
    const std::uint64_t resource_version =
        shader_slot_version(engine, material, &MaterialRecord::shader_resource_version);
    const auto [entry, hit] =
        slot.find_or_victim([&](const GpuState::CachedShaderStorageEntry& candidate) {
            return candidate.storage_serial == state.storage_cache_serial &&
                   candidate.resource_version == resource_version &&
                   candidate.generation == material_handle.generation &&
                   candidate.variant == shader_variant && candidate.fragment == fragment &&
                   candidate.no_discard == no_discard && candidate.staged == staged;
        });
    if (!hit) {
        entry->variant = invalid_handle;
        resolve_stage_storage(
            stage_slots, what, entry->buffers, [&](const std::string&, std::size_t packed) {
                return shader_storage_buffer_at(state, engine, material,
                                                declared_slots.storage_buffers[packed]);
            });
        entry->storage_serial = state.storage_cache_serial;
        entry->resource_version = resource_version;
        entry->generation = material_handle.generation;
        entry->variant = shader_variant;
        entry->fragment = fragment;
        entry->no_discard = no_discard;
        entry->staged = staged;
    }
    state.pass_uniforms.bind_storage(pass, fragment, entry->buffers);
}

struct ResolvedShaderStageBlock {
    const float* data = nullptr;
    std::size_t float_count = 0;
    bool immutable_hit = false;
};

[[nodiscard]] ResolvedShaderStageBlock
resolve_shader_stage_block(GpuState& state, const Engine& engine, MaterialHandle material_handle,
                           const MaterialRecord& material, std::uint32_t shader_variant,
                           const upstream::ShaderVariantStageBlock& block,
                           const ShaderPassMatrices* shader_pass_matrices, bool fragment_stage) {
    if (!block.present)
        return {};
    if (!material.shader_uniforms) {
        if (shader_pass_matrices != nullptr) {
            shader_stage_block_floats(block, *shader_pass_matrices, material,
                                      state.unversioned_shader_block_scratch);
        } else {
            shader_stage_block_gather_custom(block, material,
                                             state.unversioned_shader_block_scratch);
        }
        return {state.unversioned_shader_block_scratch.data(),
                state.unversioned_shader_block_scratch.size(), false};
    }
    if (material_handle.value >= state.shader_stage_block_cache.size()) {
        state.shader_stage_block_cache.resize(
            std::max<std::size_t>(material_handle.value + 1u, engine.materials.size()));
    }
    auto& slot = state.shader_stage_block_cache[material_handle.value];
    const double version = shader_uniform_version(*material.shader_uniforms);
    const auto [entry, hit] =
        slot.find_or_victim([&](const GpuState::CachedShaderStageBlock& candidate) {
            return candidate.generation == material_handle.generation &&
                   candidate.variant == shader_variant && candidate.fragment == fragment_stage &&
                   candidate.uniform_version == version;
        });
    if (!hit) {
        entry->variant = invalid_handle;
        shader_stage_block_gather_custom(block, material, entry->floats);
        entry->generation = material_handle.generation;
        entry->variant = shader_variant;
        entry->fragment = fragment_stage;
        entry->uniform_version = version;
    }
    if (block.system_uniforms.empty()) {
        return {entry->floats.data(), entry->floats.size(), hit};
    }
    if (shader_pass_matrices != nullptr) {
        shader_stage_block_write_system(block, *shader_pass_matrices, entry->floats);
    }
    return {entry->floats.data(), entry->floats.size(), false};
}

void push_cached_shader_stage_block(GpuState& state, SDL_GPUCommandBuffer* command,
                                    const Engine& engine, MaterialHandle material_handle,
                                    const MaterialRecord& material, std::uint32_t shader_variant,
                                    const upstream::ShaderVariantStageBlock& block,
                                    const ShaderPassMatrices& shader_pass_matrices,
                                    bool fragment_stage, bool no_discard = false,
                                    const ResolvedShaderStageBlock* pre_resolved = nullptr,
                                    const StagedShaderVertex* staged = nullptr) {
    if (!block.present)
        return;
    const PinnedStageSlots& stage_slots =
        fragment_stage
            ? (no_discard ? state.shader_fragment_no_discard_slots[shader_variant]
                          : state.shader_fragment_slots[shader_variant])
            : (staged ? *staged->slots : state.shader_vertex_slots[shader_variant]);
    if (stage_slots.uniforms.empty())
        return;
    const ResolvedShaderStageBlock resolved =
        pre_resolved ? *pre_resolved
                     : resolve_shader_stage_block(state, engine, material_handle, material,
                                                  shader_variant, block, &shader_pass_matrices,
                                                  fragment_stage);
    const auto bytes = static_cast<Uint32>(resolved.float_count * sizeof(float));
    if (resolved.immutable_hit)
        state.pass_uniforms.push_immutable(command, fragment_stage, 0, resolved.data, bytes);
    else
        state.pass_uniforms.push(command, fragment_stage, 0, resolved.data, bytes);
}

void bind_shader_material_resources(GpuState& state, SDL_GPURenderPass* pass, const Scene& scene,
                                    const Engine& engine, MaterialHandle material_handle,
                                    const MaterialRecord& material, std::uint32_t shader_variant,
                                    const GpuMesh& mesh, bool use_no_discard = false,
                                    const StagedShaderVertex* staged = nullptr) {
    const bool effective_no_discard =
        use_no_discard && upstream::shader_variant_info(shader_variant).has_no_discard_variant;
    const std::uint32_t resource_variant_key =
        shader_variant | (effective_no_discard ? 0x80000000u : 0u) | (staged ? 0x40000000u : 0u);
    const void* textures_key = mesh.shared_shader_textures
                                   ? static_cast<const void*>(mesh.shared_shader_textures)
                                   : static_cast<const void*>(&mesh.shader_textures);
    if (state.pass_uniforms.matches_shader_resources(material_handle, resource_variant_key,
                                                     textures_key))
        return;
    bind_cached_shader_stage_storage(
        state, pass, engine, material_handle, material, shader_variant, false, false,
        staged ? *staged->slots : state.shader_vertex_slots[shader_variant],
        staged ? *staged->textures : state.shader_vertex_texture_slots[shader_variant],
        "shader material vertex stage", staged != nullptr);
    const PinnedStageSlots& frag_slots =
        effective_no_discard ? state.shader_fragment_no_discard_slots[shader_variant]
                             : state.shader_fragment_slots[shader_variant];
    const ShaderStageTextureSlots& frag_tex_slots =
        effective_no_discard ? state.shader_fragment_no_discard_texture_slots[shader_variant]
                             : state.shader_fragment_texture_slots[shader_variant];
    bind_cached_shader_stage_storage(state, pass, engine, material_handle, material, shader_variant,
                                     true, effective_no_discard, frag_slots, frag_tex_slots,
                                     "shader material fragment stage");
    bind_shader_material_textures(state, pass, scene, engine, material_handle, shader_variant, mesh,
                                  effective_no_discard, staged);
    state.pass_uniforms.mark_shader_resources(material_handle, resource_variant_key, textures_key);
}

/**
 * Whether a shader draw binds its `.nodiscard.frag` variant, counted once per draw in
 * `state.no_discard_draws`. A `resolved` entry the opaque sort already evaluated carries that
 * counted answer. The out-parameters are filled only when a uniform guard reads a float the
 * material's custom values do not supply, which takes the packed fragment block.
 */
[[nodiscard]] bool evaluate_shader_no_discard(
    GpuState& state, const Scene& scene, const Engine& engine,
    const upstream::RenderItem& draw_item, const MaterialRecord* material,
    const ShaderPassMatrices& pass_matrices, const GpuState::SortedDrawEntry* resolved,
    std::optional<ShaderDrawMatrices>& draw_matrices_out,
    std::optional<ShaderPassMatrices>& pass_matrices_out,
    std::optional<ResolvedShaderStageBlock>& frag_block_out) {
    if (resolved && resolved->use_no_discard)
        return *resolved->use_no_discard;
    if (draw_item.material_kind != upstream::RenderMaterialKind::shader || !material)
        return false;
    const upstream::ShaderVariantInfo& shader_info =
        upstream::shader_variant_info(draw_item.shader_variant);
    if (!shader_info.has_no_discard_variant)
        return false;
    const auto mat_bind_detail = state.frame0_enc_details.scope(Frame0EncodeDetail::mat_bind);
    NoDiscardDrawCounters& counters = state.no_discard_draws;
    const std::size_t guard_count = (std::min)(
        static_cast<std::size_t>(shader_info.no_discard_guard_count),
        shader_info.no_discard_guards.size());
    if (guard_count == 0u) {
        ++counters.no_discard;
        return true;
    }
    bool needs_frag_uniforms = false;
    for (std::size_t i = 0; i < guard_count; ++i) {
        if (static_cast<upstream::NoDiscardGuardSource>(shader_info.no_discard_guards[i].source) ==
            upstream::NoDiscardGuardSource::uniform) {
            needs_frag_uniforms = true;
            break;
        }
    }
    if (needs_frag_uniforms && !shader_info.fragment.present) {
        ++counters.discarding;
        return false;
    }
    const std::vector<float>* custom_values = nullptr;
    const auto read_uniform = [&](std::uint16_t byte_offset, float& out) {
        if (!frag_block_out) {
            if (!custom_values)
                custom_values = &synced_shader_uniform_values(*material);
            if (read_shader_guard_uniform_float(shader_info.fragment, *custom_values, byte_offset,
                                                out))
                return true;
            if (!shader_info.fragment.system_uniforms.empty()) {
                draw_matrices_out.emplace(scene, engine, handle_at(engine.meshes, draw_item.mesh),
                                          pass_matrices);
                pass_matrices_out = shader_packet_published_matrices(
                    draw_item.shader_packet, draw_matrices_out->apply(pass_matrices));
            }
            frag_block_out = resolve_shader_stage_block(
                state, engine, draw_item.material, *material, draw_item.shader_variant,
                shader_info.fragment, pass_matrices_out ? &*pass_matrices_out : nullptr, true);
        }
        if (static_cast<std::size_t>(byte_offset) + sizeof(float) >
            frag_block_out->float_count * sizeof(float))
            return false;
        std::memcpy(&out, reinterpret_cast<const std::uint8_t*>(frag_block_out->data) + byte_offset,
                    sizeof(float));
        return true;
    };
    const bool use_no_discard =
        can_use_no_discard_variant(state.storage_float_ranges, engine, *material, shader_info,
                                   read_uniform, counters.unreadable_guards);
    ++(use_no_discard ? counters.no_discard : counters.discarding);
    return use_no_discard;
}

[[nodiscard]] bool sdl_command_draws_now(const upstream::RenderDrawCommand& draw,
                                         const Engine& engine,
                                         const std::vector<GpuMesh>& meshes) {
    if (!upstream::render_item_draws_now(draw.item, engine))
        return false;
    if (draw.item_index >= meshes.size())
        return false;
    const GpuMesh& mesh = meshes[draw.item_index];
    if (!mesh.indirect_args && (mesh.index_count == 0u || mesh.instance_count() == 0u))
        return false;
    return true;
}

void encode_shader_material_draw(GpuState& state, SDL_GPUCommandBuffer* command,
                                 SDL_GPURenderPass* pass, const Scene& scene, const Engine& engine,
                                 const upstream::RenderItem& draw_item,
                                 const MaterialRecord* material, const GpuMesh& mesh,
                                 const ShaderPassMatrices& pass_matrices,
                                 bool& scene_matrix_bound, bool use_no_discard = false,
                                 const ShaderPassMatrices* precomputed_pass = nullptr,
                                 const ResolvedShaderStageBlock* precomputed_frag_block = nullptr,
                                 const StagedShaderVertex* staged = nullptr) {
    if (!material) {
        pal::refuse_invalid_frame_handle("Shader draw has an invalid material.");
    }
    const auto mat_bind_detail = state.frame0_enc_details.scope(Frame0EncodeDetail::mat_bind);
    std::optional<ShaderDrawMatrices> local_matrices;
    ShaderPassMatrices resolved_pass{};
    if (precomputed_pass) {
        resolved_pass = *precomputed_pass;
    } else {
        local_matrices.emplace(scene, engine, handle_at(engine.meshes, draw_item.mesh),
                               pass_matrices);
        resolved_pass = shader_packet_published_matrices(draw_item.shader_packet,
                                                         local_matrices->apply(pass_matrices));
    }
    const upstream::ShaderVariantInfo& shader_info =
        upstream::shader_variant_info(draw_item.shader_variant);
    const bool effective_no_discard = use_no_discard && shader_info.has_no_discard_variant;
    // Push fragment before vertex so any precomputed fragment block (including unversioned
    // scratch) is consumed before the vertex stage touches stage-block caches/scratch.
    push_cached_shader_stage_block(state, command, engine, draw_item.material, *material,
                                   draw_item.shader_variant, shader_info.fragment, resolved_pass,
                                   true, effective_no_discard, precomputed_frag_block);
    push_cached_shader_stage_block(state, command, engine, draw_item.material, *material,
                                   draw_item.shader_variant, shader_info.vertex, resolved_pass,
                                   false, false, nullptr, staged);
    bind_shader_material_resources(state, pass, scene, engine, draw_item.material, *material,
                                   draw_item.shader_variant, mesh, effective_no_discard, staged);
    if (shader_info.vertex.present) {
        // A pure scene-matrix vertex block leaves the shared binding valid;
        // custom vertex floats invalidate it for the next draw.
        scene_matrix_bound = block_is_shared_scene_matrix(shader_info.vertex);
    }
}

SDL_GPUPrimitiveType gpu_primitive_type(MeshTopology topology) {
    switch (topology) {
    case MeshTopology::points:
        return SDL_GPU_PRIMITIVETYPE_POINTLIST;
    case MeshTopology::lines:
        return SDL_GPU_PRIMITIVETYPE_LINELIST;
    case MeshTopology::line_strip:
        return SDL_GPU_PRIMITIVETYPE_LINESTRIP;
    case MeshTopology::triangles:
        return SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    }
    return SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
}

void set_task_camera_viewport(SDL_GPURenderPass* pass, const CameraRecord* camera,
                              std::uint32_t target_width, std::uint32_t target_height) {
    set_pass_viewport(pass,
                      upstream::pass_camera_viewport(camera, static_cast<double>(target_width),
                                                     static_cast<double>(target_height)));
}

void release(GpuState& state) {
    state.depth_copy_pipeline.reset();
#if BBLITE_HAS_TEXT
    state.text.reset();
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
    release_sprite_ui_sdl_gpu_resources(state.device, state.ui);
    state.ui_readable_surface.release(state.device);
#endif
    release_frame_graph_textures(state);
#if BBLITE_RENDER_TASK_TRANSMISSION
    release_task_transmissions(state);
#endif
#if BBLITE_DEPTH_RESOLVE_TASK
    state.depth_resolve_pipelines.clear();
#endif
#if BBLITE_HAS_POST_PROCESS
    state.post_process_programs.clear();
#endif
#if BBLITE_HAS_EFFECT_TASK
    state.effect_pipeline_cache.clear();
#endif
#if BBLITE_HAS_SCREEN_SPACE
    // The screen-space programs key only the generated stage table's
    // formats, so they outlive every frame-graph rebuild and go with the
    // device.
    state.screen_space_programs.clear();
#endif
#if BBLITE_HAS_SSAO
    state.ssao.reset();
#endif
#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
    state.ssr.reset();
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
    state.volumetric_fog.reset();
#endif
#if BBLITE_LIGHT_COOKIES
    state.light_cookies.reset();
#endif
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
    state.thin_cull.reset();
#endif
    for (GpuState::StorageBuffer& storage : state.storage_buffers) {
        if (storage.buffer && !storage.borrowed_owner) {
            SDL_ReleaseGPUBuffer(state.device, storage.buffer);
        }
    }
    state.storage_buffers.clear();
    state.storage_float_ranges.clear();
#if BBLITE_HAS_BILLBOARDS
    for (BillboardPass& billboard : state.billboard_passes) {
        release_billboard_pass(state.device, billboard);
    }
    state.billboard_passes.clear();
    state.billboard_pipeline_cache.clear();
#endif
#if BBLITE_HAS_PICKING
    release_pick_targets(state.device, state.pick_targets);
    if (state.pick_mesh_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.pick_mesh_pipeline);
        state.pick_mesh_pipeline = nullptr;
    }
#if BBLITE_GPU_INSTANCING
    if (state.pick_thin_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.pick_thin_pipeline);
        state.pick_thin_pipeline = nullptr;
    }
#endif
#if BBLITE_HAS_DETAILED_PICKING
    if (state.pick_detailed_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.pick_detailed_pipeline);
        state.pick_detailed_pipeline = nullptr;
    }
#if BBLITE_GPU_INSTANCING
    if (state.pick_thin_detailed_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.pick_thin_detailed_pipeline);
        state.pick_thin_detailed_pipeline = nullptr;
    }
#endif
#endif
#if BBLITE_DEFORM_PICKING
    for (auto& modes : state.pick_deform_programs) {
        for (auto& program : modes) {
            if (program.pipeline)
                SDL_ReleaseGPUGraphicsPipeline(state.device, program.pipeline);
            program.pipeline = nullptr;
        }
    }
#endif
#if BBLITE_VAT_PICKING
    for (auto& modes : state.pick_vat_programs) {
        for (auto& program : modes) {
            if (program.pipeline)
                SDL_ReleaseGPUGraphicsPipeline(state.device, program.pipeline);
            program.pipeline = nullptr;
        }
    }
#endif
#if BBLITE_PICK_DISCARD
    for (auto& programs : state.pick_discard_programs) {
        for (auto& program : programs) {
            if (program.pipeline)
                SDL_ReleaseGPUGraphicsPipeline(state.device, program.pipeline);
            program.pipeline = nullptr;
        }
    }
#endif
#if BBLITE_HAS_SPLATS
    if (state.pick_cloud_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.pick_cloud_pipeline);
        state.pick_cloud_pipeline = nullptr;
    }
#endif
#endif
#if BBLITE_HAS_SPLATS
    for (SplatPass& splat : state.splat_passes) {
        release_splat_pass(state.device, splat);
    }
    state.splat_passes.clear();
#endif
#if BBLITE_HAS_CLUSTERED_LIGHTS
    release_clustered_lights(state.device, state.clustered);
#endif
    for (GpuMesh& mesh : state.meshes) {
        release_gpu_mesh(state, mesh);
    }
    for (std::vector<GpuMesh>& layer : state.overlay_meshes) {
        for (GpuMesh& mesh : layer) {
            release_gpu_mesh(state, mesh);
        }
    }
    state.overlay_meshes.clear();
    release_all_shared(state.shared_shader_geometries, [&](SharedShaderGeometry& geometry) {
        geometry.vertex_buffer.reset();
        geometry.index_buffer.reset();
    });
    // After the meshes, which keep their buffers here as they go.
    state.kept_buffers.clear(state.device);
    release_all_shared(state.shared_shader_material_textures,
                       [](SharedShaderMaterialTextures& textures) { textures.clear(); });
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
    release_all_shared(state.shared_plugin_material_textures,
                       [](SharedPluginMaterialTextures& textures) { textures.clear(); });
#endif
    release_all_shared(state.shared_composed_material_textures,
                       [](SharedComposedMaterialTextures& textures) { textures.clear(); });
#if BBLITE_GPU_INSTANCING
    if (state.identity_instance_buffer) {
        SDL_ReleaseGPUBuffer(state.device, state.identity_instance_buffer);
        state.identity_instance_buffer = nullptr;
    }
#endif
#if BBLITE_GPU_MORPH_STORAGE
    if (state.empty_morph_deltas) {
        SDL_ReleaseGPUBuffer(state.device, state.empty_morph_deltas);
    }
    if (state.empty_morph_weights) {
        SDL_ReleaseGPUBuffer(state.device, state.empty_morph_weights);
    }
#endif
#if BBLITE_PINNED_BACKGROUNDS
    for (GpuBackgroundArm& arm : state.background_arms) {
        if (arm.pipeline)
            SDL_ReleaseGPUGraphicsPipeline(state.device, arm.pipeline);
        for (SDL_GPUBuffer* buffer : arm.vertex_buffers)
            SDL_ReleaseGPUBuffer(state.device, buffer);
        if (arm.indices)
            SDL_ReleaseGPUBuffer(state.device, arm.indices);
        if (arm.texture && arm.owns_texture)
            SDL_ReleaseGPUTexture(state.device, arm.texture);
    }
    state.background_arms.clear();
#endif
    if (state.environment && !state.environment_gpu)
        SDL_ReleaseGPUTexture(state.device, state.environment);
    if (state.brdf_lut)
        SDL_ReleaseGPUTexture(state.device, state.brdf_lut);
#if BBLITE_RECT_AREA_LIGHTS
    for (SDL_GPUTexture*& table : state.area_light_ltc) {
        if (table)
            SDL_ReleaseGPUTexture(state.device, table);
        table = nullptr;
    }
#endif
#if BBLITE_RECT_AREA_EMISSION
    release_area_light_emission(state);
#endif
    if (state.reflection_fallback) {
        SDL_ReleaseGPUTexture(state.device, state.reflection_fallback);
    }
    for (SDL_GPUTexture* texture : state.reflection_cubes) {
        SDL_ReleaseGPUTexture(state.device, texture);
    }
    release_sized_texture(state, state.color, state.color_width, state.color_height);
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
    release_sized_texture(state, state.processed_color, state.processed_color_width,
                          state.processed_color_height);
#endif
#if BBLITE_RENDERER_TRANSMISSION
    release_sized_texture(state, state.transmission_color, state.transmission_width,
                          state.transmission_height);
#endif
    release_sized_texture(state, state.msaa_color, state.msaa_color_width, state.msaa_color_height);
    release_sized_texture(state, state.depth, state.depth_width, state.depth_height);
    if (state.background_sampler)
        SDL_ReleaseGPUSampler(state.device, state.background_sampler);
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDER_TASK_TRANSMISSION
    if (state.transmission_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.transmission_sampler);
    }
#endif
    for (const auto& [_, sampler] : state.render_texture_samplers)
        SDL_ReleaseGPUSampler(state.device, sampler);
    state.render_texture_samplers.clear();
    if (state.ground_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.ground_sampler);
    }
#if BBLITE_HAS_POST_PROCESS
    if (state.post_process_bilinear_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.post_process_bilinear_sampler);
        state.post_process_bilinear_sampler = nullptr;
    }
    if (state.post_process_nearest_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.post_process_nearest_sampler);
        state.post_process_nearest_sampler = nullptr;
    }
#endif
    if (state.depth_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.depth_sampler);
    }
#if BBLITE_SHADOW_RECEIVERS
    for (const GpuState::ShadowGenerator& generator : state.shadow_generators) {
        if (generator.info) {
            SDL_ReleaseGPUBuffer(state.device, generator.info);
        }
    }
    state.shadow_generators.clear();
#if BBLITE_SHADOWS_ESM
    // `source` stays: it is the caster target's own colour map, borrowed.
    for (GpuState::EsmBlur& blur : state.esm_blurs)
        blur.clear(state.device);
    state.esm_blurs.clear();
#endif
    if (state.shadow_comparison_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.shadow_comparison_sampler);
        state.shadow_comparison_sampler = nullptr;
    }
    if (state.shadow_filtering_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.shadow_filtering_sampler);
        state.shadow_filtering_sampler = nullptr;
    }
#endif
#if BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_SKELETON
    if (state.pinned_bone_sampler) {
        SDL_ReleaseGPUSampler(state.device, state.pinned_bone_sampler);
    }
    if (state.pinned_float_transfer.transfer) {
        SDL_ReleaseGPUTransferBuffer(state.device, state.pinned_float_transfer.transfer);
        state.pinned_float_transfer = {};
    }
#endif
    if (state.sampler)
        SDL_ReleaseGPUSampler(state.device, state.sampler);
    for (const auto* pipelines : {&state.id_pipelines, &state.cluster_pipelines}) {
        for (SDL_GPUGraphicsPipeline* pipeline : *pipelines) {
            if (pipeline)
                SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    if (state.blit_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.blit_pipeline);
    }
    if (state.blit_msaa_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.blit_msaa_pipeline);
    }
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
    if (state.image_processing_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.image_processing_pipeline);
    }
    if (state.image_processing_single_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.image_processing_single_pipeline);
    }
#endif
#if BBLITE_RENDERER_TRANSMISSION
    if (state.transmission_grab_pipeline) {
        SDL_ReleaseGPUGraphicsPipeline(state.device, state.transmission_grab_pipeline);
    }
#endif
#if BBLITE_PBR_VARIANTS > 0
    state.pinned_pipelines_rt.clear();
    state.pinned_pipelines.clear();
#endif
#if BBLITE_STANDARD_VARIANTS > 0
    state.standard_variant_pipelines_rt.clear();
    state.standard_variant_pipelines.clear();
#endif
#if BBLITE_NODE_VARIANTS > 0
    state.node_variant_pipelines_rt.clear();
    state.node_variant_pipelines.clear();
#endif
    for (SDL_GPUGraphicsPipeline* pipeline : state.shader_pipelines) {
        if (pipeline) {
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    for (SDL_GPUGraphicsPipeline* pipeline : state.shader_a2c_pipelines) {
        if (pipeline) {
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    for (SDL_GPUGraphicsPipeline* pipeline : state.shader_shadow_pipelines) {
        if (pipeline) {
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    for (SDL_GPUGraphicsPipeline* pipeline : state.shader_no_discard_pipelines) {
        if (pipeline) {
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    for (SDL_GPUGraphicsPipeline* pipeline : state.shader_no_discard_a2c_pipelines) {
        if (pipeline) {
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    for (SDL_GPUGraphicsPipeline* pipeline : state.shader_no_discard_shadow_pipelines) {
        if (pipeline) {
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
        }
    }
    state.shader_task_pipelines.clear();
    state.shader_variant_loaded.reset();
    state.shader_variant_count = 0;
    state.shader_base_vertex_buffers.clear();
    state.shader_base_attributes.clear();
    state.shader_materials_enabled = false;
    state.depth_only_fragment_shader.reset();
#if BBLITE_LOCAL_CUBEMAP
    state.local_cubemaps.clear();
#endif
    state.release();
}

namespace {
[[nodiscard]] ShaderStageTextureSlots
build_shader_stage_texture_slots(const upstream::ShaderVariantInfo& info,
                                 const PinnedStageSlots& stage) {
    const auto declared_slots = [&](const std::vector<std::string>& names) {
        std::vector<std::size_t> slots;
        slots.reserve(names.size());
        for (const auto& name : names) {
            const auto found =
                std::find_if(info.samplers.begin(), info.samplers.end(),
                             [&](const char* candidate) { return name == candidate; });
            slots.push_back(found == info.samplers.end()
                                ? std::numeric_limits<std::size_t>::max()
                                : static_cast<std::size_t>(found - info.samplers.begin()));
        }
        return slots;
    };
    const auto declared_storage_slots = [&](const std::vector<std::string>& names) {
        std::vector<std::size_t> slots;
        slots.reserve(names.size());
        for (const auto& name : names) {
            const auto found =
                std::find_if(info.storage_buffers.begin(), info.storage_buffers.end(),
                             [&](const upstream::ShaderStorageBufferInfo& candidate) {
                                 return name == candidate.name;
                             });
            slots.push_back(
                found == info.storage_buffers.end()
                    ? std::numeric_limits<std::size_t>::max()
                    : static_cast<std::size_t>(found - info.storage_buffers.begin()));
        }
        return slots;
    };
    return ShaderStageTextureSlots{declared_slots(stage.textures),
                                   declared_slots(stage.storage_textures),
                                   declared_storage_slots(stage.storage)};
}
} // namespace

void preload_shader_variant_slots(GpuState& state, std::span<const std::uint32_t> variants) {
    if (!state.shader_materials_enabled || variants.empty())
        return;
    std::vector<std::uint32_t> pending;
    pending.reserve(variants.size());
    std::unordered_set<std::uint32_t> seen;
    seen.reserve(variants.size());
    for (const std::uint32_t variant : variants) {
        if (variant >= state.shader_variant_count || !seen.insert(variant).second)
            continue;
        if (state.shader_variant_loaded[variant].load(std::memory_order_acquire) >= 1)
            continue;
        if (!upstream::shader_variant_info(variant).draw_reachable) {
            std::lock_guard lock(*state.shader_variant_mutex);
            if (state.shader_variant_loaded[variant].load(std::memory_order_relaxed) < 2)
                state.shader_variant_loaded[variant].store(2, std::memory_order_release);
            continue;
        }
        pending.push_back(variant);
    }
    if (pending.empty())
        return;
    struct PreloadedVariantSlots {
        PinnedStageSlots vertex;
        PinnedStageSlots fragment;
        PinnedStageSlots fragment_no_discard;
        ShaderStageTextureSlots vertex_textures;
        ShaderStageTextureSlots fragment_textures;
        ShaderStageTextureSlots fragment_no_discard_textures;
    };
    std::vector<PreloadedVariantSlots> loaded(pending.size());
    const auto load_one = [&](std::size_t index) {
        const std::uint32_t variant = pending[index];
        const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
        PreloadedVariantSlots& out = loaded[index];
        out.vertex = read_pinned_stage_slots(std::string(info.name) + ".vert");
        out.fragment = read_pinned_stage_slots(std::string(info.name) + ".frag");
        out.vertex_textures = build_shader_stage_texture_slots(info, out.vertex);
        out.fragment_textures = build_shader_stage_texture_slots(info, out.fragment);
        if (info.has_no_discard_variant) {
            out.fragment_no_discard =
                read_pinned_stage_slots(std::string(info.name) + ".nodiscard.frag");
            out.fragment_no_discard_textures =
                build_shader_stage_texture_slots(info, out.fragment_no_discard);
        }
    };
#if BBLITE_WORKERS
    if (pending.size() > 1u) {
        std::vector<std::function<void()>> jobs;
        jobs.reserve(pending.size());
        for (std::size_t index = 0; index < pending.size(); ++index)
            jobs.emplace_back([&, index] { load_one(index); });
        run_parallel_native_jobs(std::move(jobs));
    } else
#endif
    {
        for (std::size_t index = 0; index < pending.size(); ++index)
            load_one(index);
    }
    std::lock_guard lock(*state.shader_variant_mutex);
    for (std::size_t index = 0; index < pending.size(); ++index) {
        const std::uint32_t variant = pending[index];
        if (state.shader_variant_loaded[variant].load(std::memory_order_relaxed) >= 1)
            continue;
        state.shader_vertex_slots[variant] = std::move(loaded[index].vertex);
        state.shader_fragment_slots[variant] = std::move(loaded[index].fragment);
        state.shader_fragment_no_discard_slots[variant] =
            std::move(loaded[index].fragment_no_discard);
        state.shader_vertex_texture_slots[variant] = std::move(loaded[index].vertex_textures);
        state.shader_fragment_texture_slots[variant] = std::move(loaded[index].fragment_textures);
        state.shader_fragment_no_discard_texture_slots[variant] =
            std::move(loaded[index].fragment_no_discard_textures);
        state.shader_variant_loaded[variant].store(1, std::memory_order_release);
    }
}

void ensure_shader_variant_slots(GpuState& state, std::uint32_t variant) {
    if (!state.shader_materials_enabled || variant >= state.shader_variant_count)
        return;
    if (state.shader_variant_loaded[variant].load(std::memory_order_acquire) >= 1)
        return;
    const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
    if (!info.draw_reachable) {
        std::lock_guard lock(*state.shader_variant_mutex);
        if (state.shader_variant_loaded[variant].load(std::memory_order_relaxed) < 2)
            state.shader_variant_loaded[variant].store(2, std::memory_order_release);
        return;
    }
    PinnedStageSlots vertex_slots = read_pinned_stage_slots(std::string(info.name) + ".vert");
    PinnedStageSlots fragment_slots = read_pinned_stage_slots(std::string(info.name) + ".frag");
    ShaderStageTextureSlots vertex_tex = build_shader_stage_texture_slots(info, vertex_slots);
    ShaderStageTextureSlots fragment_tex = build_shader_stage_texture_slots(info, fragment_slots);
    PinnedStageSlots fragment_no_discard_slots;
    ShaderStageTextureSlots fragment_no_discard_tex;
    if (info.has_no_discard_variant) {
        fragment_no_discard_slots =
            read_pinned_stage_slots(std::string(info.name) + ".nodiscard.frag");
        fragment_no_discard_tex =
            build_shader_stage_texture_slots(info, fragment_no_discard_slots);
    }
    std::lock_guard lock(*state.shader_variant_mutex);
    if (state.shader_variant_loaded[variant].load(std::memory_order_relaxed) >= 1)
        return;
    state.shader_vertex_slots[variant] = std::move(vertex_slots);
    state.shader_fragment_slots[variant] = std::move(fragment_slots);
    state.shader_fragment_no_discard_slots[variant] = std::move(fragment_no_discard_slots);
    state.shader_vertex_texture_slots[variant] = std::move(vertex_tex);
    state.shader_fragment_texture_slots[variant] = std::move(fragment_tex);
    state.shader_fragment_no_discard_texture_slots[variant] = std::move(fragment_no_discard_tex);
    state.shader_variant_loaded[variant].store(1, std::memory_order_release);
}

namespace {
/**
 * A variant's task pipeline over its loaded stages. With `stage`, the layout of the variant's
 * staged vertex stage: the attributes it declares, its payload records last, at instance rate
 * in `thin_cull_stage_buffer_slot`.
 */
[[nodiscard]] ShaderTaskPipeline build_shader_variant_task_pipeline(
    const GpuState& state, const upstream::ShaderVariantInfo& info, OwnedSdlShader vertex,
    OwnedSdlShader fragment, OwnedSdlShader fragment_no_discard,
    [[maybe_unused]] const upstream::ShaderInstanceStageInfo* stage = nullptr) {
    SDL_GPUColorTargetDescription shader_target = state.shader_base_color_target;
    if (info.blend) {
        shader_target.blend_state = blend_state_from(*info.blend);
    } else if (info.alpha_blending) {
        shader_target.blend_state =
            blend_state_from(info.additive_blending ? shader_additive_blend : transparent_blend);
    }
    SDL_GPUGraphicsPipelineCreateInfo shader_pipeline_info = state.shader_base_pipeline_info;
    shader_pipeline_info.vertex_shader = vertex.get();
    shader_pipeline_info.fragment_shader = fragment.get();
    shader_pipeline_info.rasterizer_state.cull_mode =
        info.back_face_culling ? SDL_GPU_CULLMODE_BACK : SDL_GPU_CULLMODE_NONE;
    shader_pipeline_info.primitive_type = info.topology == upstream::ShaderTopology::line_list
                                              ? SDL_GPU_PRIMITIVETYPE_LINELIST
                                              : SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    if (!info.depth_write) {
        shader_pipeline_info.depth_stencil_state.enable_depth_write = false;
    }
    if (info.depth_compare) {
        shader_pipeline_info.depth_stencil_state.compare_op =
            gpu_depth_compare(*info.depth_compare);
    }
    shader_pipeline_info.rasterizer_state.enable_depth_bias =
        info.depth_bias != 0 || info.depth_bias_slope_scale != 0.0f;
    shader_pipeline_info.rasterizer_state.depth_bias_constant_factor =
        static_cast<float>(info.depth_bias);
    shader_pipeline_info.rasterizer_state.depth_bias_slope_factor = info.depth_bias_slope_scale;
    shader_pipeline_info.target_info.color_target_descriptions = &shader_target;
    std::vector<SDL_GPUVertexBufferDescription> vertex_buffers = state.shader_base_vertex_buffers;
    std::vector<SDL_GPUVertexAttribute> attributes = state.shader_base_attributes;
#if BBLITE_GPU_INSTANCE_COLORS
    if (info.instance_colors) {
        vertex_buffers.push_back(SDL_GPUVertexBufferDescription{
            2, sizeof(std::array<float, 4>), SDL_GPU_VERTEXINPUTRATE_INSTANCE, 0});
        attributes.push_back(SDL_GPUVertexAttribute{instance_color_location, 2,
                                                    SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, 0});
    }
#endif
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
    if (stage) {
        constexpr Uint32 record_bytes = sizeof(std::array<float, 4>);
        const auto declared_begin = stage->attribute_locations.begin();
        const auto declared_end = declared_begin + stage->attribute_count;
        // SDL_GPU takes 16 attributes: the base lanes the staged stage dropped make room.
        std::erase_if(attributes, [&](const SDL_GPUVertexAttribute& attribute) {
            return std::find(declared_begin, declared_end, attribute.location) == declared_end;
        });
        vertex_buffers.push_back(SDL_GPUVertexBufferDescription{
            thin_cull_stage_buffer_slot, stage->payload_count * record_bytes,
            SDL_GPU_VERTEXINPUTRATE_INSTANCE, 0});
        const auto payload_begin = declared_end - stage->payload_count;
        for (Uint32 record = 0; record < stage->payload_count; ++record) {
            attributes.push_back(SDL_GPUVertexAttribute{
                payload_begin[record], thin_cull_stage_buffer_slot,
                SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, record * record_bytes});
        }
    }
#endif
    shader_pipeline_info.vertex_input_state.vertex_buffer_descriptions = vertex_buffers.data();
    shader_pipeline_info.vertex_input_state.num_vertex_buffers =
        static_cast<Uint32>(vertex_buffers.size());
    shader_pipeline_info.vertex_input_state.vertex_attributes = attributes.data();
    shader_pipeline_info.vertex_input_state.num_vertex_attributes =
        static_cast<Uint32>(attributes.size());
    return ShaderTaskPipeline(std::move(vertex), std::move(fragment), shader_pipeline_info,
                              info.depth_only_fragment, state.depth_only_fragment_shader.get(),
                              std::move(fragment_no_discard));
}
} // namespace

void ensure_shader_variant(GpuState& state, std::uint32_t variant) {
    if (!state.shader_materials_enabled || variant >= state.shader_variant_count)
        return;
    if (state.shader_variant_loaded[variant].load(std::memory_order_acquire) >= 2)
        return;
    ensure_shader_variant_slots(state, variant);
    if (state.shader_variant_loaded[variant].load(std::memory_order_acquire) >= 2)
        return;
    const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
    const std::string vertex_name = std::string(info.name) + ".vert";
    const std::string fragment_name = std::string(info.name) + ".frag";
    OwnedSdlShader variant_vertex_shader = load_shader(
        state.device, vertex_name, SDL_GPU_SHADERSTAGE_VERTEX, state.shader_vertex_slots[variant]);
    OwnedSdlShader variant_fragment_shader_owner =
        load_shader(state.device, fragment_name, SDL_GPU_SHADERSTAGE_FRAGMENT,
                    state.shader_fragment_slots[variant]);
    OwnedSdlShader variant_fragment_no_discard_owner;
    if (info.has_no_discard_variant) {
        const std::string no_discard_fragment_name = std::string(info.name) + ".nodiscard.frag";
        variant_fragment_no_discard_owner =
            load_shader(state.device, no_discard_fragment_name, SDL_GPU_SHADERSTAGE_FRAGMENT,
                        state.shader_fragment_no_discard_slots[variant]);
    }

    std::optional<ShaderTaskPipeline> built_task_pipeline;

    if (variant_vertex_shader) {
        built_task_pipeline = build_shader_variant_task_pipeline(
            state, info, std::move(variant_vertex_shader),
            std::move(variant_fragment_shader_owner),
            std::move(variant_fragment_no_discard_owner));
    }
    std::lock_guard lock(*state.shader_variant_mutex);
    if (state.shader_variant_loaded[variant].load(std::memory_order_relaxed) >= 2)
        return;
    if (built_task_pipeline) {
        state.shader_task_pipelines[variant] = std::move(*built_task_pipeline);
    }
    state.shader_variant_loaded[variant].store(2, std::memory_order_release);
}

#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
/**
 * A variant's instance stage, loaded once: null for a variant that has none. The prewarm
 * workers may call it once `state.thin_cull` exists.
 */
SdlThinCullStageProgram* ensure_thin_cull_stage_program(GpuState& state, std::uint32_t variant) {
    if (!state.shader_materials_enabled || variant >= state.shader_variant_count ||
        !state.thin_cull)
        return nullptr;
    const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
    if (info.instance_stage.payload_count == 0u || !info.draw_reachable)
        return nullptr;
    SdlThinCullStageSlot* slot = nullptr;
    {
        std::lock_guard lock(*state.shader_variant_mutex);
        auto& owned = state.thin_cull->stage_programs[variant];
        if (!owned)
            owned = std::make_unique<SdlThinCullStageSlot>();
        slot = owned.get();
    }
    std::call_once(slot->loaded, [&] {
        const upstream::ShaderInstanceStageInfo& stage = info.instance_stage;
        const std::string name = info.name;
        auto program = std::make_unique<SdlThinCullStageProgram>();
        program->payload_count = stage.payload_count;
        program->colors = stage.colors;
        program->pipeline =
            load_sdl_gpu_compute_pipeline(state.device, name + ".inst.comp", stage.compute_entry);
        program->layout = bbl::pal::sdl_scene::detail::resolve_thin_cull_stage_layout(
            *program->pipeline, stage, info.samplers.size(), info.storage_buffers.size());
        program->vertex_slots = read_pinned_stage_slots(name + ".staged.vert");
        program->vertex_textures = build_shader_stage_texture_slots(info, program->vertex_slots);
        ensure_shader_variant_slots(state, variant);
        OwnedSdlShader vertex = load_shader(state.device, name + ".staged.vert",
                                            SDL_GPU_SHADERSTAGE_VERTEX, program->vertex_slots);
        OwnedSdlShader fragment = load_shader(state.device, name + ".frag",
                                              SDL_GPU_SHADERSTAGE_FRAGMENT,
                                              state.shader_fragment_slots[variant]);
        OwnedSdlShader fragment_no_discard;
        if (info.has_no_discard_variant) {
            fragment_no_discard =
                load_shader(state.device, name + ".nodiscard.frag", SDL_GPU_SHADERSTAGE_FRAGMENT,
                            state.shader_fragment_no_discard_slots[variant]);
        }
        program->task = build_shader_variant_task_pipeline(
            state, info, std::move(vertex), std::move(fragment), std::move(fragment_no_discard),
            &stage);
        slot->program = std::move(program);
        slot->ready.store(true, std::memory_order_release);
    });
    return slot->program.get();
}

/** A staged shader draw's pipeline on a task target, at its kind's front face. */
SDL_GPUGraphicsPipeline* thin_cull_stage_pipeline(GpuState& state,
                                                  SdlThinCullStageProgram& program,
                                                  upstream::RenderPipelineKind kind,
                                                  const ShaderTaskTarget& target,
                                                  bool no_discard) {
    const bool track_lazy = state.track_frame0_lazy_pso && !on_native_worker_thread();
    return program.task.get(state.device, target, pipeline_kind_wants_a2c(kind),
                            kind.clockwise_front_face, nullptr, nullptr,
                            state.pipeline_cache_mutex.get(), no_discard,
                            track_lazy ? &state.frame0_lazy_pso_count : nullptr,
                            track_lazy ? &state.frame0_lazy_pso_ms : nullptr);
}

/** True when a staged shader draw's pipeline on a task target is already built. */
[[nodiscard]] bool thin_cull_stage_pipeline_is_cached(const GpuState& state, std::uint32_t variant,
                                                      upstream::RenderPipelineKind kind,
                                                      const ShaderTaskTarget& target,
                                                      bool no_discard) {
    if (!state.thin_cull)
        return false;
    const SdlThinCullStageSlot* slot = nullptr;
    {
        std::lock_guard lock(*state.shader_variant_mutex);
        const auto found = state.thin_cull->stage_programs.find(variant);
        if (found != state.thin_cull->stage_programs.end())
            slot = found->second.get();
    }
    if (!slot || !slot->ready.load(std::memory_order_acquire))
        return false;
    return slot->program->task.find_cached(target, pipeline_kind_wants_a2c(kind),
                                           kind.clockwise_front_face, nullptr, nullptr, no_discard,
                                           state.pipeline_cache_mutex.get()) != nullptr;
}

/**
 * Whether a culled draw's cull runs its variant's instance stage, with what that stage reads:
 * the vertex uniform block the draw pushes and the material's textures and buffers.
 */
bool resolve_thin_cull_stage(GpuState& state, const Scene& scene, const Engine& engine,
                             const ShaderPassMatrices& pass_matrices,
                             const upstream::RenderDrawCommand& draw, const GpuMesh& mesh,
                             SdlThinCullStageInputs& inputs) {
    const upstream::RenderItem& item = draw.item;
    if (item.material_kind != upstream::RenderMaterialKind::shader)
        return false;
    const MaterialRecord* const material = handle_find(engine.materials, item.material);
    SdlThinCullStageProgram* const program =
        material ? ensure_thin_cull_stage_program(state, item.shader_variant) : nullptr;
    if (!program)
        return false;
    const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(item.shader_variant);
    const SdlThinCullStageLayout& layout = program->layout;
    inputs.program = program;
    if (layout.uniform_slot != invalid_handle) {
        const ShaderDrawMatrices draw_matrices(scene, engine, handle_at(engine.meshes, item.mesh),
                                               pass_matrices);
        const ShaderPassMatrices resolved_pass = shader_packet_published_matrices(
            item.shader_packet, draw_matrices.apply(pass_matrices));
        const ResolvedShaderStageBlock block = resolve_shader_stage_block(
            state, engine, item.material, *material, item.shader_variant, info.vertex,
            &resolved_pass, false);
        inputs.uniforms.assign(block.data, block.data + block.float_count);
    }
    if (!layout.textures.empty()) {
        const auto& uploaded = shader_draw_textures(state.shared_shader_material_textures,
                                                    mesh.shared_shader_textures, item.material)
                                   .bindings;
        for (const SdlThinCullStageLayout::Texture& texture : layout.textures) {
            bool target = false;
            SDL_GPUTextureSamplerBinding binding = shader_material_texture_binding(
                state, engine, *material, info, uploaded, info.samplers[texture.declared],
                texture.declared, &target);
            if (!texture.own_sampler)
                binding.sampler = program->pipeline->fallback_sampler;
            inputs.reusable = inputs.reusable && !target;
            inputs.textures.push_back(binding);
        }
    }
    for (const SdlThinCullStageLayout::Storage& storage : layout.storage) {
        SDL_GPUBuffer* const buffer =
            shader_storage_buffer_at(state, engine, *material, storage.declared);
        if (!buffer)
            return false;
        inputs.storage.push_back(buffer);
    }
    return true;
}
#endif

SDL_GPUGraphicsPipeline* ensure_shader_variant_pipeline(GpuState& state, std::uint32_t variant,
                                                        bool clockwise, bool a2c, bool no_discard) {
    if (!state.shader_materials_enabled || variant >= state.shader_variant_count)
        return nullptr;
    using upstream::render_pipeline_clockwise;
    if (clockwise != render_pipeline_clockwise(upstream::RenderMaterialKind::shader, false) &&
        clockwise != render_pipeline_clockwise(upstream::RenderMaterialKind::shader, true))
        return nullptr;
    const bool track_lazy = state.track_frame0_lazy_pso && !on_native_worker_thread();
    const double lazy_start = track_lazy ? monotonic_milliseconds() : 0.0;
    ensure_shader_variant(state, variant);
    const ShaderTaskPipeline& tp = state.shader_task_pipelines.at(variant);
    if (!tp.vertex || !tp.fragment || tp.depth_only_fragment)
        return nullptr;
    const bool effective_no_discard = no_discard && static_cast<bool>(tp.fragment_no_discard);
    const std::size_t slot = shader_pipeline_slot(variant, clockwise);
    auto& cache =
        effective_no_discard
            ? (a2c ? state.shader_no_discard_a2c_pipelines : state.shader_no_discard_pipelines)
            : (a2c ? state.shader_a2c_pipelines : state.shader_pipelines);
    {
        std::lock_guard lock(*state.pipeline_cache_mutex);
        if (SDL_GPUGraphicsPipeline* existing = cache.at(slot))
            return existing;
    }
    SDL_GPUColorTargetDescription target_desc = tp.color;
    SDL_GPUGraphicsPipelineCreateInfo wound_info = tp.base;
    wound_info.vertex_shader = tp.vertex.get();
    wound_info.fragment_shader =
        effective_no_discard ? tp.fragment_no_discard.get() : tp.fragment.get();
    wound_info.vertex_input_state.vertex_buffer_descriptions = tp.buffers.data();
    wound_info.vertex_input_state.num_vertex_buffers = static_cast<Uint32>(tp.buffers.size());
    wound_info.vertex_input_state.vertex_attributes = tp.attributes.data();
    wound_info.vertex_input_state.num_vertex_attributes = static_cast<Uint32>(tp.attributes.size());
    wound_info.target_info.color_target_descriptions = &target_desc;
    wound_info.rasterizer_state.front_face = gpu_front_face(clockwise);
    if (a2c) {
        wound_info.multisample_state.enable_alpha_to_coverage =
            alpha_to_coverage_enabled(true, gpu_sample_count_value(state.sample_count));
    }
    OwnedSdlPipeline built{create_sdl_gpu_graphics_pipeline(state.device, tp.vertex, &wound_info),
                           {state.device}};
    if (!built) {
        if (a2c)
            gpu_error("SDL_CreateGPUGraphicsPipeline alpha to coverage");
        const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
        gpu_error(
            ("SDL_CreateGPUGraphicsPipeline shader material [" + std::string(info.name) +
             "] variant=" + std::to_string(variant) +
             " color_targets=" + std::to_string(wound_info.target_info.num_color_targets) +
             " color_fmt=" + std::to_string(static_cast<int>(target_desc.format)) + " depth_fmt=" +
             std::to_string(static_cast<int>(wound_info.target_info.depth_stencil_format)) +
             " samples=" +
             std::to_string(static_cast<int>(wound_info.multisample_state.sample_count)) +
             " depth_only=" + std::to_string(info.depth_only_fragment ? 1 : 0))
                .c_str());
    }
    if (track_lazy) {
        ++state.frame0_lazy_pso_count;
        state.frame0_lazy_pso_ms += monotonic_milliseconds() - lazy_start;
    }
    std::lock_guard lock(*state.pipeline_cache_mutex);
    if (!cache.at(slot))
        cache.at(slot) = built.release();
    return cache.at(slot);
}

SDL_GPUGraphicsPipeline* ensure_shader_variant_shadow_pipeline(GpuState& state,
                                                               std::uint32_t variant,
                                                               bool clockwise, bool no_discard) {
    if (!state.shader_materials_enabled || variant >= state.shader_variant_count)
        return nullptr;
    using upstream::render_pipeline_clockwise;
    if (clockwise != render_pipeline_clockwise(upstream::RenderMaterialKind::shader, false) &&
        clockwise != render_pipeline_clockwise(upstream::RenderMaterialKind::shader, true))
        return nullptr;
    const bool track_lazy = state.track_frame0_lazy_pso && !on_native_worker_thread();
    const double lazy_start = track_lazy ? monotonic_milliseconds() : 0.0;
    ensure_shader_variant(state, variant);
    const ShaderTaskPipeline& tp = state.shader_task_pipelines.at(variant);
    if (!tp.vertex)
        return nullptr;
    if (!tp.depth_only_fragment && !state.depth_only_fragment_shader)
        gpu_error("Shader shadow caster requires the depth-only fragment");
    const bool effective_no_discard =
        no_discard && tp.depth_only_fragment && static_cast<bool>(tp.fragment_no_discard);
    const std::size_t slot = shader_pipeline_slot(variant, clockwise);
    auto& cache = effective_no_discard ? state.shader_no_discard_shadow_pipelines
                                       : state.shader_shadow_pipelines;
    {
        std::lock_guard lock(*state.pipeline_cache_mutex);
        if (SDL_GPUGraphicsPipeline* existing = cache.at(slot))
            return existing;
    }
    SDL_GPUGraphicsPipelineCreateInfo shadow_info = tp.base;
    shadow_info.vertex_shader = tp.vertex.get();
    shadow_info.fragment_shader =
        tp.depth_only_fragment
            ? (effective_no_discard ? tp.fragment_no_discard.get() : tp.fragment.get())
            : state.depth_only_fragment_shader.get();
    shadow_info.vertex_input_state.vertex_buffer_descriptions = tp.buffers.data();
    shadow_info.vertex_input_state.num_vertex_buffers = static_cast<Uint32>(tp.buffers.size());
    shadow_info.vertex_input_state.vertex_attributes = tp.attributes.data();
    shadow_info.vertex_input_state.num_vertex_attributes =
        static_cast<Uint32>(tp.attributes.size());
    shadow_info.rasterizer_state.front_face = gpu_front_face(clockwise);
    shadow_info.multisample_state.sample_count = SDL_GPU_SAMPLECOUNT_1;
    shadow_info.depth_stencil_state.compare_op = gpu_depth_compare(pass_depth_compare(true));
    shadow_info.target_info.color_target_descriptions = nullptr;
    shadow_info.target_info.num_color_targets = 0;
    shadow_info.target_info.depth_stencil_format = SDL_GPU_TEXTUREFORMAT_D32_FLOAT;
    shadow_info.target_info.has_depth_stencil_target = true;
    OwnedSdlPipeline built{create_sdl_gpu_graphics_pipeline(state.device, tp.vertex, &shadow_info),
                           {state.device}};
    if (!built)
        gpu_error("SDL_CreateGPUGraphicsPipeline shader shadow caster");
    if (track_lazy) {
        ++state.frame0_lazy_pso_count;
        state.frame0_lazy_pso_ms += monotonic_milliseconds() - lazy_start;
    }
    std::lock_guard lock(*state.pipeline_cache_mutex);
    if (!cache.at(slot))
        cache.at(slot) = built.release();
    return cache.at(slot);
}
#endif

} // namespace sdl_scene
} // namespace bbl::pal

namespace bbl::pal {
#if BBLITE_HAS_PBR_RENDERER
namespace {
[[nodiscard]] int depth_compare_sign(DepthCompare compare) noexcept {
    switch (compare) {
    case DepthCompare::greater:
    case DepthCompare::greater_equal:
        return 1;
    case DepthCompare::less:
    case DepthCompare::less_equal:
        return -1;
    default:
        return 0;
    }
}

[[nodiscard]] bool opaque_color_sort_enabled() {
    static const bool enabled = environment_variable("BBLITE_OPAQUE_SORT") != "0";
    return enabled;
}

/** Label for one FrameGraph task in `BBLITE_GPU_PASS_PROFILE=1` output. */
[[nodiscard]] std::string gpu_pass_profile_name(const FrameTaskRecord& task) {
    if (task.kind == FrameTaskKind::compute)
        return "compute";
    const std::string& label = gpu_timing_task_name(task);
    if (!label.empty())
        return label;
    if (task.kind == FrameTaskKind::render &&
        task.render.shadow_generator.value != invalid_handle)
        return "shadow";
    return "pass";
}

#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
/**
 * Runs a pass's thin-instance cull and, on a frame `[gpu][passes]` times, gives it the span
 * `<pass>/thin-cull`, cut out of the pass's own: `pass_span`, the pass's open span among the
 * profiler's, ends where the cull starts, and a span of its name from the cull's end takes its
 * place. The profiler sums spans by name, so the pass's time leaves the cull out. A cull that
 * culls nothing takes no span.
 */
template <class Cull>
[[nodiscard]] SdlThinCullPassOverrides profiled_sdl_thin_cull(SdlGpuPassProfiler& profiler,
                                                              SDL_GPUCommandBuffer* command,
                                                              std::size_t& pass_span, Cull&& cull) {
    if (!profiler.active_frame || pass_span >= profiler.active_spans.size())
        return cull();
    const std::size_t cull_span = profiler.active_spans.size();
    SdlThinCullPassOverrides culled;
    {
        const auto cull_scope = profiler.scope(command, [&]() -> std::string {
            return profiler.active_spans[pass_span].name + "/thin-cull";
        });
        culled = cull();
    }
    // No span: the frame's timestamps ran out.
    if (cull_span == profiler.active_spans.size())
        return culled;
    if (culled.empty()) {
        profiler.active_spans.pop_back();
        return culled;
    }
    const std::uint32_t cull_begin = profiler.active_spans[cull_span].begin;
    const std::uint32_t cull_end = profiler.active_spans[cull_span].end;
    SdlGpuPassProfiler::Span rest{profiler.active_spans[pass_span].name, cull_end,
                                  profiler.active_spans[pass_span].end};
    profiler.active_spans[pass_span].end = cull_begin;
    pass_span = profiler.active_spans.size();
    profiler.active_spans.push_back(std::move(rest));
    return culled;
}
#endif

/**
 * The one-shot `[gpu][scene-draws]` breakdown under `BBLITE_GPU_PASS_PROFILE=1`: what every
 * non-shadow render pass draws on the first collected frame that draws, grouped by pass label,
 * material family (`kind`, the `upstream::RenderMaterialKind` enumerator), shader variant,
 * discard-free fragment (`nd`) and blending. An instance count is the thin-instance pool's, so
 * a GPU-culled draw (`culled`) counts its instances before culling.
 *
 * A collected frame is `report_frame` and every `report_period`th frame after it, each one of
 * the frames `[gpu][passes]` times. On each a colour pass also times its draws for
 * `[gpu][scene-groups]` (`time_groups`): one interval per run of consecutive draws of one
 * group, named `<pass>/kind<k>.v<variant>[.nd][.blend]` and summed by name. `<pass>/other` is
 * what the pass draws before its meshes and between its opaque and transparent ones, and
 * `<pass>/rest` every draw after `timed_groups` intervals. A draw sorted among the meshes that
 * is not one counts with the group before it.
 */
class SdlSceneDrawProfile {
public:
    static constexpr long report_frame = 300;
    /** Twice the `[gpu][passes]` period: every other frame it times keeps its passes unsplit. */
    static constexpr long report_period = 600;
    /** The intervals one pass times, and so the times it splits. */
    static constexpr std::uint32_t timed_groups = 48;

    /** What the draws of one group share. */
    struct GroupKey {
        upstream::RenderMaterialKind kind{};
        std::uint32_t variant = 0;
        bool no_discard = false;
        bool alpha_blend = false;

        [[nodiscard]] bool operator==(const GroupKey&) const = default;
    };

    /**
     * Ends the pass, writes the timestamp that starts the named group and returns the pass
     * reopened on its stored attachments: SDL_GPU writes timestamps outside passes.
     */
    using Split = pal::FunctionRef<SDL_GPURenderPass*(std::string)>;

    /** Collects the draws encoded until it closes. */
    class Scope {
    public:
        Scope(SdlSceneDrawProfile* owner, std::string pass_name) noexcept : owner_(owner) {
            if (owner_) {
                owner_->current_pass_ = std::move(pass_name);
                owner_->collecting_ = true;
            }
        }
        ~Scope() {
            if (owner_) {
                owner_->collecting_ = false;
                owner_->current_pass_.clear();
                owner_->stop_timing_groups();
            }
        }
        Scope(const Scope&) = delete;
        Scope& operator=(const Scope&) = delete;

    private:
        SdlSceneDrawProfile* owner_;
    };

    /** A collecting scope when `task` is a non-shadow render pass on a collected frame. */
    template <class NameFn>
    [[nodiscard]] Scope scope(long frame, const FrameTaskRecord& task, NameFn&& pass_name) {
        const bool collect = frame >= report_frame && (frame - report_frame) % report_period == 0 &&
                             task.kind == FrameTaskKind::render &&
                             task.render.shadow_generator.value == invalid_handle &&
                             SdlGpuPassProfiler::enabled();
        if (collect)
            frame_ = frame;
        return Scope{collect ? this : nullptr, collect ? pass_name() : std::string{}};
    }

    [[nodiscard]] bool collecting() const noexcept { return collecting_; }

    /** The name of the interval that times `key`'s draws; no key names `other`. */
    [[nodiscard]] std::string group_label(const std::optional<GroupKey>& key) const {
        if (!key)
            return current_pass_ + "/other";
        return current_pass_ + "/kind" + std::to_string(static_cast<unsigned>(key->kind)) + ".v" +
               std::to_string(key->variant) + (key->no_discard ? ".nd" : "") +
               (key->alpha_blend ? ".blend" : "");
    }

    /**
     * Times the draw groups of the collected pass, which starts in `other`: `split` runs
     * where its draws change group, until `stop_timing_groups` or the pass's scope closes.
     */
    void time_groups(Split split) noexcept {
        split_ = split;
        timed_group_.reset();
        splits_left_ = timed_groups;
    }

    void stop_timing_groups() noexcept { split_.reset(); }

    /**
     * The pass to draw `key`'s group in when it is not the group being timed, null when it is
     * or when no pass times its groups.
     */
    [[nodiscard]] SDL_GPURenderPass* enter_group(const std::optional<GroupKey>& key) {
        if (!split_ || key == timed_group_)
            return nullptr;
        timed_group_ = key;
        const Split split = *split_;
        if (--splits_left_ > 0)
            return split(group_label(key));
        split_.reset();
        return split(current_pass_ + "/rest");
    }

    void add(const GroupKey& key, bool gpu_culled, bool gpu_staged, std::uint32_t index_count,
             std::uint32_t instances) {
        if (reported_)
            return;
        auto group = std::find_if(groups_.begin(), groups_.end(), [&](const Group& candidate) {
            return candidate.pass == current_pass_ && candidate.key == key;
        });
        if (group == groups_.end())
            group = groups_.insert(groups_.end(), Group{.pass = current_pass_, .key = key});
        ++group->draws;
        group->instances += instances;
        group->indices += std::uint64_t{index_count} * instances;
        if (gpu_culled)
            ++group->culled;
        if (gpu_staged)
            ++group->staged;
    }

    /** Prints the draws of the first collected frame that drew, once; nothing afterwards. */
    void report() {
        if (groups_.empty())
            return;
        reported_ = true;
        std::uint64_t draws = 0;
        std::uint64_t instances = 0;
        std::uint64_t indices = 0;
        for (const Group& group : groups_) {
            draws += group.draws;
            instances += group.instances;
            indices += group.indices;
        }
        std::stable_sort(groups_.begin(), groups_.end(), [](const Group& a, const Group& b) {
            return a.indices > b.indices;
        });
        const auto count = [](std::uint64_t value) {
            return static_cast<unsigned long long>(value);
        };
        std::fprintf(stderr,
                     "[gpu][scene-draws] frame=%ld total_draws=%llu total_instances=%llu "
                     "total_indices=%llu groups=%zu\n",
                     frame_, count(draws), count(instances), count(indices), groups_.size());
        constexpr std::size_t printed_groups = 15;
        for (std::size_t index = 0; index < std::min(groups_.size(), printed_groups); ++index) {
            const Group& group = groups_[index];
            std::fprintf(stderr,
                         "  pass=%s kind=%u variant=%u nd=%d blend=%d culled=%llu staged=%llu "
                         "draws=%llu inst=%llu idx=%llu\n",
                         group.pass.c_str(), static_cast<unsigned>(group.key.kind),
                         group.key.variant, group.key.no_discard ? 1 : 0,
                         group.key.alpha_blend ? 1 : 0, count(group.culled), count(group.staged),
                         count(group.draws), count(group.instances), count(group.indices));
        }
        groups_.clear();
    }

private:
    struct Group {
        std::string pass;
        GroupKey key;
        std::uint64_t draws = 0;
        std::uint64_t instances = 0;
        std::uint64_t indices = 0;
        std::uint64_t culled = 0;
        std::uint64_t staged = 0;
    };

    std::vector<Group> groups_;
    std::string current_pass_;
    std::optional<Split> split_;
    std::optional<GroupKey> timed_group_;
    std::uint32_t splits_left_ = 0;
    /** The collected frame. */
    long frame_ = 0;
    bool collecting_ = false;
    bool reported_ = false;
};

/** Cached local-space bounding sphere of a mesh's thin-instance pool, refreshed on version change. */
[[nodiscard]] bool compute_thin_pool_local_bounding_sphere(
    const GpuMesh& mesh, const std::array<float, 4>& local_sphere, std::array<float, 4>& out) {
    if (!mesh.thin_pool || !(mesh.thin_pool->count > 0.0))
        return false;
    const ThinInstancePoolData* pool = mesh.thin_pool.get();
    if (mesh.thin_bounds_pool == pool && mesh.thin_bounds_version == pool->version &&
        mesh.thin_bounds_count == pool->count && mesh.thin_bounds_local_sphere == local_sphere) {
        if (!mesh.thin_bounds_valid)
            return false;
        out = mesh.thin_bounds_pooled_sphere;
        return true;
    }
    mesh.thin_bounds_pool = pool;
    mesh.thin_bounds_version = pool->version;
    mesh.thin_bounds_count = pool->count;
    mesh.thin_bounds_local_sphere = local_sphere;
    mesh.thin_bounds_valid = false;
    const std::size_t count = static_cast<std::size_t>(pool->count);
    const float cx = local_sphere[0];
    const float cy = local_sphere[1];
    const float cz = local_sphere[2];
    const float r = local_sphere[3];
    bool has_any = false;
    float min_x = 0.0f, min_y = 0.0f, min_z = 0.0f;
    float max_x = 0.0f, max_y = 0.0f, max_z = 0.0f;
    std::visit(
        [&](const auto& values) {
            if (count == 0u || count > values.size() / 16u)
                return;
            for (std::size_t i = 0; i < count; ++i) {
                const std::size_t base = i * 16u;
                const float m0 = static_cast<float>(values.load(base + 0u));
                const float m1 = static_cast<float>(values.load(base + 1u));
                const float m2 = static_cast<float>(values.load(base + 2u));
                const float m4 = static_cast<float>(values.load(base + 4u));
                const float m5 = static_cast<float>(values.load(base + 5u));
                const float m6 = static_cast<float>(values.load(base + 6u));
                const float m8 = static_cast<float>(values.load(base + 8u));
                const float m9 = static_cast<float>(values.load(base + 9u));
                const float m10 = static_cast<float>(values.load(base + 10u));
                const float m12 = static_cast<float>(values.load(base + 12u));
                const float m13 = static_cast<float>(values.load(base + 13u));
                const float m14 = static_cast<float>(values.load(base + 14u));
                const float ix = m0 * cx + m4 * cy + m8 * cz + m12;
                const float iy = m1 * cx + m5 * cy + m9 * cz + m13;
                const float iz = m2 * cx + m6 * cy + m10 * cz + m14;
                if (!std::isfinite(ix) || !std::isfinite(iy) || !std::isfinite(iz))
                    continue;
                const float sx2 = m0 * m0 + m1 * m1 + m2 * m2;
                const float sy2 = m4 * m4 + m5 * m5 + m6 * m6;
                const float sz2 = m8 * m8 + m9 * m9 + m10 * m10;
                const float max_s2 = (std::max)(sx2, (std::max)(sy2, sz2));
                const float ir =
                    (r > 0.0f && std::isfinite(max_s2) && max_s2 > 0.0f) ? r * std::sqrt(max_s2)
                                                                         : 0.0f;
                if (!has_any) {
                    min_x = ix - ir;
                    max_x = ix + ir;
                    min_y = iy - ir;
                    max_y = iy + ir;
                    min_z = iz - ir;
                    max_z = iz + ir;
                    has_any = true;
                } else {
                    min_x = (std::min)(min_x, ix - ir);
                    max_x = (std::max)(max_x, ix + ir);
                    min_y = (std::min)(min_y, iy - ir);
                    max_y = (std::max)(max_y, iy + ir);
                    min_z = (std::min)(min_z, iz - ir);
                    max_z = (std::max)(max_z, iz + ir);
                }
            }
        },
        pool->matrices);
    if (!has_any)
        return false;
    const float pcx = min_x * 0.5f + max_x * 0.5f;
    const float pcy = min_y * 0.5f + max_y * 0.5f;
    const float pcz = min_z * 0.5f + max_z * 0.5f;
    const float pdx = max_x - pcx;
    const float pdy = max_y - pcy;
    const float pdz = max_z - pcz;
    const float pr = std::sqrt(pdx * pdx + pdy * pdy + pdz * pdz);
    if (!std::isfinite(pcx) || !std::isfinite(pcy) || !std::isfinite(pcz) || !std::isfinite(pr))
        return false;
    mesh.thin_bounds_pooled_sphere = {pcx, pcy, pcz, pr};
    mesh.thin_bounds_valid = true;
    out = mesh.thin_bounds_pooled_sphere;
    return true;
}

/**
 * Coarse front-to-back camera-space depth bucket for a mesh's world-space near-Z.
 * View row 2 is always camera forward (+Z forward regardless of handedness), so smaller
 * near-Z is closer to the camera. Quantizing positive clamped near-Z via IEEE-754 top 9
 * bits gives monotonic power-of-two (1-octave) logarithmic depth rings (preserving
 * pipeline/material state batching within each ring while maximizing Early-Z / Hi-Z
 * rejection). Large enclosing surfaces whose bounding sphere spans the camera plane
 * (`near_z <= 0`) sort after discrete foreground/midground occluders (`0xFFFEu`), still
 * before non-finite (`0xFFFFu`).
 */
[[nodiscard]] std::uint16_t compute_opaque_depth_bucket(const Engine& engine,
                                                        const MeshRecord& record,
                                                        const GpuMesh& mesh,
                                                        const std::array<float, 16>& view) {
    const std::array<float, 16> world = upstream::mesh_world_matrix(engine, record);
    float wx = world[12];
    float wy = world[13];
    float wz = world[14];
    float world_radius = 0.0f;
    std::array<float, 4> local_sphere{};
    bool has_sphere = sdl_scene::compute_mesh_local_bounding_sphere(engine, record, local_sphere);
    if (mesh.thin_pool && mesh.thin_pool->count > 0.0) {
        std::array<float, 4> pooled_sphere{};
        if (compute_thin_pool_local_bounding_sphere(mesh, local_sphere, pooled_sphere)) {
            local_sphere = pooled_sphere;
            has_sphere = true;
        }
    }
    if (has_sphere) {
        const float cx = local_sphere[0];
        const float cy = local_sphere[1];
        const float cz = local_sphere[2];
        wx = world[0] * cx + world[4] * cy + world[8] * cz + world[12];
        wy = world[1] * cx + world[5] * cy + world[9] * cz + world[13];
        wz = world[2] * cx + world[6] * cy + world[10] * cz + world[14];
        const float sx2 = world[0] * world[0] + world[1] * world[1] + world[2] * world[2];
        const float sy2 = world[4] * world[4] + world[5] * world[5] + world[6] * world[6];
        const float sz2 = world[8] * world[8] + world[9] * world[9] + world[10] * world[10];
        const float max_scale_sq = (std::max)(sx2, (std::max)(sy2, sz2));
        if (std::isfinite(max_scale_sq) && max_scale_sq > 0.0f) {
            world_radius = local_sphere[3] * std::sqrt(max_scale_sq);
        }
    }
    const float z_center = view[2] * wx + view[6] * wy + view[10] * wz + view[14];
    const float near_z = z_center - world_radius;
    if (!std::isfinite(near_z))
        return 0xFFFFu;
    if (world_radius > 0.0f && near_z <= 0.0f)
        return 0xFFFEu;
    const float clamped = std::clamp(near_z, 0.25f, 65536.0f);
    static_assert(sizeof(float) == sizeof(std::uint32_t));
    return static_cast<std::uint16_t>(std::bit_cast<std::uint32_t>(clamped) >> 23u);
}

struct OpaqueSortClass {
    int depth_dir = 0;
    std::uint8_t tier = 0;
    /** Set for a tier-0 shader draw whose `.nodiscard.frag` guards decide its tier. */
    const MaterialRecord* guarded_material = nullptr;
};

template <class DrawList, class DrawFn>
void draw_sorted_opaque_list(GpuState& state, const Scene& draw_context, const Engine& engine,
                             const std::vector<GpuMesh>& draw_meshes, const DrawList& list,
                             bool depth_only_pass, bool shadow_pass, bool has_depth,
                             DepthCompare fallback_compare,
                             const ShaderPassMatrices& shader_pass_matrices,
                             const std::array<float, 16>* sort_view,
                             [[maybe_unused]] std::size_t geometry_task_shader, DrawFn&& draw_one) {
    const bool sort_active = depth_only_pass || (has_depth && opaque_color_sort_enabled());
    if (!sort_active || list.commands.size() <= 1u) {
        for (const upstream::RenderDrawCommand& draw : list.commands)
            draw_one(draw, nullptr);
        return;
    }
    const auto classify_opaque_draw = [&](const upstream::RenderDrawCommand& draw) -> OpaqueSortClass {
        const upstream::RenderItem& item = draw.item;
        if (item.direct || item.transmissive || item.skybox_mode ||
            item.bucket == upstream::RenderBucket::alpha_blend ||
            item.topology != MeshTopology::triangles) {
            return {};
        }
        const MaterialRecord* material = handle_find(engine.materials, item.material);
        if (item.material_kind == upstream::RenderMaterialKind::shader) {
            const upstream::ShaderVariantInfo& info =
                upstream::shader_variant_info(item.shader_variant);
            if (!info.depth_write || (material && !material->shader_depth_write) ||
                info.alpha_blending || info.additive_blending || info.blend.has_value() ||
                info.topology != upstream::ShaderTopology::triangle_list) {
                return {};
            }
            const DepthCompare compare =
                shadow_pass ? DepthCompare::greater_equal
                            : info.depth_compare.value_or(fallback_compare);
            const int dir = depth_compare_sign(compare);
            if (dir == 0)
                return {};
            const bool has_bias = info.depth_bias != 0 || info.depth_bias_slope_scale != 0.0f;
            if (has_bias) {
                if (depth_only_pass)
                    return {};
                // Depth-biased opaque shader draws (e.g. polygon-offset decals/paths) stay
                // after solid & cutout geometry in exact original relative order.
                return {dir, 2u};
            }
            const bool is_cutout =
                info.alpha_testing || item.alpha_to_coverage ||
                pipeline_kind_wants_a2c(draw.pipeline) ||
                (material &&
                 (material->shader_alpha_testing || material->alpha_to_coverage ||
                  material->alpha_mode == MaterialAlphaMode::mask ||
                  (material->has_alpha_cutoff && material->alpha_cutoff > 0.0f) ||
                  (material->shader_alpha_cutoff != nullptr &&
                   material->shader_alpha_cutoff(*material) > 0.0)));
            if (is_cutout)
                return {dir, 1u};
            return {dir, 0u, info.has_no_discard_variant ? material : nullptr};
        }
        if (pipeline_kind_traits(draw.pipeline).transparent)
            return {};
#if BBLITE_NODE_VARIANTS > 0
        if (item.material_kind == upstream::RenderMaterialKind::node &&
            item.shader_variant < upstream::node_variants.size() &&
            upstream::node_variants[item.shader_variant].alpha_blending) {
            return {};
        }
#endif
        const int dir = depth_compare_sign(fallback_compare);
        if (dir == 0)
            return {};
        const bool is_cutout =
            item.alpha_to_coverage || item.bucket == upstream::RenderBucket::alpha_mask ||
            (material && (material->alpha_to_coverage ||
                          material->alpha_mode == MaterialAlphaMode::mask ||
                          (material->has_alpha_cutoff && material->alpha_cutoff > 0.0f)));
        return {dir, static_cast<std::uint8_t>(is_cutout ? 1u : 0u)};
    };

    auto& run = state.sorted_draw_order;
    run.clear();
    bool has_run = false;
    double run_order = 0.0;
    int run_dir = 0;
    bool run_resolved_stage_blocks = false;

    const auto flush_run = [&]() {
        if (run_resolved_stage_blocks) {
            // A guard evaluation rewrote a cached stage block without pushing it, so a pointer
            // pushed earlier in the pass no longer vouches for that block's bytes.
            for (auto& stage : state.pass_uniforms.stages)
                stage.immutable_ptr.fill(nullptr);
            run_resolved_stage_blocks = false;
        }
        if (run.size() > 1u) {
            std::sort(run.begin(), run.end(),
                      [](const GpuState::SortedDrawEntry& a, const GpuState::SortedDrawEntry& b) {
                          if (a.tier != b.tier)
                              return a.tier < b.tier;
                          // Preserve exact original relative order among depth-biased draws.
                          if (a.tier == 2u)
                              return a.cmd_index < b.cmd_index;
                          if (a.depth_bucket != b.depth_bucket)
                              return a.depth_bucket < b.depth_bucket;
                          if (a.material_kind != b.material_kind)
                              return a.material_kind < b.material_kind;
                          if (a.resolved_variant != b.resolved_variant)
                              return a.resolved_variant < b.resolved_variant;
                          if (a.pipeline != b.pipeline)
                              return a.pipeline < b.pipeline;
                          if (a.material_value != b.material_value)
                              return a.material_value < b.material_value;
                          if (a.vertices != b.vertices)
                              return std::less<const SDL_GPUBuffer*>{}(a.vertices, b.vertices);
                          if (a.indices != b.indices)
                              return std::less<const SDL_GPUBuffer*>{}(a.indices, b.indices);
                          return a.cmd_index < b.cmd_index;
                      });
        }
        for (const GpuState::SortedDrawEntry& entry : run)
            draw_one(list.commands[entry.cmd_index], &entry);
        run.clear();
        has_run = false;
    };

    for (std::uint32_t idx = 0; idx < static_cast<std::uint32_t>(list.commands.size()); ++idx) {
        const upstream::RenderDrawCommand& draw = list.commands[idx];
        if (!upstream::render_item_draws_now(draw.item, engine) ||
            draw.item_index >= draw_meshes.size())
            continue;
        const OpaqueSortClass cls = classify_opaque_draw(draw);
        if (cls.depth_dir == 0) {
            if (has_run)
                flush_run();
            draw_one(draw, nullptr);
            continue;
        }
        if (has_run && (draw.item.order != run_order || cls.depth_dir != run_dir))
            flush_run();
        if (!has_run) {
            has_run = true;
            run_order = draw.item.order;
            run_dir = cls.depth_dir;
        }
        std::uint32_t resolved_variant = draw.item.shader_variant;
        std::uint32_t resolved_features = 0;
#if BBLITE_PBR_VARIANTS > 0
        if (draw.item.material_kind == upstream::RenderMaterialKind::pbr) {
            const std::size_t pv = pinned_variant_for_draw_cached(
                state.pinned_variant_cache, draw_context, engine, draw, geometry_task_shader);
            resolved_variant = pv == npos ? invalid_handle : static_cast<std::uint32_t>(pv);
        }
#endif
#if BBLITE_STANDARD_VARIANTS > 0
        if (draw.item.material_kind == upstream::RenderMaterialKind::standard) {
            StandardVariantKey standard_key{};
            const std::size_t sv = standard_variant_for_draw(
                draw_context, engine, draw, geometry_task_shader, &standard_key);
            resolved_variant = sv == npos ? invalid_handle : static_cast<std::uint32_t>(sv);
            resolved_features = standard_key.features;
        }
#endif
        // A shader draw that keeps its discarding fragment sorts with the cutouts, after the
        // solid draws that fill depth. A command with nothing to draw is left to the draw
        // loop, which decides whether it counts.
        std::uint8_t tier = cls.tier;
        std::optional<bool> use_no_discard;
        if (cls.guarded_material && sdl_command_draws_now(draw, engine, draw_meshes)) {
            std::optional<ShaderDrawMatrices> guard_draw_matrices;
            std::optional<ShaderPassMatrices> guard_pass_matrices;
            std::optional<ResolvedShaderStageBlock> guard_frag_block;
            use_no_discard = evaluate_shader_no_discard(
                state, draw_context, engine, draw.item, cls.guarded_material,
                shader_pass_matrices, nullptr, guard_draw_matrices, guard_pass_matrices,
                guard_frag_block);
            // A cache hit pushed as immutable and the unversioned scratch leave the cache as is.
            if (guard_frag_block && !guard_frag_block->immutable_hit &&
                cls.guarded_material->shader_uniforms)
                run_resolved_stage_blocks = true;
            if (!*use_no_discard)
                tier = 1u;
        }
        const GpuMesh& mesh = draw_meshes[draw.item_index];
        std::uint16_t depth_bucket = 0u;
        if (!shadow_pass && sort_view != nullptr && tier < 2u &&
            draw.item.mesh.value < engine.meshes.size()) {
            depth_bucket = compute_opaque_depth_bucket(
                engine, handle_at(engine.meshes, draw.item.mesh), mesh, *sort_view);
        }
        run.push_back({idx, static_cast<std::uint8_t>(draw.item.material_kind), tier,
                       depth_bucket, draw.pipeline, resolved_variant, resolved_features,
                       draw.item.material.value, mesh.vertices, mesh.indices, use_no_discard});
    }
    if (has_run)
        flush_run();
}
} // namespace

class SdlSceneRun {

    struct Resources {
        GpuState state;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        UiRmlRuntime* ui_runtime = nullptr;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        std::vector<SpritePass> sprite_passes;
        std::vector<SDL_GPUTexture*> sprite_render_textures;
        SceneSpritePass scene_sprite_pass;
        bool has_scene_sprite_pass = false;
        /** The scene's `renderable_version` the scene sprite pass follows. */
        std::uint64_t scene_sprite_renderable_version = 0;
#endif
        ~Resources() {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
            destroy_ui_rml_runtime(ui_runtime);
#endif
#if BBLITE_HAS_SPRITE_RENDERER
            if (has_scene_sprite_pass)
                release_scene_sprite_pass(state.device, scene_sprite_pass);
            for (SpritePass& pass : sprite_passes)
                release_sprite_pass(state.device, pass);
            for (SDL_GPUTexture* texture : sprite_render_textures)
                if (texture)
                    SDL_ReleaseGPUTexture(state.device, texture);
#endif
            release(state);
        }
    };

    /**
     * The one-shot `[cpu][frame0-enc]` breakdown of `frame == 0`'s `uploaded -> encoded`
     * interval under `BBLITE_CPU_PROFILE=1`. Each instant is billed to the innermost open
     * phase, so the phases sum to that frame's `enc_ms`; the `Frame0EncodeDetail` fields
     * that follow them are parts of those phases, not further terms of the sum. A
     * `[cpu][frame0-thin-sync]` line then splits `thin_sync_ms` into `SDL_CreateGPUBuffer`
     * (`create_buf_ms`), the staging of the created buffers' first contents (`fill_ms`) and of
     * their writes (`write_ms`), and the pinned synchronization around them (`other_ms`).
     */
    class Frame0EncodeProfile {
    public:
        enum Phase : std::uint8_t {
            other,
            fg_tex,
            shadows,
            cookies,
            compute_prefix,
            external,
            vol_fog,
            draw,
            effects,
            ui,
            phase_count,
        };

        /** Bills the time until the scope closes to `phase`. */
        [[nodiscard]] auto scope(Phase phase) noexcept { return phases_.scope(phase); }

        /** Opens the interval at the frame's `uploaded` stamp. */
        void begin(double uploaded, Frame0EncodeDetails& details) noexcept {
            start_ = uploaded;
            phases_.begin(uploaded);
            details.begin(uploaded);
        }

        /** Closes the interval at the frame's `encoded` stamp and prints its one line. */
        void finish(double encoded, Frame0EncodeDetails& details) {
            if (!phases_.finish(encoded))
                return;
            details.finish(encoded);
            std::fprintf(stderr,
                         "[cpu][frame0-enc] total_ms=%.3f fg_tex_ms=%.3f shadows_ms=%.3f "
                         "cookies_ms=%.3f compute_prefix_ms=%.3f external_ms=%.3f vol_fog_ms=%.3f "
                         "draw_ms=%.3f effects_ms=%.3f ui_ms=%.3f other_ms=%.3f "
                         "thin_sync_ms=%.3f thin_cull_ms=%.3f mat_bind_ms=%.3f\n",
                         encoded - start_, phases_.ms(fg_tex), phases_.ms(shadows),
                         phases_.ms(cookies), phases_.ms(compute_prefix), phases_.ms(external),
                         phases_.ms(vol_fog), phases_.ms(draw), phases_.ms(effects),
                         phases_.ms(ui), phases_.ms(other),
                         details.ms(Frame0EncodeDetail::thin_sync),
                         details.ms(Frame0EncodeDetail::thin_cull),
                         details.ms(Frame0EncodeDetail::mat_bind));
            const SdlStorageWriteProfile& writes = details.thin_sync_writes();
            std::fprintf(stderr,
                         "[cpu][frame0-thin-sync] calls=%u create_buf_n=%u create_buf_ms=%.3f "
                         "write_n=%u write_ms=%.3f staged_bytes=%llu folded_n=%u fill_ms=%.3f "
                         "write_bytes=%llu zeroed_bytes=%llu other_ms=%.3f\n",
                         writes.calls, writes.create_count, writes.create_ms, writes.write_count,
                         writes.write_ms, static_cast<unsigned long long>(writes.staged_bytes),
                         writes.folded_count, writes.fill_ms,
                         static_cast<unsigned long long>(writes.write_bytes),
                         static_cast<unsigned long long>(writes.zeroed_bytes),
                         details.ms(Frame0EncodeDetail::thin_sync) - writes.create_ms -
                             writes.fill_ms - writes.write_ms);
        }

    private:
        double start_ = 0.0;
        SdlExclusiveStopwatch<Phase, phase_count> phases_;
    };

    /** The frame-0 encode phase a frame task's encoding is billed to. */
    static Frame0EncodeProfile::Phase frame0_task_phase(const FrameTaskRecord& task) noexcept {
        switch (task.kind) {
        case FrameTaskKind::render:
            return task.render.shadow_generator.value != invalid_handle
                       ? Frame0EncodeProfile::shadows
                       : Frame0EncodeProfile::draw;
        case FrameTaskKind::geometry:
        case FrameTaskKind::linear_transparent:
            return Frame0EncodeProfile::draw;
        case FrameTaskKind::linear_after_opaque:
        case FrameTaskKind::volumetric_fog_dust:
            return Frame0EncodeProfile::vol_fog;
        default:
            return Frame0EncodeProfile::effects;
        }
    }

    struct State : FrameSession {
        const bool cpu_profile = environment_variable("BBLITE_CPU_PROFILE") == "1";
        CpuStartupMark cpu_startup_mark{cpu_profile, "sdl"};
        Frame0EncodeProfile frame0_enc;
        const std::vector<std::shared_ptr<Scene>> active_registered_scenes =
            composited_scenes(engine);
        const std::shared_ptr<Scene> active_scene = active_registered_scenes.front();
        Scene& scene = *active_scene;
        Resources resources;
        SDL_GPUTextureFormat swapchain_format = SDL_GPU_TEXTUREFORMAT_INVALID;
#if BBLITE_RENDERER_TRANSMISSION
        bool transmission_enabled = false;
#else
        static constexpr bool transmission_enabled = false;
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
        bool volumetric_fog_enabled = false;
#else
        static constexpr bool volumetric_fog_enabled = false;
#endif
        /** The application realm's presentation endpoint, bound for the run; null in a window. */
        OffscreenRun* offscreen = nullptr;
        SdlFramePresentation presentation;
        SdlGpuPassProfiler gpu_pass_profiler;
        SdlSceneDrawProfile scene_draw_profile;
        upstream::RenderPlan render_plan;
        std::vector<upstream::RenderPlan> overlay_plans;
        std::vector<std::uint64_t> overlay_topology_versions;
        std::vector<upstream::RenderDrawLists> task_draw_lists;
        std::uint64_t synced_render_topology_version = 0, synced_draw_list_epoch = 0;
        std::uint32_t synced_material_family_mask = 0;
        CameraPointerState pointer_state;
        SurfaceCameraPointerState surface_pointer_state;
        CameraTraceState camera_trace_state;
        // Each pass's view-projection and scene blocks, which a camera-less
        // pass keeps.
        RetainedSceneBlocks pass_blocks;
#if BBLITE_HAS_PICKING
#if BBLITE_HAS_BILLBOARDS
        BillboardPickContributor billboard_pick;
#endif
        std::optional<PickHookGuard> pick_hook_guard;
#endif
        std::optional<GpuBufferUploadBatch> frame_buffer_uploads;
#if BBLITE_DEVICE_RECOVERY
        std::optional<DrawCountScope> draw_count_scope;
#endif
        explicit State(Engine& target) : FrameSession(target) {}
    } data_;

    struct Frame {
        // Keep construction explicit while optional inspects this nested type.
        Frame() {}
        bool yield_when_skipped = false, graph = false;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        const UiRenderFrame* ui_frame = nullptr;
        SDL_GPUTexture* present_swapchain = nullptr;
#endif
        SdlGpuCommand command{nullptr};
        SDL_GPUTexture* swapchain = nullptr;
        Uint32 width = 0, height = 0;
        double start = 0, delta_ms = 0, updated = 0, uploaded = 0, acquired = 0, encoded = 0,
               submitted = 0;
        // `capture_frame` renders the frame readable, which every frame does
        // while a screenshot waits; `capture_save` saves it.
        bool capture_ready = false, capture_frame = false, capture_save = false,
             capture_ids = false, capture_clusters = false, topology_updated = false;
        PixelViewport surface_extent{};
        CameraPassMatrices frame_camera{};
        ShaderPassMatrices frame_pass_matrices{};
        SDL_GPUTexture* capture_texture = nullptr;
        SDL_GPUTexture* visible_color = nullptr;
        bool swapchain_opaque = false;
#if BBLITE_FRAME_POST_SUBMIT
        std::optional<FramePostSubmitScope> post_submit;
#endif
    };
    std::optional<Frame> frame_;
    /** The last frame's readable image while a screenshot waits: what a stopped engine hands it. */
    struct FrozenCapture {
        SDL_GPUTexture* texture = nullptr;
        Uint32 width = 0, height = 0;
    } frozen_capture_;

    /** The frame `prepare` opened; every later stage records into it. */
    Frame& current_frame() {
        if (!frame_)
            throw std::logic_error("SDL_GPU scene stage ran outside an acquired frame.");
        return *frame_;
    }

    /** The run scene's `scene_camera`. */
    CameraRecord* active_camera() { return scene_camera(data_.engine, data_.scene); }

#if BBLITE_SHADOW_RECEIVERS
    /** Populate shadow generator caster task draw lists before draw-list rebuilds. */
    void refresh_active_shadow_task_meshes() {
        for (const std::shared_ptr<Scene>& active_scene : data_.active_registered_scenes) {
            if (!active_scene)
                continue;
            for_each_shadow_generator(
                *active_scene, data_.engine,
                [&](ShadowGeneratorHandle handle, LightHandle, std::size_t) {
                    refresh_shadow_task_meshes(data_.engine, handle, false);
                });
        }
    }
#endif

    /**
     * Enqueue frame-graph, compute, shadow, SSR, and volumetric-fog pipeline builds
     * for parallel compilation alongside mesh draw pipelines (`setup()` and `frame=0`
     * topology updates).
     */
    void collect_extra_pipeline_jobs(
        [[maybe_unused]] std::vector<std::function<void()>>& extra_pipeline_jobs,
        [[maybe_unused]] bool include_disabled = false) {
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] const auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] const auto swapchain_format = data_.swapchain_format;
#if BBLITE_HAS_EFFECT_TASK || BBLITE_DEPTH_RESOLVE_TASK || BBLITE_HAS_POST_PROCESS ||              \
    BBLITE_HAS_SCREEN_SPACE || BBLITE_HAS_SSAO
        // Pre-warm lazy frame-graph pipelines in parallel alongside mesh draw pipelines
        // via `extra_pipeline_jobs` so `frame=0` avoids serial D3D12 PSO compilation stalls.
        {
#if BBLITE_HAS_EFFECT_TASK
            struct EffectPipelineKey {
                std::uint32_t variant = 0;
                SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
                std::uint32_t samples = 1;
                bool operator==(const EffectPipelineKey&) const noexcept = default;
            };
            std::vector<EffectPipelineKey> queued_effects;
            const auto enqueue_effect = [&](std::uint32_t variant, SDL_GPUTextureFormat fmt,
                                            std::uint32_t samples) {
                if (fmt == SDL_GPU_TEXTUREFORMAT_INVALID)
                    return;
                const EffectPipelineKey key{variant, fmt, samples};
                if (std::find(queued_effects.begin(), queued_effects.end(), key) !=
                        queued_effects.end() ||
                    find_cached_effect_pipeline(state.effect_pipeline_cache, variant, fmt, samples))
                    return;
                queued_effects.push_back(key);
                const std::size_t slot = state.effect_pipeline_cache.size();
                state.effect_pipeline_cache.emplace_back();
                extra_pipeline_jobs.emplace_back([&state, slot, variant, fmt, samples] {
                    state.effect_pipeline_cache[slot] =
                        create_effect_pipeline_entry(state.device, variant, fmt, samples);
                });
            };
#endif
#if BBLITE_DEPTH_RESOLVE_TASK
            const auto enqueue_depth_resolve = [&](SDL_GPUTextureFormat fmt) {
                if (fmt == SDL_GPU_TEXTUREFORMAT_INVALID)
                    return;
                for (const auto& existing : state.depth_resolve_pipelines) {
                    if (existing.first == fmt)
                        return;
                }
                const std::size_t slot = state.depth_resolve_pipelines.size();
                state.depth_resolve_pipelines.emplace_back(
                    fmt, OwnedSdlPipeline{nullptr, {state.device}});
                extra_pipeline_jobs.emplace_back([&state, slot, fmt] {
                    state.depth_resolve_pipelines[slot].second =
                        build_depth_resolve_pipeline(state.device, fmt);
                });
            };
#endif
#if BBLITE_HAS_POST_PROCESS
            const auto enqueue_post_process = [&](const FrameTaskRecord& task) {
                const pal::TargetUser user = pal::task_target_user(task);
                for (const PostProcessPassOptions& pass : task.post_process.passes) {
                    if (pass.output_target.value >= engine.render_targets.size() ||
                        pass.output_target.value >= state.render_targets.size() ||
                        pass.shader_index >= upstream::post_process_shader_infos.size())
                        continue;
                    const RenderTargetRecord& output_record =
                        pal::resolve_render_target(engine, pass.output_target, user);
                    const std::uint32_t module_index =
                        upstream::post_process_shader_infos[pass.shader_index].module_index;
                    const SDL_GPUTextureFormat fmt =
                        output_record.swapchain
                            ? swapchain_format
                            : pal::resolve_gpu_target(engine, state.render_targets,
                                                      pass.output_target, user)
                                  .color_format;
                    if (fmt == SDL_GPU_TEXTUREFORMAT_INVALID)
                        continue;
                    const SDL_GPUSampleCount samples = target_sample_count(state, output_record);
                    const std::uint32_t alpha_mode = pass.alpha_mode;
                    const bool already = std::any_of(
                        state.post_process_programs.begin(), state.post_process_programs.end(),
                        [&](const GpuPostProcessProgram& program) {
                            return program.module_index == module_index && program.format == fmt &&
                                   program.samples == samples && program.alpha_mode == alpha_mode;
                        });
                    if (already)
                        continue;
                    const std::size_t slot = state.post_process_programs.size();
                    GpuPostProcessProgram placeholder;
                    placeholder.module_index = module_index;
                    placeholder.format = fmt;
                    placeholder.samples = samples;
                    placeholder.alpha_mode = alpha_mode;
                    state.post_process_programs.push_back(std::move(placeholder));
                    extra_pipeline_jobs.emplace_back(
                        [&state, slot, module_index, fmt, samples, alpha_mode] {
                            state.post_process_programs[slot] = build_sdl_gpu_post_process_program(
                                state.device, module_index, fmt, samples, alpha_mode);
                        });
                }
            };
#endif
#if BBLITE_HAS_SSAO
            bool ssao_queued = false;
#endif
            for (const std::shared_ptr<Scene>& active_scene : active_registered_scenes) {
                if (!active_scene || !active_scene->state)
                    continue;
                for (const TaskHandle handle : active_scene->frame_passes()) {
                    if (handle.value >= engine.frame_tasks.size())
                        continue;
                    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                    if (task.disposed || task.slot_retired ||
                        (!include_disabled && !frame_task_executes(task)))
                        continue;
#if BBLITE_HAS_EFFECT_TASK
                    if (task.kind == FrameTaskKind::effect &&
                        task.effect.effect.value < engine.effect_wrappers.size() &&
                        task.effect.target.value < engine.render_targets.size() &&
                        task.effect.target.value < state.render_targets.size()) {
                        const EffectWrapperRecord& wrapper =
                            handle_at(engine.effect_wrappers, task.effect.effect);
                        if (wrapper.variant < upstream::effect_variants.size()) {
                            const pal::TargetUser user = pal::task_target_user(task);
                            const RenderTargetRecord& target_record =
                                pal::resolve_render_target(engine, task.effect.target, user);
                            const GpuRenderTarget& effect_output = pal::resolve_gpu_target(
                                engine, state.render_targets, task.effect.target, user);
                            const SDL_GPUTextureFormat fmt = target_record.swapchain
                                                                 ? swapchain_format
                                                                 : effect_output.color_format;
                            const std::uint32_t samples =
                                gpu_sample_count_value(target_sample_count(state, target_record));
                            enqueue_effect(wrapper.variant, fmt, samples);
                        }
                        continue;
                    }
#endif
#if BBLITE_DEPTH_RESOLVE_TASK
                    if (task.kind == FrameTaskKind::depth_resolve &&
                        task.depth_resolve.target.value < state.render_targets.size()) {
                        enqueue_depth_resolve(
                            handle_at(state.render_targets, task.depth_resolve.target)
                                .depth_format);
                        continue;
                    }
                    if (task.kind == FrameTaskKind::msaa_resolve &&
                        task.msaa_resolve.resolve_depth &&
                        task.msaa_resolve.source_texture.value < engine.render_targets.size() &&
                        task.msaa_resolve.depth_target.value < state.render_targets.size()) {
                        const RenderTargetRecord& src_rec = pal::resolve_render_target(
                            engine, task.msaa_resolve.source_texture, pal::task_target_user(task));
                        if (target_sample_count(state, src_rec) != SDL_GPU_SAMPLECOUNT_1) {
                            enqueue_depth_resolve(
                                handle_at(state.render_targets, task.msaa_resolve.depth_target)
                                    .depth_format);
                        }
                        continue;
                    }
#endif
#if BBLITE_HAS_POST_PROCESS
                    if (task.kind == FrameTaskKind::post_process) {
                        enqueue_post_process(task);
                        continue;
                    }
#endif
#if BBLITE_HAS_SCREEN_SPACE
                    if (task.kind == FrameTaskKind::screen_space &&
                        task.screen_space.plan < upstream::screen_space_plan_infos.size()) {
                        const upstream::ScreenSpacePlanInfo& plan =
                            upstream::screen_space_plan_infos.at(task.screen_space.plan);
                        for (std::size_t pass_idx = 0; pass_idx < plan.pass_count; ++pass_idx) {
                            const std::uint32_t stage = plan.passes[pass_idx].stage;
                            const bool already = std::any_of(
                                state.screen_space_programs.begin(),
                                state.screen_space_programs.end(),
                                [&](const GpuScreenSpaceProgram& program) {
                                    return program.stage == stage;
                                });
                            if (already)
                                continue;
                            const std::size_t slot = state.screen_space_programs.size();
                            GpuScreenSpaceProgram placeholder;
                            placeholder.stage = stage;
                            state.screen_space_programs.push_back(std::move(placeholder));
                            extra_pipeline_jobs.emplace_back([&state, slot, stage] {
                                state.screen_space_programs[slot] =
                                    build_screen_space_program(state, stage);
                            });
                        }
#if BBLITE_HAS_POST_PROCESS
                        enqueue_post_process(task);
#endif
                        continue;
                    }
#endif
#if BBLITE_HAS_SSAO
                    if (task.kind == FrameTaskKind::ssao && !ssao_queued) {
                        prepare_ssao_pipeline_jobs(state, extra_pipeline_jobs);
                        ssao_queued = true;
                        continue;
                    }
#endif
                }
            }
        }
#endif
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
        {
            bool need_cull_no_color = false;
#if BBLITE_GPU_INSTANCE_COLORS
            bool need_cull_color = false;
#endif
            for (const MeshRecord& mesh : engine.meshes) {
                if (mesh.thin_instances && mesh.thin_instances->gpu_culling_enabled) {
                    need_cull_no_color = true;
#if BBLITE_GPU_INSTANCE_COLORS
                    if (mesh.thin_instances->colors || mesh.thin_instances->color_gpu_buffer)
                        need_cull_color = true;
#endif
                }
            }
            if (need_cull_no_color
#if BBLITE_GPU_INSTANCE_COLORS
                || need_cull_color
#endif
            ) {
                if (!state.thin_cull)
                    state.thin_cull.reset(new GpuThinCullState(state.device));
                GpuThinCullState& cull_state = *state.thin_cull;
                if (need_cull_no_color && !cull_state.pipeline_no_color) {
                    extra_pipeline_jobs.emplace_back([&cull_state] {
                        static_cast<void>(
                            bbl::pal::sdl_scene::detail::thin_cull_pipeline(cull_state, false));
                    });
                }
#if BBLITE_GPU_INSTANCE_COLORS
                if (need_cull_color && !cull_state.pipeline_color) {
                    extra_pipeline_jobs.emplace_back([&cull_state] {
                        static_cast<void>(
                            bbl::pal::sdl_scene::detail::thin_cull_pipeline(cull_state, true));
                    });
                }
#endif
            }
        }
#endif
#if BBLITE_COMPUTE_FRAME_GRAPH
        {
            struct ComputePrewarmKey {
                std::string artifact;
                std::string entry_point;
                bool operator==(const ComputePrewarmKey&) const noexcept = default;
            };
            std::vector<std::pair<ComputePrewarmKey, std::vector<std::shared_ptr<ComputeShader>>>>
                compute_groups;
            std::unordered_set<const ComputeShader*> seen_compute_shaders;
            for (const std::shared_ptr<Scene>& active_scene : active_registered_scenes) {
                if (!active_scene || !active_scene->state)
                    continue;
                for (const TaskHandle handle : active_scene->frame_passes()) {
                    if (handle.value >= engine.frame_tasks.size())
                        continue;
                    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                    if (task.disposed || task.slot_retired || task.kind != FrameTaskKind::compute ||
                        !task.compute || task.compute->disposed)
                        continue;
                    if (!include_disabled &&
                        (!frame_task_executes(task) || !task.compute->execution_enabled))
                        continue;
                    for (const auto& dispatch : task.compute->dispatches) {
                        if (!dispatch || (!include_disabled && !dispatch->enabled))
                            continue;
                        const auto& shader = dispatch->shader;
                        if (!shader || shader->destroyed || shader->pipeline ||
                            shader->artifact.empty() || shader->entry_point.empty() ||
                            !shader->device || shader->device->device_identity() != state.device)
                            continue;
                        if (!seen_compute_shaders.insert(shader.get()).second)
                            continue;
                        ComputePrewarmKey key{shader->artifact, shader->entry_point};
                        const auto found = std::find_if(
                            compute_groups.begin(), compute_groups.end(),
                            [&](const auto& entry) { return entry.first == key; });
                        if (found != compute_groups.end()) {
                            found->second.push_back(shader);
                        } else {
                            std::vector<std::shared_ptr<ComputeShader>> group;
                            group.push_back(shader);
                            compute_groups.emplace_back(std::move(key), std::move(group));
                        }
                    }
                }
            }
            for (auto& [key, group] : compute_groups) {
                SDL_GPUDevice* device = state.device;
                extra_pipeline_jobs.emplace_back([device, artifact = std::move(key.artifact),
                                                  entry_point = std::move(key.entry_point),
                                                  shaders = std::move(group)] {
                    auto built = load_sdl_gpu_compute_pipeline(device, artifact, entry_point);
                    for (const auto& shader : shaders) {
                        if (!shader->destroyed && !shader->pipeline)
                            shader->pipeline = built;
                    }
                });
            }
        }
#endif
        if (!state.depth_copy_pipeline &&
            std::strcmp(SDL_GetGPUDeviceDriver(state.device), "metal") == 0) {
            const bool needs_depth_copy = std::any_of(
                state.render_targets.begin(), state.render_targets.end(),
                [](const GpuRenderTarget& rt) { return rt.depth_copy != nullptr; });
            if (needs_depth_copy) {
                extra_pipeline_jobs.emplace_back([&state] {
                    state.depth_copy_pipeline = build_metal_depth_copy_pipeline(state.device);
                });
            }
        }
#if BBLITE_HAS_BILLBOARDS
        {
            std::vector<BillboardPipelineKey> queued_billboards;
            const auto enqueue_billboard = [&](BillboardSystemHandle handle) {
                if (handle.value >= engine.billboard_systems.size())
                    return;
                const BillboardSystemRecord& rec = handle_at(engine.billboard_systems, handle);
                if (rec.atlas.value >= engine.sprite_atlases.size())
                    return;
                const BillboardDrawPlan plan =
                    billboard_draw_plan(rec, gpu_sample_count_value(state.sample_count));
                BillboardPipelineKey key =
                    make_billboard_pipeline_key(plan, rec.blend, rec.add_pass_blend,
                                                state.frame_color_format, state.depth_format,
                                                state.sample_count);
                if (std::find(queued_billboards.begin(), queued_billboards.end(), key) !=
                        queued_billboards.end() ||
                    find_cached_billboard_pipeline(state.billboard_pipeline_cache, key)) {
                    return;
                }
                queued_billboards.push_back(key);
                const std::size_t slot = state.billboard_pipeline_cache.size();
                state.billboard_pipeline_cache.emplace_back();
                extra_pipeline_jobs.emplace_back([&state, slot, key = std::move(key)] {
                    state.billboard_pipeline_cache[slot] =
                        create_billboard_pipeline_entry(state.device, key);
                });
            };
            if (include_disabled) {
                for (std::uint32_t i = 0; i < engine.billboard_systems.size(); ++i)
                    enqueue_billboard(BillboardSystemHandle{i});
            } else if (data_.scene.state) {
                for (const BillboardSystemHandle handle : data_.scene.state->billboard_renderables)
                    enqueue_billboard(handle);
            }
        }
#endif
#if BBLITE_RENDER_TASK_TRANSMISSION
        prepare_task_transmission_pipeline_jobs(state, engine, extra_pipeline_jobs,
                                                include_disabled);
#endif
#if BBLITE_SHADOW_RECEIVERS && BBLITE_SHADOWS_ESM
        prepare_esm_blur_pipeline_jobs(state, engine, extra_pipeline_jobs);
#endif
#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
        prepare_ssr_pipeline_jobs(state, engine, extra_pipeline_jobs, include_disabled);
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
        prepare_volumetric_fog_pipeline_jobs(state, engine, active_registered_scenes,
                                             extra_pipeline_jobs, include_disabled);
#endif
#if BBLITE_LIGHT_COOKIES
        prepare_light_cookie_pipeline_jobs(state, engine, active_registered_scenes,
                                           extra_pipeline_jobs, include_disabled);
#endif
    }

    /**
     * Pre-create render-thread frame-0 textures, samplers, buffers, static effect passes,
     * and billboard passes during `setup()` after `create_frame_graph_textures()` and
     * `draw-pipelines` so `frame == 0` `encode()` avoids synchronous resource creation
     * and upload stalls. Nothing here runs application code: external renderables bind
     * (`ExternalRenderablePass::follow`) on their first frame.
     */
    void prewarm_frame0_resources([[maybe_unused]] std::uint32_t fg_width,
                                  [[maybe_unused]] std::uint32_t fg_height) {
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] const auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] const auto swapchain_format = data_.swapchain_format;
#if BBLITE_HAS_BILLBOARDS
        sync_billboard_passes(state.device, engine, data_.scene, state.billboard_passes,
                              state.billboard_renderable_version, state.frame_color_format,
                              state.depth_format, state.sample_count,
                              &state.billboard_pipeline_cache);
#endif
#if BBLITE_HAS_EFFECT_TASK
        {
            SdlEffectImageUploadBatch effect_uploads(state.device);
            for (const std::shared_ptr<Scene>& active_scene : active_registered_scenes) {
                if (!active_scene || !active_scene->state)
                    continue;
                for (const TaskHandle handle : active_scene->frame_passes()) {
                    if (handle.value >= engine.frame_tasks.size())
                        continue;
                    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                    if (task.disposed || task.slot_retired || task.kind != FrameTaskKind::effect ||
                        !frame_task_executes(task))
                        continue;
                    if (task.effect.effect.value >= engine.effect_wrappers.size() ||
                        task.effect.target.value >= engine.render_targets.size() ||
                        task.effect.target.value >= state.render_targets.size() ||
                        engine.render_targets[task.effect.target.value].retired)
                        continue;
                    if (state.effect_tasks.size() < engine.frame_tasks.size())
                        state.effect_tasks.resize(engine.frame_tasks.size());
                    EffectPass& pass = handle_at(state.effect_tasks, handle);
                    if (pass.pipeline_handle())
                        continue;
                    const EffectWrapperRecord& wrapper =
                        handle_at(engine.effect_wrappers, task.effect.effect);
                    if (wrapper.variant >= upstream::effect_variants.size())
                        continue;
                    const pal::TargetUser user = pal::task_target_user(task);
                    const RenderTargetRecord& target_record =
                        pal::resolve_render_target(engine, task.effect.target, user);
                    const GpuRenderTarget& effect_output = pal::resolve_gpu_target(
                        engine, state.render_targets, task.effect.target, user);
                    const SDL_GPUTextureFormat fmt =
                        target_record.swapchain ? swapchain_format : effect_output.color_format;
                    const std::uint32_t samples =
                        gpu_sample_count_value(target_sample_count(state, target_record));
                    std::shared_ptr<const EffectPipelineEntry> compiled =
                        find_cached_effect_pipeline(state.effect_pipeline_cache, wrapper.variant,
                                                    fmt, samples);
                    if (!compiled || !effect_pass_bindings_ready(wrapper, *compiled))
                        continue;
                    pass = create_effect_pass_from_pipeline(state.device, engine,
                                                            task.effect.effect, std::move(compiled),
                                                            &effect_uploads);
                }
            }
            effect_uploads.submit();
        }
#endif
#if BBLITE_HAS_SSAO
        prewarm_ssao_resources(state, engine, state.frame_graph_width, state.frame_graph_height);
#endif
#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
        prewarm_ssr_resources(state, engine, state.frame_graph_width, state.frame_graph_height);
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
        prewarm_volumetric_fog_resources(state, engine, active_registered_scenes, fg_width,
                                         fg_height);
#endif
#if BBLITE_SHADOW_RECEIVERS
        prewarm_shadow_resources(state, engine);
#endif
#if BBLITE_RENDER_TASK_TRANSMISSION
        prewarm_task_transmissions(state, engine);
#endif
#if BBLITE_LIGHT_COOKIES
        prewarm_light_cookie_resources(state, engine, data_.scene);
#endif
#if BBLITE_EXTERNAL_RENDERABLES
        // The staging the renderables' first queue writes and zero fills copy from, on the
        // WebGPU device the application already made.
        if (auto* const webgpu = dynamic_cast<SdlWebGpuDevice*>(engine.webgpu_device.get());
            webgpu && webgpu->device_identity() == state.device &&
            std::any_of(active_registered_scenes.begin(), active_registered_scenes.end(),
                        [](const std::shared_ptr<Scene>& active_scene) {
                            return active_scene && active_scene->state &&
                                   !active_scene->state->external_renderables.empty();
                        })) {
            prewarm_sdl_webgpu_uploads(*webgpu->owner);
        }
#endif
    }

    /**
     * One empty command buffer, so the driver's first-submit initialization is `setup()`'s
     * rather than the first frame's.
     */
    void submit_warmup_command() {
        SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(data_.resources.state.device)};
        if (!command)
            gpu_error("SDL_AcquireGPUCommandBuffer warmup");
        if (!command.submit())
            gpu_error("SDL_SubmitGPUCommandBuffer warmup");
    }

    /** Every task's draw lists, or only those of `only`. */
    void rebuild_task_draw_lists(const std::vector<TaskHandle>* only = nullptr) {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;
        [[maybe_unused]] auto& task_draw_lists = data_.task_draw_lists;

        task_draw_lists.resize(engine.frame_tasks.size());
        if (!only) {
            for (upstream::RenderDrawLists& lists : task_draw_lists) {
                lists = {};
            }
        }
        for (std::size_t layer = 0; layer < data_.active_registered_scenes.size(); ++layer) {
            const Scene& task_scene = *data_.active_registered_scenes[layer];
            const upstream::RenderPlan& task_plan =
                layer == 0 ? render_plan : overlay_plans[layer - 1];
            for (const TaskHandle handle : task_scene.frame_passes()) {
                if (handle.value >= engine.frame_tasks.size()) {
                    throw std::runtime_error("Scene frame task handle is invalid.");
                }
                if (only && std::find(only->begin(), only->end(), handle) == only->end())
                    continue;
                handle_at(task_draw_lists, handle) = record_task_draw_lists(
                    task_plan, engine, handle_at(engine.frame_tasks, handle));
            }
        }
        auto& state = data_.resources.state;
        retain_task_shader_textures(
            data_.active_registered_scenes, state.shared_shader_material_textures,
            [&](TaskHandle task) -> const upstream::RenderDrawLists& {
                return handle_at(task_draw_lists, task);
            },
            [&](MaterialHandle material) -> SharedShaderMaterialTextures& {
                return ensure_shader_material_textures(state, engine, material);
            });
        prune_shared_shader_material_textures(state);
    }

    void capture_render_state() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& captures = data_.captures;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& width = current_frame().width;
        [[maybe_unused]] auto& height = current_frame().height;
        [[maybe_unused]] const auto& matrix = current_frame().frame_camera.view_projection;
        [[maybe_unused]] const auto& capture_ready = current_frame().capture_ready;

        if (capture_ready && !captures.render_capture_saved &&
            !frame_options.render_capture_path.empty()) {
            const CameraRecord* camera = active_camera();
            if (!camera) {
                throw std::runtime_error("The render capture records the active camera and the "
                                         "draws it projects; this scene has no active camera.");
            }
            write_render_capture(frame_options.render_capture_path, "sdl_gpu", scene, engine,
                                 *camera, render_plan, matrix, static_cast<int>(width),
                                 static_cast<int>(height), frame
#if BBLITE_HAS_TEXT
                                 ,
                                 &state.text->device->owner->capture
#elif BBLITE_NODE_GEOMETRY_VARIANTS > 0
                                 ,
                                 nullptr
#endif
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
                                 ,
                                 &state.node_capture.capture
#endif
            );
            captures.render_capture_saved = true;
        }
    }

    struct PipelinePrewarmDedup {
        struct Key {
            std::uint8_t family = 0;
            std::size_t variant = 0;
            std::uint32_t kind_arm = 0;
            bool clockwise = false;
            bool shadow_pass = false;
            std::uint32_t esm = invalid_handle;
            bool a2c = false;
            std::uint8_t caster = 0;
            std::size_t geometry_variant = 0;
            bool has_target = false;
            SDL_GPUTextureFormat color_fmt = SDL_GPU_TEXTUREFORMAT_INVALID;
            SDL_GPUTextureFormat depth_fmt = SDL_GPU_TEXTUREFORMAT_INVALID;
            SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;
            bool has_depth_compare = false;
            DepthCompare depth_compare{};
            bool operator==(const Key&) const noexcept = default;
        };
        struct KeyHash {
            std::size_t operator()(const Key& k) const noexcept {
                std::size_t h = static_cast<std::size_t>(k.family) * 0x9e3779b97f4a7c15ULL;
                const auto mix = [&h](std::size_t v) noexcept {
                    h ^= v + static_cast<std::size_t>(0x9e3779b97f4a7c15ULL) + (h << 6u) +
                         (h >> 2u);
                };
                mix(k.variant);
                mix(k.kind_arm);
                mix(static_cast<std::size_t>(k.clockwise) |
                    (static_cast<std::size_t>(k.shadow_pass) << 1u) |
                    (static_cast<std::size_t>(k.a2c) << 2u) |
                    (static_cast<std::size_t>(k.has_target) << 3u) |
                    (static_cast<std::size_t>(k.has_depth_compare) << 4u));
                mix(k.esm);
                mix(k.caster);
                mix(k.geometry_variant);
                mix(static_cast<std::size_t>(k.color_fmt));
                mix(static_cast<std::size_t>(k.depth_fmt));
                mix(static_cast<std::size_t>(k.samples));
                mix(static_cast<std::size_t>(k.depth_compare));
                return h;
            }
        };
        std::unordered_set<Key, KeyHash> seen;
    };

    /** True when the requested ShaderMaterial PSO is already compiled and cached. */
    [[nodiscard]] bool shader_pipeline_is_cached(std::uint32_t variant,
                                                 upstream::RenderPipelineKind kind,
                                                 const std::optional<ShaderTaskTarget>& target,
                                                 bool shadow_pass, bool no_discard) const {
        const auto& state = data_.resources.state;
        if (!state.shader_materials_enabled || variant >= state.shader_variant_count)
            return true;
        if (state.shader_variant_loaded[variant].load(std::memory_order_acquire) < 2)
            return false;
        const ShaderTaskPipeline& tp = state.shader_task_pipelines.at(variant);
        const std::size_t slot = shader_pipeline_slot(variant, kind.clockwise_front_face);
        if (target) {
            const bool effective_no_discard =
                no_discard && static_cast<bool>(tp.fragment_no_discard);
            SDL_GPUGraphicsPipeline* const ordinary =
                effective_no_discard ? state.shader_no_discard_pipelines.at(slot)
                                     : state.shader_pipelines.at(slot);
            SDL_GPUGraphicsPipeline* const a2c =
                effective_no_discard ? state.shader_no_discard_a2c_pipelines.at(slot)
                                     : state.shader_a2c_pipelines.at(slot);
            return tp.find_cached(*target, pipeline_kind_wants_a2c(kind), kind.clockwise_front_face,
                                  ordinary, a2c, effective_no_discard, nullptr) != nullptr;
        }
        if (shadow_pass) {
            const bool effective_no_discard =
                no_discard && tp.depth_only_fragment && static_cast<bool>(tp.fragment_no_discard);
            return (effective_no_discard ? state.shader_no_discard_shadow_pipelines.at(slot)
                                         : state.shader_shadow_pipelines.at(slot)) != nullptr;
        }
        if (!tp.vertex || !tp.fragment || tp.depth_only_fragment)
            return true;
        const bool effective_no_discard = no_discard && static_cast<bool>(tp.fragment_no_discard);
        const bool a2c = pipeline_kind_wants_a2c(kind);
        const auto& cache =
            effective_no_discard
                ? (a2c ? state.shader_no_discard_a2c_pipelines : state.shader_no_discard_pipelines)
                : (a2c ? state.shader_a2c_pipelines : state.shader_pipelines);
        return cache.at(slot) != nullptr;
    }

    void prepare_pipeline(const Scene& scene, const upstream::RenderDrawCommand& draw,
                          const FrameTaskRecord* task, std::vector<std::function<void()>>& pending,
                          PipelinePrewarmDedup* dedup = nullptr,
                          std::vector<std::uint32_t>* shader_variants_out = nullptr) {
        auto& state = data_.resources.state;
        const auto& engine = data_.engine;
        const auto ctx = resolve_prepared_pipeline_context(engine, draw, task);
        std::optional<ShaderTaskTarget> target;
        if (task && task->kind == FrameTaskKind::render && !ctx.shadow &&
            task->render.target.value < engine.render_targets.size() &&
            task->render.target.value < state.render_targets.size()) {
            const pal::TargetUser user = pal::task_target_user(*task);
            const auto& record = pal::resolve_render_target(engine, task->render.target, user);
            const auto& gpu =
                pal::resolve_gpu_target(engine, state.render_targets, task->render.target, user);
            const SDL_GPUTextureFormat color_fmt =
                record.has_color ? (record.swapchain ? data_.swapchain_format : gpu.color_format)
                                 : SDL_GPU_TEXTUREFORMAT_INVALID;
            SDL_GPUTextureFormat depth_fmt = SDL_GPU_TEXTUREFORMAT_INVALID;
            if (!record.has_color) {
                depth_fmt = record.has_depth ? gpu.depth_format : SDL_GPU_TEXTUREFORMAT_INVALID;
            } else if (task->render.depth.source == RenderTextureSource::geometry_depth) {
                depth_fmt = state.depth_format;
            } else {
                const RenderTargetHandle depth_handle = render_task_depth_target(task->render);
                if (depth_handle.value < state.render_targets.size()) {
                    const auto& pass_depth = handle_at(state.render_targets, depth_handle);
                    if (pass_depth.depth)
                        depth_fmt = pass_depth.depth_format;
                }
            }
            target = ShaderTaskTarget{color_fmt, depth_fmt, target_sample_count(state, record),
                                      record.depth_compare};
        }
        [[maybe_unused]] const auto samples =
            target ? std::optional<SDL_GPUSampleCount>{target->samples}
                   : std::optional<SDL_GPUSampleCount>{};
        const auto claim_key = [&](std::uint8_t family, std::size_t variant, bool a2c,
                                   std::uint8_t caster, std::size_t geometry_variant) -> bool {
            if (!dedup || ctx.geometry)
                return true;
            PipelinePrewarmDedup::Key key;
            key.family = family;
            key.variant = variant;
            key.kind_arm = static_cast<std::uint32_t>(ctx.kind.arm);
            key.clockwise = ctx.kind.clockwise_front_face;
            key.shadow_pass = ctx.shadow_pass;
            key.esm = ctx.esm;
            key.a2c = a2c;
            key.caster = caster;
            key.geometry_variant = geometry_variant;
            if (target) {
                key.has_target = true;
                key.color_fmt = target->color;
                key.depth_fmt = target->depth;
                key.samples = target->samples;
                if (target->depth_compare) {
                    key.has_depth_compare = true;
                    key.depth_compare = *target->depth_compare;
                }
            }
            return dedup->seen.insert(key).second;
        };
        prepare_scene_draw_pipeline(
            scene, engine, draw, ctx, pending,
            [&]([[maybe_unused]] auto&& prepare, [[maybe_unused]] std::size_t variant) {
#if BBLITE_PBR_VARIANTS > 0
                if (!claim_key(0, variant, draw.item.alpha_to_coverage, 0, 0))
                    return;
                prepare([&state, variant, kind = ctx.kind, geometry = ctx.geometry,
                         shadow_pass = ctx.shadow_pass, esm = ctx.esm, samples, target,
                         a2c = draw.item.alpha_to_coverage] {
                    static_cast<void>(pinned_variant_pipeline(
                        state, variant, kind, geometry, shadow_pass, esm, samples, target, a2c));
                });
#endif
            },
            [&]([[maybe_unused]] auto&& prepare, [[maybe_unused]] std::size_t variant) {
#if BBLITE_STANDARD_VARIANTS > 0
                if (!claim_key(1, variant, draw.item.alpha_to_coverage, 0, 0))
                    return;
                prepare([&state, variant, kind = ctx.kind, geometry = ctx.geometry,
                         shadow_pass = ctx.shadow_pass, esm = ctx.esm, samples, target,
                         a2c = draw.item.alpha_to_coverage] {
                    static_cast<void>(standard_variant_pipeline(
                        state, variant, kind, geometry, shadow_pass, esm, samples, target, a2c));
                });
#endif
            },
            [&]([[maybe_unused]] auto&& prepare, [[maybe_unused]] std::size_t variant,
                [[maybe_unused]] pal::NodeCasterKind caster,
                [[maybe_unused]] std::size_t geometry_variant) {
#if BBLITE_NODE_VARIANTS > 0
                if (!claim_key(2, variant, false, static_cast<std::uint8_t>(caster),
                               geometry_variant))
                    return;
                prepare([&state, variant, kind = ctx.kind, shadow_pass = ctx.shadow_pass,
#if BBLITE_NODE_SHADOWS
                         caster,
#endif
                         esm = ctx.esm, geometry = ctx.geometry, geometry_variant, target] {
#if !BBLITE_NODE_SHADOWS
                    constexpr pal::NodeCasterKind caster = pal::NodeCasterKind::none;
#endif
                    static_cast<void>(node_variant_pipeline(state, variant, kind, shadow_pass,
                                                            caster, esm, geometry, geometry_variant,
                                                            target));
                });
#endif
            },
            [&](auto&& prepare, std::size_t variant) {
                const auto v = static_cast<std::uint32_t>(variant);
                const bool wants_a2c = pipeline_kind_wants_a2c(ctx.kind);
                const auto& shader_info = upstream::shader_variant_info(v);
                const bool uses_custom_fragment =
                    shader_info.depth_only_fragment ||
                    (!ctx.shadow_pass &&
                     (!target || target->color != SDL_GPU_TEXTUREFORMAT_INVALID));
                const auto enqueue_shader = [&](bool no_discard) {
                    const bool effective_nd =
                        no_discard && shader_info.has_no_discard_variant && uses_custom_fragment;
                    if (!claim_key(3, variant, wants_a2c, effective_nd ? 1u : 0u, 0))
                        return;
                    if (shader_pipeline_is_cached(v, ctx.kind, target, ctx.shadow_pass,
                                                  effective_nd))
                        return;
                    if (shader_variants_out && v < state.shader_variant_count &&
                        state.shader_variant_loaded[v].load(std::memory_order_acquire) < 2) {
                        shader_variants_out->push_back(v);
                    }
                    prepare([&state, v, kind = ctx.kind, target, shadow_pass = ctx.shadow_pass,
                             effective_nd] {
                        if (target) {
                            static_cast<void>(
                                shader_task_pipeline(state, v, kind, *target, effective_nd));
                        } else if (shadow_pass) {
                            static_cast<void>(ensure_shader_variant_shadow_pipeline(
                                state, v, kind.clockwise_front_face, effective_nd));
                        } else {
                            static_cast<void>(ensure_shader_variant_pipeline(
                                state, v, kind.clockwise_front_face, pipeline_kind_wants_a2c(kind),
                                effective_nd));
                        }
                    });
                };
                // Prewarm BOTH `.nodiscard` and regular PSOs in parallel whenever a variant has
                // runtime-guarded discards so neither `frame == 0` `onBind` uniform updates nor
                // later runtime fade transitions ever stall the render thread.
                if (shader_info.has_no_discard_variant && uses_custom_fragment) {
                    enqueue_shader(true);
                    if (shader_info.no_discard_guard_count > 0u)
                        enqueue_shader(false);
                } else {
                    enqueue_shader(false);
                }
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                // A culled draw of a staged variant on a task target draws through the
                // variant's staged pipeline, after the cull entry that runs its instance stage.
                if (target && shader_info.instance_stage.payload_count != 0u &&
                    draw.item.mesh.value < engine.meshes.size()) {
                    const auto& thin = handle_at(engine.meshes, draw.item.mesh).thin_instances;
                    if (thin && thin->gpu_culling_enabled) {
                        if (!state.thin_cull)
                            state.thin_cull.reset(new GpuThinCullState(state.device));
                        const auto enqueue_staged = [&](bool no_discard) {
                            const bool effective_nd = no_discard &&
                                                      shader_info.has_no_discard_variant &&
                                                      uses_custom_fragment;
                            if (!claim_key(4, variant, wants_a2c, effective_nd ? 1u : 0u, 0))
                                return;
                            if (thin_cull_stage_pipeline_is_cached(state, v, ctx.kind, *target,
                                                                   effective_nd))
                                return;
                            prepare([&state, v, kind = ctx.kind, target, effective_nd] {
                                if (SdlThinCullStageProgram* const program =
                                        ensure_thin_cull_stage_program(state, v)) {
                                    static_cast<void>(thin_cull_stage_pipeline(
                                        state, *program, kind, *target, effective_nd));
                                }
                            });
                        };
                        if (shader_info.has_no_discard_variant && uses_custom_fragment) {
                            enqueue_staged(true);
                            if (shader_info.no_discard_guard_count > 0u)
                                enqueue_staged(false);
                        } else {
                            enqueue_staged(false);
                        }
                    }
                }
#endif
            });
    }

    /**
     * Collects draw pipeline prewarm jobs across all registered layers, including disabled
     * tasks, hidden/zero-instance draws (`binding_updates` / `visibility_candidates`), and
     * shadow casters whose CSM static-cache task lists are refilled during `encode()`.
     */
    void collect_extended_draw_pipeline_jobs(std::vector<std::function<void()>>& jobs,
                                             PipelinePrewarmDedup& dedup,
                                             std::vector<std::uint32_t>& shader_variants_out,
                                             bool include_disabled_tasks,
                                             bool include_shadow_casters) {
        auto& engine = data_.engine;
        const auto visit_draw_lists = [&](const Scene& layer_scene,
                                          const upstream::RenderDrawLists& lists,
                                          const FrameTaskRecord* task) {
            for (const auto* bucket : {&lists.opaque, &lists.transparent}) {
                for (const auto* cmds :
                     {&bucket->commands, &bucket->binding_updates, &bucket->visibility_candidates}) {
                    for (const auto& draw : *cmds) {
                        if (!handle_find(engine.materials, draw.item.material))
                            continue;
                        prepare_pipeline(layer_scene, draw, task, jobs, &dedup,
                                         &shader_variants_out);
                    }
                }
            }
        };
        for (std::size_t layer = 0; layer < data_.active_registered_scenes.size(); ++layer) {
            const Scene& layer_scene = *data_.active_registered_scenes[layer];
            const upstream::RenderPlan& plan =
                layer == 0 ? data_.render_plan : data_.overlay_plans[layer - 1];
            const auto& passes = layer_scene.frame_passes();
            if (passes.empty()) {
                visit_draw_lists(layer_scene, plan.draw_lists, nullptr);
                continue;
            }
            for (const TaskHandle handle : passes) {
                if (handle.value >= engine.frame_tasks.size())
                    continue;
                const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                if (task.disposed || task.slot_retired)
                    continue;
                if (!include_disabled_tasks && !frame_task_executes(task))
                    continue;
                if (task.kind != FrameTaskKind::render && task.kind != FrameTaskKind::geometry)
                    continue;
                if (task.kind == FrameTaskKind::geometry &&
                    upstream::geometry_task_skips(geometry_pass_camera(engine, layer_scene)))
                    continue;
                if (handle.value < data_.task_draw_lists.size()) {
                    visit_draw_lists(layer_scene, handle_at(data_.task_draw_lists, handle), &task);
                }
            }
        }
#if BBLITE_SHADOW_RECEIVERS
        if (include_shadow_casters) {
            for (const ShadowGeneratorRecord& generator : engine.shadow_generators) {
                if (generator.caster_tasks.empty() || generator.caster_meshes.empty())
                    continue;
                const FrameTaskRecord* shadow_task = nullptr;
                for (const TaskHandle task_handle : generator.caster_tasks) {
                    if (task_handle.value >= engine.frame_tasks.size())
                        continue;
                    const FrameTaskRecord& candidate = handle_at(engine.frame_tasks, task_handle);
                    if (!candidate.disposed && !candidate.slot_retired &&
                        candidate.kind == FrameTaskKind::render) {
                        shadow_task = &candidate;
                        break;
                    }
                }
                if (!shadow_task)
                    continue;
                std::unordered_set<std::uint32_t> caster_mesh_ids;
                caster_mesh_ids.reserve(generator.caster_meshes.size());
                for (const MeshHandle mh : generator.caster_meshes)
                    caster_mesh_ids.insert(mh.value);
                for (std::size_t layer = 0; layer < data_.active_registered_scenes.size(); ++layer) {
                    const Scene& layer_scene = *data_.active_registered_scenes[layer];
                    const upstream::RenderPlan& plan =
                        layer == 0 ? data_.render_plan : data_.overlay_plans[layer - 1];
                    for (std::size_t idx = 0; idx < plan.items.size(); ++idx) {
                        const upstream::RenderItem& item = plan.items[idx];
                        if (!caster_mesh_ids.contains(item.mesh.value))
                            continue;
                        upstream::RenderDrawCommand cmd{};
                        cmd.item_index = static_cast<std::uint32_t>(idx);
                        cmd.item = item;
                        if (item.material_kind != upstream::RenderMaterialKind::shader) {
                            const auto snap = generator.caster_snapshots.find(item.mesh.value);
                            if (snap == generator.caster_snapshots.end() ||
                                !handle_find(engine.materials, snap->second.view))
                                continue;
                            cmd.item = upstream::bind_render_item(item, engine, snap->second.view);
                        } else if (!handle_find(engine.materials, item.material)) {
                            continue;
                        }
                        cmd.pipeline = upstream::render_pipeline_kind(cmd.item);
                        prepare_pipeline(layer_scene, cmd, shadow_task, jobs, &dedup,
                                         &shader_variants_out);
                    }
                }
            }
        }
#else
        static_cast<void>(include_shadow_casters);
#endif
    }

    [[nodiscard]] std::vector<std::function<void()>>
    build_shader_module_preload_jobs(std::vector<std::uint32_t>& variants) {
        auto& state = data_.resources.state;
        std::vector<std::function<void()>> module_jobs;
        if (!state.shader_materials_enabled || variants.empty())
            return module_jobs;
        std::vector<std::uint32_t> unique;
        unique.reserve(variants.size());
        std::unordered_set<std::uint32_t> seen;
        seen.reserve(variants.size());
        for (const std::uint32_t v : variants) {
            if (v >= state.shader_variant_count || !seen.insert(v).second)
                continue;
            if (state.shader_variant_loaded[v].load(std::memory_order_acquire) >= 2)
                continue;
            unique.push_back(v);
        }
        if (unique.empty())
            return module_jobs;
        preload_shader_variant_slots(state, unique);
        module_jobs.reserve(unique.size());
        for (const std::uint32_t v : unique) {
            module_jobs.emplace_back([&state, v] { ensure_shader_variant(state, v); });
        }
        return module_jobs;
    }

#if BBLITE_WORKERS && BBLITE_SHADOW_RECEIVERS
    std::size_t prewarm_task_handles(const Scene& layer_scene,
                                     std::span<const TaskHandle> handles) {
        if (handles.empty())
            return 0u;
        const auto& engine = data_.engine;
        std::vector<std::function<void()>> jobs;
        std::vector<std::uint32_t> shader_variants;
        PipelinePrewarmDedup dedup;
        for (const TaskHandle handle : handles) {
            if (handle.value >= engine.frame_tasks.size() ||
                handle.value >= data_.task_draw_lists.size())
                continue;
            const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
            if (task.disposed || task.slot_retired)
                continue;
            const auto& lists = handle_at(data_.task_draw_lists, handle);
            for (const auto* bucket : {&lists.opaque, &lists.transparent}) {
                for (const auto& draw : bucket->commands) {
                    if (!handle_find(engine.materials, draw.item.material))
                        continue;
                    prepare_pipeline(layer_scene, draw, &task, jobs, &dedup, &shader_variants);
                }
            }
        }
        const bool prev_track =
            std::exchange(data_.resources.state.track_frame0_lazy_pso, false);
        const SdlFrame0LazyPsoSink prev_sink =
            std::exchange(active_sdl_frame0_lazy_pso_sink(), SdlFrame0LazyPsoSink{});
        struct RestoreTrack {
            bool& flag;
            bool previous;
            SdlFrame0LazyPsoSink previous_sink;
            ~RestoreTrack() {
                flag = previous;
                active_sdl_frame0_lazy_pso_sink() = previous_sink;
            }
        } restore_track{data_.resources.state.track_frame0_lazy_pso, prev_track, prev_sink};
        auto module_jobs = build_shader_module_preload_jobs(shader_variants);
        if (!module_jobs.empty())
            run_parallel_native_jobs(std::move(module_jobs));
        const std::size_t job_count = jobs.size();
        if (!jobs.empty())
            run_parallel_native_jobs(std::move(jobs));
        return job_count;
    }
#endif

public:
    static constexpr FrameAcquirePhase acquire_phase = FrameAcquirePhase::before_update;
    explicit SdlSceneRun(Engine& engine) : data_(engine) {}
    bool keep_running() const { return data_.keep_running(); }
    void discard_frame() {
#if BBLITE_FRAME_POST_SUBMIT
        if (frame_ && frame_->post_submit)
            frame_->post_submit->unsubmitted();
#endif
        frame_.reset();
    }
    /**
     * A frozen frame (`conduct_frame`): the last frame's readable image is
     * the screenshot still waiting on it. Another capture, or a screenshot
     * with no frame drawn yet, draws the frame once more.
     */
    bool freeze() {
        return data_.freeze_frame(data_.offscreen, [this] {
            if (!frozen_capture_.texture)
                return false;
            auto& state = data_.resources.state;
            SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(state.device)};
            if (!command)
                gpu_error("SDL_AcquireGPUCommandBuffer frozen capture");
            save_texture_png(state.device, command, frozen_capture_.texture, data_.swapchain_format,
                             frozen_capture_.width, frozen_capture_.height,
                             data_.frame_options.screenshot_path);
            return true;
        });
    }
    bool yield_when_skipped() const { return frame_ && frame_->yield_when_skipped; }

    /** One frame, its storage-buffer writes staged with its uploads (`SdlStagedWrites`). */
    FrameOutcome conduct_staged_frame() {
        const SdlStagedStorageWrites staged{*data_.frame_buffer_uploads};
        const FrameOutcome outcome = conduct_frame(*this, data_.engine);
        SdlStagedWrites::submit_active();
        return outcome;
    }

    Iteration<bool> setup() {
        StartupWorkBudget startup_budget;
        if (data_.cpu_profile)
            boot_profile().report("setup_start");
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& cpu_startup_mark = data_.cpu_startup_mark;
        [[maybe_unused]] auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;
        [[maybe_unused]] auto& overlay_topology_versions = data_.overlay_topology_versions;
        [[maybe_unused]] auto& task_draw_lists = data_.task_draw_lists;
        [[maybe_unused]] auto& synced_render_topology_version =
            data_.synced_render_topology_version;
        [[maybe_unused]] auto& synced_draw_list_epoch = data_.synced_draw_list_epoch;
        [[maybe_unused]] auto& synced_material_family_mask = data_.synced_material_family_mask;
        [[maybe_unused]] auto& swapchain_format = data_.swapchain_format;
        [[maybe_unused]] auto& transmission_enabled = data_.transmission_enabled;
        [[maybe_unused]] auto& volumetric_fog_enabled = data_.volumetric_fog_enabled;
        [[maybe_unused]] auto& state = data_.resources.state;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.resources.ui_runtime;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& sprite_passes = data_.resources.sprite_passes;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& sprite_render_textures = data_.resources.sprite_render_textures;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& scene_sprite_pass = data_.resources.scene_sprite_pass;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& has_scene_sprite_pass = data_.resources.has_scene_sprite_pass;
#endif
        [[maybe_unused]] auto& id_buffer_path = data_.frame_options.id_buffer_path;
        [[maybe_unused]] auto& cluster_buffer_path = data_.frame_options.cluster_buffer_path;
#if BBLITE_HAS_PICKING && BBLITE_HAS_BILLBOARDS
        [[maybe_unused]] auto& billboard_pick = data_.billboard_pick;
#endif
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        reject_unsupported_frame_options(frame_options, "SDL_GPU",
                                         /*supports_single_sample=*/true,
                                         /*supports_copy_task=*/true);
        apply_animation_seek(frame_options, scene);

        offscreen = OffscreenRun::current();
        data_.presentation.open(offscreen, engine, frame_options.screenshot_path,
                                frame_device_options(frame_options), state);
        for (const SDL_GPUTextureFormat candidate : {
                 SDL_GPU_TEXTUREFORMAT_D32_FLOAT,
                 SDL_GPU_TEXTUREFORMAT_D24_UNORM,
             }) {
            if (SDL_GPUTextureSupportsFormat(state.device, candidate, SDL_GPU_TEXTURETYPE_2D,
                                             SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET |
                                                 SDL_GPU_TEXTUREUSAGE_SAMPLER)) {
                state.depth_format = candidate;
                break;
            }
        }
        swapchain_format =
#if BBLITE_OFFSCREEN_SURFACES
            offscreen ? sdl_offscreen_image_format :
#endif
                      SDL_GetGPUSwapchainTextureFormat(state.device, state.window);
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        ui_runtime = create_ui_rml_runtime(engine, state.window,
                                           static_cast<std::uint32_t>(engine.options.width),
                                           static_cast<std::uint32_t>(engine.options.height));
        state.ui_samples = sprite_ui_sdl_gpu_layer_samples(state.device, swapchain_format,
                                                           frame_options.page_ui_sample_count());
#endif
#if BBLITE_RENDERER_TRANSMISSION
        // The frame-graph path takes the main pass's else arm, where the
        // mid-pass scene-colour grab never runs. Upstream attaches transmission
        // only to render tasks (`_renderables`); a geometry-only frame graph
        // drops transmission without error, while render tasks still refuse.
        if (scene.transmission_enabled && scene.has_frame_passes()) {
            if (scene_has_render_frame_pass(engine, scene)) {
                throw std::runtime_error("transmission combined with frame-graph tasks is not "
                                         "implemented yet.");
            }
            transmission_enabled = false;
        } else {
            transmission_enabled = scene.transmission_enabled;
        }
#else
        // A tree that composes no transmission carries no grab path; the
        // remaining arms below fold to their plain side.

#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
        volumetric_fog_enabled = scene.volumetric_fog.has_value();
#endif
        [[maybe_unused]] const bool linear_scene_enabled =
            transmission_enabled || volumetric_fog_enabled;
        if (surface_sample_count(frame_options, engine.options.msaa_samples) >= 4 &&
            SDL_GPUTextureSupportsSampleCount(state.device, swapchain_format,
                                              SDL_GPU_SAMPLECOUNT_4) &&
            SDL_GPUTextureSupportsSampleCount(state.device, SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM,
                                              SDL_GPU_SAMPLECOUNT_4) &&
            SDL_GPUTextureSupportsSampleCount(
                state.device, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT, SDL_GPU_SAMPLECOUNT_4) &&
            SDL_GPUTextureSupportsSampleCount(state.device, SDL_GPU_TEXTUREFORMAT_R16_FLOAT,
                                              SDL_GPU_SAMPLECOUNT_4) &&
            SDL_GPUTextureSupportsSampleCount(state.device, state.depth_format,
                                              SDL_GPU_SAMPLECOUNT_4)) {
            state.sample_count = SDL_GPU_SAMPLECOUNT_4;
        }
        cpu_startup_mark("window-device");
        if (startup_budget.exhausted()) {
            co_yield false;
            startup_budget.resume();
        }
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
        const bool per_sample_image_processing =
            linear_scene_enabled && state.sample_count != SDL_GPU_SAMPLECOUNT_1;
        const auto load_stage_pair = [&](const std::string& stem, bool active) {
            return active ? std::pair{load_pinned_stage(state.device, stem + ".vert",
                                                        SDL_GPU_SHADERSTAGE_VERTEX),
                                      load_pinned_stage(state.device, stem + ".frag",
                                                        SDL_GPU_SHADERSTAGE_FRAGMENT)}
                          : std::pair<PinnedStage, PinnedStage>{};
        };
        auto [image_processing_vertex, image_processing_fragment] =
            load_stage_pair("image-processing", per_sample_image_processing);
        state.image_processing_params_slot =
            per_sample_image_processing ? stage_uniform_slot(image_processing_fragment.slots, "p")
                                        : -1;
        auto [image_processing_single_vertex, image_processing_single_fragment] =
            load_stage_pair("image-processing-single", linear_scene_enabled);
        state.image_processing_single_params_slot =
            linear_scene_enabled ? stage_uniform_slot(image_processing_single_fragment.slots, "p")
                                 : -1;
#endif
#if BBLITE_RENDERER_TRANSMISSION
        auto [grab_vertex, grab_fragment] = load_stage_pair(
            per_sample_image_processing ? "transmission-grab" : "transmission-grab-single",
            transmission_enabled);
#endif
        const upstream::RenderFeatures render_features =
            upstream::build_render_features(scene, engine);
        // The Standard family's reflection cubes still upload when the
        // family is present; its stages themselves are the composed
        // variant-std-* modules, loaded lazily per variant.
        const bool use_standard_material = render_features.standard_material;
        const bool use_no_color_material = render_features.no_color_material;
        const bool use_shader_shadow_material = std::any_of(
            render_features.shader_shadow_variants.begin(),
            render_features.shader_shadow_variants.end(), [](bool reached) { return reached; });
        const bool use_shader_materials = render_features.shader_material;
        state.depth_only_fragment_shader =
            use_no_color_material || use_shader_shadow_material ||
                    (use_shader_materials && scenes_run_frame_graphs(active_registered_scenes))
                ? load_shader(state.device, "depth-only.frag", SDL_GPU_SHADERSTAGE_FRAGMENT, 0, 0,
                              "mainFragment")
                : nullptr;
        if (use_shader_materials) {
            const std::uint32_t shader_variant_total = upstream::shader_variant_count();
            state.shader_vertex_slots.resize(shader_variant_total);
            state.shader_fragment_slots.resize(shader_variant_total);
            state.shader_fragment_no_discard_slots.resize(shader_variant_total);
            state.shader_vertex_texture_slots.resize(shader_variant_total);
            state.shader_fragment_texture_slots.resize(shader_variant_total);
            state.shader_fragment_no_discard_texture_slots.resize(shader_variant_total);
            state.shader_variant_loaded =
                std::make_unique<std::atomic<std::uint8_t>[]>(shader_variant_total);
            for (std::uint32_t i = 0; i < shader_variant_total; ++i)
                state.shader_variant_loaded[i].store(0, std::memory_order_relaxed);
            state.shader_variant_count = shader_variant_total;
        }
        auto id_fragment_shader =
            !id_buffer_path.empty()
                ? load_shader(state.device, "diagnostic-id.frag", SDL_GPU_SHADERSTAGE_FRAGMENT, 1,
                              1, "mainFragment")
                : nullptr;
        auto cluster_fragment_shader =
            !cluster_buffer_path.empty()
                ? load_shader(state.device, "diagnostic-cluster.frag", SDL_GPU_SHADERSTAGE_FRAGMENT,
                              1, 1, "mainFragment")
                : nullptr;

        std::array<SDL_GPUVertexBufferDescription,
#if BBLITE_GPU_INSTANCING
                   2
#else
                   1
#endif
                   >
            vertex_buffers{};
        vertex_buffers[0].slot = 0;
        vertex_buffers[0].pitch = sizeof(GpuVertex);
        vertex_buffers[0].input_rate = SDL_GPU_VERTEXINPUTRATE_VERTEX;
        // The shared diagnostic/shader vertex layout, at the locations it
        // declares; deformation appends integer joints/weights and
        // joints1/weights1 at 8-11 exactly like the Dawn backend.
#if BBLITE_GPU_DEFORMATION
        constexpr Uint32 base_attribute_count = 10;
#else
        constexpr Uint32 base_attribute_count = 6;
#endif
        std::array<SDL_GPUVertexAttribute,
#if BBLITE_GPU_INSTANCING
                   base_attribute_count + 4
#else
                   base_attribute_count
#endif
                   >
            attributes{};
        constexpr Uint32 attribute_count = static_cast<Uint32>(attributes.size());
        {
            Uint32 next = 0;
            const auto attribute = [&](Uint32 location, SDL_GPUVertexElementFormat format,
                                       std::size_t offset) {
                attributes[next++] =
                    SDL_GPUVertexAttribute{location, 0, format, static_cast<Uint32>(offset)};
            };
            attribute(0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT3, offsetof(GpuVertex, position));
            attribute(1, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT3, offsetof(GpuVertex, normal));
            attribute(2, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, offsetof(GpuVertex, tangent));
            attribute(3, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2, offsetof(GpuVertex, uv));
            attribute(5, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2, offsetof(GpuVertex, uv2));
            attribute(6, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, offsetof(GpuVertex, color));
#if BBLITE_GPU_DEFORMATION
            attribute(8, SDL_GPU_VERTEXELEMENTFORMAT_UINT4, offsetof(GpuVertex, joint_indices));
            attribute(9, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, offsetof(GpuVertex, weights));
            attribute(10, SDL_GPU_VERTEXELEMENTFORMAT_UINT4, offsetof(GpuVertex, joint_indices1));
            attribute(11, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, offsetof(GpuVertex, weights1));
#endif
            if (next != base_attribute_count) {
                throw std::logic_error("The shared stage's vertex table lost a lane.");
            }
        }
#if BBLITE_GPU_INSTANCING
        vertex_buffers[1].slot = 1;
        vertex_buffers[1].pitch = sizeof(std::array<float, 16>);
        vertex_buffers[1].input_rate = SDL_GPU_VERTEXINPUTRATE_INSTANCE;
        attributes[base_attribute_count] =
            SDL_GPUVertexAttribute{16, 1, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, 0};
        attributes[base_attribute_count + 1] =
            SDL_GPUVertexAttribute{17, 1, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, 16};
        attributes[base_attribute_count + 2] =
            SDL_GPUVertexAttribute{18, 1, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, 32};
        attributes[base_attribute_count + 3] =
            SDL_GPUVertexAttribute{19, 1, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, 48};
#endif
        SDL_GPUColorTargetDescription color_target{};
        color_target.format =
            linear_scene_enabled ? SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT : swapchain_format;
#if BBLITE_HAS_SPRITE_RENDERER
        // Sprite rendering contexts and their render targets may be created
        // by a before-render callback. Mirror all newly appended CPU records
        // in handle order both here and immediately after each callback run.
        sync_sdl_gpu_scene_sprites(state, engine, sprite_passes, sprite_render_textures,
                                   swapchain_format);
        sync_scene_sprite_pass(
            state.device, engine, scene, scene_sprite_pass, has_scene_sprite_pass,
            data_.resources.scene_sprite_renderable_version, sprite_render_textures,
            color_target.format, state.depth_format, state.sample_count);
#endif
        // Every material family and scene stage targets this frame attachment.
        state.frame_color_format = color_target.format;
#if BBLITE_HAS_SPLATS
        // One pass per cloud the scene registered, against the same
        // attachment and depth the scene's own draws use.
        for (const SplatMeshHandle splat : scene.splat_meshes) {
            state.splat_passes.push_back(create_splat_pass(state.device, engine, splat,
                                                           color_target.format, state.depth_format,
                                                           state.sample_count));
        }
#endif

        // Shared scene graphics pipeline base with no shaders bound: composed
        // material/shader/background pipelines set their own vertex and
        // fragment stages, and diagnostic ID/cluster pipelines load `diagnostic.vert`
        // lazily only when requested.
        SDL_GPUGraphicsPipelineCreateInfo pipeline_info{};
        pipeline_info.vertex_input_state = SDL_GPUVertexInputState{
            vertex_buffers.data(),
            static_cast<Uint32>(vertex_buffers.size()),
            attributes.data(),
            attribute_count,
        };
        pipeline_info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
        pipeline_info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
        pipeline_info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_BACK;
        pipeline_info.rasterizer_state.enable_depth_clip = true;
        pipeline_info.depth_stencil_state.compare_op =
            gpu_depth_compare(upstream::pinned_depth_compare);
        pipeline_info.depth_stencil_state.enable_depth_test = true;
        pipeline_info.depth_stencil_state.enable_depth_write = true;
        pipeline_info.multisample_state.sample_count = state.sample_count;
        pipeline_info.target_info.color_target_descriptions = &color_target;
        pipeline_info.target_info.num_color_targets = 1;
        pipeline_info.target_info.depth_stencil_format = state.depth_format;
        pipeline_info.target_info.has_depth_stencil_target = true;
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
        state.per_sample_image_processing = per_sample_image_processing;
        if (image_processing_vertex.shader && image_processing_fragment.shader) {
            state.image_processing_pipeline = create_fullscreen_pipeline(
                state.device, image_processing_vertex, image_processing_fragment, swapchain_format,
                "SDL_CreateGPUGraphicsPipeline image processing");
        }
        if (image_processing_single_vertex.shader && image_processing_single_fragment.shader) {
            state.image_processing_single_pipeline = create_fullscreen_pipeline(
                state.device, image_processing_single_vertex, image_processing_single_fragment,
                swapchain_format, "SDL_CreateGPUGraphicsPipeline image processing single");
        }
#endif
#if BBLITE_RENDERER_TRANSMISSION
        if (grab_vertex.shader && grab_fragment.shader) {
            state.transmission_grab_pipeline = create_fullscreen_pipeline(
                state.device, grab_vertex, grab_fragment, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                "SDL_CreateGPUGraphicsPipeline transmission grab");
        }
#endif
        if (use_shader_materials) {
            const std::uint32_t shader_variant_total = upstream::shader_variant_count();
            const std::size_t shader_slot_total = shader_pipeline_slot(shader_variant_total, false);
            state.shader_pipelines.resize(shader_slot_total, nullptr);
            state.shader_a2c_pipelines.resize(shader_slot_total, nullptr);
            state.shader_shadow_pipelines.resize(shader_slot_total, nullptr);
            state.shader_no_discard_pipelines.resize(shader_slot_total, nullptr);
            state.shader_no_discard_a2c_pipelines.resize(shader_slot_total, nullptr);
            state.shader_no_discard_shadow_pipelines.resize(shader_slot_total, nullptr);
            state.shader_task_pipelines.resize(shader_variant_total);
            state.shader_materials_enabled = true;
            state.shader_base_pipeline_info = pipeline_info;
            state.shader_base_color_target = color_target;
            state.shader_base_vertex_buffers.assign(vertex_buffers.begin(), vertex_buffers.end());
            state.shader_base_attributes.assign(attributes.begin(), attributes.end());
        }
        state.geometry_tasks.resize(engine.frame_tasks.size());
        if (scenes_run_frame_graphs(active_registered_scenes)) {
            auto blit_vertex_shader = load_shader(state.device, "blit.vert",
                                                  SDL_GPU_SHADERSTAGE_VERTEX, 0, 0, "mainVertex");
            auto blit_fragment_shader = load_shader(
                state.device, "blit.frag", SDL_GPU_SHADERSTAGE_FRAGMENT, 1, 0, "mainFragment");
            SDL_GPUColorTargetDescription blit_target{};
            blit_target.format = swapchain_format;
            SDL_GPUGraphicsPipelineCreateInfo blit_pipeline_info{};
            blit_pipeline_info.vertex_shader = blit_vertex_shader.get();
            blit_pipeline_info.fragment_shader = blit_fragment_shader.get();
            blit_pipeline_info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
            blit_pipeline_info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
            blit_pipeline_info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
            blit_pipeline_info.multisample_state.sample_count = SDL_GPU_SAMPLECOUNT_1;
            blit_pipeline_info.target_info.color_target_descriptions = &blit_target;
            blit_pipeline_info.target_info.num_color_targets = 1;
            state.blit_pipeline = create_sdl_gpu_graphics_pipeline(state.device, blit_vertex_shader,
                                                                   &blit_pipeline_info);
            if (!state.blit_pipeline) {
                gpu_error("SDL_CreateGPUGraphicsPipeline blit");
            }
            blit_pipeline_info.multisample_state.sample_count = state.sample_count;
            state.blit_msaa_pipeline = create_sdl_gpu_graphics_pipeline(
                state.device, blit_vertex_shader, &blit_pipeline_info);
            if (!state.blit_msaa_pipeline) {
                gpu_error("SDL_CreateGPUGraphicsPipeline blit MSAA");
            }
        }
        // One diagnostic pipeline per `DiagnosticPipeline`: back-culled at
        // either front face, or culling nothing. Load `diagnostic.vert` only
        // when diagnostic ID or cluster output is actually enabled.
        if (id_fragment_shader || cluster_fragment_shader) {
            auto diagnostic_vertex_shader =
                load_shader(state.device, "diagnostic.vert", SDL_GPU_SHADERSTAGE_VERTEX, 0,
                            mesh_world_uniform_slot + 1, "mainVertex",
#if BBLITE_GPU_DEFORMATION && BBLITE_GPU_MORPH_STORAGE
                            3);
#elif BBLITE_GPU_DEFORMATION
                            1);
#else
                            0);
#endif
            const auto create_diagnostic_pipelines =
                [&](SDL_GPUShader* fragment,
                    std::array<SDL_GPUGraphicsPipeline*, diagnostic_pipeline_count>& pipelines) {
                    SDL_GPUColorTargetDescription target{};
                    target.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
                    SDL_GPUGraphicsPipelineCreateInfo info = pipeline_info;
                    info.vertex_shader = diagnostic_vertex_shader.get();
                    info.fragment_shader = fragment;
                    info.multisample_state.sample_count = SDL_GPU_SAMPLECOUNT_1;
                    info.target_info.color_target_descriptions = &target;
                    for (std::size_t culling = 0; culling < diagnostic_pipeline_count; ++culling) {
                        const auto pipeline = static_cast<DiagnosticPipeline>(culling);
                        info.rasterizer_state.cull_mode =
                            pipeline == DiagnosticPipeline::double_sided ? SDL_GPU_CULLMODE_NONE
                                                                         : SDL_GPU_CULLMODE_BACK;
                        info.rasterizer_state.front_face =
                            gpu_front_face(pipeline == DiagnosticPipeline::back_clockwise);
                        pipelines[culling] = create_sdl_gpu_graphics_pipeline(
                            state.device, diagnostic_vertex_shader, &info);
                        if (!pipelines[culling])
                            gpu_error("SDL_CreateGPUGraphicsPipeline diagnostic id or cluster");
                    }
                };
            if (id_fragment_shader)
                create_diagnostic_pipelines(id_fragment_shader.get(), state.id_pipelines);
            if (cluster_fragment_shader)
                create_diagnostic_pipelines(cluster_fragment_shader.get(), state.cluster_pipelines);
        }
        color_target.blend_state = blend_state_from(transparent_blend);
        pipeline_info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_BACK;
        pipeline_info.depth_stencil_state.enable_depth_write = false;
#if BBLITE_PINNED_BACKGROUNDS
        // The background arms build over the pass state every scene
        // pipeline shares; their own buffers and textures upload beside the
        // material pipelines below.
        const SDL_GPUGraphicsPipelineCreateInfo background_base = pipeline_info;
        const SDL_GPUColorTargetDescription background_target = color_target;
#endif

#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
        image_processing_vertex.shader.reset();
        image_processing_fragment.shader.reset();
#endif
        id_fragment_shader.reset();
        cluster_fragment_shader.reset();

        SDL_GPUSamplerCreateInfo sampler_info{};
        sampler_info.min_filter = SDL_GPU_FILTER_LINEAR;
        sampler_info.mag_filter = SDL_GPU_FILTER_LINEAR;
        sampler_info.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_LINEAR;
        sampler_info.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
        sampler_info.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
        sampler_info.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
        sampler_info.max_lod = 1000.0f;
        state.sampler = SDL_CreateGPUSampler(state.device, &sampler_info);
        if (!state.sampler)
            gpu_error("SDL_CreateGPUSampler");
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDER_TASK_TRANSMISSION
        // Scene-color grab sampler mirrors Babylon Lite's
        // trilinear-anisotropic sampler: linear filters, repeat
        // addressing, and the shared anisotropy (inert under
        // explicit-LOD sampling but kept for descriptor parity).
        sampler_info.enable_anisotropy = true;
        sampler_info.max_anisotropy = static_cast<float>(transmission_sampler_max_anisotropy);
        state.transmission_sampler = SDL_CreateGPUSampler(state.device, &sampler_info);
        if (!state.transmission_sampler) {
            gpu_error("SDL_CreateGPUSampler transmission");
        }
        sampler_info.enable_anisotropy = false;
        sampler_info.max_anisotropy = 0.0f;
#endif
#if BBLITE_GPU_INSTANCING
        {
            const std::array<float, 16> identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
            state.identity_instance_buffer =
                upload_buffer(state.device,
                              SDL_GPU_BUFFERUSAGE_VERTEX | SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                              identity.data(), sizeof(identity));
        }
#endif
#if BBLITE_GPU_MORPH_STORAGE
        {
            const std::array<float, 1> zero_delta{0.0f};
            state.empty_morph_deltas =
                upload_buffer(state.device, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                              zero_delta.data(), sizeof(zero_delta));
            state.empty_morph_weights =
                upload_buffer(state.device, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                              empty_morph_weight_data.data(), sizeof(empty_morph_weight_data));
        }
#endif
        sampler_info.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sampler_info.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sampler_info.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        state.background_sampler = SDL_CreateGPUSampler(state.device, &sampler_info);
        if (!state.background_sampler)
            gpu_error("SDL_CreateGPUSampler background");
        sampler_info.max_lod = 0.0f;
        state.ground_sampler = SDL_CreateGPUSampler(state.device, &sampler_info);
        if (!state.ground_sampler) {
            gpu_error("SDL_CreateGPUSampler ground");
        }
        sampler_info.max_lod = 1000.0f;
        sampler_info.min_filter = SDL_GPU_FILTER_NEAREST;
        sampler_info.mag_filter = SDL_GPU_FILTER_NEAREST;
        sampler_info.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
        state.depth_sampler = SDL_CreateGPUSampler(state.device, &sampler_info);
        if (!state.depth_sampler) {
            gpu_error("SDL_CreateGPUSampler depth");
        }
#if BBLITE_HAS_POST_PROCESS
        {
            SDL_GPUSamplerCreateInfo post_process_info{};
            post_process_info.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
            post_process_info.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
            post_process_info.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
            post_process_info.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
            post_process_info.min_filter = SDL_GPU_FILTER_NEAREST;
            post_process_info.mag_filter = SDL_GPU_FILTER_NEAREST;
            state.post_process_nearest_sampler =
                SDL_CreateGPUSampler(state.device, &post_process_info);
            if (!state.post_process_nearest_sampler) {
                gpu_error("SDL_CreateGPUSampler post-process nearest");
            }
            post_process_info.min_filter = SDL_GPU_FILTER_LINEAR;
            post_process_info.mag_filter = SDL_GPU_FILTER_LINEAR;
            state.post_process_bilinear_sampler =
                SDL_CreateGPUSampler(state.device, &post_process_info);
            if (!state.post_process_bilinear_sampler) {
                gpu_error("SDL_CreateGPUSampler post-process bilinear");
            }
        }
#endif
        cpu_startup_mark("shaders-pipelines");
        {
            // Environment and reflection-cube decoding and uploads read these
            // snapshots and write backend state only. Mesh uploads bind the
            // reflection cubes, so this job finishes before them.
            const EnvironmentState environment = scene.environment;
            const auto reflection_cubes = use_standard_material
                                              ? engine.reflection_cubes
                                              : std::vector<std::array<TextureData, 6>>{};
            std::vector<DecodedRgbdFace> predecoded_env_faces;
#if BBLITE_WORKERS
            const bool has_gpu_environment =
#if BBLITE_COMPUTE_TEXTURES
                environment.specular_gpu != nullptr;
#else
                false;
#endif
            if (!has_gpu_environment && environment_cube_present(environment) &&
                !environment.specular_rgba16f) {
                const std::uint32_t env_width = environment.specular_width;
                const std::uint32_t env_mips = environment.specular_mip_count;
                const std::size_t total_faces = static_cast<std::size_t>(env_mips) * 6u;
                if (total_faces > 1u) {
                    predecoded_env_faces.resize(total_faces);
                    std::vector<std::function<void()>> decode_jobs;
                    decode_jobs.reserve(total_faces);
                    for (std::size_t idx = 0; idx < total_faces; ++idx) {
                        decode_jobs.emplace_back([&, idx, env_width] {
                            const std::uint32_t mip = static_cast<std::uint32_t>(idx / 6u);
                            int face_width = static_cast<int>(std::max(env_width >> mip, 1u));
                            int face_height = face_width;
                            predecoded_env_faces[idx].half_pixels = decode_rgbd(
                                environment.specular_faces[idx], face_width, face_height);
                            predecoded_env_faces[idx].width = face_width;
                            predecoded_env_faces[idx].height = face_height;
                        });
                    }
                    auto decode_prep =
                        run_native_preparation(std::move(decode_jobs), true, true);
                    while (decode_prep.advance())
                        co_yield false;
                }
            }
#endif
            std::vector<std::function<void()>> environment_jobs;
            environment_jobs.emplace_back([&] {
                state.environment =
                    upload_environment(state.device, environment, 6, false, &state.environment_gpu,
                                       predecoded_env_faces);
                state.brdf_lut = upload_brdf_lut(state.device, environment);
#if BBLITE_RECT_AREA_LIGHTS
                // The startup scene's area resources, read and uploaded
                // here rather than on its first pass.
                prepare_area_lighting(state, scene, engine);
#endif
                if (use_standard_material) {
                    state.reflection_fallback = upload_cube_texture(state.device, nullptr);
                    state.reflection_cubes.reserve(reflection_cubes.size());
                    for (const auto& cube : reflection_cubes)
                        state.reflection_cubes.push_back(upload_cube_texture(state.device, &cube));
                }
            });
            auto environment_preparation = run_native_preparation(std::move(environment_jobs));
            while (environment_preparation.advance())
                co_yield false;
        }
        cpu_startup_mark("environment");
        startup_budget.resume();
        render_plan = upstream::build_render_plan(scene, engine);
        // Every item's kind and variant against the generated tables
        // before anything uploads — the same shared walk the Dawn
        // backend runs, so a plan the build cannot draw fails here
        // rather than at (or past) the draw.
        validate_render_plan_items(render_plan);
        cpu_startup_mark("render-plan");

#if BBLITE_HAS_PICKING
        // The pick pass. Installed once the mesh buffers and the cloud
        // textures exist, because that is what it draws; a pick taken
        // before this point reports a miss, exactly as the pin's own
        // `pickAsync` does for a scene with no camera. The guard clears
        // the hook when this scope ends, however it ends: the hook holds
        // `state`, the scene and the render plan by reference, all of
        // which die with the scope.
        data_.pick_hook_guard.emplace(engine);
        engine.pick_hook = [&state, &engine, &root_plan = render_plan, &overlay_plans,
                            &active_registered_scenes
#if BBLITE_HAS_BILLBOARDS
                            ,
                            &billboard_pick
#endif
        ]([[maybe_unused]] GpuPickerHandle picker, double x, double y,
                           const Engine::PickOptions* options) -> PickingInfo {
            return pick_sdl_gpu_scene(state, engine, root_plan, overlay_plans,
                                      active_registered_scenes, picker, x, y, options
#if BBLITE_HAS_BILLBOARDS
                                      ,
                                      billboard_pick
#endif
            );
        };
#endif
        if (state.shader_materials_enabled) {
            std::vector<std::uint32_t> shader_variants;
            for (const upstream::RenderItem& item : render_plan.items) {
                if (item.material_kind == upstream::RenderMaterialKind::shader)
                    shader_variants.push_back(item.shader_variant);
            }
            for (const FrameTaskRecord& task : engine.frame_tasks) {
                if (task.disposed || task.slot_retired || task.kind != FrameTaskKind::render ||
                    task.render_meshes.empty())
                    continue;
                for (const RenderTaskMesh& entry : task.render_meshes) {
                    MaterialHandle material_handle = entry.material;
                    if (entry.follows_material) {
                        if (const auto* mesh = handle_find(engine.meshes, entry.mesh))
                            material_handle = mesh->material;
                    }
                    const auto* material = handle_find(engine.materials, material_handle);
                    if (material && material->shader_material && !material->node_material)
                        shader_variants.push_back(material->shader_variant);
                }
            }
            preload_shader_variant_slots(state, shader_variants);
        }
        GpuBufferUploadBatch startup_uploads(state.device);
        const auto prepare_images = [&state](std::span<const PreparedSceneTextureSource> batch) {
            return upload_textures_batch(state.device, batch);
        };
        std::vector<std::shared_ptr<OwnedSdlTexture>> prepared_scene_textures;
        auto uploads = upload_scene_meshes(
            engine, active_registered_scenes, render_plan, state.meshes, overlay_plans,
            state.overlay_meshes, overlay_topology_versions, state.shared_material_images,
            prepare_images,
            [&](const upstream::RenderItem& item) {
                GpuMesh mesh = upload_sdl_gpu_scene_mesh(state, engine, item, &startup_uploads);
                if (startup_uploads.pending_bytes() >= 16u * 1024u * 1024u)
                    startup_uploads.submit();
                return mesh;
            },
            /*native=*/true, /*inline_texture_upload=*/true, &prepared_scene_textures);
        while (uploads.advance())
            co_yield false;
        startup_uploads.submit();
        cpu_startup_mark("mesh-uploads");
        task_draw_lists.resize(engine.frame_tasks.size());

#if BBLITE_SHADOW_RECEIVERS
        refresh_active_shadow_task_meshes();
#endif
        rebuild_task_draw_lists();
        prepared_scene_textures.clear();
        cpu_startup_mark("draw-lists-ready");
        synced_render_topology_version = scene.render_topology_version;
        synced_draw_list_epoch = engine.draw_list_epoch;
        synced_material_family_mask = scene.material_family_mask;

        std::uint32_t fg_width = 0;
        std::uint32_t fg_height = 0;
        {
            auto [w, h] = data_.presentation.extent(offscreen, state.window, engine);
            if (w <= 0 || h <= 0) {
                w = engine.options.width;
                h = engine.options.height;
            }
            if (w > 0 && h > 0) {
                fg_width = static_cast<std::uint32_t>(w);
                fg_height = static_cast<std::uint32_t>(h);
            }
        }
        if (!engine.render_targets.empty() && fg_width > 0 && fg_height > 0) {
            create_frame_graph_textures(state, engine, swapchain_format, fg_width, fg_height);
        }
        {
            std::vector<std::function<void()>> background_jobs;
            std::vector<std::function<void()>> extra_pipeline_jobs;
            collect_extra_pipeline_jobs(extra_pipeline_jobs, /*include_disabled=*/true);
#if BBLITE_PINNED_BACKGROUNDS
            // The background arms read the environment uploaded above and write
            // only `background_arms`.
            const EnvironmentState environment = scene.environment;
            state.background_draws = pal::select_pinned_backgrounds(frame_options, environment);
            auto background_arms =
                pal::pinned_background_arm_buffers(state.background_draws, scene);
            if (!background_arms.empty())
                background_jobs.emplace_back([&] {
                    create_background_arms(state, environment, std::move(background_arms),
                                           background_base, background_target);
                });
#endif
            PipelinePrewarmDedup prewarm_dedup;
            std::vector<std::uint32_t> shader_variants_to_load;
            collect_extended_draw_pipeline_jobs(
                extra_pipeline_jobs, prewarm_dedup, shader_variants_to_load,
                /*include_disabled_tasks=*/true, /*include_shadow_casters=*/true);
            auto shader_module_jobs = build_shader_module_preload_jobs(shader_variants_to_load);
            if (!shader_module_jobs.empty()) {
                auto module_prep =
                    run_native_preparation(std::move(shader_module_jobs), /*native=*/true,
                                           /*parallel=*/true);
                while (module_prep.advance())
                    co_yield false;
            }
            auto preparation = prepare_scene_pipelines(
                engine, active_registered_scenes, render_plan, overlay_plans,
                [&](TaskHandle handle) -> const upstream::RenderDrawLists& {
                    return handle_at(task_draw_lists, handle);
                },
                [&](const Scene& layer_scene, const upstream::RenderDrawCommand& draw,
                    const FrameTaskRecord* task, std::vector<std::function<void()>>& jobs) {
                    prepare_pipeline(layer_scene, draw, task, jobs, &prewarm_dedup);
                },
                std::move(background_jobs), std::move(extra_pipeline_jobs), /*native=*/true,
                /*parallel=*/true);
            while (preparation.advance())
                co_yield false;
        }
        cpu_startup_mark("draw-pipelines");
        prewarm_frame0_resources(fg_width, fg_height);
        submit_warmup_command();
        cpu_startup_mark("frame0-resources");

#if BBLITE_HAS_TEXT
        state.text = std::make_unique<SdlTextRenderer>(
            state.device, !environment_variable("BBLITE_RENDER_CAPTURE").empty());
        state.text->device->color_format = swapchain_format;
        state.text->device->depth_format = state.depth_format;
        const std::string text_color_format =
            swapchain_format == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM ? "bgra8unorm"
            : swapchain_format == SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM
                ? "rgba8unorm"
                : throw std::runtime_error("Unrepresented default text color target.");
        bind_scene_text_surface(engine, scene, *state.text, text_color_format,
                                gpu_sample_count_value(state.sample_count));
#endif

        // One batch for the run: its transfer buffer persists across
        // frames, so a per-frame mesh mutation stages its dirty span and
        // shares one copy-pass submission instead of paying a
        // transfer-buffer create/release per frame.
        data_.frame_buffer_uploads.emplace(state.device);
        data_.frame_buffer_uploads->prewarm();
#if BBLITE_DEVICE_RECOVERY
        data_.draw_count_scope.emplace(engine);
#endif
        co_return true;
    }

    FramePreparation prepare() {
        frame_.emplace();
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& input_replay = data_.input_replay;
        [[maybe_unused]] auto& running = data_.running;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] auto& pointer_state = data_.pointer_state;
        [[maybe_unused]] auto& surface_pointer_state = data_.surface_pointer_state;
        [[maybe_unused]] auto& state = data_.resources.state;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.resources.ui_runtime;
#endif
        [[maybe_unused]] auto& hidden_test_pass = data_.frame_options.test_pass;
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& start = current_frame().start;

#if BBLITE_DEVICE_RECOVERY
        engine.draw_call_count = 0;
#endif
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        state.node_capture.capture.begin_frame(static_cast<std::uint64_t>(frame));
#endif
        ++engine.frame_encoder_id;
        if (!prepare_scene_frame_events(
                engine, running, hidden_test_pass, frame, state.window, input_replay, offscreen,
                [&] { return active_camera(); }, pointer_state, surface_pointer_state,
                [&]([[maybe_unused]] SDL_Event& event) {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
                    return handle_ui_rml_event(*ui_runtime, event);
#else
                    return true;
#endif
                })) {
            return FramePreparation::stop;
        }
        sync_engine_canvas_size(state.window, engine);
        if (request_renderer_restart_if_scene_set_changed(engine, active_registered_scenes)) {
            return FramePreparation::restart;
        }
        // The swapchain is acquired before the scene advances, because
        // SDL only reports an unavailable texture *from*
        // `SDL_WaitAndAcquireGPUSwapchainTexture` -- it cannot be tested
        // for first. An iteration that gets none produces no frame, so it
        // must not advance the clock, run the before-render callbacks or
        // upload anything either; those all live below the check now, and
        // time stops behind a minimised window the way a throttled
        // `requestAnimationFrame` stops it. The cost of the early acquire
        // is holding the image across the scene half of the frame.
        //
        // The benchmark bracket therefore starts here, covering the whole
        // loop body; `pal_dawn.cpp` starts its own at the same point so
        // the published pair stays comparable.
        start = monotonic_milliseconds();
        if (!data_.presentation.lease(offscreen, engine)) {
            current_frame().yield_when_skipped = true;
            return FramePreparation::skip;
        }

        return FramePreparation::ready;
    }

    bool acquire() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& cpu_profile = data_.cpu_profile;
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& acquired = current_frame().acquired;
        [[maybe_unused]] auto& width = current_frame().width;
        [[maybe_unused]] auto& height = current_frame().height;
        [[maybe_unused]] auto& swapchain = current_frame().swapchain;
        [[maybe_unused]] auto& command = current_frame().command;
        command = SdlGpuCommand{SDL_AcquireGPUCommandBuffer(state.device)};
        if (!command)
            gpu_error("SDL_AcquireGPUCommandBuffer");
        swapchain = nullptr;
        width = 0;
        height = 0;
        if (!data_.presentation.acquire(command, offscreen, state.window, engine, &swapchain,
                                        &width, &height)) {
            gpu_error("SDL_WaitAndAcquireGPUSwapchainTexture");
        }
        if (!swapchain) {
            command.reset();
            return false;
        }
        // The three phase stamps below feed only the CPU profile, so
        // with profiling off they cost nothing; `start` and `end` stay
        // unconditional because the benchmark bracket reads them.
        acquired = cpu_profile ? monotonic_milliseconds() : 0.0;
        // The frame trace, sprite passes and animated billboard passes
        // read the frame's own delta.

        return true;
    }

    /** The animation turn's start, when the conductor runs it ahead of the engine's function. */
    bool begin_animation_turn() {
        return pal::begin_animation_turn(data_.engine, data_.frame_clock,
                                         data_.frame_options.frame_delta_ms)
            .has_value();
    }

    FramePreparation update() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& frame_clock = data_.frame_clock;
        [[maybe_unused]] auto& cpu_profile = data_.cpu_profile;
        [[maybe_unused]] auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] auto& scene = data_.scene;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.resources.ui_runtime;
#endif
        [[maybe_unused]] auto& delta_ms = current_frame().delta_ms;
        [[maybe_unused]] auto& updated = current_frame().updated;
        [[maybe_unused]] auto& width = current_frame().width;
        [[maybe_unused]] auto& height = current_frame().height;
        [[maybe_unused]] auto& command = current_frame().command;
        delta_ms = advance_frame(engine, scene, frame_clock, frame_options.frame_delta_ms);
        // A before-render callback can replace the scene (for example,
        // leaving Attract mode with Escape). Its old plan and material
        // views are no longer valid, even though the wrapper stays alive.
        if (request_renderer_restart_if_scene_set_changed(engine, active_registered_scenes)) {
            // SDL forbids cancelling after acquiring a swapchain image.
            // Submit the empty buffer to release it without stale draws.
            if (!command.submit()) {
                gpu_error("SDL_SubmitGPUCommandBuffer on scene replacement");
            }
            return FramePreparation::restart;
        }
        begin_scene_frame_systems(
            engine, current_frame(),
            [&] {
                if (const auto frame_timer = gpu_frame_timer_begin(engine)) {
                    encode_sdl_gpu_timestamp(command, *frame_timer);
                }
            },
            [&] {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
                // Browser layout observes DOM changes made by this turn's RAF
                // callbacks before painting the frame.
                update_ui_rml_runtime(*ui_runtime, width, height);
#endif
            });
        updated = cpu_profile ? monotonic_milliseconds() : 0.0;

        return FramePreparation::ready;
    }

    /**
     * The GPU writes one plan row's refresh makes (`sync_plan_mesh_rows`),
     * staged into the frame's upload batch. The mesh world and deformation
     * blocks are pushed per draw on this backend, so a row writes none.
     */
    struct MeshRowUploads {
        GpuState& state;
        GpuBufferUploadBatch& uploads;

        void write_mesh_blocks([[maybe_unused]] const Scene& scene,
                               [[maybe_unused]] const upstream::RenderItem& item, const MeshRecord&,
                               [[maybe_unused]] GpuMesh& gpu) {
#if BBLITE_MESH_OPACITY
            // The one block a draw binds as storage rather than pushes.
            sync_mesh_opacity(state, uploads, *scene.engine, item, gpu);
#endif
        }

#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
        void upload_geometry_stream(SDL_GPUBuffer*& buffer, bool& owns_buffer,
                                    SDL_GPUBufferUsageFlags usage, const void* data,
                                    std::size_t bytes) {
            if (!owns_buffer) {
                buffer = upload_nonempty_sdl_buffer(state, &uploads, usage, data, bytes);
                owns_buffer = true;
            } else {
                uploads.update(buffer, data, bytes);
            }
        }

        void upload_vertices(GpuMesh& gpu, const ModelGeometry& geometry, const MeshRecord& mesh) {
            const std::size_t vertex_count = mesh_gpu_vertex_count(geometry);
            const std::size_t bytes = vertex_count * sizeof(GpuVertex);
            if (bytes == 0) {
                upload_geometry_stream(gpu.vertices, gpu.owns_vertex_buffer,
                                       SDL_GPU_BUFFERUSAGE_VERTEX, nullptr, 0);
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
                state.node_capture.update(gpu.vertices, nullptr, 0);
#endif
                gpu.uploaded_vertex_count = 0;
                return;
            }
            bool node_capture_enabled = false;
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            node_capture_enabled = state.node_capture.capture.enabled();
#endif
            const bool can_partial =
                gpu.owns_vertex_buffer && gpu.uploaded_vertex_count == vertex_count &&
                geometry.dirty_vertices.can_partial(gpu.attribute_version, vertex_count) &&
                !node_capture_enabled;
            if (can_partial) {
                const std::size_t begin = geometry.dirty_vertices.begin;
                const std::size_t end = geometry.dirty_vertices.end;
                if (begin < end) {
                    const std::size_t byte_offset = begin * sizeof(GpuVertex);
                    const std::size_t byte_count = (end - begin) * sizeof(GpuVertex);
                    void* staging = uploads.update_uninitialized(gpu.vertices, byte_offset,
                                                                 byte_count);
                    pack_mesh_gpu_vertex_range(geometry, mesh, begin, end, staging);
                }
                return;
            }
            void* staging = nullptr;
            if (!gpu.owns_vertex_buffer || gpu.uploaded_vertex_count != vertex_count) {
                if (gpu.owns_vertex_buffer && gpu.vertices) {
                    uploads.discard(gpu.vertices);
                    state.kept_buffers.release(state.device, gpu.vertices);
                    gpu.vertices = nullptr;
                    gpu.owns_vertex_buffer = false;
                }
                gpu.vertices = state.kept_buffers.upload_uninitialized(
                    uploads, SDL_GPU_BUFFERUSAGE_VERTEX, bytes, staging);
                gpu.owns_vertex_buffer = true;
            } else {
                staging = uploads.update_uninitialized(gpu.vertices, bytes);
            }
            pack_mesh_gpu_vertices(geometry, mesh, staging);
            gpu.uploaded_vertex_count = vertex_count;
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            state.node_capture.update(gpu.vertices, staging, bytes);
#endif
        }
#endif

#if BBLITE_MESH_GEOMETRY_UPDATE
        void upload_indices(GpuMesh& gpu, const ModelGeometry& geometry,
                            const std::vector<std::uint32_t>& indices) {
            const std::size_t count = indices.size();
            bool node_capture_enabled = false;
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            node_capture_enabled = state.node_capture.capture.enabled();
#endif
            const bool can_partial =
                gpu.owns_index_buffer && gpu.uploaded_index_count == count &&
                geometry.dirty_indices.can_partial(gpu.index_version, count) &&
                !node_capture_enabled;
            if (can_partial) {
                const std::size_t begin = geometry.dirty_indices.begin;
                const std::size_t end = geometry.dirty_indices.end;
                if (begin >= end)
                    return;
                const std::span<const std::uint32_t> dirty{indices.data() + begin, end - begin};
                // A 16-bit buffer takes the range only while each of its indices still fits;
                // one that does not re-uploads the whole list below, 32-bit.
                if (gpu.index_element_size == SDL_GPU_INDEXELEMENTSIZE_32BIT ||
                    mesh_index_element_size(dirty) == SDL_GPU_INDEXELEMENTSIZE_16BIT) {
                    const PackedMeshIndices packed =
                        pack_mesh_indices(dirty, gpu.index_element_size);
                    uploads.update(gpu.indices,
                                   begin * sdl_index_element_bytes(gpu.index_element_size),
                                   packed.data(), packed.bytes());
                    return;
                }
            }
            // A 32-bit buffer of an unchanged count stays 32-bit, so a list whose highest index
            // moves around 0xFFFF does not reallocate on every update.
            const bool stays_wide = gpu.owns_index_buffer && gpu.indices &&
                                    gpu.uploaded_index_count == count &&
                                    gpu.index_element_size == SDL_GPU_INDEXELEMENTSIZE_32BIT;
            const PackedMeshIndices packed =
                pack_mesh_indices(indices, stays_wide ? SDL_GPU_INDEXELEMENTSIZE_32BIT
                                                      : mesh_index_element_size(indices));
            if (gpu.owns_index_buffer && gpu.indices &&
                (gpu.uploaded_index_count != count ||
                 gpu.index_element_size != packed.element_size)) {
                uploads.discard(gpu.indices);
                state.kept_buffers.release(state.device, gpu.indices);
                gpu.indices = nullptr;
                gpu.owns_index_buffer = false;
            }
            upload_geometry_stream(gpu.indices, gpu.owns_index_buffer, SDL_GPU_BUFFERUSAGE_INDEX,
                                   packed.data(), packed.bytes());
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            // The capture identifies the index list itself, whatever the buffer packs.
            state.node_capture.update(gpu.indices, indices.data(), count * sizeof(std::uint32_t));
#endif
            gpu.uploaded_index_count = count;
            gpu.index_element_size = packed.element_size;
        }
#endif

#if BBLITE_GPU_MORPH_STORAGE
        void upload_morph_weights(GpuMesh& gpu, const ModelGeometry& geometry,
                                  const MeshRecord& mesh) {
            sync_morph_weights(uploads, gpu, geometry, mesh);
        }
#endif
    };

    /** The SDL_GPU operations `synchronize_scene` orders. */
    struct SceneSync {
        SdlSceneRun& run;
        MeshRowUploads rows;

        void update_sprites([[maybe_unused]] double delta_ms) {
#if BBLITE_HAS_SPRITE_RENDERER
            auto& data = run.data_;
            auto& resources = data.resources;
            // `_update` for every sprite context precedes every `_record`,
            // sharing the scene's one batched upload submission.
            // Registration controls drawing, not whether its layer data
            // stays current.
            sync_sdl_gpu_scene_sprites(rows.state, data.engine, resources.sprite_passes,
                                       resources.sprite_render_textures, data.swapchain_format);
            for (SpritePass& sprite_pass : resources.sprite_passes) {
                // `spriteRendererUpdate` runs the renderer's own hooks
                // before it reads its layers, so an overlay HUD's hook is
                // seen by this frame rather than the next.
                begin_sprite_renderer_update(data.engine, sprite_pass.renderer, delta_ms);
                sync_sprite_pass_layers(rows.state.device, data.engine, sprite_pass,
                                        resources.sprite_render_textures);
                upload_sprite_pass(rows.state.device, data.engine, sprite_pass, delta_ms,
                                   rows.uploads);
            }
            // A build since the last frame (its renderable version) may have
            // published depth-hosted layers; the scene pass follows them.
            if (resources.scene_sprite_renderable_version != data.scene.state->renderable_version)
                sync_scene_sprite_pass(
                    rows.state.device, data.engine, data.scene, resources.scene_sprite_pass,
                    resources.has_scene_sprite_pass, resources.scene_sprite_renderable_version,
                    resources.sprite_render_textures, rows.state.frame_color_format,
                    rows.state.depth_format, rows.state.sample_count);
            if (resources.has_scene_sprite_pass) {
                upload_scene_sprite_pass(rows.state.device, data.engine,
                                         resources.scene_sprite_pass, delta_ms, rows.uploads);
            }
#endif
        }

        void release_mesh(GpuMesh& mesh) { release_gpu_mesh(rows.state, mesh); }

        GpuMesh upload_mesh(const upstream::RenderItem& item) {
            return upload_sdl_gpu_scene_mesh(rows.state, run.data_.engine, item, &rows.uploads);
        }

        // SDL releases GPU resources only once pending command buffers are
        // finished with them, so a rematch retires removed entries at once
        // without stalling every topology update on the whole GPU.
        void prune_shared_resources() {
            prune_shared_shader_geometries(rows.state);
            prune_shared_shader_material_textures(rows.state);
            prune_shared_composed_material_textures(rows.state);
        }

        // This backend's residue beside the shared table guard: its modules
        // are built eagerly at startup, so a family the initial plan never
        // reached has none.
        void reject_unbuilt_family_growth(std::uint32_t added_families) const {
            if ((added_families & material_family_shader) != 0 &&
                rows.state.shader_pipelines.empty()) {
                throw std::runtime_error(
                    "Post-registration shader material family has no reached pipeline.");
            }
        }

        std::size_t shared_shader_geometry_count() const {
            return rows.state.shared_shader_geometries.size();
        }
        std::size_t shared_shader_material_count() const {
            return rows.state.shared_shader_material_textures.size();
        }

        void rebuild_task_draw_lists() { run.rebuild_task_draw_lists(); }

        MeshRowUploads& mesh_rows() { return rows; }

        void refresh_shader_textures() {
            refresh_shader_material_textures(rows.state, run.data_.engine);
        }

        void publish_storage() {
            sync_shader_storage_buffers(rows.state, run.data_.engine, rows.uploads);
        }

#if BBLITE_TEXTURE_PIXEL_WRITES
        // The frame's pixels-texture regions, staged into its upload batch
        // and recorded into the frame's first command buffer before any pass.
        void upload_pixels_texture_writes() {
            rows.state.shared_material_images.upload_pixels_writes(
                [&](OwnedSdlTexture& image, std::span<const std::uint8_t> texels,
                    PixelsTexels::Region region) {
                    rows.uploads.upload_texture_region(image.get(), region.x, region.y,
                                                       region.width, region.height, texels);
                });
        }
#endif

        void mark_uploaded() {
            // `current_frame().uploaded` is stamped at the end of `SdlSceneRun::synchronize()`
            // after post-upload sync hooks and any frame-0 sync prewarm complete so `enc_ms`
            // measures encoding only.
        }

        void settle_pass(const SceneSyncOutcome& outcome) {
            Frame& frame = run.current_frame();
            frame.surface_extent = outcome.surface_extent;
            frame.frame_camera = outcome.pass.matrices;
            frame.frame_pass_matrices = frame.frame_camera.pass();
        }

        void stream_bone_palettes() {
#if BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_SKELETON
            // The pin's bone palettes for every draw the gate resolves,
            // streamed here because a copy pass cannot open inside the
            // render pass. The draw branch keys its skinned handling on the
            // texture this leaves behind.
            //
            // A palette is per PLAN ITEM, not per draw, and the same item
            // is drawn by the main lists and again by every task that names
            // it as a caster -- a cascaded generator alone draws each of its
            // casters once per cascade. The sweep stages each item once into
            // the frame upload batch and later sightings cost one lookup.
            auto& data = run.data_;
            Engine& engine = data.engine;
            GpuState& state = rows.state;
            std::vector<bool>& streamed = state.streamed_palettes;
            streamed.assign(state.meshes.size(), false);
            const auto stream_palettes = [&]([[maybe_unused]] const Scene& palette_scene,
                                             std::vector<GpuMesh>& meshes,
                                             const upstream::RenderDrawList& list) {
                for (const upstream::RenderDrawCommand& draw : list.commands) {
                    if (draw.item_index >= meshes.size())
                        continue;
                    if (draw.item.mesh.value >= engine.meshes.size()) {
                        continue;
                    }
                    if (streamed[draw.item_index])
                        continue;
                    const MeshRecord& palette_mesh = handle_at(engine.meshes, draw.item.mesh);
                    if (palette_mesh.bone_matrices.empty() && !palette_mesh.has_vat)
                        continue;
                    bool skeleton_draw = false;
#if BBLITE_STANDARD_SKELETON
                    if (draw.item.material_kind == upstream::RenderMaterialKind::standard) {
                        const std::size_t variant =
                            standard_variant_for_draw(palette_scene, engine, draw);
                        skeleton_draw =
                            variant != npos && upstream::standard_variant_skeleton(
                                                   upstream::standard_variants[variant]);
                    }
#endif
#if BBLITE_PBR_VARIANTS > 0
                    const std::size_t palette_variant =
                        draw.item.material_kind == upstream::RenderMaterialKind::pbr
                            ? pinned_variant_for_draw(palette_scene, engine, draw)
                            : npos;
                    if (palette_variant != npos) {
#if BBLITE_VAT
                        // Copy passes must precede render passes for baked
                        // palettes as well as live palettes.
                        if (pinned_variant_vat(palette_variant)) {
                            write_pinned_vat_texture(state, meshes[draw.item_index], palette_mesh,
                                                     engine);
                            streamed[draw.item_index] = true;
                            continue;
                        }
#endif
                        skeleton_draw = pinned_variant_skeleton(palette_variant);
                    }
#endif
                    if (!skeleton_draw)
                        continue;
                    write_pinned_bone_texture(state, meshes[draw.item_index], palette_mesh,
                                              rows.uploads);
                    streamed[draw.item_index] = true;
                }
            };
            stream_palettes(data.scene, state.meshes, data.render_plan.draw_lists.opaque);
            stream_palettes(data.scene, state.meshes, data.render_plan.draw_lists.transparent);
            for (const upstream::RenderDrawLists& task_lists : data.task_draw_lists) {
                stream_palettes(data.scene, state.meshes, task_lists.opaque);
                stream_palettes(data.scene, state.meshes, task_lists.transparent);
            }
            for (std::size_t layer = 0;
                 layer < data.overlay_plans.size() && layer < state.overlay_meshes.size();
                 ++layer) {
                const Scene* overlay_scene = data.active_registered_scenes[layer + 1u].get();
                if (!overlay_scene)
                    continue;
                auto& meshes = state.overlay_meshes[layer];
                streamed.assign(meshes.size(), false);
                stream_palettes(*overlay_scene, meshes,
                                data.overlay_plans[layer].draw_lists.opaque);
                stream_palettes(*overlay_scene, meshes,
                                data.overlay_plans[layer].draw_lists.transparent);
            }
#endif
        }

        void mark_capture(bool topology_updated) {
            auto& data = run.data_;
            const FrameOptions& options = data.frame_options;
            Frame& frame = run.current_frame();
            frame.capture_ready = data.captures.frame_capture_ready(data.frame, topology_updated);
            frame.capture_frame = data.captures.screenshot_pending();
            frame.capture_save = frame.capture_ready && frame.capture_frame;
            frame.capture_ids = frame.capture_ready && !data.captures.id_buffer_saved &&
                                !options.id_buffer_path.empty();
            frame.capture_clusters = frame.capture_ready && !data.captures.cluster_buffer_saved &&
                                     !options.cluster_buffer_path.empty();
        }

        void update_clustered_lights([[maybe_unused]] const SceneSyncOutcome& outcome) {
#if BBLITE_HAS_CLUSTERED_LIGHTS
            // The cluster binning reads this frame's camera and the draws
            // read what it wrote. The pin's updater runs for every colour
            // pass over its camera and target, and its refresh returns
            // without a camera (render-task-base.ts, clustered.ts).
            Engine& engine = run.data_.engine;
            const Scene& scene = run.data_.scene;
            if (ClusteredLightContainer* clustered =
                    upstream::clustered_container(engine, scene.clustered_lights)) {
                upload_clustered_lights(rows.state.device, engine, *clustered, scene.camera,
                                        static_cast<double>(outcome.surface_extent.width),
                                        static_cast<double>(outcome.surface_extent.height),
                                        rows.state.clustered, rows.uploads);
            }
#endif
        }

        void update_text([[maybe_unused]] const SceneSyncOutcome& outcome) {
#if BBLITE_HAS_TEXT
            update_scene_text(*rows.state.text, run.data_.scene, run.data_.frame,
                              outcome.surface_extent, outcome.pass);
#endif
        }

        void upload_billboards([[maybe_unused]] const SceneSyncOutcome& outcome,
                               [[maybe_unused]] double delta_ms) {
#if BBLITE_HAS_BILLBOARDS
            // A build since the last frame (its renderable version) may have
            // changed the systems the scene draws; their passes follow before
            // any draw reads them. Staged into the frame upload batch so the
            // draw reads the same view in one submit.
            GpuState& state = rows.state;
            if (state.billboard_renderable_version != run.data_.scene.state->renderable_version)
                sync_billboard_passes(state.device, run.data_.engine, run.data_.scene,
                                      state.billboard_passes, state.billboard_renderable_version,
                                      state.frame_color_format, state.depth_format,
                                      state.sample_count, &state.billboard_pipeline_cache);
            for (BillboardPass& billboard : state.billboard_passes) {
                upload_billboard_pass(state.device, run.data_.scene, run.data_.engine, billboard,
                                      outcome.pass.matrices.view, delta_ms, rows.uploads);
            }
#endif
        }

        void upload_splats([[maybe_unused]] const SceneSyncOutcome& outcome) {
#if BBLITE_HAS_SPLATS
            // The sort runs on this thread before the draw that reads it,
            // which is the state `firstSortReady` waits for. The renderable
            // tests `scene.camera`, not the pass's.
            Engine& engine = run.data_.engine;
            GpuState& state = rows.state;
            const CameraPassMatrices& matrices = outcome.pass.matrices;
            const CameraRecord* const camera = scene_camera(engine, run.data_.scene);
            for (SplatPass& splat : state.splat_passes) {
                upload_splat_pass(engine, splat, camera, matrices.view, rows.uploads);
            }
#endif
        }

        void capture_render_state() {
#if !BBLITE_HAS_TAA && !BBLITE_HAS_TEXT
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            if (!rows.state.node_capture.capture.enabled())
#endif
                run.capture_render_state();
#endif
        }

        // This backend pushes each pass's blocks at its draws.
        void write_pass_blocks(const SceneSyncOutcome&) {}
    };

    void synchronize() {
        State& data = data_;
        Frame& frame = current_frame();
        SceneSync hooks{*this, MeshRowUploads{data.resources.state, *data.frame_buffer_uploads}};
        SceneSyncState<GpuMesh> sync{data.engine,
                                     data.active_registered_scenes,
                                     data.frame,
                                     frame.delta_ms,
                                     frame.width,
                                     frame.height,
                                     data.render_plan,
                                     data.overlay_plans,
                                     data.overlay_topology_versions,
                                     data.resources.state.meshes,
                                     data.resources.state.overlay_meshes,
                                     data.synced_render_topology_version,
                                     data.synced_draw_list_epoch,
                                     data.synced_material_family_mask,
                                     data.camera_trace_state,
                                     data.pass_blocks};
        current_frame().topology_updated = synchronize_scene(sync, hooks).topology_updated;
        if (data.cpu_profile && data.frame == 0) {
            boot_profile().report("frame0_sync");
            boot_profile().finish_boot();
        }
#if BBLITE_WORKERS
        if (data.frame == 0) {
            const double prewarm_t0 = data.cpu_profile ? monotonic_milliseconds() : 0.0;
            const bool need_fg_refresh =
                current_frame().topology_updated ||
                (!data.engine.render_targets.empty() &&
                 (data.resources.state.render_targets.size() != data.engine.render_targets.size() ||
                  data.resources.state.render_targets_version !=
                      data.engine.render_targets_version ||
                  data.resources.state.frame_graph_width != frame.width ||
                  data.resources.state.frame_graph_height != frame.height));
            if (need_fg_refresh) {
                if (!data.engine.render_targets.empty())
                    create_frame_graph_textures(data.resources.state, data.engine,
                                                data.swapchain_format, frame.width, frame.height);
#if BBLITE_SHADOW_RECEIVERS
                refresh_active_shadow_task_meshes();
                rebuild_task_draw_lists();
#endif
                // What `setup()` pre-created for the targets this refresh replaced.
                prewarm_frame0_resources(frame.width, frame.height);
            }
            std::vector<std::function<void()>> jobs;
            std::vector<std::uint32_t> shader_variants_to_load;
            PipelinePrewarmDedup prewarm_dedup;
            collect_extended_draw_pipeline_jobs(
                jobs, prewarm_dedup, shader_variants_to_load,
                /*include_disabled_tasks=*/false, /*include_shadow_casters=*/true);
            collect_extra_pipeline_jobs(jobs);
            auto module_jobs = build_shader_module_preload_jobs(shader_variants_to_load);
            const std::size_t module_job_count = module_jobs.size();
            const std::size_t pso_job_count = jobs.size();
            if (!module_jobs.empty())
                run_parallel_native_jobs(std::move(module_jobs));
            if (!jobs.empty())
                run_parallel_native_jobs(std::move(jobs));
            if (data.cpu_profile && (need_fg_refresh || module_job_count > 0u || pso_job_count > 0u)) {
                std::fprintf(stderr,
                             "[cpu][frame0-sync-prewarm] ms=%.3f modules=%zu jobs=%zu fg_refresh=%d\n",
                             monotonic_milliseconds() - prewarm_t0, module_job_count, pso_job_count,
                             need_fg_refresh ? 1 : 0);
            }
        }
#endif
        frame.uploaded = data.cpu_profile ? monotonic_milliseconds() : 0.0;
        if (data.cpu_profile && data.frame == 0)
            data.frame0_enc.begin(frame.uploaded, data.resources.state.frame0_enc_details);
    }

#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
    static void
    encode_sdl_image_processing(GpuState& state, SDL_GPUCommandBuffer* command,
                                const Scene& target_scene, SDL_GPUTexture* source_texture,
                                std::optional<bool> source_multisampled = std::nullopt,
                                SDL_GPUTexture* target_texture = nullptr) {
        const bool msaa = source_multisampled.value_or(state.per_sample_image_processing);
        SDL_GPUGraphicsPipeline* const pipeline =
            msaa ? state.image_processing_pipeline : state.image_processing_single_pipeline;
        const int params_slot =
            msaa ? state.image_processing_params_slot : state.image_processing_single_params_slot;
        SDL_GPUColorTargetInfo image_processing_target{};
        image_processing_target.texture = target_texture ? target_texture : state.processed_color;
        image_processing_target.load_op = SDL_GPU_LOADOP_DONT_CARE;
        image_processing_target.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass image_processing_pass{
            SDL_BeginGPURenderPass(command, &image_processing_target, 1, nullptr)};
        SDL_BindGPUGraphicsPipeline(image_processing_pass, pipeline);
        const ImageProcessingUniforms image_processing{{
            target_scene.environment.exposure,
            target_scene.environment.contrast,
            target_scene.environment.tone_mapping_enabled ? 1.0f : 0.0f,
            0.0f,
        }};
        push_stage_uniform(command, params_slot, &image_processing, sizeof(image_processing));
        if (msaa) {
            // A Texture2DMS is Load()-ed and carries no sampler, so it binds as
            // a storage texture rather than as a sampler pair.
            SDL_BindGPUFragmentStorageTextures(image_processing_pass, 0, &source_texture, 1);
        } else {
            const SDL_GPUTextureSamplerBinding source_binding{
                source_texture,
                state.background_sampler,
            };
            SDL_BindGPUFragmentSamplers(image_processing_pass, 0, &source_binding, 1);
        }
        count_gpu_draw(SDL_DrawGPUPrimitives, image_processing_pass, 3, 1, 0, 0);
        image_processing_pass.end();
    }
#endif

    void encode() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;
        [[maybe_unused]] auto& overlay_topology_versions = data_.overlay_topology_versions;
        [[maybe_unused]] auto& task_draw_lists = data_.task_draw_lists;
        [[maybe_unused]] auto& swapchain_format = data_.swapchain_format;
        [[maybe_unused]] const bool transmission_enabled = data_.transmission_enabled;
        [[maybe_unused]] const bool volumetric_fog_enabled = data_.volumetric_fog_enabled;
        [[maybe_unused]] const bool linear_scene_enabled =
            transmission_enabled || volumetric_fog_enabled;
        [[maybe_unused]] auto& state = data_.resources.state;
        Frame0EncodeProfile& enc_profile = data_.frame0_enc;
        using EncPhase = Frame0EncodeProfile;
        struct ScopedLazyPsoTrack {
            GpuState& tracked;
            bool active = false;
            SdlFrame0LazyPsoSink previous_sink{};
            ScopedLazyPsoTrack(GpuState& s, bool enable) noexcept : tracked(s), active(enable) {
                if (active) {
                    tracked.frame0_lazy_pso_count = 0;
                    tracked.frame0_lazy_pso_ms = 0.0;
                    tracked.track_frame0_lazy_pso = true;
                    previous_sink = std::exchange(
                        active_sdl_frame0_lazy_pso_sink(),
                        SdlFrame0LazyPsoSink{&tracked.frame0_lazy_pso_count,
                                             &tracked.frame0_lazy_pso_ms});
                }
            }
            ~ScopedLazyPsoTrack() {
                if (active) {
                    tracked.track_frame0_lazy_pso = false;
                    active_sdl_frame0_lazy_pso_sink() = previous_sink;
                }
            }
        } lazy_pso_track{state, data_.cpu_profile};
        [[maybe_unused]] const auto track_lazy_pso_growth = [&](const auto& cache, auto&& body) {
            if (!state.track_frame0_lazy_pso) {
                body();
                return;
            }
            const std::size_t before = cache.size();
            const double t0 = monotonic_milliseconds();
            body();
            if (const std::size_t after = cache.size(); after > before) {
                state.frame0_lazy_pso_count += static_cast<std::uint32_t>(after - before);
                state.frame0_lazy_pso_ms += monotonic_milliseconds() - t0;
            }
        };
        const auto bind_thin_buffers = [](GpuMesh& row, const GpuHandle& args) {
            bind_sdl_thin_buffers(row, args);
        };
        // `update_material_bindings`, billed to the frame-0 encode profile's `thin_sync`.
        [[maybe_unused]] const auto sync_material_bindings =
            [&](const Scene& pass_scene, const upstream::RenderDrawList& list,
                const ShaderPassMatrices& pass, auto& rows) {
                const auto sync_detail =
                    state.frame0_enc_details.scope(Frame0EncodeDetail::thin_sync);
                update_material_bindings(pass_scene, engine, list, pass, rows, bind_thin_buffers);
            };
        [[maybe_unused]] auto& pass_blocks = data_.pass_blocks;
#if BBLITE_EXTERNAL_RENDERABLES
        state.external_passes.release_disposed(engine);
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& sprite_passes = data_.resources.sprite_passes;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& sprite_render_textures = data_.resources.sprite_render_textures;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& scene_sprite_pass = data_.resources.scene_sprite_pass;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        [[maybe_unused]] auto& has_scene_sprite_pass = data_.resources.has_scene_sprite_pass;
#endif
        // The scene's own pass camera, the one the frame's matrices were
        // settled from.
        const CameraRecord* const camera = scene_pass_camera(engine, scene);
        [[maybe_unused]] auto& frame_buffer_uploads = *data_.frame_buffer_uploads;
        [[maybe_unused]] auto& width = current_frame().width;
        [[maybe_unused]] auto& height = current_frame().height;
        [[maybe_unused]] const auto& matrix = current_frame().frame_camera.view_projection;
        [[maybe_unused]] const auto& frame_view = current_frame().frame_camera.view;
        [[maybe_unused]] const auto& frame_projection = current_frame().frame_camera.projection;
        [[maybe_unused]] const auto& frame_camera_position =
            current_frame().frame_camera.camera_position;
        [[maybe_unused]] auto& frame_pass_matrices = current_frame().frame_pass_matrices;
        [[maybe_unused]] const auto& capture_frame = current_frame().capture_frame;
        [[maybe_unused]] auto& swapchain = current_frame().swapchain;
        [[maybe_unused]] auto& command = current_frame().command;
        [[maybe_unused]] auto& capture_texture = current_frame().capture_texture;
        [[maybe_unused]] auto& visible_color = current_frame().visible_color;
        bool& swapchain_opaque = current_frame().swapchain_opaque;
        swapchain_opaque = scene_pass_clear_color(scene).a >= 1.0f;
#if BBLITE_COMPUTE_FRAME_GRAPH
        SdlGpuCommand surface_command{nullptr};
        if (const auto prefix_phase = enc_profile.scope(EncPhase::compute_prefix);
            compute_frame_prefix_deferred(engine)) {
            surface_command = std::move(command);
            command = SdlGpuCommand{SDL_AcquireGPUCommandBuffer(state.device)};
            if (!command)
                gpu_error("SDL_AcquireGPUCommandBuffer shadow prefix");
        }
#endif
#if BBLITE_PINNED_MATERIALS
        const auto cached_pinned_lights_block =
            [&](const Scene& light_scene) -> const std::vector<std::uint8_t>& {
            if (state.pass_lights_cache.serial != state.encode_frame_serial ||
                state.pass_lights_cache.scene != &light_scene) {
                state.pass_lights_cache.bytes = pinned_lights_block(light_scene, engine);
                state.pass_lights_cache.scene = &light_scene;
                state.pass_lights_cache.serial = state.encode_frame_serial;
            }
            return state.pass_lights_cache.bytes;
        };
#endif
        ++state.encode_frame_serial;
        state.pass_uniforms.counters.reset();
        state.no_discard_draws = {};
#if BBLITE_PBR_VARIANTS > 0
        state.pinned_variant_cache.clear();
#endif
        current_frame().graph = scene.has_frame_passes();
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        {
            const auto ui_phase = enc_profile.scope(EncPhase::ui);
            current_frame().ui_frame =
                &record_ui_rml_frame(*data_.resources.ui_runtime, width, height);
            current_frame().present_swapchain = swapchain;
            swapchain = state.ui_readable_surface.target(
                state.device, swapchain, swapchain_format, width, height,
                ui_frame_reads_target(*current_frame().ui_frame) &&
                    !(capture_frame && data_.frame_options.capture_ui));
        }
#endif
        if (!engine.render_targets.empty()) {
            const auto fg_tex_phase = enc_profile.scope(EncPhase::fg_tex);
            create_frame_graph_textures(state, engine, swapchain_format, width, height);
        }

        // Every registered scene's frame graph (`whole_frame`), or, after a
        // direct scene pass, what each later scene records.
        const auto encode_frame_graphs = [&](bool whole_frame) {
            if (whole_frame) {
                capture_texture = nullptr;
            }
            [[maybe_unused]] const bool need_readable_present =
                capture_frame
#if BBLITE_SCREENSHOT_CAPTURE
                || has_pending_screenshot_requests(engine)
#endif
                ;
#if BBLITE_HAS_TAA
            // Only a frame running a TAA task submits temporally; any other
            // encodes as a build without TAA does.
            const bool temporal = frame_has_temporal_task(engine, data_.active_registered_scenes);
            // Queue occurrences, preserving task aliases and cross-scene order.
            // No draw is encoded if a later logical hook throws.
            std::vector<
                std::variant<PreparedSdlScenePass, PreparedSdlPostProcessPass, PreparedSdlCopyPass>>
                temporal_passes;
            {
#endif
                const auto overlay_targets = overlay_color_targets(data_.active_registered_scenes);
                // Each registered context owns its tasks, camera and draw indices.
                // Finish its graph before composing the next context's surface.
                for (std::size_t graph_layer = 0;
                     graph_layer < data_.active_registered_scenes.size(); ++graph_layer) {
                    const Scene& graph_scene = *data_.active_registered_scenes[graph_layer];
                    // After a direct pass, each later scene records its own graph.
                    if (!whole_frame && !graph_scene.has_frame_passes())
                        continue;
                    auto& graph_meshes =
                        graph_layer == 0 ? state.meshes : state.overlay_meshes[graph_layer - 1];
                    [[maybe_unused]] const auto& graph_plan =
                        graph_layer == 0 ? render_plan : overlay_plans[graph_layer - 1];
                    const PixelViewport graph_extent =
                        scene_surface_extent(engine, graph_scene, width, height);
                    // The layer's own scene pass, whose matrix the slot-zero
                    // push carries between tasks.
                    const PassCamera graph_pass = build_kept_pass_camera(
                        graph_scene, engine, scene_pass_camera(engine, graph_scene),
                        graph_extent.width, graph_extent.height, pass_blocks.scene(graph_scene));
                    const std::array<float, 16>& graph_matrix = graph_pass.matrices.view_projection;
                    // A geometry task renders through its scene's camera.
                    const PassCamera geometry_pass = build_pass_camera(
                        graph_scene, engine, geometry_pass_camera(engine, graph_scene),
                        graph_extent.width, graph_extent.height);
#if BBLITE_SHADOW_RECEIVERS
                    auto shadows_phase = enc_profile.scope(EncPhase::shadows);
                    update_shadow_generators(state, graph_scene, engine, frame_buffer_uploads);
                    if (const std::vector<TaskHandle> moved =
                            take_moved_task_lists(state.shadow_refresh);
                        !moved.empty()) {
                        rebuild_task_draw_lists(&moved);
#if BBLITE_WORKERS
                        const double prewarm_t0 =
                            state.track_frame0_lazy_pso ? monotonic_milliseconds() : 0.0;
                        const std::size_t built = prewarm_task_handles(graph_scene, moved);
                        if (state.track_frame0_lazy_pso && built > 0u) {
                            state.frame0_lazy_pso_count += static_cast<std::uint32_t>(built);
                            state.frame0_lazy_pso_ms += monotonic_milliseconds() - prewarm_t0;
                        }
#endif
                    }
                    // CSM receiver-data callbacks can rewrite a shader storage
                    // buffer; publish that rewrite before any caster or colour
                    // draw in this command buffer reads it.
                    sync_shader_storage_buffers(state, engine, frame_buffer_uploads);
                    shadows_phase.end();
#endif
                    // Pre-stage steady-frame geometry task params so they share the
                    // single pre-graph transfer map and copy pass instead of opening
                    // an extra copy pass mid-graph.
#if BBLITE_PINNED_MATERIALS
                    if (!upstream::geometry_task_skips(geometry_pass.camera)) {
                        for (const TaskHandle pass_handle : graph_scene.frame_passes()) {
                            if (pass_handle.value >= engine.frame_tasks.size() ||
                                pass_handle.value >= state.geometry_tasks.size())
                                continue;
                            const FrameTaskRecord& pass_task =
                                handle_at(engine.frame_tasks, pass_handle);
                            if (pass_task.kind != FrameTaskKind::geometry ||
                                !frame_task_executes(pass_task))
                                continue;
                            GpuGeometryTask& geom = handle_at(state.geometry_tasks, pass_handle);
                            geom.params_uploaded_this_frame = false;
                            if (geom.has_previous_view_projection && geom.params) {
                                const PinnedGeometryParams pre_params =
                                    pinned_geometry_params(geom.previous_view_projection,
                                                           *geometry_pass.camera,
                                                           pass_task.geometry);
                                frame_buffer_uploads.update(geom.params, &pre_params,
                                                            sizeof(pre_params));
                                geom.params_uploaded_this_frame = true;
                            }
                        }
                    }
#endif
                    // Record staged frame uploads together with any shadow/storage
                    // writes from this graph layer in one transfer map and copy pass.
                    frame_buffer_uploads.record(command);
                    SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, graph_matrix.data(),
                                                             sizeof(graph_matrix));

                    // The task encoding now: every target lookup below
                    // resolves through `pal::resolve_render_target` naming it.
                    pal::TargetUser target_user = pal::frame_pass_target_user;
                    const auto target_texture = [&](RenderTargetHandle handle, bool sampled,
                                                    bool depth_only = false) {
                        if (handle.value >= state.render_targets.size()) {
                            pal::refuse_invalid_frame_handle(
                                "Frame graph render target handle is invalid.");
                        }
                        const RenderTargetRecord& record =
                            pal::resolve_render_target(engine, handle, target_user);
                        if (record.swapchain)
                            return swapchain;
                        const GpuRenderTarget& target = handle_at(state.render_targets, handle);
                        if (depth_only) {
                            if (!record.sampled_depth || !target.depth) {
                                pal::fail_render_target_has_no_texture();
                            }
                            return target.depth;
                        }
                        if (pal::render_target_samples_depth(record)) {
                            if (sampled && record.has_depth && target.depth) {
                                return target.depth_copy ? target.depth_copy : target.depth;
                            }
                            pal::fail_render_target_has_no_texture();
                        }
                        return sampled ? target.sampled_color : target.color;
                    };
                    /** The depth texture a reference names. */
                    const auto task_depth_texture =
                        [&](const RenderTextureRef& reference) -> SDL_GPUTexture* {
                        if (reference.source != RenderTextureSource::geometry_depth ||
                            reference.task.value >= state.geometry_tasks.size()) {
                            throw std::runtime_error(
                                "Render task depth must name a geometry task.");
                        }
                        SDL_GPUTexture* depth =
                            handle_at(state.geometry_tasks, reference.task).depth;
                        if (!depth) {
                            throw std::runtime_error("Geometry task has no depth attachment to "
                                                     "share.");
                        }
                        return depth;
                    };
                    const auto source_texture =
                        [&](const RenderTextureRef& source) -> SDL_GPUTexture* {
                        if (source.source == RenderTextureSource::render_target) {
                            return target_texture(source.target, true, source.depth_only);
                        }
                        if (source.source == RenderTextureSource::task_output)
                            return SdlTaskOutputOwners::of(engine, source.task)
                                .texture(state, engine, source.task);
                        const FrameTaskRecord& task = handle_at(engine.frame_tasks, source.task);
                        if (task.kind != FrameTaskKind::geometry) {
                            throw std::runtime_error("Frame graph source task is not geometry.");
                        }
                        if (source.source == RenderTextureSource::geometry_output) {
                            return target_texture(task.geometry.target, true);
                        }
                        const auto found = std::find_if(
                            task.geometry.attachments.begin(), task.geometry.attachments.end(),
                            [&](const GeometryTextureDescription& description) {
                                return description.type == source.geometry_type;
                            });
                        if (found == task.geometry.attachments.end()) {
                            throw std::runtime_error(
                                "Geometry source attachment was not requested.");
                        }
                        const std::size_t attachment_index = static_cast<std::size_t>(
                            std::distance(task.geometry.attachments.begin(), found));
                        return handle_at(state.geometry_tasks, source.task)
                            .sampled_colors[attachment_index];
                    };
#if BBLITE_STANDARD_VARIANTS > 0
                    // A material sampling a render target is no task's own
                    // target: its refusal names the material, as on Dawn.
                    const auto material_texture =
                        [&](const RenderTextureRef& source) -> SDL_GPUTexture* {
                        const pal::ScopedTargetUser material_user(target_user,
                                                                  pal::frame_pass_target_user);
                        return source_texture(source);
                    };
#endif
                    // The compiler-owned default render task replaces the
                    // ordinary scene pass when another feature (notably a
                    // shadow generator) materializes the frame graph. Its
                    // auto-mirrored mesh lists are only the opaque/transparent
                    // stages, so retain the background stages explicitly around
                    // those lists. Arbitrary user render tasks keep their own
                    // render-list-only contract (`scene_stages == false`).
#if BBLITE_PINNED_BACKGROUNDS
                    // A compiler-owned scene-stage task draws the background
                    // arms around its mirrored lists, each over the task's
                    // own scene block -- which a camera-less task keeps as it
                    // was. The mesh paths read slot zero as the task matrix,
                    // so it is restored after.
                    const auto draw_task_background =
                        [&](SDL_GPURenderPass* task_pass, TaskHandle task_handle,
                            const std::array<float, 16>& task_matrix,
                            const CameraRecord* task_camera,
                            std::optional<upstream::PinnedBackgroundArmKind> kind) {
                            if (!kind)
                                return;
                            draw_background_arm(
                                command, task_pass, state.background_arm(*kind),
                                write_pass_scene_block(pass_blocks.task(task_handle), graph_scene,
                                                       engine, task_camera, task_matrix));
                            SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, task_matrix.data(),
                                                                     sizeof(task_matrix));
                        };
#endif
#if BBLITE_HAS_BILLBOARDS
                    const auto draw_task_billboards =
                        [&](SDL_GPURenderPass* pass, BillboardDepthMode mode,
                            const upstream::SceneUniforms& scene_block) {
                            for (const BillboardPass& billboard : state.billboard_passes) {
                                if (handle_at(engine.billboard_systems, billboard.system)
                                        .depth_mode != mode) {
                                    continue;
                                }
                                record_billboard_pass(command, pass, engine, billboard,
                                                      scene_block);
                            }
                        };
#endif
                    const auto draw_scene = [&](const Scene& draw_context,
                                                std::vector<GpuMesh>& draw_meshes,
                                                SDL_GPURenderPass* task_pass,
                                                const std::vector<SDL_GPUGraphicsPipeline*>&
                                                    shader_variant_pipelines,
                                                const std::vector<SDL_GPUGraphicsPipeline*>&
                                                    shader_variant_a2c_pipelines,
                                                [[maybe_unused]] const std::array<float, 16>&
                                                    draw_matrix,
                                                // Null for a pass without a camera.
                                                [[maybe_unused]] const CameraRecord* draw_camera,
                                                // The three matrices this pass
                                                // renders with, for a shader
                                                // material declaring the product
                                                // or either of its factors.
                                                [[maybe_unused]] const ShaderPassMatrices&
                                                    draw_pass_matrices,
                                                // The frame task this pass is, or
                                                // none for a scene's own pass:
                                                // whose scene block it keeps.
                                                [[maybe_unused]] std::optional<TaskHandle>
                                                    pass_task,
                                                const upstream::RenderDrawLists& draw_lists,
                                                [[maybe_unused]] const FrameTaskRecord*
                                                    geometry_task,
                                                [[maybe_unused]] const PinnedGeometryParams*
                                                    geometry_params,
                                                [[maybe_unused]] SDL_GPUBuffer*
                                                    geometry_params_buffer,
                                                // A geometry task's velocity
                                                // history, updated for the frame.
                                                [[maybe_unused]] const PinnedVelocityHistory*
                                                    velocity_history,
                                                // Set when this pass renders one
                                                // generator's shadow map: the
                                                // pass block takes the light's
                                                // own matrices and every pipeline
                                                // renders standard-Z.
                                                [[maybe_unused]] const ShadowGeneratorRecord*
                                                    shadow_generator = nullptr,
                                                [[maybe_unused]] bool draw_scene_billboard_stages =
                                                    false
#if BBLITE_HAS_TAA
                                                ,
                                                std::vector<PreparedSdlDraw>* deferred = nullptr,
                                                const std::shared_ptr<PersistentSceneUniforms>&
                                                    deferred_scene = {}
#endif
                                                ,
                                                std::optional<ShaderTaskTarget> shader_target = {},
                                                // The task's colour-pass plan and the hook
                                                // that ends, grabs and resumes its pass.
                                                pal::TaskPassBreaks* pass_breaks = nullptr,
                                                std::optional<
                                                    pal::FunctionRef<SDL_GPURenderPass*()>>
                                                    resume_pass = {},
                                                // The task's external renderables, bound
                                                // and prepared for its target.
                                                [[maybe_unused]] const ExternalRenderablePass*
                                                    externals = nullptr,
                                                [[maybe_unused]] std::optional<
                                                    pal::FunctionRef<SDL_GPURenderPass*()>>
                                                    after_opaque = {}
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                                ,
                                                const SdlThinCullPassOverrides* thin_cull = nullptr
#endif
                                                ,
                                                bool transparent_bindings_synced = false
                    ) {
                        const bool opaque_bindings_synced =
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                            thin_cull && thin_cull->opaque_bindings_synced;
#else
                            false;
#endif
                        if (!opaque_bindings_synced) {
                            sync_material_bindings(draw_context, draw_lists.opaque,
                                                   draw_pass_matrices, draw_meshes);
                        }
                        if (!transparent_bindings_synced) {
                            sync_material_bindings(draw_context, draw_lists.transparent,
                                                   draw_pass_matrices, draw_meshes);
                        }
                        // Composed materials must use the render task's sample count,
                        // just as custom materials do, rather than the main target's.
                        [[maybe_unused]] const auto task_samples =
                            shader_target
                                ? std::optional<SDL_GPUSampleCount>{shader_target->samples}
                                : std::optional<SDL_GPUSampleCount>{};
                        bool scene_matrix_bound = true;
                        // One dispatch for both passes; only the sources
                        // differ (`secondary_pipeline_for`).
                        const SecondaryPipelines secondary{
                            &shader_variant_pipelines,
                            &shader_variant_a2c_pipelines,
                        };
                        const auto pipeline_for = [&](upstream::RenderPipelineKind kind,
                                                      std::uint32_t shader_variant,
                                                      bool use_no_discard) {
                            if (pipeline_kind_traits(kind).family ==
                                upstream::RenderMaterialKind::shader) {
                                if (shader_target) {
                                    return shader_task_pipeline(state, shader_variant, kind,
                                                                *shader_target, use_no_discard);
                                }
                                if (shadow_generator) {
                                    const bool effective_shadow_nd =
                                        use_no_discard &&
                                        upstream::shader_variant_info(shader_variant)
                                            .depth_only_fragment;
                                    const SecondaryPipelines shadow_secondary{
                                        effective_shadow_nd
                                            ? &state.shader_no_discard_shadow_pipelines
                                            : &state.shader_shadow_pipelines,
                                        effective_shadow_nd
                                            ? &state.shader_no_discard_shadow_pipelines
                                            : &state.shader_shadow_pipelines,
                                    };
                                    if (SDL_GPUGraphicsPipeline* fast = secondary_pipeline_for(
                                            shadow_secondary, kind, shader_variant,
                                            "task dispatch")) {
                                        return fast;
                                    }
                                    return ensure_shader_variant_shadow_pipeline(
                                        state, shader_variant, kind.clockwise_front_face,
                                        effective_shadow_nd);
                                }
                                const SecondaryPipelines active_secondary =
                                    use_no_discard
                                        ? SecondaryPipelines{&state.shader_no_discard_pipelines,
                                                             &state.shader_no_discard_a2c_pipelines}
                                        : secondary;
                                if (SDL_GPUGraphicsPipeline* fast = secondary_pipeline_for(
                                        active_secondary, kind, shader_variant, "task dispatch")) {
                                    return fast;
                                }
                                return ensure_shader_variant_pipeline(
                                    state, shader_variant, kind.clockwise_front_face,
                                    pipeline_kind_wants_a2c(kind), use_no_discard);
                            }
                            if (shader_target &&
                                (shader_target->color != state.frame_color_format ||
                                 shader_target->depth != state.depth_format ||
                                 shader_target->samples != state.sample_count))
                                throw std::runtime_error(
                                    "Grid task pipelines require the frame attachment formats and sample count.");
                            return secondary_pipeline_for(secondary, kind, shader_variant,
                                                          "task dispatch");
                        };
#if BBLITE_PINNED_MATERIALS
                        // The pass's scene and lights blocks, once per pass
                        // rather than per draw: their builders run camera and
                        // view math whose repetition was pure cost. Every
                        // pinned family reads them, the node graphs included --
                        // this is the frame-state question, not the
                        // composed-variant one.
                        if (!draw_camera && shadow_generator) {
                            throw std::runtime_error(
                                "A shadow caster pass fills its scene block's camera lanes from "
                                "the scene's active camera; a scene without one is not reached.");
                        }
                        // The caller skips a camera-less geometry task, as the pin does.
                        if (!draw_camera && geometry_task) {
                            throw std::runtime_error(
                                "A geometry task without a camera does not execute.");
                        }
                        // A pass without a camera pushes the block it last
                        // wrote, as the pin's task keeps its scene UBO.
                        upstream::SceneUniforms pass_scene_block =
                            // Geometry tasks writeSceneUBO on every execution.
                            geometry_task ? pinned_scene_block(draw_context, engine, *draw_camera,
                                                               draw_matrix)
                            :
#if BBLITE_HAS_TAA
                            deferred_scene
                                ? temporal_clean_scene_block(*deferred_scene)
                                :
#endif
                                write_pass_scene_block(pass_blocks.pass(draw_context, pass_task),
                                                       draw_context, engine, draw_camera,
                                                       draw_matrix);
#if BBLITE_SHADOW_RECEIVERS
                        // The pin installs the light-space matrices on a camera
                        // facade whose caches it pins, so its caster pass reads
                        // them straight back. There is no facade here: the pass
                        // block takes the generator's own biased view-projection
                        // and its light-space view directly.
                        // The PASS's own matrices, not the generator's: a
                        // cascaded generator renders one pass per cascade and
                        // each carries its own cascade's pair, which the
                        // caller has already resolved into these two.
                        if (shadow_generator && draw_pass_matrices.view) {
                            pass_scene_block.viewProjection = draw_matrix;
                            pass_scene_block.view = *draw_pass_matrices.view;
                        }
#endif
                        // A caster pass of the two COMPOSED families declares
                        // no lights block in either stage -- its fragment is
                        // the no-colour view -- so building the pin's 16-entry
                        // array for it would be ~2 KB zeroed and copied per
                        // frame for nothing. A node caster is the exception:
                        // the pin re-compiles the graph's own bodies for it, so
                        // its fragment still runs the lighting the graph wrote
                        // and still declares `nmeLights`. The exception is the
                        // NODE SHADOW define, not the node variant one -- a
                        // graph that neither casts nor receives never reaches a
                        // caster pass, and would otherwise pay for one.
                        static const std::vector<std::uint8_t> empty_lights_block{};
                        const auto& pass_lights_block =
#if BBLITE_SHADOW_RECEIVERS && BBLITE_NODE_SHADOWS == 0
                            shadow_generator ? empty_lights_block :
#endif
                                             cached_pinned_lights_block(draw_context);
#if BBLITE_RECT_AREA_LIGHTS
                        prepare_area_lighting(state, draw_context, engine);
#endif
#endif
                        SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
                        state.pass_uniforms.reset();
                        const bool depth_only_pass =
                            shadow_generator != nullptr ||
                            (shader_target &&
                             shader_target->color == SDL_GPU_TEXTUREFORMAT_INVALID);
                        // `[gpu][scene-groups]`: the pass segment that starts another timed
                        // group, on the frame that times them; no key is `other`.
                        const auto enter_profile_group =
                            [&](const std::optional<SdlSceneDrawProfile::GroupKey>& group) {
                                if (!data_.scene_draw_profile.collecting())
                                    return;
                                if (SDL_GPURenderPass* const segment =
                                        data_.scene_draw_profile.enter_group(group)) {
                                    task_pass = segment;
                                    bound_pipeline = nullptr;
                                    state.pass_uniforms.reset();
                                }
                            };
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                        // The pass's culls, while the opaque bucket draws from their buffers.
                        const SdlThinCullPassOverrides* bound_thin_cull = nullptr;
#endif
                        const auto draw_one =
                            [&](const upstream::RenderDrawCommand& draw,
                                const GpuState::SortedDrawEntry* resolved = nullptr) {
                                if (!upstream::render_item_draws_now(draw.item, engine))
                                    return;
                                if (draw.item_index >= draw_meshes.size()) {
                                    return;
                                }
                                GpuMesh& mesh = draw_meshes[draw.item_index];
                                const upstream::RenderItem& draw_item = draw.item;
                                const MaterialRecord* material =
                                    handle_find(engine.materials, draw_item.material);
                                // `[gpu][scene-draws]`: this draw, on the frame that collects
                                // it, before anything of it binds to the pass.
                                const auto profile_scene_draw = [&](std::size_t variant,
                                                                    bool no_discard,
                                                                    bool gpu_staged = false) {
                                    if (!data_.scene_draw_profile.collecting())
                                        return;
                                    const SdlSceneDrawProfile::GroupKey group{
                                        .kind = draw_item.material_kind,
                                        .variant = static_cast<std::uint32_t>(variant),
                                        .no_discard = no_discard,
                                        .alpha_blend = draw_item.bucket ==
                                                       upstream::RenderBucket::alpha_blend};
                                    enter_profile_group(group);
                                    data_.scene_draw_profile.add(
                                        group,
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                        thin_cull && thin_cull->find(draw.item_index) != nullptr,
#else
                                        false,
#endif
                                        gpu_staged, mesh.index_count, mesh.instance_count());
                                };
#if BBLITE_HAS_TAA
                                if (deferred &&
                                    draw_item.material_kind !=
                                        upstream::RenderMaterialKind::standard &&
                                    draw_item.material_kind != upstream::RenderMaterialKind::pbr) {
                                    throw std::runtime_error(
                                        "Deferred temporal rendering requires a prepared material draw adapter.");
                                }
#endif
#if BBLITE_PBR_VARIANTS > 0
                                // The task pass draws PBR through the pin's own
                                // stages exactly as the main pass does, from the
                                // task's own camera and matrix.
                                if (draw_item.material_kind == upstream::RenderMaterialKind::pbr) {
                                    const std::size_t task_shader =
                                        geometry_task ? static_cast<std::size_t>(
                                                            geometry_task->geometry.shader_index)
                                                      : npos;
                                    pal::PinnedVariantKey pinned_key;
                                    const std::size_t pinned_variant =
                                        (resolved && resolved->resolved_variant != invalid_handle)
                                            ? static_cast<std::size_t>(resolved->resolved_variant)
                                            : pinned_variant_for_draw_cached(
                                                  state.pinned_variant_cache, draw_context, engine,
                                                  draw, task_shader, &pinned_key);
                                    if (pinned_variant == npos) {
                                        gpu_error(
                                            ("PBR draw for mesh " +
                                             std::to_string(draw_item.mesh.value) + ", material " +
                                             std::to_string(draw_item.material.value) +
                                             " resolves no pinned variant in a "
                                             "render task: " +
                                             pal::pinned_variant_request(pinned_key, task_shader))
                                                .c_str());
                                    }
                                    ensure_pinned_slots(state, pinned_variant);
                                    profile_scene_draw(pinned_variant, false);
                                    draw_pinned_variant(
                                        state, command, task_pass, draw_context, engine,
                                        pass_scene_block, pass_lights_block, draw, mesh, material,
                                        pinned_variant, bound_pipeline, geometry_task,
                                        geometry_params, geometry_params_buffer,
                                        shadow_generator != nullptr
#if BBLITE_SHADOWS_ESM
                                        ,
                                        shadow_generator && shadow_generator->filter ==
                                                                ShadowFilter::esm_directional
                                            ? shadow_generator->esm_index
                                            : invalid_handle
#else
                                        ,
                                        invalid_handle
#endif
                                        ,
                                        task_samples, shader_target, &draw_pass_matrices,
                                        geometry_task && pass_task
                                            ? &handle_at(state.geometry_tasks, *pass_task)
                                            : nullptr
#if BBLITE_HAS_TAA
                                        ,
                                        deferred, deferred_scene
#endif
                                    );
                                    return;
                                }
#endif
#if BBLITE_STANDARD_VARIANTS > 0
                                // The task pass draws Standard through the
                                // pin's own stages exactly as it draws PBR,
                                // from the task's own camera and matrix.
                                if (draw_item.material_kind ==
                                    upstream::RenderMaterialKind::standard) {
                                    StandardVariantKey standard_key{};
                                    std::size_t standard_variant = npos;
                                    if (resolved && resolved->resolved_variant != invalid_handle) {
                                        standard_variant =
                                            static_cast<std::size_t>(resolved->resolved_variant);
                                        standard_key.features = resolved->resolved_features;
                                    } else {
                                        standard_variant = standard_variant_for_draw(
                                            draw_context, engine, draw,
                                            geometry_task
                                                ? static_cast<std::size_t>(
                                                      geometry_task->geometry.shader_index)
                                                : npos,
                                            &standard_key);
                                    }
                                    if (standard_variant == npos) {
                                        gpu_error(
                                            ("Standard draw for mesh " +
                                             std::to_string(draw_item.mesh.value) + ", material " +
                                             std::to_string(draw_item.material.value) +
                                             " resolves no composed variant in "
                                             "a render task: " +
                                             standard_variant_request(draw_context, engine, draw))
                                                .c_str());
                                    }
                                    profile_scene_draw(standard_variant, false);
                                    draw_standard_variant(
                                        state, command, task_pass, draw_context, engine,
                                        pass_scene_block, pass_lights_block, draw, mesh, material,
                                        standard_variant, standard_key.features, bound_pipeline,
                                        geometry_task, geometry_params,
                                        material_render_textures(material, material_texture),
                                        geometry_params_buffer, velocity_history,
                                        shadow_generator != nullptr
#if BBLITE_SHADOWS_ESM
                                        ,
                                        shadow_generator && shadow_generator->filter ==
                                                                ShadowFilter::esm_directional
                                            ? shadow_generator->esm_index
                                            : invalid_handle
#else
                                        ,
                                        invalid_handle
#endif
#if BBLITE_HAS_TAA
                                        ,
                                        deferred, deferred_scene
#endif
                                        ,
                                        task_samples, shader_target,
                                        geometry_task && pass_task
                                            ? &handle_at(state.geometry_tasks, *pass_task)
                                            : nullptr);
                                    return;
                                }
#else
                            if (draw_item.material_kind == upstream::RenderMaterialKind::standard) {
                                gpu_error("Standard draw in a build with no "
                                          "composed variant table; the "
                                          "transcribed fragment is retired.");
                            }
#endif
#if BBLITE_NODE_VARIANTS > 0
                                // A node graph in a task pass: a shadow caster,
                                // or -- when the task is a geometry-output one --
                                // the graph's own MRT view. The family's own
                                // dispatcher either way, with the task deciding
                                // which of the graph's compiled modules draws.
                                if (draw_item.material_kind == upstream::RenderMaterialKind::node) {
#if BBLITE_THIN_INSTANCES
                                    const bool node_culled =
#if BBLITE_THIN_INSTANCE_GPU_CULLING
                                        thin_cull && thin_cull->find(draw.item_index) != nullptr;
#else
                                        false;
#endif
                                    if (!node_culled) {
                                        synchronize_node_thin_draw(engine, draw_item, mesh,
                                                                   bind_thin_buffers);
                                    }
#endif
                                    profile_scene_draw(draw_item.shader_variant, false);
                                    draw_node_variant(
                                        state, command, task_pass, draw_context, engine,
                                        pass_scene_block, pass_lights_block, draw, mesh,
                                        draw_item.shader_variant, bound_pipeline,
                                        shadow_generator != nullptr, material,
#if BBLITE_SHADOWS_ESM
                                        shadow_generator && shadow_generator->filter ==
                                                                ShadowFilter::esm_directional
                                            ? shadow_generator->esm_index
                                            : invalid_handle,
#else
                                        invalid_handle,
#endif
                                        geometry_task, geometry_params, geometry_params_buffer,
                                        shader_target);
                                    return;
                                }
#else
                            if (draw_item.material_kind == upstream::RenderMaterialKind::node) {
                                gpu_error("a node material in a build with no "
                                          "composed graphs.");
                            }
#endif
                                std::optional<ShaderDrawMatrices> no_discard_draw_matrices;
                                std::optional<ShaderPassMatrices> no_discard_pass_matrices;
                                std::optional<ResolvedShaderStageBlock> no_discard_frag_block;
                                const bool use_no_discard = evaluate_shader_no_discard(
                                    state, draw_context, engine, draw_item, material,
                                    draw_pass_matrices, resolved, no_discard_draw_matrices,
                                    no_discard_pass_matrices, no_discard_frag_block);
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                // A draw whose cull ran its instance stage reads that stage's
                                // payload records through the variant's staged vertex stage.
                                const SdlThinCullOverride* const culled =
                                    bound_thin_cull && shader_target &&
                                            draw_item.material_kind ==
                                                upstream::RenderMaterialKind::shader
                                        ? bound_thin_cull->find(draw.item_index)
                                        : nullptr;
                                SdlThinCullStageProgram* const stage =
                                    culled && culled->stage_records ? culled->stage : nullptr;
                                profile_scene_draw(draw_item.shader_variant, use_no_discard,
                                                   stage != nullptr);
                                const StagedShaderVertex staged_vertex =
                                    stage ? stage->vertex() : StagedShaderVertex{};
                                const StagedShaderVertex* const staged =
                                    stage ? &staged_vertex : nullptr;
                                SDL_GPUGraphicsPipeline* pipeline =
                                    stage ? thin_cull_stage_pipeline(state, *stage, draw.pipeline,
                                                                     *shader_target, use_no_discard)
                                          : pipeline_for(draw.pipeline, draw.item.shader_variant,
                                                         use_no_discard);
#else
                                profile_scene_draw(draw_item.shader_variant, use_no_discard, false);
                                const StagedShaderVertex* const staged = nullptr;
                                SDL_GPUGraphicsPipeline* pipeline = pipeline_for(
                                    draw.pipeline, draw.item.shader_variant, use_no_discard);
#endif
                                if (!pipeline) {
                                    throw std::runtime_error(
                                        "Reached secondary render pipeline was not created.");
                                }
                                if (pipeline != bound_pipeline) {
                                    SDL_BindGPUGraphicsPipeline(task_pass, pipeline);
                                    bound_pipeline = pipeline;
                                    ++state.pass_uniforms.counters.pipelines;
                                }
                                if (draw_item.material_kind ==
                                    upstream::RenderMaterialKind::shader) {
                                    encode_shader_material_draw(
                                        state, command, task_pass, draw_context, engine, draw_item,
                                        material, mesh, draw_pass_matrices, scene_matrix_bound,
                                        use_no_discard,
                                        no_discard_pass_matrices ? &*no_discard_pass_matrices
                                                                 : nullptr,
                                        no_discard_frag_block ? &*no_discard_frag_block : nullptr,
                                        staged);
                                }
                                bind_mesh_vertex_buffers(task_pass, mesh, &state.pass_uniforms);
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                if (stage) {
                                    const SDL_GPUBufferBinding payload{culled->stage_records, 0};
                                    SDL_BindGPUVertexBuffers(task_pass, thin_cull_stage_buffer_slot,
                                                             &payload, 1);
                                }
#endif
                                state.pass_uniforms.bind_index_buffer(task_pass, mesh.indices,
                                                                      mesh.index_element_size);
                                ++state.pass_uniforms.counters.draws;
                                encode_sdl_gpu_indexed_draw(
                                    task_pass, mesh.index_count,
                                    mesh.indirect_args ? 0u : mesh.instance_count(),
                                    mesh.indirect_args);
                        };
                        const auto draw_list = [&](const auto& list) {
                            for (const upstream::RenderDrawCommand& draw : list.commands)
                                draw_one(draw, nullptr);
                        };
                        const auto draw_opaque_list = [&](const auto& list) {
                            const DepthCompare fallback_compare =
                                shader_target && shader_target->depth_compare
                                    ? *shader_target->depth_compare
                                    : pal::pass_depth_compare(shadow_generator != nullptr);
                            const bool has_depth =
                                !shader_target ||
                                shader_target->depth != SDL_GPU_TEXTUREFORMAT_INVALID;
                            const std::array<float, 16>* sort_view =
                                draw_camera ? draw_pass_matrices.view : nullptr;
                            const std::size_t task_shader =
                                geometry_task
                                    ? static_cast<std::size_t>(geometry_task->geometry.shader_index)
                                    : npos;
                            draw_sorted_opaque_list(state, draw_context, engine, draw_meshes, list,
                                                    depth_only_pass, shadow_generator != nullptr,
                                                    has_depth, fallback_compare,
                                                    draw_pass_matrices, sort_view, task_shader,
                                                    draw_one);
                        };
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
                        // An external binding at its place in either bucket.
                        const auto draw_external = [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_EXTERNAL_RENDERABLES
                            if (externals->draw(SdlWebGpuDevice::lend_render_pass(
                                                    externals->lent, command, task_pass),
                                                engine, index) > 0) {
                                bound_pipeline = nullptr;
                                state.pass_uniforms.reset_after_external_draw();
                                scene_matrix_bound = false;
                            }
#endif
                        };
#endif
                        {
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                            const SdlThinCullScope thin_cull_scope(draw_meshes, thin_cull);
                            bound_thin_cull = thin_cull;
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                            draw_opaque_bucket(draw_lists.opaque, externals, draw_opaque_list,
                                               draw_external);
#else
                            draw_opaque_list(draw_lists.opaque);
#endif
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                            bound_thin_cull = nullptr;
#endif
                        }
                        enter_profile_group(std::nullopt);
#if BBLITE_HAS_BILLBOARDS
                        if (draw_scene_billboard_stages) {
                            if (!draw_pass_matrices.view)
                                throw std::runtime_error(
                                    "Billboard scene stages require a view matrix.");
                            draw_task_billboards(task_pass, BillboardDepthMode::cutout,
                                                 write_billboard_scene_block(
                                                     pass_blocks.pass(draw_context, pass_task),
                                                     draw_context, engine, draw_camera, draw_matrix,
                                                     *draw_pass_matrices.view));
                            bound_pipeline = nullptr;
                            state.pass_uniforms.reset();
                        }
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                        if (after_opaque) {
                            task_pass = (*after_opaque)();
                            bound_pipeline = nullptr;
                            state.pass_uniforms.reset();
                        }
#endif
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
                        // Billboards and external renderables sort with the
                        // transparent meshes, as in the scene's own pass.
                        if (draw_scene_billboard_stages || externals) {
                            if (!draw_pass_matrices.view)
                                throw std::runtime_error(
                                    "Transparent ordering requires a view matrix.");
                            const auto& view = *draw_pass_matrices.view;
                            TransparentOrder order(draw_camera, view);
                            order.add_meshes(draw_lists.transparent, engine);
#if BBLITE_HAS_BILLBOARDS
                            const auto* block =
                                draw_scene_billboard_stages
                                    ? &write_billboard_scene_block(
                                          pass_blocks.pass(draw_context, pass_task), draw_context,
                                          engine, draw_camera, draw_matrix, view)
                                    : nullptr;
                            if (block)
                                order.add_billboards(engine, state.billboard_passes);
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                            if (externals)
                                order.add_externals(*externals, draw_context);
#endif
                            draw_transparent_bucket(
                                order, draw_lists.transparent, draw_list,
                                [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_HAS_BILLBOARDS
                                    if (!block)
                                        throw std::runtime_error(
                                            "A billboard was ordered without its scene block.");
                                    record_billboard_pass(command, task_pass, engine,
                                                          state.billboard_passes[index], *block);
                                    bound_pipeline = nullptr;
                                    state.pass_uniforms.reset();
                                    scene_matrix_bound = false;
#endif
                                },
                                draw_external);
                        } else
#endif
                            if (pass_breaks && resume_pass) {
                            if (!pass_breaks->enabled()) {
                                draw_list(draw_lists.transparent);
                            } else {
                                for (const upstream::RenderDrawCommand& draw_cmd :
                                     draw_lists.transparent.commands) {
                                    if (!sdl_command_draws_now(draw_cmd, engine, draw_meshes))
                                        continue;
                                    if (pass_breaks->before(
                                            handle_find(engine.materials, draw_cmd.item.material))) {
                                        task_pass = (*resume_pass)();
                                        bound_pipeline = nullptr;
                                        state.pass_uniforms.reset();
                                    }
                                    draw_one(draw_cmd, nullptr);
                                }
                            }
                        } else {
                            draw_list(draw_lists.transparent);
                        }
                    };

#if BBLITE_HAS_TAA
                    if (graph_layer == 0) {
                        for (const auto& registered : data_.active_registered_scenes) {
                            for (const TaskHandle recorded_handle : registered->frame_passes()) {
                                auto& recorded = handle_at(engine.frame_tasks, recorded_handle);
                                if (!recorded.post_process.taa)
                                    continue;
                                auto& first =
                                    state.post_process_tasks.at(recorded_handle.value).at(0);
                                if (first.temporal_recorded)
                                    continue;
                                upstream::record_taa_post_process(*recorded.post_process.taa, [&] {
                                    for (std::size_t child = 0;
                                         child < recorded.post_process.passes.size(); ++child) {
                                        track_lazy_pso_growth(state.post_process_programs, [&] {
                                            (void)prepare_post_process_pass(
                                                state, engine, recorded_handle, swapchain,
                                                swapchain_format, width, height, child,
                                                source_texture, target_texture);
                                        });
                                    }
                                });
                                first.temporal_recorded = true;
                            }
                        }
                    }
#endif
                    GpuTaskTimingSequence timing_sequence(engine, &graph_scene);
                    if (graph_layer == 0)
                        data_.gpu_pass_profiler.begin_frame(state.device, data_.frame);
#if BBLITE_LIGHT_COOKIES
                    {
                        const auto cookies_phase = enc_profile.scope(EncPhase::cookies);
                        prepare_light_cookies(state, engine, graph_scene, command);
                    }
#endif
                    const auto& frame_passes = graph_scene.frame_passes();
                    const RenderTargetHandle linear_scene_color_target =
                        graph_scene.state->linear_scene_tasks
                            ? graph_scene.state->linear_scene_tasks->scene_texture
                            : RenderTargetHandle{};
                    const RenderTargetHandle dust_color_target = [&]() -> RenderTargetHandle {
                        if (graph_scene.state->linear_scene_tasks)
                            return graph_scene.state->linear_scene_tasks->scene_texture;
                        if (graph_scene.state->default_render_task_handle.value <
                            engine.frame_tasks.size())
                            return handle_at(engine.frame_tasks,
                                             graph_scene.state->default_render_task_handle)
                                .render.target;
                        return {};
                    }();
                    const RenderTargetHandle linear_present_target =
                        pal::FrameOptions::linear_image_processing_source(engine, graph_scene);
                    const RenderTargetHandle linear_scene_depth_target =
                        [&]() -> RenderTargetHandle {
                        if (graph_scene.state->linear_scene_tasks &&
                            graph_scene.state->linear_scene_tasks->opaque_task.value <
                                engine.frame_tasks.size()) {
                            return render_task_depth_target(
                                handle_at(engine.frame_tasks,
                                          graph_scene.state->linear_scene_tasks->opaque_task)
                                    .render);
                        }
                        return {};
                    }();
                    const RenderTargetHandle dust_depth_target = [&]() -> RenderTargetHandle {
                        const TaskHandle owner =
                            graph_scene.state->linear_scene_tasks
                                ? graph_scene.state->linear_scene_tasks->opaque_task
                                : graph_scene.state->default_render_task_handle;
                        if (owner.value < engine.frame_tasks.size())
                            return render_task_depth_target(
                                handle_at(engine.frame_tasks, owner).render);
                        return {};
                    }();
                    const RenderTargetHandle default_render_color_target =
                        graph_scene.state->default_render_task_handle.value <
                                engine.frame_tasks.size()
                            ? handle_at(engine.frame_tasks,
                                        graph_scene.state->default_render_task_handle)
                                  .render.target
                            : RenderTargetHandle{};
                    const auto msaa_color_preserved_after =
                        [&](std::size_t current_pass_index,
                            RenderTargetHandle msaa_target) -> bool {
                        if (overlay_targets.contains(msaa_target.value))
                            return true;
                        if (pal::msaa_color_needed_after(engine, frame_passes, current_pass_index,
                                                         msaa_target, linear_scene_color_target,
                                                         dust_color_target, linear_present_target))
                            return true;
                        const bool linear_color_present =
                            graph_scene.linear_scene_color_enabled() &&
                            default_render_color_target == msaa_target;
                        const std::size_t count = frame_passes.size();
                        for (std::size_t offset = 1; offset <= count; ++offset) {
                            const std::size_t idx = (current_pass_index + offset) % count;
                            const FrameTaskRecord& next =
                                handle_at(engine.frame_tasks, frame_passes[idx]);
                            if (!frame_task_executes(next))
                                continue;
                            if (next.kind == FrameTaskKind::render &&
                                next.render.target == msaa_target) {
                                if (next.render.clear)
                                    break;
                                return true;
                            }
                            if (next.kind == FrameTaskKind::geometry &&
                                next.geometry.target == msaa_target) {
                                if (next.geometry.clear_target)
                                    break;
                                return true;
                            }
#if BBLITE_HAS_EFFECT_TASK
                            if (next.kind == FrameTaskKind::effect &&
                                next.effect.target == msaa_target) {
                                if (next.effect.clear)
                                    break;
                                return true;
                            }
#endif
                            if (next.kind == FrameTaskKind::copy) {
                                if (frame_options.skip_copy_task(next.copy))
                                    continue;
                                if (linear_color_present && next.copy.name == "default-present")
                                    return true;
                                if (next.copy.target == msaa_target && next.copy.has_viewport &&
                                    !frame_options.full_copy_viewport(next.copy))
                                    return true;
                            }
                        }
                        return false;
                    };
                    for (std::size_t pass_index = 0; pass_index < frame_passes.size();
                         ++pass_index) {
                        const TaskHandle handle = frame_passes[pass_index];
                        [[maybe_unused]] FrameTaskRecord& task =
                            handle_at(engine.frame_tasks, handle);
                        if (!frame_task_executes(task))
                            continue;

                        const pal::ScopedTargetUser task_target_user(target_user,
                                                                     pal::task_target_user(task));
                        const auto timing_scope = timing_sequence.scoped_task(engine, handle);
#if BBLITE_COMPUTE_FRAME_GRAPH
                        if (task.kind == FrameTaskKind::compute) {
                            const auto prefix_phase = enc_profile.scope(EncPhase::compute_prefix);
                            if (surface_command) {
                                if (!command.submit())
                                    gpu_error("SDL_SubmitGPUCommandBuffer shadow prefix");
                                command = std::exchange(surface_command, SdlGpuCommand{nullptr});
                                begin_compute_frame_prefix(engine, true);
                                ++state.storage_cache_serial;
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                if (state.thin_cull)
                                    state.thin_cull->frame_completed.clear();
#endif
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 0, graph_matrix.data(), sizeof(graph_matrix));
                            }
                            continue;
                        }
#endif
                        const auto task_phase = enc_profile.scope(frame0_task_phase(task));
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                        // The span the profiler opens for this task on a frame it times.
                        std::size_t pass_profile_span = data_.gpu_pass_profiler.active_spans.size();
#endif
                        const auto pass_profile_scope = data_.gpu_pass_profiler.scope(
                            command, [&]() -> std::string { return gpu_pass_profile_name(task); });
                        const auto scene_draws_scope = data_.scene_draw_profile.scope(
                            data_.frame, task,
                            [&]() -> std::string { return gpu_pass_profile_name(task); });
#if BBLITE_HAS_TAA
                        if (temporal && task.kind != FrameTaskKind::render &&
                            task.kind != FrameTaskKind::post_process &&
                            task.kind != FrameTaskKind::geometry &&
                            task.kind != FrameTaskKind::ssao && task.kind != FrameTaskKind::copy) {
                            throw std::runtime_error(
                                "Temporal submission requires a prepared frame-task encoding adapter.");
                        }
#endif
                        if (task.kind == FrameTaskKind::render) {
                            const RenderTargetRecord& target_record =
                                pal::resolve_render_target(engine, task.render.target, target_user);
                            GpuRenderTarget& target = pal::resolve_gpu_target(
                                engine, state.render_targets, task.render.target, target_user);
#if BBLITE_HAS_TAA
                            // A colour pass needs its colour texture; a
                            // depth-only one queues as the pin's no-colour
                            // pass, over its own scene UBO.
                            if (temporal && (task.source_scene != graph_scene.state ||
                                             task.render.scene_stages ||
                                             task.render.shadow_generator.value != invalid_handle ||
                                             (target_record.has_color && !target.color))) {
                                throw std::runtime_error(
                                    "Temporal source requires a prepared Standard color or depth-only pass in its owning scene.");
                            }
#endif
                            CameraRecord* const task_camera = task_pass_camera(engine, task);
#if BBLITE_HAS_TAA
                            if (temporal) {
                                validate_temporal_source(engine, task, task_camera,
                                                         handle_at(task_draw_lists, handle));
                                prepare_temporal_scene_uniforms(task, task_camera, target.width,
                                                                target.height, graph_extent.width,
                                                                graph_extent.height,
                                                                [](const float*, std::size_t) {});
                            }
#endif
                            // `_writePassSceneUBO` folds the camera's own
                            // viewport into whichever extent the task was
                            // configured for -- the canvas or the target.
                            const bool canvas_extent = task.render.canvas_size;
                            CameraPassMatrices task_camera_pass = camera_pass_matrices(
                                graph_scene, engine, task_camera,
                                canvas_extent ? graph_extent.width
                                              : static_cast<double>(target.width),
                                canvas_extent ? graph_extent.height
                                              : static_cast<double>(target.height),
                                true);
                            keep_view_projection(task_camera_pass, task_camera,
                                                 pass_blocks.task(handle), graph_scene, engine,
                                                 canvas_extent ? graph_extent.width
                                                               : static_cast<double>(target.width),
                                                 canvas_extent
                                                     ? graph_extent.height
                                                     : static_cast<double>(target.height));
                            // A shadow task renders from the light, not from
                            // a camera: the generator's own matrices replace
                            // the product below, which stays the zero matrix
                            // and is never pushed.
                            const bool shadow_task =
                                task.render.shadow_generator.value != invalid_handle;
                            if (shadow_task)
                                task_camera_pass.view_projection = {};
                            const std::array<float, 16>& task_matrix =
                                task_camera_pass.view_projection;
                            [[maybe_unused]] const std::array<float, 16>& task_view =
                                task_camera_pass.view;
                            ShaderPassMatrices task_pass_matrices = task_camera_pass.pass();
                            task_pass_matrices.task = handle;
                            if (!shadow_task) {
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 0, task_matrix.data(), sizeof(task_matrix));
                            }
#if BBLITE_SHADOW_RECEIVERS
                            if (task.render.shadow_generator.value <
                                engine.shadow_generators.size()) {
                                // The pin's render gate: `renderEsmShadowMap` /
                                // `renderPcfShadowMap` return before the caster
                                // pass and both blur passes when nothing moved
                                // since the last render, and the map textures
                                // persist — the receiver keeps sampling last
                                // render's bit-identical content. The verdict
                                // was written onto the gate by
                                // `refresh_shadow_generators` earlier this
                                // frame.
                                const pal::ShadowTaskPass caster_plan =
                                    pal::shadow_task_pass(engine, state.shadow_refresh, task);
                                if (caster_plan.copy_layers) {
                                    const GpuRenderTarget& cache_target = pal::resolve_gpu_target(
                                        engine, state.render_targets, caster_plan.copy_source,
                                        target_user);
                                    SdlCopyPass layer_copy{SDL_BeginGPUCopyPass(command)};
                                    for (const std::uint32_t layer : *caster_plan.copy_layers) {
                                        SDL_GPUTextureLocation copy_source{};
                                        copy_source.texture = cache_target.depth;
                                        copy_source.layer = layer;
                                        SDL_GPUTextureLocation copy_destination{};
                                        copy_destination.texture = target.depth;
                                        copy_destination.layer = layer;
                                        SDL_CopyGPUTextureToTexture(layer_copy, &copy_source,
                                                                    &copy_destination, target.width,
                                                                    target.height, 1, false);
                                    }
                                }
                                if (!caster_plan.draws)
                                    continue;
                                if (!target_record.has_depth || !target.depth) {
                                    throw std::runtime_error(
                                        "Shadow render task has no depth attachment.");
                                }
                                const ShadowGeneratorRecord& generator = handle_at(
                                    engine.shadow_generators, task.render.shadow_generator);
                                // A cascaded generator has one pass per
                                // cascade, each clearing and writing its own
                                // layer of the shared depth array and
                                // rendering through that cascade's own biased
                                // view-projection. Every other generator has
                                // one pass, one layer and one pair.
                                const pal::ShadowCasterMatrices caster =
                                    pal::shadow_caster_matrices(engine, task);
                                const std::array<float, 16>& caster_view_projection =
                                    caster.view_projection;
                                const std::array<float, 16>& caster_view = caster.view;
                                SDL_GPUDepthStencilTargetInfo shadow_depth{};
                                shadow_depth.texture = target.depth;
                                shadow_depth.layer = static_cast<Uint8>(task.render.depth_layer);
                                // The pin's own shadow target clears to ITS
                                // far value, which standard-Z puts at 1 where
                                // this port's reverse-Z puts it at 0.
                                shadow_depth.clear_depth = pass_depth_clear(true);
                                shadow_depth.load_op = caster_plan.load_depth
                                                           ? SDL_GPU_LOADOP_LOAD
                                                           : SDL_GPU_LOADOP_CLEAR;
                                shadow_depth.store_op = target_record.has_color
                                                            ? SDL_GPU_STOREOP_DONT_CARE
                                                            : SDL_GPU_STOREOP_STORE;
                                shadow_depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                                shadow_depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
                                // An ESM caster pass STORES a colour: the
                                // exponential depth its material view writes.
                                // A PCF one has no colour attachment at all,
                                // which is the difference between the two
                                // pinned targets.
                                SDL_GPUColorTargetInfo shadow_color{};
                                if (target_record.has_color) {
                                    if (!target.color) {
                                        throw std::runtime_error("ESM shadow task has no colour "
                                                                 "attachment.");
                                    }
                                    shadow_color.texture = target.color;
                                    shadow_color.load_op = SDL_GPU_LOADOP_CLEAR;
                                    shadow_color.store_op = SDL_GPU_STOREOP_STORE;
                                    // `createRenderTask({clrColor:{0,0,0,0}})`.
                                    shadow_color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
                                }
                                ShaderPassMatrices caster_pass_matrices{
                                    caster_view_projection.data(), &caster_view, nullptr};
                                caster_pass_matrices.camera_position =
                                    &task_camera_pass.camera_position;
                                caster_pass_matrices.shadow_camera_facade = true;
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                const SdlThinCullPassOverrides shadow_thin_cull =
                                    profiled_sdl_thin_cull(
                                        data_.gpu_pass_profiler, command, pass_profile_span, [&] {
                                            return run_sdl_thin_instance_cull(
                                                state, command, graph_scene, engine,
                                                caster_view_projection, caster_pass_matrices,
                                                handle_at(task_draw_lists, handle).opaque,
                                                graph_meshes, bind_thin_buffers,
                                                /*allow_colors=*/false);
                                        });
#endif
                                auto caster_timing =
                                    sdl_timed_pass(command, timing_sequence.pass());
                                SdlRenderPass shadow_pass{SDL_BeginGPURenderPass(
                                    command, target_record.has_color ? &shadow_color : nullptr,
                                    target_record.has_color ? 1u : 0u, &shadow_depth)};
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 0, caster_view_projection.data(),
                                    sizeof(caster_view_projection));
                                draw_scene(graph_scene, graph_meshes, shadow_pass,
                                           state.shader_shadow_pipelines,
                                           state.shader_shadow_pipelines, caster_view_projection,
                                           task_camera, caster_pass_matrices, handle,
                                           handle_at(task_draw_lists, handle), nullptr, nullptr,
                                           nullptr, nullptr, &generator
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                           ,
                                           false
#if BBLITE_HAS_TAA
                                           ,
                                           nullptr, {}
#endif
                                           ,
                                           {}, nullptr, {}, nullptr, {}, &shadow_thin_cull
#endif
                                );
                                shadow_pass.end();
                                caster_timing.run();
#if BBLITE_SHADOWS_ESM
                                // `renderEsmShadowMap` blurs the map it just
                                // drew, in two passes, before anything samples
                                // it.
                                if (generator.filter == ShadowFilter::esm_directional) {
                                    for (const bool vertical : {false, true}) {
                                        const auto blur_timing =
                                            sdl_timed_pass(command, timing_sequence.pass());
                                        run_esm_blur(state, command, generator.esm_index, vertical);
                                    }
                                }
#endif
                                continue;
                            }
#endif
#if BBLITE_HAS_TAA
                            // A temporal frame queues the task's pass, colour or
                            // depth-only, to encode in task order once every
                            // pass is prepared, over the task's retained scene UBO.
                            const auto queue_temporal_pass =
                                [&](std::optional<SDL_GPUColorTargetInfo> color,
                                    const SDL_GPUDepthStencilTargetInfo* depth,
                                    const ShaderTaskTarget& shader_target,
                                    SDL_GPUTexture* depth_copy) {
                                    timing_sequence.refuse("render tasks of temporal frames");
#if BBLITE_EXTERNAL_RENDERABLES
                                    refuse_external_renderables(
                                        graph_scene, "a temporal anti-aliasing source pass");
#endif
                                    PreparedSdlScenePass prepared;
                                    prepared.target = color;
                                    if (depth)
                                        prepared.depth = *depth;
                                    prepared.depth_copy = depth_copy;
                                    prepared.viewport = upstream::pass_camera_viewport(
                                        task_camera, static_cast<double>(target.width),
                                        static_cast<double>(target.height));
                                    if (handle_at(task_draw_lists, handle)
                                            .transparent.commands.size() > 1u)
                                        upstream::sort_transparent_draws(
                                            handle_at(task_draw_lists, handle).transparent, engine,
                                            task_camera);
                                    draw_scene(graph_scene, graph_meshes, nullptr, {}, {},
                                               task_matrix, task_camera, task_pass_matrices, handle,
                                               handle_at(task_draw_lists, handle), nullptr, nullptr,
                                               nullptr, nullptr, nullptr, false, &prepared.draws,
                                               task.scene_uniforms, shader_target);
                                    temporal_passes.emplace_back(std::move(prepared));
                                };
#endif
                            if (!target_record.has_color) {
                                if (!target_record.has_depth || !target.depth) {
                                    throw std::runtime_error(
                                        "Depth-only render task has no depth attachment.");
                                }
#if BBLITE_EXTERNAL_RENDERABLES
                                // A task mirroring its scene binds the scene's renderables.
                                if (task.render.auto_mirror)
                                    refuse_external_renderables(graph_scene,
                                                                "a depth-only render task");
#endif
                                SDL_GPUDepthStencilTargetInfo task_depth{};
                                task_depth.texture = target.depth;
                                // Zero for every target but a layered one, and
                                // the record carries the layer either way --
                                // an ordinary pass into a layered target would
                                // otherwise silently write layer 0.
                                task_depth.layer = static_cast<Uint8>(task.render.depth_layer);
                                task_depth.clear_depth = upstream::pinned_depth_clear;
                                task_depth.load_op = upstream::render_task_loads_depth(
                                                         false, false, task.render.depth_clear)
                                                         ? SDL_GPU_LOADOP_LOAD
                                                         : SDL_GPU_LOADOP_CLEAR;
                                const bool depth_needed =
                                    target.depth_copy != nullptr ||
                                    overlay_targets.contains(task.render.target.value) ||
                                    pal::depth_needed_after(engine, frame_passes, pass_index,
                                                            task.render.target,
                                                            task.render.depth_layer,
                                                            linear_scene_depth_target,
                                                            dust_depth_target);
                                task_depth.store_op = depth_needed ? SDL_GPU_STOREOP_STORE
                                                                   : SDL_GPU_STOREOP_DONT_CARE;
                                task_depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                                task_depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
                                const ShaderTaskTarget depth_target{
                                    SDL_GPU_TEXTUREFORMAT_INVALID, target.depth_format,
                                    target_sample_count(state, target_record),
                                    target_record.depth_compare};
#if BBLITE_HAS_TAA
                                if (temporal) {
                                    queue_temporal_pass(std::nullopt, &task_depth, depth_target,
                                                        target.depth_copy);
                                    continue;
                                }
#endif
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                // If a subsequent color or geometry pass runs before any compute
                                // barrier, include per-instance colors in this depth-only cull so
                                // matching-frustum color passes reuse the exact culled buffers
                                // with zero duplicate copy passes, compute dispatches, or barriers.
                                bool reuse_colors_for_later_pass = false;
                                if (task_camera) {
                                    for (std::size_t next_idx = pass_index + 1u;
                                         next_idx < frame_passes.size(); ++next_idx) {
                                        const TaskHandle next_handle = frame_passes[next_idx];
                                        if (next_handle.value >= engine.frame_tasks.size())
                                            continue;
                                        const FrameTaskRecord& next_task =
                                            handle_at(engine.frame_tasks, next_handle);
                                        if (!frame_task_executes(next_task))
                                            continue;
                                        if (next_task.kind == FrameTaskKind::compute)
                                            break;
                                        if (next_task.kind == FrameTaskKind::geometry) {
                                            reuse_colors_for_later_pass = true;
                                            break;
                                        }
                                        if (next_task.kind == FrameTaskKind::render &&
                                            next_task.render.shadow_generator.value ==
                                                invalid_handle &&
                                            next_task.render.target.value <
                                                engine.render_targets.size() &&
                                            pal::resolve_render_target(
                                                engine, next_task.render.target,
                                                pal::task_target_user(next_task))
                                                .has_color) {
                                            reuse_colors_for_later_pass = true;
                                            break;
                                        }
                                    }
                                }
                                const SdlThinCullPassOverrides depth_thin_cull =
                                    task_camera
                                        ? profiled_sdl_thin_cull(
                                              data_.gpu_pass_profiler, command, pass_profile_span,
                                              [&] {
                                                  return run_sdl_thin_instance_cull(
                                                      state, command, graph_scene, engine,
                                                      task_matrix, task_pass_matrices,
                                                      handle_at(task_draw_lists, handle).opaque,
                                                      graph_meshes, bind_thin_buffers,
                                                      /*allow_colors=*/reuse_colors_for_later_pass,
                                                      [&](const upstream::RenderDrawCommand& draw,
                                                          const GpuMesh& mesh,
                                                          SdlThinCullStageInputs& inputs) {
                                                          return resolve_thin_cull_stage(
                                                              state, graph_scene, engine,
                                                              task_pass_matrices, draw, mesh,
                                                              inputs);
                                                      });
                                              })
                                        : SdlThinCullPassOverrides{};
#endif
                                auto depth_timing = sdl_timed_pass(command, timing_sequence.pass());
                                SdlRenderPass task_pass{
                                    SDL_BeginGPURenderPass(command, nullptr, 0, &task_depth)};
                                set_task_camera_viewport(task_pass, task_camera, target.width,
                                                         target.height);
                                if (handle_at(task_draw_lists, handle)
                                        .transparent.commands.size() > 1u)
                                    upstream::sort_transparent_draws(
                                        handle_at(task_draw_lists, handle).transparent, engine,
                                        task_camera);
                                draw_scene(graph_scene, graph_meshes, task_pass,
                                           state.shader_pipelines, state.shader_a2c_pipelines,
                                           task_matrix, task_camera, task_pass_matrices, handle,
                                           handle_at(task_draw_lists, handle), nullptr, nullptr,
                                           nullptr, nullptr, nullptr, false
#if BBLITE_HAS_TAA
                                           ,
                                           nullptr, {}
#endif
                                           ,
                                           depth_target
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                           ,
                                           nullptr, {}, nullptr, {}, &depth_thin_cull
#endif
                                );
                                task_pass.end();
                                depth_timing.run();
                                if (target.depth_copy)
                                    encode_metal_depth_copy(state, command, target.depth,
                                                            target.depth_copy);
                                continue;
                            }
                            SDL_GPUColorTargetInfo target_info{};
                            target_info.texture =
                                target_record.swapchain ? swapchain : target.color;
                            target_info.clear_color =
                                resolved_render_task_clear_color(task, graph_scene.state.get());
                            if (task.render.clear && target_info.clear_color.a < 1.0f &&
                                (target_record.swapchain || task.render.scene_stages ||
                                 handle == graph_scene.state->default_render_task_handle))
                                swapchain_opaque = false;
                            target_info.load_op =
                                task.render.clear ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                            target_info.store_op = SDL_GPU_STOREOP_STORE;
                            // The pin resolves into `rst` at end-of-pass, and
                            // ignores it outright when the task's own target is
                            // single-sample. That is the count the target was
                            // *allocated* at, not the one it asked for: a run
                            // forced to one sample resolves nothing.
                            if (task.render.resolve_target.value != invalid_handle &&
                                target_sample_count(state, target_record) !=
                                    SDL_GPU_SAMPLECOUNT_1) {
                                const bool dead_resolve =
                                    !(graph_scene.state->overlay_base &&
                                      handle == graph_scene.state->default_render_task_handle &&
                                      capture_frame && capture_texture) &&
                                    !overlay_targets.contains(task.render.resolve_target.value) &&
                                    pal::msaa_resolve_overwritten_before_read(
                                        engine, frame_passes, pass_index,
                                        task.render.resolve_target, target_user,
                                        [&](const RenderTargetRecord& record) {
                                            return target_sample_count(state, record) !=
                                                   SDL_GPU_SAMPLECOUNT_1;
                                        });
                                if (dead_resolve) {
                                    target_info.store_op = SDL_GPU_STOREOP_STORE;
                                    target_info.resolve_texture = nullptr;
                                } else {
                                    const bool preserve_msaa =
                                        msaa_color_preserved_after(pass_index, task.render.target);
                                    target_info.store_op = preserve_msaa
                                                               ? SDL_GPU_STOREOP_RESOLVE_AND_STORE
                                                               : SDL_GPU_STOREOP_RESOLVE;
                                    target_info.resolve_texture =
                                        target_texture(task.render.resolve_target, false);
                                }
                            }
                            if (graph_scene.state->overlay_base &&
                                handle == graph_scene.state->default_render_task_handle &&
                                capture_frame && capture_texture) {
                                if (target_record.swapchain)
                                    target_info.texture = capture_texture;
                                if (target_info.resolve_texture &&
                                    is_swapchain_target(engine, task.render.resolve_target))
                                    target_info.resolve_texture = capture_texture;
                            }
                            const auto& pass_depth = handle_at(
                                state.render_targets, render_task_depth_target(task.render));
                            SDL_GPUDepthStencilTargetInfo task_depth{};
                            SDL_GPUDepthStencilTargetInfo* task_depth_pointer = nullptr;
                            // The pin's external-depth arm: a task handed another
                            // task's depth binds that texture and LOADS it,
                            // because a geometry output is eager and its owner
                            // already cleared and wrote it.
                            if (task.render.depth.source == RenderTextureSource::geometry_depth) {
                                task_depth.texture = task_depth_texture(task.render.depth);
                                task_depth.load_op = SDL_GPU_LOADOP_LOAD;
                                task_depth.store_op = SDL_GPU_STOREOP_STORE;
                                task_depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                                task_depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
                                task_depth_pointer = &task_depth;
                            } else if (pass_depth.depth) {
                                const RenderTargetHandle pass_depth_handle =
                                    render_task_depth_target(task.render);
                                const bool depth_needed =
                                    pass_depth.depth_copy != nullptr ||
                                    overlay_targets.contains(pass_depth_handle.value) ||
                                    pal::depth_needed_after(engine, frame_passes, pass_index,
                                                            pass_depth_handle,
                                                            task.render.depth_layer,
                                                            linear_scene_depth_target,
                                                            dust_depth_target);
                                task_depth.texture = pass_depth.depth;
                                // Its own layer, as the two passes above take
                                // theirs; zero for every target but a layered
                                // one, and an ordinary pass into a layered
                                // target would otherwise write layer 0.
                                task_depth.layer = static_cast<Uint8>(task.render.depth_layer);
                                task_depth.clear_depth = upstream::pinned_depth_clear;
                                task_depth.load_op = upstream::render_task_loads_depth(
                                                         false, false, task.render.depth_clear)
                                                         ? SDL_GPU_LOADOP_LOAD
                                                         : SDL_GPU_LOADOP_CLEAR;
                                task_depth.store_op = depth_needed ? SDL_GPU_STOREOP_STORE
                                                                   : SDL_GPU_STOREOP_DONT_CARE;
                                task_depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                                task_depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
                                task_depth_pointer = &task_depth;
                            }
                            // The pipelines this colour pass draws through: the
                            // task's own attachments, an external depth in the
                            // frame's depth format.
                            const ShaderTaskTarget task_shader_target{
                                target.color_format,
                                task_depth_pointer ? (task.render.depth.source ==
                                                              RenderTextureSource::geometry_depth
                                                          ? state.depth_format
                                                          : pass_depth.depth_format)
                                                   : SDL_GPU_TEXTUREFORMAT_INVALID,
                                target_sample_count(state, target_record),
                                target_record.depth_compare};
#if BBLITE_HAS_TAA
                            if (temporal) {
                                (void)pal::task_pass_breaks(task, {.temporal = true});
                                queue_temporal_pass(target_info, task_depth_pointer,
                                                    task_shader_target, nullptr);
                                continue;
                            }
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                            auto external_phase = enc_profile.scope(EncPhase::external);
#if BBLITE_PINNED_MATERIALS
                            // The task's block, which its draws push, written before its
                            // external renderables' group reads it.
                            (void)write_pass_scene_block(pass_blocks.task(handle), graph_scene,
                                                         engine, task_camera, task_matrix);
#endif
                            // render-task-base.ts: a task mirroring its scene binds the
                            // scene's external renderables for its own target and updates
                            // them into the frame's command buffer before its pass begins.
                            std::shared_ptr<SdlWebGpuCommandEncoder> task_frame;
                            const auto open_task_frame = [&]() -> GpuCommandEncoderHandle {
                                task_frame = sdl_engine_webgpu_device(engine, state.device)
                                                 .frame_command_encoder();
                                return task_frame;
                            };
                            const ExternalRenderablePass* const task_externals =
                                !task.render.auto_mirror
                                    ? nullptr
                                    : prepare_external_pass(
                                          state.external_passes.task(handle), engine, graph_scene,
                                          GpuRenderTargetSignature{
                                              sdl_webgpu_format_name(target.color_format),
                                              task_depth_pointer
                                                  ? js::Nullable<std::string>(
                                                        sdl_webgpu_format_name(
                                                            task_shader_target.depth))
                                                  : js::Nullable<std::string>(),
                                              {},
                                              static_cast<double>(gpu_sample_count_value(
                                                  target_sample_count(state, target_record)))},
                                          pass_blocks.task(handle),
                                          task_draw_update_context(
                                              task, state, pass_depth,
                                              task_pass_camera_handle(engine, task)),
                                          open_task_frame);
                            if (task_frame)
                                task_frame->encode(command);
                            external_phase.end();
#else
                        const ExternalRenderablePass* const task_externals = nullptr;
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            if ((task.render.scene_stages ||
                                 task.render.volumetric_fog_after_opaque) &&
                                graph_scene.volumetric_fog) {
                                const auto fog_phase = enc_profile.scope(EncPhase::vol_fog);
                                prepare_volumetric_fog_surfaces_before_opaque(state, engine,
                                                                              graph_scene, command);
                            }
#endif
                            // The task's colour-pass plan (`_copies` reset per
                            // execution) and its break: keep pre-split segments on
                            // STORE without resolving so the GPU resolves once on
                            // the final segment (and skips dead MSAA writeback).
                            pal::TaskPassBreaks pass_breaks = pal::task_pass_breaks(
                                task, {.swapchain = target_record.swapchain,
                                       .billboard_stages =
                                           BBLITE_HAS_BILLBOARDS && task.render.scene_stages,
                                       .external_renderables = task_externals != nullptr});
                            upstream::RenderDrawLists split_opaque_only{};
                            const upstream::RenderDrawLists& pass_draw_lists =
                                [&]() -> const upstream::RenderDrawLists& {
                                if (!task.render.split_linear_opaque)
                                    return handle_at(task_draw_lists, handle);
                                split_opaque_only.opaque =
                                    handle_at(task_draw_lists, handle).opaque;
                                return split_opaque_only;
                            }();
                            bool will_run_volumetric_fog = false;
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            will_run_volumetric_fog =
                                (task.render.scene_stages ||
                                 task.render.volumetric_fog_after_opaque) &&
                                !task.render.split_linear_opaque && graph_scene.volumetric_fog &&
                                task_camera && target.color && pass_depth.depth;
#endif
                            bool transparent_bindings_synced = false;
                            std::size_t transmission_splits = 0u;
                            if (pass_breaks.enabled()) {
                                sync_material_bindings(graph_scene, pass_draw_lists.transparent,
                                                       task_pass_matrices, graph_meshes);
                                transparent_bindings_synced = true;
                                pal::TaskPassBreaks split_probe = pass_breaks;
                                for (const upstream::RenderDrawCommand& draw_cmd :
                                     pass_draw_lists.transparent.commands) {
                                    if (sdl_command_draws_now(draw_cmd, engine, graph_meshes) &&
                                        split_probe.before(handle_find(engine.materials,
                                                                       draw_cmd.item.material))) {
                                        ++transmission_splits;
                                    }
                                }
                            }
                            std::size_t remaining_splits =
                                transmission_splits + (will_run_volumetric_fog ? 1u : 0u);
                            // `[gpu][scene-groups]`: this pass times its draw groups on the
                            // frame that collects it, while half of the frame's timestamps
                            // stay for the passes after it. Its segments store without
                            // resolving, like the ones the plan splits.
                            const bool times_groups = data_.scene_draw_profile.collecting() &&
                                                      data_.gpu_pass_profiler.can_mark(
                                                          SdlSceneDrawProfile::timed_groups + 2u +
                                                          SdlGpuPassProfiler::capacity / 2u);
                            bool group_segments_open = times_groups;
                            const SDL_GPUStoreOp final_color_store_op = target_info.store_op;
                            SDL_GPUTexture* const final_resolve_texture =
                                target_info.resolve_texture;
                            const SDL_GPUStoreOp final_depth_store_op =
                                task_depth_pointer ? task_depth.store_op : SDL_GPU_STOREOP_STORE;
                            const auto apply_segment_store_op = [&] {
                                if (remaining_splits > 0 || group_segments_open) {
                                    target_info.store_op = SDL_GPU_STOREOP_STORE;
                                    target_info.resolve_texture = nullptr;
                                    if (task_depth_pointer)
                                        task_depth.store_op = SDL_GPU_STOREOP_STORE;
                                } else {
                                    target_info.store_op = final_color_store_op;
                                    target_info.resolve_texture = final_resolve_texture;
                                    if (task_depth_pointer)
                                        task_depth.store_op = final_depth_store_op;
                                }
                            };
                            apply_segment_store_op();
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                            const SdlThinCullPassOverrides color_thin_cull =
                                task_camera
                                    ? profiled_sdl_thin_cull(
                                          data_.gpu_pass_profiler, command, pass_profile_span,
                                          [&] {
                                              return run_sdl_thin_instance_cull(
                                                  state, command, graph_scene, engine, task_matrix,
                                                  task_pass_matrices, pass_draw_lists.opaque,
                                                  graph_meshes, bind_thin_buffers,
                                                  /*allow_colors=*/true,
                                                  [&](const upstream::RenderDrawCommand& draw,
                                                      const GpuMesh& mesh,
                                                      SdlThinCullStageInputs& inputs) {
                                                      return resolve_thin_cull_stage(
                                                          state, graph_scene, engine,
                                                          task_pass_matrices, draw, mesh, inputs);
                                                  });
                                          })
                                    : SdlThinCullPassOverrides{};
#endif
                            auto color_timing = sdl_timed_pass(command, timing_sequence.pass());
                            if (times_groups) {
                                data_.gpu_pass_profiler.mark(
                                    command, data_.scene_draw_profile.group_label(std::nullopt));
                            }
                            SdlRenderPass task_pass{SDL_BeginGPURenderPass(command, &target_info, 1,
                                                                           task_depth_pointer)};
                            set_task_camera_viewport(task_pass, task_camera, target.width,
                                                     target.height);
                            // The next segment of the ended pass, on its stored attachments.
                            const auto reopen_task_pass = [&]() -> SDL_GPURenderPass* {
                                apply_segment_store_op();
                                target_info.load_op = SDL_GPU_LOADOP_LOAD;
                                if (task_depth_pointer) {
                                    task_depth.load_op = SDL_GPU_LOADOP_LOAD;
                                    task_depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                                }
                                task_pass = SDL_BeginGPURenderPass(command, &target_info, 1,
                                                                   task_depth_pointer);
                                set_task_camera_viewport(task_pass, task_camera, target.width,
                                                         target.height);
                                return task_pass;
                            };
                            const auto resume_pass = [&]() -> SDL_GPURenderPass* {
                                task_pass.end();
#if BBLITE_RENDER_TASK_TRANSMISSION
                                encode_task_transmission_grab(state, engine, command, handle);
#endif
                                if (remaining_splits > 0)
                                    --remaining_splits;
                                return reopen_task_pass();
                            };
                            const auto split_draw_group =
                                [&](std::string group) -> SDL_GPURenderPass* {
                                task_pass.end();
                                data_.gpu_pass_profiler.mark(command, std::move(group));
                                return reopen_task_pass();
                            };
                            if (times_groups)
                                data_.scene_draw_profile.time_groups(split_draw_group);
                            if (handle_at(task_draw_lists, handle).transparent.commands.size() > 1u)
                                upstream::sort_transparent_draws(
                                    handle_at(task_draw_lists, handle).transparent, engine,
                                    task_camera);
                            if (task.render.scene_stages) {
                                if (!task_depth_pointer ||
                                    target.color_format != state.frame_color_format ||
                                    target.depth_format != state.depth_format ||
                                    target_sample_count(state, target_record) != state.sample_count)
                                    throw std::runtime_error(
                                        "Compiler-owned scene stages require the frame attachment formats and sample count.");
#if BBLITE_PINNED_BACKGROUNDS
                                for (const SkyboxLayer layer : skybox_stage_order) {
                                    draw_task_background(task_pass, handle, task_matrix,
                                                         task_camera,
                                                         state.background_draws.skybox(layer));
                                }
#endif
                            }
                            const auto after_opaque_fog = [&]() -> SDL_GPURenderPass* {
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                                if (will_run_volumetric_fog) {
                                    const auto fog_phase = enc_profile.scope(EncPhase::vol_fog);
                                    task_pass.end();
                                    record_volumetric_fog_phase(
                                        state, engine, graph_scene, *task_camera, command,
                                        target.color, pass_depth.depth, target.width, target.height,
                                        target_sample_count(state, target_record));
                                    if (remaining_splits > 0)
                                        --remaining_splits;
                                    reopen_task_pass();
                                }
#endif
                                return task_pass;
                            };
                            draw_scene(graph_scene, graph_meshes, task_pass, state.shader_pipelines,
                                       state.shader_a2c_pipelines, task_matrix, task_camera,
                                       task_pass_matrices, handle, pass_draw_lists, nullptr,
                                       nullptr, nullptr, nullptr, nullptr, task.render.scene_stages
#if BBLITE_HAS_TAA
                                       ,
                                       nullptr, {}
#endif
                                       ,
                                       task_shader_target, &pass_breaks, resume_pass,
                                       task_externals, after_opaque_fog
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                       ,
                                       &color_thin_cull
#endif
                                       ,
                                       transparent_bindings_synced
                            );
                            if (times_groups) {
                                // The last segment stores and resolves as the pass does
                                // unsplit; its timestamp ends the last timed group.
                                data_.scene_draw_profile.stop_timing_groups();
                                group_segments_open = false;
                                split_draw_group({});
                            }
                            if (task.render.scene_stages && !task.render.split_linear_opaque) {
#if BBLITE_HAS_TEXT
                                // The scene's text, bound for this pass's
                                // attachments (`validate_text_scene`).
                                if (graph_layer == 0)
                                    state.text->scene.draw(
                                        state.text->borrow_pass(command, task_pass),
                                        bbl::text_surface(engine));
#endif
#if BBLITE_PINNED_BACKGROUNDS
                                draw_task_background(task_pass, handle, task_matrix, task_camera,
                                                     state.background_draws.ground);
#endif
                            }
                            task_pass.end();
                            // The utility layer below is its own rendering
                            // context in the source, outside this task.
                            color_timing.run();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::geometry) {
                            // Without a camera the task does not execute, not
                            // even its clears.
                            if (upstream::geometry_task_skips(geometry_pass.camera)) {
                                timing_sequence.passless();
                                continue;
                            }
#if BBLITE_GEOMETRY_VELOCITY
                            upstream::validate_geometry_velocity_camera(task.geometry,
                                                                        *geometry_pass.camera);
#endif
                            PassCamera task_geometry_pass = geometry_pass;
#if BBLITE_HAS_TAA
                            const double geometry_aspect = upstream::effective_aspect_ratio(
                                *task_geometry_pass.camera, graph_extent.width,
                                graph_extent.height);
                            apply_taa_geometry_projection(
                                engine, graph_scene, handle, task.geometry,
                                task_geometry_pass.matrices.view_projection,
                                *task_geometry_pass.camera, geometry_aspect,
                                [&](const FrameTaskRecord& color_task)
                                    -> std::pair<std::uint32_t, std::uint32_t> {
                                    const auto color_user = pal::task_target_user(color_task);
                                    if (color_task.render.canvas_size ||
                                        pal::resolve_render_target(engine, color_task.render.target,
                                                                   color_user)
                                            .swapchain) {
                                        return {static_cast<std::uint32_t>(graph_extent.width),
                                                static_cast<std::uint32_t>(graph_extent.height)};
                                    }
                                    const auto& color_target = pal::resolve_gpu_target(
                                        engine, state.render_targets, color_task.render.target,
                                        color_user);
                                    return {color_target.width, color_target.height};
                                });
#endif
                            const std::array<float, 16>& geometry_matrix =
                                task_geometry_pass.matrices.view_projection;
                            GpuGeometryTask& geometry = handle_at(state.geometry_tasks, handle);
                            const SDL_GPUSampleCount task_samples =
                                task_sample_count(state, task.geometry.samples);
                            std::vector<SDL_GPUColorTargetInfo> target_infos;
                            target_infos.reserve(
                                task.geometry.attachments.size() +
                                (task.geometry.target.value != invalid_handle ? 1u : 0u));
                            for (std::size_t index = 0; index < task.geometry.attachments.size();
                                 ++index) {
                                SDL_GPUColorTargetInfo target_info{};
                                target_info.texture = geometry.colors[index];
                                target_info.clear_color =
                                    geometry_clear_color(task.geometry.attachments[index].type);
                                target_info.load_op = SDL_GPU_LOADOP_CLEAR;
                                target_info.store_op = task_samples == SDL_GPU_SAMPLECOUNT_1
                                                           ? SDL_GPU_STOREOP_STORE
                                                           : SDL_GPU_STOREOP_RESOLVE;
                                target_info.resolve_texture = task_samples == SDL_GPU_SAMPLECOUNT_1
                                                                  ? nullptr
                                                                  : geometry.sampled_colors[index];
                                target_infos.push_back(target_info);
                            }
                            if (task.geometry.target.value != invalid_handle) {
                                GpuRenderTarget& output_target =
                                    pal::resolve_gpu_target(engine, state.render_targets,
                                                            task.geometry.target, target_user);
                                SDL_GPUColorTargetInfo target_info{};
                                target_info.texture = output_target.color;
                                target_info.clear_color = SDL_FColor{
                                    task.geometry.target_clear_color.r,
                                    task.geometry.target_clear_color.g,
                                    task.geometry.target_clear_color.b,
                                    task.geometry.target_clear_color.a,
                                };
                                target_info.load_op = task.geometry.clear_target
                                                          ? SDL_GPU_LOADOP_CLEAR
                                                          : SDL_GPU_LOADOP_LOAD;
                                target_info.store_op = task_samples == SDL_GPU_SAMPLECOUNT_1
                                                           ? SDL_GPU_STOREOP_STORE
                                                           : SDL_GPU_STOREOP_RESOLVE;
                                target_info.resolve_texture = task_samples == SDL_GPU_SAMPLECOUNT_1
                                                                  ? nullptr
                                                                  : output_target.sampled_color;
                                target_infos.push_back(target_info);
                            }
                            SDL_GPUDepthStencilTargetInfo task_depth{};
                            // The pin's gpUniforms for the task's MRT variants:
                            // last frame's view-projection (seeded with the
                            // current one on the first frame) and the camera's
                            // near/far planes.
                            if (!geometry.has_previous_view_projection) {
                                geometry.previous_view_projection = geometry_matrix;
                                geometry.has_previous_view_projection = true;
                            }
                            const PinnedGeometryParams geometry_params =
                                pinned_geometry_params(geometry.previous_view_projection,
                                                       *geometry_pass.camera, task.geometry);
#if BBLITE_PINNED_MATERIALS
                            // The same block as a real buffer, for a composed
                            // geometry fragment whose gp the shader compile
                            // demoted out of SDL_GPU's four uniform slots --
                            // which happens to either family once scene, lights,
                            // mesh and material fill them. Steady frames already
                            // staged this before the pass loop.
                            if (!geometry.params_uploaded_this_frame) {
                                if (!geometry.params) {
                                    geometry.params = frame_buffer_uploads.upload(
                                        SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ, &geometry_params,
                                        sizeof(geometry_params));
                                } else {
                                    frame_buffer_uploads.update(geometry.params, &geometry_params,
                                                                sizeof(geometry_params));
                                }
                                frame_buffer_uploads.record(command);
                            }
                            geometry.params_uploaded_this_frame = false;
#endif
                            task_depth.texture = geometry.depth;
                            task_depth.clear_depth = upstream::pinned_depth_clear;
                            task_depth.load_op = SDL_GPU_LOADOP_CLEAR;
                            task_depth.store_op = geometry.depth_borrowed
                                                      ? SDL_GPU_STOREOP_STORE
                                                      : SDL_GPU_STOREOP_DONT_CARE;
                            task_depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                            task_depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
#if BBLITE_STANDARD_VARIANTS > 0 || BBLITE_GEOMETRY_VELOCITY
                            // Each renderable's update, before the pass: a
                            // velocity renderable uploads its previous pose.
                            update_pinned_velocity_frame(geometry.velocity, graph_scene, engine,
                                                         graph_plan.scene_items(),
                                                         geometry_pass.camera, task
#if BBLITE_GEOMETRY_VELOCITY
                                                         ,
                                                         SdlVelocitySink{state, geometry, command}
#endif
                            );
#endif
                            const ShaderPassMatrices geometry_pass_matrices =
                                task_geometry_pass.pass();
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                            const SdlThinCullPassOverrides geometry_thin_cull =
                                profiled_sdl_thin_cull(
                                    data_.gpu_pass_profiler, command, pass_profile_span, [&] {
                                        return run_sdl_thin_instance_cull(
                                            state, command, graph_scene, engine, geometry_matrix,
                                            geometry_pass_matrices,
                                            handle_at(task_draw_lists, handle).opaque, graph_meshes,
                                            bind_thin_buffers);
                                    });
#endif
                            const auto geometry_timing =
                                sdl_timed_pass(command, timing_sequence.pass());
                            SdlRenderPass task_pass{SDL_BeginGPURenderPass(
                                command, target_infos.data(),
                                static_cast<Uint32>(target_infos.size()), &task_depth)};
                            // Over the task's own attachments, which the frame
                            // graph allocates at the frame's extent.
                            set_task_camera_viewport(task_pass, geometry_pass.camera, width,
                                                     height);
                            SdlGpuWriteDevice{}.write_vertex_uniform(
                                command, 0, geometry_matrix.data(), sizeof(geometry_matrix));
                            if (handle_at(task_draw_lists, handle).transparent.commands.size() > 1u)
                                upstream::sort_transparent_draws(
                                    handle_at(task_draw_lists, handle).transparent, engine,
                                    geometry_pass.camera);
                            draw_scene(graph_scene, graph_meshes, task_pass, {}, {},
                                       geometry_matrix, task_geometry_pass.camera,
                                       geometry_pass_matrices, handle,
                                       handle_at(task_draw_lists, handle), &task, &geometry_params,
                                       geometry.params, &geometry.velocity
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                                       ,
                                       nullptr, false
#if BBLITE_HAS_TAA
                                       ,
                                       nullptr, {}
#endif
                                       ,
                                       {}, nullptr, {}, nullptr, {}, &geometry_thin_cull
#endif
                            );
#if BBLITE_GEOMETRY_TASK_FAMILIES
                            // The previous view-projection is a property of the
                            // TASK, tracked only when a composed family reads it.
                            geometry.previous_view_projection = geometry_matrix;
#endif
                            task_pass.end();
                            continue;
                        }

#if BBLITE_HAS_EFFECT_TASK
                        if (task.kind == FrameTaskKind::effect) {
                            pal::prepare_effect_task(engine, task);
                            // The same two halves the swapchain renderer draws
                            // through, recorded into the frame graph's command
                            // buffer instead: the pin ships two entry points
                            // over one pass, not two passes.
                            if (state.effect_tasks.size() < engine.frame_tasks.size()) {
                                state.effect_tasks.resize(engine.frame_tasks.size());
                            }
                            EffectPass& pass = handle_at(state.effect_tasks, handle);
                            const RenderTargetRecord& target_record =
                                pal::resolve_render_target(engine, task.effect.target, target_user);
                            const GpuRenderTarget& effect_output = pal::resolve_gpu_target(
                                engine, state.render_targets, task.effect.target, target_user);
                            if (!pass.pipeline_handle()) {
                                const std::uint32_t variant =
                                    handle_at(engine.effect_wrappers, task.effect.effect).variant;
                                const SDL_GPUTextureFormat fmt = target_record.swapchain
                                                                     ? swapchain_format
                                                                     : effect_output.color_format;
                                // Through the MSAA gate like every other
                                // task pipeline, so a single-sample run
                                // matches the 1-sample texture the gate
                                // allocated (Dawn's site reads the same
                                // gate).
                                const std::uint32_t samples = gpu_sample_count_value(
                                    target_sample_count(state, target_record));
                                std::shared_ptr<const EffectPipelineEntry> compiled =
                                    find_cached_effect_pipeline(state.effect_pipeline_cache,
                                                                variant, fmt, samples);
                                if (!compiled) {
                                    track_lazy_pso_growth(state.effect_pipeline_cache, [&] {
                                        compiled = create_effect_pipeline_entry(
                                            state.device, variant, fmt, samples);
                                        state.effect_pipeline_cache.push_back(compiled);
                                    });
                                }
                                pass = create_effect_pass_from_pipeline(
                                    state.device, engine, task.effect.effect, std::move(compiled));
                            }
                            upload_effect_pixels(state.device, engine, pass, task.effect.effect);
                            SDL_GPUColorTargetInfo effect_target{};
                            effect_target.texture = target_texture(task.effect.target, false);
                            const EffectTaskDraw effect_draw =
                                effect_task_draw(task, effect_output.width, effect_output.height);
                            const std::uint32_t effect_variant =
                                handle_at(engine.effect_wrappers, task.effect.effect).variant;
                            const upstream::EffectVariantEntry& effect_entry =
                                upstream::effect_variants.at(effect_variant);
                            const bool effect_opaque_overwrite =
                                effect_draw.draws && !effect_draw.scissor.has_value() &&
                                !effect_entry.blend_enabled && !effect_entry.may_discard;
                            effect_target.load_op =
                                task.effect.clear
                                    ? SDL_GPU_LOADOP_CLEAR
                                    : (effect_opaque_overwrite ? SDL_GPU_LOADOP_DONT_CARE
                                                               : SDL_GPU_LOADOP_LOAD);
                            effect_target.clear_color =
                                SDL_FColor{task.effect.clear_color.r, task.effect.clear_color.g,
                                           task.effect.clear_color.b, task.effect.clear_color.a};
                            effect_target.store_op = SDL_GPU_STOREOP_STORE;
                            const auto effect_timing =
                                sdl_timed_pass(command, timing_sequence.pass());
                            SdlRenderPass effect_pass{
                                SDL_BeginGPURenderPass(command, &effect_target, 1, nullptr)};
                            EffectCsmTextureSource csm_texture;
#if BBLITE_SHADOWS_CSM && BBLITE_SHADOW_RECEIVERS
                            csm_texture = [&](ShadowGeneratorHandle generator) {
                                return csm_receiver_binding(state, generator);
                            };
#endif
                            record_effect_task_pass(command, effect_pass, engine, pass, task,
                                                    effect_output.width, effect_output.height,
                                                    source_texture, csm_texture);
                            effect_pass.end();
                            if (target_record.swapchain) {
                                capture_texture = effect_target.texture;
                                swapchain_opaque = false;
                            }
                            continue;
                        }
#endif
#if BBLITE_DEPTH_RESOLVE_TASK
                        if (task.kind == FrameTaskKind::depth_resolve) {
                            const auto resolve_timing =
                                sdl_timed_pass(command, timing_sequence.pass());
                            encode_depth_resolve(state, engine, command, task);
                            continue;
                        }
#endif
#if BBLITE_HAS_POST_PROCESS
                        if (task.kind == FrameTaskKind::post_process) {
                            for (const auto& pp_pass : task.post_process.passes) {
                                if (pal::resolve_render_target(engine, pp_pass.output_target,
                                                               target_user)
                                        .swapchain &&
                                    (pp_pass.alpha_mode != 0 || pp_pass.has_viewport))
                                    swapchain_opaque = false;
                            }
#if BBLITE_HAS_TAA
                            if (temporal) {
                                // A temporal frame encodes every post-process pass
                                // after the frame's final writes, outside its task.
                                timing_sequence.refuse("post-process tasks of temporal frames");
                                if (task.post_process.taa) {
                                    auto& taa = *task.post_process.taa;
                                    auto& source = engine.frame_tasks.at(
                                        task.post_process.source_tasks.at(0).value);
                                    if (!source.source_scene || !source.scene_uniforms) {
                                        throw std::runtime_error(
                                            "Temporal task source has no retained scene UBO.");
                                    }
                                    CameraRecord* camera = task_pass_camera(engine, source);
                                    [[maybe_unused]] const double draws =
                                        upstream::execute_taa_post_process(
                                            taa, task.post_process.passes.at(0).params[0], camera,
                                            [](CameraRecord* value) {
                                                return upstream::scene_camera_change_key(*value);
                                            },
                                            [&](std::size_t child) {
                                                write_sdl_gpu_post_process_uniforms(
                                                    state, engine, handle, child, width, height);
                                            },
                                            [&](std::size_t child) -> std::optional<double> {
                                                temporal_passes.emplace_back(
                                                    prepare_post_process_pass(
                                                        state, engine, handle, swapchain,
                                                        swapchain_format, width, height, child,
                                                        source_texture, target_texture, false,
                                                        need_readable_present));
                                                return upstream::post_process_leaf_draw_count();
                                            },
                                            [&](TaaPostProcessState& value) {
                                                const auto& blend = task.post_process.passes.at(0);
                                                const auto extent = resolve_post_process_extent(
                                                    pal::resolve_render_target(
                                                        engine, blend.output_target, target_user),
                                                    state.render_targets, blend, width, height);
                                                advance_temporal_jitter(
                                                    value, *source.scene_uniforms,
                                                    extent.source_width, extent.source_height,
                                                    [](std::size_t, const float*, std::size_t) {});
                                            });
                                    ++taa.execution_count;
                                } else {
                                    for (std::size_t child = 0;
                                         child < task.post_process.passes.size(); ++child) {
                                        temporal_passes.emplace_back(prepare_post_process_pass(
                                            state, engine, handle, swapchain, swapchain_format,
                                            width, height, child, source_texture, target_texture,
                                            true, need_readable_present));
                                    }
                                }
                                continue;
                            }
#endif
                            // A composite records the chain its own factory
                            // built; a plain effect is the same loop over one.
                            for (std::size_t index = 0; index < task.post_process.passes.size();
                                 ++index) {
                                const auto post_process_timing =
                                    sdl_timed_pass(command, timing_sequence.pass());
                                track_lazy_pso_growth(state.post_process_programs, [&] {
                                    record_post_process_pass(
                                        state, engine, handle, command, swapchain, swapchain_format,
                                        width, height, index, capture_texture, source_texture,
                                        target_texture, need_readable_present);
                                });
                            }
                            continue;
                        }
#endif
#if BBLITE_HAS_SCREEN_SPACE
                        if (task.kind == FrameTaskKind::screen_space) {
                            track_lazy_pso_growth(state.screen_space_programs, [&] {
                                record_screen_space_task(
                                    state, engine, handle, command, swapchain, swapchain_format,
                                    width, height, capture_texture, source_texture, target_texture,
                                    need_readable_present);
                            });
                            continue;
                        }
#endif
#if BBLITE_HAS_SSAO
                        if (task.kind == FrameTaskKind::ssao) {
                            // Geometry attachments are built at the task's
                            // extent, which its depth source shares.
                            record_ssao_task(
                                state, engine, handle, command, task_depth_texture(task.ssao.depth),
                                task.ssao.normal ? source_texture(*task.ssao.normal) : nullptr,
                                task.ssao.velocity ? source_texture(*task.ssao.velocity) : nullptr,
                                width, height, width, height, timing_sequence);
                            continue;
                        }
#endif
#if BBLITE_HAS_DEPTH_PYRAMID
                        if (task.kind == FrameTaskKind::depth_pyramid) {
                            SDL_GPUTexture* depth_tex =
                                task.depth_pyramid.source.source ==
                                        RenderTextureSource::render_target
                                    ? target_texture(task.depth_pyramid.source.target, true, true)
                                    : task_depth_texture(task.depth_pyramid.source);
                            std::uint32_t dw = width;
                            std::uint32_t dh = height;
                            if (task.depth_pyramid.source.source ==
                                RenderTextureSource::render_target) {
                                const GpuRenderTarget& rt = pal::resolve_gpu_target(
                                    engine, state.render_targets, task.depth_pyramid.source.target,
                                    target_user);
                                dw = rt.width;
                                dh = rt.height;
                            }
                            record_depth_pyramid_task(state, engine, handle, command, depth_tex, dw,
                                                      dh, timing_sequence);
                            continue;
                        }
#endif
#if BBLITE_HAS_SSR
                        if (task.kind == FrameTaskKind::ssr) {
                            std::uint32_t sw = width;
                            std::uint32_t sh = height;
                            std::uint32_t smips = 1u;
                            if (task.ssr.source_texture.source ==
                                RenderTextureSource::render_target) {
                                const GpuRenderTarget& rt = pal::resolve_gpu_target(
                                    engine, state.render_targets, task.ssr.source_texture.target,
                                    target_user);
                                sw = rt.width;
                                sh = rt.height;
                                smips = rt.color_mips;
                            }
                            record_ssr_task(state, engine, handle, command,
                                            source_texture(task.ssr.source_texture), sw, sh, smips,
                                            source_texture(task.ssr.normal_texture),
                                            source_texture(task.ssr.reflectivity_texture),
                                            timing_sequence);
                            continue;
                        }
                        if (task.kind == FrameTaskKind::ssr_composite) {
                            const FrameTaskRecord& ssr_rec =
                                handle_at(engine.frame_tasks, task.ssr_composite.reflections_task);
                            std::uint32_t cw = width;
                            std::uint32_t ch = height;
                            if (task.ssr_composite.color_texture.source ==
                                RenderTextureSource::render_target) {
                                const GpuRenderTarget& rt = pal::resolve_gpu_target(
                                    engine, state.render_targets,
                                    task.ssr_composite.color_texture.target, target_user);
                                cw = rt.width;
                                ch = rt.height;
                            }
                            record_ssr_composite_task(
                                state, engine, handle, command,
                                source_texture(task.ssr_composite.color_texture), cw, ch,
                                source_texture(task.ssr_composite.specular_texture),
                                source_texture(ssr_rec.ssr.normal_texture),
                                source_texture(ssr_rec.ssr.reflectivity_texture),
                                target_texture(ssr_rec.ssr.output_target, true), timing_sequence);
                            continue;
                        }
                        if (task.kind == FrameTaskKind::generate_mipmaps) {
                            record_generate_mipmaps_task(state, engine, handle, command,
                                                         timing_sequence);
                            continue;
                        }
#endif
                        if (task.kind == FrameTaskKind::msaa_resolve) {
                            const MsaaResolveTaskOptions& resolve = task.msaa_resolve;
                            const RenderTargetRecord& src_rec = pal::resolve_render_target(
                                engine, resolve.source_texture, target_user);
                            const GpuRenderTarget& src_gpu = pal::resolve_gpu_target(
                                engine, state.render_targets, resolve.source_texture, target_user);
                            const auto resolve_timing =
                                sdl_timed_pass(command, timing_sequence.pass());
                            if (target_sample_count(state, src_rec) == SDL_GPU_SAMPLECOUNT_1) {
                                SDL_GPUCopyPass* copy_pass = SDL_BeginGPUCopyPass(command);
                                SDL_GPUTextureLocation src_loc{};
                                src_loc.texture = target_texture(resolve.source_texture, false);
                                SDL_GPUTextureLocation dst_loc{};
                                dst_loc.texture = target_texture(resolve.output_target, false);
                                SDL_CopyGPUTextureToTexture(copy_pass, &src_loc, &dst_loc,
                                                            src_gpu.width, src_gpu.height, 1,
                                                            false);
                                SDL_EndGPUCopyPass(copy_pass);
                            } else {
                                const bool preserve_msaa =
                                    msaa_color_preserved_after(pass_index, resolve.source_texture);
                                SDL_GPUColorTargetInfo color_target{};
                                color_target.texture =
                                    target_texture(resolve.source_texture, false);
                                color_target.load_op = SDL_GPU_LOADOP_LOAD;
                                color_target.store_op =
                                    preserve_msaa ? SDL_GPU_STOREOP_RESOLVE_AND_STORE
                                                  : SDL_GPU_STOREOP_RESOLVE;
                                color_target.resolve_texture =
                                    target_texture(resolve.output_target, false);
                                SdlRenderPass pass{
                                    SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
                            }
                            if (resolve.resolve_depth &&
                                resolve.depth_target.value != invalid_handle) {
                                if (target_sample_count(state, src_rec) == SDL_GPU_SAMPLECOUNT_1) {
                                    SDL_GPUCopyPass* copy_pass = SDL_BeginGPUCopyPass(command);
                                    SDL_GPUTextureLocation src_loc{};
                                    src_loc.texture = target_texture(resolve.source_texture, true);
                                    SDL_GPUTextureLocation dst_loc{};
                                    dst_loc.texture = target_texture(resolve.depth_target, true);
                                    SDL_CopyGPUTextureToTexture(copy_pass, &src_loc, &dst_loc,
                                                                src_gpu.width, src_gpu.height, 1,
                                                                false);
                                    SDL_EndGPUCopyPass(copy_pass);
                                }
#if BBLITE_DEPTH_RESOLVE_TASK
                                else {
                                    const FrameTaskRecord depth_task =
                                        pal::FrameOptions::depth_resolve_task_of(resolve);
                                    encode_depth_resolve(state, engine, command, depth_task);
                                }
#endif
                            }
                            continue;
                        }
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
                        const auto present_processed_color = [&](SDL_GPUTexture* linear_color,
                                                                 bool source_multisampled) {
                            if (need_readable_present)
                                create_processed_color(state, swapchain_format, width, height);
                            SDL_GPUTexture* const dest =
                                need_readable_present ? state.processed_color : swapchain;
                            auto present_timing = sdl_timed_pass(command, timing_sequence.pass());
                            encode_sdl_image_processing(state, command, graph_scene, linear_color,
                                                        source_multisampled, dest);
                            present_timing.run();
                            if (need_readable_present) {
                                capture_texture = state.processed_color;
                                SDL_GPUBlitInfo present_blit{};
                                present_blit.source = SDL_GPUBlitRegion{
                                    state.processed_color, 0, 0, 0, 0, width, height};
                                present_blit.destination =
                                    SDL_GPUBlitRegion{swapchain, 0, 0, 0, 0, width, height};
                                present_blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
                                present_blit.flip_mode = SDL_FLIP_NONE;
                                present_blit.filter = SDL_GPU_FILTER_NEAREST;
                                SDL_BlitGPUTexture(command, &present_blit);
                            }
                        };
#endif
                        if (task.kind == FrameTaskKind::linear_image_processing) {
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
                            const RenderTargetHandle linear_handle =
                                pal::FrameOptions::linear_image_processing_source(engine,
                                                                                  graph_scene);
                            if (linear_handle.value != invalid_handle) {
                                const RenderTargetRecord& linear_rt_rec =
                                    pal::resolve_render_target(engine, linear_handle, target_user);
                                const GpuRenderTarget& linear_source = pal::resolve_gpu_target(
                                    engine, state.render_targets, linear_handle, target_user);
                                present_processed_color(linear_source.color,
                                                        target_sample_count(state, linear_rt_rec) !=
                                                            SDL_GPU_SAMPLECOUNT_1);
                                continue;
                            }
#endif
                            timing_sequence.passless();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::linear_after_opaque) {
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            if (graph_scene.state->linear_scene_tasks &&
                                graph_scene.volumetric_fog) {
                                const auto& stages = *graph_scene.state->linear_scene_tasks;
                                const FrameTaskRecord& opaque_rec =
                                    handle_at(engine.frame_tasks, stages.opaque_task);
                                const RenderTargetRecord& scene_rt_rec = pal::resolve_render_target(
                                    engine, stages.scene_texture, target_user);
                                const GpuRenderTarget& scene_rt =
                                    pal::resolve_gpu_target(engine, state.render_targets,
                                                            stages.scene_texture, target_user);
                                const GpuRenderTarget& depth_rt =
                                    handle_at(state.render_targets,
                                              render_task_depth_target(opaque_rec.render));
                                CameraRecord* const fog_cam = task_pass_camera(engine, opaque_rec);
                                if (fog_cam && scene_rt.color && depth_rt.depth) {
                                    record_volumetric_fog_phase(
                                        state, engine, graph_scene, *fog_cam, command,
                                        scene_rt.color, depth_rt.depth, scene_rt.width,
                                        scene_rt.height, target_sample_count(state, scene_rt_rec));
                                }
                            }
#endif
                            timing_sequence.passless();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::volumetric_fog_dust) {
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            const TaskHandle owner_handle =
                                graph_scene.state->linear_scene_tasks
                                    ? graph_scene.state->linear_scene_tasks->opaque_task
                                    : graph_scene.state->default_render_task_handle;
                            if (owner_handle.value < engine.frame_tasks.size()) {
                                const FrameTaskRecord& owner_rec =
                                    handle_at(engine.frame_tasks, owner_handle);
                                const RenderTargetHandle color_handle =
                                    graph_scene.state->linear_scene_tasks
                                        ? graph_scene.state->linear_scene_tasks->scene_texture
                                        : owner_rec.render.target;
                                const RenderTargetRecord& rt_rec =
                                    pal::resolve_render_target(engine, color_handle, target_user);
                                const GpuRenderTarget& color_rt = pal::resolve_gpu_target(
                                    engine, state.render_targets, color_handle, target_user);
                                const RenderTargetHandle depth_handle =
                                    render_task_depth_target(owner_rec.render);
                                const GpuRenderTarget& depth_rt =
                                    handle_at(state.render_targets, depth_handle);
                                CameraRecord* const dust_cam = task_pass_camera(engine, owner_rec);
                                if (dust_cam && color_rt.color && depth_rt.depth) {
                                    CameraPassMatrices dust_pass = camera_pass_matrices(
                                        graph_scene, engine, dust_cam,
                                        static_cast<double>(color_rt.width),
                                        static_cast<double>(color_rt.height), true);
                                    keep_view_projection(
                                        dust_pass, dust_cam, pass_blocks.task(owner_handle),
                                        graph_scene, engine, static_cast<double>(color_rt.width),
                                        static_cast<double>(color_rt.height));
                                    const upstream::SceneUniforms& dust_scene_block =
                                        write_pass_scene_block(pass_blocks.task(owner_handle),
                                                               graph_scene, engine, dust_cam,
                                                               dust_pass.view_projection);
                                    const bool store_depth =
                                        depth_rt.depth_copy != nullptr ||
                                        overlay_targets.contains(depth_handle.value) ||
                                        pal::depth_needed_after(engine, frame_passes, pass_index,
                                                                depth_handle,
                                                                owner_rec.render.depth_layer,
                                                                linear_scene_depth_target,
                                                                dust_depth_target);
                                    record_volumetric_fog_dust_task(
                                        state, engine, graph_scene, handle, *dust_cam,
                                        dust_scene_block, current_frame().delta_ms, command,
                                        color_rt.color, depth_rt.depth, depth_rt.depth_format,
                                        color_rt.width, color_rt.height,
                                        target_sample_count(state, rt_rec), store_depth);
                                }
                            }
#endif
                            timing_sequence.passless();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::linear_transparent) {
                            if (graph_scene.state->linear_scene_tasks) {
                                const auto& stages = *graph_scene.state->linear_scene_tasks;
                                const TaskHandle opaque_handle = stages.opaque_task;
                                const FrameTaskRecord& opaque_rec =
                                    handle_at(engine.frame_tasks, opaque_handle);
                                const auto& opaque_lists =
                                    handle_at(task_draw_lists, opaque_handle);
                                if (!opaque_lists.transparent.commands.empty()) {
                                    const RenderTargetRecord& rt_rec = pal::resolve_render_target(
                                        engine, stages.scene_texture, target_user);
                                    const GpuRenderTarget& target =
                                        pal::resolve_gpu_target(engine, state.render_targets,
                                                                stages.scene_texture, target_user);
                                    const RenderTargetHandle depth_handle =
                                        render_task_depth_target(opaque_rec.render);
                                    const GpuRenderTarget& depth_rt =
                                        handle_at(state.render_targets, depth_handle);
                                    CameraRecord* const trans_cam =
                                        task_pass_camera(engine, opaque_rec);
                                    if (target.color && depth_rt.depth && trans_cam) {
                                        SDL_GPUColorTargetInfo color_info{};
                                        color_info.texture = target.color;
                                        color_info.load_op = SDL_GPU_LOADOP_LOAD;
                                        color_info.store_op = SDL_GPU_STOREOP_STORE;
                                        const bool store_depth =
                                            depth_rt.depth_copy != nullptr ||
                                            overlay_targets.contains(depth_handle.value) ||
                                            pal::depth_needed_after(
                                                engine, frame_passes, pass_index, depth_handle,
                                                opaque_rec.render.depth_layer,
                                                linear_scene_depth_target, dust_depth_target);
                                        SDL_GPUDepthStencilTargetInfo depth_info{};
                                        depth_info.texture = depth_rt.depth;
                                        depth_info.load_op = SDL_GPU_LOADOP_LOAD;
                                        depth_info.store_op = store_depth
                                                                  ? SDL_GPU_STOREOP_STORE
                                                                  : SDL_GPU_STOREOP_DONT_CARE;
                                        depth_info.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
                                        depth_info.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
                                        CameraPassMatrices trans_pass_cam = camera_pass_matrices(
                                            graph_scene, engine, trans_cam,
                                            static_cast<double>(target.width),
                                            static_cast<double>(target.height), true);
                                        keep_view_projection(trans_pass_cam, trans_cam,
                                                             pass_blocks.task(opaque_handle),
                                                             graph_scene, engine,
                                                             static_cast<double>(target.width),
                                                             static_cast<double>(target.height));
                                        ShaderPassMatrices trans_matrices = trans_pass_cam.pass();
                                        trans_matrices.task = opaque_handle;
                                        SdlGpuWriteDevice{}.write_vertex_uniform(
                                            command, 0, trans_pass_cam.view_projection.data(),
                                            sizeof(trans_pass_cam.view_projection));
                                        const ShaderTaskTarget trans_target{
                                            target.color_format, depth_rt.depth_format,
                                            target_sample_count(state, rt_rec),
                                            rt_rec.depth_compare};
                                        upstream::RenderDrawLists trans_only{};
                                        trans_only.transparent = opaque_lists.transparent;
                                        SdlRenderPass trans_pass{SDL_BeginGPURenderPass(
                                            command, &color_info, 1, &depth_info)};
                                        set_task_camera_viewport(trans_pass, trans_cam,
                                                                 target.width, target.height);
                                        draw_scene(
                                            graph_scene, graph_meshes, trans_pass,
                                            state.shader_pipelines, state.shader_a2c_pipelines,
                                            trans_pass_cam.view_projection, trans_cam,
                                            trans_matrices, opaque_handle, trans_only, nullptr,
                                            nullptr, nullptr, nullptr, nullptr, false
#if BBLITE_HAS_TAA
                                            ,
                                            nullptr, {}
#endif
                                            ,
                                            trans_target);
                                        trans_pass.end();
                                    }
                                }
                            }
                            timing_sequence.passless();
                            continue;
                        }
                        const CopyTaskOptions& copy = task.copy;
                        if (frame_options.skip_copy_task(copy)) {
                            timing_sequence.passless();
                            continue;
                        }
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
                        if (graph_scene.linear_scene_color_enabled() &&
                            copy.name == "default-resolve") {
                            timing_sequence.passless();
                            continue;
                        }
                        if (graph_scene.linear_scene_color_enabled() &&
                            copy.name == "default-present" &&
                            graph_scene.state->default_render_task_handle.value != invalid_handle) {
                            const FrameTaskRecord& default_task = handle_at(
                                engine.frame_tasks, graph_scene.state->default_render_task_handle);
                            const RenderTargetRecord& default_rt_rec = pal::resolve_render_target(
                                engine, default_task.render.target, target_user);
                            const GpuRenderTarget& linear_source =
                                pal::resolve_gpu_target(engine, state.render_targets,
                                                        default_task.render.target, target_user);
                            present_processed_color(linear_source.color,
                                                    target_sample_count(state, default_rt_rec) !=
                                                        SDL_GPU_SAMPLECOUNT_1);
                            continue;
                        }
#endif
                        const bool force_full_viewport = frame_options.full_copy_viewport(copy);
                        PreparedSdlCopyPass prepared;
                        const auto make_sdl_texture_copy = [](SDL_GPUTexture* src,
                                                              SDL_GPUTexture* dst, std::uint32_t w,
                                                              std::uint32_t h) {
                            PreparedSdlCopyPass::TextureCopy texture_copy;
                            texture_copy.source.texture = src;
                            texture_copy.destination.texture = dst;
                            texture_copy.width = w;
                            texture_copy.height = h;
                            return texture_copy;
                        };
                        if (copy.resolve_target.value != invalid_handle &&
                            copy.target.value == invalid_handle) {
                            // The source's resolve path is always one pass.
                            if (copy.source.source != RenderTextureSource::render_target) {
                                throw std::runtime_error("Resolve source must be a render target.");
                            }
                            if (state.sample_count == SDL_GPU_SAMPLECOUNT_1) {
                                // Nothing to average: the pinned resolve of a
                                // single-sample source is the source, so the
                                // frame graph's resolve step is a texture copy
                                // — the same degradation `pal_dawn.cpp` makes.
                                // Asking for STOREOP_RESOLVE here instead
                                // builds a command list D3D12 refuses to
                                // close, which is why every geometry-output
                                // scene failed under BBLITE_MSAA=1.
                                const GpuRenderTarget& resolve_source = pal::resolve_gpu_target(
                                    engine, state.render_targets, copy.source.target, target_user);
                                prepared.texture_copy = make_sdl_texture_copy(
                                    target_texture(copy.source.target, false),
                                    target_texture(copy.resolve_target, false),
                                    resolve_source.width, resolve_source.height);
                            } else {
                                prepared.target.texture = target_texture(copy.source.target, false);
                                prepared.target.load_op = SDL_GPU_LOADOP_LOAD;
                                prepared.target.store_op =
                                    overlay_targets.contains(copy.source.target.value)
                                        ? SDL_GPU_STOREOP_RESOLVE_AND_STORE
                                        : SDL_GPU_STOREOP_RESOLVE;
                                prepared.target.resolve_texture =
                                    target_texture(copy.resolve_target, false);
                            }
                        } else if (const auto direct_copy = pal::direct_copy_render_target_textures(
                                       engine, state.render_targets, copy, force_full_viewport,
                                       target_user,
                                       [&](const RenderTargetRecord& record) {
                                           return target_sample_count(state, record) ==
                                                  SDL_GPU_SAMPLECOUNT_1;
                                       },
                                       [](const GpuRenderTarget& target) { return target.color; },
                                       SDL_GPU_TEXTUREFORMAT_INVALID)) {
                            prepared.texture_copy =
                                make_sdl_texture_copy(direct_copy->source, direct_copy->destination,
                                                      direct_copy->width, direct_copy->height);
                        } else {
                            const RenderTargetRecord& target_record =
                                pal::resolve_render_target(engine, copy.target, target_user);
                            prepared.source = SDL_GPUTextureSamplerBinding{
                                source_texture(copy.source), state.background_sampler};
                            // A copy writing a VIEWPORT of the swapchain composes
                            // with whatever else wrote the rest of it -- scene 187
                            // presents SMAA into one half and the raw image into
                            // the other -- and an SDL_GPU swapchain texture cannot
                            // be read back. So it draws into the same readable
                            // present copy a presenting post-process pass uses, and
                            // that copy is what gets blitted and captured. Drawing
                            // straight to the swapchain instead left the capture
                            // reading this copy's own source: half the frame, at
                            // half the width.
                            if (target_record.swapchain && copy.has_viewport &&
                                !force_full_viewport)
                                swapchain_opaque = false;
                            const auto surface_pane =
                                target_record.swapchain && !force_full_viewport
                                    ? scene_surface_pane(engine, graph_scene, width, height)
                                    : std::nullopt;
                            if (surface_pane) {
                                swapchain_opaque = false;
                                // After a direct pass, `swapchain` names that pass's image.
                                if (whole_frame)
                                    create_color(state, swapchain_format, width, height, true);
                                prepared.target.texture = whole_frame ? state.color : swapchain;
                                prepared.target.load_op =
                                    graph_layer == 0 ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                                prepared.target.store_op = SDL_GPU_STOREOP_STORE;
                                prepared.pipeline = state.blit_pipeline;
                                prepared.viewport = surface_pane;
                                if (whole_frame)
                                    prepared.capture = state.color;
                            } else {
                                const bool partial_present = need_readable_present &&
                                                             target_record.swapchain &&
                                                             copy.has_viewport &&
                                                             !force_full_viewport;
#if BBLITE_HAS_POST_PROCESS
                                if (partial_present && !state.post_process_present) {
                                    state.post_process_present =
                                        create_frame_texture(state.device, swapchain_format,
                                                             SDL_GPU_SAMPLECOUNT_1, width, height,
                                                             SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
                                                                 SDL_GPU_TEXTUREUSAGE_SAMPLER,
                                                             1, true);
                                }
                                prepared.target.texture = partial_present
                                                              ? state.post_process_present
                                                              : target_texture(copy.target, false);
#else
                            if (partial_present) {
                                throw std::runtime_error(
                                    "A copy task writing a viewport of the "
                                    "swapchain needs the readable present copy, "
                                    "which only a post-process build carries.");
                            }
                            prepared.target.texture = target_texture(copy.target, false);
#endif
                                prepared.target.load_op = copy.has_viewport && !force_full_viewport
                                                              ? SDL_GPU_LOADOP_LOAD
                                                              : SDL_GPU_LOADOP_DONT_CARE;
                                prepared.target.store_op = SDL_GPU_STOREOP_STORE;
                                prepared.pipeline = target_sample_count(state, target_record) ==
                                                            SDL_GPU_SAMPLECOUNT_1
                                                        ? state.blit_pipeline
                                                        : state.blit_msaa_pipeline;
                                if (force_full_viewport || copy.has_viewport) {
#if BBLITE_HAS_GEOMETRY_OUTPUT
                                    const GpuRenderTarget& target = pal::resolve_gpu_target(
                                        engine, state.render_targets, copy.target, target_user);
                                    const NormalizedViewport normalized_viewport =
                                        force_full_viewport ? NormalizedViewport{} : copy.viewport;
                                    prepared.viewport = upstream::resolve_copy_viewport(
                                        normalized_viewport, target.width, target.height);
#else
                                throw std::runtime_error(
                                    "Viewport copy requires geometry-output support.");
#endif
                                }
#if BBLITE_HAS_POST_PROCESS
                                if (partial_present) {
                                    // Present what the frame composed, and capture the
                                    // same texture -- the post-process present pass
                                    // does exactly this after its own draw.
                                    SDL_GPUBlitInfo present_blit{};
                                    present_blit.source = SDL_GPUBlitRegion{
                                        state.post_process_present, 0, 0, 0, 0, width, height};
                                    present_blit.destination =
                                        SDL_GPUBlitRegion{target_texture(copy.target, false),
                                                          0,
                                                          0,
                                                          0,
                                                          0,
                                                          width,
                                                          height};
                                    present_blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
                                    present_blit.flip_mode = SDL_FLIP_NONE;
                                    present_blit.filter = SDL_GPU_FILTER_NEAREST;
                                    prepared.present = present_blit;
                                    prepared.capture = state.post_process_present;
                                } else
#endif
                                    if (target_record.swapchain) {
                                    prepared.capture = prepared.source.texture;
                                }
                            }
                        }
#if BBLITE_HAS_TAA
                        if (temporal) {
                            // Encoded in task order with the passes a temporal
                            // frame queues after its final writes.
                            timing_sequence.refuse("copy tasks of temporal frames");
                            temporal_passes.emplace_back(prepared);
                            continue;
                        }
#endif
                        const auto copy_timing = sdl_timed_pass(command, timing_sequence.pass());
                        encode_sdl_copy_pass(command, prepared, capture_texture);
                    }
                }
#if BBLITE_HAS_TAA
                for (const auto& prepared : temporal_passes) {
                    if (const auto* source = std::get_if<PreparedSdlScenePass>(&prepared)) {
                        encode_sdl_gpu_prepared_scene(command, *source);
                        if (source->depth_copy)
                            encode_metal_depth_copy(state, command, source->depth->texture,
                                                    source->depth_copy);
                    } else if (const auto* copy = std::get_if<PreparedSdlCopyPass>(&prepared)) {
                        encode_sdl_copy_pass(command, *copy, capture_texture);
                    } else {
                        encode_post_process_pass(state, command,
                                                 std::get<PreparedSdlPostProcessPass>(prepared),
                                                 capture_texture);
                    }
                }
            }
#endif
#if BBLITE_HAS_TAA || BBLITE_HAS_TEXT || BBLITE_NODE_GEOMETRY_VARIANTS > 0
            if (whole_frame)
                capture_render_state();
#endif
        };
        if (current_frame().graph) {
            encode_frame_graphs(true);
            frame_buffer_uploads.record(command);
        } else {
            frame_buffer_uploads.record(command);
            // The scene's own pass configures no clear colour.
            const Color4 clear_color = scene_pass_clear_color(scene);
            // The pin's inverse runs in f64 and WebGPU's clear value stays
            // double; SDL_FColor is the one store that narrows, so the cast
            // sits at the store exactly like the pin's own f32 boundaries.
            const SDL_FColor scene_clear_color =
                linear_scene_enabled
                    ? SDL_FColor{static_cast<float>(upstream::inverse_image_processed_channel(
                                     clear_color.r, scene.environment.exposure,
                                     scene.environment.contrast,
                                     scene.environment.tone_mapping_enabled)),
                                 static_cast<float>(upstream::inverse_image_processed_channel(
                                     clear_color.g, scene.environment.exposure,
                                     scene.environment.contrast,
                                     scene.environment.tone_mapping_enabled)),
                                 static_cast<float>(upstream::inverse_image_processed_channel(
                                     clear_color.b, scene.environment.exposure,
                                     scene.environment.contrast,
                                     scene.environment.tone_mapping_enabled)),
                                 clear_color.a}
                    : SDL_FColor{clear_color.r, clear_color.g, clear_color.b, clear_color.a};
            const SdlOptimizedClear scene_color_clear{scene_clear_color, std::nullopt};
            auto fg_tex_phase = enc_profile.scope(EncPhase::fg_tex);
            if (capture_frame || linear_scene_enabled) {
                create_color(state,
                             linear_scene_enabled ? SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT
                                                  : swapchain_format,
                             width, height, !linear_scene_enabled, scene_color_clear);
            }
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
            if (linear_scene_enabled) {
                create_processed_color(state, swapchain_format, width, height);
            }
#endif
#if BBLITE_RENDERER_TRANSMISSION
            if (transmission_enabled) {
                create_transmission_color(state);
            }
#endif
            create_msaa_color(state,
                              linear_scene_enabled ? SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT
                                                   : swapchain_format,
                              width, height, scene_color_clear);
            create_depth(state, width, height);
            fg_tex_phase.end();
#if BBLITE_LIGHT_COOKIES
            {
                const auto cookies_phase = enc_profile.scope(EncPhase::cookies);
                prepare_light_cookies(state, engine, scene, command);
            }
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
            if (volumetric_fog_enabled) {
                const auto fog_phase = enc_profile.scope(EncPhase::vol_fog);
                prepare_volumetric_fog_surfaces_before_opaque(state, engine, scene, command);
            }
#endif
            SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, matrix.data(), sizeof(matrix));

            SDL_GPUColorTargetInfo color_info{};
            const bool multisampled = state.sample_count != SDL_GPU_SAMPLECOUNT_1;
            color_info.texture = multisampled                            ? state.msaa_color
                                 : capture_frame || linear_scene_enabled ? state.color
                                                                         : swapchain;
            color_info.clear_color = scene_clear_color;
            color_info.load_op = SDL_GPU_LOADOP_CLEAR;
            // Linear scene reads the multisampled attachment itself (its
            // grab and its per-sample image processing load each sample), so
            // that frame stores the samples and resolves nothing.
            const bool resolves = multisampled && !linear_scene_enabled;
            color_info.store_op = resolves ? SDL_GPU_STOREOP_RESOLVE : SDL_GPU_STOREOP_STORE;
            color_info.resolve_texture =
                resolves ? capture_frame ? state.color : swapchain : nullptr;
            SDL_GPUDepthStencilTargetInfo depth_info{};
            depth_info.texture = state.depth;
            depth_info.clear_depth = upstream::pinned_depth_clear;
            depth_info.load_op = SDL_GPU_LOADOP_CLEAR;
            depth_info.store_op = SDL_GPU_STOREOP_DONT_CARE;
            if (linear_scene_enabled) {
                depth_info.store_op = SDL_GPU_STOREOP_STORE;
            }
            depth_info.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
            depth_info.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
#if BBLITE_EXTERNAL_RENDERABLES
            // A library rendering through the pass (gps-pass.ts) pauses it,
            // resuming it loading what the first half stored.
            const bool split_pass = scene_pass_split(*scene.state);
            if (split_pass) {
                if (color_info.store_op == SDL_GPU_STOREOP_RESOLVE)
                    color_info.store_op = SDL_GPU_STOREOP_RESOLVE_AND_STORE;
                depth_info.store_op = SDL_GPU_STOREOP_STORE;
            }
#endif
#if BBLITE_PINNED_MATERIALS
            // The frame's scene and lights blocks, once per frame rather
            // than per draw — the same hoist the Dawn backend's
            // write_pinned_frame_blocks already makes. A scene without a
            // camera pushes the block its pass last wrote.
            upstream::SceneUniforms pass_scene_block =
                write_pass_scene_block(pass_blocks.scene(scene), scene, engine, camera, matrix);
            const std::vector<std::uint8_t>& pass_lights_block = cached_pinned_lights_block(scene);
#if BBLITE_RECT_AREA_LIGHTS
            prepare_area_lighting(state, scene, engine);
#endif
#endif
#if BBLITE_EXTERNAL_RENDERABLES
            // External renderables bind to this pass's target, update, and encode
            // their batches' compute into the frame's command buffer before the pass.
            auto external_phase = enc_profile.scope(EncPhase::external);
            std::shared_ptr<SdlWebGpuCommandEncoder> external_frame;
            const auto open_external_frame = [&]() -> GpuCommandEncoderHandle {
                external_frame =
                    sdl_engine_webgpu_device(engine, state.device).frame_command_encoder();
                return external_frame;
            };
            const GpuRenderTargetSignature scene_signature{
                sdl_webgpu_format_name(state.frame_color_format),
                sdl_webgpu_format_name(state.depth_format),
                {},
                static_cast<double>(gpu_sample_count_value(state.sample_count))};
            scene.state->pausable_pass = state.external_passes.scene.signature(scene_signature);
            const ExternalRenderablePass* const externals = prepare_external_pass(
                state.external_passes.scene, engine, scene, scene_signature,
                pass_blocks.scene(scene),
                GpuDrawUpdateContext{static_cast<double>(width), static_cast<double>(height),
                                     camera ? std::optional<CameraHandle>(scene.camera)
                                            : std::nullopt},
                open_external_frame);
            if (external_frame)
                external_frame->encode(command);
            external_phase.end();
#endif
            auto draw_phase = enc_profile.scope(EncPhase::draw);
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
            const SdlThinCullPassOverrides main_thin_cull =
                camera ? run_sdl_thin_instance_cull(
                             state, command, scene, engine, matrix, frame_pass_matrices,
                             render_plan.draw_lists.opaque, state.meshes, bind_thin_buffers)
                       : SdlThinCullPassOverrides{};
#endif
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_info, 1, &depth_info)};
            set_pass_camera_viewport(pass, scene, engine, camera, width, height);
            bool scene_matrix_bound = true;
            // Whether the pass drew so far, as a library pausing it reads.
            [[maybe_unused]] bool pass_drawn = false;
#if BBLITE_RENDERER_TRANSMISSION
            // The pin's transmission grab fires once, before the first
            // transmissive draw: the opaque scene colour drawn so far is
            // grabbed into the 1024x1024 mip-chained refraction texture the
            // composed fragments sample.
            bool transmission_copied = false;
#endif
            const auto pipeline_for = [&](upstream::RenderPipelineKind kind,
                                          std::uint32_t shader_variant, bool use_no_discard) {
                const SecondaryPipelines secondary{
                    use_no_discard ? &state.shader_no_discard_pipelines : &state.shader_pipelines,
                    use_no_discard ? &state.shader_no_discard_a2c_pipelines
                                   : &state.shader_a2c_pipelines,
                };
                if (pipeline_kind_traits(kind).family == upstream::RenderMaterialKind::shader) {
                    if (SDL_GPUGraphicsPipeline* fast = secondary_pipeline_for(
                            secondary, kind, shader_variant, "main dispatch")) {
                        return fast;
                    }
                    return ensure_shader_variant_pipeline(
                        state, shader_variant, kind.clockwise_front_face,
                        pipeline_kind_wants_a2c(kind), use_no_discard);
                }
                return secondary_pipeline_for(secondary, kind, shader_variant, "main dispatch");
            };
            // Which scene the pass being recorded belongs to. The base
            // scene records first and an overlay layer repoints these
            // before its own pass: the draw walk is the same one, and what
            // changes is the scene it reads its light selection, its plan
            // and its uploaded meshes from. Every reader is a
            // material-variant draw, so a build that
            // composes no variants at all -- a splat-only scene, say --
            // sets it and never reads it.
            [[maybe_unused]] const Scene* pass_scene = &scene;
            std::vector<GpuMesh>* pass_meshes = &state.meshes;
            SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG || BBLITE_EXTERNAL_RENDERABLES
            // The pass ends, `between` records into the command buffer, and
            // the pass resumes loading what it stored (the transmission
            // grab, a library's pause). A restarted pass starts at the whole
            // target again, so the camera's rectangle is set once per PASS
            // rather than once per frame.
            const auto restart_scene_pass = [&](const auto& between) {
                pass.end();
                between();
                color_info.load_op = SDL_GPU_LOADOP_LOAD;
                depth_info.load_op = SDL_GPU_LOADOP_LOAD;
                if (depth_info.stencil_store_op == SDL_GPU_STOREOP_STORE)
                    depth_info.stencil_load_op = SDL_GPU_LOADOP_LOAD;
                pass = SDL_BeginGPURenderPass(command, &color_info, 1, &depth_info);
                state.pass_uniforms.reset();
                set_pass_camera_viewport(pass, scene, engine, camera, width, height);
                bound_pipeline = nullptr;
                scene_matrix_bound = false;
            };
#endif
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
            // An external binding at its place in either bucket.
#if BBLITE_EXTERNAL_RENDERABLES
            // gps-pass.ts `pause`: the work recorded into the frame between
            // the pass's halves.
            const std::function<SDL_GPURenderPass*(const std::function<void()>&)> pause_scene_pass =
                [&](const std::function<void()>& work) -> SDL_GPURenderPass* {
                auto frame = sdl_engine_webgpu_device(engine, state.device).frame_command_encoder();
                with_current_encoder(engine, frame, work);
                restart_scene_pass([&] { frame->encode(command); });
                return pass;
            };
#endif
            const auto draw_external = [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_EXTERNAL_RENDERABLES
                const auto external_draw_phase = enc_profile.scope(EncPhase::external);
                if (externals->draw(
                        SdlWebGpuDevice::lend_render_pass(externals->lent, command, pass,
                                                          split_pass ? &pass_drawn : nullptr,
                                                          split_pass ? &pause_scene_pass : nullptr),
                        engine, index) > 0) {
                    pass_drawn = true;
                    bound_pipeline = nullptr;
                    state.pass_uniforms.reset_after_external_draw();
                    scene_matrix_bound = false;
                }
#endif
            };
#endif
            ShaderPassMatrices active_shader_pass = frame_pass_matrices;
            const bool main_opaque_bindings_synced =
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                main_thin_cull.opaque_bindings_synced;
#else
                false;
#endif
            if (!main_opaque_bindings_synced) {
                sync_material_bindings(scene, render_plan.draw_lists.opaque, active_shader_pass,
                                       *pass_meshes);
            }
            sync_material_bindings(scene, render_plan.draw_lists.transparent, active_shader_pass,
                                   *pass_meshes);
            const auto draw_render_one =
                [&](const upstream::RenderDrawCommand& draw,
                    const GpuState::SortedDrawEntry* resolved = nullptr) {
                    if (!upstream::render_item_draws_now(draw.item, engine))
                        return;
                    if (draw.item_index >= (*pass_meshes).size()) {
                        return;
                    }
                    const upstream::RenderItem& item = draw.item;
                    GpuMesh& mesh = (*pass_meshes)[draw.item_index];
                    if (!mesh.indirect_args &&
                        (mesh.index_count == 0u || mesh.instance_count() == 0u)) {
                        return;
                    }
                    pass_drawn = true;
                    const MaterialRecord* material = handle_find(engine.materials, item.material);
#if BBLITE_RENDERER_TRANSMISSION
                    if (transmission_enabled && !transmission_copied &&
                        transmissive_draw_material(material)) {
                        // executePassWithTransmission: end the pass, draw
                        // the pinned grab from the colour stored so far into
                        // the refraction texture, build its mip chain, and
                        // resume loading what was stored. Image processing
                        // reads what the resumed pass stores.
                        color_info.store_op = SDL_GPU_STOREOP_STORE;
                        restart_scene_pass([&] {
                            const SDL_GPUTextureSamplerBinding source{state.color,
                                                                      state.ground_sampler};
                            encode_grab_pass(command, state.transmission_grab_pipeline,
                                             state.transmission_color, &source,
                                             multisampled ? state.msaa_color : nullptr);
                            generate_texture_mipmaps(
                                state.device, command, state.transmission_color,
                                state.transmission_width, state.transmission_height,
                                transmission_grab_mip_count());
                        });
                        transmission_copied = true;
                    }
#endif
#if BBLITE_PBR_VARIANTS > 0
                    // Babylon Lite's own composed stages own every PBR draw:
                    // the transcribed fragment is retired, so a draw the
                    // shared gate refuses is an error naming the mesh rather
                    // than a silent fallback.
                    pal::PinnedVariantKey pinned_key;
                    const std::size_t pinned_variant =
                        item.material_kind == upstream::RenderMaterialKind::pbr
                            ? ((resolved && resolved->resolved_variant != invalid_handle)
                                   ? static_cast<std::size_t>(resolved->resolved_variant)
                                   : pinned_variant_for_draw_cached(state.pinned_variant_cache,
                                                                    *pass_scene, engine, draw, npos,
                                                                    &pinned_key))
                            : npos;
                    if (item.material_kind == upstream::RenderMaterialKind::pbr &&
                        pinned_variant == npos) {
                        gpu_error(("PBR draw for mesh " + std::to_string(item.mesh.value) +
                                   ", material " + std::to_string(item.material.value) +
                                   " resolves no pinned variant: " +
                                   pal::pinned_variant_request(pinned_key))
                                      .c_str());
                    }
                    if (pinned_variant != npos) {
                        ensure_pinned_slots(state, pinned_variant);
                    }
                    if (pinned_variant != npos) {
                        draw_pinned_variant(state, command, pass, *pass_scene, engine,
                                            pass_scene_block, pass_lights_block, draw, mesh,
                                            material, pinned_variant, bound_pipeline, nullptr,
                                            nullptr, nullptr, false, invalid_handle, {}, {},
                                            &active_shader_pass);
                        return;
                    }
#else
                    if (item.material_kind == upstream::RenderMaterialKind::pbr) {
                        gpu_error("PBR draw in a build with no composed variant "
                                  "table; the transcribed fragment is retired.");
                    }
#endif
#if BBLITE_STANDARD_VARIANTS > 0
                    // Babylon Lite's own composed stages own every Standard
                    // draw too; a draw the gate refuses is an error naming
                    // the mesh rather than a silent fallback.
                    if (item.material_kind == upstream::RenderMaterialKind::standard) {
                        // The main pass carries no frame graph, so a
                        // render-target texture on a material has nothing
                        // to resolve against — refused by name rather
                        // than trusted to never happen.
                        if (material && (material->has_emissive_render_texture ||
                                         material->has_diffuse_render_texture)) {
                            gpu_error("a Standard material samples a "
                                      "render-target texture in the main pass, "
                                      "which carries no frame graph to resolve "
                                      "it.");
                        }
                        StandardVariantKey standard_key{};
                        std::size_t standard_variant = npos;
                        if (resolved && resolved->resolved_variant != invalid_handle) {
                            standard_variant =
                                static_cast<std::size_t>(resolved->resolved_variant);
                            standard_key.features = resolved->resolved_features;
                        } else {
                            standard_variant = standard_variant_for_draw(
                                *pass_scene, engine, draw, npos, &standard_key);
                        }
                        if (standard_variant == npos) {
                            gpu_error(("Standard draw for mesh " + std::to_string(item.mesh.value) +
                                       ", material " + std::to_string(item.material.value) +
                                       " resolves no composed variant: " +
                                       standard_variant_request(*pass_scene, engine, draw))
                                          .c_str());
                        }
                        draw_standard_variant(state, command, pass, *pass_scene, engine,
                                              pass_scene_block, pass_lights_block, draw, mesh,
                                              material, standard_variant, standard_key.features,
                                              bound_pipeline);
                        return;
                    }
#else
                    if (item.material_kind == upstream::RenderMaterialKind::standard) {
                        gpu_error("Standard draw in a build with no composed "
                                  "variant table; the transcribed fragment is "
                                  "retired.");
                    }
#endif
#if BBLITE_NODE_VARIANTS > 0
                    // A node graph's own compiled stages, the third
                    // composed family. Its variant is the graph's index,
                    // which the plan carries on the item.
                    if (item.material_kind == upstream::RenderMaterialKind::node) {
#if BBLITE_THIN_INSTANCES
                        const bool node_culled =
#if BBLITE_THIN_INSTANCE_GPU_CULLING
                            main_thin_cull.find(draw.item_index) != nullptr;
#else
                            false;
#endif
                        if (!node_culled) {
                            synchronize_node_thin_draw(engine, item, mesh, bind_thin_buffers);
                        }
#endif
                        draw_node_variant(state, command, pass, *pass_scene, engine,
                                          pass_scene_block, pass_lights_block, draw, mesh,
                                          item.shader_variant, bound_pipeline, false, material);
                        return;
                    }
#else
                    if (item.material_kind == upstream::RenderMaterialKind::node) {
                        gpu_error("a node material in a build with no composed "
                                  "graphs.");
                    }
#endif
                    std::optional<ShaderDrawMatrices> no_discard_draw_matrices;
                    std::optional<ShaderPassMatrices> no_discard_pass_matrices;
                    std::optional<ResolvedShaderStageBlock> no_discard_frag_block;
                    const bool use_no_discard = evaluate_shader_no_discard(
                        state, *pass_scene, engine, item, material, active_shader_pass, resolved,
                        no_discard_draw_matrices, no_discard_pass_matrices, no_discard_frag_block);
                    SDL_GPUGraphicsPipeline* pipeline =
                        pipeline_for(draw.pipeline, draw.item.shader_variant, use_no_discard);
                    if (!pipeline) {
                        throw std::runtime_error("Reached render pipeline was not created.");
                    }
                    if (pipeline != bound_pipeline) {
                        SDL_BindGPUGraphicsPipeline(pass, pipeline);
                        bound_pipeline = pipeline;
                        ++state.pass_uniforms.counters.pipelines;
                    }
                    if (item.material_kind == upstream::RenderMaterialKind::shader) {
                        encode_shader_material_draw(
                            state, command, pass, *pass_scene, engine, item, material, mesh,
                            active_shader_pass, scene_matrix_bound, use_no_discard,
                            no_discard_pass_matrices ? &*no_discard_pass_matrices : nullptr,
                            no_discard_frag_block ? &*no_discard_frag_block : nullptr);
                    }
                    bind_mesh_vertex_buffers(pass, mesh, &state.pass_uniforms);
                    state.pass_uniforms.bind_index_buffer(pass, mesh.indices,
                                                          mesh.index_element_size);
                    ++state.pass_uniforms.counters.draws;
                    encode_sdl_gpu_indexed_draw(pass, mesh.index_count,
                                                mesh.indirect_args ? 0u : mesh.instance_count(),
                                                mesh.indirect_args);
                };
            const auto draw_render_list = [&](const auto& list) {
                for (const upstream::RenderDrawCommand& draw : list.commands)
                    draw_render_one(draw, nullptr);
            };
            const auto draw_render_opaque_list = [&](const auto& list) {
                draw_sorted_opaque_list(state, *pass_scene, engine, *pass_meshes, list,
                                        /*depth_only_pass=*/false, /*shadow_pass=*/false,
                                        /*has_depth=*/true, pal::pass_depth_compare(false),
                                        active_shader_pass, camera ? &frame_view : nullptr, npos,
                                        draw_render_one);
            };
#if BBLITE_PINNED_BACKGROUNDS
            // One background arm over the pass's scene block. Without a
            // camera the arm projects through the unwritten zero block and
            // reaches no fragment. The arm's blocks take slot zero, which
            // the mesh paths read as the scene matrix.
            const auto draw_background =
                [&](std::optional<upstream::PinnedBackgroundArmKind> kind) {
                    if (!kind)
                        return;
                    draw_background_arm(command, pass, state.background_arm(*kind),
                                        pass_scene_block);
                    pass_drawn = true;
                    state.pass_uniforms.reset();
                    scene_matrix_bound = false;
                };
#endif
#if BBLITE_HAS_BILLBOARDS
            // A billboard system draws in the slot its depth mode gives it:
            // 100 among the opaque meshes, because a cutout system writes
            // depth and everything after has to see it, and 200 after the
            // scene's own stages for the transparent modes.
            const auto draw_billboards = [&](BillboardDepthMode mode) {
                const upstream::SceneUniforms billboard_block = write_billboard_scene_block(
                    pass_blocks.scene(scene), scene, engine, camera, matrix, frame_view);
                for (const BillboardPass& billboard : state.billboard_passes) {
                    if (handle_at(engine.billboard_systems, billboard.system).depth_mode != mode) {
                        continue;
                    }
                    record_billboard_pass(command, pass, engine, billboard, billboard_block);
                    pass_drawn = true;
                }
            };
#endif
            for (const upstream::RenderStage stage : render_plan.stages) {
                bound_pipeline = nullptr;
                state.pass_uniforms.reset();
                switch (stage) {
                case upstream::RenderStage::skybox:
                    // The sub-order comes from the shared
                    // `skybox_stage_order`.
#if BBLITE_PINNED_BACKGROUNDS
                    for (const SkyboxLayer layer : skybox_stage_order)
                        draw_background(state.background_draws.skybox(layer));
#endif
                    break;
                case upstream::RenderStage::opaque:
                    {
#if BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING
                        const SdlThinCullScope thin_cull_scope(*pass_meshes, &main_thin_cull);
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                        draw_opaque_bucket(render_plan.draw_lists.opaque, externals,
                                           draw_render_opaque_list, draw_external);
#else
                        draw_render_opaque_list(render_plan.draw_lists.opaque);
#endif
                    }
#if BBLITE_HAS_SPRITE_RENDERER
                    if (has_scene_sprite_pass) {
                        record_scene_sprite_pass(command, pass, engine, scene_sprite_pass,
                                                 Sprite2DDepthMode::test_write, width, height);
                        pass_drawn = true;
                    }
#endif
#if BBLITE_HAS_BILLBOARDS
                    draw_billboards(BillboardDepthMode::cutout);
#endif
                    break;
                case upstream::RenderStage::transparent:
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                    if (volumetric_fog_enabled && camera) {
                        const auto fog_phase = enc_profile.scope(EncPhase::vol_fog);
                        restart_scene_pass([&] {
                            record_volumetric_fog_phase(state, engine, scene, *camera, command,
                                                        color_info.texture, state.depth, width,
                                                        height, state.sample_count);
                        });
                    }
#endif
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
                    {
#if BBLITE_HAS_BILLBOARDS
                        const auto& block = write_billboard_scene_block(
                            pass_blocks.scene(scene), scene, engine, camera, matrix, frame_view);
#endif
                        TransparentOrder order(camera, frame_view);
                        order.add_meshes(render_plan.draw_lists.transparent, engine);
#if BBLITE_HAS_BILLBOARDS
                        order.add_billboards(engine, state.billboard_passes);
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                        if (externals)
                            order.add_externals(*externals, scene);
#endif
                        draw_transparent_bucket(
                            order, render_plan.draw_lists.transparent, draw_render_list,
                            [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_HAS_BILLBOARDS
                                record_billboard_pass(command, pass, engine,
                                                      state.billboard_passes[index], block);
                                pass_drawn = true;
                                bound_pipeline = nullptr;
                                state.pass_uniforms.reset();
                                scene_matrix_bound = false;
#endif
                            },
                            draw_external);
                    }
#else
                    draw_render_list(render_plan.draw_lists.transparent);
#endif
#if BBLITE_HAS_TEXT
                    state.text->scene.draw(state.text->borrow_pass(command, pass),
                                           bbl::text_surface(engine));
#endif
#if BBLITE_HAS_SPRITE_RENDERER
                    if (has_scene_sprite_pass) {
                        record_scene_sprite_pass(command, pass, engine, scene_sprite_pass,
                                                 Sprite2DDepthMode::test, width, height);
                    }
#endif
#if BBLITE_HAS_SPLATS
                    // `isTransparent: true` on the pinned renderable, so
                    // a cloud belongs to this bucket. The Dawn sibling
                    // states the ordering caveat.
                    for (const SplatPass& splat : state.splat_passes) {
                        record_splat_pass(command, pass, engine, splat, frame_view,
                                          frame_projection, frame_camera_position,
                                          static_cast<double>(width), static_cast<double>(height));
                        state.pass_uniforms.reset();
                    }
#endif
                    break;
                case upstream::RenderStage::ground:
#if BBLITE_PINNED_BACKGROUNDS
                    draw_background(state.background_draws.ground);
#endif
                    break;
                }
            }
            pass.end();
#if BBLITE_HAS_TEXT || BBLITE_NODE_GEOMETRY_VARIANTS > 0
            capture_render_state();
#endif
            draw_phase.end();
            visible_color = capture_frame ? state.color : swapchain;
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
            if (linear_scene_enabled) {
                const auto effects_phase = enc_profile.scope(EncPhase::effects);
                encode_sdl_image_processing(state, command, scene,
                                            state.per_sample_image_processing ? state.msaa_color
                                                                              : state.color);
                visible_color = state.processed_color;
            }
#endif
            if (scenes_record_after_root(data_.active_registered_scenes)) {
                // Their presents compose into this pass's image.
                const auto presented = std::exchange(swapchain, visible_color);
                encode_frame_graphs(false);
                swapchain = presented;
            }
#if BBLITE_HAS_SPRITE_RENDERER
            // The scene is the first rendering context; registered sprite
            // contexts then load and blend over its final single-sample
            // colour, in registration order. Rendering before the blit keeps
            // screenshots and presentation on the same composed image.
            if (!engine.sprite_renderer_contexts().empty()) {
                const auto sprites_phase = enc_profile.scope(EncPhase::draw);
                for (const SpriteRendererHandle handle : engine.sprite_renderer_contexts()) {
                    if (handle.value >= sprite_passes.size()) {
                        throw std::runtime_error("A SpriteRenderer created after the scene frame "
                                                 "started has no GPU pass yet.");
                    }
                    const SpriteRendererRecord& renderer =
                        handle_at(engine.sprite_renderers, handle);
                    SDL_GPUColorTargetInfo sprite_target{};
                    sprite_target.texture = renderer.has_target
                                                ? handle_at(sprite_render_textures, renderer.target)
                                                : visible_color;
                    sprite_target.load_op =
                        renderer.clear ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                    sprite_target.store_op = SDL_GPU_STOREOP_STORE;
                    const Color4 clear_value = sprite_renderer_clear_value(renderer);
                    if (!renderer.has_target && renderer.clear && clear_value.a < 1.0f)
                        swapchain_opaque = false;
                    sprite_target.clear_color =
                        SDL_FColor{clear_value.r, clear_value.g, clear_value.b, clear_value.a};
                    SdlRenderPass sprite_pass{
                        SDL_BeginGPURenderPass(command, &sprite_target, 1, nullptr)};
                    const PageCanvas canvas = set_page_canvas_viewport(
                        sprite_pass, engine, width, height, !renderer.has_target);
                    record_sprite_pass(command, sprite_pass, engine,
                                       handle_at(sprite_passes, handle), canvas.width(),
                                       canvas.height());
                    sprite_pass.end();
                }
            }
#endif
        }
    }

    void present_readable_surface() {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        UiSdlReadableSurface::present(current_frame().command, current_frame().swapchain,
                                      current_frame().present_swapchain, current_frame().width,
                                      current_frame().height);
#endif
    }

    void present() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& captures = data_.captures;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& swapchain_format = data_.swapchain_format;
        [[maybe_unused]] auto& transmission_enabled = data_.transmission_enabled;
        [[maybe_unused]] auto& volumetric_fog_enabled = data_.volumetric_fog_enabled;
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& screenshot_path = data_.frame_options.screenshot_path;
        [[maybe_unused]] auto& id_buffer_path = data_.frame_options.id_buffer_path;
        [[maybe_unused]] auto& cluster_buffer_path = data_.frame_options.cluster_buffer_path;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& capture_ui = data_.frame_options.capture_ui;
#endif
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& width = current_frame().width;
        [[maybe_unused]] auto& height = current_frame().height;
        [[maybe_unused]] const auto& matrix = current_frame().frame_camera.view_projection;
        [[maybe_unused]] const auto& capture_frame = current_frame().capture_frame;
        [[maybe_unused]] const auto& capture_ids = current_frame().capture_ids;
        [[maybe_unused]] const auto& capture_clusters = current_frame().capture_clusters;
        [[maybe_unused]] auto& swapchain = current_frame().swapchain;
        [[maybe_unused]] auto& command = current_frame().command;
        [[maybe_unused]] auto& capture_texture = current_frame().capture_texture;
        [[maybe_unused]] auto& visible_color = current_frame().visible_color;
        const bool swapchain_opaque = current_frame().swapchain_opaque;
#if BBLITE_SCREENSHOT_CAPTURE
        // `captureScreenshot`'s copy of the presented image, before any native UI over it.
        const SdlScreenshotCopy screenshot = record_sdl_screenshot(
            engine, state.device, command, current_frame().graph ? capture_texture : visible_color,
            swapchain_format, width, height);
#endif
        bool timestamps_resolved = false;
        if (current_frame().graph) {
            if (capture_texture == state.color && capture_texture) {
                SDL_GPUBlitInfo present{};
                present.source = SDL_GPUBlitRegion{state.color, 0, 0, 0, 0, width, height};
                present.destination = SDL_GPUBlitRegion{swapchain, 0, 0, 0, 0, width, height};
                present.load_op = SDL_GPU_LOADOP_DONT_CARE;
                present.filter = SDL_GPU_FILTER_NEAREST;
                SDL_BlitGPUTexture(command, &present);
            }
#if BBLITE_HAS_UI && !BBLITE_WORKERS
            SDL_GPUTexture* ui_target = capture_frame && capture_ui ? capture_texture : swapchain;
            if (!ui_target) {
                throw std::runtime_error("Frame graph did not present a native UI target.");
            }
            auto ui_phase = data_.frame0_enc.scope(Frame0EncodeProfile::ui);
            render_sprite_ui_sdl_gpu_frame(state.device, command, ui_target, swapchain_format,
                                           state.ui, *current_frame().ui_frame, nullptr, nullptr,
                                           state.ui_samples);
            ui_phase.end();
            if (ui_target != swapchain) {
                // The graph presented before the overlay was recorded.
                // Present the same composite that the explicit UI
                // screenshot mode reads back below.
                SDL_GPUBlitInfo ui_blit{};
                ui_blit.source = SDL_GPUBlitRegion{ui_target, 0, 0, 0, 0, width, height};
                ui_blit.destination = SDL_GPUBlitRegion{swapchain, 0, 0, 0, 0, width, height};
                ui_blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
                ui_blit.flip_mode = SDL_FLIP_NONE;
                ui_blit.filter = SDL_GPU_FILTER_NEAREST;
                SDL_BlitGPUTexture(command, &ui_blit);
            }
#endif
            if (const auto frame_timer = gpu_frame_timer_end(engine))
                encode_sdl_gpu_timestamp(command, *frame_timer);
            present_readable_surface();
            current_frame().encoded = data_.cpu_profile ? monotonic_milliseconds() : 0.0;
            data_.frame0_enc.finish(current_frame().encoded, state.frame0_enc_details);
            if (current_frame().capture_save && !capture_texture) {
                throw std::runtime_error("Frame graph did not present a capture source.");
            }
            if (current_frame().capture_save) {
                save_texture_png(state.device, command, capture_texture, swapchain_format, width,
                                 height, screenshot_path);
                captures.screenshot_saved = true;
            } else if (!data_.presentation.resolve_timestamps_and_submit(
                           engine, state.device, command, offscreen, timestamps_resolved,
                           swapchain_opaque)) {
                gpu_error("SDL_SubmitGPUCommandBuffer frame graph");
            }
            data_.gpu_pass_profiler.end_frame();
            data_.scene_draw_profile.report();
            frozen_capture_ = {capture_frame ? capture_texture : nullptr, width, height};
        } else {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
            if (capture_frame && capture_ui) {
                // Render the UI into the readback texture, then present that
                // exact result below.
                const auto ui_phase = data_.frame0_enc.scope(Frame0EncodeProfile::ui);
                render_sprite_ui_sdl_gpu_frame(
                    state.device, command, visible_color, swapchain_format, state.ui,
                    *current_frame().ui_frame, nullptr, nullptr, state.ui_samples);
            }
#endif
            if (capture_frame || transmission_enabled || volumetric_fog_enabled) {
                SDL_GPUBlitInfo blit{};
                blit.source = SDL_GPUBlitRegion{visible_color, 0, 0, 0, 0, width, height};
                blit.destination = SDL_GPUBlitRegion{swapchain, 0, 0, 0, 0, width, height};
                blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
                blit.flip_mode = SDL_FLIP_NONE;
                blit.filter = SDL_GPU_FILTER_NEAREST;
                SDL_BlitGPUTexture(command, &blit);
            }
#if BBLITE_HAS_UI && !BBLITE_WORKERS
            if (!(capture_frame && capture_ui)) {
                // A canvas-only attribution capture omits the UI from
                // `visible_color` but still draws it over the presented
                // swapchain.
                const auto ui_phase = data_.frame0_enc.scope(Frame0EncodeProfile::ui);
                render_sprite_ui_sdl_gpu_frame(state.device, command, swapchain, swapchain_format,
                                               state.ui, *current_frame().ui_frame, nullptr,
                                               nullptr, state.ui_samples);
            }
#endif
            if (const auto frame_timer = gpu_frame_timer_end(engine))
                encode_sdl_gpu_timestamp(command, *frame_timer);
            present_readable_surface();
            current_frame().encoded = data_.cpu_profile ? monotonic_milliseconds() : 0.0;
            data_.frame0_enc.finish(current_frame().encoded, state.frame0_enc_details);
            if (current_frame().capture_save) {
                save_texture_png(state.device, command, visible_color, swapchain_format, width,
                                 height, screenshot_path);
                captures.screenshot_saved = true;
            } else if (!data_.presentation.resolve_timestamps_and_submit(
                           engine, state.device, command, offscreen, timestamps_resolved,
                           swapchain_opaque)) {
                gpu_error("SDL_SubmitGPUCommandBuffer");
            }
            frozen_capture_ = {capture_frame ? visible_color : nullptr, width, height};
        }
#if BBLITE_SCREENSHOT_CAPTURE
        finish_sdl_screenshot(state.device, screenshot);
#endif
        finish_scene_frame_submit(engine, current_frame(), timestamps_resolved);
        current_frame().submitted = data_.cpu_profile ? monotonic_milliseconds() : 0.0;
        if (capture_ids) {
            save_geometry_id_buffer_png(state, width, height, matrix, render_plan.scene_items(),
                                        scene, engine, id_buffer_path, false);
            captures.id_buffer_saved = true;
        }
        if (capture_clusters) {
            save_geometry_id_buffer_png(state, width, height, matrix, render_plan.scene_items(),
                                        scene, engine, cluster_buffer_path, true);
            captures.cluster_buffer_saved = true;
        }
#if BBLITE_DEVICE_RECOVERY
        if (engine.device_recovery) {
            auto& recovery = *engine.device_recovery;
            recovery.environments[scene.state.get()] = {
                engine.device_generation, reinterpret_cast<std::uintptr_t>(state.environment),
                nullptr};
            std::size_t renderable_count = state.meshes.size();
#if BBLITE_PINNED_BACKGROUNDS
            renderable_count += state.background_arms.size();
#endif
            recovery.renderable_counts[scene.state.get()] = renderable_count;
#if BBLITE_SHADOW_RECEIVERS
            recovery.shadows.resize(state.shadow_generators.size());
            for (std::size_t i = 0; i < state.shadow_generators.size(); ++i) {
                recovery.shadows[i] = {
                    engine.device_generation,
                    reinterpret_cast<std::uintptr_t>(state.shadow_generators[i].map), nullptr};
            }
#endif
            recovery.resources_ready = true;
        }
#endif
    }

    void complete() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& cpu_profile = data_.cpu_profile;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& task_draw_lists = data_.task_draw_lists;
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& samples = data_.samples_ms;
        [[maybe_unused]] const auto benchmark = data_.frame_options.benchmarking();
        [[maybe_unused]] const auto warmup = data_.frame_options.benchmark_warmup();
        [[maybe_unused]] const auto& start = current_frame().start;
        [[maybe_unused]] const auto& updated = current_frame().updated;
        [[maybe_unused]] const auto& uploaded = current_frame().uploaded;
        [[maybe_unused]] const auto& acquired = current_frame().acquired;
        [[maybe_unused]] const auto& encoded = current_frame().encoded;
        [[maybe_unused]] const auto& submitted = current_frame().submitted;
        finish_frame(engine);
        ++frame;
        const double end = monotonic_milliseconds();
        const long completed_frame = frame - 1;
        data_.frame_rate_profile.complete(completed_frame);
        data_.gpu_pass_profiler.poll();
        if (cpu_profile && completed_frame == 0) {
            std::fprintf(stderr, "[cpu][frame0-lazy-pso] count=%u ms=%.3f\n",
                         static_cast<unsigned>(state.frame0_lazy_pso_count),
                         state.frame0_lazy_pso_ms);
        }
        const NoDiscardDrawCounters& nd = state.no_discard_draws;
        // A steady-state encode stall, with what that frame's encode built and bound.
        if (cpu_profile && completed_frame > 5 && encoded - uploaded > 8.0) {
            const auto& c = state.pass_uniforms.counters;
            std::fprintf(stderr,
                         "[cpu][enc-stall] frame=%llu enc_ms=%.3f draws=%u pipes=%u lazy_pso=%u "
                         "lazy_pso_ms=%.3f upload_ms=%.3f upush=%u stor=%u samp=%u topo=%d "
                         "nd=%u/%u nd_skip=%u\n",
                         static_cast<unsigned long long>(completed_frame), encoded - uploaded,
                         static_cast<unsigned>(c.draws), static_cast<unsigned>(c.pipelines),
                         static_cast<unsigned>(state.frame0_lazy_pso_count),
                         state.frame0_lazy_pso_ms, uploaded - updated,
                         static_cast<unsigned>(c.uniform_pushes),
                         static_cast<unsigned>(c.storage_binds),
                         static_cast<unsigned>(c.sampler_binds),
                         current_frame().topology_updated ? 1 : 0,
                         static_cast<unsigned>(nd.no_discard), static_cast<unsigned>(nd.discarding),
                         static_cast<unsigned>(nd.unreadable_guards));
        }
        if (cpu_profile && frame_profile_due(completed_frame, end - start)) {
            const std::size_t draw_commands = count_scene_draw_commands(
                render_plan.draw_lists, task_draw_lists,
                [](const upstream::RenderDrawLists& lists) -> const auto& { return lists; });
            const auto& c = state.pass_uniforms.counters;
            std::ostringstream enc_stats;
            enc_stats << std::fixed << std::setprecision(3) << "enc_ms=" << (encoded - uploaded)
                      << " sub_ms=" << (submitted - encoded) << " fin_ms=" << (end - submitted)
                      << " exec_draws=" << c.draws << " pipes=" << c.pipelines
                      << " upush=" << c.uniform_pushes << "/" << c.uniform_skips
                      << " samp=" << c.sampler_binds << "/" << c.sampler_skips
                      << " stor=" << c.storage_binds << "/" << c.storage_skips
                      << " stex=" << c.storage_texture_binds << "/" << c.storage_texture_skips
                      << " vb=" << c.vb_binds << "/" << c.vb_skips << " ib=" << c.ib_binds << "/"
                      << c.ib_skips << " topo=" << (current_frame().topology_updated ? 1 : 0)
                      << " nd=" << nd.no_discard << "/" << nd.discarding
                      << " nd_skip=" << nd.unreadable_guards;
            // No `write_ms`: per-draw uniform writes are Dawn's own
            // phase, so this line never carried the field.
            print_cpu_frame_profile(completed_frame, end - start, acquired - start,
                                    updated - acquired, uploaded - updated, std::nullopt,
                                    end - uploaded, render_plan.items.size(), draw_commands,
                                    enc_stats.str());
        }
        MemoryProfile::on_frame(engine, scene, state.meshes, state.shared_shader_geometries);
        if (benchmark && completed_frame >= warmup) {
            samples.push_back(end - start);
        }
    }

    void finish_run() {
        [[maybe_unused]] auto& state = data_.resources.state;
        [[maybe_unused]] auto& samples = data_.samples_ms;
        report_benchmark(samples, "SDL_GPU", SDL_GetGPUDeviceDriver(state.device));
        if (!SDL_WaitForGPUIdle(state.device)) {
            gpu_error("SDL_WaitForGPUIdle");
        }
    }
};
#endif

SceneRun run_gpu_engine(Engine& engine) {
#if BBLITE_HAS_PBR_RENDERER
    return run_scene_engine_loop<SdlSceneRun>(
        engine, "GPU renderer requires a registered scene.",
        [](SdlSceneRun& renderer, Engine&) { return renderer.conduct_staged_frame(); });
#else
    const FrameOptions frame_options = read_frame_options();
    reject_unsupported_frame_options(frame_options, "SDL_GPU",
                                     /*supports_single_sample=*/true,
                                     /*supports_copy_task=*/true);
    (void)engine;
    co_return false;
#endif
}

} // namespace bbl::pal
