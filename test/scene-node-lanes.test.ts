import assert from "node:assert/strict";
import test from "node:test";
import { doubleLiteral, floatLiteral } from "../src/cpp-literals.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    optionalNativeFixtureTools,
    runSceneCoreFixture,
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
function runScripts(
    name: string,
    statements: string,
    features: Parameters<typeof runSceneCoreFixture>[2] = [],
): void {
    assert.match(
        runSceneCoreFixture(
            tools!,
            "scene-node-lanes-check",
            [...SCENE_NODE_FEATURES, ...features],
            {
                variant: name,
                flags: ["/O2"],
                files: {
                    "scene-node-lanes.hpp": `void run_script() {\n${statements}\n}\n`,
                },
            },
        ),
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

/** The pin's nodes the clone and scene walks run over. */
async function pinnedGraph() {
    const { createSceneNode, createSceneNodeFromMatrix } =
        await importPinnedModule<{
            createSceneNode(this: void, name: string, ...lanes: number[]): Node;
            createSceneNodeFromMatrix(
                this: void,
                name: string,
                matrix: readonly number[],
            ): Node;
        }>("scene/scene-node.js");
    const { initMeshTransform } = await importPinnedModule<{
        initMeshTransform(this: void, fields: object, ...lanes: number[]): Node;
    }>("mesh/mesh.js");
    const { cloneTransformNode } = await importPinnedModule<{
        cloneTransformNode(this: void, source: Node): Node;
    }>("scene/transform-node.js");
    return {
        createSceneNode,
        createSceneNodeFromMatrix,
        cloneTransformNode,
        mesh: (name: string, ...lanes: number[]): Node =>
            initMeshTransform({ name, children: [], _gpu: {} }, ...lanes),
    };
}

const cppNumbers = (values: ArrayLike<number>): string =>
    Array.from(values, doubleLiteral).join(", ");

/** `check_tree` over what the pin's tree holds, depth first. */
function sameTree(cppRoot: string, node: Node): string {
    const expected: string[] = [];
    const visit = (current: Node): void => {
        expected.push(
            `{${JSON.stringify(current.name)}, ${current.children.length}u, ${"_gpu" in current}, {${cppNumbers(current.worldMatrix)}}}`,
        );
        current.children.forEach(visit);
    };
    visit(node);
    return `check_tree(engine, ${cppRoot}, {${expected.join(",\n        ")}});`;
}

const SHEAR = [2, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1];

/** An import's root over a node, a raw-matrix node and a mesh with a child mesh of its own. */
async function pinnedImport() {
    const pin = await pinnedGraph();
    const root = pin.createSceneNode("__root__", 0, 0, 0, 0, 0, 0, 1, -1, 1, 1);
    const arm = pin.createSceneNode("arm", 1, 2, 3, 0, 0.6, 0, 0.8, 2, 2, 2);
    const hand = pin.createSceneNodeFromMatrix("hand", SHEAR);
    const body = pin.mesh("body", 4, 5, 6, 0, 0, 0, 1, 1, 1);
    const badge = pin.mesh("badge", 0, 1, 0, 0, 0, 0, 3, 1, 1);
    for (const [parent, child] of [
        [root, arm],
        [arm, hand],
        [hand, body],
        [body, badge],
    ] as const) {
        parent.children.push(child);
        child.parent = parent;
    }
    return { ...pin, root, arm, hand, body, badge };
}
const nativeImport = `    Engine engine;
    const TransformNodeHandle root = create_transform_node(engine, "__root__", {}, {0, 0, 0, 1}, {-1, 1, 1});
    const TransformNodeHandle arm = create_transform_node(engine, "arm", {1, 2, 3}, {0, 0.6f, 0, 0.8f}, {2, 2, 2});
    const TransformNodeHandle hand = create_transform_node(engine, "hand", {}, {0, 0, 0, 1}, {1, 1, 1});
    handle_at(engine.transform_nodes, hand).local_matrix = js::F32Array{${SHEAR.map(floatLiteral).join(", ")}};
    handle_at(engine.transform_nodes, hand).local_matrix_locked = true;
    const auto mesh = [&](const char* name, Vec3d position, Vec3 scaling) {
        MeshRecord record;
        record.name = name;
        record.position = position;
        record.scaling = scaling;
        record.geometry = store_geometry_record(engine, ModelGeometry{});
        return store_mesh_record(engine, std::move(record));
    };
    const MeshHandle body = mesh("body", {4, 5, 6}, {1, 1, 1});
    const MeshHandle badge = mesh("badge", {0, 1, 0}, {3, 1, 1});
    set_transform_node_parent(engine, arm, root);
    push_transform_node_child(engine, root, arm);
    set_transform_node_parent(engine, hand, arm);
    push_transform_node_child(engine, arm, hand);
    set_mesh_transform_parent(engine, body, hand);
    push_transform_node_child(engine, hand, body);
    set_mesh_transform_parent(engine, badge, body);
    push_mesh_child(engine, body, badge);
    {
        AssetRecord imported;
        imported.has_synthetic_root = true;
        imported.root_node = root;
        imported.nodes = {arm, hand};
        imported.meshes = {body, badge};
        engine.assets.push_back(std::move(imported));
    }
    const AssetHandle asset{0};
`;

test(
    "a node, a mesh and an import clone with every node below them as the pin's cloneTransformNode does",
    { skip: !tools },
    async () => {
        const pin = await pinnedImport();
        const clones = {
            node: pin.cloneTransformNode(pin.arm),
            mesh: pin.cloneTransformNode(pin.body),
            root: pin.cloneTransformNode(pin.root),
        };
        clones.root.position.set(10, 0, 0);
        runScripts(
            "clone",
            `${nativeImport}
    ${sameTree("clone_scene_node(engine, arm)", clones.node)}
    const SceneNodeHandle body_clone = clone_scene_node(engine, body);
    ${sameTree("body_clone", clones.mesh)}
    const MeshHandle copied = std::get<MeshHandle>(body_clone);
    if (handle_at(engine.meshes, copied).geometry != handle_at(engine.meshes, body).geometry ||
        engine.geometries[handle_at(engine.meshes, body).geometry].owners != 3)
        fail("the clones share the source's geometry");
    const AssetHandle root_clone = std::get<AssetHandle>(clone_scene_node(engine, asset));
    set_transform_node_position(engine, handle_at(engine.assets, root_clone).root_node, {10, 0, 0});
    ${sameTree("handle_at(engine.assets, root_clone).root_node", clones.root)}
    if (handle_at(engine.assets, root_clone).meshes.size() != 2 || handle_at(engine.assets, root_clone).nodes.size() != 2)
        fail("the clone lists its own nodes");
    handle_at(engine.meshes, body).name = "gone";
    handle_at(engine.meshes, body).retired = true;
    std::string refusal;
    try { static_cast<void>(clone_scene_node(engine, body)); } catch (const std::runtime_error& error) { refusal = error.what(); }
    same_name(refusal, "Mesh \\"gone\\" cannot be cloned: it was disposed when it left its last scene.");`,
        );
    },
);

test(
    "a clone reads the baked animation its source drives, as the pin's shared mesh.vat does",
    { skip: !tools },
    async () => {
        const pin = await pinnedGraph();
        const vat = await importPinnedModule<{
            attachVat(
                this: void,
                engine: object,
                mesh: Node,
                baked: object,
            ): { play(clip: string): void; update(seconds: number): void };
            setVatTime(
                this: void,
                engine: object,
                mesh: Node,
                seconds: number,
            ): void;
        }>("vat/vat-baker.js");
        // The pin's own settings buffers, written through a device that keeps their bytes.
        const buffers = new Map<object, Uint8Array>();
        const engine = {
            _device: {
                createBuffer: ({ size }: { size: number }): object => {
                    const buffer = { destroy() {} };
                    buffers.set(buffer, new Uint8Array(size));
                    return buffer;
                },
                queue: {
                    writeBuffer(
                        buffer: object,
                        at: number,
                        data: ArrayBuffer | Float32Array,
                        offset = 0,
                        size = data.byteLength,
                    ): void {
                        const bytes =
                            data instanceof ArrayBuffer
                                ? new Uint8Array(data, offset, size)
                                : new Uint8Array(
                                      data.buffer,
                                      data.byteOffset,
                                      size,
                                  );
                        buffers.get(buffer)!.set(bytes, at);
                    },
                },
            },
        };
        const source = Object.assign(
            pin.mesh("source", 0, 0, 0, 0, 0, 0, 1, 1, 1),
            {
                skeleton: {
                    _skinBuffers: {},
                    boneTexture: { destroy() {} },
                    jointsBuffer: { destroy() {} },
                    weightsBuffer: { destroy() {} },
                },
            },
        );
        const usage = globalThis as { GPUBufferUsage?: object };
        usage.GPUBufferUsage ??= { UNIFORM: 64, COPY_DST: 8 };
        const handle = vat.attachVat(engine, source, {
            boneCount: 1,
            frameCount: 8,
            clips: {
                walk: { fromRow: 3, frameCount: 5, fps: 30 },
                run: { fromRow: 1, frameCount: 2, fps: 24 },
            },
            _textureResource: {},
        });
        const clone = pin.cloneTransformNode(source) as Node & {
            vat: { settingsBuffer: object };
        };
        const settings = (): string =>
            Array.from(
                new Float32Array(
                    buffers.get(clone.vat.settingsBuffer)!.slice().buffer,
                ),
                floatLiteral,
            ).join(", ");
        const states: string[] = [settings()];
        handle.play("run");
        states.push(settings());
        handle.update(0.25);
        states.push(settings());
        vat.setVatTime(engine, source, 2.5);
        states.push(settings());
        runScripts(
            "shared-vat",
            `    Engine engine;
    VatBakeRecord bake;
    bake.bone_count = 1;
    bake.frame_count = 8;
    bake.clips = {{"walk", 3, 5, 30}, {"run", 1, 2, 24}};
    engine.vat_bakes.push_back(std::move(bake));
    const MeshHandle source = std::get<MeshHandle>(make_mesh(engine));
    handle_at(engine.meshes, source).geometry = store_geometry_record(engine, ModelGeometry{});
    handle_at(engine.meshes, source).skinned = true;
    const VatHandle handle = attach_vat(engine, source, VatBake{0}, js::Nullable<std::string>{std::string("walk")});
    const MeshHandle clone = std::get<MeshHandle>(clone_scene_node(engine, source));
    const auto settings = [&](std::array<float, 8> expected, const char* what) {
        for (std::size_t lane = 0; lane < expected.size(); ++lane)
            near(handle_at(engine.meshes, clone).vat->settings[lane], expected[lane], what);
    };
    settings({${states[0]!}}, "attached");
    vat_play(engine, handle, "run", {}, {});
    settings({${states[1]!}}, "played");
    vat_update(engine, handle, 0.25);
    settings({${states[2]!}}, "updated");
    set_vat_time(engine, source, 2.5);
    settings({${states[3]!}}, "timed");
    handle_at(engine.meshes, source).retired = true;
    handle_at(engine.meshes, source).vat.reset();
    vat_play(engine, handle, "walk", {}, {});
    near(handle_at(engine.meshes, clone).vat->settings[0], 3, "driven after its source is gone");`,
            ["mesh:vat", "mesh:vat-time"],
        );
    },
);

test(
    "adding an import whose child was reparented adds every mesh once, as the pin's walk of its nodes does",
    { skip: !tools },
    async () => {
        const pin = await pinnedImport();
        const { setParent } = await importPinnedModule<{
            setParent(this: void, child: Node, parent: Node | null): void;
        }>("scene/set-parent.js");
        // The badge leaves the import, the body moves under its root node.
        const outside = pin.createSceneNode("outside");
        setParent(pin.badge, outside);
        setParent(pin.body, pin.root);
        const order: string[] = [];
        const walk = (node: Node): void => {
            if ("_gpu" in node) order.push(node.name);
            node.children.forEach(walk);
        };
        walk(pin.root);
        const names = (scene: string): string =>
            `[&] { std::string names; for (const MeshHandle mesh : ${scene}) names += handle_at(engine.meshes, mesh).name + ","; return names; }()`;
        const flat = `
    Engine flat;
    const auto loaded = [&](const char* name) {
        MeshRecord record;
        record.name = name;
        record.parent_world = std::array<float, 16>{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        return store_mesh_record(flat, std::move(record));
    };
    const MeshHandle first = loaded("first"), second = loaded("second"), third = loaded("third");
    AssetRecord flattened;
    flattened.meshes = {first, second, third};
    flat.assets.push_back(std::move(flattened));
    set_mesh_parent(flat, second, first);
    set_mesh_parent(flat, third, create_transform_node(flat, "outside", {}, {0, 0, 0, 1}, {1, 1, 1}));
    Scene flat_scene;
    flat_scene.engine = &flat;
    add_to_scene(flat_scene, AssetHandle{0});
    if (!std::ranges::equal(flat_scene.meshes, std::array{first, second}))
        fail("a flattened import adds the tree setParent left it");`;
        runScripts(
            "add-to-scene",
            `${nativeImport}
    set_mesh_parent(engine, badge, create_transform_node(engine, "outside", {}, {0, 0, 0, 1}, {1, 1, 1}));
    set_mesh_parent(engine, body, root);
    Scene scene;
    scene.engine = &engine;
    add_to_scene(scene, asset);
    same_name(${names("scene.meshes")}, ${JSON.stringify(order.map((name) => `${name},`).join(""))});
${flat}`,
        );
    },
);

test(
    "a hierarchy pool instances the meshes of its import's tree, as the pin's collectMeshes lists them",
    { skip: !tools },
    async () => {
        const pin = await pinnedImport();
        const { setParent } = await importPinnedModule<{
            setParent(this: void, child: Node, parent: Node | null): void;
        }>("scene/set-parent.js");
        const { createHierarchyInstancePool } = await importPinnedModule<{
            createHierarchyInstancePool(
                this: void,
                root: Node,
                capacity: number,
            ): { meshes: Node[] };
        }>("mesh/hierarchy-instance-pool.js");
        for (const mesh of [pin.body, pin.badge])
            Object.assign(mesh, { material: {} });
        const added = Object.assign(
            pin.mesh("added", 0, 0, 0, 0, 0, 0, 1, 1, 1),
            {
                material: {},
            },
        );
        setParent(added, pin.arm);
        setParent(pin.badge, pin.createSceneNode("outside"));
        const pool = createHierarchyInstancePool(pin.root, 2);
        runScripts(
            "pool",
            `${nativeImport}
    const MeshHandle added = mesh("added", {}, {1, 1, 1});
    set_mesh_parent(engine, added, arm);
    set_mesh_parent(engine, badge, create_transform_node(engine, "outside", {}, {0, 0, 0, 1}, {1, 1, 1}));
    const HierarchyInstancePoolHandle pool = create_hierarchy_instance_pool(engine, asset, 2);
    std::string names;
    for (const MeshHandle pooled : engine.hierarchy_instance_pools[pool.value].meshes)
        names += handle_at(engine.meshes, pooled).name + ",";
    same_name(names, ${JSON.stringify(pool.meshes.map(({ name }) => `${name},`).join(""))});`,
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
