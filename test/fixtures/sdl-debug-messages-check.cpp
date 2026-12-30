// What the D3D12 debug layer reports reaches SDL's log: a sampler asks for an
// anisotropy of 64, which SDL passes on and D3D12, whose limit is 16, reports.
#include <SDL3/SDL.h>

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>

static std::atomic<int> messages{0};
static void SDLCALL log_output(void*, int, SDL_LogPriority, const char* message) {
    if (std::strncmp(message, "D3D12 ", 6) == 0 && std::strstr(message, "MaxAnisotropy"))
        ++messages;
    std::fprintf(stderr, "%s\n", message);
}
static void sdl(bool succeeded, const char* call) {
    if (succeeded)
        return;
    std::fprintf(stderr, "%s: %s\n", call, SDL_GetError());
    std::exit(1);
}

int main() {
    SDL_SetLogOutputFunction(log_output, nullptr);
    sdl(SDL_Init(SDL_INIT_VIDEO), "SDL_Init");
    SDL_GPUDevice* device = SDL_CreateGPUDevice(SDL_GPU_SHADERFORMAT_DXIL, true, "direct3d12");
    sdl(device != nullptr, "SDL_CreateGPUDevice");
    SDL_GPUSamplerCreateInfo info{};
    info.min_filter = info.mag_filter = SDL_GPU_FILTER_LINEAR;
    info.enable_anisotropy = true;
    info.max_anisotropy = 64;
    SDL_ReleaseGPUSampler(device, SDL_CreateGPUSampler(device, &info));
    SDL_DestroyGPUDevice(device);
    SDL_Quit();
    std::printf("%d messages of the D3D12 debug layer reached SDL's log\n", messages.load());
    return 0;
}
