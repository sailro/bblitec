#pragma once

#include "pal_gpu_frame.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <vector>

namespace bbl::pal {

/**
 * Wall time between completed frames, including event handling and presentation. `label` names the
 * frames counted: `fps` for an engine's, `ui-fps` for the page's changes, `window-fps` for all the
 * window shows.
 */
class FrameRateProfile {
    const char* label_;
    const bool enabled_ = environment_variable("BBLITE_FPS_PROFILE") == "1";
    double previous_ = 0, window_ms_ = 0;
    std::vector<double> intervals_;

public:
    explicit FrameRateProfile(const char* label = "fps") : label_(label) {}
    void complete(long frame) {
        if (!enabled_)
            return;
        const double now = monotonic_milliseconds();
        if (previous_ != 0) {
            const double elapsed = now - previous_;
            intervals_.push_back(elapsed);
            window_ms_ += elapsed;
        }
        previous_ = now;
        if (window_ms_ < 1000)
            return;
        std::sort(intervals_.begin(), intervals_.end());
        const auto count = intervals_.size();
        const auto p99 = std::min(count - 1, static_cast<std::size_t>(std::ceil(count * 0.99)) - 1);
        std::fprintf(stderr,
                     "[%s] frame=%ld frames=%zu elapsed_ms=%.3f fps=%.2f p99_ms=%.3f max_ms=%.3f\n",
                     label_, frame, count, window_ms_, count * 1000.0 / window_ms_, intervals_[p99],
                     intervals_.back());
        intervals_.clear();
        window_ms_ = 0;
    }
};

} // namespace bbl::pal
