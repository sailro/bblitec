// Dawn light-cookie texture array, blit/mipmap copier, and uniform buffer.
// SDL_GPU's twin is pal_sdl_gpu_scene_light_cookie.cpp; backend-neutral CPU
// packing and layer deduplication live in pal_gpu_light_cookie.hpp.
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
    bool srgb = false;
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

void allocate_dawn_cookie_array(DawnState& state, DawnTexture& out_texture,
                                DawnTextureView& out_array_view, DawnBuffer& out_blit_params,
                                std::uint32_t resolution, std::uint32_t capacity) {
    const std::uint32_t size = (std::max)(1u, resolution);
    const std::uint32_t layers = (std::max)(1u, capacity);
    const std::uint32_t mips = size > 1u ? kLightCookieMipLevels : 1u;

    WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    desc.label = string_view("light-cookies");
    desc.dimension = WGPUTextureDimension_2D;
    desc.size = {size, size, layers};
    desc.format = WGPUTextureFormat_RGBA8UnormSrgb;
    desc.mipLevelCount = mips;
    desc.sampleCount = 1;
    desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_RenderAttachment;
    out_texture = DawnTexture{wgpuDeviceCreateTexture(state.device, &desc)};
    if (!out_texture)
        dawn_error("wgpuDeviceCreateTexture light-cookies");

    WGPUTextureViewDescriptor vdesc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    vdesc.dimension = WGPUTextureViewDimension_2DArray;
    vdesc.format = WGPUTextureFormat_RGBA8UnormSrgb;
    vdesc.baseMipLevel = 0;
    vdesc.mipLevelCount = mips;
    vdesc.baseArrayLayer = 0;
    vdesc.arrayLayerCount = layers;
    out_array_view = DawnTextureView{create_dawn_texture_view(out_texture, &vdesc)};

    WGPUBufferDescriptor bdesc = WGPU_BUFFER_DESCRIPTOR_INIT;
    bdesc.label = string_view("light-cookie-blit");
    bdesc.size = static_cast<std::uint64_t>(layers) * 256u;
    bdesc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    out_blit_params = DawnBuffer{wgpuDeviceCreateBuffer(state.device, &bdesc)};
    if (!out_blit_params)
        dawn_error("wgpuDeviceCreateBuffer light-cookie-blit");
}

} // namespace

struct DawnLightCookieState {
    DawnSampler cookie_sampler{};
    DawnSampler blit_sampler{};
    DawnTexture array_texture{};
    DawnTextureView array_view{};
    DawnBuffer uniform_buffer{};
    DawnBuffer blit_params{};
    DawnRenderPipeline blit_pipeline{};
    std::vector<DawnCachedCookieSource> source_cache{};
    std::vector<DawnTexture> retired_arrays{};
    std::uint64_t generation = 1;
    LightCookieCpuState cpu{};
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

        allocate_dawn_cookie_array(state, owned->array_texture, owned->array_view,
                                   owned->blit_params, 1u, 1u);

        const std::array<std::uint8_t, kLightCookieUboBytes> zeros{};
        owned->uniform_buffer = DawnBuffer{create_buffer(
            state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, zeros.data(), zeros.size())};
        state.light_cookies = std::move(owned);
    }
    return *state.light_cookies;
}

std::pair<WGPUTextureView, bool> resolve_dawn_cookie_source(DawnState& state,
                                                            DawnLightCookieState& lcs,
                                                            const StoredTexture& source) {
    if (const auto* render = std::get_if<RenderTexture>(&source)) {
        if (render->source &&
            render->source->reference.source == RenderTextureSource::render_target &&
            render->source->reference.target.value < state.render_targets.size()) {
            const auto& rt = handle_at(state.render_targets, render->source->reference.target);
            const bool is_srgb = rt.color_format == WGPUTextureFormat_RGBA8UnormSrgb ||
                                 rt.color_format == WGPUTextureFormat_BGRA8UnormSrgb;
            return {rt.color_view, is_srgb};
        }
        return {state.white_view, false};
    }

    for (const auto& cached : lcs.source_cache) {
        if (stored_texture_same_source(cached.spec, source)) {
            return {cached.view.get(), cached.srgb};
        }
    }

    DawnCachedCookieSource entry{};
    entry.spec = source;
    std::uint32_t mips = 1u;
    if (const auto* file = std::get_if<FileTexture>(&source)) {
        entry.srgb = !file->data.compressed.mips.empty()
                         ? file->data.compressed.format.ends_with("-srgb")
                         : file->data.srgb;
        entry.texture = DawnTexture{upload_material_texture(state, file->data, file->data.srgb,
                                                            {255, 255, 255, 255}, mips)};
    } else if (const auto* pixels = std::get_if<PixelsTexture>(&source)) {
        const TextureData td = pixels_texture_data(*pixels);
        entry.srgb = pixels->srgb;
        entry.texture = DawnTexture{
            upload_material_texture(state, td, pixels->srgb, {255, 255, 255, 255}, mips)};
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
        entry.texture =
            DawnTexture{upload_material_texture(state, td, false, {255, 255, 255, 255}, mips)};
    } else {
        return {state.white_view, false};
    }

    entry.view = DawnTextureView{create_dawn_texture_view(entry.texture, nullptr)};
    WGPUTextureView raw = entry.view.get();
    const bool srgb = entry.srgb;
    lcs.source_cache.push_back(std::move(entry));
    return {raw, srgb};
}

} // namespace

void prepare_light_cookies(DawnState& state, const Engine& engine, const Scene& scene,
                           WGPUCommandEncoder encoder) {
    DawnLightCookieState& lcs = ensure_light_cookie_state(state);
    lcs.retired_arrays.clear();

    const auto is_srgb = [&](const StoredTexture& tex) -> bool {
        return resolve_dawn_cookie_source(state, lcs, tex).second;
    };
    const LightCookieUpdateResult upd = lcs.cpu.update(engine, scene, is_srgb);

    if (upd.needs_realloc) {
        if (lcs.array_texture) {
            lcs.retired_arrays.push_back(std::move(lcs.array_texture));
        }
        allocate_dawn_cookie_array(state, lcs.array_texture, lcs.array_view, lcs.blit_params,
                                   lcs.cpu.allocated_resolution, upd.required_capacity);
        ++lcs.generation;
    }

    if (!upd.layers_to_copy.empty()) {
        if (!lcs.blit_pipeline) {
            lcs.blit_pipeline = create_dawn_light_cookie_blit_pipeline(state);
        }
        DawnBindGroupLayout bgl{wgpuRenderPipelineGetBindGroupLayout(lcs.blit_pipeline, 0)};
        for (const std::uint32_t layer_idx : upd.layers_to_copy) {
            auto& layer_opt = lcs.cpu.layers[layer_idx];
            if (!layer_opt)
                continue;
            const auto [src_view, src_srgb] =
                resolve_dawn_cookie_source(state, lcs, layer_opt->texture);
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
            const std::uint64_t offset = static_cast<std::uint64_t>(layer_idx) * 256u;
            DawnGpuDevice{state.queue}.write_buffer(lcs.blit_params, offset, params.data(),
                                                    sizeof(params));

            WGPUBindGroupEntry e0 = WGPU_BIND_GROUP_ENTRY_INIT;
            e0.binding = 0;
            e0.buffer = lcs.blit_params;
            e0.offset = offset;
            e0.size = sizeof(params);
            const std::array<WGPUBindGroupEntry, 3> entries{
                e0,
                dawn_texture_view_entry(1, src_view ? src_view : state.white_view),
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
            DawnTextureView dst_view{create_dawn_texture_view(lcs.array_texture, &dst_vdesc)};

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

            if (lcs.cpu.allocated_resolution > 1u) {
                record_mipmaps(state.device, state.mips, encoder, lcs.array_texture,
                               WGPUTextureFormat_RGBA8UnormSrgb, kLightCookieMipLevels, layer_idx);
            }
            layer_opt->copied = true;
        }
    }

    if (upd.ubo_changed) {
        DawnGpuDevice{state.queue}.write_buffer(lcs.uniform_buffer, 0, lcs.cpu.ubo_bytes.data(),
                                                lcs.cpu.ubo_bytes.size());
    }
}

std::pair<WGPUTextureView, WGPUSampler> light_cookie_active_texture(DawnState& state) {
    DawnLightCookieState& lcs = ensure_light_cookie_state(state);
    return {lcs.array_view.get(), lcs.cookie_sampler.get()};
}

WGPUBuffer light_cookie_active_uniform_buffer(DawnState& state) {
    DawnLightCookieState& lcs = ensure_light_cookie_state(state);
    return lcs.uniform_buffer.get();
}

std::uint64_t light_cookie_active_generation(DawnState& state) {
    DawnLightCookieState& lcs = ensure_light_cookie_state(state);
    return lcs.generation;
}

} // namespace dawn_scene
} // namespace bbl::pal

#endif
