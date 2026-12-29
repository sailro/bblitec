/** A clustered light container's calls. */

#include <bblite/runtime.hpp>

namespace bbl::upstream {

const ClusteredLightContainer* clustered_container(
    const Engine& engine,
    ClusteredLightContainerHandle handle) {
    return handle.value < engine.clustered_light_containers.size()
        ? &bbl::handle_at(engine.clustered_light_containers, handle)
        : nullptr;
}

ClusteredLightContainer* clustered_container(
    Engine& engine,
    ClusteredLightContainerHandle handle) {
    return const_cast<ClusteredLightContainer*>(clustered_container(
        static_cast<const Engine&>(engine), handle));
}

} // namespace bbl::upstream

namespace bbl {

ClusteredLight& clustered_light(Engine& engine, ClusteredLightHandle light) {
    auto& container = bbl::handle_at(engine.clustered_light_containers, light.container);
    return bbl::handle_at(light.spot ? container.spot_lights : container.point_lights, light);
}

} // namespace bbl
