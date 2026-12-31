#pragma once

/** The bodies of a thin-instanced mesh. */

#include <bblite/js_data.hpp>
#include <bblite/pal_physics.hpp>
#include <bblite/runtime.hpp>
#include <bblite/thin_instance.hpp>
#include <bblite/units/physics_api.hpp>
#include <bblite/upstream/physics.hpp>

#include <array>
#include <cstddef>
#include <stdexcept>
#include <variant>

namespace bbl::upstream {
namespace {

[[maybe_unused]] pal::PhysicsShapeHandle thin_find_scaled_shape(const ThinScaledShapes& shapes,
                                                                const std::array<double, 3>& key) {
    const auto found = shapes.find(key);
    return found == shapes.end() ? pal::PhysicsShapeHandle{} : found->second;
}

[[maybe_unused]] MeshRecord* thin_mesh(PhysicsWorld& world, PhysicsNodeRef node) {
    const auto* handle = std::get_if<MeshHandle>(&node);
    if (!handle)
        return nullptr;
    auto& mesh = bbl::handle_at(world.engine->meshes, *handle);
    return mesh.thin_instances ? &mesh : nullptr;
}

[[maybe_unused]] js::NumericArrayView thin_matrices(PhysicsWorld& world, PhysicsNodeRef node) {
    auto* mesh = thin_mesh(world, node);
    if (!mesh)
        throw std::runtime_error("Thin-instance matrix storage is absent.");
    return thin_instance_matrix_values(*mesh->thin_instances);
}

[[maybe_unused]] bool thin_matrices_are_f32(PhysicsWorld& world, PhysicsNodeRef node) {
    auto* mesh = thin_mesh(world, node);
    return mesh && std::holds_alternative<js::F32Array>(mesh->thin_instances->matrices);
}

[[maybe_unused]] ThinPhysicsState* thin_state(PhysicsWorld& world, pal::PhysicsBodyHandle handle) {
    const auto found = world.thin_states.find(handle.value);
    return found == world.thin_states.end() ? nullptr : &found->second;
}

/** Which array holds the staged matrices; `none` when preparation refused them. */
enum class ThinPoseSourceKind { none, carrier, matrices, scratch };

struct ThinPoseSource {
    ThinPoseSourceKind kind = ThinPoseSourceKind::none;
    js::NumericArrayView matrices{};
};

[[maybe_unused]] double thin_pose_value(const ThinPhysicsState& state, const ThinPoseSource& source,
                                        double index) {
    const auto element = static_cast<std::size_t>(index);
    if (source.kind == ThinPoseSourceKind::carrier)
        return static_cast<double>((*state.carrier)[element]);
    return source.kind == ThinPoseSourceKind::matrices ? js::number_at(source.matrices, index)
                                                       : state.scratch[element];
}

} // namespace
} // namespace bbl::upstream
