// SDL_GPU light-cookie texture array, blit/mipmap copier, and uniform buffer.
// Dawn's twin is pal_dawn_scene_light_cookie.cpp; the backend-neutral state of
// each scene's cookies lives in pal_gpu_light_cookie.hpp.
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
};

SdlLightCookieBlitProgram build_sdl_light_cookie_blit(SDL_GPUDevice* device) {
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
    info.num_levels = resolution > 1u ? light_cookie_mip_levels : 1u;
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

/** One scene's cookies: the pin keeps this state on `scene._lightCookies`. */
struct GpuLightCookieScene {
    OwnedSdlTexture array_texture{};
    OwnedSdlBuffer uniform_buffer{};
    std::vector<OwnedSdlTexture> retired_arrays{};
    LightCookieCpuState cpu{};
};

struct GpuLightCookieState {
    OwnedSdlSampler cookie_sampler{};
    OwnedSdlSampler blit_sampler{};
    std::optional<SdlLightCookieBlitProgram> blit_program{};
    std::vector<SdlCachedCookieSource> source_cache{};
    PassBlocks<GpuLightCookieScene> scenes{};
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

        state.light_cookies = std::move(owned);
    }
    return *state.light_cookies;
}

/** `scene`'s cookies, first as the 1x1 array and zero block a scene without one binds. */
GpuLightCookieScene& light_cookie_scene(GpuState& state, const Scene& scene) {
    GpuLightCookieScene& cookies = ensure_light_cookie_state(state).scenes.scene(scene);
    if (cookies.array_texture)
        return cookies;
    cookies.array_texture = create_sdl_cookie_array(state.device, 1u, 1u);
    cookies.uniform_buffer =
        OwnedSdlBuffer{upload_buffer(state.device,
                                     SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ |
                                         SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ,
                                     cookies.cpu.ubo_bytes.data(), cookies.cpu.ubo_bytes.size()),
                       {state.device}};
    return cookies;
}

LightCookieBacking sdl_cookie_backing(const GpuState& state, const StoredTexture& source) {
    const auto handle = light_cookie_render_target(source);
    if (!handle)
        return {0, light_cookie_source_srgb(source)};
    const auto& target = handle_at(state.render_targets, *handle);
    return {target.allocation,
            target.color_format == SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB ||
                target.color_format == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM_SRGB};
}

SDL_GPUTexture* sdl_cookie_source(GpuState& state, const StoredTexture& source) {
    if (const auto handle = light_cookie_render_target(source)) {
        const auto& target = handle_at(state.render_targets, *handle);
        SDL_GPUTexture* const texture = target.sampled_color ? target.sampled_color : target.color;
        if (!texture)
            throw std::runtime_error("A light cookie's render target has no colour texture.");
        return texture;
    }
    auto& cache = ensure_light_cookie_state(state).source_cache;
    for (const auto& cached : cache)
        if (stored_texture_same_source(cached.spec, source))
            return cached.texture.get();
    const TextureData pixels = light_cookie_source_pixels(source);
    cache.push_back({source,
                     {upload_texture(state.device, pixels, pixels.srgb, {255, 255, 255, 255}),
                      {state.device}}});
    return cache.back().texture.get();
}

/** Sizes `cookies`' array for its layers, keeping the one a submitted frame may read. */
void allocate_sdl_cookie_layers(GpuState& state, GpuLightCookieScene& cookies) {
    cookies.retired_arrays.push_back(std::move(cookies.array_texture));
    cookies.array_texture =
        create_sdl_cookie_array(state.device, cookies.cpu.resolution(), cookies.cpu.capacity);
}

} // namespace

void prepare_light_cookie_pipeline_jobs(GpuState& state,
                                        const std::vector<std::shared_ptr<Scene>>& scenes,
                                        std::vector<std::function<void()>>& jobs) {
    if (std::none_of(scenes.begin(), scenes.end(), [](const std::shared_ptr<Scene>& scene) {
            return scene && scene->state && scene->state->light_cookies_enabled;
        }))
        return;
    // The samplers are created on the render thread before worker jobs.
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    if (!lcs.blit_program) {
        SDL_GPUDevice* device = state.device;
        GpuLightCookieState* lcs_ptr = &lcs;
        jobs.emplace_back(
            [device, lcs_ptr] { lcs_ptr->blit_program = build_sdl_light_cookie_blit(device); });
    }
}

void prewarm_light_cookie_resources(GpuState& state, const Engine& engine, const Scene& scene) {
    GpuLightCookieScene& cookies = light_cookie_scene(state, scene);
    // The first frame's update over a copy: it uploads each cookie's source and names the
    // array that update asks for, while the kept state still sees every layer as new and
    // copies it on its own frame.
    LightCookieCpuState probe = cookies.cpu;
    try {
        const LightCookieUpdateResult result =
            probe.update(engine, scene, [&](const StoredTexture& source) {
                if (!light_cookie_render_target(source))
                    static_cast<void>(sdl_cookie_source(state, source));
                return sdl_cookie_backing(state, source);
            });
        if (!result.needs_realloc)
            return;
    } catch (const std::runtime_error&) {
        // A cookie the update refuses is its frame's to report, with that frame's values.
        return;
    }
    cookies.cpu.capacity = probe.capacity;
    allocate_sdl_cookie_layers(state, cookies);
}

void prepare_light_cookies(GpuState& state, const Engine& engine, const Scene& scene,
                           SDL_GPUCommandBuffer* command) {
    if (!scene.state->light_cookies_enabled)
        return;
    GpuLightCookieState& lcs = ensure_light_cookie_state(state);
    GpuLightCookieScene& cookies = light_cookie_scene(state, scene);
    cookies.retired_arrays.clear();
    const LightCookieUpdateResult upd =
        cookies.cpu.update(engine, scene, [&](const StoredTexture& source) {
            return sdl_cookie_backing(state, source);
        });
    if (upd.needs_realloc)
        allocate_sdl_cookie_layers(state, cookies);

    if (!upd.layers_to_copy.empty()) {
        if (!lcs.blit_program) {
            lcs.blit_program = build_sdl_light_cookie_blit(state.device);
        }
        for (const std::uint32_t layer_idx : upd.layers_to_copy) {
            LightCookieLayer& layer = *cookies.cpu.layers[layer_idx];
            const std::array<float, 8> params = light_cookie_blit_params(layer);
            SDL_PushGPUFragmentUniformData(command, 0, params.data(),
                                           static_cast<Uint32>(sizeof(params)));

            SDL_GPUColorTargetInfo color_target{};
            color_target.texture = cookies.array_texture.get();
            color_target.layer_or_depth_plane = layer_idx;
            color_target.mip_level = 0;
            color_target.load_op = SDL_GPU_LOADOP_CLEAR;
            color_target.store_op = SDL_GPU_STOREOP_STORE;
            color_target.clear_color = SDL_FColor{1.0f, 1.0f, 1.0f, 1.0f};
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass light-cookie-copy");
            SDL_BindGPUGraphicsPipeline(pass, lcs.blit_program->pipeline.get());
            const SDL_GPUTextureSamplerBinding samp{sdl_cookie_source(state, layer.texture),
                                                    lcs.blit_sampler.get()};
            SDL_BindGPUFragmentSamplers(pass, 0, &samp, 1);
            SDL_DrawGPUPrimitives(pass, 3, 1, 0, 0);
            pass.end();

            for (Uint32 mip = 1; mip < light_cookie_mip_levels; ++mip) {
                const Uint32 src_size = cookies.cpu.resolution() >> (mip - 1u);
                const Uint32 dst_size = cookies.cpu.resolution() >> mip;
                SDL_GPUBlitInfo blit{};
                blit.source = SDL_GPUBlitRegion{
                    .texture = cookies.array_texture.get(),
                    .mip_level = mip - 1u,
                    .layer_or_depth_plane = layer_idx,
                    .x = 0,
                    .y = 0,
                    .w = src_size,
                    .h = src_size,
                };
                blit.destination = SDL_GPUBlitRegion{
                    .texture = cookies.array_texture.get(),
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
            layer.copied = true;
        }
    }

    if (upd.ubo_changed) {
        upload_sdl_cookie_ubo(state.device, command, cookies.uniform_buffer.get(),
                              cookies.cpu.ubo_bytes.data(),
                              static_cast<Uint32>(cookies.cpu.ubo_bytes.size()));
    }
}

std::pair<SDL_GPUTexture*, SDL_GPUSampler*> light_cookie_texture(GpuState& state,
                                                                 const Scene& scene) {
    SDL_GPUTexture* const array = light_cookie_scene(state, scene).array_texture.get();
    return {array, state.light_cookies->cookie_sampler.get()};
}

SDL_GPUBuffer* light_cookie_uniform_buffer(GpuState& state, const Scene& scene) {
    return light_cookie_scene(state, scene).uniform_buffer.get();
}

std::span<const std::byte> light_cookie_uniform_bytes(GpuState& state, const Scene& scene) {
    return std::as_bytes(std::span{light_cookie_scene(state, scene).cpu.ubo_bytes});
}

LightCookieVersions light_cookie_versions(GpuState& state, const Scene& scene) {
    const LightCookieCpuState& cpu = light_cookie_scene(state, scene).cpu;
    return {cpu.data_version, cpu.structure_version};
}

} // namespace sdl_scene
} // namespace bbl::pal

#endif
