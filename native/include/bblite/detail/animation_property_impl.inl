/** The property-animation managers. */

#include <bblite/js_gc.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/animation_property.hpp>

#include <utility>

namespace bbl {
using namespace animation_property_detail;

void enable_animation_blending(
    PropertyAnimationManager manager) {
    // setAnimationTaskCategoryHandler keeps ONE handler per manager, so
    // the second opt-in replaces the first rather than composing.
    require_manager(manager).category_handler =
        AnimationCategoryHandler::gltf_mixer;
}

void enable_property_animation_blending(
    PropertyAnimationManager manager) {
    require_manager(manager).category_handler =
        AnimationCategoryHandler::property_mixer;
}

PropertyAnimationManager create_animation_manager(
    PropertyAnimationManagerOptions options) {
    auto manager = js::make_gc_shared<PropertyAnimationManagerRecord>();
    manager->fixed_delta_ms = options.fixed_delta_ms;
    manager->on_update = std::move(options.on_update);
    manager->source_engine_present = options.source_engine_present.value_or(false);
    return manager;
}

PropertyAnimationManager create_animation_manager(
    Engine& engine,
    PropertyAnimationManagerOptions options) {
    const bool source_engine_present = options.source_engine_present.value_or(true);
    auto manager = create_animation_manager(std::move(options));
    manager->source_engine_present = source_engine_present;
    bind_manager_engine(manager, engine);
    return manager;
}

} // namespace bbl
