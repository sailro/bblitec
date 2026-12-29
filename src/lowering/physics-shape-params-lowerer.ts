import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    recordLiteralCpp,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import {
    SHAPE_PARAMETERS,
    type ShapeParameterKind,
} from "../physics-shape-parameters.js";

const havokModule = "src/physics/havok.ts";
const paramsModule = "src/physics/havok-primitive-shape-params.ts";

const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
const opaque = (cpp: string): PinnedBinding => ({ cpp, type: "opaque" });
const bound = (cpp: string): PinnedBinding => ({ cpp, type: "f64-buffer" });

/** One nullable lane of a shape parameter bag. */
function lane(owner: string, field: string, kind: ShapeParameterKind) {
    return {
        cpp: `(*${owner}.${field})`,
        type: kind === "vec3" ? "vec3" : "scalar",
        nullish: `!${owner}.${field}`,
    } as const;
}

/**
 * `_buildShapeParams`, `_rootShapeParams` and `inferPrimitiveShapeParams`:
 * the parameters an aggregate's options leave out, sized from the mesh's
 * bounds and its scaling. A program has no parented-body support, so the
 * `world._parent` arm is absent, and `rotation` is not an admitted option.
 */
export function lowerPhysicsShapeParams(
    context: LoweringContext,
    shapeTypes: ReadonlyMap<string, number>,
): string {
    const infer = context.functionDeclaration(
        paramsModule,
        "inferPrimitiveShapeParams",
    );
    const endpoint = (index: number, name: string): [string, PinnedBinding] => [
        name,
        scalar(
            context.doubleLiteral(
                context.numericParameterDefault(infer.declaration, index, name),
            ),
        ),
    ];
    const fields = new Map<string, string>(
        SHAPE_PARAMETERS.map(([pinned, field]) => [pinned, field]),
    );
    const inferBody = lowerPinnedBody(
        infer.file,
        infer.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["type", scalar("static_cast<double>(type)")],
                ...[...shapeTypes].map(
                    ([member, value]): [string, PinnedBinding] => [
                        `PhysicsShapeType.${member}`,
                        { ...scalar(`${value}.0`), staticNumber: value },
                    ],
                ),
                ...[0, 1, 2].flatMap((axis): [string, PinnedBinding][] => [
                    [`min[${axis}]`, scalar(`minimum[${axis}]`)],
                    [`max[${axis}]`, scalar(`maximum[${axis}]`)],
                ]),
                ["scaleX", scalar("scale_x")],
                ["scaleY", scalar("scale_y")],
                ["scaleZ", scalar("scale_z")],
                endpoint(7, "endpointX"),
                endpoint(8, "endpointZ"),
                ...SHAPE_PARAMETERS.map(
                    ([pinned, field, kind]): [string, PinnedBinding] => [
                        `options.${pinned}`,
                        lane("options", field, kind),
                    ],
                ),
            ]),
            calls: new Map(),
            recordLiteral: recordLiteralCpp,
            statement: (statement, lowerer, indent) => {
                if (ts.isVariableStatement(statement)) {
                    const local = statement.declarationList.declarations[0]!;
                    if (
                        !ts.isIdentifier(local.name) ||
                        local.name.text !== "params"
                    )
                        return undefined;
                    context.assertExpressionShape(
                        local.initializer!,
                        "{ center: options.center, rotation: options.rotation }",
                        "inferPrimitiveShapeParams initial parameters",
                    );
                    lowerer.bindLocal(local.name, opaque("params"));
                    return [
                        `${indent}PhysicsShapeParameters params{};`,
                        `${indent}params.center = options.center;`,
                    ];
                }
                if (
                    !ts.isExpressionStatement(statement) ||
                    !ts.isBinaryExpression(statement.expression)
                )
                    return undefined;
                const { left, operatorToken, right } = statement.expression;
                const field =
                    ts.isPropertyAccessExpression(left) &&
                    context.expressionMatchesShape(left.expression, "params")
                        ? fields.get(left.name.text)
                        : undefined;
                if (!field) return undefined;
                const store = `params.${field} = ${lowerer.expression(right)};`;
                if (operatorToken.kind === ts.SyntaxKind.EqualsToken)
                    return [`${indent}${store}`];
                return operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionEqualsToken
                    ? [`${indent}if (!params.${field}) ${store}`]
                    : undefined;
            },
            returnValue: (expression, lowerer) =>
                lowerer.expression(expression!),
        },
    );
    const root = context.functionDeclaration(havokModule, "_rootShapeParams");
    const passed = (names: readonly string[]): [string, PinnedBinding][] =>
        names.map((name) => [name, opaque(name)]);
    const rootBody = lowerPinnedBody(
        root.file,
        root.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ...["x", "y", "z"].map((axis): [string, PinnedBinding] => [
                    axis,
                    scalar(`static_cast<double>(scaling.${axis})`),
                ]),
                ...passed(["type", "options"]),
                ["applyNodeScale", { cpp: "apply_node_scale", type: "bool" }],
                ["min", bound("minimum")],
                ["max", bound("maximum")],
            ]),
            calls: new Map([
                [
                    "inferPrimitiveShapeParams",
                    (args: readonly string[]) =>
                        `infer_primitive_shape_params(${args.join(", ")})`,
                ],
            ]),
            returnValue: (expression, lowerer) =>
                lowerer.expression(expression!),
        },
    );
    const build = context.functionDeclaration(havokModule, "_buildShapeParams");
    const buildBody = lowerPinnedBody(
        build.file,
        build.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["node.scaling", opaque("scaling")],
                ...passed(["type", "options"]),
                ["applyNodeScale", { cpp: "apply_node_scale", type: "bool" }],
            ]),
            calls: new Map([
                [
                    "_rootShapeParams",
                    (args: readonly string[]) =>
                        `root_shape_params(${args.join(", ")})`,
                ],
            ]),
            expression: (node, lowerer) =>
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionToken &&
                context.expressionMatchesShape(
                    node.left,
                    "world._parent?.shapeParams(world, node, type, options, applyNodeScale, min, max)",
                )
                    ? lowerer.expression(node.right)
                    : undefined,
            statement: (statement, lowerer, indent) => {
                if (!ts.isVariableStatement(statement)) return undefined;
                const local = statement.declarationList.declarations[0]!;
                const split =
                    local.initializer &&
                    context.nullishDefault(local.initializer);
                if (!split || !ts.isIdentifier(local.name)) return undefined;
                const fallback = context.unwrapExpression(split.right);
                const side = context.expressionMatchesShape(
                    split.left,
                    "node.boundMin",
                )
                    ? "minimum"
                    : context.expressionMatchesShape(
                            split.left,
                            "node.boundMax",
                        )
                      ? "maximum"
                      : undefined;
                if (!side || !ts.isArrayLiteralExpression(fallback))
                    return undefined;
                lowerer.bindLocal(local.name, bound(side));
                return [
                    `${indent}const std::array<double, 3> ${side} = box.${side}`,
                    `${indent}    ? std::array<double, 3>{box.${side}->x, box.${side}->y, box.${side}->z}`,
                    `${indent}    : std::array<double, 3>{${fallback.elements.map((element) => lowerer.expression(element)).join(", ")}};`,
                ];
            },
            returnValue: (expression, lowerer) =>
                lowerer.expression(expression!),
        },
    );
    return `// ${context.provenance(paramsModule, "inferPrimitiveShapeParams")}
PhysicsShapeParameters infer_primitive_shape_params(
    PhysicsShapeType type,
    const PhysicsAggregateOptions& options,
    const std::array<double, 3>& minimum,
    const std::array<double, 3>& maximum,
    double scale_x,
    double scale_y,
    double scale_z) {
${inferBody}
}

// ${context.provenance(havokModule, "_rootShapeParams")}
PhysicsShapeParameters root_shape_params(
    const Vec3& scaling,
    PhysicsShapeType type,
    const PhysicsAggregateOptions& options,
    bool apply_node_scale,
    const std::array<double, 3>& minimum,
    const std::array<double, 3>& maximum) {
${rootBody}
}

// ${context.provenance(havokModule, "_buildShapeParams")}
PhysicsShapeParameters build_shape_params(
    const MeshLocalBounds& box,
    const Vec3& scaling,
    PhysicsShapeType type,
    const PhysicsAggregateOptions& options,
    bool apply_node_scale) {
${buildBody}
}`;
}
