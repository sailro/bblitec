#include "pal_ui_rml.cpp"
#include "pal_platform_events.hpp"
#include "pal_window_frame_clock.hpp"
#ifdef _WIN32
#include "pal_dxgi_frame_latency.hpp"
#endif
#include <bblite/pal_animation_frame.hpp>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <stdexcept>
#include <thread>

namespace {
using bbl::pal::EventLoop;
using namespace std::chrono_literals;

std::atomic<bool> fixture_visible = true;
std::atomic<bool> fixture_budgeted = false;
std::atomic<bool> fixture_source_ready = false;
std::atomic<bool> allow_present = true;
std::atomic<int> presented_frames = 0;
std::atomic<int> raf_callbacks = 0;
std::atomic<int> clock_ticks = 0;
std::atomic<int> swapchain_paced_on = 0;
std::atomic<int> swapchain_paced_off = 0;
std::atomic<bool> swapchain_paced_current = false;
std::atomic<bool> freeze_after_frames = false;
std::atomic<bool> minimize_after_frames = false;
std::atomic<bool> idle_after_first_frame = false;
std::atomic<bool> ui_mutating_frame_limited = false;
std::atomic<bool> css_anim_overlap = false;
std::atomic<int> css_anim_ui_changes = 0;
std::atomic<bool> css_anim_refuse_next = false;
std::atomic<bool> css_anim_heartbeat = false;
std::atomic<bool> quit_on_pacing_off = false;
std::atomic<bool> froze_canvas = false;
std::atomic<bool> wake_tested = false;
bbl::UiElementHandle hud_marker;
std::function<void()> presenter_wake_cb;
std::mutex wake_mutex;
std::thread wake_thread;
std::thread quit_thread;
std::atomic<int> current_scenario = 0;
EventLoop::Clock::time_point deadline;

void require(bool condition, const char* message) {
    if (!condition)
        throw std::runtime_error(message);
}

void join_helper_threads() {
    if (wake_thread.joinable())
        wake_thread.join();
    if (quit_thread.joinable())
        quit_thread.join();
}
} // namespace

namespace bbl::pal {
class StalledCompositorClock {
public:
    explicit StalledCompositorClock(bool = false, bool = false) {}
    bool available() const { return true; }
    void set_notifier(std::function<void()>) {}
    bool has_latest() const { return css_anim_heartbeat.load(); }
    std::optional<EventLoop::Clock::time_point> take_latest() {
        if (EventLoop::Clock::now() >= deadline)
            throw std::runtime_error("Swapchain pacing fixture timed out in scenario " +
                                     std::to_string(current_scenario.load()) +
                                     " presented=" + std::to_string(presented_frames.load()) +
                                     " raf=" + std::to_string(raf_callbacks.load()) +
                                     " on=" + std::to_string(swapchain_paced_on.load()) +
                                     " off=" + std::to_string(swapchain_paced_off.load()) +
                                     " vis=" + std::to_string(fixture_visible.load() ? 1 : 0) +
                                     " allow=" + std::to_string(allow_present.load() ? 1 : 0));
        if (css_anim_heartbeat.exchange(false))
            return EventLoop::Clock::now();
        // In interactive mode, deliver only one startup heartbeat (before the first canvas frame
        // exists), then stall completely (simulating a VRR/G-Sync compositor clock stall).
        if (ui_mutating_frame_limited.load()) {
            // Tick compositor clock at ~60 Hz (every 16 ms) while the canvas skips frames and
            // RAF mutates UI every callback: verifies RAF stays bounded by display rate (~60 Hz)
            // rather than spinning unthrottled under defer_ui_only_present.
            if (!fixture_source_ready.load())
                return std::nullopt;
            const auto now = EventLoop::Clock::now();
            static EventLoop::Clock::time_point last_tick{};
            if (clock_ticks.load() == 0 || now - last_tick >= 16ms) {
                last_tick = now;
                ++clock_ticks;
                return now;
            }
            return std::nullopt;
        }
        if (!fixture_budgeted.load()) {
            if (!fixture_source_ready.load())
                return std::nullopt;
            if (clock_ticks.load() == 0) {
                ++clock_ticks;
                return EventLoop::Clock::time_point{} + 1ms;
            }
            return std::nullopt;
        }
        const int tick = ++clock_ticks;
        return EventLoop::Clock::time_point{} + std::chrono::milliseconds(tick);
    }
};
} // namespace bbl::pal

static SDL_Window* hidden_fixture_window(const char* title, int width, int height,
                                         SDL_WindowFlags flags) {
    return SDL_CreateWindow(title, width, height, flags | SDL_WINDOW_HIDDEN);
}
static SDL_WindowFlags fixture_window_flags(SDL_Window*) {
    return fixture_visible.load() ? 0 : SDL_WINDOW_MINIMIZED;
}
#define SDL_CreateWindow hidden_fixture_window
#define SDL_GetWindowFlags fixture_window_flags
#define WindowFrameClock StalledCompositorClock
#include "pal_window_realm.cpp"
#undef WindowFrameClock
#undef SDL_GetWindowFlags
#undef SDL_CreateWindow
#include "pal_media_query.cpp"
#include "window-frame-unit-fixture.hpp"

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) {
    throw std::runtime_error("Unexpected fixture dataset replay");
}
} // namespace bbl

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char* name) {
    const std::string_view key(name);
    if (key == "BBLITE_TEST_PASS")
        return "1";
    if (fixture_budgeted.load() && key == "BBLITE_MAX_FRAMES")
        return "3";
    return {};
}
double performance_milliseconds() { return monotonic_milliseconds(); }
double monotonic_milliseconds() {
    return std::chrono::duration<double, std::milli>(EventLoop::Clock::now().time_since_epoch())
        .count();
}
const char* bblite_build_stamp() { return "fixture-build-stamp"; }
void report_build_stamp() {}

struct SwapchainPacingPresenter final : WindowPresenter {
    OffscreenDevice graphics;
    ~SwapchainPacingPresenter() override { join_helper_threads(); }
    OffscreenDevice& device() override { return graphics; }
    bool has_swapchain_pacing() const override { return true; }
    void set_swapchain_paced(bool enabled) override {
        const bool prev = swapchain_paced_current.exchange(enabled);
        if (enabled && !prev) {
            ++swapchain_paced_on;
        } else if (!enabled && prev) {
            ++swapchain_paced_off;
            if (quit_on_pacing_off.load()) {
                SDL_Event event{};
                event.type = SDL_EVENT_QUIT;
                require(SDL_PushEvent(&event), "Fixture quit event failed");
            }
        }
    }
    bool set_wake_callback(std::function<void()> wake) override {
        std::lock_guard lock(wake_mutex);
        presenter_wake_cb = std::move(wake);
        return true;
    }
    bool can_present() override {
        // The swapchain is busy on the turn after a present, which collects the next canvas frame:
        // the turn that presents it finds it pending, not new. The wake ends that turn's wait, as
        // the swapchain's does.
        if (css_anim_refuse_next.exchange(false)) {
            std::lock_guard lock(wake_mutex);
            if (presenter_wake_cb)
                presenter_wake_cb();
            return false;
        }
        if (!allow_present.load()) {
            // Simulate an async DXGI waitable object completion waking the window loop.
            if (!wake_tested.exchange(true)) {
                if (wake_thread.joinable())
                    wake_thread.join();
                wake_thread = std::thread([] {
                    std::this_thread::sleep_for(5ms);
                    allow_present.store(true);
                    std::lock_guard lock(wake_mutex);
                    if (presenter_wake_cb)
                        presenter_wake_cb();
                });
            }
            return false;
        }
        return true;
    }
    bool present(std::span<const WindowCanvasFrame> frames, const UiRenderFrame& ui,
                 const std::string& capture) override {
        return present_with_ui_change(frames, ui, capture, true);
    }
    bool present_with_ui_change(std::span<const WindowCanvasFrame> frames, const UiRenderFrame&,
                                const std::string&, bool ui_changed) override {
        if (!frames.empty()) {
            const int count = ++presented_frames;
            if (css_anim_overlap.load()) {
                if (count > 2 && ui_changed)
                    ++css_anim_ui_changes;
                // Presents 4 ms apart (~250 Hz): an animation held to a fixed interval misses most. A sleep
                // rounds up to the system timer, which would space them past such an interval.
                const auto presented_at = EventLoop::Clock::now();
                while (EventLoop::Clock::now() - presented_at < 4ms)
                    std::this_thread::yield();
                css_anim_refuse_next.store(true);
                if (count >= 35) {
                    SDL_Event event{};
                    event.type = SDL_EVENT_QUIT;
                    require(SDL_PushEvent(&event), "Fixture quit event failed");
                }
                return true;
            }
            if (!fixture_budgeted.load() && !idle_after_first_frame.load() &&
                !ui_mutating_frame_limited.load() && count == 2 && !wake_tested.load()) {
                // Force one can_present() refusal to verify async presenter_wake recovery.
                allow_present.store(false);
            }
            if (minimize_after_frames.load() && count == 4) {
                fixture_visible.store(false);
            }
            if (!fixture_budgeted.load() && !freeze_after_frames.load() &&
                !minimize_after_frames.load() && !idle_after_first_frame.load() &&
                !ui_mutating_frame_limited.load() && count >= 5) {
                SDL_Event event{};
                event.type = SDL_EVENT_QUIT;
                require(SDL_PushEvent(&event), "Fixture quit event failed");
            }
        }
        return true;
    }
};

std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window*) {
    return std::make_shared<SwapchainPacingPresenter>();
}
} // namespace bbl::pal

namespace {
void request_next(bbl::pal::WorkerRealm& realm,
                  const std::shared_ptr<bbl::pal::OffscreenRun>& run) {
    realm.request_animation_frame([&realm, run](double) {
        const int cb = ++raf_callbacks;
        if (ui_mutating_frame_limited.load()) {
            // Mutate UI every RAF (triggering doc_pending + defer_ui_only_present), sleep 0.2 ms
            // so overlapped_tick batches aren't ready immediately, and publish a canvas frame only
            // every 4th callback.
            auto& engine = bbl::pal::window_document_engine();
            ui_set_attribute(engine, hud_marker, "style",
                             (cb % 2 == 0) ? "width:20px;height:10px;background-color:red;"
                                           : "width:24px;height:10px;background-color:blue;");
            std::this_thread::sleep_for(200us);
            if (cb % 4 == 1)
                run->publish(40, 40, std::make_shared<bbl::pal::OffscreenImage>());
            if (cb == 1 && !quit_thread.joinable()) {
                quit_thread = std::thread([] {
                    std::this_thread::sleep_for(80ms);
                    SDL_Event event{};
                    event.type = SDL_EVENT_QUIT;
                    SDL_PushEvent(&event);
                });
            }
            if (cb < 500)
                request_next(realm, run);
            return;
        }
        if (idle_after_first_frame.load()) {
            // Publish only on the first RAF; on the second RAF publish nothing and verify that
            // swapchain_ticks drops to false so RAF #3 does not run while the clock is stalled.
            if (cb == 1)
                run->publish(40, 40, std::make_shared<bbl::pal::OffscreenImage>());
            if (cb == 2 && !quit_thread.joinable()) {
                quit_thread = std::thread([] {
                    std::this_thread::sleep_for(40ms);
                    SDL_Event event{};
                    event.type = SDL_EVENT_QUIT;
                    SDL_PushEvent(&event);
                });
            }
            if (cb < 200)
                request_next(realm, run);
            return;
        }
        if (css_anim_overlap.load() && cb == 3) {
            // A heartbeat during a callback starts the next one ahead of the present: from then
            // on every frame overlaps the submission of the previous one.
            css_anim_heartbeat.store(true);
            std::this_thread::sleep_for(20ms);
        }
        run->publish(40, 40, std::make_shared<bbl::pal::OffscreenImage>());
        if (freeze_after_frames.load() && cb >= 4) {
            run->freeze();
            froze_canvas.store(true);
            return;
        }
        if (cb < (css_anim_overlap.load() ? 80 : 12))
            request_next(realm, run);
    });
}

void reset_state(int scenario, bool visible, bool budgeted, bool freeze_mode, bool minimize_mode,
                 bool idle_mode, bool ui_limited_mode = false, bool css_anim_mode = false) {
    join_helper_threads();
    current_scenario.store(scenario);
    fixture_visible.store(visible);
    fixture_budgeted.store(budgeted);
    fixture_source_ready.store(false);
    allow_present.store(true);
    presented_frames.store(0);
    raf_callbacks.store(0);
    clock_ticks.store(0);
    swapchain_paced_on.store(0);
    swapchain_paced_off.store(0);
    swapchain_paced_current.store(false);
    freeze_after_frames.store(freeze_mode);
    minimize_after_frames.store(minimize_mode);
    idle_after_first_frame.store(idle_mode);
    ui_mutating_frame_limited.store(ui_limited_mode);
    css_anim_overlap.store(css_anim_mode);
    css_anim_ui_changes.store(0);
    css_anim_refuse_next.store(false);
    css_anim_heartbeat.store(false);
    quit_on_pacing_off.store(freeze_mode || minimize_mode);
    froze_canvas.store(false);
    wake_tested.store(false);
    deadline = EventLoop::Clock::now() + 5s;
}

#ifdef _WIN32
void test_dxgi_frame_latency_gate_with_semaphore() {
    HANDLE sem = CreateSemaphoreW(nullptr, 2, 128, nullptr);
    require(sem != nullptr, "CreateSemaphoreW failed");
    bbl::pal::DxgiFrameLatencyGate gate;
    gate.reset(sem);

    // 1. Real debt accumulation & draining: drain initial 2 tokens, then record 40 unwaited
    //    splash presents BEFORE DXGI completions arrive so debt_ reaches 40.
    int armed_count = 0;
    auto arm_noop = [&](HANDLE, std::atomic<bool>&) { ++armed_count; };
    gate.on_present();
    gate.on_present();
    require(gate.debt() == 0, "First two unwaited presents should drain initial semaphore count");
    for (int i = 0; i < 40; ++i)
        gate.on_present();
    require(gate.debt() == 40, "40 unwaited presents on empty semaphore must record debt=40");
    // Simulate DXGI releasing all 42 completed frames back to the semaphore.
    require(ReleaseSemaphore(sem, 42, nullptr), "ReleaseSemaphore burst failed");
    // First paced acquire drains all 40 debt tokens and acquires 1 frame token (leaving 1).
    require(gate.try_acquire(false, false, arm_noop), "First paced acquire after debt failed");
    require(gate.debt() == 0 && gate.token_acquired(), "Debt not drained on first paced acquire");
    // Repeated try_acquire while token is already held must NOT consume a second token.
    require(gate.try_acquire(false, false, arm_noop), "Idempotent acquire failed");
    gate.on_present();
    // Second frame in flight consumes the last remaining token (semaphore 1 -> 0).
    require(gate.try_acquire(false, false, arm_noop), "Second in-flight acquire failed");
    gate.on_present();
    // Third frame MUST block because max latency is 2 and no frame completed yet.
    require(!gate.try_acquire(false, false, arm_noop),
            "Third in-flight frame bypassed max latency");
    require(armed_count == 1, "Waiter was not armed when semaphore was empty");

    // 2. Real async waiter thread: sets token_acquired_ BEFORE clearing waiter_active, verifying
    //    try_acquire never double-consumes a token across the race window.
    std::atomic<bool> waiter_active{true};
    std::atomic<bool>* waiter_flag = nullptr;
    require(!gate.try_acquire(false, false,
                              [&](HANDLE, std::atomic<bool>& flag) { waiter_flag = &flag; }),
            "Expected arm_waiter callback");
    require(waiter_flag != nullptr, "arm_waiter did not receive token flag");
    std::thread fake_waiter([&] {
        require(WaitForSingleObjectEx(sem, 2000, FALSE) == WAIT_OBJECT_0,
                "Fake waiter failed to acquire semaphore");
        waiter_flag->store(true, std::memory_order_release);
        waiter_active.store(false, std::memory_order_release);
    });
    require(!gate.try_acquire(waiter_active.load(std::memory_order_acquire), false, arm_noop),
            "try_acquire ignored active waiter");
    require(ReleaseSemaphore(sem, 1, nullptr), "ReleaseSemaphore waiter completion failed");
    fake_waiter.join();
    // Waiter set token_acquired_ and cleared waiter_active; try_acquire must return true without
    // polling the semaphore again (semaphore is currently 0).
    require(gate.try_acquire(waiter_active.load(std::memory_order_acquire), false, arm_noop),
            "try_acquire did not accept waiter-acquired token");
    require(gate.token_acquired(), "Expected waiter-acquired token to remain held");
    require(WaitForSingleObjectEx(sem, 0, FALSE) == WAIT_TIMEOUT,
            "Semaphore unexpectedly had spare tokens");
    gate.on_present();

    CloseHandle(sem);
}
#endif
} // namespace

int main() try {
    using namespace bbl;
    using namespace bbl::pal;
#ifdef _WIN32
    test_dxgi_frame_latency_gate_with_semaphore();
#endif
    const auto initialize = [](WorkerRealm& realm) {
        auto& engine = window_document_engine();
        const auto canvas = ui_create_element(engine, "canvas");
        ui_set_attribute(engine, canvas, "style", "width:40px;height:40px;");
        ui_append_to_root(engine, canvas);
        const auto element = ui_create_element(engine, "div");
        ui_set_attribute(engine, element, "style", "width:20px;height:10px;background-color:red;");
        ui_append_to_root(engine, element);
        hud_marker = element;
        const auto run = window_canvas(canvas)->rendering_context();
        require(window_element_size(canvas).width == 40, "Initial canvas layout failed");
        run->publish(40, 40, std::make_shared<OffscreenImage>());
        request_next(realm, run);
        fixture_source_ready.store(true);
    };
    EngineOptions options;
    options.width = 320;
    options.height = 200;

    // 1. Live visible canvas advances past a stalled compositor clock via swapchain pacing
    //    and recovers from an async can_present() refusal via presenter_wake.
    reset_state(1, true, false, false, false, false);
    require(run_window_application(initialize, options) == 0, "Live swapchain pacing run failed");
    join_helper_threads();
    require(clock_ticks.load() == 1, "Live swapchain pacing consumed extra compositor ticks");
    require(presented_frames.load() >= 5, "Live swapchain pacing stalled on stopped clock");
    require(swapchain_paced_on.load() >= 1, "Live visible canvas did not enable swapchain pacing");
    require(wake_tested.load(), "Presenter refusal wake path was not exercised");

    // 2. Freezing the canvas disables swapchain pacing cleanly (synchronous QUIT on off transition).
    reset_state(2, true, false, true, false, false);
    require(run_window_application(initialize, options) == 0, "Freeze fallback run failed");
    join_helper_threads();
    require(froze_canvas.load(), "Canvas did not freeze");
    require(swapchain_paced_on.load() >= 1 && swapchain_paced_off.load() >= 1 &&
                !swapchain_paced_current.load(),
            "Freezing the canvas did not disable swapchain pacing");

    // 3. Minimizing the window disables swapchain pacing cleanly (synchronous QUIT on off transition).
    reset_state(3, true, false, false, true, false);
    require(run_window_application(initialize, options) == 0, "Minimize fallback run failed");
    join_helper_threads();
    require(swapchain_paced_on.load() >= 1 && swapchain_paced_off.load() >= 1 &&
                !swapchain_paced_current.load(),
            "Minimizing the window did not disable swapchain pacing");

    // 4. Render-on-demand / paused live canvas whose callbacks publish nothing does NOT spin RAF.
    reset_state(4, true, false, false, false, true);
    require(run_window_application(initialize, options) == 0, "Idle render-on-demand run failed");
    join_helper_threads();
    require(raf_callbacks.load() <= 3,
            "Idle live canvas spun requestAnimationFrame without compositor heartbeats");

    // 5. Frame-limited live canvas with UI mutations on every RAF (triggers defer_ui_only_present
    //    and doc_pending) MUST stay bounded near the compositor rate (~5-12 callbacks in 80 ms,
    //    never spinning at hundreds/thousands per second).
    reset_state(5, true, false, false, false, false, true);
    require(run_window_application(initialize, options) == 0,
            "UI-mutating frame-limited run failed");
    join_helper_threads();
    require(raf_callbacks.load() <= 20,
            "UI-mutating frame-limited live canvas spun requestAnimationFrame unthrottled");

    // 6. Budgeted runs never enable swapchain pacing; they stay on the compositor clock.
    reset_state(6, true, true, false, false, false);
    require(run_window_application(initialize, options) == 0, "Budgeted run failed");
    join_helper_threads();
    require(swapchain_paced_on.load() == 0, "Budgeted run unexpectedly enabled swapchain pacing");

    // 7. Visible CSS animations over a continuously overlapped swapchain-paced live canvas
    //    must advance on each presentation, whatever the display's rate.
    const auto initialize_css_anim = [](WorkerRealm& realm) {
        auto& engine = window_document_engine();
        const auto style = ui_create_element(engine, "style");
        ui_set_style_keyframes(
            engine, style,
            "@keyframes drift{0%{transform:translateX(0px)}100%{transform:translateX(100px)}}");
        ui_add_class_style(
            engine, style, "anim",
            "width:20px;height:20px;background-color:red;animation:drift 1s linear infinite;");
        ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Head), style);
        const auto canvas = ui_create_element(engine, "canvas");
        ui_set_attribute(engine, canvas, "style", "width:40px;height:40px;");
        ui_append_to_root(engine, canvas);
        const auto animated = ui_create_element(engine, "div");
        ui_set_attribute(engine, animated, "class", "anim");
        ui_append_to_root(engine, animated);
        const auto run = window_canvas(canvas)->rendering_context();
        require(window_element_size(canvas).width == 40, "Initial animated canvas layout failed");
        run->publish(40, 40, std::make_shared<OffscreenImage>());
        request_next(realm, run);
        fixture_source_ready.store(true);
    };
    reset_state(7, true, false, false, false, false, false, true);
    require(run_window_application(initialize_css_anim, options) == 0,
            "CSS animation overlap run failed");
    join_helper_threads();
    require(presented_frames.load() >= 35, "CSS animation overlap run presented too few frames");
    require(css_anim_ui_changes.load() >= 25,
            "Visible CSS animations did not advance with the swapchain-paced live canvas");
    return 0;
} catch (const std::exception& error) {
    join_helper_threads();
    std::fprintf(stderr, "FAIL scenario=%d raf=%d presented=%d on=%d off=%d ui_anim=%d: %s\n",
                 current_scenario.load(), raf_callbacks.load(), presented_frames.load(),
                 swapchain_paced_on.load(), swapchain_paced_off.load(), css_anim_ui_changes.load(),
                 error.what());
    return 1;
}
