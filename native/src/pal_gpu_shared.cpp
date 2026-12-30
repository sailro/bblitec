// The bodies of the scene-shaped helpers both GPU backends share, one
// section per concern header. They read the
// scene's generated headers, so this unit compiles once per scene -- once,
// rather than in every backend unit that includes the headers.
#include <bblite/features/csm_static_cache.hpp>
#include <bblite/features/external_renderables.hpp>
#include <bblite/features/has_billboards.hpp>
#include <bblite/features/has_detailed_picking.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_picking.hpp>
#include <bblite/features/has_screen_space.hpp>
#include <bblite/features/has_splats.hpp>
#include <bblite/features/has_ssr.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_sprites.hpp>
#include <bblite/features/has_standard_uv_transform.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/late_fog.hpp>
#include <bblite/features/mesh_opacity.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>
#include <bblite/features/shadow_morph_bounds.hpp>
#include <bblite/features/shadow_skeleton_bounds.hpp>
#include <bblite/features/shadows_csm.hpp>
#include <bblite/features/thin_instances.hpp>
#include <bblite/features/tone_mapping_curves.hpp>

#include <bblite/material_rebuild.hpp>
#include "pal_composited_scenes.hpp"
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_images.hpp"
#include "pal_gpu_textures.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_gpu_shadows.hpp"
#include "pal_gpu_scene_blocks.hpp"
#if BBLITE_PINNED_MATERIALS || BBLITE_HAS_BILLBOARDS
#include "pal_gpu_scene_pack.hpp"
#endif
#if BBLITE_EXTERNAL_RENDERABLES
#include "pal_external_renderables.hpp"
#include "pal_pass_camera.hpp"
#include "pal_webgpu_usage.hpp"
#endif
#include "pal_gpu_velocity.hpp"
#include "pal_gpu_picking.hpp"
#include "pal_gpu_targets.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_gpu_shader_passes.hpp"
#if BBLITE_HAS_SSR
#include "pal_gpu_ssr.hpp"
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
#include "pal_gpu_volumetric_fog.hpp"
#endif

#if BBLITE_HAS_PBR_RENDERER
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/light_kinds.hpp>
#include <bblite/upstream/pinned_rgbd.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#endif
#if BBLITE_MESH_OPACITY
#include <bblite/upstream/mesh_opacity.hpp>
#endif
#if BBLITE_MATERIAL_PARALLAX_OCCLUSION
#include <bblite/upstream/parallax_occlusion.hpp>
#endif
#if BBLITE_GPU_MORPH_STORAGE
#include <bblite/upstream/morph_targets.hpp>
#endif
#if BBLITE_HAS_SPRITE_RENDERER
#include <bblite/upstream/sprite_layer.hpp>
#endif

#include <bblite/byte_hash.hpp>

#include <algorithm>
#include <cstring>
#include <iterator>
#include <sstream>

namespace bbl::pal {

// ---------------------------------------------------------------------------
// Textures (pal_gpu_textures.hpp)

#if BBLITE_LOCAL_CUBEMAP
EnvironmentState local_cubemap_texture(const LocalCubemapRecord& local) {
    EnvironmentState result;
    result.has_irradiance = true;
    result.specular_width = local.width;
    result.specular_mip_count = local.mip_count;
    result.specular_faces.resize(static_cast<std::size_t>(local.layers) * local.mip_count);
    std::vector<bool> copied(result.specular_faces.size(), false);
    result.specular_rgba16f = local.environments.at(0)->specular_rgba16f;
    for (const auto& copy : local.copies) {
        const auto& source = *local.environments.at(copy.source);
        if (copy.source_layer >= 6 || copy.source_mip >= source.specular_mip_count ||
            copy.layer >= local.layers || copy.mip >= local.mip_count ||
            copy.size != std::max(1u, source.specular_width >> copy.source_mip) ||
            copy.size != std::max(1u, local.width >> copy.mip) ||
            source.specular_rgba16f != result.specular_rgba16f)
            throw std::runtime_error("Local cubemap copy does not match its source environment.");
        const auto destination = static_cast<std::size_t>(copy.mip) * local.layers + copy.layer;
        if (copied.at(destination))
            throw std::runtime_error("Local cubemap repeats a face copy.");
        copied[destination] = true;
        result.specular_faces[destination] = source.specular_faces.at(
            static_cast<std::size_t>(copy.source_mip) * 6 + copy.source_layer);
    }
    if (std::find(copied.begin(), copied.end(), false) != copied.end())
        throw std::runtime_error("Local cubemap copy plan leaves a face uninitialized.");
    return result;
}
#endif

#if BBLITE_HAS_PBR_RENDERER
std::vector<std::uint16_t> decode_rgbd(const TextureData& texture_data, int& width, int& height) {
    // src/loader-env/rgbd-decode.ts: the pin decodes into a
    // `texture_storage_2d<rgba16float, write>`, so a half is the decode's
    // result type, not a packing step a caller may skip. Returning halves
    // is what keeps every caller on the pin's precision: an RGBA32Float
    // upload on one path beside a half-packed one on another would be a
    // silent backend delta. The halves are the kernel's store, which
    // rounds toward zero (float_to_half_toward_zero).
    if (texture_data.bytes.empty()) {
        width = height = 1;
        return {0, 0, 0, float_to_half_toward_zero(1.0f)};
    }
    const DecodedImage image = decode_image(
        std::span<const std::uint8_t>{texture_data.bytes.data(), texture_data.bytes.size()});
    width = image.width;
    height = image.height;
    std::vector<std::uint16_t> result(static_cast<std::size_t>(width) * height * 4);
    for (std::size_t index = 0; index < image.rgba.size(); index += 4) {
        const auto pixel = upstream::decode_rgbd_pixel(image.rgba.data() + index);
        for (std::size_t channel = 0; channel < pixel.size(); ++channel) {
            result[index + channel] = float_to_half_toward_zero(pixel[channel]);
        }
    }
    return result;
}

std::vector<std::uint16_t> decode_rgbd_cube_face(const TextureData& texture_data, int& width,
                                                 int& height) {
    // RGBD faces are Y-flipped on upload, matching the pinned
    // uploadCubemapRGBD (BJS invertY cubemaps). The decode already hands
    // back the upload's own type, so the flip is a row swap in place rather
    // than a second buffer.
    std::vector<std::uint16_t> half_pixels = decode_rgbd(texture_data, width, height);
    const auto row_channels = static_cast<std::ptrdiff_t>(width) * 4;
    for (int row = 0; row < height / 2; ++row) {
        const auto top = half_pixels.begin() + row * row_channels;
        const auto bottom = half_pixels.begin() + (height - row - 1) * row_channels;
        std::swap_ranges(top, top + row_channels, bottom);
    }
    return half_pixels;
}

namespace {

/** `texels` as `extent` squared RGBA16F texels, or nothing when it is not that. */
std::optional<std::span<const std::uint8_t>> square_half_texels(const TextureData& texels,
                                                                std::uint32_t extent) {
    const std::span<const std::uint8_t> bytes{texels.bytes.data(), texels.bytes.size()};
    if (extent == 0 || bytes.size() != static_cast<std::size_t>(extent) * extent * 8)
        return std::nullopt;
    return bytes;
}

} // namespace

std::span<const std::uint8_t> compiled_brdf_lut_texels(const EnvironmentState& environment) {
    const auto texels = square_half_texels(environment.brdf_lut, environment.brdf_lut_width);
    if (!texels)
        throw std::runtime_error("Compiled BRDF LUT has invalid RGBA16F dimensions.");
    return *texels;
}

std::span<const std::uint8_t> compiled_cube_face_texels(const TextureData& face,
                                                        std::uint32_t extent) {
    const auto texels = square_half_texels(face, extent);
    if (!texels)
        throw std::runtime_error("Compiled HDR cubemap face has an invalid size.");
    return *texels;
}

std::array<DecodedImage, 6> decode_cube_faces(const std::array<TextureData, 6>* faces) {
    std::array<DecodedImage, 6> images;
    for (std::size_t index = 0; index < images.size(); ++index) {
        DecodedImage& image = images[index];
        if (faces && !(*faces)[index].bytes.empty()) {
            image = decode_image(std::span<const std::uint8_t>{(*faces)[index].bytes.data(),
                                                               (*faces)[index].bytes.size()});
        } else {
            image.width = 1;
            image.height = 1;
            image.rgba = {0, 0, 0, 255};
        }
        if (image.width != images[0].width || image.height != images[0].height)
            throw std::runtime_error("Cube texture faces must have matching dimensions.");
    }
    return images;
}

void require_dds_skybox(const SceneBackground& background) {
    if (!background.has_skybox || background.skybox_width == 0 ||
        background.skybox_mip_count == 0 ||
        background.skybox_data_offset >= background.skybox_texture.bytes.size())
        throw std::runtime_error("DDS skybox metadata is incomplete.");
}
#endif

bool environment_cube_present(const EnvironmentState& environment) {
    return environment.specular_width != 0 && environment.specular_mip_count != 0 &&
           (environment.specular_gpu ||
            environment.specular_faces.size() >=
                static_cast<std::size_t>(environment.specular_mip_count) * 6);
}

// ---------------------------------------------------------------------------
// Surfaces and viewports (pal_gpu_surface.hpp)

std::optional<PixelViewport> equal_surface_pane(const Engine& engine, const Scene& scene,
                                                std::uint32_t target_width,
                                                std::uint32_t target_height) {
#if BBLITE_HAS_UI
    // The root takes the first pane, then each unplaced surface scene after it.
    std::size_t pane_count = 0;
    std::size_t pane_index = npos;
    visit_composited_scenes(engine, [&](const std::shared_ptr<Scene>& registered) {
        if (pane_count != 0 && !unplaced_surface_scene(engine, *registered))
            return true;
        if (registered->shares_identity(scene))
            pane_index = pane_count;
        ++pane_count;
        return true;
    });
    if (pane_count <= 1 || pane_index == npos)
        return std::nullopt;
    // The panes split the page viewport, the area a browser lays the canvases out in.
    const PixelViewport page =
        page_canvas(engine.ui_page_viewport, target_width, target_height).rect;
    const std::uint64_t width = static_cast<std::uint64_t>(page.width);
    const auto x0 = page.x + static_cast<std::int32_t>(width * pane_index / pane_count);
    const auto x1 = page.x + static_cast<std::int32_t>(width * (pane_index + 1) / pane_count);
    return PixelViewport{
        x0,
        page.y,
        std::max<std::int32_t>(1, x1 - x0),
        std::max<std::int32_t>(1, page.height),
    };
#else
    (void)engine;
    (void)scene;
    (void)target_width;
    (void)target_height;
    return std::nullopt;
#endif
}

std::optional<PixelViewport> scene_surface_pane(const Engine& engine, const Scene& scene,
                                                std::uint32_t width, std::uint32_t height) {
    if (!engine.surface_panes.empty())
        return engine.surface_panes.at(scene.surface_canvas ? scene.surface_canvas->value
                                                            : invalid_handle);
#if BBLITE_HAS_UI
    if (scene.surface_canvas && surface_canvas_laid_out(engine, *scene.surface_canvas)) {
        return laid_out_canvas_pane(engine, *scene.surface_canvas, width, height);
    }
#endif
    if (const auto pane = equal_surface_pane(engine, scene, width, height))
        return pane;
    // A canvas without layout fills the page viewport.
    return page_canvas(engine.ui_page_viewport, width, height).viewport();
}

std::optional<PixelViewport> surface_canvas_pane(const Engine& engine,
                                                 std::optional<UiElementHandle> surface_canvas,
                                                 std::uint32_t target_width,
                                                 std::uint32_t target_height) {
    if (!engine.surface_panes.empty())
        return engine.surface_panes.at(surface_canvas.value_or(UiElementHandle{}).value);
#if BBLITE_HAS_UI
    if (!surface_canvas)
        return std::nullopt;
    if (surface_canvas_laid_out(engine, *surface_canvas)) {
        return laid_out_canvas_pane(engine, *surface_canvas, target_width, target_height);
    }
    for (const auto& registered : engine.scenes()) {
        if (registered && scene_on_surface(*registered, surface_canvas))
            return equal_surface_pane(engine, *registered, target_width, target_height);
    }
    return std::nullopt;
#else
    (void)engine;
    (void)surface_canvas;
    (void)target_width;
    (void)target_height;
    return std::nullopt;
#endif
}

std::pair<std::uint32_t, std::uint32_t> surface_target_extent(const Engine& engine,
                                                              const RenderTargetRecord& target,
                                                              std::uint32_t width,
                                                              std::uint32_t height) {
    const auto pane = surface_canvas_pane(engine, target.surface_canvas, width, height);
    const std::uint32_t base_w = target.width > 0 ? target.width
                                 : pane           ? static_cast<std::uint32_t>(pane->width)
                                                  : width;
    const std::uint32_t base_h = target.height > 0 ? target.height
                                 : pane            ? static_cast<std::uint32_t>(pane->height)
                                                   : height;
    if (target.scale_source.value == invalid_handle && target.resolve_surface_size) {
        const auto scaled = scaled_target_extents(target, base_w, base_h);
        return {scaled.width, scaled.height};
    }
    return {base_w, base_h};
}

PixelViewport scene_surface_extent(const Engine& engine, const Scene& scene,
                                   std::uint32_t target_width, std::uint32_t target_height) {
    return scene_surface_pane(engine, scene, target_width, target_height)
        .value_or(PixelViewport{
            0,
            0,
            static_cast<std::int32_t>(target_width),
            static_cast<std::int32_t>(target_height),
        });
}

#if BBLITE_HAS_PBR_RENDERER
std::optional<PixelViewport> scene_camera_viewport(const Engine& engine, const Scene& scene,
                                                   const CameraRecord* camera,
                                                   std::uint32_t target_width,
                                                   std::uint32_t target_height) {
    const std::optional<PixelViewport> pane =
        scene_surface_pane(engine, scene, target_width, target_height);
    if (!pane.has_value()) {
        return upstream::pass_camera_viewport(camera, static_cast<double>(target_width),
                                              static_cast<double>(target_height));
    }
    std::optional<PixelViewport> viewport = upstream::pass_camera_viewport(
        camera, static_cast<double>(pane->width), static_cast<double>(pane->height));
    if (!viewport.has_value())
        return pane;
    viewport->x += pane->x;
    viewport->y += pane->y;
    return viewport;
}
#endif

#if BBLITE_FLOATING_ORIGIN
void apply_light_floating_origin(std::span<upstream::LightEntry> entries, const Scene& scene,
                                 const Engine& engine) {
    const Vec3d offset = floating_origin_offset(scene, engine);
    for_each_packed_light(
        scene, engine, entries.size(), [&](const LightRecord& light, std::size_t slot) {
            // The pin's own test: the type tag in `vLightData.w`, 1 for a
            // directional light and 3 for a hemispheric one.
            std::array<float, 4>& data = entries[slot].vLightData;
            if (data[3] == 1.0f || data[3] == 3.0f)
                return;
            const std::array<double, 16> world = upstream::light_world_matrix_f64(light);
            data[0] = static_cast<float>(world[12] - offset.x);
            data[1] = static_cast<float>(world[13] - offset.y);
            data[2] = static_cast<float>(world[14] - offset.z);
        });
}
#endif

#if BBLITE_HAS_PBR_RENDERER
Vec3d frame_floating_origin_offset([[maybe_unused]] const Scene& scene,
                                   [[maybe_unused]] const Engine& engine) {
#if BBLITE_FLOATING_ORIGIN
    return floating_origin_offset(scene, engine);
#else
    return Vec3d{};
#endif
}

std::array<float, 16> mesh_block_world([[maybe_unused]] const Scene& scene, const Engine& engine,
                                       const MeshRecord& record) {
#if BBLITE_FLOATING_ORIGIN
    return upstream::mesh_world_eye_relative(engine, record, floating_origin_offset(scene, engine));
#else
    return upstream::mesh_world_matrix(engine, record);
#endif
}
#endif

// ---------------------------------------------------------------------------
// Sprites and billboards (pal_gpu_sprites.hpp)

#if BBLITE_HAS_SPRITES
bool sprite_blend_equal(const SpriteBlendDescriptor& left, const SpriteBlendDescriptor& right) {
    return left.enabled == right.enabled && left.color.src == right.color.src &&
           left.color.dst == right.color.dst && left.alpha.src == right.alpha.src &&
           left.alpha.dst == right.alpha.dst;
}

SpriteLayerPipelinePlan sprite_layer_pipeline_plan(const Sprite2DLayerRecord& layer) {
    const bool has_depth = layer.depth_mode != Sprite2DDepthMode::none;
    return SpriteLayerPipelinePlan{
        layer.uv_scroll, has_depth, layer.depth_mode == Sprite2DDepthMode::test_write,
        layer.alpha_to_coverage,
        layer.instance_floats_per_sprite * static_cast<std::uint32_t>(sizeof(float))};
}

std::string sprite_program_stem(std::uint32_t program, const SpriteLayerPipelinePlan& plan) {
    std::string stem = program == 0u   ? std::string("sprite")
                       : program == 1u ? std::string("sprite_custom")
                                       : "sprite_custom_" + std::to_string(program);
    if (plan.has_depth)
        stem += "_depth";
    if (plan.scroll)
        stem += "_uvscroll";
    return stem;
}

bool sprite_scene_pipeline_compatible(const Sprite2DLayerRecord& left,
                                      const Sprite2DLayerRecord& right) {
    const SpriteLayerPipelinePlan left_plan = sprite_layer_pipeline_plan(left);
    const SpriteLayerPipelinePlan right_plan = sprite_layer_pipeline_plan(right);
    return sprite_blend_equal(left.blend, right.blend) && left_plan.scroll == right_plan.scroll &&
           left_plan.has_depth == right_plan.has_depth &&
           left_plan.depth_write == right_plan.depth_write &&
           left_plan.alpha_to_coverage == right_plan.alpha_to_coverage &&
           left.custom_shader == right.custom_shader &&
           left.custom_textures.size() == right.custom_textures.size() &&
           left_plan.instance_stride_bytes == right_plan.instance_stride_bytes;
}

void refuse_disposed_sprite_render_texture_in_use(const Engine& engine) {
    for (const SpriteRendererHandle& renderer_handle : engine.sprite_renderer_contexts()) {
        const SpriteRendererRecord& renderer = handle_at(engine.sprite_renderers, renderer_handle);
        for (const Sprite2DLayerHandle& layer_handle : renderer.layers) {
            const SpriteAtlasRecord& atlas = handle_at(
                engine.sprite_atlases, handle_at(engine.sprite_layers, layer_handle).atlas);
            if (atlas.has_render_texture &&
                handle_at(engine.sprite_render_textures, atlas.render_texture).disposed) {
                throw std::runtime_error("A disposed sprite render texture is "
                                         "still sampled by a registered "
                                         "SpriteRenderer layer's atlas.");
            }
        }
    }
}

SpriteDirtyRange resolve_sprite_dirty_range(const Sprite2DLayerRecord& layer, bool uploaded,
                                            std::uint64_t uploaded_version) {
    const bool needs_full_upload = !uploaded || uploaded_version < layer.dirty_sprite_reset_version;
    return {needs_full_upload ? 0u : std::min(layer.dirty_sprite_begin, layer.count),
            needs_full_upload ? layer.count : std::min(layer.dirty_sprite_end, layer.count)};
}

SpriteInstanceUpload resolve_sprite_instance_upload(Engine& engine, Sprite2DLayerRecord& layer,
                                                    bool uploaded, std::uint64_t uploaded_version) {
    // The pin's `uploadedVersion`: this buffer's stamp, or -1 where it holds
    // none of the current rows -- a fresh buffer, or one whose stamp
    // predates the last consumption of the shared range.
    const bool stale = !uploaded || uploaded_version < layer.dirty_sprite_reset_version;
    if (engine.sprite_y_sort_hook.upload) {
        if (auto ordered = engine.sprite_y_sort_hook.upload(
                layer, stale ? -1.0 : static_cast<double>(uploaded_version))) {
            return *ordered;
        }
    }
    const auto [dirty_begin, dirty_end] =
        resolve_sprite_dirty_range(layer, uploaded, uploaded_version);
    if (dirty_end <= dirty_begin)
        return {};
    const std::size_t stride_bytes = layer.instance_floats_per_sprite * sizeof(float);
    const std::size_t offset = static_cast<std::size_t>(dirty_begin) * stride_bytes;
    return {reinterpret_cast<const std::uint8_t*>(layer.instance_data.data()), offset, offset,
            static_cast<std::size_t>(dirty_end - dirty_begin) * stride_bytes};
}
#endif

#if BBLITE_HAS_SPRITES && BBLITE_HAS_SPRITE_RENDERER
void begin_sprite_renderer_update(Engine& engine, SpriteRendererHandle renderer, double delta_ms) {
    if (renderer.value >= engine.sprite_renderers.size())
        return;
    SpriteRendererRecord& record = handle_at(engine.sprite_renderers, renderer);
    if (record.disposed)
        return;
    if (!record.before_update.empty()) {
        // Copied into the record's own scratch rather than a fresh vector:
        // the copy is what makes this iterate the list it entered with, the
        // way upstream's `for (const hook of rr._beforeUpdate)` does, and
        // assigning into a retained buffer keeps that guarantee while paying
        // the allocation once instead of once per renderer per frame.
        record.before_update_running.assign(record.before_update.begin(),
                                            record.before_update.end());
        for (const auto& hook : record.before_update_running) {
            hook(delta_ms);
        }
    }
    sort_sprite_renderer_layers(engine, handle_at(engine.sprite_renderers, renderer));
}
#endif

#if BBLITE_HAS_SPRITES
BillboardDrawPlan billboard_draw_plan(const BillboardSystemRecord& system,
                                      std::uint32_t sample_count) {
    const bool axis_locked = system.orientation == BillboardOrientation::axis_locked;
    // Particle billboards draw the pin's own particle shader (`particle-shader.ts`):
    // `billboard_particle_multiply` for Multiply/MultiplyAdd pass 1, and
    // `billboard_particle` for ordinary blends and MultiplyAdd pass 2. Both carry
    // the FACING basis and `particle` UBO without `makeBillboardWgsl`'s RH U flip.
    if (system.is_particle_shader && (axis_locked || system.custom_shader)) {
        throw std::runtime_error("A node-particle billboard draws the pin's own facing "
                                 "program; it has no axis-locked or custom-shader arm.");
    }
    const bool cutout = system.depth_mode == BillboardDepthMode::cutout;
    BillboardDrawPlan plan{};
    // getOrCreateBillboardPipeline: `depthEntry.writeEnabled && sampleCount
    // > 1` gate the setting, so a transparent system or a single-sample
    // target draws without coverage (the billboard lowerer asserts it).
    plan.alpha_to_coverage =
        alpha_to_coverage_enabled(cutout && system.alpha_to_coverage, sample_count);
    // Each program is the module the pin composes for the system, deployed
    // whole under these stems (`emitSpriteBillboard`, upstream-lower.ts).
    // The custom composer takes the orientation and has no depth arm; the
    // stock cutout arm discards below the cutoff, and with alpha-to-coverage
    // the pin drops the discard and lets sample coverage carry the edge, so
    // that permutation shares the transparent program.
    const bool discards = cutout && !plan.alpha_to_coverage;
    plan.program_stem =
        system.is_particle_shader
            ? (system.blend.particle_passes >= 1 ? "billboard_particle_multiply"
                                                 : "billboard_particle")
        : system.custom_shader ? (axis_locked ? "billboard_custom_axis_locked" : "billboard_custom")
        : discards             ? (axis_locked ? "billboard_axis_locked_cutout" : "billboard_cutout")
        : axis_locked          ? "billboard_axis_locked"
                               : "billboard";
    if (system.blend.particle_passes == 2)
        plan.add_program_stem = "billboard_particle";
    plan.axis_locked = axis_locked;
    plan.cutout_writes_depth = cutout;
    plan.particle_passes = system.blend.particle_passes;
    return plan;
}

BillboardPipelineSource billboard_pipeline_source(const BillboardSystemRecord& system,
                                                  std::uint32_t sample_count,
                                                  DepthCompare target_compare) {
    return {billboard_draw_plan(system, sample_count), system.blend, system.add_pass_blend,
            system.depth_compare.value_or(target_compare)};
}

BillboardPassSource billboard_pass_source(const Engine& engine, BillboardSystemHandle handle) {
    const BillboardSystemRecord& system = handle_at(engine.billboard_systems, handle);
    const SpriteAtlasRecord& atlas = handle_at(engine.sprite_atlases, system.atlas);
    BillboardPassSource source;
    source.system = handle;
    source.particle_shader = system.is_particle_shader;
    source.particle_ubo = billboard_particle_ubo(system);
    source.capacity = system.capacity;
    source.custom_shader = system.custom_shader != 0u;
    source.custom_textures = system.custom_textures;
    source.custom_texture_names = system.custom_texture_names;
    source.atlas = system.atlas;
    source.atlas_width = atlas.width;
    source.atlas_height = atlas.height;
    source.atlas_mip_levels = atlas_mip_levels(atlas);
    source.atlas_sampler = atlas.sampler;
    return source;
}

#endif

// ---------------------------------------------------------------------------
// Vertex streams and shared geometry (pal_gpu_vertex.hpp)

#if BBLITE_GPU_DEFORMATION
DeformationUniforms build_deformation_uniforms(const MeshRecord& mesh) {
    DeformationUniforms result;
    if (mesh.gpu_deformation)
        result.options[0] = 1.0f;
    return result;
}
#endif

void pack_mesh_gpu_vertex_range(const ModelGeometry& geometry,
                                [[maybe_unused]] const MeshRecord& mesh, std::size_t begin,
                                std::size_t end, void* out) {
    static_assert(std::is_trivially_copyable_v<GpuVertex>);
    const auto& vertices =
        geometry.render_vertices_override ? *geometry.render_vertices_override : geometry.vertices;
    const std::size_t clamped_end = std::min(end, vertices.size());
    if (begin >= clamped_end)
        return;
    auto* dst = static_cast<std::uint8_t*>(out);
    const auto write_one = [&](std::size_t out_index, const ModelVertex& vertex, float weight_x) {
        const GpuVertex packed{
            {vertex.position.x, vertex.position.y, vertex.position.z},
            {vertex.normal.x, vertex.normal.y, vertex.normal.z},
            {vertex.tangent.x, vertex.tangent.y, vertex.tangent.z, vertex.tangent.w},
            {vertex.uv.x, vertex.uv.y},
            {vertex.uv2.x, vertex.uv2.y},
            {vertex.color.x, vertex.color.y, vertex.color.z, vertex.color.w},
#if BBLITE_GPU_DEFORMATION
            {
                static_cast<std::uint32_t>(vertex.joints[0]),
                static_cast<std::uint32_t>(vertex.joints[1]),
                static_cast<std::uint32_t>(vertex.joints[2]),
                static_cast<std::uint32_t>(vertex.joints[3]),
            },
            {weight_x, vertex.weights.y, vertex.weights.z, vertex.weights.w},
            {
                static_cast<std::uint32_t>(vertex.joints1[0]),
                static_cast<std::uint32_t>(vertex.joints1[1]),
                static_cast<std::uint32_t>(vertex.joints1[2]),
                static_cast<std::uint32_t>(vertex.joints1[3]),
            },
            {vertex.weights1.x, vertex.weights1.y, vertex.weights1.z, vertex.weights1.w},
#endif
        };
        static_cast<void>(weight_x);
        std::memcpy(dst + out_index * sizeof(GpuVertex), &packed, sizeof(GpuVertex));
    };
#if BBLITE_GPU_DEFORMATION
    if (mesh.gpu_deformation) {
        for (std::size_t i = begin; i < clamped_end; ++i) {
            const ModelVertex& vertex = vertices[i];
            const float weight_sum = vertex.weights.x + vertex.weights.y + vertex.weights.z +
                                     vertex.weights.w + vertex.weights1.x + vertex.weights1.y +
                                     vertex.weights1.z + vertex.weights1.w;
            // A deformed mesh with no skin weights reads the identity palette
            // entry, so the influence sum is the identity.
            write_one(i - begin, vertex, weight_sum <= 0.0f ? 1.0f : vertex.weights.x);
        }
        return;
    }
#endif
    for (std::size_t i = begin; i < clamped_end; ++i) {
        const ModelVertex& vertex = vertices[i];
#if BBLITE_GPU_DEFORMATION
        write_one(i - begin, vertex, vertex.weights.x);
#else
        write_one(i - begin, vertex, 0.0f);
#endif
    }
}

void pack_mesh_gpu_vertices(const ModelGeometry& geometry, const MeshRecord& mesh, void* out) {
    pack_mesh_gpu_vertex_range(geometry, mesh, 0u, mesh_gpu_vertex_count(geometry), out);
}

std::vector<GpuVertex> mesh_gpu_vertices(const ModelGeometry& geometry,
                                         [[maybe_unused]] const MeshRecord& mesh) {
    std::vector<GpuVertex> result(mesh_gpu_vertex_count(geometry));
    if (!result.empty())
        pack_mesh_gpu_vertices(geometry, mesh, result.data());
    return result;
}

SharedGeometryIdentity shared_geometry_identity(const std::vector<GpuVertex>& vertices,
                                                const std::vector<std::uint32_t>& indices) {
    // A streamed chunk mesh's half megabyte hashes eight bytes a step.
    const std::uint64_t hash =
        hash_bytes(indices.data(), indices.size() * sizeof(std::uint32_t),
                   hash_bytes(vertices.data(), vertices.size() * sizeof(GpuVertex)));
    return {vertices.size(), indices.size(), hash};
}

#if BBLITE_PINNED_MATERIALS || BBLITE_PICK_DISCARD
PinnedVertexInput pinned_vertex_input(std::string_view name) {
    const auto at = [](VertexInputLane lane, std::size_t offset) {
        return PinnedVertexInput{
            lane,
            static_cast<std::uint64_t>(offset),
            VertexInputStream::vertex,
            true,
        };
    };
    if (name == "position") {
        return at(VertexInputLane::float3, offsetof(GpuVertex, position));
    }
    if (name == "normal") {
        return at(VertexInputLane::float3, offsetof(GpuVertex, normal));
    }
    if (name == "tangent") {
        return at(VertexInputLane::float4, offsetof(GpuVertex, tangent));
    }
    if (name == "uv") {
        return at(VertexInputLane::float2, offsetof(GpuVertex, uv));
    }
    if (name == "uv2") {
        return at(VertexInputLane::float2, offsetof(GpuVertex, uv2));
    }
    if (name == "color") {
        return at(VertexInputLane::float4, offsetof(GpuVertex, color));
    }
#if BBLITE_GPU_INSTANCING
    // The pin's own thin-instance attributes -- the four `ti-matrix` world
    // columns and the `ti-color` RGBA lane -- resolved from the declaration
    // that states their group and their offset within it, rather than from
    // names and arithmetic written here. Every one of them is a float4.
    if (const upstream::PinnedInstanceAttribute* declared =
            upstream::pinned_instance_attribute(name)) {
        return PinnedVertexInput{
            VertexInputLane::float4,
            declared->offset,
            declared->buffer_group == vertex_stream_group(VertexInputStream::instance_color)
                ? VertexInputStream::instance_color
                : VertexInputStream::instance_matrix,
            true,
        };
    }
#endif
#if BBLITE_GPU_DEFORMATION
    if (name == "joints") {
        return at(VertexInputLane::uint4, offsetof(GpuVertex, joint_indices));
    }
    if (name == "weights") {
        return at(VertexInputLane::float4, offsetof(GpuVertex, weights));
    }
    if (name == "joints1") {
        return at(VertexInputLane::uint4, offsetof(GpuVertex, joint_indices1));
    }
    if (name == "weights1") {
        return at(VertexInputLane::float4, offsetof(GpuVertex, weights1));
    }
#endif
    return PinnedVertexInput{};
}
#endif

#if BBLITE_GPU_MORPH_STORAGE
void morph_weight_values(const ModelGeometry& geometry, const MeshRecord& mesh_record,
                         std::vector<float>& weights) {
    const std::size_t target_count = geometry.morph_positions.size();
    weights.assign(target_count, 0.0f);
    for (std::size_t target = 0; target < target_count; ++target) {
        weights[target] = target < mesh_record.morph_storage_weights.size()
                              ? mesh_record.morph_storage_weights[target]
                              : 0.0f;
    }
}

std::vector<std::uint8_t> pack_morph_weights(const ModelGeometry& geometry,
                                             const MeshRecord& mesh_record) {
    const std::size_t target_count = geometry.morph_positions.size();
    const std::size_t vertex_count = geometry.vertices.size();
    std::vector<std::uint8_t> weights_blob(16 + target_count * sizeof(float), 0);
    const std::uint32_t header[2] = {
        static_cast<std::uint32_t>(target_count),
        static_cast<std::uint32_t>(vertex_count),
    };
    std::memcpy(weights_blob.data(), header, sizeof(header));
    std::vector<float> weights;
    morph_weight_values(geometry, mesh_record, weights);
    if (target_count > 0) {
        std::memcpy(weights_blob.data() + 16, weights.data(), target_count * sizeof(float));
    }
    return weights_blob;
}
#endif

// ---------------------------------------------------------------------------
// Material slots and variants (pal_gpu_materials.hpp)

#if BBLITE_HAS_PBR_RENDERER
std::size_t variant_pipeline_key(std::size_t variant, upstream::RenderPipelineKind kind,
                                 std::initializer_list<bool> flags) {
    std::size_t key =
        (variant * upstream::render_pipeline_arm_count + static_cast<std::size_t>(kind.arm)) * 2 +
        (kind.clockwise_front_face ? 1 : 0);
    for (const bool flag : flags)
        key = key * 2 + (flag ? 1 : 0);
    return key;
}

const TextureData* material_slot_texture(const MaterialRecord& material,
                                         upstream::MaterialTextureSource source,
                                         bool standard_material) {
    using Source = upstream::MaterialTextureSource;
    switch (source) {
    case Source::base_color:
        return &material.base_color_texture;
    case Source::specular_or_metallic_roughness:
        return standard_material ? &material.specular_texture
                                 : &material.metallic_roughness_texture;
    case Source::opacity_or_normal:
        return standard_material ? &material.opacity_texture : &material.normal_texture;
    case Source::ambient_or_emissive:
        return standard_material ? &material.ambient_texture : &material.emissive_texture;
    case Source::standard_emissive:
        return standard_material ? &material.emissive_texture : nullptr;
    case Source::spec_gloss:
        return standard_material ? nullptr : &material.spec_gloss_texture;
    case Source::transmission:
        return standard_material ? nullptr : &material.transmission_texture;
    case Source::thickness:
        return standard_material ? nullptr : &material.thickness_texture;
    case Source::clearcoat:
        return standard_material ? nullptr : &material.clearcoat_texture;
    case Source::clearcoat_roughness:
        return standard_material ? nullptr : &material.clearcoat_roughness_texture;
    case Source::clearcoat_normal:
        return standard_material ? nullptr : &material.clearcoat_normal_texture;
    case Source::sheen_color:
        return standard_material ? nullptr : &material.sheen_color_texture;
    case Source::sheen_roughness:
        return standard_material ? nullptr : &material.sheen_roughness_texture;
    case Source::iridescence:
        return standard_material ? nullptr : &material.iridescence_texture;
    case Source::iridescence_thickness:
        return standard_material ? nullptr : &material.iridescence_thickness_texture;
    case Source::lightmap:
        return &material.lightmap_texture;
    case Source::bent_normal:
        return standard_material ? nullptr : &material.bent_normal_texture;
    case Source::metallic_reflectance:
        return standard_material ? nullptr : &material.metallic_reflectance_texture;
    case Source::reflectance:
        return standard_material ? nullptr : &material.reflectance_texture;
    case Source::anisotropy:
        return standard_material ? nullptr : &material.anisotropy_texture;
    case Source::translucency_color:
        return standard_material ? nullptr : &material.translucency_color_texture;
    case Source::translucency_intensity:
        return standard_material ? nullptr : &material.translucency_intensity_texture;
    case Source::occlusion_uv2:
        return !standard_material && material.occlusion_texture_uv2 ? &material.occlusion_texture
                                                                    : nullptr;
    case Source::standard_bump:
        return standard_material ? &material.bump_texture : nullptr;
    case Source::standard_reflection:
        return standard_material ? &material.reflection_texture : nullptr;
    case Source::parallax_height:
#if BBLITE_MATERIAL_PARALLAX_OCCLUSION
        return standard_material ? upstream::standard_parallax_height_texture(material)
                                 : upstream::parallax_height_texture(material);
#else
        return nullptr;
#endif
    // Scene-owned resources carry no record field. The two VAT rows
    // are the mesh's own, like the bone palette beside them.
    case Source::environment_cube:
    case Source::local_probe_cube:
    case Source::brdf_lut:
    case Source::scene_color:
    case Source::bone_palette:
    case Source::vat_palette:
    case Source::vat_instance_params:
    case Source::clustered_lights:
    case Source::clustered_cells:
    case Source::clustered_indices:
#if BBLITE_RECT_AREA_LIGHTS
    case Source::rect_area_ltc1:
    case Source::rect_area_ltc2:
#endif
#if BBLITE_RECT_AREA_EMISSION
    case Source::rect_area_emission:
#endif
        return nullptr;
    }
    return nullptr;
}

bool material_slot_srgb(const TextureData* texture, upstream::MaterialTextureFallback fallback,
                        const MaterialRecord* material, bool standard_material) {
    // Upstream keeps the format on the `Texture2D`, so a slot samples its
    // image through that texture's own encoding whichever slot holds it: a
    // `setPbrSheen` texture loaded linear stays linear while the glTF
    // loader's sheen map is sRGB. Of the fallback texels only the PBR base
    // colour's stands for a texture that may be sRGB: the flat-normal and
    // ORM texels are linear data, and white and black read the same through
    // either view.
    if (texture && texture->has_image())
        return texture->srgb;
    return fallback == upstream::MaterialTextureFallback::base_color_record && !standard_material &&
           material != nullptr && material->base_color_srgb;
}

std::array<std::uint8_t, 4> material_slot_fallback(upstream::MaterialTextureFallback rule,
                                                   const MaterialRecord* material,
                                                   bool standard_material) {
    constexpr std::array<std::uint8_t, 4> black_texel{0, 0, 0, 255};
    // A flat tangent-space normal, so a material with no map reads
    // (0, 0, 1) out of the sample and keeps its interpolated normal.
    constexpr std::array<std::uint8_t, 4> flat_normal_texel{128, 128, 255, 255};
    switch (rule) {
    case upstream::MaterialTextureFallback::white:
        return white_texel;
    case upstream::MaterialTextureFallback::black:
        return black_texel;
    case upstream::MaterialTextureFallback::flat_normal:
        return flat_normal_texel;
    case upstream::MaterialTextureFallback::white_or_flat_normal:
        return standard_material ? white_texel : flat_normal_texel;
    case upstream::MaterialTextureFallback::base_color_record:
        return !standard_material && material ? material->base_color_fallback.value_or(white_texel)
                                              : white_texel;
    case upstream::MaterialTextureFallback::orm_record:
        // The pinned ORM factor texel, so an animated metallic or
        // roughness factor multiplies the authored value rather than
        // white. Standard materials never carry one.
        return !standard_material && material ? material->orm_fallback.value_or(white_texel)
                                              : white_texel;
    case upstream::MaterialTextureFallback::white_or_emissive_factor: {
        if (standard_material)
            return white_texel;
        const bool has_emissive_factor = material && (material->emissive_factor.r != 0.0f ||
                                                      material->emissive_factor.g != 0.0f ||
                                                      material->emissive_factor.b != 0.0f);
        return has_emissive_factor ? white_texel : black_texel;
    }
    }
    return white_texel;
}

const upstream::MaterialTextureSlot* material_slot_for_binding(std::string_view name) {
    for (const upstream::MaterialTextureSlot& slot : upstream::material_texture_slots) {
        if (slot.texture_name.empty())
            continue;
        if (name == slot.texture_name || name == slot.sampler_name) {
            return &slot;
        }
    }
    return nullptr;
}

const upstream::MaterialTextureSlot*
material_slot_for_source(upstream::MaterialTextureSource source) {
    for (const upstream::MaterialTextureSlot& slot : upstream::material_texture_slots) {
        if (slot.source == source) {
            return &slot;
        }
    }
    return nullptr;
}
#endif

#if BBLITE_PINNED_MATERIALS
bool pinned_lists_have_pinned_draws(const upstream::RenderDrawLists& lists) {
    for (const upstream::RenderDrawList* list : {&lists.opaque, &lists.transparent}) {
        for (const upstream::RenderDrawCommand& draw : list->commands) {
            if (draw.item.material_kind == upstream::RenderMaterialKind::pbr ||
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
                draw.item.material_kind == upstream::RenderMaterialKind::node ||
#endif
                draw.item.material_kind == upstream::RenderMaterialKind::standard) {
                return true;
            }
        }
    }
    return false;
}
#endif

#if BBLITE_STANDARD_SHADOWS
std::span<const upstream::PinnedShadowBinding> standard_shadow_rows(std::size_t variant) {
    const upstream::StandardVariantEntry& entry = upstream::standard_variants[variant];
    return {
        upstream::standard_shadow_bindings.data() + entry.first_shadow_binding,
        entry.shadow_binding_count,
    };
}
#endif

#if BBLITE_PBR_SHADOWS
std::span<const upstream::PinnedShadowBinding> pbr_shadow_rows(std::size_t variant) {
    const upstream::PbrVariantEntry& entry = upstream::pbr_variants[variant];
    return {
        upstream::pbr_shadow_bindings.data() + entry.first_shadow_binding,
        entry.shadow_binding_count,
    };
}
#endif

#if BBLITE_NODE_SHADOWS
std::span<const upstream::PinnedShadowBinding>
node_shadow_rows(const upstream::NodeVariantEntry& entry) {
    return {
        upstream::node_shadow_bindings.data() + entry.first_shadow_binding,
        entry.shadow_binding_count,
    };
}
#endif

#if BBLITE_NODE_VARIANTS > 0 && BBLITE_NODE_GEOMETRY_VARIANTS > 0
std::size_t require_node_geometry_variant(std::size_t variant, std::size_t geometry_task) {
    const std::size_t geometry_variant =
        upstream::node_geometry_variant_for(variant, geometry_task);
    if (geometry_variant != no_node_geometry_variant) {
        return geometry_variant;
    }
    throw std::runtime_error("node graph " + std::to_string(variant) + " draws in geometry task " +
                             std::to_string(geometry_task) + " with no composed geometry view.");
}
#endif

#if BBLITE_NODE_VARIANTS > 0
std::size_t node_graph_count() {
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    return upstream::node_graph_count;
#else
    return upstream::node_variants.size();
#endif
}

std::size_t node_draw_slot(std::size_t variant, NodeCasterKind caster,
                           [[maybe_unused]] std::size_t geometry_variant) {
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    if (geometry_variant != no_node_geometry_variant) {
        return node_geometry_slot(geometry_variant);
    }
#endif
    return node_variant_slot(variant, caster);
}

upstream::NodeVariantStems node_variant_stems(std::size_t slot) {
    const upstream::NodeVariantEntry& entry = node_slot_view(slot);
#if BBLITE_NODE_SHADOWS
    const NodeCasterKind caster = node_slot_caster(slot);
    if (caster == NodeCasterKind::pcf) {
        if (!entry.pcf_caster.present)
            throw std::runtime_error("A node material PCF caster has no composed shader view.");
        return {entry.pcf_caster.vertex_stem, entry.pcf_caster.fragment_stem};
    }
    if (caster == NodeCasterKind::esm) {
        if (!entry.esm_caster.present)
            throw std::runtime_error("A node material ESM caster has no composed shader view.");
        return {entry.esm_caster.vertex_stem, entry.esm_caster.fragment_stem};
    }
#endif
    return {entry.vertex_stem, entry.fragment_stem};
}
#endif

#if BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_VARIANTS > 0
namespace {
/**
 * `_meshFeatureExtra`: the installed encoders' bits the binding resolved.
 * Mesh opacity's rides the word; the mirrored opt-in's rides the winding.
 */
std::size_t mesh_feature_extra([[maybe_unused]] const upstream::RenderItem& item) {
#if BBLITE_MESH_OPACITY
    return item.mesh_feature_extra;
#else
    return 0;
#endif
}
} // namespace
#endif

#if BBLITE_PBR_VARIANTS > 0
namespace {
struct PinnedPbrMaterialRow {
    std::uint32_t index = 0;
    /** Why the material has no row, when it has none. */
    std::string refusal;
};

// Imported materials retain generation-known loader slots. Source-created
// materials carry their creation profile, including when loops allocate a
// runtime number of handles. A `{ ...material }` copy composes as its original,
// and a caster view references its source: it draws the row its source's state
// selects, in its own view.
PinnedPbrMaterialRow pinned_pbr_material_row(const Engine& engine, MaterialHandle material) {
    PinnedPbrMaterialRow row;
    if (material.value >= engine.materials.size()) {
        row.refusal = "the draw material handle is invalid";
        return row;
    }
    const MaterialRecord& drawn = handle_at(engine.materials, material);
    if (drawn.composed_pbr_row != invalid_handle) {
        row.index = drawn.composed_pbr_row;
        return row;
    }
    if (drawn.source_material.value != invalid_handle) {
        if (drawn.source_material.value >= engine.materials.size()) {
            row.refusal = "the source material handle is invalid";
            return row;
        }
        row = pinned_pbr_material_row(engine, drawn.source_material);
        if (row.refusal.empty())
            drawn.composed_pbr_row = row.index;
        return row;
    }
    if (drawn.runtime_gltf_material) {
        const bool lit = !drawn.unlit;
        const bool has_normal = lit && drawn.normal_texture.has_image();
        const bool has_occlusion = lit && drawn.has_occlusion_texture;
        const bool has_emissive = lit && drawn.emissive_texture.has_image();
        const bool blends = upstream::pbr_material_blends(drawn);
        const auto matched = std::find_if(
            upstream::pbr_runtime_gltf_profiles.begin(), upstream::pbr_runtime_gltf_profiles.end(),
            [&](const upstream::RuntimeGltfPbrProfile& profile) {
                return profile.normal_texture == has_normal &&
                       profile.occlusion_texture == has_occlusion &&
                       profile.emissive_texture == has_emissive && profile.alpha_blend == blends &&
                       profile.alpha_cutoff == drawn.has_alpha_cutoff &&
                       profile.unlit == drawn.unlit;
            });
        if (matched == upstream::pbr_runtime_gltf_profiles.end()) {
            row.refusal =
                "runtime-loaded glTF PBR material requires a feature combination generation did "
                "not compose";
            return row;
        }
        row.index = matched->row;
        drawn.composed_pbr_row = row.index;
        return row;
    }
    row.index = drawn.composition_source.value == invalid_handle ? material.value
                                                                 : drawn.composition_source.value;
    const auto profile = engine.materials[row.index].pbr_composition_profile;
    if (profile != invalid_handle) {
        if (profile >= upstream::pbr_scene_material_indices.size()) {
            row.refusal = "the source material composition profile is invalid";
            return row;
        }
        row.index = upstream::pbr_scene_material_indices[profile];
    }
    // A row whose materials the program can change before drawing names the row composed for
    // each state it can reach, its own included; the drawn record's state picks one.
    const auto& states = upstream::pbr_material_state_rows;
    const auto of_row = [&](const upstream::PbrMaterialStateRow& state) {
        return state.source_row == row.index;
    };
    if (std::any_of(states.begin(), states.end(), of_row)) {
        const bool blends = upstream::pbr_material_blends(drawn);
        const bool bent_normal = drawn.bent_normal_texture.has_image();
        // `pbrParallaxOcclusionExt.detect`: active props, a nonzero height.
#if BBLITE_MATERIAL_PARALLAX_OCCLUSION
        const bool parallax = upstream::parallax_height_texture(drawn) != nullptr;
#else
        const bool parallax = false;
#endif
        const auto composed = std::find_if(states.begin(), states.end(), [&](const auto& state) {
            // A row keys bent-normal presence only under enableBentNormals,
            // parallax occlusion only where a setter is reached.
            return of_row(state) && state.blend == blends &&
                   state.plugin_signature == drawn.plugin_signature_index &&
                   state.base_color_factor_written == drawn.base_color_factor_written &&
                   state.bent_normal_texture.value_or(bent_normal) == bent_normal &&
                   state.parallax_occlusion.value_or(parallax) == parallax;
        });
        if (composed == states.end()) {
            row.refusal = "material " + std::to_string(row.index) +
                          " is drawn in a blend, plugin, base-colour, bent-normal or parallax "
                          "state generation did not compose";
            return row;
        }
        row.index = composed->row;
    }
    if (row.index >= upstream::pbr_variant_material_count) {
        row.refusal = "material " + std::to_string(row.index) + " is past the " +
                      std::to_string(upstream::pbr_variant_material_count) +
                      " the composed table names";
        return row;
    }
    drawn.composed_pbr_row = row.index;
    return row;
}

#if BBLITE_SHADOW_RECEIVERS
/** The filter of each of the scene's shadow generators, packed as the composed variants key it. */
static std::uint32_t pinned_scene_shadow_filter(const Scene& scene, const Engine& engine) {
    std::uint32_t filter = 0u;
    if (!upstream::pbr_shadow_filter_keyed)
        return filter;
    for_each_shadow_generator(
        scene, engine, [&](ShadowGeneratorHandle handle, LightHandle, std::size_t slot) {
            if (slot >= upstream::shadow_filter_slots)
                throw std::runtime_error("Shadow light slot " + std::to_string(slot) +
                                         " exceeds the " +
                                         std::to_string(upstream::shadow_filter_slots) +
                                         "-slot filter signature width.");
            const auto& generator = handle_at(engine.shadow_generators, handle);
            std::uint32_t code = 0u;
            switch (generator.filter) {
            case ShadowFilter::esm_directional:
                code = upstream::shadow_filter_code_esm;
                break;
            case ShadowFilter::pcf_directional:
            case ShadowFilter::pcf_spot:
                code = generator.receiver_plane_bias
                           ? upstream::shadow_filter_code_pcf_receiver_plane
                           : upstream::shadow_filter_code_pcf;
                break;
            case ShadowFilter::csm_directional:
                code = upstream::shadow_filter_code_csm;
                break;
            }
            filter |= code << (slot * upstream::shadow_filter_slot_bits);
        });
    return filter;
}
#endif

#if BBLITE_TONE_MAPPING_CURVES
/** The curve lane of the keys of a scene's draws. */
static std::uint32_t scene_tone_curve(const Scene& scene) {
    const PbrComposition& composition = scene.state->pbr_composition;
    return composition.tone_mapping ? upstream::pbr_tone_curve(composition.tone_curve) : 0u;
}
#endif

PinnedSceneVariantContext build_pinned_scene_variant_context(const Scene& scene,
                                                             const Engine& engine) {
    PinnedSceneVariantContext ctx;
    ctx.scene_has_shadows = upstream::pinned_scene_has_shadows(engine, scene);
    ctx.tone_mapping = scene.state->pbr_composition.tone_mapping;
#if BBLITE_TONE_MAPPING_CURVES
    ctx.tone_curve = scene_tone_curve(scene);
#endif
    ctx.has_environment = scene.state->pbr_composition.has_environment;
#if BBLITE_SHADOW_RECEIVERS
    ctx.shadow_filter = pinned_scene_shadow_filter(scene, engine);
#endif
#if BBLITE_RECT_AREA_LIGHTS
    ctx.area_lighting = upstream::scene_rect_area_lighting(scene);
#endif
    return ctx;
}

PinnedVariantKey pinned_variant_key_impl(const Scene& scene, const Engine& engine,
                                         const upstream::RenderDrawCommand& draw,
                                         const PinnedSceneVariantContext* cached_ctx) {
    PinnedVariantKey key;
    if (draw.item.material_kind != upstream::RenderMaterialKind::pbr) {
        key.refusal = "the draw names no PBR material";
        return key;
    }
    const PinnedPbrMaterialRow row = pinned_pbr_material_row(engine, draw.item.material);
    if (!row.refusal.empty()) {
        key.refusal = row.refusal;
        return key;
    }
    const MaterialRecord& draw_material = handle_at(engine.materials, draw.item.material);
    require_composed_plugins(draw_material);
    key.material_view = draw_material.esm_shadow ? 2u : draw_material.no_color ? 1u : 0u;
    key.material_index = row.index;
    // The mesh half of the key comes per original renderable. Renderer
    // startup assigns its stable generated-table row and gives every clone
    // the same row, even when clone handles precede later imported meshes.
    const std::uint32_t feature_mesh = composition_feature_mesh(engine, draw.item.mesh);
    key.mesh_features = feature_mesh < upstream::pbr_renderable_mesh_features.size()
                            ? upstream::pbr_renderable_mesh_features[feature_mesh]
                            // Scene code can keep creating meshes after registration, all
                            // from the fixed-set builders; a scene whose builders disagree
                            // publishes npos here and such a draw refuses.
                            : upstream::pbr_runtime_mesh_features;
    if (key.mesh_features == npos) {
        const bool runtime_attrs =
            draw.item.mesh.value < engine.meshes.size() &&
            handle_at(engine.meshes, draw.item.mesh).runtime_attribute_features;
        if (!runtime_attrs) {
            key.refusal = "the scene's runtime meshes carry no single attribute set";
            return key;
        }
        key.mesh_features = 0;
    }
    // Scene-code pools attach after generation recorded the mesh's static
    // attribute word. Match the pin's _computeMeshFeatures result at draw
    // time; EXT_mesh_gpu_instancing already carries the bit in the table, so
    // this idempotent OR covers both origins with one rule.
    if (draw.item.mesh.value < engine.meshes.size()) {
        const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
        if (record.runtime_attribute_features && record.geometry < engine.geometries.size()) {
            const auto& geometry = engine.geometries[record.geometry];
            if (geometry.owned_packed_geometry) {
                const auto attributes = upstream::pinned_mesh_features(
                    geometry.has_tangents, geometry.has_vertex_colors, geometry.cpu_uv2s, false,
                    false);
                key.mesh_features =
                    (key.mesh_features &
                     ~static_cast<std::size_t>(
                         upstream::pinned_mesh_features(true, true, true, false, false) |
                         upstream::pinned_msh_has_morph_targets)) |
                    static_cast<std::size_t>(attributes) |
                    (!geometry.morph_positions.empty()
                         ? static_cast<std::size_t>(upstream::pinned_msh_has_morph_targets)
                         : 0u);
            }
        }
        // `_computeMeshFeatures` writes MSH_VAT INSTEAD of
        // MSH_HAS_SKELETON for a baked mesh -- attachVat dropped the live
        // skeleton -- so this is a swap on the static row rather than an
        // OR beside it. Generation composed the swapped row.
        if (record.has_vat) {
            key.mesh_features &= ~static_cast<std::size_t>(upstream::pinned_msh_has_skeleton);
            key.mesh_features |= static_cast<std::size_t>(upstream::pinned_msh_vat);
        }
        // A pool attaches after generation recorded the static row. The
        // binding predicates decide the thin bits, so the selected stage and
        // the stream each backend binds cannot disagree about `instanceColor`.
        key.mesh_features |=
            upstream::pinned_mesh_features(false, false, false, pinned_record_instanced(record),
                                           pinned_record_instance_colored(record));
        key.mesh_features |= mesh_feature_extra(draw.item);
        const std::size_t receive_shadows =
            static_cast<std::size_t>(upstream::pinned_msh_receive_shadows);
        const bool scene_has_shadows = cached_ctx
                                           ? cached_ctx->scene_has_shadows
                                           : upstream::pinned_scene_has_shadows(engine, scene);
        if (upstream::pinned_material_receives_shadows(
                key.material_view != 0u, record.receives_shadows, scene_has_shadows)) {
            key.mesh_features |= receive_shadows;
        } else {
            key.mesh_features &= ~receive_shadows;
        }
    }
    // The light mode: how many of the scene's lights affect this mesh
    // decides which arm the pin composed.
    const auto lights = upstream::mesh_light_selection(engine, scene, draw.item.mesh);
    key.single_light_type = lights.single_type;
    // The receive bit rides the mesh row rather than the material, which is
    // why it is read back from the mesh half of the key; the arm it selects
    // comes from the generated lookup generation composed against, so the
    // two cannot disagree about which variants exist.
    key.light_mode = upstream::pinned_pbr_light_mode(
        lights.count,
        (key.mesh_features & static_cast<std::size_t>(upstream::pinned_msh_receive_shadows)) != 0);
    if (key.light_mode != 1)
        key.single_light_type = "";
    key.tone_mapping =
        cached_ctx ? cached_ctx->tone_mapping : scene.state->pbr_composition.tone_mapping;
#if BBLITE_TONE_MAPPING_CURVES
    key.tone_curve = cached_ctx ? cached_ctx->tone_curve : scene_tone_curve(scene);
#endif
    key.has_environment =
        cached_ctx ? cached_ctx->has_environment : scene.state->pbr_composition.has_environment;
#if BBLITE_SHADOW_RECEIVERS
    if ((key.mesh_features & static_cast<std::size_t>(upstream::pinned_msh_receive_shadows)) != 0) {
        key.shadow_filter =
            cached_ctx ? cached_ctx->shadow_filter : pinned_scene_shadow_filter(scene, engine);
    }
#endif
#if BBLITE_RECT_AREA_LIGHTS
    key.area_lighting =
        cached_ctx ? cached_ctx->area_lighting : upstream::scene_rect_area_lighting(scene);
#endif
#if BBLITE_LATE_FOG
    key.fog = scene.state->pbr_composition.fog;
#endif
    key.resolved = true;
    return key;
}

std::size_t pinned_variant_from_key(const Scene& scene, const Engine& engine,
                                    const upstream::RenderDrawCommand& draw,
                                    std::size_t geometry_task, const PinnedVariantKey& key,
                                    PinnedVariantKey* key_out) {
    if (key_out)
        *key_out = key;
    if (!key.resolved)
        return npos;
    // An animated node moves through its world, which every variant's mesh
    // block carries; an instanced mesh resolves the pin's own thin-instance
    // arm -- its renderable features carry MSH_HAS_THIN_INSTANCES -- and the
    // draw binds the per-instance matrix buffer as the arm's second stream.
    const bool has_bones = draw.item.mesh.value < engine.meshes.size() &&
                           !handle_at(engine.meshes, draw.item.mesh).bone_matrices.empty();
    // Every light mode. All three read the same lights block, whose writers index
    // the pin's own light world matrix; the block itself was diffed against the
    // browser's (`artifacts/capture/scene7/buffers.json`, 1040 bytes beside the
    // 368-byte scene block).
    // A transmission scene resolves the same table: its materials compose
    // with `_linearImageProcessing` (the pin's markPbrMaterialsLinear), so
    // every fragment guards its processing tail on `vImageInfos.w >= 0` and
    // the linear main pass runs with the lane at -1; the refraction arms
    // bind the existing 1024x1024 scene-colour grab through the variant's
    // own `refractionTexture` slot. The earlier 17.8-MAD refusal here was
    // the guard missing from the composed fragments, not pass structure.
    const std::size_t variant = upstream::pbr_variant_for(
        key.material_index, key.material_view, static_cast<std::uint32_t>(key.mesh_features),
        key.light_mode, key.single_light_type, key.tone_mapping,
#if BBLITE_TONE_MAPPING_CURVES
        key.tone_curve,
#endif
        key.has_environment,
#if BBLITE_RECT_AREA_LIGHTS
        key.area_lighting,
#endif
#if BBLITE_LATE_FOG
        key.fog,
#endif
        geometry_task, geometry_task == npos ? key.shadow_filter : 0u);
    if (variant == npos) {
        return npos;
    }
#if BBLITE_RECT_AREA_LIGHTS
    // `rectAreaPbrFeatures`: a packed area light reaching the renderable adds
    // RECT_AREA_PBR_SELECTED, under which the pin refuses the layered BRDF
    // generation recorded for this variant.
    if (const std::string_view refusal = upstream::pbr_variant_area_selected_refusal(variant);
        !refusal.empty()) {
        for_each_packed_light(
            scene, engine, upstream::pinned_max_lights, [&](const LightRecord& light, std::size_t) {
                if (light.kind == LightKind::rect_area &&
                    upstream::light_affects_mesh(light, handle_at(engine.meshes, draw.item.mesh)))
                    throw std::runtime_error(std::string(refusal));
            });
    }
#else
    (void)scene;
#endif
    // A skeleton variant needs the palette to exist or the deformation is
    // lost.
    const bool skeleton_variant = pinned_variant_skeleton(variant);
    if (skeleton_variant && !has_bones) {
        return npos;
    }
    return variant;
}
} // namespace

PinnedVariantKey pinned_variant_key(const Scene& scene, const Engine& engine,
                                    const upstream::RenderDrawCommand& draw) {
    return pinned_variant_key_impl(scene, engine, draw, nullptr);
}

std::string pinned_variant_request(const PinnedVariantKey& key, std::size_t geometry_task) {
    if (!key.resolved)
        return "no key: " + key.refusal;
    return "material " + std::to_string(key.material_index) + ", view " +
           std::to_string(key.material_view) + ", mesh features " +
           std::to_string(key.mesh_features) + ", light mode " + std::to_string(key.light_mode) +
           ", single light '" + std::string(key.single_light_type) + "'" + ", tone mapping " +
           (key.tone_mapping ? "on" : "off") +
#if BBLITE_TONE_MAPPING_CURVES
           ", curve " + std::to_string(key.tone_curve) +
#endif
           ", environment " + (key.has_environment ? "on" : "off") +
#if BBLITE_RECT_AREA_LIGHTS
           ", area lighting " + std::to_string(key.area_lighting) +
#endif
#if BBLITE_LATE_FOG
           ", fog " + (key.fog ? "on" : "off") +
#endif
           (key.shadow_filter != 0u ? ", shadow filter " + std::to_string(key.shadow_filter)
                                    : std::string()) +
           ", geometry task " +
           (geometry_task == npos ? std::string("none") : std::to_string(geometry_task));
}

std::size_t
pinned_variant_for_draw(const Scene& scene, const Engine& engine,
                        const upstream::RenderDrawCommand& draw,
                        // The geometry-output task the draw belongs to, npos for the colour
                        // passes: the selector table keys on it, so a geometry draw resolves
                        // its own MRT arm and never a colour variant.
                        std::size_t geometry_task,
                        // Filled with the key the lookup used, so a miss reports that key
                        // rather than a second derivation of it.
                        PinnedVariantKey* key_out) {
    if (upstream::pbr_variants.empty()) {
        return npos;
    }
    const PinnedVariantKey key = pinned_variant_key_impl(scene, engine, draw, nullptr);
    return pinned_variant_from_key(scene, engine, draw, geometry_task, key, key_out);
}

std::optional<std::size_t> composed_pbr_variant(const Scene& scene, MeshHandle mesh) {
    const Engine& engine = *scene.engine;
    const MeshRecord& record = handle_at(engine.meshes, mesh);
    upstream::RenderDrawCommand draw;
    draw.item.mesh = mesh;
    draw.item.geometry = record.geometry;
#if BBLITE_MESH_OPACITY
    draw.item.mesh_feature_extra = upstream::pinned_mesh_feature_extra(record);
#endif
    draw.item = upstream::bind_render_item(draw.item, engine, record.material);
    const std::size_t variant = pinned_variant_for_draw(scene, engine, draw);
    return variant == npos ? std::nullopt : std::optional{variant};
}

std::size_t pinned_variant_for_draw_cached(PinnedVariantCache& cache, const Scene& scene,
                                           const Engine& engine,
                                           const upstream::RenderDrawCommand& draw,
                                           std::size_t geometry_task, PinnedVariantKey* key_out) {
    if (upstream::pbr_variants.empty() ||
        draw.item.material_kind != upstream::RenderMaterialKind::pbr) {
        return pinned_variant_for_draw(scene, engine, draw, geometry_task, key_out);
    }
    const PinnedVariantCache::Key cache_key{&scene, geometry_task, draw.item.mesh.value,
                                            draw.item.material.value,
                                            mesh_feature_extra(draw.item)};
    if (const auto found = cache.entries.find(cache_key); found != cache.entries.end())
        return found->second;
    auto [ctx_it, inserted] = cache.scenes.try_emplace(&scene);
    if (inserted)
        ctx_it->second = build_pinned_scene_variant_context(scene, engine);
    const PinnedVariantKey key = pinned_variant_key_impl(scene, engine, draw, &ctx_it->second);
    const std::size_t variant =
        pinned_variant_from_key(scene, engine, draw, geometry_task, key, key_out);
    if (variant != npos)
        cache.entries.emplace(cache_key, variant);
    return variant;
}
#endif

#if BBLITE_HAS_PBR_RENDERER
std::string shader_sampler_shortfall(const upstream::ShaderVariantInfo& info, std::size_t carried) {
    return "shader variant '" + std::string(info.name) + "' declares " +
           std::to_string(info.samplers.size()) + " sampler(s); the material carries " +
           std::to_string(carried) + " texture(s).";
}
#endif

#if BBLITE_MESH_OPACITY
upstream::MeshOpacityUniforms mesh_opacity_block(const Engine& engine,
                                                 const upstream::RenderItem& item) {
    const double policy =
        item.material_kind == upstream::RenderMaterialKind::pbr
            ? upstream::pbr_mesh_opacity_policy(pinned_pbr_material_features(engine, item.material))
            : 0.0;
    return upstream::mesh_opacity_uniforms(handle_at(engine.meshes, item.mesh), policy);
}
#endif

#if BBLITE_STANDARD_VARIANTS > 0
StandardVariantKey standard_variant_key(const Scene& scene, const Engine& engine,
                                        const upstream::RenderDrawCommand& draw) {
    StandardVariantKey key;
    if (draw.item.material_kind != upstream::RenderMaterialKind::standard ||
        draw.item.material.value >= engine.materials.size()) {
        return key;
    }
    const MaterialRecord& material = handle_at(engine.materials, draw.item.material);
    require_composed_plugins(material);
    key.features = upstream::standard_material_features(material);
#if BBLITE_RECT_AREA_LIGHTS
    // `renderFeatures.features | sceneShader._materialFeatures`: the bits of
    // the scene's own area lighting, none for a scene that never enabled it.
    key.features |= upstream::standard_scene_material_features(scene);
#endif
    key.plugin_index = material.plugin_signature_index;
    if (material.no_color) {
        key.features |= upstream::standard_no_color_output_flag;
    }
#if BBLITE_SHADOWS_ESM
    if (material.esm_shadow) {
        // `createStandardEsmShadowMaterialView` clears the blend bit before
        // setting its own, so the key says both.
        key.features = (key.features & ~upstream::standard_alpha_blend_flag) |
                       upstream::standard_esm_shadow_output_flag;
    }
#endif
    const std::uint32_t feature_mesh = composition_feature_mesh(engine, draw.item.mesh);
    key.mesh_features = feature_mesh < upstream::standard_renderable_mesh_features.size()
                            ? upstream::standard_renderable_mesh_features[feature_mesh]
                            : upstream::standard_runtime_mesh_features;
    if (key.mesh_features == npos) {
        return key;
    }
    if (draw.item.mesh.value < engine.meshes.size()) {
        const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
        // The colour bit arrives with the pool rather than with the
        // material: a coloured pool composes the Standard family's own
        // final-colour slot, an uncoloured one the plain fragment.
        key.mesh_features |=
            upstream::pinned_mesh_features(false, false, false, pinned_record_instanced(record),
                                           pinned_record_instance_colored(record));
        key.mesh_features |= mesh_feature_extra(draw.item);
        const std::size_t receive_shadows =
            static_cast<std::size_t>(upstream::pinned_msh_receive_shadows);
        if (upstream::pinned_material_receives_shadows(
                material.no_color
#if BBLITE_SHADOWS_ESM
                    || material.esm_shadow
#endif
                ,
                record.receives_shadows, upstream::pinned_scene_has_shadows(engine, scene))) {
            key.mesh_features |= receive_shadows;
        } else {
            key.mesh_features &= ~receive_shadows;
        }
    }
    // `rebuildSingle` computes `receiveShadows` as `!shadowOutput && ...`,
    // so a depth-only view of a mesh that also receives is composed without
    // the shadow fragment and its key carries no receive bit.
    if (material.no_color
#if BBLITE_SHADOWS_ESM
        || material.esm_shadow
#endif
    ) {
        key.mesh_features &= ~static_cast<std::size_t>(upstream::pinned_msh_receive_shadows);
    }
    if (draw.item.geometry < engine.geometries.size() &&
        !engine.geometries[draw.item.geometry].morph_positions.empty()) {
        key.mesh_features |= upstream::std_msh_has_morph_targets;
    }
#if BBLITE_STANDARD_SKELETON
    key.features |=
        upstream::standard_skeleton_features(static_cast<std::uint32_t>(key.mesh_features));
#endif
#if BBLITE_STANDARD_VERTEX_ALPHA
    if (draw.item.mesh.value < engine.meshes.size()) {
        const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
        key.features |= upstream::standard_color_alpha_features(
            material.no_color || material.esm_shadow, record.has_vertex_alpha,
            upstream::standard_vertex_colors_enabled &&
                draw.item.geometry < engine.geometries.size() &&
                engine.geometries[draw.item.geometry].has_vertex_colors,
            has_instance_colors(record));
    }
#endif
#if BBLITE_MESH_OPACITY
    // `meshOpacityStandardExt._meshFeatures` over the drawn material's word,
    // a caster view's pass bit included.
    key.features |= upstream::standard_mesh_opacity_features(
        static_cast<std::uint32_t>(key.mesh_features), key.features);
#endif
    key.soft_transparent_shadow =
        (material.no_color || material.esm_shadow) && material.soft_transparent_shadow;
#if BBLITE_LATE_FOG
    key.fog = scene.state->standard_fog;
#endif
    key.resolved = true;
    return key;
}

std::string standard_variant_request(const Scene& scene, const Engine& engine,
                                     const upstream::RenderDrawCommand& draw) {
    const StandardVariantKey key = standard_variant_key(scene, engine, draw);
    if (!key.resolved) {
        if (draw.item.material.value >= engine.materials.size()) {
            return "no key: material handle " + std::to_string(draw.item.material.value) +
                   " exceeds " + std::to_string(engine.materials.size()) + " runtime materials";
        }
        return "no key: runtime material flags standard=" +
               std::to_string(handle_at(engine.materials, draw.item.material).standard_material) +
               ", shader=" +
               std::to_string(handle_at(engine.materials, draw.item.material).shader_material) +
               ", draw kind=" + std::to_string(static_cast<std::uint32_t>(draw.item.material_kind));
    }
    return "features " + std::to_string(key.features) + ", mesh features " +
           std::to_string(key.mesh_features);
}

std::size_t
standard_variant_for_draw(const Scene& scene, const Engine& engine,
                          const upstream::RenderDrawCommand& draw, std::size_t geometry_task,
                          // Filled with the derived key when the caller passes one, so the draw
                          // can consume `key.features` instead of re-deriving it.
                          StandardVariantKey* key_out) {
    const StandardVariantKey key = standard_variant_key(scene, engine, draw);
    if (key_out)
        *key_out = key;
    if (!key.resolved) {
        return npos;
    }
    return upstream::standard_variant_for(
        key.features, static_cast<std::uint32_t>(key.mesh_features), geometry_task,
        key.plugin_index, key.soft_transparent_shadow
#if BBLITE_LATE_FOG
        ,
        key.fog
#endif
    );
}

upstream::StandardMaterialUniforms standard_material_block(const MaterialRecord* material,
                                                           std::uint32_t features) {
    const upstream::StandardMaterialProps props =
        material ? upstream::standard_material_props(*material) : upstream::StandardMaterialProps{};
    upstream::StandardMaterialUniforms block{};
    upstream::write_standard_material(props, upstream::standard_texture_level(features), block);
    return block;
}

upstream::StandardUvTransformUniforms standard_uv_block(const MaterialRecord* material,
                                                        std::uint32_t features) {
    const upstream::StandardMaterialProps props =
        material ? upstream::standard_material_props(*material) : upstream::StandardMaterialProps{};
    upstream::StandardUvTransformUniforms block{};
    upstream::write_standard_uv_transform(
        props, material != nullptr && upstream::standard_uv_inverted(features, *material), block);
    return block;
}
#endif

#if BBLITE_MATERIAL_STANDARD_PARALLAX
std::array<float, 16> standard_parallax_block(const MaterialRecord& material,
                                              std::uint32_t features) {
    const auto block = upstream::standard_parallax_params(
        material, upstream::standard_material_props(material), features);
    if (!block)
        throw std::runtime_error("A Standard caster variant binds no parallax block.");
    return *block;
}
#endif

#if BBLITE_STANDARD_VARIANTS > 0 && BBLITE_HAS_STANDARD_UV_TRANSFORM
upstream::StandardUvTxUniforms standard_uv_transform_block(const MaterialRecord* material) {
    upstream::StandardUvTxUniforms block{};
    if (!material)
        return block;
    upstream::write_std_uv_transform_data(*material, upstream::standard_material_props(*material),
                                          block);
    return block;
}
#endif

// ---------------------------------------------------------------------------
// Shadows (pal_gpu_shadows.hpp)

DepthCompare pass_depth_compare(bool shadow_pass) {
#if BBLITE_SHADOW_RECEIVERS
    if (shadow_pass)
        return upstream::shadow_map_depth_compare;
#else
    (void)shadow_pass;
#endif
    return upstream::pinned_depth_compare;
}

float pass_depth_clear(bool shadow_pass) {
#if BBLITE_SHADOW_RECEIVERS
    if (shadow_pass)
        return upstream::shadow_map_depth_clear;
#else
    (void)shadow_pass;
#endif
    return upstream::pinned_depth_clear;
}

std::uint32_t pass_depth_samples(bool shadow_pass, std::uint32_t scene_samples) {
#if BBLITE_SHADOW_RECEIVERS
    if (shadow_pass)
        return upstream::shadow_map_samples;
#else
    (void)shadow_pass;
#endif
    return scene_samples;
}

#if BBLITE_SHADOW_RECEIVERS
void fitted_shadow_casters(const Engine& engine, const ShadowGeneratorRecord& generator,
                           std::vector<upstream::ShadowCaster>& casters) {
    casters.clear();
    casters.reserve(generator.caster_meshes.size());
    for (const MeshHandle handle : generator.caster_meshes) {
        // The caster array keeps a removed mesh, as the pin's does, and
        // names it (`caster_names`), so the fit reads its last pose and
        // the bounds retirement left on its record.
        const MeshRecord& record = handle_at(engine.meshes, handle);
        upstream::ShadowCaster caster;
        const auto lanes = [](const Vec3& value) {
            return std::array<float, 3>{value.x, value.y, value.z};
        };
        const MeshLocalBounds bounds = mesh_local_bounds(engine, record);
        auto local_min =
            bounds.minimum ? lanes(*bounds.minimum) : upstream::shadow_caster_bounds_fallback_min;
        auto local_max =
            bounds.maximum ? lanes(*bounds.maximum) : upstream::shadow_caster_bounds_fallback_max;
        // A deformation stage's box replaces the mesh's own bounds, those
        // scene code assigned included (`updateShadowMesh`).
        if (record.geometry < engine.geometries.size()) {
            [[maybe_unused]] const ModelGeometry& geometry = engine.geometries[record.geometry];
            // Whether the morph stage writes the carrier's box: the skeleton
            // stage composes over it.
            [[maybe_unused]] const bool morph_bounded =
                generator.morph_shadow_bounds && !geometry.morph_positions.empty();
#if BBLITE_SHADOW_MORPH_BOUNDS
            // enableMorphTargetShadows' provider, read LIVE: the weights
            // are what the scene animates, and the fit has to follow them
            // or it bounds a scrambled mesh by its unmorphed box.
            if (morph_bounded) {
                // It starts from the box of the mesh's positions.
                local_min = lanes(geometry.bounds_min);
                local_max = lanes(geometry.bounds_max);
                upstream::ensure_morph_target_ranges(geometry);
                upstream::expand_morph_caster_bounds(
                    geometry.morph_bounds, record.morph_storage_weights.data(),
                    record.morph_storage_weights.size(), local_min, local_max);
            }
#endif
#if BBLITE_SHADOW_SKELETON_BOUNDS
            // enableSkeletonShadows' provider: the bones' live boxes, since a
            // skinned caster moves through its palette, not its world matrix.
            if (generator.skeleton_shadow_bounds)
                upstream::expand_skeleton_caster_bounds(geometry, record, morph_bounded, local_min,
                                                        local_max);
#endif
        }
        caster.bounds_min = {local_min[0], local_min[1], local_min[2]};
        caster.bounds_max = {local_max[0], local_max[1], local_max[2]};
        caster.world = upstream::mesh_world_matrix_f64(engine, record);
        if (record.thin_instances || generator.filter == ShadowFilter::csm_directional) {
            // Copies of a MeshRecord are distinct WeakMap keys in the pin.
            if (!record.shadow_bounds_cache || record.shadow_bounds_cache->owner != handle) {
                record.shadow_bounds_cache = std::make_shared<upstream::ShadowBoundsCache>();
                record.shadow_bounds_cache->owner = handle;
            }
            if (!upstream::fit_shadow_caster_world_bounds(
                    caster, record.thin_instances.get(),
                    static_cast<double>(record.transform_version), *record.shadow_bounds_cache))
                continue;
        }
        casters.push_back(caster);
    }
}

ShadowCasterMatrices shadow_caster_matrices(const Engine& engine, const FrameTaskRecord& task) {
    const ShadowGeneratorRecord& generator =
        handle_at(engine.shadow_generators, task.render.shadow_generator);
#if BBLITE_SHADOWS_CSM
    if (generator.filter == ShadowFilter::csm_directional) {
        // A cascade the fit has not filled yet cannot be drawn: the pinned
        // render gate refits before any caster pass runs, and a pass whose
        // layer the fit does not carry would otherwise render through a
        // pair a cascaded generator never writes.
        if (task.render.depth_layer >= generator.csm_cascades.size()) {
            throw std::runtime_error("A cascaded shadow pass names cascade " +
                                     std::to_string(task.render.depth_layer) +
                                     ", which its generator has not fitted.");
        }
        const ShadowCascade& cascade = generator.csm_cascades[task.render.depth_layer];
        return {cascade.caster_view_projection, cascade.view};
    }
#endif
    return {generator.caster_view_projection, generator.caster_view};
}

ShadowTaskPass shadow_task_pass(const Engine& engine, const ShadowRefreshState& refresh,
                                const FrameTaskRecord& task) {
    ShadowTaskPass pass;
#if BBLITE_CSM_STATIC_CACHE
    const ShadowGeneratorRecord& generator =
        handle_at(engine.shadow_generators, task.render.shadow_generator);
    // `renderCsmShadowMapCached`: the copied cache layers reach the map before
    // any dynamic pass draws over it, which then loads them.
    pass.copy_layers = csm_cache_copies(engine, task);
    if (pass.copy_layers)
        pass.copy_source = generator.csm_cache->cache_target;
    pass.draws = generator.csm_cache ? csm_cache_task_due(generator, task)
                                     : refresh.gates[task.render.shadow_generator.value].due;
    pass.load_depth = !task.render.depth_clear;
#else
    (void)engine;
    pass.draws = refresh.gates[task.render.shadow_generator.value].due;
#endif
    return pass;
}

std::vector<TaskHandle> take_moved_task_lists([[maybe_unused]] ShadowRefreshState& refresh) {
#if BBLITE_CSM_STATIC_CACHE
    return std::exchange(refresh.moved_tasks, {});
#else
    return {};
#endif
}
#endif

// ---------------------------------------------------------------------------
// Scene blocks (pal_gpu_scene_blocks.hpp)

#if (BBLITE_PINNED_MATERIALS || BBLITE_HAS_BILLBOARDS)
upstream::SceneUniforms pinned_scene_block(const Scene& scene, const Engine& engine,
                                           const CameraRecord& camera,
                                           const std::array<float, 16>& view_projection) {
    static_assert(std::is_trivially_copyable_v<upstream::SceneUniforms>);
    std::array<float, sizeof(upstream::SceneUniforms) / sizeof(float)> lanes{};
    pack_scene_block(lanes, scene, camera, view_projection, engine.options.width,
                     engine.options.height);
    upstream::SceneUniforms scene_block{};
    std::memcpy(static_cast<void*>(&scene_block), lanes.data(), sizeof(scene_block));
    // `executeRenderTaskLinear` stamps its negative flag over
    // `toneMappingEnabled` while the scene draws into linear colour: every
    // composed fragment and background arm then skips its processing tail
    // (`if(scene.vImageInfos.w>=0.0)`), which the image-processing pass
    // applies once.
    if (scene.linear_scene_color_enabled())
        scene_block.vImageInfos[3] =
            scene.linear_standard_materials_enabled && scene.environment.tone_mapping_enabled
                ? -2.0f
                : upstream::pinned_linear_tone_mapping;
    return scene_block;
}
#endif

#if BBLITE_HAS_BILLBOARDS
upstream::SceneUniforms billboard_scene_block(const Scene& scene, const Engine& engine,
                                              const CameraRecord& camera,
                                              const std::array<float, 16>& view_projection,
                                              const std::array<float, 16>& view) {
    upstream::SceneUniforms block = pinned_scene_block(scene, engine, camera, view_projection);
    block.viewProjection = view_projection;
    block.view = view;
    return block;
}
#endif

#if BBLITE_EXTERNAL_RENDERABLES
void configure_engine_scene_layout([[maybe_unused]] Engine& engine) {
#if BBLITE_PINNED_MATERIALS
    engine.webgpu_scene_uniform_bindings.clear();
    for (const upstream::PinnedSceneLayoutEntry& row : upstream::pinned_scene_layout)
        engine.webgpu_scene_uniform_bindings.emplace_back(
            row.binding, (row.vertex ? webgpu_shader_stage::vertex : 0u) |
                             (row.fragment ? webgpu_shader_stage::fragment : 0u));
#endif
}

const ExternalRenderablePass* prepare_external_pass(
    ExternalRenderablePass& pass, Engine& engine, const Scene& scene,
    const GpuRenderTargetSignature& signature, [[maybe_unused]] const RetainedSceneBlock& retained,
    const GpuDrawUpdateContext& context, FunctionRef<GpuCommandEncoderHandle()> encoder) {
    if (scene.state->external_renderables.empty() && pass.empty())
        return nullptr;
    pass.follow(engine, scene, signature);
    if (pass.empty())
        return nullptr;
#if BBLITE_PINNED_MATERIALS
    const upstream::SceneUniforms& block = retained.pass.block();
    pass.write_scene_group(
        engine,
        std::span<const std::uint8_t>(reinterpret_cast<const std::uint8_t*>(&block), sizeof(block)),
        pinned_lights_block(scene, engine));
#endif
    pass.prepare(engine, context, encoder());
    return &pass;
}
#endif

#if BBLITE_PINNED_MATERIALS
std::vector<std::uint8_t> pinned_lights_block(const Scene& scene, const Engine& engine) {
    std::array<std::uint32_t, 4> header{};
    std::array<upstream::LightEntry, upstream::pinned_max_lights> entries{};
    std::uint32_t count = 0;
    for_each_packed_light(scene, engine, upstream::pinned_max_lights,
                          [&](const LightRecord& light, std::size_t slot) {
                              // Which writer each kind takes is generated: the scene
                              // compiles arms only for the kinds it reaches, so the
                              // mapping cannot be restated here.
                              upstream::write_pinned_light(light, entries[slot]);
                              ++count;
                          });
    header[0] = count;
#if BBLITE_FLOATING_ORIGIN
    apply_light_floating_origin(entries, scene, engine);
#endif
    std::vector<std::uint8_t> bytes(sizeof(header) + entries.size() * sizeof(upstream::LightEntry));
    std::memcpy(bytes.data(), header.data(), sizeof(header));
    std::memcpy(bytes.data() + sizeof(header), entries.data(),
                entries.size() * sizeof(upstream::LightEntry));
    return bytes;
}
#endif

#if BBLITE_PINNED_MATERIALS && BBLITE_PINNED_MATERIAL_VARIANTS
upstream::MeshUniforms pinned_mesh_block(const Scene& scene, const Engine& engine, MeshHandle mesh,
                                         const PinnedVelocityHistory* velocity_history) {
    upstream::MeshUniforms block{};
    if (velocity_history && PinnedVelocityBlock<upstream::MeshUniforms>) {
        write_pinned_velocity_tail(*velocity_history, mesh, block);
    } else {
        block.world = mesh_block_world(scene, engine, handle_at(engine.meshes, mesh));
    }
    pinned_mesh_light_selection(scene, engine, mesh, block);
    return block;
}

#endif

#if BBLITE_PINNED_MATERIALS && BBLITE_NODE_VARIANTS > 0
upstream::NodeMeshUniforms node_mesh_block(const Scene& scene, const Engine& engine,
                                           MeshHandle mesh) {
    upstream::NodeMeshUniforms block{};
    const MeshRecord& record = handle_at(engine.meshes, mesh);
    block.world = mesh_block_world(scene, engine, record);
    if (record.receives_shadows) {
        block.receivesShadow[0] = 1.0f;
    }
    // `writeAttributeFlags`: the block's three spare lanes carry whether
    // the mesh supplies uv1, tangents and vertex colours, which is what
    // `MeshAttributeExistsBlock` selects its serialized fallback on. The
    // pin skips these stores for a graph that raised no such block; here
    // they are unconditional, because a module that does not declare the
    // block never reads the lanes and every mesh block is packed by this
    // one function.
    if (record.geometry < engine.geometries.size()) {
        const ModelGeometry& geometry = engine.geometries[record.geometry];
        block.receivesShadow[1] = geometry.has_uvs ? 1.0f : 0.0f;
        block.receivesShadow[2] = geometry.has_tangents ? 1.0f : 0.0f;
        block.receivesShadow[3] = geometry.has_vertex_colors ? 1.0f : 0.0f;
    }
    pinned_mesh_light_selection(scene, engine, mesh, block);
    return block;
}
#endif

// ---------------------------------------------------------------------------
// Picking (pal_gpu_picking.hpp)

#if BBLITE_HAS_PICKING
const PickRange* pick_range(const std::vector<PickRange>& ranges, std::uint32_t pick_id) {
    if (pick_id == 0)
        return nullptr;
    for (const PickRange& range : ranges) {
        if (pick_id >= range.id && pick_id - range.id < range.count)
            return &range;
    }
    throw std::runtime_error("GPU pick read an id no candidate was drawn under.");
}

PickingInfo resolve_pick_result(const std::vector<PickRange>& ranges, std::uint32_t pick_id) {
    const PickRange* range = pick_range(ranges, pick_id);
    if (!range)
        return PickingInfo{};
    PickingInfo info;
    info.hit = true;
    info.picked_kind = range->kind;
    info.picked_index = range->index;
    info.state->picked_generation = range->generation;
    info.picked_range_offset = pick_id - range->id;
    if (range->thin)
        info.thin_instance_index = static_cast<double>(info.picked_range_offset);
    return info;
}
#endif

#if BBLITE_HAS_PICKING && BBLITE_HAS_BILLBOARDS
BillboardPickUniforms build_billboard_pick_uniforms(const std::array<float, 16>& view,
                                                    std::uint32_t base_id, float cutoff,
                                                    Vec3 axis) {
    BillboardPickUniforms out;
    upstream::pack_billboard_pick_ubo(view, static_cast<double>(base_id),
                                      static_cast<double>(cutoff), axis, out);
    return out;
}
#endif

#if BBLITE_HAS_PICKING && BBLITE_HAS_SPRITES
void collect_pick_billboard_candidates(
    const Engine& engine, const Scene& scene, std::vector<PickRange>& ranges,
    std::uint32_t& next_id,
    // The caller's scratch, cleared here and refilled: a pick runs per
    // pointer event, so the list keeps its capacity across picks.
    std::vector<PickBillboardCandidate>& candidates) {
    candidates.clear();
    for (std::size_t index = 0; index < scene.billboard_systems.size(); ++index) {
        const BillboardSystemHandle handle = scene.billboard_systems[index];
        const BillboardSystemRecord& system = handle_at(engine.billboard_systems, handle);
        const std::uint32_t base_id = next_id;
        next_id += system.count;
        if (system.count == 0)
            continue;
        // Recorded even for a hidden system: its ids are consumed either
        // way, and nothing else can answer for them.
        ranges.push_back({base_id, PickedNodeKind::billboard_sprite, handle.value, system.count});
        if (!billboard_pick_draws(system))
            continue;
        candidates.push_back({index, base_id, system.count, system.orientation, system.axis});
    }
}
#endif

#if BBLITE_HAS_PICKING
void validate_pick_contributors([[maybe_unused]] const Engine& engine,
                                [[maybe_unused]] const Scene& scene, [[maybe_unused]] bool detailed,
                                bool pick_sources) {
    if (!pick_sources)
        return;
    bool has_splats = false;
#if BBLITE_HAS_SPLATS
    for (const auto handle : scene.splat_meshes) {
        has_splats = has_splats || handle_at(engine.splat_meshes, handle).vertex_count != 0;
    }
#endif
    if (detailed && has_splats) {
        throw std::runtime_error(
            "Detailed picking requires the splat contributor's third attachment.");
    }
#if BBLITE_HAS_BILLBOARDS
    for (const auto handle : scene.billboard_systems) {
        const auto& system = handle_at(engine.billboard_systems, handle);
        if (!billboard_pick_draws(system))
            continue;
        if (system.depth_mode == BillboardDepthMode::cutout) {
            throw std::runtime_error(
                "Cutout billboard picking requires the atlas alpha-cutoff binding.");
        }
#if BBLITE_FLOATING_ORIGIN
        throw std::runtime_error(
            "Billboard picking requires instance positions in the scene's eye-relative frame.");
#else
        if (has_splats) {
            throw std::runtime_error(
                "Billboard and splat picking requires contributor registration order within the scene.");
        }
        if (detailed) {
            throw std::runtime_error(
                "Detailed picking requires the billboard contributor's third attachment.");
        }
#endif
    }
#endif
}
#endif

#if BBLITE_HAS_PICKING && BBLITE_HAS_SPLATS
std::array<float, 4> cloud_pick_color(std::uint32_t id) {
    const std::array<double, 3> color = upstream::encode_id_to_color(static_cast<double>(id));
    return {static_cast<float>(color[0]), static_cast<float>(color[1]),
            static_cast<float>(color[2]), 0.0f};
}
#endif

#if BBLITE_HAS_PICKING && BBLITE_HAS_DETAILED_PICKING
PickDetailReadback decode_pick_detail(const std::uint8_t* texel) {
    std::array<std::uint32_t, 4> lanes{};
    std::memcpy(lanes.data(), texel, sizeof(lanes));
    PickDetailReadback out;
    out.primitive_index =
        lanes[0] == pick_detail_no_primitive ? -1.0 : static_cast<double>(lanes[0]);
    for (std::size_t lane = 0; lane < 3; ++lane) {
        float value = 0.0f;
        std::memcpy(&value, &lanes[lane + 1], sizeof(value));
        out.point[lane] = static_cast<double>(value);
    }
    return out;
}
#endif

#if BBLITE_HAS_PICKING
PickReadback decode_pick_readback(const std::uint8_t* staging, [[maybe_unused]] bool detailed) {
    PickReadback readback;
    readback.pick_id = upstream::decode_pick_id(staging);
    std::memcpy(&readback.depth, staging + pick_depth_offset, sizeof(readback.depth));
#if BBLITE_HAS_DETAILED_PICKING
    if (detailed)
        readback.detail = decode_pick_detail(staging + pick_detail_offset);
#endif
    return readback;
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_PICKING && BBLITE_DEFORM_PICKING
int pick_mesh_projection(const Engine& engine, const MeshRecord& mesh) {
#if BBLITE_VAT
    // The pin deliberately declines VAT before inspecting skeleton or morph.
    if (mesh.has_vat)
        return -1;
#endif
    const bool skeleton = mesh.skinned;
    // Attachment is geometry identity, independent of missing defaults or
    // all-zero animated weights. The visible storage path uses this same
    // transported target set when it allocates the projection's buffers.
    const bool morph =
        mesh.scene_morph_targets ||
        (mesh.gpu_deformation && !engine.geometries.at(mesh.geometry).morph_positions.empty());
    if (!skeleton && !morph)
        return -1;
    if (skeleton && !mesh.pinned_bone_palette) {
        throw std::runtime_error("deformation picking requires the pinned bone palette transport");
    }
    for (std::size_t index = 0; index < upstream::pick_deform_variants.size(); ++index) {
        const auto& variant = upstream::pick_deform_variants[index];
        if (variant.skeleton == skeleton && variant.morph == morph)
            return static_cast<int>(index);
    }
    throw std::runtime_error("pick candidate reached an uncomposed deformation projection");
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_PICKING && BBLITE_VAT_PICKING
int pick_vat_projection(const MeshRecord& mesh, bool thin) {
    if (!mesh.has_vat)
        return -1;
    // A thin candidate reads its clip params from the published storage,
    // else from the instance texture; with neither the pin draws it affine.
    const bool instance_storage = mesh.vat.instance_storage.has_value();
    if (thin && !instance_storage && mesh.vat.instance_texels == 0)
        return -1;
    for (std::size_t index = 0; index < upstream::pick_vat_variants.size(); ++index) {
        const auto& variant = upstream::pick_vat_variants[index];
        if (variant.thin == thin && (!thin || variant.instance_storage == instance_storage))
            return static_cast<int>(index);
    }
    throw std::runtime_error("pick candidate reached an uncomposed VAT projection");
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_PICKING
#if BBLITE_PICK_DISCARD
bool pick_vertex_data_present(const Engine& engine, const MeshRecord& mesh,
                              std::string_view attribute) {
    const auto& geometry = engine.geometries.at(mesh.geometry);
    if (attribute == "normal")
        return true;
    if (attribute == "uv")
        return geometry.has_uvs;
    if (attribute == "tangent")
        return geometry.has_tangents;
    if (attribute == "color")
        return geometry.has_vertex_colors;
    throw std::runtime_error("A pick discard rule reads vertex data '" + std::string(attribute) +
                             "', whose presence a mesh does not record.");
}
#endif
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_PICKING
std::vector<PickDiscardDraw>
prepare_pick_discard([[maybe_unused]] const Engine& engine,
                     [[maybe_unused]] const upstream::RenderPlan& render_plan,
                     [[maybe_unused]] const std::vector<PickMeshCandidate>& candidates,
                     [[maybe_unused]] std::vector<PickRange>& ranges,
                     const Engine::PickOptions* options, [[maybe_unused]] bool detailed) {
    std::vector<PickDiscardDraw> draws;
    if (!options || !options->discard)
        return draws;
    const Engine::PickDiscard& rule = *options->discard;
#if BBLITE_PICK_DISCARD
    // `getPickingPipelineSet` keys the rule's pipelines on these members.
    const auto found = std::find_if(
        upstream::pick_discard_variants.begin(), upstream::pick_discard_variants.end(),
        [&](const upstream::PickDiscardVariant& variant) { return rule.key == variant.key; });
    if (found == upstream::pick_discard_variants.end())
        throw std::runtime_error("pickAsync's discard rule '" + rule.key +
                                 "' was not composed at generation.");
    const upstream::PickDiscardVariant& variant = *found;
    // The rule as composed: what the modules splice, framed as generation
    // framed it (`pickDiscardContentKey`), and the members the layout reads.
    std::vector<std::uint8_t> content;
    const auto frame = [&content](std::string_view text) {
        content.insert(content.end(), text.begin(), text.end());
        content.push_back(0);
    };
    frame(rule.wgsl);
    frame(rule.world_adjust_wgsl.value_or(""));
    for (const Engine::PickDiscardStorage& entry : rule.storage) {
        frame(entry.name);
        frame(entry.type);
    }
    const std::string_view stages = variant.stages;
    bool same = content_key(content) == variant.content &&
                rule.vertex_data.has_value() == (variant.vertex_data != nullptr) &&
                (!rule.vertex_data || *rule.vertex_data == variant.vertex_data) &&
                rule.world_adjust_wgsl.has_value() == variant.world_adjust &&
                rule.storage.size() == variant.storage_count;
    for (std::size_t entry = 0; same && entry < rule.storage.size(); ++entry)
        same = rule.storage[entry].vertex == (stages[entry] == 'v');
    if (!same)
        throw std::runtime_error("pickAsync's discard rule '" + rule.key +
                                 "' is not the rule generation composed under that key.");
    const int index = static_cast<int>(found - upstream::pick_discard_variants.begin());
    draws.resize(candidates.size());
    for (std::size_t slot = 0; slot < candidates.size(); ++slot) {
        const PickMeshCandidate& candidate = candidates[slot];
        const MeshHandle mesh = render_plan.items[candidate.item_index].mesh;
        PickDiscardDraw& draw = draws[slot];
        bool admitted = true;
        for (const Engine::PickDiscardStorage& entry : rule.storage) {
            std::optional<std::vector<std::uint8_t>> bytes = entry.data(mesh);
            if (!bytes) {
                admitted = false;
                break;
            }
            // `createMappedBuffer`'s size: at least 4 bytes, 4-aligned.
            bytes->resize((std::max<std::size_t>(bytes->size(), 4) + 3) & ~std::size_t{3}, 0);
            draw.storage.push_back(std::move(*bytes));
        }
        if (!admitted) {
            draw.storage.clear();
            continue;
        }
#if BBLITE_DEFORM_PICKING
        if (candidate.deform >= 0)
            throw std::runtime_error(
                "A pick discard rule over a deforming candidate is not composed.");
#endif
        int vat = -1;
#if BBLITE_VAT_PICKING
        vat = candidate.vat;
#endif
        // Thin meshes expose a zero payload, never the regular vertex lane.
        const bool thin = pick_candidate_thin(candidate);
        const bool vertex_data =
            !thin && variant.vertex_data &&
            pick_vertex_data_present(engine, handle_at(engine.meshes, mesh), variant.vertex_data);
        const auto pipeline =
            std::find_if(variant.pipelines.begin(), variant.pipelines.end(), [&](const auto& arm) {
                return arm.stem && arm.thin == thin && arm.detailed == detailed &&
                       arm.vertex_data == vertex_data && arm.vat == vat;
            });
        if (pipeline == variant.pipelines.end())
            throw std::runtime_error("pickAsync's discard rule '" + rule.key +
                                     "' was not composed for this candidate's pipeline.");
        draw.pipeline = static_cast<std::size_t>(pipeline - variant.pipelines.begin());
        draw.variant = index;
        ranges.at(slot).world_adjusted = ranges.at(slot).world_adjusted || variant.world_adjust;
    }
#else
    throw std::runtime_error("pickAsync's discard rule '" + rule.key +
                             "' was not composed at generation.");
#endif
    return draws;
}

std::optional<std::size_t> picker_scene_index(const Engine& engine, GpuPickerHandle picker,
                                              const std::vector<std::shared_ptr<Scene>>& scenes) {
    if (picker.value >= engine.gpu_pickers.size())
        return std::nullopt;
    const auto picked_state = handle_at(engine.gpu_pickers, picker).scene.lock();
    if (!picked_state || picked_state->disposed)
        return std::nullopt;
    for (std::size_t index = 0; index < scenes.size(); ++index) {
        if (scenes[index] && scenes[index]->state == picked_state)
            return index;
    }
    return std::nullopt;
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_PICKING && BBLITE_HAS_DETAILED_PICKING
void finish_detailed_pick(const Engine& engine, PickingInfo& info,
                          const PickDetailReadback& readback,
                          const std::array<float, 16>& view_projection, double sample_x,
                          double sample_y, double width, double height) {
    populate_pick_ray(info, view_projection, sample_x, sample_y, width, height);
    if (info.picked_kind != PickedNodeKind::mesh)
        return;
    PickDetailReadback detail = readback;
    const MeshRecord& hit_mesh = engine.meshes[info.picked_index];
    std::array<float, 16> world = upstream::mesh_world_matrix(engine, hit_mesh);
#if BBLITE_GPU_INSTANCING
    if (info.thin_instance_index >= 0 && hit_mesh.thin_instances) {
        const auto& pool = *hit_mesh.thin_instances;
        const std::size_t offset = static_cast<std::size_t>(info.thin_instance_index) * 16u;
        std::visit(
            [&](const auto& arr) {
                if (offset + 16u <= arr.size()) {
                    // Upstream `detailedWorldMatrix`: compose baseWorld * affine(packed).
                    const auto* p = arr.data() + offset;
                    const std::array<float, 16> instance{
                        static_cast<float>(p[0]),  static_cast<float>(p[1]),
                        static_cast<float>(p[2]),  0.0f,
                        static_cast<float>(p[4]),  static_cast<float>(p[5]),
                        static_cast<float>(p[6]),  0.0f,
                        static_cast<float>(p[8]),  static_cast<float>(p[9]),
                        static_cast<float>(p[10]), 0.0f,
                        static_cast<float>(p[12]), static_cast<float>(p[13]),
                        static_cast<float>(p[14]), 1.0f,
                    };
                    std::array<float, 16> composed{};
                    for (std::size_t col = 0; col < 4; ++col) {
                        for (std::size_t row = 0; row < 4; ++row) {
                            composed[col * 4 + row] = world[0 * 4 + row] * instance[col * 4 + 0] +
                                                      world[1 * 4 + row] * instance[col * 4 + 1] +
                                                      world[2 * 4 + row] * instance[col * 4 + 2] +
                                                      world[3 * 4 + row] * instance[col * 4 + 3];
                        }
                    }
                    world = composed;
                }
            },
            pool.matrices);
    }
#endif
    detail.world = world;
    info.detail = detail;
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_HAS_PICKING
std::optional<PickRequest> prepare_gpu_pick(const Engine& engine,
                                            [[maybe_unused]] GpuPickerHandle picker,
                                            const Scene& scene, double x, double y) {
    PickRequest request;
#if BBLITE_HAS_DETAILED_PICKING
    // `picker._detailedPicking`, which `enableDetailedPicking` armed: it
    // selects the pin's second pipeline module and the third attachment,
    // so it is read per pick rather than per picker resource.
    request.detailed = detailed_pick_armed(engine, picker);
#endif
    if (scene.camera.value >= engine.cameras.size())
        return std::nullopt;
    const CameraRecord& camera = handle_at(engine.cameras, scene.camera);
    request.camera = &camera;
    if (camera.viewport.has_value()) {
        // The mapping below is the pin's, viewport included, but no reached
        // scene both picks and splits, so the pass is unmeasured through one.
        throw std::runtime_error("A GPU pick through a camera viewport is unmeasured: no "
                                 "reached scene both picks and splits.");
    }
    if (!upstream::map_pick_pointer(
            [&](double width, double height) {
                return upstream::resolve_camera_viewport(camera, width, height);
            },
            [&](double aspect) { return upstream::build_view_projection(camera, aspect); },
            request.scene_uniforms, request.pointer, x, y,
            static_cast<double>(engine.options.width), static_cast<double>(engine.options.height),
            engine.canvas_client_width, engine.canvas_client_height)) {
        return std::nullopt;
    }
    return request;
}

PickingInfo resolve_gpu_pick([[maybe_unused]] const Engine& engine, const PickRequest& request,
                             const std::vector<PickRange>& ranges, const PickReadback& readback) {
    PickingInfo info = resolve_pick_result(ranges, readback.pick_id);
    const upstream::PickPointer& pointer = request.pointer;
    populate_picked_point(info, pointer.view_projection, pointer.sample_x, pointer.sample_y,
                          pointer.w, pointer.h, readback.depth);
#if BBLITE_HAS_DETAILED_PICKING
    if (request.detailed) {
        PickDetailReadback detail = readback.detail;
        const PickRange* range = pick_range(ranges, readback.pick_id);
        detail.world_adjusted = range && range->world_adjusted;
        finish_detailed_pick(engine, info, detail, pointer.view_projection, pointer.sample_x,
                             pointer.sample_y, pointer.w, pointer.h);
    }
#endif
    info.distance = picked_distance(*request.camera, info);
    return info;
}
#endif

// ---------------------------------------------------------------------------
// Render targets (pal_gpu_targets.hpp)

namespace {
/** Whether a task's record reads a geometry task's depth, sampled or attached. */
bool geometry_depth_read(const Engine& engine, std::size_t task, bool attached) {
    bool read = false;
    const auto names = [&](const RenderTextureRef& reference) {
        read = read || (reference.source == RenderTextureSource::geometry_depth &&
                        reference.task.value == task);
    };
    const auto ignore = [](const RenderTextureRef&) {};
    for (const FrameTaskRecord& record : engine.frame_tasks) {
        if (attached)
            visit_task_textures(record, ignore, names);
        else
            visit_task_textures(record, names, ignore);
    }
    return read;
}
} // namespace

bool geometry_depth_is_borrowed(const Engine& engine, std::size_t task) {
    return geometry_depth_read(engine, task, true) || geometry_depth_is_sampled(engine, task);
}

bool geometry_depth_is_sampled(const Engine& engine, std::size_t task) {
    // The pin refuses a multisampled depth where the pyramid reads it.
    return geometry_depth_read(engine, task, false) ||
           (engine.frame_tasks[task].geometry.samples == 1 &&
            std::any_of(engine.frame_tasks.begin(), engine.frame_tasks.end(),
                        [](const FrameTaskRecord& record) {
                            return record.kind == FrameTaskKind::depth_pyramid;
                        }));
}

const EffectTextureSlot& effect_texture_slot(const EffectWrapperRecord& wrapper,
                                             std::uint32_t binding) {
    for (const EffectTextureSlot& candidate : wrapper.textures) {
        if (candidate.binding != binding)
            continue;
        if (!candidate.set)
            break;
        return candidate;
    }
    throw std::runtime_error("Effect texture binding " + std::to_string(binding) +
                             " was not set before the first render.");
}

void require_effect_uniform_size(const EffectWrapperRecord& wrapper, std::uint32_t uniform_bytes) {
    const std::size_t bytes = wrapper.uniform_values.size() * sizeof(float);
    if (bytes == uniform_bytes)
        return;
    throw std::runtime_error("Effect uniforms carry " + std::to_string(bytes) +
                             " bytes where the declared block takes " +
                             std::to_string(uniform_bytes) + ".");
}

std::pair<std::uint32_t, std::uint32_t> render_target_extent(const Engine& engine,
                                                             RenderTargetHandle target) {
    const RenderTargetRecord& record = handle_at(engine.render_targets, target);
    if (record.scale_source.value == invalid_handle)
        return surface_target_extent(engine, record,
                                     static_cast<std::uint32_t>(engine.options.width),
                                     static_cast<std::uint32_t>(engine.options.height));
    const auto [width, height] = render_target_extent(engine, record.scale_source);
    const ScaledExtents scaled = scaled_target_extents(record, width, height);
    return {scaled.width, scaled.height};
}

ScaledExtents scaled_target_extents(const RenderTargetRecord& record, std::uint32_t source_width,
                                    std::uint32_t source_height) {
    if (record.resolve_surface_size) {
        const auto size =
            record.resolve_surface_size(source_width, source_height, record.width_ratio);
        return {static_cast<std::uint32_t>(size[0]), static_cast<std::uint32_t>(size[1])};
    }
    if (record.scale_rounding == ScaleRounding::round) {
#if BBLITE_HAS_SCREEN_SPACE
        const upstream::ScreenSpaceScaledSize scaled = upstream::screen_space_scaled_size(
            static_cast<double>(source_width), static_cast<double>(source_height),
            record.width_ratio);
        return ScaledExtents{scaled.width, scaled.height};
#else
        throw std::runtime_error("A render target asks for screen-space rounding in a build "
                                 "that reached no screen-space effect.");
#endif
    }
    return ScaledExtents{scaled_target_extent(source_width, record.width_ratio),
                         scaled_target_extent(source_height, record.height_ratio)};
}

TextureFormatClass geometry_format_class(const GeometryTextureDescription& description) {
    if (description.format == GeometryTextureFormat::r16_float) {
        return TextureFormatClass::r16_float;
    }
    switch (description.type) {
    case GeometryTextureType::reflectivity:
    case GeometryTextureType::albedo:
    case GeometryTextureType::environment_specular:
        return TextureFormatClass::rgba8_unorm;
    case GeometryTextureType::view_depth:
        return TextureFormatClass::r32_float;
    case GeometryTextureType::normalized_view_depth:
    case GeometryTextureType::screenspace_depth:
        return TextureFormatClass::r16_float;
    case GeometryTextureType::irradiance:
    case GeometryTextureType::world_position:
    case GeometryTextureType::local_position:
    case GeometryTextureType::view_normal:
    case GeometryTextureType::world_normal:
    case GeometryTextureType::linear_velocity:
        return TextureFormatClass::rgba16_float;
    }
    return TextureFormatClass::rgba16_float;
}

// ---------------------------------------------------------------------------
// Pipelines and diagnostics (pal_gpu_pipeline.hpp)

#if BBLITE_HAS_PBR_RENDERER
namespace {

/** An arm's facts: its family, blend state, cull mode and topology. */
RenderPipelineKindTraits arm_traits(upstream::RenderPipelineArm arm) {
    using Arm = upstream::RenderPipelineArm;
    using Family = upstream::RenderMaterialKind;
    using Cull = upstream::RenderCullMode;
    using Topology = MeshTopology;
    switch (arm) {
    case Arm::pbr_opaque_back:
        return {Family::pbr, false, Cull::back};
    case Arm::pbr_opaque_none:
        return {Family::pbr, false, Cull::none};
    case Arm::pbr_transparent_back:
        return {Family::pbr, true, Cull::back};
    case Arm::pbr_transparent_none:
        return {Family::pbr, true, Cull::none};
    // Points and lines cull nothing, so each is one arm per blend state.
    case Arm::pbr_opaque_points:
        return {Family::pbr, false, Cull::none, false, Topology::points};
    case Arm::pbr_opaque_lines:
        return {Family::pbr, false, Cull::none, false, Topology::lines};
    case Arm::pbr_opaque_line_strip:
        return {Family::pbr, false, Cull::none, false, Topology::line_strip};
    case Arm::pbr_transparent_points:
        return {Family::pbr, true, Cull::none, false, Topology::points};
    case Arm::pbr_transparent_lines:
        return {Family::pbr, true, Cull::none, false, Topology::lines};
    case Arm::pbr_transparent_line_strip:
        return {Family::pbr, true, Cull::none, false, Topology::line_strip};
    case Arm::standard_opaque_back:
        return {Family::standard, false, Cull::back};
    case Arm::standard_opaque_none:
        return {Family::standard, false, Cull::none};
    case Arm::standard_transparent_back:
        return {Family::standard, true, Cull::back};
    case Arm::standard_transparent_none:
        return {Family::standard, true, Cull::none};
    // A shader arm's concrete fixed-function state comes from the emitted
    // variant table (cull, blend, depth write, topology); the arm itself
    // carries only the family and the a2c request.
    case Arm::shader:
    case Arm::shader_a2c:
        return {Family::shader, false, Cull::back};
    case Arm::node_opaque_back:
        return {Family::node, false, Cull::back};
    case Arm::node_opaque_none:
        return {Family::node, false, Cull::none};
    case Arm::node_transparent_back:
        return {Family::node, true, Cull::back};
    case Arm::node_transparent_none:
        return {Family::node, true, Cull::none};
    }
    throw std::runtime_error("render pipeline arm " + std::to_string(static_cast<int>(arm)) +
                             " is not implemented yet.");
}

} // namespace

RenderPipelineKindTraits pipeline_kind_traits(upstream::RenderPipelineKind kind) {
    RenderPipelineKindTraits traits = arm_traits(kind.arm);
    traits.clockwise_front_face = kind.clockwise_front_face;
    return traits;
}

void validate_render_plan_items(const upstream::RenderPlan& plan) {
    for (const upstream::RenderItem& item : plan.items) {
        if (item.material_kind == upstream::RenderMaterialKind::shader) {
            if (item.shader_variant >= upstream::shader_variant_count()) {
                throw std::runtime_error("this shader material variant is not implemented "
                                         "yet.");
            }
            if constexpr (upstream::shader_variant_count() > 0) {
                if (!upstream::shader_variant_info(item.shader_variant).draw_reachable) {
                    throw std::runtime_error("Shader material draw has no composed program.");
                }
            }
        } else if (item.material_kind == upstream::RenderMaterialKind::node) {
#if BBLITE_NODE_VARIANTS > 0
            if (item.shader_variant >= node_graph_count()) {
                throw std::runtime_error("this node material graph was not composed.");
            }
#else
            throw std::runtime_error("a node material in a build with no composed graphs.");
#endif
        }
    }
}

void reject_uncomposed_family_growth(std::uint32_t added_families) {
#if BBLITE_STANDARD_VARIANTS > 0
    if ((added_families & material_family_standard) != 0 && upstream::standard_variants.empty()) {
        throw std::runtime_error("Post-registration Standard material family has no composed "
                                 "variants.");
    }
#else
    if ((added_families & material_family_standard) != 0) {
        throw std::runtime_error("Post-registration Standard material family in a build with "
                                 "no composed variants.");
    }
#endif
    if ((added_families & material_family_shader) != 0 && upstream::shader_variant_count() == 0) {
        throw std::runtime_error("Post-registration shader material family has no composed "
                                 "variants.");
    }
}
#endif

GeometryTargetClasses geometry_target_classes(const FrameTaskRecord& task) {
    GeometryTargetClasses classes;
    classes.attachments.reserve(task.geometry.attachments.size());
    for (const GeometryTextureDescription& description : task.geometry.attachments) {
        classes.attachments.push_back(geometry_format_class(description));
    }
    classes.trailing_output = task.geometry.target.value != invalid_handle;
    return classes;
}

void require_geometry_target_count(const GeometryTargetClasses& classes,
                                   std::size_t entry_color_target_count, const char* family) {
    const std::size_t total = classes.attachments.size() + (classes.trailing_output ? 1u : 0u);
    if (total == entry_color_target_count)
        return;
    throw std::runtime_error(std::string(family) + " geometry variant writes " +
                             std::to_string(entry_color_target_count) +
                             " targets where its task carries " + std::to_string(total) + ".");
}

#if BBLITE_PINNED_BACKGROUNDS
std::vector<upstream::PinnedBackgroundArmKind>
select_pinned_backgrounds(const FrameOptions& options, const SceneBackground& background) {
    using Kind = upstream::PinnedBackgroundArmKind;
    std::vector<Kind> kinds;
    if (options.skyboxes_enabled()) {
        if (background.has_solid_skybox)
            kinds.push_back(Kind::solid_skybox);
        if (background.has_skybox)
            kinds.push_back(background.skybox_environment ? Kind::hdr_skybox
                            : background.enable_noise     ? Kind::dds_skybox
                                                          : Kind::dds_skybox_no_dither);
        if (background.has_image_skybox)
            kinds.push_back(Kind::image_skybox);
    }
    if (background.has_ground && options.ground_enabled())
        kinds.push_back(background.enable_noise ? Kind::ground_dither : Kind::ground);
    return kinds;
}

std::vector<PinnedBackgroundArmBuffers> pinned_background_arm_buffers(const FrameOptions& options,
                                                                      const Scene& scene) {
    std::vector<PinnedBackgroundArmBuffers> arms;
    for (const std::shared_ptr<const SceneBackground>& background : scene.state->backgrounds) {
        if (!background->uploaded())
            continue;
        for (const upstream::PinnedBackgroundArmKind kind :
             select_pinned_backgrounds(options, *background))
            arms.push_back({kind, background,
                            upstream::pinned_background_buffers(
                                upstream::pinned_background_arm(kind), *background)});
    }
    return arms;
}
#endif

ClusterRange advance_cluster_range(std::uint32_t index_count, std::uint32_t& cluster_id_base) {
    const std::uint32_t triangle_count = index_count / 3;
    const std::uint32_t id_start = cluster_id_base;
    cluster_id_base += (triangle_count + 127u) / 128u;
    return ClusterRange{triangle_count, id_start};
}

#if BBLITE_HAS_PBR_RENDERER
std::array<float, 4> diagnostic_alpha_options(const upstream::RenderItem& item,
                                              const MaterialRecord* material) {
    std::array<float, 4> options{};
    if (!material) {
        options[2] = 1.0f;
        return options;
    }
    options[0] = item.bucket == upstream::RenderBucket::alpha_blend  ? 2.0f
                 : item.bucket == upstream::RenderBucket::alpha_mask ? 1.0f
                                                                     : 0.0f;
    options[1] = material->alpha_cutoff;
    options[2] = material->alpha;
    return options;
}

DiagnosticIdUniforms diagnostic_id_uniforms(std::uint32_t draw_id,
                                            const std::array<float, 4>& alpha_options) {
    DiagnosticIdUniforms uniforms{};
    uniforms.id_color[0] = static_cast<float>(draw_id & 0xffu) / 255.0f;
    uniforms.id_color[1] = static_cast<float>((draw_id >> 8) & 0xffu) / 255.0f;
    uniforms.id_color[2] = static_cast<float>((draw_id >> 16) & 0xffu) / 255.0f;
    uniforms.id_color[3] = 1.0f;
    std::copy_n(alpha_options.begin(), 4, uniforms.alpha_options);
    return uniforms;
}

DiagnosticClusterUniforms diagnostic_cluster_uniforms(std::uint32_t cluster_base,
                                                      const std::array<float, 4>& alpha_options) {
    DiagnosticClusterUniforms uniforms{};
    uniforms.cluster_options[0] = cluster_base;
    uniforms.cluster_options[1] = 128;
    std::copy_n(alpha_options.begin(), 4, uniforms.alpha_options);
    return uniforms;
}
#endif

// ---------------------------------------------------------------------------
// Shader passes (pal_gpu_shader_passes.hpp)

#if BBLITE_HAS_PBR_RENDERER
bool block_is_shared_scene_matrix(const upstream::ShaderVariantStageBlock& block) {
    if constexpr (upstream::public_camera_matrix_caches)
        return false;
    if (block.system_uniforms.size() != 1 || !block.gather.empty()) {
        return false;
    }
    switch (block.system_uniforms.front().source) {
    case upstream::ShaderSystemMatrix::view_projection:
        return true;
    case upstream::ShaderSystemMatrix::world:
    case upstream::ShaderSystemMatrix::world_view:
    case upstream::ShaderSystemMatrix::world_view_projection:
    case upstream::ShaderSystemMatrix::view:
    case upstream::ShaderSystemMatrix::projection:
    case upstream::ShaderSystemMatrix::camera_position:
    case upstream::ShaderSystemMatrix::screen_size:
        return false;
    }
    return false;
}

std::array<float, 4> shader_camera_position(const Scene& scene, const Engine& engine,
                                            const CameraRecord& camera) {
    const Vec3d eye = upstream::camera_position(camera);
#if BBLITE_FLOATING_ORIGIN
    const Vec3d origin = floating_origin_offset(scene, engine);
    return {static_cast<float>(eye.x - origin.x), static_cast<float>(eye.y - origin.y),
            static_cast<float>(eye.z - origin.z), 0.0f};
#else
    (void)scene;
    (void)engine;
    return {static_cast<float>(eye.x), static_cast<float>(eye.y), static_cast<float>(eye.z), 0.0f};
#endif
}

CameraPassMatrices camera_pass_matrices(const Scene& scene, const Engine& engine,
                                        const CameraRecord* camera, double width, double height,
                                        bool defer_projection_reads) {
    CameraPassMatrices matrices;
    matrices.camera = camera;
    matrices.target_width = width;
    matrices.target_height = height;
    if (!camera)
        return matrices;
    matrices.aspect = upstream::effective_aspect_ratio(*camera, width, height);
    matrices.view = upstream::build_camera_view_matrix(*camera);
    if (!upstream::public_camera_matrix_caches || !defer_projection_reads) {
        matrices.view_projection = upstream::build_view_projection(*camera, matrices.aspect);
        matrices.live_view_projection = matrices.view_projection;
        matrices.projection = upstream::build_scene_projection(*camera, matrices.aspect);
    }
    matrices.camera_position = shader_camera_position(scene, engine, *camera);
    return matrices;
}

ShaderPassMatrices shader_packet_system_matrices(const ShaderPacketSystemOwner& owner,
                                                 const Scene& scene, const Engine& engine,
                                                 const MeshRecord& mesh,
                                                 const MaterialRecord& material,
                                                 const ShaderPassMatrices& current) {
    if constexpr (!upstream::public_camera_matrix_caches)
        return current;
    // shadow-base.ts#createShadowCamera pins the light-space view and viewProjection
    // matrices that the shadow task already built into `current`, so returning `current`
    // matches the pinned facade without recomputing a perspective projection.
    if (current.shadow_camera_facade)
        return current;
    if (!owner || !material.shader_alpha_cutoff)
        throw std::runtime_error(
            "Shader camera caches require a published source packet and uniform owner.");
    if (!*owner)
        *owner = std::make_shared<ShaderPacketSystemState>();
    auto& state = **owner;
    const CameraRecord* camera = current.camera;
    upstream::update_shader_packet_system(
        state, material.shader_system_dependency_mask, camera, mesh, current.target_width,
        current.target_height, [&] { return material.shader_alpha_cutoff(material); },
        [&] {
            upstream::write_shader_packet_system(
                camera, material.shader_system_dependencies, current.target_width,
                current.target_height,
                [&] {
                    for (auto* matrix :
                         {&state.view_projection, &state.view, &state.projection, &state.world,
                          &state.world_view, &state.world_view_projection})
                        matrix->fill(0.0f);
                    state.camera_position.fill(0.0f);
                    state.screen_size.fill(0.0f);
                },
                [&] { return mesh_block_world(scene, engine, mesh); },
                [&](std::uint32_t dependency, const std::array<float, 16>& matrix) {
                    upstream::shader_system_matrix(state, dependency) = matrix;
                },
                [&](std::uint32_t dependency, const std::array<float, 16>& matrix,
                    const std::array<float, 16>& world) {
                    upstream::shader_system_matrix(state, dependency) =
                        upstream::matrix_product(matrix, world);
                },
                [&] {
                    if (current.camera_position)
                        state.camera_position = *current.camera_position;
                },
                [&](double width, double height) {
                    state.screen_size = {static_cast<float>(width), static_cast<float>(height)};
                });
        });
    return shader_packet_published_matrices(owner, current);
}

ShaderPassMatrices shader_packet_published_matrices(const ShaderPacketSystemOwner& owner,
                                                    const ShaderPassMatrices& current) {
    if constexpr (!upstream::public_camera_matrix_caches)
        return current;
    if (current.shadow_camera_facade)
        return current;
    if (!owner || !*owner)
        throw std::runtime_error("Shader packet matrices have not been published.");
    const auto& state = **owner;
    auto result = current;
    result.view_projection = state.view_projection.data();
    result.view = &state.view;
    result.projection = &state.projection;
    result.world = &state.world;
    result.world_view = &state.world_view;
    result.world_view_projection = &state.world_view_projection;
    result.camera_position = &state.camera_position;
    result.target_width = state.screen_size[0];
    result.target_height = state.screen_size[1];
    return result;
}

void shader_stage_block_gather_custom(const upstream::ShaderVariantStageBlock& block,
                                      const MaterialRecord& material, std::vector<float>& floats) {
    floats.assign(block.float_size, 0.0f);
    const auto& uniform_values = synced_shader_uniform_values(material);
    for (const std::array<std::uint32_t, 3>& gather : block.gather) {
        std::copy_n(uniform_values.data() + gather[1], gather[2], floats.data() + gather[0]);
    }
}

void shader_stage_block_write_system(const upstream::ShaderVariantStageBlock& block,
                                     const ShaderPassMatrices& pass, std::vector<float>& floats) {
    // The world a pass without a mesh (a full-screen shader) reads.
    static constexpr std::array<float, 16> identity{
        1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f,
        0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f,
    };
    const auto copy_from = [&](std::uint32_t offset, const float* source, std::size_t count,
                               const char* name) {
        if (!source) {
            throw std::runtime_error(std::string("A shader material declares the '") + name +
                                     "' system uniform in a pass that renders with no such "
                                     "matrix.");
        }
        std::copy_n(source, count, floats.begin() + offset);
    };
    for (const auto& [matrix, offset] : block.system_uniforms) {
        const std::size_t count = shader_system_uniform_float_count(matrix);
        // No default arm: a new enumerator has to be given a source here
        // rather than silently inheriting one.
        switch (matrix) {
        case upstream::ShaderSystemMatrix::world:
            copy_from(offset, pass.world ? pass.world->data() : identity.data(), count, "world");
            break;
        case upstream::ShaderSystemMatrix::world_view:
            copy_from(offset, pass.world_view ? pass.world_view->data() : nullptr, count,
                      "worldView");
            break;
        case upstream::ShaderSystemMatrix::view:
            copy_from(offset, pass.view ? pass.view->data() : nullptr, count, "view");
            break;
        case upstream::ShaderSystemMatrix::projection:
            copy_from(offset, pass.projection ? pass.projection->data() : nullptr, count,
                      "projection");
            break;
        case upstream::ShaderSystemMatrix::view_projection:
            copy_from(offset, pass.view_projection, count, "viewProjection");
            break;
        case upstream::ShaderSystemMatrix::world_view_projection:
            copy_from(offset,
                      pass.world_view_projection ? pass.world_view_projection->data()
                                                 : pass.view_projection,
                      count, "worldViewProjection");
            break;
        case upstream::ShaderSystemMatrix::camera_position:
            copy_from(offset, pass.camera_position ? pass.camera_position->data() : nullptr, count,
                      "cameraPosition");
            break;
        case upstream::ShaderSystemMatrix::screen_size:
            floats[offset] = static_cast<float>(pass.target_width);
            floats[offset + 1] = static_cast<float>(pass.target_height);
            break;
        }
    }
    // What the pin does to the block once its writer filled it.
    upstream::finish_shader_system_block(floats, block.system_uniforms);
}

void shader_stage_block_floats(const upstream::ShaderVariantStageBlock& block,
                               const ShaderPassMatrices& pass, const MaterialRecord& material,
                               std::vector<float>& floats) {
    shader_stage_block_gather_custom(block, material, floats);
    if (!block.system_uniforms.empty())
        shader_stage_block_write_system(block, pass, floats);
}
#endif

} // namespace bbl::pal

// ---------------------------------------------------------------------------
// Volumetric fog (pal_gpu_volumetric_fog.hpp)

#if BBLITE_RENDERER_VOLUMETRIC_FOG
namespace bbl {
void validate_volumetric_fog_part(Engine& engine, const VolumetricFogRecord& fog,
                                  VolumetricFogPart part) {
    ensure_canvas_box(engine);
    RenderTargetRecord surface;
    if (const std::shared_ptr<SceneState> scene = fog.scene.lock())
        surface.surface_canvas = scene->surface_canvas;
    const auto [width, height] = pal::surface_target_extent(
        engine, surface, static_cast<std::uint32_t>(engine.options.width),
        static_cast<std::uint32_t>(engine.options.height));
    pal::check_volumetric_fog_part(engine, fog, part, width, height);
}
} // namespace bbl
#endif

// ---------------------------------------------------------------------------
// Screen-space reflections (pal_gpu_ssr.hpp)

#if BBLITE_HAS_SSR
namespace bbl {
namespace {

std::string_view ssr_format_name(TextureFormatClass format) {
    switch (format) {
    case TextureFormatClass::rgba8_unorm:
        return "rgba8unorm";
    case TextureFormatClass::r8_unorm:
        return "r8unorm";
    case TextureFormatClass::r16_float:
        return "r16float";
    case TextureFormatClass::rg16_float:
        return "rg16float";
    case TextureFormatClass::r32_float:
        return "r32float";
    case TextureFormatClass::rgba16_float:
        return "rgba16float";
    }
    return {};
}

/** The target a texture reference names; none for a geometry task's own attachment. */
RenderTargetHandle ssr_input_target(const Engine& engine, const RenderTextureRef& texture) {
    switch (texture.source) {
    case RenderTextureSource::render_target:
        return texture.target;
    case RenderTextureSource::geometry_output:
        return handle_at(engine.frame_tasks, texture.task).geometry.target;
    case RenderTextureSource::geometry:
        return {};
    default:
        throw std::runtime_error(
            "An SSR input is a render target or a geometry renderer's colour attachment.");
    }
}

/** An input's `_descriptor`. */
upstream::SsrInput ssr_input_descriptor(const Engine& engine, const RenderTextureRef& texture) {
    upstream::SsrInput input;
    const RenderTargetHandle target = ssr_input_target(engine, texture);
    if (target.value == invalid_handle) {
        const auto& attachments = handle_at(engine.frame_tasks, texture.task).geometry.attachments;
        const auto found = std::find_if(attachments.begin(), attachments.end(),
                                        [&](const GeometryTextureDescription& description) {
                                            return description.type == texture.geometry_type;
                                        });
        if (found == attachments.end())
            throw std::runtime_error("Geometry source attachment was not requested.");
        input.format = ssr_format_name(pal::geometry_format_class(*found));
        return input;
    }
    // A released slot keeps its descriptor; a reused one is another target's.
    const RenderTargetRecord& record = engine.render_targets.at(target.value);
    input.samples = static_cast<double>(record.samples);
    if (record.has_color && !record.swapchain && record.has_format)
        input.format = ssr_format_name(record.format);
    return input;
}

/**
 * An input with its texture as the canvas's present size builds it. A geometry
 * task's attachments follow its scene's surface, as a canvas-sized target does.
 */
template <class Built>
upstream::SsrInput ssr_input(const Engine& engine, const SceneState* scene,
                             const RenderTextureRef& texture, Built&& built) {
    upstream::SsrInput input = ssr_input_descriptor(engine, texture);
    const RenderTargetHandle target = ssr_input_target(engine, texture);
    input.built = built(texture, target);
    if (!input.built)
        return input;
    std::pair<std::uint32_t, std::uint32_t> extent;
    if (target.value == invalid_handle) {
        RenderTargetRecord surface;
        if (scene)
            surface.surface_canvas = scene->surface_canvas;
        extent = pal::surface_target_extent(engine, surface,
                                            static_cast<std::uint32_t>(engine.options.width),
                                            static_cast<std::uint32_t>(engine.options.height));
    } else {
        extent = pal::render_target_extent(engine, target);
        if (handle_at(engine.render_targets, target).mipmapped)
            input.mips = pal::render_target_mip_level_count(extent.first, extent.second);
    }
    input.width = extent.first;
    input.height = extent.second;
    return input;
}

template <class Built>
upstream::SsrInputs ssr_inputs(const Engine& engine, const FrameTaskRecord& task, Built&& built) {
    const SceneState* scene = task.source_scene.get();
    const SsrTaskOptions& options = task.ssr;
    const DepthPyramidRecord& pyramid = handle_at(engine.depth_pyramids, options.depth_pyramid);
    return {.source = ssr_input(engine, scene, options.source_texture, built),
            .normal = ssr_input(engine, scene, options.normal_texture, built),
            .reflectivity = ssr_input(engine, scene, options.reflectivity_texture, built),
            .pyramid_format =
                pyramid.reduce == DepthPyramidReduce::nearest_farthest ? "rg32float" : "r32float",
            .pyramid_width = static_cast<double>(pyramid.width),
            .pyramid_height = static_cast<double>(pyramid.height),
            .pyramid_built = pyramid.built};
}

void validate_ssr_controls(const Engine& engine, const SsrTaskOptions& options) {
    upstream::validate_ssr_controls(options, handle_at(engine.cameras, options.camera).viewport);
}

/** `prepare()` of either task: its inputs, and the reduced resolution's scale. */
template <class Built>
void validate_ssr_inputs(const Engine& engine, const FrameTaskRecord& task, bool tracing,
                         Built&& built) {
    if (task.kind == FrameTaskKind::ssr) {
        validate_ssr_controls(engine, task.ssr);
        upstream::validate_ssr_live_inputs(task.ssr, tracing, ssr_inputs(engine, task, built));
        static_cast<void>(upstream::ssr_resolution_scale(task.ssr));
        return;
    }
    const FrameTaskRecord& reflections =
        handle_at(engine.frame_tasks, task.ssr_composite.reflections_task);
    const auto input = [&](const RenderTextureRef& texture) {
        return ssr_input(engine, reflections.source_scene.get(), texture, built);
    };
    RenderTextureRef output;
    output.target = reflections.ssr.output_target;
    const upstream::SsrInput color = input(task.ssr_composite.color_texture);
    upstream::validate_ssr_composite_inputs(
        task.ssr_composite, color,
        {color, input(task.ssr_composite.specular_texture), input(reflections.ssr.normal_texture),
         input(reflections.ssr.reflectivity_texture), input(output)});
}

/** The colour target both tasks write, at `source`'s extent. */
RenderTargetHandle create_ssr_output(Engine& engine, const RenderTextureRef& source) {
    RenderTargetOptions output;
    output.format = TextureFormatClass::rgba16_float;
    output.has_format = true;
    output.scale_source = source.target;
    return create_render_target(engine, output);
}

} // namespace

TaskHandle create_ssr_task(Engine& engine, Scene& scene, SsrTaskOptions options) {
    FrameTaskRecord task;
    task.kind = FrameTaskKind::ssr;
    task.source_scene = scene.state;
    validate_ssr_controls(engine, options);
    task.ssr = std::move(options);
    const auto unbuilt = [](const RenderTextureRef&, RenderTargetHandle) { return false; };
    upstream::validate_ssr_descriptors(task.ssr, ssr_inputs(engine, task, unbuilt));
    task.ssr.output_target = create_ssr_output(engine, task.ssr.source_texture);
    return append_frame_task(engine, std::move(task));
}

TaskHandle create_ssr_composite_task(Engine& engine, Scene&, SsrCompositeTaskOptions options) {
    upstream::validate_ssr_composite_descriptors(
        options, ssr_input_descriptor(engine, options.color_texture),
        ssr_input_descriptor(engine, options.specular_texture));
    options.output_target = create_ssr_output(engine, options.color_texture);
    FrameTaskRecord task;
    task.kind = FrameTaskKind::ssr_composite;
    task.ssr_composite = std::move(options);
    return append_frame_task(engine, std::move(task));
}

void record_ssr_inputs(Engine& engine, const Scene& scene, TaskHandle handle) {
    ensure_canvas_box(engine);
    // Whether `builds` accepts a task recorded before this one: one of a
    // registered scene's, or an earlier one of this scene's.
    const auto recorded = [&](const auto& builds) {
        const auto any = [&](const std::vector<TaskHandle>& tasks) {
            for (const TaskHandle each : tasks) {
                if (each == handle)
                    return false;
                if (builds(each, handle_at(engine.frame_tasks, each)))
                    return true;
            }
            return false;
        };
        return any(scene.frame_passes()) ||
               std::any_of(engine.scenes().begin(), engine.scenes().end(),
                           [&](const auto& other) { return other && any(other->frame_passes()); });
    };
    const auto built = [&](const RenderTextureRef& texture, RenderTargetHandle target) {
        if (target.value == invalid_handle)
            return recorded(
                [&](TaskHandle each, const FrameTaskRecord&) { return each == texture.task; });
        const RenderTargetRecord* record = handle_find(engine.render_targets, target);
        if (!record || record->retired)
            return false;
        if (record->swapchain || record->allocation != TargetAllocation::record)
            return render_target_allocated(*record);
        return recorded([&](TaskHandle, const FrameTaskRecord& task) {
            if (task.kind == FrameTaskKind::render && task.render.shared_target)
                return false;
            bool written = false;
            pal::visit_task_targets(
                task, [](RenderTargetHandle) {},
                [&](RenderTargetHandle each) { written = written || each == target; });
            return written;
        });
    };
    validate_ssr_inputs(engine, handle_at(engine.frame_tasks, handle), false, built);
}

void pal::validate_ssr_frame(Engine& engine, const FrameTaskRecord& task) {
    ensure_canvas_box(engine);
    if (task.kind == FrameTaskKind::ssr_composite)
        upstream::validate_ssr_composite_strength(task.ssr_composite);
    validate_ssr_inputs(engine, task, task.ssr.enabled,
                        [&](const RenderTextureRef& texture, RenderTargetHandle target) {
                            if (target.value == invalid_handle)
                                return handle_find(engine.frame_tasks, texture.task) != nullptr;
                            const RenderTargetRecord* record =
                                handle_find(engine.render_targets, target);
                            return record && render_target_allocated(*record);
                        });
}

} // namespace bbl
#endif

#if BBLITE_PBR_VARIANTS > 0
namespace bbl {
std::uint32_t pinned_pbr_material_features(const Engine& engine, MaterialHandle material) {
    const auto row = pal::pinned_pbr_material_row(engine, material);
    if (!row.refusal.empty())
        throw std::runtime_error("PBR material features: " + row.refusal + ".");
    const std::uint32_t features = upstream::pbr_variant_material_features[row.index];
    if (features == std::numeric_limits<std::uint32_t>::max())
        throw std::runtime_error("PBR material features: material " + std::to_string(row.index) +
                                 " has no composed colour variant.");
    return features;
}
} // namespace bbl
#else
namespace bbl {
std::uint32_t pinned_pbr_material_features(const Engine&, MaterialHandle) {
    throw std::runtime_error(
        "PBR material features: a PBR material in a build with no composed variants.");
}
} // namespace bbl
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_THIN_INSTANCES
namespace bbl {
void write_gpu_buffer(Engine& engine, const GpuBufferWrite& write) {
    pal::source_gpu_device(engine).write_buffer(write.buffer, write.buffer_offset, write.data,
                                                write.data_offset, write.size);
}
} // namespace bbl
#endif
