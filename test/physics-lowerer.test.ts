import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { PhysicsLowerer } from "../src/lowering/physics-lowerer.js";
import {
    HAVOK_THIN_INSTANCE_PHYSICS_OPTIONS,
    havokThinInstancePhysicsCpp,
} from "../src/compiler/intrinsics/physics.js";
import { pinnedError } from "./pinned-errors.js";
import { unitNativeSources } from "./unit-native-sources.js";

/**
 * The focused test `docs/fidelity.md` requires for a high-risk adaptation.
 *
 * `substituted-physics-solver` is the one divergence in this repository that
 * is not bit-faithful by construction, so what has to be pinned is
 * everything the port DOES take from upstream: the constants that flow out
 * of the pinned declarations into the emission, and the contract battery
 * that refuses generation when one of the rules the emitted template
 * restates moves.
 *
 * These assertions are the flowed results. The structural contracts inside
 * the lowerer are what stop generation when the pin itself moves; this test
 * is what catches an extraction that silently starts reading the wrong
 * declaration and hands back a plausible number.
 */

/** The plain tree: `physics:world` alone. */
const lowered = new PhysicsLowerer(new LoweringContext()).lowerPhysics();

/**
 * The tree that also reaches the two standalone pinned modules,
 * `havok-trigger.ts` and `havok-floating-origin.ts`, whose arms the plain
 * emission leaves out.
 */
const reachingModules = new PhysicsLowerer(new LoweringContext()).lowerPhysics({
    trigger: true,
    floatingOrigin: true,
});

/**
 * One emitted function's body, from its signature to its own closing brace.
 *
 * An ordering assertion over the whole file is satisfied by whichever
 * occurrence happens to sit in the right order, and the standalone entry
 * points now make the same PAL calls the aggregate does.
 */
function emittedBody(signature: string, source = lowered.source): string {
    const start = source.indexOf(signature);
    assert.ok(start >= 0, `expected the emitted source to define ${signature}`);
    const end = source.indexOf("\n}\n", start);
    assert.ok(end > start, `expected ${signature} to close`);
    return source.slice(start, end);
}

test("the step clamp flows from the pinned MAX_STEP_MS", () => {
    // A 100 ms ceiling is a 10 fps floor: the pin caps a hitch so a single
    // huge dt cannot tunnel a fast body through thin geometry.
    assert.match(
        lowered.header,
        /inline constexpr double physics_max_step_ms = 100\.0;/,
    );
});

test("gravity and the material defaults flow from their own `??` arms", () => {
    assert.match(
        lowered.header,
        /pinned_default_gravity\(\) \{\n {4}return Vec3d\{0\.0, -9\.81, 0\.0\};/,
    );
    const aggregate = emittedBody("PhysicsAggregate create_physics_aggregate(");
    for (const channel of ["friction", "restitution"]) {
        assert.ok(
            aggregate.includes(
                `const double ${channel} = (!options.${channel} ? 0.2 : *options.${channel});`,
            ),
        );
    }
});

test("the three pinned enumerations keep the pin's own numbering", () => {
    // Read from the `const enum` declarations, which are the only place the
    // numbers exist -- the TypeScript emitter inlines them, so nothing at
    // run time could be consulted instead.
    assert.match(
        lowered.header,
        /enum class PhysicsShapeType : std::int32_t \{\n {4}SPHERE = 0,\n {4}CAPSULE = 1,\n {4}CYLINDER = 2,\n {4}BOX = 3,\n {4}CONVEX_HULL = 4,\n {4}CONTAINER = 5,\n {4}MESH = 6,\n {4}HEIGHTFIELD = 7,\n\};/,
    );
    assert.match(
        lowered.header,
        /enum class PhysicsMotionType : std::int32_t \{\n {4}STATIC = 0,\n {4}ANIMATED = 1,\n {4}DYNAMIC = 2,\n\};/,
    );
    assert.match(
        lowered.header,
        /enum class PhysicsPrestepType : std::int32_t \{\n {4}DISABLED = 0,\n {4}TELEPORT = 1,\n {4}ACTION = 2,\n\};/,
    );
});

test("the pin's own motion-type mapping is emitted, not left to the PAL", () => {
    // Upstream does not hand its enum to the solver either: it maps
    // STATIC/ANIMATED/DYNAMIC onto the back end's own three. Keeping that
    // mapping in generated code is what makes a renumbering upstream a
    // change here rather than a silent swap inside whichever solver links.
    assert.match(
        lowered.header,
        /return \(motion_type == PhysicsMotionType::STATIC \? pal::PhysicsMotionType::immovable : \(motion_type == PhysicsMotionType::ANIMATED \? pal::PhysicsMotionType::node_driven : pal::PhysicsMotionType::simulated\)\);/,
    );
});

test("the step gate and its four phases are emitted in the pin's order", () => {
    assert.match(
        lowered.source,
        /world\.fixed_delta_ms > 0\.0 \? world\.fixed_delta_ms : delta_ms/,
    );
    assert.match(
        lowered.source,
        /if \(\(\(!\(std::isfinite\(stepMs\)\)\) \|\| \(stepMs <= 0\.0\)\)\)/,
    );
    assert.match(
        lowered.source,
        /const double dt = \(bbl::js::math_extreme<false>\(\{stepMs, physics_max_step_ms\}\) \/ 1000\.0\)/,
    );
    const order = [
        "sync_node_to_body(",
        "pal::physics_world_step(",
        "sync_body_to_node(",
        "physics_dispatch_after_step(world, dt)",
    ];
    let cursor = -1;
    for (const marker of order) {
        const at = lowered.source.indexOf(marker, cursor + 1);
        assert.ok(
            at > cursor,
            `expected the emitted step to run ${order.join(
                " then ",
            )}; '${marker}' is out of that order`,
        );
        cursor = at;
    }
});

test("the aggregate keeps the pinned ordering mass derivation depends on", () => {
    // Scoped to the aggregate's own emitted body: the same call names occur
    // in the standalone entry points beside it, and a whole-file scan would
    // be satisfied by those instead.
    //
    // The aggregate calls those entry points where the pin calls them rather
    // than restating their bodies, so the ordering the mass derivation
    // depends on is observable as the call order: `set_physics_body_mass`
    // reads its tensor from the shape the phase above wrote into the live
    // record, and a mass phase moved ahead of the shape one would derive
    // from a body that has none.
    const body = emittedBody("PhysicsAggregate create_physics_aggregate(");
    const order = [
        "create_physics_body(",
        "set_physics_body_shape(",
        "set_physics_shape_material(",
        "set_physics_body_mass(",
    ];
    let cursor = -1;
    for (const marker of order) {
        const at = body.indexOf(marker, cursor + 1);
        assert.ok(
            at > cursor,
            `expected the emitted aggregate to run ${order.join(
                " then ",
            )}; '${marker}' is out of that order`,
        );
        cursor = at;
    }
    // The body factory itself keeps the pin's own add-then-transform order,
    // which is observable: the solver resets a body's transform on add.
    const factory = emittedBody("PhysicsBody create_physics_body(");
    let inner = -1;
    for (const marker of [
        "pal::physics_body_create(",
        "pal::physics_body_set_motion_type(",
        "pal::physics_world_add_body(",
        "pal::physics_body_set_transform(",
        "world.bodies.push_back(",
    ]) {
        const at = factory.indexOf(marker, inner + 1);
        assert.ok(at > inner, `'${marker}' is out of order in the factory`);
        inner = at;
    }
    // `mass === 0` is what selects the motion type, and a mass is written
    // only for a positive one -- both the pin's own rules.
    assert.match(
        body,
        /options\.mass == 0\.0 \? PhysicsMotionType::STATIC : PhysicsMotionType::DYNAMIC/,
    );
    assert.match(body, /if \(options\.mass > 0\.0\)/);
});

test("the material carries the pin's own per-channel combine modes", () => {
    // MINIMUM for friction and MAXIMUM for restitution is upstream's
    // choice, not the linked solver's default, so it crosses the PAL
    // surface as data.
    assert.match(
        lowered.source,
        /pal::PhysicsMaterialCombine::minimum, pal::PhysicsMaterialCombine::maximum\};/,
    );
});

test("the material setter settles the pin's own staticFriction default", () => {
    // `staticFriction = friction` is a PARAMETER default, so an omitted
    // fifth argument has to resolve inside the emitted setter -- the caller
    // cannot compile the friction expression a second time without
    // evaluating it twice. The aggregate is the reached caller that omits
    // it, which is why one friction reaches both channels there.
    const body = emittedBody("void set_physics_shape_material(");
    assert.match(
        body,
        /const double staticFriction = static_friction \? \*static_friction : friction;\n *const pal::PhysicsShapeMaterial material = \{staticFriction, friction, restitution, /,
    );
});

test("the mass-properties setter overrides only the terms it is given", () => {
    // Every member of the pinned `PhysicsMassProperties` is an override of
    // what the shape derived, so an absent centre has to leave the derived
    // one standing rather than writing a zero.
    const body = emittedBody(
        "pal::PhysicsMassProperties physics_native_mass_properties(",
    );
    assert.match(
        body,
        /pal::physics_shape_build_mass_properties\(shape, mass\)/,
    );
    assert.match(
        body,
        /const double mass = properties\.mass \? \*properties\.mass : shape\.value \? pal::physics_shape_default_mass\(shape\) : 1\.0;/,
    );
    assert.match(
        body,
        /if \(!\(!properties\.center_of_mass\)\) \{\n\s*result\.center_of_mass = \{/,
    );
    assert.match(
        body,
        /if \(!\(!properties\.inertia\)\) \{\n\s*result\.inertia = \{/,
    );
    // Both setters write what the one builder returns.
    for (const setter of [
        "void set_physics_body_mass_properties(",
        "void set_physics_body_mass(",
    ])
        assert.match(
            emittedBody(setter),
            /massProperties = physics_native_mass_properties\(live\.handle, [^\n]*\n *pal::physics_body_set_mass_properties\(live\.handle, massProperties\);/,
        );
});

test("both shape parameter bags declare the same lanes", () => {
    // Both bags declare the same five members in the same order, because the
    // intrinsic fills the aggregate's positionally from that one table. The
    // doc line is what marks a table-generated lane: the scalar options
    // beside them are `js::Nullable<double>` too.
    const lanes = (struct: string): string[] => {
        const start = lowered.header.indexOf(`struct ${struct} {`);
        assert.ok(start >= 0, `expected the header to declare ${struct}`);
        return [
            ...lowered.header
                .slice(start, lowered.header.indexOf("\n};", start))
                .matchAll(
                    /\/\*\* `\w+\.(\w+)`\. \*\/\n *js::Nullable<(\w+)> (\w+)\{\}/g,
                ),
        ].map(([, pinned, storage, field]) => `${pinned} ${storage} ${field}`);
    };
    assert.deepEqual(lanes("PhysicsAggregateOptions"), [
        "center Vec3d center",
        "radius double radius",
        "pointA Vec3d point_a",
        "pointB Vec3d point_b",
        "extents Vec3d extents",
    ]);
    assert.deepEqual(
        lanes("PhysicsShapeParameters"),
        lanes("PhysicsAggregateOptions"),
    );
});

test("a prestep type turns pre-step syncing on, as the pin's own body does", () => {
    // `setPhysicsBodyPrestepType` is two statements upstream: the type write
    // and `if (type !== DISABLED) body._preStep = true`. That second one is
    // the whole reason a scene naming a type never calls
    // `setPhysicsBodyPreStep` beside it, and dropping it would leave the
    // pre-step gate closed on every body but an ANIMATED one.
    const setter = emittedBody("void set_physics_body_prestep_type(");
    assert.match(setter, /live\.prestep_type = type;/);
    assert.match(
        setter,
        /if \(type != PhysicsPrestepType::DISABLED\) \{\n *live\.pre_step = true;\n *\}/,
    );
    // Both setters that take no world find their body the same way, since
    // the pin reaches it through `body._world` in both.
    for (const signature of [
        "void set_physics_body_pre_step(",
        "void set_physics_body_prestep_type(",
    ]) {
        assert.match(emittedBody(signature), /owning_body_record\(body\)/);
    }
});

test("a body's integrated pose writes the two fields the pin writes", () => {
    // The translation is the record's own width: the pin holds a node's
    // position as three JavaScript numbers, so an integrated pose writes
    // them without narrowing first.
    const sync = emittedBody("void sync_body_to_node(");
    // The solver's own doubles, unnarrowed: the record's translation is that
    // width, so a narrowing here would throw the pose's precision away.
    const position = /const Vec3d position\{([^\n]*)\};/.exec(sync)?.[1] ?? "";
    // The quaternion is the one place the pose DOES narrow, because the
    // record holds it at float width.
    const rotation = /position, Vec4\{([^\n]*)\}\);/.exec(sync)?.[1] ?? "";
    assert.equal(position.match(/t\.position\[/g)?.length, 3);
    assert.doesNotMatch(position, /static_cast<float>/);
    assert.equal(rotation.match(/t\.rotation\[/g)?.length, 4);
    assert.equal(rotation.match(/static_cast<float>/g)?.length, 4);
    // Both fields land on the record, and the transform version the
    // renderer re-reads is bumped with them.
    const writer = emittedBody(
        "void write_node_pose(",
        unitNativeSources(lowered.source),
    );
    assert.match(writer, /mesh\.position = position;/);
    assert.match(writer, /mesh\.rotation_quaternion = rotation;/);
    assert.match(writer, /node_trs_written\(engine, handle\);/);
    assert.doesNotMatch(lowered.source, /mark_physics_mesh_dirty/);
});

test("a body follows either kind of pinned scene node", () => {
    // `createPhysicsBody` takes a `SceneNode` upstream, which is a mesh or
    // a bare transform node; this port keeps the two in separate arenas, so
    // the body holds whichever handle it follows and both syncs read the
    // same two properties off either.
    assert.match(
        unitNativeSources(lowered.header),
        /using PhysicsNodeRef = std::variant<MeshHandle, TransformNodeHandle>;/,
    );
    assert.match(lowered.header, /PhysicsNodeRef node\{\};/);
    const nodePose = unitNativeSources(lowered.source);
    for (const record of ["TransformNodeRecord", "MeshRecord"]) {
        assert.ok(
            nodePose.includes(`const ${record}&`),
            `expected physics_node_pose to read a ${record}`,
        );
    }
});

test("both shape paths route through the pin's own primitive factory", () => {
    // `createPhysicsShape` and `createPhysicsAggregate` each build a
    // primitive by calling `createPrimitivePhysicsShapeHandle` and forking
    // on its null, so the emitted port has ONE translation of those four
    // arms and two callers -- not a second copy of the `??` defaults at
    // each call site.
    assert.match(lowered.source, /havok\.ts#createPrimitivePhysicsShapeHandle/);
    const calls = lowered.source.match(
        /primitive_physics_shape_handle\(type, /g,
    );
    assert.equal(calls?.length, 2);
    assert.match(lowered.source, /default:\n {12}return std::nullopt;/);
});

test("each primitive arm keeps the pin's own parameter defaults", () => {
    // Every one of these is a `params.<member> ?? <default>` read out of
    // the pinned factory: a sphere is half a unit, a segment spans the unit
    // Y axis, a box is the unit cube, and a box's rotation is the identity
    // quaternion the pin writes rather than one typed here.
    for (const arm of [
        /const Vec3d c = params\.center \? \*params\.center : Vec3d\{0\.0, 0\.0, 0\.0\};/,
        /const double r = params\.radius \? \*params\.radius : 0\.5;/,
        /const std::array<double, 4> q = \{0\.0, 0\.0, 0\.0, 1\.0\};/,
        /const Vec3d e = params\.extents \? \*params\.extents : Vec3d\{1\.0, 1\.0, 1\.0\};/,
        /const Vec3d a = params\.point_a \? \*params\.point_a : Vec3d\{0\.0, 0\.0, 0\.0\};/,
        /const Vec3d b = params\.point_b \? \*params\.point_b : Vec3d\{0\.0, 1\.0, 0\.0\};/,
    ]) {
        assert.match(lowered.source, arm);
    }
});

test("the trigger stream carries the pin's own two event names", () => {
    // `havok-trigger.ts` reports `"ENTERED"` and `"EXITED"`; scene code
    // compares against those strings, so the generated name function is
    // what a comparison reads and it must spell them the pin's way.
    assert.match(
        unitNativeSources(reachingModules.header),
        /enum class PhysicsTriggerType \{\n {4}ENTERED,\n {4}EXITED,\n\};/,
    );
    assert.match(
        unitNativeSources(reachingModules.source),
        /case PhysicsTriggerType::ENTERED:\s+return "ENTERED";/,
    );
    assert.match(
        unitNativeSources(reachingModules.source),
        /case PhysicsTriggerType::EXITED:\s+return "EXITED";/,
    );
    // `registerTriggerDrain` drains through the post-step hook rather than
    // through a channel of its own, which is what orders a trigger event
    // after the step that produced it.
    assert.match(
        reachingModules.source,
        /register_trigger_drain\([^\n]*\n *on_physics_after_step\([\s\S]*?on_physics_trigger\([^\n]*\n(?:[^\n]+\n)*? *return register_trigger_drain\(/,
    );
});

test("a tree that reaches neither standalone module emits neither arm", () => {
    // `havok-trigger.ts` and `havok-floating-origin.ts` are the pin's own
    // opt-in modules -- a bundler drops each from a scene that never
    // imports it -- and the PAL compiles their families behind
    // `BBLITE_HAS_PHYSICS_TRIGGER` / `_FLOATING_ORIGIN`. So the plain tree
    // must neither declare nor call either family, or it would name PAL
    // entry points that its build leaves out.
    for (const text of [lowered.header, lowered.source]) {
        assert.doesNotMatch(
            text,
            /PhysicsTriggerType|PhysicsTriggerInfo|on_physics_trigger|set_physics_shape_is_trigger|physics_world_trigger_events|physics_shape_set_trigger/,
        );
        assert.doesNotMatch(
            text,
            /PhysicsRegion|PhysicsFloatingOrigin|enable_havok_floating_origin|pinned_floating_origin_radius|fo_step_world|get_or_create_region|physics_world_get_speed_limit|physics_world_set_speed_limit|world\.fo|body\.region/,
        );
    }
    // The plain factory keeps the pin's add-then-transform pair, with no
    // region to consult.
    const factory = emittedBody("PhysicsBody create_physics_body(");
    assert.match(
        factory,
        /\{\n {8}pal::physics_world_add_body\(world\.handle, hkBody, starts_asleep\);\n {8}pal::physics_body_set_transform\(hkBody, node_world_q_transform\(\*world\.engine, node\)\);\n {4}\}/,
    );
    // `setPhysicsGravity` takes the pin's absent-`_fo` arm alone.
    const gravity = emittedBody(
        "void set_physics_gravity(PhysicsWorldHandle handle",
    );
    assert.match(
        gravity,
        /static_cast<void>\(world_position\);\n {4}pal::physics_world_set_gravity\(world\.handle, values\);/,
    );
    assert.match(
        emittedBody(
            "void set_physics_gravity(PhysicsWorldHandle handle",
            reachingModules.source,
        ),
        /if \(world\.fo\) \{\n {8}fo_set_gravity\(world, values, world_position\);\n {8}return;\n {4}\}\n {4}pal::physics_world_set_gravity\(world\.handle, values\);/,
    );
});

test("the floating-origin radius flows from the pin's own parameter", () => {
    // `enableHavokFloatingOrigin(world, floatingOriginWorldRadius = 100000)`.
    // The intrinsic emits this constant at every call site that omits the
    // argument, which is where the pin applies the default too, so a bump
    // that moved the radius would move every far-from-origin simulation.
    assert.match(
        reachingModules.header,
        /inline constexpr double pinned_floating_origin_radius = 100000\.0;/,
    );
});

test("a floating-origin world replaces the single-world step and keeps after-step hooks", () => {
    // `_stepWorld`'s `_fo` arm runs `fo_step_world` in place of the
    // single-world step/sync block and falls through to `afterStep` hooks.
    const step = emittedBody(
        "void step_world(PhysicsWorld& world, double delta_ms)",
        reachingModules.source,
    );
    assert.match(
        step,
        /if \(!\(!world\.fo\)\) \{\n {8}fo_step_world\(world, dt\);[\s\S]*?\} else \{[\s\S]*?physics_dispatch_after_step\(world, dt\);/,
    );
    // `createPhysicsBody`'s own `_fo` arm: `placeBody` REPLACES the plain
    // add-then-transform pair rather than running before it.
    const factory = emittedBody(
        "PhysicsBody create_physics_body(",
        reachingModules.source,
    );
    assert.match(
        factory,
        /if \(!\(!world\.fo\)\) \{\n {8}place_body\(world, body, starts_asleep\);\n\s+\} else \{[\s\S]*?physics_world_add_body\(/,
    );
});

test("the region phases keep the pin's own order", () => {
    // `_step`: re-region, then the ANIMATED pre-step sync, then one step
    // per region, then the DYNAMIC post-step sync, then the reclaim. A body
    // re-based after its node sync would be stepped from the previous
    // region's frame, so the first edge is as observable as the last.
    assert.match(
        emittedBody("void fo_step_world(\n", reachingModules.source),
        /re_region_body\([\s\S]*?fo_sync_node_to_body\([\s\S]*?physics_world_step\([\s\S]*?fo_sync_body_to_node\([\s\S]*?gc_regions\(world\);/,
    );
    // `_createRegion` seeds a new region from the CONTEXT's gravity
    // and from the BASE world's speed limits -- not from the backend's
    // defaults, which is what makes both PAL entry points reached.
    assert.match(
        emittedBody(
            "std::shared_ptr<PhysicsRegion> create_region(",
            reachingModules.source,
        ),
        /physics_world_create\(\);\n {4}pal::physics_world_set_gravity\(newWorld, bbl::js::present\(world\.fo\)\.gravity\);\n[\s\S]*?physics_world_get_speed_limit\(world\.handle\);\n {4}pal::physics_world_set_speed_limit\(/,
    );
    assert.match(
        emittedBody(
            "std::shared_ptr<PhysicsRegion> get_or_create_region(",
            reachingModules.source,
        ),
        /find_region\([\s\S]*?create_region\(world, pos\)/,
    );
});

test("a migrating body carries its velocity and the 20% margin", () => {
    const body = emittedBody("void re_region_body(", reachingModules.source);
    // `fo_in_range(x, y, z, fo.radius * 1.2)`: the hysteresis is what stops
    // a body on a boundary re-regioning every step.
    assert.match(
        body,
        /fo_in_range\(x, y, z, \(bbl::js::present\(world\.fo\)\.radius \* 1\.2\)\)/,
    );
    assert.match(body, /fo_set_region_transform\(/);
    // `HP_World_AddBody` does not carry velocity, so `_setRegionTransform`
    // reads both vectors before the move and writes them back after it.
    const move = emittedBody(
        "bool fo_set_region_transform(",
        reachingModules.source,
    );
    assert.match(
        move,
        /physics_body_get_linear_velocity\([\s\S]*?physics_body_get_angular_velocity\([\s\S]*?physics_world_remove_body\([\s\S]*?physics_world_add_body\([\s\S]*?physics_body_set_transform\([\s\S]*?physics_body_set_linear_velocity\([\s\S]*?physics_body_set_angular_velocity\(/,
    );
});

test("the node keeps true world coordinates under floating origin", () => {
    // The whole point of the feature: the SOLVER holds a small local pose
    // and the node holds the real one, so the render path -- which
    // subtracts the camera's own offset -- is untouched.
    assert.match(
        emittedBody("void fo_sync_body_to_node(", reachingModules.source),
        /const double x = \(static_cast<double>\(t\.position\[static_cast<std::size_t>\(0\.0\)\]\) \+ physics_region\(body\.region\)\.origin\.x\);[\s\S]*?set_physics_node_position\(engine, body\.node, Vec3d\{x, y, z\}\);/,
    );
    assert.match(
        emittedBody(
            "pal::PhysicsTransform fo_to_region(",
            reachingModules.source,
        ),
        /out\.position\[static_cast<std::size_t>\(0\.0\)\] = \(static_cast<double>\(pose\.position\[static_cast<std::size_t>\(0\.0\)\]\) - o\.x\);/,
    );
});

test("thin-instance physics supports optional teleport disabling and uses pinned error codes and warnings", () => {
    const thinLowered = new PhysicsLowerer(new LoweringContext()).lowerPhysics({
        thinInstances: true,
    });
    const nonsingularError = pinnedError(
        "Thin-instance physics requires a nonsingular carrier world transform.",
    );
    const teleportDisabledError = pinnedError(
        "Thin-instance teleport support is disabled. Enable thin-instance physics with teleport: true to use setPhysicsBodyTransform on thin bodies.",
    );
    const teleportRangeError = pinnedError(
        'Cannot teleport thin instances of "${a0}": the native pose is not representable in Float32.',
    );
    const teleportRotationError = pinnedError(
        'Cannot teleport thin instances of "${a0}": rotation must be a unit quaternion.',
    );
    assert.match(
        unitNativeSources(thinLowered.header),
        /void enable_havok_thin_instance_physics\(PhysicsWorldHandle world, bool enable_teleport = true\);/,
    );
    assert.ok(
        thinLowered.source.includes(
            `throw std::runtime_error("${nonsingularError}");`,
        ),
        `expected thin_prepare_instance_poses to throw ${nonsingularError}`,
    );
    assert.ok(
        thinLowered.source.includes(
            `if (!world.thin_teleport) {\n        throw std::runtime_error("${teleportDisabledError}");`,
        ),
        `expected thin_teleport to throw ${teleportDisabledError}`,
    );
    const thinSync = emittedBody("bool thin_sync(", thinLowered.source);
    assert.match(
        thinSync,
        /if \([^\n]*rejection[^\n]* && [^\n]*!\(state->warned\)[^\n]*\) \{/,
    );
    assert.match(
        thinSync,
        /std::fprintf\(stderr, "%s\\n", [^\n]*Physics sync for/,
    );
    const thinTeleport = emittedBody(
        "bool thin_report_teleport_rejection(",
        thinLowered.source,
    );
    assert.ok(
        thinTeleport.includes(teleportRangeError.slice(1)),
        `expected thin_report_teleport_rejection to warn with ${teleportRangeError}`,
    );
    assert.ok(
        thinTeleport.includes(teleportRotationError.slice(1)),
        `expected thin_report_teleport_rejection to warn with ${teleportRotationError}`,
    );
    assert.deepEqual(HAVOK_THIN_INSTANCE_PHYSICS_OPTIONS, ["teleport"]);
    assert.equal(
        havokThinInstancePhysicsCpp("world"),
        "bbl::upstream::enable_havok_thin_instance_physics(world)",
    );
    assert.equal(
        havokThinInstancePhysicsCpp("world", "false"),
        "bbl::upstream::enable_havok_thin_instance_physics(world, false)",
    );
});

test("ACTION prestep gates on native pose representability, holds ANIMATED bodies, and warns once", () => {
    assert.match(lowered.source, /havok-native-pose\.ts#isFiniteFloat32/);
    assert.match(lowered.source, /havok-native-pose\.ts#isUnitQuaternion/);
    assert.match(lowered.source, /havok-native-pose\.ts#isNativePose/);
    const nativePose = emittedBody(
        "[[nodiscard]] bool physics_is_native_pose(",
    );
    assert.match(
        nativePose,
        /physics_is_finite_f32\(pose\.position\[0\]\)[\s\S]*?physics_is_finite_f32\(pose\.position\[1\]\)[\s\S]*?physics_is_finite_f32\(pose\.position\[2\]\)[\s\S]*?physics_is_unit_quat\(pose\.rotation\)/,
    );
    const submitAction = emittedBody("void submit_prestep(");
    assert.match(
        submitAction,
        /!\(outsideRegion\)\) && \(physics_is_native_pose\(pose\)\)/,
    );
    assert.match(submitAction, /body\.action_rejected_warned = false;/);
    assert.match(
        submitAction,
        /if \(animated\) \{\s*settle_animated_prestep\(body, false\);/,
    );
    assert.match(
        emittedBody("void settle_animated_prestep("),
        /body\.action_velocity_pending = false;\s*pal::physics_body_set_target_transform\(\s*body\.handle, pal::physics_body_get_transform\(body\.handle\)\);/,
    );
    assert.match(
        submitAction,
        /if \(!\(body\.action_rejected_warned\)\) \{\s*body\.action_rejected_warned = true;[\s\S]*?std::fprintf\(\s*stderr,[^;]*ACTION target for/,
    );
    assert.match(
        emittedBody("void sync_node_to_body("),
        /const pal::PhysicsTransform pose = node_world_q_transform\(engine, body\.node\);\n *submit_prestep\(engine, body, pose\);/,
    );
    assert.match(
        emittedBody("void fo_sync_node_to_body(", reachingModules.source),
        /submit_prestep\(engine, body, /,
    );

    const floatingOriginUnsupportedError = pinnedError(
        "${a0} is not supported on a floating-origin physics world.",
    );
    assert.ok(
        emittedBody(
            "void assert_no_floating_origin(",
            reachingModules.source,
        ).includes(
            `throw std::runtime_error("${floatingOriginUnsupportedError}");`,
        ),
    );
    for (const [signature, api] of [
        ["void on_physics_collision(", "onPhysicsCollision"],
        ["js::Callback<void()> on_physics_trigger(", "onPhysicsTrigger"],
    ] as const) {
        assert.ok(
            emittedBody(signature, reachingModules.source).includes(
                `assert_no_floating_origin(world, "${api}");`,
            ),
        );
    }
});

test("no solver is named in generated code", () => {
    // The whole point of the seam: swapping the implementation is dropping
    // in a different PAL translation unit, so no generated CODE may know
    // which one is linked. Comment lines are excluded deliberately -- the
    // emitted provenance cites the pin's own `hknp` parameter, which is
    // the boundary being described rather than a dependency on it.
    const code = (text: string): string =>
        text
            .split("\n")
            .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
            .join("\n");
    for (const text of [
        lowered.header,
        lowered.source,
        reachingModules.header,
        reachingModules.source,
    ]) {
        assert.doesNotMatch(code(text), /bullet|btRigidBody|btVector3|hknp/i);
    }
});
