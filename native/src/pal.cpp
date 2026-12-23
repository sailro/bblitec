#include <bblite/features/offscreen_surfaces.hpp>
#include <bblite/features/physics_viewer.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/capture_run.hpp>
#include <bblite/pal.hpp>
#include "pal_file_io.hpp"
#include "pal_input_capabilities.hpp"
#include <bblite/runtime.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_event_loop.hpp>
#endif

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <functional>
#include <fstream>
#include <iterator>
#include <mutex>
#include <stdexcept>
#include <string_view>
#include <vector>
#include <utility>

#include <SDL3/SDL.h>
#if defined(SDL_PLATFORM_IOS) && !BBLITE_OFFSCREEN_SURFACES
#include "pal_platform_events.hpp"
#endif

#if defined(_WIN32)
#define NOMINMAX
#include <windows.h>
#include <psapi.h>
#if defined(_MSC_VER)
// navigator.maxTouchPoints reads GetSystemMetrics.
#pragma comment(lib, "user32.lib")
#endif
#elif defined(__APPLE__)
#include <bblite/js_data.hpp>
#include <CoreFoundation/CoreFoundation.h>
#include <mach/mach.h>
#endif

namespace bbl {

#if defined(__APPLE__)
std::string js::macos_time_zone() {
    const std::unique_ptr<std::remove_pointer_t<CFTimeZoneRef>, decltype(&CFRelease)> zone(
        CFTimeZoneCopyDefault(), CFRelease);
    if (!zone)
        throw std::runtime_error("Cannot resolve the default time zone.");
    const auto name = CFTimeZoneGetName(zone.get());
    const auto capacity =
        CFStringGetMaximumSizeForEncoding(CFStringGetLength(name), kCFStringEncodingUTF8);
    if (capacity < 0)
        throw std::runtime_error("Cannot size the default time zone.");
    std::string text(static_cast<std::size_t>(capacity) + 1, '\0');
    if (!CFStringGetCString(name, text.data(), static_cast<CFIndex>(text.size()),
                            kCFStringEncodingUTF8)) {
        throw std::runtime_error("Cannot encode the default time zone.");
    }
    text.resize(std::char_traits<char>::length(text.c_str()));
    return text;
}
#endif

std::string native_platform() { return SDL_GetPlatform(); }
double logical_processor_count() { return static_cast<double>(SDL_GetNumLogicalCPUCores()); }
double max_touch_points() {
#if defined(_WIN32)
    // What Chromium reports on Windows.
    return static_cast<double>(GetSystemMetrics(SM_MAXIMUMTOUCHES));
#else
    // A device without touch input reports none; elsewhere the contact
    // count is not measured.
    if (pal::touch_device_count() == 0)
        return 0;
    throw std::runtime_error(
        "navigator.maxTouchPoints: this platform reports touch devices, not their contact count.");
#endif
}
const void* native_navigator_identity() {
    static const bool identity = true;
    return std::addressof(identity);
}
const void* native_performance_identity() {
    static const bool identity = true;
    return std::addressof(identity);
}

std::string preferred_language() {
    static std::mutex locale_mutex;
    const std::lock_guard lock(locale_mutex);
    const std::unique_ptr<SDL_Locale*, decltype(&SDL_free)> locales(
        SDL_GetPreferredLocales(nullptr), SDL_free);
    if (!locales || !locales.get()[0])
        return {};
    const auto& first = *locales.get()[0];
    std::string language = first.language;
    if (first.country && *first.country)
        language += std::string("-") + first.country;
    return language;
}

/**
 * `setTimeout(callback, 0)`: queue a callback to run once, at the next
 * frame boundary.
 *
 * Not generated, because `setTimeout` is not a Babylon symbol -- there is
 * no pinned declaration to lower from. It is a platform service the frame
 * conductor provides, so it lives here beside the engine record that
 * holds the queue, and only the scenes that reach it pay for it.
 */
void defer_callback(Engine& engine, std::function<void()> callback) {
    engine.deferred_callbacks.push_back(std::move(callback));
}

void defer_start_continuation(Engine& engine, std::function<void()> callback) {
    ++engine.pending_start_continuations;
    defer_callback(engine, [&engine, callback = std::move(callback)]() mutable {
        callback();
        --engine.pending_start_continuations;
    });
}

/**
 * One frame boundary of a gated continuation: run it, or wait another.
 *
 * Named rather than a self-capturing lambda so the re-arm is a call
 * instead of a `std::function` that owns itself -- that shape either
 * leaks its own cycle or destroys the target it is executing.
 */
static void poll_start_continuation(Engine& engine, std::function<bool()> resolved,
                                    std::function<void()> callback);

/** The re-arm, spelled once: both the first wait and every later one. */
static void queue_start_continuation_poll(Engine& engine, std::function<bool()> resolved,
                                          std::function<void()> callback) {
    defer_callback(engine, [&engine, resolved = std::move(resolved),
                            callback = std::move(callback)]() mutable {
        poll_start_continuation(engine, std::move(resolved), std::move(callback));
    });
}

static void poll_start_continuation(Engine& engine, std::function<bool()> resolved,
                                    std::function<void()> callback) {
    if (!resolved()) {
        queue_start_continuation_poll(engine, std::move(resolved), std::move(callback));
        return;
    }
    callback();
    --engine.pending_start_continuations;
}

void defer_start_continuation_until(Engine& engine, std::function<bool()> resolved,
                                    std::function<void()> callback) {
    // Counted for the whole wait, not per boundary: the capture gate asks
    // whether every start continuation has run, and this one has not until
    // the scene's callback resolves it.
    ++engine.pending_start_continuations;
    queue_start_continuation_poll(engine, std::move(resolved), std::move(callback));
}

void run_deferred_callbacks(Engine& engine) {
    if (engine.deferred_callbacks.empty()) {
        return;
    }
    // Moved out first: a callback that queues another is served on the
    // NEXT frame, which is what a browser does with a zero-delay timeout
    // queued from inside one. Draining in place would run it now.
    std::vector<std::function<void()>> due;
    due.swap(engine.deferred_callbacks);
    for (const auto& callback : due) {
        callback();
    }
}

double set_timeout(Engine& engine, std::function<void()> callback, double delay_ms) {
    if (!std::isfinite(delay_ms) || delay_ms < 0.0) {
        throw std::runtime_error("setTimeout requires a finite non-negative delay.");
    }
    const std::uint64_t id = engine.next_timeout_id++;
    engine.timeout_callbacks.push_back(Engine::TimeoutCallback{
        id,
        pal::performance_milliseconds() + delay_ms,
        std::move(callback),
    });
    return static_cast<double>(id);
}

void clear_timeout(Engine& engine, double id) {
    if (!std::isfinite(id) || id < 0.0) {
        return;
    }
    const auto native_id = static_cast<std::uint64_t>(id);
    std::erase_if(engine.timeout_callbacks, [native_id](const Engine::TimeoutCallback& timeout) {
        return timeout.id == native_id;
    });
}

void run_timeout_callbacks(Engine& engine) {
    const double now_ms = engine.animation_frame_timestamp_ms;
    std::vector<std::function<void()>> due;
    std::erase_if(engine.timeout_callbacks, [&](Engine::TimeoutCallback& timeout) {
        if (now_ms < timeout.due_ms)
            return false;
        due.push_back(std::move(timeout.callback));
        return true;
    });
    for (const auto& callback : due) {
        callback();
    }
}

double set_interval(Engine& engine, std::function<void()> callback, double period_ms) {
    if (!std::isfinite(period_ms) || period_ms < 0.0) {
        throw std::runtime_error("setInterval requires a finite non-negative delay.");
    }
    const std::uint64_t id = engine.next_interval_id++;
    const double clamped_period_ms = std::max(1.0, period_ms);
    engine.interval_callbacks.push_back(Engine::IntervalCallback{
        id,
        clamped_period_ms,
        pal::performance_milliseconds() + clamped_period_ms,
        std::move(callback),
        true,
    });
    return static_cast<double>(id);
}

void clear_interval(Engine& engine, double id) {
    if (!std::isfinite(id) || id < 0.0) {
        return;
    }
    const std::uint64_t numeric_id = static_cast<std::uint64_t>(id);
    for (Engine::IntervalCallback& interval : engine.interval_callbacks) {
        if (interval.id == numeric_id) {
            interval.active = false;
            break;
        }
    }
}

void run_interval_callbacks(Engine& engine) {
    const double now_ms = engine.animation_frame_timestamp_ms;
    std::vector<std::uint64_t> due;
    for (Engine::IntervalCallback& interval : engine.interval_callbacks) {
        if (!interval.active || now_ms < interval.next_due_ms)
            continue;
        do {
            interval.next_due_ms += interval.period_ms;
        } while (interval.next_due_ms <= now_ms);
        due.push_back(interval.id);
    }
    for (const std::uint64_t id : due) {
        const auto found =
            std::find_if(engine.interval_callbacks.begin(), engine.interval_callbacks.end(),
                         [id](const Engine::IntervalCallback& interval) {
                             return interval.id == id && interval.active;
                         });
        if (found != engine.interval_callbacks.end()) {
            const std::function<void()> callback = found->callback;
            callback();
        }
    }
    std::erase_if(engine.interval_callbacks,
                  [](const Engine::IntervalCallback& interval) { return !interval.active; });
}

} // namespace bbl

namespace bbl::pal {

// Every scene reaches the engine through here, so this is where the
// executable reports which sources it was built from. bblitec sets
// BBLITE_BUILD_STAMP_OUT before a measured run and refuses the result
// when the stamp no longer matches the generated tree on disk.
void report_build_stamp() {
    const std::string path = environment_variable("BBLITE_BUILD_STAMP_OUT");
    if (path.empty()) {
        return;
    }
    std::ofstream stream(path, std::ios::binary | std::ios::trunc);
    if (!stream) {
        throw std::runtime_error("Unable to write the build stamp to '" + path + "'.");
    }
    // Through the one stamp-owning TU (pal_build_stamp.cpp), so this
    // object too stays byte-identical across scenes.
    stream << bblite_build_stamp();
}

Engine create_engine(EngineOptions options) {
    report_build_stamp();
    Engine engine;
    engine.options = std::move(options);
    engine.canvas_client_width = engine.options.width;
    engine.canvas_client_height = engine.options.height;
#if defined(SDL_PLATFORM_IOS) && !BBLITE_OFFSCREEN_SURFACES
#if BBLITE_PHYSICS_VIEWER
    if (extracting_constructor_inputs)
        return engine;
#endif
    if (!active_window_run)
        throw std::runtime_error("iOS engine creation requires the application window scope.");
    if (!initialize_run_sdl(SDL_INIT_VIDEO | SDL_INIT_EVENTS)) {
        throw std::runtime_error("iOS video initialization failed: " + std::string(SDL_GetError()));
    }
    const SDL_WindowFlags flags =
        SDL_WINDOW_RESIZABLE |
        (environment_variable("BBLITE_TEST_PASS") == "1" ? SDL_WINDOW_NOT_FOCUSABLE : 0);
    SDL_Window* window = acquire_run_window(engine.options, flags);
    if (!window)
        throw std::runtime_error("iOS window creation failed: " + std::string(SDL_GetError()));
    int width = 0, height = 0;
    if (!SDL_GetWindowSizeInPixels(window, &width, &height) || width <= 0 || height <= 0) {
        throw std::runtime_error("iOS initial canvas extent is unavailable: " +
                                 std::string(SDL_GetError()));
    }
    const auto pixel_density = SDL_GetWindowPixelDensity(window);
    const auto display_scale = SDL_GetWindowDisplayScale(window);
    if (!std::isfinite(pixel_density) || pixel_density <= 0 || !std::isfinite(display_scale) ||
        display_scale <= 0) {
        throw std::runtime_error("iOS initial canvas density is unavailable.");
    }
    update_engine_canvas_metrics(engine, width, height, display_scale, pixel_density);
#endif
    return engine;
}

std::vector<std::uint8_t> read_binary_file(const std::string& path) {
    return detail::read_binary_file_bounded(detail::utf8_file_path(path),
                                            detail::maximum_resource_file_bytes,
                                            "file '" + path + "'", detail::FileLinks::follow,
                                            /*verify_eof=*/false);
}

OwnedBinaryBytes read_binary_file_owned(const std::string& path) {
    auto raw = detail::read_binary_file_raw_bounded(
        detail::utf8_file_path(path), detail::maximum_resource_file_bytes, "file '" + path + "'",
        detail::FileLinks::follow, /*verify_eof=*/false);
    return OwnedBinaryBytes{std::move(raw.owner), raw.data, raw.size};
}

bool is_file(const std::string& path) {
    std::error_code error;
    return std::filesystem::is_regular_file(detail::utf8_file_path(path), error);
}

std::string join_path(const std::string& root, const std::string& relative_path) {
    return (std::filesystem::path(root) / relative_path).lexically_normal().string();
}

std::string parent_path(const std::string& path) {
    return std::filesystem::path(path).parent_path().string();
}

std::string environment_variable(const char* name) {
#if defined(_MSC_VER)
    char* value = nullptr;
    std::size_t length = 0;
    if (_dupenv_s(&value, &length, name) != 0 || !value)
        return {};
    std::string result(value);
    std::free(value);
    return result;
#else
    const char* value = std::getenv(name);
    return value ? value : "";
#endif
}

std::string executable_directory() {
#if defined(__ANDROID__)
    const char* base_path = SDL_GetAndroidInternalStoragePath();
    if (!base_path || !*base_path) {
        throw std::runtime_error("Android internal storage is unavailable.");
    }
    return join_path(base_path, "payload");
#else
    const char* base_path = SDL_GetBasePath();
    if (!base_path || !*base_path) {
        throw std::runtime_error("SDL_GetBasePath failed.");
    }
    return std::filesystem::path(base_path).lexically_normal().string();
#endif
}

double monotonic_milliseconds() {
    const auto now = std::chrono::steady_clock::now().time_since_epoch();
    return std::chrono::duration<double, std::milli>(now).count();
}

namespace {

struct PerformanceClockState {
    bool initialized = false;
    bool fixed = false;
    double fixed_delta_ms = 0.0;
    std::uint64_t fixed_steps = 0;
    double milliseconds = 0.0;
};

PerformanceClockState& performance_clock_state() {
    static thread_local PerformanceClockState state;
    if (!state.initialized) {
        const std::string fixed_delta = environment_variable("BBLITE_FRAME_DELTA_MS");
        state.fixed_delta_ms =
            fixed_delta.empty() ? 0.0 : std::strtod(fixed_delta.c_str(), nullptr);
        state.fixed = state.fixed_delta_ms > 0.0;
        state.milliseconds = state.fixed ? 0.0 : monotonic_milliseconds();
        state.initialized = true;
    }
    return state;
}

} // namespace

double performance_origin_milliseconds() {
    static const double origin = monotonic_milliseconds();
    return origin;
}

double performance_milliseconds() {
    require_runtime_execution("a clock read");
#if BBLITE_WORKERS
    // A Window preparing its own engine shares the capture epoch before
    // startEngine selects the frame clock. Other realms still use wall time.
    const auto* loop = EventLoop::current_if_any();
    if (loop && !loop->awaiting_engine_clock()) {
        if (const auto time = loop->fixed_animation_time())
            return *time;
    } else
#endif
    {
        const auto& state = performance_clock_state();
        if (state.fixed)
            return state.milliseconds;
    }
    // Sequence origin initialization strictly before reading `now` so the first call never
    // returns a negative delta under unspecified binary-operand evaluation order.
    const double origin = performance_origin_milliseconds();
    return std::max(0.0, monotonic_milliseconds() - origin);
}

namespace {
/** Every event the program creates is stamped with `performance.now()`. */
const struct DomEventClockInstaller {
    DomEventClockInstaller() noexcept { dom_event_clock() = &performance_milliseconds; }
} dom_event_clock_installer;
} // namespace

double performance_time_origin() {
    static const double origin = [] {
        const auto epoch = std::chrono::system_clock::now().time_since_epoch();
        return std::chrono::duration<double, std::milli>(epoch).count() -
               performance_milliseconds();
    }();
    return origin;
}

void advance_performance_milliseconds(double delta_ms) {
    auto& state = performance_clock_state();
    if (state.fixed && delta_ms > 0.0) {
        // Browser-facing time is a DOMHighResTimeStamp, so the configured
        // decimal is retained as a double and multiplied by the step count
        // rather than accumulated, so exact timer boundaries such as 700ms
        // are met.
        ++state.fixed_steps;
        state.milliseconds = static_cast<double>(state.fixed_steps) * state.fixed_delta_ms;
    }
}

std::size_t process_working_set_bytes() {
#if defined(_WIN32)
    PROCESS_MEMORY_COUNTERS counters{};
    counters.cb = sizeof(counters);
    if (!GetProcessMemoryInfo(GetCurrentProcess(), &counters, sizeof(counters))) {
        throw std::runtime_error("GetProcessMemoryInfo failed.");
    }
    return static_cast<std::size_t>(counters.WorkingSetSize);
#elif defined(__APPLE__)
    mach_task_basic_info_data_t information{};
    mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
    if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO,
                  reinterpret_cast<task_info_t>(&information), &count) != KERN_SUCCESS ||
        count != MACH_TASK_BASIC_INFO_COUNT) {
        throw std::runtime_error("task_info(MACH_TASK_BASIC_INFO) failed.");
    }
    return static_cast<std::size_t>(information.resident_size);
#else
    // A number nothing measured would let `scene -- memory` pass a run it
    // never saw, so the query refuses by name until a platform owns it.
    throw std::runtime_error("process_working_set_bytes is not implemented on this platform.");
#endif
}

} // namespace bbl::pal
