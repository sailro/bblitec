// SDL_GPU scene textures: material, compressed, cube and environment
// uploads and the pinned backgrounds. Dawn's twin is
// pal_dawn_scene_textures.cpp.
#include "pal_gpu_common.hpp"
#include "pal_gpu_images.hpp"
#include "pal_gpu_textures.hpp"
#include <bblite/features/compute_textures.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/workers.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_native_workers.hpp>
#include <atomic>
#include <exception>
#include <memory>
#endif

#include "pal_sdl_gpu_scene.hpp"

namespace bbl::pal {
inline namespace sdl_scene {

#if BBLITE_HAS_PBR_RENDERER
SDL_GPUTextureFormat compressed_texture_format(std::string_view name) {
    switch (compressed_block_format(name)) {
#define BBLITE_SDL_COMPRESSED_FORMAT(id, text, sdl, dawn)                                          \
    case CompressedBlockFormat::id:                                                                \
        return SDL_GPU_TEXTUREFORMAT_##sdl;
        BBLITE_COMPRESSED_FORMATS(BBLITE_SDL_COMPRESSED_FORMAT)
#undef BBLITE_SDL_COMPRESSED_FORMAT
    }
    throw std::runtime_error("SDL_GPU has no compressed texture format for '" + std::string(name) +
                             "'.");
}

namespace {

/** A single-sample 2D texture's creation, the shape every material image takes. */
SDL_GPUTextureCreateInfo material_texture_info(SDL_GPUTextureFormat format,
                                               SDL_GPUTextureUsageFlags usage, Uint32 width,
                                               Uint32 height, Uint32 levels) {
    SDL_GPUTextureCreateInfo texture_info{};
    texture_info.type = SDL_GPU_TEXTURETYPE_2D;
    texture_info.format = format;
    texture_info.usage = usage;
    texture_info.width = width;
    texture_info.height = height;
    texture_info.layer_count_or_depth = 1;
    texture_info.num_levels = levels;
    texture_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    return texture_info;
}

SDL_GPUTextureCreateInfo float_texture_info(std::uint32_t width, std::uint32_t height) {
    return material_texture_info(SDL_GPU_TEXTUREFORMAT_R32G32B32A32_FLOAT,
                                 SDL_GPU_TEXTUREUSAGE_SAMPLER, width, height, 1);
}

SDL_GPUTextureCreateInfo compressed_texture_info(const CompressedTexture& compressed) {
    return material_texture_info(compressed_texture_format(compressed.format),
                                 SDL_GPU_TEXTUREUSAGE_SAMPLER, compressed.width,
                                 compressed.height, static_cast<Uint32>(compressed.mips.size()));
}

/** A decoded RGBA image's texture: a full mip chain, rendered into by its generation. */
SDL_GPUTextureCreateInfo decoded_image_texture_info(const DecodedImage& image, bool srgb) {
    const auto width = static_cast<std::uint32_t>(image.width);
    const auto height = static_cast<std::uint32_t>(image.height);
    return material_texture_info(
        srgb ? SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB : SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM,
        SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET, width, height,
        full_mip_chain(width, height));
}

/** The packaged compressed variant `device` samples; it queries the device, so never a worker. */
const CompressedTexture& supported_compressed_texture(SDL_GPUDevice* device,
                                                      const TextureData& texture_data) {
    return select_compressed_texture(texture_data, [&](std::string_view format) {
        return SDL_GPUTextureSupportsFormat(device, compressed_texture_format(format),
                                            SDL_GPU_TEXTURETYPE_2D, SDL_GPU_TEXTUREUSAGE_SAMPLER);
    });
}

} // namespace

SDL_GPUTexture* upload_compressed_texture(SDL_GPUDevice* device,
                                          const CompressedTexture& compressed) {
    const SDL_GPUTextureCreateInfo texture_info = compressed_texture_info(compressed);
    OwnedSdlTexture texture_owner{SDL_CreateGPUTexture(device, &texture_info), {device}};
    auto* texture = texture_owner.get();
    if (!texture)
        gpu_error("SDL_CreateGPUTexture compressed");

    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer");
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    std::vector<OwnedSdlTransfer> transfers;
    transfers.reserve(compressed.mips.size());
    const bool metal = SDL_strcmp(SDL_GetGPUDeviceDriver(device), "metal") == 0;
    for (std::size_t level = 0; level < compressed.mips.size(); ++level) {
        const CompressedMipLevel& mip = compressed.mips[level];
        const CompressedMipCopy& geometry = mip.copy;
        const SDL_GPUTextureRegion region{texture, static_cast<Uint32>(level), 0, 0, 0, 0, 0, 0, 1};
        SdlCopyTextureDestination destination{device,    copy,           region,
                                              transfers, geometry.width, geometry.height};
        SdlGpuWriteDevice{device}.write_texture(
            destination, mip.bytes, {},
            {metal ? mip.width : geometry.width, metal ? mip.height : geometry.height, 1});
    }
    copy.end();
    if (!command.submit()) {
        gpu_error("SDL_SubmitGPUCommandBuffer");
    }
    transfers.clear();
    return texture_owner.release();
}

SDL_GPUTexture* create_float_texture(SDL_GPUDevice* device, std::uint32_t width,
                                     std::uint32_t height, const char* label) {
    const SDL_GPUTextureCreateInfo texture_info = float_texture_info(width, height);
    SDL_GPUTexture* texture = SDL_CreateGPUTexture(device, &texture_info);
    if (!texture)
        gpu_error(label);
    return texture;
}

SDL_GPUTexture* upload_texture(SDL_GPUDevice* device, const TextureData& texture_data, bool srgb,
                               std::array<std::uint8_t, 4> fallback,
                               std::array<std::uint32_t, 2>* size) {
    if (const auto& texels = texture_data.float_texels) {
        if (size)
            *size = {texels->width, texels->height};
        OwnedSdlTexture texture{create_float_texture(device, texels->width, texels->height,
                                                     "SDL_CreateGPUTexture float material"),
                                {device}};
        upload_2d_texture_into(device, texture.get(), texels->rgba.data(),
                               texels->rgba.size() * sizeof(float), texels->width, texels->height,
                               "float material image");
        return texture.release();
    }
    // A compressed slot carries its own format and its own chain, so the
    // encoding flag has nothing to select: the container states which of
    // the two views its blocks decode through.
    if (!texture_data.compressed.mips.empty()) {
        const auto& compressed = supported_compressed_texture(device, texture_data);
        if (size)
            *size = {compressed.width, compressed.height};
        return upload_compressed_texture(device, compressed);
    }
    const DecodedImage image = decode_uploadable_image(texture_data, fallback);
    if (size)
        *size = {static_cast<std::uint32_t>(image.width), static_cast<std::uint32_t>(image.height)};
    const SDL_GPUTextureCreateInfo texture_info = decoded_image_texture_info(image, srgb);
    OwnedSdlTexture texture_owner{SDL_CreateGPUTexture(device, &texture_info), {device}};
    auto* texture = texture_owner.get();
    if (!texture)
        gpu_error("SDL_CreateGPUTexture");

    upload_2d_texture_into(device, texture, image.rgba.data(), image.rgba.size(),
                           texture_info.width, texture_info.height, "material image",
                           texture_info.num_levels);
    return texture_owner.release();
}

std::vector<OwnedSdlTexture>
upload_textures_batch(SDL_GPUDevice* device, std::span<const PreparedSceneTextureSource> sources) {
    std::vector<OwnedSdlTexture> results;
    results.reserve(sources.size());
    if (sources.empty())
        return results;

    constexpr std::size_t max_staged_bytes = 64u * 1024u * 1024u;
    // 512 bytes satisfies D3D12_TEXTURE_DATA_PLACEMENT_ALIGNMENT as well as Vulkan/Metal.
    constexpr std::size_t staging_alignment = 512u;
    const auto align_up = [](std::size_t value) -> std::size_t {
        return (value + staging_alignment - 1u) & ~(staging_alignment - 1u);
    };

    std::size_t initial_staging_bytes = 0;
    for (const PreparedSceneTextureSource& source : sources) {
        const TextureData& td = source.data;
        if (const auto& texels = td.float_texels) {
            initial_staging_bytes += align_up(texels->rgba.size() * sizeof(float));
        } else if (!td.compressed.mips.empty()) {
            for (const CompressedMipLevel& mip : td.compressed.mips)
                initial_staging_bytes += align_up(mip.bytes.size());
        } else if (source.decoded) {
            initial_staging_bytes += align_up(source.decoded->rgba.size());
        }
        if (initial_staging_bytes >= max_staged_bytes) {
            initial_staging_bytes = max_staged_bytes;
            break;
        }
    }

    OwnedSdlTransfer staging_transfer{nullptr, {device}};
    std::size_t staging_capacity = 0;
    std::uint8_t* staging_mapped = nullptr;
    std::size_t staging_cursor = 0;
#if BBLITE_WORKERS
    std::size_t staged_bytes = 0;
#endif
    struct UnmapGuard {
        SDL_GPUDevice* device;
        OwnedSdlTransfer& transfer;
        std::uint8_t*& mapped;
        ~UnmapGuard() {
            if (mapped && transfer) {
                SDL_UnmapGPUTransferBuffer(device, transfer.get());
                mapped = nullptr;
            }
        }
    } unmap_guard{device, staging_transfer, staging_mapped};

    struct PendingCopy {
        const void* bytes = nullptr;
        std::optional<DecodedImage> owned_decoded;
        std::size_t offset = 0;
        std::size_t byte_size = 0;
        SDL_GPUTextureRegion region{};
        Uint32 pixels_per_row = 0;
        Uint32 rows_per_layer = 0;
    };
    struct PendingMipmap {
        SDL_GPUTexture* texture;
        std::uint32_t width;
        std::uint32_t height;
        std::uint32_t levels;
    };
    std::vector<PendingCopy> pending_copies;
    std::vector<PendingMipmap> mipmaps;
    const bool metal = SDL_strcmp(SDL_GetGPUDeviceDriver(device), "metal") == 0;
    const auto flush_batch = [&]() {
        if (pending_copies.empty() && mipmaps.empty())
            return;
        if (!pending_copies.empty()) {
            staging_mapped = static_cast<std::uint8_t*>(
                SDL_MapGPUTransferBuffer(device, staging_transfer.get(), true));
            if (!staging_mapped)
                gpu_error("SDL_MapGPUTransferBuffer material texture batch");
            bool copied_parallel = false;
#if BBLITE_WORKERS
            constexpr std::size_t parallel_staging_min_bytes = 4u * 1024u * 1024u;
            constexpr std::size_t parallel_slice_bytes = 512u * 1024u;
            if (!detail::on_native_worker && staged_bytes >= parallel_staging_min_bytes) {
                struct CopySlice {
                    const std::uint8_t* src;
                    std::uint8_t* dst;
                    std::size_t size;
                };
                struct SharedStagingCopy {
                    std::vector<CopySlice> slices;
                    std::atomic<std::size_t> next{0};
                };
                auto shared = std::make_shared<SharedStagingCopy>();
                shared->slices.reserve(pending_copies.size());
                for (const PendingCopy& pending : pending_copies) {
                    const auto* src_base = static_cast<const std::uint8_t*>(
                        pending.owned_decoded ? pending.owned_decoded->rgba.data() : pending.bytes);
                    std::uint8_t* dst_base = staging_mapped + pending.offset;
                    for (std::size_t pos = 0; pos < pending.byte_size;
                         pos += parallel_slice_bytes) {
                        const std::size_t chunk =
                            std::min(parallel_slice_bytes, pending.byte_size - pos);
                        shared->slices.push_back(CopySlice{src_base + pos, dst_base + pos, chunk});
                    }
                }
                if (shared->slices.size() > 1u) {
                    const std::size_t worker_count =
                        std::min(shared->slices.size(), NativeWorkers::instance().capacity());
                    if (worker_count > 1u) {
                        const auto drain = [shared] {
                            for (;;) {
                                const std::size_t index =
                                    shared->next.fetch_add(1, std::memory_order_relaxed);
                                if (index >= shared->slices.size())
                                    break;
                                const CopySlice& slice = shared->slices[index];
                                std::memcpy(slice.dst, slice.src, slice.size);
                            }
                        };
                        const std::size_t helper_count = worker_count - 1u;
                        std::vector<NativeWork<void>> helpers;
                        helpers.reserve(helper_count);
                        std::exception_ptr first_error;
                        try {
                            for (std::size_t helper = 0; helper < helper_count; ++helper)
                                helpers.push_back(start_native_work(drain));
                            drain();
                        } catch (...) {
                            if (!first_error)
                                first_error = std::current_exception();
                        }
                        for (NativeWork<void>& work : helpers) {
                            try {
                                work.get();
                            } catch (...) {
                                if (!first_error)
                                    first_error = std::current_exception();
                            }
                        }
                        if (first_error)
                            std::rethrow_exception(first_error);
                        copied_parallel = true;
                    }
                }
            }
#endif
            if (!copied_parallel) {
                for (const PendingCopy& pending : pending_copies) {
                    const void* src =
                        pending.owned_decoded ? pending.owned_decoded->rgba.data() : pending.bytes;
                    std::memcpy(staging_mapped + pending.offset, src, pending.byte_size);
                }
            }
            SDL_UnmapGPUTransferBuffer(device, staging_transfer.get());
            staging_mapped = nullptr;
        }
        SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
        if (!command)
            gpu_error("SDL_AcquireGPUCommandBuffer material texture batch");
        if (!pending_copies.empty()) {
            SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
            if (!copy)
                gpu_error("SDL_BeginGPUCopyPass material texture batch");
            for (const PendingCopy& pending : pending_copies) {
                const SDL_GPUTextureTransferInfo transfer_source{
                    staging_transfer.get(), gpu_u32(pending.offset), pending.pixels_per_row,
                    pending.rows_per_layer};
                SDL_UploadToGPUTexture(copy, &transfer_source, &pending.region, false);
            }
            copy.end();
        }
        for (const PendingMipmap& pending : mipmaps) {
            generate_texture_mipmaps(device, command, pending.texture, pending.width,
                                     pending.height, pending.levels);
        }
        if (!command.submit())
            gpu_error("SDL_SubmitGPUCommandBuffer material texture batch");
        pending_copies.clear();
        mipmaps.clear();
        staging_cursor = 0;
#if BBLITE_WORKERS
        staged_bytes = 0;
#endif
    };

    const auto stage_and_upload = [&](const void* bytes, std::optional<DecodedImage> owned_decoded,
                                      std::size_t byte_size, const SDL_GPUTextureRegion& region,
                                      Uint32 pixels_per_row, Uint32 rows_per_layer) {
        if (byte_size == 0)
            return;
        std::size_t offset = align_up(staging_cursor);
        if (!staging_transfer || offset + byte_size > staging_capacity) {
            if (!pending_copies.empty())
                flush_batch();
            offset = 0;
            if (!staging_transfer || byte_size > staging_capacity) {
                const std::size_t new_capacity = align_up(
                    std::max(byte_size, std::max(initial_staging_bytes, staging_alignment)));
                SDL_GPUTransferBufferCreateInfo info{};
                info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
                info.size = gpu_u32(new_capacity);
                staging_transfer =
                    OwnedSdlTransfer{SDL_CreateGPUTransferBuffer(device, &info), {device}};
                if (!staging_transfer)
                    gpu_error("SDL_CreateGPUTransferBuffer material texture batch");
                staging_capacity = new_capacity;
            }
        }
        pending_copies.push_back(PendingCopy{bytes, std::move(owned_decoded), offset, byte_size,
                                             region, pixels_per_row, rows_per_layer});
        staging_cursor = offset + byte_size;
#if BBLITE_WORKERS
        staged_bytes += byte_size;
#endif
    };

    // One source's texture, resolved on the calling thread before it is created.
    struct TexturePlan {
        SDL_GPUTextureCreateInfo info{};
        const char* create_operation = "SDL_CreateGPUTexture";
        // The block-compressed variant the device samples, when the source packages one.
        const CompressedTexture* compressed = nullptr;
        // The image decoded here, when the source carries none.
        std::optional<DecodedImage> local_decoded;
    };
    const auto plan_texture = [device](const PreparedSceneTextureSource& source) {
        TexturePlan plan;
        const TextureData& texture_data = source.data;
        if (const auto& texels = texture_data.float_texels) {
            plan.info = float_texture_info(texels->width, texels->height);
            plan.create_operation = "SDL_CreateGPUTexture float material";
        } else if (!texture_data.compressed.mips.empty()) {
            plan.compressed = &supported_compressed_texture(device, texture_data);
            plan.info = compressed_texture_info(*plan.compressed);
            plan.create_operation = "SDL_CreateGPUTexture compressed";
        } else {
            if (!source.decoded)
                plan.local_decoded = decode_uploadable_image(texture_data, source.fallback);
            plan.info = decoded_image_texture_info(
                source.decoded ? *source.decoded : *plan.local_decoded, source.srgb);
        }
        return plan;
    };
    // The only step of a source that runs on a worker; `gpu_error` reads the failing thread's
    // own SDL error.
    const auto create_texture = [device](const TexturePlan& plan) {
        OwnedSdlTexture texture{SDL_CreateGPUTexture(device, &plan.info), {device}};
        if (!texture)
            gpu_error(plan.create_operation);
        return texture;
    };
    const auto stage_texture = [&](const PreparedSceneTextureSource& source, TexturePlan& plan,
                                   SDL_GPUTexture* texture) {
        if (const auto& texels = source.data.float_texels) {
            const SDL_GPUTextureRegion region{
                texture, 0, 0, 0, 0, 0, texels->width, texels->height, 1};
            stage_and_upload(texels->rgba.data(), std::nullopt,
                             texels->rgba.size() * sizeof(float), region, texels->width,
                             texels->height);
            return;
        }
        if (const CompressedTexture* compressed = plan.compressed) {
            for (std::size_t level = 0; level < compressed->mips.size(); ++level) {
                const CompressedMipLevel& mip = compressed->mips[level];
                const CompressedMipCopy& geometry = mip.copy;
                const Uint32 extent_w = metal ? mip.width : geometry.width;
                const Uint32 extent_h = metal ? mip.height : geometry.height;
                const SDL_GPUTextureRegion region{
                    texture, static_cast<Uint32>(level), 0, 0, 0, 0, extent_w, extent_h, 1};
                stage_and_upload(mip.bytes.data(), std::nullopt, mip.bytes.size(), region,
                                 geometry.width ? geometry.width : extent_w,
                                 geometry.height ? geometry.height : extent_h);
            }
            return;
        }
        const SDL_GPUTextureCreateInfo& texture_info = plan.info;
        const SDL_GPUTextureRegion region{
            texture, 0, 0, 0, 0, 0, texture_info.width, texture_info.height, 1};
        const std::size_t image_bytes =
            (source.decoded ? *source.decoded : *plan.local_decoded).rgba.size();
        const void* image_ptr = source.decoded ? source.decoded->rgba.data() : nullptr;
        stage_and_upload(image_ptr, std::move(plan.local_decoded), image_bytes, region,
                         texture_info.width, texture_info.height);
        if (texture_info.num_levels > 1) {
            mipmaps.push_back(
                {texture, texture_info.width, texture_info.height, texture_info.num_levels});
        }
    };

    // Every source's plan, once its textures were created ahead of the staging below.
    std::vector<TexturePlan> plans;
#if BBLITE_WORKERS
    // D3D12 commits a driver resource per texture and waits on the kernel for each, which a
    // scene's material images otherwise pay one after another. Its device creates resources
    // and views from any thread and SDL locks the descriptor pool they share; the other
    // backends keep the one-thread order below.
    constexpr std::size_t parallel_create_min_sources = 8u;
    if (!detail::on_native_worker && sources.size() >= parallel_create_min_sources &&
        SDL_strcmp(SDL_GetGPUDeviceDriver(device), "direct3d12") == 0) {
        const std::size_t worker_count =
            std::min({std::size_t{8}, NativeWorkers::instance().capacity(), sources.size()});
        if (worker_count > 1u) {
            plans.reserve(sources.size());
            for (const PreparedSceneTextureSource& source : sources)
                plans.push_back(plan_texture(source));
            // A failure leaves the textures already created to `results`, which releases them.
            results.resize(sources.size());
            struct SharedCreate {
                std::atomic<std::size_t> next{0};
                std::atomic<bool> failed{false};
            };
            auto shared = std::make_shared<SharedCreate>();
            const auto drain = [shared, create_texture,
                                planned = std::span<const TexturePlan>{plans},
                                created = std::span<OwnedSdlTexture>{results}] {
                while (!shared->failed.load(std::memory_order_relaxed)) {
                    const std::size_t index = shared->next.fetch_add(1, std::memory_order_relaxed);
                    if (index >= planned.size())
                        break;
                    try {
                        created[index] = create_texture(planned[index]);
                    } catch (...) {
                        shared->failed.store(true, std::memory_order_relaxed);
                        throw;
                    }
                }
            };
            const std::size_t helper_count = worker_count - 1u;
            std::vector<NativeWork<void>> helpers;
            helpers.reserve(helper_count);
            std::exception_ptr first_error;
            try {
                for (std::size_t helper = 0; helper < helper_count; ++helper)
                    helpers.push_back(start_native_work(drain));
                drain();
            } catch (...) {
                shared->failed.store(true, std::memory_order_relaxed);
                first_error = std::current_exception();
            }
            for (NativeWork<void>& work : helpers) {
                try {
                    work.get();
                } catch (...) {
                    if (!first_error)
                        first_error = std::current_exception();
                }
            }
            if (first_error)
                std::rethrow_exception(first_error);
        }
    }
#endif

    for (std::size_t source_index = 0; source_index < sources.size(); ++source_index) {
        const PreparedSceneTextureSource& source = sources[source_index];
        if (!plans.empty()) {
            stage_texture(source, plans[source_index], results[source_index].get());
            continue;
        }
        TexturePlan plan = plan_texture(source);
        OwnedSdlTexture texture = create_texture(plan);
        stage_texture(source, plan, texture.get());
        results.push_back(std::move(texture));
    }

    flush_batch();
    return results;
}

SDL_GPUTexture* upload_cube_texture(SDL_GPUDevice* device,
                                    const std::array<TextureData, 6>* texture_data) {
    std::array<DecodedImage, 6> images;
    int width = 1;
    int height = 1;
    for (std::size_t index = 0; index < images.size(); ++index) {
        if (texture_data && !(*texture_data)[index].bytes.empty()) {
            images[index] = decode_image(std::span<const std::uint8_t>{
                (*texture_data)[index].bytes.data(), (*texture_data)[index].bytes.size()});
        } else {
            images[index].width = 1;
            images[index].height = 1;
            images[index].rgba = {0, 0, 0, 255};
        }
        if (index == 0) {
            width = images[index].width;
            height = images[index].height;
        } else if (images[index].width != width || images[index].height != height) {
            throw std::runtime_error("Cube texture faces must have matching dimensions.");
        }
    }
    SDL_GPUTextureCreateInfo texture_info{};
    texture_info.type = SDL_GPU_TEXTURETYPE_CUBE;
    texture_info.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
    texture_info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    texture_info.width = static_cast<Uint32>(width);
    texture_info.height = static_cast<Uint32>(height);
    texture_info.layer_count_or_depth = 6;
    texture_info.num_levels =
        full_mip_chain(static_cast<std::uint32_t>(width), static_cast<std::uint32_t>(height));
    texture_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture texture_owner{SDL_CreateGPUTexture(device, &texture_info), {device}};
    auto* texture = texture_owner.get();
    if (!texture)
        gpu_error("SDL_CreateGPUTexture reflection cube");

    // The pinned recordMipmaps builds a cube's chain one face at a time, each
    // level sampled from the level above through a 2D view of that face. An
    // SDL blit from a cube source samples through a direction lookup that
    // filters across the face's edges, so each face's chain is built in a 2D
    // texture of its own and copied into its face.
    std::array<OwnedSdlTexture, 6> faces{};
    for (std::size_t index = 0; index < images.size(); ++index) {
        faces[index] = OwnedSdlTexture{
            upload_2d_texture(device, images[index].rgba.data(), images[index].rgba.size(),
                              texture_info.width, texture_info.height, texture_info.format,
                              "SDL_CreateGPUTexture reflection cube face", texture_info.num_levels),
            {device}};
    }
    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    if (!command) {
        gpu_error("SDL_AcquireGPUCommandBuffer reflection cube");
    }
    SdlCopyPass levels{SDL_BeginGPUCopyPass(command)};
    for (std::size_t index = 0; index < faces.size(); ++index) {
        for (Uint32 level = 0; level < texture_info.num_levels; ++level) {
            const SDL_GPUTextureLocation source{faces[index].get(), level, 0, 0, 0, 0};
            const SDL_GPUTextureLocation target{texture, level, static_cast<Uint32>(index),
                                                0,       0,     0};
            SDL_CopyGPUTextureToTexture(levels, &source, &target,
                                        std::max(1u, texture_info.width >> level),
                                        std::max(1u, texture_info.height >> level), 1, false);
        }
    }
    levels.end();
    if (!command.submit()) {
        gpu_error("SDL_SubmitGPUCommandBuffer reflection cube");
    }
    return texture_owner.release();
}

SDL_GPUTexture* upload_rgbd_texture(SDL_GPUDevice* device, const TextureData& texture_data) {
    int width = 0;
    int height = 0;
    const std::vector<std::uint16_t> pixels = decode_rgbd(texture_data, width, height);
    return upload_2d_texture(device, pixels.data(), pixels.size() * sizeof(std::uint16_t),
                             static_cast<std::uint32_t>(width), static_cast<std::uint32_t>(height),
                             SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT, "upload RGBD texture");
}

#if BBLITE_RECT_AREA_LIGHTS
std::array<SDL_GPUTexture*, 2> upload_area_light_ltc(SDL_GPUDevice* device,
                                                     const AreaLightLtcTables& tables) {
    // area-light-ltc.ts upload: one level, rgba16float, the raw half-float
    // words in the pin's extent and row pitch.
    const auto upload = [device, &tables](const std::vector<std::uint8_t>& table,
                                          const char* label) {
        return upload_2d_texture(device, table.data(), table.size(), tables.size, tables.size,
                                 SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT, label);
    };
    return {upload(tables.ltc1, "upload rect-area LTC1"),
            upload(tables.ltc2, "upload rect-area LTC2")};
}
#endif

#if BBLITE_RECT_AREA_EMISSION
namespace {
SDL_GPUTexture* create_area_light_texture(SDL_GPUDevice* device, const AreaLightImage& image,
                                          SDL_GPUTextureType type, std::uint32_t layers) {
    SDL_GPUTextureCreateInfo info{};
    info.type = type;
    info.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
    info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    info.width = image.size;
    info.height = image.size;
    info.layer_count_or_depth = layers;
    info.num_levels = image.levels;
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    SDL_GPUTexture* texture = SDL_CreateGPUTexture(device, &info);
    if (!texture)
        gpu_error("SDL_CreateGPUTexture rect-area emission");
    return texture;
}

// processAreaLightTexture's texture: rgba8unorm with the processed chain,
// uploaded once per device from its packaged levels, each at its offset in
// one transfer.
std::unique_ptr<GpuState::AreaLightImageGpu>
upload_area_light_image(SDL_GPUDevice* device, const std::shared_ptr<const AreaLightImage>& image) {
    const DecodedImage packed = decode_image(read_binary_file(image->path));
    OwnedSdlTexture texture{create_area_light_texture(device, *image, SDL_GPU_TEXTURETYPE_2D, 1),
                            {device}};
    SDL_GPUTransferBufferCreateInfo info{};
    info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
    info.size = gpu_u32(packed.rgba.size());
    OwnedSdlTransfer transfer{SDL_CreateGPUTransferBuffer(device, &info), {device}};
    if (!transfer)
        gpu_error("SDL_CreateGPUTransferBuffer rect-area emission");
    void* mapped = SDL_MapGPUTransferBuffer(device, transfer.get(), false);
    if (!mapped)
        gpu_error("SDL_MapGPUTransferBuffer rect-area emission");
    std::memcpy(mapped, packed.rgba.data(), packed.rgba.size());
    SDL_UnmapGPUTransferBuffer(device, transfer.get());
    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer rect-area emission");
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    for_each_area_light_image_level(
        *image, packed, [&](std::uint32_t level, std::uint32_t extent, std::size_t offset) {
            const SDL_GPUTextureTransferInfo source{transfer.get(), gpu_u32(offset), extent,
                                                    extent};
            const SDL_GPUTextureRegion region{texture.get(), level, 0, 0, 0, 0, extent, extent, 1};
            SDL_UploadToGPUTexture(copy, &source, &region, false);
        });
    copy.end();
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer rect-area emission");
    auto gpu = std::make_unique<GpuState::AreaLightImageGpu>();
    gpu->source = image;
    gpu->texture = texture.release();
    return gpu;
}

// area-light-emission.ts prepareAreaLightEmission: an rgba8unorm 2D array of
// the images' extent and level count, one layer per image, every level of
// every image copied in on the device (`copyTextureToTexture`), so a changed
// snapshot costs copies of the images already uploaded.
std::unique_ptr<GpuState::AreaLightEmissionGpu>
upload_area_light_emission(GpuState& state,
                           const std::shared_ptr<const AreaLightEmission>& emission) {
    std::vector<const GpuState::AreaLightImageGpu*> images;
    images.reserve(emission->layers.size());
    for (const std::shared_ptr<const AreaLightImage>& image : emission->layers)
        images.push_back(&cached_source_upload(
            state.area_light_images, image,
            [&state](const auto& source) { return upload_area_light_image(state.device, source); },
            [&state](const GpuState::AreaLightImageGpu& gpu) {
                SDL_ReleaseGPUTexture(state.device, gpu.texture);
            }));
    const AreaLightImage& first = *emission->layers.front();
    OwnedSdlTexture array{create_area_light_texture(state.device, first,
                                                    SDL_GPU_TEXTURETYPE_2D_ARRAY,
                                                    gpu_u32(emission->layers.size())),
                          {state.device}};
    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(state.device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer rect-area emission");
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    for (std::size_t layer = 0; layer < images.size(); ++layer) {
        for (std::uint32_t level = 0; level < first.levels; ++level) {
            const std::uint32_t extent = std::max(first.size >> level, 1u);
            const SDL_GPUTextureLocation source{images[layer]->texture, level, 0, 0, 0, 0};
            const SDL_GPUTextureLocation destination{array.get(), level, gpu_u32(layer), 0, 0, 0};
            SDL_CopyGPUTextureToTexture(copy, &source, &destination, extent, extent, 1, false);
        }
    }
    copy.end();
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer rect-area emission");
    auto gpu = std::make_unique<GpuState::AreaLightEmissionGpu>();
    gpu->source = emission;
    gpu->array = array.release();
    gpu->slots =
        upload_buffer(state.device, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                      emission->slots.data(), emission->slots.size() * sizeof(std::uint32_t));
    return gpu;
}

void release_area_light_array(SDL_GPUDevice* device, const GpuState::AreaLightEmissionGpu& gpu) {
    SDL_ReleaseGPUTexture(device, gpu.array);
    SDL_ReleaseGPUBuffer(device, gpu.slots);
}
} // namespace

void release_area_light_emission(GpuState& state) {
    for (const auto& gpu : state.area_light_emissions)
        release_area_light_array(state.device, *gpu);
    state.area_light_emissions.clear();
    for (const auto& gpu : state.area_light_images)
        SDL_ReleaseGPUTexture(state.device, gpu->texture);
    state.area_light_images.clear();
    state.area_light_emission = nullptr;
}

const GpuState::AreaLightEmissionGpu& area_light_emission_binding(const GpuState& state) {
    if (!state.area_light_emission)
        gpu_error("a textured rect-area variant draws in a scene whose packed lights carry no "
                  "processed image.");
    return *state.area_light_emission;
}
#endif

#if BBLITE_RECT_AREA_LIGHTS
void prepare_area_lighting(GpuState& state, const Scene& scene, const Engine& engine) {
#if BBLITE_RECT_AREA_EMISSION
    state.area_light_emission = nullptr;
#endif
    if (!scene.state->rect_area_lighting)
        return;
    if (!state.area_light_ltc[0])
        state.area_light_ltc = upload_area_light_ltc(state.device, required_area_light_ltc(engine));
#if BBLITE_RECT_AREA_EMISSION
    const auto release_array = [&state](const GpuState::AreaLightEmissionGpu& gpu) {
        release_area_light_array(state.device, gpu);
    };
    if (const std::shared_ptr<const AreaLightEmission>& snapshot =
            scene.state->area_light_emission) {
        state.area_light_emission = &cached_source_upload(
            state.area_light_emissions, snapshot,
            [&state](const auto& source) { return upload_area_light_emission(state, source); },
            release_array);
    } else {
        prune_unshared_sources(state.area_light_emissions, release_array);
    }
    prune_unshared_sources(state.area_light_images, [&state](const auto& gpu) {
        SDL_ReleaseGPUTexture(state.device, gpu.texture);
    });
#endif
}
#endif

SDL_GPUTexture* upload_brdf_lut(SDL_GPUDevice* device, const EnvironmentState& environment) {
    if (!environment.brdf_lut_rgba16f) {
        return upload_rgbd_texture(device, environment.brdf_lut);
    }
    const std::size_t expected_size =
        static_cast<std::size_t>(environment.brdf_lut_width) * environment.brdf_lut_width * 8;
    if (environment.brdf_lut_width == 0 || environment.brdf_lut.bytes.size() != expected_size) {
        throw std::runtime_error("Compiled BRDF LUT has invalid RGBA16F dimensions.");
    }
    return upload_2d_texture(device, environment.brdf_lut.bytes.data(),
                             environment.brdf_lut.bytes.size(), environment.brdf_lut_width,
                             environment.brdf_lut_width, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                             "upload BRDF LUT");
}

SDL_GPUTexture* upload_environment(SDL_GPUDevice* device, const EnvironmentState& environment,
                                   std::uint32_t layers, bool cube_array,
                                   std::shared_ptr<ComputeTextureAllocation>* borrowed,
                                   std::span<const DecodedRgbdFace> predecoded_faces) {
#if BBLITE_COMPUTE_TEXTURES
    if (environment.specular_gpu) {
        const auto image = std::dynamic_pointer_cast<SdlComputeTexture>(environment.specular_gpu);
        if (!image || !image->texture || image->device != device || !borrowed || layers != 6 ||
            cube_array)
            throw std::runtime_error("GPU environment requires a live cubemap on the same device.");
        *borrowed = environment.specular_gpu;
        return image->texture;
    }
#else
    (void)borrowed;
#endif
    const bool has_environment = environment_cube_present(environment);
    const std::uint32_t width = has_environment ? environment.specular_width : 1;
    const std::uint32_t mip_count = has_environment ? environment.specular_mip_count : 1;
    SDL_GPUTextureCreateInfo texture_info{};
    texture_info.type = cube_array ? SDL_GPU_TEXTURETYPE_CUBE_ARRAY : SDL_GPU_TEXTURETYPE_CUBE;
    texture_info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    texture_info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    texture_info.width = width;
    texture_info.height = width;
    texture_info.layer_count_or_depth = layers;
    texture_info.num_levels = mip_count;
    texture_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture texture_owner{SDL_CreateGPUTexture(device, &texture_info), {device}};
    auto* texture = texture_owner.get();
    if (!texture)
        gpu_error("SDL_CreateGPUTexture environment");

    std::vector<DecodedRgbdFace> local_predecoded_faces;
    const std::size_t total_faces = static_cast<std::size_t>(mip_count) * layers;
    std::span<const DecodedRgbdFace> ready_faces =
        predecoded_faces.size() == total_faces ? predecoded_faces
                                               : std::span<const DecodedRgbdFace>{};
#if BBLITE_WORKERS
    if (ready_faces.empty() && has_environment && !environment.specular_rgba16f &&
        !detail::on_native_worker && total_faces > 1u) {
        const std::size_t worker_count =
            std::min(total_faces, NativeWorkers::instance().capacity());
        if (worker_count > 1u) {
            local_predecoded_faces.resize(total_faces);
            std::atomic<std::size_t> next_face{0};
            std::vector<NativeWork<void>> pending;
            pending.reserve(worker_count);
            for (std::size_t worker = 0; worker < worker_count; ++worker) {
                pending.push_back(start_native_work([&, total_faces] {
                    for (;;) {
                        const std::size_t idx = next_face.fetch_add(1, std::memory_order_relaxed);
                        if (idx >= total_faces)
                            break;
                        const std::uint32_t mip = static_cast<std::uint32_t>(idx / layers);
                        int face_width = static_cast<int>(std::max(width >> mip, 1u));
                        int face_height = face_width;
                        local_predecoded_faces[idx].half_pixels =
                            decode_rgbd(environment.specular_faces[idx], face_width, face_height);
                        local_predecoded_faces[idx].width = face_width;
                        local_predecoded_faces[idx].height = face_height;
                    }
                }));
            }
            std::exception_ptr first_error;
            for (NativeWork<void>& work : pending) {
                try {
                    work.get();
                } catch (...) {
                    if (!first_error)
                        first_error = std::current_exception();
                }
            }
            if (first_error)
                std::rethrow_exception(first_error);
            ready_faces = local_predecoded_faces;
        }
    }
#endif

    // Decode any remaining RGBD faces up front so all mip x face slices pack into one transfer buffer.
    if (ready_faces.empty() && has_environment && !environment.specular_rgba16f) {
        local_predecoded_faces.resize(total_faces);
        for (std::size_t idx = 0; idx < total_faces; ++idx) {
            const std::uint32_t mip = static_cast<std::uint32_t>(idx / layers);
            int face_width = static_cast<int>(std::max(width >> mip, 1u));
            int face_height = face_width;
            local_predecoded_faces[idx].half_pixels =
                decode_rgbd(environment.specular_faces[idx], face_width, face_height);
            local_predecoded_faces[idx].width = face_width;
            local_predecoded_faces[idx].height = face_height;
        }
        ready_faces = local_predecoded_faces;
    }

    constexpr std::size_t staging_alignment = 512u;
    const auto align_up = [](std::size_t value) -> std::size_t {
        return (value + staging_alignment - 1u) & ~(staging_alignment - 1u);
    };
    static constexpr std::array<std::uint16_t, 4> zero_half_pixel{0, 0, 0, 0};

    struct EnvFaceSlice {
        std::uint32_t mip = 0;
        std::uint32_t face = 0;
        Uint32 width = 1;
        Uint32 height = 1;
        const std::uint8_t* bytes = nullptr;
        std::size_t byte_size = 0;
        std::size_t offset = 0;
    };
    std::vector<EnvFaceSlice> slices;
    slices.reserve(total_faces);
    std::size_t total_staging_bytes = 0;
    for (std::uint32_t mip = 0; mip < mip_count; ++mip) {
        for (std::uint32_t face = 0; face < layers; ++face) {
            int image_width = static_cast<int>(std::max(width >> mip, 1u));
            int image_height = image_width;
            const std::size_t face_index = static_cast<std::size_t>(mip) * layers + face;
            const TextureData* face_data =
                has_environment ? &environment.specular_faces[face_index] : nullptr;
            const std::uint8_t* source_bytes = nullptr;
            std::size_t byte_size = 0;
            if (environment.specular_rgba16f && face_data) {
                byte_size = static_cast<std::size_t>(image_width) * image_height * 8;
                if (face_data->bytes.size() != byte_size) {
                    throw std::runtime_error("Compiled HDR cubemap face has an invalid size.");
                }
                source_bytes = face_data->bytes.data();
            } else if (!ready_faces.empty()) {
                const DecodedRgbdFace& decoded = ready_faces[face_index];
                image_width = decoded.width;
                image_height = decoded.height;
                source_bytes = reinterpret_cast<const std::uint8_t*>(decoded.half_pixels.data());
                byte_size = decoded.half_pixels.size() * sizeof(std::uint16_t);
            } else {
                // No environment: the pin composes no IBL arm without
                // PBR_HAS_ENV (pbr-compose.ts `_hasIbl`), so no variant
                // samples this texel; it exists only to fill the slot.
                source_bytes = reinterpret_cast<const std::uint8_t*>(zero_half_pixel.data());
                byte_size = sizeof(zero_half_pixel);
            }
            const std::size_t offset = align_up(total_staging_bytes);
            total_staging_bytes = offset + byte_size;
            slices.push_back(EnvFaceSlice{mip, face, static_cast<Uint32>(image_width),
                                          static_cast<Uint32>(image_height), source_bytes,
                                          byte_size, offset});
        }
    }

    SDL_GPUTransferBufferCreateInfo transfer_info{};
    transfer_info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
    transfer_info.size = gpu_u32(align_up(std::max(total_staging_bytes, staging_alignment)));
    OwnedSdlTransfer transfer{SDL_CreateGPUTransferBuffer(device, &transfer_info), {device}};
    if (!transfer)
        gpu_error("SDL_CreateGPUTransferBuffer environment");
    auto* mapped = static_cast<std::uint8_t*>(SDL_MapGPUTransferBuffer(device, transfer.get(), false));
    if (!mapped)
        gpu_error("SDL_MapGPUTransferBuffer environment");
    for (const EnvFaceSlice& slice : slices) {
        if (slice.byte_size > 0)
            std::memcpy(mapped + slice.offset, slice.bytes, slice.byte_size);
    }
    SDL_UnmapGPUTransferBuffer(device, transfer.get());

    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer environment");
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    if (!copy)
        gpu_error("SDL_BeginGPUCopyPass environment");
    for (const EnvFaceSlice& slice : slices) {
        if (slice.byte_size == 0)
            continue;
        const SDL_GPUTextureTransferInfo source{transfer.get(), gpu_u32(slice.offset), slice.width,
                                                slice.height};
        const SDL_GPUTextureRegion region{texture, slice.mip, slice.face, 0, 0, 0, slice.width,
                                          slice.height, 1};
        SDL_UploadToGPUTexture(copy, &source, &region, false);
    }
    copy.end();
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer environment");
    return texture_owner.release();
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_PINNED_BACKGROUNDS
SDL_GPUTexture* upload_dds_skybox(SDL_GPUDevice* device, const EnvironmentState& environment) {
    const TextureData& data = environment.skybox_texture;
    if (!environment.has_skybox || environment.skybox_width == 0 ||
        environment.skybox_mip_count == 0 || environment.skybox_data_offset >= data.bytes.size()) {
        throw std::runtime_error("DDS skybox metadata is incomplete.");
    }
    SDL_GPUTextureCreateInfo texture_info{};
    texture_info.type = SDL_GPU_TEXTURETYPE_CUBE;
    texture_info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    texture_info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    texture_info.width = environment.skybox_width;
    texture_info.height = environment.skybox_width;
    texture_info.layer_count_or_depth = 6;
    texture_info.num_levels = environment.skybox_mip_count;
    texture_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture texture_owner{SDL_CreateGPUTexture(device, &texture_info), {device}};
    auto* texture = texture_owner.get();
    if (!texture)
        gpu_error("SDL_CreateGPUTexture DDS skybox");

    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer DDS skybox");
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    std::vector<OwnedSdlTransfer> transfers;
    transfers.reserve(static_cast<std::size_t>(environment.skybox_mip_count) * 6);
    // The face/mip/offset walk and its truncation guard are the shared
    // half; only the upload below is this backend's.
    for_each_dds_skybox_level(environment, [&](std::uint32_t face, std::uint32_t mip,
                                               std::uint32_t size, std::size_t offset,
                                               std::size_t byte_size) {
        const SDL_GPUTextureRegion region{texture, mip, face, 0, 0, 0, 0, 0, 1};
        SdlCopyTextureDestination destination{device, copy, region, transfers};
        SdlGpuWriteDevice{device}.write_texture(
            destination, {data.bytes.data() + offset, byte_size}, {}, {size, size, 1});
    });
    copy.end();
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer DDS skybox");
    transfers.clear();
    return texture_owner.release();
}

SDL_GPUVertexElementFormat pinned_vertex_format(upstream::PinnedVertexFormat format) {
    switch (format) {
    case upstream::PinnedVertexFormat::float32x2:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2;
    case upstream::PinnedVertexFormat::float32x3:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT3;
    case upstream::PinnedVertexFormat::float32x4:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4;
    }
    throw std::runtime_error("Unmapped pinned vertex format.");
}

void create_background_arms(GpuState& state, const EnvironmentState& environment,
                            std::vector<PinnedBackgroundArmBuffers> arms,
                            const SDL_GPUGraphicsPipelineCreateInfo& base,
                            const SDL_GPUColorTargetDescription& base_target) {
    for (auto& [kind, data] : arms) {
        const upstream::PinnedBackgroundArm& arm = upstream::pinned_background_arm(kind);
        GpuBackgroundArm resources;
        resources.arm = &arm;
        PinnedStage vertex = load_pinned_stage(state.device, std::string(arm.vertex_stem),
                                               SDL_GPU_SHADERSTAGE_VERTEX);
        PinnedStage fragment = load_pinned_stage(state.device, std::string(arm.fragment_stem),
                                                 SDL_GPU_SHADERSTAGE_FRAGMENT);
        std::vector<SDL_GPUVertexBufferDescription> buffers;
        std::vector<SDL_GPUVertexAttribute> attributes;
        for (std::uint32_t slot = 0; slot < arm.stream_count; ++slot) {
            const upstream::PinnedVertexStream& stream =
                upstream::pinned_background_streams[arm.first_stream + slot];
            buffers.push_back({slot, stream.stride, SDL_GPU_VERTEXINPUTRATE_VERTEX, 0});
            for (std::uint32_t index = 0; index < stream.attribute_count; ++index) {
                const upstream::PinnedVertexAttribute& attribute =
                    upstream::pinned_background_attributes[stream.first_attribute + index];
                attributes.push_back({attribute.location, slot,
                                      pinned_vertex_format(attribute.format), attribute.offset});
            }
        }
        SDL_GPUColorTargetDescription target = base_target;
        target.blend_state =
            arm.blend ? blend_state_from(arm.blend_factors) : SDL_GPUColorTargetBlendState{};
        SDL_GPUGraphicsPipelineCreateInfo info = base;
        info.vertex_shader = vertex.shader.get();
        info.fragment_shader = fragment.shader.get();
        info.vertex_input_state = SDL_GPUVertexInputState{
            buffers.data(),
            static_cast<Uint32>(buffers.size()),
            attributes.data(),
            static_cast<Uint32>(attributes.size()),
        };
        info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
        info.rasterizer_state.cull_mode = gpu_cull_mode(arm.cull);
        info.rasterizer_state.front_face = gpu_front_face(arm.clockwise_front_face);
        info.depth_stencil_state.enable_depth_write =
            arm.depth_write && info.target_info.has_depth_stencil_target;
        info.target_info.color_target_descriptions = &target;
        info.target_info.num_color_targets = 1;
        resources.pipeline = create_sdl_gpu_graphics_pipeline(state.device, vertex.shader, &info);
        if (!resources.pipeline) {
            gpu_error(("SDL_CreateGPUGraphicsPipeline background " + std::string(arm.fragment_stem))
                          .c_str());
        }
        resources.vertex_slots = std::move(vertex.slots);
        resources.fragment_slots = std::move(fragment.slots);
        for (const std::vector<std::uint8_t>& bytes : data.vertex) {
            resources.vertex_buffers.push_back(upload_buffer(
                state.device, SDL_GPU_BUFFERUSAGE_VERTEX, bytes.data(), bytes.size()));
        }
        resources.indices = upload_buffer(state.device, SDL_GPU_BUFFERUSAGE_INDEX,
                                          data.indices.data(), data.indices.size());
        resources.index_count = static_cast<std::uint32_t>(
            data.indices.size() /
            (arm.index_uint32 ? sizeof(std::uint32_t) : sizeof(std::uint16_t)));
        resources.mesh_block = std::move(data.mesh_block);
        switch (kind) {
        case upstream::PinnedBackgroundArmKind::ground:
        case upstream::PinnedBackgroundArmKind::ground_dither:
            resources.texture = upload_texture(state.device, environment.ground_texture, false,
                                               {255, 255, 255, 255});
            resources.owns_texture = true;
            resources.sampler = state.ground_sampler;
            break;
        case upstream::PinnedBackgroundArmKind::dds_skybox:
        case upstream::PinnedBackgroundArmKind::dds_skybox_no_dither:
            resources.texture = upload_dds_skybox(state.device, environment);
            resources.owns_texture = true;
            resources.sampler = state.background_sampler;
            break;
        case upstream::PinnedBackgroundArmKind::hdr_skybox:
            resources.texture = state.environment;
            resources.sampler = state.background_sampler;
            break;
        case upstream::PinnedBackgroundArmKind::image_skybox:
            resources.texture = upload_cube_texture(state.device, &environment.image_skybox_faces);
            resources.owns_texture = true;
            resources.sampler = state.background_sampler;
            break;
        case upstream::PinnedBackgroundArmKind::solid_skybox:
            break;
        }
        state.background_arms.push_back(std::move(resources));
    }
}

void draw_background_arm(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* pass,
                         const GpuBackgroundArm& arm, const upstream::SceneUniforms& scene_block) {
    SDL_BindGPUGraphicsPipeline(pass, arm.pipeline);
    const auto blocks = [&](const std::string& name, std::size_t) -> PinnedStageBlock {
        if (name == "scene")
            return {&scene_block, sizeof(scene_block)};
        if (name == "mesh")
            return {arm.mesh_block.data(), arm.mesh_block.size()};
        return {};
    };
    push_stage_uniforms(command, arm.vertex_slots, false, "background vertex stage", blocks);
    push_stage_uniforms(command, arm.fragment_slots, true, "background fragment stage", blocks);
    std::vector<SDL_GPUBufferBinding> vertex_bindings;
    vertex_bindings.reserve(arm.vertex_buffers.size());
    for (SDL_GPUBuffer* buffer : arm.vertex_buffers)
        vertex_bindings.push_back({buffer, 0});
    SDL_BindGPUVertexBuffers(pass, 0, vertex_bindings.data(),
                             static_cast<Uint32>(vertex_bindings.size()));
    const SDL_GPUBufferBinding index_binding{arm.indices, 0};
    SDL_BindGPUIndexBuffer(pass, &index_binding,
                           arm.arm->index_uint32 ? SDL_GPU_INDEXELEMENTSIZE_32BIT
                                                 : SDL_GPU_INDEXELEMENTSIZE_16BIT);
    // Each arm's group 1 samples at most its one texture, through the
    // sampler its factory pairs with it.
    bind_stage_textures(pass, arm.fragment_slots, true, "background fragment stage",
                        [&](const std::string&, std::size_t) {
                            return SDL_GPUTextureSamplerBinding{arm.texture, arm.sampler};
                        });
    count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, arm.index_count, 1, 0, 0, 0);
}
#endif

} // namespace sdl_scene
} // namespace bbl::pal
