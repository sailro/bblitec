#pragma once
#include "pal_gpu_frame.hpp"
#include "pal_gpu_ui.hpp"
#include "pal_gpu_ui_filter.hpp"
#include "pal_ui_filter.hpp"
#include "pal_sdl_gpu_shared.hpp"

#include <deque>
#include <span>

namespace bbl::pal {

/**
 * Bounded pool of idle SDL_GPUTexture allocations keyed by geometry/format/usage.
 * Prevents repeated D3D12 CreateCommittedResource stalls when transient UI filter
 * layers or composite workspaces shift indices or appear/disappear between frames.
 */
struct SdlUiTexturePool {
    struct Entry {
        SDL_GPUTexture* texture = nullptr;
        std::uint32_t width = 0;
        std::uint32_t height = 0;
        SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
        SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;
        SDL_GPUTextureUsageFlags usage = 0;
        std::size_t bytes = 0;
        std::uint64_t last_used_frame = 0;
    };
    static constexpr std::uint64_t max_idle_frames = 1200;
    static constexpr std::uint64_t recent_protect_frames = 8;
    static constexpr std::size_t max_evictions_per_frame = 8;
    static constexpr std::size_t max_pooled_bytes = 128u * 1024u * 1024u;
    static constexpr std::size_t hard_cap_bytes = 256u * 1024u * 1024u;

    std::uint64_t frame_index = 0;
    std::size_t pooled_bytes = 0;
    std::size_t frame_hits = 0;
    std::size_t frame_misses = 0;
    std::size_t frame_evictions = 0;
    std::deque<Entry> entries;

    void reset_frame_stats() noexcept {
        frame_hits = 0;
        frame_misses = 0;
        frame_evictions = 0;
    }

    static std::size_t estimate_bytes(std::uint32_t w, std::uint32_t h, SDL_GPUTextureFormat f,
                                      SDL_GPUSampleCount samples) noexcept {
        return static_cast<std::size_t>(w) * h * SDL_GPUTextureFormatTexelBlockSize(f) *
               gpu_sample_count_value(samples);
    }

    SDL_GPUTexture* acquire(SDL_GPUDevice* device, std::uint32_t w, std::uint32_t h,
                            SDL_GPUTextureFormat f, SDL_GPUSampleCount samples,
                            SDL_GPUTextureUsageFlags usage, bool* reused = nullptr) {
        // Search MRU-first so recently recycled textures stay warm in D3D12 residency.
        for (auto rit = entries.rbegin(); rit != entries.rend(); ++rit) {
            if (rit->width == w && rit->height == h && rit->format == f &&
                rit->samples == samples && rit->usage == usage) {
                SDL_GPUTexture* tex = rit->texture;
                pooled_bytes -= rit->bytes;
                entries.erase(std::next(rit).base());
                ++frame_hits;
                if (reused)
                    *reused = true;
                return tex;
            }
        }
        ++frame_misses;
        if (reused)
            *reused = false;
        return create_frame_texture(device, f, samples, w, h, usage);
    }

    void recycle(SDL_GPUTexture* texture, std::uint32_t w, std::uint32_t h,
                 SDL_GPUTextureFormat f, SDL_GPUSampleCount samples,
                 SDL_GPUTextureUsageFlags usage) noexcept {
        if (!texture)
            return;
        const std::size_t bytes = estimate_bytes(w, h, f, samples);
        // Eviction happens in advance_frame() so transient frames avoid mid-frame D3D12
        // release storms while staying bounded under hard_cap_bytes.
        entries.push_back({texture, w, h, f, samples, usage, bytes, frame_index});
        pooled_bytes += bytes;
    }

    void advance_frame(SDL_GPUDevice* device) noexcept {
        ++frame_index;
        std::size_t released = 0;
        while (!entries.empty()) {
            const std::uint64_t age = frame_index - entries.front().last_used_frame;
            const bool over_hard_cap = pooled_bytes > hard_cap_bytes && age > 0;
            if (!over_hard_cap) {
                if (released >= max_evictions_per_frame)
                    break;
                if (age <= max_idle_frames &&
                    (pooled_bytes <= max_pooled_bytes || age <= recent_protect_frames))
                    break;
            }
            SDL_ReleaseGPUTexture(device, entries.front().texture);
            pooled_bytes -= entries.front().bytes;
            entries.pop_front();
            ++released;
            ++frame_evictions;
        }
    }

    void release_all(SDL_GPUDevice* device) noexcept {
        for (const Entry& entry : entries)
            SDL_ReleaseGPUTexture(device, entry.texture);
        entries.clear();
        pooled_bytes = 0;
        frame_index = 0;
        reset_frame_stats();
    }
};

inline SDL_GPUViewport sdl_ui_viewport(std::uint32_t width, std::uint32_t height) noexcept {
    return {0.0f, 0.0f, static_cast<float>(width), static_cast<float>(height), 0.0f, 1.0f};
}

struct UiFilterSdlResources {
    struct Texture {
        static constexpr SDL_GPUTextureUsageFlags default_usage =
            SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;
        SDL_GPUTexture* value = nullptr;
        std::uint32_t width = 0, height = 0;
        std::uint32_t backing_width = 0, backing_height = 0;
        SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
        float u_scale() const noexcept { return ui_backing_uv_scale(width, backing_width); }
        float v_scale() const noexcept { return ui_backing_uv_scale(height, backing_height); }
        void release(SDL_GPUDevice* device, SdlUiTexturePool* pool = nullptr) {
            if (value) {
                if (pool)
                    pool->recycle(value, backing_width, backing_height, format,
                                  SDL_GPU_SAMPLECOUNT_1, default_usage);
                else
                    SDL_ReleaseGPUTexture(device, value);
            }
            *this = {};
        }
        SDL_GPUTexture* ensure(SDL_GPUDevice* device, std::uint32_t w, std::uint32_t h,
                               SDL_GPUTextureFormat f, SdlUiTexturePool* pool = nullptr,
                               bool bucket = true, bool* allocated = nullptr) {
            const std::uint32_t bw = ui_backing_extent(w, bucket);
            const std::uint32_t bh = ui_backing_extent(h, bucket);
            bool fresh = false;
            if (!value || backing_width != bw || backing_height != bh || format != f) {
                release(device, pool);
                bool reused = false;
                value = pool ? pool->acquire(device, bw, bh, f, SDL_GPU_SAMPLECOUNT_1,
                                             default_usage, &reused)
                             : create_frame_texture(device, f, SDL_GPU_SAMPLECOUNT_1, bw, bh,
                                                    default_usage);
                fresh = !reused;
                backing_width = bw;
                backing_height = bh;
                format = f;
            }
            if (allocated)
                *allocated = fresh;
            width = w;
            height = h;
            return value;
        }
    };
    struct Layer {
        Texture texture;
        bool used = false;
    };
    using Workspace = UiFilterTargets<Texture>;
    SDL_GPUGraphicsPipeline* pipeline = nullptr;
    std::vector<Layer> layers;
    std::vector<Workspace> workspaces;
    SdlUiTexturePool pool;
    UiTargetProfile profile{"sdl_gpu"};

    void begin_frame() { begin_ui_filter_frame(layers); }
    void reset_layer(std::uint32_t id) { reset_ui_filter_layer(layers, id); }
    void release_layer(SDL_GPUDevice* device, std::uint32_t id) {
        if (id > 0 && id <= layers.size()) {
            layers[id - 1].texture.release(device, &pool);
            layers[id - 1].used = false;
        }
    }
    void finish_frame(SDL_GPUDevice* device, std::size_t count) {
        finish_ui_filter_frame(
            layers, workspaces, count, [&](Layer& layer) { layer.texture.release(device, &pool); },
            [&](Workspace& workspace) {
                workspace.release([&](Texture& texture) { texture.release(device, &pool); });
            });
        pool.advance_frame(device);
    }
    void release(SDL_GPUDevice* device) {
        release_ui_filter_pools(
            layers, workspaces, [&](Layer& layer) { layer.texture.release(device); },
            [&](Workspace& workspace) {
                workspace.release([&](Texture& texture) { texture.release(device); });
            });
        pool.release_all(device);
        if (pipeline)
            SDL_ReleaseGPUGraphicsPipeline(device, pipeline);
        *this = {};
    }
    SDL_GPUTexture* target(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                           SDL_GPUTexture* root, SDL_GPUTextureFormat format,
                           const UiRenderFrame& frame, std::uint32_t id) {
        if (id == 0)
            return root;
        auto& layer = resolve_ui_filter_layer(
            layers, frame, id,
            [&](Layer& candidate, std::uint32_t width, std::uint32_t height) {
                bool allocated = false;
                static_cast<void>(candidate.texture.ensure(device, width, height, format, &pool,
                                                           true, &allocated));
                if (allocated) {
                    profile.allocated("filter-layer", candidate.texture.backing_width,
                                      candidate.texture.backing_height, 1,
                                      SDL_GPUTextureFormatTexelBlockSize(format));
                }
            },
            [&](Layer& candidate) {
                SDL_GPUColorTargetInfo attachment{};
                attachment.texture = candidate.texture.value;
                attachment.load_op = SDL_GPU_LOADOP_CLEAR;
                attachment.store_op = SDL_GPU_STOREOP_STORE;
                SdlRenderPass pass{SDL_BeginGPURenderPass(command, &attachment, 1, nullptr)};
                if (!pass)
                    gpu_error("SDL_BeginGPURenderPass UI filter clear");
                pass.end();
            });
        return layer.texture.value;
    }
    void ensure_pipeline(SDL_GPUDevice* device) {
        if (pipeline)
            return;
        auto vertex =
            load_shader(device, "ui-filter.vert", SDL_GPU_SHADERSTAGE_VERTEX, 0, 0, "mainVertex");
        auto fragment = load_shader(device, "ui-filter.frag", SDL_GPU_SHADERSTAGE_FRAGMENT, 2, 1,
                                    "mainFragment");
        SDL_GPUColorTargetDescription target{};
        target.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
        SDL_GPUGraphicsPipelineCreateInfo info{};
        info.vertex_shader = vertex.get();
        info.fragment_shader = fragment.get();
        info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
        info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
        info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
        info.multisample_state.sample_count = SDL_GPU_SAMPLECOUNT_1;
        info.target_info.color_target_descriptions = &target;
        info.target_info.num_color_targets = 1;
        pipeline = create_sdl_gpu_graphics_pipeline(device, vertex, &info);
        if (!pipeline)
            gpu_error("SDL_CreateGPUGraphicsPipeline UI filter");
    }
};

inline void render_ui_composite_sdl_gpu(
    SDL_GPUDevice* device, SDL_GPUCommandBuffer* command, SDL_GPUTexture* root,
    SDL_GPUTextureFormat format, SDL_GPUBuffer* vertices, SDL_GPUBuffer* indices,
    SDL_GPUSampler* sampler, std::span<SDL_GPUGraphicsPipeline* const> composite_pipelines,
    UiFilterSdlResources& resources, const UiRenderFrame& frame, std::size_t index,
    std::span<const SDL_Rect> destination_scissors = {}) {
    const auto draw_composite_quad = [&](SDL_GPUTexture* destination,
                                         SDL_GPUTexture* sampled_texture,
                                         const UiLayerComposite& composite) {
        SDL_GPUColorTargetInfo attachment{};
        attachment.texture = destination;
        attachment.load_op = SDL_GPU_LOADOP_LOAD;
        attachment.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &attachment, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass UI filter composite");
        const SDL_GPUBufferBinding vertex_binding{vertices, 0}, index_binding{indices, 0};
        const SDL_GPUTextureSamplerBinding texture{sampled_texture, sampler};
        const auto destination_rect = ui_layer_target(frame, composite.destination).rect;
        const SDL_GPUViewport viewport =
            sdl_ui_viewport(static_cast<std::uint32_t>(destination_rect.width),
                            static_cast<std::uint32_t>(destination_rect.height));
        SDL_SetGPUViewport(pass, &viewport);
        const auto projection =
            ui_ortho_projection(static_cast<std::uint32_t>(destination_rect.width),
                                static_cast<std::uint32_t>(destination_rect.height));
        const std::array<float, 2> translation{0, 0};
        SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(), sizeof(projection));
        SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                 sizeof(translation));
        const auto draw_quad = [&] {
            for (auto pipeline : composite_pipelines) {
                SDL_BindGPUGraphicsPipeline(pass, pipeline);
                SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
                SDL_BindGPUIndexBuffer(pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_32BIT);
                SDL_BindGPUFragmentSamplers(pass, 0, &texture, 1);
                SDL_DrawGPUIndexedPrimitives(pass, composite.index_count, 1,
                                             composite.first_index, 0, 0);
            }
        };
        // Disjoint scissors: the quad lands once on each destination pixel they cover.
        if (destination_scissors.empty())
            draw_quad();
        for (const SDL_Rect& scissor : destination_scissors) {
            SDL_SetGPUScissor(pass, &scissor);
            draw_quad();
        }
        pass.end();
    };
    const auto& composite = frame.composites[index];
    if (!composite.index_count)
        return;
    // Pass-through composite of a matching bounded layer skips allocating/copying a snapshot.
    if (composite.filters.empty() && composite.blend != UiBlendMode::Difference &&
        composite.source != 0 && composite.source != composite.destination) {
        const auto source_rect = ui_layer_target(frame, composite.source).rect;
        if (source_rect.x == composite.left && source_rect.y == composite.top &&
            source_rect.width == static_cast<std::int32_t>(composite.width) &&
            source_rect.height == static_cast<std::int32_t>(composite.height)) {
            SDL_GPUTexture* source =
                resources.target(device, command, root, format, frame, composite.source);
            SDL_GPUTexture* destination =
                resources.target(device, command, root, format, frame, composite.destination);
            draw_composite_quad(destination, source, composite);
            return;
        }
    }
    execute_ui_filter_composite(
        resources.workspaces, frame, index,
        [&](std::uint32_t layer_id) {
            return resources.target(device, command, root, format, frame, layer_id);
        },
        [](UiFilterSdlResources::Workspace& workspace) -> auto& { return workspace; },
        [&](SDL_GPUTexture* source, UiFilterSdlResources::Texture& texture, const auto& comp,
            UiFilterCopyOrigin origin) {
            auto* snapshot =
                texture.ensure(device, comp.width, comp.height, format, &resources.pool);
            SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
            const SDL_GPUTextureLocation from{source, 0, 0, origin.x, origin.y, 0};
            const SDL_GPUTextureLocation to{snapshot, 0, 0, 0, 0, 0};
            SDL_CopyGPUTextureToTexture(copy, &from, &to, comp.width, comp.height, 1, false);
            copy.end();
        },
        [&] { resources.ensure_pipeline(device); },
        [&](UiFilterSdlResources::Workspace&,
            UiFilterTargets<UiFilterSdlResources::Texture>& textures, const auto& plan) {
            for (const auto& draw : plan.draws) {
                auto& output_tex = textures.output(draw);
                auto* output = output_tex.ensure(
                    device, draw.width, draw.height, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                    &resources.pool);
                const bool exact_backing = output_tex.backing_width == draw.width &&
                                           output_tex.backing_height == draw.height;
                SDL_GPUColorTargetInfo attachment{};
                attachment.texture = output;
                attachment.load_op =
                    exact_backing ? SDL_GPU_LOADOP_DONT_CARE : SDL_GPU_LOADOP_CLEAR;
                attachment.clear_color = SDL_FColor{0, 0, 0, 0};
                attachment.store_op = SDL_GPU_STOREOP_STORE;
                SdlRenderPass pass{SDL_BeginGPURenderPass(command, &attachment, 1, nullptr)};
                if (!pass)
                    gpu_error("SDL_BeginGPURenderPass UI filter");
                const SDL_GPUViewport viewport = sdl_ui_viewport(draw.width, draw.height);
                SDL_SetGPUViewport(pass, &viewport);
                SDL_BindGPUGraphicsPipeline(pass, resources.pipeline);
                const auto& input_tex = textures.get(draw.input);
                const auto& secondary_tex = textures.get(draw.secondary);
                const std::array<SDL_GPUTextureSamplerBinding, 2> bindings{
                    {{input_tex.value, sampler}, {secondary_tex.value, sampler}}};
                SDL_BindGPUFragmentSamplers(pass, 0, bindings.data(),
                                            static_cast<Uint32>(bindings.size()));
                UiFilterUniforms uniforms = draw.uniforms;
                uniforms.uv_scale = {input_tex.u_scale(), input_tex.v_scale(),
                                     secondary_tex.u_scale(), secondary_tex.v_scale()};
                SdlGpuWriteDevice{}.write_fragment_uniform(command, 0, &uniforms, sizeof(uniforms));
                SDL_DrawGPUPrimitives(pass, 3, 1, 0, 0);
                pass.end();
            }
        },
        [&](SDL_GPUTexture* destination, UiFilterTargets<UiFilterSdlResources::Texture>& textures,
            const auto& comp, const auto& plan) {
            draw_composite_quad(destination, textures.get(plan.result).value, comp);
        },
        [&](auto& target) { target.release(device, &resources.pool); });
    // Return transient workspace targets to the pool immediately so later composites
    // in the same frame reuse them instead of creating fresh committed resources.
    if (index < resources.workspaces.size()) {
        resources.workspaces[index].release([&](UiFilterSdlResources::Texture& target) {
            target.release(device, &resources.pool);
        });
    }
}

} // namespace bbl::pal
