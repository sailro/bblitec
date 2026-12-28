// `environment_variable` as `pal.cpp` defines it, for a check that links a PAL
// unit without the engine's own, which pulls the whole runtime in.

#include <bblite/pal.hpp>
#include <bblite/pal_environment.hpp>

namespace bbl::pal {
std::string environment_variable(const char* name) { return read_environment_variable(name); }
} // namespace bbl::pal
