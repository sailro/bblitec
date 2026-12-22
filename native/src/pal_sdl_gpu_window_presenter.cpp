#include <bblite/features/has_ui.hpp>
#include "pal_window_presenter.hpp"
#include <bblite/teardown.hpp>

#include "pal_sdl_gpu_offscreen.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_sdl_gpu_sprite_ui.hpp"
#include "pal_sdl_gpu_timestamp.hpp"
#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace bbl::pal {
namespace {
/**
 * Opt-in per-pass GPU timestamp dump for the Window presenter (`BBLITE_GPU_PASS_PROFILE=1`):
 * `[gpu][window-passes]` for every `periodic_presents`th present, and
 * `[gpu][window-passes-dirty]` for a present that draws more than `heavy_draws` UI draws, at
 * most once every `heavy_spacing` presents.
 */
struct WindowGpuPassProfiler {
    static constexpr std::size_t periodic_presents = 300;
    static constexpr std::size_t heavy_draws = 32;
    static constexpr std::size_t heavy_spacing = 30;

    struct Span {
        const char* name = "";
        std::uint32_t begin = 0;
        std::uint32_t end = 0;
    };

    static bool enabled() noexcept {
        static const bool active = environment_variable("BBLITE_GPU_PASS_PROFILE") == "1";
        return active;
    }

    /** One sampled present: its index and, for a heavy one, the UI draws it encoded. */
    struct Sample {
        std::size_t present_index = 0;
        bool heavy = false;
        std::size_t draws = 0;
    };

    bool active_frame = false;
    Sample active_sample;
    std::size_t next_heavy_present = 0;
    std::uint32_t next_query = 0;
    std::vector<Span> active_spans;
    std::shared_ptr<SdlGpuTimestampQuerySet> queries;
    std::unique_ptr<SdlGpuTimestampReadback> pending;
    Sample pending_sample;
    std::vector<Span> pending_spans;

    /** `recorded_draws`: the draws of the UI frame about to be encoded when it changed, else 0. */
    void begin_present(SDL_GPUDevice* device, std::size_t present_index,
                       std::size_t recorded_draws) {
        if (!enabled())
            return;
        poll();
        active_frame = false;
        const bool periodic = present_index != 0 && (present_index % periodic_presents) == 0;
        const bool heavy = recorded_draws > heavy_draws && present_index >= next_heavy_present;
        if (pending || !(periodic || heavy))
            return;
        if (!queries) {
            if (SDL_BBLiteGetGPUTimestampFrequency(device) == 0)
                return;
            queries = std::make_shared<SdlGpuTimestampQuerySet>(device, 256u);
        }
        active_frame = true;
        active_sample = {present_index, !periodic, 0};
        next_query = 0;
        active_spans.clear();
    }

    bool begin_span(SDL_GPUCommandBuffer* command, const char* name,
                    std::uint32_t* out_end_index) {
        if (!active_frame || !queries || next_query + 2u > queries->count)
            return false;
        const std::uint32_t begin_index = next_query;
        const std::uint32_t end_index = next_query + 1u;
        next_query += 2u;
        active_spans.push_back({name, begin_index, end_index});
        if (!SDL_BBLiteWriteGPUTimestamp(command, queries->pool, begin_index))
            gpu_error("SDL window pass profile timestamp begin");
        *out_end_index = end_index;
        return true;
    }

    void end_span(SDL_GPUCommandBuffer* command, std::uint32_t end_index) {
        if (!queries)
            return;
        if (!SDL_BBLiteWriteGPUTimestamp(command, queries->pool, end_index))
            gpu_error("SDL window pass profile timestamp end");
    }

    /** The UI draws the sampled present encoded; a heavy one starts the spacing. */
    void record_draws(std::size_t encoded_draws) noexcept {
        if (!active_frame || !active_sample.heavy)
            return;
        active_sample.draws = encoded_draws;
        if (encoded_draws > heavy_draws)
            next_heavy_present = active_sample.present_index + heavy_spacing;
    }

    SpriteUiSdlGpuProfileHooks hooks() noexcept {
        if (!active_frame)
            return {};
        return SpriteUiSdlGpuProfileHooks{
            this,
            [](void* ctx, SDL_GPUCommandBuffer* cmd, const char* name, std::uint32_t* out_end) {
                return static_cast<WindowGpuPassProfiler*>(ctx)->begin_span(cmd, name, out_end);
            },
            [](void* ctx, SDL_GPUCommandBuffer* cmd, std::uint32_t end_idx) {
                static_cast<WindowGpuPassProfiler*>(ctx)->end_span(cmd, end_idx);
            },
        };
    }

    void resolve_in_command(SDL_GPUCommandBuffer* command,
                            std::shared_ptr<OwnedSdlFence> shared_fence) {
        if (!active_frame)
            return;
        active_frame = false;
        if (!queries || next_query == 0)
            return;
        pending = std::make_unique<SdlGpuTimestampReadback>(queries, next_query, command,
                                                            std::move(shared_fence));
        pending_sample = active_sample;
        pending_spans = std::move(active_spans);
    }

    void discard_pending() noexcept {
        pending.reset();
        pending_spans.clear();
    }

    void poll() {
        if (!pending)
            return;
        const auto raw = pending->poll();
        if (!raw)
            return;
        // A present sampled as heavy whose encode replayed few draws is not one: no line.
        if (pending_sample.heavy && pending_sample.draws <= heavy_draws) {
            discard_pending();
            return;
        }
        std::vector<std::pair<std::string_view, double>> totals;
        double total_ms = 0.0;
        for (const Span& span : pending_spans) {
            if (span.end >= raw->size() || (*raw)[span.end] < (*raw)[span.begin])
                continue;
            const double ms = static_cast<double>((*raw)[span.end] - (*raw)[span.begin]) / 1e6;
            total_ms += ms;
            const auto it = std::find_if(totals.begin(), totals.end(), [&](const auto& entry) {
                return entry.first == span.name;
            });
            if (it != totals.end())
                it->second += ms;
            else
                totals.emplace_back(span.name, ms);
        }
        std::stable_sort(totals.begin(), totals.end(),
                         [](const auto& a, const auto& b) { return a.second > b.second; });
        if (pending_sample.heavy) {
            std::fprintf(stderr,
                         "[gpu][window-passes-dirty] present=%llu draws=%u total_ms=%.3f |",
                         static_cast<unsigned long long>(pending_sample.present_index),
                         static_cast<unsigned>(pending_sample.draws), total_ms);
        } else {
            std::fprintf(stderr, "[gpu][window-passes] present=%zu total_ms=%.3f |",
                         pending_sample.present_index, total_ms);
        }
        for (const auto& [name, ms] : totals)
            std::fprintf(stderr, " %.*s=%.3f", static_cast<int>(name.size()), name.data(), ms);
        std::fputc('\n', stderr);
        pending.reset();
        pending_spans.clear();
    }
};

/**
 * Waits, on a thread of its own, for the fence that keeps the presenter from presenting, then
 * runs the wake callback: the presenter's host sleeps until that submission completes instead
 * of polling `SDL_QueryGPUFence`. D3D12 and Vulkan only: their `SDL_WaitForGPUFences` sleeps
 * without the device's submission lock (D3D12 by `d3d12-wait-fences-unlocked.patch`), while
 * `METAL_ReleaseFence` clears the command buffer another holder of the fence waits on.
 */
class SdlFenceWaiter {
public:
    static bool supported(SDL_GPUDevice* device) {
        const char* driver = SDL_GetGPUDeviceDriver(device);
        return driver &&
               (std::strcmp(driver, "direct3d12") == 0 || std::strcmp(driver, "vulkan") == 0);
    }

    explicit SdlFenceWaiter(SDL_GPUDevice* device)
        : device_(device), thread_([this] { run(); }) {}
    SdlFenceWaiter(const SdlFenceWaiter&) = delete;
    SdlFenceWaiter& operator=(const SdlFenceWaiter&) = delete;
    /** Joins after the wait in progress, which ends when its submission completes. */
    ~SdlFenceWaiter() {
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
        }
        armed_.notify_all();
        thread_.join();
    }

    /** Returns once the previous callback neither runs nor will run. */
    void set_wake(std::function<void()> wake) {
        std::lock_guard lock(wake_mutex_);
        wake_.swap(wake);
    }

    /**
     * Runs the callback once `fence` completes, also when it already has. The fence being
     * waited for is not armed twice: the callback its wait ends with covers both requests.
     */
    void arm(std::shared_ptr<OwnedSdlFence> fence) {
        {
            std::lock_guard lock(mutex_);
            if (failed_ || fence == waiting_ || fence == pending_)
                return;
            // The fence this one replaces is released after the lock.
            pending_.swap(fence);
        }
        armed_.notify_one();
    }

private:
    void run() {
        std::unique_lock lock(mutex_);
        for (;;) {
            armed_.wait(lock, [&] { return stopping_ || pending_; });
            if (stopping_)
                return;
            waiting_ = std::exchange(pending_, nullptr);
            // Its own reference: the presenter may release the fence while it is waited for.
            std::shared_ptr<OwnedSdlFence> fence = waiting_;
            lock.unlock();
            const bool completed = wait_sdl_gpu_fence(device_, fence->get());
            if (!completed)
                std::fprintf(stderr,
                             "[window-present] SDL_WaitForGPUFences failed, the presenter is "
                             "polled from now on: %s\n",
                             SDL_GetError());
            fence.reset();
            lock.lock();
            // A failed wait may fail at once every time: no later fence is waited for.
            failed_ = failed_ || !completed;
            waiting_.reset();
            lock.unlock();
            {
                std::lock_guard wake_lock(wake_mutex_);
                if (wake_)
                    wake_();
            }
            lock.lock();
        }
    }

    SDL_GPUDevice* device_;
    std::mutex mutex_;
    std::condition_variable armed_;
    /** The next fence to wait for, and the one being waited for. Guarded by `mutex_`. */
    std::shared_ptr<OwnedSdlFence> pending_;
    std::shared_ptr<OwnedSdlFence> waiting_;
    bool failed_ = false;
    bool stopping_ = false;
    /** Held while the callback runs, so that replacing it waits for the run to end. */
    std::mutex wake_mutex_;
    std::function<void()> wake_;
    /** Last: the thread reads the members above. */
    std::thread thread_;
};

class SdlWindowPresenter final : public WindowPresenter {
public:
    using Device = std::unique_ptr<SDL_GPUDevice, decltype(&SDL_DestroyGPUDevice)>;

    explicit SdlWindowPresenter(SDL_Window* window)
        : SdlWindowPresenter(
              window,
              Device(create_compiled_shader_device(environment_variable("BBLITE_GPU_DEBUG") == "1"),
                     &SDL_DestroyGPUDevice)) {}
    SdlWindowPresenter(SDL_Window* window, Device device)
        : window_(window), device_(std::move(device)), shared_(device_.get()) {
        if (!device_)
            gpu_error("SDL_CreateGPUDevice Window");
        if (!SDL_SetGPUAllowedFramesInFlight(device_.get(), 3))
            gpu_error("SDL_SetGPUAllowedFramesInFlight Window");
        configure_sdl_canvas_window(device_.get(), window_);
        if (!SDL_ClaimWindowForGPUDevice(device_.get(), window_))
            gpu_error("SDL_ClaimWindowForGPUDevice Window");
        try {
            const FrameOptions frame_options = read_frame_options();
            const SDL_PropertiesID window_props = SDL_GetWindowProperties(window_);
            const bool display_paced =
                window_props &&
                SDL_GetBooleanProperty(window_props, "bblite.gpu.display_paced", false);
            if (display_paced || frame_device_options(frame_options).immediate_present) {
                apply_display_paced(display_paced, false);
            }
            const auto swapchain_format =
                SDL_GetGPUSwapchainTextureFormat(device_.get(), window_);
            ui_samples_ = sprite_ui_sdl_gpu_layer_samples(
                device_.get(), swapchain_format, frame_options.page_ui_sample_count());
#if BBLITE_HAS_UI
            // Pre-warm UI shaders, PSOs, and samplers on the presenter thread while the
            // application realm boots in parallel so present=0 pays zero UI PSO latency.
            create_sprite_ui_sdl_gpu_resources(device_.get(), swapchain_format, ui_, ui_samples_);
            ui_.filters.ensure_pipeline(device_.get());
#endif
        } catch (...) {
            release_sprite_ui_sdl_gpu_resources(device_.get(), ui_);
            SDL_ReleaseWindowFromGPUDevice(device_.get(), window_);
            throw;
        }
    }
    ~SdlWindowPresenter() override {
        // The fence waiter uses the device: it is joined, and its fences released, first.
        fence_waiter_.reset();
        // The fences and image owners below still belong to the submissions if the wait fails.
        if (!SDL_WaitForGPUIdle(device_.get()))
            terminate_after("Window SDL_WaitForGPUIdle", SDL_GetError());
        in_flight_.clear();
        release_sprite_ui_sdl_gpu_resources(device_.get(), ui_);
        composite_.release(device_.get());
        SDL_ReleaseWindowFromGPUDevice(device_.get(), window_);
    }
    OffscreenDevice& device() override { return shared_; }

    void set_display_paced(bool display_paced) override {
        apply_display_paced(display_paced, cpu_profile_);
    }

    bool can_present() override {
        while (!in_flight_.empty() &&
               SDL_QueryGPUFence(device_.get(), in_flight_.front().fence->get()))
            in_flight_.pop_front();
        if (in_flight_.size() < 3)
            return true;
        // The oldest submission's completion makes room: a fence that completed since the
        // query above still runs the wake callback.
        if (fence_waiter_)
            fence_waiter_->arm(in_flight_.front().fence);
        return false;
    }
    bool set_wake_callback(std::function<void()> wake) override {
        if (!SdlFenceWaiter::supported(device_.get()))
            return false;
        if (!fence_waiter_ && wake)
            fence_waiter_ = std::make_unique<SdlFenceWaiter>(device_.get());
        if (fence_waiter_)
            fence_waiter_->set_wake(std::move(wake));
        return true;
    }
    bool present(std::span<const WindowCanvasFrame> frames, const UiRenderFrame& ui,
                 const std::string& capture) override {
        return present_with_ui_change(frames, ui, capture, true);
    }
    bool present_with_ui_change(std::span<const WindowCanvasFrame> frames, const UiRenderFrame& ui,
                                const std::string& capture, bool ui_changed) override {
        const double started = cpu_profile_ ? monotonic_milliseconds() : 0;
        SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device_.get())};
        if (!command)
            gpu_error("SDL_AcquireGPUCommandBuffer Window");
        const double command_acquired = cpu_profile_ ? monotonic_milliseconds() : 0;
        SDL_GPUTexture* swapchain = nullptr;
        Uint32 width = 0, height = 0;
        if (!command.acquire_swapchain(window_, &swapchain, &width, &height))
            gpu_error("SDL_WaitAndAcquireGPUSwapchainTexture Window");
        if (!swapchain || width == 0 || height == 0)
            return false;
        if (ui.width != width || ui.height != height) {
            // Swapchain resized between UI recording and acquisition; clear the acquired
            // swapchain texture and return false so the window realm re-records UI at the
            // new extent instead of issuing an MSAA ResolveSubresource with mismatched sizes.
            SDL_GPUColorTargetInfo clear_target{};
            clear_target.texture = swapchain;
            clear_target.load_op = SDL_GPU_LOADOP_CLEAR;
            clear_target.store_op = SDL_GPU_STOREOP_STORE;
            clear_target.clear_color = SDL_FColor{0, 0, 0, 1};
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &clear_target, 1, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass Window resize clear");
            pass.end();
            in_flight_.push_back(
                {submit(command, "SDL_SubmitGPUCommandBufferAndAcquireFence Window resize clear"),
                 {}});
            return false;
        }
        const double swapchain_acquired = cpu_profile_ ? monotonic_milliseconds() : 0;
        const auto format = SDL_GetGPUSwapchainTextureFormat(device_.get(), window_);
        const auto find_external_frame = [&](std::uint64_t id) -> const WindowCanvasFrame* {
            const auto texture = std::find_if(ui.textures.begin(), ui.textures.end(),
                                              [&](const auto& value) { return value.id == id; });
            if (texture == ui.textures.end() || texture->external_canvas == invalid_handle)
                return nullptr;
            const auto found = std::find_if(frames.begin(), frames.end(), [&](const auto& frame) {
                return frame.element.value == texture->external_canvas;
            });
            return found == frames.end() ? nullptr : &*found;
        };
        const auto is_external_draw = [&](const UiRenderDraw& draw) {
            if (!draw.texture_id)
                return false;
            const auto texture = std::find_if(ui.textures.begin(), ui.textures.end(),
                                              [&](const auto& value) {
                                                  return value.id == draw.texture_id;
                                              });
            return texture != ui.textures.end() && texture->external_canvas != invalid_handle;
        };
        const auto find_external_image = [&](const WindowCanvasFrame* found) -> const SdlOffscreenImage* {
            if (!found || !found->frame.image)
                return nullptr;
            const auto* image = dynamic_cast<const SdlOffscreenImage*>(found->frame.image.get());
            if (!image)
                throw std::runtime_error("Window received an incompatible canvas GPU image.");
            return image;
        };
        std::optional<UiOverlayPlan> overlay_plan;
        if (ui_samples_.has_value() || !ui.backdrops.empty()) {
            overlay_plan = ui_overlay_plan(
                ui, is_external_draw,
                [&](std::uint64_t id) -> std::optional<UiExternalCanvasExtent> {
                    const WindowCanvasFrame* found = find_external_frame(id);
                    const SdlOffscreenImage* image = find_external_image(found);
                    if (!image || found->frame.width == 0 || found->frame.height == 0)
                        return std::nullopt;
                    return UiExternalCanvasExtent{found->frame.width, found->frame.height,
                                                  image->opaque};
                });
        }
        const bool readable =
            !capture.empty() || (!overlay_plan.has_value() && ui_frame_reads_target(ui));
        const bool target_created = readable && (!composite_.texture || composite_.width != width ||
                                                 composite_.height != height);
        auto* destination =
            composite_.target(device_.get(), swapchain, format, width, height, readable);
        const SDL_FColor destination_clear{0, 0, 0, 1};
        const double target_prepared = cpu_profile_ ? monotonic_milliseconds() : 0;

        const auto external_texture = [&](std::uint64_t id) -> SDL_GPUTexture* {
            const SdlOffscreenImage* image = find_external_image(find_external_frame(id));
            return image ? image->texture : nullptr;
        };
        if (capture.empty())
            gpu_pass_profiler_.begin_present(device_.get(), presented_,
                                             ui_changed ? ui.draws.size() : 0u);
        else
            gpu_pass_profiler_.poll();
        const SpriteUiSdlGpuProfileHooks profile_hooks = gpu_pass_profiler_.hooks();
        const SpriteUiSdlGpuProfileHooks* active_profile_hooks =
            gpu_pass_profiler_.active_frame ? &profile_hooks : nullptr;
        SpriteUiSdlCpuSample ui_sample;
        render_sprite_ui_sdl_gpu_frame(device_.get(), command, destination, format, ui_, ui,
                                       external_texture,
                                       cpu_profile_ || gpu_pass_profiler_.active_frame ? &ui_sample
                                                                                       : nullptr,
                                       ui_samples_, destination_clear, ui_changed, true,
                                       overlay_plan ? &*overlay_plan : nullptr,
                                       sdl_offscreen_image_format, width, height,
                                       active_profile_hooks);
        gpu_pass_profiler_.record_draws(ui_sample.draws);
        const double ui_recorded = cpu_profile_ ? monotonic_milliseconds() : 0;
        if (destination != swapchain) {
            const detail::ScopedUiGpuSpan blit_span(active_profile_hooks, command, "present_blit");
            UiSdlReadableSurface::present(command, destination, swapchain, width, height);
        }
        const double blit_recorded = cpu_profile_ ? monotonic_milliseconds() : 0;
        if (!capture.empty()) {
            save_texture_png(device_.get(), command, destination, format, width, height, capture);
        } else if (gpu_pass_profiler_.active_frame) {
            auto shared_fence = std::make_shared<OwnedSdlFence>(
                nullptr, OwnedSdlFence::deleter_type{device_.get()});
            gpu_pass_profiler_.resolve_in_command(command, shared_fence);
            SDL_GPUFence* submitted = command.submit_with_fence();
            if (!submitted) {
                gpu_pass_profiler_.discard_pending();
                gpu_error("SDL_SubmitGPUCommandBufferAndAcquireFence Window");
            }
            shared_fence->reset(submitted);
            in_flight_.push_back({std::move(shared_fence), {frames.begin(), frames.end()}});
        } else {
            in_flight_.push_back(
                {submit(command, "SDL_SubmitGPUCommandBufferAndAcquireFence Window"),
                 {frames.begin(), frames.end()}});
        }
        if (cpu_profile_) {
            const double finished = monotonic_milliseconds();
            if (presented_ % 30 == 0 || finished - started >= 1 || target_created ||
                ui_sample.geometry_buffers_created || ui_sample.pipelines_created ||
                ui_sample.textures_created || ui_sample.textures_released) {
                const auto canvas_sequence = frames.empty() ? 0 : frames.front().frame.sequence;
                std::fprintf(stderr,
                             "[cpu][window-sdl-present] present=%zu canvas=%llu total_ms=%.3f "
                             "command_ms=%.3f swapchain_ms=%.3f target_ms=%.3f ui_ms=%.3f "
                             "resources_ms=%.3f geometry_upload_ms=%.3f texture_upload_ms=%.3f "
                             "upload_batch_ms=%.3f record_ms=%.3f blit_ms=%.3f "
                             "submit_capture_ms=%.3f capture=%d target_created=%d "
                             "geometry_buffers_created=%zu pipelines_created=%zu "
                             "textures_created=%zu textures_released=%zu texture_bytes=%zu "
                             "vertex_bytes=%zu index_bytes=%zu draws=%zu segments=%zu "
                             "backdrops=%zu composites=%zu in_flight=%zu "
                             "pool=%zu/%zu/%zu pool_mb=%.1f\n",
                             presented_, static_cast<unsigned long long>(canvas_sequence),
                             finished - started, command_acquired - started,
                             swapchain_acquired - command_acquired,
                             target_prepared - swapchain_acquired, ui_recorded - target_prepared,
                             ui_sample.resources_ms, ui_sample.geometry_upload_ms,
                             ui_sample.texture_upload_ms, ui_sample.upload_batch_ms,
                             ui_sample.record_ms, blit_recorded - ui_recorded,
                             finished - blit_recorded, !capture.empty(), target_created,
                             ui_sample.geometry_buffers_created, ui_sample.pipelines_created,
                             ui_sample.textures_created, ui_sample.textures_released,
                             ui_sample.texture_bytes, ui_sample.vertex_bytes, ui_sample.index_bytes,
                             ui_sample.draws, ui_sample.segments, ui.backdrops.size(),
                             ui.composites.size(), in_flight_.size(), ui_sample.pool_hits,
                             ui_sample.pool_misses, ui_sample.pool_evictions,
                             static_cast<double>(ui_sample.pool_bytes) / (1024.0 * 1024.0));
            }
        }
        ++presented_;
        return true;
    }

private:
    void apply_display_paced(bool display_paced, bool log_profile) {
        const auto mode =
            frame_device_options(read_frame_options()).immediate_present &&
                    SDL_WindowSupportsGPUPresentMode(device_.get(), window_,
                                                     SDL_GPU_PRESENTMODE_IMMEDIATE)
                ? SDL_GPU_PRESENTMODE_IMMEDIATE
                : (display_paced && SDL_WindowSupportsGPUPresentMode(
                                        device_.get(), window_, SDL_GPU_PRESENTMODE_MAILBOX)
                       ? SDL_GPU_PRESENTMODE_MAILBOX
                       : SDL_GPU_PRESENTMODE_VSYNC);
        if (mode != present_mode_) {
            if (!SDL_SetGPUSwapchainParameters(device_.get(), window_,
                                               SDL_GPU_SWAPCHAINCOMPOSITION_SDR, mode))
                gpu_error("SDL_SetGPUSwapchainParameters Window");
            present_mode_ = mode;
        }
        if (log_profile) {
            const char* mode_name = mode == SDL_GPU_PRESENTMODE_IMMEDIATE
                                        ? "immediate"
                                        : (mode == SDL_GPU_PRESENTMODE_MAILBOX ? "mailbox"
                                                                               : "fifo");
            std::fprintf(stderr, "[window-present] backend=sdl_gpu display_paced=%d mode=%s\n",
                         display_paced, mode_name);
        }
    }

    std::shared_ptr<OwnedSdlFence> submit(SdlGpuCommand& command, const char* operation) {
        auto fence = std::make_shared<OwnedSdlFence>(
            command.submit_with_fence(), OwnedSdlFence::deleter_type{device_.get()});
        if (!*fence)
            gpu_error(operation);
        return fence;
    }

    struct InFlight {
        /** Shared with the fence waiter and with a GPU pass profile's readback. */
        std::shared_ptr<OwnedSdlFence> fence;
        std::vector<WindowCanvasFrame> leases;
    };
    SDL_Window* window_;
    Device device_;
    SdlOffscreenDevice shared_;
    SpriteUiSdlResources ui_;
    /** The page UI's multisampled layer (`FrameOptions::page_ui_sample_count`). */
    std::optional<SDL_GPUSampleCount> ui_samples_;
    UiSdlReadableSurface composite_;
    std::deque<InFlight> in_flight_;
    /** Created with the first wake callback, where `SdlFenceWaiter::supported`. */
    std::unique_ptr<SdlFenceWaiter> fence_waiter_;
    WindowGpuPassProfiler gpu_pass_profiler_;
    SDL_GPUPresentMode present_mode_ = SDL_GPU_PRESENTMODE_VSYNC;
    const bool cpu_profile_ = environment_variable("BBLITE_CPU_PROFILE") == "1";
    std::size_t presented_ = 0;
};
#if defined(_WIN32)
class PendingSdlWindowPresenter final : public PendingWindowPresenter {
public:
    PendingSdlWindowPresenter(bool debug, bool prefer_d3d12, std::function<void()> on_ready)
        : device_(nullptr, &SDL_DestroyGPUDevice) {
        thread_ = std::thread([this, debug, prefer_d3d12, on_ready = std::move(on_ready)]() {
            SDL_GPUDevice* created = create_compiled_shader_device(debug, prefer_d3d12);
            if (created)
                device_.reset(created);
            else
                error_ = SDL_GetError();
            ready_.store(true, std::memory_order_release);
            if (on_ready)
                on_ready();
        });
    }

    ~PendingSdlWindowPresenter() override {
        if (thread_.joinable())
            thread_.join();
        // `device_` destroys any unclaimed SDL_GPUDevice automatically.
    }

    bool ready() const override { return ready_.load(std::memory_order_acquire); }

    std::shared_ptr<WindowPresenter> finish(SDL_Window* window) override {
        if (thread_.joinable())
            thread_.join();
        if (!device_) {
            const std::string detail = error_.empty() ? "unknown error" : error_;
            throw std::runtime_error("SDL_CreateGPUDevice Window: " + detail);
        }
        return std::make_shared<SdlWindowPresenter>(window, std::move(device_));
    }

private:
    SdlWindowPresenter::Device device_;
    std::string error_;
    std::atomic<bool> ready_{false};
    std::thread thread_;
};
#endif
} // namespace
std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window* window) {
    return std::make_shared<SdlWindowPresenter>(window);
}
std::unique_ptr<PendingWindowPresenter>
start_window_sdl_gpu_presenter(std::function<void()> on_ready) {
#if defined(_WIN32)
    // Read process environment hints on the main thread before spawning the device thread.
    const bool debug = environment_variable("BBLITE_GPU_DEBUG") == "1";
    const bool prefer_d3d12 = environment_variable("SDL_GPU_DRIVER").empty();
    return std::make_unique<PendingSdlWindowPresenter>(debug, prefer_d3d12, std::move(on_ready));
#else
    static_cast<void>(on_ready);
    return nullptr;
#endif
}
} // namespace bbl::pal
