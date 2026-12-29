/**
 * src/scene/set-parent.ts, lowered once over the two record kinds a scene
 * node has here. The pin's body is generated; what this module writes by
 * hand is the adapter each of its member accesses lands on, overloaded for a
 * mesh and a transform node.
 */
import ts from "typescript";
import { recordAt } from "../compiler/record-access.js";
import type { LoweringContext } from "./context.js";
import {
    lowerMat4InvertCpp,
    lowerPinnedFunction,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import { lowerMat4DecomposeFull } from "./pinned-mat4-decompose.js";
import type { PinnedBinding } from "./pinned-numeric-lowerer.js";

const MODULE = "src/scene/set-parent.ts";

function adapters(transformNodes: boolean): string {
    return `
MeshRecord& scene_node_record(Engine& engine, MeshHandle node) {
    return ${recordAt("engine.meshes", "node")};
}
TransformNodeRecord& scene_node_record(Engine& engine, const TransformNodeHandle& node) {
    return ${recordAt("engine.transform_nodes", "node")};
}
bool is_scene_node(const Engine& engine, MeshHandle node) {
    return node.value < engine.meshes.size();
}
bool is_scene_node(const Engine& engine, const TransformNodeHandle& node) {
    return node.value < engine.transform_nodes.size();
}
std::array<float, 16> scene_node_world(const Engine& engine, MeshHandle node) {
    return upstream::mesh_world_matrix(engine, ${recordAt("engine.meshes", "node")});
}
std::array<float, 16> scene_node_world(const Engine& engine, const TransformNodeHandle& node) {
    return upstream::transform_node_world(engine, node);
}

template <typename Node>
void write_scene_node_position(Engine& engine, const Node& node, double x, double y, double z) {
    scene_node_record(engine, node).position = Vec3d{x, y, z};
    node_trs_written(engine, node);
}
template <typename Node>
void write_scene_node_rotation_quaternion(
    Engine& engine, const Node& node, double x, double y, double z, double w) {
    auto& record = scene_node_record(engine, node);
    record.rotation_quaternion = Vec4{
        static_cast<float>(x), static_cast<float>(y),
        static_cast<float>(z), static_cast<float>(w)};
    record.has_rotation_quaternion = true;
    node_trs_written(engine, node);
}
template <typename Node>
void write_scene_node_scaling(Engine& engine, const Node& node, double x, double y, double z) {
    scene_node_record(engine, node).scaling = Vec3{
        static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
    node_trs_written(engine, node);
}

// \`_localMatrix\` and \`_localMatrixLocked\`. Only a loaded glTF \`matrix\`
// node is locked, and those are transform nodes.
template <typename Node>
std::optional<std::array<float, 16>> scene_node_local_matrix(Engine& engine, const Node& node) {
    const auto& matrix = scene_node_record(engine, node).local_matrix;
    if (!matrix) return std::nullopt;
    std::array<float, 16> local{};
    std::copy_n(matrix->begin(), 16, local.begin());
    return local;
}
void keep_scene_node_local_matrix(Engine& engine, MeshHandle node, const std::array<float, 16>& local) {
    scene_node_record(engine, node).local_matrix = local;
}
[[maybe_unused]] void keep_scene_node_local_matrix(
    Engine& engine, const TransformNodeHandle& node, const std::array<float, 16>& local) {
    scene_node_record(engine, node).local_matrix.emplace(local.begin(), local.end());
}
void unlock_scene_node_local_matrix(Engine&, MeshHandle) {}
[[maybe_unused]] void unlock_scene_node_local_matrix(Engine& engine, const TransformNodeHandle& node) {
    scene_node_record(engine, node).local_matrix_locked = false;
}

template <typename Children, typename Child>
void remove_first_child_entry(Children& children, const Child& child) {
    const auto entry = std::find(
        children.begin(), children.end(), typename Children::value_type{child});
    if (entry != children.end()) children.erase(entry);
}

// The public \`children\` arrays setParent keeps in step with the link. A
// mesh's parent is in one of two tables, a transform node's in its own.
void leave_parent_children(Engine& engine, MeshHandle child) {
    const MeshRecord& record = scene_node_record(engine, child);
    if (TransformNodeRecord* parent = handle_find(engine.transform_nodes, record.transform_parent))
        remove_first_child_entry(parent->children, child);
    if (MeshRecord* parent = handle_find(engine.meshes, record.parent))
        remove_first_child_entry(parent->children, child);
}
${
    transformNodes
        ? `
void leave_parent_children(Engine& engine, const TransformNodeHandle& child) {
    const TransformNodeHandle old_parent = scene_node_record(engine, child).parent;
    if (is_scene_node(engine, old_parent))
        remove_first_child_entry(scene_node_record(engine, old_parent).children, child);
}
bool has_scene_node_parent(
    Engine& engine, const TransformNodeHandle& child, const TransformNodeHandle& parent) {
    return scene_node_record(engine, child).parent == parent;
}
void store_scene_node_parent(
    Engine& engine, const TransformNodeHandle& child, const TransformNodeHandle& parent) {
    set_transform_node_parent(engine, child, parent);
}`
        : ""
}
template <typename Child, typename Parent>
void move_child_entry(Engine& engine, const Child& child, const Parent& parent) {
    leave_parent_children(engine, child);
    if (!is_scene_node(engine, parent)) return;
    auto& children = scene_node_record(engine, parent).children;
    const typename std::remove_reference_t<decltype(children)>::value_type entry{child};
    if (std::find(children.begin(), children.end(), entry) == children.end())
        children.push_back(entry);
}

template <typename Parent>
bool has_scene_node_parent(const Engine& engine, MeshHandle child, const Parent& parent) {
    return mesh_parent_is(${recordAt("engine.meshes", "child")}, parent);
}
// The loader flattened an imported mesh's own parents into its record. The
// link setParent stores replaces them.
template <typename Parent>
void store_scene_node_parent(Engine& engine, MeshHandle child, const Parent& parent) {
    if constexpr (std::is_same_v<Parent, MeshHandle>)
        require_acyclic_mesh_parent(engine, child, parent);
    link_mesh_parent(engine, child, parent);
    MeshRecord& record = scene_node_record(engine, child);
    record.parent_world.reset();
    record.left_import_root = true;
    record.outer_position = Vec3d{};
    record.outer_rotation = Vec3d{};
    record.outer_scaling = {1, 1, 1};
    record.outer_has_rotation_quaternion = false;
}
`;
}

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
export function setParentHelpersCpp(
    context: LoweringContext,
    options: { transformNodes: boolean },
): string {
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
        `std::array<float, 16> scene_node_matrix_product(
    const std::array<float, 16>& left,
    const std::array<float, 16>& right) {
    std::array<float, 16> product{};
    mat4_multiply_into(product, 0, left, 0, right, 0);
    return product;
}`,
        adapters(options.transformNodes),
        applyLocal,
        setParent,
    ].join("\n\n");
}
