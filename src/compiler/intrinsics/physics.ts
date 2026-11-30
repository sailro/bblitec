import { EmissionMap, EmissionSet } from "../emission-transaction.js";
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
import { jsToUint32Call } from "../../lowering/pinned-operators.js";
import { argumentAt, unwrapExpression } from "../syntax.js";
import { characterVectorValue } from "./character-controller.js";
import { vec3Record } from "./mesh.js";
import { isDataTuple, tupleComponents } from "../data-types.js";
import {
    pinnedEnumMemberName,
    validateObjectProperties,
    staticJsonValue,
    type ObjectValidationContext,
} from "../option-helpers.js";
import { optionalPresentCpp, presenceCpp, type Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import {
    requiredObjectNumber,
    type RequiredObjectNumberContext,
} from "./engine-options.js";
import { unionMembers } from "../type-facts.js";
import type { CompilerSymbols } from "../symbols.js";
import { ENGINE_OPERATIONS, havokWorldCpp } from "../../engine-operations.js";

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
 * The `js::Nullable<double>` an optional numeric argument or option
 * compiles to.
 *
 * An expression the scene did not write stays ABSENT rather than being
 * substituted here: every one of these lanes has a pinned default -- a
 * parameter initializer or a `??` -- which the generated setter settles, and
 * compiling a stand-in would settle it a second time under a different name.
 */
function compileNullableNumber(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression | undefined,
): string {
    return nullableShapeParameter(
        context,
        expression && context.compileValue(expression),
        "number",
        expression,
    );
}

/** The same, for an optional vector option. */
function compileNullableVec3(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression | undefined,
): string {
    return nullableShapeParameter(
        context,
        expression && context.compileValue(expression),
        "vec3",
        expression,
    );
}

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
 * The `PhysicsShapeParameters` members the reached slice lowers, as (the
 * pin's name, the generated field, how the value compiles).
 *
 * `rotation` is absent: no corpus scene passes one, so the emitted BOX arm
 * keeps the pin's own `params.rotation ?? { x: 0, y: 0, z: 0, w: 1 }`
 * default and a scene that names one refuses here.
 */
export const SHAPE_PARAMETERS = [
    ["center", "center", "vec3"],
    ["radius", "radius", "number"],
    ["pointA", "point_a", "vec3"],
    ["pointB", "point_b", "vec3"],
    ["extents", "extents", "vec3"],
] as const;

/**
 * The C++ storage one of those members takes, derived rather than restated.
 *
 * The lowerer emits `PhysicsShapeParameters` from this same table and the
 * intrinsic fills it with DESIGNATED INITIALIZERS, which C++20 requires to
 * appear in declaration order -- so the order here is load-bearing for both
 * readers, and a second copy of the table could put the emitted text out of
 * order with the struct it fills.
 */
export const shapeParameterStorage = (
    shape: (typeof SHAPE_PARAMETERS)[number][2],
): string => (shape === "vec3" ? "Vec3d" : "double");

/**
 * The same storage, as an emitted call site here has to spell it.
 *
 * The lowerer declares both structs inside `bbl::upstream`, where the
 * record type needs no qualifier; the calls this file emits name it from
 * the global scope. `double` is the language's own either way.
 */
const qualifiedShapeParameterStorage = (
    shape: (typeof SHAPE_PARAMETERS)[number][2],
): string => {
    const storage = shapeParameterStorage(shape);
    return storage === "double" ? storage : `bbl::${storage}`;
};

/** An optional geometry value retains nullish absence at the pinned default. */
function nullableShapeParameter(
    context: PhysicsIntrinsicContext,
    value: Value | undefined,
    shape: (typeof SHAPE_PARAMETERS)[number][2],
    node: ts.Node | undefined,
): string {
    const lane = `bbl::js::Nullable<${qualifiedShapeParameterStorage(shape)}>`;
    if (!value || value.kind === "json-null")
        return nullablePhysicsLaneCpp(shape, undefined);
    if (value.kind === "data" && value.dataType?.kind === "optional") {
        if (shape === "number" && value.dataType.inner.kind === "number")
            return value.cpp;
        if (shape !== "vec3" || value.dataType.inner.kind !== "struct") {
            context.fail(
                node!,
                "Optional physics geometry values must retain their numeric or vector type.",
            );
        }
        const owner = context.bindings.pinValueToTemporary(
            value,
            "physics_optional_vector",
        );
        const vector = context.vec3FromRecord(
            {
                ...owner,
                cpp: `(*${owner.cpp})`,
                dataType: value.dataType.inner,
            },
            node!,
            "double",
        );
        return `(${optionalPresentCpp(owner.cpp)} ? ${lane}{${vector}} : ${lane}{})`;
    }
    if (
        shape === "vec3" &&
        value.kind === "data" &&
        value.dataType?.kind === "struct" &&
        context.dataTypes.isReferenceStruct(value.dataType.name)
    ) {
        const owner = context.bindings.pinValueToTemporary(
            value,
            "physics_optional_vector",
        );
        return `(${owner.cpp} ? ${lane}{${context.vec3FromRecord(owner, node!, "double")}} : ${lane}{})`;
    }
    if (shape === "number") context.expectKind(value, "number", node!);
    const cpp =
        shape === "vec3"
            ? context.vec3FromRecord(value, node!, "double")
            : context.castNumber(value, "double");
    return nullablePhysicsLaneCpp(shape, cpp);
}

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

export function compilePhysicsIntrinsic(
    context: PhysicsIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    return physicsIntrinsicHandlers.get(importedName)?.(context, call);
}

function pinRayNumber(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
): string {
    return context.bindings.pinValueToTemporary(
        {
            kind: "number",
            cpp: context.compileNumber(expression, "double"),
        },
        "ray_number",
    ).cpp;
}

/**
 * Argument evaluation creates a literal's scalar properties now, but retains
 * an existing object's identity. Havok reads that object's coordinates inside
 * physicsRaycast, after the options argument has finished mutating state.
 */
function compileRayPointArgument(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
): string {
    const point = context.unwrap(expression);
    if (
        ts.isObjectLiteralExpression(point) &&
        !(
            point.properties.length === 1 &&
            ts.isSpreadAssignment(point.properties[0]!)
        )
    ) {
        validateObjectProperties(
            context,
            point,
            ["x", "y", "z"],
            "Physics ray point literals require numeric x, y and z properties.",
        );
        const lanes = new EmissionMap<string, string>();
        for (const property of point.properties) {
            const value = ts.isPropertyAssignment(property)
                ? property.initializer
                : (property as ts.ShorthandPropertyAssignment).name;
            lanes.set(
                context.propertyName(property.name!)!,
                pinRayNumber(context, value),
            );
        }
        if (["x", "y", "z"].some((axis) => !lanes.has(axis))) {
            context.fail(
                point,
                "Physics ray point literals require x, y and z.",
            );
        }
        return `bbl::Vec3d{${["x", "y", "z"].map((axis) => lanes.get(axis)).join(", ")}}`;
    }
    if (ts.isArrayLiteralExpression(point) && point.elements.length === 3) {
        const lanes = point.elements.map((element) =>
            pinRayNumber(context, element),
        );
        return `bbl::Vec3d{${lanes.join(", ")}}`;
    }
    if (
        ts.isObjectLiteralExpression(point) &&
        ts.isSpreadAssignment(point.properties[0]!)
    ) {
        const temporary = context.allocateTemporaryCppName("ray_point");
        context.emit({
            kind: "declaration",
            type: "const bbl::Vec3d",
            name: temporary,
            initializer: context.compileVec3(point, "double"),
        });
        return temporary;
    }
    let value = context.bindings.materializeEscapingValue(
        context.compileValue(point),
        "ray_point",
        point,
    );
    if (isDataTuple(value, 3)) {
        // Tuple copies retain their shared element storage, just as reference
        // structs retain their owner below; later alias writes stay visible.
        const owner = context.bindings.bindDataTuple(value, 3, "ray_point");
        return `bbl::Vec3d{${tupleComponents(owner, 3, "double").join(", ")}}`;
    }
    if (value.kind === "tuple" && value.tupleElements?.length === 3) {
        value = {
            kind: "record",
            cpp: "",
            recordProperties: Object.fromEntries(
                ["x", "y", "z"].map((axis, index) => [
                    axis,
                    value.tupleElements![index]!,
                ]),
            ),
        };
    }
    if (value.kind === "data" && value.dataType?.kind === "struct") {
        if (!context.dataTypes.isReferenceStruct(value.dataType.name)) {
            context.fail(
                point,
                "Retained physics ray point objects require a native reference representation.",
            );
        }
        value = context.bindings.pinValueToTemporary(
            value,
            "ray_point_owner",
            point,
        );
    }
    return context.vec3FromRecord(value, point, "double");
}

/**
 * A standalone shape's own geometry bag.
 *
 * Every member is optional upstream and every primitive arm defaults its
 * own, so an omitted one stays absent here and the generated factory
 * settles it at the pin's `??` -- the same treatment the aggregate's
 * friction and restitution get.
 */
function compileShapeParameters(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
): string {
    let record = context.compileValue(expression);
    const allowed = new EmissionSet<string>(
        SHAPE_PARAMETERS.map(([pinned]) => pinned),
    );
    if (record.kind === "data" && record.dataType?.kind === "struct") {
        const type = record.dataType;
        const owner = context.bindings.pinValueToTemporary(
            record,
            "physics_shape_parameters",
        );
        const access = context.dataTypes.memberAccess(type.name);
        const fields: Record<string, Value> = {};
        for (const field of context.dataTypes.structFields(
            type.name,
            expression,
        )) {
            const cpp = `${owner.cpp}${access}${field.name}`;
            if (!allowed.has(field.sourceName)) {
                const optionalReference =
                    field.optionalProperty &&
                    field.type.kind === "struct" &&
                    context.dataTypes.isReferenceStruct(field.type.name);
                if (
                    field.sourceName !== "rotation" ||
                    !(field.type.kind === "optional" || optionalReference)
                ) {
                    context.fail(
                        expression,
                        `Unsupported physics shape parameter '${field.sourceName}'.`,
                    );
                }
                const present = optionalReference
                    ? `static_cast<bool>(${cpp})`
                    : optionalPresentCpp(cpp);
                context.emit({
                    kind: "expression",
                    code: `if (${present}) throw std::runtime_error("Physics shape rotation is not lowered.");`,
                });
                continue;
            }
            fields[field.sourceName] = {
                kind: field.type.kind === "number" ? "number" : "data",
                cpp,
                dataType: field.type,
            };
        }
        record = { kind: "record", cpp: "", recordProperties: fields };
    }
    context.expectKind(record, "record", expression);
    if (
        Object.keys(record.recordGetters ?? {}).length ||
        Object.keys(record.recordMethods ?? {}).length ||
        Object.keys(record.recordProperties ?? {}).some(
            (name) => !allowed.has(name),
        )
    ) {
        context.fail(
            expression,
            `Physics shape parameters require a closed record of ${[...allowed].join(", ")}.`,
        );
    }
    // Designated initializers retain the generated declaration order.
    const written = SHAPE_PARAMETERS.map(
        ([pinned, field, shape]) =>
            `.${field} = ${nullableShapeParameter(context, record.recordProperties?.[pinned], shape, expression)}`,
    );
    return `bbl::upstream::PhysicsShapeParameters{${written.join(", ")}}`;
}

/** The generated info record one pinned physics event stream hands over. */
export function physicsEventInfoType(
    event: "collision" | "trigger" | "character",
): string {
    if (event === "character") return "bbl::character::CharacterCollisionEvent";
    return event === "collision"
        ? "bbl::upstream::PhysicsCollisionInfo"
        : "bbl::upstream::PhysicsTriggerInfo";
}

/**
 * The value a physics event handler's own parameter binds to.
 *
 * Collision records include body identities, instance indices and contact
 * data. Trigger records carry their type. Enum strings use the pinned names.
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
    if (event === "character")
        return retained({
            kind: "record",
            cpp: "",
            recordProperties: {
                collider: {
                    kind: "physics-body",
                    cpp: `${cpp}.collider->value`,
                },
                colliderIndex: { kind: "number", cpp: `${cpp}.colliderIndex` },
                impulse: characterVectorValue(`${cpp}.impulse`),
                impulsePosition: characterVectorValue(`${cpp}.impulsePosition`),
            },
        });
    const type = (name: string): Value => ({
        kind: "data",
        cpp: `std::string(bbl::upstream::${name}(${cpp}.type))`,
        dataType: { kind: "string" },
    });
    if (event === "trigger") {
        return retained({
            kind: "record",
            cpp: "",
            recordProperties: { type: type("physics_trigger_type_name") },
        });
    }
    const vec3 = (member: string): Value => vec3Record(`${cpp}.${member}`);
    return retained({
        kind: "record",
        cpp: "",
        recordProperties: {
            type: type("physics_collision_type_name"),
            point: vec3("point"),
            normal: vec3("normal"),
            impulse: { kind: "number", cpp: `${cpp}.impulse` },
            collider: { kind: "physics-body", cpp: `${cpp}.collider` },
            colliderIndex: { kind: "number", cpp: `${cpp}.collider_index` },
            collidedAgainst: {
                kind: "physics-body",
                cpp: `${cpp}.collided_against`,
            },
            collidedAgainstIndex: {
                kind: "number",
                cpp: `${cpp}.collided_against_index`,
            },
            distance: { kind: "number", cpp: `${cpp}.distance` },
        },
    });
}

function compileImpulsePoint(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
): string {
    const unwrapped = unwrapExpression(expression);
    if (ts.isConditionalExpression(unwrapped)) {
        const absent = unwrapped.whenFalse;
        if (!context.symbols.isGlobalUndefined(absent)) {
            context.fail(
                absent,
                "An optional physics impulse point must use undefined for its absent arm.",
            );
        }
        const condition = context.compileValue(unwrapped.condition);
        const present = presenceCpp(condition);
        if (!present) {
            context.fail(
                unwrapped.condition,
                "An optional physics impulse point requires a nullable condition.",
            );
        }
        const value = context.compileVec3(unwrapped.whenTrue, "double");
        return (
            `(${present} ? std::optional<bbl::Vec3d>{${value}} : ` +
            "std::optional<bbl::Vec3d>{})"
        );
    }
    return (
        `std::optional<bbl::Vec3d>{` +
        `${context.compileVec3(expression, "double")}}`
    );
}

/**
 * `PhysicsShapeType.SPHERE` -- a `const enum` member access. The member is
 * read by name and mapped to the generated enumerator; the reached slice is
 * the four primitives `createPrimitivePhysicsShapeHandle` builds without a
 * mesh plus the two mesh-derived kinds. Container construction is admitted
 * only through createPhysicsShape; aggregate sizing has no container arm.
 */
function expectShapeType(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
    allowContainer = false,
): string {
    let member = pinnedShapeTypeName(context.symbols, expression, undefined);
    if (!member) {
        const value = context.compileValue(expression);
        if (value.staticNumber !== undefined && !value.parameterBinding)
            member = pinnedShapeTypeName(
                context.symbols,
                expression,
                value.staticNumber,
            );
    }
    return physicsShapeTypeMember(member, allowContainer, (message) =>
        context.fail(expression, message),
    );
}

/**
 * The `PhysicsShapeType` member an expression names: the member it reads
 * (`PhysicsShapeType.SPHERE`), else the one whose value it has where
 * generation knows it (`value`).
 */
export function pinnedShapeTypeName(
    symbols: Pick<CompilerSymbols, "importedName" | "pinnedEnumMemberForValue">,
    expression: ts.Expression,
    value: number | undefined,
): string | undefined {
    if (
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        symbols.importedName(expression.expression) === "PhysicsShapeType"
    )
        return expression.name.text;
    return value === undefined
        ? undefined
        : symbols.pinnedEnumMemberForValue(
              expression,
              "PhysicsShapeType",
              value,
          );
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

function compileBodyEnum(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
    index: number,
    enumName: "PhysicsMotionType" | "PhysicsPrestepType",
): string {
    const expression = argumentAt(call, index);
    const cppType = `bbl::upstream::${enumName}`;
    // The public enum is a numeric-literal union. Preserve values in ordinary
    // native arrays, and narrow only at the generated C++ enum boundary after
    // checking the pin's actual parameter type (including non-null assertions).
    const parameter =
        context.checker.getResolvedSignature(call)?.parameters[index];
    const actual = context.checker.getTypeAtLocation(expression);
    const expected =
        parameter && context.checker.getTypeOfSymbolAtLocation(parameter, call);
    const members = unionMembers(actual);
    if (
        !expected ||
        !members.every((type) => type.isNumberLiteral()) ||
        !context.checker.isTypeAssignableTo(actual, expected)
    ) {
        context.fail(
            expression,
            `Expected a value of the pinned ${enumName} enum.`,
        );
    }
    if (
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        context.symbols.importedName(expression.expression) === enumName
    ) {
        return `${cppType}::${expression.name.text}`;
    }
    return `static_cast<${cppType}>(${context.compileNumber(expression, "double")})`;
}

/**
 * The `PhysicsMassProperties` members the reached slice lowers.
 *
 * Every member is an override of the value Havok derives from the shape, so
 * an omitted one stays absent and the generated setter keeps the derived
 * term -- the same treatment the aggregate's friction and restitution get.
 *
 * Inertia values are per unit mass; the generated setter converts them to
 * the PAL's absolute tensor after resolving the optional mass.
 */
const MASS_PROPERTIES = ["centerOfMass", "mass", "inertia"] as const;

/**
 * `setPhysicsBodyMassProperties`'s overrides, as the generated setter
 * receives them.
 *
 * Omitted fields retain the shape-derived values in the generated setter.
 */
function compileMassProperties(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
): string {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        MASS_PROPERTIES,
        "A physics mass property outside this prototype's reached slice " +
            `(${MASS_PROPERTIES.join(", ")}). Inertia orientation requires its pinned frame projection.`,
    );
    const mass = compileNullableNumber(
        context,
        context.objectProperty(object, "mass"),
    );
    const center = compileNullableVec3(
        context,
        context.objectProperty(object, "centerOfMass"),
    );
    return `bbl::upstream::PhysicsMassPropertyOverrides{${center}, ${mass}, ${compileNullableVec3(context, context.objectProperty(object, "inertia"))}}`;
}

/**
 * The aggregate options a scene writes. `mass` is required by the pinned
 * interface and decides the motion type (`mass === 0` is STATIC); friction
 * and restitution default inside the generated factory, at the pin's own
 * `?? 0.2`, so an omitted option is absent here rather than substituted.
 */
function compileAggregateOptions(
    context: PhysicsIntrinsicContext,
    expression: ts.Expression,
): string {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        AGGREGATE_OPTIONS,
        PHYSICS_AGGREGATE_OPTIONS_REFUSAL,
    );
    // `mass` is not optional in the pinned interface and decides the
    // motion type, so it reads through the required helper the other
    // option families use.
    const mass = requiredObjectNumber(context, object, "mass", "double");
    const optional = (name: string): string =>
        compileNullableNumber(context, context.objectProperty(object, name));
    const shapeExpression = context.objectProperty(object, "shape");
    const shape = shapeExpression
        ? context.compileValue(shapeExpression)
        : undefined;
    if (shape) {
        context.expectKind(shape, "physics-shape", shapeExpression!);
    }
    // The geometry lanes, in the table's order, because the emitted struct
    // is laid out from that same table and these fill it positionally. Each
    // one is absent unless the scene wrote it: the generated factory then
    // takes the pin's own `??` and derives from the mesh's bounds instead.
    const geometry = SHAPE_PARAMETERS.map(([pinned, , shapeKind]) => {
        const expression = context.objectProperty(object, pinned);
        return nullableShapeParameter(
            context,
            expression && context.compileValue(expression),
            shapeKind,
            expression,
        );
    });
    // `createPhysicsAggregate` forwards `options.startAsleep` straight into
    // `createPhysicsBody`'s `startsAsleep = false` default, which is the
    // third argument of the pin's own `HP_World_AddBody`. An omitted option
    // is `undefined` there, and `undefined` takes the parameter default --
    // so the absent case is `false` rather than a nullable the generated
    // factory would have to settle a second time.
    const startAsleepExpression = context.objectProperty(object, "startAsleep");
    const startAsleep = startAsleepExpression
        ? context.compileBoolean(startAsleepExpression)
        : "false";
    return physicsAggregateOptionsCpp({
        mass,
        friction: optional("friction"),
        restitution: optional("restitution"),
        ...(shape ? { shape: shape.cpp } : {}),
        geometry,
        startAsleep,
    });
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

/** An optional physics lane (`SHAPE_PARAMETERS`' storage): absent, or the value spelled. */
export function nullablePhysicsLaneCpp(
    shape: (typeof SHAPE_PARAMETERS)[number][2],
    value: string | undefined,
): string {
    return `bbl::js::Nullable<${qualifiedShapeParameterStorage(shape)}>{${value ?? ""}}`;
}

function compileCreateHeightFieldShape(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const options = context.expectObjectLiteral(argumentAt(call, 1));
    validateObjectProperties(
        context,
        options,
        ["groundMesh"],
        "Heightfields currently require a groundMesh square grid.",
    );
    const expression = context.objectProperty(options, "groundMesh");
    if (!expression)
        context.fail(
            options,
            "Heightfields currently require a groundMesh square grid.",
        );
    const mesh = context.compileValue(expression);
    context.expectKind(mesh, "mesh", expression);
    context.expectSameEngine(world, mesh, call);
    context.reachFeature("physics:heightfield", call);
    return {
        kind: "physics-shape",
        cpp: `bbl::upstream::create_physics_heightfield_from_ground(${world.cpp}, ${mesh.cpp})`,
        ...(world.engineCpp ? { engineCpp: world.engineCpp } : {}),
    };
}

function compileCreatePhysicsConstraint(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 4, 6);
    const world = context.compileValue(argumentAt(call, 0));
    const parent = context.compileValue(argumentAt(call, 1));
    const child = context.compileValue(argumentAt(call, 2));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(parent, "physics-body", argumentAt(call, 1));
    context.expectKind(child, "physics-body", argumentAt(call, 2));
    context.expectSameEngine(world, parent, call);
    context.expectSameEngine(world, child, call);
    const compileType = (expression: ts.Expression): string => {
        const node = context.resolveStaticExpression(expression);
        if (ts.isConditionalExpression(node))
            return context.dataLowerer.selectArms(node, compileType);
        pinnedEnumMemberName(context, node, "PhysicsConstraintType");
        return context.compileNumber(node, "double");
    };
    const type = compileType(argumentAt(call, 3));
    const vectors = [
        ["pivotA", "pivot_a"],
        ["pivotB", "pivot_b"],
        ["axisA", "axis_a"],
        ["axisB", "axis_b"],
        ["perpAxisA", "perp_axis_a"],
        ["perpAxisB", "perp_axis_b"],
    ] as const;
    const fields: string[] = [];
    if (call.arguments[4]) {
        const options = context.expectObjectLiteral(call.arguments[4]);
        validateObjectProperties(
            context,
            options,
            [...vectors.map(([name]) => name), "maxDistance", "collision"],
            "Constraint options support anchor vectors, maximum distance and collision.",
        );
        for (const [name, field] of vectors) {
            const value = context.objectProperty(options, name);
            if (value)
                fields.push(
                    `.${field} = ${compileNullableVec3(context, value)}`,
                );
        }
        const maximum = context.objectProperty(options, "maxDistance");
        if (maximum)
            fields.push(
                `.max_distance = ${compileNullableNumber(context, maximum)}`,
            );
        const collision = context.objectProperty(options, "collision");
        if (collision)
            fields.push(`.collision = ${context.compileBoolean(collision)}`);
    }
    const limits: string[] = [];
    if (call.arguments[5]) {
        const array = context.unwrap(call.arguments[5]);
        if (!ts.isArrayLiteralExpression(array))
            context.fail(array, "Constraint limits require an inline array.");
        for (const element of array.elements) {
            const limit = context.expectObjectLiteral(element);
            validateObjectProperties(
                context,
                limit,
                ["axis", "minLimit", "maxLimit"],
                "Constraint limits require both bounds; stiffness and damping are not represented.",
            );
            const axis = context.objectProperty(limit, "axis"),
                minimum = context.objectProperty(limit, "minLimit"),
                maximum = context.objectProperty(limit, "maxLimit");
            if (!axis || !minimum || !maximum)
                context.fail(
                    limit,
                    "Constraint limits require an axis, minLimit and maxLimit.",
                );
            pinnedEnumMemberName(
                context,
                context.resolveStaticExpression(axis),
                "PhysicsConstraintAxis",
            );
            limits.push(
                `{${context.compileNumber(axis, "double")}, ${context.compileNumber(minimum, "double")}, ${context.compileNumber(maximum, "double")}}`,
            );
        }
    }
    context.reachFeature("physics:constraints", call);
    return {
        kind: "physics-constraint",
        ...(world.engineCpp ? { engineCpp: world.engineCpp } : {}),
        cpp: `bbl::upstream::create_physics_constraint(${world.cpp}, ${parent.cpp}, ${child.cpp}, ${type}, bbl::upstream::PhysicsConstraintOptions{${fields.join(", ")}}, {${limits.join(", ")}})`,
        dataType: { kind: "handle", handle: "physics-constraint" },
    };
}

function compileCreatePhysicsViewer(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    const world = context.compileValue(argumentAt(call, 1));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 1));
    context.expectSameEngine(scene, world, call);
    let color: readonly [number, number, number, number] = [1, 1, 1, 1];
    if (call.arguments[2]) {
        const options = context.expectObjectLiteral(call.arguments[2]);
        validateObjectProperties(
            context,
            options,
            ["color"],
            "Physics viewer options support color only.",
        );
        const expression = context.objectProperty(options, "color");
        if (expression) {
            const values = staticJsonValue(context, expression);
            if (
                !Array.isArray(values) ||
                values.length !== 4 ||
                !values.every(
                    (value) =>
                        typeof value === "number" && Number.isFinite(value),
                )
            ) {
                context.fail(
                    expression,
                    "Physics viewer color requires four construction-known finite numbers.",
                );
            }
            color = values as [number, number, number, number];
        }
    }
    context.reachFeature("physics:viewer", call);
    const variant = context.intrinsicOptions.reachPhysicsViewerMaterial(
        call,
        color,
    );
    return {
        kind: "physics-viewer",
        cpp: `bbl::upstream::create_physics_viewer(${scene.cpp}, ${world.cpp}, ${variant.id}u)`,
        ...(scene.engineCpp ? { engineCpp: scene.engineCpp } : {}),
        shaderVariant: variant.name,
    };
}

function compileShowPhysicsBody(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    if (!ts.isExpressionStatement(call.parent)) {
        context.fail(
            call,
            "Physics debug geometry materialization requires a discarded showPhysicsBody return; observing its debug mesh or nullable result is not yet supported.",
        );
    }
    const viewer = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(viewer, "physics-viewer", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    if (!viewer.shaderVariant)
        context.fail(
            argumentAt(call, 0),
            "Physics viewer material must retain its construction-known variant.",
        );
    const profile = context.sceneManifest.recordSceneMesh("from-data", {
        hasUv2: false,
        hasTangents: false,
        hasColors: false,
    });
    context.sceneManifest.recordRuntimeMeshProfile(profile);
    context.sceneManifest.recordSceneMeshMaterial(profile, {
        pbrMaterial: null,
        nodeMaterial: null,
        standardMaterial: false,
        sceneShaderVariant: viewer.shaderVariant,
    });
    for (const feature of [
        "physics:viewer",
        "mesh:from-data",
        "material:shader",
        "renderer:scene",
        "scene:remove",
    ] as const)
        context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: `bbl::upstream::show_physics_body(${viewer.cpp}, ${body.cpp}, ${profile}u)`,
    };
}

function compileHidePhysicsBody(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
    importedName: "hidePhysicsBody" | "disposePhysicsViewer",
): Value | undefined {
    if (
        importedName === "hidePhysicsBody" &&
        !ts.isExpressionStatement(call.parent)
    ) {
        context.fail(
            call,
            "Physics debug geometry materialization requires a discarded hidePhysicsBody result; observing debug membership is not yet supported.",
        );
    }
    context.expectArgumentCount(
        call,
        importedName === "hidePhysicsBody" ? 2 : 1,
        importedName === "hidePhysicsBody" ? 2 : 1,
    );
    const viewer = context.compileValue(argumentAt(call, 0));
    context.expectKind(viewer, "physics-viewer", argumentAt(call, 0));
    if (importedName === "disposePhysicsViewer")
        return {
            kind: "void",
            cpp: `bbl::upstream::dispose_physics_viewer(${viewer.cpp})`,
        };
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    return {
        kind: "boolean",
        cpp: `bbl::upstream::hide_physics_body(${viewer.cpp}, ${body.cpp})`,
    };
}

function compileCreateHavokWorld(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `(scene, hknp, gravity?)`. The module argument is required by
    // the pin's signature and carries nothing here, so it is
    // compiled (to reach its own diagnostics) and dropped.
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const engineModule = context.compileValue(argumentAt(call, 1));
    if (engineModule.kind !== "physics-engine-module") {
        context.fail(
            argumentAt(call, 1),
            "createHavokWorld's second argument must be the " +
                "physics engine module a scene loads " +
                "(`await HavokPhysics(...)`). A native build " +
                "reaches its solver through the PAL, so the " +
                "value is accepted and carries nothing.",
        );
    }
    // `gravity ?? { x: 0, y: -9.81, z: 0 }` is the pin's own
    // default and is resolved by the generated factory, not here.
    const gravity = call.arguments[2]
        ? context.compileVec3(call.arguments[2], "double")
        : undefined;
    for (const feature of ENGINE_OPERATIONS.createHavokWorld.features)
        context.reachFeature(feature, call);
    return {
        kind: "physics-world",
        cpp: havokWorldCpp(scene.cpp, gravity),
        ...(scene.engineCpp ? { engineCpp: scene.engineCpp } : {}),
    };
}

function compileEnableHavokFloatingOrigin(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `(world, floatingOriginWorldRadius = 100000)`. Upstream loads the
    // floating-origin runtime with a dynamic `import()` from inside this
    // function, so the CALL is the opt-in and nothing else has to be
    // sniffed to know a world simulates in regions. The default radius
    // is the pin's own parameter initializer, read by the lowerer from
    // that declaration rather than restated here.
    context.expectArgumentCount(call, 1, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const radius = call.arguments[1]
        ? context.compileNumber(call.arguments[1], "double")
        : "bbl::upstream::pinned_floating_origin_radius";
    context.reachFeature("physics:floating-origin", call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::enable_havok_floating_origin(` +
            `${world.cpp}, ${radius})`,
    };
}

function compileSetPhysicsGravity(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    return {
        kind: "void",
        cpp: `bbl::upstream::set_physics_gravity(${world.cpp}, ${context.compileVec3(argumentAt(call, 1), "double")}, ${compileNullableVec3(context, call.arguments[2])})`,
    };
}

function compileSetPhysicsTimestepMs(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_timestep_ms(` +
            `${world.cpp}, ${context.compileNumber(argumentAt(call, 1), "double")})`,
    };
}

function compileCreatePhysicsShape(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const options = context.expectObjectLiteral(argumentAt(call, 1));
    validateObjectProperties(
        context,
        options,
        ["type", "parameters", "mesh", "includeChildMeshes"],
        "A physics shape option outside the reached slice.",
    );
    const typeExpression = context.objectProperty(options, "type");
    if (!typeExpression) {
        context.fail(
            argumentAt(call, 1),
            "createPhysicsShape requires `type`.",
        );
    }
    const shapeType = expectShapeType(context, typeExpression, true);
    if (shapeType === "CONTAINER") {
        validateObjectProperties(
            context,
            options,
            ["type"],
            "Physics container shapes do not consume mesh or primitive parameters.",
        );
        context.reachFeature("physics:container", call);
        return {
            kind: "physics-shape",
            cpp: `bbl::upstream::create_physics_container_shape(${world.cpp})`,
            ...(world.engineCpp ? { engineCpp: world.engineCpp } : {}),
        };
    }
    const parametersExpression = context.objectProperty(options, "parameters");
    // Only one direction refuses. The pin reads
    // `options.parameters ?? {}` and every primitive arm defaults its own
    // members, so `createPhysicsShape(world, { type: SPHERE })` is a unit
    // sphere at the origin upstream and lowers to the same empty bag
    // here; refusing it would be narrower than the pin for nothing.
    const fromMesh = (MESH_SHAPE_TYPES as readonly string[]).includes(
        shapeType,
    );
    if (fromMesh && parametersExpression !== undefined) {
        context.fail(
            argumentAt(call, 1),
            "createPhysicsShape builds either a primitive from " +
                "`parameters` or a collider from a `mesh`. " +
                `PhysicsShapeType.${shapeType} takes its geometry from ` +
                "`mesh`, and the parameters beside it would be read by " +
                "neither side.",
        );
    }
    if (parametersExpression) {
        // The mesh half of the options bag reaches nothing on this arm --
        // the pin's primitive factory never looks at it -- so a call that
        // supplies one is asking for a shape it will not get.
        for (const unread of ["mesh", "includeChildMeshes"] as const) {
            const supplied = context.objectProperty(options, unread);
            if (supplied) {
                context.fail(
                    supplied,
                    `A primitive physics shape takes its geometry from ` +
                        "`parameters`; `" +
                        unread +
                        "` is read only by the mesh and convex-hull arms.",
                );
            }
        }
        // `createPrimitivePhysicsShapeHandle(hknp, options.type,
        // options.parameters ?? {})`: each member the arm reads defaults
        // inside the generated factory at the pin's own `??`, so an
        // omitted one is absent here rather than substituted.
        context.reachFeature("physics:aggregate", call);
        return {
            kind: "physics-shape",
            cpp:
                `bbl::upstream::create_physics_primitive_shape(` +
                `${world.cpp}, ` +
                `bbl::upstream::PhysicsShapeType::${shapeType}, ` +
                `${compileShapeParameters(context, parametersExpression)})`,
            ...(world.engineCpp ? { engineCpp: world.engineCpp } : {}),
        };
    }
    const meshExpression = context.objectProperty(options, "mesh");
    if (!meshExpression) {
        context.fail(
            argumentAt(call, 1),
            "Physics mesh shapes require a mesh or transform hierarchy.",
        );
    }
    const mesh = context.compileValue(meshExpression);
    if (mesh.kind !== "mesh" && mesh.kind !== "transform-node") {
        context.fail(
            meshExpression,
            "Physics geometry requires a mesh or transform node.",
        );
    }
    context.expectSameEngine(world, mesh, call);
    const includeChildren = context.objectProperty(
        options,
        "includeChildMeshes",
    );
    context.reachFeature("physics:aggregate", call);
    return {
        kind: "physics-shape",
        cpp:
            `bbl::upstream::create_physics_mesh_shape(` +
            `${world.cpp}, ` +
            `bbl::upstream::PhysicsShapeType::${shapeType}, bbl::upstream::physics_node(${mesh.cpp}), ` +
            `${includeChildren ? context.compileBoolean(includeChildren) : "false"})`,
        ...(mesh.engineCpp ? { engineCpp: mesh.engineCpp } : {}),
    };
}

function compileAddPhysicsShapeChild(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 3, 6);
    const [world, container, child] = call.arguments
        .slice(0, 3)
        .map((argument) =>
            context.bindings.pinValueToTemporary(
                context.compileValue(argument),
                "shape_child_arg",
                argument,
            ),
        );
    context.expectKind(world!, "physics-world", argumentAt(call, 0));
    context.expectKind(container!, "physics-shape", argumentAt(call, 1));
    context.expectKind(child!, "physics-shape", argumentAt(call, 2));
    context.expectSameEngine(world!, container!, call);
    context.expectSameEngine(world!, child!, call);
    const translation = compileNullableVec3(context, call.arguments[3]);
    let rotation = "bbl::js::Nullable<bbl::Vec4d>{}";
    const rotationNode = call.arguments[4];
    if (rotationNode) {
        const value = context.compileValue(rotationNode);
        if (value.kind !== "json-null") {
            const owner = context.bindings.pinValueToTemporary(
                value,
                "shape_child_rotation",
                rotationNode,
            );
            const optional =
                owner.dataType?.kind === "optional"
                    ? owner.dataType
                    : undefined;
            const unwrapped = optional
                ? { ...owner, cpp: `(*${owner.cpp})`, dataType: optional.inner }
                : owner;
            const lanes = ["x", "y", "z", "w"].map((name) => {
                const lane = context.propertyAccess.readResolvedProperty(
                    unwrapped,
                    ts.factory.createPropertyAccessExpression(
                        rotationNode,
                        name,
                    ),
                );
                if (!lane || lane.kind !== "number")
                    return context.fail(
                        rotationNode,
                        "Physics child rotations require numeric quaternion lanes.",
                    );
                return lane.cpp;
            });
            const present = `bbl::js::Nullable<bbl::Vec4d>{bbl::Vec4d{${lanes.join(", ")}}}`;
            rotation = optional
                ? `(${optionalPresentCpp(owner.cpp)} ? ${present} : bbl::js::Nullable<bbl::Vec4d>{})`
                : present;
        }
    }
    const scale = compileNullableVec3(context, call.arguments[5]);
    context.reachFeature("physics:container", call);
    return {
        kind: "void",
        cpp: `bbl::upstream::add_physics_shape_child(${world!.cpp}, ${container!.cpp}, ${child!.cpp}, ${translation}, ${rotation}, ${scale})`,
    };
}

function compileAddPhysicsShapeChildFromParent(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 5, 5);
    const values = call.arguments.map((argument) =>
        context.bindings.pinValueToTemporary(
            context.compileValue(argument),
            "shape_child_arg",
            argument,
        ),
    );
    const [world, container, parent, child, node] = values;
    context.expectKind(world!, "physics-world", argumentAt(call, 0));
    context.expectKind(container!, "physics-shape", argumentAt(call, 1));
    context.expectKind(child!, "physics-shape", argumentAt(call, 3));
    for (const index of [2, 4]) {
        if (
            values[index]!.kind !== "mesh" &&
            values[index]!.kind !== "transform-node"
        ) {
            context.fail(
                argumentAt(call, index),
                "Physics child placement requires a mesh or transform node.",
            );
        }
    }
    for (const value of values.slice(1))
        context.expectSameEngine(world!, value, call);
    context.reachFeature("physics:container", call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::add_physics_shape_child_from_parent(${world!.cpp}, ${container!.cpp}, ` +
            `bbl::upstream::physics_node(${parent!.cpp}), ${child!.cpp}, bbl::upstream::physics_node(${node!.cpp}))`,
    };
}

function compileSetPhysicsShapeIsTrigger(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `havok-trigger.ts`: the flag is what makes bodies pass through the
    // shape while their overlaps are reported, so it is the visible half
    // of the pair even when the event handler erases.
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const shape = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(shape, "physics-shape", argumentAt(call, 1));
    context.expectSameEngine(world, shape, call);
    context.reachFeature("physics:trigger", call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_shape_is_trigger(` +
            `${world.cpp}, ${shape.cpp}, ` +
            `${context.compileBoolean(argumentAt(call, 2))})`,
    };
}

function compileCreatePhysicsBody(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `(world, node, motionType, startsAsleep = false)`. The pin's node
    // is a `SceneNode`, so a mesh and a bare transform node both reach
    // it; the generated record carries which arena the handle addresses.
    context.expectArgumentCount(call, 3, 4);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const node = context.compileValue(argumentAt(call, 1));
    if (node.kind !== "mesh" && node.kind !== "transform-node") {
        context.fail(
            argumentAt(call, 1),
            "createPhysicsBody binds a body to a scene node: a mesh or a " +
                `transform node, received ${node.kind}.`,
        );
    }
    context.expectSameEngine(world, node, call);
    const motion = compileBodyEnum(context, call, 2, "PhysicsMotionType");
    const startsAsleep = call.arguments[3]
        ? context.compileBoolean(call.arguments[3])
        : "false";
    context.reachFeature("physics:aggregate", call);
    return {
        kind: "physics-body",
        cpp:
            `bbl::upstream::create_physics_body(` +
            `${world.cpp}, bbl::upstream::physics_node(${node.cpp}), ` +
            `${motion}, ${startsAsleep})`,
        ...(node.engineCpp ? { engineCpp: node.engineCpp } : {}),
    };
}

function compileSetPhysicsBodyShape(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    const shape = context.compileValue(argumentAt(call, 2));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectKind(shape, "physics-shape", argumentAt(call, 2));
    context.expectSameEngine(world, body, call);
    context.expectSameEngine(world, shape, call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_shape(` +
            `${world.cpp}, ${body.cpp}, ${shape.cpp})`,
    };
}

function compileOnPhysicsTrigger(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The pin returns a disposer that splices the drain back out.
    // Nothing reached calls it, so the registration is the value.
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.reachFeature("physics:trigger", call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::on_physics_trigger(` +
            `${world.cpp}, ` +
            `${context.callbacks.compilePhysicsTriggerCallback(argumentAt(call, 1))})`,
    };
}

function compileOnPhysicsAfterStep(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    return {
        kind: "void",
        cpp: ENGINE_OPERATIONS.onPhysicsAfterStep.spell(world.cpp, [
            world.cpp,
            context.callbacks.compileFrameCallback(argumentAt(call, 1)),
        ]),
    };
}

function compileCreatePhysicsAggregate(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 4, 4);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const mesh = context.compileValue(argumentAt(call, 1));
    context.expectKind(mesh, "mesh", argumentAt(call, 1));
    context.expectSameEngine(world, mesh, call);
    const shapeType = expectShapeType(context, argumentAt(call, 2));
    const options = compileAggregateOptions(context, argumentAt(call, 3));
    for (const feature of ENGINE_OPERATIONS.createPhysicsAggregate.features)
        context.reachFeature(feature, call);
    return {
        kind: "physics-aggregate",
        cpp: ENGINE_OPERATIONS.createPhysicsAggregate.spell(world.cpp, [
            world.cpp,
            mesh.cpp,
            shapeType,
            options,
        ]),
        ...(mesh.engineCpp ? { engineCpp: mesh.engineCpp } : {}),
    };
}

function compileSetPhysicsBodyMotionType(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    const motion = compileBodyEnum(context, call, 2, "PhysicsMotionType");
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_motion_type(` +
            `${world.cpp}, ${body.cpp}, ` +
            `${motion})`,
    };
}

function compileSetPhysicsBodyMass(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_mass(` +
            `${world.cpp}, ${body.cpp}, ` +
            `${context.compileNumber(argumentAt(call, 2), "double")})`,
    };
}

function compileSetPhysicsShapeMaterial(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `(world, shape, friction, restitution, staticFriction = friction)`.
    // The fifth argument's default is the pin's own parameter
    // initializer and is settled inside the generated setter, so an
    // omitted one stays absent here rather than compiling the friction
    // expression a second time under a different name.
    context.expectArgumentCount(call, 4, 5);
    const world = context.compileValue(argumentAt(call, 0));
    const shape = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(shape, "physics-shape", argumentAt(call, 1));
    context.expectSameEngine(world, shape, call);
    const staticFriction = compileNullableNumber(context, call.arguments[4]);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_shape_material(` +
            `${world.cpp}, ${shape.cpp}, ` +
            `${context.compileNumber(argumentAt(call, 2), "double")}, ` +
            `${context.compileNumber(argumentAt(call, 3), "double")}, ` +
            `${staticFriction})`,
    };
}

function compileSetPhysicsBodyMassProperties(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_mass_properties(` +
            `${world.cpp}, ${body.cpp}, ` +
            `${compileMassProperties(context, argumentAt(call, 2))})`,
    };
}

function compileSetPhysicsShapeFilterMembershipMask(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const shape = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(shape, "physics-shape", argumentAt(call, 1));
    context.expectSameEngine(world, shape, call);
    context.reachJsData();
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_shape_filter_membership_mask(` +
            `${world.cpp}, ${shape.cpp}, ` +
            `${jsToUint32Call(context.compileNumber(argumentAt(call, 2), "double"))})`,
    };
}

function compileSetPhysicsBodyPreStep(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `(body, enabled)`: no world travels with the pin's call either,
    // because a pinned body carries its own `_world`.
    context.expectArgumentCount(call, 2, 2);
    const body = context.compileValue(argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 0));
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_pre_step(` +
            `${body.cpp}, ${context.compileBoolean(argumentAt(call, 1))})`,
    };
}

function compileSetPhysicsBodyPrestepType(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // `(body, type)`, and no world travels with it for the same reason
    // `setPhysicsBodyPreStep` above takes none. The pin's own body also
    // turns pre-step syncing ON for any type but DISABLED, which is why
    // this is not a plain field write and why the generated setter
    // restates that arm rather than the caller doing it here.
    context.expectArgumentCount(call, 2, 2);
    const body = context.compileValue(argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 0));
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_prestep_type(` +
            `${body.cpp}, ${compileBodyEnum(context, call, 1, "PhysicsPrestepType")})`,
    };
}

function compileSetPhysicsShapeFilterCollideMask(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const shape = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(shape, "physics-shape", argumentAt(call, 1));
    context.expectSameEngine(world, shape, call);
    context.reachJsData();
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_shape_filter_collide_mask(` +
            `${world.cpp}, ${shape.cpp}, ` +
            `${jsToUint32Call(context.compileNumber(argumentAt(call, 2), "double"))})`,
    };
}

function compileGetPhysicsBodyVelocity(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
    angular = false,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    const velocity = context.allocateTemporaryCppName("physics_velocity");
    context.emit({
        kind: "declaration",
        type: "const bbl::Vec3d",
        name: velocity,
        initializer: `bbl::upstream::get_physics_body_${angular ? "angular" : "linear"}_velocity(${world.cpp}, ${body.cpp})`,
    });
    return vec3Record(velocity);
}

function compileApplyPhysicsBodyForce(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 4, 4);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::apply_physics_body_force(` +
            `${world.cpp}, ${body.cpp}, ` +
            `${context.compileVec3(argumentAt(call, 2), "double")}, ` +
            `${context.compileVec3(argumentAt(call, 3), "double")})`,
    };
}

function compileSetPhysicsBodyCollisionEventsEnabled(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    return {
        kind: "void",
        cpp:
            `bbl::upstream::set_physics_body_collision_events_enabled(` +
            `${world.cpp}, ${body.cpp}, ${context.compileBoolean(argumentAt(call, 2))})`,
    };
}

function compileOnPhysicsCollision(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    return {
        kind: "void",
        cpp:
            `bbl::upstream::on_physics_collision(` +
            `${world.cpp}, ${context.callbacks.compilePhysicsCollisionCallback(argumentAt(call, 1))})`,
    };
}

function compileShapeProximity(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
    importedName: "shapeProximity" | "shapeCast",
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const worldCpp = context.bindings.pinValueToTemporary(
        world,
        "query_world",
    ).cpp;
    const argument = context.unwrap(argumentAt(call, 1));
    if (!ts.isObjectLiteralExpression(argument)) {
        context.fail(
            argument,
            "Physics shape queries require an inline query record.",
        );
    }
    const proximity = importedName === "shapeProximity";
    const required = proximity
        ? ["shape", "position", "rotation", "maxDistance"]
        : ["shape", "rotation", "startPosition", "endPosition"];
    validateObjectProperties(
        context,
        argument,
        [
            ...required,
            "shouldHitTriggers",
            ...(proximity ? [] : ["ignoreBody"]),
        ],
        "Unsupported physics shape query option.",
    );
    const fields = new EmissionMap<string, string>();
    for (const property of context.objectProperties(argument)) {
        if (
            !ts.isPropertyAssignment(property) &&
            !ts.isShorthandPropertyAssignment(property)
        ) {
            context.fail(property, "Unsupported physics shape query option.");
        }
        const expression = ts.isPropertyAssignment(property)
            ? property.initializer
            : property.name;
        const name = context.propertyName(property.name)!;
        if (name === "shape" || name === "ignoreBody") {
            const value = context.compileValue(expression);
            context.expectKind(
                value,
                name === "shape" ? "physics-shape" : "physics-body",
                expression,
            );
            context.expectSameEngine(world, value, expression);
            fields.set(
                name,
                context.bindings.pinValueToTemporary(value, `query_${name}`)
                    .cpp,
            );
        } else if (name === "rotation") {
            const rotation = context.unwrap(expression);
            if (!ts.isObjectLiteralExpression(rotation)) {
                context.fail(
                    rotation,
                    "Physics query rotations require an inline quaternion record.",
                );
            }
            validateObjectProperties(
                context,
                rotation,
                ["x", "y", "z", "w"],
                "Physics query rotations require x, y, z and w.",
            );
            const lanes = new EmissionMap<string, string>();
            for (const lane of rotation.properties) {
                const value = ts.isPropertyAssignment(lane)
                    ? lane.initializer
                    : (lane as ts.ShorthandPropertyAssignment).name;
                lanes.set(
                    context.propertyName(lane.name!)!,
                    pinRayNumber(context, value),
                );
            }
            if (["x", "y", "z", "w"].some((axis) => !lanes.has(axis))) {
                context.fail(
                    rotation,
                    "Physics query rotations require x, y, z and w.",
                );
            }
            fields.set(
                name,
                `std::array<double, 4>{${["x", "y", "z", "w"].map((axis) => lanes.get(axis)).join(", ")}}`,
            );
        } else if (name === "shouldHitTriggers") {
            fields.set(
                name,
                context.bindings.pinValueToTemporary(
                    {
                        kind: "boolean",
                        cpp: context.compileBoolean(expression),
                    },
                    "query_triggers",
                ).cpp,
            );
        } else if (name === "maxDistance") {
            fields.set(name, pinRayNumber(context, expression));
        } else {
            fields.set(name, compileRayPointArgument(context, expression));
        }
    }
    for (const name of required) {
        if (!fields.has(name))
            context.fail(argument, `${importedName} requires '${name}'.`);
    }
    const result = context.allocateTemporaryCppName("physics_shape_query");
    const args = proximity
        ? [
              fields.get("position"),
              fields.get("rotation"),
              fields.get("maxDistance"),
          ]
        : [
              fields.get("rotation"),
              fields.get("startPosition"),
              fields.get("endPosition"),
          ];
    args.push(fields.get("shouldHitTriggers") ?? "false");
    if (!proximity)
        args.push(
            fields.has("ignoreBody")
                ? `${fields.get("ignoreBody")}.handle`
                : "bbl::pal::PhysicsBodyHandle{}",
        );
    context.reachFeature("physics:queries", call);
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: result,
        initializer: `bbl::upstream::shape_${proximity ? "proximity" : "cast"}(${worldCpp}, ${fields.get("shape")}, ${args.join(", ")})`,
    });
    return {
        kind: "record",
        cpp: "",
        recordProperties: {
            hasHit: { kind: "boolean", cpp: `${result}.has_hit` },
            [proximity ? "distance" : "fraction"]: {
                kind: "number",
                cpp: `${result}.distance_or_fraction`,
            },
            inputHitPoint: vec3Record(`${result}.input_point`),
            hitPoint: vec3Record(`${result}.point`),
            inputHitNormal: vec3Record(`${result}.input_normal`),
            hitNormal: vec3Record(`${result}.normal`),
        },
    };
}

function compilePhysicsRaycast(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 4);
    const world = context.compileValue(argumentAt(call, 0));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    const worldCpp = context.allocateTemporaryCppName("ray_world");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: worldCpp,
        initializer: world.cpp,
    });
    const from = compileRayPointArgument(context, argumentAt(call, 1));
    const to = compileRayPointArgument(context, argumentAt(call, 2));
    let membership = "0xffffffffu";
    let collideWith = "0xffffffffu";
    let shouldHitTriggers = "false";
    if (call.arguments[3]) {
        const argument = context.unwrap(call.arguments[3]);
        const options = context.expectObjectLiteral(argument);
        validateObjectProperties(
            context,
            options,
            ["membership", "collideWith", "shouldHitTriggers"],
            "A physics raycast option outside the reached filter slice.",
        );
        // Resolution supplies the accepted shape, but an alias already ran
        // its initializer. Read the captured object instead of running it again.
        let captured = ts.isObjectLiteralExpression(argument)
            ? undefined
            : context.compileValue(argument);
        if (captured?.kind === "data") {
            // Native storage owns a snapshot even when initializer metadata
            // still refers to another object's mutable property.
            const { recordProperties: _initializerFields, ...stored } =
                captured;
            captured = stored;
        }
        // Compile and pin each initializer before the next one can emit a
        // mutation. Object property order is observable independently of the
        // positional order of the generated native query's filter arguments.
        for (const property of context.objectProperties(options)) {
            if (
                !ts.isPropertyAssignment(property) &&
                !ts.isShorthandPropertyAssignment(property)
            ) {
                context.fail(
                    property,
                    "A physics raycast option outside the reached filter slice.",
                );
            }
            const expression = ts.isPropertyAssignment(property)
                ? property.initializer
                : property.name;
            const name = context.propertyName(property.name);
            const kind = name === "shouldHitTriggers" ? "boolean" : "number";
            let cpp: string;
            if (captured) {
                const access = ts.factory.createPropertyAccessExpression(
                    argument,
                    name!,
                );
                const field = context.propertyAccess.readResolvedProperty(
                    captured,
                    access,
                );
                if (!field)
                    context.fail(
                        argument,
                        `Physics raycast option '${name}' is not a captured value.`,
                    );
                context.expectKind(field, kind, argument);
                if (
                    captured.kind !== "data" &&
                    (kind === "boolean"
                        ? field.staticBoolean
                        : field.staticNumber) === undefined
                ) {
                    context.fail(
                        argument,
                        "Physics raycast option aliases require stored scalar fields or generation-known values.",
                    );
                }
                cpp = field.cpp;
            } else {
                cpp =
                    kind === "boolean"
                        ? context.compileBoolean(expression)
                        : context.compileNumber(expression, "double");
            }
            const snapshot = context.bindings.pinValueToTemporary(
                { kind, cpp },
                `ray_${name}`,
            ).cpp;
            if (name === "shouldHitTriggers") shouldHitTriggers = snapshot;
            else {
                context.reachJsData();
                if (name === "membership")
                    membership = jsToUint32Call(snapshot);
                else collideWith = jsToUint32Call(snapshot);
            }
        }
    }
    const result = context.allocateTemporaryCppName("physics_raycast");
    context.emit({
        kind: "declaration",
        type: "const bbl::upstream::PhysicsRaycastResult",
        name: result,
        initializer: `bbl::upstream::physics_raycast(${worldCpp}, ${from}, ${to}, ${membership}, ${collideWith}, ${shouldHitTriggers})`,
    });
    return {
        kind: "record",
        cpp: "",
        recordProperties: {
            hasHit: { kind: "boolean", cpp: `${result}.has_hit` },
            hitPoint: vec3Record(`${result}.hit_point`),
            hitNormal: vec3Record(`${result}.hit_normal`),
            hitDistance: { kind: "number", cpp: `${result}.hit_distance` },
            triangleIndex: { kind: "number", cpp: `${result}.triangle_index` },
            bodyIndex: { kind: "number", cpp: `${result}.body_index` },
            body: {
                kind: "data",
                cpp: `${result}.body`,
                dataType: {
                    kind: "optional",
                    inner: { kind: "handle", handle: "physics-body" },
                },
                ...(world.engineCpp === undefined
                    ? {}
                    : { engineCpp: world.engineCpp }),
            },
        },
    };
}

function compileApplyPhysicsImpulse(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 4);
    const world = context.compileValue(argumentAt(call, 0));
    const body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", argumentAt(call, 0));
    context.expectKind(body, "physics-body", argumentAt(call, 1));
    context.expectSameEngine(world, body, call);
    const impulse = context.compileVec3(argumentAt(call, 2), "double");
    const point = call.arguments[3]
        ? compileImpulsePoint(context, call.arguments[3])
        : "std::optional<bbl::Vec3d>{}";
    return {
        kind: "void",
        cpp:
            `bbl::upstream::apply_physics_impulse(` +
            `${world.cpp}, ${body.cpp}, ${impulse}, ${point})`,
    };
}

function compilePhysicsBodyVelocity(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
    angular: boolean,
): Value {
    context.expectArgumentCount(call, 3, 3);
    const world = context.compileValue(argumentAt(call, 0)),
        body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", call);
    context.expectKind(body, "physics-body", call);
    context.expectSameEngine(world, body, call);
    return {
        kind: "void",
        cpp: `bbl::upstream::set_physics_body_velocity(${world.cpp}, ${body.cpp}, ${context.compileVec3(argumentAt(call, 2), "double")}, ${angular})`,
    };
}
function compilePhysicsBodyTransform(
    context: PhysicsIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 4, 4);
    const world = context.compileValue(argumentAt(call, 0)),
        body = context.compileValue(argumentAt(call, 1));
    context.expectKind(world, "physics-world", call);
    context.expectKind(body, "physics-body", call);
    context.expectSameEngine(world, body, call);
    const rotationNode = argumentAt(call, 3);
    const rotation = context.bindings.pinValueToTemporary(
        context.compileValue(rotationNode),
        "physics_rotation",
    );
    const lanes = ["x", "y", "z", "w"].map((name) => {
        const value = context.propertyAccess.readResolvedProperty(
            rotation,
            ts.factory.createPropertyAccessExpression(rotationNode, name),
        );
        if (!value || value.kind !== "number")
            return context.fail(
                rotationNode,
                "Physics rotation requires four numeric quaternion lanes.",
            );
        return value.cpp;
    });
    return {
        kind: "void",
        cpp: `bbl::upstream::set_physics_body_transform(${world.cpp}, ${body.cpp}, ${context.compileVec3(argumentAt(call, 2), "double")}, bbl::Vec4d{${lanes.join(", ")}})`,
    };
}

const physicsIntrinsicHandlers = new EmissionMap<
    string,
    (
        context: PhysicsIntrinsicContext,
        call: ts.CallExpression,
    ) => Value | undefined
>([
    [
        "enableHavokThinInstancePhysics",
        (context, call) => {
            context.expectArgumentCount(call, 1, 1);
            const world = context.compileValue(argumentAt(call, 0));
            context.expectKind(world, "physics-world", argumentAt(call, 0));
            context.reachFeature("physics:thin-instances", call);
            return {
                kind: "void",
                cpp: `bbl::upstream::enable_havok_thin_instance_physics(${world.cpp})`,
            };
        },
    ],
    [
        "enableHavokThinInstanceAdvancedPhysics",
        (context, call) => {
            context.expectArgumentCount(call, 1, 1);
            const world = context.compileValue(argumentAt(call, 0));
            context.expectKind(world, "physics-world", call);
            context.reachFeature("physics:thin-instances", call);
            return {
                kind: "void",
                cpp: `bbl::upstream::enable_havok_thin_instance_advanced_physics(${world.cpp})`,
            };
        },
    ],
    [
        "getPhysicsBodyInstanceCount",
        (context, call) => {
            context.expectArgumentCount(call, 1, 1);
            const body = context.compileValue(argumentAt(call, 0));
            context.expectKind(body, "physics-body", argumentAt(call, 0));
            return {
                kind: "number",
                cpp: `bbl::upstream::get_physics_body_instance_count(${body.cpp})`,
            };
        },
    ],
    ["createHeightFieldShape", compileCreateHeightFieldShape],
    ["createPhysicsConstraint", compileCreatePhysicsConstraint],
    [
        "releasePhysicsConstraint",
        (context, call) => {
            context.expectArgumentCount(call, 2, 2);
            const world = context.compileValue(argumentAt(call, 0));
            const constraint = context.compileValue(argumentAt(call, 1));
            context.expectKind(world, "physics-world", call);
            context.expectKind(constraint, "physics-constraint", call);
            context.reachFeature("physics:constraints", call);
            return {
                kind: "void",
                cpp: `bbl::upstream::release_physics_constraint(${world.cpp}, ${constraint.cpp})`,
            };
        },
    ],
    ["createPhysicsViewer", compileCreatePhysicsViewer],
    ["showPhysicsBody", compileShowPhysicsBody],
    [
        "hidePhysicsBody",
        (context, call) =>
            compileHidePhysicsBody(context, call, "hidePhysicsBody"),
    ],
    [
        "disposePhysicsViewer",
        (context, call) =>
            compileHidePhysicsBody(context, call, "disposePhysicsViewer"),
    ],
    ["createHavokWorld", compileCreateHavokWorld],
    ["enableHavokFloatingOrigin", compileEnableHavokFloatingOrigin],
    ["setPhysicsGravity", compileSetPhysicsGravity],
    ["setPhysicsTimestepMs", compileSetPhysicsTimestepMs],
    ["createPhysicsShape", compileCreatePhysicsShape],
    ["addPhysicsShapeChild", compileAddPhysicsShapeChild],
    ["addPhysicsShapeChildFromParent", compileAddPhysicsShapeChildFromParent],
    ["setPhysicsShapeIsTrigger", compileSetPhysicsShapeIsTrigger],
    ["createPhysicsBody", compileCreatePhysicsBody],
    [
        "removePhysicsBody",
        (context, call) => {
            context.expectArgumentCount(call, 2, 2);
            const world = context.compileValue(argumentAt(call, 0));
            const body = context.compileValue(argumentAt(call, 1));
            context.expectKind(world, "physics-world", argumentAt(call, 0));
            context.expectKind(body, "physics-body", argumentAt(call, 1));
            context.expectSameEngine(world, body, call);
            return {
                kind: "void",
                cpp: `bbl::upstream::remove_physics_body(${world.cpp}, ${body.cpp})`,
            };
        },
    ],
    ["setPhysicsBodyShape", compileSetPhysicsBodyShape],
    [
        "releasePhysicsShape",
        (context, call) => {
            context.expectArgumentCount(call, 2, 2);
            const world = context.compileValue(argumentAt(call, 0)),
                shape = context.compileValue(argumentAt(call, 1));
            context.expectKind(world, "physics-world", call);
            context.expectKind(shape, "physics-shape", call);
            return {
                kind: "void",
                cpp: `bbl::upstream::release_physics_shape(${world.cpp}, ${shape.cpp})`,
            };
        },
    ],
    ["onPhysicsTrigger", compileOnPhysicsTrigger],
    ["onPhysicsAfterStep", compileOnPhysicsAfterStep],
    ["createPhysicsAggregate", compileCreatePhysicsAggregate],
    ["setPhysicsBodyMotionType", compileSetPhysicsBodyMotionType],
    [
        "setPhysicsBodyLinearVelocity",
        (context, call) => compilePhysicsBodyVelocity(context, call, false),
    ],
    [
        "setPhysicsBodyAngularVelocity",
        (context, call) => compilePhysicsBodyVelocity(context, call, true),
    ],
    ["setPhysicsBodyTransform", compilePhysicsBodyTransform],
    ["setPhysicsBodyMass", compileSetPhysicsBodyMass],
    ["setPhysicsShapeMaterial", compileSetPhysicsShapeMaterial],
    ["setPhysicsBodyMassProperties", compileSetPhysicsBodyMassProperties],
    [
        "setPhysicsShapeFilterMembershipMask",
        compileSetPhysicsShapeFilterMembershipMask,
    ],
    ["setPhysicsBodyPreStep", compileSetPhysicsBodyPreStep],
    ["setPhysicsBodyPrestepType", compileSetPhysicsBodyPrestepType],
    [
        "setPhysicsShapeFilterCollideMask",
        compileSetPhysicsShapeFilterCollideMask,
    ],
    ["getPhysicsBodyLinearVelocity", compileGetPhysicsBodyVelocity],
    [
        "getPhysicsBodyAngularVelocity",
        (context, call) => compileGetPhysicsBodyVelocity(context, call, true),
    ],
    ["applyPhysicsBodyForce", compileApplyPhysicsBodyForce],
    [
        "setPhysicsBodyCollisionEventsEnabled",
        compileSetPhysicsBodyCollisionEventsEnabled,
    ],
    ["onPhysicsCollision", compileOnPhysicsCollision],
    [
        "shapeProximity",
        (context, call) =>
            compileShapeProximity(context, call, "shapeProximity"),
    ],
    [
        "shapeCast",
        (context, call) => compileShapeProximity(context, call, "shapeCast"),
    ],
    ["physicsRaycast", compilePhysicsRaycast],
    ["applyPhysicsImpulse", compileApplyPhysicsImpulse],
]);
