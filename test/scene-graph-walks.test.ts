import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { doctoredContext } from "./doctored-store.js";
import { cppFunction } from "./native-fixture.js";

/** Each walk of the scene graph is its pinned body: an edit of the pin moves the emission. */
const CORE = "src/scene/scene-core.ts";
const REMOVE = "src/scene/scene-remove.ts";
const TRANSFORM_NODE = "src/scene/transform-node.ts";
const POOL = "src/mesh/hierarchy-instance-pool.ts";

const emitted = (context: LoweringContext, signature: string): string =>
    cppFunction(
        new SceneLowerer(context).lowerCore({
            parenting: true,
            transformNodes: true,
            sceneNodeTransforms: true,
        }).source,
        signature,
    );
/** The emission before and after one edit of the pin. */
const edited = (
    module: string,
    needle: string,
    replacement: string,
    signature: string,
): readonly [string, string] => [
    emitted(new LoweringContext(), signature),
    emitted(doctoredContext(module, needle, replacement), signature),
];
const inOrder = (source: string, first: string, second: string): boolean => {
    const at = source.indexOf(first);
    return at >= 0 && at < source.indexOf(second);
};

test("addToScene links each child before it adds it, as the pin orders them", () => {
    const link = "set_scene_child_parent(*scene.engine, child, node);";
    const add = "add_scene_node(scene, child);";
    for (const signature of [
        "void add_scene_node(Scene& scene, MeshHandle node) {",
        "void add_scene_node(Scene& scene, const TransformNodeHandle& node) {",
    ]) {
        const [pinned, moved] = edited(
            CORE,
            `            (child as unknown as SceneNode).parent = entity as unknown as SceneNode;
            addToScene(scene, child as SceneEntity);`,
            `            addToScene(scene, child as SceneEntity);
            (child as unknown as SceneNode).parent = entity as unknown as SceneNode;`,
            signature,
        );
        assert.ok(inOrder(pinned, link, add));
        assert.ok(inOrder(moved, add, link));
    }
});

test("removeFromScene removes a mesh, then its children, as the pin orders them", () => {
    const self = "remove_mesh_from_scene(scene, mesh);";
    const children = "remove_mesh_children(scene, mesh);";
    const [pinned, moved] = edited(
        REMOVE,
        `        removeMeshFromScene(scene, entity as unknown as Mesh);
        _notifySceneChange(scene, entity, "removed");
        removeChildren(scene, entity as unknown as SceneNode);`,
        `        removeChildren(scene, entity as unknown as SceneNode);
        _notifySceneChange(scene, entity, "removed");
        removeMeshFromScene(scene, entity as unknown as Mesh);`,
        "void remove_from_scene(Scene& scene, MeshHandle mesh) {",
    );
    assert.ok(inOrder(pinned, self, children));
    assert.ok(inOrder(moved, children, self));
});

test("a removed mesh leaves the lists removeMeshFromScene names, in its order", () => {
    const [pinned, moved] = edited(
        REMOVE,
        "        scene._materialSwapQueue.splice(qi, 1);\n",
        "",
        "void remove_mesh_from_scene(",
    );
    const splice =
        "js::array_splice_one(scene.state->pbr_material_swap_queue, qi);";
    assert.ok(pinned.includes(splice));
    assert.ok(!moved.includes(splice));
});

test("a clone takes the name and the lanes the pin gives it", () => {
    for (const [record, signature] of [
        [
            "src",
            "TransformNodeHandle clone_transform_node(Engine& engine, const TransformNodeHandle& source, SceneNodeCopies& copies) {",
        ],
        [
            "mesh",
            "MeshHandle clone_mesh_node(Engine& engine, MeshHandle source, SceneNodeCopies& copies) {",
        ],
    ] as const) {
        const needle =
            record === "src"
                ? "createTransformNode(\n                  src.name + "
                : "name: mesh.name + ";
        const [pinned, moved] = edited(
            TRANSFORM_NODE,
            `${needle}"_clone"`,
            `${needle}"_copy"`,
            signature,
        );
        assert.ok(!pinned.includes('"_copy"'));
        assert.ok(moved.includes('"_copy"'));
    }
});

test("a clone lists each child copy after it links it, as the pin orders them", () => {
    const link = "link_cloned_child(engine, childClone, clone);";
    const list = ".children.push_back(childClone);";
    const [pinned, moved] = edited(
        TRANSFORM_NODE,
        `        childClone.parent = meshClone;
        meshClone.children.push(childClone);`,
        `        meshClone.children.push(childClone);
        childClone.parent = meshClone;`,
        "MeshHandle clone_mesh_node(Engine& engine, MeshHandle source, SceneNodeCopies& copies) {",
    );
    assert.ok(inOrder(pinned, link, list));
    assert.ok(inOrder(moved, list, link));
});

test("a hierarchy pool collects a mesh before the meshes under it, as the pin orders them", () => {
    const [pinned, moved] = edited(
        POOL,
        "for (let i = 0; i < kids.length; i++) {\n        const child",
        "for (let i = 1; i < kids.length; i++) {\n        const child",
        "void collect_hierarchy_meshes(Engine& engine, const MeshHandle& node, std::vector<MeshHandle>& meshes) {",
    );
    assert.ok(
        inOrder(
            pinned,
            "meshes.push_back(node);",
            "collect_hierarchy_meshes(engine, child, meshes);",
        ),
    );
    assert.match(moved, /i = static_cast<std::int64_t>\(1\.0\)/);
});
