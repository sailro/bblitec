import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    lowerPinnedBody,
    lowerPinnedStatements,
} from "./pinned-body-lowerer.js";
import {
    collectionBinding,
    memberElement,
    PinnedNumericLowerer,
    type PinnedBinding,
    type PinnedRecordShape,
} from "./pinned-numeric-lowerer.js";
import { lowerRebuildTransaction } from "./pbr-transmission-transaction.js";

import {
    lowerMaterialPublication,
    materialPublicationTransport,
} from "./material-publication.js";
import { recordAt } from "../compiler/record-access.js";
import { finalReturn } from "../compiler/loop-control.js";
import {
    conditionalExpression,
    sameSource,
    selectionArms,
} from "../compiler/syntax.js";
import { lowerPinnedFunction } from "./pinned-function-lowerer.js";
import { meshTangentFeatureCall } from "./mesh-attribute-features.js";
import { pbrPassFeatures2Cpp } from "./render-bucket.js";

const sceneModule = "src/scene/scene-core.ts";
const materialGroupModule = "src/scene/scene-material-group.ts";

const pbrRenderableModule = "src/material/pbr/pbr-renderable.ts";

const recoveryModule = "src/engine/recovery-rebuild.ts";

/** `_lazyPbrCaps(mesh)`, lowered below as `pbr_lazy_caps`. */
const lazyCapsCall = (args: readonly string[]): string =>
    `pbr_lazy_caps(scene, ${args[0]})`;

/**
 * A group's published widening (`group._w`, unset before its first build)
 * and a build result's (`result._w`, undefined for a builder that publishes
 * none), as the group build, its rebuild and device recovery read and store
 * them.
 */
const groupWideningSlot: PinnedBinding = {
    cpp: "group->widening",
    type: "opaque",
};
const wideningPublication: ReadonlyMap<string, PinnedBinding> = new Map<
    string,
    PinnedBinding
>([
    ["result._w", { cpp: "*widening", type: "opaque", absentCpp: "!widening" }],
    ["meshes._w", groupWideningSlot],
]);

/** Source builder identities own membership; the backend owns draw construction. */
export function lowerPbrMaterialGroups(
    context: LoweringContext,
    gltfSceneHooks = true,
    thinBindings = false,
    pbrMaterials = true,
    nodeMaterials = false,
    rebuilds = false,
): string {
    const groupFunction = context.functionDeclaration(
        materialGroupModule,
        "getMaterialGroup",
    );
    const { file, declaration } = context.functionDeclaration(
        sceneModule,
        "joinMaterialGroup",
    );
    const initializer = context.variableInitializer(declaration, "build");
    const statement = initializer.parent.parent.parent;
    if (!ts.isVariableStatement(statement) || !ts.isBlock(statement.parent))
        context.contractError(
            initializer,
            "Expected the mesh material-group selection.",
        );
    const bindings = new Map<string, PinnedBinding>([
        ["mesh", { cpp: "mesh", type: "opaque" }],
        [
            "mesh.material",
            { cpp: "material", type: "opaque", absentCpp: "!material" },
        ],
        [
            "mesh.material._buildGroup",
            {
                cpp: "(material ? source_material_group_key(*material) : std::uint64_t{0})",
                type: "scalar",
            },
        ],
        ["build", { cpp: "build", type: "scalar" }],
        ["group", { cpp: "group", type: "opaque", absentCpp: "!group" }],
        ["group.r", { cpp: "group->rebuild_ready", type: "bool" }],
        [
            "ctx._built",
            { cpp: "scene.state->material_groups_built", type: "bool" },
        ],
    ]);
    const deferred = (call: ts.CallExpression, indent: string): string[] => {
        const callback = call.arguments[0];
        if (
            call.arguments.length !== 1 ||
            !callback ||
            !ts.isArrowFunction(callback) ||
            callback.parameters.length ||
            !ts.isBlock(callback.body)
        )
            context.contractError(
                call,
                "Expected the deferred material-group builder.",
            );
        const body = lowerPinnedBody(
            groupFunction.file,
            callback.body.statements,
            {
                bindings,
                calls: new Map(),
                statement(node, _numeric, depth) {
                    if (ts.isForStatement(node)) {
                        context.assertStatementShapes(
                            node,
                            [node],
                            `for (let i = group!.length; i--;) {
                                if (group![i]!.material?._buildGroup !== build) {
                                    group!.splice(i, 1);
                                }
                            }`,
                            "Stale deferred material-group member pruning",
                        );
                        return [
                            `${depth}for (std::size_t i = group->meshes.size(); i--;) {`,
                            `${depth}    const auto* member_material = pbr_mesh_material(scene, group->meshes[i]);`,
                            `${depth}    if ((member_material ? source_material_group_key(*member_material) : std::uint64_t{0}) != build) {`,
                            `${depth}        group->meshes.erase(group->meshes.begin() + static_cast<std::ptrdiff_t>(i));`,
                            `${depth}    }`,
                            `${depth}}`,
                        ];
                    }
                    if (
                        ts.isIfStatement(node) &&
                        context.expressionMatchesShape(
                            node.expression,
                            "!group![0]",
                        )
                    ) {
                        context.assertStatementShapes(
                            node,
                            [node],
                            "if (!group![0]) { ctx._groups.delete(build); return; }",
                            "Empty deferred material group",
                        );
                        return [
                            `${depth}if (group->meshes.empty()) {`,
                            `${depth}    static_cast<void>(scene.state->source_material_groups->erase(build));`,
                            `${depth}    if (build == 1) scene.state->pbr_material_group.reset();`,
                            `${depth}    return;`,
                            `${depth}}`,
                        ];
                    }
                    if (ts.isVariableStatement(node)) {
                        context.assertStatementShapes(
                            node,
                            [node],
                            "const result = await build(ctx, group!);",
                            "Deferred PBR group invocation",
                        );
                        return [
                            `${depth}const auto outputs = capture_material_outputs(scene, group->meshes);`,
                            `${depth}if (build == 1) {`,
                            `${depth}    build_pbr_material_group(scene, group->meshes);`,
                            `${depth}    compose_pbr_group(scene, *group);`,
                            `${depth}} else if (build == 2) {`,
                            `${depth}    compose_standard_fog(*scene.state);`,
                            `${depth}}`,
                        ];
                    }
                    if (ts.isIfStatement(node)) {
                        context.assertStatementShapes(
                            node,
                            [node],
                            "if (result.updater) { ctx._uniformUpdaters.push(result.updater); }",
                            "Native PBR updater transport",
                        );
                        return [];
                    }
                    if (!ts.isExpressionStatement(node)) return undefined;
                    if (
                        context.expressionMatchesShape(
                            node.expression,
                            "ctx._renderables.push(...result.renderables)",
                        )
                    )
                        return [
                            `${depth}append_material_outputs(scene, outputs);`,
                        ];
                    if (
                        context.expressionMatchesShape(
                            node.expression,
                            "group!.o = result.renderables",
                        )
                    )
                        return [`${depth}group->outputs = outputs;`];
                    context.assertExpressionShape(
                        node.expression,
                        "group!.r = result.rebuildSingle",
                        "Completed PBR group publication",
                    );
                    return [`${depth}group->rebuild_ready = true;`];
                },
            },
            indent + "    ",
        );
        // Source output identities publish after native material construction.
        return [
            `${indent}scene.deferred_builders.emplace_back([owner = std::weak_ptr<SceneState>(scene.state), group, build, own_published_when_queued = group->own_build_published] {`,
            `${indent}    const auto state = owner.lock();`,
            `${indent}    if (!state || state->disposed) return;`,
            `${indent}    auto scene = Scene::from_state(state);`,
            // A node group's own build (\`complete_scene_material_group\`)
            // may have published the group since this build was queued: it
            // is published once. Every other build, a rebuild included, runs.
            `${indent}    if (!own_published_when_queued && group->own_build_published) return;`,
            body,
            `${indent}}, SceneDeferredFailure::promise_rejection);`,
        ];
    };
    const getGroupBody = lowerPinnedBody(
        groupFunction.file,
        groupFunction.declaration.body!.statements,
        {
            bindings,
            calls: new Map(),
            returnValue(expression) {
                if (
                    !expression ||
                    !context.expressionMatchesShape(expression, "group")
                )
                    context.contractError(
                        expression ?? groupFunction.declaration,
                        "Expected material-group return.",
                    );
                return "group";
            },
            expression(node) {
                if (
                    context.expressionMatchesShape(
                        node,
                        "ctx._groups.get(build)",
                    )
                )
                    return "scene_material_group(scene, build)";
                return undefined;
            },
            statement(node, lowerer, indent) {
                if (
                    ts.isVariableStatement(node) &&
                    node.declarationList.declarations.length === 1
                ) {
                    const variable = node.declarationList.declarations[0]!;
                    if (
                        ts.isIdentifier(variable.name) &&
                        variable.initializer &&
                        variable.name.text === "group"
                    )
                        return [
                            `${indent}auto group = ${lowerer.expression(variable.initializer)};`,
                        ];
                }
                if (!ts.isExpressionStatement(node)) return undefined;
                const expression = context.unwrapExpression(node.expression);
                if (context.expressionMatchesShape(expression, "group = []"))
                    return [
                        `${indent}group = std::make_shared<SourceMaterialGroupState>();`,
                    ];
                if (
                    context.expressionMatchesShape(
                        expression,
                        "ctx._groups.set(build, group)",
                    )
                )
                    return [
                        `${indent}store_scene_material_group(scene, build, group);`,
                    ];
                if (
                    ts.isCallExpression(expression) &&
                    context.expressionMatchesShape(
                        expression.expression,
                        "ctx._deferredBuilders.push",
                    )
                )
                    return deferred(expression, indent);
                return undefined;
            },
        },
    );
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings,
        calls: new Map(),
        returnValue(expression) {
            if (expression)
                context.contractError(
                    expression,
                    "Expected void material-group attachment.",
                );
            return "";
        },

        expression(node) {
            if (context.expressionMatchesShape(node, "mesh.material"))
                return "material";
            if (
                context.expressionMatchesShape(
                    node,
                    "mesh.material._buildGroup",
                )
            )
                return "(material ? source_material_group_key(*material) : std::uint64_t{0})";
            if (
                node.kind === ts.SyntaxKind.UndefinedKeyword ||
                (ts.isIdentifier(node) && node.text === "undefined")
            )
                return "std::uint64_t{0}";
            if (
                context.expressionMatchesShape(
                    node,
                    "getMaterialGroup(ctx, build)",
                )
            )
                return "get_scene_material_group(scene, build)";
            return undefined;
        },
        statement(node, lowerer, indent) {
            if (
                ts.isVariableStatement(node) &&
                node.declarationList.declarations.length === 1
            ) {
                const variable = node.declarationList.declarations[0]!;
                if (
                    ts.isIdentifier(variable.name) &&
                    variable.initializer &&
                    ["build", "group"].includes(variable.name.text)
                )
                    return [
                        `${indent}auto ${variable.name.text} = ${lowerer.expression(variable.initializer)};`,
                    ];
            }
            if (!ts.isExpressionStatement(node)) return undefined;
            const expression = context.unwrapExpression(node.expression);
            if (!ts.isCallExpression(expression)) return undefined;
            if (
                context.expressionMatchesShape(
                    expression.expression,
                    "group.push",
                )
            ) {
                if (expression.arguments.length !== 1)
                    context.contractError(
                        expression,
                        "Expected one PBR group member.",
                    );
                return [
                    `${indent}group->meshes.push_back(${lowerer.expression(expression.arguments[0]!)});`,
                ];
            }
            if (
                context.expressionMatchesShape(
                    expression.expression,
                    "enqueueMaterialSwap",
                )
            ) {
                context.assertExpressionShape(
                    expression,
                    "enqueueMaterialSwap(ctx, mesh)",
                    "PBR late-add queue",
                );
                return [`${indent}enqueue_pbr_material_swap(scene, mesh);`];
            }
            return undefined;
        },
    });
    const registry = context.functionDeclaration(
        "src/scene/mesh-scene-registry.ts",
        "enqueueMaterialSwap",
    );
    const enqueue = lowerPinnedBody(
        registry.file,
        registry.declaration.body!.statements,
        {
            bindings: new Map([["mesh", { cpp: "mesh", type: "opaque" }]]),
            calls: new Map([
                [
                    "scene._materialSwapQueue.includes",
                    (args) =>
                        `pbr_mesh_list_contains(scene.state->pbr_material_swap_queue, ${args.join(", ")})`,
                ],
                [
                    "scene._materialSwapQueue.push",
                    (args) =>
                        `scene.state->pbr_material_swap_queue.push_back(${args.join(", ")})`,
                ],
            ]),
            returnValue: (expression) => {
                if (expression)
                    context.contractError(
                        expression,
                        "Expected a void material queue return.",
                    );
                return "";
            },
        },
    );
    const buildScene = context.functionDeclaration(sceneModule, "buildScene");
    context.assertStatementShapes(
        buildScene.declaration,
        [buildScene.declaration.body!.statements.at(-1)!],
        "await ctx._rebuildHook?.(ctx);",
        "Scene build rearmed group hook",
    );
    const clear = buildScene.declaration.body!.statements.find(
        ts.isIfStatement,
    );
    if (!clear)
        context.contractError(
            buildScene.declaration,
            "Expected the initial material swap queue reset.",
        );
    const prepare = lowerPinnedBody(buildScene.file, [clear], {
        bindings: new Map([
            [
                "ctx._built",
                { cpp: "scene.state->material_groups_built", type: "bool" },
            ],
        ]),
        calls: new Map(),
        expression(node) {
            if (
                context.expressionMatchesShape(
                    node,
                    "ctx._materialSwapQueue.splice(0)[0]",
                )
            )
                return "!std::exchange(scene.state->pbr_material_swap_queue, {}).empty()";
            return undefined;
        },
        statement(node, _lowerer, indent) {
            if (!ts.isExpressionStatement(node)) return undefined;
            if (
                context.expressionMatchesShape(
                    node.expression,
                    "ctx._groups.forEach((group) => (group.length = 0))",
                )
            )
                return [
                    `${indent}if (scene.state->source_material_groups) for (const auto& [builder, group] : *scene.state->source_material_groups) {`,
                    `${indent}    group->meshes.clear();`,
                    `${indent}}`,
                ];
            context.assertExpressionShape(
                node.expression,
                "ctx.meshes.forEach((mesh) => joinMaterialGroup(ctx, mesh))",
                "Initial material group membership",
            );
            return [
                `${indent}for (const auto mesh : scene.meshes) queue_pbr_material_group(scene, mesh);`,
            ];
        },
    });
    const builtStore = context.findNodes(
        buildScene.declaration,
        (node): node is ts.BinaryExpression =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            context.expressionMatchesShape(node.left, "ctx._built"),
    );
    if (builtStore.length !== 1)
        context.contractError(
            buildScene.declaration,
            "Expected one completed scene build publication.",
        );
    const finish = lowerPinnedBody(
        buildScene.file,
        [ts.factory.createExpressionStatement(builtStore[0]!)],
        {
            bindings: new Map([
                [
                    "ctx._built",
                    { cpp: "scene.state->material_groups_built", type: "bool" },
                ],
            ]),
            calls: new Map(),
        },
    );
    return `${gltfSceneHooks ? "" : lowerRebuildTransaction(context, "run_pbr_rebuild_transaction")}
${lowerMaterialPublication(context, thinBindings, nodeMaterials)}
${materialPublicationTransport()}
// ${context.provenance(sceneModule, "joinMaterialGroup")}
void process_pbr_material_swaps(Scene& scene);
bool pbr_mesh_list_contains(const std::vector<MeshHandle>& meshes, MeshHandle mesh) {
    return std::any_of(meshes.begin(), meshes.end(), [mesh](MeshHandle value) { return value == mesh; });
}
const MaterialRecord* pbr_mesh_material(const Scene& scene, MeshHandle mesh) {
    const auto material = ${recordAt("scene.engine->meshes", "mesh")}.material;
    return material.value < scene.engine->materials.size() ? &${recordAt("scene.engine->materials", "material")} : nullptr;
}
std::uint64_t source_material_group_key(const MaterialRecord& material) {
    return material.source_pbr_group_builder ? 1 : material.source_group_builder;
}
std::shared_ptr<SourceMaterialGroupState> material_group_map_get(const SourceMaterialGroups& groups, std::uint64_t builder) {
    const auto found = groups.get(builder);
    return found ? *found : nullptr;
}
std::shared_ptr<SourceMaterialGroupState> scene_material_group(const Scene& scene, std::uint64_t builder) {
    return scene.state->source_material_groups ? material_group_map_get(*scene.state->source_material_groups, builder) : nullptr;
}
void store_scene_material_group(Scene& scene, std::uint64_t builder, const std::shared_ptr<SourceMaterialGroupState>& group) {
    if (!scene.state->source_material_groups) scene.state->source_material_groups = std::make_shared<SourceMaterialGroups>();
    scene.state->source_material_groups->set(builder, group);
    if (builder == 1) scene.state->pbr_material_group = group;
}
void complete_scene_material_group(Scene& scene, MaterialHandle material) {
    const auto group = scene_material_group(scene, source_material_group_key(${recordAt("scene.engine->materials", "material")}));
    if (group) {
        // The group's outputs replace any its build already published.
        publish_full_material_outputs(scene, group, capture_material_outputs(scene, group->meshes));
        group->rebuild_ready = true;
        group->own_build_published = true;
    }
}
${
    rebuilds
        ? `/** \`geometryContext._b\`, once \`rebuildMaterial\` asks for it. */
void note_composed_pbr_variants(const Scene& scene, SourceMaterialGroupState& group) {
    group.composed_variants.clear();
    if (!scene.engine->pbr_rebuild_checks) return;
    for (const auto mesh : group.meshes)
        if (const auto variant = pal::composed_pbr_variant(scene, mesh)) group.composed_variants.push_back(*variant);
}
`
        : ""
}/** What the group's build closes over beside its widening. */
void compose_pbr_group(Scene& scene, SourceMaterialGroupState& group) {
    compose_pbr_environment(*scene.state);
${rebuilds ? "    note_composed_pbr_variants(scene, group);" : "    static_cast<void>(group);"}
}
${lowerPbrLazyCaps(context, pbrMaterials)}
${lowerPbrGroupBuild(context, gltfSceneHooks)}
void enqueue_pbr_material_swap(Scene& scene, MeshHandle mesh) {
${enqueue}
}
// ${context.provenance(materialGroupModule, "getMaterialGroup")}
std::shared_ptr<SourceMaterialGroupState> get_scene_material_group(Scene& scene, std::uint64_t build) {
${getGroupBody}
}
void queue_pbr_material_group(Scene& scene, MeshHandle mesh) {
    scene.state->process_material_groups = process_pbr_material_swaps;
    scene.state->enqueue_material_group = enqueue_pbr_material_swap;
    scene.state->complete_material_group = complete_scene_material_group;
    scene.state->recover_material_groups = recover_pbr_material_groups;
    const auto* material = pbr_mesh_material(scene, mesh);
${body}
}
void prepare_pbr_scene_build(Scene& scene) {
${prepare}
}
void finish_pbr_scene_build(Scene& scene) {
    do {
        drain_scene_deferred_builders(scene);
        process_pbr_material_swaps(scene);
        drain_material_continuations(*scene.engine);
    } while (!scene.deferred_builders.empty());
${finish}
    if (scene.state->material_group_rebuild_pending || scene.topology_rebuild_pending) rebuild_scene_renderables(scene);
}
${lowerPbrGroupUpdates(context)}
${rebuilds ? lowerPbrMeshRebuilds(context) : ""}`;
}

/**
 * `rebuildMaterial` of PBR meshes of a built scene: `_pbrRebuildsComposed`
 * decides between a rebuild through the group's closure, which keeps the
 * environment and tone mapping it closed over, and one of the group. The
 * first call only loads that check and rebuilds the group.
 */
function lowerPbrMeshRebuilds(context: LoweringContext): string {
    const module = "src/material/pbr/pbr-built-variant.ts";
    const { declaration } = context.functionDeclaration(
        module,
        "_pbrRebuildsComposed",
    );
    const refused = context.findNodes(
        declaration,
        (node): node is ts.IfStatement =>
            ts.isIfStatement(node) &&
            context.expressionMatchesShape(
                node.expression,
                "!group?.r || !group.includes(mesh) || mesh.thinInstances || mesh._runtimeThinBuild || mat!._transmissive",
            ),
    );
    if (refused.length !== 1)
        context.contractError(
            declaration,
            "Expected the PBR meshes a rebuild takes with their group.",
        );
    return `// ${context.provenance(module, "_pbrRebuildsComposed")}
bool pbr_rebuilds_composed(const Scene& scene, const std::vector<MeshHandle>& meshes) {
    const auto group = scene.state->pbr_material_group;
    return group && group->rebuild_ready && std::ranges::all_of(meshes, [&](MeshHandle mesh) {
        const auto& record = ${recordAt("scene.engine->meshes", "mesh")};
        const auto* material = pbr_mesh_material(scene, mesh);
        if (!pbr_mesh_list_contains(group->meshes, mesh) || record.thin_instances || !material || material->source_transmissive) return false;
        const auto variant = pal::composed_pbr_variant(scene, mesh);
        return variant && std::ranges::find(group->composed_variants, *variant) != group->composed_variants.end();
    });
}
// ${context.provenance("src/material/material-rebuild.ts", "rebuildMaterialRenderables")}
void rebuild_pbr_meshes(Scene& scene, const std::vector<MeshHandle>& meshes) {
    if (scene.engine->pbr_rebuild_checks) {
        if (pbr_rebuilds_composed(scene, meshes)) return;
    } else {
        scene.engine->pbr_rebuild_checks = true;
        for (const auto& registered : scene.engine->scenes())
            if (registered && registered->state->pbr_material_group)
                note_composed_pbr_variants(*registered, *registered->state->pbr_material_group);
    }
    std::vector<PbrPendingGroupBuild> builds;
    builds.reserve(meshes.size());
    for (const auto mesh : meshes) builds.push_back({mesh, std::nullopt});
    dispatch_pbr_runtime_builds(scene, builds, {});
}
`;
}

/** Source owns scene hooks and invalidator inputs; GPU construction stays native. */
function lowerPbrGroupBuild(
    context: LoweringContext,
    gltfSceneHooks: boolean,
): string {
    const module = pbrRenderableModule;
    const { file, declaration } = context.functionDeclaration(
        module,
        "buildPbrRenderables",
    );
    const recovery = context.functionDeclaration(
        recoveryModule,
        "rebuildSceneGpu",
    );
    const statements = declaration.body!.statements;
    const declared = (name: string): ts.VariableStatement => {
        const statement = context.variableInitializer(declaration, name).parent
            .parent.parent;
        return ts.isVariableStatement(statement)
            ? statement
            : context.contractError(
                  statement,
                  `Expected the PBR group build's '${name}' declaration.`,
              );
    };
    const folds = (name: string) => (node: ts.Node) =>
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.BarEqualsToken &&
        context.expressionMatchesShape(node.left, name);
    // The scan: of the mesh walk, only the lazy-capability fold reaches native.
    const scan = statements.find(
        (statement): statement is ts.ForStatement =>
            ts.isForStatement(statement) &&
            context.hasNode(statement, folds("lazyCaps")),
    );
    if (!scan || !ts.isBlock(scan.statement))
        return context.contractError(
            declaration,
            "Expected the PBR group lazy-capability scan.",
        );
    const projectedScan = ts.factory.updateForStatement(
        scan,
        scan.initializer,
        scan.condition,
        scan.incrementor,
        ts.factory.updateBlock(
            scan.statement,
            scan.statement.statements.filter(
                (statement) =>
                    (ts.isVariableStatement(statement) &&
                        statement.declarationList.declarations.some(
                            (variable) =>
                                ts.isIdentifier(variable.name) &&
                                variable.name.text === "m",
                        )) ||
                    (ts.isExpressionStatement(statement) &&
                        folds("lazyCaps")(statement.expression)),
            ),
        ),
    );
    const group = declared("group");
    context.assertExpressionShape(
        group.declarationList.declarations[0]!.initializer!,
        "scene._groups.get(meshes[0]!.material!._buildGroup)!",
        "PBR builder group identity",
    );
    /** The statement after a declaration, asserted to the pin's shape. */
    const following = (
        variable: ts.VariableStatement,
        shape: string,
        label: string,
    ): ts.Statement => {
        const next = statements[statements.indexOf(variable) + 1];
        if (!next) return context.contractError(variable, `Expected ${label}.`);
        context.assertStatementShapes(declaration.body!, [next], shape, label);
        return next;
    };
    const livePredicate = declared("livePredicate");
    context.assertExpressionShape(
        livePredicate.declarationList.declarations[0]!.initializer!,
        "group.r ? (group._w as LazyCapsWidening | null | undefined) : undefined",
        "PBR live closure predicate",
    );
    const live = declared("liveCaps");
    const install = following(
        live,
        "group._w = lazyCapsWidening(scene, liveCaps, livePredicate?._p ?? { _s: singleLightTypes, _m: needsMultiLightPath }, hasSomeShadows);",
        "PBR live closure widening",
    );
    // Recounted after this build's extensions register; the native
    // composition table already carries every extension's feature bits.
    const load = declared("loadCaps");
    const loadScan = following(
        load,
        "for (const m of meshes) { loadCaps |= _lazyPbrCaps(m); }",
        "PBR load-cap recount",
    );
    const result = finalReturn(declaration.body);
    if (!result?.expression || !ts.isObjectLiteralExpression(result.expression))
        return context.contractError(
            declaration,
            "Expected the PBR group result.",
        );
    context.assertExpressionShape(
        context.propertyInitializer(result.expression, "rebuildSingle"),
        "rebuildSingle",
        "PBR single-mesh rebuild result",
    );
    const widening = context.propertyInitializer(result.expression, "_w");
    context.assertExpressionShape(
        widening,
        "lazyCapsWidening(scene, loadCaps, { _s: singleLightTypes.slice(), _m: needsMultiLightPath }, hasSomeShadows)",
        "PBR build result widening",
    );
    const single = context.variableInitializer(declaration, "rebuildSingle");
    if (!ts.isArrowFunction(single))
        context.contractError(
            single,
            "Expected the PBR single-mesh builder closure.",
        );
    // The light WGSL a widening's closure loaded: the live closure's own,
    // or the builder's scan (`scanLightPaths`) -- one value natively, where
    // no load awaits between the scan and its rescan.
    const lowerer: PinnedNumericLowerer = new PinnedNumericLowerer(file, {
        bindings: new Map<string, PinnedBinding>([
            ["meshes", collectionBinding("meshes")],
            ["group.r", { cpp: "group->rebuild_ready", type: "bool" }],
            ["group._w", groupWideningSlot],
            ["hasSomeShadows", { cpp: "has_some_shadows", type: "bool" }],
            [
                "singleLightTypes",
                { cpp: "scan_paths.single", type: "string-list" },
            ],
            ["needsMultiLightPath", { cpp: "scan_paths.multi", type: "bool" }],
        ]),
        calls: new Map([["_lazyPbrCaps", lazyCapsCall]]),
        recordTypes: new Map([["LoadedLightPaths", loadedLightPaths]]),
        expression: (node, numeric) => {
            if (
                !ts.isCallExpression(node) ||
                !sameSource(node.expression, "lazyCapsWidening")
            )
                return undefined;
            const [scene, caps, loaded, shadows] = node.arguments;
            if (
                !scene ||
                !caps ||
                !loaded ||
                !shadows ||
                !sameSource(scene, "scene")
            )
                return context.contractError(
                    node,
                    "Expected lazyCapsWidening(scene, caps, paths, hasShadows).",
                );
            return `PbrLazyWidening{${numeric.expression(caps)}, ${numeric.expression(loaded)}, ${numeric.expression(shadows)}}`;
        },
        // The group the pin looks up by the first material's build group
        // is the scene's one PBR group.
        statement: (statement, numeric, indent) => {
            if (statement === group)
                return [
                    `${indent}const auto* first_material = pbr_mesh_material(scene, meshes.at(0));`,
                    `${indent}const auto group = first_material && first_material->source_pbr_group_builder ? scene.state->pbr_material_group : nullptr;`,
                    `${indent}if (!group) throw std::runtime_error("PBR builder has no material group");`,
                ];
            if (statement === livePredicate) {
                numeric.bindLocal(
                    livePredicate.declarationList.declarations[0]!
                        .name as ts.Identifier,
                    {
                        cpp: "live_predicate",
                        type: "opaque",
                        optional: {
                            present: "live_predicate.has_value()",
                            members: new Map([
                                ["_c", { cpp: "live_predicate->caps" }],
                                ["_p", { cpp: "live_predicate->paths" }],
                            ]),
                        },
                    },
                );
                return [
                    `${indent}const std::optional<PbrLazyWidening> live_predicate = group->rebuild_ready ? group->widening : std::nullopt;`,
                ];
            }
            return undefined;
        },
    });
    const body = lowerPinnedStatements(lowerer, [
        declared("lazyCaps"),
        projectedScan,
        group,
        livePredicate,
        live,
        install,
        load,
        loadScan,
    ]);
    return `// ${context.provenance(module, "buildPbrRenderables")}
PbrLazyWidening pbr_group_build_widening(Scene& scene, const std::vector<MeshHandle>& meshes) {
    const bool has_some_shadows = upstream::pinned_scene_has_shadows(*scene.engine, scene);
    const PbrLightPaths scan_paths = pbr_scan_light_paths(scene, meshes, has_some_shadows);
${body}
    return ${lowerer.expression(widening)};
}
PbrLazyWidening build_pbr_material_group(Scene& scene, const std::vector<MeshHandle>& meshes) {
    const auto widening = pbr_group_build_widening(scene, meshes);
${gltfSceneHooks ? "    run_pbr_scene_hooks(scene, meshes);" : ""}
    return widening;
}
// ${context.provenance(recoveryModule, "rebuildSceneGpu")}
void recover_pbr_material_groups(Scene& scene) {
    const auto group = scene.state->pbr_material_group;
    if (!group || group->meshes.empty()) return;
    const std::optional<PbrLazyWidening> widening = pbr_group_build_widening(scene, group->meshes);
    compose_pbr_group(scene, *group);
${lowerPinnedBody(recovery.file, [wideningPublicationGuard(context, recovery.declaration)], { bindings: new Map(wideningPublication), calls: new Map() })}
}
`;
}

/** `if (result._w !== undefined) { meshes._w = result._w; }`: a build result publishes its widening onto the group. */
function wideningPublicationGuard(
    context: LoweringContext,
    root: ts.Node,
): ts.IfStatement {
    const [guard, ...others] = context.findNodes(
        root,
        (node): node is ts.IfStatement =>
            ts.isIfStatement(node) &&
            context.expressionMatchesShape(
                node.expression,
                "result._w !== undefined",
            ),
    );
    if (!guard || others.length)
        return context.contractError(
            root,
            "Expected one build-result widening publication.",
        );
    context.assertStatementShapes(
        root,
        [guard],
        "if (result._w !== undefined) { meshes._w = result._w; }",
        "Build-result widening publication",
    );
    return guard;
}

/**
 * The capabilities a PBR group's rebuild closure composes (`_lazyPbrCaps`)
 * and the widening predicate a group publishes over them
 * (`lazyCapsWidening`): a material swap a live closure cannot compose goes
 * to the asynchronous group rebuild, as the pin's does.
 */
function lowerPbrLazyCaps(
    context: LoweringContext,
    pbrMaterials: boolean,
): string {
    const module = pbrRenderableModule;
    const needs = pbrMaterials
        ? lowerPinnedFunction(
              context,
              "src/material/pbr/pbr-compose.ts",
              "_pbrLazyWgslNeeds",
              [
                  { pinned: "features", kind: "number", cpp: "features" },
                  {
                      pinned: "meshFeatures",
                      kind: "number",
                      cpp: "mesh_features",
                  },
              ],
              {
                  cppName: "pbr_lazy_wgsl_needs",
                  returns: "double",
              },
          )
        : "";
    const caps = context.functionDeclaration(module, "_lazyPbrCaps");
    context.assertExpressionShape(
        context.variableInitializer(caps.file, "peekFeatures"),
        "(mat: PbrMaterialProps): MaterialRenderFeatures => (mat._renderFeatures as MaterialRenderFeatures | undefined) ?? _computePbrMaterialFeatures(mat)",
        "PBR feature peek",
    );
    const [material, absent, returned, ...rest] =
        caps.declaration.body!.statements;
    if (!material || !absent || !returned || rest.length)
        context.contractError(
            caps.declaration,
            "Expected the PBR lazy-capability read.",
        );
    context.assertStatementShapes(
        caps.declaration.body!,
        [material, absent],
        `const mat = mesh.material as PbrMaterialProps | null;
         if (!mat) { return 0; }`,
        "PBR lazy-capability material guard",
    );
    const featureRead = `static_cast<double>(pinned_pbr_material_features(*scene.engine, ${recordAt("scene.engine->meshes", "mesh")}.material))`;
    // Without composed PBR variants the feature read refuses. Keep the
    // pinned absent-material guard, then return that read directly: no
    // capability arithmetic can run after it, including under MSVC LTCG.
    const statements = pbrMaterials
        ? caps.declaration.body!.statements
        : [material, absent];
    const loweredRead = lowerPinnedBody(caps.file, statements, {
        bindings: new Map<string, PinnedBinding>([
            [
                "mat._gammaAlbedo",
                { cpp: "mat->source_gamma_albedo", type: "bool" },
            ],
            ["mesh", { cpp: "mesh", type: "opaque" }],
        ]),
        calls: new Map([
            [
                "_pbrLazyWgslNeeds",
                (args: readonly string[]) =>
                    `pbr_lazy_wgsl_needs(${args.join(", ")})`,
            ],
            [
                "_meshTangentFeature",
                ([mesh]) =>
                    meshTangentFeatureCall(
                        `pbr_mesh_has_tangents(scene, ${mesh})`,
                    ),
            ],
        ]),
        expression(node) {
            if (
                context.expressionMatchesShape(
                    node,
                    "peekFeatures(mat).features",
                )
            )
                return featureRead;
            return undefined;
        },
        // The material record, and its _computePbrMaterialFeatures word from
        // the composition table.
        statement(statement, lowerer, indent) {
            const variable = ts.isVariableStatement(statement)
                ? statement.declarationList.declarations[0]
                : undefined;
            if (!variable || !ts.isIdentifier(variable.name)) return undefined;
            if (statement === material) {
                lowerer.bindLocal(variable.name, {
                    cpp: "mat",
                    type: "opaque",
                    absentCpp: "!mat",
                });
                return [
                    `${indent}const auto* mat = pbr_mesh_material(scene, mesh);`,
                ];
            }
            return undefined;
        },
        returnValue: (expression, numeric) =>
            expression
                ? numeric.expression(expression)
                : context.contractError(
                      returned,
                      "Expected the lazy-capability word.",
                  ),
    });
    const read = pbrMaterials
        ? loweredRead
        : `${loweredRead}\n    return ${featureRead};`;
    const widening = context.functionDeclaration(module, "lazyCapsWidening");
    const neededBody = lowerNeededLightPath(context, module);
    const scanBody = lowerScanLightPaths(context, module);
    const wideningReturn = finalReturn(widening.declaration.body);
    // The closure is the native record: its `_c` and `_p` are
    // `PbrLazyWidening`'s caps and paths, beside the predicate it applies.
    if (wideningReturn)
        context.assertStatementShapes(
            widening.declaration.body!,
            [wideningReturn],
            "return Object.assign((mesh: Mesh) => (caps === ALL_LAZY_CAPS ? 0 : _lazyPbrCaps(mesh) & ~caps) || missesLightPath(mesh), { _c: caps, _p: paths });",
            "PBR lazy-capability widening predicate",
        );
    const assigned =
        wideningReturn?.expression &&
        ts.isCallExpression(wideningReturn.expression)
            ? wideningReturn.expression.arguments[0]
            : undefined;
    const predicate =
        assigned && ts.isArrowFunction(assigned) ? assigned.body : undefined;
    if (!predicate || !ts.isBinaryExpression(predicate))
        return context.contractError(
            widening.declaration,
            "Expected the widening predicate's capability-or-light test.",
        );
    const applies = new PinnedNumericLowerer(widening.file, {
        bindings: new Map(),
        calls: new Map([["_lazyPbrCaps", lazyCapsCall]]),
    });
    applies.bindPorts(
        [
            ["mesh", { cpp: "mesh", type: "opaque" }],
            ["caps", { cpp: "widening->caps", type: "scalar" }],
        ],
        predicate.left,
    );
    const capsMissCpp = applies.expression(predicate.left);
    const missesBody = lowerMissesLightPath(context, widening.declaration);
    return `${needs}
${
    pbrMaterials
        ? `
// The mesh's \`_gpu.tangentBuffer\` port; a mesh with no geometry has none.
bool pbr_mesh_has_tangents(const Scene& scene, MeshHandle mesh) {
    const auto geometry = ${recordAt("scene.engine->meshes", "mesh")}.geometry;
    return geometry != invalid_handle && scene.engine->geometries.at(geometry).has_tangents;
}
`
        : ""
}
// ${context.provenance(module, "_lazyPbrCaps")}
double pbr_lazy_caps(const Scene& scene, MeshHandle mesh) {
${read}
}
// ${context.provenance(module, "_neededLightPath")}: no material or no light
// needs none (nullopt), the multi-light loop an empty type, else that
// single-light block.
std::optional<std::string_view> pbr_needed_light_path(const Scene& scene, MeshHandle mesh, bool has_shadows) {
${neededBody}
}
// ${context.provenance(module, "buildPbrRenderables")}'s scanLightPaths.
PbrLightPaths pbr_scan_light_paths(const Scene& scene, const std::vector<MeshHandle>& meshes, bool has_some_shadows) {
    PbrLightPaths paths;
    // Its other outputs gate WGSL loads composition settled.
    [[maybe_unused]] bool has_any_affected_light = false;
    [[maybe_unused]] bool needs_single_light_path = false;
${scanBody}
    return paths;
}
// ${context.provenance(module, "lazyCapsWidening", "missesLightPath")}
bool pbr_misses_light_path(const Scene& scene, MeshHandle mesh, const PbrLazyWidening& widening) {
${missesBody}
}
// The published predicate, applied: \`group._w?.(mesh)\` is truthy.
bool pbr_lazy_widening_applies(const Scene& scene, MeshHandle mesh, const std::optional<PbrLazyWidening>& widening) {
    return widening && (${capsMissCpp} != 0.0 || pbr_misses_light_path(scene, mesh, *widening));
}
`;
}

/** `LoadedLightPaths`, the closure's loaded light WGSL, as `PbrLightPaths`. */
const loadedLightPaths: PinnedRecordShape = {
    cpp: "PbrLightPaths",
    members: [
        {
            name: "_s",
            read: (owner) =>
                new Map([
                    ["", { cpp: `${owner}.single`, type: "string-list" }],
                ]),
            store: (value) => value,
        },
        {
            name: "_m",
            read: (owner) =>
                new Map([["", { cpp: `${owner}.multi`, type: "bool" }]]),
            store: (value) => value,
        },
    ],
};

/** `buildPbrRenderables`' scanLightPaths, filling the paths it loads. */
function lowerScanLightPaths(context: LoweringContext, module: string): string {
    const { file, declaration } = context.functionDeclaration(
        module,
        "buildPbrRenderables",
    );
    const scan = context.variableInitializer(declaration, "scanLightPaths");
    if (!ts.isArrowFunction(scan) || !ts.isBlock(scan.body))
        return context.contractError(scan, "Expected the light path scan.");
    return lowerPinnedBody(file, scan.body.statements, {
        bindings: new Map<string, PinnedBinding>([
            [
                "meshes",
                collectionBinding(
                    "meshes",
                    memberElement(
                        new Map([
                            [
                                "mesh.receiveShadows",
                                {
                                    cpp: `${recordAt("scene.engine->meshes", "mesh")}.receives_shadows`,
                                    type: "bool",
                                },
                            ],
                        ]),
                    ),
                ),
            ],
            ["scene.lights", { cpp: "scene.lights", type: "opaque" }],
            ["singleLightTypes", { cpp: "paths.single", type: "string-list" }],
            ["needsMultiLightPath", { cpp: "paths.multi", type: "bool" }],
            [
                "hasAnyAffectedLight",
                { cpp: "has_any_affected_light", type: "bool" },
            ],
            [
                "needsSingleLightPath",
                { cpp: "needs_single_light_path", type: "bool" },
            ],
            ["hasSomeShadows", { cpp: "has_some_shadows", type: "bool" }],
        ]),
        calls: new Map([
            [
                "getPackedSingleLightType",
                () => "std::string(lights.single_type)",
            ],
        ]),
        statement(statement, lowerer, indent) {
            const variable = ts.isVariableStatement(statement)
                ? statement.declarationList.declarations[0]
                : undefined;
            return variable &&
                ts.isIdentifier(variable.name) &&
                variable.name.text === "lr"
                ? lightSelectionStatement(lowerer, variable.name, indent)
                : undefined;
        },
    });
}

/**
 * The pin's light-selection encoding: positive one past the single light's
 * index, else minus the count. The native selection names that light by its
 * type, which is all `getPackedSingleLightType` reads off the index.
 */
function lightSelectionStatement(
    lowerer: PinnedNumericLowerer,
    name: ts.Identifier,
    indent: string,
): readonly string[] {
    lowerer.bindLocal(name, { cpp: "lr", type: "scalar" });
    return [
        `${indent}const auto lights = upstream::mesh_light_selection(*scene.engine, scene, mesh);`,
        `${indent}const double lr = lights.count == 1 ? 1.0 : -static_cast<double>(lights.count);`,
    ];
}

/** `_neededLightPath`, its null, `true` and type answers as an optional type. */
function lowerNeededLightPath(
    context: LoweringContext,
    module: string,
): string {
    const { file, declaration } = context.functionDeclaration(
        module,
        "_neededLightPath",
    );
    const answer = (
        expression: ts.Expression,
        lowerer: PinnedNumericLowerer,
    ): string => {
        const node = context.unwrapExpression(expression);
        if (node.kind === ts.SyntaxKind.NullKeyword) return "std::nullopt";
        if (node.kind === ts.SyntaxKind.TrueKeyword)
            return "std::string_view{}";
        const selection = conditionalExpression(node);
        if (selection) {
            const [whenTrue, whenFalse] = selectionArms(selection);
            return `${lowerer.expression(selection.condition)} ? std::optional<std::string_view>{${answer(whenTrue, lowerer)}} : std::optional<std::string_view>{${answer(whenFalse, lowerer)}}`;
        }
        return lowerer.expression(node);
    };
    return lowerPinnedBody(file, declaration.body!.statements, {
        bindings: new Map<string, PinnedBinding>([
            ["scene", { cpp: "scene", type: "opaque" }],
            ["scene.lights", { cpp: "scene.lights", type: "opaque" }],
            ["mesh", { cpp: "mesh", type: "opaque" }],
            ["hasShadows", { cpp: "has_shadows", type: "bool" }],
            [
                "mesh.receiveShadows",
                {
                    cpp: `${recordAt("scene.engine->meshes", "mesh")}.receives_shadows`,
                    type: "bool",
                },
            ],
            ...["PBR2_NO_COLOR_OUTPUT", "PBR2_ESM_SHADOW_OUTPUT"].map(
                (name): [string, PinnedBinding] => [
                    name,
                    {
                        cpp: `${context.pinnedNumber(file, name)}u`,
                        type: "scalar",
                    },
                ],
            ),
        ]),
        calls: new Map([
            ["getPackedSingleLightType", () => "lights.single_type"],
        ]),
        statement(statement, lowerer, indent) {
            const variable = ts.isVariableStatement(statement)
                ? statement.declarationList.declarations[0]
                : undefined;
            if (!variable || !ts.isIdentifier(variable.name)) return undefined;
            if (variable.name.text === "mat") {
                lowerer.bindLocal(variable.name, {
                    cpp: "mat",
                    type: "opaque",
                    absentCpp: "!mat",
                });
                return [
                    `${indent}const auto* mat = pbr_mesh_material(scene, mesh);`,
                ];
            }
            // The record's pass bits are its `features2` past composition.
            if (variable.name.text === "features2") {
                lowerer.bindLocal(variable.name, {
                    cpp: "features2",
                    type: "scalar",
                });
                return [
                    `${indent}const double features2 = ${pbrPassFeatures2Cpp(context, "(*mat)")};`,
                ];
            }
            if (variable.name.text === "lr")
                return lightSelectionStatement(lowerer, variable.name, indent);
            return undefined;
        },
        returnValue: (expression, lowerer) =>
            expression
                ? answer(expression, lowerer)
                : context.contractError(
                      declaration,
                      "Expected the needed light path.",
                  ),
    });
}

/**
 * The widening's `missesLightPath`, over the needed path's optional type:
 * `null` is no value and `true` the empty type.
 */
function lowerMissesLightPath(
    context: LoweringContext,
    widening: ts.FunctionDeclaration,
): string {
    const misses = context.variableInitializer(widening, "missesLightPath");
    if (!ts.isArrowFunction(misses) || !ts.isBlock(misses.body))
        return context.contractError(
            widening,
            "Expected the widening's missesLightPath closure.",
        );
    return lowerPinnedBody(widening.getSourceFile(), misses.body.statements, {
        bindings: new Map<string, PinnedBinding>([
            ["paths._m", { cpp: "widening.paths.multi", type: "bool" }],
            ["paths._s", { cpp: "widening.paths.single", type: "string-list" }],
        ]),
        calls: new Map(),
        // `true` is the multi-light loop, natively the empty type.
        expression(node) {
            return ts.isBinaryExpression(node) &&
                node.operatorToken.kind ===
                    ts.SyntaxKind.EqualsEqualsEqualsToken &&
                ts.isIdentifier(node.left) &&
                node.left.text === "needed" &&
                node.right.kind === ts.SyntaxKind.TrueKeyword
                ? "needed->empty()"
                : undefined;
        },
        statement(statement, lowerer, indent) {
            const variable = ts.isVariableStatement(statement)
                ? statement.declarationList.declarations[0]
                : undefined;
            if (
                !variable ||
                !ts.isIdentifier(variable.name) ||
                variable.name.text !== "needed" ||
                !variable.initializer ||
                !context.expressionMatchesShape(
                    variable.initializer,
                    "_neededLightPath(scene, mesh, hasShadows)",
                )
            )
                return undefined;
            lowerer.bindLocal(variable.name, {
                cpp: "(*needed)",
                type: "string",
                absentCpp: "!needed.has_value()",
                absentValue: "null",
            });
            return [
                `${indent}const std::optional<std::string_view> needed = pbr_needed_light_path(scene, mesh, widening.has_shadows);`,
            ];
        },
        returnValue: (expression, lowerer) =>
            expression
                ? lowerer.expression(expression)
                : context.contractError(
                      misses,
                      "Expected the missed light path.",
                  ),
    });
}

function lowerPbrGroupUpdates(context: LoweringContext): string {
    const swap = context.functionDeclaration(
        "src/scene/scene-material-swap.ts",
        "processMaterialSwaps",
    );
    const returned = swap.declaration.body!.statements.at(-1);
    const returnedExpr =
        returned && ts.isReturnStatement(returned) && returned.expression
            ? context.unwrapExpression(returned.expression)
            : undefined;
    const drainImport =
        returnedExpr &&
        ts.isBinaryExpression(returnedExpr) &&
        returnedExpr.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        context.expressionMatchesShape(returnedExpr.left, "scene._swapDrain")
            ? context.unwrapExpression(returnedExpr.right)
            : undefined;
    if (
        !drainImport ||
        !ts.isCallExpression(drainImport) ||
        !ts.isPropertyAccessExpression(drainImport.expression) ||
        drainImport.expression.name.text !== "then"
    )
        context.contractError(
            swap.declaration,
            "Expected the asynchronous first-build import continuation.",
        );
    context.assertExpressionShape(
        drainImport.expression.expression,
        'import("./scene-runtime-mesh-build.js")',
        "First-build module boundary",
    );
    const continuation = drainImport.arguments[0];
    if (!continuation)
        context.contractError(
            returned!,
            "Expected the first-build continuation.",
        );
    context.assertExpressionShape(
        continuation,
        "({ C }) => C(scene, builds, pending)",
        "First-build continuation dispatch",
    );
    const loop = swap.declaration.body!.statements.find(ts.isForOfStatement);
    if (!loop || !ts.isBlock(loop.statement))
        context.contractError(
            swap.declaration,
            "Expected the material swap mesh loop.",
        );
    const old = context.variableInitializer(loop, "old").parent.parent.parent;
    if (!ts.isVariableStatement(old))
        context.contractError(loop, "Expected the material swap GPU boundary.");
    const directBuild = context.variableInitializer(loop, "built").parent.parent
        .parent;
    const prefix = [
        ...loop.statement.statements.slice(
            0,
            loop.statement.statements.indexOf(old),
        ),
        directBuild as ts.Statement,
    ];
    const bindings = new Map<string, PinnedBinding>([
        ["mat", { cpp: "mat", type: "opaque", absentCpp: "!mat" }],
        ["runtimeBuild", { cpp: "runtimeBuild", type: "bool" }],
        ["group", { cpp: "group", type: "opaque", absentCpp: "!group" }],
        ["rebuild", { cpp: "rebuild", type: "bool" }],
        ["q[0]", { cpp: "!queue.empty()", type: "bool" }],
        ["q", collectionBinding("queue")],
        [
            "scene._runtimeBuilds?.w",
            { cpp: "false", type: "bool", staticallyAbsent: true },
        ],
        [
            "firstBuilds",
            {
                cpp: "first_builds",
                type: "opaque",
                absentCpp: "first_builds.empty()",
            },
        ],
    ]);
    const queueDeclaration = swap.declaration.body!.statements[0]!;
    const queueGuard = swap.declaration.body!.statements[1]!;
    const queueClear = swap.declaration.body!.statements.find(
        (node) =>
            ts.isExpressionStatement(node) &&
            context.expressionMatchesShape(node.expression, "q.length = 0"),
    );
    const noBuilds = swap.declaration.body!.statements.find(
        (node) =>
            ts.isIfStatement(node) &&
            context.expressionMatchesShape(node.expression, "!firstBuilds"),
    );
    if (!queueClear || !noBuilds)
        context.contractError(
            swap.declaration,
            "Expected material swap queue completion.",
        );
    const projectedLoop = ts.factory.updateForOfStatement(
        loop,
        loop.awaitModifier,
        loop.initializer,
        loop.expression,
        ts.factory.updateBlock(loop.statement, prefix),
    );
    const select = lowerPinnedBody(
        swap.file,
        [queueDeclaration, queueGuard, projectedLoop, queueClear, noBuilds],
        {
            bindings,
            calls: new Map(),

            returnValue: (expression) => {
                if (expression)
                    context.assertExpressionShape(
                        expression,
                        "pending",
                        "Native swap completion",
                    );
                return expression
                    ? "dispatch_pbr_runtime_builds(scene, runtime_builds, {})"
                    : "";
            },
            statement(statement, _lowerer, indent) {
                if (
                    ts.isVariableStatement(statement) &&
                    statement.declarationList.declarations.length === 1
                ) {
                    const variable = statement.declarationList.declarations[0]!;
                    if (
                        !ts.isIdentifier(variable.name) ||
                        !variable.initializer
                    )
                        return undefined;
                    if (statement === directBuild)
                        return [
                            `${indent}publish_single_material_output(scene, mesh, group);`,
                        ];
                    const named = new Map([
                        [
                            "q",
                            [
                                "scene._materialSwapQueue",
                                "auto& queue = scene.state->pbr_material_swap_queue;",
                            ],
                        ],
                        [
                            "mat",
                            [
                                "mesh.material",
                                "const auto* mat = pbr_mesh_material(scene, mesh);",
                            ],
                        ],
                        [
                            "runtimeBuild",
                            [
                                "mesh._runtimeThinBuild",
                                `const bool runtimeBuild = ${recordAt("scene.engine->meshes", "mesh")}.source_runtime_thin_builder;`,
                            ],
                        ],
                        [
                            "group",
                            [
                                "scene._groups.get(mat._buildGroup)",
                                "const auto group = scene_material_group(scene, source_material_group_key(*mat));",
                            ],
                        ],
                        [
                            "rebuild",
                            [
                                "group?.r",
                                "const bool rebuild = group && group->rebuild_ready;",
                            ],
                        ],
                    ]);
                    const value = named.get(variable.name.text);
                    if (!value) return undefined;
                    context.assertExpressionShape(
                        variable.initializer,
                        value[0]!,
                        "PBR material swap selection",
                    );
                    return value[1] ? [`${indent}${value[1]}`] : [];
                }
                if (ts.isExpressionStatement(statement)) {
                    if (
                        context.expressionMatchesShape(
                            statement.expression,
                            "pending = scene._swapDrain = runtimeBuild(scene, mesh, pending)",
                        )
                    )
                        return [
                            `${indent}runtime_builds.push_back({mesh, ${recordAt("scene.engine->meshes", "mesh")}.material});`,
                        ];
                    if (
                        context.expressionMatchesShape(
                            statement.expression,
                            "(firstBuilds ??= []).push([mesh, mat, mesh._renderableGen])",
                        )
                    )
                        return [
                            `${indent}first_builds.push_back({mesh, ${recordAt("scene.engine->meshes", "mesh")}.material});`,
                        ];
                    if (
                        context.expressionMatchesShape(
                            statement.expression,
                            "q.length = 0",
                        )
                    )
                        return [`${indent}queue.clear();`];
                }
                return undefined;
            },
            expression(node) {
                if (context.expressionMatchesShape(node, "group._w?.(mesh)"))
                    return "(group && pbr_lazy_widening_applies(scene, mesh, group->widening))";
                return undefined;
            },
        },
    );
    const rebuild = context.functionDeclaration(
        "src/scene/scene-rebuild.ts",
        "rebuildSceneGroups",
    );
    const guard = rebuild.declaration.body!.statements.find(ts.isIfStatement);
    if (!guard)
        context.contractError(
            rebuild.declaration,
            "Expected the scene group rebuild guard.",
        );
    const rebuildGuard = lowerPinnedBody(rebuild.file, [guard], {
        bindings: new Map([
            [
                "ctx._built",
                { cpp: "scene.state->material_groups_built", type: "bool" },
            ],
            ["force", { cpp: "force", type: "bool" }],
        ]),
        calls: new Map(),

        returnValue: (expression) => {
            if (expression)
                context.contractError(
                    expression,
                    "Expected a void group rebuild guard.",
                );
            return "";
        },
    });
    return `${lowerPbrGroupReconciliation(context)}
void rebuild_pbr_material_group(Scene& scene, bool force = false, bool reconcile = false) {
${rebuildGuard}
    if (reconcile) reconcile_pbr_material_group(scene);
    bool rearmed = false, aborted = false;
    if (scene.state->source_material_groups) for (const auto& [builder, group] : *scene.state->source_material_groups) {
    if (!reconcile && builder != 1) continue;
    const auto rebuild_group = [&] {
${lowerPbrGroupRebuildBody(context)}
    };
    rebuild_group();
    }
    if (reconcile && !rearmed && !aborted) scene.state->material_group_rebuild_pending = false;
}

struct PbrPendingGroupBuild { MeshHandle mesh; std::optional<MaterialHandle> material; };
${lowerPbrRuntimeDispatch(context)}
void process_pbr_material_swaps(Scene& scene) {
    std::vector<PbrPendingGroupBuild> first_builds, runtime_builds;
${select}
    dispatch_pbr_runtime_builds(scene, runtime_builds, first_builds);
}
`;
}

/** Preserve the pin's insertion-ordered builder map through the shared JS Map carrier. */
function lowerPbrGroupReconciliation(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        "src/scene/scene-rebuild.ts",
        "rebuildSceneGroups",
    );
    const functions = context.findNodes(
        declaration,
        (node): node is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(node) &&
            node.name?.text === "reconcileGroups",
    );
    const reconcile = functions[0];
    if (functions.length !== 1 || !reconcile?.body)
        context.contractError(declaration, "Expected group reconciliation.");
    const bindings = new Map<string, PinnedBinding>([
        ["build", { cpp: "build", type: "scalar" }],
        ["list", { cpp: "list", type: "opaque", absentCpp: "!list" }],
        ["group.length", { cpp: "group->meshes.size()", type: "scalar" }],
        ["next.length", { cpp: "next.size()", type: "scalar" }],
        ["scene.meshes", collectionBinding("scene.meshes")],
    ]);
    const lower = (
        statements: readonly ts.Statement[],
        indent = "    ",
    ): string =>
        lowerPinnedBody(
            file,
            statements,
            {
                bindings,
                calls: new Map(),

                expression(node) {
                    if (
                        context.expressionMatchesShape(
                            node,
                            "next.some((mesh, i) => group[i] !== mesh)",
                        )
                    )
                        return "!std::equal(next.begin(), next.end(), group->meshes.begin(), [](MeshHandle a, MeshHandle b) { return a.value == b.value; })";
                    return undefined;
                },
                statement(node, _numeric, depth) {
                    if (ts.isVariableStatement(node)) {
                        const variable = node.declarationList.declarations[0];
                        if (
                            node.declarationList.declarations.length !== 1 ||
                            !variable ||
                            !ts.isIdentifier(variable.name) ||
                            !variable.initializer
                        )
                            return undefined;
                        const declarations = new Map([
                            [
                                "wanted",
                                [
                                    "new Map<MeshGroupBuilder, Mesh[]>()",
                                    "SourceMaterialGroups wanted;",
                                ],
                            ],
                            [
                                "build",
                                [
                                    "mesh.material?._buildGroup",
                                    "const auto* material = pbr_mesh_material(scene, mesh);\nconst auto build = material ? source_material_group_key(*material) : std::uint64_t{0};",
                                ],
                            ],
                            [
                                "list",
                                [
                                    "wanted.get(build)",
                                    "const auto list = material_group_map_get(wanted, build);",
                                ],
                            ],
                            [
                                "next",
                                [
                                    "wanted.get(build) ?? []",
                                    "const auto wanted_group = material_group_map_get(wanted, build);\nconst auto next = wanted_group ? wanted_group->meshes : std::vector<MeshHandle>{};",
                                ],
                            ],
                            [
                                "group",
                                [
                                    "next as SceneMeshGroup",
                                    "const auto group = next;",
                                ],
                            ],
                        ]);
                        const value = declarations.get(variable.name.text);
                        if (!value) return undefined;
                        const name = variable.name.text;
                        _numeric.bindPorts(
                            [...bindings].filter(
                                ([port]) =>
                                    port === name ||
                                    port.startsWith(`${name}.`),
                            ),
                            variable,
                        );
                        context.assertExpressionShape(
                            variable.initializer,
                            value[0]!,
                            "PBR group reconciliation carrier",
                        );
                        return value[1]!
                            .split("\n")
                            .map((line) => depth + line);
                    }
                    if (
                        ts.isForOfStatement(node) &&
                        ts.isBlock(node.statement) &&
                        ts.isVariableDeclarationList(node.initializer)
                    ) {
                        const variable = node.initializer.declarations[0];
                        if (
                            !variable ||
                            !ts.isArrayBindingPattern(variable.name)
                        )
                            return undefined;
                        const names = variable.name.elements.map((element) =>
                            ts.isBindingElement(element) &&
                            ts.isIdentifier(element.name)
                                ? element.name.text
                                : "",
                        );
                        if (
                            context.expressionMatchesShape(
                                node.expression,
                                "scene._groups",
                            ) &&
                            names.join(",") === "build,group"
                        )
                            return [
                                `${depth}if (scene.state->source_material_groups) for (const auto& [build, group] : *scene.state->source_material_groups) {`,
                                lower(
                                    node.statement.statements,
                                    depth + "    ",
                                ),
                                `${depth}}`,
                            ];
                        if (
                            context.expressionMatchesShape(
                                node.expression,
                                "wanted",
                            ) &&
                            names.join(",") === "build,next"
                        )
                            return [
                                `${depth}for (const auto& [build, next] : wanted) {`,
                                lower(
                                    node.statement.statements,
                                    depth + "    ",
                                ),
                                `${depth}}`,
                            ];
                        context.contractError(
                            node,
                            "Expected the source builder reconciliation map traversal.",
                        );
                    }
                    if (ts.isExpressionStatement(node)) {
                        const operations = new Map([
                            [
                                "list.push(mesh)",
                                "list->meshes.push_back(mesh);",
                            ],
                            [
                                "wanted.set(build, [mesh])",
                                "auto created = std::make_shared<SourceMaterialGroupState>(); created->meshes.push_back(mesh); wanted.set(build, created);",
                            ],
                            ["group.length = 0", "group->meshes.clear();"],
                            [
                                "group.push(...next)",
                                "group->meshes.insert(group->meshes.end(), next.begin(), next.end());",
                            ],
                            [
                                "wanted.delete(build)",
                                "(void)wanted.erase(build);",
                            ],
                            [
                                "scene._groups.set(build, group)",
                                "store_scene_material_group(scene, build, group);",
                            ],
                        ]);
                        for (const [shape, cpp] of operations)
                            if (
                                context.expressionMatchesShape(
                                    node.expression,
                                    shape,
                                )
                            )
                                return [`${depth}${cpp}`];
                    }
                    return undefined;
                },
            },
            indent,
        );
    return `void reconcile_pbr_material_group(Scene& scene) {\n${lower(reconcile.body.statements)}\n}\n`;
}

function lowerPbrGroupRebuildBody(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        "src/scene/scene-rebuild.ts",
        "rebuildSceneGroups",
    );
    const initializer = context.variableInitializer(declaration, "groupMeshes");
    const variable = initializer.parent.parent.parent;
    if (!ts.isVariableStatement(variable) || !ts.isBlock(variable.parent))
        context.contractError(initializer, "Expected the live rebuild group.");
    const empty =
        variable.parent.statements[
            variable.parent.statements.indexOf(variable) + 1
        ];
    const wideningGuard = wideningPublicationGuard(context, declaration);
    const emptyGroup = context.findNodes(
        declaration,
        (node): node is ts.IfStatement =>
            ts.isIfStatement(node) &&
            context.expressionMatchesShape(
                node.expression,
                "meshes.length === 0",
            ),
    )[0];
    if (!empty || !emptyGroup)
        context.contractError(
            declaration,
            "Expected the group rebuild publication.",
        );
    const dropFunctions = context.findNodes(
        declaration,
        (node): node is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(node) &&
            node.name?.text === "dropGroupOutput",
    );
    const drop = dropFunctions[0];
    if (dropFunctions.length !== 1 || !drop?.body)
        context.contractError(
            declaration,
            "Expected the group output teardown.",
        );
    const retainedDrop = drop.body.statements.filter((node) => {
        if (
            !ts.isExpressionStatement(node) ||
            !ts.isBinaryExpression(node.expression)
        )
            return false;
        const expression = node.expression;
        return ["meshes.r", "ctx._rebuildHook", "rearmed"].some((shape) =>
            context.expressionMatchesShape(expression.left, shape),
        );
    });
    if (retainedDrop.length !== 3)
        context.contractError(
            drop,
            "Expected group readiness teardown and rebuild rearming.",
        );
    const dropSource = (indent: string) =>
        `${indent}drop_material_group_outputs(scene, group);\n` +
        lowerPinnedBody(
            file,
            retainedDrop,
            {
                bindings: new Map([
                    ["meshes.r", { cpp: "group->rebuild_ready", type: "bool" }],
                    [
                        "ctx._rebuildHook",
                        {
                            cpp: "scene.state->material_group_rebuild_pending",
                            type: "bool",
                        },
                    ],
                    ["rearmRebuild", { cpp: "true", type: "bool" }],
                    ["rearmed", { cpp: "rearmed", type: "bool" }],
                ]),
                calls: new Map(),
                expression(node) {
                    if (ts.isIdentifier(node) && node.text === "undefined")
                        return "false";
                    return undefined;
                },
            },
            indent,
        );
    const bindings = new Map<string, PinnedBinding>([
        ["groupMeshes.length", { cpp: "group_meshes.size()", type: "scalar" }],
        ["mesh", { cpp: "mesh", type: "opaque" }],
        [
            "mesh.material?._buildGroup",
            {
                cpp: "(pbr_mesh_material(scene, mesh) ? source_material_group_key(*pbr_mesh_material(scene, mesh)) : std::uint64_t{0})",
                type: "scalar",
            },
        ],
        ["builder", { cpp: "builder", type: "scalar" }],
        [
            "meshes.length",
            {
                cpp: "static_cast<double>(group->meshes.size())",
                type: "scalar",
            },
        ],
        ["meshes.o", { cpp: "group->rebuild_ready", type: "bool" }],
        ["meshes.r", { cpp: "group->rebuild_ready", type: "bool" }],
        ["changed", { cpp: "changed", type: "bool" }],
        ...wideningPublication,
    ]);
    const scope = {
        bindings,
        calls: new Map([
            [
                "ctx.meshes.includes",
                (args: readonly string[]) =>
                    `pbr_mesh_list_contains(scene.meshes, ${args.join(", ")})`,
            ],
        ]),

        statement(
            node: ts.Statement,
            numeric: import("./pinned-numeric-lowerer.js").PinnedNumericLowerer,
            indent: string,
        ) {
            if (ts.isContinueStatement(node)) return [`${indent}return;`];
            if (node === variable) {
                const call = context.unwrapExpression(initializer);
                if (
                    !ts.isCallExpression(call) ||
                    !context.expressionMatchesShape(
                        call.expression,
                        "[...meshes].filter",
                    ) ||
                    call.arguments.length !== 1 ||
                    !ts.isArrowFunction(call.arguments[0]!) ||
                    ts.isBlock(call.arguments[0].body)
                )
                    context.contractError(
                        initializer,
                        "Expected the live PBR group filter.",
                    );
                numeric.bindPorts(
                    [...bindings].filter(
                        ([port]) => port === "mesh" || port.startsWith("mesh."),
                    ),
                    call.arguments[0].body,
                );
                numeric.bindPorts(
                    [
                        [
                            "groupMeshes.length",
                            bindings.get("groupMeshes.length")!,
                        ],
                    ],
                    variable,
                );
                return [
                    `${indent}std::vector<MeshHandle> group_meshes;`,
                    `${indent}for (const auto mesh : group->meshes) {`,
                    `${indent}    if (${numeric.expression(call.arguments[0].body)}) group_meshes.push_back(mesh);`,
                    `${indent}}`,
                ];
            }
            if (ts.isExpressionStatement(node)) {
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "dropGroupOutput(builder, meshes)",
                    )
                )
                    return [dropSource(indent)];
                if (
                    context.expressionMatchesShape(
                        node.expression,
                        "changed = true",
                    )
                )
                    return [];
            }
            return undefined;
        },
        returnValue: (expression: ts.Expression | undefined) => {
            if (expression)
                context.contractError(
                    expression,
                    "Expected an empty group rebuild return.",
                );
            return "";
        },
    };
    // Native constructors resolve within the queued continuation. Source transaction
    // cancellation gates output replacement and its captured material identities.
    return `${lowerPinnedBody(file, [emptyGroup, variable, empty], scope)}
    const auto outputs = capture_material_outputs(scene, group_meshes);
    // The build result's _w, absent for a builder that omits it.
    std::optional<PbrLazyWidening> widening;
    if (builder == 1) {
        const auto rebuilt = run_pbr_rebuild_transaction(scene, group_meshes, build_pbr_material_group);
        if (!rebuilt) { aborted = true; return; }
        widening = *rebuilt;
        compose_pbr_group(scene, *group);
    } else if (builder == 2) {
        compose_standard_fog(*scene.state);
    }
    group->rebuild_ready = true;
${lowerPinnedBody(file, [wideningGuard], scope)}
    publish_full_material_outputs(scene, group, outputs);`;
}

function lowerPbrRuntimeDispatch(context: LoweringContext): string {
    const module = "src/scene/scene-runtime-mesh-build.ts";
    const a = context.functionDeclaration(module, "A"),
        b = context.functionDeclaration(module, "B"),
        c = context.functionDeclaration(module, "C");
    const move = context.functionDeclaration(module, "moveRuntimeMeshToGroup");
    const thin = context.functionDeclaration(
        "src/mesh/thin-instance.ts",
        "buildRuntimeThinMesh",
    );
    context.assertStatementShapes(
        thin.declaration,
        thin.declaration.body!.statements,
        'return import("../scene/scene-runtime-mesh-build.js").then((module) => module.A(scene, material, mesh, pending)).catch((error: unknown) => { if (_isRuntimeBuildLive(scene, mesh, material, generation)) { _reportRuntimeBuildError(scene, error); } });',
        "Runtime thin-instance group dispatch",
    );
    const moveBody = move.declaration.body!.statements;
    const bindings = new Map<string, PinnedBinding>([
        [
            "material",
            {
                cpp: "material.value",
                type: "scalar",
                absentCpp: "material.value >= scene.engine->materials.size()",
            },
        ],
        ["mesh", { cpp: "mesh", type: "opaque" }],
        [
            "mesh.material",
            {
                cpp: `${recordAt("scene.engine->meshes", "mesh")}.material.value`,
                type: "scalar",
            },
        ],
        ["scene._z", { cpp: "scene.disposed", type: "bool" }],
        ["target", { cpp: "target", type: "opaque", absentCpp: "!target" }],
        ["builder", { cpp: "builder", type: "scalar" }],
        ["groupBuilder", { cpp: "groupBuilder", type: "scalar" }],
    ]);
    const lower = (
        file: ts.SourceFile,
        statements: readonly ts.Statement[],
    ): string =>
        lowerPinnedBody(file, statements, {
            bindings,
            calls: new Map([
                [
                    "scene.meshes.includes",
                    (args) =>
                        `pbr_mesh_list_contains(scene.meshes, ${args.join(", ")})`,
                ],
                [
                    "target.includes",
                    (args) =>
                        `pbr_mesh_list_contains(target->meshes, ${args.join(", ")})`,
                ],
                [
                    "target.push",
                    (args) => `target->meshes.push_back(${args.join(", ")})`,
                ],
                [
                    "meshes.indexOf",
                    (args) =>
                        `source_group_mesh_index(meshes->meshes, ${args.join(", ")})`,
                ],
            ]),

            returnValue: () => "",
            statement(node, _numeric, indent): string[] | undefined {
                if (ts.isForOfStatement(node)) {
                    if (
                        !ts.isBlock(node.statement) ||
                        !ts.isVariableDeclarationList(node.initializer)
                    )
                        context.contractError(
                            node,
                            "Expected runtime group migration body.",
                        );
                    const binding = node.initializer.declarations[0]?.name;
                    if (
                        !binding ||
                        !ts.isArrayBindingPattern(binding) ||
                        binding.elements
                            .map((element) =>
                                ts.isBindingElement(element) &&
                                ts.isIdentifier(element.name)
                                    ? element.name.text
                                    : "",
                            )
                            .join(",") !== "groupBuilder,meshes"
                    )
                        context.contractError(
                            node,
                            "Expected runtime builder and mesh-list identities.",
                        );
                    context.assertExpressionShape(
                        node.expression,
                        "scene._groups",
                        "Runtime source group traversal",
                    );
                    return [
                        `${indent}if (scene.state->source_material_groups) for (const auto& [groupBuilder, meshes] : *scene.state->source_material_groups) {`,
                        lower(file, node.statement.statements),
                        `${indent}}`,
                    ];
                }
                if (ts.isVariableStatement(node)) {
                    const variable = node.declarationList.declarations[0];
                    if (
                        variable &&
                        ts.isIdentifier(variable.name) &&
                        variable.name.text === "index"
                    )
                        return undefined;
                    context.assertStatementShapes(
                        node,
                        [node],
                        "const target = getMaterialGroup(scene, builder);",
                        "Runtime PBR group target",
                    );
                    return [
                        `${indent}auto target = get_scene_material_group(scene, builder);`,
                    ];
                }
                if (ts.isExpressionStatement(node)) {
                    if (
                        context.expressionMatchesShape(
                            node.expression,
                            "meshes.splice(index, 1)",
                        )
                    )
                        return [
                            `${indent}meshes->meshes.erase(meshes->meshes.begin() + static_cast<std::ptrdiff_t>(index));`,
                        ];
                }
                return undefined;
            },
        });
    const loop = c.declaration.body!.statements.find(ts.isForOfStatement);
    if (
        !loop ||
        !ts.isBlock(loop.statement) ||
        !ts.isVariableDeclarationList(loop.initializer)
    )
        context.contractError(
            c.declaration,
            "Expected runtime build request traversal.",
        );
    const requestBinding = loop.initializer.declarations[0]?.name;
    if (
        !requestBinding ||
        !ts.isArrayBindingPattern(requestBinding) ||
        requestBinding.elements
            .map((element) =>
                ts.isBindingElement(element) && ts.isIdentifier(element.name)
                    ? element.name.text
                    : "",
            )
            .join(",") !== "mesh,material"
    )
        context.contractError(
            loop,
            "Expected runtime build request [mesh, material] binding.",
        );
    context.assertExpressionShape(
        loop.expression,
        "requests",
        "Runtime build request list",
    );
    context.assertStatementShapes(
        loop,
        loop.statement.statements,
        "chain = A(scene, material, mesh, chain);",
        "Runtime build dispatch order",
    );
    const dispatch = `    for (const auto& entry : meshes) {\n        const auto mesh = entry.mesh;\n        queue_runtime_pbr_group(scene, entry.material ? *entry.material : ${recordAt("scene.engine->meshes", "mesh")}.material, mesh, pending);\n    }`;
    const preBuiltBranch = b.declaration.body!.statements[1];
    const moveCallStatement = b.declaration.body!.statements[2];
    if (!preBuiltBranch || !moveCallStatement)
        context.contractError(
            b.declaration,
            "Expected pre-built runtime group guard and migration.",
        );
    context.assertStatementShapes(
        b.declaration,
        [preBuiltBranch],
        `if (!scene._built && !scene._groups.get(builder)?.r) {
            const disposers = scene._meshDisposables.get(mesh);
            scene._meshDisposables.delete(mesh);
            retireMeshRenderable(scene, mesh, disposers);
            moveRuntimeMeshToGroup(scene, builder, mesh);
            return Promise.resolve();
        }`,
        "Pre-built runtime group deferral",
    );
    context.assertStatementShapes(
        b.declaration,
        [moveCallStatement],
        "moveRuntimeMeshToGroup(scene, builder, mesh);",
        "Runtime group membership move",
    );
    const preBuiltDefer = `    if (!scene.state->material_groups_built) {
        const auto current = scene_material_group(scene, builder);
        if (!current || !current->rebuild_ready) {
            std::erase_if(scene.state->material_outputs, [mesh](const auto& output) { return output->mesh == mesh; });
            (void)move_runtime_mesh_to_group(scene, builder, mesh);
            return;
        }
    }`;
    // `hooks._n` is the full PBR group rebuild not yet dispatched: every PBR
    // request of one synchronous drain joins the first one's. The native drain
    // dispatches its whole batch at once, so that slot is "a full rebuild is
    // already in this batch".
    const schedule = lowerPinnedBody(
        b.file,
        b.declaration.body!.statements.slice(3),
        {
            bindings: new Map([
                [
                    "scene._built",
                    { cpp: "scene.state->material_groups_built", type: "bool" },
                ],
                [
                    "scene._groups.get(builder)?.r",
                    { cpp: "(target && target->rebuild_ready)", type: "bool" },
                ],
                [
                    "hooks._n",
                    {
                        cpp: "runtime_full_rebuild_pending(pending)",
                        type: "bool",
                    },
                ],
            ]),
            calls: new Map(),

            expression(node) {
                if (
                    context.expressionMatchesShape(
                        node,
                        'builder._materialFamily === "pbr"',
                    )
                )
                    return "builder == 1";
                return undefined;
            },
            statement(node, _numeric, indent) {
                if (ts.isExpressionStatement(node)) {
                    const assignment = node.expression;
                    if (
                        !ts.isBinaryExpression(assignment) ||
                        assignment.operatorToken.kind !==
                            ts.SyntaxKind.EqualsToken
                    )
                        return undefined;
                    if (
                        context.expressionMatchesShape(
                            assignment.left,
                            "hooks._l",
                        )
                    ) {
                        context.assertExpressionShape(
                            assignment,
                            `hooks._l = Promise.resolve(hooks._l)
                                .then(() => import("./scene-rebuild.js"))
                                .finally(() => {
                                    hooks._n = undefined;
                                })
                                .then(({ rebuildScenePbrPipelines }) => (scene._z ? undefined : rebuildScenePbrPipelines(scene, true)))
                                .catch((error: unknown) => {
                                    scene._runtimeBuilds?._x(error);
                                })`,
                            "Shared pending PBR group rebuild",
                        );
                        return [
                            `${indent}pending.push_back({mesh, builder, true});`,
                        ];
                    }
                    context.assertExpressionShape(
                        assignment,
                        "hooks._n = hooks.track(hooks._l)",
                        "Pending PBR rebuild slot",
                    );
                    return [];
                }
                if (!ts.isVariableStatement(node)) return undefined;
                const variable = node.declarationList.declarations[0];
                if (
                    !variable ||
                    !ts.isIdentifier(variable.name) ||
                    !variable.initializer
                )
                    return undefined;
                if (variable.name.text === "hooks") {
                    context.assertExpressionShape(
                        variable.initializer,
                        "scene._runtimeBuilds ?? installRuntimeBuilds(scene)",
                        "Runtime build scheduler identity",
                    );
                    return [`${indent}install_material_runtime(scene);`];
                }
                return undefined;
            },
            returnValue(expression) {
                if (!expression)
                    context.contractError(
                        b.declaration,
                        "Expected a runtime build request.",
                    );
                // Joining the pending rebuild adds no request of its own.
                if (context.expressionMatchesShape(expression, "hooks._n"))
                    return "";
                context.assertExpressionShape(
                    expression,
                    "hooks.queue(builder, mesh).catch(() => undefined)",
                    "Runtime single-mesh group build",
                );
                return "pending.push_back({mesh, builder, false})";
            },
        },
    );
    return `struct SourceRuntimeGroupBuild { MeshHandle mesh; std::uint64_t builder; bool full; };
bool runtime_full_rebuild_pending(const std::vector<SourceRuntimeGroupBuild>& pending) {
    return std::any_of(pending.begin(), pending.end(), [](const SourceRuntimeGroupBuild& build) {return build.full;});
}
double source_group_mesh_index(const std::vector<MeshHandle>& meshes, MeshHandle mesh) {
    const auto found = std::find_if(meshes.begin(), meshes.end(), [mesh](MeshHandle candidate) {return candidate == mesh;});
    return found == meshes.end() ? -1.0 : static_cast<double>(found - meshes.begin());
}
std::shared_ptr<SourceMaterialGroupState> move_runtime_mesh_to_group(Scene& scene, std::uint64_t builder, MeshHandle mesh) {
${lower(move.file, moveBody)}
    return target;
}
void queue_runtime_pbr_group(Scene& scene, MaterialHandle material, MeshHandle mesh, std::vector<SourceRuntimeGroupBuild>& pending) {
${lower(a.file, [a.declaration.body!.statements[0]!])}
    const auto builder = source_material_group_key(${recordAt("scene.engine->materials", "material")});
    if (!builder) return;
${lower(b.file, [b.declaration.body!.statements[0]!])}
${preBuiltDefer}
    const auto target = move_runtime_mesh_to_group(scene, builder, mesh);
${schedule}
}
void append_pbr_runtime_builds(Scene& scene, const std::vector<PbrPendingGroupBuild>& meshes, std::vector<SourceRuntimeGroupBuild>& pending) {
${dispatch}
}
void dispatch_pbr_runtime_builds(Scene& scene, const std::vector<PbrPendingGroupBuild>& runtime_builds, const std::vector<PbrPendingGroupBuild>& meshes) {
    if (runtime_builds.empty() && meshes.empty()) return;
    scene.engine->drain_material_jobs = drain_material_continuations;
    scene.engine->material_continuations.emplace_back([owner = std::weak_ptr<SceneState>(scene.state), runtime_builds, meshes] {
    const auto state = owner.lock();
    if (!state || state->disposed) return;
    auto scene = Scene::from_state(state);
    std::vector<SourceRuntimeGroupBuild> pending;
    append_pbr_runtime_builds(scene, runtime_builds, pending);
    append_pbr_runtime_builds(scene, meshes, pending);
    // The source import continuation runs after request membership updates.
    // A batch holds at most one full rebuild: later PBR requests joined it.
    for (const auto& [mesh, builder, full] : pending) {
        if (scene.disposed) continue;
        try {
        if (full) rebuild_pbr_material_group(scene, true);
        else {
            const auto group = scene_material_group(scene, builder);
            const auto outputs = capture_material_outputs(scene, {mesh});
            if (builder == 1) build_pbr_material_group(scene, {mesh});
            else if (builder == 2) compose_standard_fog(*scene.state);
            publish_runtime_material_outputs(scene, mesh, group, outputs);
            group->rebuild_ready = true;
        }
        } catch (...) {
            scene.state->material_runtime_error = std::current_exception();
        }
    }
    });
}
`;
}
