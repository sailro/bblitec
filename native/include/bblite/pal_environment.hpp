#pragma once
// The process environment, for a unit that needs neither the engine nor its
// window. `pal.hpp` declares `environment_variable` over it, the service a
// standalone fixture replaces.

#include <cstdlib>
#include <string>

namespace bbl::pal {

/** A process environment variable's value, empty when it is not set. */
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

/** `BBLITE_CPU_PROFILE=1`: whether the CPU profile lines are printed. */
[[nodiscard]] inline bool cpu_profile_enabled() {
    return read_environment_variable("BBLITE_CPU_PROFILE") == "1";
}

} // namespace bbl::pal
