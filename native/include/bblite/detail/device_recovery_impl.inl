/** The GPU error listeners and resource identities. */

#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/device_recovery.hpp>

#include <cstddef>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl {

void add_gpu_error_listener(GpuDeviceIdentity device, std::size_t identity, js::Callback<void(const GpuErrorEvent&)> listener, bool once) {
    gpu_error_listeners(device).add(identity, std::move(listener), once);
}

void remove_gpu_error_listener(GpuDeviceIdentity device, std::size_t identity) {
    gpu_error_listeners(device).remove(identity);
}

void report_gpu_error(Engine& engine, const std::string& error) {
    const auto state = engine.device_recovery;
    if (!state) return;
    const auto found = state->error_listeners.find(engine.device_generation);
    if (found != state->error_listeners.end()) found->second.dispatch({{}, error});
}

EnvironmentIdentity environment_identity(const Scene& scene) {
    return {scene.engine, scene.state, scene.state->environment_identity, nullptr};
}

GpuTextureIdentity environment_texture_identity(const EnvironmentIdentity& environment) {
    if (!environment.engine || !environment.engine->device_recovery) throw std::runtime_error("Environment GPU resource has not been published.");
    return environment.engine->device_recovery->environments.at(environment.scene.get());
}

GpuTextureIdentity fallback_texture_identity(const Engine& engine) {
    if (!engine.device_recovery || !engine.device_recovery->fallback.object) throw std::runtime_error("PBR fallback GPU resource has not been published.");
    return engine.device_recovery->fallback;
}

GpuTextureIdentity shadow_texture_identity(const Engine& engine, ShadowGeneratorHandle shadow) {
    if (!engine.device_recovery) throw std::runtime_error("Shadow GPU resource has not been published.");
    return engine.device_recovery->shadows.at(shadow.value);
}

std::size_t scene_renderable_count(const Scene& scene) {
    if (!scene.engine || !scene.engine->device_recovery) throw std::runtime_error("Scene renderables have not been published.");
    return scene.engine->device_recovery->renderable_counts.at(scene.state.get());
}

} // namespace bbl
