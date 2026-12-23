#include <SDL3/SDL.h>
#include <windows.h>
#include <dxgidebug.h>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

// SDL places GPU buffers and single-sample textures of at most 4 MiB in heap
// slabs: 16 MiB for buffers, 32 MiB for render and depth targets and for
// other textures. Each kind below outgrows one slab.
constexpr Uint32 buffer_count = 224;
constexpr Uint32 texture_count = 56; // of each kind: sampled only, and mipmapped render target
constexpr Uint32 depth_count = 8;
constexpr Uint32 block = 65536;
constexpr Uint32 row = 64; // texels read back: a 256-byte row, the pitch D3D12 copies unpadded

static const GUID debug_all = {
    0xe48ae283, 0xda80, 0x490b, {0x87, 0xe6, 0x43, 0xe9, 0xa9, 0xcf, 0xda, 0x08}};
static const GUID debug_d3d12 = {
    0xcf59a98c, 0xa950, 0x4326, {0x91, 0xef, 0x9b, 0xba, 0xa1, 0x7b, 0xfd, 0x95}};

static void check(bool condition, const char* failure) {
    if (condition)
        return;
    std::fprintf(stderr, "%s\n", failure);
    std::exit(1);
}
static void sdl(bool succeeded, const char* call) {
    if (succeeded)
        return;
    std::fprintf(stderr, "%s: %s\n", call, SDL_GetError());
    std::exit(1);
}

// What SDL's debug mode reports: its own errors, and every error and warning
// of the D3D12 debug layer.
static std::atomic<Uint32> diagnostics{0};
static void SDLCALL log_output(void*, int, SDL_LogPriority priority, const char* message) {
    if (priority < SDL_LOG_PRIORITY_ERROR && std::strncmp(message, "D3D12 WARNING", 13) != 0)
        return;
    ++diagnostics;
    std::fprintf(stderr, "%s\n", message);
}

// The DXGI debug interfaces, held from before SDL loads them so that the
// process keeps one message queue.
struct DebugLayer {
    IDXGIDebug* debug = nullptr;
    IDXGIInfoQueue* queue = nullptr;

    DebugLayer() {
        using Getter = HRESULT(WINAPI*)(REFIID, void**);
        const HMODULE library = LoadLibraryW(L"dxgidebug.dll");
        const auto get = library ? reinterpret_cast<Getter>(reinterpret_cast<void*>(
                                       GetProcAddress(library, "DXGIGetDebugInterface")))
                                 : nullptr;
        check(get && SUCCEEDED(get(__uuidof(IDXGIDebug), reinterpret_cast<void**>(&debug))) &&
                  SUCCEEDED(get(__uuidof(IDXGIInfoQueue), reinterpret_cast<void**>(&queue))),
              "The D3D12 debug layer (Windows Graphics Tools) is not installed.");
    }
    // The D3D12 objects that outlive the device, each printed.
    Uint32 live_objects() {
        queue->ClearStoredMessages(debug_all);
        debug->ReportLiveObjects(debug_d3d12,
                                 static_cast<DXGI_DEBUG_RLO_FLAGS>(DXGI_DEBUG_RLO_DETAIL |
                                                                   DXGI_DEBUG_RLO_IGNORE_INTERNAL));
        Uint32 live = 0;
        const UINT64 messages = queue->GetNumStoredMessages(debug_all);
        for (UINT64 i = 0; i < messages; ++i) {
            SIZE_T length = 0;
            if (FAILED(queue->GetMessage(debug_all, i, nullptr, &length)) ||
                length < sizeof(DXGI_INFO_QUEUE_MESSAGE))
                continue;
            std::vector<char> bytes(length);
            auto* message = reinterpret_cast<DXGI_INFO_QUEUE_MESSAGE*>(bytes.data());
            if (FAILED(queue->GetMessage(debug_all, i, message, &length)) ||
                !std::strstr(message->pDescription, "Live "))
                continue;
            ++live;
            std::fprintf(stderr, "%s\n", message->pDescription);
        }
        return live;
    }
};

static Uint32 rounded(Uint32 bytes) { return (bytes + block - 1) / block * block; }
static Uint32 buffer_size(Uint32 index) {
    constexpr Uint32 sizes[] = {20, 257, 4096, 65536, 65537, 150000, 400000};
    if (index % 8 < 7)
        return sizes[index % 8];
    return index % 32 == 7 ? 2097152 : index % 16 == 7 ? 1048576 : 262145;
}
static Uint32 texture_size(Uint32 index) {
    constexpr Uint32 sizes[] = {512, 512, 256, 512, 128, 512, 64, 512};
    return sizes[index % 8];
}
// Never zero, so a byte a buffer wrote is told from the zeros of new memory.
static Uint8 pattern(Uint32 seed, Uint32 offset) {
    return static_cast<Uint8>(1 + (seed * 37 + offset * 11 + (offset >> 9)) % 251);
}
static Uint32 color(Uint32 seed) { return 0xff000000u | ((seed + 1) * 2654435761u >> 8); }

struct Buffer {
    SDL_GPUBuffer* handle;
    Uint32 size;
    Uint32 seed;
};
struct Texture {
    SDL_GPUTexture* handle;
    Uint32 size;
    Uint32 levels; // above 1: a render target whose mipmaps are generated
    Uint32 seed;
};

struct Gpu {
    SDL_GPUDevice* device = nullptr;
    Uint32 seeds = 0;

    SDL_GPUTransferBuffer* transfer(SDL_GPUTransferBufferUsage usage, Uint32 size) {
        SDL_GPUTransferBufferCreateInfo info{};
        info.usage = usage;
        info.size = size;
        auto* result = SDL_CreateGPUTransferBuffer(device, &info);
        sdl(result != nullptr, "SDL_CreateGPUTransferBuffer");
        return result;
    }
    SDL_GPUCommandBuffer* command() {
        auto* result = SDL_AcquireGPUCommandBuffer(device);
        sdl(result != nullptr, "SDL_AcquireGPUCommandBuffer");
        return result;
    }
    void wait(SDL_GPUCommandBuffer* submitted) {
        auto* fence = SDL_SubmitGPUCommandBufferAndAcquireFence(submitted);
        sdl(fence != nullptr, "SDL_SubmitGPUCommandBufferAndAcquireFence");
        sdl(SDL_WaitForGPUFences(device, true, &fence, 1), "SDL_WaitForGPUFences");
        SDL_ReleaseGPUFence(device, fence);
    }

    Buffer buffer(Uint32 size) {
        constexpr SDL_GPUBufferUsageFlags usages[] = {
            SDL_GPU_BUFFERUSAGE_VERTEX,
            SDL_GPU_BUFFERUSAGE_INDEX,
            SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
            SDL_GPU_BUFFERUSAGE_VERTEX | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE,
        };
        SDL_GPUBufferCreateInfo info{};
        info.usage = usages[seeds % 4];
        info.size = size;
        Buffer result{SDL_CreateGPUBuffer(device, &info), size, seeds++};
        sdl(result.handle != nullptr, "SDL_CreateGPUBuffer");
        return result;
    }
    Texture texture(Uint32 size, bool target) {
        Uint32 levels = 1;
        for (Uint32 width = size; target && width > 1; width /= 2)
            ++levels;
        SDL_GPUTextureCreateInfo info{};
        info.type = SDL_GPU_TEXTURETYPE_2D;
        info.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
        info.usage =
            SDL_GPU_TEXTUREUSAGE_SAMPLER | (target ? SDL_GPU_TEXTUREUSAGE_COLOR_TARGET : 0);
        info.width = info.height = size;
        info.layer_count_or_depth = 1;
        info.num_levels = levels;
        Texture result{SDL_CreateGPUTexture(device, &info), size, levels, seeds++};
        sdl(result.handle != nullptr, "SDL_CreateGPUTexture");
        return result;
    }
    // A sampled depth target at even indices, a depth and stencil target at odd ones.
    SDL_GPUTexture* depth(Uint32 index) {
        SDL_GPUTextureCreateInfo info{};
        info.type = SDL_GPU_TEXTURETYPE_2D;
        info.format = index % 2 == 0 ? SDL_GPU_TEXTUREFORMAT_D32_FLOAT
                                     : SDL_GPU_TEXTUREFORMAT_D24_UNORM_S8_UINT;
        info.usage = SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET |
                     (index % 2 == 0 ? SDL_GPU_TEXTUREUSAGE_SAMPLER : 0);
        info.width = info.height = 256;
        info.layer_count_or_depth = 1;
        info.num_levels = 1;
        auto* result = SDL_CreateGPUTexture(device, &info);
        sdl(result != nullptr, "SDL_CreateGPUTexture");
        return result;
    }

    // Fills each buffer with its pattern.
    void write(const std::vector<Buffer>& buffers) {
        Uint32 total = 0;
        for (const auto& buffer : buffers)
            total += buffer.size;
        auto* upload = transfer(SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD, total);
        auto* bytes = static_cast<Uint8*>(SDL_MapGPUTransferBuffer(device, upload, false));
        sdl(bytes != nullptr, "SDL_MapGPUTransferBuffer");
        for (const auto& buffer : buffers)
            for (Uint32 offset = 0; offset < buffer.size; ++offset)
                *bytes++ = pattern(buffer.seed, offset);
        SDL_UnmapGPUTransferBuffer(device, upload);
        auto* commands = command();
        auto* copy = SDL_BeginGPUCopyPass(commands);
        SDL_GPUTransferBufferLocation source{};
        source.transfer_buffer = upload;
        for (const auto& buffer : buffers) {
            SDL_GPUBufferRegion region{};
            region.buffer = buffer.handle;
            region.size = buffer.size;
            SDL_UploadToGPUBuffer(copy, &source, &region, false);
            source.offset += buffer.size;
        }
        SDL_EndGPUCopyPass(copy);
        sdl(SDL_SubmitGPUCommandBuffer(commands), "SDL_SubmitGPUCommandBuffer");
        SDL_ReleaseGPUTransferBuffer(device, upload);
    }
    // The bytes of the buffers, one after the other.
    std::vector<Uint8> read(const std::vector<Buffer>& buffers) {
        Uint32 total = 0;
        for (const auto& buffer : buffers)
            total += buffer.size;
        auto* download = transfer(SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD, total);
        auto* commands = command();
        auto* copy = SDL_BeginGPUCopyPass(commands);
        SDL_GPUTransferBufferLocation destination{};
        destination.transfer_buffer = download;
        for (const auto& buffer : buffers) {
            SDL_GPUBufferRegion region{};
            region.buffer = buffer.handle;
            region.size = buffer.size;
            SDL_DownloadFromGPUBuffer(copy, &region, &destination);
            destination.offset += buffer.size;
        }
        SDL_EndGPUCopyPass(copy);
        wait(commands);
        const auto* bytes =
            static_cast<const Uint8*>(SDL_MapGPUTransferBuffer(device, download, false));
        sdl(bytes != nullptr, "SDL_MapGPUTransferBuffer");
        std::vector<Uint8> result(bytes, bytes + total);
        SDL_UnmapGPUTransferBuffer(device, download);
        SDL_ReleaseGPUTransferBuffer(device, download);
        return result;
    }
    void verify(const std::vector<Buffer>& buffers) {
        const auto bytes = read(buffers);
        const Uint8* byte = bytes.data();
        for (const auto& buffer : buffers)
            for (Uint32 offset = 0; offset < buffer.size; ++offset)
                check(*byte++ == pattern(buffer.seed, offset),
                      "A placed buffer lost the bytes written to it.");
    }

    // Fills the first level of each texture with its color, and generates the others.
    void write(const std::vector<Texture>& textures) {
        Uint32 total = 0;
        for (const auto& texture : textures)
            total += texture.size * texture.size * 4;
        auto* upload = transfer(SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD, total);
        auto* texels = static_cast<Uint32*>(SDL_MapGPUTransferBuffer(device, upload, false));
        sdl(texels != nullptr, "SDL_MapGPUTransferBuffer");
        for (const auto& texture : textures)
            for (Uint32 texel = 0; texel < texture.size * texture.size; ++texel)
                *texels++ = color(texture.seed);
        SDL_UnmapGPUTransferBuffer(device, upload);
        auto* commands = command();
        auto* copy = SDL_BeginGPUCopyPass(commands);
        SDL_GPUTextureTransferInfo source{};
        source.transfer_buffer = upload;
        for (const auto& texture : textures) {
            SDL_GPUTextureRegion region{};
            region.texture = texture.handle;
            region.w = region.h = texture.size;
            region.d = 1;
            SDL_UploadToGPUTexture(copy, &source, &region, false);
            source.offset += texture.size * texture.size * 4;
        }
        SDL_EndGPUCopyPass(copy);
        for (const auto& texture : textures)
            if (texture.levels > 1)
                SDL_GenerateMipmapsForGPUTexture(commands, texture.handle);
        sdl(SDL_SubmitGPUCommandBuffer(commands), "SDL_SubmitGPUCommandBuffer");
        SDL_ReleaseGPUTransferBuffer(device, upload);
    }
    // Reads the last row of the first level, and of the generated level as wide as that row.
    void verify(const std::vector<Texture>& textures) {
        constexpr Uint32 slot = 512; // the offset alignment D3D12 copies without a staging buffer
        const auto count = static_cast<Uint32>(textures.size());
        auto* download = transfer(SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD, count * 2 * slot);
        auto* commands = command();
        auto* copy = SDL_BeginGPUCopyPass(commands);
        SDL_GPUTextureTransferInfo destination{};
        destination.transfer_buffer = download;
        for (const auto& texture : textures)
            for (Uint32 level = 0, width = texture.size; level < texture.levels;
                 ++level, width /= 2) {
                if (level != 0 && width != row)
                    continue;
                SDL_GPUTextureRegion region{};
                region.texture = texture.handle;
                region.mip_level = level;
                region.x = width - row;
                region.y = width - 1;
                region.w = row;
                region.h = region.d = 1;
                SDL_DownloadFromGPUTexture(copy, &region, &destination);
                destination.offset += slot;
            }
        SDL_EndGPUCopyPass(copy);
        wait(commands);
        const auto* bytes =
            static_cast<const Uint8*>(SDL_MapGPUTransferBuffer(device, download, false));
        sdl(bytes != nullptr, "SDL_MapGPUTransferBuffer");
        for (const auto& texture : textures) {
            const Uint32 expected = color(texture.seed);
            // A texture as wide as the row reads its first level only.
            const Uint32 rows = texture.levels > 1 && texture.size > row ? 2 : 1;
            for (int generated = 0; generated < static_cast<int>(rows); ++generated, bytes += slot)
                for (Uint32 channel = 0; channel < row * 4; ++channel) {
                    // The downsampling filter may round a generated level by one step.
                    const int difference =
                        bytes[channel] - static_cast<int>(expected >> (channel % 4 * 8) & 0xff);
                    check(difference >= -generated && difference <= generated,
                          "A placed texture lost the color written to it.");
                }
        }
        SDL_UnmapGPUTransferBuffer(device, download);
        SDL_ReleaseGPUTransferBuffer(device, download);
    }
    // Clears each depth target to the value it was created with.
    void clear(const std::vector<SDL_GPUTexture*>& depths) {
        auto* commands = command();
        for (Uint32 i = 0; i < depths.size(); ++i) {
            const bool stencil = i % 2 == 1;
            SDL_GPUDepthStencilTargetInfo target{};
            target.texture = depths[i];
            target.load_op = SDL_GPU_LOADOP_CLEAR;
            target.store_op = SDL_GPU_STOREOP_STORE;
            target.stencil_load_op = stencil ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_DONT_CARE;
            target.stencil_store_op = stencil ? SDL_GPU_STOREOP_STORE : SDL_GPU_STOREOP_DONT_CARE;
            auto* pass = SDL_BeginGPURenderPass(commands, nullptr, 0, &target);
            sdl(pass != nullptr, "SDL_BeginGPURenderPass");
            SDL_EndGPURenderPass(pass);
        }
        sdl(SDL_SubmitGPUCommandBuffer(commands), "SDL_SubmitGPUCommandBuffer");
    }
};

int main() {
    DebugLayer layer;
    sdl(SDL_Init(SDL_INIT_VIDEO), "SDL_Init");
    SDL_SetLogPriority(SDL_LOG_CATEGORY_GPU, SDL_LOG_PRIORITY_WARN);
    SDL_SetLogOutputFunction(log_output, nullptr);
    Gpu gpu;
    gpu.device = SDL_CreateGPUDevice(SDL_GPU_SHADERFORMAT_DXIL, true, "direct3d12");
    sdl(gpu.device != nullptr, "SDL_CreateGPUDevice");

    std::vector<Buffer> buffers;
    for (Uint32 i = 0; i < buffer_count; ++i)
        buffers.push_back(gpu.buffer(buffer_size(i)));
    std::vector<Texture> textures;
    for (Uint32 i = 0; i < texture_count * 2; ++i)
        textures.push_back(gpu.texture(texture_size(i / 2), i % 2 == 1));
    std::vector<SDL_GPUTexture*> depths;
    for (Uint32 i = 0; i < depth_count; ++i)
        depths.push_back(gpu.depth(i));
    gpu.write(buffers);
    gpu.write(textures);
    gpu.clear(depths);
    gpu.verify(buffers);
    gpu.verify(textures);

    // Release each second pair of neighbouring buffers and each second texture
    // of a kind, then wait: an idle device has destroyed what it was told to.
    std::vector<Buffer> kept_buffers, new_buffers;
    for (Uint32 i = 0; i < buffer_count; ++i)
        if (i % 4 < 2)
            kept_buffers.push_back(buffers[i]);
        else
            SDL_ReleaseGPUBuffer(gpu.device, buffers[i].handle);
    std::vector<Texture> kept_textures, new_textures;
    for (Uint32 i = 0; i < texture_count * 2; ++i)
        if (i % 4 < 2)
            kept_textures.push_back(textures[i]);
        else
            SDL_ReleaseGPUTexture(gpu.device, textures[i].handle);
    for (Uint32 i = 1; i < depth_count; i += 2)
        SDL_ReleaseGPUTexture(gpu.device, depths[i]);
    sdl(SDL_WaitForGPUIdle(gpu.device), "SDL_WaitForGPUIdle");

    // A buffer as large as a released pair fits where the pair was only once
    // the two ranges are one. Committed memory is new and reads as zeros: the
    // bytes of a released buffer show a heap range used again, and those of
    // the pair's second buffer, behind the first one's range, the merged one.
    for (Uint32 i = 2; i < buffer_count; i += 4)
        new_buffers.push_back(gpu.buffer(rounded(buffers[i].size) + rounded(buffers[i + 1].size)));
    const auto inherited = gpu.read(new_buffers);
    Uint32 reused = 0;
    const Uint8* byte = inherited.data();
    for (const auto& buffer : new_buffers) {
        bool written = false;
        for (Uint32 offset = 0; offset < buffer.size; ++offset)
            written |= *byte++ != 0;
        reused += written;
    }
    const bool merged = inherited[rounded(buffers[2].size)] == pattern(buffers[3].seed, 0);
    for (Uint32 i = 2; i < texture_count * 2; i += 4) {
        new_textures.push_back(gpu.texture(textures[i].size, false));
        new_textures.push_back(gpu.texture(textures[i + 1].size, true));
    }
    for (Uint32 i = 1; i < depth_count; i += 2)
        depths[i] = gpu.depth(i);
    gpu.write(new_buffers);
    gpu.write(new_textures);
    gpu.clear(depths);

    // What was kept shares no memory with what replaced its neighbours.
    gpu.verify(kept_buffers);
    gpu.verify(new_buffers);
    gpu.verify(kept_textures);
    gpu.verify(new_textures);

    for (const auto* list : {&kept_buffers, &new_buffers})
        for (const auto& buffer : *list)
            SDL_ReleaseGPUBuffer(gpu.device, buffer.handle);
    for (const auto* list : {&kept_textures, &new_textures})
        for (const auto& texture : *list)
            SDL_ReleaseGPUTexture(gpu.device, texture.handle);
    for (auto* depth : depths)
        SDL_ReleaseGPUTexture(gpu.device, depth);
    sdl(SDL_WaitForGPUIdle(gpu.device), "SDL_WaitForGPUIdle");
    SDL_DestroyGPUDevice(gpu.device);
    SDL_Quit();

    const Uint32 live = layer.live_objects();
    if (diagnostics != 0 || live != 0 || reused == 0 || !merged) {
        std::fprintf(stderr,
                     "%u debug layer diagnostics, %u live D3D12 objects, %u of %zu buffers in "
                     "reused heap ranges, the first %s the merged range of a released pair.\n",
                     diagnostics.load(), live, reused, new_buffers.size(),
                     merged ? "in" : "outside");
        return 1;
    }
    std::printf("%zu buffers and %zu textures kept their contents in placed heaps; %u of %zu "
                "buffers reused released heap ranges\n",
                kept_buffers.size() + new_buffers.size(),
                kept_textures.size() + new_textures.size() + depths.size(), reused,
                new_buffers.size());
}
