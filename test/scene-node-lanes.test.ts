import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { doubleLiteral, floatLiteral } from "../src/cpp-literals.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

/**
 * A scene node's transform lanes and `setParent`, for a mesh and for a
 * transform node, against the pin's own scene nodes: the same writes run on
 * both sides, and every lane read and world matrix is compared.
 */

interface Lane {
    x: number;
    y: number;
    z: number;
    w?: number;
    set(...values: number[]): void;
}
interface Node {
    name: string;
    position: Lane;
    rotation: Lane;
    rotationQuaternion: Lane;
    scaling: Lane;
    worldMatrix: ArrayLike<number>;
    parent: Node | null;
    children: Node[];
}
const LANES = {
    position: { native: "position", type: "Vec3d", axes: ["x", "y", "z"] },
    rotation: { native: "rotation", type: "Vec3", axes: ["x", "y", "z"] },
    rotationQuaternion: {
        native: "rotation_quaternion",
        type: "Vec4",
        axes: ["x", "y", "z", "w"],
    },
    scaling: { native: "scaling", type: "Vec3", axes: ["x", "y", "z"] },
} as const;
type LaneName = keyof typeof LANES;

const laneLiteral = (lane: LaneName, value: number): string =>
    LANES[lane].type === "Vec3d" ? doubleLiteral(value) : floatLiteral(value);

/** One program over the pin's nodes and, as C++ statements, over the records. */
class Script {
    public readonly lines: string[] = [];
    private readonly nodes = new Map<string, Node>();
    public constructor(
        private readonly create: (name: string) => Node,
        private readonly setParent: (child: Node, parent: Node | null) => void,
    ) {}

    public node(name: string, kind: "mesh" | "node"): this {
        this.nodes.set(name, this.create(name));
        this.lines.push(
            `const SceneNodeHandle ${name} = make_${kind}(engine);`,
        );
        return this;
    }

    public set(name: string, lane: LaneName, ...values: number[]): this {
        this.nodes.get(name)![lane].set(...values);
        const { native, type } = LANES[lane];
        this.lines.push(
            `set_scene_node_${native}(engine, ${name}, ${type}{${values.map((value) => laneLiteral(lane, value)).join(", ")}});`,
        );
        return this;
    }

    public component(
        name: string,
        lane: LaneName,
        axis: "x" | "y" | "z" | "w",
        value: number,
    ): this {
        this.nodes.get(name)![lane][axis] = value;
        this.lines.push(
            `set_scene_node_${LANES[lane].native}_component(engine, ${name}, ${"xyzw".indexOf(axis)}u, ${laneLiteral(lane, value)});`,
        );
        return this;
    }

    public reparent(child: string, parent?: string): this {
        this.setParent(
            this.nodes.get(child)!,
            parent === undefined ? null : this.nodes.get(parent)!,
        );
        this.lines.push(
            `reparent(engine, ${child}, ${parent === undefined ? "nullptr" : `&${parent}`});`,
        );
        return this;
    }

    /** Every lane of a node, and its world, are the pin's. */
    public check(name: string, what: string): this {
        const node = this.nodes.get(name)!;
        for (const [lane, { native, axes }] of Object.entries(LANES))
            for (const axis of axes)
                this.lines.push(
                    `near(scene_node_${native}(engine, ${name}).${axis}, ${doubleLiteral(node[lane as LaneName][axis]!)}, ${JSON.stringify(`${what}: ${name}.${lane}.${axis}`)});`,
                );
        this.lines.push(
            `same_world(world_of(engine, ${name}), {${Array.from(node.worldMatrix, doubleLiteral).join(", ")}}, ${JSON.stringify(`${what}: ${name}.worldMatrix`)});`,
        );
        return this;
    }

    public get cpp(): string {
        return `    {\n        Engine engine;\n        ${this.lines.join("\n        ")}\n    }`;
    }
}

const tools = optionalNativeFixtureTools(false);
const SCENE_NODE_FEATURES = [
    "camera:free",
    "renderer:scene",
    "mesh:parenting",
    "mesh:transform-node",
    "scene:node-transforms",
] as const;

/** Runs the scripts over the scene core a scene of these features generates. */
function runScripts(name: string, statements: string): void {
    const folder = resolve("artifacts/scene-node-lanes-check", name);
    rmSync(join(folder, "upstream"), { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    emitUpstreamGenerated(folder, [...SCENE_NODE_FEATURES]);
    assert.match(
        runNativeFixture(tools!, "scene-node-lanes-check", {
            variant: name,
            flags: ["/O2", "/DSDL_STATIC_LIB"],
            files: {
                "scene-node-lanes.hpp": `void run_script() {\n${statements}\n}\n`,
            },
            includes: [
                join(folder, "upstream/include"),
                join(folder, "upstream/src"),
            ],
            // The engine factory's unit needs the platform layer.
            sources: [
                "native/src/pal_gpu_shared.cpp",
                "native/src/pal_gpu_images.cpp",
                ...readdirSync(join(folder, "upstream/src"))
                    .filter(
                        (unit) =>
                            unit.endsWith(".cpp") && unit !== "engine.cpp",
                    )
                    .map((unit) => join(folder, "upstream/src", unit)),
            ],
        }),
        /scene-node-lanes-check: ok/,
    );
}

async function scripts(
    write: (script: Script, kind: "mesh" | "node") => void,
): Promise<string> {
    const { createSceneNode } = await importPinnedModule<{
        createSceneNode(this: void, name: string): Node;
    }>("scene/scene-node.js");
    const { setParent } = await importPinnedModule<{
        setParent(this: void, child: Node, parent: Node | null): void;
    }>("scene/set-parent.js");
    return (["mesh", "node"] as const)
        .map((kind) => {
            const script = new Script(createSceneNode, setParent);
            write(script, kind);
            return script.cpp;
        })
        .join("\n");
}

test(
    "Euler and quaternion writes of a scene node read and compose as the pin's proxy does",
    { skip: !tools },
    async () => {
        runScripts(
            "rotation",
            await scripts((script, kind) =>
                script
                    .node("node", kind)
                    .set("node", "rotation", 0.1, 0.2, 0.3)
                    .check("node", "Euler write")
                    .set("node", "rotationQuaternion", 0, 1, 0, 0)
                    .check("node", "quaternion write")
                    .set("node", "rotation", 0.4, -0.5, 0.6)
                    .check("node", "Euler write after a quaternion")
                    .component("node", "rotationQuaternion", "w", 0.25)
                    .check("node", "quaternion component after an Euler write")
                    .set("node", "rotationQuaternion", 0.36, 0.48, 0, 0.8)
                    .component("node", "rotation", "z", 0.75)
                    .check("node", "Euler component after a quaternion write"),
            ),
        );
    },
);

test(
    "setParent keeps a child's world exactly, shear included, until a transform write",
    { skip: !tools },
    async () => {
        runScripts(
            "set-parent",
            await scripts((script, kind) =>
                script
                    .node("stretched", "node")
                    .node("child", kind)
                    .node("flat", "node")
                    .set("stretched", "rotation", 0, 0, Math.PI / 4)
                    .set("stretched", "scaling", 3, 1, 1)
                    .set("stretched", "position", 1, 2, 3)
                    .set("child", "position", 5, -1, 2)
                    .set("child", "rotation", 0.3, 0, 0.2)
                    .check("child", "before setParent")
                    .reparent("child", "stretched")
                    .check("child", "under a rotated, stretched parent")
                    .set("stretched", "rotation", 0.2, 0, 0)
                    .check("child", "after its parent turned")
                    .reparent("child")
                    .check("child", "detached with its shear")
                    .component("child", "position", "x", 7)
                    .check("child", "after a write gave the lanes control")
                    .reparent("child", "stretched")
                    .set("flat", "scaling", 1, 0, 1)
                    .reparent("child", "flat")
                    .check("child", "under a singular parent")
                    .component("child", "scaling", "y", 2)
                    .check("child", "after a scaling write"),
            ),
        );
    },
);

test(
    "a cloned import names each of its nodes as the pin's cloneTransformNode does",
    { skip: !tools },
    async () => {
        const { createSceneNode, createSceneNodeFromMatrix } =
            await importPinnedModule<{
                createSceneNode(this: void, name: string): Node;
                createSceneNodeFromMatrix(
                    this: void,
                    name: string,
                    matrix: readonly number[],
                ): Node;
            }>("scene/scene-node.js");
        const { cloneTransformNode } = await importPinnedModule<{
            cloneTransformNode(this: void, source: Node): Node;
        }>("scene/transform-node.js");
        const matrix = [2, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1];
        const root = createSceneNode("__root__");
        const arm = createSceneNode("arm");
        const hand = createSceneNodeFromMatrix("hand", matrix);
        root.children.push(arm);
        arm.children.push(hand);
        const clone = cloneTransformNode(root);
        const clonedArm = clone.children[0]!;
        const clonedHand = clonedArm.children[0]!;
        runScripts(
            "clone-names",
            `    Engine engine;
    const TransformNodeHandle root = std::get<TransformNodeHandle>(make_node(engine));
    const TransformNodeHandle arm = std::get<TransformNodeHandle>(make_node(engine));
    const TransformNodeHandle hand = std::get<TransformNodeHandle>(make_node(engine));
    handle_at(engine.transform_nodes, root).name = "__root__";
    handle_at(engine.transform_nodes, arm).name = "arm";
    handle_at(engine.transform_nodes, hand).name = "hand";
    handle_at(engine.transform_nodes, hand).local_matrix = js::F32Array{${matrix.map(floatLiteral).join(", ")}};
    handle_at(engine.transform_nodes, hand).local_matrix_locked = true;
    set_transform_node_parent(engine, arm, root);
    push_transform_node_child(engine, root, arm);
    set_transform_node_parent(engine, hand, arm);
    push_transform_node_child(engine, arm, hand);
    AssetRecord imported;
    imported.root_node = root;
    imported.nodes = {arm, hand};
    engine.assets.push_back(std::move(imported));
    const AssetHandle clone = clone_asset_root(engine, AssetHandle{0});
    const AssetRecord& copy = handle_at(engine.assets, clone);
    same_name(handle_at(engine.transform_nodes, copy.root_node).name, ${JSON.stringify(clone.name)});
    same_name(handle_at(engine.transform_nodes, copy.nodes[0]).name, ${JSON.stringify(clonedArm.name)});
    same_name(handle_at(engine.transform_nodes, copy.nodes[1]).name, ${JSON.stringify(clonedHand.name)});
    same_world(world_of(engine, copy.nodes[1]), {${Array.from(clonedHand.worldMatrix, doubleLiteral).join(", ")}}, "cloned matrix node");`,
        );
    },
);

test(
    "a scene node handle whose record another one replaced is refused, not read as the later one",
    { skip: !tools },
    () => {
        runScripts(
            "stale-handle",
            `    Engine engine;
    const auto stale = [&](const SceneNodeHandle& node, auto& record) {
        (void)scene_node_visibility(engine, node);
        ++record.generation;
        refused([&] { (void)scene_node_visibility(engine, node); }, "visibility");
        refused([&] { (void)SceneNodeChildrenView(engine, node).size(); }, "children");
    };
    const SceneNodeHandle mesh = make_mesh(engine);
    stale(mesh, engine.meshes[0]);
    refused([&] { (void)scene_node_thin_instance_pool(engine, mesh); }, "thin instances");
    const SceneNodeHandle node = make_node(engine);
    stale(node, engine.transform_nodes[0]);
    // An import whose root node was retired.
    AssetRecord imported;
    imported.root_node = std::get<TransformNodeHandle>(make_node(engine));
    engine.assets.push_back(std::move(imported));
    stale(AssetHandle{0}, engine.transform_nodes[1]);`,
        );
    },
);
