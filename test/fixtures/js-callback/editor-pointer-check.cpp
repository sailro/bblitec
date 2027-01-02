#include <bblite/js_data.hpp>
#include "pal_camera_controls.hpp"
#include "../finger-events.hpp"
#include <cassert>
#include <cmath>
#include <iostream>
#include <vector>

namespace {
SDL_Event mouse_button(SDL_EventType type, Uint8 button) {
    SDL_Event event{};
    event.type = type;
    event.button.button = button;
    return event;
}

/** The mouse at (x, 0). */
SDL_Event mouse_motion(float x) {
    SDL_Event event{};
    event.type = SDL_EVENT_MOUSE_MOTION;
    event.motion.x = x;
    return event;
}
} // namespace

int main() {
    bbl::PlatformMouseEvent mouse;
    mouse.client_x = 42;
    bbl::js::BaseEventRef event(mouse);
    const auto copy = event;
    assert(&copy.as<bbl::PlatformMouseEvent>() == &event.as<bbl::PlatformMouseEvent>());
    assert(copy.as<bbl::PlatformMouseEvent>().client_x == 42);
    copy.prevent_default();
    assert(mouse.is_default_prevented());
    bool rejected = false;
    try {
        (void)copy.as<bbl::PlatformKeyboardEvent>();
    } catch (const std::runtime_error&) {
        rejected = true;
    }
    assert(rejected);

    // The createArcRotateCamera tuning the handlers read.
    bbl::Engine engine;
    engine.cameras.resize(2);
    auto& camera = engine.cameras[0];
    camera.radius = 6;
    camera.angular_sensibility = 1000;
    camera.panning_sensibility = 50;
    camera.wheel_precision = 3;
    const bbl::Scene scene;
    bool dragging = false, pending = true, allowed = true;
    std::vector<bbl::PlatformMouseEvent> presses;
    bbl::CameraControlOptions options;
    // The pin hands the predicate the press's PointerEvent.
    options.should_handle_pointer_down = [&](const bbl::PlatformMouseEvent& press) {
        presses.push_back(press);
        return allowed;
    };
    options.external_drag_active = [&] { return dragging; };
    options.external_pick_pending = [&] { return pending; };
    const auto detach = bbl::attach_control(engine, bbl::CameraHandle{0}, scene, options);
    auto& control = *engine.camera_control_bindings->entries.back();
    const auto send = [&](const SDL_Event& event) {
        bbl::pal::handle_camera_event(event, control);
    };
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_BUTTON_LEFT));
    assert(control.dragging && !control.panning);
    assert(presses.size() == 1 && presses.back().button == 0 && presses.back().buttons == 1 &&
           presses.back().pointer_type == "mouse" && presses.back().pressure == 0.5);
    send(mouse_motion(12));
    assert(camera.inertial_alpha_offset == 0); // A pending pick defers the orbit.
    pending = false;
    dragging = true;
    camera.inertial_alpha_offset = 0.3;
    camera.inertial_beta_offset = 0.2;
    camera.inertial_panning_x = 3;
    camera.inertial_panning_y = 2;
    send(mouse_motion(24));
    assert(!control.dragging && !control.panning);
    assert(camera.inertial_alpha_offset == 0 && camera.inertial_beta_offset == 0);
    assert(camera.inertial_panning_x == 0 && camera.inertial_panning_y == 0);
    dragging = false;
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, SDL_BUTTON_LEFT));
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_BUTTON_LEFT));
    send(mouse_motion(12));
    assert(camera.inertial_alpha_offset < 0);
    // A second button pressed and released inside the drag is a chord of
    // the same browser pointer: no new gesture and no early release.
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_BUTTON_RIGHT));
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, SDL_BUTTON_RIGHT));
    assert(control.dragging && !control.panning);
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, SDL_BUTTON_LEFT));
    assert(!control.dragging && control.buttons == 0);
    // attachControl assigns no gesture to the auxiliary button.
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_BUTTON_MIDDLE));
    assert(!control.dragging && !control.panning);
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, SDL_BUTTON_MIDDLE));
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_BUTTON_RIGHT));
    assert(control.panning && !control.dragging);
    send(mouse_motion(10));
    assert(camera.inertial_panning_x < 0);
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, SDL_BUTTON_RIGHT));
    allowed = false;
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_BUTTON_LEFT));
    assert(!control.dragging);
    send(mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, SDL_BUTTON_LEFT));
    allowed = true;

    // The gestures themselves are arc-rotate-controls-check's: here, the press
    // each finger hands the predicate and what a lost window ends.
    const auto touch = [&](SDL_EventType type, SDL_FingerID id, float x, float y) {
        bbl::pal::handle_camera_event(finger_event(type, 5, id, x, y), control, 800, 400);
    };
    touch(SDL_EVENT_FINGER_DOWN, 10, .25f, .5f);
    // A touch press: its client point, the first touch pointerId, primary.
    assert(presses.back().pointer_type == "touch" && presses.back().pointer_id == 2 &&
           presses.back().is_primary && presses.back().client_x == 200 &&
           presses.back().client_y == 200 && presses.back().buttons == 1);
    assert(control.dragging);
    touch(SDL_EVENT_FINGER_DOWN, 20, .7f, .5f);
    assert(!control.dragging && control.contacts.size() == 2);
    assert(presses.back().pointer_id == 3 && !presses.back().is_primary &&
           std::abs(presses.back().client_x - 560) < 1e-3);
    // A refused press still counts among the touches a pinch is made of.
    touch(SDL_EVENT_FINGER_UP, 20, .7f, .5f);
    allowed = false;
    touch(SDL_EVENT_FINGER_DOWN, 20, .7f, .5f);
    assert(control.contacts.size() == 2 && camera.radius == 6);
    touch(SDL_EVENT_FINGER_MOTION, 20, .9f, .5f);
    assert(camera.radius < 6);
    allowed = true;
    SDL_Event blur{};
    blur.type = SDL_EVENT_WINDOW_FOCUS_LOST;
    send(blur);
    assert(control.contacts.empty() && !control.dragging);
    // Both touches ended with the focus: one finger is a drag again.
    const double pinched = camera.radius;
    touch(SDL_EVENT_FINGER_DOWN, 30, .5f, .5f);
    touch(SDL_EVENT_FINGER_MOTION, 30, .6f, .5f);
    assert(control.dragging && camera.radius == pinched);
    send(blur);
    assert(control.contacts.empty() && !control.dragging);

    // attachFreeControl looks on the primary, auxiliary and secondary
    // buttons alike, and takes no wheel.
    auto& free_camera = engine.cameras[1];
    free_camera.kind = bbl::CameraKind::free;
    free_camera.angular_sensibility = 2000;
    const auto detach_free = bbl::attach_free_control(engine, bbl::CameraHandle{1}, scene);
    auto& look = *engine.camera_control_bindings->entries.back();
    for (const int button : {SDL_BUTTON_LEFT, SDL_BUTTON_MIDDLE, SDL_BUTTON_RIGHT}) {
        const double yaw = free_camera.free_yaw;
        bbl::pal::handle_camera_event(
            mouse_button(SDL_EVENT_MOUSE_BUTTON_DOWN, static_cast<Uint8>(button)), look);
        bbl::pal::handle_camera_event(mouse_motion(8), look);
        look.update(16);
        assert(look.dragging && free_camera.free_yaw > yaw);
        bbl::pal::handle_camera_event(
            mouse_button(SDL_EVENT_MOUSE_BUTTON_UP, static_cast<Uint8>(button)), look);
        assert(!look.dragging);
    }
    SDL_Event wheel{};
    wheel.type = SDL_EVENT_MOUSE_WHEEL;
    wheel.wheel.y = 1;
    bbl::pal::handle_camera_event(wheel, look);
    assert(free_camera.inertial_radius_offset == 0);
    detach();
    detach_free();
    std::cout << "editor-pointer-check: ok\n";
}
