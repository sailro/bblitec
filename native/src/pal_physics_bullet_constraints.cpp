/**
 * Bullet physics PAL: constraint creation, membership synchronization, and
 * release (`BBLITE_HAS_PHYSICS_CONSTRAINTS`).
 */

#include <bblite/features/has_physics_constraints.hpp>
#include "pal_physics_bullet_internal.hpp"

#if BBLITE_HAS_PHYSICS_CONSTRAINTS

#include "pal_physics_distance.hpp"

namespace bbl::pal {

void sync_constraint_membership(PhysicsWorldState& owner) {
    std::erase_if(owner.hinges, [](const auto& hinge) {
        if (hinge.parent->body && hinge.child->body)
            return false;
        if (hinge.attached)
            throw std::runtime_error("Released physics body retains an attached constraint.");
        return true;
    });
    for (auto& hinge : owner.hinges) {
        // Immovable pairs have no simulation island. Keep their ownership and
        // collision filter, but submit rows only after a side becomes dynamic.
        hinge.joint->setEnabled(!hinge.parent->body->isStaticOrKinematicObject() ||
                                !hinge.child->body->isStaticOrKinematicObject());
        const auto changed = [](const btTransform& before, const btTransform& after) {
            return before.getOrigin() != after.getOrigin() || before.getBasis() != after.getBasis();
        };
        if (changed(hinge.parent_mass_frame, hinge.parent->node_from_body) ||
            changed(hinge.child_mass_frame, hinge.child->node_from_body)) {
            hinge.parent_mass_frame = hinge.parent->node_from_body;
            hinge.child_mass_frame = hinge.child->node_from_body;
            const auto parent_frame = hinge.parent_mass_frame.inverse() * hinge.parent_anchor;
            const auto child_frame = hinge.child_mass_frame.inverse() * hinge.child_anchor;
            if (hinge.kind == PhysicsWorldState::Hinge::Kind::hinge)
                static_cast<btHingeConstraint&>(*hinge.joint).setFrames(parent_frame, child_frame);
            else
                static_cast<btGeneric6DofSpring2Constraint&>(*hinge.joint)
                    .setFrames(parent_frame, child_frame);
        }
        const bool attach = hinge.parent->owner_world == &owner &&
                            hinge.child->owner_world == &owner && hinge.parent->in_world &&
                            hinge.child->in_world;
        if (attach == hinge.attached)
            continue;
        if (attach)
            owner.world->addConstraint(hinge.joint.get(), !hinge.collisions);
        else
            owner.world->removeConstraint(hinge.joint.get());
        hinge.attached = attach;
    }
}

namespace {
std::array<btVector3, 3> constraint_anchor_axes(const PhysicsConstraintAnchor& anchor) {
    auto axis = to_bt(anchor.axis);
    auto perpendicular = to_bt(anchor.perpendicular);
    if (axis.length2() <= SIMD_EPSILON * SIMD_EPSILON)
        throw std::runtime_error("A constraint axis must be nonzero.");
    axis.normalize();
    perpendicular -= axis * perpendicular.dot(axis);
    if (perpendicular.length2() <= SIMD_EPSILON * SIMD_EPSILON)
        throw std::runtime_error("A constraint perpendicular must be independent of its axis.");
    perpendicular.normalize();
    return {axis, perpendicular, axis.cross(perpendicular)};
}

void require_constraint_bodies(const PhysicsWorldState& owner, const PhysicsBodyState& parent,
                               const PhysicsBodyState& child) {
    if (&parent == &child || parent.owner_world != &owner || child.owner_world != &owner)
        throw std::runtime_error(
            "A physics constraint requires two different bodies in its world.");
}

PhysicsConstraintHandle insert_constraint(const PhysicsWorldHandle& world, PhysicsWorldState& owner,
                                          PhysicsWorldState::Hinge joint) {
    joint.identity = next_handle_identity<PhysicsConstraintHandle>();
    owner.hinges.push_back(std::move(joint));
    sync_constraint_membership(owner);
    return {owner.hinges.back().identity, world.ownership};
}

/** Whether `axes` leave only the turn about the anchor's axis free: a hinge, which Bullet has. */
bool hinge_axes(const PhysicsConstraintAxes& axes) {
    using enum PhysicsConstraintAxisMode;
    constexpr std::array modes{locked, locked, locked, free, locked, locked, free};
    return std::ranges::equal(axes, modes, {}, &PhysicsConstraintAxisLimit::mode);
}

PhysicsConstraintHandle create_hinge(const PhysicsWorldHandle& world, PhysicsWorldState& owner,
                                     const PhysicsBodyHandle& parent,
                                     const PhysicsBodyHandle& child,
                                     const PhysicsConstraintAnchor& parent_anchor,
                                     const PhysicsConstraintAnchor& child_anchor, bool collisions) {
    const auto& a = body_at(parent);
    const auto& b = body_at(child);
    const auto frame = [](const PhysicsConstraintAnchor& anchor) {
        const auto [axis, perpendicular, second] = constraint_anchor_axes(anchor);
        // Bullet's hinge axis is frame Z; the two other columns set its reference angle.
        const btMatrix3x3 basis(perpendicular.x(), second.x(), axis.x(), perpendicular.y(),
                                second.y(), axis.y(), perpendicular.z(), second.z(), axis.z());
        return btTransform(basis, to_bt(anchor.pivot));
    };
    const btTransform anchor_a = frame(parent_anchor);
    const btTransform anchor_b = frame(child_anchor);
    auto hinge =
        std::make_unique<btHingeConstraint>(*a.body, *b.body, a.node_from_body.inverse() * anchor_a,
                                            b.node_from_body.inverse() * anchor_b);
    return insert_constraint(world, owner,
                             {parent.ownership, child.ownership, std::move(hinge), anchor_a,
                              anchor_b, a.node_from_body, b.node_from_body, collisions, false});
}
} // namespace

PhysicsConstraintHandle physics_world_create_constraint(
    PhysicsWorldHandle world, PhysicsBodyHandle parent, PhysicsBodyHandle child,
    const PhysicsConstraintAnchor& parent_anchor, const PhysicsConstraintAnchor& child_anchor,
    const PhysicsConstraintAxes& axes, bool collisions) {
    auto& owner = world_at(world);
    const auto& a = body_at(parent);
    const auto& b = body_at(child);
    require_constraint_bodies(owner, a, b);
    for (const auto& axis : axes) {
        if (axis.mode == PhysicsConstraintAxisMode::limited &&
            (!std::isfinite(axis.minimum) || !std::isfinite(axis.maximum) ||
             axis.minimum > axis.maximum))
            throw std::runtime_error("Constraint limits require finite, ordered bounds.");
    }
    if (hinge_axes(axes))
        return create_hinge(world, owner, parent, child, parent_anchor, child_anchor, collisions);
    const bool oriented = std::any_of(axes.begin(), axes.begin() + 6, [](const auto& axis) {
        return axis.mode != PhysicsConstraintAxisMode::free;
    });
    const auto frame = [oriented](const PhysicsConstraintAnchor& anchor) {
        btMatrix3x3 basis = btMatrix3x3::getIdentity();
        if (oriented) {
            const auto [axis, perpendicular, third] = constraint_anchor_axes(anchor);
            basis.setValue(axis.x(), perpendicular.x(), third.x(), axis.y(), perpendicular.y(),
                           third.y(), axis.z(), perpendicular.z(), third.z());
        }
        return btTransform(basis, to_bt(anchor.pivot));
    };
    const auto anchor_a = frame(parent_anchor), anchor_b = frame(child_anchor);
    const auto frame_a = a.node_from_body.inverse() * anchor_a,
               frame_b = b.node_from_body.inverse() * anchor_b;
    std::unique_ptr<btGeneric6DofSpring2Constraint> joint;
    const auto& radial = axes[6];
    if (radial.mode == PhysicsConstraintAxisMode::free) {
        joint =
            std::make_unique<btGeneric6DofSpring2Constraint>(*a.body, *b.body, frame_a, frame_b);
    } else {
        const auto minimum = radial.mode == PhysicsConstraintAxisMode::locked ? 0 : radial.minimum;
        const auto maximum = radial.mode == PhysicsConstraintAxisMode::locked ? 0 : radial.maximum;
        joint = std::make_unique<RadialDistanceConstraint>(*a.body, *b.body, frame_a, frame_b,
                                                           static_cast<btScalar>(minimum),
                                                           static_cast<btScalar>(maximum));
    }
    for (int index = 0; index < 6; ++index) {
        const auto& axis = axes[static_cast<std::size_t>(index)];
        if (axis.mode == PhysicsConstraintAxisMode::free)
            joint->setLimit(index, 1, -1);
        else if (axis.mode == PhysicsConstraintAxisMode::locked)
            joint->setLimit(index, 0, 0);
        else
            joint->setLimit(index, static_cast<btScalar>(axis.minimum),
                            static_cast<btScalar>(axis.maximum));
    }
    return insert_constraint(world, owner,
                             {parent.ownership, child.ownership, std::move(joint), anchor_a,
                              anchor_b, a.node_from_body, b.node_from_body, collisions, false,
                              radial.mode == PhysicsConstraintAxisMode::free
                                  ? PhysicsWorldState::Hinge::Kind::six_dof
                                  : PhysicsWorldState::Hinge::Kind::radial});
}

void physics_constraint_release(PhysicsConstraintHandle constraint) {
    const auto owner = constraint.owner.lock();
    if (!owner)
        return;
    const auto found =
        std::find_if(owner->hinges.begin(), owner->hinges.end(),
                     [&](const auto& joint) { return joint.identity == constraint.value; });
    if (found == owner->hinges.end())
        return;
    if (found->attached)
        owner->world->removeConstraint(found->joint.get());
    owner->hinges.erase(found);
}

} // namespace bbl::pal

#endif
