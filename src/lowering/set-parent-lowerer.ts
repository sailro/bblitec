/**
 * src/scene/set-parent.ts, lowered once over the two record kinds a scene
 * node has here. The pin's body is generated; what this module writes by
 * hand is the adapter each of its member accesses lands on, overloaded for a
 * mesh and a transform node.
 */
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    lowerMat4InvertCpp,
    lowerPinnedFunction,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import { lowerMat4DecomposeFull } from "./pinned-mat4-decompose.js";
import type { PinnedBinding } from "./pinned-numeric-lowerer.js";

const MODULE = "src/scene/set-parent.ts";

function nodeParameter(
    pinned: string,
    annotation: string,
    binding: Partial<PinnedBinding> = {},
): PinnedFunctionParameter {
    return {
        pinned,
        cpp: pinned,
        kind: "record",
        annotation,
        cppType: pinned === "parent" ? "Parent" : "Node",
        binding: { cpp: pinned, type: "opaque", ...binding },
    };
}

/** What the lowered body calls, and the helpers it is generated over. */
export function setParentHelpersCpp(context: LoweringContext): string {
    const { declaration } = context.functionDeclaration(MODULE, "setParent");
    const link = declaration.body?.statements.find(ts.isIfStatement);
    if (!link)
        return context.contractError(
            declaration,
            "Expected setParent to keep the children arrays in step.",
        );
    context.assertStatementShapes(
        declaration,
        [link],
        `if (child.parent !== parent) {
            const oldChildren = childrenOf(child.parent);
            if (oldChildren) {
                const i = oldChildren.indexOf(child);
                if (i >= 0) {
                    oldChildren.splice(i, 1);
                }
            }
            const newChildren = childrenOf(parent);
            if (newChildren && newChildren.indexOf(child) < 0) {
                newChildren.push(child);
            }
        }`,
        "setParent's children arrays",
    );
    const world = (node: string): [string, PinnedBinding] => [
        `${node}.worldMatrix`,
        {
            cpp: `scene_node_world(engine, ${node})`,
            type: "f32",
            materializeAlias: true,
        },
    ];
    const lane = (
        node: string,
        member: string,
        write: string,
    ): [string, (args: readonly string[]) => string] => [
        `${node}.${member}.set`,
        (args) => `${write}(engine, ${node}, ${args.join(", ")})`,
    ];
    const assignment = (
        statement: ts.Statement,
        left: string,
        right: string,
    ): boolean =>
        ts.isExpressionStatement(statement) &&
        context.expressionMatchesShape(
            statement.expression,
            `${left} = ${right}`,
        );
    const applyLocal = lowerPinnedFunction(
        context,
        MODULE,
        "applyLocal",
        [
            { pinned: "m", kind: "mat4Const", cpp: "m" },
            nodeParameter("node", "SceneNode"),
            {
                pinned: "preserveMatrix",
                kind: "boolean",
                cpp: "preserve_matrix",
                pinnedDefault: true,
            },
        ],
        {
            cppName: "apply_scene_node_local",
            returns: "void",
            templateParameters: ["typename Node"],
            leadingParameters: ["Engine& engine"],
            recordCalls: new Map([
                ["decomposeMat4", ["translation", "rotation", "scale"]],
            ]),
            calls: new Map([
                [
                    "decomposeMat4",
                    (args: readonly string[]) =>
                        `pinned_parent_mat4_decompose(${args[0]})`,
                ],
                lane("node", "position", "write_scene_node_position"),
                lane(
                    "node",
                    "rotationQuaternion",
                    "write_scene_node_rotation_quaternion",
                ),
                lane("node", "scaling", "write_scene_node_scaling"),
            ]),
            // The destructured records of the decomposition.
            expression: (expression, lowerer) => {
                if (
                    !ts.isPropertyAccessExpression(expression) ||
                    !ts.isIdentifier(expression.expression) ||
                    !["translation", "rotation", "scale"].includes(
                        expression.expression.text,
                    )
                )
                    return undefined;
                const record = lowerer.binding(expression.expression);
                return record && `${record.cpp}.${expression.name.text}`;
            },
            statement: (statement, _lowerer, indent) =>
                assignment(statement, "node._localMatrix", "undefined")
                    ? [
                          `${indent}scene_node_record(engine, node).local_matrix.reset();`,
                      ]
                    : assignment(
                            statement,
                            "node._localMatrixLocked",
                            "undefined",
                        )
                      ? [
                            `${indent}unlock_scene_node_local_matrix(engine, node);`,
                        ]
                      : assignment(statement, "node._localMatrix", "m")
                        ? [
                              `${indent}keep_scene_node_local_matrix(engine, node, m);`,
                          ]
                        : undefined,
        },
    );
    const setParent = lowerPinnedFunction(
        context,
        MODULE,
        "setParent",
        [
            nodeParameter("child", "SceneNode"),
            nodeParameter("parent", "IWorldMatrixProvider | null", {
                absentCpp: "!is_scene_node(engine, parent)",
                absentValue: "null",
            }),
        ],
        {
            cppName: "set_scene_node_parent",
            returns: "void",
            templateParameters: ["typename Node", "typename Parent"],
            leadingParameters: ["Engine& engine"],
            memberBindings: new Map<string, PinnedBinding>([
                world("child"),
                world("parent"),
                [
                    "child._localMatrix",
                    {
                        cpp: "*scene_node_local_matrix(engine, child)",
                        type: "f32",
                        absentCpp: "!scene_node_local_matrix(engine, child)",
                    },
                ],
            ]),
            nullableMatrixCalls: new Set(["invertMat4"]),
            matrixCalls: new Set(["multiplyMat4"]),
            // A copy of the matrix is its value here.
            methods: new Map([["slice", (receiver: string) => receiver]]),
            calls: new Map([
                [
                    "invertMat4",
                    (args: readonly string[]) => `mat4_invert(${args[0]})`,
                ],
                [
                    "multiplyMat4",
                    (args: readonly string[]) =>
                        `scene_node_matrix_product(${args.join(", ")})`,
                ],
                [
                    "applyLocal",
                    ([matrix, node, ...preserve]: readonly string[]) =>
                        `apply_scene_node_local(${["engine", matrix, node, ...preserve].join(", ")})`,
                ],
                lane("child", "position", "write_scene_node_position"),
            ]),
            statement: (statement, _lowerer, indent) =>
                statement === link
                    ? [
                          `${indent}if (!has_scene_node_parent(engine, child, parent))`,
                          `${indent}    move_child_entry(engine, child, parent);`,
                      ]
                    : assignment(statement, "child.parent", "parent")
                      ? [
                            `${indent}store_scene_node_parent(engine, child, parent);`,
                        ]
                      : undefined,
        },
    );
    return [
        "using upstream::mat4_multiply_into;",
        lowerMat4InvertCpp(context),
        lowerMat4DecomposeFull(context),
        applyLocal,
        setParent,
    ].join("\n\n");
}
