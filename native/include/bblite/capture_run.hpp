#pragma once

#include <cstdio>
#include <cstdlib>
#include <string>

namespace bbl::pal {

/** A process environment variable's value, empty when it is not set (`environment_variable`). */
[[nodiscard]] inline std::string read_environment_variable(const char* name) {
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

/** The variables naming a capture's outputs, which `read_frame_options` reads as its paths. */
struct CaptureOutputVariables {
    const char* screenshot = "BBLITE_SCREENSHOT";
    const char* id_buffer = "BBLITE_ID_BUFFER";
    const char* cluster_buffer = "BBLITE_CLUSTER_BUFFER";
    const char* render_capture = "BBLITE_RENDER_CAPTURE";
};
inline constexpr CaptureOutputVariables capture_output_variables{};

/** Whether this run was given a capture output (`capture_output_variables`): a capture or parity run. */
[[nodiscard]] inline bool capture_run() {
    static const bool given = [] {
        const auto& names = capture_output_variables;
        for (const char* name :
             {names.screenshot, names.id_buffer, names.cluster_buffer, names.render_capture})
            if (!read_environment_variable(name).empty())
                return true;
        return false;
    }();
    return given;
}

/**
 * Ends a capture run at an uncaught application error, once reported,
 * failing, rather than capturing what the error left (`capture_run`);
 * outside one, returns, and the page goes on as a browser's does.
 */
inline void end_capture_run_on_uncaught_error() noexcept {
    if (!capture_run())
        return;
    // Without the teardown a window or a pending task could hold up; the
    // standard streams write through C's (`sync_with_stdio`).
    std::fflush(nullptr);
    std::_Exit(1);
}

} // namespace bbl::pal
