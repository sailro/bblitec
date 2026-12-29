#pragma once

#include <bblite/runtime.hpp>
#include <SDL3/SDL_gpu.h>
#include "pal_sdl_gpu_indexed_draw.hpp"
#include "pal_sdl_gpu_writes.hpp"

#include <array>
#include <cstring>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

namespace bbl::pal {

/** Ordinary blocks are snapshots; the source scene block is queue-owned. */
struct PreparedSdlUniform {
    std::vector<std::uint8_t> snapshot{};
    std::shared_ptr<PersistentSceneUniforms> source{};

    [[nodiscard]] const void* data() const noexcept {
        return source ? static_cast<const void*>(source->drawn.data()) : snapshot.data();
    }
    [[nodiscard]] std::size_t size() const noexcept {
        return source ? source->drawn.size() * sizeof(float) : snapshot.size();
    }
};

/** Resolve and validate every block before any later logical hook runs. */
template <class Resolve>
std::vector<PreparedSdlUniform>
prepare_sdl_gpu_uniforms(const std::vector<std::string>& names, Resolve&& resolve,
                         const std::shared_ptr<PersistentSceneUniforms>& source) {
    std::vector<PreparedSdlUniform> prepared;
    prepared.reserve(names.size());
    for (std::size_t slot = 0; slot < names.size(); ++slot) {
        const auto block = resolve(names[slot], slot);
        if (!block.data)
            throw std::runtime_error("Temporal draw declares an unmapped uniform block '" +
                                     names[slot] + "'.");
        PreparedSdlUniform uniform;
        if (names[slot] == "scene") {
            if (!source || source->drawn.size() * sizeof(float) != block.bytes) {
                throw std::runtime_error(
                    "Temporal draw scene block does not match its retained source UBO.");
            }
            uniform.source = source;
        } else {
            uniform.snapshot.resize(block.bytes);
            std::memcpy(uniform.snapshot.data(), block.data, block.bytes);
        }
        prepared.push_back(std::move(uniform));
    }
    return prepared;
}

/** All resource lookups and numeric writers finished before this packet exists. */
struct PreparedSdlDraw {
    SDL_GPUGraphicsPipeline* pipeline = nullptr;
    std::vector<PreparedSdlUniform> vertex_uniforms{}, fragment_uniforms{};
    std::vector<SDL_GPUTextureSamplerBinding> vertex_textures{}, fragment_textures{};
    std::vector<SDL_GPUBuffer*> vertex_storage{}, fragment_storage{};
    std::vector<SDL_GPUBufferBinding> vertex_buffers{};
    SDL_GPUBufferBinding indices{};
    SDL_GPUIndexElementSize index_element_size = SDL_GPU_INDEXELEMENTSIZE_32BIT;
    SDL_GPUBuffer* indirect_args = nullptr;
    GpuHandle instance_owner{}, instance_color_owner{}, thin_draw_args{};
    Uint32 index_count = 0;
    Uint32 instance_count = 1;
};

/** A renderable's own draws, encoded where the queued pass orders them. */
using PreparedSdlEncode = std::function<void(SDL_GPUCommandBuffer*, SDL_GPURenderPass*)>;
using PreparedSdlPassDraw = std::variant<PreparedSdlDraw, PreparedSdlEncode>;

/** The scene block a queued pass binds, from the uniforms its task retains. */
inline upstream::SceneUniforms retained_scene_block(const PersistentSceneUniforms& uniforms) {
    upstream::SceneUniforms block{};
    if (uniforms.drawn.size() * sizeof(float) != sizeof(block))
        throw std::runtime_error("Temporal scene uniforms do not match their pinned block layout.");
    std::memcpy(&block, uniforms.drawn.data(), sizeof(block));
    return block;
}

struct PreparedSdlScenePass {
    /** Absent for a depth-only pass. */
    std::optional<SDL_GPUColorTargetInfo> target{};
    std::optional<SDL_GPUDepthStencilTargetInfo> depth{};
    /** The R32 copy a depth-only pass refreshes after it (`encode_metal_depth_copy`). */
    SDL_GPUTexture* depth_copy = nullptr;
    std::optional<PixelViewport> viewport{};
    std::vector<PreparedSdlPassDraw> draws{};
};

inline void encode_sdl_gpu_prepared_draw(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* pass,
                                         const PreparedSdlDraw& draw) {
    SDL_BindGPUGraphicsPipeline(pass, draw.pipeline);
    for (std::size_t slot = 0; slot < draw.vertex_uniforms.size(); ++slot) {
        const auto& block = draw.vertex_uniforms[slot];
        SdlGpuWriteDevice{}.write_vertex_uniform(command, static_cast<Uint32>(slot), block.data(),
                                                 static_cast<Uint32>(block.size()));
    }
    for (std::size_t slot = 0; slot < draw.fragment_uniforms.size(); ++slot) {
        const auto& block = draw.fragment_uniforms[slot];
        SdlGpuWriteDevice{}.write_fragment_uniform(command, static_cast<Uint32>(slot), block.data(),
                                                   static_cast<Uint32>(block.size()));
    }
    if (!draw.vertex_textures.empty())
        SDL_BindGPUVertexSamplers(pass, 0, draw.vertex_textures.data(),
                                  static_cast<Uint32>(draw.vertex_textures.size()));
    if (!draw.fragment_textures.empty())
        SDL_BindGPUFragmentSamplers(pass, 0, draw.fragment_textures.data(),
                                    static_cast<Uint32>(draw.fragment_textures.size()));
    if (!draw.vertex_storage.empty())
        SDL_BindGPUVertexStorageBuffers(pass, 0, draw.vertex_storage.data(),
                                        static_cast<Uint32>(draw.vertex_storage.size()));
    if (!draw.fragment_storage.empty())
        SDL_BindGPUFragmentStorageBuffers(pass, 0, draw.fragment_storage.data(),
                                          static_cast<Uint32>(draw.fragment_storage.size()));
    SDL_BindGPUVertexBuffers(pass, 0, draw.vertex_buffers.data(),
                             static_cast<Uint32>(draw.vertex_buffers.size()));
    SDL_BindGPUIndexBuffer(pass, &draw.indices, draw.index_element_size);
    encode_sdl_gpu_indexed_draw(pass, draw.index_count, draw.instance_count, draw.indirect_args);
}

} // namespace bbl::pal
