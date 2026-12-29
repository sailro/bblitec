/** The shadow and depth views of the material families. */

#include <bblite/runtime.hpp>
#include <bblite/units/material_views.hpp>

#include <stdexcept>
#include <utility>

namespace bbl {
using namespace material_views_detail;

MaterialHandle create_node_no_color_material_view(
    Engine& engine,
    MaterialHandle source) {
    MaterialRecord view = material_view_record(engine, source);
    if (!view.node_material) {
        throw std::runtime_error(
            "Node no-color material view does not match its source.");
    }
    view.no_color = true;
    return store_material_record(engine, std::move(view));
}

MaterialHandle create_standard_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator) {
    return create_esm_shadow_material_view(
        engine,
        source,
        generator,
        EsmShadowFamily::standard);
}

MaterialHandle create_pbr_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator) {
    return create_esm_shadow_material_view(
        engine,
        source,
        generator,
        EsmShadowFamily::pbr);
}

// The node family's own wrapper. Its view rides the same variant row the
// receiver does -- the module the ESM bit selects was compiled beside it --
// so nothing here names a second variant.
MaterialHandle create_node_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator) {
    return create_esm_shadow_material_view(
        engine,
        source,
        generator,
        EsmShadowFamily::node);
}

} // namespace bbl
