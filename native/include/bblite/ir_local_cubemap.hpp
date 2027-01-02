#pragma once

// The environments a local cubemap's packet copies from, as the IR program
// holds them: a `loadEnvironment` result is its scene's environment identity
// (`EnvironmentIdentity`, the native form of the pin's `EnvironmentTextures`),
// which carries the state that load made.

#include <bblite/runtime.hpp>

#include <memory>
#include <stdexcept>
#include <utility>

namespace bbl::ir {

/** `loadEnvironment`'s result: the scene's environment, which `state` now is. */
[[nodiscard]] inline EnvironmentIdentity
hold_environment(Scene& scene, std::shared_ptr<const EnvironmentState> state) {
    return {scene.engine, scene.state, scene.state->environment_identity, std::move(state)};
}

/** The state a held `loadEnvironment` result names. */
[[nodiscard]] inline std::shared_ptr<const EnvironmentState>
held_environment(const EnvironmentIdentity& environment) {
    if (!environment.state)
        throw std::runtime_error("A local cubemap's environment is not a loadEnvironment result.");
    return environment.state;
}

} // namespace bbl::ir
