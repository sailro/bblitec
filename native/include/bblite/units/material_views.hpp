#pragma once

/** The material a view derives from. */

#include <bblite/runtime.hpp>

#include <stdexcept>
#include <utility>

namespace bbl::material_views_detail {
namespace {

// The record every material view starts from: its source's own, naming the
// material the chain of views begins at.
[[maybe_unused]] MaterialRecord material_view_record(const Engine& engine, MaterialHandle source) {
    if (!handle_names_record(engine.materials, source)) {
        throw std::runtime_error("Invalid source material handle.");
    }
    MaterialRecord view = bbl::handle_at(engine.materials, source);
    if (view.source_material.value == invalid_handle)
        view.source_material = source;
    return view;
}

enum class EsmShadowFamily { standard, pbr, node };

[[maybe_unused]] bool material_is(const MaterialRecord& record, EsmShadowFamily family) {
    switch (family) {
    case EsmShadowFamily::standard:
        return record.standard_material;
    case EsmShadowFamily::node:
        return record.node_material;
    case EsmShadowFamily::pbr:
        return !record.standard_material && !record.node_material;
    }
    return false;
}

// The ESM caster's view, one body for all three families. Same inheritance
// as a no-colour view, a different pass bit: each family's own
// `create*EsmShadowMaterialView` clears the blend flag and ORs its ESM
// output bit, and what differs between them is only which family the source
// must belong to.
[[maybe_unused]] MaterialHandle create_esm_shadow_material_view(Engine& engine,
                                                                MaterialHandle source,
                                                                ShadowGeneratorHandle generator,
                                                                EsmShadowFamily family) {
    MaterialRecord view = material_view_record(engine, source);
    if (!material_is(view, family)) {
        throw std::runtime_error("ESM shadow material view family does not match its source.");
    }
    view.esm_shadow = true;
    view.esm_shadow_generator = generator;
    return store_material_record(engine, std::move(view));
}

} // namespace
} // namespace bbl::material_views_detail
