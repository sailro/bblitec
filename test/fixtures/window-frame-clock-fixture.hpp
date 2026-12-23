#pragma once

#include "pal_window_frame_clock.hpp"

namespace bbl::pal {

// Include before interposing WindowFrameClock around pal_window_realm.cpp.
// No display timing or GPU is involved in the Window host fixtures.
class FixtureWindowFrameClock {
public:
    using Clock = WindowFrameClock::Clock;
    static inline bool enabled = false;

    explicit FixtureWindowFrameClock(bool = false, bool = false) {}
    bool available() const { return enabled; }
    void set_notifier(std::function<void()>) {}
    // The fixture clock synthesizes ticks on demand in take_latest(); reporting
    // false here preserves its 1 ms wait cadence without busy-spinning.
    bool has_latest() const { return false; }
    std::optional<Clock::time_point> take_latest() {
        if (!enabled)
            return std::nullopt;
        return Clock::now();
    }
    bool wait_for(std::chrono::milliseconds timeout) {
        std::this_thread::sleep_for(timeout);
        return enabled;
    }
};

} // namespace bbl::pal
