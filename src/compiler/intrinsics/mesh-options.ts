import { EmissionMap, EmissionSet } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
// Mesh option lowering: the size arguments of the primitive builders.
//
// Each function compiles a mesh factory's options argument and hands the
// supplied options' spellings to the builder's shared options
// (`src/engine-operations.ts`), whose fields resolve the pinned defaults
// (a box side defaults to its size, a sphere diameter fans out per axis).
// The intrinsic lowerer in mesh.ts calls these through its context.
import ts from "typescript";
import {
    BOX_OPTIONS,
    GROUND_OPTIONS,
    SPHERE_OPTIONS,
    TORUS_OPTIONS,
} from "../../engine-operations.js";
import { doubleLiteral } from "../../cpp-literals.js";
import {
    compilePositiveInteger,
    type PositiveIntegerContext,
    validateObjectProperties,
    type ObjectValidationContext,
} from "../option-helpers.js";
import { propertyKey } from "../syntax.js";

export interface MeshOptionContext
    extends
        ObjectValidationContext,
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "unwrap"
            | "compileValue"
            | "expectObjectLiteral"
            | "expectStaticArrayLiteral"
            | "objectProperty"
            | "compileNumber"
            | "bindings"
        > {}

export function compileBoxOptions(
    context: MeshOptionContext,
    expression: ts.Expression,
    precision: "float" | "double",
): [string, string, string] {
    const unwrapped = context.unwrap(expression);
    // Data factories receive JS numbers before their array stores narrow.
    // Snapshot those arguments once: a scalar size fans out to three axes,
    // and object fields evaluate in source order before defaults are read.
    const number = (value: ts.Expression): string => {
        const cpp = context.compileNumber(value, precision);
        if (precision === "float") return cpp;
        return context.bindings.pinValueToTemporary(
            { kind: "number", cpp },
            "box_dimension",
        ).cpp;
    };
    if (ts.isObjectLiteralExpression(unwrapped)) {
        validateObjectProperties(
            context,
            unwrapped,
            BOX_OPTIONS.names,
            "Box options support size, width, height, and depth.",
        );
        if (precision === "double") {
            const values = new EmissionMap<string, string>();
            for (const property of context.objectProperties(unwrapped)) {
                if (
                    !ts.isPropertyAssignment(property) &&
                    !ts.isShorthandPropertyAssignment(property)
                ) {
                    context.fail(
                        property,
                        "Box data options require named numeric fields.",
                    );
                }
                const name =
                    propertyKey(property.name) ??
                    context.fail(
                        property,
                        "Box data options require named numeric fields.",
                    );
                values.set(
                    name,
                    number(
                        ts.isPropertyAssignment(property)
                            ? property.initializer
                            : property.name,
                    ),
                );
            }
            return BOX_OPTIONS.fields((name) => values.get(name), precision);
        }
        const compiled = new EmissionMap<string, string>();
        for (const name of BOX_OPTIONS.names) {
            const option = context.objectProperty(unwrapped, name);
            if (option)
                compiled.set(name, context.compileNumber(option, precision));
        }
        return BOX_OPTIONS.fields((name) => compiled.get(name), precision);
    }
    const size = number(unwrapped);
    return BOX_OPTIONS.fields(
        (name) => (name === BOX_OPTIONS.scalar ? size : undefined),
        precision,
    );
}

export function compileGroundOptions(
    context: MeshOptionContext,
    expression: ts.Expression,
    // What the heightmap builder adds to the same grid options; validating
    // here rather than twice keeps ONE list of what a ground option may be.
    alsoAllowed: readonly string[] = [],
): [string, string, string, string, string] {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [...GROUND_OPTIONS.names, ...alsoAllowed],
        "Ground options support width, height, subdivisions, and uvScale.",
    );
    const width = context.objectProperty(object, "width");
    const height = context.objectProperty(object, "height");
    const subdivisions = context.objectProperty(object, "subdivisions");
    const uvScale = context.objectProperty(object, "uvScale");
    const compiled = new EmissionMap<string, string>();
    if (uvScale) {
        const values = context.expectStaticArrayLiteral(uvScale);
        if (values.elements.length !== 2) {
            context.fail(values, "Ground uvScale requires [uScale, vScale].");
        }
        compiled.set(
            "uvScale.0",
            context.compileNumber(values.elements[0]!, "float"),
        );
        compiled.set(
            "uvScale.1",
            context.compileNumber(values.elements[1]!, "float"),
        );
    }
    if (width) compiled.set("width", context.compileNumber(width, "double"));
    if (height) compiled.set("height", context.compileNumber(height, "double"));
    if (subdivisions)
        compiled.set(
            "subdivisions",
            compilePositiveInteger(context, subdivisions),
        );
    return GROUND_OPTIONS.fields((name) => compiled.get(name), "double");
}

/**
 * The heightmap builder's options: the flat grid's, plus the displacement range.
 *
 * The pin builds the grid with `createFlatGroundData(opts)` and then displaces
 * it, so the grid fields are read by exactly the rule above and only the two
 * height bounds are this builder's own.
 */
export function compileGroundFromHeightMapOptions(
    context: MeshOptionContext,
    expression: ts.Expression,
): [string, string, string, string, string, string, string] {
    const object = context.expectObjectLiteral(expression);
    const grid = compileGroundOptions(context, expression, [
        "minHeight",
        "maxHeight",
    ]);
    const minHeight = context.objectProperty(object, "minHeight");
    const maxHeight = context.objectProperty(object, "maxHeight");
    return [
        ...grid,
        // Pinned defaults from createGroundFromHeightMap: 0 and 1.
        minHeight ? context.compileNumber(minHeight, "double") : "0.0",
        maxHeight ? context.compileNumber(maxHeight, "double") : "1.0",
    ];
}

export function compilePlaneOptions(
    context: MeshOptionContext,
    expression: ts.Expression,
): [string, string] {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        ["size", "width", "height"],
        "Plane options support only size, width, and height.",
    );
    const size = context.objectProperty(object, "size");
    const width = context.objectProperty(object, "width");
    const height = context.objectProperty(object, "height");
    const compiledSize = size ? context.compileNumber(size, "float") : "1.0f";
    return [
        width ? context.compileNumber(width, "float") : compiledSize,
        height ? context.compileNumber(height, "float") : compiledSize,
    ];
}

export function compileSphereOptions(
    context: MeshOptionContext,
    expression: ts.Expression,
): [string, string, string, string] {
    const unwrapped = context.unwrap(expression);
    if (!ts.isObjectLiteralExpression(unwrapped)) {
        const record = context.compileValue(unwrapped);
        if (record.kind !== "record" || !record.recordProperties) {
            context.fail(
                unwrapped,
                "Expected sphere options as an object literal or static record.",
            );
        }
        const supported: ReadonlySet<string> = new EmissionSet(
            SPHERE_OPTIONS.names,
        );
        for (const name of Object.keys(record.recordProperties)) {
            if (!supported.has(name)) {
                context.fail(
                    unwrapped,
                    "Sphere options support segments, diameter, diameterX, diameterY, and diameterZ.",
                );
            }
        }
        const number = (name: string): string | undefined => {
            const value = record.recordProperties?.[name];
            if (!value) {
                return undefined;
            }
            if (value.kind !== "number") {
                context.fail(
                    unwrapped,
                    `Sphere option '${name}' must be numeric.`,
                );
            }
            // `castNumber`'s rule -- a static lane is re-formatted at the
            // sink's own width -- with one addition it does not make: the
            // runtime arm is widened EXPLICITLY. The pin halves a diameter
            // as a JavaScript number before the vertex chain rounds, and a
            // named cast is what makes a scene computing that option in a
            // float expression visible here rather than silently narrow.
            return value.staticNumber !== undefined
                ? doubleLiteral(value.staticNumber)
                : `static_cast<double>(${value.cpp})`;
        };
        const compiled = new EmissionMap<string, string>();
        for (const name of [
            "diameter",
            "diameterX",
            "diameterY",
            "diameterZ",
        ]) {
            const spelled = number(name);
            if (spelled !== undefined) compiled.set(name, spelled);
        }
        const segments = record.recordProperties.segments;
        if (
            segments &&
            (segments.kind !== "number" ||
                segments.staticNumber === undefined ||
                !Number.isInteger(segments.staticNumber) ||
                segments.staticNumber <= 0)
        ) {
            context.fail(
                unwrapped,
                "Sphere segments must be a positive static integer.",
            );
        }
        if (segments) compiled.set("segments", `${segments.staticNumber}u`);
        return SPHERE_OPTIONS.fields((name) => compiled.get(name), "double");
    }
    const object = unwrapped;
    validateObjectProperties(
        context,
        object,
        SPHERE_OPTIONS.names,
        "Sphere options support segments, diameter, diameterX, diameterY, and diameterZ.",
    );
    // Compiled in this order: the diameter, then the count and each axis.
    const compiled = new EmissionMap<string, string>();
    for (const name of [
        "diameter",
        "segments",
        "diameterX",
        "diameterY",
        "diameterZ",
    ]) {
        const option = context.objectProperty(object, name);
        if (!option) continue;
        compiled.set(
            name,
            SPHERE_OPTIONS.forms[name] === "count"
                ? compilePositiveInteger(context, option)
                : context.compileNumber(option, "double"),
        );
    }
    return SPHERE_OPTIONS.fields((name) => compiled.get(name), "double");
}

export function compileTorusOptions(
    context: MeshOptionContext,
    expression: ts.Expression,
): [string, string, string] {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        TORUS_OPTIONS.names,
        "Torus options support diameter, thickness, and tessellation.",
    );
    const compiled = new EmissionMap<string, string>();
    for (const name of TORUS_OPTIONS.names) {
        const option = context.objectProperty(object, name);
        if (!option) continue;
        compiled.set(
            name,
            TORUS_OPTIONS.forms[name] === "count"
                ? compilePositiveInteger(context, option)
                : context.compileNumber(option, "double"),
        );
    }
    return TORUS_OPTIONS.fields((name) => compiled.get(name), "double");
}
