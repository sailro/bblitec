#pragma once

/** A clustered light container's calls. */

#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>

namespace bbl::upstream {

/** A store through the pin's `F32` view of the params `ArrayBuffer`: the
 *  lane holds that float's bytes. */
inline void store_clustered_f32_lane(std::array<std::uint32_t, 8>& params, double index,
                                     double value) {
    const float lane = static_cast<float>(value);
    std::memcpy(&params[static_cast<std::size_t>(index)], &lane, sizeof lane);
}

/** `buildClusteredLightGpuState`, once when the container is added: the
 *  record takes the extents, the zeroed payloads and the seeded params the
 *  backend creates its GPU objects from, the first refresh runs, and the
 *  refresh state comes back for the scene's updater. */
std::shared_ptr<ClusteredRefreshState>
build_clustered_light_gpu_state(Engine& engine, Scene& scene,
                                ClusteredLightContainerHandle containerHandle);

/** The container a handle names, for the backend that binds it. Const
 *  because a backend resolving a uniform block holds the engine that way,
 *  and mutable because the frame's re-bin writes through it. */
const ClusteredLightContainer* clustered_container(const Engine& engine,
                                                   ClusteredLightContainerHandle handle);

ClusteredLightContainer* clustered_container(Engine& engine, ClusteredLightContainerHandle handle);

} // namespace bbl::upstream

namespace bbl {

ClusteredLight& clustered_light(Engine& engine, ClusteredLightHandle light);

void mark_clustered_light_container_dirty(Engine& engine, ClusteredLightContainerHandle container);

void add_clustered_light_container(Engine& engine, Scene& scene,
                                   ClusteredLightContainerHandle container);

} // namespace bbl
