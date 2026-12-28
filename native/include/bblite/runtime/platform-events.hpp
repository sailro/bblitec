#pragma once
// Included within namespace bbl by runtime.hpp, after Engine.

#include <bblite/features/has_ui.hpp>

/** Every platform event a program listens to: its name and what its callbacks take. */
#define BBLITE_PLATFORM_EVENTS(EVENT)                                                              \
    EVENT(key_down, const PlatformKeyboardEvent&)                                                  \
    EVENT(key_up, const PlatformKeyboardEvent&)                                                    \
    EVENT(pointer_down)                                                                            \
    EVENT(canvas_click)                                                                            \
    EVENT(mouse_down, const PlatformMouseEvent&)                                                   \
    EVENT(mouse_up, const PlatformMouseEvent&)                                                     \
    EVENT(mouse_move, const PlatformMouseEvent&)                                                   \
    EVENT(mouse_wheel, const PlatformMouseEvent&)                                                  \
    EVENT(mouse_cancel, const PlatformMouseEvent&)                                                 \
    EVENT(window_resize)                                                                           \
    EVENT(pointer_lock_change)                                                                     \
    EVENT(visibility_change, bool)

/** `on_<event>` and `off_<event>`, over the engine's `<event>_callbacks`. */
#define BBLITE_PLATFORM_LISTENERS(name, ...)                                                       \
    inline void on_##name(Engine& engine, std::size_t identity,                                    \
                          js::Callback<void(__VA_ARGS__)> callback, bool once = false) {           \
        engine.name##_callbacks.add(identity, std::move(callback), once);                          \
    }                                                                                              \
    inline void off_##name(Engine& engine, std::size_t identity) {                                 \
        engine.name##_callbacks.remove(identity);                                                  \
    }

BBLITE_PLATFORM_EVENTS(BBLITE_PLATFORM_LISTENERS)
#undef BBLITE_PLATFORM_LISTENERS
#undef BBLITE_PLATFORM_EVENTS

inline void set_canvas_cursor(Engine& engine, std::string cursor) {
    engine.canvas_cursor = std::move(cursor);
}

#if BBLITE_HAS_UI
bool ui_clear_focus(Engine& engine, UiElementHandle next);
#endif
/** `canvas.focus()`: a focused element that keeps its focus keeps the canvas from it. */
inline void focus_canvas(Engine& engine) {
#if BBLITE_HAS_UI
    if (!ui_clear_focus(engine, {}))
        return;
#endif
    engine.canvas_focused = true;
}

/** `canvas.requestPointerLock()` and `document.exitPointerLock()`. */
inline void set_pointer_lock_requested(Engine& engine, bool requested) {
    engine.pointer_lock_requested = requested;
    if (engine.request_platform_pointer_lock)
        engine.request_platform_pointer_lock(requested);
}
inline void request_pointer_lock(Engine& engine) { set_pointer_lock_requested(engine, true); }
inline void exit_pointer_lock(Engine& engine) { set_pointer_lock_requested(engine, false); }
