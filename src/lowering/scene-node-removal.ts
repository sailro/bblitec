import ts from "typescript";
import { recordAt } from "../compiler/record-access.js";
import type { LoweringContext } from "./context.js";
import { lowerPinnedStatements } from "./pinned-body-lowerer.js";
import {
    collectionBinding,
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";

/** The non-mesh SceneNode removal tail and snapshot recursion, over retained handles. */
export function lowerSceneNodeRemoval(context: LoweringContext): string {
    const module = "src/scene/scene-remove.ts";
    const children = context.functionDeclaration(module, "removeChildren");
    const childBody = new PinnedNumericLowerer(children.file, {
        bindings: new Map<string, PinnedBinding>([
            ["scene", { cpp: "scene", type: "opaque" }],
            [
                "node.children",
                {
                    cpp: "scene_node_children(*scene.engine, node)",
                    type: "opaque",
                    materializeAlias: true,
                },
            ],
            [
                "kids?.length",
                { cpp: "static_cast<double>(kids.size())", type: "scalar" },
            ],
            // Removal walks a snapshot of the children.
            [
                "[...kids]",
                collectionBinding(
                    "js::array_from_iterable<SceneNodeHandle>(kids)",
                ),
            ],
        ]),
        calls: new Map([
            [
                "removeFromScene",
                (args) => `remove_from_scene(${args.join(", ")})`,
            ],
        ]),
    });
    const remove = context.functionDeclaration(module, "removeFromScene");
    const removeBody = new PinnedNumericLowerer(remove.file, {
        bindings: new Map<string, PinnedBinding>([
            ["scene", { cpp: "scene", type: "opaque" }],
            ["entity", { cpp: "node", type: "opaque" }],
        ]),
        calls: new Map([
            [
                "detachParent",
                (args) => `detach_scene_node_parent(*scene.engine, ${args[0]})`,
            ],
            [
                "removeChildren",
                (args) => `remove_scene_node_children(${args.join(", ")})`,
            ],
        ]),
    });
    // Scene-change subscription APIs are outside the admitted source surface.
    // Their hook is absent; retain the ordinary removal path.
    const changeGuard = remove.declaration.body!.statements[0]!;
    context.assertStatementShapes(
        changeGuard,
        [changeGuard],
        "if (_hasSceneChangeHook() && scene._sceneChanges && scene._sceneChanges.depth === 0) { _runSceneChange(scene, () => removeFromScene(scene, entity)); return; }",
        "Uninstalled scene-change removal hook",
    );
    if (!ts.isIfStatement(changeGuard))
        context.contractError(
            changeGuard,
            "Expected the scene-change hook guard.",
        );
    removeBody.bindLocal(changeGuard.expression, {
        cpp: "false",
        type: "bool",
        staticBoolean: false,
    });
    const removeStatements = remove.declaration.body!.statements.filter(
        (statement) =>
            !(
                ts.isExpressionStatement(statement) &&
                context.expressionMatchesShape(
                    statement.expression,
                    '_notifySceneChange(scene, entity, "removed")',
                )
            ),
    );
    // This specialization receives only TransformNode or synthetic root records;
    // native mesh dispatch uses the existing mesh retirement implementation.
    const absentFields = new Set([
        "entities",
        "_gpu",
        "material",
        "lightType",
        "fov",
        "nearPlane",
        "_shadowType",
        "_light",
    ]);
    for (const probe of context.findNodes(
        remove.declaration,
        (node): node is ts.BinaryExpression =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.InKeyword,
    )) {
        if (
            !ts.isStringLiteral(probe.left) ||
            !absentFields.has(probe.left.text) ||
            !ts.isIdentifier(probe.right) ||
            probe.right.text !== "entity"
        )
            context.contractError(
                probe,
                "Unrepresented SceneNode removal discriminator.",
            );
        removeBody.bindLocal(probe, {
            cpp: "false",
            type: "bool",
            staticBoolean: false,
        });
    }
    return `// ${context.provenance(module, "removeFromScene, removeChildren")}
namespace {
void detach_scene_node_parent(Engine& engine, const SceneNodeHandle& node) {
    std::visit([&](const auto& concrete) {
        using Handle = std::decay_t<decltype(concrete)>;
        if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
            set_transform_node_parent(engine, concrete, {});
        } else if constexpr (std::is_same_v<Handle, AssetHandle>) {
            set_transform_node_parent(engine, engine.assets.at(concrete.value).root_node, {});
        } else {
            throw std::runtime_error("Mesh parent detachment belongs to mesh removal.");
        }
    }, node);
}
void remove_scene_node_children(Scene& scene, const SceneNodeHandle& node) {
${lowerPinnedStatements(childBody, children.declaration.body!.statements)}
}
void remove_scene_graph_node(Scene& scene, const SceneNodeHandle& node) {
${lowerPinnedStatements(removeBody, removeStatements)}
}
}
void remove_from_scene(Scene& scene, const SceneNodeHandle& node) {
    require_scene_engine(scene);
    std::visit([&](const auto& concrete) {
        using Handle = std::decay_t<decltype(concrete)>;
        if constexpr (std::is_same_v<Handle, MeshHandle>) remove_from_scene(scene, concrete);
        else remove_scene_graph_node(scene, node);
    }, node);
}
`;
}

/** The scene's active camera an entity is: added, it becomes it; removed, it leaves it with its parent. */
export function lowerCameraMembership(context: LoweringContext): string {
    const assertArm = (
        module: string,
        name: string,
        guard: string,
        body: string,
    ): void => {
        const { declaration } = context.functionDeclaration(module, name);
        const [arm, ...others] = context.findNodes(
            declaration,
            (node): node is ts.IfStatement =>
                ts.isIfStatement(node) &&
                context.expressionMatchesShape(node.expression, guard),
        );
        if (!arm || others.length > 0 || !ts.isBlock(arm.thenStatement))
            context.contractError(
                declaration,
                `Expected ${name}'s camera arm.`,
            );
        context.assertStatementShapes(
            arm,
            arm.thenStatement.statements,
            body,
            `${name}'s camera arm`,
        );
    };
    const added = "src/scene/scene-core.ts";
    const removed = "src/scene/scene-remove.ts";
    assertArm(added, "addToScene", '"fov" in entity', "ctx.camera = entity;");
    assertArm(
        removed,
        "removeFromScene",
        '"fov" in entity && "nearPlane" in entity',
        "if (scene.camera === entity) { scene.camera = null; }",
    );
    return `// ${context.provenance(added, "addToScene")}
void add_to_scene(Scene& scene, CameraHandle camera) { scene.camera = camera; }
// ${context.provenance(removed, "removeFromScene, detachParent")}
void remove_from_scene(Scene& scene, CameraHandle camera) {
    require_scene_engine(scene);
    if (scene.camera == camera) scene.camera = {};
    ${recordAt("scene.engine->cameras", "camera")}.has_parent_world = false;
}
`;
}
