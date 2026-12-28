import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { absentBinding, type PinnedBinding } from "./pinned-numeric-lowerer.js";
import { sameSource } from "../compiler/syntax.js";

/**
 * `buildNativeMassProperties`: what a body's shape derives, each term the
 * caller states replaced. The pin's tensor is per unit mass and the PAL's
 * absolute, so an inertia the pin states is scaled by the mass here, and the
 * PAL builds the derived one from the mass it is asked for.
 */
export function lowerPhysicsMassProperties(context: LoweringContext): string {
    const binding = (
        cpp: string,
        type: PinnedBinding["type"] = "opaque",
    ): PinnedBinding => ({ cpp, type });
    const massSource = context.functionDeclaration(
        "src/physics/havok-mass-properties.ts",
        "buildNativeMassProperties",
    );
    const massStatements = massSource.declaration.body!.statements;
    const overrides = lowerPinnedBody(
        massSource.file,
        massStatements.slice(5),
        {
            bindings: new Map([
                [
                    "centerOfMass",
                    {
                        ...binding("(*properties.center_of_mass)", "vec3"),
                        absentCpp: "!properties.center_of_mass",
                    },
                ],
                [
                    "mass",
                    {
                        ...binding("*properties.mass", "scalar"),
                        absentCpp: "!properties.mass",
                    },
                ],
                [
                    "inertia",
                    {
                        ...binding("(*properties.inertia)", "vec3"),
                        absentCpp: "!properties.inertia",
                    },
                ],
                ["inertiaOrientation", absentBinding("undefined")],
                ["result", binding("result")],
            ]),
            calls: new Map(),
            statement(statement, numeric, indent) {
                if (
                    !ts.isExpressionStatement(statement) ||
                    !ts.isBinaryExpression(statement.expression)
                )
                    return undefined;
                const assignment = statement.expression;
                if (
                    !ts.isElementAccessExpression(assignment.left) ||
                    !sameSource(assignment.left.expression, "result")
                )
                    return undefined;
                const index = assignment.left.argumentExpression;
                if (sameSource(index, "1"))
                    return [
                        `${indent}result.mass = ${numeric.expression(assignment.right)};`,
                    ];
                if (
                    (sameSource(index, "0") || sameSource(index, "2")) &&
                    ts.isArrayLiteralExpression(assignment.right)
                ) {
                    const lanes = assignment.right.elements.map((lane) =>
                        numeric.expression(lane),
                    );
                    return [
                        `${indent}result.${sameSource(index, "0") ? "center_of_mass" : "inertia"} = {${lanes.map((lane) => (sameSource(index, "2") ? `(${lane}) * result.mass` : lane)).join(", ")}};`,
                    ];
                }
                return undefined;
            },
            returnValue: (expression, numeric) =>
                expression ? numeric.expression(expression) : "",
        },
    );
    context.assertStatementShapes(
        massSource.declaration,
        massStatements.slice(0, 5),
        `
        const ok = raw.Result?.RESULT_OK ?? 0;
        const shape = raw.HP_Body_GetShape(handle);
        const shapeMass = shape[0] === ok ? raw.HP_Shape_BuildMassProperties(shape[1]) : null;
        const result: NativeMassProperties = shapeMass?.[0] === ok ? shapeMass[1] : [[0, 0, 0], 1, [fallbackInertia, fallbackInertia, fallbackInertia], [0, 0, 0, 1]];
        const { centerOfMass, mass, inertia, inertiaOrientation } = properties;
    `,
        "Mass-property transport and tuple storage",
    );
    return `// ${context.provenance("src/physics/havok-mass-properties.ts", "buildNativeMassProperties")}
pal::PhysicsMassProperties physics_native_mass_properties(pal::PhysicsBodyHandle body, const PhysicsMassPropertyOverrides& properties, double fallback_inertia) {
    const auto shape = pal::physics_body_get_shape(body);
    const double mass = properties.mass ? *properties.mass : shape.value ? pal::physics_shape_default_mass(shape) : 1.0;
    const double isotropic = fallback_inertia * mass;
    auto result = shape.value ? pal::physics_shape_build_mass_properties(shape, mass) : pal::PhysicsMassProperties{{0, 0, 0}, 1, {isotropic, isotropic, isotropic}, {0, 0, 0, 1}};
${overrides}
}`;
}
