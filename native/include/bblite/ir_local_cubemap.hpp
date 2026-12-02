#pragma once

// The environments a local cubemap's packet copies from, as the IR program
// holds them: a `loadEnvironment` result is its scene's environment identity
// (`EnvironmentIdentity`, the native form of the pin's `EnvironmentTextures`),
// and the state that load made is kept by that identity's value, which each
// load draws anew (`next_scene_uniform_object_identity`).

#include <bblite/runtime.hpp>

#include <cstdint>
#include <map>
#include <memory>
#include <stdexcept>
#include <utility>

namespace bbl::ir {

[[nodiscard]] inline std::map<std::uint64_t, std::shared_ptr<const EnvironmentState>>& held_environments() {
    static std::map<std::uint64_t, std::shared_ptr<const EnvironmentState>> environments;
    return environments;
}

/** `loadEnvironment`'s result: the scene's environment, which `state` now is. */
[[nodiscard]] inline EnvironmentIdentity hold_environment(Scene& scene,
                                                          std::shared_ptr<const EnvironmentState> state) {
    EnvironmentIdentity identity{scene.engine, scene.state, scene.state->environment_identity};
    held_environments()[identity.value] = std::move(state);
    return identity;
}

/** The state a held `loadEnvironment` result names. */
[[nodiscard]] inline std::shared_ptr<const EnvironmentState> held_environment(const EnvironmentIdentity& environment) {
    const auto found = held_environments().find(environment.value);
    if (found == held_environments().end())
        throw std::runtime_error("A local cubemap's environment is not a loadEnvironment result.");
    return found->second;
}

}  // namespace bbl::ir
