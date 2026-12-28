// Camera controls layered over the application event bridge. Scene-less
// drivers include pal_platform_events.hpp directly and pull no camera code.
//
// Every control handler is a member of the `CameraControlAttachment` its
// attach function made, lowered from the pinned attachControl and
// attachFreeControl closures. This header hands them SDL's input as the
// events a browser fires on the canvas.
#pragma once

#include <bblite/features/has_ui.hpp>

#include <bblite/runtime.hpp>
#if BBLITE_HAS_UI
#include <bblite/pal_ui.hpp>
#endif

#include <SDL3/SDL.h>

#include "pal_platform_events.hpp"

namespace bbl::pal {

/**
 * One finger's event: its pointer event, then its touch event, as a browser
 * orders them. The pin listens to neither cancellation.
 */
inline void handle_camera_touch(const SDL_Event& event, CameraControlAttachment& control,
                                double touch_width, double touch_height, double window_to_client) {
    const auto key = std::pair{event.tfinger.touchID, event.tfinger.fingerID};
    const bool down = event.type == SDL_EVENT_FINGER_DOWN;
    const bool released = event.type == SDL_EVENT_FINGER_UP;
    if (down)
        control.contacts.try_emplace(
            key, CameraControlAttachment::Contact{
                     free_touch_pointer_id(control.contacts,
                                           [](const CameraControlAttachment::Contact& held) {
                                               return held.pointer_id;
                                           }),
                     control.contacts.empty()});
    const auto found = control.contacts.find(key);
    if (found == control.contacts.end())
        return;
    DomTouchContact contact;
    contact.path = dom_canvas_path();
    auto& pointer = contact.pointer;
    pointer.button = event.type == SDL_EVENT_FINGER_MOTION ? -1 : 0;
    pointer.buttons = released ? 0 : 1;
    pointer.client_x = event.tfinger.x * touch_width;
    pointer.client_y = event.tfinger.y * touch_height;
    pointer.pointer_type = "touch";
    pointer.pointer_id = found->second.pointer_id;
    pointer.is_primary = found->second.primary;
    pointer.pressure = released ? 0 : event.tfinger.pressure;
    set_dom_pointer_context(window_to_client, pointer, event);
    PlatformTouchEvent touch;
    touch.changed_touches.push_back(dom_touch_point(contact));
    if (down) {
        if (control.listens("pointerdown"))
            control.pointer_down(pointer);
        if (control.listens("touchstart"))
            control.touch_start(touch);
    } else if (event.type == SDL_EVENT_FINGER_MOTION) {
        if (control.listens("pointermove"))
            control.pointer_move(pointer);
        if (control.listens("touchmove"))
            control.touch_move(touch);
    } else {
        control.contacts.erase(found);
        if (released && control.listens("pointerup"))
            control.pointer_up();
        if (released && control.listens("touchend"))
            control.touch_end(touch);
    }
}

/** SDL reports no release for what a window without focus held, so its gestures end here. */
inline void end_camera_gestures(CameraControlAttachment& control) {
    if (control.listens("pointerup"))
        control.pointer_up();
    if (control.listens("touchend")) {
        PlatformTouchEvent touch;
        for (const auto& [key, held] : control.contacts) {
            static_cast<void>(key);
            touch.changed_touches.push_back(
                {{.identifier = dom_touch_identifier(held.pointer_id)}});
        }
        control.touch_end(touch);
    }
    control.buttons = 0;
    control.contacts.clear();
}

inline void handle_camera_event(const SDL_Event& event, CameraControlAttachment& control,
                                double touch_width = 1, double touch_height = 1,
                                double window_to_client = 1) {
    if (event.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
        end_camera_gestures(control);
        return;
    }
    if (event.type == SDL_EVENT_KEY_DOWN || event.type == SDL_EVENT_KEY_UP) {
        const auto code = keyboard_event_code(event.key.scancode);
        if (event.type == SDL_EVENT_KEY_DOWN && control.listens("keydown"))
            control.key_down(code);
        if (event.type == SDL_EVENT_KEY_UP && control.listens("keyup"))
            control.key_up(code);
        return;
    }
    if (is_touch_event(event)) {
        handle_camera_touch(event, control, touch_width, touch_height, window_to_client);
        return;
    }
    if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN || event.type == SDL_EVENT_MOUSE_BUTTON_UP) {
        const bool pressed = event.type == SDL_EVENT_MOUSE_BUTTON_DOWN;
        const bool idle = control.buttons == 0;
        if (pressed) {
            control.buttons |= SDL_BUTTON_MASK(event.button.button);
        } else {
            control.buttons &= ~SDL_BUTTON_MASK(event.button.button);
        }
        if (pressed && idle && control.listens("pointerdown")) {
            control.pointer_down(dom_mouse_pointer(event, control.buttons, window_to_client));
        } else if (!pressed && control.buttons == 0 && control.listens("pointerup")) {
            control.pointer_up();
        }
        return;
    }
    if (event.type == SDL_EVENT_MOUSE_MOTION) {
        if (control.listens("pointermove"))
            control.pointer_move(dom_mouse_pointer(event, control.buttons, window_to_client));
        return;
    }
    // Only attachControl listens for the wheel.
    if (event.type == SDL_EVENT_MOUSE_WHEEL && control.listens("wheel")) {
        control.wheel(dom_wheel_delta(event.wheel, DomWheelAxis::y));
    }
}

/**
 * Hands `event` to every attached camera control, in attachment order. `pane`
 * is the canvas a Window realm's event is over: a control takes it where its
 * scene draws there (an attached surface's scene on that surface, any other
 * on the engine's own canvas), or while a press it took holds it.
 */
inline void dispatch_camera_controls(Engine& engine, const SDL_Event& event,
                                     std::optional<UiElementHandle> pane = std::nullopt) {
    if (!engine.camera_control_bindings)
        return;
    const auto attached = engine.camera_control_bindings->entries;
    for (const auto& control : attached) {
        if (control->listeners.empty())
            continue;
        const bool captured = control->buttons != 0 || !control->contacts.empty();
        if (pane && !captured) {
            const auto attached_scene = control->scene.lock();
            const bool over = attached_scene && attached_scene->surface_canvas
                                  ? attached_scene->surface_canvas->value == pane->value
                                  : !engine.surface_panes.contains(pane->value);
            if (!over)
                continue;
        }
#if BBLITE_HAS_UI
        if (engine.surface_canvas) {
            const auto attached_scene = control->scene.lock();
            if (!attached_scene || !attached_scene->surface_canvas)
                continue;
            const auto rect = ui_get_client_rect(engine, *attached_scene->surface_canvas);
            double x = 0, y = 0;
            bool position = false;
            if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN ||
                event.type == SDL_EVENT_MOUSE_BUTTON_UP) {
                x = event.button.x * engine.canvas_window_to_client_scale;
                y = event.button.y * engine.canvas_window_to_client_scale;
                position = true;
            } else if (event.type == SDL_EVENT_MOUSE_MOTION) {
                x = event.motion.x * engine.canvas_window_to_client_scale;
                y = event.motion.y * engine.canvas_window_to_client_scale;
                position = true;
            } else if (event.type == SDL_EVENT_MOUSE_WHEEL) {
                x = event.wheel.mouse_x * engine.canvas_window_to_client_scale;
                y = event.wheel.mouse_y * engine.canvas_window_to_client_scale;
                position = true;
            } else if (is_touch_event(event)) {
                x = event.tfinger.x * engine.canvas_client_width;
                y = event.tfinger.y * engine.canvas_client_height;
                position = true;
            }
            if (position && !captured &&
                (x < rect.left || y < rect.top || x >= rect.left + rect.width ||
                 y >= rect.top + rect.height))
                continue;
        }
#endif
        handle_camera_event(event, *control, engine.canvas_client_width,
                            engine.canvas_client_height, engine.canvas_window_to_client_scale);
    }
}

} // namespace bbl::pal
