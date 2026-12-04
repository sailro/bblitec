import type { LoweringServices } from "../lowering-services.js";
import type { NativeCaptureBinding } from "../closure-captures.js";
// The physics family: `createHavokWorld`, `createPhysicsAggregate`,
// `onPhysicsAfterStep`.
//
// The pin's own boundary is the one this port keeps. `havok.ts` takes the
// Havok WASM module as a *parameter* (`createHavokWorld(scene, hknp)`) and
// only ever calls `HP_*` entry points on it, so the module is already a
// replaceable back end rather than a dependency baked through the layer.
// Everything above that line -- the world record, the body list, the shape
// parameters derived from a mesh's bounds, the pre/post-step sync order,
// the aggregate's own ordering -- is Babylon behaviour and is generated
// from the pinned declarations. Everything below it is the PAL's.
//
// So the `hknp` a scene loads reaches nothing native: `createEngineModule`
// values are accepted and dropped, the way the material-tracking installers
// are. A native build links a solver through `pal_physics_*.cpp` and never
// sees the WASM the browser loaded.
// The physics family: `createHavokWorld`, `createPhysicsAggregate`,
// `onPhysicsAfterStep`.
//
// The pin's own boundary is the one this port keeps. `havok.ts` takes the
// Havok WASM module as a *parameter* (`createHavokWorld(scene, hknp)`) and
// only ever calls `HP_*` entry points on it, so the module is already a
// replaceable back end rather than a dependency baked through the layer.
// Everything above that line -- the world record, the body list, the shape
// parameters derived from a mesh's bounds, the pre/post-step sync order,
// the aggregate's own ordering -- is Babylon behaviour and is generated
// from the pinned declarations. Everything below it is the PAL's.
//
// So the `hknp` a scene loads reaches nothing native: `createEngineModule`
// values are accepted and dropped, the way the material-tracking installers
// are. A native build links a solver through `pal_physics_*.cpp` and never
// sees the WASM the browser loaded.
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import { vec3Record } from "./mesh.js";
import { type ObjectValidationContext } from "../option-helpers.js";
import { type Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import { type RequiredObjectNumberContext } from "./engine-options.js";
import { unionMembers } from "../type-facts.js";
import {
    PHYSICS_EVENT_INFO,
    type PhysicsInfoField,
} from "../../engine-operations.js";
import { SHAPE_PARAMETERS } from "../../physics-shape-parameters.js";

export interface PhysicsIntrinsicContext
    extends
        IntrinsicCallContext,
        ObjectValidationContext,
        RequiredObjectNumberContext,
        Pick<
            LoweringServices,
            | "symbols"
            | "checker"
            | "dataTypes"
            | "unwrap"
            | "compileVec3"
            | "compileBoolean"
            | "castNumber"
            | "vec3FromRecord"
            | "bindings"
            | "propertyAccess"
            | "expectSameEngine"
            | "expectObjectLiteral"
            | "callbacks"
            | "allocateTemporaryCppName"
            | "registerNativeBinding"
            | "emit"
            | "resolveStaticExpression"
            | "dataLowerer"
            | "intrinsicOptions"
            | "reachJsData"
            | "sceneManifest"
        > {}

/**
 * The shape types `createPrimitivePhysicsShapeHandle` answers for, by the
 * pinned `PhysicsShapeType` enumerator name. A `const enum` has no runtime
 * object to read, so the member a scene names is resolved here and the
 * pinned numeric values are asserted against the declaration by
 * `physics-lowerer.ts` rather than restated as literals in this file.
 */
const PRIMITIVE_SHAPE_TYPES = ["SPHERE", "CAPSULE", "CYLINDER", "BOX"] as const;

/**
 * The two arms `createPhysicsShape` builds from a `mesh` rather than a
 * parameter bag: the hull of its points, and the triangle soup itself.
 * `createPhysicsAggregate` accepts either name and reaches the pin's own
 * `supports only primitive physics shapes` throw, exactly as it does
 * upstream.
 */
const MESH_SHAPE_TYPES = ["CONVEX_HULL", "MESH"] as const;

const SHAPE_TYPES = [
    ...PRIMITIVE_SHAPE_TYPES,
    ...MESH_SHAPE_TYPES,
    "CONTAINER",
] as const;

/**
 * The `PhysicsAggregateOptions` fields the reached slice lowers.
 *
 * The geometry half IS `SHAPE_PARAMETERS`: upstream declares the same five
 * members on both bags and `_buildShapeParams` resolves each one as an
 * explicit override of the bounds-derived value, through the same `??`. So
 * the aggregate reads them from that one table rather than from a second
 * list that could drift from it -- and the emitted struct is laid out from
 * the same table, in the same order, for the same reason the shape
 * parameters are. `rotation` stays absent from both, so a rotated primitive
 * still refuses rather than shipping the pin's identity quaternion.
 */
export const AGGREGATE_OPTIONS = [
    "mass",
    "friction",
    "restitution",
    "shape",
    ...SHAPE_PARAMETERS.map(([pinned]) => pinned),
    "startAsleep",
] as const;

export const PHYSICS_AGGREGATE_OPTIONS_REFUSAL =
    "A physics aggregate option outside this prototype's reached " +
    `slice (${AGGREGATE_OPTIONS.join(", ")}).`;

/** The generated info record one pinned physics event stream hands over. */
export function physicsEventInfoType(
    event: "collision" | "trigger" | "character",
): string {
    return PHYSICS_EVENT_INFO[event].type;
}

/**
 * The value a physics event handler's own parameter binds to.
 *
 * Collision records include body identities, instance indices and contact
 * data; a character controller's its collider and impulse vectors. Trigger
 * records carry their type. Enum strings use the pinned names
 * (`PHYSICS_EVENT_INFO`).
 */
export function physicsEventInfoValue(
    event: "collision" | "trigger" | "character",
    cpp: string,
    binding: NativeCaptureBinding,
): Value {
    const retained = (value: Value): Value =>
        value.kind === "record"
            ? {
                  ...value,
                  recordProperties: Object.fromEntries(
                      Object.entries(value.recordProperties ?? {}).map(
                          ([name, field]) => [name, retained(field)],
                      ),
                  ),
              }
            : { ...value, nativeCaptures: [binding] };
    const fields: readonly PhysicsInfoField[] =
        PHYSICS_EVENT_INFO[event].fields;
    return retained({
        kind: "record",
        cpp: "",
        recordProperties: Object.fromEntries(
            fields.map(([name, kind, member]): [string, Value] => {
                const field = member(cpp);
                return [
                    name,
                    kind === "string"
                        ? {
                              kind: "data",
                              cpp: field,
                              dataType: { kind: "string" },
                          }
                        : kind === "vec3"
                          ? vec3Record(field)
                          : { kind, cpp: field },
                ];
            }),
        ),
    });
}

/**
 * The `PhysicsShapeType` member a shape is built as, by its pinned name:
 * one this port lowers (`SHAPE_TYPES`), a container only where
 * `allowContainer`.
 */
export function physicsShapeTypeMember(
    member: string | undefined,
    allowContainer: boolean,
    fail: (message: string) => never,
): string {
    if (!member)
        return fail(
            "A physics shape requires a construction-known pinned PhysicsShapeType value.",
        );
    if (
        !(SHAPE_TYPES as readonly string[]).includes(member) ||
        (member === "CONTAINER" && !allowContainer)
    )
        fail(
            `PhysicsShapeType.${member} is not reached by this ` +
                "prototype. The primitive shapes " +
                "`createPrimitivePhysicsShapeHandle` builds and the two " +
                `mesh-derived ones are lowered (${SHAPE_TYPES.join(", ")}); ` +
                "Containers require createPhysicsShape; heightfields need their pinned path.",
        );
    return member;
}

/**
 * A call's argument `index` as a value of the pinned body enum `enumName`.
 *
 * The public enum is a numeric-literal union. Values stay ordinary numbers
 * in native arrays and narrow only at the generated C++ enum boundary,
 * after checking the pin's actual parameter type (including non-null
 * assertions).
 */
export function expectPinnedBodyEnumArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
    enumName: "PhysicsMotionType" | "PhysicsPrestepType",
    fail: (node: ts.Node, message: string) => never,
): ts.Expression {
    const expression = argumentAt(call, index);
    const parameter = checker.getResolvedSignature(call)?.parameters[index];
    const actual = checker.getTypeAtLocation(expression);
    const expected =
        parameter && checker.getTypeOfSymbolAtLocation(parameter, call);
    if (
        !expected ||
        !unionMembers(actual).every((type) => type.isNumberLiteral()) ||
        !checker.isTypeAssignableTo(actual, expected)
    )
        fail(expression, `Expected a value of the pinned ${enumName} enum.`);
    return expression;
}

/** The `PhysicsAggregateOptions` a scene writes, each lane spelled; an omitted shape is none. */
export function physicsAggregateOptionsCpp(options: {
    readonly mass: string;
    readonly friction: string;
    readonly restitution: string;
    readonly shape?: string;
    readonly geometry: readonly string[];
    readonly startAsleep: string;
}): string {
    return (
        `bbl::upstream::PhysicsAggregateOptions{` +
        `${options.mass}, ` +
        `${options.friction}, ` +
        `${options.restitution}, ` +
        `${options.shape ? `${options.shape}.handle` : "bbl::pal::PhysicsShapeHandle{}"}, ` +
        `${options.geometry.join(", ")}, ${options.startAsleep}}`
    );
}

/** The options the pin's `createPhysicsShape` reads. */
export const PHYSICS_SHAPE_OPTIONS = [
    "type",
    "parameters",
    "mesh",
    "includeChildMeshes",
] as const;

/**
 * Which arm of the pin's `createPhysicsShape` an options bag reaches, by
 * its shape type member and the options it names: a container, a
 * primitive from `parameters` or a collider from a `mesh`
 * (`PHYSICS_SHAPE_REFUSAL.mesh` where it names none). A bag either arm
 * would leave partly unread refuses; `fail` refuses at the option it
 * names, else at the bag.
 */
export function physicsShapeArm(
    member: string,
    names: readonly string[],
    fail: (message: string, option?: string) => never,
): "container" | "primitive" | "mesh" {
    if (member === "CONTAINER") {
        const consumed = names.find((name) => name !== "type");
        if (consumed !== undefined)
            fail(
                "Physics container shapes do not consume mesh or primitive parameters.",
                consumed,
            );
        return "container";
    }
    // Only one direction refuses. The pin reads
    // `options.parameters ?? {}` and every primitive arm defaults its own
    // members, so `createPhysicsShape(world, { type: SPHERE })` is a unit
    // sphere at the origin upstream and lowers to the same empty bag
    // here; refusing it would be narrower than the pin for nothing.
    const parameters = names.includes("parameters");
    if ((MESH_SHAPE_TYPES as readonly string[]).includes(member) && parameters)
        fail(
            "createPhysicsShape builds either a primitive from " +
                "`parameters` or a collider from a `mesh`. " +
                `PhysicsShapeType.${member} takes its geometry from ` +
                "`mesh`, and the parameters beside it would be read by " +
                "neither side.",
        );
    if (parameters) {
        // The mesh half of the options bag reaches nothing on this arm --
        // the pin's primitive factory never looks at it -- so a call that
        // supplies one is asking for a shape it will not get.
        for (const unread of ["mesh", "includeChildMeshes"])
            if (names.includes(unread))
                fail(
                    `A primitive physics shape takes its geometry from ` +
                        "`parameters`; `" +
                        unread +
                        "` is read only by the mesh and convex-hull arms.",
                    unread,
                );
        return "primitive";
    }
    return "mesh";
}

/**
 * `createPhysicsShape`'s refusals of a bag: an option outside the reached
 * slice, no `type`, a mesh arm without a mesh or with one that is no
 * scene node.
 */
export const PHYSICS_SHAPE_REFUSAL = {
    option: "A physics shape option outside the reached slice.",
    type: "createPhysicsShape requires `type`.",
    mesh: "Physics mesh shapes require a mesh or transform hierarchy.",
    node: "Physics geometry requires a mesh or transform node.",
} as const;
