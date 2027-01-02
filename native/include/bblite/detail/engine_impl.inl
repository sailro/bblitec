/** The engine's stop and asset paths. */

#include <bblite/pal.hpp>

#include <string>

namespace bbl {

void stop_engine(Engine& engine) {
    engine.stopped = true;
    engine.render_function = nullptr;
    if (engine.flush_gpu_retirements) engine.flush_gpu_retirements();
}

std::string asset_path(const std::string& relative_path) {
    const std::string override = pal::environment_variable("BBLITE_ASSET_DIR");
    const std::string root = override.empty()
        ? pal::join_path(pal::executable_directory(), BBLITE_ASSET_DIR)
        : override;
    return pal::join_path(
        root,
        relative_path);
}

} // namespace bbl
