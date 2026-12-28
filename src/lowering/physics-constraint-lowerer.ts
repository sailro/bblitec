import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    recordLiteralCpp,
    collectionBinding,
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";

import { lowerPinnedBody } from "./pinned-body-lowerer.js";

const module = "src/physics/havok.ts";

/**
 * `createPhysicsConstraint`: each setter of the Havok joint fills the joint
 * description, and enabling it creates the PAL's joint.
 */
function lowerConstraintConstruction(
    context: LoweringContext,
    factory: ReturnType<LoweringContext["functionDeclaration"]>,
): string {
    const statements = factory.declaration.body!.statements;
    context.assertStatementShapes(
        factory.declaration,
        statements.slice(0, 2),
        `
        const hknp = world._hknp;
        const joint = hknp.HP_Constraint_Create()[1];
    `,
        "constraint joint creation",
    );
    // Of the record, the handle and the disposed flag are kept; nothing
    // compiled reads the world's discovery list (`assertAccessedOnlyIn`).
    context.assertStatementShapes(
        factory.declaration,
        statements.slice(-3),
        `
        const constraint = { _hkConstraint: joint, _isDisposed: false, bodyA, bodyB, type, options: { ...options, axisA, axisB, perpAxisA, perpAxisB }, limits };
        (world._constraints ??= []).push(constraint);
        return constraint;
    `,
        "constraint record and discovery list",
    );
    const option = (cpp: string): PinnedBinding => ({
        cpp: `(*options.${cpp})`,
        type: "vec3",
        nullish: `!options.${cpp}`,
    });
    const opaque = (cpp: string): PinnedBinding => ({ cpp, type: "opaque" });
    const setter =
        (member: string) =>
        (args: readonly string[]): string =>
            `${args[0]}.${member} = ${args.length === 2 ? args[1] : `{${args.slice(1).join(", ")}}`}`;
    const body = lowerPinnedBody(factory.file, statements.slice(2, -3), {
        bindings: new Map<string, PinnedBinding>([
            ["hknp", opaque("hknp")],
            ["joint", opaque("joint")],
            ["bodyA._hkBody", opaque("body_a.handle")],
            ["bodyB._hkBody", opaque("body_b.handle")],
            ["type", { cpp: "type", type: "scalar" }],
            ["options", opaque("options")],
            ["options.pivotA", option("pivot_a")],
            ["options.pivotB", option("pivot_b")],
            ["options.axisA", option("axis_a")],
            ["options.axisB", option("axis_b")],
            ["options.perpAxisA", option("perp_axis_a")],
            ["options.perpAxisB", option("perp_axis_b")],
            ["options.collision", { cpp: "options.collision", type: "bool" }],
            ["limits", opaque("limits")],
        ]),
        recordLiteral: recordLiteralCpp,
        callShapes: new Map([["normalTo", "vec3" as const]]),
        calls: new Map<string, (args: readonly string[]) => string>([
            ["normalTo", (args) => `constraint_normal_to(${args.join(", ")})`],
            [
                "vec3Array",
                (args) => `constraint_vec3_array(${args.join(", ")})`,
            ],
            ["hknp.HP_Constraint_SetParentBody", setter("parent")],
            ["hknp.HP_Constraint_SetChildBody", setter("child")],
            ["hknp.HP_Constraint_SetAnchorInParent", setter("parent_anchor")],
            ["hknp.HP_Constraint_SetAnchorInChild", setter("child_anchor")],
            [
                "configureConstraintAxes",
                ([, joint, ...args]) =>
                    `${joint}.axes = physics_constraint_axes(${args.join(", ")})`,
            ],
            ["hknp.HP_Constraint_SetCollisionsEnabled", setter("collisions")],
            [
                "hknp.HP_Constraint_SetEnabled",
                ([joint, enabled]) =>
                    enabled === "true"
                        ? `${joint}.handle = pal::physics_world_create_constraint(physics_world_record(world).handle, ${joint}.parent, ${joint}.child, ${joint}.parent_anchor, ${joint}.child_anchor, ${joint}.axes, ${joint}.collisions)`
                        : context.contractError(
                              factory.declaration,
                              "A created constraint must be enabled.",
                          ),
            ],
        ]),
    });
    return `    ConstraintJoint joint;\n${body}\n    return PhysicsConstraint{joint.handle};`;
}

/** Babylon selects axes and anchor defaults; the PAL supplies the joint solver. */
export function lowerPhysicsConstraints(context: LoweringContext): {
    header: string;
    source: string;
} {
    const factory = context.functionDeclaration(
        module,
        "createPhysicsConstraint",
    );
    context.assertExpressionShape(
        factory.declaration.parameters[4]!.initializer!,
        "{}",
        "constraint options default",
    );
    context.assertExpressionShape(
        factory.declaration.parameters[5]!.initializer!,
        "[]",
        "constraint limits default",
    );
    const configure = context.functionDeclaration(
        module,
        "configureConstraintAxes",
    ).declaration;
    const statements = configure.body!.statements;
    context.assertStatementShapes(
        configure,
        statements.slice(0, 4),
        `
        const axis = hknp.ConstraintAxis;
        const mode = hknp.ConstraintAxisLimitMode;
        const lock = (a: any): void => hknp.HP_Constraint_SetAxisMode(joint, a, mode.LOCKED);
        const limit = (a: any, min: number, max: number): void => {
            hknp.HP_Constraint_SetAxisMode(joint, a, mode.LIMITED);
            hknp.HP_Constraint_SetAxisMinLimit(joint, a, min);
            hknp.HP_Constraint_SetAxisMaxLimit(joint, a, max);
        };
    `,
        "constraint axis configuration helpers",
    );
    const select = statements[4];
    if (statements.length !== 5 || !select || !ts.isSwitchStatement(select))
        context.contractError(
            configure,
            "Expected constraint configuration to end in its type switch.",
        );
    context.assertExpressionShape(
        select.expression,
        "type",
        "constraint type selection",
    );
    const enumMembers = (name: string) => [
        ...context.numericObject(factory.file, name),
    ];
    const typeMembers = enumMembers("PhysicsConstraintType");
    const axisMembers = enumMembers("PhysicsConstraintAxis");
    const axisNames = [
        "LINEAR_X",
        "LINEAR_Y",
        "LINEAR_Z",
        "ANGULAR_X",
        "ANGULAR_Y",
        "ANGULAR_Z",
        "LINEAR_DISTANCE",
    ];
    const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
    const bindings = () =>
        new Map<string, PinnedBinding>([
            ...typeMembers.map(
                ([name, value]) =>
                    [
                        `PhysicsConstraintType.${name}`,
                        { ...scalar(`${value}.0`), staticNumber: value },
                    ] as const,
            ),
            ...axisMembers.map(
                ([name, value]) =>
                    [
                        `PhysicsConstraintAxis.${name}`,
                        { ...scalar(`${value}.0`), staticNumber: value },
                    ] as const,
            ),
            ...axisNames.map(
                (name, index) =>
                    [`axis.${name}`, scalar(`${index}.0`)] as const,
            ),
        ]);
    const axisMapping = context.functionDeclaration(
        module,
        "constraintAxisToNative",
    );

    const nativeAxis = `double native_constraint_axis(double value) {\n${lowerPinnedBody(
        axisMapping.file,
        axisMapping.declaration.body!.statements,
        {
            calls: new Map(),
            bindings: new Map([...bindings(), ["value", scalar("value")]]),
            returnValue: (value, axisLowerer) =>
                value
                    ? axisLowerer.expression(value)
                    : context.contractError(
                          axisMapping.declaration,
                          "A constraint axis mapping must return a value.",
                      ),
        },
    )}\n    throw std::runtime_error("Unknown constraint axis.");\n}`;
    const configurations = select.caseBlock.clauses
        .map((clause) => {
            if (
                !ts.isCaseClause(clause) ||
                !ts.isPropertyAccessExpression(clause.expression)
            )
                context.contractError(
                    clause,
                    "Constraint configuration requires named type cases.",
                );
            const name = clause.expression.name.text;
            const value = typeMembers.find(([member]) => member === name)?.[1];
            if (value === undefined)
                context.contractError(
                    clause,
                    "Unknown constraint type configuration.",
                );
            context.assertExpressionShape(
                clause.expression,
                `PhysicsConstraintType.${name}`,
                "constraint type selection",
            );
            const scopeBindings = bindings();
            scopeBindings.set("options.maxDistance", {
                ...scalar("*options.max_distance"),
                absentCpp: "!options.max_distance",
            });
            scopeBindings.set("l.minLimit", {
                ...scalar("l.minimum"),
                absentCpp: "false",
            });
            scopeBindings.set("l.maxLimit", {
                ...scalar("l.maximum"),
                absentCpp: "false",
            });
            for (const field of ["minLimit", "maxLimit"])
                scopeBindings.set(`l.${field} !== undefined`, {
                    cpp: "true",
                    type: "bool",
                    staticBoolean: true,
                });
            scopeBindings.set("l.stiffness", {
                ...scalar("0.0"),
                staticallyAbsent: true,
            });
            scopeBindings.set("l.damping", {
                ...scalar("0.0"),
                staticallyAbsent: true,
            });
            scopeBindings.set("l.axis", scalar("l.axis"));
            scopeBindings.set("limits", collectionBinding("limits"));
            const element = (axis: string) =>
                `axes.at(static_cast<std::size_t>(${axis}))`;
            const lowerer = new PinnedNumericLowerer(factory.file, {
                bindings: scopeBindings,

                expression: (node, lowerer) => {
                    if (
                        ts.isBinaryExpression(node) &&
                        node.operatorToken.kind ===
                            ts.SyntaxKind.QuestionQuestionToken &&
                        context.expressionMatchesShape(
                            node.left,
                            "options.maxDistance",
                        )
                    )
                        return `(options.max_distance ? *options.max_distance : ${lowerer.expression(node.right)})`;
                    for (const field of [
                        "minLimit",
                        "maxLimit",
                        "stiffness",
                        "damping",
                    ]) {
                        if (
                            context.expressionMatchesShape(
                                node,
                                `l.${field} !== undefined`,
                            )
                        )
                            return field === "minLimit" || field === "maxLimit"
                                ? "true"
                                : "false";
                    }
                    return undefined;
                },
                statement: (node) => {
                    if (!ts.isIfStatement(node)) return undefined;
                    for (const [field, setter] of [
                        ["stiffness", "Stiffness"],
                        ["damping", "Damping"],
                    ]) {
                        if (
                            !context.expressionMatchesShape(
                                node.expression,
                                `l.${field} !== undefined`,
                            )
                        )
                            continue;
                        context.assertStatementShapes(
                            node,
                            [node],
                            `if (l.${field} !== undefined) { hknp.HP_Constraint_SetAxis${setter}(joint, nativeAxis, l.${field}); }`,
                            "Absent constraint spring option",
                        );
                        return [];
                    }
                    return undefined;
                },
                calls: new Map([
                    [
                        "lock",
                        (args) =>
                            `${element(args[0]!)}.mode = pal::PhysicsConstraintAxisMode::locked`,
                    ],
                    [
                        "limit",
                        (args) =>
                            `${element(args[0]!)} = {pal::PhysicsConstraintAxisMode::limited, ${args[1]}, ${args[2]}}`,
                    ],
                    [
                        "constraintAxisToNative",
                        (args) => `native_constraint_axis(${args[1]})`,
                    ],
                    [
                        "hknp.HP_Constraint_SetAxisMode",
                        (args) => `${element(args[1]!)}.mode = ${args[2]}`,
                    ],
                    [
                        "hknp.HP_Constraint_SetAxisMinLimit",
                        (args) => `${element(args[1]!)}.minimum = ${args[2]}`,
                    ],
                    [
                        "hknp.HP_Constraint_SetAxisMaxLimit",
                        (args) => `${element(args[1]!)}.maximum = ${args[2]}`,
                    ],
                ]),
            });
            scopeBindings.set("axis", { cpp: "0", type: "opaque" });
            scopeBindings.set("joint", { cpp: "0", type: "opaque" });
            scopeBindings.set("mode.LIMITED", {
                cpp: "pal::PhysicsConstraintAxisMode::limited",
                type: "opaque",
            });
            const body =
                clause.statements.length === 1 &&
                ts.isBlock(clause.statements[0]!)
                    ? clause.statements[0].statements
                    : clause.statements;
            const last = body[body.length - 1];
            if (!last || !ts.isBreakStatement(last))
                context.contractError(
                    clause,
                    "Constraint type configuration must terminate with break.",
                );
            return `    if (type == ${value}.0) {\n${lowerer.statements(body.slice(0, -1), "        ").join("\n")}\n        return axes;\n    }`;
        })
        .join("\n");
    const normalFunctions = ["normalizeVec3", "normalTo"]
        .map((name) => {
            const { file, declaration } = context.functionDeclaration(
                module,
                name,
            );
            const parameter = name === "normalTo" ? "axis" : "v";

            return `Vec3d ${name === "normalTo" ? "constraint_normal_to" : "constraint_normalize"}(Vec3d ${parameter}) {\n${lowerPinnedBody(
                file,
                declaration.body!.statements,
                {
                    bindings: new Map([
                        [parameter, { cpp: parameter, type: "vec3" as const }],
                    ]),
                    calls: new Map([
                        [
                            "normalizeVec3",
                            (args) =>
                                `constraint_normalize(${args.join(", ")})`,
                        ],
                    ]),

                    recordLiteral: recordLiteralCpp,
                    returnValue: (expression, lowerer) => {
                        if (!expression)
                            context.contractError(
                                declaration,
                                "A constraint normal helper must return a vector.",
                            );
                        return lowerer.expression(expression);
                    },
                },
            )}\n}`;
        })
        .join("\n");
    const vectorArray = context.functionDeclaration(module, "vec3Array");
    const vectorArrayBody = lowerPinnedBody(
        vectorArray.file,
        vectorArray.declaration.body!.statements,
        {
            bindings: new Map([["v", { cpp: "v", type: "vec3" as const }]]),
            calls: new Map(),
            returnValue: (value, lowerer) =>
                value && ts.isArrayLiteralExpression(value)
                    ? `{${value.elements.map((element) => lowerer.expression(element)).join(", ")}}`
                    : context.contractError(
                          vectorArray.declaration,
                          "A constraint anchor array must be an array literal.",
                      ),
        },
    );
    const construction = lowerConstraintConstruction(context, factory);
    const header = `
struct PhysicsConstraint {
    pal::PhysicsConstraintHandle handle;
    std::shared_ptr<bool> disposed = std::make_shared<bool>(false);
    bool operator==(const PhysicsConstraint& other) const { return disposed == other.disposed; }
};
struct PhysicsConstraintOptions {
    js::Nullable<Vec3d> pivot_a{}, pivot_b{}, axis_a{}, axis_b{}, perp_axis_a{}, perp_axis_b{};
    js::Nullable<double> max_distance{};
    bool collision = false;
};
struct PhysicsConstraintLimit { double axis, minimum, maximum; };
pal::PhysicsConstraintAxes physics_constraint_axes(double type, const PhysicsConstraintOptions& options, const std::vector<PhysicsConstraintLimit>& limits);
PhysicsConstraint create_physics_constraint(PhysicsWorldHandle world, PhysicsBody body_a, PhysicsBody body_b, double type, const PhysicsConstraintOptions& options = {}, const std::vector<PhysicsConstraintLimit>& limits = {});
void release_physics_constraint(PhysicsWorldHandle world, PhysicsConstraint constraint);
`;
    const release = context.functionDeclaration(
        module,
        "releasePhysicsConstraint",
    );
    // The world's constraint discovery list, which construction appends to
    // and release splices from, is read only by getPhysicsConstraints and
    // disposePhysics, neither of which has a compiler route.
    context.assertAccessedOnlyIn("_constraints", [
        [module, "createPhysicsConstraint"],
        [module, "releasePhysicsConstraint"],
        [module, "disposePhysics"],
        [module, "getPhysicsConstraints"],
    ]);
    const releaseStatements = release.declaration.body!.statements;
    const discovery = releaseStatements.filter((statement) =>
        context.hasNode(
            statement,
            (node) =>
                ts.isPropertyAccessExpression(node) &&
                node.name.text === "_constraints",
        ),
    );
    context.assertStatementShapes(
        release.declaration,
        discovery,
        `
        const index = world._constraints?.indexOf(constraint) ?? -1;
        if (index >= 0) {
            world._constraints!.splice(index, 1);
        }
    `,
        "constraint discovery-list removal",
    );
    const releaseBody = lowerPinnedBody(
        release.file,
        releaseStatements.filter((statement) => !discovery.includes(statement)),
        {
            bindings: new Map([
                [
                    "constraint._isDisposed",
                    { cpp: "*constraint.disposed", type: "bool" },
                ],
                [
                    "constraint._hkConstraint",
                    { cpp: "constraint.handle", type: "opaque" },
                ],
            ]),
            calls: new Map<string, (args: readonly string[]) => string>([
                [
                    "world._hknp.HP_Constraint_SetEnabled",
                    () => "static_cast<void>(0)",
                ],
                [
                    "world._hknp.HP_Constraint_Release",
                    (args) =>
                        `pal::physics_constraint_release(${args.join(", ")})`,
                ],
            ]),
        },
    );
    const source = `
void release_physics_constraint([[maybe_unused]] PhysicsWorldHandle world, PhysicsConstraint constraint) {
${releaseBody}
}
namespace {
/** The joint \`HP_Constraint_Create\` returns, as the pin's setters fill it before it is enabled. */
struct ConstraintJoint {
    pal::PhysicsBodyHandle parent, child;
    pal::PhysicsConstraintAnchor parent_anchor, child_anchor;
    pal::PhysicsConstraintAxes axes;
    bool collisions = false;
    pal::PhysicsConstraintHandle handle;
};
${normalFunctions}
std::array<double, 3> constraint_vec3_array(Vec3d v) {
${vectorArrayBody}
}
${nativeAxis}
}
pal::PhysicsConstraintAxes physics_constraint_axes(double type, const PhysicsConstraintOptions& options, const std::vector<PhysicsConstraintLimit>& limits) {
    pal::PhysicsConstraintAxes axes{};
${configurations}
    throw std::runtime_error("Unknown constraint type.");
}
// ${context.provenance(module, "createPhysicsConstraint", "PAL joint solver")}
PhysicsConstraint create_physics_constraint(PhysicsWorldHandle world, PhysicsBody body_a, PhysicsBody body_b, double type, const PhysicsConstraintOptions& options, const std::vector<PhysicsConstraintLimit>& limits) {
${construction}
}
`;
    return { header, source };
}
