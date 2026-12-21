// SDL_GPU light-cookie texture array, blit/mipmap copier, and uniform buffer.
// Dawn's twin is pal_dawn_scene_light_cookie.cpp; backend-neutral CPU packing
// and layer deduplication live in pal_gpu_light_cookie.hpp.
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/light_cookies.hpp>

#if BBLITE_HAS_PBR_RENDERER && BBLITE_LIGHT_COOKIES

#include "pal_gpu_light_cookie.hpp"
#include "pal_sdl_gpu_pinned_program.hpp"
#include "pal_sdl_gpu_scene.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace sdl_scene {

namespace {

struct SdlLightCookieBlitProgram {
    PinnedStageSlots fragment_slots{};
    OwnedSdlPipeline pipeline{};
};

struct SdlCachedCookieSource {
    StoredTexture spec{};
    OwnedSdlTexture texture{};
    bool srgb = false;
};

SdlLightCookieBlitProgram build_sdl_light_cookie_blit(SDL_GPUDevice* device) {
    const ScopedSdlLazyPsoBuild lazy_pso_track;
    SdlLightCookieBlitProgram prog{};
    const PinnedStageSlots vertex_slots = read_pinned_stage_slots("light-cookie-blit.vert");
    prog.fragment_slots = read_pinned_stage_slots("light-cookie-blit.frag");
    auto vs =
        load_shader(device, "light-cookie-blit.vert", SDL_GPU_SHADERSTAGE_VERTEX, vertex_slots);
    auto fs = load_shader(device, "light-cookie-blit.frag", SDL_GPU_SHADERSTAGE_FRAGMENT,
                          prog.fragment_slots);

    SDL_GPUColorTargetDescription target{};
    target.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB;
    target.blend_state.enable_blend = false;
    target.blend_state.color_write_mask = SDL_GPU_COLORCOMPONENT_R | SDL_GPU_COLORCOMPONENT_G |
                                          SDL_GPU_COLORCOMPONENT_B | SDL_GPU_COLORCOMPONENT_A;

    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vs.get();
    info.fragment_shader = fs.get();
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.multisample_state.sample_count = SDL_GPU_SAMPLECOUNT_1;
    info.target_info.color_target_descriptions = &target;
    info.target_info.num_color_targets = 1;
    prog.pipeline = OwnedSdlPipeline{SDL_CreateGPUGraphicsPipeline(device, &info), {device}};
    if (!prog.pipeline) {
        gpu_error("SDL_CreateGPUGraphicsPipeline light-cookie-blit");
    }
    return prog;
}

OwnedSdlTexture create_sdl_cookie_array(SDL_GPUDevice* device, std::uint32_t resolution,
                                        std::uint32_t capacity) {
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_2D_ARRAY;
    info.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB;
    info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;
    info.width = (std::max)(1u, resolution);
    info.height = (std::max)(1u, resolution);
    info.layer_count_or_depth = (std::max)(1u, capacity);
    info.num_levels = resolution > 1u ? kLightCookieMipLevels : 1u;
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture tex{SDL_CreateGPUTexture(device, &info), {device}};
    if (!tex) {
        gpu_error("SDL_CreateGPUTexture light-cookies");
    }
    return tex;
}

void upload_sdl_cookie_ubo(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command, SDL_GPUBuffer* dst,
                           const void* data, Uint32 size) {
    SDL_GPUTransferBufferCreateInfo tb_info{};
    tb_info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
    tb_info.size = size;
    OwnedSdlTransfer tb{SDL_CreateGPUTransferBuffer(device, &tb_info), {device}};
    if (!tb)
        gpu_error("SDL_CreateGPUTransferBuffer light-cookie");
    void* mapped = SDL_MapGPUTransferBuffer(device, tb.get(), false);
    if (!mapped)
        gpu_error("SDL_MapGPUTransferBuffer light-cookie");
    std::memcpy(mapped, data, size);
    SDL_UnmapGPUTransferBuffer(device, tb.get());
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    if (!copy)
        gpu_error("SDL_BeginGPUCopyPass light-cookie");
    const SDL_GPUTransferBufferLocation src{tb.get(), 0};
    const SDL_GPUBufferRegion region{dst, 0, size};
    SDL_UploadToGPUBuffer(copy, &src, &region, false);
    copy.end();
}

} // namespace

struct GpuLightCookieState {
    OwnedSdlSampler cookie_sampler{};
    OwnedSdlSampler blit_sampler{};
    OwnedSdlTexture fallback_white{};
    OwnedSdlTexture array_texture{};
    OwnedSdlBuffer uniform_buffer{};
    std::optional<SdlLightCookieBlitProgram> blit_program{};
    std::vector<SdlCachedCookieSource> source_cache{};
    std::vector<OwnedSdlTexture> retired_arrays{};
    LightCookieCpuState cpu{};
};

void release_sdl_light_cookie_state(GpuLightCookieState* ptr) noexcept { delete ptr; }

namespace {

GpuLightCookieState& ensure_light_cookie_state(GpuState& state) {
    if (!state.light_cookies) {
        auto owned = std::unique_ptr<GpuLightCookieState, void (*)(GpuLightCookieState*)>(
            new GpuLightCookieState{}, &release_sdl_light_cookie_state);

        SDL_GPUSamplerCreateInfo cs{};
        cs.min_filter = SDL_GPU_FILTER_LINEAR;
        cs.mag_filter = SDL_GPU_FILTER_LINEAR;
        cs.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_LINEAR;
        cs.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        cs.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        cs.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        cs.enable_anisotropy = true;
        cs.max_anisotropy = 4.0f;
        cs.max_lod = 1000.0f;
        owned->cookie_sampler =
            OwnedSdlSampler{SDL_CreateGPUSampler(state.device, &cs), {state.device}};
        if (!owned->cookie_sampler)
            gpu_error("SDL_CreateGPUSampler light-cookie");

        SDL_GPUSamplerCreateInfo bs{};
        bs.min_filter = SDL_GPU_FILTER_LINEAR;
        bs.mag_filter = SDL_GPU_FILTER_LINEAR;
        bs.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_LINEAR;
        bs.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        bs.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        bs.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        bs.max_lod = 1000.0f;
        owned->blit_sampler =
            OwnedSdlSampler{SDL_CreateGPUSampler(state.device, &bs), {state.device}};
        if (!owned->blit_sampler)
            gpu_error("SDL_CreateGPUSampler light-cookie-blit");

        owned->fallback_white = OwnedSdlTexture{
            upload_texture(state.device, TextureData{}, false, {255, 255, 255, 255}),
            {state.device}};
        owned->array_texture = create_sdl_cookie_array(state.device, 1u, 1u);
        SDL_GPUBufferCreateInfo buf_info{};
        buf_info.usage =
            SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ;
        buf_info.size = static_cast<Uint32>(kLightCookieUboBytes);
        owned->uniform_buffer =
            OwnedSdlBuffer{SDL_CreateGPUBuffer(state.device, &buf_info), {state.device}};
        if (!owned->uniform_buffer)
            gpu_error("SDL_CreateGPUBuffer light-cookie-uniforms");

        state.light_cookies = std::move(owned);
    }
    return *state.light_cookies;
}

std::pair<SDL_GPUTexture*, bool>
resolve_sdl_cookie_source(GpuState& state, GpuLightCookieState& lcs, const StoredTexture& source) {
    if (const auto* render = std::get_if<RenderTexture>(&source)) {
        if (render->source &&
            render->source->reference.source == RenderTextureSource::render_target &&
            render->source->reference.target.value < state.render_targets.size()) {
            const auto& rt = handle_at(state.render_targets, render->source->reference.target);
            SDL_GPUTexture* tex = rt.sampled_color ? rt.sampled_color : rt.color;
            const bool is_srgb = rt.color_format == SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB ||
                                 rt.color_format == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM_SRGB;
            return {tex, is_srgb};
        }
        return {lcs.fallback_white.get(), false};
    }

    for (const auto& cached : lcs.source_cache) {
        if (stored_texture_same_source(cached.spec, source)) {
            return {cached.texture.get(), cached.srgb};
        }
    }

    SdlCachedCookieSource entry{};
    entry.spec = source;
    if (const auto* file = std::get_if<FileTexture>(&source)) {
        entry.srgb = !file->data.compressed.mips.empty()
                         ? file->data.compressed.format.ends_with("-srgb")
                         : file->data.srgb;
        entry.texture = OwnedSdlTexture{
            upload_texture(state.device, file->data, file->data.srgb, {255, 255, 255, 255}),
            {state.device}};
    } else if (const auto* pixels = std::get_if<PixelsTexture>(&source)) {
        const TextureData td = pixels_texture_data(*pixels);
        entry.srgb = pixels->srgb;
        entry.texture = OwnedSdlTexture{
            upload_texture(state.device, td, pixels->srgb, {255, 255, 255, 255}), {state.device}};
    } else if (const auto* solid = std::get_if<SolidTexture>(&source)) {
        TextureData td{};
        td.rgba_width = 1;
        td.rgba_height = 1;
        const auto clamp_u8 = [](float c) -> std::uint8_t {
            return static_cast<std::uint8_t>(std::clamp(std::lround(c * 255.0f), 0l, 255l));
        };
        td.bytes = SharedTextureBytes::Storage{clamp_u8(solid->color.r), clamp_u8(solid->color.g),
                                               clamp_u8(solid->color.b), clamp_u8(solid->color.a)};
        entry.srgb = false;
        entry.texture = OwnedSdlTexture{
            upload_texture(state.device, td, false, {255, 255, 255, 255}), {state.device}};
    } else {
        return {lcs.fallback_white.get(), false};
    }

    SDL_GPUTexture* raw = entry.texture.get();
    const bool srgb = entry.srgb;
    lcs.source_cache.push_back(std::move(entry));
    return {raw, srgb};
}

} // namespace

void prepare_light_cookie_pipeline_jobs(GpuState& state, const Engine& engine,
                                        const std::vector<std::shared_ptr<Scene>>& scenes,
                                        std::vector<std::function<void()>>& jobs,
                                        bool include_disabled) {
    bool any_cookie = false;
    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene || !scene->state)
            continue;
        for (const LightCookieHandle handle : scene->state->light_cookies) {
            if (handle.value < engine.light_cookies.size() &&
                (include_disabled || engine.light_cookies[handle.value].active)) {
                any_cookie = true;
                break;
            }
        }
        if (any_cookie)
            break;
    }
    if (!any_cookie)
        return;

    // Create samplers, 1x1 fallback, and uniform buffer on the render thread before worker jobs.
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    if (!lcs.blit_program) {
        SDL_GPUDevice* device = state.device;
        GpuLightCookieState* lcs_ptr = &lcs;
        jobs.emplace_back(
            [device, lcs_ptr] { lcs_ptr->blit_program = build_sdl_light_cookie_blit(device); });
    }
}

void prewarm_light_cookie_resources(GpuState& state, const Engine& engine, const Scene& scene) {
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    // The first frame's update over a copy: it uploads each cookie's source through
    // `is_srgb` and names the array that update asks for, while the kept state still
    // sees every layer as new and copies it on its own frame.
    LightCookieCpuState probe = lcs.cpu;
    LightCookieUpdateResult upd{};
    try {
        upd = probe.update(engine, scene, [&](const StoredTexture& tex) {
            return resolve_sdl_cookie_source(state, lcs, tex).second;
        });
    } catch (const std::runtime_error&) {
        // A cookie the update refuses is its frame's to report, with that frame's values.
        return;
    }
    if (!upd.needs_realloc)
        return;
    // `ensure_light_cookie_state` already made the single 1x1 layer.
    if (probe.allocated_resolution > 1u || upd.required_capacity > 1u)
        lcs.array_texture = create_sdl_cookie_array(state.device, probe.allocated_resolution,
                                                    upd.required_capacity);
    lcs.cpu.allocated_capacity = probe.allocated_capacity;
    lcs.cpu.allocated_resolution = probe.allocated_resolution;
    ++lcs.cpu.structure_version;
}

void prepare_light_cookies(GpuState& state, const Engine& engine, const Scene& scene,
                           SDL_GPUCommandBuffer* command) {
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    lcs.retired_arrays.clear();

    const auto is_srgb = [&](const StoredTexture& tex) -> bool {
        return resolve_sdl_cookie_source(state, lcs, tex).second;
    };
    const LightCookieUpdateResult upd = lcs.cpu.update(engine, scene, is_srgb);

    if (upd.needs_realloc) {
        if (lcs.array_texture) {
            lcs.retired_arrays.push_back(std::move(lcs.array_texture));
        }
        lcs.array_texture = create_sdl_cookie_array(state.device, lcs.cpu.allocated_resolution,
                                                    upd.required_capacity);
    }

    if (!upd.layers_to_copy.empty()) {
        if (!lcs.blit_program) {
            lcs.blit_program = build_sdl_light_cookie_blit(state.device);
        }
        for (const std::uint32_t layer_idx : upd.layers_to_copy) {
            auto& layer_opt = lcs.cpu.layers[layer_idx];
            if (!layer_opt)
                continue;
            const auto [src_tex, src_srgb] =
                resolve_sdl_cookie_source(state, lcs, layer_opt->texture);
            static_cast<void>(src_srgb);
            const std::array<float, 8> params{
                static_cast<float>(layer_opt->uv_rect[0]),
                static_cast<float>(layer_opt->uv_rect[1]),
                static_cast<float>(layer_opt->uv_rect[2]),
                static_cast<float>(layer_opt->uv_rect[3]),
                layer_opt->invert_y ? 1.0f : 0.0f,
                layer_opt->gamma ? 1.0f : 0.0f,
                0.0f,
                0.0f,
            };
            SDL_PushGPUFragmentUniformData(command, 0, params.data(),
                                           static_cast<Uint32>(sizeof(params)));

            SDL_GPUColorTargetInfo color_target{};
            color_target.texture = lcs.array_texture.get();
            color_target.layer_or_depth_plane = layer_idx;
            color_target.mip_level = 0;
            color_target.load_op = SDL_GPU_LOADOP_CLEAR;
            color_target.store_op = SDL_GPU_STOREOP_STORE;
            color_target.clear_color = SDL_FColor{1.0f, 1.0f, 1.0f, 1.0f};
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass light-cookie-copy");
            SDL_BindGPUGraphicsPipeline(pass, lcs.blit_program->pipeline.get());
            const SDL_GPUTextureSamplerBinding samp{src_tex ? src_tex : lcs.fallback_white.get(),
                                                    lcs.blit_sampler.get()};
            SDL_BindGPUFragmentSamplers(pass, 0, &samp, 1);
            SDL_DrawGPUPrimitives(pass, 3, 1, 0, 0);
            pass.end();

            if (lcs.cpu.allocated_resolution > 1u) {
                for (Uint32 mip = 1; mip < kLightCookieMipLevels; ++mip) {
                    const Uint32 src_size = (std::max)(1u, kLightCookieResolution >> (mip - 1u));
                    const Uint32 dst_size = (std::max)(1u, kLightCookieResolution >> mip);
                    SDL_GPUBlitInfo blit{};
                    blit.source = SDL_GPUBlitRegion{
                        .texture = lcs.array_texture.get(),
                        .mip_level = mip - 1u,
                        .layer_or_depth_plane = layer_idx,
                        .x = 0,
                        .y = 0,
                        .w = src_size,
                        .h = src_size,
                    };
                    blit.destination = SDL_GPUBlitRegion{
                        .texture = lcs.array_texture.get(),
                        .mip_level = mip,
                        .layer_or_depth_plane = layer_idx,
                        .x = 0,
                        .y = 0,
                        .w = dst_size,
                        .h = dst_size,
                    };
                    blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
                    blit.flip_mode = SDL_FLIP_NONE;
                    blit.filter = SDL_GPU_FILTER_LINEAR;
                    SDL_BlitGPUTexture(command, &blit);
                }
            }
            layer_opt->copied = true;
        }
    }

    if (upd.ubo_changed) {
        upload_sdl_cookie_ubo(state.device, command, lcs.uniform_buffer.get(),
                              lcs.cpu.ubo_bytes.data(), static_cast<Uint32>(kLightCookieUboBytes));
    }
}

std::pair<SDL_GPUTexture*, SDL_GPUSampler*> light_cookie_active_texture(GpuState& state) {
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    return {lcs.array_texture.get(), lcs.cookie_sampler.get()};
}

SDL_GPUBuffer* light_cookie_active_uniform_buffer(GpuState& state) {
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    return lcs.uniform_buffer.get();
}

std::span<const std::byte> light_cookie_active_uniform_bytes(GpuState& state) {
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    return std::as_bytes(std::span{lcs.cpu.ubo_bytes});
}

} // namespace sdl_scene
} // namespace bbl::pal

#endif
