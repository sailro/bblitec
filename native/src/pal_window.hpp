// The OS window belongs to one engine run, not to a scene's GPU resources.
#pragma once

#include <bblite/capture_run.hpp>
#include <bblite/runtime.hpp>
#include <bblite/pal_offscreen.hpp>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <SDL3/SDL.h>
#ifdef __ANDROID__
#include <jni.h>
#endif

#include "pal_runtime_trace.hpp"
#ifdef __ANDROID__
#include "pal_gpu_dispatch.hpp"
#endif

namespace bbl::pal {

/**
 * Whether the Window has input focus, kept from SDL's focus events: the
 * thread that polls SDL writes it and a realm reads it.
 */
inline std::atomic<bool>& window_input_focus() {
    static std::atomic<bool> focused{false};
    return focused;
}

/**
 * Translate SDL's wheel distance into the pixel-mode delta a browser reports.
 *
 * SDL exposes wheel motion in scroll increments (one ordinary Windows mouse
 * notch is `1`), while Chromium's `WheelEvent.deltaY` for the same notch is
 * 100 CSS pixels with `deltaMode === DOM_DELTA_PIXEL`. Application code uses
 * that pixel value directly, so forwarding SDL's raw increment makes native
 * wheel controls roughly one hundred times less sensitive.
 */
inline constexpr double browser_pixels_per_scroll_increment = 100.0;

/** The axis of a `WheelEvent` delta. */
enum class DomWheelAxis { x, y };

/**
 * `WheelEvent.deltaX` or `deltaY` in that pixel mode: SDL's and the browser's horizontal axes
 * both point right, while SDL's vertical increment is positive away from the user and the
 * browser's delta positive toward the page's end.
 */
inline double dom_wheel_delta(const SDL_MouseWheelEvent& event, DomWheelAxis axis) {
    const double increment =
        axis == DomWheelAxis::x ? static_cast<double>(event.x) : -static_cast<double>(event.y);
    return (event.direction == SDL_MOUSEWHEEL_FLIPPED ? -increment : increment) *
           browser_pixels_per_scroll_increment;
}

/** Translate SDL's button masks to PointerEvent.buttons. */
inline double dom_mouse_buttons(SDL_MouseButtonFlags pressed) {
    return ((pressed & SDL_BUTTON_LMASK) != 0 ? 1.0 : 0.0) +
           ((pressed & SDL_BUTTON_RMASK) != 0 ? 2.0 : 0.0) +
           ((pressed & SDL_BUTTON_MMASK) != 0 ? 4.0 : 0.0) +
           ((pressed & SDL_BUTTON_X1MASK) != 0 ? 8.0 : 0.0) +
           ((pressed & SDL_BUTTON_X2MASK) != 0 ? 16.0 : 0.0);
}

class SdlWindowRun;
// SDL rendering is thread-affine. Keep this PAL-only context off the public,
// backend-neutral Engine record; nested runs restore their caller's context.
inline thread_local SdlWindowRun* active_window_run = nullptr;

// stdio, not iostream: the window destructor reports through here and must
// not reach a stream that can be configured to throw.
inline void trace_run_window(const char* action, SDL_Window* window) {
    if (!runtime_trace_enabled())
        return;
    int x = 0, y = 0, width = 0, height = 0;
    SDL_GetWindowPosition(window, &x, &y);
    SDL_GetWindowSize(window, &width, &height);
    std::fprintf(stderr, "[bblite trace] window %s id=%u", action,
                 static_cast<unsigned>(SDL_GetWindowID(window)));
#ifdef _WIN32
    std::fprintf(stderr, " native=%p",
                 SDL_GetPointerProperty(SDL_GetWindowProperties(window),
                                        SDL_PROP_WINDOW_WIN32_HWND_POINTER, nullptr));
#endif
    std::fprintf(stderr, " position=%d,%d size=%dx%d\n", x, y, width, height);
}

inline void configure_run_surface(const EngineOptions& options) {
#ifdef __ANDROID__
    SDL_SetHint(SDL_HINT_ORIENTATIONS, "LandscapeLeft LandscapeRight");
    auto* env = static_cast<JNIEnv*>(SDL_GetAndroidJNIEnv());
    auto activity = static_cast<jobject>(SDL_GetAndroidActivity());
    if (!env || !activity)
        throw std::runtime_error("Android activity unavailable.");
    const jclass type = env->GetObjectClass(activity);
    const jmethodID configure = env->GetMethodID(type, "configureSurface", "(D)Z");
    const bool configured =
        configure && env->CallBooleanMethod(activity, configure, options.max_device_pixel_ratio);
    const bool exception = env->ExceptionCheck();
    if (exception)
        env->ExceptionClear();
    env->DeleteLocalRef(type);
    env->DeleteLocalRef(activity);
    if (!configured || exception)
        throw std::runtime_error("Android surface configuration failed.");
#elif defined(SDL_PLATFORM_IOS)
    const double cap = options.max_device_pixel_ratio;
    if (std::isnan(cap) || cap <= 0) {
        throw std::runtime_error("iOS maxDevicePixelRatio must be positive.");
    }
    if (std::isfinite(cap) && cap != 1.0) {
        const auto* mode = SDL_GetCurrentDisplayMode(SDL_GetPrimaryDisplay());
        if (!mode)
            throw std::runtime_error("iOS display density is unavailable.");
        if (cap < mode->pixel_density) {
            throw std::runtime_error(
                "iOS supports maxDevicePixelRatio=1 or a cap at least the native display density.");
        }
    }
#else
    (void)options;
#endif
}

inline SDL_WindowFlags run_window_flags(SDL_WindowFlags flags,
                                        [[maybe_unused]] const EngineOptions& options) {
#ifdef __ANDROID__
    flags |= SDL_WINDOW_FULLSCREEN | selected_gpu_backend().window_flags;
#elif defined(SDL_PLATFORM_IOS)
    flags |= SDL_WINDOW_FULLSCREEN;
    if (options.max_device_pixel_ratio == 1.0)
        flags &= ~SDL_WINDOW_HIGH_PIXEL_DENSITY;
    else
        flags |= SDL_WINDOW_HIGH_PIXEL_DENSITY;
#else
    // `BBLITE_FULLSCREEN=1` creates the desktop window borderless at the display's size, so
    // the compositor can flip its frames directly. A test pass (a nonfocusable window) and a
    // capture run keep the requested size.
    if (!(flags & SDL_WINDOW_NOT_FOCUSABLE) && !capture_run() &&
        environment_variable("BBLITE_FULLSCREEN") == "1")
        flags |= SDL_WINDOW_FULLSCREEN;
#endif
    return flags;
}

inline float window_render_density(SDL_Window* window,
                                   [[maybe_unused]] const EngineOptions& options) {
    float density = SDL_GetWindowDisplayScale(window);
    if (density <= 0)
        density = 1;
#ifdef __ANDROID__
    density = std::min(density, static_cast<float>(options.max_device_pixel_ratio));
#endif
    return density;
}

/**
 * Gives a new desktop window its size in CSS pixels, as a browser's, where SDL's coordinates are
 * physical pixels: the requested size at the display's scale, within nine tenths of the display's
 * usable area. Captures keep the requested pixels.
 */
inline void scale_page_window(SDL_Window* window, const EngineOptions& options) {
    if (SDL_GetWindowFlags(window) & SDL_WINDOW_FULLSCREEN)
        return;
    SDL_Rect usable{};
    const float pixel_density = SDL_GetWindowPixelDensity(window);
    if (pixel_density <= 0 || !SDL_GetDisplayUsableBounds(SDL_GetDisplayForWindow(window), &usable))
        return;
    const float scale = std::min({window_render_density(window, options) / pixel_density,
                                  .9f * static_cast<float>(usable.w) / options.width,
                                  .9f * static_cast<float>(usable.h) / options.height});
    if (scale <= 1)
        return;
    SDL_SetWindowSize(window, static_cast<int>(options.width * scale),
                      static_cast<int>(options.height * scale));
    SDL_SetWindowPosition(window, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED);
}

class SdlWindowRun {
public:
    struct Resources {
        std::shared_ptr<Resources> parent;
        SDL_Window* window = nullptr;
        SDL_InitFlags initialized = 0;
        ~Resources() {
            if (window) {
                trace_run_window("destroy", window);
                SDL_DestroyWindow(window);
            }
            if (initialized && !parent)
                SDL_QuitSubSystem(initialized);
        }
    };

    SdlWindowRun() : previous_(active_window_run), resources_(std::make_shared<Resources>()) {
        if (previous_)
            resources_->parent = previous_->resources_;
        active_window_run = this;
    }
    SdlWindowRun(const SdlWindowRun&) = delete;
    SdlWindowRun& operator=(const SdlWindowRun&) = delete;
    ~SdlWindowRun() { active_window_run = previous_; }
    std::shared_ptr<Resources> retain_resources() const { return resources_; }
    void use_resources(const std::shared_ptr<Resources>& resources) {
        if (resources_->window && resources_->window != resources->window)
            throw std::runtime_error("An engine cannot replace a live GPU window.");
        resources_ = resources;
    }

    bool initialize(SDL_InitFlags flags) {
        const SDL_InitFlags missing = flags & ~SDL_WasInit(0);
        if (missing && !SDL_Init(missing))
            return false;
        // An outer run may not have initialized its own backend yet. It
        // still owns final SDL shutdown if a nested run initialized SDL.
        for (auto* run = this; run; run = run->previous_) {
            run->resources_->initialized |= missing;
        }
        return true;
    }

    SDL_Window* acquire(const EngineOptions& options, SDL_WindowFlags flags) {
#if defined(SDL_PLATFORM_IOS)
        // UIKit has one application window, acquired before source setup reads
        // its canvas extent and borrowed by renderer/recovery scopes.
        if (previous_)
            return previous_->acquire(options, flags);
#endif
        if (resources_->window) {
            // Do not reset size, position, maximization or focus when the
            // scene changes. The renderer reads the live canvas size next.
            trace_run_window("reuse", resources_->window);
            return resources_->window;
        }
        configure_run_surface(options);
        resources_->window = SDL_CreateWindow(options.title.c_str(), options.width, options.height,
                                              run_window_flags(flags, options));
        if (resources_->window)
            trace_run_window("create", resources_->window);
        return resources_->window;
    }

    bool owns(SDL_Window* window) const {
        return window && (window == resources_->window || (previous_ && previous_->owns(window)));
    }

private:
    SdlWindowRun* previous_ = nullptr;
    std::shared_ptr<Resources> resources_;
};

inline bool initialize_run_sdl(SDL_InitFlags flags) {
    // Offscreen producers own no SDL video/event lifecycle. Their host must
    // initialize it on the OS thread before starting them and join them before
    // shutdown; a worker must never initialize video or call SDL_Quit.
    if (OffscreenRun::current())
        return (SDL_WasInit(flags) & flags) == flags;
    return active_window_run ? active_window_run->initialize(flags) : SDL_Init(flags);
}

inline SDL_Window* acquire_run_window(const EngineOptions& options, SDL_WindowFlags flags) {
    if (active_window_run)
        return active_window_run->acquire(options, flags);
    configure_run_surface(options);
    return SDL_CreateWindow(options.title.c_str(), options.width, options.height,
                            run_window_flags(flags, options));
}

inline void release_run_window(SDL_Window* window) {
    if (window && (!active_window_run || !active_window_run->owns(window))) {
        SDL_DestroyWindow(window);
    }
}

/**
 * The one system cursor the canvas surface reaches (`cursor: crosshair`),
 * created on first use and destroyed with the SDL run rather than leaked.
 */
inline SDL_Cursor*& crosshair_cursor() {
    static SDL_Cursor* cursor = nullptr;
    return cursor;
}

inline void release_canvas_cursors() {
    SDL_Cursor*& cursor = crosshair_cursor();
    if (cursor) {
        SDL_DestroyCursor(cursor);
        cursor = nullptr;
    }
}

inline void quit_run_sdl() {
    if (OffscreenRun::current())
        return;
    if (!active_window_run) {
        release_canvas_cursors();
        SDL_Quit();
    }
}

/** Grows a vector geometrically to at least `needed` elements without O(N^2) incremental resizes. */
template <typename Vec, typename... Args>
inline void grow_geometric(Vec& vec, std::size_t needed, Args&&... args) {
    if (vec.size() >= needed)
        return;
    if (vec.capacity() < needed)
        vec.reserve(std::max(needed, vec.capacity() * 2));
    vec.resize(needed, std::forward<Args>(args)...);
}

} // namespace bbl::pal
