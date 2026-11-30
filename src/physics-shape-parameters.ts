/**
 * The pinned `PhysicsShapeParameters` geometry lanes and their native
 * spellings: one owner for the entry compiler, its lowerer, the engine
 * operations table and the IR's engine reach.
 */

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
export const shapeParameterStorage = (shape: ShapeParameterKind): string =>
    shape === "vec3" ? "Vec3d" : "double";

/**
 * The same storage, as an emitted call site here has to spell it.
 *
 * The lowerer declares both structs inside `bbl::upstream`, where the
 * record type needs no qualifier; the calls the compilers emit name it
 * from the global scope. `double` is the language's own either way.
 */
export const qualifiedShapeParameterStorage = (
    shape: ShapeParameterKind,
): string => {
    const storage = shapeParameterStorage(shape);
    return storage === "double" ? storage : `bbl::${storage}`;
};

/** How one of those members compiles: a number or an `{ x, y, z }`. */
export type ShapeParameterKind = (typeof SHAPE_PARAMETERS)[number][2];

/** An optional physics lane (`SHAPE_PARAMETERS`' storage): absent, or the value spelled. */
export function nullablePhysicsLaneCpp(
    shape: ShapeParameterKind,
    value: string | undefined,
): string {
    return `bbl::js::Nullable<${qualifiedShapeParameterStorage(shape)}>{${value ?? ""}}`;
}
/**
 * A `PhysicsShapeParameters` record of its lanes, each a nullable lane in
 * `SHAPE_PARAMETERS` order: designated initializers, which keep the
 * generated declaration order.
 */
export function physicsShapeParametersCpp(lanes: readonly string[]): string {
    const written = SHAPE_PARAMETERS.map(
        ([, field], index) => `.${field} = ${lanes[index]}`,
    );
    return `bbl::upstream::PhysicsShapeParameters{${written.join(", ")}}`;
}
