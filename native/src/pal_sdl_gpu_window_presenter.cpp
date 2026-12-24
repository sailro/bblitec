#include <bblite/features/has_ui.hpp>
#include "pal_window_presenter.hpp"
#include <bblite/teardown.hpp>

#include "pal_sdl_gpu_offscreen.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_sdl_gpu_sprite_ui.hpp"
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
#include <thread>
#include <utility>
#include <vector>
#ifdef _WIN32
#include "pal_dxgi_frame_latency.hpp"
#endif

namespace bbl::pal {
namespace {
#ifdef _WIN32
constexpr const char* d3d12_waitable_swapchain_property = "bblite.gpu.d3d12.waitable_swapchain";
constexpr const char* d3d12_frame_latency_handle_property = "bblite.gpu.d3d12.frame_latency_handle";
#endif
/**
 * Waits, on a thread of its own, for the fence (or, on Win32 D3D12, the swapchain's DXGI
 * frame-latency waitable object) that keeps the presenter from presenting, then runs the wake
 * callback: the presenter's host sleeps until that submission or presentation completes instead
 * of polling `SDL_QueryGPUFence` or blocking `IDXGISwapChain::Present` under SDL's submit lock.
 * D3D12 and Vulkan only: their `SDL_WaitForGPUFences` sleeps without the device's submission lock
 * (D3D12 by `d3d12-wait-fences-unlocked.patch`), while Metal has no separate unlocked fence-waiter
 * path exercised here.
 */
class SdlFenceWaiter {
public:
    static bool supported(SDL_GPUDevice* device) {
        const char* driver = SDL_GetGPUDeviceDriver(device);
        return driver &&
               (std::strcmp(driver, "direct3d12") == 0 || std::strcmp(driver, "vulkan") == 0);
    }

    explicit SdlFenceWaiter(SDL_GPUDevice* device)
        : device_(device),
#ifdef _WIN32
          cancel_event_(CreateEventW(nullptr, TRUE, FALSE, nullptr)),
          cancel_event_error_(cancel_event_ ? 0 : GetLastError()),
          handle_failed_(cancel_event_ == nullptr),
#endif
          thread_([this] { run(); }) {
#ifdef _WIN32
        if (!cancel_event_)
            std::fprintf(stderr,
                         "[window-present] CreateEventW for swapchain latency waiter failed "
                         "(%lu); falling back to compositor pacing\n",
                         static_cast<unsigned long>(cancel_event_error_));
#endif
    }
    SdlFenceWaiter(const SdlFenceWaiter&) = delete;
    SdlFenceWaiter& operator=(const SdlFenceWaiter&) = delete;
    /** Joins after the wait in progress, cancelling any pending swapchain handle wait first. */
    ~SdlFenceWaiter() {
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
#ifdef _WIN32
            pending_handle_ = nullptr;
            pending_handle_acquired_ = nullptr;
            if (cancel_event_)
                SetEvent(cancel_event_);
#endif
        }
        armed_.notify_all();
        thread_.join();
#ifdef _WIN32
        if (cancel_event_)
            CloseHandle(cancel_event_);
#endif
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

#ifdef _WIN32
    /**
     * Waits once on the DXGI swapchain frame-latency handle and sets `acquired_flag` only when
     * `WaitForMultipleObjects` actually consumed a token (`WAIT_OBJECT_0 + 1`).
     */
    void arm_handle(HANDLE handle, std::atomic<bool>& acquired_flag) {
        {
            std::lock_guard lock(mutex_);
            if (stopping_ || handle_failed_ || !handle || !cancel_event_ ||
                handle == waiting_handle_ || handle == pending_handle_)
                return;
            ResetEvent(cancel_event_);
            pending_handle_ = handle;
            pending_handle_acquired_ = &acquired_flag;
        }
        armed_.notify_one();
    }

    /**
     * Cancels any queued or in-progress swapchain handle wait and blocks until the waiter thread
     * is no longer referencing the handle, so the swapchain can be resized, reconfigured, or
     * released without closing a waited handle.
     */
    void disarm_handle() {
        std::unique_lock lock(mutex_);
        pending_handle_ = nullptr;
        pending_handle_acquired_ = nullptr;
        if (waiting_handle_ != nullptr) {
            if (cancel_event_)
                SetEvent(cancel_event_);
            disarmed_.wait(lock, [&] { return waiting_handle_ == nullptr; });
            if (cancel_event_)
                ResetEvent(cancel_event_);
        }
    }

    bool handle_wait_active() {
        std::lock_guard lock(mutex_);
        return pending_handle_ != nullptr || waiting_handle_ != nullptr;
    }

    bool handle_failed() {
        std::lock_guard lock(mutex_);
        return handle_failed_;
    }
#endif

private:
    void notify() {
        std::lock_guard lock(wake_mutex_);
        if (wake_)
            wake_();
    }

    void run() {
        std::unique_lock lock(mutex_);
        for (;;) {
            armed_.wait(lock, [&] {
                return stopping_ || pending_ != nullptr
#ifdef _WIN32
                       || pending_handle_ != nullptr
#endif
                    ;
            });
            if (stopping_)
                return;
            if (pending_ != nullptr) {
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
                notify();
                lock.lock();
                continue;
            }
#ifdef _WIN32
            if (pending_handle_ != nullptr) {
                waiting_handle_ = std::exchange(pending_handle_, nullptr);
                std::atomic<bool>* acquired_flag = std::exchange(pending_handle_acquired_, nullptr);
                HANDLE handles[2] = {cancel_event_, waiting_handle_};
                lock.unlock();
                constexpr DWORD swapchain_wait_timeout_ms = 2000;
                const DWORD wait_result =
                    WaitForMultipleObjects(2, handles, FALSE, swapchain_wait_timeout_ms);
                bool notify_wake = false;
                bool failed_wait = false;
                if (wait_result == WAIT_OBJECT_0 + 1) {
                    if (acquired_flag)
                        acquired_flag->store(true, std::memory_order_release);
                    notify_wake = true;
                } else if (wait_result == WAIT_TIMEOUT) {
                    // Wake the host periodically without consuming a token so visibility,
                    // device loss, or shutdown can be observed even if DXGI stops signalling.
                    notify_wake = true;
                } else if (wait_result != WAIT_OBJECT_0) {
                    std::fprintf(stderr,
                                 "[window-present] WaitForMultipleObjects on swapchain latency "
                                 "handle failed (%lu); falling back to compositor pacing\n",
                                 static_cast<unsigned long>(GetLastError()));
                    failed_wait = true;
                    notify_wake = true;
                }
                lock.lock();
                handle_failed_ = handle_failed_ || failed_wait;
                waiting_handle_ = nullptr;
                disarmed_.notify_all();
                lock.unlock();
                if (notify_wake)
                    notify();
                lock.lock();
            }
#endif
        }
    }

    SDL_GPUDevice* device_;
    std::mutex mutex_;
    std::condition_variable armed_;
    std::condition_variable disarmed_;
    /** The next fence to wait for, and the one being waited for. Guarded by `mutex_`. */
    std::shared_ptr<OwnedSdlFence> pending_;
    std::shared_ptr<OwnedSdlFence> waiting_;
#ifdef _WIN32
    HANDLE cancel_event_ = nullptr;
    DWORD cancel_event_error_ = 0;
    HANDLE pending_handle_ = nullptr;
    HANDLE waiting_handle_ = nullptr;
    std::atomic<bool>* pending_handle_acquired_ = nullptr;
    bool handle_failed_ = false;
#endif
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
        : SdlWindowPresenter(window, Device(create_compiled_shader_device(
                                                environment_variable("BBLITE_GPU_DEBUG") == "1"),
                                            &SDL_DestroyGPUDevice)) {}
    SdlWindowPresenter(SDL_Window* window, Device device)
        : window_(window), device_(std::move(device)), shared_(device_.get()) {
        if (!device_)
            gpu_error("SDL_CreateGPUDevice Window");
        if (!SDL_SetGPUAllowedFramesInFlight(device_.get(), 3))
            gpu_error("SDL_SetGPUAllowedFramesInFlight Window");
        configure_sdl_canvas_window(device_.get(), window_);
        const FrameOptions frame_options = read_frame_options();
#ifdef _WIN32
        const bool allow_waitable_swapchain =
            frame_options.frame_budget() == 0 && frame_options.screenshot_path.empty() &&
            frame_options.frame_delta_ms <= 0.0 &&
            !frame_device_options(frame_options).immediate_present;
        if (const SDL_PropertiesID window_props = SDL_GetWindowProperties(window_))
            SDL_SetBooleanProperty(window_props, d3d12_waitable_swapchain_property,
                                   allow_waitable_swapchain);
#endif
        if (!SDL_ClaimWindowForGPUDevice(device_.get(), window_))
            gpu_error("SDL_ClaimWindowForGPUDevice Window");
        try {
            refresh_frame_latency_handle();
            const SDL_PropertiesID window_props = SDL_GetWindowProperties(window_);
            const bool display_paced =
                window_props &&
                SDL_GetBooleanProperty(window_props, "bblite.gpu.display_paced", false);
            display_paced_ = display_paced;
            if (display_paced || frame_device_options(frame_options).immediate_present) {
                apply_display_paced(display_paced, false);
            }
            const auto swapchain_format = SDL_GetGPUSwapchainTextureFormat(device_.get(), window_);
            ui_samples_ = sprite_ui_sdl_gpu_layer_samples(device_.get(), swapchain_format,
                                                          frame_options.page_ui_sample_count());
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
        display_paced_ = display_paced;
        apply_display_paced(display_paced, cpu_profile_);
    }

    bool has_swapchain_pacing() const override {
#ifdef _WIN32
        return latency_gate_.available();
#else
        return false;
#endif
    }

    void set_swapchain_paced(bool enabled) override {
#ifdef _WIN32
        if (swapchain_paced_ == enabled)
            return;
        swapchain_paced_ = enabled;
        if (!enabled)
            disarm_latency_waiter();
#else
        static_cast<void>(enabled);
#endif
    }

    bool can_present() override {
        while (!in_flight_.empty() &&
               SDL_QueryGPUFence(device_.get(), in_flight_.front().fence->get()))
            in_flight_.pop_front();
        if (in_flight_.size() >= 3) {
            // The oldest submission's completion makes room: a fence that completed since the
            // query above still runs the wake callback.
            if (fence_waiter_)
                fence_waiter_->arm(in_flight_.front().fence);
            return false;
        }
#ifdef _WIN32
        if (swapchain_paced_ && latency_gate_.available()) {
            const bool waiter_active = fence_waiter_ && fence_waiter_->handle_wait_active();
            const bool waiter_failed = fence_waiter_ && fence_waiter_->handle_failed();
            const bool ready = latency_gate_.try_acquire(
                waiter_active, waiter_failed, [&](HANDLE handle, std::atomic<bool>& acquired) {
                    if (fence_waiter_)
                        fence_waiter_->arm_handle(handle, acquired);
                });
            handle_latency_failure();
            return ready;
        }
#endif
        return true;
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
            auto fence =
                submit(command, "SDL_SubmitGPUCommandBufferAndAcquireFence Window resize clear");
            consume_latency_token();
            in_flight_.push_back({std::move(fence), {}});
            return false;
        }
        const double swapchain_acquired = cpu_profile_ ? monotonic_milliseconds() : 0;
        const auto format = SDL_GetGPUSwapchainTextureFormat(device_.get(), window_);
        // The textures engine canvases back, each with the canvas frame it samples (null when
        // this present carries none), found once: a draw's texture id is looked up among these
        // few, not among every texture of the frame.
        struct ExternalCanvasTexture {
            std::uint64_t id;
            const WindowCanvasFrame* frame;
        };
        std::vector<ExternalCanvasTexture> external_textures;
        for (const UiRenderTexture& texture : ui.textures) {
            if (texture.external_canvas == invalid_handle)
                continue;
            const auto found = std::find_if(frames.begin(), frames.end(), [&](const auto& frame) {
                return frame.element.value == texture.external_canvas;
            });
            external_textures.push_back({texture.id, found == frames.end() ? nullptr : &*found});
        }
        const auto find_external_texture = [&](std::uint64_t id) {
            return std::find_if(
                external_textures.begin(), external_textures.end(),
                [id](const ExternalCanvasTexture& value) { return value.id == id; });
        };
        const auto find_external_frame = [&](std::uint64_t id) -> const WindowCanvasFrame* {
            const auto found = find_external_texture(id);
            return found == external_textures.end() ? nullptr : found->frame;
        };
        const auto is_external_draw = [&](const UiRenderDraw& draw) {
            return draw.texture_id &&
                   find_external_texture(draw.texture_id) != external_textures.end();
        };
        const auto find_external_image =
            [&](const WindowCanvasFrame* found) -> const SdlOffscreenImage* {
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
        SpriteUiSdlCpuSample ui_sample;
        render_sprite_ui_sdl_gpu_frame(device_.get(), command, destination, format, ui_, ui,
                                       external_texture, cpu_profile_ ? &ui_sample : nullptr,
                                       ui_samples_, destination_clear, ui_changed, true,
                                       overlay_plan ? &*overlay_plan : nullptr, width, height);
        const double ui_recorded = cpu_profile_ ? monotonic_milliseconds() : 0;
        UiSdlReadableSurface::present(command, destination, swapchain, width, height);
        const double blit_recorded = cpu_profile_ ? monotonic_milliseconds() : 0;
        if (!capture.empty()) {
            save_texture_png(device_.get(), command, destination, format, width, height, capture);
            consume_latency_token();
        } else {
            auto fence = submit(command, "SDL_SubmitGPUCommandBufferAndAcquireFence Window");
            consume_latency_token();
            in_flight_.push_back({std::move(fence), {frames.begin(), frames.end()}});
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
    void refresh_frame_latency_handle() {
#ifdef _WIN32
        const SDL_PropertiesID window_props = SDL_GetWindowProperties(window_);
        const HANDLE handle = window_props
                                  ? static_cast<HANDLE>(SDL_GetPointerProperty(
                                        window_props, d3d12_frame_latency_handle_property, nullptr))
                                  : nullptr;
        latency_gate_.reset(handle);
        latency_fallback_handled_ = false;
#endif
    }

    void handle_latency_failure() {
#ifdef _WIN32
        if (!latency_gate_.failed() || latency_fallback_handled_)
            return;
        latency_fallback_handled_ = true;
        apply_display_paced(display_paced_, cpu_profile_);
#endif
    }

    void disarm_latency_waiter() {
#ifdef _WIN32
        if (fence_waiter_)
            fence_waiter_->disarm_handle();
#endif
    }

    void consume_latency_token() {
#ifdef _WIN32
        disarm_latency_waiter();
        latency_gate_.on_present();
        handle_latency_failure();
#endif
    }

    void apply_display_paced(bool display_paced, bool log_profile) {
        const bool immediate =
            frame_device_options(read_frame_options()).immediate_present &&
            SDL_WindowSupportsGPUPresentMode(device_.get(), window_, SDL_GPU_PRESENTMODE_IMMEDIATE);
        const bool use_waitable_vsync =
#ifdef _WIN32
            latency_gate_.available();
#else
            false;
#endif
        const auto mode =
            immediate ? SDL_GPU_PRESENTMODE_IMMEDIATE
                      : (!use_waitable_vsync && display_paced &&
                                 SDL_WindowSupportsGPUPresentMode(device_.get(), window_,
                                                                  SDL_GPU_PRESENTMODE_MAILBOX)
                             ? SDL_GPU_PRESENTMODE_MAILBOX
                             : SDL_GPU_PRESENTMODE_VSYNC);
        if (mode != present_mode_) {
            disarm_latency_waiter();
#ifdef _WIN32
            if (latency_gate_.failed()) {
                if (const SDL_PropertiesID window_props = SDL_GetWindowProperties(window_))
                    SDL_SetBooleanProperty(window_props, d3d12_waitable_swapchain_property, false);
            }
#endif
            if (!SDL_SetGPUSwapchainParameters(device_.get(), window_,
                                               SDL_GPU_SWAPCHAINCOMPOSITION_SDR, mode))
                gpu_error("SDL_SetGPUSwapchainParameters Window");
            present_mode_ = mode;
            refresh_frame_latency_handle();
        }
        if (log_profile) {
            const char* mode_name =
                mode == SDL_GPU_PRESENTMODE_IMMEDIATE
                    ? "immediate"
                    : (mode == SDL_GPU_PRESENTMODE_MAILBOX ? "mailbox" : "fifo");
            std::fprintf(stderr,
                         "[window-present] backend=sdl_gpu display_paced=%d mode=%s "
                         "swapchain_pacing=%d\n",
                         display_paced, mode_name, has_swapchain_pacing() ? 1 : 0);
        }
    }

    std::shared_ptr<OwnedSdlFence> submit(SdlGpuCommand& command, const char* operation) {
        auto fence = std::make_shared<OwnedSdlFence>(command.submit_with_fence(),
                                                     OwnedSdlFence::deleter_type{device_.get()});
        if (!*fence)
            gpu_error(operation);
        return fence;
    }

    struct InFlight {
        /** Shared with the fence waiter. */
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
#ifdef _WIN32
    DxgiFrameLatencyGate latency_gate_;
    bool swapchain_paced_ = false;
    bool latency_fallback_handled_ = false;
#endif
    bool display_paced_ = false;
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
