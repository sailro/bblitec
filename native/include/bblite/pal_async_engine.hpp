#pragma once

#include <bblite/features/engine_webgpu.hpp>

#include <bblite/js_promise.hpp>
#include <bblite/runtime.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_canvas.hpp>
#include <bblite/pal_source_gpu.hpp>
#include <bblite/pal_native_job.hpp>
#include <bblite/pal_texture_texels.hpp>

namespace bbl {

/** A realm `loadTexture2D` still decoding: the pin's memoized promise for its key. */
struct FileTextureLoad {
    std::string key;
    js::Promise<StoredTexture> result;
};

} // namespace bbl

namespace bbl::pal {

// A DOM canvas can route Window input to its owning engine. OffscreenCanvas
// has no DOM event target; worker input must arrive through source messages.
void bind_canvas_engine(const std::shared_ptr<CanvasElement>& canvas,
                        const std::shared_ptr<Engine>& engine);
inline void bind_canvas_engine(const std::shared_ptr<OffscreenCanvas>&,
                               const std::shared_ptr<Engine>&) {}

/**
 * `Engine::webgpu_device` over the engine's source device, on the backend
 * BBLITE_GPU_BACKEND selects: what lowered `engine._device` calls reach.
 */
void bind_engine_webgpu_device(Engine& engine);

/** Optional graphics ownership layered on the renderer-independent realm loop. */
template <typename Canvas>
std::shared_ptr<Engine> create_realm_engine(EngineOptions options,
                                            const std::shared_ptr<Canvas>& canvas) {
    if (!canvas)
        throw InvalidCanvasState("Cannot create an engine on a null canvas.");
    auto context = canvas->rendering_context();
    const auto extent = context->extent();
    options.width = extent.width;
    options.height = extent.height;
    auto engine = std::make_shared<Engine>(bbl::create_engine(std::move(options)));
    engine->realm_owner = engine;
    engine->offscreen_run = std::move(context);
    // The render capture waits for the canvas readiness the Window's screenshot waits for.
    engine->capture_ready.push_back(
        [run = engine->offscreen_run] { return run->capture_ready_now(); });
    if (engine->offscreen_run->has_device()) {
        engine->source_gpu_device = std::shared_ptr<OffscreenDevice>(
            engine->offscreen_run, &engine->offscreen_run->device());
    }
#if BBLITE_ENGINE_WEBGPU
    // The pin creates buffers and pipelines on `engine._device` as soon as
    // createEngine resolves, before any renderer runs.
    static_cast<void>(ensure_source_gpu_device(*engine));
    bind_engine_webgpu_device(*engine);
#endif
    bind_canvas_engine(canvas, engine);
    EventLoop::current().defer_cleanup([engine] {
        if (engine->dispose_storage_buffers)
            engine->dispose_storage_buffers(*engine);
        if (engine->dispose_compute_textures)
            engine->dispose_compute_textures();
        if (engine->dispose_gpu_retirements)
            engine->dispose_gpu_retirements();
        // Renderer activations have retired first. Drop source callbacks and
        // native resource owners before the last external engine reference.
        *engine = Engine{};
    });
    return engine;
}

js::Promise<js::PromiseVoid> start_realm_engine(std::shared_ptr<Engine> engine);

/** The realm's own reference to `engine`, which an asynchronous asset load keeps alive. */
inline std::shared_ptr<Engine> owned_engine(Engine& engine) {
    auto owner = engine.realm_owner.lock();
    if (!owner)
        throw std::logic_error("An asynchronous asset load requires an owned engine.");
    return owner;
}

/**
 * `loadGltf` in a realm. A native job reads, parses and decodes the file
 * (`read_gltf`, `prepare_gltf`), which writes no engine record, while the
 * realm services its tasks; the realm then applies it to the retained
 * engine's records (`load_gltf`) as the load settles (`run_native_job`).
 */
template <bool Cameras = false>
js::Promise<AssetHandle> load_realm_gltf(Engine& engine, std::string path) {
    const auto owner = owned_engine(engine);
    // The file's own failure settles after the disposal check, which preceded the read.
    struct Read {
        std::shared_ptr<GltfSource> file;
        std::exception_ptr error;
    };
    return run_native_job<AssetHandle>(
        [path = std::move(path)] {
            auto& boot = boot_profile();
            try {
                std::shared_ptr<GltfSource> file;
                {
                    const BootProfile::ScopeTimer io_timer(boot.enabled, boot.gltf_io_us,
                                                           &boot.gltf_count);
                    file = read_gltf(path);
                }
                {
                    const BootProfile::ScopeTimer prep_timer(boot.enabled, boot.gltf_prepare_us);
                    prepare_gltf(*file);
                }
                return Read{std::move(file), nullptr};
            } catch (...) {
                return Read{nullptr, std::current_exception()};
            }
        },
        [owner](Read read) {
            auto& boot = boot_profile();
            const BootProfile::ScopeTimer timer(boot.enabled, boot.gltf_realm_us);
            if (owner->device_disposed)
                throw std::runtime_error("Cannot load an asset into a disposed engine.");
            if (read.error)
                std::rethrow_exception(read.error);
            AssetHandle result{};
            if constexpr (Cameras)
                result = load_gltf(*owner, *read.file, true);
            else
                result = load_gltf(*owner, *read.file);
            // GltfSource holds pure C++ staging tables, JSON trees and shared buffer
            // handles (zero thread-local GC nodes), so retiring it on NativeWorkers
            // avoids synchronous multi-MB teardown stalls on the realm thread.
            if (read.file) {
                struct RetireGltfSource final : detail::NativeWorkItem {
                    std::shared_ptr<GltfSource> file;
                    explicit RetireGltfSource(std::shared_ptr<GltfSource> f)
                        : file(std::move(f)) {}
                    void release() noexcept override { file.reset(); }
                    void execute() override { file.reset(); }
                };
                try {
                    NativeWorkers::instance().submit(
                        std::make_shared<RetireGltfSource>(std::move(read.file)));
                } catch (...) {
                    read.file.reset();
                }
            }
            return result;
        },
        CompletionLane::Gltf);
}

/**
 * `loadTexture2D` in a realm. The pin fetches and decodes before it settles,
 * so a native job reads and decodes the image (`decode_file_texture`) while
 * the realm services its tasks (`run_native_job`). As the pin memoizes by URL
 * and options, a finished or pending load of the same key returns its
 * texture or promise, and a failed one is forgotten.
 */
inline js::Promise<StoredTexture> load_realm_file_texture(Engine& engine, TextureImageSource source,
                                                          TextureSamplerState sampler,
                                                          bool invert_y, bool srgb,
                                                          bool premultiply_alpha) {
    const auto owner = owned_engine(engine);
    std::string key =
        file_texture_cache_key(source.name, sampler, invert_y, srgb, premultiply_alpha);
    if (const auto found = engine.file_texture_cache.find(key);
        found != engine.file_texture_cache.end())
        return js::Promise<StoredTexture>::resolved(StoredTexture{found->second});
    for (const auto& pending : engine.file_texture_loads)
        if (pending->key == key)
            return pending->result;
    // texture-2d.ts: `p.catch(() => map.delete(key))` forgets a failed load.
    const auto forget = [weak = std::weak_ptr<Engine>(owner), key] {
        if (const auto engine = weak.lock())
            std::erase_if(engine->file_texture_loads,
                          [&](const auto& pending) { return pending->key == key; });
    };
    auto load = std::make_shared<FileTextureLoad>();
    load->key = key;
    FileTexture texture = file_texture_record(engine, sampler, invert_y, srgb, premultiply_alpha);
    load->result = run_native_job<StoredTexture>(
        [source = std::move(source), texture = std::move(texture)]() mutable {
            auto& boot = boot_profile();
            const BootProfile::ScopeTimer timer(boot.enabled, boot.file_tex_us,
                                                &boot.file_tex_count);
            return decode_file_texture(std::move(texture), texture_image_bytes(source));
        },
        [owner, key = std::move(key)](FileTexture texture) {
            auto& boot = boot_profile();
            const BootProfile::ScopeTimer timer(boot.enabled, boot.file_tex_us);
            return StoredTexture{cache_file_texture(*owner, key, std::move(texture))};
        },
        // Share the ordered engine-asset lane with load_realm_gltf so glTF and
        // texture loads never head-of-line block fetch/AudioContext/convertToBlob
        // on CompletionLane::Default while keeping cross-load start order deterministic.
        CompletionLane::Gltf);
    // Either outcome ends the pending load; a success is in the cache first.
    load->result.observe([forget](const StoredTexture&) { forget(); },
                         [forget](std::exception_ptr) { forget(); });
    engine.file_texture_loads.push_back(load);
    return load->result;
}

inline js::Promise<StoredTexture> load_realm_file_texture(Engine& engine, std::string path,
                                                          TextureSamplerState sampler,
                                                          bool invert_y, bool srgb,
                                                          bool premultiply_alpha) {
    return load_realm_file_texture(engine, TextureImageSource{std::move(path), nullptr}, sampler,
                                   invert_y, srgb, premultiply_alpha);
}

/**
 * The promise `load` returns; a failure it throws before returning one
 * rejects the promise, as the pin's loaders report every failure. Not
 * inlined: clang-cl's optimizer crashes (jump threading) on its handler
 * inlined into a coroutine that awaits the promise in the same expression.
 */
template <typename Load> BBLITE_NOINLINE auto rejecting_load(Load&& load) -> decltype(load()) {
    try {
        return load();
    } catch (const WorkerTerminated&) {
        throw;
    } catch (...) {
        return decltype(load())::rejected(std::current_exception());
    }
}

/**
 * `loadKtx2Texture2D` in a realm. The pin fetches and transcodes before it
 * settles; generation transcoded, so a native job reads the packaged chain
 * while the realm services its tasks, and a failure rejects the load.
 */
inline js::Promise<StoredTexture> load_realm_ktx2_texture(Engine& engine, std::string path,
                                                          bool srgb) {
    const auto owner = owned_engine(engine);
    return run_native_job_unordered<StoredTexture>(
        [path = std::move(path)] { return read_binary_file(path); },
        [owner, srgb](std::vector<std::uint8_t> container) {
            return StoredTexture{ktx2_texture(*owner, std::move(container), srgb)};
        });
}

inline void resize_realm_surface(Engine& engine, std::uint32_t width, std::uint32_t height) {
    if (!engine.offscreen_run)
        throw InvalidCanvasState("Engine has no realm canvas.");
    engine.offscreen_run->resize(width, height);
    engine.options.width = static_cast<int>(width);
    engine.options.height = static_cast<int>(height);
    // GPU attachments are resized by the renderer when its next task starts.
}

} // namespace bbl::pal

namespace bbl {
void set_engine_size(Engine& engine, double width, double height);
}
