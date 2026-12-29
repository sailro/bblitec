import assert from "node:assert/strict";
import test from "node:test";
import { PhysicsLowerer } from "../src/lowering/physics-lowerer.js";
import { doctoredContext } from "./doctored-store.js";

/**
 * Bodies, aggregates, materials, event streams and thin-body creation are
 * lowered from the pin: an edit of the pinned body moves the emission in the
 * same place. `emitted` is what the edited pin emits.
 */
const cases: {
    name: string;
    module: string;
    edit: readonly [string, string];
    options?: Parameters<PhysicsLowerer["lowerPhysics"]>[0];
    emitted: RegExp;
}[] = [
    {
        name: "nativeMotionType maps each kind the way the pin does",
        module: "src/physics/havok-body-state.ts",
        edit: [
            "native.KINEMATIC : native.DYNAMIC",
            "native.DYNAMIC : native.KINEMATIC",
        ],
        emitted:
            /PhysicsMotionType::ANIMATED \? pal::PhysicsMotionType::simulated : pal::PhysicsMotionType::node_driven/,
    },
    {
        name: "a new body starts from the pinned state",
        module: "src/physics/havok-body-state.ts",
        edit: ["_preStep: false", "_preStep: true"],
        emitted: /body\.pre_step = true;/,
    },
    {
        name: "createPhysicsBody places the body in the pinned order",
        module: "src/physics/havok.ts",
        edit: [
            "    const hkBody = hknp.HP_Body_Create()[1];\n\n    const body = createHavokBodyState(world, node, motionType, hkBody);\n\n    hknp.HP_Body_SetMotionType(hkBody, hkMotion);\n",
            "    const hkBody = hknp.HP_Body_Create()[1];\n    hknp.HP_Body_SetMotionType(hkBody, hkMotion);\n    const body = createHavokBodyState(world, node, motionType, hkBody);\n",
        ],
        emitted:
            /physics_body_set_motion_type\(hkBody, hkMotion\);\n *PhysicsBody body = create_havok_body_state\(/,
    },
    {
        name: "createPhysicsAggregate writes the material and shape in the pinned order",
        module: "src/physics/havok.ts",
        edit: [
            "    setPhysicsBodyShape(world, body, shape);\n\n    // Set material",
            "    // Set material",
        ],
        emitted:
            /throw;\n *\}\n *const double friction = [^\n]*\n[^\n]*\n *set_physics_shape_material\(/,
    },
    {
        name: "createPhysicsAggregate selects its motion type from the pinned mass test",
        module: "src/physics/havok.ts",
        edit: [
            "options.mass === 0 ? PhysicsMotionType.STATIC : PhysicsMotionType.DYNAMIC",
            "options.mass === 0 ? PhysicsMotionType.ANIMATED : PhysicsMotionType.DYNAMIC",
        ],
        emitted: /options\.mass == 0\.0 \? PhysicsMotionType::ANIMATED/,
    },
    {
        name: "createPhysicsAggregate's material defaults are the pinned operands",
        module: "src/physics/havok.ts",
        edit: ["options.friction ?? 0.2", "options.friction ?? 0.35"],
        emitted: /friction = \(!options\.friction \? 0\.35 : /,
    },
    {
        name: "setPhysicsShapeMaterial combines with the pinned modes",
        module: "src/physics/havok.ts",
        edit: [
            "combines.MINIMUM, combines.MAXIMUM",
            "combines.MAXIMUM, combines.MINIMUM",
        ],
        emitted:
            /restitution, pal::PhysicsMaterialCombine::maximum, pal::PhysicsMaterialCombine::minimum\};/,
    },
    {
        name: "removePhysicsBody drops the body from the list where the pin does",
        module: "src/physics/havok.ts",
        edit: [
            "    bodies.splice(i, 1);\n    body._removed = true;\n    detachNativeBody(hknp, hkWorld, body);\n",
            "    detachNativeBody(hknp, hkWorld, body);\n    bodies.splice(i, 1);\n    body._removed = true;\n",
        ],
        emitted:
            /detach_native_body\(world, body\);\n *const auto removed = world\.bodies\.begin\(\)/,
    },
    {
        name: "drainTriggerEvents maps the pinned event names",
        module: "src/physics/havok-trigger.ts",
        edit: [
            'TRIGGER_ENTERED ? "ENTERED" : event[0] === TRIGGER_EXITED ? "EXITED"',
            'TRIGGER_ENTERED ? "EXITED" : event[0] === TRIGGER_EXITED ? "ENTERED"',
        ],
        options: { trigger: true },
        emitted:
            /PhysicsTriggerEventType::entered \? [^\n]*PhysicsTriggerType::EXITED/,
    },
    {
        name: "onPhysicsCollision derives the distance from the pinned terms",
        module: "src/physics/havok-collision.ts",
        edit: [
            "(pointB.x - pointA.x) * normal.x",
            "(pointA.x - pointB.x) * normal.x",
        ],
        emitted: /\.distance = \(+pointA\.x - pointB\.x\) \* normal\.x/,
    },
    {
        name: "onPhysicsCollision reads each point from its pinned lane",
        module: "src/physics/havok-collision.ts",
        edit: [
            "const pointB = { x: floatBuf[offB + 8]!",
            "const pointB = { x: floatBuf[offB + 9]!",
        ],
        emitted: /const Vec3d pointB = Vec3d\{addr->point_other\[1\]/,
    },
    {
        name: "thin create adds its bodies in the pinned order",
        module: "src/physics/havok-thin-instances.ts",
        edit: [
            "                raw.HP_Body_SetMotionType(handle, hkMotion);\n                raw.HP_World_AddBody(hkWorld, handle, startsAsleep);\n",
            "                raw.HP_World_AddBody(hkWorld, handle, startsAsleep);\n                raw.HP_Body_SetMotionType(handle, hkMotion);\n",
        ],
        options: { thinInstances: true },
        emitted:
            /physics_world_add_body\([^\n]*\n *pal::physics_body_set_motion_type\(/,
    },
    {
        name: "thin teleport validates with the pinned reasons",
        module: "src/physics/havok-thin-teleport.ts",
        edit: [
            'reportThinTeleportRejection(warnOnly, body.node.name, "range")',
            'reportThinTeleportRejection(warnOnly, body.node.name, "rotation")',
        ],
        options: { thinInstances: true },
        emitted:
            /physics_is_finite_f32\)\)\) \{\n *return thin_report_teleport_rejection\([^\n]*"rotation"/,
    },
];

for (const { name, module, edit, options, emitted } of cases) {
    test(name, () => {
        const { source, header } = new PhysicsLowerer(
            doctoredContext(module, ...edit),
        ).lowerPhysics(options);
        assert.match(`${header}\n${source}`, emitted);
    });
}
