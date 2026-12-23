#include <SDL3/SDL.h>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <set>
#include <vector>

// SDL hands out its pooled command buffers and fences by address, so the
// distinct addresses a run sees are the sizes those pools grew to.
constexpr Uint32 submissions = 256;
constexpr Uint32 rounds = 32;
constexpr Uint32 held_fences = 16;
// A loop that waits for each submission keeps two command buffers and two
// fences in use: its own and those the next submission finds complete.
constexpr std::size_t pool_bound = 4;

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

struct Gpu {
    SDL_GPUDevice* device = nullptr;
    SDL_GPUTransferBuffer* upload = nullptr;
    SDL_GPUBuffer* buffer = nullptr;
    SDL_GPUTransferBuffer* download = nullptr;
    std::set<const void*> commands;
    std::set<const void*> fences;

    // A command buffer that uploads `value` to the cycled buffer and reads it back.
    SDL_GPUCommandBuffer* record(Uint32 value) {
        auto* source_bytes = static_cast<Uint32*>(SDL_MapGPUTransferBuffer(device, upload, true));
        sdl(source_bytes != nullptr, "SDL_MapGPUTransferBuffer");
        *source_bytes = value;
        SDL_UnmapGPUTransferBuffer(device, upload);
        auto* command = SDL_AcquireGPUCommandBuffer(device);
        sdl(command != nullptr, "SDL_AcquireGPUCommandBuffer");
        commands.insert(command);
        auto* copy = SDL_BeginGPUCopyPass(command);
        sdl(copy != nullptr, "SDL_BeginGPUCopyPass");
        SDL_GPUTransferBufferLocation source{};
        source.transfer_buffer = upload;
        SDL_GPUBufferRegion region{};
        region.buffer = buffer;
        region.size = sizeof(Uint32);
        SDL_UploadToGPUBuffer(copy, &source, &region, true);
        SDL_GPUTransferBufferLocation destination{};
        destination.transfer_buffer = download;
        SDL_DownloadFromGPUBuffer(copy, &region, &destination);
        SDL_EndGPUCopyPass(copy);
        return command;
    }
    SDL_GPUFence* submit_fenced(Uint32 value) {
        auto* fence = SDL_SubmitGPUCommandBufferAndAcquireFence(record(value));
        sdl(fence != nullptr, "SDL_SubmitGPUCommandBufferAndAcquireFence");
        fences.insert(fence);
        return fence;
    }
    void submit(Uint32 value) {
        sdl(SDL_SubmitGPUCommandBuffer(record(value)), "SDL_SubmitGPUCommandBuffer");
    }
    Uint32 downloaded() {
        const auto* bytes =
            static_cast<const Uint32*>(SDL_MapGPUTransferBuffer(device, download, false));
        sdl(bytes != nullptr, "SDL_MapGPUTransferBuffer");
        const Uint32 value = *bytes;
        SDL_UnmapGPUTransferBuffer(device, download);
        return value;
    }
};

int main() {
    sdl(SDL_Init(SDL_INIT_VIDEO), "SDL_Init");
    Gpu gpu;
    gpu.device = SDL_CreateGPUDevice(SDL_GPU_SHADERFORMAT_DXIL, true, "direct3d12");
    sdl(gpu.device != nullptr, "SDL_CreateGPUDevice");
    SDL_GPUTransferBufferCreateInfo transfer{};
    transfer.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
    transfer.size = sizeof(Uint32);
    gpu.upload = SDL_CreateGPUTransferBuffer(gpu.device, &transfer);
    transfer.usage = SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD;
    gpu.download = SDL_CreateGPUTransferBuffer(gpu.device, &transfer);
    SDL_GPUBufferCreateInfo buffer{};
    buffer.usage = SDL_GPU_BUFFERUSAGE_VERTEX;
    buffer.size = sizeof(Uint32);
    gpu.buffer = SDL_CreateGPUBuffer(gpu.device, &buffer);
    sdl(gpu.upload != nullptr && gpu.download != nullptr && gpu.buffer != nullptr,
        "SDL_CreateGPUBuffer");

    // Each released fence is the one the next submission takes from the pool.
    for (Uint32 i = 0; i < submissions; ++i) {
        auto* fence = gpu.submit_fenced(i);
        const Uint64 deadline = SDL_GetTicks() + 10000;
        while (!SDL_QueryGPUFence(gpu.device, fence)) {
            check(SDL_GetTicks() < deadline,
                  "A submitted command buffer never signaled its fence.");
            SDL_Delay(0);
        }
        SDL_ReleaseGPUFence(gpu.device, fence);
        check(gpu.downloaded() == i,
              "A signaled fence left its command buffer's download unwritten.");
    }
    const std::size_t reused_commands = gpu.commands.size(), reused_fences = gpu.fences.size();
    if (reused_commands > pool_bound || reused_fences > pool_bound) {
        std::fprintf(stderr,
                     "%u fenced submissions left %zu command buffers and %zu fences unreclaimed.\n",
                     submissions, reused_commands, reused_fences);
        return 1;
    }

    // The other owners of a fence reference: a canceled command buffer has
    // none, a plain submission has the command buffer's, and a caller drops
    // its own before or after the command buffer is cleaned.
    for (Uint32 round = 0; round < rounds; ++round) {
        sdl(SDL_CancelGPUCommandBuffer(gpu.record(round)), "SDL_CancelGPUCommandBuffer");
        gpu.submit(round);
        SDL_ReleaseGPUFence(gpu.device, gpu.submit_fenced(round));
        auto* held = gpu.submit_fenced(round);
        gpu.submit(round);
        sdl(SDL_WaitForGPUFences(gpu.device, true, &held, 1), "SDL_WaitForGPUFences");
        sdl(SDL_WaitForGPUIdle(gpu.device), "SDL_WaitForGPUIdle");
        check(SDL_QueryGPUFence(gpu.device, held),
              "A fence held past its command buffer's cleanup lost its signal.");
        SDL_ReleaseGPUFence(gpu.device, held);
        check(gpu.downloaded() == round, "An idle device left the last download unwritten.");
    }

    // A fence released once too often is pooled while still referenced, and
    // two submissions then share it; one never released is replaced each
    // round, growing the pools past what these submissions hold at once.
    std::vector<SDL_GPUFence*> held;
    std::set<const void*> distinct;
    for (Uint32 i = 0; i < held_fences; ++i) {
        held.push_back(gpu.submit_fenced(i));
        check(distinct.insert(held.back()).second, "Two unreleased fences are one pooled fence.");
    }
    sdl(SDL_WaitForGPUFences(gpu.device, true, held.data(), held_fences), "SDL_WaitForGPUFences");
    for (auto* fence : held) {
        check(SDL_QueryGPUFence(gpu.device, fence), "A waited fence is not signaled.");
        SDL_ReleaseGPUFence(gpu.device, fence);
    }
    if (gpu.commands.size() > held_fences + pool_bound ||
        gpu.fences.size() > held_fences + pool_bound) {
        std::fprintf(stderr, "%u rounds grew the pools to %zu command buffers and %zu fences.\n",
                     rounds, gpu.commands.size(), gpu.fences.size());
        return 1;
    }

    SDL_ReleaseGPUTransferBuffer(gpu.device, gpu.upload);
    SDL_ReleaseGPUTransferBuffer(gpu.device, gpu.download);
    SDL_ReleaseGPUBuffer(gpu.device, gpu.buffer);
    SDL_DestroyGPUDevice(gpu.device);
    SDL_Quit();
    std::printf("%u fenced submissions reused %zu command buffers and %zu fences\n", submissions,
                reused_commands, reused_fences);
}
