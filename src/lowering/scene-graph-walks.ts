/**
 * The scene-graph walks of the pin over native records: `addToScene` and
 * `removeFromScene` for a mesh and a transform node, `cloneTransformNode`
 * with `cloneMeshNode`, and the hierarchy pool's `collectMeshes`. Each body
 * runs in its own pinned order; what an arm spells is the native storage a
 * pinned statement lands on.
 */
import ts from "typescript";
import { recordAt } from "../compiler/record-access.js";
import type { LoweringContext } from "./context.js";
import {
    absentBinding,
    collectionBinding,
    type PinnedBinding,
    type PinnedCallSpelling,
    type PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";
import { answered, erased, lowerPinnedArms } from "./pinned-statement-arms.js";

const CORE = "src/scene/scene-core.ts";
const REMOVE = "src/scene/scene-remove.ts";
const TRANSFORM_NODE = "src/scene/transform-node.ts";
const POOL = "src/mesh/hierarchy-instance-pool.ts";

const opaque = (cpp: string, absentCpp?: string): PinnedBinding => ({
    cpp,
    type: "opaque",
    ...(absentCpp === undefined ? {} : { absentCpp }),
});
const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
const text = (cpp: string): PinnedBinding => ({ cpp, type: "string" });

/** A traversal list read through a pinned local of its name. */
const children = (name: string, cpp: string): [string, PinnedBinding][] => [
    [name, collectionBinding(cpp)],
    [`${name}?.length`, scalar(`static_cast<double>(${cpp}.size())`)],
];

const ADD_HOOK =
    "_sceneChangeHook && scene._sceneChanges && scene._sceneChanges.depth === 0";
const IS_MESH = '"_gpu" in entity && "material" in entity';
/** Its parent write runs the concrete setter; none is reached without parents. */
const CHILD_PARENT =
    "(child as unknown as SceneNode).parent = entity as unknown as SceneNode;";

/**
 * `addToScene` for a mesh or a transform node. `joinMaterialGroup` files the
 * mesh with the native material groups; a mesh without mesh children in the
 * program has no list to walk.
 */
function addToScene(
    context: LoweringContext,
    kind: "mesh" | "transform-node",
    options: { walksChildren: boolean; join: readonly string[] },
): string {
    const { declaration } = context.functionDeclaration(CORE, "addToScene");
    const mesh = kind === "mesh";
    const kids = "const kids = (entity as unknown as SceneNode).children;";
    const list = `${recordAt(mesh ? "scene.engine->meshes" : "scene.engine->transform_nodes", "node")}.children`;
    return lowerPinnedArms(context, declaration, declaration.body!.statements, {
        bindings: [
            ["scene", opaque("scene")],
            ["entity", opaque("node")],
            ...children("kids", list),
        ],
        calls: [
            [
                "addToScene",
                ([scene, child]) => `add_scene_node(${scene}, ${child})`,
            ],
        ],
        settled: {
            [ADD_HOOK]: false,
            '"entities" in entity': false,
            [IS_MESH]: mesh,
            ...(mesh
                ? {}
                : {
                      '"lightType" in entity': false,
                      '"fov" in entity': false,
                  }),
            ...(options.walksChildren ? {} : { "kids?.length": false }),
        },
        arms: [
            erased("const ctx = scene as SceneContext;"),
            erased('_notifySceneChange(ctx, entity, "added");'),
            erased(kids),
            ...(mesh
                ? [
                      erased("const mesh = entity as unknown as Mesh;"),
                      answered(
                          "registerMeshScene(ctx, mesh);",
                          "register_mesh_material_scene(scene, node);",
                      ),
                      answered(
                          "ctx.meshes.push(mesh);",
                          "scene.meshes.push_back(node);",
                      ),
                      answered(
                          "joinMaterialGroup(ctx, mesh);",
                          ...options.join,
                      ),
                      // The material setter's own publication covers a
                      // mesh entering the scene.
                      erased("ctx._meshMaterialChange?.(mesh, mesh.material);"),
                  ]
                : []),
            ...(options.walksChildren
                ? [
                      answered(
                          CHILD_PARENT,
                          "set_scene_child_parent(*scene.engine, child, node);",
                      ),
                  ]
                : []),
        ],
    });
}

/** `addToScene` for a mesh, before the arms of the other entity kinds. */
export function lowerAddMeshToScene(
    context: LoweringContext,
    options: { parenting: boolean; join: readonly string[] },
): string {
    return `${
        options.parenting
            ? `namespace {
void add_scene_node(Scene& scene, MeshHandle node);
void set_scene_child_parent(Engine& engine, MeshHandle child, MeshHandle parent) {
    set_mesh_transform_parent(engine, child, parent);
}
`
            : "namespace {\n"
    }// ${context.provenance(CORE, "addToScene")}
void add_scene_node(Scene& scene, MeshHandle node) {
${addToScene(context, "mesh", { walksChildren: options.parenting, join: options.join })}
}
} // namespace
void add_to_scene(Scene& scene, MeshHandle mesh) {
    require_scene_engine(scene);
    add_scene_node(scene, mesh);
}
`;
}

/** The same walk over a transform node, whose list mixes both kinds. */
export function lowerAddTransformNodeToScene(context: LoweringContext): string {
    return `namespace {
void add_scene_node(Scene& scene, const TransformNodeHandle& node);
void add_scene_node(Scene& scene, const TransformNodeChild& node) {
    std::visit([&](const auto& concrete) { add_scene_node(scene, concrete); }, node);
}
void set_scene_child_parent(Engine& engine, const TransformNodeChild& child, const TransformNodeHandle& parent) {
    if (const auto* mesh = std::get_if<MeshHandle>(&child)) set_mesh_transform_parent(engine, *mesh, parent);
    else set_transform_node_parent(engine, std::get<TransformNodeHandle>(child), parent);
}
// ${context.provenance(CORE, "addToScene")}
void add_scene_node(Scene& scene, const TransformNodeHandle& node) {
${addToScene(context, "transform-node", { walksChildren: true, join: [] })}
}
} // namespace
`;
}

/** The removal's own list edits, over \`js::array_index_of\` and one splice. */
const SPLICED: readonly (readonly [string, PinnedCallSpelling])[] = [
    [
        "scene.meshes.indexOf",
        ([mesh]) => `js::array_index_of(scene.meshes, ${mesh})`,
    ],
    [
        "scene.meshes.splice",
        ([index]) => `js::array_splice_one(scene.meshes, ${index})`,
    ],
    [
        "scene._materialSwapQueue.indexOf",
        ([mesh]) =>
            `js::array_index_of(scene.state->pbr_material_swap_queue, ${mesh})`,
    ],
    [
        "scene._materialSwapQueue.splice",
        ([index]) =>
            `js::array_splice_one(scene.state->pbr_material_swap_queue, ${index})`,
    ],
];

/**
 * `removeFromScene` for a mesh: `removeMeshFromScene`, then a snapshot of its
 * children. The mesh's renderables are the scene's material outputs, which
 * own their GPU objects, so the teardown the pin collects and defers is
 * theirs; `retire_mesh_record` stands for `disposeMeshGpu`.
 */
export function lowerRemoveMeshFromScene(
    context: LoweringContext,
    options: { nodeMaterials: boolean; thinBindings: boolean },
): string {
    const removal = context.functionDeclaration(
        REMOVE,
        "removeMeshFromScene",
    ).declaration;
    const removeMesh = lowerPinnedArms(
        context,
        removal,
        removal.body!.statements,
        {
            bindings: [
                ["scene", opaque("scene")],
                ["mesh", opaque("mesh")],
                [
                    "scene._renderableVersion",
                    scalar("scene.render_topology_version"),
                ],
            ],
            calls: SPLICED,
            settled: {
                fns: false,
                "teardown.length": false,
            },
            arms: [
                erased("scene._meshMaterialChange?.(mesh);"),
                // Each task's `_removeMesh` with its built-entry removal.
                // Native rows also own explicit task meshes that were never
                // scene members, whose draw list moves without the scene's.
                answered(
                    `for (const task of scene._frameGraph._tasks) {
                        task._removeMesh?.(mesh);
                    }`,
                    "if (remove_mesh_from_scene_tasks(engine, scene, mesh)) ++engine.draw_list_epoch;",
                ),
                erased(
                    `for (const task of scene._frameGraph._tasks) {
                        if ("_renderables" in (task as object)) {
                            _removeMeshFromRenderTask(task as RenderTaskBase, mesh);
                        }
                    }`,
                ),
                erased("const fns = scene._meshDisposables.get(mesh);"),
                erased("const teardown: (() => void)[] = [];"),
                answered(
                    "const i = scene._renderables.findIndex((r) => r.mesh === mesh);",
                    "const bool drawn = std::erase_if(scene.state->material_outputs, [mesh](const auto& output) { return output->mesh == mesh; }) != 0;",
                ),
                answered(
                    `if (i >= 0) {
                        scene._renderables.splice(i, 1);
                        didMutate = true;
                    }`,
                    "if (drawn) didMutate = true;",
                ),
                answered(
                    `for (const group of scene._groups.values()) {
                        const gi = group.indexOf(mesh);
                        if (gi >= 0) {
                            group.splice(gi, 1);
                        }
                        const o = group.o;
                        if (o) {
                            for (let oi = o.length; oi--;) {
                                if (o[oi]!.mesh === mesh) {
                                    o.splice(oi, 1);
                                }
                            }
                        }
                    }`,
                    ...(options.nodeMaterials
                        ? [
                              "for (const auto& group : scene.state->node_material_groups) erase_first_mesh(group->meshes, mesh);",
                          ]
                        : []),
                    "if (scene.state->source_material_groups) {",
                    "    for (const auto& [builder, group] : *scene.state->source_material_groups) {",
                    "        if (!group) continue;",
                    "        erase_first_mesh(group->meshes, mesh);",
                    "        std::erase_if(group->outputs, [mesh](const auto& output) { return output->mesh == mesh; });",
                    "    }",
                    "}",
                ),
                erased("scene._runtimeBuilds?.remove(mesh);"),
                answered(
                    "mesh.parent = null;",
                    "clear_mesh_parent(engine, mesh);",
                ),
                answered(
                    `if (unregisterMeshScene(scene, mesh)) {
                        teardown.push(() => disposeMeshGpu(mesh));
                    }`,
                    `if (unregister_mesh_material_scene(scene, mesh)) retire_mesh_record(engine, mesh${options.thinBindings ? ", dispose_thin_instance_gpu" : ""});`,
                ),
            ],
        },
    );
    const remove = context.functionDeclaration(
        REMOVE,
        "removeFromScene",
    ).declaration;
    const walk = context.functionDeclaration(
        REMOVE,
        "removeChildren",
    ).declaration;
    return `namespace {
// ${context.provenance(REMOVE, "removeMeshFromScene")}
void remove_mesh_from_scene(Scene& scene, MeshHandle mesh) {
    Engine& engine = *scene.engine;
${removeMesh}
}
// ${context.provenance(REMOVE, "removeChildren")}
void remove_mesh_children(Scene& scene, MeshHandle node) {
${lowerPinnedArms(context, walk, walk.body!.statements, {
    bindings: [
        ["scene", opaque("scene")],
        ...children(
            "kids",
            `${recordAt("scene.engine->meshes", "node")}.children`,
        ),
        // The walk's own copy, since each removal may edit the list.
        [
            "[...kids]",
            collectionBinding(
                `std::vector<MeshHandle>(${recordAt("scene.engine->meshes", "node")}.children)`,
            ),
        ],
    ],
    calls: [
        [
            "removeFromScene",
            ([scene, child]) => `remove_from_scene(${scene}, ${child})`,
        ],
    ],
    arms: [erased("const kids = node.children;")],
})}
}
} // namespace

// ${context.provenance(REMOVE, "removeFromScene")}
void remove_from_scene(Scene& scene, MeshHandle mesh) {
    require_scene_engine(scene);
    // A disposed mesh whose slot another mesh took: removing it again
    // changes nothing upstream.
    if (!mesh_handle_current(*scene.engine, mesh)) return;
${lowerPinnedArms(
    context,
    remove,
    // Its container arm and the tail the other node kinds share end apart.
    remove.body!.statements.slice(0, 3),
    {
        bindings: [
            ["scene", opaque("scene")],
            ["entity", opaque("mesh")],
        ],
        calls: [
            [
                "removeMeshFromScene",
                (args) => `remove_mesh_from_scene(${args.join(", ")})`,
            ],
            [
                "removeChildren",
                (args) => `remove_mesh_children(${args.join(", ")})`,
            ],
        ],
        settled: {
            "_hasSceneChangeHook() && scene._sceneChanges && scene._sceneChanges.depth === 0": false,
            '"entities" in entity': false,
            [IS_MESH]: true,
        },
        arms: [erased('_notifySceneChange(scene, entity, "removed");')],
    },
)}
}
`;
}

/** The recursion both clones share, over the source's list as it stood. */
function cloneChildren(
    source: { readonly pinned: string; readonly children: string },
    clone: { readonly pinned: string; readonly records: string },
    entry: "MeshHandle" | "TransformNodeChild",
) {
    return {
        bindings: [
            [
                `${source.pinned}.children`,
                collectionBinding(`std::vector<${entry}>(${source.children})`),
            ],
        ] satisfies [string, PinnedBinding][],
        calls: [
            [
                "cloneTransformNode",
                ([child]) => `clone_child_node(engine, ${child}, copies)`,
            ],
        ] satisfies [string, PinnedCallSpelling][],
        locals: { childClone: { type: `const ${entry}` } },
        arms: [
            answered(
                `childClone.parent = ${clone.pinned};`,
                "link_cloned_child(engine, childClone, clone);",
            ),
            answered(
                `${clone.pinned}.children.push(childClone);`,
                `${recordAt(clone.records, "clone")}.children.push_back(childClone);`,
            ),
        ],
    };
}

/** The transform lanes a clone reads off its source, `record`. */
function sourceLanes(owner: string, record: string): [string, PinnedBinding][] {
    return [
        ...["position", "scaling"].flatMap((lane) =>
            ["x", "y", "z"].map((axis): [string, PinnedBinding] => [
                `${owner}.${lane}.${axis}`,
                scalar(`${record}.${lane}.${axis}`),
            ]),
        ),
        ...["x", "y", "z", "w"].map((axis): [string, PinnedBinding] => [
            `${owner}.rotationQuaternion.${axis}`,
            scalar(`upstream::rotation_quaternion_of(${record}).${axis}`),
        ]),
    ];
}

const narrowed = (values: readonly string[]): string =>
    values.map((value) => `static_cast<float>(${value})`).join(", ");

/**
 * What `initMeshTransform` receives in `cloneMeshNode`: the source's spread
 * under the clone's name, whose other members restate what the clone's own
 * transform state starts from.
 */
function lowerMeshSpread(
    context: LoweringContext,
    call: ts.CallExpression,
    lowerer: PinnedNumericLowerer,
    source: string,
): string {
    const [fields, ...lanes] = call.arguments;
    const restated: Readonly<Record<string, string>> = {
        children: "[]",
        _gpu: "mesh._gpu",
        _localMatrix: "undefined",
        _localMatrixLocked: "undefined",
        _trsMatrix: "undefined",
    };
    const members = new Map<string, ts.Expression>();
    if (fields && ts.isObjectLiteralExpression(fields))
        for (const property of fields.properties)
            if (ts.isPropertyAssignment(property))
                members.set(
                    context.propertyName(property.name) ?? "",
                    property.initializer,
                );
            else if (ts.isSpreadAssignment(property))
                members.set("...", property.expression);
    const name = members.get("name");
    const spread = members.get("...");
    if (
        !name ||
        !spread ||
        !context.expressionMatchesShape(spread, "mesh") ||
        members.size !== Object.keys(restated).length + 2 ||
        Object.entries(restated).some(([member, value]) => {
            const initializer = members.get(member);
            return (
                !initializer ||
                !context.expressionMatchesShape(initializer, value)
            );
        }) ||
        lanes.length !== 9
    )
        return context.contractError(
            call,
            "Expected cloneMeshNode to start its clone from the source's spread over nine lanes.",
        );
    const [px, py, pz, rx, ry, rz, sx, sy, sz] = lanes.map((lane) =>
        lowerer.expression(lane),
    );
    return `spread_mesh_record(${source}, ${lowerer.expression(name)}, Vec3d{${px}, ${py}, ${pz}}, Vec3{${narrowed([rx!, ry!, rz!])}}, Vec3{${narrowed([sx!, sy!, sz!])}})`;
}

/**
 * `cloneTransformNode` and `cloneMeshNode`, over the two record kinds a
 * traversal list holds. A light and an LOD instance, the owners of a
 * `_cloneNode` and a `_clone`, never join one here.
 */
export function lowerSceneNodeClones(context: LoweringContext): string {
    const nodes = context.functionDeclaration(
        TRANSFORM_NODE,
        "cloneTransformNode",
    ).declaration;
    const meshes = context.functionDeclaration(
        TRANSFORM_NODE,
        "cloneMeshNode",
    ).declaration;
    const node = recordAt("engine.transform_nodes", "source");
    const mesh = recordAt("engine.meshes", "source");
    const nodeChildren = cloneChildren(
        { pinned: "src", children: `${node}.children` },
        { pinned: "clone", records: "engine.transform_nodes" },
        "TransformNodeChild",
    );
    const meshChildren = cloneChildren(
        { pinned: "mesh", children: `${mesh}.children` },
        { pinned: "meshClone", records: "engine.meshes" },
        "MeshHandle",
    );
    return `namespace {
MeshHandle clone_mesh_node(Engine& engine, MeshHandle source, SceneNodeCopies& copies);
TransformNodeHandle clone_transform_node(Engine& engine, const TransformNodeHandle& source, SceneNodeCopies& copies);
MeshHandle clone_child_node(Engine& engine, MeshHandle child, SceneNodeCopies& copies) {
    return clone_mesh_node(engine, child, copies);
}
TransformNodeChild clone_child_node(Engine& engine, const TransformNodeChild& child, SceneNodeCopies& copies) {
    if (const auto* mesh = std::get_if<MeshHandle>(&child)) return clone_mesh_node(engine, *mesh, copies);
    return clone_transform_node(engine, std::get<TransformNodeHandle>(child), copies);
}
void link_cloned_child(Engine& engine, MeshHandle child, MeshHandle parent) {
    link_mesh_parent(engine, child, parent);
}
void link_cloned_child(Engine& engine, const TransformNodeChild& child, const TransformNodeHandle& parent) {
    if (const auto* mesh = std::get_if<MeshHandle>(&child)) link_mesh_parent(engine, *mesh, parent);
    else set_transform_node_parent(engine, std::get<TransformNodeHandle>(child), parent);
}
// \`createSceneNodeFromMatrix\`: the raw matrix is the node's local, locked
// where the node is made of it alone.
TransformNodeHandle transform_node_from_matrix(
    Engine& engine, std::string name, js::F32Array matrix, bool locked, Vec3d position, Vec4 rotation, Vec3 scaling) {
    const TransformNodeHandle node = create_transform_node(engine, std::move(name), position, rotation, scaling);
    TransformNodeRecord& record = ${recordAt("engine.transform_nodes", "node")};
    record.local_matrix.emplace(matrix.begin(), matrix.end());
    record.local_matrix_locked = locked;
    return node;
}
// ${context.provenance(TRANSFORM_NODE, "cloneTransformNode")}
TransformNodeHandle clone_transform_node(Engine& engine, const TransformNodeHandle& source, SceneNodeCopies& copies) {
${lowerPinnedArms(context, nodes, nodes.body!.statements, {
    bindings: [
        ["src", opaque("source")],
        ["src.name", text(`${node}.name`)],
        [
            "src._localMatrix",
            opaque(`*${node}.local_matrix`, `!${node}.local_matrix`),
        ],
        [
            "src._localMatrixLocked",
            { cpp: `${node}.local_matrix_locked`, type: "bool" },
        ],
        ["src.position", opaque(`${node}.position`)],
        [
            "src.rotationQuaternion",
            opaque(
                `Vec4{${narrowed(["x", "y", "z", "w"].map((axis) => `upstream::rotation_quaternion_of(${node}).${axis}`))}}`,
            ),
        ],
        ["src.scaling", opaque(`${node}.scaling`)],
        ...sourceLanes("src", node),
        ...nodeChildren.bindings,
    ],
    // The node keeps the copy \`slice\` takes in storage of its own.
    methods: new Map([["slice", (receiver: string) => receiver]]),
    calls: [
        ...nodeChildren.calls,
        [
            "createSceneNodeFromMatrix",
            ([name, matrix, ...trs]) =>
                `transform_node_from_matrix(engine, ${name}, ${matrix}, ${trs.length === 0 ? "true, Vec3d{}, Vec4{0, 0, 0, 1}, Vec3{1, 1, 1}" : `false, ${trs.join(", ")}`})`,
        ],
        [
            "createTransformNode",
            ([name, ...lanes]) =>
                `create_transform_node(engine, ${name}, Vec3d{${lanes.slice(0, 3).join(", ")}}, Vec4{${narrowed(lanes.slice(3, 7))}}, Vec3{${narrowed(lanes.slice(7, 10))}})`,
        ],
    ],
    settled: { '"_gpu" in src': false },
    expression: (expression, lowerer) =>
        ts.isBinaryExpression(expression) &&
        expression.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
        context.expressionMatchesShape(
            expression.left,
            "src._cloneNode?.(copyLightBase)",
        )
            ? lowerer.expression(expression.right)
            : undefined,
    locals: {
        clone: { type: "const TransformNodeHandle" },
        ...nodeChildren.locals,
    },
    arms: nodeChildren.arms,
    returns: { clone: "copies.add(source, clone)" },
})}
}
// ${context.provenance(TRANSFORM_NODE, "cloneMeshNode")}
MeshHandle clone_mesh_node(Engine& engine, MeshHandle source, SceneNodeCopies& copies) {
${lowerPinnedArms(context, meshes, meshes.body!.statements, {
    bindings: [
        ["mesh", opaque("source")],
        ["mesh._clone", absentBinding("undefined")],
        ["mesh._disposed", { cpp: `${mesh}.retired`, type: "bool" }],
        ["mesh.name", text(`${mesh}.name`)],
        ...sourceLanes("mesh", mesh),
        [
            "mesh.rotationQuaternion",
            opaque(`upstream::rotation_quaternion_of(${mesh})`),
        ],
        ...meshChildren.bindings,
    ],
    calls: meshChildren.calls,
    locals: {
        meshClone: { type: "MeshRecord" },
        rq: { type: "const Vec4d" },
        ...meshChildren.locals,
    },
    expression: (expression, lowerer) =>
        ts.isCallExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        expression.expression.text === "initMeshTransform"
            ? lowerMeshSpread(context, expression, lowerer, mesh)
            : undefined,
    arms: [
        // Owner counts stand for the geometry and the thin instances; the
        // deformation resources live as long as a mesh naming them.
        answered(
            `for (const r of [mesh._gpu, mesh.skeleton, mesh.vat, mesh.morphTargets, mesh.thinInstances]) {
                if (r) {
                    retain(r);
                }
            }`,
            "if (meshClone.geometry < engine.geometries.size()) ++engine.geometries[meshClone.geometry].owners;",
            "if (meshClone.thin_instances) retain_thin_instance_pool(meshClone.thin_instances);",
        ),
        answered(
            "meshClone.rotationQuaternion.set(rq.x, rq.y, rq.z, rq.w);",
            `meshClone.rotation_quaternion = Vec4{${narrowed(["rq.x", "rq.y", "rq.z", "rq.w"])}};`,
            "meshClone.has_rotation_quaternion = true;",
        ),
        answered(
            `if (mesh._localMatrix) {
                meshClone._localMatrix = (mesh._localMatrix as unknown as Mat4Storage).slice() as unknown as Mat4;
                meshClone._localMatrixLocked = mesh._localMatrixLocked;
            }`,
            `meshClone.local_matrix = ${mesh}.local_matrix;`,
            // Its record is whole: the children link to the stored one.
            "const MeshHandle clone = store_mesh_record(engine, std::move(meshClone));",
            "share_mesh_deformation(engine, source, clone);",
            "copies.add(source, clone);",
        ),
        ...meshChildren.arms,
    ],
    returns: { meshClone: "clone" },
})}
}
} // namespace

SceneNodeHandle clone_scene_node(Engine& engine, const SceneNodeHandle& node) {
    SceneNodeCopies copies;
    return std::visit([&](const auto& source) -> SceneNodeHandle {
        using Handle = std::decay_t<decltype(source)>;
        if constexpr (std::is_same_v<Handle, MeshHandle>) {
            return clone_mesh_node(engine, source, copies);
        } else if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
            return clone_transform_node(engine, source, copies);
        } else if constexpr (std::is_same_v<Handle, AssetHandle>) {
            const TransformNodeHandle root_node = ${recordAt("engine.assets", "source")}.root_node;
            const TransformNodeHandle root = clone_transform_node(engine, root_node, copies);
            engine.assets.push_back(cloned_asset_record(${recordAt("engine.assets", "source")}, root, copies));
            return AssetHandle{static_cast<std::uint32_t>(engine.assets.size() - 1)};
        } else {
            throw std::runtime_error("Cloning a light through SceneNodeHandle is not supported.");
        }
    }, node);
}
`;
}

/**
 * The pool's `collectMeshes`: every mesh of an import's tree, parents first,
 * each child linked to the node listing it.
 */
export function lowerCollectMeshes(
    context: LoweringContext,
    options: { parenting: boolean; nodeHierarchy: boolean },
): string {
    const { declaration } = context.functionDeclaration(POOL, "collectMeshes");
    const loop = declaration.body!.statements.at(-1)!;
    const collect = (
        kind: "mesh" | "transform-node",
        walksChildren: boolean,
    ): string => {
        const list = `${recordAt(kind === "mesh" ? "engine.meshes" : "engine.transform_nodes", "node")}.children`;
        return `void collect_hierarchy_meshes(Engine& engine, const ${kind === "mesh" ? "MeshHandle" : "TransformNodeHandle"}& node, std::vector<MeshHandle>& meshes) {
${lowerPinnedArms(context, declaration, declaration.body!.statements, {
    bindings: [
        ["node", opaque("node")],
        ["meshes", opaque("meshes")],
        ["kids.length", scalar(`static_cast<double>(${list}.size())`)],
    ],
    calls: [
        [
            "collectMeshes",
            ([child, meshes]) =>
                `collect_hierarchy_meshes(engine, ${child}, ${meshes})`,
        ],
    ],
    expressions: walksChildren
        ? { "kids[i]!": `${list}[static_cast<std::size_t>(i)]` }
        : {},
    // The setters leave an unchanged parent alone, as the test does.
    settled: {
        "isMesh(node)": kind === "mesh",
        ...(walksChildren ? { "child.parent !== node": true } : {}),
    },
    locals: walksChildren
        ? {
              child: {
                  type:
                      kind === "mesh"
                          ? "const MeshHandle"
                          : "const TransformNodeChild",
              },
          }
        : {},
    arms: [
        erased("const kids = node.children;"),
        ...(kind === "mesh"
            ? [answered("meshes.push(node);", "meshes.push_back(node);")]
            : []),
        ...(walksChildren
            ? [
                  answered(
                      "child.parent = node;",
                      "set_scene_child_parent(engine, child, node);",
                  ),
              ]
            : [erased(loop.getText(declaration.getSourceFile()))]),
    ],
})}
}
`;
    };
    return `// ${context.provenance(POOL, "collectMeshes")}
${collect("mesh", options.parenting)}${
        options.nodeHierarchy
            ? `void collect_hierarchy_meshes(Engine& engine, const TransformNodeHandle& node, std::vector<MeshHandle>& meshes);
void collect_hierarchy_meshes(Engine& engine, const TransformNodeChild& node, std::vector<MeshHandle>& meshes) {
    std::visit([&](const auto& concrete) { collect_hierarchy_meshes(engine, concrete, meshes); }, node);
}
${collect("transform-node", true)}`
            : ""
    }void collect_hierarchy_meshes(Engine& engine, AssetHandle root, std::vector<MeshHandle>& meshes) {
${
    options.nodeHierarchy
        ? `    if (const TransformNodeHandle node = ${recordAt("engine.assets", "root")}.root_node; node.value != invalid_handle) {
        collect_hierarchy_meshes(engine, node, meshes);
        return;
    }
`
        : ""
}    for (const MeshHandle mesh : flattened_root_meshes(engine, ${recordAt("engine.assets", "root")}))
        collect_hierarchy_meshes(engine, mesh, meshes);
}
`;
}
