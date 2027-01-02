#pragma once

/** The recovery state and its error listeners. */

#include <bblite/platform_event_listeners.hpp>
#include <bblite/runtime.hpp>

#include <memory>
#include <stdexcept>
#include <string>

namespace bbl {
namespace {

[[maybe_unused]] Engine::DeviceRecoveryState& recovery_state(Engine& engine) {
    if (!engine.device_recovery)
        engine.device_recovery = std::make_shared<Engine::DeviceRecoveryState>();
    return *engine.device_recovery;
}

[[maybe_unused]] PlatformEventListeners<void(const GpuErrorEvent&)>&
gpu_error_listeners(const GpuDeviceIdentity& device) {
    if (!device.engine)
        throw std::runtime_error("Invalid GPU device identity.");
    return recovery_state(*device.engine).error_listeners[device.generation];
}

} // namespace
} // namespace bbl
