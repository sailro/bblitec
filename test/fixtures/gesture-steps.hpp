// The gestures `test/pinned-gestures.ts` plays on the pinned controls, as SDL reports them.
#pragma once
#include "finger-events.hpp"

#include <array>
#include <cassert>
#include <cmath>
#include <iostream>
#include <string_view>

/** `GestureStep` of pinned-gestures.ts. */
struct GestureStep {
    std::string_view kind;
    double id = 0, x = 0, y = 0;
};

/** Its canvas (`GESTURE_CANVAS`). */
inline constexpr int gesture_canvas_width = 1024, gesture_canvas_height = 512;

inline SDL_Event gesture_mouse_event(const GestureStep& step, SDL_EventType type) {
    SDL_Event event{};
    event.type = type;
    if (type == SDL_EVENT_MOUSE_MOTION) {
        event.motion.x = static_cast<float>(step.x);
        event.motion.y = static_cast<float>(step.y);
    } else if (type == SDL_EVENT_MOUSE_WHEEL) {
        event.wheel.y = static_cast<float>(step.id);
        event.wheel.mouse_x = static_cast<float>(step.x);
        event.wheel.mouse_y = static_cast<float>(step.y);
    } else {
        event.button.button = static_cast<Uint8>(static_cast<int>(step.id) % 10);
        event.button.clicks = step.id >= 10 ? 2 : 1;
        event.button.down = type == SDL_EVENT_MOUSE_BUTTON_DOWN;
        event.button.x = static_cast<float>(step.x);
        event.button.y = static_cast<float>(step.y);
    }
    return event;
}

inline SDL_Event gesture_event(const GestureStep& step) {
    const auto finger = [&](SDL_EventType type) {
        return finger_event(type, 5, static_cast<SDL_FingerID>(step.id),
                            static_cast<float>(step.x / gesture_canvas_width),
                            static_cast<float>(step.y / gesture_canvas_height));
    };
    if (step.kind == "down")
        return gesture_mouse_event(step, SDL_EVENT_MOUSE_BUTTON_DOWN);
    if (step.kind == "up")
        return gesture_mouse_event(step, SDL_EVENT_MOUSE_BUTTON_UP);
    if (step.kind == "move")
        return gesture_mouse_event(step, SDL_EVENT_MOUSE_MOTION);
    if (step.kind == "wheel")
        return gesture_mouse_event(step, SDL_EVENT_MOUSE_WHEEL);
    if (step.kind == "touchstart")
        return finger(SDL_EVENT_FINGER_DOWN);
    if (step.kind == "touchmove")
        return finger(SDL_EVENT_FINGER_MOTION);
    if (step.kind == "touchend")
        return finger(SDL_EVENT_FINGER_UP);
    if (step.kind == "touchcancel")
        return finger(SDL_EVENT_FINGER_CANCELED);
    assert(step.kind == "keydown" || step.kind == "keyup");
    SDL_Event event{};
    event.type = step.kind == "keydown" ? SDL_EVENT_KEY_DOWN : SDL_EVENT_KEY_UP;
    event.key.scancode = static_cast<SDL_Scancode>(static_cast<int>(step.id));
    return event;
}

/** The largest distance of `pose` from the pinned one, which ends the check past `tolerance`. */
template <std::size_t Lanes>
double gesture_pose_distance(std::size_t frame, const std::array<double, Lanes>& pose,
                             const std::array<double, Lanes>& expected, double tolerance = 1e-9) {
    double worst = 0;
    for (std::size_t lane = 0; lane < Lanes; ++lane) {
        const double difference = std::abs(pose[lane] - expected[lane]);
        if (!(difference < tolerance)) {
            std::cerr << "frame " << frame << " lane " << lane << ": " << pose[lane] << ", pinned "
                      << expected[lane] << '\n';
            std::exit(1);
        }
        worst = std::fmax(worst, difference);
    }
    return worst;
}
