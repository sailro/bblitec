// Dawn light-cookie texture array, blit/mipmap copier, and uniform buffer.
// SDL_GPU's twin is pal_sdl_gpu_scene_light_cookie.cpp; the backend-neutral state
// of each scene's cookies lives in pal_gpu_light_cookie.hpp.
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/light_cookies.hpp>

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER && BBLITE_LIGHT_COOKIES

#include "pal_dawn_scene.hpp"
#include "pal_gpu_light_cookie.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace dawn_scene {

namespace {

struct DawnCachedCookieSource {
    StoredTexture spec{};
    DawnTexture texture{};
    DawnTextureView view{};
};

DawnRenderPipeline create_dawn_light_cookie_blit_pipeline(DawnState& state) {
    DawnShaderModule mod{load_wgsl_module(state, "light-cookie-blit.frag")};
    WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
    target.format = WGPUTextureFormat_RGBA8UnormSrgb;
    target.writeMask = WGPUColorWriteMask_All;

    WGPUFragmentState frag = WGPU_FRAGMENT_STATE_INIT;
    frag.module = mod;
    frag.entryPoint = string_view("fs");
    frag.targetCount = 1;
    frag.targets = &target;

    WGPURenderPipelineDescriptor desc = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    desc.label = string_view("light-cookie-blit");
    desc.vertex.module = mod;
    desc.vertex.entryPoint = string_view("vs");
    desc.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    desc.multisample.count = 1;
    desc.multisample.mask = 0xFFFFFFFFu;
    desc.fragment = &frag;
    DawnRenderPipeline pipe{wgpuDeviceCreateRenderPipeline(state.device, &desc)};
    if (!pipe)
        dawn_error("wgpuDeviceCreateRenderPipeline light-cookie-blit");
    return pipe;
}

} // namespace

/** One scene's cookies: the pin keeps this state on `scene._lightCookies`. */
struct DawnLightCookieScene {
    DawnTexture array_texture{};
    DawnTextureView array_view{};
    DawnBuffer uniform_buffer{};
    DawnBuffer blit_params{};
    std::vector<DawnTexture> retired_arrays{};
    /** Of `array_view` and `uniform_buffer`, unique across the scenes of a device. */
    std::uint32_t generation = 0;
    LightCookieCpuState cpu{};
};

struct DawnLightCookieState {
    DawnSampler cookie_sampler{};
    DawnSampler blit_sampler{};
    DawnRenderPipeline blit_pipeline{};
    std::vector<DawnCachedCookieSource> source_cache{};
    std::uint32_t allocations = 0;
    PassBlocks<DawnLightCookieScene> scenes{};
};

void release_dawn_light_cookie_state(DawnLightCookieState* ptr) noexcept { delete ptr; }

namespace {

DawnLightCookieState& ensure_light_cookie_state(DawnState& state) {
    if (!state.light_cookies) {
        auto owned = std::unique_ptr<DawnLightCookieState, void (*)(DawnLightCookieState*)>(
            new DawnLightCookieState{}, &release_dawn_light_cookie_state);

        WGPUSamplerDescriptor cs = WGPU_SAMPLER_DESCRIPTOR_INIT;
        cs.addressModeU = WGPUAddressMode_ClampToEdge;
        cs.addressModeV = WGPUAddressMode_ClampToEdge;
        cs.addressModeW = WGPUAddressMode_ClampToEdge;
        cs.magFilter = WGPUFilterMode_Linear;
        cs.minFilter = WGPUFilterMode_Linear;
        cs.mipmapFilter = WGPUMipmapFilterMode_Linear;
        cs.maxAnisotropy = 4;
        owned->cookie_sampler = DawnSampler{wgpuDeviceCreateSampler(state.device, &cs)};
        if (!owned->cookie_sampler)
            dawn_error("wgpuDeviceCreateSampler light-cookie");

        WGPUSamplerDescriptor bs = WGPU_SAMPLER_DESCRIPTOR_INIT;
        bs.addressModeU = WGPUAddressMode_ClampToEdge;
        bs.addressModeV = WGPUAddressMode_ClampToEdge;
        bs.addressModeW = WGPUAddressMode_ClampToEdge;
        bs.magFilter = WGPUFilterMode_Linear;
        bs.minFilter = WGPUFilterMode_Linear;
        bs.mipmapFilter = WGPUMipmapFilterMode_Linear;
        owned->blit_sampler = DawnSampler{wgpuDeviceCreateSampler(state.device, &bs)};
        if (!owned->blit_sampler)
            dawn_error("wgpuDeviceCreateSampler light-cookie-blit");

        state.light_cookies = std::move(owned);
    }
    return *state.light_cookies;
}

void allocate_dawn_cookie_array(DawnState& state, DawnLightCookieScene& cookies) {
    const std::uint32_t size = cookies.cpu.resolution();
    const std::uint32_t layers = (std::max)(1u, cookies.cpu.capacity);
    const std::uint32_t mips = size > 1u ? light_cookie_mip_levels : 1u;
    if (cookies.array_texture)
        cookies.retired_arrays.push_back(std::move(cookies.array_texture));

    WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    desc.label = string_view("light-cookies");
    desc.dimension = WGPUTextureDimension_2D;
    desc.size = {size, size, layers};
    desc.format = WGPUTextureFormat_RGBA8UnormSrgb;
    desc.mipLevelCount = mips;
    desc.sampleCount = 1;
    desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_RenderAttachment;
    cookies.array_texture = DawnTexture{wgpuDeviceCreateTexture(state.device, &desc)};
    if (!cookies.array_texture)
        dawn_error("wgpuDeviceCreateTexture light-cookies");

    WGPUTextureViewDescriptor vdesc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    vdesc.dimension = WGPUTextureViewDimension_2DArray;
    vdesc.format = WGPUTextureFormat_RGBA8UnormSrgb;
    vdesc.baseMipLevel = 0;
    vdesc.mipLevelCount = mips;
    vdesc.baseArrayLayer = 0;
    vdesc.arrayLayerCount = layers;
    cookies.array_view = DawnTextureView{create_dawn_texture_view(cookies.array_texture, &vdesc)};
    cookies.generation = ++state.light_cookies->allocations;

    if (!cookies.cpu.capacity)
        return;
    WGPUBufferDescriptor bdesc = WGPU_BUFFER_DESCRIPTOR_INIT;
    bdesc.label = string_view("light-cookie-blit");
    bdesc.size = static_cast<std::uint64_t>(layers) * 256u;
    bdesc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    cookies.blit_params = DawnBuffer{wgpuDeviceCreateBuffer(state.device, &bdesc)};
    if (!cookies.blit_params)
        dawn_error("wgpuDeviceCreateBuffer light-cookie-blit");
}

/** `scene`'s cookies, first as the 1x1 array and zero block a scene without one binds. */
DawnLightCookieScene& light_cookie_scene(DawnState& state, const Scene& scene) {
    DawnLightCookieScene& cookies = ensure_light_cookie_state(state).scenes.scene(scene);
    if (cookies.array_texture)
        return cookies;
    allocate_dawn_cookie_array(state, cookies);
    cookies.uniform_buffer =
        DawnBuffer{create_buffer(state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst,
                                 cookies.cpu.ubo_bytes.data(), cookies.cpu.ubo_bytes.size())};
    return cookies;
}

LightCookieBacking dawn_cookie_backing(const DawnState& state, const StoredTexture& source) {
    const auto handle = light_cookie_render_target(source);
    if (!handle)
        return {0, light_cookie_source_srgb(source)};
    const auto& target = handle_at(state.render_targets, *handle);
    return {target.allocation, target.color_format == WGPUTextureFormat_RGBA8UnormSrgb ||
                                   target.color_format == WGPUTextureFormat_BGRA8UnormSrgb};
}

WGPUTextureView dawn_cookie_source(DawnState& state, const StoredTexture& source) {
    if (const auto handle = light_cookie_render_target(source)) {
        const WGPUTextureView view = handle_at(state.render_targets, *handle).color_view;
        if (!view)
            throw std::runtime_error("A light cookie's render target has no colour texture.");
        return view;
    }
    auto& cache = state.light_cookies->source_cache;
    for (const auto& cached : cache)
        if (stored_texture_same_source(cached.spec, source))
            return cached.view.get();
    const TextureData pixels = light_cookie_source_pixels(source);
    std::uint32_t mips = 1u;
    DawnTexture texture{
        upload_material_texture(state, pixels, pixels.srgb, {255, 255, 255, 255}, mips)};
    DawnTextureView view{create_dawn_texture_view(texture, nullptr)};
    cache.push_back({source, std::move(texture), std::move(view)});
    return cache.back().view.get();
}

} // namespace

void prepare_light_cookies(DawnState& state, const Engine& engine, const Scene& scene,
                           WGPUCommandEncoder encoder) {
    if (!scene.state->light_cookies_enabled)
        return;
    DawnLightCookieScene& cookies = light_cookie_scene(state, scene);
    DawnLightCookieState& lcs = *state.light_cookies;
    cookies.retired_arrays.clear();
    const LightCookieUpdateResult upd =
        cookies.cpu.update(engine, scene, [&](const StoredTexture& source) {
            return dawn_cookie_backing(state, source);
        });
    if (upd.needs_realloc)
        allocate_dawn_cookie_array(state, cookies);

    if (!upd.layers_to_copy.empty()) {
        if (!lcs.blit_pipeline) {
            lcs.blit_pipeline = create_dawn_light_cookie_blit_pipeline(state);
        }
        DawnBindGroupLayout bgl{wgpuRenderPipelineGetBindGroupLayout(lcs.blit_pipeline, 0)};
        for (const std::uint32_t layer_idx : upd.layers_to_copy) {
            LightCookieLayer& layer = *cookies.cpu.layers[layer_idx];
            const std::array<float, 8> params = light_cookie_blit_params(layer);
            const std::uint64_t offset = static_cast<std::uint64_t>(layer_idx) * 256u;
            DawnGpuDevice{state.queue}.write_buffer(cookies.blit_params, offset, params.data(),
                                                    sizeof(params));

            WGPUBindGroupEntry e0 = WGPU_BIND_GROUP_ENTRY_INIT;
            e0.binding = 0;
            e0.buffer = cookies.blit_params;
            e0.offset = offset;
            e0.size = sizeof(params);
            const std::array<WGPUBindGroupEntry, 3> entries{
                e0,
                dawn_texture_view_entry(1, dawn_cookie_source(state, layer.texture)),
                dawn_sampler_entry(2, lcs.blit_sampler),
            };
            WGPUBindGroupDescriptor bg_desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
            bg_desc.layout = bgl;
            bg_desc.entryCount = entries.size();
            bg_desc.entries = entries.data();
            DawnBindGroup bg{wgpuDeviceCreateBindGroup(state.device, &bg_desc)};

            WGPUTextureViewDescriptor dst_vdesc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
            dst_vdesc.dimension = WGPUTextureViewDimension_2D;
            dst_vdesc.format = WGPUTextureFormat_RGBA8UnormSrgb;
            dst_vdesc.baseMipLevel = 0;
            dst_vdesc.mipLevelCount = 1;
            dst_vdesc.baseArrayLayer = layer_idx;
            dst_vdesc.arrayLayerCount = 1;
            DawnTextureView dst_view{create_dawn_texture_view(cookies.array_texture, &dst_vdesc)};

            WGPURenderPassColorAttachment att = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
            att.view = dst_view;
            att.loadOp = WGPULoadOp_Clear;
            att.storeOp = WGPUStoreOp_Store;
            att.clearValue = {1.0, 1.0, 1.0, 1.0};
            WGPURenderPassDescriptor rp = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            rp.label = string_view("light-cookie-copy");
            rp.colorAttachmentCount = 1;
            rp.colorAttachments = &att;
            DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &rp)};
            wgpuRenderPassEncoderSetPipeline(pass, lcs.blit_pipeline);
            wgpuRenderPassEncoderSetBindGroup(pass, 0, bg, 0, nullptr);
            wgpuRenderPassEncoderDraw(pass, 3, 1, 0, 0);
            wgpuRenderPassEncoderEnd(pass);
            pass.reset();

            record_mipmaps(state.device, state.mips, encoder, cookies.array_texture,
                           WGPUTextureFormat_RGBA8UnormSrgb, light_cookie_mip_levels, layer_idx);
            layer.copied = true;
        }
    }

    if (upd.ubo_changed) {
        DawnGpuDevice{state.queue}.write_buffer(
            cookies.uniform_buffer, 0, cookies.cpu.ubo_bytes.data(), cookies.cpu.ubo_bytes.size());
    }
}

std::pair<WGPUTextureView, WGPUSampler> light_cookie_texture(DawnState& state, const Scene& scene) {
    const WGPUTextureView array = light_cookie_scene(state, scene).array_view.get();
    return {array, state.light_cookies->cookie_sampler.get()};
}

WGPUBuffer light_cookie_uniform_buffer(DawnState& state, const Scene& scene) {
    return light_cookie_scene(state, scene).uniform_buffer.get();
}

std::uint32_t light_cookie_generation(DawnState& state, const Scene& scene) {
    return light_cookie_scene(state, scene).generation;
}

LightCookieVersions light_cookie_versions(DawnState& state, const Scene& scene) {
    const LightCookieCpuState& cpu = light_cookie_scene(state, scene).cpu;
    return {cpu.data_version, cpu.structure_version};
}

} // namespace dawn_scene
} // namespace bbl::pal

#endif
